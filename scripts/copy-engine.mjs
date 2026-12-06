// Kopiert die Stockfish-WASM-Engine (lite, single-threaded) nach public/engine,
// damit sie als Web Worker geladen werden kann – ohne Cross-Origin-Isolation.
import { copyFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "stockfish", "bin");
const dest = join(root, "public", "engine");

if (!existsSync(src)) {
  console.warn("[copy-engine] stockfish nicht installiert – übersprungen.");
  process.exit(0);
}
mkdirSync(dest, { recursive: true });
for (const f of ["stockfish-19-lite-single.js", "stockfish-19-lite-single.wasm"]) {
  copyFileSync(join(src, f), join(dest, f));
}
console.log("[copy-engine] Stockfish nach public/engine kopiert.");
