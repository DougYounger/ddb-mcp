import { describe, it, expect } from "vitest";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyChange, emptyMember, PartyStateStore } from "../../src/party/state.js";

describe("applyChange", () => {
  it("toggles lamps on and off", () => {
    const on = applyChange(emptyMember(), { action: "toggle-lamp", lamp: "concentration" });
    expect(on.lamps.concentration).toBe(true);
    expect(applyChange(on, { action: "toggle-lamp", lamp: "concentration" }).lamps.concentration).toBe(false);
  });

  it("remembers the spell concentrated on until the lamp goes off", () => {
    let m = applyChange(emptyMember(), { action: "concentrate", spell: "Bless" });
    m = applyChange(m, { action: "concentrate", spell: "Bane" });
    expect(m).toMatchObject({ lamps: { concentration: true }, concentratingOn: "Bane" });
    expect(applyChange(m, { action: "toggle-lamp", lamp: "enemy-advantage" }).concentratingOn).toBe("Bane");
    expect(applyChange(m, { action: "toggle-lamp", lamp: "concentration" })).toMatchObject({ lamps: { concentration: false }, concentratingOn: null });
    expect(() => applyChange(m, { action: "concentrate" } as never)).toThrow();
  });

  it("adds an effect once and removes it", () => {
    let m = applyChange(emptyMember(), { action: "add", effect: "bless" });
    m = applyChange(m, { action: "add", effect: "bless" });
    expect(m.effects).toEqual(["bless"]);
    expect(applyChange(m, { action: "remove", effect: "bless" }).effects).toEqual([]);
  });

  it("rejects unknown effects and lamps", () => {
    expect(() => applyChange(emptyMember(), { action: "add", effect: "nope" })).toThrow();
    expect(() => applyChange(emptyMember(), { action: "add", effect: "concentration" })).toThrow();
    expect(() => applyChange(emptyMember(), { action: "toggle-lamp", lamp: "bless" })).toThrow();
  });
});

describe("PartyStateStore", () => {
  it("saves to disk and reloads", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "party-")), "sub", "state.json");
    const store = new PartyStateStore(file);
    await store.update(1, 7, { action: "add", effect: "haste" });
    await store.setLastCampaign(1);

    const reloaded = new PartyStateStore(file);
    expect(await reloaded.getMember(1, 7)).toEqual({ lamps: {}, effects: ["haste"] });
    expect((await reloaded.load()).lastCampaignId).toBe(1);
    expect(JSON.parse(await readFile(file, "utf-8")).campaigns["1"].members["7"].effects).toEqual(["haste"]);

    await reloaded.clearCampaign(1);
    expect(await reloaded.getMember(1, 7)).toEqual({ lamps: {}, effects: [] });
  });
});
