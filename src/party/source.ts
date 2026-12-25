import { DdbClient } from "../api/client.js";
import { ENDPOINTS } from "../api/endpoints.js";
import type { DdbCampaign, DdbCampaignCharacter2 } from "../types/api.js";
import type { DdbCharacter, DdbSpell } from "../types/character.js";
import { subclassSpellRequests } from "./spells.js";
import { hpStateFor, summarizeCharacter, type HpState, type PartyMember } from "./model.js";
import { changeHp, removeCondition, setInspiration } from "../tools/character.js";
import { CONDITIONS } from "./effects.js";
import { findUses, spendOne, type UseTarget } from "./uses.js";
import { applyHpChange, type HitPoints, type HpChange } from "../utils/hit-points.js";
import type { SlotCount } from "../utils/spell-slots.js";

export interface CampaignSummary {
  id: number;
  name: string;
  dmUsername: string | null;
}

/** Where the party display gets its data. Swappable so the demo and tests need no login. */
export interface PartySource {
  listCampaigns(): Promise<CampaignSummary[]>;
  /** Characters in `skip` come back from the roster only, without fetching their sheets. */
  getParty(
    campaignId: number,
    refresh: boolean,
    skip?: ReadonlySet<number>,
    /** Character in the big panel, who also gets subclass spells looked up. */
    featuredId?: number | null,
  ): Promise<PartyMember[]>;
  /** Removes a condition or Inspiration from the character's D&D Beyond sheet. */
  removeFromSheet(characterId: number, effectId: string): Promise<void>;
  /** Sets how many spell slots or feature uses are spent on the D&D Beyond sheet. */
  setUses(characterId: number, target: UseTarget, used: number): Promise<void>;
  /** Spends one slot or use, counting from what the sheet says right now. */
  spend(characterId: number, target: UseTarget): Promise<SlotCount>;
  /** Damages, heals or sets temporary hit points, counting from what the sheet says right now. */
  changeHp(characterId: number, change: HpChange): Promise<HpResult>;
}

export interface HpResult {
  hp: HitPoints;
  hpState: HpState;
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
const SUBCLASS_SPELL_TTL = 24 * 60 * 60 * 1000;
const SUBCLASS_SPELL_RETRY = 10 * 60 * 1000;

export class DdbPartySource implements PartySource {
  /** When a failed subclass spell lookup may be tried again, by cache key. */
  private readonly spellRetryAt = new Map<string, number>();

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

  async getParty(
    campaignId: number,
    refresh: boolean,
    skip: ReadonlySet<number> = new Set(),
    featuredId: number | null = null,
  ): Promise<PartyMember[]> {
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
        const extra = entry.id === featuredId ? await this.subclassSpells(char, campaignId) : { spells: [], missing: false };
        const member = summarizeCharacter(char, entry.userName ?? null, extra.spells);
        member.subclassSpellsMissing = extra.missing;
        member.portraitUrl ??= entry.avatarUrl || null;
        members.push(member);
      } catch (err) {
        if (this.client.isAuthExpired) throw err;
        members.push(unavailableMember(entry, err));
      }
    }
    return members;
  }

  /** Always-prepared subclass spells, such as Cleric domain spells, which the sheet leaves out. */
  private async subclassSpells(char: DdbCharacter, campaignId: number): Promise<{ spells: DdbSpell[]; missing: boolean }> {
    const spells: DdbSpell[] = [];
    let missing = false;
    for (const { subclassId, maxLevel } of subclassSpellRequests(char)) {
      const key = `always-prepared:${subclassId}:${campaignId}`;
      if ((this.spellRetryAt.get(key) ?? 0) > Date.now()) {
        missing = true;
        continue;
      }
      try {
        const list = await this.client.get<DdbSpell[]>(
          ENDPOINTS.gameData.alwaysPreparedSpells(subclassId, 20, campaignId),
          key,
          SUBCLASS_SPELL_TTL,
        );
        spells.push(...(list ?? []).filter((s) => s.definition && s.definition.level <= maxLevel));
      } catch {
        // The rest of the sheet is still good, so show it and try again later.
        this.spellRetryAt.set(key, Date.now() + SUBCLASS_SPELL_RETRY);
        missing = true;
      }
    }
    return { spells, missing };
  }

  async removeFromSheet(characterId: number, effectId: string): Promise<void> {
    await removeFromDdbSheet(this.client, characterId, effectId);
  }

  async setUses(characterId: number, target: UseTarget, used: number): Promise<void> {
    const key = `character:${characterId}`;
    const char = await this.client.get<DdbCharacter>(ENDPOINTS.character.get(characterId), key, CHARACTER_TTL);
    findUses(summarizeCharacter(char, null), target, used);
    await this.saveUses(characterId, target, used);
  }

  async spend(characterId: number, target: UseTarget): Promise<SlotCount> {
    const key = `character:${characterId}`;
    this.client.invalidateCache(key);
    const char = await this.client.get<DdbCharacter>(ENDPOINTS.character.get(characterId), key, CHARACTER_TTL);
    const count = spendOne(summarizeCharacter(char, null), target);
    await this.saveUses(characterId, target, count.used);
    return count;
  }

  async changeHp(characterId: number, change: HpChange): Promise<HpResult> {
    const { hp } = await changeHp(this.client, characterId, (before) => applyHpChange(before, change));
    return { hp, hpState: hpStateFor(hp.current, hp.max) };
  }

  private async saveUses(characterId: number, target: UseTarget, used: number): Promise<void> {
    const key = `character:${characterId}`;
    if (target.kind === "feature") {
      const { id, entityTypeId } = target;
      await this.client.put(ENDPOINTS.character.updateLimitedUse(), { characterId, id, entityTypeId, uses: used }, [key]);
    } else {
      const url = target.kind === "slot" ? ENDPOINTS.character.setSpellSlots() : ENDPOINTS.character.setPactMagic();
      await this.client.put(url, { characterId, [`level${target.level}`]: used }, [key]);
    }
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
