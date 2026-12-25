import type { DdbCharacter } from "../types/character.js";
import { calculateMaxHp } from "./character-calculations.js";

export interface HitPoints {
  current: number;
  max: number;
  temp: number;
}

export type HpChange = { kind: "damage" | "heal" | "temp"; amount: number };

/** Thrown when a change isn't a whole number in a sensible range. */
export class InvalidHpError extends Error {}

const MAX_AMOUNT = 9999;

export function hitPoints(char: DdbCharacter): HitPoints {
  const max = calculateMaxHp(char);
  const removed = Math.min(max, Math.max(0, char.removedHitPoints ?? 0));
  return { current: max - removed, max, temp: char.temporaryHitPoints ?? 0 };
}

/**
 * Damage comes off temporary hit points first and stops at 0. Healing stops at
 * the maximum and leaves temporary hit points alone. "temp" replaces the
 * temporary hit points, since they don't add together.
 */
export function applyHpChange(hp: HitPoints, { kind, amount }: HpChange): HitPoints {
  if (kind === "temp") return { ...hp, temp: amount };
  if (kind === "heal") return { ...hp, current: Math.min(hp.max, hp.current + amount) };
  const absorbed = Math.min(hp.temp, amount);
  return { ...hp, temp: hp.temp - absorbed, current: Math.max(0, hp.current - (amount - absorbed)) };
}

export function parseHpChange(raw: unknown): HpChange {
  const { kind, amount } = (raw ?? {}) as Record<string, unknown>;
  if (kind !== "damage" && kind !== "heal" && kind !== "temp") throw new InvalidHpError("Unknown hit point change");
  const least = kind === "temp" ? 0 : 1;
  if (!Number.isInteger(amount) || (amount as number) < least || (amount as number) > MAX_AMOUNT) {
    throw new InvalidHpError(`Enter a whole number from ${least} to ${MAX_AMOUNT}.`);
  }
  return { kind, amount: amount as number };
}
