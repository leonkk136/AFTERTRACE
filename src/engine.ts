// Dünner UCI-Wrapper um Stockfish (WASM) im Web Worker.
// Eine Analyse läuft immer allein; neue Anfragen warten, bis die vorige fertig ist.

export interface Score {
  /** Centipawns aus Sicht der Seite am Zug (undefined bei Matt). */
  cp?: number;
  /** Matt in n Zügen aus Sicht der Seite am Zug (negativ = wird mattgesetzt). */
  mate?: number;
}

export interface EngineLine {
  multipv: number;
  depth: number;
  score: Score;
  /** Hauptvariante in UCI-Notation, z. B. ["e2e4", "e7e5"]. */
  pv: string[];
}

export interface AnalyseOptions {
  depth: number;
  multipv: number;
  /** Nur diese Züge (UCI) untersuchen – auch solche, die die Engine selbst nie vorschlagen würde. */
  searchmoves?: string[];
}

type Listener = (line: string) => void;

export class Engine {
  private worker: Worker;
  private listeners = new Set<Listener>();
  private queue: Promise<unknown> = Promise.resolve();
  private ready: Promise<void>;
  private generation = 0;

  constructor(url = `${import.meta.env.BASE_URL}engine/stockfish-19-lite-single.js`) {
    this.worker = new Worker(url);
    this.worker.onmessage = (e: MessageEvent) => {
      const text = typeof e.data === "string" ? e.data : String(e.data);
      for (const l of text.split("\n")) for (const fn of this.listeners) fn(l);
    };
    this.ready = this.handshake();
  }

  private send(cmd: string) {
    this.worker.postMessage(cmd);
  }

  private waitFor(pred: (line: string) => boolean): Promise<string> {
    return new Promise((resolve) => {
      const fn: Listener = (l) => {
        if (pred(l)) {
          this.listeners.delete(fn);
          resolve(l);
        }
      };
      this.listeners.add(fn);
    });
  }

  private async handshake() {
    const ok = this.waitFor((l) => l === "uciok");
    this.send("uci");
    await ok;
    const ready = this.waitFor((l) => l === "readyok");
    this.send("isready");
    await ready;
  }

  /** Bricht alle wartenden Analysen ab (die laufende wird gestoppt). */
  cancelAll() {
    this.generation++;
    this.send("stop");
  }

  /**
   * Analysiert eine Stellung. onUpdate liefert Zwischenstände (pro Tiefe).
   * Resolved mit den Linien der letzten vollständigen Tiefe, oder null, wenn abgebrochen.
   */
  analyse(
    fen: string,
    opts: AnalyseOptions,
    onUpdate?: (lines: EngineLine[]) => void,
  ): Promise<EngineLine[] | null> {
    const gen = this.generation;
    const run = async (): Promise<EngineLine[] | null> => {
      await this.ready;
      if (gen !== this.generation) return null;

      const lines = new Map<number, EngineLine>();
      let completed: EngineLine[] = [];
      let currentDepth = 0;

      const flush = () => {
        const arr = [...lines.values()].sort((a, b) => a.multipv - b.multipv);
        if (arr.length) {
          completed = arr;
          onUpdate?.(arr);
        }
      };

      const listener: Listener = (l) => {
        const info = parseInfo(l);
        if (!info) return;
        if (info.depth > currentDepth) {
          if (currentDepth > 0) flush();
          currentDepth = info.depth;
        }
        lines.set(info.multipv, info);
      };
      this.listeners.add(listener);

      const done = this.waitFor((l) => l.startsWith("bestmove"));
      this.send(`setoption name MultiPV value ${opts.multipv}`);
      this.send(`position fen ${fen}`);
      const sm = opts.searchmoves?.length ? ` searchmoves ${opts.searchmoves.join(" ")}` : "";
      this.send(`go depth ${opts.depth}${sm}`);
      await done;
      this.listeners.delete(listener);

      // Letzte Tiefe übernehmen, falls sie vollständig ist.
      const last = [...lines.values()].sort((a, b) => a.multipv - b.multipv);
      if (last.length >= completed.length && last.every((x) => x.depth === currentDepth)) {
        completed = last;
      }
      if (gen !== this.generation) return null;
      return completed;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }

  terminate() {
    this.worker.terminate();
  }
}

export function parseInfo(line: string): EngineLine | null {
  if (!line.startsWith("info ") || !line.includes(" pv ")) return null;
  if (line.includes(" lowerbound") || line.includes(" upperbound")) return null;
  const tok = line.split(/\s+/);
  let depth = 0;
  let multipv = 1;
  const score: Score = {};
  let pv: string[] = [];
  for (let i = 1; i < tok.length; i++) {
    switch (tok[i]) {
      case "depth":
        depth = Number(tok[++i]);
        break;
      case "multipv":
        multipv = Number(tok[++i]);
        break;
      case "score": {
        const kind = tok[++i];
        const v = Number(tok[++i]);
        if (kind === "cp") score.cp = v;
        else if (kind === "mate") score.mate = v;
        break;
      }
      case "pv":
        pv = tok.slice(i + 1);
        i = tok.length;
        break;
    }
  }
  if (!pv.length || (score.cp === undefined && score.mate === undefined)) return null;
  return { depth, multipv, score, pv };
}
