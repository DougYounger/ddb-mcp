import { hpStateFor, type CharacterStats, type PartyMember } from "./model.js";
import { applyHpChange, type HpChange } from "../utils/hit-points.js";
import type { RollNote } from "./rolls.js";
import type { FeatureGroup, PartyFeature } from "./features.js";
import { spellCast, type CastDefinition, type Caster } from "./casting.js";
import { findUses, spendOne, type UseTarget } from "./uses.js";
import type { SlotCount } from "../utils/spell-slots.js";
import type { PartySpell, SpellDetails, SpellLevel } from "./spells.js";
import { sheetTarget, type CampaignSummary, type HpResult, type PartySource } from "./source.js";

const DWARVEN_RESILIENCE: RollNote = { mode: "advantage", source: "Dwarven Resilience", when: "Against poison" };
const PLATE: RollNote = { mode: "disadvantage", source: "Plate", when: null };

function demoStats(scores: number[], saveProf: number[], skills: Record<string, "proficient" | "expertise">): CharacterStats {
  const pb = 3;
  const abbr = ["STR", "DEX", "CON", "INT", "WIS", "CHA"];
  const names = ["Strength", "Dexterity", "Constitution", "Intelligence", "Wisdom", "Charisma"];
  const abilities = scores.map((score, i) => {
    const mod = Math.floor((score - 10) / 2);
    const prof = saveProf.includes(i + 1);
    return { id: i + 1, abbr: abbr[i], name: names[i], score, mod, save: mod + (prof ? pb : 0), saveProficient: prof, checkNotes: [], saveNotes: [DWARVEN_RESILIENCE] };
  });
  const defs: Array<[string, number]> = [
    ["Acrobatics", 2], ["Animal Handling", 5], ["Arcana", 4], ["Athletics", 1], ["Deception", 6], ["History", 4],
    ["Insight", 5], ["Intimidation", 6], ["Investigation", 4], ["Medicine", 5], ["Nature", 4], ["Perception", 5],
    ["Performance", 6], ["Persuasion", 6], ["Religion", 4], ["Sleight of Hand", 2], ["Stealth", 2], ["Survival", 5],
  ];
  const skillStats = defs.map(([name, ab]) => {
    const p = skills[name] ?? "none";
    const bonus = abilities[ab - 1].mod + (p === "expertise" ? pb * 2 : p === "proficient" ? pb : 0);
    return { name, ability: abbr[ab - 1], bonus, proficiency: p, notes: name === "Stealth" ? [PLATE] : [] };
  });
  const wis = abilities[4].mod;
  return {
    ac: 18,
    speeds: [{ kind: "walk", feet: 25 }],
    spellcasting: [{ className: "Cleric", ability: "WIS", mod: wis, attack: pb + wis, saveDc: 8 + pb + wis }],
    proficiencyBonus: pb, initiative: abilities[1].mod, abilities, skills: skillStats };
}

const DEMO_DETAILS: Record<string, SpellDetails> = {
  Bless: {
    school: "Enchantment", castingTime: "1 action", range: "30 ft", components: "V, S, M (a sprinkling of holy water)",
    duration: "Concentration, up to 1 minute", save: null, attackRoll: false,
    description: "<p>Up to three creatures you choose add 1d4 to each attack roll and saving throw they make while the spell lasts.</p><p><strong><em>At Higher Levels.</em></strong> One more creature for each slot level above 1st.</p>",
  },
  Bane: {
    school: "Enchantment", castingTime: "1 action", range: "30 ft", components: "V, S, M (a drop of blood)",
    duration: "Concentration, up to 1 minute", save: "CHA", attackRoll: false,
    description: "<p>Up to three creatures that fail the save subtract 1d4 from each attack roll and saving throw they make while the spell lasts.</p>",
  },
};

const DEMO_FALLBACK: SpellDetails = {
  school: "Demo", castingTime: "1 action", range: "60 ft", components: "V, S", duration: "Instantaneous", save: null, attackRoll: false,
  description: "<p>Your real spells show their full D&amp;D Beyond description here.</p>",
};

const DEMO_CASTER: Caster = {
  level: 6,
  proficiencyBonus: 3,
  abilityMod: () => 3,
  spellcasting: [{ className: "Cleric", ability: "WIS", mod: 3, attack: 6, saveDc: 14 }],
  cantripDamage: () => 0,
  healingBonus: () => 0,
  maxHealingAtZero: true,
};

const d = (diceCount: number, diceValue: number) => ({ diceCount, diceValue });

/** A roll shaped like D&D Beyond's: `add` more dice for every `every` slot levels. */
function demoRoll(type: string, die: ReturnType<typeof d>, add: ReturnType<typeof d>, extra: { every?: number; when?: string; plusMod?: boolean } = {}) {
  const healing = type === "Healing";
  return {
    type: healing ? "bonus" : "damage",
    subType: healing ? "hit-points" : type.toLowerCase(),
    friendlySubtypeName: type,
    restriction: extra.when ?? "",
    die,
    usePrimaryStat: extra.plusMod ?? false,
    atHigherLevels: { higherLevelDefinitions: [{ level: extra.every ?? 1, dice: add }] },
  };
}

const DEMO_MINUTES = { durationInterval: 1, durationUnit: "Minute", durationType: "Time" };

const DEMO_ROLLS: Record<string, Partial<CastDefinition>> = {
  "Cure Wounds": { modifiers: [demoRoll("Healing", d(1, 8), d(1, 8), { plusMod: true })] },
  "Guiding Bolt": { requiresAttackRoll: true, modifiers: [demoRoll("Radiant", d(4, 6), d(1, 6))] },
  "Healing Word": { modifiers: [demoRoll("Healing", d(1, 4), d(1, 4), { plusMod: true })] },
  "Sacred Flame": { requiresSavingThrow: true, scaleType: "characterlevel", modifiers: [demoRoll("Radiant", d(1, 8), d(2, 8), { every: 5 })] },
  "Spirit Guardians": { requiresSavingThrow: true, duration: DEMO_MINUTES, modifiers: [
    demoRoll("Radiant", d(3, 8), d(1, 8), { when: "Good or Neutral Alignment" }),
    demoRoll("Necrotic", d(3, 8), d(1, 8), { when: "Evil Alignment" }),
  ] },
  "Spiritual Weapon": { requiresAttackRoll: true, duration: DEMO_MINUTES, modifiers: [demoRoll("Force", d(1, 8), d(1, 8), { every: 2, plusMod: true })] },
  "Toll the Dead": { requiresSavingThrow: true, scaleType: "characterlevel", modifiers: [
    demoRoll("Necrotic", d(1, 8), d(2, 8), { every: 5, when: "The die type becomes a d12 if the target is missing any of its hit points." }),
  ] },
};

const DEMO_SAVES: Record<string, string> = { "Sacred Flame": "DEX", "Spirit Guardians": "WIS", "Toll the Dead": "WIS" };

/** Builds a level from names; "*" marks always prepared, "C" concentration, "R" ritual, "b" bonus action and "r" reaction. */
function demoLevel(level: number, slots: [total: number, used: number] | null, names: string[]): SpellLevel {
  const spells: PartySpell[] = names.map((entry) => {
    const [name, flags = ""] = entry.split("|");
    const rolls = DEMO_ROLLS[name];
    const quick = flags.includes("b") ? "bonus" : flags.includes("r") ? "reaction" : null;
    const def = { name, level, description: "", ...rolls } as CastDefinition;
    return {
      name,
      concentration: flags.includes("C"),
      ritual: flags.includes("R"),
      quick,
      alwaysPrepared: flags.includes("*"),
      details: DEMO_DETAILS[name] ?? { ...DEMO_FALLBACK, castingTime: quick ? `1 ${quick === "bonus" ? "bonus action" : quick}` : "1 action", save: DEMO_SAVES[name] ?? null, attackRoll: Boolean(rolls?.requiresAttackRoll) },
      cast: { ...spellCast(def, { className: "Cleric" }, [1, 2, 3].filter((l) => l >= level), DEMO_CASTER), usesSlot: level > 0, baseLevel: level, uses: null },
    };
  });
  return { level, slots: slots && { total: slots[0], used: slots[1] }, pactSlots: null, spells };
}

const DEMO_SPELLS: SpellLevel[] = [
  demoLevel(0, null, ["Guidance|C", "Light", "Sacred Flame", "Spare the Dying", "Toll the Dead"]),
  demoLevel(1, [4, 1], ["Bane|C*", "Bless|C", "Cure Wounds", "Detect Magic|CR", "False Life|*", "Guiding Bolt", "Healing Word|b", "Shield of Faith|Cb"]),
  demoLevel(2, [3, 0], ["Aid", "Gentle Repose|R*", "Ray of Enfeeblement|C*", "Spiritual Weapon|b"]),
  demoLevel(3, [3, 2], ["Counterspell|r", "Dispel Magic", "Revivify|*", "Spirit Guardians|C", "Vampiric Touch|C*"]),
];

function demoFeature(name: string, origin: string, description: string, uses: { total: number; used: number; resets: string } | null = null): PartyFeature {
  return { name, origin, uses: uses && { id: name, entityTypeId: "demo", ...uses }, description: `<p>${description}</p>` };
}

const DEMO_FEATURES: FeatureGroup[] = [
  { title: "Cleric", features: [
    demoFeature("Spellcasting", "Cleric, level 1", "Casts cleric spells using Wisdom."),
    demoFeature("Channel Divinity", "Cleric, level 2", "Channels divine energy to turn undead, or for a domain power.", { total: 2, used: 1, resets: "Short rest" }),
    demoFeature("Destroy Undead", "Cleric, level 5", "Weak undead that fail against Turn Undead are destroyed."),
  ] },
  { title: "Grave Domain", features: [
    demoFeature("Circle of Mortality", "Grave Domain, level 1", "Healing spells restore the most possible to a creature at 0 hit points."),
    demoFeature("Eyes of the Grave", "Grave Domain, level 1", "Senses nearby undead.", { total: 3, used: 0, resets: "Long rest" }),
    demoFeature("Sentinel at Death's Door", "Grave Domain, level 6", "Turns a critical hit on a nearby ally into a normal hit.", { total: 3, used: 2, resets: "Long rest" }),
  ] },
  { title: "Hill Dwarf", features: [
    demoFeature("Darkvision", "Hill Dwarf", "Sees in the dark out to 60 feet."),
    demoFeature("Dwarven Resilience", "Hill Dwarf", "Advantage on saves against poison, and resistance to poison damage."),
    demoFeature("Dwarven Toughness", "Hill Dwarf", "One extra hit point per level."),
    demoFeature("Stonecunning", "Hill Dwarf", "Knows the history of stonework."),
  ] },
];

/** Made-up party for trying the display without a D&D Beyond login. */
const DEMO: PartyMember[] = [
  { id: 1001, name: "Brannoc Ironvow", player: "demo", race: "Hill Dwarf", classes: "Cleric 6", level: 6, portraitUrl: null, hpState: "healthy", conditions: [], inspiration: false,
    hp: { current: 51, max: 51, temp: 5 },
    stats: demoStats([14, 10, 16, 10, 17, 12], [5, 6], { Insight: "proficient", Medicine: "proficient", Religion: "proficient", History: "proficient" }),
    spells: DEMO_SPELLS, features: DEMO_FEATURES },
  { id: 1002, name: "Sela Windmere", player: "demo", race: "Wood Elf", classes: "Ranger 6", level: 6, portraitUrl: null, hpState: "hurt", conditions: [], inspiration: true },
  { id: 1003, name: "Pip Underbough", player: "demo", race: "Lightfoot Halfling", classes: "Rogue 6", level: 6, portraitUrl: null, hpState: "bloodied", conditions: [{ id: 10, name: "Poisoned", level: null }], inspiration: false },
  { id: 1004, name: "Vex Ashgrove", player: "demo", race: "Tiefling", classes: "Warlock 6", level: 6, portraitUrl: null, hpState: "critical", conditions: [], inspiration: false },
  { id: 1005, name: "Orla Stonesong", player: "demo", race: "Human", classes: "Bard 6", level: 6, portraitUrl: null, hpState: "down", conditions: [{ id: 14, name: "Unconscious", level: null }], inspiration: false },
];

export class DemoPartySource implements PartySource {
  private readonly party = structuredClone(DEMO);

  async listCampaigns(): Promise<CampaignSummary[]> {
    return [{ id: 1, name: "Demo Campaign", dmUsername: "demo" }];
  }

  async getParty(): Promise<PartyMember[]> {
    return structuredClone(this.party);
  }

  async removeFromSheet(characterId: number, effectId: string): Promise<void> {
    const member = this.party.find((m) => m.id === characterId);
    if (!member) return;
    const target = sheetTarget(effectId);
    if (target.kind === "inspiration") member.inspiration = false;
    else member.conditions = member.conditions.filter((c) => c.id !== target.conditionId);
  }

  async setUses(characterId: number, target: UseTarget, used: number): Promise<void> {
    const member = this.party.find((m) => m.id === characterId);
    if (member) findUses(member, target, used).used = used;
  }

  async spend(characterId: number, target: UseTarget): Promise<SlotCount> {
    const member = this.party.find((m) => m.id === characterId);
    if (!member) throw new Error("Unknown character");
    const count = spendOne(member, target);
    findUses(member, target, count.used).used = count.used;
    return count;
  }

  async changeHp(characterId: number, change: HpChange): Promise<HpResult> {
    const member = this.party.find((m) => m.id === characterId);
    if (!member?.hp) throw new Error("Unknown character");
    member.hp = applyHpChange(member.hp, change);
    member.hpState = hpStateFor(member.hp.current, member.hp.max);
    return { hp: member.hp, hpState: member.hpState };
  }
}
