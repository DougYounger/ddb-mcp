import { describe, it, expect } from "vitest";
import { applyHpChange, parseHpChange } from "../../src/utils/hit-points.js";

const hp = { current: 30, max: 40, temp: 5 };

describe("applyHpChange", () => {
  it.each([
    ["damage within temporary HP", { kind: "damage", amount: 3 }, { current: 30, max: 40, temp: 2 }],
    ["damage past temporary HP", { kind: "damage", amount: 12 }, { current: 23, max: 40, temp: 0 }],
    ["damage past 0", { kind: "damage", amount: 500 }, { current: 0, max: 40, temp: 0 }],
    ["healing", { kind: "heal", amount: 4 }, { current: 34, max: 40, temp: 5 }],
    ["healing past the maximum", { kind: "heal", amount: 50 }, { current: 40, max: 40, temp: 5 }],
    ["temporary HP, which replaces what was there", { kind: "temp", amount: 8 }, { current: 30, max: 40, temp: 8 }],
  ] as const)("%s", (_, change, expected) => {
    expect(applyHpChange(hp, change)).toEqual(expected);
  });
});

describe("parseHpChange", () => {
  it.each([[{ kind: "damage", amount: 0 }], [{ kind: "heal", amount: -3 }], [{ kind: "heal", amount: 1.5 }], [{ kind: "temp", amount: "4" }], [{ kind: "max", amount: 4 }], [null]])(
    "refuses %j", (raw) => expect(() => parseHpChange(raw)).toThrow());
  it("lets temporary HP be cleared", () => expect(parseHpChange({ kind: "temp", amount: 0 })).toEqual({ kind: "temp", amount: 0 }));
});
