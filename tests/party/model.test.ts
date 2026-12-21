import { describe, it, expect } from "vitest";
import { hpStateFor, partyMaxHp, summarizeCharacter } from "../../src/party/model.js";
import type { DdbCharacter } from "../../src/types/character.js";

function char(overrides: Record<string, unknown> = {}): DdbCharacter {
  return {
    id: 7,
    name: "Zed",
    race: { fullName: "Hill Dwarf", baseRaceName: "Dwarf", isHomebrew: false, racialTraits: [] },
    classes: [{ id: 1, definition: { id: 1, name: "Cleric" }, subclassDefinition: null, level: 4, isStartingClass: true, classFeatures: [] }],
    stats: [{ id: 3, value: 14 }],
    bonusStats: [],
    overrideStats: [],
    modifiers: {},
    baseHitPoints: 26,
    bonusHitPoints: null,
    overrideHitPoints: null,
    removedHitPoints: 0,
    temporaryHitPoints: 0,
    ...overrides,
  } as unknown as DdbCharacter;
}

describe("hpStateFor", () => {
  it.each([
    [40, 40, "healthy"],
    [39, 40, "hurt"],
    [21, 40, "hurt"],
    [20, 40, "bloodied"],
    [11, 40, "bloodied"],
    [10, 40, "critical"],
    [1, 40, "critical"],
    [0, 40, "down"],
    [-3, 40, "down"],
  ])("%i of %i is %s", (current, max, expected) => {
    expect(hpStateFor(current, max)).toBe(expected);
  });
});

describe("partyMaxHp", () => {
  it("adds the Constitution modifier per level", () => {
    expect(partyMaxHp(char())).toBe(26 + 2 * 4);
  });

  it("adds per-level hit point bonuses such as Dwarven Toughness", () => {
    const modifiers = { race: [{ type: "bonus", subType: "hit-points-per-level", value: 1 }] };
    expect(partyMaxHp(char({ modifiers }))).toBe(26 + 3 * 4);
  });

  it("uses the override when set", () => {
    expect(partyMaxHp(char({ overrideHitPoints: 50 }))).toBe(50);
  });
});

describe("summarizeCharacter", () => {
  it("builds a card without hit point numbers", () => {
    const member = summarizeCharacter(
      char({
        removedHitPoints: 20,
        decorations: { avatarUrl: "https://example.com/zed.png" },
        conditions: [{ id: 10, level: null }, { id: 15, level: 2 }],
        inspiration: true,
      }),
      "doug",
    );
    expect(member).toMatchObject({
      id: 7,
      name: "Zed",
      player: "doug",
      race: "Hill Dwarf",
      classes: "Cleric 4",
      level: 4,
      portraitUrl: "https://example.com/zed.png",
      hpState: "bloodied",
      inspiration: true,
      conditions: [
        { id: 10, name: "Poisoned", level: null },
        { id: 15, name: "Exhaustion", level: 2 },
      ],
    });
    expect(JSON.stringify(member)).not.toMatch(/hitPoints|removed/i);
  });
});

describe("characterStats", () => {
  it("works out abilities, saves and skills with their bonuses", async () => {
    const { characterStats } = await import("../../src/party/model.js");
    const c = char({
      stats: [
        { id: 1, value: 14 }, { id: 2, value: 10 }, { id: 3, value: 14 },
        { id: 4, value: 10 }, { id: 5, value: 16 }, { id: 6, value: 12 },
      ],
      modifiers: {
        class: [
          { type: "proficiency", subType: "wisdom-saving-throws", value: null },
          { type: "proficiency", subType: "insight", value: null },
          { type: "expertise", subType: "religion", value: null },
        ],
        item: [{ type: "bonus", subType: "saving-throws", value: 1 }],
      },
    });
    const stats = characterStats(c);
    expect(stats.proficiencyBonus).toBe(2);
    const wis = stats.abilities[4];
    expect(wis).toMatchObject({ abbr: "WIS", score: 16, mod: 3, saveProficient: true, save: 3 + 2 + 1 });
    expect(stats.abilities[0].save).toBe(2 + 1);
    const skill = (n: string) => stats.skills.find((s) => s.name === n)!;
    expect(skill("Insight")).toMatchObject({ bonus: 5, proficiency: "proficient" });
    expect(skill("Religion")).toMatchObject({ bonus: 4, proficiency: "expertise" });
    expect(skill("Perception")).toMatchObject({ bonus: 3, proficiency: "none" });
    expect(stats.passivePerception).toBe(13);
  });
});
