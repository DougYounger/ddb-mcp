/**
 * Shared character calculation utilities used by both tools and resources.
 * These are the canonical implementations for ability scores, AC, HP, and level.
 */

import type {
  DdbCharacter,
  DdbAbilityScore,
  DdbModifier,
} from "../types/character.js";

export const ABILITY_NAMES = ["STR", "DEX", "CON", "INT", "WIS", "CHA"];

// Maps stat ID (1-6) to the subType prefix used in D&D Beyond modifiers
export const ABILITY_SUBTYPE_MAP: Record<number, string> = {
  1: "strength-score",
  2: "dexterity-score",
  3: "constitution-score",
  4: "intelligence-score",
  5: "wisdom-score",
  6: "charisma-score",
};

export function calculateAbilityModifier(score: number): string {
  const modifier = Math.floor((score - 10) / 2);
  return modifier >= 0 ? `+${modifier}` : `${modifier}`;
}

export function sumModifierBonuses(
  modifiers: Record<string, DdbModifier[]>,
  subType: string
): number {
  let total = 0;
  for (const list of Object.values(modifiers)) {
    if (!Array.isArray(list)) continue;
    for (const mod of list) {
      if (mod.type === "bonus" && mod.subType === subType && mod.value != null) {
        total += mod.value;
      }
    }
  }
  return total;
}

export function computeFinalAbilityScore(
  base: DdbAbilityScore[],
  bonus: DdbAbilityScore[],
  override: DdbAbilityScore[],
  modifiers: Record<string, DdbModifier[]>,
  id: number
): number {
  const overrideValue = override.find((s) => s.id === id)?.value;
  if (overrideValue !== null && overrideValue !== undefined) return overrideValue;

  const baseValue = base.find((s) => s.id === id)?.value ?? 10;
  const bonusValue = bonus.find((s) => s.id === id)?.value ?? 0;
  const modifierBonus = sumModifierBonuses(modifiers, ABILITY_SUBTYPE_MAP[id] ?? "");
  return baseValue + bonusValue + modifierBonus;
}

export function computeLevel(char: DdbCharacter): number {
  return (char.classes ?? []).reduce((sum, cls) => sum + cls.level, 0);
}

/** Extra item fields that decide whether its bonuses apply. */
export interface ItemExtras {
  equipped: boolean;
  isAttuned?: boolean;
  definition: { id?: number; canEquip?: boolean; canAttune?: boolean; type?: string; strengthRequirement?: number | null };
}

/**
 * The sheet's modifiers without those that don't apply right now: items that
 * aren't worn or attuned, and bonuses that only count in some situations.
 */
export function activeModifiers(char: DdbCharacter): Record<string, DdbModifier[]> {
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
export function abilityScore(char: DdbCharacter, modifiers: Record<string, DdbModifier[]>, id: number): number {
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
export function calculateMaxHp(char: DdbCharacter): number {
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
  return Math.max(1, char.baseHitPoints + (char.bonusHitPoints ?? 0) + (conMod + perLevel) * level);
}

export function calculateCurrentHp(char: DdbCharacter): number {
  const max = calculateMaxHp(char);
  return max - char.removedHitPoints;
}

export type ArmorKind = "light" | "medium" | "heavy" | "shield";

const ARMOR_KINDS: Record<number, ArmorKind> = { 1: "light", 2: "medium", 3: "heavy", 4: "shield" };

/**
 * What kind of armor an item is, or null when it isn't armor. The sheet often
 * leaves `type` empty, even on plain Scale Mail, so `armorTypeId` comes first.
 */
export function armorKind(item: { definition: { type?: string | null; filterType?: string | null; armorTypeId?: number | null } }): ArmorKind | null {
  const { type, filterType, armorTypeId } = item.definition;
  if (armorTypeId && ARMOR_KINDS[armorTypeId]) return ARMOR_KINDS[armorTypeId];
  const text = (type ?? "").toLowerCase();
  if (text.includes("shield")) return "shield";
  if (!text.includes("armor")) return null;
  const words = `${filterType ?? ""} ${text}`.toLowerCase();
  return words.includes("heavy") ? "heavy" : words.includes("medium") ? "medium" : "light";
}

export function calculateAc(char: DdbCharacter): number {
  const dexMod = Math.floor((computeFinalAbilityScore(char.stats, char.bonusStats, char.overrideStats, char.modifiers, 2) - 10) / 2);
  const conMod = Math.floor((computeFinalAbilityScore(char.stats, char.bonusStats, char.overrideStats, char.modifiers, 3) - 10) / 2);
  const wisMod = Math.floor((computeFinalAbilityScore(char.stats, char.bonusStats, char.overrideStats, char.modifiers, 5) - 10) / 2);

  // The best equipped armor and shield count, as on the sheet.
  let baseAc = 10;
  let armorType: "heavy" | "medium" | "light" | "none" = "none";
  let shieldBonus = 0;
  let bestArmor = 0;

  for (const item of char.inventory) {
    if (!item.equipped) continue;
    const kind = armorKind(item);
    if (kind === "shield") {
      shieldBonus = Math.max(shieldBonus, item.definition.armorClass ?? 2);
    } else if (kind) {
      const acValue = item.definition.armorClass ?? 10;
      const withDex = acValue + (kind === "heavy" ? 0 : kind === "medium" ? Math.min(dexMod, 2) : dexMod);
      if (withDex > bestArmor) {
        bestArmor = withDex;
        baseAc = acValue;
        armorType = kind;
      }
    }
  }

  // Apply DEX modifier based on armor type
  let finalAc = baseAc;
  if (armorType === "none") {
    // Check for unarmored defense
    const isBarbarian = char.classes.some(cls => cls.definition.name === "Barbarian");
    const isMonk = char.classes.some(cls => cls.definition.name === "Monk");

    if (isBarbarian) {
      finalAc = 10 + dexMod + conMod;
    } else if (isMonk) {
      finalAc = 10 + dexMod + wisMod;
    } else {
      finalAc = 10 + dexMod;
    }
  } else if (armorType === "light") {
    finalAc = baseAc + dexMod;
  } else if (armorType === "medium") {
    finalAc = baseAc + Math.min(dexMod, 2);
  } else if (armorType === "heavy") {
    finalAc = baseAc; // No DEX bonus
  }

  // Add shield bonus
  finalAc += shieldBonus;

  // Add AC modifiers from features/spells
  const acBonus = sumModifierBonuses(char.modifiers, "armor-class")
    + sumModifierBonuses(char.modifiers, armorType === "none" ? "unarmored-armor-class" : "armored-armor-class");

  finalAc += acBonus;

  return finalAc;
}
