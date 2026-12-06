// Der persönliche Teil: aus Engine-Kandidaten werden Vorschläge, die zu dir passen.
//
// Grundidee: Die Engine sagt, was objektiv am besten ist. Menschen spielen aber nicht perfekt.
// Wir schätzen deshalb einen "praktischen Wert" pro Zug:
//   - Muss der Gegner danach einen einzigen, schwer zu findenden Zug spielen? → Chance, dass er patzt.
//   - Musst du danach selbst präzise sein? → Risiko, dass du patzt.
// Die Fehlerwahrscheinlichkeiten hängen von euren Wertungen ab. Darauf kommen dein Stil
// (Angriff vs. solide) und deine Risikobereitschaft (wie viel Bewertung du für Chancen opferst).

import { Chess } from "chess.js";
import type { EngineLine, Score } from "./engine";
import { clamp01, moveFeatures, uciToMove, type MoveFeatures } from "./features";
import type { Profile } from "./profile";

/** Gewinnwahrscheinlichkeit (0..1) aus Sicht der Seite am Zug (Lichess-Formel). */
export function winProb(score: Score): number {
  if (score.mate !== undefined) return score.mate > 0 ? 1 : score.mate < 0 ? 0 : 0.5;
  const cp = score.cp ?? 0;
  return 1 / (1 + Math.exp(-0.00368208 * cp));
}

/** Wahrscheinlichkeit, dass ein Spieler dieser Wertung in einer kniffligen Lage den besten Zug verpasst. */
export function missRate(rating: number): number {
  return 0.8 / (1 + Math.exp((rating - 1400) / 350));
}

export interface CandidateInput {
  /** Kandidat aus der MultiPV-Analyse der aktuellen Stellung (Sicht: wir). */
  line: EngineLine;
  /** MultiPV-Analyse nach unserem Zug (Sicht: Gegner). */
  replies?: EngineLine[];
  /** MultiPV-Analyse nach unserem Zug + bester Antwort (Sicht: wir). */
  followUps?: EngineLine[];
  /** Köder: verlockender Schlagzug des Gegners und unsere Bestrafung danach (Sicht: wir). */
  bait?: { capture: string; temptation: number; punish: EngineLine };
}

export interface BaitInfo {
  /** z. B. "Springer auf g4". */
  offered: string;
  captureSan: string;
  punishSan: string;
  /** Wie viel Gewinnchance du gewinnst, wenn er anbeißt (gegenüber deinem Zug). */
  gain: number;
  /** Vorteil gegenüber dem Bestzug, wenn er anbeißt. */
  edge: number;
  /** Wahrscheinlichkeit, dass der Gegner anbeißt. */
  take: number;
}

/** Wie gierig ein Spieler dieser Wertung nach scheinbar gratis Material greift. */
const PIECE_NAME: Record<string, string> = { p: "Bauern", n: "Springer", b: "Läufer", r: "Turm", q: "Dame", k: "König" };

export function greed(rating: number): number {
  return 0.05 + 0.85 / (1 + Math.exp((rating - 1500) / 380));
}

export interface CoachedMove {
  uci: string;
  san: string;
  pvSan: string[];
  score: Score;
  /** Gewinnchance nach dem Zug (unsere Sicht, 0..1). */
  wp: number;
  /** Verlust an Gewinnchance gegenüber dem Bestzug (0..1). */
  loss: number;
  features: MoveFeatures;
  /** Wie viel der Gegner verliert, wenn er nicht die beste Antwort findet (0..1). */
  oppGap: number;
  /** Wahrscheinlichkeit, dass der Gegner die beste Antwort verpasst. */
  oppMiss: number;
  bestReplySan?: string;
  /** Wie viel du verlierst, wenn du danach nicht den besten Folgezug findest. */
  myGap: number;
  myMiss: number;
  bestFollowUpSan?: string;
  bait?: BaitInfo;
  /** Praktischer Erwartungswert (Gewinnchance unter Berücksichtigung menschlicher Fehler). */
  practical: number;
  /** 0..1 – wie scharf/zweischneidig die Linie ist. */
  sharpness: number;
  /** Persönliche Gesamtwertung (höher = passt besser zu dir). */
  personal: number;
  /** Liegt innerhalb deiner Risikogrenze. */
  allowed: boolean;
  reasons: string[];
}

export interface Suggestions {
  best: CoachedMove;
  forYou: CoachedMove;
  /** Riskant: Köder auslegen. */
  bait?: CoachedMove;
  attack?: CoachedMove;
  safe?: CoachedMove;
  /** Weitere spielbare Ideen, damit es immer mehrere Optionen gibt. */
  alts: CoachedMove[];
  /** Kurzer Lagebericht. */
  situation: string;
  all: CoachedMove[];
}

/** Maximaler Verlust an Gewinnchance, den das Profil für einen "Für dich"-Zug akzeptiert. */
export function maxLoss(p: Profile) {
  return 0.03 + 0.17 * (p.risk / 100);
}

/** Wie viel Gewinnchance ein "Köder"- oder "Angriff"-Zug kosten darf (8 % bis 30 %). */
export function riskyCap(p: Profile) {
  return 0.08 + 0.22 * (p.risk / 100);
}

/** Objektive Einordnung eines Zuges für die Anzeige. */
export function quality(loss: number): { label: string; tone: "top" | "good" | "ok" | "risky" | "bad" } {
  if (loss < 0.01) return { label: "Top", tone: "top" };
  if (loss < 0.04) return { label: "Gut", tone: "good" };
  if (loss < 0.1) return { label: "Ungenau", tone: "ok" };
  if (loss < 0.2) return { label: "Schwächer", tone: "risky" };
  return { label: "Zocken", tone: "bad" };
}

function sanLine(fen: string, uciMoves: string[], limit = 8): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const u of uciMoves.slice(0, limit)) {
    try {
      out.push(chess.move(uciToMove(u)).san);
    } catch {
      break;
    }
  }
  return out;
}

/** Ist die beste Antwort "offensichtlich" (Rückschlagen, einziger Zug, Schachabwehr mit wenig Optionen)? */
function isObvious(fenBefore: string, prevTo: string, replyUci: string): boolean {
  const chess = new Chess(fenBefore);
  const legal = chess.moves().length;
  if (legal <= 1) return true;
  if (chess.inCheck() && legal <= 3) return true;
  const { to } = uciToMove(replyUci);
  const target = chess.get(to);
  // Rückschlagen auf dem Feld, auf das gerade gezogen wurde.
  if (to === prevTo && target) return true;
  // Schlagen einer ungedeckten Figur ab Leichtfigur.
  if (target && target.type !== "p" && !chess.isAttacked(to, target.color)) return true;
  return false;
}

function givesCheck(fen: string, uci: string): boolean {
  const c = new Chess(fen);
  try {
    c.move(uciToMove(uci));
  } catch {
    return false;
  }
  return c.inCheck();
}

/** Fehlerwahrscheinlichkeit und Kosten für die Seite am Zug, aus einer MultiPV-Analyse. */
function decisionDifficulty(fen: string, prevTo: string, lines: EngineLine[] | undefined, rating: number) {
  if (!lines || lines.length === 0) return { gap: 0, miss: 0, bestUci: undefined as string | undefined };
  const best = lines[0];
  const bestUci = best.pv[0];
  if (lines.length < 2) return { gap: 0, miss: 0, bestUci };
  const w1 = winProb(best.score);
  const w2 = winProb(lines[1].score);
  const gap = Math.max(0, w1 - w2);
  let hard = 0.35 + 0.65 * clamp01(gap / 0.25);
  // Schachgebote schauen sich Menschen zuerst an.
  if (givesCheck(fen, bestUci)) hard *= 0.6;
  const obvious = isObvious(fen, prevTo, bestUci);
  const miss = missRate(rating) * (obvious ? 0.15 : hard);
  return { gap, miss, bestUci };
}

export function coach(fen: string, inputs: CandidateInput[], profile: Profile): Suggestions | null {
  if (!inputs.length) return null;
  const wpBest = winProb(inputs[0].line.score);
  const risk = profile.risk / 100;
  const style = (profile.style - 50) / 50; // -1 solide … +1 Angriff
  const cap = maxLoss(profile);

  const moves: CoachedMove[] = [];
  for (const inp of inputs) {
    const uci = inp.line.pv[0];
    const feats = moveFeatures(fen, uci);
    if (!feats) continue;
    const chess = new Chess(fen);
    chess.move(uciToMove(uci));
    const fenAfter = chess.fen();

    const wp = winProb(inp.line.score);
    const loss = Math.max(0, wpBest - wp);

    const opp = decisionDifficulty(fenAfter, uci.slice(2, 4), inp.replies, profile.opponentRating);
    let me = { gap: 0, miss: 0, bestUci: undefined as string | undefined };
    let bestReplySan: string | undefined;
    let bestFollowUpSan: string | undefined;
    if (opp.bestUci) {
      bestReplySan = sanLine(fenAfter, [opp.bestUci])[0];
      const c2 = new Chess(fenAfter);
      c2.move(uciToMove(opp.bestUci));
      me = decisionDifficulty(c2.fen(), opp.bestUci.slice(2, 4), inp.followUps, profile.myRating);
      if (me.bestUci) bestFollowUpSan = sanLine(c2.fen(), [me.bestUci])[0];
    }

    // Köder: Schlägt der Gegner das scheinbar gratis Material, steht er danach schlechter?
    let bait: BaitInfo | undefined;
    if (inp.bait && inp.bait.capture !== opp.bestUci) {
      // Wenn die Engine den Schlagzug schon unter den Antworten hat, nehmen wir diese Bewertung.
      const asReply = inp.replies?.find((r) => r.pv[0] === inp.bait!.capture);
      const wpPunish = asReply ? 1 - winProb(asReply.score) : winProb(inp.bait.punish.score);
      const gain = wpPunish - wp;
      // Echter Köder: Beißt er an, stehst du klar besser als nach dem Bestzug – nicht nur besser als nach deinem eigenen Zug.
      const edge = wpPunish - wpBest;
      if (gain >= 0.1 && edge >= 0.08) {
        const c3 = new Chess(fenAfter);
        const target = c3.get(uciToMove(inp.bait.capture).to);
        const offered = target ? `${PIECE_NAME[target.type]} auf ${uciToMove(inp.bait.capture).to}` : "Material";
        const captureSan = c3.move(uciToMove(inp.bait.capture)).san;
        const punishSan = sanLine(c3.fen(), [inp.bait.punish.pv[0]])[0] ?? "";
        bait = { offered, captureSan, punishSan, gain, edge, take: greed(profile.opponentRating) * inp.bait.temptation };
      }
    }

    // Praktischer Erwartungswert: Gegner patzt → wir gewinnen oppGap; wir patzen → verlieren myGap.
    const myRisk = (1 - opp.miss) * me.miss * me.gap;
    const oppError = Math.max(opp.miss * opp.gap, bait ? bait.take * bait.gain : 0);
    const practical = clamp01(wp + oppError - myRisk);
    const sharpness = clamp01((opp.gap + me.gap) / 0.4 + 0.3 * +feats.isSacrifice);

    // Stil: Angreifer mögen aggressive Züge, solide Spieler ruhige/vereinfachende.
    const styleBonus = 0.05 * (style > 0 ? style * feats.aggression : -style * feats.calm);
    // Risikobereitschaft: Wer Risiko mag, wird für Schärfe belohnt, sonst bestraft.
    const riskBonus = 0.04 * (risk - 0.5) * 2 * sharpness;
    // Lage: Klar besser → sicher verwerten. Klar schlechter → Komplikationen suchen.
    let situational = 0;
    if (wpBest > 0.8) situational = 0.04 * (1 - risk) * (feats.calm - sharpness);
    else if (wpBest < 0.3) situational = 0.05 * sharpness;

    // Wer Risiko mag, nimmt auch das Risiko eigener Ungenauigkeiten eher in Kauf.
    const riskForgiveness = 0.6 * risk * myRisk;

    const personal = practical + styleBonus + riskBonus + situational + riskForgiveness;
    const allowed = loss <= cap + 1e-9;

    moves.push({
      uci,
      san: feats.san,
      pvSan: sanLine(fen, inp.line.pv),
      score: inp.line.score,
      wp,
      loss,
      features: feats,
      oppGap: opp.gap,
      oppMiss: opp.miss,
      bestReplySan,
      myGap: me.gap,
      myMiss: me.miss,
      bestFollowUpSan,
      bait,
      practical,
      sharpness,
      personal,
      allowed,
      reasons: [],
    });
  }
  if (!moves.length) return null;

  const best = moves[0];
  const allowed = moves.filter((m) => m.allowed);
  const forYou = (allowed.length ? allowed : [best]).reduce((a, b) => (b.personal > a.personal ? b : a));

  // Jede weitere Karte zeigt einen anderen Zug – so gibt es immer echte Alternativen zum Engine-Zug.
  const shown = new Set<CoachedMove>([best, forYou]);
  const pick = (pool: CoachedMove[], score: (m: CoachedMove) => number, mayRepeat = false) => {
    const free = mayRepeat ? pool : pool.filter((m) => !shown.has(m));
    if (!free.length) return undefined;
    const m = free.reduce((a, b) => (score(b) > score(a) ? b : a));
    shown.add(m);
    return m;
  };
  const rCap = riskyCap(profile);

  // Köder: Du lässt etwas hängen, das gratis aussieht – Schlagen ist aber ein Fehler.
  const bait = pick(
    moves.filter((m) => m.bait && m.loss <= rCap),
    // Erwartungswert gegenüber dem Bestzug: anbeißen bringt edge, nicht anbeißen kostet loss.
    (m) => m.bait!.take * m.bait!.edge - (1 - m.bait!.take) * m.loss * (1.5 - risk),
    true, // Ein Köder bleibt ein Köder, auch wenn er gleichzeitig "Für dich" ist.
  );

  // Angriff: Schach, Opfer, Druck auf den König – darf objektiv schwächer sein.
  const attack = pick(
    moves.filter((m) => m.loss <= rCap && (m.features.aggression >= 0.3 || m.features.isSacrifice)),
    (m) => 0.6 * m.features.aggression + 0.4 * m.sharpness + 2 * m.oppMiss * m.oppGap - 1.5 * m.loss,
  );

  // Sicher: kaum Verlust, wenig eigene Präzision nötig.
  const safe = pick(
    moves.filter((m) => m.loss <= 0.04),
    (m) => m.features.calm - 3 * m.myMiss * m.myGap - 0.5 * m.sharpness - 4 * m.loss,
  );

  // Immer mindestens eine echte Alternative zeigen, auch wenn nichts davon riskant ist.
  const alts: CoachedMove[] = [];
  while (shown.size < 4) {
    const a = pick(moves.filter((m) => m.loss <= Math.max(rCap, 0.12)), (m) => m.personal - m.loss);
    if (!a) break;
    alts.push(a);
  }

  for (const m of moves) m.reasons = explain(m, profile);

  return { best, forYou, bait, attack, safe, alts, situation: situation(wpBest), all: moves };
}

function pct(x: number) {
  return `${Math.round(x * 100)} %`;
}

function situation(wpBest: number) {
  if (wpBest > 0.9) return "Du stehst auf Gewinn – jetzt sauber verwerten.";
  if (wpBest > 0.65) return "Du stehst besser.";
  if (wpBest >= 0.35) return "Die Stellung ist ungefähr ausgeglichen.";
  if (wpBest >= 0.1) return "Du stehst schlechter – praktische Chancen zählen jetzt mehr als die Engine-Zahl.";
  return "Du stehst auf Verlust – suche Komplikationen und Fallen.";
}

export function explain(m: CoachedMove, p: Profile): string[] {
  const r: string[] = [];
  const f = m.features;
  if (m.loss < 0.005) r.push("Objektiv einer der besten Züge.");
  else if (m.loss < 0.04) r.push(`Fast so gut wie der Bestzug (−${pct(m.loss)} Gewinnchance).`);
  else r.push(`Objektiv schwächer: kostet etwa ${pct(m.loss)} Gewinnchance.`);
  if (f.isSacrifice) r.push(`Opfer: du investierst ca. ${f.sacrificeValue} Bauerneinheiten Material für Initiative.`);
  if (f.isCheck) r.push("Gibt Schach und hält die Initiative.");
  if (f.kingPressure >= 0.6 && !f.isCheck) r.push("Erhöht den Druck auf den gegnerischen König.");
  if (f.isPawnStorm) r.push("Bauernsturm gegen die Königsstellung.");
  if (f.isTrade) r.push("Vereinfacht durch Abtausch.");
  if (f.isCastle) r.push("Bringt den König in Sicherheit.");
  if (m.bait) {
    const b = m.bait;
    r.push(
      `Köder: Du lässt deinen ${b.offered} stehen. ${b.captureSan} sieht für den Gegner nach Gratis-Material aus – ` +
        `danach bestrafst du ihn mit ${b.punishSan} (+${pct(b.gain)} Gewinnchance).`,
    );
    r.push(`Bei ${p.opponentRating} Elo beißt der Gegner in etwa ${pct(b.take)} der Partien an.`);
    if (m.bestReplySan) r.push(`Beißt er nicht an, ist ${m.bestReplySan} seine beste Antwort.`);
  }
  if (m.oppGap > 0.08 && m.bestReplySan && !m.bait) {
    r.push(
      `Der Gegner muss ${m.bestReplySan} finden – sonst verliert er etwa ${pct(m.oppGap)}. ` +
        `Bei ${p.opponentRating} Elo passiert das in rund ${pct(m.oppMiss)} der Partien.`,
    );
  }
  if (m.myGap > 0.08 && m.bestFollowUpSan) {
    r.push(`Danach musst du selbst genau sein (${m.bestFollowUpSan}), sonst gibst du ca. ${pct(m.myGap)} ab.`);
  }
  return r;
}
