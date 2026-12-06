import { Chess, type Square } from "chess.js";
import { Board, type Arrow } from "./board";
import { coach, maxLoss, winProb, type CandidateInput, type CoachedMove, type Suggestions } from "./coach";
import { Engine, type EngineLine, type Score } from "./engine";
import { uciToMove } from "./features";
import { loadProfile, saveProfile, type Profile } from "./profile";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------- Zustand ----------
let profile: Profile = loadProfile();
let startFen = new Chess().fen();
let moves: string[] = []; // UCI
let ply = 0;

const engine = new Engine();
const board = new Board($("board"));
board.setOrientation(profile.myColor);

function positionAt(n: number) {
  const c = new Chess(startFen);
  let last: [Square, Square] | null = null;
  for (const u of moves.slice(0, n)) {
    const m = c.move(uciToMove(u));
    last = [m.from, m.to];
  }
  return { chess: c, last };
}

// ---------- Züge & Navigation ----------
board.onMove = (uci) => playMove(uci);

function playMove(uci: string) {
  moves = moves.slice(0, ply);
  moves.push(uci);
  ply = moves.length;
  update();
}

function goto(n: number) {
  ply = Math.max(0, Math.min(moves.length, n));
  update();
}

$("start").onclick = () => goto(0);
$("back").onclick = () => goto(ply - 1);
$("fwd").onclick = () => goto(ply + 1);
$("end").onclick = () => goto(moves.length);
$("flip").onclick = () => board.setOrientation(board.orientation === "w" ? "b" : "w");
$("new").onclick = () => {
  startFen = new Chess().fen();
  moves = [];
  ply = 0;
  update();
};
document.addEventListener("keydown", (e) => {
  if ((e.target as HTMLElement).matches("input, textarea, select")) return;
  if (e.key === "ArrowLeft") goto(ply - 1);
  if (e.key === "ArrowRight") goto(ply + 1);
});

$("importBtn").onclick = () => {
  const text = $<HTMLTextAreaElement>("importText").value.trim();
  const err = $("importErr");
  err.textContent = "";
  try {
    if (/^[rnbqkpRNBQKP1-8]+(\/[rnbqkpRNBQKP1-8]+){7}\s[wb]/.test(text)) {
      const c = new Chess(text);
      startFen = c.fen();
      moves = [];
    } else {
      const c = new Chess();
      c.loadPgn(text);
      const hist = c.history({ verbose: true });
      startFen = hist.length ? hist[0].before : c.fen();
      moves = hist.map((m) => m.from + m.to + (m.promotion ?? ""));
    }
    ply = moves.length;
    update();
  } catch (e) {
    err.textContent = `Konnte nicht laden: ${(e as Error).message}`;
  }
};

function renderMoves() {
  const c = new Chess(startFen);
  const el = $("moves");
  el.innerHTML = "";
  let moveNo = Number(c.fen().split(" ")[5]);
  moves.forEach((u, i) => {
    const white = c.turn() === "w";
    const san = c.move(uciToMove(u)).san;
    if (white || i === 0) {
      const n = document.createElement("span");
      n.className = "no";
      n.textContent = white ? `${moveNo}.` : `${moveNo}…`;
      el.appendChild(n);
    }
    const s = document.createElement("span");
    s.className = `mv${i + 1 === ply ? " cur" : ""}`;
    s.textContent = san;
    s.onclick = () => goto(i + 1);
    el.appendChild(s);
    if (!white) moveNo++;
  });
}

// ---------- Profil ----------
const fields = ["myRating", "opponentRating", "style", "risk", "depth", "myColor"] as const;
for (const f of fields) {
  const input = $<HTMLInputElement>(f);
  input.value = String(profile[f]);
  input.addEventListener("change", () => {
    const v = f === "myColor" ? input.value : Number(input.value);
    profile = { ...profile, [f]: v } as Profile;
    saveProfile(profile);
    if (f === "myColor") board.setOrientation(profile.myColor);
    renderRiskHint();
    update();
  });
}
function renderRiskHint() {
  $("riskHint").textContent = `Für "Für dich" akzeptierst du bis zu ${Math.round(maxLoss(profile) * 100)} % weniger Gewinnchance, wenn der Zug praktisch mehr verspricht.`;
}
renderRiskHint();

// ---------- Analyse ----------
let analysisId = 0;

function fmtScore(s: Score, whiteToMove: boolean) {
  const sign = whiteToMove ? 1 : -1;
  if (s.mate !== undefined) return `#${s.mate * sign}`;
  const v = ((s.cp ?? 0) * sign) / 100;
  return (v > 0 ? "+" : "") + v.toFixed(1);
}

function renderEval(s: Score, whiteToMove: boolean) {
  const wpWhite = whiteToMove ? winProb(s) : 1 - winProb(s);
  $("evalfill").style.height = `${wpWhite * 100}%`;
  $("evaltext").textContent = fmtScore(s, whiteToMove);
}

async function analyse() {
  const id = ++analysisId;
  engine.cancelAll();
  const { chess } = positionAt(ply);
  const fen = chess.fen();
  const whiteToMove = chess.turn() === "w";
  const mine = chess.turn() === profile.myColor;
  // Wer am Zug ist, bekommt "meine" Wertung – so bleiben Vorschläge auch für die Gegenseite sinnvoll.
  const p: Profile = mine ? profile : { ...profile, myRating: profile.opponentRating, opponentRating: profile.myRating };
  $("forWhom").textContent = mine ? "für dich" : "für die Gegenseite";
  $("cards").innerHTML = "";
  $("cands").innerHTML = "";
  board.setArrows([]);

  if (chess.isGameOver()) {
    $("situation").textContent = chess.isCheckmate() ? "Schachmatt." : "Partie beendet (Remis).";
    $("status").textContent = "";
    return;
  }
  $("situation").textContent = "Analysiere …";
  $("status").textContent = "Engine rechnet die Kandidaten …";

  const depth = profile.depth;
  const lines = await engine.analyse(fen, { depth, multipv: 5 }, (ls) => {
    if (id !== analysisId) return;
    renderEval(ls[0].score, whiteToMove);
    const from = ls[0].pv[0].slice(0, 2) as Square;
    const to = ls[0].pv[0].slice(2, 4) as Square;
    board.setArrows([{ from, to, color: "#3b82f6" }]);
  });
  if (!lines || id !== analysisId) return;

  // Für jeden Kandidaten: Wie schwer ist es danach für den Gegner – und für dich?
  const inputs: CandidateInput[] = [];
  for (const [i, line] of lines.entries()) {
    $("status").textContent = `Persönliche Bewertung: Kandidat ${i + 1}/${lines.length} …`;
    const c = new Chess(fen);
    c.move(uciToMove(line.pv[0]));
    let replies: EngineLine[] | undefined;
    let followUps: EngineLine[] | undefined;
    if (!c.isGameOver()) {
      replies = (await engine.analyse(c.fen(), { depth: Math.max(6, depth - 4), multipv: 3 })) ?? undefined;
      if (id !== analysisId) return;
      if (replies?.length) {
        c.move(uciToMove(replies[0].pv[0]));
        if (!c.isGameOver()) {
          followUps = (await engine.analyse(c.fen(), { depth: Math.max(6, depth - 6), multipv: 2 })) ?? undefined;
          if (id !== analysisId) return;
        }
      }
    }
    inputs.push({ line, replies, followUps });
  }

  const s = coach(fen, inputs, p);
  $("status").textContent = "";
  if (s) renderSuggestions(s, whiteToMove);
}

const COLORS = { best: "#3b82f6", forYou: "#22c55e", bold: "#ef4444", safe: "#a3a3a3" };

function card(kind: keyof typeof COLORS, title: string, m: CoachedMove, whiteToMove: boolean) {
  const d = document.createElement("div");
  d.className = `card ${kind}`;
  d.innerHTML = `
    <div class="card-head">
      <span class="dot" style="background:${COLORS[kind]}"></span>
      <span class="title">${title}</span>
      <span class="san">${m.san}</span>
      <span class="score">${fmtScore(m.score, whiteToMove)}</span>
    </div>
    <ul>${m.reasons.map((r) => `<li>${r}</li>`).join("")}</ul>
    <div class="pv">${m.pvSan.join(" ")}</div>`;
  d.onclick = () => playMove(m.uci);
  d.title = "Klicken, um den Zug zu spielen";
  return d;
}

function renderSuggestions(s: Suggestions, whiteToMove: boolean) {
  $("situation").textContent = s.situation;
  const cards = $("cards");
  cards.innerHTML = "";
  const arrows: Arrow[] = [];
  const add = (kind: keyof typeof COLORS, title: string, m?: CoachedMove) => {
    if (!m) return;
    cards.appendChild(card(kind, title, m, whiteToMove));
    const { from, to } = uciToMove(m.uci);
    if (!arrows.some((a) => a.from === from && a.to === to)) arrows.push({ from, to, color: COLORS[kind] });
  };
  // Ein Zug kann mehrere Rollen haben – dann eine Karte mit kombiniertem Titel.
  const roles: [keyof typeof COLORS, string, CoachedMove | undefined][] = [
    ["forYou", "Für dich", s.forYou],
    ["best", "Engine-Bester", s.best],
    ["bold", "Mutig / Risiko", s.bold],
    ["safe", "Sicher & einfach", s.safe],
  ];
  const seen = new Set<string>();
  for (const [kind, , m] of roles) {
    if (!m || seen.has(m.uci)) continue;
    seen.add(m.uci);
    const title = roles.filter(([, , o]) => o?.uci === m.uci).map(([, t]) => t).join(" · ");
    add(kind, title, m);
  }
  board.setArrows(arrows.reverse());

  const t = $("cands");
  t.innerHTML = `<tr><th>Zug</th><th>Eval</th><th>Verlust</th><th>Gegner patzt</th><th>Schärfe</th><th>Praktisch</th><th>Für dich</th></tr>`;
  for (const m of [...s.all].sort((a, b) => b.personal - a.personal)) {
    const tr = document.createElement("tr");
    if (!m.allowed) tr.className = "dim";
    tr.innerHTML = `<td>${m.san}</td><td>${fmtScore(m.score, whiteToMove)}</td><td>${(m.loss * 100).toFixed(1)}%</td>
      <td>${(m.oppMiss * 100).toFixed(0)}% × ${(m.oppGap * 100).toFixed(0)}%</td><td>${(m.sharpness * 100).toFixed(0)}</td>
      <td>${(m.practical * 100).toFixed(1)}%</td><td>${(m.personal * 100).toFixed(1)}</td>`;
    tr.onclick = () => playMove(m.uci);
    t.appendChild(tr);
  }
}

// ---------- Render ----------
function update() {
  const { chess, last } = positionAt(ply);
  board.setPosition(chess.fen(), last);
  renderMoves();
  void analyse();
}

update();
