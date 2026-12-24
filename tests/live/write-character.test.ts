import { describe, it, expect } from "vitest";
import { setupLiveCharacter } from "./setup.js";
import {
  updateHp,
  updateCurrency,
  updateSpellSlots,
  updateDeathSaves,
} from "../../src/tools/character.js";
import { spellSlots } from "../../src/utils/spell-slots.js";
import { ENDPOINTS } from "../../src/api/endpoints.js";
import type { DdbCharacter } from "../../src/types/character.js";

/**
 * Fetch raw character data with cache bypass for fresh reads.
 */
async function fetchCharacterState(
  client: Awaited<ReturnType<typeof setupLiveCharacter>>["client"],
  characterId: number
): Promise<DdbCharacter> {
  const cacheKey = `live-test-char:${characterId}:${Date.now()}`;
  return client.get<DdbCharacter>(
    ENDPOINTS.character.get(characterId),
    cacheKey,
    1
  );
}

/**
 * Each test writes to the live test character, then puts the old value back.
 */
describe("Live: Write endpoints", () => {
  it("should handle HP update and roll it back", async () => {
    const { client, testCharacterId } = await setupLiveCharacter();

    const result = await updateHp(client, {
      characterId: testCharacterId,
      hpChange: -1,
    });
    const text = result.content[0].text;

    expect(text).not.toContain("nothing was saved");
    // Roll back the damage
    expect(text).toContain("HP");
    await updateHp(client, {
      characterId: testCharacterId,
      hpChange: 1,
    });
  });

  it("should handle currency update and roll it back", async () => {
    const { client, testCharacterId } = await setupLiveCharacter();

    const result = await updateCurrency(client, {
      characterId: testCharacterId,
      currency: "gp",
      delta: 1,
    });
    const text = result.content[0].text;

    expect(text).not.toContain("nothing was saved");
    expect(text).toContain("GP");
    // Rollback
    await updateCurrency(client, {
      characterId: testCharacterId,
      currency: "gp",
      delta: -1,
    });
  });

  it("should handle death save update and roll it back", async () => {
    const { client, testCharacterId } = await setupLiveCharacter();

    const before = await fetchCharacterState(client, testCharacterId);
    const originalSuccesses = before.deathSaves.successCount ?? 0;
    const originalFailures = before.deathSaves.failCount ?? 0;

    const result = await updateDeathSaves(client, {
      characterId: testCharacterId,
      type: "success",
      count: 1,
    });
    const text = result.content[0].text;

    expect(text).not.toContain("nothing was saved");
    // Rollback
    await updateDeathSaves(client, {
      characterId: testCharacterId,
      type: "success",
      count: originalSuccesses,
    });
    await updateDeathSaves(client, {
      characterId: testCharacterId,
      type: "failure",
      count: originalFailures,
    });
  });

  it("should handle spell slot update and roll it back", async () => {
    const { client, testCharacterId } = await setupLiveCharacter();

    const before = await fetchCharacterState(client, testCharacterId);
    const slots = spellSlots(before, 1);
    if (!slots) return; // Character has no spell slots — skip

    const originalUsed = slots.used;
    const newUsed = originalUsed < slots.total ? originalUsed + 1 : originalUsed - 1;

    const result = await updateSpellSlots(client, {
      characterId: testCharacterId,
      level: 1,
      used: newUsed,
    });
    const text = result.content[0].text;

    expect(text).not.toContain("nothing was saved");
    // Rollback
    await updateSpellSlots(client, {
      characterId: testCharacterId,
      level: 1,
      used: originalUsed,
    });
  });
});
