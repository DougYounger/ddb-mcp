import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/api/auth.js", () => ({
  getCurrentUserId: vi.fn(),
  getUserId: vi.fn(),
  getCobaltToken: vi.fn(),
  getAllCookies: vi.fn(),
}));

import { getCurrentUserId } from "../../src/api/auth.js";
import { getKnownCharacters } from "../../src/tools/known-characters.js";
import { listCharacters, getCharacter } from "../../src/tools/character.js";
import { ENDPOINTS } from "../../src/api/endpoints.js";
import type { DdbClient } from "../../src/api/client.js";

const mockedUserId = vi.mocked(getCurrentUserId);

const own = {
  characterSlotLimit: null,
  characters: [
    { id: 1, name: "Cade", campaignId: null, campaignName: null },
    { id: 2, name: "Zurn", campaignId: 50, campaignName: "Tomb" },
    { id: 3, name: "Sorc", campaignId: null, campaignName: null },
  ],
};

function makeClient(ownImpl: () => unknown) {
  const get = vi.fn(async (url: string) => {
    if (url === ENDPOINTS.campaign.list()) return [{ id: 50, name: "Tomb" }];
    if (url === ENDPOINTS.campaign.characters(50)) return [{ id: 2, name: "Zurn" }, { id: 9, name: "Other Player" }];
    if (url === ENDPOINTS.character.list(77)) return ownImpl();
    if (url.includes("/character/v5/character/")) {
      const id = Number(url.match(/character\/(\d+)/)![1]);
      return { id, name: `Char${id}`, race: { fullName: "Human", racialTraits: [] }, classes: [], modifiers: {}, actions: {}, campaign: null, stats: [], bonusStats: [], overrideStats: [], inventory: [], baseHitPoints: 1, bonusHitPoints: null, overrideHitPoints: null, removedHitPoints: 0, temporaryHitPoints: 0, spells: {}, classSpells: [], customItems: [] };
    }
    throw new Error(`unexpected ${url}`);
  });
  return { get, getRaw: vi.fn() } as unknown as DdbClient;
}

describe("getKnownCharacters", () => {
  beforeEach(() => mockedUserId.mockResolvedValue(77));

  it("merges campaign rosters with the user's own characters without duplicates", async () => {
    const chars = await getKnownCharacters(makeClient(() => own));
    expect(chars).toEqual([
      { id: 2, name: "Zurn", campaignName: "Tomb" },
      { id: 9, name: "Other Player", campaignName: "Tomb" },
      { id: 1, name: "Cade", campaignName: "No campaign" },
      { id: 3, name: "Sorc", campaignName: "No campaign" },
    ]);
  });

  it("falls back to campaign characters when the user list fails", async () => {
    const chars = await getKnownCharacters(makeClient(() => { throw new Error("HTTP 500"); }));
    expect(chars.map((c) => c.name)).toEqual(["Zurn", "Other Player"]);
  });

  it("skips the user list when the user id is unknown", async () => {
    mockedUserId.mockResolvedValue(null);
    const client = makeClient(() => own);
    const chars = await getKnownCharacters(client);
    expect(chars).toHaveLength(2);
    expect(vi.mocked(client.get).mock.calls.some(([u]) => u.includes("characters/list"))).toBe(false);
  });
});

describe("tools with characters outside campaigns", () => {
  beforeEach(() => mockedUserId.mockResolvedValue(77));

  it("listCharacters includes non-campaign characters", async () => {
    const out = (await listCharacters(makeClient(() => own))).content[0].text;
    expect(out).toContain("Char1 ");
    expect(out).toContain("No campaign");
    expect(out.split("\n")).toHaveLength(5); // header + 4
  });

  it("getCharacter finds a non-campaign character by name", async () => {
    const client = makeClient(() => own);
    await getCharacter(client, { characterName: "Cade", detail: "summary" });
    const urls = vi.mocked(client.get).mock.calls.map(([u]) => u);
    expect(urls).toContain(ENDPOINTS.character.get(1));
  });
});
