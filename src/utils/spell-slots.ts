import type { DdbCharacter } from "../types/character.js";

/**
 * Spell slot totals. The sheet only stores how many slots are used (its
 * `available` is always 0), so totals come from the class tables it includes.
 */

export interface SlotCount {
  total: number;
  used: number;
}

export interface SpellRules {
  levelSpellSlots?: number[][] | null;
  levelPreparedSpellMaxes?: Array<number | null> | null;
  levelSpellKnownMaxes?: Array<number | null> | null;
  multiClassSpellSlotDivisor?: number | null;
}

/** Class fields for spellcasting that the shared type doesn't declare. */
export interface CasterClass {
  id: number;
  level: number;
  definition: { name: string; canCastSpells?: boolean; spellPrepareType?: number | null; spellRules?: SpellRules | null };
  subclassDefinition: { id?: number; canCastSpells?: boolean } | null;
}

interface SlotEntry {
  level: number;
  used: number;
}

/** Slots by combined caster level, for characters with more than one casting class. */
const MULTICLASS_SLOTS = [
  [], [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1, 1],
  [4, 3, 3, 3, 3, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1],
];

export function castingClasses(char: DdbCharacter): CasterClass[] {
  return ((char.classes ?? []) as unknown as CasterClass[]).filter(
    (c) => c.definition.canCastSpells || c.subclassDefinition?.canCastSpells,
  );
}

/** A class's own slots per level (index 0 is 1st level). */
export function ownSlots(cls: CasterClass): number[] {
  return cls.definition.spellRules?.levelSpellSlots?.[cls.level] ?? [];
}

const isPactCaster = (cls: CasterClass) => cls.definition.name === "Warlock";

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

function countSlots(totals: number[], entries: unknown, level: number): SlotCount | null {
  const total = totals[level - 1] ?? 0;
  if (total <= 0) return null;
  const used = Array.isArray(entries) ? ((entries as SlotEntry[]).find((e) => e.level === level)?.used ?? 0) : 0;
  // After a level or class change the sheet can hold more used slots than exist.
  return { total, used: Math.min(Math.max(used, 0), total) };
}

/** Regular slots at a spell level, or null when the character has none. */
export function spellSlots(char: DdbCharacter, level: number): SlotCount | null {
  return countSlots(slotTotals(char), char.spellSlots, level);
}

/** Warlock slots at a spell level, or null when the character has none. */
export function pactSlots(char: DdbCharacter, level: number): SlotCount | null {
  const warlock = castingClasses(char).find(isPactCaster);
  return countSlots(warlock ? ownSlots(warlock) : [], char.pactMagic, level);
}

/** The one level a Warlock's slots are at, with its count. */
export function currentPactSlots(char: DdbCharacter): (SlotCount & { level: number }) | null {
  for (let level = 9; level >= 1; level--) {
    const count = pactSlots(char, level);
    if (count) return { level, ...count };
  }
  return null;
}
