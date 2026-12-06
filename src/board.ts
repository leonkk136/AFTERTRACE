// Schachbrett auf Basis von Chessground (dem Brett von Lichess): echte Figuren,
// Ziehen und Tippen auf dem Handy, Pfeile für die Vorschläge.
import { Chessground } from "@lichess-org/chessground";
import type { Api } from "@lichess-org/chessground/api";
import type { Key } from "@lichess-org/chessground/types";
import type { DrawShape } from "@lichess-org/chessground/draw";
import { Chess, SQUARES, type Square } from "chess.js";
import "@lichess-org/chessground/assets/chessground.base.css";
import "@lichess-org/chessground/assets/chessground.brown.css";
import "@lichess-org/chessground/assets/chessground.cburnett.css";

export interface Arrow {
  from: Square;
  to: Square;
  /** Name eines Pinsels aus BRUSHES. */
  brush: keyof typeof BRUSHES;
}

export const BRUSHES = {
  forYou: { key: "fy", color: "#16a34a", opacity: 0.9, lineWidth: 12 },
  best: { key: "be", color: "#2563eb", opacity: 0.85, lineWidth: 10 },
  bait: { key: "ba", color: "#dc2626", opacity: 0.9, lineWidth: 11 },
  attack: { key: "at", color: "#f97316", opacity: 0.85, lineWidth: 10 },
  safe: { key: "sa", color: "#94a3b8", opacity: 0.8, lineWidth: 9 },
  alt: { key: "al", color: "#eab308", opacity: 0.85, lineWidth: 9 },
};

function destsOf(chess: Chess): Map<Key, Key[]> {
  const dests = new Map<Key, Key[]>();
  for (const s of SQUARES) {
    const ms = chess.moves({ square: s, verbose: true });
    if (ms.length) dests.set(s, ms.map((m) => m.to));
  }
  return dests;
}

export class Board {
  private cg: Api;
  private fen = new Chess().fen();
  orientation: "w" | "b" = "w";
  onMove: (uci: string) => void = () => {};

  constructor(container: HTMLElement) {
    const el = document.createElement("div");
    el.className = "cg-host";
    container.appendChild(el);
    this.cg = Chessground(el, {
      coordinates: true,
      animation: { duration: 180 },
      highlight: { lastMove: true, check: true },
      movable: {
        free: false,
        showDests: true,
        events: { after: (orig, dest) => this.after(orig, dest) },
      },
      premovable: { enabled: false },
      draggable: { showGhost: true },
      drawable: {
        enabled: true,
        brushes: {
          green: { key: "g", color: "#15781B", opacity: 1, lineWidth: 10 },
          red: { key: "r", color: "#882020", opacity: 1, lineWidth: 10 },
          blue: { key: "b", color: "#003088", opacity: 1, lineWidth: 10 },
          yellow: { key: "y", color: "#e68f00", opacity: 1, lineWidth: 10 },
          ...BRUSHES,
        },
      },
    });
    // Brett bei Größenänderung (Drehen des Handys, Fenster) neu zeichnen.
    new ResizeObserver(() => this.cg.redrawAll()).observe(container);
  }

  private after(orig: Key, dest: Key) {
    const chess = new Chess(this.fen);
    const move = chess.moves({ square: orig as Square, verbose: true }).find((m) => m.to === dest);
    if (!move) return;
    // Umwandlung: standardmäßig Dame.
    this.onMove(`${orig}${dest}${move.promotion ? "q" : ""}`);
  }

  setOrientation(o: "w" | "b") {
    this.orientation = o;
    this.cg.set({ orientation: o === "w" ? "white" : "black" });
  }

  setPosition(fen: string, lastMove: [Square, Square] | null) {
    this.fen = fen;
    const chess = new Chess(fen);
    const turn = chess.turn() === "w" ? "white" : "black";
    this.cg.set({
      fen,
      turnColor: turn,
      lastMove: lastMove ?? undefined,
      check: chess.inCheck() ? turn : false,
      movable: { color: chess.isGameOver() ? undefined : turn, dests: destsOf(chess) },
    });
    this.cg.setAutoShapes([]);
  }

  setArrows(arrows: Arrow[]) {
    const shapes: DrawShape[] = arrows.map((a) => ({ orig: a.from, dest: a.to, brush: a.brush }));
    this.cg.setAutoShapes(shapes);
  }
}
