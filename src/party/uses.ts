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
  const count = findCounter(member, target);
  if (!Number.isInteger(used) || used < 0 || used > count.total) {
    throw new InvalidUseError(`Used must be between 0 and ${count.total}`);
  }
  return count;
}

/** The counter after spending one more, or an error when none are left. */
export function spendOne(member: PartyMember, target: UseTarget): SlotCount {
  const { total, used } = findCounter(member, target);
  if (used >= total) throw new InvalidUseError("None left on the D&D Beyond sheet, so nothing was cast.");
  return { total, used: used + 1 };
}

function findCounter(member: PartyMember, target: UseTarget): SlotCount {
  let count: SlotCount | null | undefined;
  if (target.kind === "feature") {
    // Free castings of a spell are counted the same way as uses of a feature.
    count = [
      ...(member.features ?? []).flatMap((g) => g.features).map((f) => f.uses),
      ...(member.spells ?? []).flatMap((l) => l.spells).map((s) => s.cast.uses),
    ].find((uses) => uses?.id === target.id && uses.entityTypeId === target.entityTypeId);
  } else {
    const level = member.spells?.find((l) => l.level === target.level);
    count = target.kind === "slot" ? level?.slots : level?.pactSlots;
  }
  if (!count) throw new InvalidUseError("That isn't tracked on this character's sheet any more. Refresh the page.");
  return count;
}
