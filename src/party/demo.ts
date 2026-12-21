import type { PartyMember } from "./model.js";
import { sheetTarget, type CampaignSummary, type PartySource } from "./source.js";

/** Made-up party for trying the display without a D&D Beyond login. */
const DEMO: PartyMember[] = [
  { id: 1001, name: "Brannoc Ironvow", player: "demo", race: "Hill Dwarf", classes: "Cleric 6", level: 6, portraitUrl: null, hpState: "healthy", conditions: [], inspiration: false },
  { id: 1002, name: "Sela Windmere", player: "demo", race: "Wood Elf", classes: "Ranger 6", level: 6, portraitUrl: null, hpState: "hurt", conditions: [], inspiration: true },
  { id: 1003, name: "Pip Underbough", player: "demo", race: "Lightfoot Halfling", classes: "Rogue 6", level: 6, portraitUrl: null, hpState: "bloodied", conditions: [{ id: 10, name: "Poisoned", level: null }], inspiration: false },
  { id: 1004, name: "Vex Ashgrove", player: "demo", race: "Tiefling", classes: "Warlock 6", level: 6, portraitUrl: null, hpState: "critical", conditions: [], inspiration: false },
  { id: 1005, name: "Orla Stonesong", player: "demo", race: "Human", classes: "Bard 6", level: 6, portraitUrl: null, hpState: "down", conditions: [{ id: 14, name: "Unconscious", level: null }], inspiration: false },
];

export class DemoPartySource implements PartySource {
  private readonly party = DEMO.map((m) => ({ ...m, conditions: [...m.conditions] }));

  async listCampaigns(): Promise<CampaignSummary[]> {
    return [{ id: 1, name: "Demo Campaign", dmUsername: "demo" }];
  }

  async getParty(): Promise<PartyMember[]> {
    return this.party.map((m) => ({ ...m, conditions: [...m.conditions] }));
  }

  async removeFromSheet(characterId: number, effectId: string): Promise<void> {
    const member = this.party.find((m) => m.id === characterId);
    if (!member) return;
    const target = sheetTarget(effectId);
    if (target.kind === "inspiration") member.inspiration = false;
    else member.conditions = member.conditions.filter((c) => c.id !== target.conditionId);
  }
}
