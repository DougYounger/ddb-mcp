import { DdbClient } from "../api/client.js";
import { ENDPOINTS } from "../api/endpoints.js";
import type { DdbCampaign, DdbCampaignCharacter2 } from "../types/api.js";
import type { DdbCharacter } from "../types/character.js";
import { summarizeCharacter, type PartyMember } from "./model.js";
import { removeCondition, setInspiration } from "../tools/character.js";
import { CONDITIONS } from "./effects.js";

export interface CampaignSummary {
  id: number;
  name: string;
  dmUsername: string | null;
}

/** Where the party display gets its data. Swappable so the demo and tests need no login. */
export interface PartySource {
  listCampaigns(): Promise<CampaignSummary[]>;
  /** Characters in `skip` come back from the roster only, without fetching their sheets. */
  getParty(campaignId: number, refresh: boolean, skip?: ReadonlySet<number>): Promise<PartyMember[]>;
  /** Removes a condition or Inspiration from the character's D&D Beyond sheet. */
  removeFromSheet(characterId: number, effectId: string): Promise<void>;
}

/** Thrown when an effect id isn't something a sheet can hold. */
export class NotOnSheetError extends Error {}

/** The D&D Beyond condition id for a condition effect, or null for Inspiration. */
export function sheetTarget(effectId: string): { kind: "inspiration" } | { kind: "condition"; conditionId: number } {
  if (effectId === "inspiration") return { kind: "inspiration" };
  const def = CONDITIONS.find((c) => c.id === effectId);
  if (!def?.ddbConditionId) throw new NotOnSheetError(`${effectId} isn't set on D&D Beyond sheets`);
  return { kind: "condition", conditionId: def.ddbConditionId };
}

const CAMPAIGN_TTL = 5 * 60 * 1000;
const CHARACTER_TTL = 30 * 1000;

export class DdbPartySource implements PartySource {
  constructor(private readonly client: DdbClient) {}

  async listCampaigns(): Promise<CampaignSummary[]> {
    let campaigns: DdbCampaign[];
    try {
      campaigns = await this.client.get<DdbCampaign[]>(ENDPOINTS.campaign.userCampaigns(), "user-campaigns", CAMPAIGN_TTL);
    } catch {
      campaigns = await this.client.get<DdbCampaign[]>(ENDPOINTS.campaign.list(), "campaigns", CAMPAIGN_TTL);
    }
    return (campaigns ?? [])
      .map((c) => ({ id: c.id, name: c.name, dmUsername: c.dmUsername ?? null }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async getParty(campaignId: number, refresh: boolean, skip: ReadonlySet<number> = new Set()): Promise<PartyMember[]> {
    const rosterKey = `campaign:${campaignId}:characters`;
    if (refresh) this.client.invalidateCache(rosterKey);
    const roster = await this.client.get<DdbCampaignCharacter2[]>(
      ENDPOINTS.campaign.characters(campaignId),
      rosterKey,
      CAMPAIGN_TTL,
    );

    const members: PartyMember[] = [];
    for (const entry of roster ?? []) {
      if (skip.has(entry.id)) {
        members.push(rosterOnlyMember(entry));
        continue;
      }
      const key = `character:${entry.id}`;
      if (refresh) this.client.invalidateCache(key);
      try {
        const char = await this.client.get<DdbCharacter>(ENDPOINTS.character.get(entry.id), key, CHARACTER_TTL);
        const member = summarizeCharacter(char, entry.userName ?? null);
        member.portraitUrl ??= entry.avatarUrl || null;
        members.push(member);
      } catch (err) {
        if (this.client.isAuthExpired) throw err;
        members.push(unavailableMember(entry, err));
      }
    }
    return members;
  }

  async removeFromSheet(characterId: number, effectId: string): Promise<void> {
    await removeFromDdbSheet(this.client, characterId, effectId);
  }
}

export async function removeFromDdbSheet(client: DdbClient, characterId: number, effectId: string): Promise<void> {
  const target = sheetTarget(effectId);
  if (target.kind === "inspiration") {
    await setInspiration(client, { characterId, inspiration: false });
  } else {
    await removeCondition(client, { characterId, conditionId: target.conditionId });
  }
}

function rosterOnlyMember(entry: DdbCampaignCharacter2): PartyMember {
  return {
    id: entry.id,
    name: entry.name,
    player: entry.userName ?? null,
    race: null,
    classes: "",
    level: 0,
    portraitUrl: entry.avatarUrl || null,
    hpState: "healthy",
    conditions: [],
    inspiration: false,
  };
}

function unavailableMember(entry: DdbCampaignCharacter2, err: unknown): PartyMember {
  const status = (err as { statusCode?: number })?.statusCode;
  const reason =
    status === 403 || status === 404
      ? "This sheet is private. Ask the player to set its privacy to Campaign Only or Public."
      : "Couldn't load this sheet from D&D Beyond.";
  return { ...rosterOnlyMember(entry), unavailable: reason };
}
