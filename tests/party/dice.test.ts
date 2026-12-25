import { describe, it, expect } from "vitest";
import { CONDITIONS, EFFECTS } from "../../src/party/effects.js";
// @ts-expect-error the page's scripts are plain JavaScript
import { DICE, effectNotes, formula, rollDie, rollMode, rollPool } from "../../party-ui/dice.js";

/** Rolls the given numbers in order. */
const fixed = (...values: number[]) => () => values.shift()!;

describe("rollDie", () => {
  it("gives every face about equally often, and nothing else", () => {
    for (const sides of DICE as number[]) {
      const perFace = 1000;
      const counts = new Map<number, number>();
      for (let i = 0; i < sides * perFace; i++) {
        const value = rollDie(sides);
        counts.set(value, (counts.get(value) ?? 0) + 1);
      }
      expect([...counts.keys()].sort((a, b) => a - b)).toEqual(Array.from({ length: sides }, (_, i) => i + 1));
      // More than 6 standard deviations away, so a fair die won't fail this.
      for (const count of counts.values()) expect(Math.abs(count - perFace)).toBeLessThan(200);
    }
  });
});

describe("rollPool", () => {
  it("adds every die and the modifier", () => {
    const result = rollPool({ 6: 2, 4: 1 }, { modifier: -2, roll: fixed(3, 5, 6) });
    expect(result.dice.map((d: { sides: number; value: number }) => [d.sides, d.value])).toEqual([[4, 3], [6, 5], [6, 6]]);
    expect(result.total).toBe(12);
  });

  it("keeps the better d20 with advantage and the worse with disadvantage", () => {
    const kept = (mode: string, ...rolls: number[]) => rollPool({ 20: 1 }, { modifier: 5, mode, roll: fixed(...rolls) }).total;
    expect(kept("advantage", 4, 17)).toBe(22);
    expect(kept("advantage", 17, 4)).toBe(22);
    expect(kept("disadvantage", 4, 17)).toBe(9);
    expect(kept("normal", 4, 17)).toBe(9);
    expect(rollPool({ 20: 1 }, { mode: "advantage", roll: fixed(8, 8) }).total).toBe(8);
  });

  it("marks a natural 20 or 1 only for a lone d20 that counts", () => {
    expect(rollPool({ 20: 1 }, { roll: fixed(20) }).natural).toBe(20);
    expect(rollPool({ 20: 1 }, { mode: "advantage", roll: fixed(1, 9) }).natural).toBeNull();
    expect(rollPool({ 20: 2 }, { mode: "advantage", roll: fixed(20, 1) })).toMatchObject({ natural: null, total: 21 });
  });
});

describe("formula", () => {
  it("lists the dice and modifier", () => {
    expect(formula({ 20: 1, 6: 2, 8: 0 }, -1)).toBe("2d6 + 1d20 − 1");
    expect(formula({ 100: 1 })).toBe("1d100");
    expect(formula({})).toBe("");
  });
});

describe("rollMode", () => {
  const note = (mode: string, when: string | null = null) => ({ mode, source: "X", when });

  it("cancels out however many there are, and leaves situational ones to the player", () => {
    expect(rollMode([])).toEqual({ mode: "normal", canceled: false });
    expect(rollMode([note("advantage")]).mode).toBe("advantage");
    expect(rollMode([note("advantage"), note("advantage"), note("disadvantage")])).toEqual({ mode: "normal", canceled: true });
    expect(rollMode([note("advantage", "Against poison")]).mode).toBe("normal");
  });

  it("counts the mode picked by hand", () => {
    expect(rollMode([], "advantage").mode).toBe("advantage");
    expect(rollMode([note("disadvantage")], "advantage")).toEqual({ mode: "normal", canceled: true });
    expect(rollMode([note("disadvantage")], "disadvantage").mode).toBe("disadvantage");
  });
});

describe("effectNotes", () => {
  const notes = (id: string, on: string, ability: string, level: number | null = null) =>
    effectNotes([{ def: [...EFFECTS, ...CONDITIONS].find((e) => e.id === id), level }], on, ability);

  it("knows which rolls conditions and spells change", () => {
    expect(notes("poisoned", "check", "WIS")).toEqual([{ mode: "disadvantage", source: "Poisoned", when: null }]);
    expect(notes("poisoned", "save", "WIS")).toEqual([]);
    expect(notes("haste", "save", "DEX")[0].mode).toBe("advantage");
    expect(notes("haste", "save", "STR")).toEqual([]);
    expect(notes("frightened", "check", "STR")[0].when).toMatch(/in sight/);
  });

  it("adds saves from exhaustion level 3", () => {
    expect(notes("exhaustion", "check", "STR")).toHaveLength(1);
    expect(notes("exhaustion", "save", "STR", 2)).toHaveLength(0);
    expect(notes("exhaustion", "save", "STR", 3)).toHaveLength(1);
  });
});
