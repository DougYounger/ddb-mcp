import { describe, it, expect, vi } from "vitest";
import { DdbPartySource } from "../../src/party/source.js";
import type { DdbClient } from "../../src/api/client.js";

describe("DdbPartySource", () => {
  it("doesn't fetch sheets for hidden characters", async () => {
    const roster = [
      { id: 1, name: "Shown", userName: "a", avatarUrl: "" },
      { id: 2, name: "Hidden", userName: "b", avatarUrl: "x.png" },
    ];
    const sheet = {
      id: 1, name: "Shown", race: null, classes: [], stats: [], bonusStats: [], overrideStats: [],
      modifiers: {}, actions: {}, baseHitPoints: 10, bonusHitPoints: null, overrideHitPoints: null,
      removedHitPoints: 0, temporaryHitPoints: 0,
    };
    const get = vi.fn(async (url: string) => (url.includes("active-short-characters") ? roster : sheet));
    const client = { get, invalidateCache: vi.fn(), isAuthExpired: false } as unknown as DdbClient;

    const members = await new DdbPartySource(client).getParty(5, false, new Set([2]));

    expect(members.map((m) => m.name)).toEqual(["Shown", "Hidden"]);
    expect(members[1].portraitUrl).toBe("x.png");
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls.some(([url]) => String(url).includes("/character/2"))).toBe(false);
  });
});

describe("removeFromDdbSheet", () => {
  it("clears Inspiration and removes conditions by D&D Beyond id", async () => {
    const { removeFromDdbSheet } = await import("../../src/party/source.js");
    const client = { put: vi.fn(async () => ({})), delete: vi.fn(async () => ({})) } as unknown as DdbClient;

    await removeFromDdbSheet(client, 9, "inspiration");
    expect(client.put).toHaveBeenCalledWith(expect.stringContaining("/inspiration"), { characterId: 9, inspiration: false }, ["character:9"]);

    await removeFromDdbSheet(client, 9, "poisoned");
    expect(client.delete).toHaveBeenCalledWith(expect.stringContaining("/condition"), { characterId: 9, id: 10 }, ["character:9"]);

    await expect(removeFromDdbSheet(client, 9, "bless")).rejects.toThrow();
  });
});
