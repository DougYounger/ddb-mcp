import { randomInt, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { networkInterfaces } from "node:os";
import { dirname } from "node:path";

/** Letters and digits that are hard to mix up when typed on a tablet. */
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const CODE_LENGTH = 8;
const COOKIE = "party_access";
const COOKIE_DAYS = 180;

/** The code other devices enter once. Kept in a file so it survives a restart. */
export async function loadAccessCode(file: string): Promise<string> {
  const saved = (await readFile(file, "utf-8").catch(() => "")).trim();
  if (saved.length >= CODE_LENGTH) return saved;
  const code = Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${code}\n`, { mode: 0o600 });
  return code;
}

/** This computer's addresses on the local network. */
export function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter((a) => a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254."))
    .map((a) => a.address);
}

/** Tailscale gives each device an address in 100.64.0.0/10. */
export function isTailscale(address: string): boolean {
  const [a, b] = address.split(".").map(Number);
  return a === 100 && b >= 64 && b < 128;
}

/**
 * True for a browser on this computer. A tunnel or proxy also connects from this
 * computer, but asks for its own host name or says it is forwarding.
 */
export function isThisComputer(req: IncomingMessage): boolean {
  const host = (req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
  if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) return false;
  if (req.headers["x-forwarded-for"] || req.headers.forwarded) return false;
  const address = (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
  return address === "::1" || address.startsWith("127.");
}

export function codeMatches(given: string | null | undefined, code: string): boolean {
  const a = Buffer.from((given ?? "").trim().toLowerCase());
  const b = Buffer.from(code);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function hasAccessCookie(req: IncomingMessage, code: string): boolean {
  const cookies = (req.headers.cookie ?? "").split(";").map((c) => c.trim());
  return cookies.some((c) => c.startsWith(`${COOKIE}=`) && codeMatches(c.slice(COOKIE.length + 1), code));
}

export function accessCookie(code: string): string {
  return `${COOKIE}=${code}; Path=/; Max-Age=${COOKIE_DAYS * 24 * 60 * 60}; HttpOnly; SameSite=Strict`;
}

export function codePage(wrong: boolean): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>The Party</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 20px Georgia, serif; color: #efe2c4; background: #1a120b; }
  form { display: grid; gap: 14px; width: min(340px, 86vw); text-align: center; }
  input, button { font: inherit; padding: 12px; text-align: center; border-radius: 8px; border: 1px solid #c9a14a; }
  input { background: #efe2c4; color: #2a1e15; }
  button { background: #8e1414; color: #efe2c4; }
  p { margin: 0; font-size: 16px; }
</style></head><body>
<form action="/" method="get">
  <label for="code">Enter the code shown where the party display was started</label>
  <input id="code" name="code" autocapitalize="none" autocomplete="off" spellcheck="false" required autofocus>
  ${wrong ? '<p role="alert">That code isn\'t right.</p>' : ""}
  <button>Open</button>
</form></body></html>`;
}
