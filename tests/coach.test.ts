import { describe, expect, it } from "vitest";
import { coach, missRate, winProb } from "../src/coach";
import { parseInfo, type EngineLine } from "../src/engine";
import { baitIdeas, moveFeatures } from "../src/features";
import { DEFAULT_PROFILE, type Profile } from "../src/profile";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const line = (multipv: number, cp: number, pv: string[]): EngineLine => ({ multipv, depth: 12, score: { cp }, pv });

describe("parseInfo", () => {
  it("liest cp, multipv und pv", () => {
    const l = parseInfo("info depth 12 seldepth 18 multipv 2 score cp -35 nodes 1000 nps 1 pv e7e5 g1f3 b8c6");
    expect(l).toEqual({ depth: 12, multipv: 2, score: { cp: -35 }, pv: ["e7e5", "g1f3", "b8c6"] });
  });
  it("liest Matt und ignoriert Schranken", () => {
    expect(parseInfo("info depth 5 multipv 1 score mate 3 pv d1h5")?.score).toEqual({ mate: 3 });
    expect(parseInfo("info depth 5 multipv 1 score cp 20 lowerbound pv e2e4")).toBeNull();
  });
});

describe("winProb / missRate", () => {
  it("ist symmetrisch und monoton", () => {
    expect(winProb({ cp: 0 })).toBeCloseTo(0.5);
    expect(winProb({ cp: 300 })).toBeGreaterThan(0.7);
    expect(winProb({ cp: 300 }) + winProb({ cp: -300 })).toBeCloseTo(1);
    expect(winProb({ mate: 2 })).toBe(1);
  });
  it("schwächere Spieler patzen öfter", () => {
    expect(missRate(800)).toBeGreaterThan(missRate(1500));
    expect(missRate(1500)).toBeGreaterThan(missRate(2500));
  });
});

describe("moveFeatures", () => {
  it("erkennt ein Läuferopfer auf h7 mit Schach", () => {
    // Klassisches Muster: Lxh7+ (Läufer d3 schlägt h7, Turm deckt nicht, König schlägt zurück).
    const fen = "r1bq1rk1/pppn1ppp/4pn2/3p4/1b1P4/2NBPN2/PPP2PPP/R1BQK2R w KQ - 0 7";
    const f = moveFeatures(fen, "d3h7")!;
    expect(f.isCheck).toBe(true);
    expect(f.isSacrifice).toBe(true);
    expect(f.aggression).toBeGreaterThan(0.6);
  });
  it("erkennt Rochade als ruhig", () => {
    const fen = "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4";
    const f = moveFeatures(fen, "e1g1")!;
    expect(f.isCastle).toBe(true);
    expect(f.calm).toBeGreaterThan(f.aggression);
  });
});

describe("coach", () => {
  // Zwei Kandidaten: d2d4 objektiv minimal besser, aber nach f2f4 muss der Gegner einen
  // einzigen Zug finden (großer Abstand zwischen bester und zweitbester Antwort).
  const inputs = () => [
    { line: line(1, 30, ["d2d4"]), replies: [line(1, -30, ["d7d5"]), line(2, -35, ["g8f6"]), line(3, -40, ["e7e6"])] },
    { line: line(2, 0, ["f2f4"]), replies: [line(1, 0, ["e7e5"]), line(2, -250, ["g8f6"]), line(3, -260, ["d7d5"])] },
  ];
  const prof = (over: Partial<Profile>): Profile => ({ ...DEFAULT_PROFILE, ...over });

  it("Engine-Bester bleibt immer der erste Kandidat", () => {
    const s = coach(START, inputs(), prof({}))!;
    expect(s.best.san).toBe("d4");
  });

  it("gegen schwache Gegner mit Risikobereitschaft wird der Fallen-Zug bevorzugt", () => {
    const s = coach(START, inputs(), prof({ opponentRating: 800, risk: 80, style: 80 }))!;
    expect(s.forYou.san).toBe("f4");
    expect(s.forYou.reasons.join(" ")).toMatch(/muss e5 finden/);
  });

  it("gegen starke Gegner mit wenig Risiko bleibt es beim soliden Bestzug", () => {
    const s = coach(START, inputs(), prof({ opponentRating: 2600, risk: 10, style: 20 }))!;
    expect(s.forYou.san).toBe("d4");
  });

  it("respektiert die Risikogrenze", () => {
    const big = [
      { line: line(1, 100, ["d2d4"]) },
      { line: line(2, -300, ["f2f4"]), replies: [line(1, 300, ["e7e5"]), line(2, -900, ["g8f6"])] },
    ];
    const s = coach(START, big, prof({ opponentRating: 600, risk: 0 }))!;
    expect(s.forYou.san).toBe("d4");
    expect(s.all.find((m) => m.san === "f4")!.allowed).toBe(false);
  });
});

describe("Alternativen zum Engine-Zug", () => {
  it("zeigt einen objektiv schwächeren, aber gefährlichen Zug als Angriff", () => {
    // Läuferopfer auf h7: kostet ~8 % Gewinnchance, aber der Gegner muss genau Kxh7 finden.
    const fen = "r1bq1rk1/pppn1ppp/4pn2/3p4/1b1P4/2NBPN2/PPP2PPP/R1BQK2R w KQ - 0 7";
    const inputs = [
      { line: line(1, 40, ["e1g1"]), replies: [line(1, -40, ["c7c5"]), line(2, -45, ["b7b6"])] },
      { line: line(2, -60, ["d3h7"]), replies: [line(1, 60, ["g8h7"]), line(2, -500, ["g8h8"])] },
    ];
    const s = coach(fen, inputs, { ...DEFAULT_PROFILE, opponentRating: 1000, risk: 50 })!;
    const alt = [s.attack, ...s.alts].filter(Boolean).map((m) => m!.san);
    expect(alt).toContain("Bxh7+");
    const m = s.all.find((x) => x.san === "Bxh7+")!;
    expect(m.loss).toBeGreaterThan(0.05);
    expect(m.reasons[0]).toMatch(/Objektiv schwächer/);
  });
});

describe("Köder", () => {
  // Nach 1.e4 e5 2.Nf3 Nc6 3.Bc4 – Schwarz am Zug. 3...Nd4!? lässt e5 scheinbar hängen:
  // 4.Nxe5? Qg5! und Weiß bekommt große Probleme.
  const FEN = "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3";

  it("findet Nd4 mit dem verlockenden Nxe5", () => {
    const ideas = baitIdeas(FEN, 10);
    expect(ideas).toContainEqual(expect.objectContaining({ move: "c6d4", capture: "f3e5", temptation: 1, fresh: true }));
  });

  it("wählt den Köder für risikofreudige Spieler gegen schwächere Gegner", () => {
    const inputs = [
      { line: line(1, -20, ["g8f6"]), replies: [line(1, 20, ["d2d3"]), line(2, 10, ["b1c3"])] },
      { line: line(2, -40, ["f8c5"]), replies: [line(1, 40, ["c2c3"]), line(2, 30, ["e1g1"])] },
      {
        line: line(3, -90, ["c6d4"]),
        replies: [line(1, 90, ["f3d4"]), line(2, 60, ["e1g1"])],
        bait: { capture: "f3e5", temptation: 1, punish: line(1, 250, ["d8g5"]) },
      },
    ];
    const s = coach(FEN, inputs, { ...DEFAULT_PROFILE, myColor: "b", opponentRating: 1100, risk: 70 })!;
    expect(s.bait?.san).toBe("Nd4");
    expect(s.bait?.bait?.captureSan).toBe("Nxe5");
    expect(s.bait?.bait?.punishSan).toBe("Qg5");
    expect(s.bait?.reasons.join(" ")).toMatch(/Bauern auf e5 stehen. Nxe5/);
  });

  it("ignoriert Köder, wenn Schlagen gar kein Fehler ist", () => {
    const inputs = [
      { line: line(1, -20, ["g8f6"]) },
      { line: line(2, -300, ["c6d4"]), bait: { capture: "f3e5", temptation: 1, punish: line(1, -320, ["d8g5"]) } },
    ];
    const s = coach(FEN, inputs, { ...DEFAULT_PROFILE, myColor: "b", risk: 100 })!;
    expect(s.bait).toBeUndefined();
  });
});
