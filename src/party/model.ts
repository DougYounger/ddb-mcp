import type { DdbCharacter } from "../types/character.js";
import {
  calculateMaxHp,
  computeFinalAbilityScore,
  computeLevel,
} from "../utils/character-calculations.js";
import { CONDITION_NAMES } from "../tools/character.js";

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
  };
}
