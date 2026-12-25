import { describe, it, expect } from "vitest";
import { characterStats } from "../../src/party/model.js";
import type { DdbCharacter } from "../../src/types/character.js";

const adv = (subType: string, componentId = 0, extra: Record<string, unknown> = {}) => ({ type: "advantage", subType, componentId, value: null, ...extra });
const armor = (overrides: Record<string, unknown> = {}, equipped = true) =>
  ({ equipped, definition: { id: 50, name: "Scale Mail", type: "Medium Armor", armorClass: 14, armorTypeId: 2, stealthCheck: 2, ...overrides } });

function stats(overrides: Record<string, unknown>) {
  const s = characterStats({
    classes: [{ id: 1, level: 5, definition: { name: "Cleric" }, subclassDefinition: null, classFeatures: [] }],
    race: { fullName: "Hill Dwarf", racialTraits: [{ definition: { id: 9, name: "Dwarven Resilience" } }] },
    feats: [], stats: [], bonusStats: [], overrideStats: [], inventory: [], modifiers: {}, ...overrides,
  } as unknown as DdbCharacter);
  return {
    skill: (name: string) => s.skills.find((x) => x.name === name)!.notes,
    ability: (abbr: string) => s.abilities.find((x) => x.abbr === abbr)!,
  };
}

describe("advantage and disadvantage from the sheet", () => {
  it("matches one skill, one ability's checks, or all checks", () => {
    const s = stats({ modifiers: { feat: [adv("perception"), adv("strength-ability-checks")], class: [adv("ability-checks")] } });
    expect(s.skill("Perception")).toHaveLength(2);
    expect(s.skill("Athletics")).toHaveLength(2);
    expect(s.skill("Arcana")).toEqual([{ mode: "advantage", source: "Class feature", when: null }]);
    expect(s.ability("STR").checkNotes).toHaveLength(2);
    expect(s.ability("STR").saveNotes).toEqual([]);
  });

  it("names the source and keeps the situation", () => {
    const s = stats({ modifiers: { race: [adv("saving-throws", 9, { restriction: "Against poison" })] } });
    expect(s.ability("CON").saveNotes).toEqual([{ mode: "advantage", source: "Dwarven Resilience", when: "Against poison" }]);
    expect(s.ability("CON").checkNotes).toEqual([]);
  });

  it("ignores items that aren't equipped or attuned", () => {
    const cloak = (equipped: boolean, isAttuned: boolean) => ({
      equipped, isAttuned, definition: { id: 7, name: "Cloak of Elvenkind", type: "Wondrous item", canEquip: true, canAttune: true },
    });
    const modifiers = { item: [adv("stealth", 7)] };
    expect(stats({ modifiers, inventory: [cloak(true, true)] }).skill("Stealth")[0].source).toBe("Cloak of Elvenkind");
    expect(stats({ modifiers, inventory: [cloak(true, false)] }).skill("Stealth")).toEqual([]);
    expect(stats({ modifiers, inventory: [cloak(false, true)] }).skill("Stealth")).toEqual([]);
  });

  it("gives noisy armor disadvantage on Stealth only while worn, unless something lifts it", () => {
    const noisy = [{ mode: "disadvantage", source: "Scale Mail", when: null }];
    const s = stats({ inventory: [armor()] });
    expect(s.skill("Stealth")).toEqual(noisy);
    expect(s.skill("Acrobatics")).toEqual([]);
    expect(stats({ inventory: [armor({}, false)] }).skill("Stealth")).toEqual([]);
    expect(stats({ inventory: [armor({ stealthCheck: 1 })] }).skill("Stealth")).toEqual([]);

    const lift = { type: "stealth-disadvantage", subType: "remove", value: null };
    expect(stats({ inventory: [armor()], modifiers: { item: [{ ...lift, componentId: 50 }] } }).skill("Stealth")).toEqual([]);
    const master = { feats: [{ definition: { id: 3, name: "Medium Armor Master" } }], modifiers: { feat: [{ ...lift, componentId: 3 }] } };
    expect(stats({ ...master, inventory: [armor()] }).skill("Stealth")).toEqual([]);
    expect(stats({ ...master, inventory: [armor({ armorTypeId: 3 })] }).skill("Stealth")).toEqual(noisy);
  });
});
