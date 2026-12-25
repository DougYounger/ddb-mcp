import type { DdbCharacter, DdbModifier, DdbSpell } from "../types/character.js";
import type { SpellcastingStat } from "./model.js";

/**
 * What casting a spell rolls. D&D Beyond describes damage and healing as
 * modifiers on the spell, each with its own dice, upcasting and a note such as
 * "Evil Alignment" that says when it applies.
 */

export interface RollPart {
  count: number;
  /** 0 when there is only a fixed bonus. */
  sides: number;
  bonus: number;
  /** Damage type, such as "Necrotic". Empty for healing. */
  type: string;
}

export interface CastOption {
  /** When this option applies, or null when it is the only one. */
  label: string | null;
  parts: RollPart[];
  /** Every die counts as its highest number instead of being rolled. */
  maximize?: boolean;
}

export interface CastRoll {
  kind: "damage" | "healing" | "temporary";
  /** One of these is rolled. */
  choices: CastOption[];
  /** Each of these can be added on top. */
  extras: CastOption[];
}

export interface CastLevel {
  /** Attack rolls to make, each with its own damage, such as 3 for Scorching Ray. */
  attacks: number;
  rolls: CastRoll[];
}

export interface SpellCast {
  /** Bonus for the spell attack roll, or null when there is none to make. */
  attack: number | null;
  /** The spell is part of a weapon attack, which isn't rolled here. */
  weaponAttack: boolean;
  saveDc: number | null;
  usesSlot: boolean;
  /** Stays around after casting and rolls damage later, such as Spiritual Weapon. Casting and rolling are separate. */
  lasts: boolean;
  /** Level it is cast at without a slot. */
  baseLevel: number;
  /** Free castings that come back on a rest, as counted on the sheet. */
  uses: { id: string; entityTypeId: string; total: number; used: number } | null;
  /** What is rolled, by the level the spell is cast at. */
  levels: Record<number, CastLevel>;
}

/** What the character adds to their spells. */
export interface Caster {
  level: number;
  proficiencyBonus: number;
  /** Modifier by ability id, 1 to 6. */
  abilityMod(id: number): number;
  spellcasting: SpellcastingStat[];
  cantripDamage(className: string): number;
  healingBonus(castLevel: number): number;
  /** Heals the most possible at 0 hit points (Circle of Mortality). */
  maxHealingAtZero: boolean;
}

interface Dice {
  diceCount?: number | null;
  diceValue?: number | null;
  fixedValue?: number | null;
}

interface HigherLevel {
  level: number | null;
  typeId?: number;
  dice?: Dice | null;
  value?: number | null;
}

interface SpellModifier {
  type: string;
  subType: string;
  friendlySubtypeName?: string;
  restriction?: string | null;
  die?: Dice | null;
  usePrimaryStat?: boolean;
  atHigherLevels?: { higherLevelDefinitions?: HigherLevel[] | null } | null;
}

/** Spell fields that the shared type doesn't declare. */
export type CastDefinition = DdbSpell["definition"] & {
  requiresAttackRoll?: boolean;
  requiresSavingThrow?: boolean;
  asPartOfWeaponAttack?: boolean;
  scaleType?: string | null;
  spellGroups?: number[] | null;
  modifiers?: SpellModifier[] | null;
  atHigherLevels?: { higherLevelDefinitions?: HigherLevel[] | null } | null;
};

/** In D&D Beyond's higher-level entries, more targets, darts or rays. */
const MORE_PROJECTILES = 16;
const HEALING_GROUP = 1;
const BONUS_PER_SPELL_LEVEL = 3;

const PROJECTILES = /^(\d+) (dart|ray|beam|missile|bolt)s?$/i;

export function casterFor(
  char: DdbCharacter,
  modifiers: Record<string, DdbModifier[]>,
  stats: { proficiencyBonus: number; spellcasting: SpellcastingStat[]; abilities: Array<{ id: number; mod: number }> },
  level: number,
): Caster {
  const all = Object.values(modifiers).flat() as Array<DdbModifier & { statId?: number | null; bonusTypes?: number[] | null }>;
  const abilityMod = (id: number) => stats.abilities.find((a) => a.id === id)?.mod ?? 0;
  const amount = (m: (typeof all)[number]) => (m.value ?? 0) + (m.statId ? abilityMod(m.statId) : 0);
  const bonuses = (subType: string) => all.filter((m) => m.type === "bonus" && m.subType === subType);

  const healing = bonuses("spell-group-healing");
  const features = (char.classes ?? []).flatMap((c) => [
    ...((c as { classFeatures?: Array<{ definition?: { name?: string; requiredLevel?: number } }> }).classFeatures ?? []),
  ].filter((f) => (f.definition?.requiredLevel ?? 1) <= c.level));
  return {
    level,
    proficiencyBonus: stats.proficiencyBonus,
    abilityMod,
    spellcasting: stats.spellcasting,
    cantripDamage: (className) =>
      bonuses(`${className.toLowerCase().replace(/\s+/g, "-")}-cantrip-damage`).reduce((sum, m) => sum + amount(m), 0),
    healingBonus: (castLevel) =>
      Math.max(0, ...healing.map((m) => amount(m) + (m.bonusTypes?.includes(BONUS_PER_SPELL_LEVEL) ? castLevel : 0))),
    maxHealingAtZero: features.some((f) => f.definition?.name === "Circle of Mortality"),
  };
}

type Scaled = RollPart & { restriction: string; key: string };

const KINDS: Record<string, CastRoll["kind"]> = { "hit-points": "healing", "temporary-hit-points": "temporary" };

function kindOf(m: SpellModifier): CastRoll["kind"] | null {
  if (m.type === "damage") return "damage";
  return m.type === "bonus" ? (KINDS[m.subType] ?? null) : null;
}

/** The entry for the highest level reached, for spells that list totals by level. */
function reached(entries: HigherLevel[], level: number): HigherLevel | null {
  return entries.filter((e) => e.level !== null && e.level <= level).sort((a, b) => b.level! - a.level!)[0] ?? null;
}

const higherLevels = (m: SpellModifier) => m.atHigherLevels?.higherLevelDefinitions ?? [];
const sameDice = (list: Array<Pick<RollPart, "count" | "sides">>) =>
  list.every((p) => p.count === list[0].count && p.sides === list[0].sides);

/** A modifier's dice at a level, or null when it rolls nothing there. */
function scale(m: SpellModifier, entries: HigherLevel[], def: CastDefinition, castLevel: number, caster: Caster, mod: number): Scaled | null {
  let count = m.die?.diceCount ?? 0;
  let sides = m.die?.diceValue ?? 0;
  let bonus = m.die?.fixedValue ?? 0;
  if (def.scaleType === "characterlevel" || def.scaleType === "spelllevel") {
    // These list the total for each level.
    const total = reached(entries, def.scaleType === "characterlevel" ? caster.level : castLevel);
    if (total?.dice) {
      count = total.dice.diceCount ?? 0;
      sides = total.dice.diceValue ?? 0;
      bonus = total.dice.fixedValue ?? 0;
    }
  } else if (castLevel > def.level) {
    // The others list what is added each time the slot is `level` levels higher.
    const step = entries.find((e) => e.level) ?? entries[0];
    const times = step ? Math.floor((castLevel - def.level) / (step.level || 1)) : 0;
    if (step?.dice?.diceCount) {
      count += step.dice.diceCount * times;
      sides ||= step.dice.diceValue ?? 0;
    }
    bonus += (step?.dice?.fixedValue ?? step?.value ?? 0) * times;
  }
  // A die without a count stands for the weapon's own damage.
  if (count <= 0 && (sides > 0 || !m.usePrimaryStat) && bonus === 0) return null;
  if (m.usePrimaryStat) bonus += mod;
  const damage = m.type === "damage";
  return {
    count, sides, bonus,
    type: damage ? (m.friendlySubtypeName ?? m.subType) : "",
    restriction: (m.restriction ?? "").trim(),
    key: `${m.die?.diceCount ?? 0}d${m.die?.diceValue ?? 0}`,
  };
}

const part = ({ count, sides, bonus, type }: RollPart): RollPart => ({ count, sides, bonus, type });
const option = (label: string | null, parts: RollPart[]): CastOption => ({ label, parts: parts.map(part) });

/** The same dice for several damage types means picking a type; otherwise they add up. */
function typesOrSum(parts: Scaled[], fewestTypes: number): CastOption[] {
  const types = new Set(parts.map((p) => p.type));
  if (parts.length >= fewestTypes && types.size === parts.length && sameDice(parts)) return parts.map((p) => option(p.type, [p]));
  return [option(null, parts)];
}

function byRestriction(parts: Scaled[]): Scaled[][] {
  const groups = new Map<string, Scaled[]>();
  for (const p of parts) groups.set(p.restriction, [...(groups.get(p.restriction) ?? []), p]);
  return [...groups.values()];
}

function sentence(text: string): string {
  const clean = text.replace(/\s+/g, " ").replace(/\.$/, "").trim();
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

/** Other dice the spell rolls under some condition, such as Toll the Dead's d12. */
function conditionalDice(def: CastDefinition, restriction: string): { label: string; sides: number } | null {
  const text = (def.description ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ");
  const inText = /\b(if [^.,]+), [^.]*\binstead\b[^.]*?\b\d+d(\d+)\b[^.]*\bdamage\b/i.exec(text);
  if (inText) return { label: sentence(inText[1]), sides: Number(inText[2]) };
  const inNote = /\bbecomes an? d(\d+) (if [^.]+)/i.exec(restriction);
  return inNote ? { label: sentence(inNote[2]), sides: Number(inNote[1]) } : null;
}

function castRoll(kind: CastRoll["kind"], parts: Scaled[]): CastRoll {
  const always = parts.filter((p) => !p.restriction);
  const limited = byRestriction(parts.filter((p) => p.restriction));
  if (always.length > 0) {
    return {
      kind,
      // Two types can both apply (Flame Strike), but three or more are a pick (Dragon's Breath).
      choices: typesOrSum(always, 3),
      extras: limited.map((group) => option(sentence(group[0].restriction), group)),
    };
  }
  if (limited.length === 1) return { kind, choices: typesOrSum(limited[0], 2), extras: [] };
  return { kind, choices: limited.map((group) => option(sentence(group[0].restriction), group)), extras: [] };
}

function rollsAtLevel(def: CastDefinition, level: number, caster: Caster, mod: number, cantripDamage: number): CastLevel {
  const mods = (def.modifiers ?? []).filter((m) => kindOf(m));
  let projectiles = 1;
  for (const m of mods) projectiles = Math.max(projectiles, Number(PROJECTILES.exec((m.restriction ?? "").trim())?.[1] ?? 1));
  const more = def.atHigherLevels?.higherLevelDefinitions?.find((h) => h.typeId === MORE_PROJECTILES);
  if (def.level === 0 && (more || def.name === "Eldritch Blast")) {
    projectiles = 1 + [5, 11, 17].filter((l) => caster.level >= l).length;
  } else if (more && projectiles > 1) {
    projectiles += (more.value || 1) * Math.floor((level - def.level) / (more.level || 1));
  }
  const attacks = def.requiresAttackRoll && !def.asPartOfWeaponAttack ? projectiles : 1;

  const rolls: CastRoll[] = [];
  for (const kind of ["damage", "healing", "temporary"] as const) {
    const parts = mods.filter((m) => kindOf(m) === kind).flatMap((m) => {
      // D&D Beyond leaves the upcasting off some alternatives (Spirit Guardians' necrotic).
      const twin = mods.find((o) => kindOf(o) === kind && o.restriction && m.restriction && higherLevels(o).length > 0 &&
        o.die?.diceCount === m.die?.diceCount && o.die?.diceValue === m.die?.diceValue);
      const entries = higherLevels(m).length > 0 || !twin ? higherLevels(m) : higherLevels(twin);
      const scaled = scale(m, entries, def, level, caster, mod);
      if (!scaled) return [];
      if (PROJECTILES.test(scaled.restriction)) scaled.restriction = "";
      // Without attack rolls, as with Magic Missile, every dart lands: roll them together.
      if (!def.requiresAttackRoll) {
        scaled.count *= projectiles;
        scaled.bonus *= projectiles;
      }
      return [scaled];
    });
    if (parts.length === 0) continue;

    const roll = castRoll(kind, parts);
    if (kind === "damage") {
      const other = parts.length === 1 && conditionalDice(def, parts[0].restriction);
      if (other && other.sides !== parts[0].sides) {
        roll.choices = [option("Normal", parts), option(other.label, [{ ...parts[0], sides: other.sides }])];
      }
      for (const choice of roll.choices) choice.parts[0].bonus += cantripDamage;
    }
    if (kind === "healing") {
      if (def.spellGroups?.includes(HEALING_GROUP)) for (const c of roll.choices) c.parts[0].bonus += caster.healingBonus(level);
      if (caster.maxHealingAtZero && parts.some((p) => p.count > 0)) {
        roll.choices = roll.choices.flatMap((c) => [
          { ...c, label: c.label ?? "Normal" },
          { ...c, label: "Target is at 0 hit points: most possible", maximize: true },
        ]);
      }
    }
    rolls.push(roll);
  }
  return { attacks, rolls };
}

/** Whether a spell that isn't a cantrip lasts past the next round and has damage to roll. */
function lastsWithDamage(def: CastDefinition): boolean {
  if (def.level === 0 || !def.duration || !(def.modifiers ?? []).some((m) => kindOf(m) === "damage")) return false;
  const { durationType, durationInterval, durationUnit } = def.duration;
  return durationType !== "Instantaneous" && !(durationUnit === "Round" && durationInterval === 1);
}

/** Where a spell comes from decides which ability and bonuses it uses. */
export interface CastSource {
  className?: string | null;
  abilityId?: number | null;
}

export function spellCast(
  def: CastDefinition,
  source: CastSource,
  castLevels: number[],
  caster: Caster,
): Omit<SpellCast, "usesSlot" | "baseLevel" | "uses"> {
  const abilities = ["STR", "DEX", "CON", "INT", "WIS", "CHA"];
  let stat = caster.spellcasting.find((s) => s.className === source.className);
  if (!stat && source.abilityId) {
    const mod = caster.abilityMod(source.abilityId);
    stat = caster.spellcasting.find((s) => s.ability === abilities[source.abilityId! - 1]) ??
      { className: "", ability: abilities[source.abilityId - 1], mod, attack: caster.proficiencyBonus + mod, saveDc: 8 + caster.proficiencyBonus + mod };
  }
  stat ??= caster.spellcasting[0];
  const mod = stat?.mod ?? 0;
  const cantripDamage = def.level === 0 && source.className ? caster.cantripDamage(source.className) : 0;
  const levels = def.level === 0 ? [0] : [...new Set(castLevels)];
  return {
    attack: def.requiresAttackRoll && !def.asPartOfWeaponAttack ? (stat?.attack ?? null) : null,
    lasts: lastsWithDamage(def),
    weaponAttack: Boolean(def.asPartOfWeaponAttack),
    saveDc: def.requiresSavingThrow ? (stat?.saveDc ?? null) : null,
    levels: Object.fromEntries(levels.map((level) => [level, rollsAtLevel(def, level, caster, mod, cantripDamage)])),
  };
}
