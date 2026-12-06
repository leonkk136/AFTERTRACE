// Spielerprofil: alles, was die Vorschläge auf dich zuschneidet.

export interface Profile {
  /** Deine ungefähre Wertung (Elo/Lichess). Bestimmt, wie "spielbar" eine Linie für dich ist. */
  myRating: number;
  /** Wertung des Gegners. Je schwächer, desto eher lohnen sich Fallen und Komplikationen. */
  opponentRating: number;
  /** 0 = solide/positionell, 100 = Angriff/Taktik. */
  style: number;
  /** 0 = nur objektiv sichere Züge, 100 = bereit, deutlich Bewertung für Chancen zu opfern. */
  risk: number;
  /** Analyse-Tiefe der Engine (höher = genauer, langsamer). */
  depth: number;
  /** Deine Farbe – bestimmt Brettausrichtung und wessen Wertung für die Seite am Zug gilt. */
  myColor: "w" | "b";
}

export const DEFAULT_PROFILE: Profile = {
  myColor: "w",
  myRating: 1500,
  opponentRating: 1500,
  style: 50,
  risk: 40,
  depth: 14,
};

const KEY = "chess-coach.profile.v1";

export function loadProfile(): Profile {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULT_PROFILE, ...JSON.parse(raw) };
  } catch {
    /* ignorieren */
  }
  return { ...DEFAULT_PROFILE };
}

export function saveProfile(p: Profile) {
  localStorage.setItem(KEY, JSON.stringify(p));
}
