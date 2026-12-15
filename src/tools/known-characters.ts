import type { DdbClient } from "../api/client.js";
import { getCurrentUserId } from "../api/auth.js";
import { ENDPOINTS } from "../api/endpoints.js";
import type { DdbCampaign, DdbCampaignCharacter2 } from "../types/api.js";

export const NO_CAMPAIGN = "No campaign";

export interface KnownCharacter {
  id: number;
  name: string;
  campaignName: string;
}

interface UserCharacterListing {
  characters?: Array<{ id: number; name: string; campaignName?: string | null }>;
}

/**
 * Every character the user can see: campaign rosters (including other players'
 * characters) plus the user's own characters, whether or not they are in a
 * campaign. The user's own list is best effort; if it fails we still return the
 * campaign characters.
 */
export async function getKnownCharacters(client: DdbClient): Promise<KnownCharacter[]> {
  const campaigns = await client.get<DdbCampaign[]>(ENDPOINTS.campaign.list(), "campaigns", 300_000);

  const all = new Map<number, KnownCharacter>();
  for (const campaign of campaigns) {
    const characters = await client.get<DdbCampaignCharacter2[]>(
      ENDPOINTS.campaign.characters(campaign.id),
      `campaign:${campaign.id}:characters`,
      300_000
    );
    for (const char of characters) {
      if (!all.has(char.id)) all.set(char.id, { id: char.id, name: char.name, campaignName: campaign.name });
    }
  }

  try {
    const userId = await getCurrentUserId();
    if (userId !== null) {
      const listing = await client.get<UserCharacterListing>(
        ENDPOINTS.character.list(userId),
        `user-characters:${userId}`,
        300_000
      );
      for (const char of listing?.characters ?? []) {
        if (!all.has(char.id)) {
          all.set(char.id, { id: char.id, name: char.name, campaignName: char.campaignName || NO_CAMPAIGN });
        }
      }
    }
  } catch {
    // Campaign characters alone are still useful.
  }

  return [...all.values()];
}
