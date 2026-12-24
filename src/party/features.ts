import type { DdbCharacter } from "../types/character.js";
import type { CharacterStats } from "./model.js";
import type { SlotCount } from "./spells.js";

export interface FeatureUses extends SlotCount {
  /** The sheet entry that tracks these uses, needed to change them. */
  id: string;
  entityTypeId: string;
  /** When uses come back, such as "Long rest". Null when the sheet doesn't say. */
  resets: string | null;
}

export interface PartyFeature {
  name: string;
  /** Where it comes from, such as "Cleric, level 2". */
  origin: string;
  uses: FeatureUses | null;
  /** HTML from D&D Beyond. The page cleans it before showing it. */
  description: string;
}

export interface FeatureGroup {
  title: string;
  features: PartyFeature[];
}

interface Definition {
  id?: number;
  name?: string | null;
  description?: string | null;
  requiredLevel?: number | null;
  hideInSheet?: boolean;
  /** Uses by class level, for features that gain more as the class levels up. */
  limitedUse?: Array<{ level: number | null; uses: number }> | null;
}

/** Class features nest their fields under `definition`; some subclass features are flat. */
type RawFeature = Definition & { definition?: Definition | null };

interface RawClass {
  level: number;
  definition: { name: string };
  classFeatures?: RawFeature[] | null;
  subclassDefinition?: { name: string; classFeatures?: RawFeature[] | null } | null;
}

interface LimitedUse {
  maxUses?: number | null;
  numberUsed?: number | null;
  resetType?: number | null;
  statModifierUsesId?: number | null;
  operator?: number | null;
  useProficiencyBonus?: boolean;
  proficiencyBonusOperator?: number | null;
}

interface RawAction {
  id: number | string;
  entityTypeId: number | string;
  name?: string | null;
  componentId?: number | string | null;
  description?: string | null;
  snippet?: string | null;
  limitedUse?: LimitedUse | null;
}

interface RawOption {
  componentId: number;
  definition?: Definition | null;
}

const SOURCES = ["class", "race", "feat", "background"] as const;
type Source = (typeof SOURCES)[number];

interface FeatureExtras {
  race?: { fullName?: string; racialTraits?: RawFeature[] | null } | null;
  feats?: RawFeature[] | null;
  background?: { definition?: { name?: string | null; featureName?: string | null; featureDescription?: string | null } | null } | null;
  actions?: Partial<Record<Source, RawAction[] | null>> | null;
  options?: Partial<Record<Source, RawOption[] | null>> | null;
  optionalClassFeatures?: Array<{ affectedClassFeatureId: number | null }> | null;
}

/** Entries that only restate other parts of the sheet. */
const BOOKKEEPING =
  /^(hit points|proficiencies|equipment|ability score (improvement|increase)s?|age|alignment|size|speed|languages?|creature type|core .+ traits)$/i;

const RESETS: Record<number, string> = { 1: "Short rest", 2: "Long rest" };

function countUses(action: RawAction, definition: Definition | null, level: number, stats: CharacterStats): FeatureUses | null {
  const use = action.limitedUse;
  if (!use || use.maxUses === -1) return null;
  let total = use.maxUses ?? 0;
  if (use.statModifierUsesId) {
    const mod = stats.abilities[use.statModifierUsesId - 1]?.mod ?? 0;
    // Such features always allow at least one use, even with a low ability.
    total = Math.max(1, use.operator === 2 ? total * mod : total + mod);
  }
  if (use.useProficiencyBonus) {
    total = use.proficiencyBonusOperator === 2 ? total * stats.proficiencyBonus : total + stats.proficiencyBonus;
  }
  if (total <= 0) {
    const reached = (definition?.limitedUse ?? []).filter((l) => (l.level ?? 1) <= level);
    total = reached.sort((a, b) => (b.level ?? 1) - (a.level ?? 1))[0]?.uses ?? 0;
  }
  if (total <= 0) return null;
  const used = Math.min(Math.max(use.numberUsed ?? 0, 0), total);
  return { id: String(action.id), entityTypeId: String(action.entityTypeId), total, used, resets: RESETS[use.resetType ?? 0] ?? null };
}

/** Class features, racial traits, feats and the background feature, with uses left. */
export function characterFeatures(char: DdbCharacter, stats: CharacterStats): FeatureGroup[] {
  const extras = char as unknown as FeatureExtras;
  const actions = (source: Source) => extras.actions?.[source] ?? [];
  const options = (source: Source) => extras.options?.[source] ?? [];
  const matched = new Set<RawAction>();
  const groups: FeatureGroup[] = [];

  /** Turns one sheet entry into rows: itself, plus a row for each separately tracked action. */
  const build = (raw: RawFeature, source: Source, origin: string, level: number): PartyFeature[] => {
    const def = raw.definition ?? raw;
    const name = def.name?.trim();
    if (!name) return [];
    const chosen = options(source).filter((o) => def.id != null && o.componentId === def.id && o.definition?.name);
    const ids = new Set([def.id, ...chosen.map((o) => o.definition!.id)].filter((id) => id != null).map(String));
    const own = actions(source).filter((a) => a.componentId != null && ids.has(String(a.componentId)));
    own.forEach((a) => matched.add(a));

    const limited = own
      .map((action) => ({ action, uses: countUses(action, def, level, stats) }))
      .filter((entry) => entry.uses !== null);
    const description = [
      def.description ?? "",
      ...chosen.map((o) => `<h4>${o.definition!.name}</h4>${o.definition!.description ?? ""}`),
    ].join("");
    const shownName = chosen.length === 1 ? `${name}: ${chosen[0].definition!.name}` : name;

    if (limited.length === 1) return [{ name: shownName, origin, uses: limited[0].uses, description }];
    return [
      { name: shownName, origin, uses: null, description },
      ...limited
        .filter(({ action }) => action.name)
        .map(({ action, uses }) => ({
          name: action.name!,
          origin: `${name} (${origin})`,
          uses,
          description: action.description || description || action.snippet || "",
        })),
    ];
  };

  const addGroup = (title: string, features: PartyFeature[]) => {
    const seen = new Set<string>();
    const unique = features.filter((f) => !seen.has(f.name) && seen.add(f.name));
    if (unique.length > 0) groups.push({ title, features: unique });
  };
  const isShown = (raw: RawFeature, level: number) => {
    const def = raw.definition ?? raw;
    return !def.hideInSheet && (def.requiredLevel ?? 0) <= level && !BOOKKEEPING.test(def.name?.trim() ?? "");
  };

  const replaced = new Set((extras.optionalClassFeatures ?? []).map((o) => o.affectedClassFeatureId).filter((id) => id != null));
  const tooEarly = new Set<string>();
  for (const cls of (char.classes ?? []) as unknown as RawClass[]) {
    const subclass = cls.subclassDefinition;
    const subclassIds = new Set((subclass?.classFeatures ?? []).map((f) => (f.definition ?? f).id));
    const own = (cls.classFeatures ?? []).filter((f) => !subclassIds.has((f.definition ?? f).id) || (f.definition ?? f).id == null);
    for (const [title, list] of [[cls.definition.name, own], [subclass?.name ?? "", subclass?.classFeatures ?? []]] as const) {
      const rows: PartyFeature[] = [];
      for (const raw of list) {
        const def = raw.definition ?? raw;
        if ((def.requiredLevel ?? 0) > cls.level && def.id != null) tooEarly.add(String(def.id));
        if (!isShown(raw, cls.level) || (def.id != null && replaced.has(def.id))) continue;
        rows.push(...build(raw, "class", `${title}, level ${def.requiredLevel ?? 1}`, cls.level));
      }
      addGroup(title, rows);
    }
  }

  const level = (char.classes ?? []).reduce((sum, c) => sum + c.level, 0);
  const raceName = extras.race?.fullName ?? "Race";
  addGroup(raceName, (extras.race?.racialTraits ?? []).filter((t) => isShown(t, level)).flatMap((t) => build(t, "race", raceName, level)));
  addGroup("Feats", (extras.feats ?? []).filter((f) => isShown(f, level)).flatMap((f) => build(f, "feat", "Feat", level)));

  const background = extras.background?.definition;
  if (background?.featureName) {
    addGroup("Background", [
      { name: background.featureName, origin: background.name ?? "Background", uses: null, description: background.featureDescription ?? "" },
    ]);
  }

  // Optional features (such as Harness Divine Power) appear only as actions.
  const listed = new Set(groups.flatMap((g) => g.features.map((f) => f.name)));
  const rest = SOURCES.flatMap((source) => actions(source))
    .filter((a) => !matched.has(a) && a.name && !listed.has(a.name) && !tooEarly.has(String(a.componentId)))
    .map((a) => ({
      name: a.name!,
      origin: "Limited use",
      uses: countUses(a, null, level, stats),
      description: a.description || a.snippet || "",
    }))
    .filter((f) => f.uses !== null);
  addGroup("Other", rest);

  return groups;
}
