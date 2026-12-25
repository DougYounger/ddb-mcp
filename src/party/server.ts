import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFile, readdir } from "node:fs/promises";
import { extname, join } from "node:path";
import { accessCookie, codeMatches, codePage, hasAccessCookie, isThisComputer } from "./access.js";
import { CATALOG } from "./effects.js";
import type { HpState } from "./model.js";
import { NotOnSheetError, type PartySource } from "./source.js";
import { InvalidUseError, parseUseTarget } from "./uses.js";
import { InvalidHpError, parseHpChange } from "../utils/hit-points.js";
import type { EffectChange, PartyStateStore } from "./state.js";

export interface PartyServerOptions {
  source: PartySource;
  store: PartyStateStore;
  /** Folder holding index.html, app.js, dice.js, style.css and icons.js. */
  uiDir: string;
  /** Folder of optional per-character portraits: <portraitDir>/<characterId>/<state>.png */
  portraitDir: string;
  /** Shown in the page header so it's obvious when the demo data is up. */
  demo?: boolean;
  /** When set, other devices must enter this once. This computer never has to. */
  accessCode?: string;
}

const UI_FILES: Record<string, string> = {
  "/": "index.html",
  "/index.html": "index.html",
  "/app.js": "app.js",
  "/dice.js": "dice.js",
  "/style.css": "style.css",
  "/icons.js": "icons.js",
};

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

const PORTRAIT_NAMES = new Set<string>(["default", "healthy", "hurt", "bloodied", "critical", "down"] satisfies Array<HpState | "default">);
const PORTRAIT_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);

class BadRequest extends Error {}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 16_384) throw new BadRequest("Request too large");
    chunks.push(chunk as Buffer);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf-8"));
  } catch {
    throw new BadRequest("Body is not valid JSON");
  }
}

function parseId(raw: string): number {
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) throw new BadRequest(`Bad id: ${raw}`);
  return n;
}

/** Lists the custom portraits a character has, keyed by state (or "default"). */
async function customPortraits(portraitDir: string, characterId: number): Promise<Record<string, string>> {
  try {
    const files = await readdir(join(portraitDir, String(characterId)));
    const found: Record<string, string> = {};
    for (const f of files) {
      const ext = extname(f).toLowerCase();
      const base = f.slice(0, -ext.length).toLowerCase();
      if (PORTRAIT_EXTS.has(ext) && PORTRAIT_NAMES.has(base)) {
        found[base] = `/portraits/${characterId}/${encodeURIComponent(f)}`;
      }
    }
    return found;
  } catch {
    return {};
  }
}

export function createPartyServer(options: PartyServerOptions): Server {
  const { source, store, uiDir, portraitDir } = options;

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    const method = req.method ?? "GET";

    const { accessCode } = options;
    if (accessCode && !isThisComputer(req)) {
      const given = method === "GET" && path === "/" ? url.searchParams.get("code") : null;
      if (codeMatches(given, accessCode)) {
        // Drops the code from the address bar.
        res.writeHead(302, { Location: "/", "Set-Cookie": accessCookie(accessCode), "Cache-Control": "no-store" });
        res.end();
        return;
      }
      if (!hasAccessCookie(req, accessCode)) {
        if (path !== "/") {
          sendJson(res, 401, { error: "Reload this page and enter the access code." });
          return;
        }
        res.writeHead(401, { "Content-Type": MIME[".html"], "Cache-Control": "no-store" });
        res.end(codePage(given !== null));
        return;
      }
    }

    if (method === "GET" && UI_FILES[path]) {
      const file = UI_FILES[path];
      const body = await readFile(join(uiDir, file));
      res.writeHead(200, { "Content-Type": MIME[extname(file)], "Cache-Control": "no-store" });
      res.end(body);
      return;
    }

    if (method === "GET" && path === "/api/catalog") {
      sendJson(res, 200, { ...CATALOG, demo: Boolean(options.demo) });
      return;
    }

    if (method === "GET" && path === "/api/campaigns") {
      const [campaigns, state] = await Promise.all([source.listCampaigns(), store.load()]);
      sendJson(res, 200, { campaigns, lastCampaignId: state.lastCampaignId });
      return;
    }

    let m = path.match(/^\/api\/campaigns\/([^/]+)\/party$/);
    if (method === "GET" && m) {
      const campaignId = parseId(m[1]);
      const hidden = new Set(await store.getHidden(campaignId));
      const featured = await store.getFeatured(campaignId);
      const members = await source.getParty(campaignId, url.searchParams.get("refresh") === "1", hidden, featured);
      await store.setLastCampaign(campaignId);
      const withEffects = await Promise.all(
        members.map(async (member) => ({
          ...member,
          hidden: hidden.has(member.id),
          effects: await store.getMember(campaignId, member.id),
          customPortraits: await customPortraits(portraitDir, member.id),
        })),
      );
      sendJson(res, 200, {
        members: withEffects,
        featuredId: withEffects.some((mm) => mm.id === featured) ? featured : null,
        refreshedAt: new Date().toISOString(),
      });
      return;
    }

    m = path.match(/^\/api\/campaigns\/([^/]+)\/members\/([^/]+)\/effects$/);
    if (method === "POST" && m) {
      const campaignId = parseId(m[1]);
      const characterId = parseId(m[2]);
      const change = (await readBody(req)) as EffectChange;
      try {
        sendJson(res, 200, await store.update(campaignId, characterId, change));
      } catch (err) {
        throw new BadRequest((err as Error).message);
      }
      return;
    }

    m = path.match(/^\/api\/campaigns\/([^/]+)\/members\/([^/]+)\/hidden$/);
    if (method === "POST" && m) {
      const campaignId = parseId(m[1]);
      const characterId = parseId(m[2]);
      const { hidden } = (await readBody(req)) as { hidden?: unknown };
      if (typeof hidden !== "boolean") throw new BadRequest("hidden must be true or false");
      sendJson(res, 200, { hidden: await store.setHidden(campaignId, characterId, hidden) });
      return;
    }

    m = path.match(/^\/api\/campaigns\/([^/]+)\/members\/([^/]+)\/sheet-remove$/);
    if (method === "POST" && m) {
      parseId(m[1]);
      const characterId = parseId(m[2]);
      const { effect } = (await readBody(req)) as { effect?: unknown };
      if (typeof effect !== "string") throw new BadRequest("effect is required");
      try {
        await source.removeFromSheet(characterId, effect);
      } catch (err) {
        if (err instanceof NotOnSheetError) throw new BadRequest(err.message);
        const status = (err as { statusCode?: number })?.statusCode;
        if (status === 403 || status === 404) {
          sendJson(res, 403, { error: "D&D Beyond didn't let your account change that character's sheet. The player can remove it on their sheet." });
          return;
        }
        throw err;
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    m = path.match(/^\/api\/campaigns\/([^/]+)\/members\/([^/]+)\/(uses|spend|hp)$/);
    if (method === "POST" && m) {
      parseId(m[1]);
      const characterId = parseId(m[2]);
      const body = await readBody(req);
      const { target, used } = body as { target?: unknown; used?: unknown };
      try {
        if (m[3] === "hp") {
          sendJson(res, 200, await source.changeHp(characterId, parseHpChange(body)));
          return;
        }
        if (m[3] === "spend") {
          sendJson(res, 200, await source.spend(characterId, parseUseTarget(target)));
          return;
        }
        await source.setUses(characterId, parseUseTarget(target), used as number);
      } catch (err) {
        if (err instanceof InvalidUseError || err instanceof InvalidHpError) throw new BadRequest(err.message);
        const status = (err as { statusCode?: number })?.statusCode;
        if (status === 403 || status === 404) {
          sendJson(res, 403, { error: "D&D Beyond refused that change, so nothing was saved. Your account may not be allowed to edit this character." });
          return;
        }
        throw err;
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    m = path.match(/^\/api\/campaigns\/([^/]+)\/featured$/);
    if (method === "POST" && m) {
      const campaignId = parseId(m[1]);
      const { characterId } = (await readBody(req)) as { characterId?: unknown };
      if (characterId !== null && typeof characterId !== "number") throw new BadRequest("characterId must be a number or null");
      await store.setFeatured(campaignId, characterId === null ? null : parseId(String(characterId)));
      sendJson(res, 200, { featuredId: characterId });
      return;
    }

    m = path.match(/^\/api\/campaigns\/([^/]+)\/clear$/);
    if (method === "POST" && m) {
      await store.clearCampaign(parseId(m[1]));
      sendJson(res, 200, { ok: true });
      return;
    }

    m = path.match(/^\/portraits\/(\d+)\/([^/]+)$/);
    if (method === "GET" && m) {
      const characterId = parseId(m[1]);
      const name = decodeURIComponent(m[2]);
      const ext = extname(name).toLowerCase();
      const base = name.slice(0, -ext.length).toLowerCase();
      if (!PORTRAIT_EXTS.has(ext) || !PORTRAIT_NAMES.has(base)) throw new BadRequest("Unknown portrait");
      const body = await readFile(join(portraitDir, String(characterId), name)).catch(() => null);
      if (!body) {
        sendJson(res, 404, { error: "Not found" });
        return;
      }
      res.writeHead(200, { "Content-Type": MIME[ext], "Cache-Control": "no-store" });
      res.end(body);
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  }

  return createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      if (err instanceof BadRequest) {
        sendJson(res, 400, { error: err.message });
        return;
      }
      const status = (err as { statusCode?: number })?.statusCode;
      const message = (err as Error)?.message ?? String(err);
      if (status === 401 || /Not authenticated/i.test(message)) {
        sendJson(res, 401, { error: "Your D&D Beyond login has expired or is missing. Run `npm run setup`, then refresh this page." });
        return;
      }
      console.error("party display:", err);
      sendJson(res, 502, { error: `D&D Beyond request failed: ${message}` });
    });
  });
}
