import type { PartyMember } from "./model.js";
import type { SlotCount } from "../utils/spell-slots.js";

/** What a use counter belongs to: a spell level, Warlock slots, or a limited feature. */
export type UseTarget =
  | { kind: "slot" | "pact"; level: number }
  | { kind: "feature"; id: string; entityTypeId: string };

/** Thrown when a change doesn't fit the character, such as more used slots than they have. */
export class InvalidUseError extends Error {}

export function parseUseTarget(raw: unknown): UseTarget {
  const t = (raw ?? {}) as Record<string, unknown>;
  if ((t.kind === "slot" || t.kind === "pact") && typeof t.level === "number") return { kind: t.kind, level: t.level };
  if (t.kind === "feature" && typeof t.id === "string" && typeof t.entityTypeId === "string") {
    return { kind: "feature", id: t.id, entityTypeId: t.entityTypeId };
  }
  throw new InvalidUseError("Unknown use counter");
}

/** Finds the counter on the character, and checks that `used` fits it. */
export function findUses(member: PartyMember, target: UseTarget, used: number): SlotCount {
  let count: SlotCount | null | undefined;
  if (target.kind === "feature") {
    count = (member.features ?? [])
      .flatMap((g) => g.features)
      .find((f) => f.uses?.id === target.id && f.uses.entityTypeId === target.entityTypeId)?.uses;
  } else {
    const level = member.spells?.find((l) => l.level === target.level);
    count = target.kind === "slot" ? level?.slots : level?.pactSlots;
  }
  if (!count) throw new InvalidUseError("That isn't tracked on this character's sheet any more. Refresh the page.");
  if (!Number.isInteger(used) || used < 0 || used > count.total) {
    throw new InvalidUseError(`Used must be between 0 and ${count.total}`);
  }
  return count;
}
