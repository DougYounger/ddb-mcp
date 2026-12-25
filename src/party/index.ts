#!/usr/bin/env node
/**
 * Party display: a local web page showing each character in a campaign as a card,
 * with RP-style damage portraits and dashboard icons the DM toggles.
 *
 *   npm run party            # uses your D&D Beyond login from `npm run setup`
 *   npm run party -- --demo  # made-up party, no login needed
 *   npm run party -- --port 5000
 *   npm run party -- --lan   # also reachable from a tablet or phone on the same Wi-Fi
 */
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TtlCache } from "../cache/lru.js";
import { CircuitBreaker, RateLimiter } from "../resilience/index.js";
import { DdbClient } from "../api/client.js";
import { isTailscale, lanAddresses, loadAccessCode } from "./access.js";
import { createPartyServer } from "./server.js";
import { PartyStateStore } from "./state.js";
import { DdbPartySource, type PartySource } from "./source.js";
import { DemoPartySource } from "./demo.js";

const args = process.argv.slice(2);
const demo = args.includes("--demo");
const lan = args.includes("--lan");
const portArg = args.indexOf("--port");
const port = portArg >= 0 ? Number(args[portArg + 1]) : 4747;

// build/src/party/index.js -> repo root
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const dataDir = join(homedir(), ".dndbeyond-mcp", "party");

let source: PartySource;
if (demo) {
  source = new DemoPartySource();
} else {
  const client = new DdbClient(new TtlCache<unknown>(60_000), new CircuitBreaker(5, 30_000), new RateLimiter(2, 1000));
  source = new DdbPartySource(client);
}

const accessCode = lan ? await loadAccessCode(join(dataDir, "access-code.txt")) : undefined;

const server = createPartyServer({
  source,
  store: new PartyStateStore(join(dataDir, demo ? "demo-state.json" : "state.json")),
  uiDir: join(repoRoot, "party-ui"),
  portraitDir: join(dataDir, "portraits"),
  demo,
  accessCode,
});

// Only this computer can reach it, unless --lan opens it to the local network.
server.listen(port, lan ? "0.0.0.0" : "127.0.0.1", () => {
  console.log(`Party display${demo ? " (demo)" : ""}: http://localhost:${port}`);
  if (accessCode) {
    console.log("On a tablet or phone on the same Wi-Fi, open one of these once, then bookmark the page:");
    const addresses = lanAddresses();
    for (const address of addresses) console.log(`  http://${address}:${port}/?code=${accessCode}${isTailscale(address) ? "  (from anywhere, through Tailscale)" : ""}`);
    if (addresses.length === 0) console.log("  (no network connection found)");
    if (addresses.length > 1) console.log("Several networks were found. If one address doesn't open, try the next.");
  }
  console.log(`Custom portraits go in ${join(dataDir, "portraits", "<character id>")}`);
});
