import type { DdbCharacter, DdbModifier } from "../types/character.js";

/** Something that gives a roll advantage or disadvantage. */
export interface RollNote {
  mode: "advantage" | "disadvantage";
  /** What gives it, such as "Plate". */
  source: string;
  /** Only in some situations, such as "Against poison". Null when it always applies. */
  when: string | null;
}

type Named = { id?: number; name?: string | null };
type MaybeNested = Named & { definition?: Named | null };

interface ArmorItem {
  equipped: boolean;
  definition: { id?: number; name: string; stealthCheck?: number | null; armorTypeId?: number | null };
}

interface RollExtras {
  race?: { racialTraits?: MaybeNested[] | null } | null;
  feats?: MaybeNested[] | null;
  classes?: Array<{ classFeatures?: MaybeNested[] | null; subclassDefinition?: { classFeatures?: MaybeNested[] | null } | null }> | null;
  inventory?: ArmorItem[] | null;
  options?: Partial<Record<string, MaybeNested[] | null>> | null;
}

const SOURCE_KIND: Record<string, string> = {
  race: "Racial trait", class: "Class feature", feat: "Feat", item: "Item", background: "Background", condition: "Condition",
};
const STEALTH_DISADVANTAGE = 2;
const MEDIUM_ARMOR = 2;

/** Name of the trait, feature, feat or item a modifier comes from. */
function sourceName(char: RollExtras, source: string, modifier: DdbModifier): string {
  const lists: Record<string, Array<MaybeNested[] | null | undefined>> = {
    race: [char.race?.racialTraits],
    class: (char.classes ?? []).flatMap((c) => [c.classFeatures, c.subclassDefinition?.classFeatures]),
    feat: [char.feats],
    item: [char.inventory as MaybeNested[] | null | undefined],
  };
  const entries = [...(lists[source] ?? []), char.options?.[source]].flatMap((list) => list ?? []);
  const found = entries.map((e) => e.definition ?? e).find((d) => d.id != null && d.id === modifier.componentId);
  return found?.name ?? SOURCE_KIND[source] ?? "Character sheet";
}

/** Advantage and disadvantage on the sheet for rolls with any of these modifier subtypes. */
export function rollNotes(char: DdbCharacter, modifiers: Record<string, DdbModifier[]>, subTypes: string[]): RollNote[] {
  const extras = char as unknown as RollExtras;
  const notes = new Map<string, RollNote>();
  for (const [source, list] of Object.entries(modifiers)) {
    for (const m of list) {
      if ((m.type !== "advantage" && m.type !== "disadvantage") || !subTypes.includes(m.subType)) continue;
      const when = (m as { restriction?: string | null }).restriction?.trim() || null;
      const note: RollNote = { mode: m.type, source: sourceName(extras, source, m), when };
      notes.set(JSON.stringify(note), note);
    }
  }
  return [...notes.values()];
}

/** Worn armor that gives disadvantage on Stealth, unless a feature or the armor itself lifts that. */
export function armorStealthNotes(char: DdbCharacter, modifiers: Record<string, DdbModifier[]>): RollNote[] {
  const extras = char as unknown as RollExtras;
  const lifts = Object.entries(modifiers).flatMap(([source, list]) =>
    list.filter((m) => m.type === "stealth-disadvantage" && m.subType === "remove").map((modifier) => ({ source, modifier })),
  );
  const isLifted = ({ definition }: ArmorItem) =>
    lifts.some(({ source, modifier }) => {
      if (source === "item") return modifier.componentId === definition.id;
      // The Medium Armor Master feat covers medium armor only.
      return !/medium armor/i.test(sourceName(extras, source, modifier)) || definition.armorTypeId === MEDIUM_ARMOR;
    });
  return (extras.inventory ?? [])
    .filter((item) => item.equipped && item.definition.stealthCheck === STEALTH_DISADVANTAGE && !isLifted(item))
    .map((item) => ({ mode: "disadvantage", source: item.definition.name, when: null }));
}
