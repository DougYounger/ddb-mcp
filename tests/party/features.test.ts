import { describe, it, expect } from "vitest";
import { characterFeatures } from "../../src/party/features.js";
import { characterStats } from "../../src/party/model.js";
import type { DdbCharacter } from "../../src/types/character.js";

const def = (id: number, name: string, requiredLevel = 1, extra: Record<string, unknown> = {}) => ({
  definition: { id, name, requiredLevel, description: `<p>${name}.</p>`, ...extra },
});
const action = (componentId: number, name: string, limitedUse: Record<string, unknown> | null) => ({ id: componentId + 1000, entityTypeId: 222, componentId: String(componentId), name, limitedUse });

const channel = def(2, "Channel Divinity", 2);
const eyes = def(20, "Eyes of the Grave");
const char = (overrides: Record<string, unknown> = {}) =>
  ({
    id: 1, name: "Zed",
    classes: [{
      id: 11, level: 5, isStartingClass: true, definition: { id: 2, name: "Cleric" },
      classFeatures: [def(1, "Hit Points"), channel, def(3, "Divine Intervention", 10), eyes],
      subclassDefinition: { name: "Grave Domain", classFeatures: [eyes] },
    }],
    race: { fullName: "Hill Dwarf", racialTraits: [def(30, "Speed"), def(31, "Darkvision"), def(32, "Secret", 1, { hideInSheet: true })] },
    feats: [def(40, "Lucky")],
    background: { definition: { name: "Acolyte", featureName: "Shelter of the Faithful", featureDescription: "<p>Help.</p>" } },
    actions: {
      class: [
        action(2, "Channel Divinity", { maxUses: 1, numberUsed: 1, resetType: 1 }),
        action(20, "Eyes of the Grave", { maxUses: 0, statModifierUsesId: 5, operator: 1, numberUsed: 1, resetType: 2 }),
        action(3, "Divine Intervention", { maxUses: 1, numberUsed: 0, resetType: 2 }),
        action(99, "Harness Divine Power", { maxUses: 1, numberUsed: 0, resetType: 2 }),
      ],
      feat: [action(40, "Lucky", { maxUses: 3, numberUsed: 9, resetType: 2 })],
      race: null,
    },
    options: { class: [] },
    stats: [{ id: 5, value: 16 }], bonusStats: [], overrideStats: [], modifiers: {}, inventory: [],
    ...overrides,
  }) as unknown as DdbCharacter;
const run = (c = char()) => characterFeatures(c, characterStats(c));
const find = (name: string, c?: DdbCharacter) => run(c).flatMap((g) => g.features).find((f) => f.name === name);

describe("characterFeatures", () => {
  it("groups features by where they come from, without bookkeeping or later levels", () => {
    expect(run().map((g) => [g.title, g.features.map((f) => f.name)])).toEqual([
      ["Cleric", ["Channel Divinity"]],
      ["Grave Domain", ["Eyes of the Grave"]],
      ["Hill Dwarf", ["Darkvision"]],
      ["Feats", ["Lucky"]],
      ["Background", ["Shelter of the Faithful"]],
      ["Other", ["Harness Divine Power"]],
    ]);
  });

  it("counts uses from fixed numbers and ability modifiers", () => {
    expect(find("Channel Divinity")!.uses).toEqual({ id: "1002", entityTypeId: "222", total: 1, used: 1, resets: "Short rest" });
    expect(find("Eyes of the Grave")!.uses).toEqual({ id: "1020", entityTypeId: "222", total: 3, used: 1, resets: "Long rest" });
    expect(find("Lucky")!.uses).toEqual({ id: "1040", entityTypeId: "222", total: 3, used: 3, resets: "Long rest" });
    expect(find("Darkvision")!.uses).toBeNull();
  });

  it("allows at least one use with a low ability, and counts by proficiency bonus or class level", () => {
    const uses = (limitedUse: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
      const classes = [{ id: 1, level: 5, definition: { name: "Cleric" }, classFeatures: [def(2, "X", 1, extra)], subclassDefinition: null }];
      return find("X", char({ classes, stats: [{ id: 5, value: 8 }], actions: { class: [action(2, "X", limitedUse)] } }))!.uses?.total;
    };
    expect(uses({ maxUses: 0, statModifierUsesId: 5, operator: 1 })).toBe(1);
    expect(uses({ maxUses: 0, useProficiencyBonus: true })).toBe(3);
    expect(uses({ maxUses: 2, useProficiencyBonus: true, proficiencyBonusOperator: 2 })).toBe(6);
    expect(uses({ maxUses: 0 }, { limitedUse: [{ level: 1, uses: 2 }, { level: 5, uses: 4 }, { level: 9, uses: 6 }] })).toBe(4);
    expect(uses({ maxUses: -1 })).toBeUndefined();
  });

  it("names a single chosen option and lists separately tracked actions", () => {
    const options = { class: [{ componentId: 2, definition: { id: 200, name: "Defense", description: "<p>+1 AC</p>" } }] };
    expect(find("Channel Divinity: Defense", char({ options }))!.description).toContain("+1 AC");

    const actions = { class: [
      action(2, "Turn Undead", { maxUses: 1, numberUsed: 0, resetType: 1 }),
      action(2, "Path to the Grave", { maxUses: 1, numberUsed: 1, resetType: 1 }),
    ] };
    expect(run(char({ actions }))[0].features.map((f) => f.name)).toEqual(["Channel Divinity", "Turn Undead", "Path to the Grave"]);
  });

  it("copes with a bare sheet", () => {
    expect(run(char({ classes: [], race: null, feats: null, background: null, actions: null, options: null }))).toEqual([]);
  });
});
