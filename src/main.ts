import { Chess, type Square } from "chess.js";
import { BRUSHES, Board, type Arrow } from "./board";
import { coach, maxLoss, quality, riskyCap, winProb, type CandidateInput, type CoachedMove, type Suggestions } from "./coach";
import { Engine, type EngineLine, type Score } from "./engine";
import { aggressiveCandidates, baitIdeas, mostTemptingAfter, uciToMove, type BaitIdea } from "./features";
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
  $("riskHint").textContent =
    `„Für dich“ darf bis zu ${Math.round(maxLoss(profile) * 100)} % Gewinnchance kosten, ` +
    `„Köder“ und „Angriff“ bis zu ${Math.round(riskyCap(profile) * 100)} %.`;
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
  const lines = await engine.analyse(fen, { depth, multipv: 6 }, (ls) => {
    if (id !== analysisId) return;
    renderEval(ls[0].score, whiteToMove);
    const { from, to } = uciToMove(ls[0].pv[0]);
    board.setArrows([{ from, to, brush: "best" }]);
  });
  if (!lines || id !== analysisId) return;

  // Zusätzlich aggressive Züge prüfen, die die Engine selbst nicht vorschlagen würde.
  const candidates = [...lines];
  const extras = aggressiveCandidates(fen, new Set(lines.map((l) => l.pv[0])), 3);
  for (const u of extras) {
    $("status").textContent = "Prüfe riskante Alternativen …";
    const r = await engine.analyse(fen, { depth: Math.max(8, depth - 2), multipv: 1, searchmoves: [u] });
    if (id !== analysisId) return;
    if (r?.length) candidates.push({ ...r[0], multipv: candidates.length + 1 });
  }

  // Köder suchen: Züge, nach denen der Gegner scheinbar gratis Material schlagen kann.
  // Die Engine prüft, ob das Schlagen ein Fehler wäre (kurze Suche), die besten werden genau bewertet.
  const wpBest = winProb(lines[0].score);
  const baits: { idea: BaitIdea; punish: EngineLine; wp: number }[] = [];
  // a) Jeder Kandidat: Lässt er etwas Verlockendes stehen? b) Weitere Züge, die neu etwas anbieten.
  const ideas: BaitIdea[] = [];
  for (const l of candidates) {
    const t = mostTemptingAfter(fen, l.pv[0]);
    if (t) ideas.push(t);
  }
  for (const b of baitIdeas(fen, 8)) {
    if (b.fresh && !ideas.some((x) => x.move === b.move) && ideas.length < candidates.length + 5) ideas.push(b);
  }
  for (const [i, idea] of ideas.entries()) {
    $("status").textContent = `Suche Köder ${i + 1}/${ideas.length} …`;
    const c = new Chess(fen);
    c.move(uciToMove(idea.move));
    c.move(uciToMove(idea.capture));
    if (c.isGameOver()) continue;
    const r = await engine.analyse(c.fen(), { depth: Math.max(8, depth - 5), multipv: 1 });
    if (id !== analysisId) return;
    if (r?.length && winProb(r[0].score) >= wpBest - 0.03) baits.push({ idea, punish: r[0], wp: winProb(r[0].score) });
  }
  baits.sort((a, b) => b.wp - a.wp);
  for (const b of baits.slice(0, 3)) {
    let line = candidates.find((l) => l.pv[0] === b.idea.move);
    if (!line) {
      const r = await engine.analyse(fen, { depth: Math.max(8, depth - 2), multipv: 1, searchmoves: [b.idea.move] });
      if (id !== analysisId) return;
      if (!r?.length) continue;
      line = { ...r[0], multipv: candidates.length + 1 };
      candidates.push(line);
    }
  }

  // Für jeden Kandidaten: Wie schwer ist es danach für den Gegner – und für dich?
  // Die Karten werden nach jedem Kandidaten aktualisiert, damit man nicht warten muss.
  const inputs: CandidateInput[] = candidates.map((line) => {
    const b = baits.find((x) => x.idea.move === line.pv[0]);
    return { line, bait: b && { capture: b.idea.capture, temptation: b.idea.temptation, punish: b.punish } };
  });
  for (const [i, inp] of inputs.entries()) {
    $("status").textContent = `Persönliche Bewertung: Zug ${i + 1}/${inputs.length} …`;
    const c = new Chess(fen);
    c.move(uciToMove(inp.line.pv[0]));
    if (!c.isGameOver()) {
      inp.replies = (await engine.analyse(c.fen(), { depth: Math.max(6, depth - 4), multipv: 3 })) ?? undefined;
      if (id !== analysisId) return;
      if (inp.replies?.length) {
        c.move(uciToMove(inp.replies[0].pv[0]));
        if (!c.isGameOver()) {
          inp.followUps = (await engine.analyse(c.fen(), { depth: Math.max(6, depth - 6), multipv: 2 })) ?? undefined;
          if (id !== analysisId) return;
        }
      }
    }
    const partial = coach(fen, inputs, p);
    if (partial) renderSuggestions(partial, whiteToMove);
  }
  $("status").textContent = "";
}

type Kind = "forYou" | "best" | "bait" | "attack" | "safe" | "alt";
const COLORS: Record<Kind, string> = Object.fromEntries(
  Object.entries(BRUSHES).map(([k, v]) => [k, v.color]),
) as Record<Kind, string>;

function card(kind: Kind, title: string, m: CoachedMove, whiteToMove: boolean) {
  const q = quality(m.loss);
  const d = document.createElement("button");
  d.className = `card ${kind}`;
  d.style.setProperty("--c", COLORS[kind]);
  d.innerHTML = `
    <div class="card-head">
      <span class="title">${title}</span>
      <span class="chip ${q.tone}">${q.label}${m.loss >= 0.01 ? ` −${Math.round(m.loss * 100)} %` : ""}</span>
    </div>
    <div class="card-move"><span class="san">${m.san}</span><span class="score">${fmtScore(m.score, whiteToMove)}</span></div>
    <ul>${m.reasons.map((r) => `<li>${r}</li>`).join("")}</ul>
    <div class="pv">${m.pvSan.join(" ")}</div>`;
  d.onclick = () => playMove(m.uci);
  d.title = "Tippen, um den Zug zu spielen";
  return d;
}

function renderSuggestions(s: Suggestions, whiteToMove: boolean) {
  $("situation").textContent = s.situation;
  const cards = $("cards");
  cards.innerHTML = "";
  const arrows: Arrow[] = [];
  // Ein Zug kann mehrere Rollen haben – dann eine Karte mit kombiniertem Titel.
  const roles: [Kind, string, CoachedMove | undefined][] = [
    ["forYou", "Für dich", s.forYou],
    ["best", "Engine-Bester", s.best],
    ["bait", "Riskant: Köder", s.bait],
    ["attack", "Angriff", s.attack],
    ["safe", "Sicher & einfach", s.safe],
    ...s.alts.map((m): [Kind, string, CoachedMove] => ["alt", "Alternative", m]),
  ];
  const seen = new Set<string>();
  for (const [kind, , m] of roles) {
    if (!m || seen.has(m.uci)) continue;
    seen.add(m.uci);
    const title = roles.filter(([, , o]) => o?.uci === m.uci).map(([, t]) => t).join(" · ");
    cards.appendChild(card(kind, title, m, whiteToMove));
    const { from, to } = uciToMove(m.uci);
    arrows.push({ from, to, brush: kind });
  }
  board.setArrows(arrows.reverse());

  const t = $("cands");
  t.innerHTML = `<tr><th>Zug</th><th>Eval</th><th>Verlust</th><th>Gegner patzt</th><th>Schärfe</th><th>Für dich</th></tr>`;
  for (const m of [...s.all].sort((a, b) => b.personal - a.personal)) {
    const tr = document.createElement("tr");
    if (!m.allowed) tr.className = "dim";
    tr.innerHTML = `<td>${m.san}</td><td>${fmtScore(m.score, whiteToMove)}</td><td>${(m.loss * 100).toFixed(0)}%</td>
      <td>${(m.oppMiss * m.oppGap * 100).toFixed(1)}%</td><td>${(m.sharpness * 100).toFixed(0)}</td>
      <td>${(m.personal * 100).toFixed(1)}</td>`;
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
