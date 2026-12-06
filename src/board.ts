// Einfaches Schachbrett mit Klick-Zügen und Pfeilen (ohne externe Abhängigkeiten).
import { Chess, type Square } from "chess.js";

const GLYPH: Record<string, string> = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };
const FILES = "abcdefgh";

export interface Arrow {
  from: Square;
  to: Square;
  color: string;
  label?: string;
}

export class Board {
  private el: HTMLElement;
  private svg: SVGSVGElement;
  private squares = new Map<Square, HTMLElement>();
  private fen = new Chess().fen();
  private selected: Square | null = null;
  private lastMove: [Square, Square] | null = null;
  orientation: "w" | "b" = "w";
  onMove: (uci: string) => void = () => {};

  constructor(container: HTMLElement) {
    this.el = document.createElement("div");
    this.el.className = "board";
    container.appendChild(this.el);
    this.svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.svg.setAttribute("viewBox", "0 0 8 8");
    this.svg.classList.add("arrows");
    container.appendChild(this.svg);
    this.build();
  }

  private build() {
    this.el.innerHTML = "";
    this.squares.clear();
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const file = this.orientation === "w" ? f : 7 - f;
        const rank = this.orientation === "w" ? 7 - r : r;
        const sq = `${FILES[file]}${rank + 1}` as Square;
        const d = document.createElement("div");
        d.className = `sq ${(file + rank) % 2 ? "light" : "dark"}`;
        d.dataset.sq = sq;
        if (f === 0) d.dataset.rank = String(rank + 1);
        if (r === 7) d.dataset.file = FILES[file];
        d.addEventListener("click", () => this.click(sq));
        this.el.appendChild(d);
        this.squares.set(sq, d);
      }
    }
  }

  setOrientation(o: "w" | "b") {
    if (o === this.orientation) return;
    this.orientation = o;
    this.build();
    this.render();
  }

  setPosition(fen: string, lastMove: [Square, Square] | null) {
    this.fen = fen;
    this.lastMove = lastMove;
    this.selected = null;
    this.render();
  }

  private render() {
    const chess = new Chess(this.fen);
    const targets = new Set<string>();
    if (this.selected) for (const m of chess.moves({ square: this.selected, verbose: true })) targets.add(m.to);
    const checkSq = chess.inCheck()
      ? chess.board().flat().find((p) => p && p.type === "k" && p.color === chess.turn())?.square
      : undefined;
    for (const [sq, d] of this.squares) {
      const p = chess.get(sq);
      d.textContent = p ? GLYPH[p.type] : "";
      d.classList.toggle("white", p?.color === "w");
      d.classList.toggle("black", p?.color === "b");
      d.classList.toggle("selected", sq === this.selected);
      d.classList.toggle("target", targets.has(sq));
      d.classList.toggle("capture", targets.has(sq) && !!p);
      d.classList.toggle("last", !!this.lastMove && (this.lastMove[0] === sq || this.lastMove[1] === sq));
      d.classList.toggle("check", sq === checkSq);
    }
  }

  private click(sq: Square) {
    const chess = new Chess(this.fen);
    const p = chess.get(sq);
    if (this.selected) {
      const move = chess.moves({ square: this.selected, verbose: true }).find((m) => m.to === sq);
      if (move) {
        // Umwandlung: standardmäßig Dame.
        const uci = `${move.from}${move.to}${move.promotion ? "q" : ""}`;
        this.selected = null;
        this.onMove(uci);
        return;
      }
    }
    this.selected = p && p.color === chess.turn() && sq !== this.selected ? sq : null;
    this.render();
  }

  private center(sq: Square): [number, number] {
    const f = sq.charCodeAt(0) - 97;
    const r = Number(sq[1]) - 1;
    return this.orientation === "w" ? [f + 0.5, 7 - r + 0.5] : [7 - f + 0.5, r + 0.5];
  }

  setArrows(arrows: Arrow[]) {
    const ns = "http://www.w3.org/2000/svg";
    this.svg.innerHTML = "";
    const defs = document.createElementNS(ns, "defs");
    this.svg.appendChild(defs);
    arrows.forEach((a, i) => {
      const id = `ah${i}`;
      const marker = document.createElementNS(ns, "marker");
      marker.setAttribute("id", id);
      marker.setAttribute("markerWidth", "4");
      marker.setAttribute("markerHeight", "4");
      marker.setAttribute("refX", "2.2");
      marker.setAttribute("refY", "2");
      marker.setAttribute("orient", "auto");
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", "M0,0 L4,2 L0,4 z");
      path.setAttribute("fill", a.color);
      marker.appendChild(path);
      defs.appendChild(marker);

      const [x1, y1] = this.center(a.from);
      const [x2, y2] = this.center(a.to);
      const len = Math.hypot(x2 - x1, y2 - y1);
      const k = (len - 0.35) / len;
      const line = document.createElementNS(ns, "line");
      line.setAttribute("x1", String(x1));
      line.setAttribute("y1", String(y1));
      line.setAttribute("x2", String(x1 + (x2 - x1) * k));
      line.setAttribute("y2", String(y1 + (y2 - y1) * k));
      line.setAttribute("stroke", a.color);
      line.setAttribute("stroke-width", "0.16");
      line.setAttribute("stroke-linecap", "round");
      line.setAttribute("opacity", "0.85");
      line.setAttribute("marker-end", `url(#${id})`);
      this.svg.appendChild(line);
    });
  }
}
