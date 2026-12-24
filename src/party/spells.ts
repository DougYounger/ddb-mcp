import type { DdbCharacter, DdbSpell } from "../types/character.js";

export interface PartySpell {
  name: string;
  concentration: boolean;
  ritual: boolean;
  /** Prepared for free, such as Cleric domain spells. */
  alwaysPrepared: boolean;
}

export interface SlotCount {
  total: number;
  used: number;
}

export interface SpellLevel {
  /** 0 is cantrips. */
  level: number;
  slots: SlotCount | null;
  /** Warlock slots, which are tracked apart from the others. */
  pactSlots: SlotCount | null;
  spells: PartySpell[];
}

interface SpellRules {
  levelSpellSlots?: number[][] | null;
  levelPreparedSpellMaxes?: Array<number | null> | null;
  levelSpellKnownMaxes?: Array<number | null> | null;
  multiClassSpellSlotDivisor?: number | null;
}

/** Class fields for spellcasting that the shared type doesn't declare. */
interface CasterClass {
  id: number;
  level: number;
  definition: { name: string; canCastSpells?: boolean; spellPrepareType?: number | null; spellRules?: SpellRules | null };
  subclassDefinition: { id?: number; canCastSpells?: boolean } | null;
}

interface SlotEntry {
  level: number;
  used: number;
}

type SheetSpell = Omit<DdbSpell, "definition"> & {
  definition: DdbSpell["definition"] | null;
  countsAsKnownSpell?: boolean | null;
};

interface SpellExtras {
  classSpells?: Array<{ characterClassId: number; spells?: SheetSpell[] | null }> | null;
  spellSlots?: SlotEntry[] | null;
  pactMagic?: SlotEntry[] | null;
}

/** Slots by combined caster level, for characters with more than one casting class. */
const MULTICLASS_SLOTS = [
  [], [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1, 1],
  [4, 3, 3, 3, 3, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1],
];

function castingClasses(char: DdbCharacter): CasterClass[] {
  return ((char.classes ?? []) as unknown as CasterClass[]).filter(
    (c) => c.definition.canCastSpells || c.subclassDefinition?.canCastSpells,
  );
}

function ownSlots(cls: CasterClass): number[] {
  return cls.definition.spellRules?.levelSpellSlots?.[cls.level] ?? [];
}

const isPactCaster = (cls: CasterClass) => cls.definition.name === "Warlock";

/** Slots per level (index 0 is 1st level). D&D Beyond only stores how many are used. */
function slotTotals(char: DdbCharacter): number[] {
  const casters = castingClasses(char).filter((c) => !isPactCaster(c));
  if (casters.length === 0) return [];
  if (casters.length === 1) return ownSlots(casters[0]);
  const casterLevel = casters.reduce((sum, c) => {
    const share = c.level / (c.definition.spellRules?.multiClassSpellSlotDivisor || 1);
    return sum + (c.definition.name === "Artificer" ? Math.ceil(share) : Math.floor(share));
  }, 0);
  return MULTICLASS_SLOTS[Math.min(casterLevel, 20)];
}

function pactTotals(char: DdbCharacter): number[] {
  const warlock = castingClasses(char).find(isPactCaster);
  return warlock ? ownSlots(warlock) : [];
}

function countSlots(totals: number[], entries: SlotEntry[] | null | undefined, level: number): SlotCount | null {
  const total = totals[level - 1] ?? 0;
  if (total <= 0) return null;
  const used = Array.isArray(entries) ? (entries.find((e) => e.level === level)?.used ?? 0) : 0;
  // After a level or class change the sheet can hold more used slots than exist.
  return { total, used: Math.min(Math.max(used, 0), total) };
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

/**
 * Cantrips and prepared spells by level, with slots. `subclassSpells` are the
 * always-prepared spells looked up for the character's subclasses.
 */
export function characterSpells(char: DdbCharacter, subclassSpells: DdbSpell[] = []): SpellLevel[] {
  const extras = char as unknown as SpellExtras;
  const byLevel = new Map<number, Map<string, PartySpell>>();

  const add = (spell: SheetSpell, alwaysPrepared: boolean) => {
    const def = spell.definition;
    if (!def) return;
    const spells = byLevel.get(def.level) ?? new Map<string, PartySpell>();
    byLevel.set(def.level, spells);
    const known = spells.get(def.name);
    spells.set(def.name, {
      name: def.name,
      concentration: Boolean(def.concentration),
      ritual: Boolean(def.ritual),
      alwaysPrepared: def.level > 0 && (alwaysPrepared || Boolean(known?.alwaysPrepared)),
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
      if (ready) add(spell, spell.alwaysPrepared);
    }
  }
  // Spells granted by class features, race, background and feats need no preparing.
  for (const source of ["class", "race", "background", "feat"] as const) {
    for (const spell of char.spells?.[source] ?? []) add(spell, true);
  }
  for (const spell of subclassSpells) add(spell, true);

  const regular = slotTotals(char);
  const pact = pactTotals(char);
  const levels: SpellLevel[] = [];
  for (let level = 0; level <= 9; level++) {
    const slots = level > 0 ? countSlots(regular, extras.spellSlots, level) : null;
    const pactSlots = level > 0 ? countSlots(pact, extras.pactMagic, level) : null;
    const spells = [...(byLevel.get(level)?.values() ?? [])].sort((a, b) => a.name.localeCompare(b.name));
    if (slots || pactSlots || spells.length > 0) levels.push({ level, slots, pactSlots, spells });
  }
  return levels;
}
