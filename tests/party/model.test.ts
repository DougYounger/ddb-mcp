import { describe, it, expect } from "vitest";
import { hpStateFor, summarizeCharacter } from "../../src/party/model.js";
import { calculateMaxHp } from "../../src/utils/character-calculations.js";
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

describe("calculateMaxHp", () => {
  it("adds the Constitution modifier per level", () => {
    expect(calculateMaxHp(char())).toBe(26 + 2 * 4);
  });

  it("adds per-level hit point bonuses such as Dwarven Toughness", () => {
    const modifiers = { race: [{ type: "bonus", subType: "hit-points-per-level", value: 1 }] };
    expect(calculateMaxHp(char({ modifiers }))).toBe(26 + 3 * 4);
  });

  it("uses the override when set", () => {
    expect(calculateMaxHp(char({ overrideHitPoints: 50 }))).toBe(50);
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
  });
});

describe("AC and spellcasting", () => {
  const wis16 = [{ id: 2, value: 14 }, { id: 3, value: 14 }, { id: 5, value: 16 }];
  const item = (id: number, type: string, extra: Record<string, unknown> = {}, def: Record<string, unknown> = {}) => ({
    id, equipped: true, quantity: 1, ...extra, definition: { id, name: `Item ${id}`, type, ...def },
  });
  const stats = async (overrides: Record<string, unknown>) =>
    (await import("../../src/party/model.js")).characterStats(char({ stats: wis16, ...overrides }));

  it("adds armor, shield and only the magic items in use", async () => {
    const inventory = [
      item(1, "Heavy Armor", {}, { armorClass: 16 }),
      item(2, "Shield", {}, { armorClass: 2 }),
      item(3, "Ring", { isAttuned: true }, { canAttune: true }),
      item(4, "Wondrous item", { isAttuned: false }, { canAttune: true }),
      item(5, "Wondrous item", { equipped: false }),
    ];
    const bonus = (componentId: number, subType: string) => ({ type: "bonus", subType, value: 1, componentId });
    const modifiers = {
      item: [3, 4, 5].flatMap((id) => [bonus(id, "armor-class"), bonus(id, "saving-throws")]),
      class: [{ type: "bonus", subType: "unarmored-armor-class", value: 5 }],
    };
    const s = await stats({ inventory, modifiers });
    expect(s.ac).toBe(16 + 2 + 1);
    expect(s.abilities[4].save).toBe(3 + 1);
  });

  it("counts armor and shields that the sheet gives no type", async () => {
    const mail = item(1, "", {}, { armorClass: 14, armorTypeId: 2, filterType: "Armor" });
    const shield = item(2, "", {}, { armorClass: 2, armorTypeId: 4, filterType: "Armor" });
    expect((await stats({ inventory: [mail, shield] })).ac).toBe(14 + 2 + 2);
    const plate = { ...item(3, "", {}, { armorClass: 18, armorTypeId: 3 }), definition: { id: 3, name: "Plate", type: null, armorClass: 18, armorTypeId: 3 } };
    // Only the best armor counts when two are marked as equipped.
    expect((await stats({ inventory: [plate, mail, shield] })).ac).toBe(18 + 2);
  });

  it("uses Dexterity without armor, and manual changes from the sheet", async () => {
    expect((await stats({ inventory: [] })).ac).toBe(12);
    expect((await stats({ inventory: [], characterValues: [{ typeId: 3, value: 2 }] })).ac).toBe(14);
    expect((await stats({ inventory: [], characterValues: [{ typeId: 1, value: 21 }] })).ac).toBe(21);
  });

  it("works out spell modifier, attack and save DC", async () => {
    const modifiers = { item: [{ type: "bonus", subType: "spell-save-dc", value: 1 }] };
    expect((await stats({ modifiers })).spellcasting).toEqual([
      { className: "Cleric", ability: "WIS", mod: 3, attack: 5, saveDc: 14 },
    ]);
  });

  it("leaves spellcasting empty for a class without it", async () => {
    const classes = [{ id: 1, definition: { id: 1, name: "Fighter" }, subclassDefinition: null, level: 4, isStartingClass: true, classFeatures: [] }];
    expect((await stats({ classes })).spellcasting).toEqual([]);
  });

  it("uses an item that sets an ability score", async () => {
    const modifiers = { item: [{ type: "set", subType: "wisdom-score", value: 19 }] };
    expect((await stats({ modifiers })).abilities[4]).toMatchObject({ score: 19, mod: 4 });
  });
});

describe("movement speed", () => {
  const race = (fullName: string, normal: Record<string, number>) => ({ fullName, weightSpeeds: { normal } });
  const plate = [{ id: 1, equipped: true, quantity: 1, definition: { id: 1, name: "Plate", type: "Heavy Armor", armorClass: 18, strengthRequirement: 15 } }];
  const speeds = async (overrides: Record<string, unknown>) =>
    (await import("../../src/party/model.js")).characterStats(char({ stats: [{ id: 1, value: 10 }], ...overrides })).speeds;

  it("slows a weak character in heavy armor, but not a dwarf", async () => {
    expect(await speeds({ race: race("Hill Dwarf", { walk: 25 }), inventory: plate })).toEqual([{ kind: "walk", feet: 25 }]);
    expect(await speeds({ race: race("Human", { walk: 30 }), inventory: plate })).toEqual([{ kind: "walk", feet: 20 }]);
  });

  it("adds bonuses, and a flying speed equal to walking speed", async () => {
    const modifiers = {
      feat: [{ type: "bonus", subType: "speed", value: 10 }],
      race: [{ type: "set", subType: "innate-speed-flying", value: null }],
    };
    expect(await speeds({ race: race("Aarakocra", { walk: 30, fly: 0 }), modifiers })).toEqual([
      { kind: "walk", feet: 40 },
      { kind: "fly", feet: 40 },
    ]);
  });

  it("uses a speed typed in on the sheet", async () => {
    expect(await speeds({ race: race("Human", { walk: 30 }), customSpeeds: [{ movementId: 1, distance: 45 }] })).toEqual([{ kind: "walk", feet: 45 }]);
  });
});
