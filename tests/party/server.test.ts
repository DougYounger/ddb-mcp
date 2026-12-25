import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createPartyServer } from "../../src/party/server.js";
import { PartyStateStore } from "../../src/party/state.js";
import { DemoPartySource } from "../../src/party/demo.js";
import type { PartySource } from "../../src/party/source.js";

async function start(source: PartySource) {
  const dir = await mkdtemp(join(tmpdir(), "party-server-"));
  const portraitDir = join(dir, "portraits");
  await mkdir(join(portraitDir, "1002"), { recursive: true });
  await writeFile(join(portraitDir, "1002", "hurt.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const server = createPartyServer({
    source,
    store: new PartyStateStore(join(dir, "state.json")),
    uiDir: resolve("party-ui"),
    portraitDir,
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { server, base };
}

describe("party display server", () => {
  let server: Server;
  let base: string;

  beforeAll(async () => {
    ({ server, base } = await start(new DemoPartySource()));
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it("serves the page and catalog", async () => {
    const page = await fetch(`${base}/`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("<main id=\"party\"");
    const catalog = await (await fetch(`${base}/api/catalog`)).json();
    expect(catalog.lamps.map((l: { id: string }) => l.id)).toEqual(["concentration", "enemy-advantage", "enemy-disadvantage"]);
  });

  it("lists the party with saved effects and custom portraits", async () => {
    await fetch(`${base}/api/campaigns/1/members/1001/effects`, {
      method: "POST",
      body: JSON.stringify({ action: "add", effect: "bless" }),
    });
    const { members } = await (await fetch(`${base}/api/campaigns/1/party`)).json();
    expect(members).toHaveLength(5);
    expect(members[0].effects.effects).toEqual(["bless"]);
    expect(members[1].customPortraits).toEqual({ hurt: "/portraits/1002/hurt.png" });

    const img = await fetch(`${base}/portraits/1002/hurt.png`);
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/png");

    const { lastCampaignId } = await (await fetch(`${base}/api/campaigns`)).json();
    expect(lastCampaignId).toBe(1);
  });

  it("rejects bad input and paths", async () => {
    const bad = await fetch(`${base}/api/campaigns/1/members/1001/effects`, {
      method: "POST",
      body: JSON.stringify({ action: "add", effect: "nope" }),
    });
    expect(bad.status).toBe(400);
    expect((await fetch(`${base}/portraits/1002/..%2F..%2Fstate.json`)).status).toBe(400);
    expect((await fetch(`${base}/api/campaigns/abc/party`)).status).toBe(400);
  });

  it("explains an expired login", async () => {
    const failing: PartySource = {
      listCampaigns: async () => {
        throw Object.assign(new Error("D&D Beyond API error: 401"), { statusCode: 401 });
      },
      getParty: async () => [],
      removeFromSheet: async () => {},
      setUses: async () => {},
    };
    const s = await start(failing);
    const res = await fetch(`${s.base}/api/campaigns`);
    expect(res.status).toBe(401);
    expect((await res.json()).error).toMatch(/npm run setup/);
    await new Promise<void>((r) => s.server.close(() => r()));
  });
});

describe("hiding characters", () => {
  it("marks hidden characters, keeps them hidden after clearing effects, and shows them again", async () => {
    const { server, base } = await start(new DemoPartySource());
    const post = (path: string, body: unknown) =>
      fetch(`${base}${path}`, { method: "POST", body: JSON.stringify(body) });

    expect((await (await post("/api/campaigns/1/members/1004/hidden", { hidden: true })).json()).hidden).toEqual([1004]);
    await post("/api/campaigns/1/clear", {});
    let { members } = await (await fetch(`${base}/api/campaigns/1/party`)).json();
    expect(members.filter((m: { hidden: boolean }) => m.hidden).map((m: { id: number }) => m.id)).toEqual([1004]);

    await post("/api/campaigns/1/members/1004/hidden", { hidden: false });
    ({ members } = await (await fetch(`${base}/api/campaigns/1/party`)).json());
    expect(members.some((m: { hidden: boolean }) => m.hidden)).toBe(false);

    expect((await post("/api/campaigns/1/members/1004/hidden", { hidden: "yes" })).status).toBe(400);
    await new Promise<void>((r) => server.close(() => r()));
  });
});

describe("removing sheet icons", () => {
  it("removes Inspiration and conditions from the sheet", async () => {
    const { server, base } = await start(new DemoPartySource());
    const post = (id: number, effect: unknown) =>
      fetch(`${base}/api/campaigns/1/members/${id}/sheet-remove`, { method: "POST", body: JSON.stringify({ effect }) });

    expect((await post(1002, "inspiration")).status).toBe(200);
    expect((await post(1003, "poisoned")).status).toBe(200);
    const { members } = await (await fetch(`${base}/api/campaigns/1/party`)).json();
    expect(members[1].inspiration).toBe(false);
    expect(members[2].conditions).toEqual([]);

    expect((await post(1002, "bless")).status).toBe(400);
    await new Promise<void>((r) => server.close(() => r()));
  });

  it("explains when D&D Beyond refuses the change", async () => {
    const source = new DemoPartySource();
    source.removeFromSheet = async () => {
      throw Object.assign(new Error("D&D Beyond API error: 403"), { statusCode: 403 });
    };
    const { server, base } = await start(source);
    const res = await fetch(`${base}/api/campaigns/1/members/1002/sheet-remove`, {
      method: "POST",
      body: JSON.stringify({ effect: "inspiration" }),
    });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/player can remove it/);
    await new Promise<void>((r) => server.close(() => r()));
  });
});

describe("featured character", () => {
  it("remembers the featured character and drops it when cleared", async () => {
    const { server, base } = await start(new DemoPartySource());
    const feature = (characterId: unknown) =>
      fetch(`${base}/api/campaigns/1/featured`, { method: "POST", body: JSON.stringify({ characterId }) });

    expect((await feature(1001)).status).toBe(200);
    await fetch(`${base}/api/campaigns/1/clear`, { method: "POST" });
    let party = await (await fetch(`${base}/api/campaigns/1/party`)).json();
    expect(party.featuredId).toBe(1001);
    expect(party.members[0].stats.abilities).toHaveLength(6);

    await feature(null);
    party = await (await fetch(`${base}/api/campaigns/1/party`)).json();
    expect(party.featuredId).toBeNull();

    expect((await feature("Zurn")).status).toBe(400);
    await new Promise<void>((r) => server.close(() => r()));
  });
});

describe("spending spell slots and uses", () => {
  it("saves the new count and refuses ones that don't fit", async () => {
    const { server, base } = await start(new DemoPartySource());
    const post = async (body: unknown) =>
      (await fetch(`${base}/api/campaigns/1/members/1001/uses`, { method: "POST", body: JSON.stringify(body) })).status;
    const feature = { kind: "feature", id: "Channel Divinity", entityTypeId: "demo" };

    expect(await post({ target: { kind: "slot", level: 1 }, used: 3 })).toBe(200);
    expect(await post({ target: feature, used: 0 })).toBe(200);
    const { members } = await (await fetch(`${base}/api/campaigns/1/party`)).json();
    expect(members[0].spells[1].slots).toEqual({ total: 4, used: 3 });
    expect(members[0].features[0].features[1].uses.used).toBe(0);

    for (const body of [
      { target: { kind: "slot", level: 1 }, used: 5 },
      { target: { kind: "slot", level: 1 }, used: -1 },
      { target: { kind: "slot", level: 1 } },
      { target: { kind: "slot", level: 9 }, used: 0 },
      { target: { ...feature, id: "Nope" }, used: 0 },
      { used: 1 },
    ]) expect(await post(body)).toBe(400);
    await new Promise<void>((r) => server.close(() => r()));
  });

  it("spends one slot at a time until none are left", async () => {
    const { server, base } = await start(new DemoPartySource());
    const spend = async (level: number) => {
      const res = await fetch(`${base}/api/campaigns/1/members/1001/spend`, { method: "POST", body: JSON.stringify({ target: { kind: "slot", level } }) });
      return { status: res.status, body: await res.json() };
    };
    expect(await spend(3)).toEqual({ status: 200, body: { total: 3, used: 3 } });
    expect(await spend(3)).toMatchObject({ status: 400, body: { error: expect.stringMatching(/None left/) } });
    await new Promise<void>((r) => server.close(() => r()));
  });

  it("explains when D&D Beyond refuses", async () => {
    const source = new DemoPartySource();
    source.setUses = async () => {
      throw Object.assign(new Error("D&D Beyond API error: 403"), { statusCode: 403 });
    };
    const { server, base } = await start(source);
    const res = await fetch(`${base}/api/campaigns/1/members/1001/uses`, {
      method: "POST",
      body: JSON.stringify({ target: { kind: "slot", level: 1 }, used: 1 }),
    });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/nothing was saved/);
    await new Promise<void>((r) => server.close(() => r()));
  });
});

describe("changing hit points", () => {
  it("uses temporary hit points first and reports how hurt the character looks", async () => {
    const { server, base } = await start(new DemoPartySource());
    const send = async (body: unknown) => {
      const res = await fetch(`${base}/api/campaigns/1/members/1001/hp`, { method: "POST", body: JSON.stringify(body) });
      return { status: res.status, body: await res.json() };
    };
    expect(await send({ kind: "damage", amount: 35 })).toEqual({ status: 200, body: { hp: { current: 21, max: 51, temp: 0 }, hpState: "bloodied" } });
    expect(await send({ kind: "heal", amount: 0 })).toMatchObject({ status: 400 });
    await new Promise<void>((r) => server.close(() => r()));
  });
});
