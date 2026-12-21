#!/usr/bin/env node
/**
 * Party display: a local web page showing each character in a campaign as a card,
 * with RP-style damage portraits and dashboard icons the DM toggles.
 *
 *   npm run party            # uses your D&D Beyond login from `npm run setup`
 *   npm run party -- --demo  # made-up party, no login needed
 *   npm run party -- --port 5000
 */
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TtlCache } from "../cache/lru.js";
import { CircuitBreaker, RateLimiter } from "../resilience/index.js";
import { DdbClient } from "../api/client.js";
import { createPartyServer } from "./server.js";
import { PartyStateStore } from "./state.js";
import { DdbPartySource, type PartySource } from "./source.js";
import { DemoPartySource } from "./demo.js";

const args = process.argv.slice(2);
const demo = args.includes("--demo");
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

const server = createPartyServer({
  source,
  store: new PartyStateStore(join(dataDir, demo ? "demo-state.json" : "state.json")),
  uiDir: join(repoRoot, "party-ui"),
  portraitDir: join(dataDir, "portraits"),
  demo,
});

// Only this computer can reach it.
server.listen(port, "127.0.0.1", () => {
  console.log(`Party display${demo ? " (demo)" : ""}: http://localhost:${port}`);
  console.log(`Custom portraits go in ${join(dataDir, "portraits", "<character id>")}`);
});
