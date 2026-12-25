import { readFile, writeFile, mkdir, rename } from "node:fs/promises";
import { dirname } from "node:path";
import { isKnownEffect, LAMPS } from "./effects.js";

/** What the DM has set on one character card. */
export interface MemberEffects {
  lamps: Record<string, boolean>;
  effects: string[];
  /** The spell being concentrated on, when it was cast from this page. */
  concentratingOn?: string | null;
}

export interface CampaignState {
  members: Record<string, MemberEffects>;
  /** Characters the DM has hidden from the display. */
  hidden?: number[];
  /** Character shown in the large panel on the right, out of the column. */
  featured?: number | null;
}

export interface PartyState {
  lastCampaignId: number | null;
  campaigns: Record<string, CampaignState>;
}

export function emptyState(): PartyState {
  return { lastCampaignId: null, campaigns: {} };
}

export function emptyMember(): MemberEffects {
  return { lamps: {}, effects: [] };
}

const LAMP_IDS = new Set(LAMPS.map((l) => l.id));

export type EffectChange =
  | { action: "toggle-lamp"; lamp: string }
  | { action: "concentrate"; spell: string }
  | { action: "add"; effect: string }
  | { action: "remove"; effect: string }
  | { action: "clear" };

/** Applies one change to a member, returning the new member. Throws on bad input. */
export function applyChange(member: MemberEffects, change: EffectChange): MemberEffects {
  switch (change.action) {
    case "toggle-lamp":
      if (!LAMP_IDS.has(change.lamp)) throw new Error(`Unknown lamp: ${change.lamp}`);
      return {
        ...member,
        lamps: { ...member.lamps, [change.lamp]: !member.lamps[change.lamp] },
        // Switching the lamp off ends the spell; switching it on by hand doesn't say which one it is.
        ...(change.lamp === "concentration" && { concentratingOn: null }),
      };
    case "concentrate":
      if (typeof change.spell !== "string" || !change.spell || change.spell.length > 200) throw new Error("spell is required");
      return { ...member, lamps: { ...member.lamps, concentration: true }, concentratingOn: change.spell };
    case "add":
      if (!isKnownEffect(change.effect) || LAMP_IDS.has(change.effect)) {
        throw new Error(`Unknown effect: ${change.effect}`);
      }
      if (member.effects.includes(change.effect)) return member;
      return { ...member, effects: [...member.effects, change.effect] };
    case "remove":
      return { ...member, effects: member.effects.filter((e) => e !== change.effect) };
    case "clear":
      return emptyMember();
    default:
      throw new Error("Unknown action");
  }
}

/** Small JSON file store. Writes go to a temp file first so a crash can't corrupt it. */
export class PartyStateStore {
  private state: PartyState | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(private readonly file: string) {}

  async load(): Promise<PartyState> {
    if (this.state) return this.state;
    try {
      const parsed = JSON.parse(await readFile(this.file, "utf-8")) as Partial<PartyState>;
      this.state = { ...emptyState(), ...parsed, campaigns: parsed.campaigns ?? {} };
    } catch {
      this.state = emptyState();
    }
    return this.state;
  }

  async getMember(campaignId: number, characterId: number): Promise<MemberEffects> {
    const state = await this.load();
    return state.campaigns[campaignId]?.members[characterId] ?? emptyMember();
  }

  async update(campaignId: number, characterId: number, change: EffectChange): Promise<MemberEffects> {
    const state = await this.load();
    const campaign = (state.campaigns[campaignId] ??= { members: {} });
    const next = applyChange(campaign.members[characterId] ?? emptyMember(), change);
    campaign.members[characterId] = next;
    await this.save();
    return next;
  }

  async clearCampaign(campaignId: number): Promise<void> {
    const state = await this.load();
    // Hidden and featured characters stay put; only effects are cleared.
    const prev = state.campaigns[campaignId];
    state.campaigns[campaignId] = { members: {}, hidden: prev?.hidden ?? [], featured: prev?.featured ?? null };
    await this.save();
  }

  async getHidden(campaignId: number): Promise<number[]> {
    const state = await this.load();
    return state.campaigns[campaignId]?.hidden ?? [];
  }

  async getFeatured(campaignId: number): Promise<number | null> {
    const state = await this.load();
    return state.campaigns[campaignId]?.featured ?? null;
  }

  async setFeatured(campaignId: number, characterId: number | null): Promise<void> {
    const state = await this.load();
    const campaign = (state.campaigns[campaignId] ??= { members: {} });
    campaign.featured = characterId;
    await this.save();
  }

  async setHidden(campaignId: number, characterId: number, hidden: boolean): Promise<number[]> {
    const state = await this.load();
    const campaign = (state.campaigns[campaignId] ??= { members: {} });
    const rest = (campaign.hidden ?? []).filter((id) => id !== characterId);
    campaign.hidden = hidden ? [...rest, characterId] : rest;
    await this.save();
    return campaign.hidden;
  }

  async setLastCampaign(campaignId: number): Promise<void> {
    const state = await this.load();
    if (state.lastCampaignId === campaignId) return;
    state.lastCampaignId = campaignId;
    await this.save();
  }

  private async save(): Promise<void> {
    const snapshot = JSON.stringify(this.state, null, 2);
    this.writing = this.writing.then(async () => {
      await mkdir(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      await writeFile(tmp, snapshot, "utf-8");
      await rename(tmp, this.file);
    });
    await this.writing;
  }
}
