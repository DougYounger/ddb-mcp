import type { DdbCharacter, DdbModifier, DdbSpell } from "../types/character.js";
import { characterFeatures, type FeatureGroup } from "./features.js";
import { armorStealthNotes, rollNotes, type RollNote } from "./rolls.js";
import { casterFor } from "./casting.js";
import { characterSpells, type SpellLevel } from "./spells.js";
import {
  calculateAc,
  ABILITY_SUBTYPE_MAP,
  calculateMaxHp,
  computeFinalAbilityScore,
  computeLevel,
} from "../utils/character-calculations.js";
import {
  CONDITION_NAMES,
  SAVING_THROW_SUBTYPES,
  SKILL_DEFINITIONS,
  calculateProficiencyBonus,
  hasModifierBySubType,
} from "../tools/character.js";

/**
 * How hurt a character looks. Players never see numbers, only this.
 *  healthy  – full hit points
 *  hurt     – took a hit, above half
 *  bloodied – half or below
 *  critical – a quarter or below
 *  down     – 0 hit points
 */
export type HpState = "healthy" | "hurt" | "bloodied" | "critical" | "down";

export interface PartyCondition {
  id: number;
  name: string;
  level: number | null;
}

export interface PartyMember {
  id: number;
  name: string;
  player: string | null;
  race: string | null;
  classes: string;
  level: number;
  portraitUrl: string | null;
  hpState: HpState;
  conditions: PartyCondition[];
  inspiration: boolean;
  /** Ability scores, saves and skills. Absent when the sheet wasn't read. */
  stats?: CharacterStats;
  /** Slots, cantrips and prepared spells by level. Empty for characters with none. */
  spells?: SpellLevel[];
  /** Class features, racial traits, feats and background feature. */
  features?: FeatureGroup[];
  /** True when subclass spells (such as domain spells) couldn't be looked up. */
  subclassSpellsMissing?: boolean;
  /** Set when the sheet could not be read (usually a private sheet). */
  unavailable?: string;
}

/** Extra fields on the character JSON that the shared type doesn't declare. */
interface CharacterExtras {
  decorations?: { avatarUrl?: string | null } | null;
  conditions?: Array<{ id: number; level: number | null }> | null;
  inspiration?: boolean | null;
  /** Manual adjustments made on the sheet, such as an overridden AC. */
  characterValues?: Array<{ typeId: number; value: unknown }> | null;
  race?: { fullName?: string; weightSpeeds?: { normal?: Partial<Record<string, number>> | null } | null } | null;
  /** Speeds typed in by hand on the sheet. */
  customSpeeds?: Array<{ movementId: number; distance: number | null }> | null;
}

/** Extra item fields that decide whether its bonuses apply. */
interface ItemExtras {
  equipped: boolean;
  isAttuned?: boolean;
  definition: { id?: number; canEquip?: boolean; canAttune?: boolean; type?: string; strengthRequirement?: number | null };
}

/** Extra class fields for spellcasting. */
interface CasterExtras {
  definition: { name: string; spellCastingAbilityId?: number | null };
  subclassDefinition: { spellCastingAbilityId?: number | null } | null;
}

/**
 * The sheet's modifiers without those that don't apply right now: items that
 * aren't worn or attuned, and bonuses that only count in some situations.
 */
function activeModifiers(char: DdbCharacter): Record<string, DdbModifier[]> {
  const items = (char.inventory ?? []) as unknown as ItemExtras[];
  const isActive = (item: ItemExtras) =>
    (item.equipped || item.definition.canEquip === false) && (!item.definition.canAttune || Boolean(item.isAttuned));

  const active: Record<string, DdbModifier[]> = {};
  for (const [source, list] of Object.entries(char.modifiers ?? {})) {
    if (!Array.isArray(list)) continue;
    active[source] = list.filter((m) => {
      if (m.type === "bonus" && (m as { restriction?: string | null }).restriction) return false;
      if (source !== "item") return true;
      const owners = items.filter((i) => i.definition.id === m.componentId);
      return owners.length === 0 || owners.some(isActive);
    });
  }
  return active;
}

/** Ability score, including items that set it to a fixed value (Headband of Intellect). */
function abilityScore(char: DdbCharacter, modifiers: Record<string, DdbModifier[]>, id: number): number {
  const score = computeFinalAbilityScore(char.stats ?? [], char.bonusStats ?? [], char.overrideStats ?? [], modifiers, id);
  if ((char.overrideStats ?? []).find((s) => s.id === id)?.value != null) return score;
  const setValues = Object.values(modifiers)
    .flat()
    .filter((m) => m.type === "set" && m.subType === ABILITY_SUBTYPE_MAP[id])
    .map((m) => m.value ?? 0);
  return Math.max(score, ...setValues);
}

/**
 * Max HP including the Constitution modifier and per-level HP bonuses
 * (Tough, Hill Dwarf Toughness, Draconic Resilience). D&D Beyond's
 * baseHitPoints leaves these out.
 */
export function partyMaxHp(char: DdbCharacter): number {
  if (char.overrideHitPoints != null) return char.overrideHitPoints;
  const level = computeLevel(char);
  const modifiers = activeModifiers(char);
  const con = abilityScore(char, modifiers, 3);
  const conMod = Math.floor((con - 10) / 2);
  let perLevel = 0;
  for (const list of Object.values(modifiers)) {
    for (const m of list) {
      if (m.type === "bonus" && m.subType === "hit-points-per-level") perLevel += m.value ?? 0;
    }
  }
  return Math.max(1, calculateMaxHp(char) + (conMod + perLevel) * level);
}

export function hpStateFor(current: number, max: number): HpState {
  if (current <= 0) return "down";
  if (current >= max) return "healthy";
  const ratio = current / max;
  if (ratio <= 0.25) return "critical";
  if (ratio <= 0.5) return "bloodied";
  return "hurt";
}

function formatClasses(char: DdbCharacter): string {
  return [...(char.classes ?? [])]
    .sort((a, b) => (b.isStartingClass ? 1 : 0) - (a.isStartingClass ? 1 : 0))
    .map((c) => `${c.definition.name} ${c.level}`)
    .join(" / ");
}

export function summarizeCharacter(
  char: DdbCharacter,
  player: string | null = null,
  subclassSpells: DdbSpell[] = [],
): PartyMember {
  const extras = char as unknown as CharacterExtras;
  const max = partyMaxHp(char);
  const current = max - (char.removedHitPoints ?? 0);
  const stats = characterStats(char);
  return {
    id: char.id,
    name: char.name,
    player,
    race: char.race?.fullName ?? null,
    classes: formatClasses(char),
    level: computeLevel(char),
    portraitUrl: extras.decorations?.avatarUrl || null,
    hpState: hpStateFor(current, max),
    conditions: (extras.conditions ?? []).map((c) => ({
      id: c.id,
      name: CONDITION_NAMES[c.id] ?? `Condition ${c.id}`,
      level: c.level ?? null,
    })),
    inspiration: Boolean(extras.inspiration),
    stats,
    spells: characterSpells(char, subclassSpells, casterFor(char, activeModifiers(char), stats, computeLevel(char))),
    features: characterFeatures(char, stats),
  };
}

// ---------------------------------------------------------------------------
// Full stats, for the featured character panel

export interface AbilityStat {
  id: number;
  abbr: string;
  name: string;
  score: number;
  mod: number;
  save: number;
  saveProficient: boolean;
  /** Advantage and disadvantage from the sheet. */
  checkNotes: RollNote[];
  saveNotes: RollNote[];
}

export interface SkillStat {
  name: string;
  ability: string;
  bonus: number;
  proficiency: "none" | "half" | "proficient" | "expertise";
  /** Advantage and disadvantage from the sheet. */
  notes: RollNote[];
}

export interface SpellcastingStat {
  className: string;
  ability: string;
  mod: number;
  attack: number;
  saveDc: number;
}

export interface SpeedStat {
  kind: "walk" | "burrow" | "climb" | "fly" | "swim";
  feet: number;
}

export interface CharacterStats {
  ac: number;
  /** Walking speed first, then any other way the character can move. */
  speeds: SpeedStat[];
  /** One entry per spellcasting class; empty for characters without one. */
  spellcasting: SpellcastingStat[];
  proficiencyBonus: number;
  initiative: number;
  abilities: AbilityStat[];
  skills: SkillStat[];
}

const ABILITY_FULL = ["Strength", "Dexterity", "Constitution", "Intelligence", "Wisdom", "Charisma"];
const ABILITY_ABBR = ["STR", "DEX", "CON", "INT", "WIS", "CHA"];

function bonusFor(modifiers: Record<string, DdbModifier[]>, subTypes: string[]): number {
  let total = 0;
  for (const list of Object.values(modifiers)) {
    for (const m of list) {
      if (m.type === "bonus" && subTypes.includes(m.subType)) total += m.value ?? 0;
    }
  }
  return total;
}

/** Used when the sheet doesn't say which ability a class casts with. */
const CASTING_ABILITY: Record<string, number> = {
  Artificer: 4, Bard: 6, Cleric: 5, Druid: 5, Paladin: 6, Ranger: 5, Sorcerer: 6, Warlock: 6, Wizard: 4,
};

/** AC from worn armor, shield and bonuses, honoring manual changes on the sheet. */
function armorClass(char: DdbCharacter, modifiers: Record<string, DdbModifier[]>, dexScore: number): number {
  const values = (char as unknown as CharacterExtras).characterValues ?? [];
  // D&D Beyond's typeIds: 1 = AC override, 2 = extra magic bonus, 3 = extra misc bonus.
  const manual = (typeId: number) => {
    const value = values.find((v) => v.typeId === typeId)?.value;
    return value == null || value === "" ? null : Number(value);
  };
  const override = manual(1);
  if (override !== null) return override;

  const armored = (char.inventory ?? []).some((i) => i.equipped && /armor/i.test(i.definition.type ?? ""));
  const wrongKind = armored ? "unarmored-armor-class" : "armored-armor-class";
  const applicable = Object.fromEntries(
    Object.entries(modifiers).map(([source, list]) => [source, list.filter((m) => m.subType !== wrongKind)]),
  );
  const ac = calculateAc({
    ...char,
    inventory: char.inventory ?? [],
    stats: char.stats ?? [],
    bonusStats: char.bonusStats ?? [],
    overrideStats: [...(char.overrideStats ?? []).filter((s) => s.id !== 2), { id: 2, value: dexScore }],
    modifiers: applicable,
  });
  return ac + (manual(2) ?? 0) + (manual(3) ?? 0);
}

/** Movement kinds with D&D Beyond's movementId and the name its modifiers use. */
const MOVEMENT: Array<{ kind: SpeedStat["kind"]; movementId: number; modifier: string }> = [
  { kind: "walk", movementId: 1, modifier: "walking" },
  { kind: "burrow", movementId: 2, modifier: "burrowing" },
  { kind: "climb", movementId: 3, modifier: "climbing" },
  { kind: "fly", movementId: 4, modifier: "flying" },
  { kind: "swim", movementId: 5, modifier: "swimming" },
];

function movementSpeeds(char: DdbCharacter, modifiers: Record<string, DdbModifier[]>, strength: number): SpeedStat[] {
  const extras = char as unknown as CharacterExtras;
  const racial = extras.race?.weightSpeeds?.normal ?? {};
  const all = Object.values(modifiers).flat();
  const worn = ((char.inventory ?? []) as unknown as ItemExtras[]).filter((i) => i.equipped);
  const unarmored = !worn.some((i) => /armor|shield/i.test(i.definition.type ?? ""));

  // Armor that's too heavy slows everyone but dwarves.
  const tooHeavy = worn.some((i) => (i.definition.strengthRequirement ?? 0) > strength);
  const penalty = tooHeavy && !/dwarf/i.test(extras.race?.fullName ?? "") ? 10 : 0;
  const everySpeed = bonusFor(modifiers, ["speed"]) - penalty;

  const speeds: SpeedStat[] = [];
  let walk = 0;
  for (const { kind, movementId, modifier } of MOVEMENT) {
    const custom = extras.customSpeeds?.find((s) => s.movementId === movementId)?.distance;
    // A granted speed with no value means "equal to your walking speed".
    const granted = all
      .filter((m) => m.type === "set" && m.subType === `innate-speed-${modifier}`)
      .map((m) => m.value ?? walk - everySpeed);
    const base = Math.max(racial[kind] ?? (kind === "walk" ? 30 : 0), ...granted);
    let feet = 0;
    if (custom != null) {
      feet = custom;
    } else if (base > 0) {
      feet = base + everySpeed + bonusFor(modifiers, [`speed-${modifier}`]);
      if (kind === "walk" && unarmored) feet += bonusFor(modifiers, ["unarmored-movement"]);
    }
    if (kind === "walk") walk = feet;
    if (kind === "walk" || feet > 0) speeds.push({ kind, feet: Math.max(0, feet) });
  }
  return speeds;
}

/**
 * Ability scores, saves and skills with their bonuses. Counts proficiency,
 * expertise, half proficiency (Jack of All Trades) and flat "bonus" modifiers
 * such as a Cloak of Protection.
 */
export function characterStats(char: DdbCharacter): CharacterStats {
  const modifiers = activeModifiers(char);
  const pb = calculateProficiencyBonus(computeLevel(char));
  const has = (subType: string, type: string) => hasModifierBySubType(modifiers, subType, type);
  const halfProf = has("ability-checks", "half-proficiency");

  const checkSubTypes = (id: number) => ["ability-checks", `${ABILITY_FULL[id - 1].toLowerCase()}-ability-checks`];

  const abilities: AbilityStat[] = ABILITY_ABBR.map((abbr, idx) => {
    const id = idx + 1;
    const score = abilityScore(char, modifiers, id);
    const mod = Math.floor((score - 10) / 2);
    const saveSub = SAVING_THROW_SUBTYPES[id];
    const saveProficient = has(saveSub, "proficiency");
    const save = mod + (saveProficient ? pb : 0) + bonusFor(modifiers, [saveSub, "saving-throws"]);
    return {
      id, abbr, name: ABILITY_FULL[idx], score, mod, save, saveProficient,
      checkNotes: rollNotes(char, modifiers, checkSubTypes(id)),
      saveNotes: rollNotes(char, modifiers, [saveSub, "saving-throws"]),
    };
  });

  const skills: SkillStat[] = SKILL_DEFINITIONS.map((skill) => {
    const ability = abilities[skill.abilityId - 1];
    let proficiency: SkillStat["proficiency"] = "none";
    let profPart = 0;
    if (has(skill.subType, "expertise")) {
      proficiency = "expertise";
      profPart = pb * 2;
    } else if (has(skill.subType, "proficiency")) {
      proficiency = "proficient";
      profPart = pb;
    } else if (halfProf || has(skill.subType, "half-proficiency")) {
      proficiency = "half";
      profPart = Math.floor(pb / 2);
    }
    const bonus = ability.mod + profPart + bonusFor(modifiers, [skill.subType, "ability-checks"]);
    const notes = rollNotes(char, modifiers, [skill.subType, "skill-checks", ...checkSubTypes(skill.abilityId)]);
    if (skill.subType === "stealth") notes.push(...armorStealthNotes(char, modifiers));
    return { name: skill.name, ability: ability.abbr, bonus, proficiency, notes };
  });

  const dex = abilities[1].mod;
  const initiative = dex + bonusFor(modifiers, ["initiative"]) + (halfProf ? Math.floor(pb / 2) : 0);

  const spellcasting: SpellcastingStat[] = [];
  for (const cls of (char.classes ?? []) as unknown as CasterExtras[]) {
    const className = cls.definition.name;
    const abilityId =
      cls.definition.spellCastingAbilityId ?? cls.subclassDefinition?.spellCastingAbilityId ?? CASTING_ABILITY[className];
    const ability = abilities[(abilityId ?? 0) - 1];
    if (!ability) continue;
    const prefix = className.toLowerCase();
    spellcasting.push({
      className,
      ability: ability.abbr,
      mod: ability.mod,
      attack: pb + ability.mod + bonusFor(modifiers, ["spell-attacks", `${prefix}-spell-attacks`]),
      saveDc: 8 + pb + ability.mod + bonusFor(modifiers, ["spell-save-dc", `${prefix}-spell-save-dc`]),
    });
  }

  return {
    ac: armorClass(char, modifiers, abilities[1].score),
    speeds: movementSpeeds(char, modifiers, abilities[0].score),
    spellcasting,
    proficiencyBonus: pb,
    initiative,
    abilities,
    skills,
  };
}
