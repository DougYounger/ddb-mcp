import { describe, it, expect } from "vitest";
import { spellCast, type CastDefinition, type Caster } from "../../src/party/casting.js";
import { characterSpells } from "../../src/party/spells.js";
import { summarizeCharacter } from "../../src/party/model.js";
import type { DdbCharacter } from "../../src/types/character.js";
// @ts-expect-error plain JavaScript shared with the page
import { optionText, rollOption } from "../../party-ui/dice.js";

const caster: Caster = {
  level: 8, proficiencyBonus: 3, abilityMod: () => 2,
  spellcasting: [{ className: "Cleric", ability: "WIS", mod: 4, attack: 7, saveDc: 15 }],
  cantripDamage: () => 0, healingBonus: () => 0, maxHealingAtZero: false,
};
const dice = (text: string) => {
  const [diceCount, diceValue] = text.split("d").map(Number);
  return { diceCount, diceValue, fixedValue: null };
};
const up = (...steps: Array<[level: number, dice: string]>) => ({
  higherLevelDefinitions: steps.map(([level, d]) => ({ level, typeId: 15, dice: { ...dice(d), fixedValue: 0 }, value: null })),
});
const dmg = (type: string, die: string, higher = up(), extra = {}) =>
  ({ type: "damage", subType: type.toLowerCase(), friendlySubtypeName: type, restriction: "", die: dice(die), usePrimaryStat: false, atHigherLevels: higher, ...extra });
const def = (level: number, modifiers: unknown[], extra = {}) =>
  ({ name: "Test", level, description: "", scaleType: level ? "spellscale" : "characterlevel", modifiers, ...extra }) as unknown as CastDefinition;
const cast = (d: CastDefinition, level = d.level, c = caster) => spellCast(d, { className: "Cleric" }, [level], c).levels[level];
const text = (options: unknown[]) => options.map((o) => optionText(o));

describe("spellCast", () => {
  it("offers Toll the Dead's d12 when the target is hurt", () => {
    const toll = def(0, [dmg("Necrotic", "1d8", up([5, "2d8"], [11, "3d8"]), { restriction: "The die type becomes a d12 if the target is missing any of its hit points." })], {
      description: "<p>The target must succeed on a Wisdom saving throw or take 1d8 necrotic damage. If the target is missing any of its hit points, it instead takes 1d12 necrotic damage.</p>",
    });
    const [roll] = cast(toll).rolls;
    expect(roll.choices.map((c) => c.label)).toEqual(["Normal", "If the target is missing any of its hit points"]);
    expect(text(roll.choices)).toEqual(["2d8 necrotic", "2d12 necrotic"]);
    // The note alone is enough when the description is worded differently.
    expect(text(cast({ ...toll, description: "" }).rolls[0].choices)).toEqual(["2d8 necrotic", "2d12 necrotic"]);
  });

  it("adds dice for higher slots, counting spells that grow every two levels", () => {
    const weapon = def(2, [dmg("Force", "1d8", up([2, "1d8"]), { usePrimaryStat: true })], { requiresAttackRoll: true });
    expect([2, 3, 4].map((l) => text(cast(weapon, l).rolls[0].choices)[0])).toEqual(["1d8 + 4 force", "1d8 + 4 force", "2d8 + 4 force"]);
    expect(spellCast(weapon, { className: "Cleric" }, [2], caster)).toMatchObject({ attack: 7, saveDc: null });
  });

  it("tells spells that last and roll damage later from the rest", () => {
    const lasts = (level: number, durationType: string, durationInterval: number, durationUnit: string | null, modifiers = [dmg("Force", "1d8")]) =>
      spellCast(def(level, modifiers, { duration: { durationType, durationInterval, durationUnit } }), {}, [level], caster).lasts;
    expect(lasts(2, "Time", 1, "Minute")).toBe(true); // Spiritual Weapon
    expect(lasts(3, "Concentration", 10, "Minute")).toBe(true); // Spirit Guardians
    expect(lasts(1, "Time", 1, "Round")).toBe(false); // Guiding Bolt
    expect(lasts(3, "Instantaneous", 0, null)).toBe(false); // Fireball
    expect(lasts(0, "Time", 10, "Minute")).toBe(false); // Produce Flame
    expect(lasts(1, "Concentration", 1, "Minute", [])).toBe(false); // Bless
  });

  it("lets alignment pick Spirit Guardians' damage, upcasting both", () => {
    const guardians = def(3, [
      dmg("Radiant", "3d8", up([1, "1d8"]), { restriction: "Good or Neutral Alignment" }),
      dmg("Necrotic", "3d8", up(), { restriction: "Evil Alignment" }),
    ]);
    expect(text(cast(guardians, 5).rolls[0].choices)).toEqual(["5d8 radiant", "5d8 necrotic"]);
  });

  it("tells types to choose from apart from types that add up", () => {
    const note = { restriction: "Choose acid, cold or fire" };
    expect(cast(def(1, ["Acid", "Cold", "Fire"].map((t) => dmg(t, "3d8", up(), note)))).rolls[0].choices.map((c) => c.label)).toEqual(["Acid", "Cold", "Fire"]);
    expect(text(cast(def(4, [dmg("Bludgeoning", "2d8"), dmg("Cold", "4d6")])).rolls[0].choices)).toEqual(["2d8 bludgeoning + 4d6 cold"]);
    expect(text(cast(def(5, [dmg("Fire", "4d6"), dmg("Radiant", "4d6")])).rolls[0].choices)).toEqual(["4d6 fire + 4d6 radiant"]);
  });

  it("offers situational damage as an extra", () => {
    const [roll] = cast(def(3, [dmg("Lightning", "3d10"), dmg("Lightning", "1d10", up(), { restriction: "Cast outdoors in stormy conditions" })])).rolls;
    expect(roll).toMatchObject({ choices: [{ label: null }], extras: [{ label: "Cast outdoors in stormy conditions" }] });
  });

  it("rolls Magic Missile's darts together and Scorching Ray's rays apart", () => {
    const more = { atHigherLevels: { higherLevelDefinitions: [{ level: 1, typeId: 16, dice: null, value: 1 }] } };
    const missile = def(1, [{ ...dmg("Force", "1d4", up(), { restriction: "3 Darts" }), die: { diceCount: 1, diceValue: 4, fixedValue: 1 } }], more);
    expect(cast(missile, 2)).toMatchObject({ attacks: 1 });
    expect(text(cast(missile, 2).rolls[0].choices)).toEqual(["4d4 + 4 force"]);
    const ray = def(2, [dmg("Fire", "2d6", up(), { restriction: "3 Rays" })], { ...more, requiresAttackRoll: true });
    expect(cast(ray, 3).attacks).toBe(4);
    expect(text(cast(ray, 3).rolls[0].choices)).toEqual(["2d6 fire"]);
  });

  it("leaves the weapon attack to the player for spells like Booming Blade", () => {
    const blade = def(0, [{ ...dmg("Thunder", "0d0", up([5, "1d8"])), die: null }], { requiresAttackRoll: true, asPartOfWeaponAttack: true });
    expect(spellCast(blade, {}, [0], caster)).toMatchObject({ attack: null, weaponAttack: true });
    expect(cast(blade, 0, { ...caster, level: 1 }).rolls).toEqual([]);
  });

  it("maximizes healing at 0 hit points and adds healing bonuses", () => {
    const cure = def(1, [{ ...dmg("Hit Points", "1d8", up([1, "1d8"]), { usePrimaryStat: true }), type: "bonus", subType: "hit-points" }], { spellGroups: [1] });
    const [roll] = cast(cure, 2, { ...caster, maxHealingAtZero: true, healingBonus: (l) => 2 + l }).rolls;
    expect(roll.kind).toBe("healing");
    expect(text(roll.choices)).toEqual(["2d8 + 8", "24"]);
    expect(rollOption(roll.choices[1])[0].total).toBe(24);
  });
});

describe("rollOption", () => {
  it("doubles the dice but not the bonus on a critical hit", () => {
    const [result] = rollOption({ parts: [{ count: 2, sides: 8, bonus: 4, type: "Force" }] }, { critical: true, roll: () => 5 });
    expect(result).toMatchObject({ total: 24, type: "Force" });
    expect(result.dice).toHaveLength(4);
  });

  it("handles a fixed amount with no dice", () => {
    expect(rollOption({ parts: [{ count: 0, sides: 0, bonus: 70, type: "" }] })[0].total).toBe(70);
  });
});

describe("casting from a sheet", () => {
  const sheet = (overrides = {}) => ({
    id: 1, name: "Zed", inventory: [], conditions: [], actions: {}, baseHitPoints: 8,
    stats: [1, 2, 3, 4, 5, 6].map((id) => ({ id, value: id === 5 ? 18 : 10 })), bonusStats: [], overrideStats: [],
    classes: [{
      id: 11, level: 8, isStartingClass: true, subclassDefinition: null,
      classFeatures: [{ definition: { id: 3, name: "Circle of Mortality", requiredLevel: 1, description: "" } }],
      definition: { name: "Cleric", canCastSpells: true, spellCastingAbilityId: 5, spellPrepareType: 1, spellRules: { levelSpellSlots: Array(9).fill([4, 2, 0]) } },
    }],
    modifiers: { class: [{ type: "bonus", subType: "cleric-cantrip-damage", value: null, statId: 5 }] },
    spells: { race: [{ id: 77, entityTypeId: 420, usesSpellSlot: false, limitedUse: { maxUses: 1, numberUsed: 0, resetType: 2 }, spellCastingAbilityId: 6, definition: { name: "Bane", level: 1, requiresSavingThrow: true } }] },
    classSpells: [{ characterClassId: 11, spells: [{ usesSpellSlot: false, definition: def(0, [dmg("Radiant", "1d8", up([5, "2d8"]))], { name: "Sacred Flame" }) }] }],
    spellSlots: [], pactMagic: [], ...overrides,
  }) as unknown as DdbCharacter;

  it("adds Potent Spellcasting to the class's cantrips", () => {
    const { cast: flame } = summarizeCharacter(sheet()).spells![0].spells[0];
    expect(optionText(flame.levels[0].rolls[0].choices[0])).toBe("2d8 + 4 radiant");
    expect(flame.usesSlot).toBe(false);
  });

  it("tracks a racial spell's free use, with its own ability", () => {
    const bane = summarizeCharacter(sheet()).spells![1].spells[0].cast;
    expect(bane).toMatchObject({ usesSlot: false, baseLevel: 1, saveDc: 11, uses: { id: "77", entityTypeId: "420", total: 1, used: 0 } });
  });

  it("offers the free use and slots together when a spell is granted twice", () => {
    const looked = { usesSpellSlot: false, definition: { name: "Bane", level: 1 } } as never;
    const bane = characterSpells(sheet(), [looked])[1].spells[0].cast;
    expect(bane).toMatchObject({ usesSlot: true, uses: { total: 1 } });
    expect(Object.keys(bane.levels)).toEqual(["1", "2"]);
  });
});
