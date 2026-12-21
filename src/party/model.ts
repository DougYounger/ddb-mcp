import type { DdbCharacter } from "../types/character.js";
import {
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
  /** Set when the sheet could not be read (usually a private sheet). */
  unavailable?: string;
}

/** Extra fields on the character JSON that the shared type doesn't declare. */
interface CharacterExtras {
  decorations?: { avatarUrl?: string | null } | null;
  conditions?: Array<{ id: number; level: number | null }> | null;
  inspiration?: boolean | null;
}

/**
 * Max HP including the Constitution modifier and per-level HP bonuses
 * (Tough, Hill Dwarf Toughness, Draconic Resilience). D&D Beyond's
 * baseHitPoints leaves these out.
 */
export function partyMaxHp(char: DdbCharacter): number {
  if (char.overrideHitPoints != null) return char.overrideHitPoints;
  const level = computeLevel(char);
  const con = computeFinalAbilityScore(
    char.stats ?? [],
    char.bonusStats ?? [],
    char.overrideStats ?? [],
    char.modifiers ?? {},
    3,
  );
  const conMod = Math.floor((con - 10) / 2);
  let perLevel = 0;
  for (const list of Object.values(char.modifiers ?? {})) {
    for (const m of list ?? []) {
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

export function summarizeCharacter(char: DdbCharacter, player: string | null = null): PartyMember {
  const extras = char as unknown as CharacterExtras;
  const max = partyMaxHp(char);
  const current = max - (char.removedHitPoints ?? 0);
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
    stats: characterStats(char),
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
}

export interface SkillStat {
  name: string;
  ability: string;
  bonus: number;
  proficiency: "none" | "half" | "proficient" | "expertise";
}

export interface CharacterStats {
  proficiencyBonus: number;
  initiative: number;
  passivePerception: number;
  abilities: AbilityStat[];
  skills: SkillStat[];
}

const ABILITY_FULL = ["Strength", "Dexterity", "Constitution", "Intelligence", "Wisdom", "Charisma"];
const ABILITY_ABBR = ["STR", "DEX", "CON", "INT", "WIS", "CHA"];

function bonusFor(char: DdbCharacter, subTypes: string[]): number {
  let total = 0;
  for (const list of Object.values(char.modifiers ?? {})) {
    if (!Array.isArray(list)) continue;
    for (const m of list) {
      if (m.type === "bonus" && subTypes.includes(m.subType)) total += m.value ?? 0;
    }
  }
  return total;
}

/**
 * Ability scores, saves and skills with their bonuses. Counts proficiency,
 * expertise, half proficiency (Jack of All Trades) and flat "bonus" modifiers
 * such as a Cloak of Protection.
 */
export function characterStats(char: DdbCharacter): CharacterStats {
  const modifiers = char.modifiers ?? {};
  const pb = calculateProficiencyBonus(computeLevel(char));
  const has = (subType: string, type: string) => hasModifierBySubType(modifiers, subType, type);
  const halfProf = has("ability-checks", "half-proficiency");

  const abilities: AbilityStat[] = ABILITY_ABBR.map((abbr, idx) => {
    const id = idx + 1;
    const score = computeFinalAbilityScore(char.stats ?? [], char.bonusStats ?? [], char.overrideStats ?? [], modifiers, id);
    const mod = Math.floor((score - 10) / 2);
    const saveSub = SAVING_THROW_SUBTYPES[id];
    const saveProficient = has(saveSub, "proficiency");
    const save = mod + (saveProficient ? pb : 0) + bonusFor(char, [saveSub, "saving-throws"]);
    return { id, abbr, name: ABILITY_FULL[idx], score, mod, save, saveProficient };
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
    const bonus = ability.mod + profPart + bonusFor(char, [skill.subType, "ability-checks"]);
    return { name: skill.name, ability: ability.abbr, bonus, proficiency };
  });

  const perception = skills.find((s) => s.name === "Perception")?.bonus ?? abilities[4].mod;
  const dex = abilities[1].mod;
  const initiative = dex + bonusFor(char, ["initiative"]) + (halfProf ? Math.floor(pb / 2) : 0);

  return {
    proficiencyBonus: pb,
    initiative,
    passivePerception: 10 + perception + bonusFor(char, ["passive-perception"]),
    abilities,
    skills,
  };
}
