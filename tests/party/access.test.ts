import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, readFile } from "node:fs/promises";
import { get, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadAccessCode } from "../../src/party/access.js";
import { DemoPartySource } from "../../src/party/demo.js";
import { createPartyServer } from "../../src/party/server.js";
import { PartyStateStore } from "../../src/party/state.js";

describe("access from other devices", () => {
  const code = "abcd2345";
  let server: Server;
  let port: number;

  beforeAll(async () => {
    const dir = await mkdtemp(join(tmpdir(), "party-access-"));
    server = createPartyServer({
      source: new DemoPartySource(), store: new PartyStateStore(join(dir, "state.json")),
      uiDir: resolve("party-ui"), portraitDir: join(dir, "portraits"), accessCode: code,
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  // A tablet asks for the computer's address, not localhost.
  const request = (path: string, headers: Record<string, string> = { host: "192.168.1.20:4747" }) =>
    new Promise<{ status?: number; headers: IncomingMessage["headers"]; body: string }>((done, fail) => {
      get({ host: "127.0.0.1", port, path, headers }, (res) => {
        let body = "";
        res.on("data", (d) => (body += d)).on("end", () => done({ status: res.statusCode, headers: res.headers, body }));
      }).on("error", fail);
    });

  it("never asks this computer for the code", async () => {
    expect((await request("/api/catalog", { host: `localhost:${port}` })).status).toBe(200);
  });

  it("shows other devices only the code page until they enter it", async () => {
    expect((await request("/")).body).toContain("Enter the code");
    expect((await request("/app.js")).status).toBe(401);
    expect((await request("/api/campaigns/1/party")).status).toBe(401);
    expect((await request("/?code=wrong")).body).toContain("isn't right");
    expect((await request("/api/catalog", { host: "192.168.1.20:4747", cookie: "party_access=wrong" })).status).toBe(401);
  });

  it("remembers a device that entered the code", async () => {
    const res = await request(`/?code=${code.toUpperCase()}`);
    expect(res).toMatchObject({ status: 302, headers: { location: "/" } });
    const cookie = res.headers["set-cookie"]![0];
    expect(cookie).toMatch(/HttpOnly; SameSite=Strict/);
    expect((await request("/api/catalog", { host: "192.168.1.20:4747", cookie: cookie.split(";")[0] })).status).toBe(200);
  });

  it("asks for the code through a tunnel running on this computer", async () => {
    expect((await request("/api/catalog", { host: "party.example.com" })).status).toBe(401);
    expect((await request("/api/catalog", { host: "localhost", "x-forwarded-for": "203.0.113.9" })).status).toBe(401);
  });

  it("keeps the same code after a restart", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "party-code-")), "sub", "access-code.txt");
    const first = await loadAccessCode(file);
    expect(first).toMatch(/^[a-z2-9]{8}$/);
    expect(await loadAccessCode(file)).toBe(first);
    expect((await readFile(file, "utf-8")).trim()).toBe(first);
  });
});
