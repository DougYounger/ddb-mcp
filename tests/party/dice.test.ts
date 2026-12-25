import { describe, it, expect } from "vitest";
// @ts-expect-error the page's scripts are plain JavaScript
import { DICE, formula, rollDie, rollPool } from "../../party-ui/dice.js";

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
