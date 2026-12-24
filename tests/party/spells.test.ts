import { describe, it, expect, vi } from "vitest";
import { characterSpells, subclassSpellRequests } from "../../src/party/spells.js";
import { DdbPartySource } from "../../src/party/source.js";
import type { DdbCharacter, DdbSpell } from "../../src/types/character.js";
import type { DdbClient } from "../../src/api/client.js";

const spell = (name: string, level: number, extra: Record<string, unknown> = {}) =>
  ({ definition: { name, level, concentration: false, ritual: false }, prepared: false, alwaysPrepared: false, usesSpellSlot: true, ...extra }) as unknown as DdbSpell;

const FULL = [[], [2], [3], [4, 2], [4, 3], [4, 3, 2, 0, 0, 0, 0, 0, 0]];
const cleric = {
  id: 11, level: 5, isStartingClass: true, classFeatures: [],
  definition: { id: 2, name: "Cleric", canCastSpells: true, spellPrepareType: 1, spellRules: { levelSpellSlots: FULL, multiClassSpellSlotDivisor: 1 } },
  subclassDefinition: { id: 77, name: "Grave Domain", classFeatures: [] },
};
const char = (overrides: Record<string, unknown> = {}) =>
  ({
    id: 1, name: "Zed", race: null, classes: [cleric], stats: [], bonusStats: [], overrideStats: [], modifiers: {}, actions: {}, inventory: [],
    baseHitPoints: 10, bonusHitPoints: null, overrideHitPoints: null, removedHitPoints: 0, temporaryHitPoints: 0,
    spells: { class: null, race: null, background: null, item: null, feat: null },
    spellSlots: [{ level: 1, used: 1, available: 0 }, { level: 3, used: 9, available: 0 }],
    pactMagic: [],
    classSpells: [{ characterClassId: 11, spells: [
      spell("Light", 0, { countsAsKnownSpell: true }),
      spell("Bless", 1, { prepared: true, definition: { name: "Bless", level: 1, concentration: true, ritual: false } }),
      spell("Command", 1, { countsAsKnownSpell: true }),
    ] }],
    ...overrides,
  }) as unknown as DdbCharacter;
const names = (c: DdbCharacter, level: number) => characterSpells(c).find((l) => l.level === level)?.spells.map((s) => s.name);

describe("characterSpells", () => {
  it("lists cantrips, prepared and subclass spells with slots", () => {
    const levels = characterSpells(char(), [spell("Bane", 1)]);
    expect(levels.map((l) => l.level)).toEqual([0, 1, 2, 3]);
    expect(levels[0].spells.map((s) => s.name)).toEqual(["Light"]);
    expect(levels[1].slots).toEqual({ total: 4, used: 1 });
    expect(levels[1].spells).toEqual([
      { name: "Bane", concentration: false, ritual: false, alwaysPrepared: true },
      { name: "Bless", concentration: true, ritual: false, alwaysPrepared: false },
    ]);
    expect(levels[2]).toMatchObject({ slots: { total: 3, used: 0 }, spells: [] });
    expect(levels[3].slots).toEqual({ total: 2, used: 2 });
  });

  it("counts known spells for classes that don't prepare", () => {
    const sorcerer = { ...cleric, definition: { ...cleric.definition, name: "Sorcerer", spellPrepareType: null, spellRules: { levelSpellSlots: FULL, levelSpellKnownMaxes: [0, 2, 3, 4, 5, 6] } } };
    expect(names(char({ classes: [sorcerer] }), 1)).toEqual(["Bless", "Command"]);
  });

  it("combines caster levels when multiclassed, and keeps pact slots apart", () => {
    const paladin = { ...cleric, id: 12, level: 3, definition: { ...cleric.definition, name: "Paladin", spellRules: { levelSpellSlots: [], multiClassSpellSlotDivisor: 2 } }, subclassDefinition: null };
    const warlock = { ...cleric, id: 13, level: 3, definition: { ...cleric.definition, name: "Warlock", spellRules: { levelSpellSlots: [[], [1], [2], [0, 2]] } }, subclassDefinition: null };
    const levels = characterSpells(char({ classes: [cleric, paladin, warlock], spellSlots: [], pactMagic: [{ level: 2, used: 1, available: 0 }] }));
    expect(levels.filter((l) => l.slots).map((l) => l.slots!.total)).toEqual([4, 3, 3]);
    expect(levels.find((l) => l.level === 2)!.pactSlots).toEqual({ total: 2, used: 1 });
  });

  it("is empty for a character without spells", () => {
    const fighter = { ...cleric, definition: { id: 10, name: "Fighter", canCastSpells: false }, subclassDefinition: null };
    expect(characterSpells(char({ classes: [fighter], classSpells: [], spellSlots: [] }))).toEqual([]);
  });

  it("asks for subclass spells up to the highest level with slots", () => {
    expect(subclassSpellRequests(char())).toEqual([{ subclassId: 77, maxLevel: 3 }]);
  });
});

describe("subclass spell lookup", () => {
  const roster = [{ id: 1, name: "Zed", userName: "a", avatarUrl: "" }];
  const source = (lookup: () => Promise<DdbSpell[]>) => {
    const get = vi.fn(async (url: string) => {
      if (url.includes("active-short-characters")) return roster;
      return url.includes("always-prepared") ? lookup() : char();
    });
    return { get, party: new DdbPartySource({ get, invalidateCache: vi.fn(), isAuthExpired: false } as unknown as DdbClient) };
  };
  const lookups = (get: ReturnType<typeof source>["get"]) => get.mock.calls.filter(([url]) => url.includes("always-prepared"));

  it("adds them for the featured character only, leaving out levels too high to cast", async () => {
    const { get, party } = source(async () => [spell("Bane", 1), spell("Blight", 4)]);
    await party.getParty(5, false);
    expect(lookups(get)).toHaveLength(0);
    const [zed] = await party.getParty(5, false, new Set(), 1);
    expect(lookups(get)[0][0]).toContain("classId=77&classLevel=20&sharingSetting=2&campaignId=5");
    const all = zed.spells!.flatMap((l) => l.spells.map((s) => s.name));
    expect(all).toContain("Bane");
    expect(all).not.toContain("Blight");
  });

  it("still shows the character when the lookup fails, and doesn't retry right away", async () => {
    const { get, party } = source(async () => { throw new Error("down"); });
    const [zed] = await party.getParty(5, false, new Set(), 1);
    expect(zed.unavailable).toBeUndefined();
    expect(zed.subclassSpellsMissing).toBe(true);
    await party.getParty(5, true, new Set(), 1);
    expect(lookups(get)).toHaveLength(1);
  });
});
