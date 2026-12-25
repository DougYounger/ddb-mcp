/**
 * Icons the DM can put on a character card. `icon` names an entry in
 * party-ui/icons.js. Blurbs are short table reminders, not full rules text.
 */
export type EffectKind = "lamp" | "spell" | "state" | "condition";

export interface EffectRoll {
  mode: "advantage" | "disadvantage";
  on: "check" | "save" | "attack";
  /** Only for this ability, such as "STR". Any ability when left out. */
  ability?: string;
  /** Only in some situations, so it is shown but never applied. */
  when?: string;
  /** Only from this exhaustion level. */
  minLevel?: number;
}

export interface EffectDef {
  id: string;
  name: string;
  icon: string;
  kind: EffectKind;
  blurb: string;
  /** Colour family for the lit icon: good for the character, bad, or neutral. */
  tone: "good" | "bad" | "info";
  /** D&D Beyond condition id, for conditions read from the sheet. */
  ddbConditionId?: number;
  /** Rolls by this character that it gives advantage or disadvantage. */
  rolls?: EffectRoll[];
}

/** Always-present dashboard lamps on every card, toggled on and off. */
export const LAMPS: EffectDef[] = [
  { id: "concentration", name: "Concentrating", icon: "concentration-orb", kind: "lamp", tone: "info",
    blurb: "Holding a concentration spell. Taking damage means a Constitution save (DC 10 or half the damage, whichever is higher)." },
  { id: "enemy-advantage", name: "Easy target", icon: "target-arrows", kind: "lamp", tone: "bad",
    blurb: "Attacks against this character have advantage." },
  { id: "enemy-disadvantage", name: "Hard to hit", icon: "dodge", kind: "lamp", tone: "good",
    blurb: "Attacks against this character have disadvantage." },
];

/** Effects the DM can add from the picker. */
export const EFFECTS: EffectDef[] = [
  // Spells
  { id: "aid", name: "Aid", icon: "heart-plus", kind: "spell", tone: "good", blurb: "Hit point maximum and current hit points raised." },
  { id: "bane", name: "Bane", icon: "cursed-star", kind: "spell", tone: "bad", blurb: "Subtract 1d4 from attack rolls and saving throws." },
  { id: "bardic-inspiration", name: "Bardic Inspiration", icon: "music-spell", kind: "spell", tone: "good", blurb: "Holds a Bardic Inspiration die to add to a roll." },
  { id: "barkskin", name: "Barkskin", icon: "armor-upgrade", kind: "spell", tone: "good", blurb: "Skin is tough as bark. AC can't drop below the spell's minimum." },
  { id: "beacon-of-hope", name: "Beacon of Hope", icon: "shining-heart", kind: "spell", tone: "good", blurb: "Advantage on Wisdom and death saving throws; healing is maximized.",
    rolls: [{ mode: "advantage", on: "save", ability: "WIS" }] },
  { id: "bless", name: "Bless", icon: "holy-symbol", kind: "spell", tone: "good", blurb: "Add 1d4 to attack rolls and saving throws." },
  { id: "blur", name: "Blur", icon: "ghost", kind: "spell", tone: "good", blurb: "Body is blurred. Attackers that rely on sight have disadvantage." },
  { id: "death-ward", name: "Death Ward", icon: "ankh", kind: "spell", tone: "good", blurb: "The first time this character would drop to 0 hit points, they drop to 1 instead." },
  { id: "enlarge", name: "Enlarged", icon: "giant", kind: "spell", tone: "good", blurb: "Grown one size larger: advantage on Strength checks and saves, extra 1d4 weapon damage.",
    rolls: [{ mode: "advantage", on: "check", ability: "STR" }, { mode: "advantage", on: "save", ability: "STR" }] },
  { id: "faerie-fire", name: "Faerie Fire", icon: "fairy", kind: "spell", tone: "bad", blurb: "Outlined in light. Attacks against them have advantage and they can't benefit from being invisible." },
  { id: "fly", name: "Fly", icon: "feathered-wing", kind: "spell", tone: "good", blurb: "Has a flying speed." },
  { id: "freedom-of-movement", name: "Freedom of Movement", icon: "heart-wings", kind: "spell", tone: "good", blurb: "Unhindered by difficult terrain; magic can't slow, paralyze or restrain them." },
  { id: "guidance", name: "Guidance", icon: "magic-palm", kind: "spell", tone: "good", blurb: "Add 1d4 to one ability check." },
  { id: "haste", name: "Haste", icon: "sprint", kind: "spell", tone: "good", blurb: "+2 AC, advantage on Dexterity saves, doubled speed and an extra action. Lethargy follows when it ends.",
    rolls: [{ mode: "advantage", on: "save", ability: "DEX" }] },
  { id: "heroism", name: "Heroism", icon: "muscle-up", kind: "spell", tone: "good", blurb: "Immune to being frightened; gains temporary hit points each turn." },
  { id: "hex", name: "Hexed", icon: "divided-spiral", kind: "spell", tone: "bad", blurb: "Cursed by Hex: the caster deals extra necrotic damage and one ability's checks have disadvantage.",
    rolls: [{ mode: "disadvantage", on: "check", when: "For the ability the caster chose" }] },
  { id: "hunters-mark", name: "Hunter's Mark", icon: "hunter-eyes", kind: "spell", tone: "bad", blurb: "Marked as quarry: the hunter deals extra damage and tracks them easily." },
  { id: "longstrider", name: "Longstrider", icon: "wingfoot", kind: "spell", tone: "good", blurb: "Speed increased by 10 feet." },
  { id: "mage-armor", name: "Mage Armor", icon: "magic-swirl", kind: "spell", tone: "good", blurb: "Base AC becomes 13 + Dexterity modifier." },
  { id: "mirror-image", name: "Mirror Image", icon: "mirror-mirror", kind: "spell", tone: "good", blurb: "Illusory duplicates may take attacks meant for them." },
  { id: "protection-from-evil-and-good", name: "Protection from Evil and Good", icon: "checked-shield", kind: "spell", tone: "good",
    blurb: "Aberrations, celestials, elementals, fey, fiends and undead have disadvantage to attack them, and can't charm, frighten or possess them." },
  { id: "resistance", name: "Resistance", icon: "bolt-shield", kind: "spell", tone: "good", blurb: "Add 1d4 to one saving throw." },
  { id: "sanctuary", name: "Sanctuary", icon: "winged-shield", kind: "spell", tone: "good", blurb: "Attackers must pass a Wisdom save or pick another target." },
  { id: "shield", name: "Shield", icon: "shield-reflect", kind: "spell", tone: "good", blurb: "+5 AC until the start of their next turn." },
  { id: "shield-of-faith", name: "Shield of Faith", icon: "magic-shield", kind: "spell", tone: "good", blurb: "+2 AC." },
  { id: "slow", name: "Slowed", icon: "snail", kind: "spell", tone: "bad", blurb: "Half speed, −2 AC and Dexterity saves, no reactions, and limited actions." },
  { id: "warding-bond", name: "Warding Bond", icon: "heart-shield", kind: "spell", tone: "good", blurb: "+1 AC and saves, resistance to all damage; the caster shares the pain." },
  // Other states
  { id: "rage", name: "Raging", icon: "barbarian", kind: "state", tone: "good", blurb: "Resistance to bludgeoning, piercing and slashing damage; extra melee damage.",
    rolls: [{ mode: "advantage", on: "check", ability: "STR" }, { mode: "advantage", on: "save", ability: "STR" }] },
  { id: "hidden", name: "Hidden", icon: "hidden", kind: "state", tone: "good", blurb: "Unseen and unheard by enemies." },
  { id: "cover", name: "In cover", icon: "stone-wall", kind: "state", tone: "good", blurb: "Behind cover: +2 AC (half) or +5 AC (three-quarters)." },
  { id: "inspiration", name: "Inspiration", icon: "dice-twenty-faces-twenty", kind: "state", tone: "good", blurb: "Has Inspiration to spend on a roll." },
];

/** Conditions, matching the ids D&D Beyond and this server already use. */
const CONDITION_DEFS: Array<Omit<EffectDef, "kind" | "tone">> = [
  { id: "blinded", ddbConditionId: 1, name: "Blinded", icon: "blindfold", blurb: "Can't see. Their attacks have disadvantage; attacks against them have advantage.",
    rolls: [{ mode: "disadvantage", on: "attack" }] },
  { id: "charmed", ddbConditionId: 2, name: "Charmed", icon: "charm", blurb: "Can't attack the charmer, who has advantage on social checks with them." },
  { id: "deafened", ddbConditionId: 3, name: "Deafened", icon: "human-ear", blurb: "Can't hear." },
  { id: "frightened", ddbConditionId: 4, name: "Frightened", icon: "terror", blurb: "Disadvantage on checks and attacks while the source of fear is in sight; can't move closer to it.",
    rolls: [{ mode: "disadvantage", on: "check", when: "While the source of fear is in sight" }, { mode: "disadvantage", on: "attack", when: "While the source of fear is in sight" }] },
  { id: "grappled", ddbConditionId: 5, name: "Grappled", icon: "grab", blurb: "Speed is 0." },
  { id: "incapacitated", ddbConditionId: 6, name: "Incapacitated", icon: "knockout", blurb: "Can't take actions or reactions." },
  { id: "invisible", ddbConditionId: 7, name: "Invisible", icon: "invisible", blurb: "Can't be seen. Their attacks have advantage; attacks against them have disadvantage.",
    rolls: [{ mode: "advantage", on: "attack" }] },
  { id: "paralyzed", ddbConditionId: 8, name: "Paralyzed", icon: "frozen-body", blurb: "Incapacitated and can't move. Attacks against them have advantage; hits from close by are critical." },
  { id: "petrified", ddbConditionId: 9, name: "Petrified", icon: "stone-bust", blurb: "Turned to stone." },
  { id: "poisoned", ddbConditionId: 10, name: "Poisoned", icon: "poison-bottle", blurb: "Disadvantage on attack rolls and ability checks.",
    rolls: [{ mode: "disadvantage", on: "check" }, { mode: "disadvantage", on: "attack" }] },
  { id: "prone", ddbConditionId: 11, name: "Prone", icon: "falling", blurb: "On the ground. Their attacks have disadvantage. Nearby attackers have advantage, distant ones disadvantage.",
    rolls: [{ mode: "disadvantage", on: "attack" }] },
  { id: "restrained", ddbConditionId: 12, name: "Restrained", icon: "manacles", blurb: "Speed 0. Attacks against them have advantage; their attacks have disadvantage.",
    rolls: [{ mode: "disadvantage", on: "save", ability: "DEX" }, { mode: "disadvantage", on: "attack" }] },
  { id: "stunned", ddbConditionId: 13, name: "Stunned", icon: "knocked-out-stars", blurb: "Incapacitated. Attacks against them have advantage." },
  { id: "unconscious", ddbConditionId: 14, name: "Unconscious", icon: "sleepy", blurb: "Out cold. Attacks against them have advantage; hits from close by are critical." },
  { id: "exhaustion", ddbConditionId: 15, name: "Exhaustion", icon: "tired-eye", blurb: "Worn down. Penalties grow with each level.",
    rolls: [{ mode: "disadvantage", on: "check" }, { mode: "disadvantage", on: "save", minLevel: 3 }, { mode: "disadvantage", on: "attack", minLevel: 3 }] },
];
export const CONDITIONS: EffectDef[] = CONDITION_DEFS.map((c) => ({ ...c, kind: "condition", tone: "bad" }));

export const CATALOG = { lamps: LAMPS, effects: EFFECTS, conditions: CONDITIONS };

const ALL_IDS = new Set([...LAMPS, ...EFFECTS, ...CONDITIONS].map((e) => e.id));
export function isKnownEffect(id: string): boolean {
  return ALL_IDS.has(id);
}
