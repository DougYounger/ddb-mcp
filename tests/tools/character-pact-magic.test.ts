import { describe, it, expect, vi, beforeEach } from "vitest";
import { castSpell, updatePactMagic } from "../../src/tools/character.js";
import type { DdbClient } from "../../src/api/client.js";

const V5 = "https://character-service.dndbeyond.com/character/v5";
const caster = (id: number, name: string, slots: number[]) => ({
  id, level: 1, isStartingClass: true, classFeatures: [], subclassDefinition: null,
  definition: { id, name, canCastSpells: true, spellRules: { levelSpellSlots: [[], slots], multiClassSpellSlotDivisor: 1 } },
});
const spell = (name: string, level: number) => ({ definition: { name, level } });

/** The sheet as D&D Beyond sends it: `available` is always 0. */
const sheet = (classes: unknown[], used: { slots?: number; pact?: number } = {}) => ({
  id: 123, name: "Zed", classes,
  spells: { race: null, class: [], background: null, item: null, feat: null },
  classSpells: [{ characterClassId: 1, spells: [spell("Bless", 1), spell("Guidance", 0), spell("Aid", 2)] }],
  spellSlots: [{ level: 1, used: used.slots ?? 0, available: 0 }],
  pactMagic: [{ level: 1, used: used.pact ?? 0, available: 0 }],
});
const cleric = caster(1, "Cleric", [2]);
const warlock = caster(2, "Warlock", [1]);

let client: DdbClient;
const load = (character: unknown) => vi.mocked(client.get).mockResolvedValue(character);

beforeEach(() => {
  client = { get: vi.fn(), getRaw: vi.fn(), put: vi.fn(), invalidateCache: vi.fn() } as unknown as DdbClient;
});

describe("updatePactMagic", () => {
  it("sends the count for the level the slots are at", async () => {
    load(sheet([warlock], { pact: 1 }));
    const result = await updatePactMagic(client, { characterId: 123, used: 0 });
    expect(client.put).toHaveBeenCalledWith(`${V5}/spell/pact-magic`, { characterId: 123, level1: 0 }, ["character:123"]);
    expect(result.content[0].text).toBe("Updated pact magic slots to 0 used.");
  });

  it("rejects counts that don't fit, and characters without pact magic", async () => {
    load(sheet([warlock]));
    expect((await updatePactMagic(client, { characterId: 123, used: -1 })).content[0].text).toContain("cannot be negative");
    expect((await updatePactMagic(client, { characterId: 123, used: 2 })).content[0].text).toContain("only 1 pact magic");
    load(sheet([cleric]));
    expect((await updatePactMagic(client, { characterId: 123, used: 1 })).content[0].text).toContain("no pact magic slots");
    expect(client.put).not.toHaveBeenCalled();
  });
});

describe("castSpell", () => {
  const cast = async (spellName: string, level?: number) =>
    (await castSpell(client, { characterId: 123, spellName, level })).content[0].text;

  it("spends a slot for a spell on the class list", async () => {
    load(sheet([cleric], { slots: 1 }));
    expect(await cast("Bless")).toContain("Level 1 slots: 2/2 used");
    expect(client.invalidateCache).toHaveBeenCalledWith("character:123");
    expect(client.put).toHaveBeenCalledWith(`${V5}/spell/slots`, { characterId: 123, level1: 2 }, ["character:123"]);
  });

  it("spends nothing for cantrips, empty levels or levels the character can't cast", async () => {
    load(sheet([cleric], { slots: 2 }));
    expect(await cast("Guidance")).toContain("no spell slot required");
    expect(await cast("Bless")).toContain("No level 1 spell slots remaining (2/2 used)");
    expect(await cast("Aid")).toContain("has no level 2 spell slots");
    expect(await cast("Wish")).toContain("update_spell_slots");
    expect(client.put).not.toHaveBeenCalled();
  });

  it("uses pact slots first, then regular ones", async () => {
    load(sheet([cleric, warlock]));
    expect(await cast("Bless")).toContain("Pact slots: 1/1 used");
    load(sheet([cleric, warlock], { pact: 1 }));
    expect(await cast("Bless")).toContain("Level 1 slots: 1/2 used");
    load(sheet([warlock], { pact: 1 }));
    expect(await cast("Bless")).toContain("No pact magic slots remaining");
  });
});
