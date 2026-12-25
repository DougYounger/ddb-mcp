import type { DdbCharacter, DdbSpell } from "../types/character.js";
import { ABILITY_NAMES } from "../utils/character-calculations.js";
import { limitedUseTotal, type LimitedUse } from "../utils/limited-use.js";
import { spellCast, type CastDefinition, type Caster, type CastSource, type SpellCast } from "./casting.js";
import { castingClasses, ownSlots, pactSlots, spellSlots, type CasterClass, type SlotCount } from "../utils/spell-slots.js";

export interface PartySpell {
  name: string;
  concentration: boolean;
  ritual: boolean;
  /** Set when it isn't cast as a normal action. */
  quick: "bonus" | "reaction" | null;
  /** Prepared for free, such as Cleric domain spells. */
  alwaysPrepared: boolean;
  details: SpellDetails;
  /** What casting it spends and rolls. */
  cast: SpellCast;
}

/** What the information panel shows for a spell. */
export interface SpellDetails {
  school: string;
  castingTime: string;
  range: string;
  components: string;
  duration: string;
  /** Ability the target saves with, such as "WIS". */
  save: string | null;
  attackRoll: boolean;
  /** HTML from D&D Beyond. The page cleans it before showing it. */
  description: string;
}

export interface SpellLevel {
  /** 0 is cantrips. */
  level: number;
  slots: SlotCount | null;
  /** Warlock slots, which are tracked apart from the others. */
  pactSlots: SlotCount | null;
  spells: PartySpell[];
}

/** Spell definition fields that the shared type doesn't declare. */
interface DefinitionExtras {
  castingTimeDescription?: string | null;
  requiresAttackRoll?: boolean;
  requiresSavingThrow?: boolean;
  saveDcAbilityId?: number | null;
}

const ACTIVATION: Record<number, string> = {
  1: "action", 2: "no action", 3: "bonus action", 4: "reaction", 6: "minute", 7: "hour", 8: "special",
};
const QUICK: Record<number, PartySpell["quick"]> = { 3: "bonus", 4: "reaction" };
const COMPONENTS: Record<number, string> = { 1: "V", 2: "S", 3: "M" };

const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? "" : "s"}`;

function castingTime(def: DdbSpell["definition"] & DefinitionExtras): string {
  const unit = ACTIVATION[def.activation?.activationType ?? 0];
  const time = def.activation?.activationTime || 1;
  const base = !unit ? "" : unit === "special" || unit === "no action" ? unit : plural(time, unit);
  const text = [base, def.castingTimeDescription?.trim()].filter(Boolean).join(", ");
  return text ? text[0].toUpperCase() + text.slice(1) : "";
}

function rangeText(range: DdbSpell["definition"]["range"]): string {
  if (!range) return "";
  const base = range.rangeValue ? `${range.rangeValue} ft` : (range.origin ?? "");
  return range.aoeType && range.aoeValue ? `${base} (${range.aoeValue} ft ${range.aoeType.toLowerCase()})` : base;
}

function durationText(def: DdbSpell["definition"]): string {
  const d = def.duration;
  if (!d) return "";
  const length = d.durationInterval && d.durationUnit ? plural(d.durationInterval, d.durationUnit.toLowerCase()) : "";
  if (def.concentration) return length ? `Concentration, up to ${length}` : "Concentration";
  return length || d.durationType || "";
}

function spellDetails(def: DdbSpell["definition"] & DefinitionExtras): SpellDetails {
  const letters = (def.components ?? []).map((c) => COMPONENTS[c]).filter(Boolean).join(", ");
  return {
    school: def.school ?? "",
    castingTime: castingTime(def),
    range: rangeText(def.range),
    components: def.componentsDescription ? `${letters} (${def.componentsDescription})` : letters,
    duration: durationText(def),
    save: def.requiresSavingThrow ? (ABILITY_NAMES[(def.saveDcAbilityId ?? 0) - 1] ?? null) : null,
    attackRoll: Boolean(def.requiresAttackRoll),
    description: def.description ?? "",
  };
}

type SheetSpell = Omit<DdbSpell, "definition"> & {
  definition: DdbSpell["definition"] | null;
  countsAsKnownSpell?: boolean | null;
  entityTypeId?: number | null;
  castAtLevel?: number | null;
  spellCastingAbilityId?: number | null;
  limitedUse?: LimitedUse | null;
};

interface SpellExtras {
  classSpells?: Array<{ characterClassId: number; spells?: SheetSpell[] | null }> | null;
}

/** True when the class picks from a longer list each day, so unprepared spells must be left out. */
function preparesSpells(cls: CasterClass): boolean {
  const { spellRules, spellPrepareType } = cls.definition;
  const hasColumn = (column?: Array<number | null> | null) => (column ?? []).some((n) => Boolean(n));
  if (hasColumn(spellRules?.levelPreparedSpellMaxes)) return true;
  if (hasColumn(spellRules?.levelSpellKnownMaxes)) return false;
  return Boolean(spellPrepareType);
}

export interface SubclassSpellRequest {
  subclassId: number;
  /** Highest spell level the class can cast. */
  maxLevel: number;
}

/** Subclasses whose always-prepared spells must be looked up: the sheet leaves them out. */
export function subclassSpellRequests(char: DdbCharacter): SubclassSpellRequest[] {
  return castingClasses(char).flatMap((cls) => {
    const subclassId = cls.subclassDefinition?.id;
    const slots = ownSlots(cls);
    let maxLevel = slots.length;
    while (maxLevel > 0 && !slots[maxLevel - 1]) maxLevel--;
    return subclassId && maxLevel > 0 ? [{ subclassId, maxLevel }] : [];
  });
}

const NO_BONUSES: Caster = {
  level: 1, proficiencyBonus: 2, abilityMod: () => 0, spellcasting: [], cantripDamage: () => 0, healingBonus: () => 0, maxHealingAtZero: false,
};

/**
 * Cantrips and prepared spells by level, with slots. `subclassSpells` are the
 * always-prepared spells looked up for the character's subclasses, and `caster`
 * holds what the character adds to their rolls.
 */
export function characterSpells(char: DdbCharacter, subclassSpells: DdbSpell[] = [], caster: Caster = NO_BONUSES): SpellLevel[] {
  const extras = char as unknown as SpellExtras;
  const byLevel = new Map<number, Map<string, PartySpell>>();
  const slotLevels = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((level) => spellSlots(char, level) || pactSlots(char, level));

  const countUses = (spell: SheetSpell): SpellCast["uses"] => {
    const use = spell.limitedUse;
    if (!use || spell.id == null || !spell.entityTypeId) return null;
    const total = limitedUseTotal(use, (id) => caster.abilityMod(id), caster.proficiencyBonus);
    if (total <= 0) return null;
    return { id: String(spell.id), entityTypeId: String(spell.entityTypeId), total, used: Math.min(Math.max(use.numberUsed ?? 0, 0), total) };
  };

  const add = (spell: SheetSpell, alwaysPrepared: boolean, source: CastSource, usesSlot = spell.usesSpellSlot) => {
    const def = spell.definition;
    if (!def) return;
    const spells = byLevel.get(def.level) ?? new Map<string, PartySpell>();
    byLevel.set(def.level, spells);
    const known = spells.get(def.name);
    const baseLevel = spell.castAtLevel ?? def.level;
    const levels = [baseLevel, ...slotLevels.filter((level) => level >= def.level)];
    const cast: SpellCast = {
      ...spellCast(def as CastDefinition, source, levels, caster),
      usesSlot: def.level > 0 && Boolean(usesSlot || known?.cast.usesSlot),
      baseLevel,
      uses: countUses(spell),
    };
    // The same spell can be granted twice, such as once a day for free and also with slots.
    if (known?.cast.uses && !cast.uses) Object.assign(cast, { uses: known.cast.uses, baseLevel: known.cast.baseLevel, levels: { ...known.cast.levels, ...cast.levels } });
    spells.set(def.name, {
      name: def.name,
      concentration: Boolean(def.concentration),
      ritual: Boolean(def.ritual),
      quick: QUICK[def.activation?.activationType ?? 0] ?? null,
      alwaysPrepared: def.level > 0 && (alwaysPrepared || Boolean(known?.alwaysPrepared)),
      details: spellDetails(def),
      cast,
    });
  };

  for (const entry of extras.classSpells ?? []) {
    const cls = ((char.classes ?? []) as unknown as CasterClass[]).find((c) => c.id === entry.characterClassId);
    const knownCounts = !cls || !preparesSpells(cls);
    for (const spell of entry.spells ?? []) {
      const ready =
        spell.definition?.level === 0 ||
        spell.prepared ||
        spell.alwaysPrepared ||
        (knownCounts && Boolean(spell.countsAsKnownSpell));
      if (ready) add(spell, spell.alwaysPrepared, { className: cls?.definition.name });
    }
  }
  // Spells granted by class features, race, background and feats need no preparing.
  for (const source of ["class", "race", "background", "feat"] as const) {
    for (const spell of char.spells?.[source] ?? []) add(spell, true, { abilityId: (spell as SheetSpell).spellCastingAbilityId });
  }
  // Looked-up spells come without a sheet entry, but they are cast with slots like any class spell.
  for (const spell of subclassSpells) add(spell, true, {}, true);

  const levels: SpellLevel[] = [];
  for (let level = 0; level <= 9; level++) {
    const slots = spellSlots(char, level);
    const pact = pactSlots(char, level);
    const spells = [...(byLevel.get(level)?.values() ?? [])].sort((a, b) => a.name.localeCompare(b.name));
    if (slots || pact || spells.length > 0) levels.push({ level, slots, pactSlots: pact, spells });
  }
  return levels;
}
