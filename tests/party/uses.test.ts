import { describe, it, expect, vi } from "vitest";
import { DdbPartySource } from "../../src/party/source.js";
import { InvalidUseError } from "../../src/party/uses.js";
import type { DdbClient } from "../../src/api/client.js";

const V5 = "https://character-service.dndbeyond.com/character/v5";
const caster = (id: number, name: string, levelSpellSlots: number[][]) => ({
  id, level: 1, definition: { name, canCastSpells: true, spellRules: { levelSpellSlots, multiClassSpellSlotDivisor: 1 } },
  classFeatures: [{ definition: { id: 2, name: "Channel Divinity", requiredLevel: 1, description: "" } }], subclassDefinition: null,
});
const char = {
  id: 7, name: "Zed",
  classes: [caster(1, "Cleric", [[], [2, 0]]), caster(2, "Warlock", [[], [1, 0]])],
  actions: { class: [{ id: 55, entityTypeId: 222, componentId: 2, name: "Channel Divinity", limitedUse: { maxUses: 1, numberUsed: 0, resetType: 1 } }] },
  spells: {}, classSpells: [], spellSlots: [{ level: 1, used: 1 }], pactMagic: [], modifiers: {}, inventory: [], conditions: [],
  stats: [], bonusStats: [], overrideStats: [], baseHitPoints: 8,
};

function setup() {
  const put = vi.fn().mockResolvedValue({});
  const client = { get: vi.fn().mockResolvedValue(char), put } as unknown as DdbClient;
  return { put, source: new DdbPartySource(client) };
}

describe("DdbPartySource.setUses", () => {
  it("sends only the changed level for spell slots and pact slots", async () => {
    const { put, source } = setup();
    await source.setUses(7, { kind: "slot", level: 1 }, 2);
    await source.setUses(7, { kind: "pact", level: 1 }, 1);
    expect(put.mock.calls).toEqual([
      [`${V5}/spell/slots`, { characterId: 7, level1: 2 }, ["character:7"]],
      [`${V5}/spell/pact-magic`, { characterId: 7, level1: 1 }, ["character:7"]],
    ]);
  });

  it("sends feature uses with the action's id and type", async () => {
    const { put, source } = setup();
    await source.setUses(7, { kind: "feature", id: "55", entityTypeId: "222" }, 1);
    expect(put).toHaveBeenCalledWith(`${V5}/action/limited-use`, { characterId: 7, id: "55", entityTypeId: "222", uses: 1 }, ["character:7"]);
  });

  it("sends nothing when the count doesn't fit the sheet", async () => {
    const { put, source } = setup();
    await expect(source.setUses(7, { kind: "slot", level: 1 }, 3)).rejects.toThrow(InvalidUseError);
    await expect(source.setUses(7, { kind: "feature", id: "56", entityTypeId: "222" }, 1)).rejects.toThrow(InvalidUseError);
    expect(put).not.toHaveBeenCalled();
  });
});
