// Stil-Merkmale eines Zuges (rein heuristisch, ohne Engine).
import { Chess, type Square, type PieceSymbol, type Color } from "chess.js";

export const PIECE_VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export interface MoveFeatures {
  san: string;
  isCheck: boolean;
  isCapture: boolean;
  isCastle: boolean;
  /** Figur zieht auf ein Feld, auf dem sie Material verliert, ohne entsprechend zu schlagen. */
  isSacrifice: boolean;
  /** Materialwert, der "investiert" wird (nur bei Opfern > 0). */
  sacrificeValue: number;
  /** Gleichwertiger Abtausch (vereinfacht die Stellung). */
  isTrade: boolean;
  /** 0..1 – wie nah der Zug am gegnerischen König ansetzt. */
  kingPressure: number;
  isPawnStorm: boolean;
  /** 0..1 – aggressiver Charakter des Zuges. */
  aggression: number;
  /** 0..1 – ruhiger, vereinfachender Charakter. */
  calm: number;
}

export function uciToMove(uci: string) {
  return {
    from: uci.slice(0, 2) as Square,
    to: uci.slice(2, 4) as Square,
    promotion: uci.length > 4 ? (uci[4] as PieceSymbol) : undefined,
  };
}

function findKing(chess: Chess, color: Color): Square | null {
  for (const row of chess.board()) for (const p of row) if (p && p.type === "k" && p.color === color) return p.square;
  return null;
}

function kingZone(k: Square): Square[] {
  const f = k.charCodeAt(0) - 97;
  const r = Number(k[1]);
  const out: Square[] = [];
  for (let df = -1; df <= 1; df++)
    for (let dr = -1; dr <= 1; dr++) {
      const nf = f + df;
      const nr = r + dr;
      if (nf >= 0 && nf < 8 && nr >= 1 && nr <= 8) out.push(`${String.fromCharCode(97 + nf)}${nr}` as Square);
    }
  return out;
}

function dist(a: Square, b: Square) {
  const df = Math.abs(a.charCodeAt(0) - b.charCodeAt(0));
  const dr = Math.abs(Number(a[1]) - Number(b[1]));
  return Math.max(df, dr);
}

/** Wert des billigsten Angreifers eines Feldes. */
function cheapestAttacker(chess: Chess, sq: Square, by: Color): number {
  let min = Infinity;
  for (const s of chess.attackers(sq, by)) {
    const p = chess.get(s);
    if (p) min = Math.min(min, p.type === "k" ? 100 : PIECE_VALUE[p.type]);
  }
  return min;
}

export function moveFeatures(fen: string, uci: string): MoveFeatures | null {
  const chess = new Chess(fen);
  const us = chess.turn();
  const them: Color = us === "w" ? "b" : "w";
  const enemyKing = findKing(chess, them);
  let mv;
  try {
    mv = chess.move(uciToMove(uci));
  } catch {
    return null;
  }
  const moved = mv.promotion ?? mv.piece;
  const movedVal = PIECE_VALUE[moved];
  const capturedVal = mv.captured ? PIECE_VALUE[mv.captured] : 0;
  const isCheck = chess.inCheck();
  const isCastle = mv.isKingsideCastle() || mv.isQueensideCastle();

  // Bedrohung des Zielfeldes nach dem Zug.
  const attacked = chess.isAttacked(mv.to, them);
  const defended = chess.attackers(mv.to, us).length > 0;
  const cheapest = attacked ? cheapestAttacker(chess, mv.to, them) : Infinity;
  let loss = 0;
  if (attacked && mv.piece !== "k") {
    loss = defended ? Math.max(0, movedVal - cheapest) : movedVal;
  }
  const sacrificeValue = Math.max(0, loss - capturedVal);
  const isSacrifice = sacrificeValue >= 2;

  const isTrade = !!mv.captured && Math.abs(movedVal - capturedVal) <= 1 && attacked && capturedVal >= 3;

  let kingPressure = 0;
  if (enemyKing) {
    const d = dist(mv.to, enemyKing);
    kingPressure = d <= 1 ? 1 : d === 2 ? 0.8 : d === 3 ? 0.4 : 0;
    // Greift die gezogene Figur Felder rund um den gegnerischen König an?
    let zoneHits = 0;
    for (const sq of kingZone(enemyKing)) if (chess.attackers(sq, us).includes(mv.to)) zoneHits++;
    kingPressure = Math.max(kingPressure, zoneHits >= 2 ? 1 : zoneHits * 0.6);
  }
  const forward = us === "w" ? Number(mv.to[1]) - Number(mv.from[1]) : Number(mv.from[1]) - Number(mv.to[1]);
  const isPawnStorm =
    mv.piece === "p" &&
    !!enemyKing &&
    "abcfgh".includes(enemyKing[0]) && // nur gegen einen König am Flügel
    forward > 0 &&
    Math.abs(mv.to.charCodeAt(0) - enemyKing.charCodeAt(0)) <= 1 &&
    (us === "w" ? Number(mv.to[1]) >= 4 : Number(mv.to[1]) <= 5);
  const intoEnemyHalf = us === "w" ? Number(mv.to[1]) >= 5 : Number(mv.to[1]) <= 4;

  const aggression = clamp01(
    0.4 * +isCheck +
      0.25 * +(!!mv.captured && !isTrade) +
      0.6 * +isSacrifice +
      0.5 * kingPressure +
      0.3 * +isPawnStorm +
      0.15 * +(intoEnemyHalf && mv.piece !== "k"),
  );
  const calm = clamp01(0.7 * +isTrade + 0.5 * +isCastle + 0.3 * +(!isCheck && !mv.captured && !isSacrifice) - 0.5 * aggression);

  return {
    san: mv.san,
    isCheck,
    isCapture: !!mv.captured,
    isCastle,
    isSacrifice,
    sacrificeValue,
    isTrade,
    kingPressure,
    isPawnStorm,
    aggression,
    calm,
  };
}

export function clamp01(x: number) {
  return Math.max(0, Math.min(1, x));
}

/**
 * Aggressive Züge (Schach, Opfer, Königsangriff), die nicht unter den Engine-Kandidaten sind.
 * Damit tauchen auch Züge auf, die objektiv schwächer, aber praktisch gefährlich sind.
 */
export function aggressiveCandidates(fen: string, exclude: Set<string>, n = 3): string[] {
  const chess = new Chess(fen);
  const scored: { uci: string; a: number }[] = [];
  for (const m of chess.moves({ verbose: true })) {
    const uci = m.from + m.to + (m.promotion ?? "");
    if (exclude.has(uci)) continue;
    const f = moveFeatures(fen, uci);
    if (f && f.aggression >= 0.3) scored.push({ uci, a: f.aggression });
  }
  return scored.sort((x, y) => y.a - x.a).slice(0, n).map((x) => x.uci);
}
