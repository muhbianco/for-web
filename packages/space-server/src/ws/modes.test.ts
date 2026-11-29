import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { Perm } from "@muchat/space-core";
import WebSocket from "ws";

import { silentLog } from "../log.ts";
import { MemoryModeStore, ModeService, ServerModes } from "../space/modes.ts";
import { MemoryProfileStore } from "../space/profiles.ts";
import { Registry } from "../space/registry.ts";
import { MemoryAssignmentStore } from "../space/store.ts";
import type { AuthResult, MemberResult, StoatAuth, StoatMembers } from "../stoat/api.ts";
import { StoatCache } from "../stoat/cache.ts";
import type { StoatMember, StoatUser } from "../stoat/types.ts";
import { Gateway } from "./gateway.ts";

/*
 * O tipo do servidor (29/11/2026, pedido do dono: Espaço com avatares ou convencional, escolhido na
 * criação e trocado pelo dono a qualquer momento, com a conversão ao vivo "soft"). Um servidor da
 * Ana (dona) com a Bia de membro; o gateway real com o registro e o serviço dos tipos.
 */

const SRV = "01JSRV00000000000000000000";
const VOICE = "01JVCE00000000000000000000";
const OTHER = "01JOTH00000000000000000000"; // servidor que o espaço não conhece
const ANA = "01JANA00000000000000000000";
const BIA = "01JB1A00000000000000000000";
const n = (b: bigint) => Number(b);
const DEFAULT = Perm.ViewChannel | Perm.ReadMessageHistory | Perm.SendMessage | Perm.Connect | Perm.Speak | Perm.Listen;

const users: Record<string, StoatUser> = {
  "token-ana-0000000000": { _id: ANA, username: "ana" },
  "token-bia-0000000000": { _id: BIA, username: "bia" },
  "token-bia-watch-0000": { _id: BIA, username: "bia" },
  "token-out-0000000000": { _id: "01J0VT00000000000000000000", username: "out" },
};
const members: Record<string, StoatMember> = {
  [ANA]: { _id: { server: SRV, user: ANA }, roles: [] },
  [BIA]: { _id: { server: SRV, user: BIA }, roles: [] },
};
const auth: StoatAuth = {
  async me(token): Promise<AuthResult> {
    const user = users[token];
    return user ? { kind: "ok", user } : { kind: "invalid" };
  },
};
const memberSrc: StoatMembers = {
  async member(_server, userId): Promise<MemberResult> {
    const m = members[userId];
    return m ? { kind: "ok", member: m } : { kind: "not_member" };
  },
};

const cache = new StoatCache();
cache.apply({
  type: "Ready",
  servers: [{ _id: SRV, owner: ANA, name: "Casa da Ana", channels: [VOICE], default_permissions: n(DEFAULT), roles: {} }],
  channels: [{ channel_type: "TextChannel", _id: VOICE, server: SRV, name: "Sala", voice: { max_users: 8 } }],
});

const modeStore = new MemoryModeStore();
const modes = new ServerModes({ store: modeStore, operator: () => true, everyServer: true });
const registry = new Registry({
  cache,
  store: new MemoryAssignmentStore(),
  members: memberSrc,
  log: silentLog,
  enabled: (id) => modes.spaceOn(id),
  everyServer: true,
});
/** A ordem das etapas de cada troca: a chave da voz antes de alguém sair do mapa. */
const steps: string[] = [];
const service = new ModeService({
  modes,
  cache,
  sync: async () => {
    steps.push(`sync:${modes.mode(SRV)}`);
  },
  switchOff: async (id, event) => {
    steps.push("off");
    return registry.switchOff(id, event);
  },
  log: silentLog,
});
const gateway = new Gateway({
  auth,
  members: memberSrc,
  cache,
  runtimes: registry,
  profiles: new MemoryProfileStore(),
  allowedOrigins: [],
  log: silentLog,
  rateLimit: { rate: 2_000, burst: 400 },
  modes: {
    mode: (id) => modes.mode(id),
    everySpace: () => modes.everySpace(),
    defaultMode: () => modes.defaultMode(),
    change: (user, id, mode) => service.change(user, id, mode),
  },
  serversOf: async (userId) => (members[userId] ? [SRV, OTHER] : []),
});
let base = "";

before(async () => {
  await modes.load();
  await gateway.listen(0, "127.0.0.1");
  base = `127.0.0.1:${gateway.address.port}`;
});
after(async () => {
  await gateway.close();
});

/** Uma mensagem do servidor como o teste a lê. */
type Msg = { t?: string; re?: string; d?: { code?: string; mode?: string } } & Record<string, unknown>;

interface Client {
  ws: WebSocket;
  msgs: Array<Msg>;
  closed: Promise<number>;
  send(obj: unknown): void;
  wait(pred: (m: Msg) => boolean, ms?: number): Promise<Msg>;
}

function connect(): Promise<Client> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://${base}/v1/ws`);
    const msgs: Array<Msg> = [];
    const waiters: Array<{ pred: (m: Msg) => boolean; done: (m: Msg) => void }> = [];
    ws.on("message", (raw) => {
      const m = JSON.parse(String(raw));
      msgs.push(m);
      for (const w of [...waiters])
        if (w.pred(m)) {
          waiters.splice(waiters.indexOf(w), 1);
          w.done(m);
        }
    });
    const closed = new Promise<number>((r) => ws.on("close", (code) => r(code)));
    ws.on("error", (e) => reject(e));
    ws.on("open", () =>
      resolve({
        ws,
        msgs,
        closed,
        send: (obj) => ws.send(JSON.stringify(obj)),
        wait: (pred, ms = 2_000) =>
          new Promise((res, rej) => {
            const hit = msgs.find(pred);
            if (hit) return res(hit);
            const t = setTimeout(() => rej(new Error("timeout waiting for message")), ms);
            waiters.push({ pred, done: (m) => (clearTimeout(t), res(m)) });
          }),
      }),
    );
  });
}

const hello = (token: string, mode: "play" | "observe" = "play") => ({
  v: 1,
  t: "hello",
  id: "h1",
  d: { session_token: token, server_id: SRV, client: "web", mode },
});

async function config(token: string) {
  const r = await fetch(`http://${base}/v1/config`, { headers: { "x-session-token": token } });
  return (await r.json()) as { all: boolean; servers: string[]; classic: string[]; default: string };
}

function put(token: string | null, body: unknown, method = "PUT", server = SRV) {
  return fetch(`http://${base}/v1/spaces/${server}/mode`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { "x-session-token": token } : {}) },
    ...(method === "GET" ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

test("config: sem escolha, o servidor é Espaço; quem não conhece o servidor não o vê; o tipo padrão vem junto", async () => {
  assert.deepEqual(await config("token-ana-0000000000"), { protocol: 1, all: true, servers: [SRV], classic: [], default: "space" } as never);
  const out = await config("token-out-0000000000");
  assert.deepEqual([out.servers, out.classic], [[], []]);
});

test("PUT mode: só com sessão, só PUT, corpo certo, só o dono, servidor conhecido", async () => {
  assert.equal((await put(null, { mode: "classic" })).status, 401);
  assert.equal((await put("token-ana-0000000000", null, "GET")).status, 405);
  assert.equal((await put("token-ana-0000000000", "{nope")).status, 400);
  assert.equal((await put("token-ana-0000000000", { mode: "escritorio" })).status, 400);
  assert.equal((await put("token-ana-0000000000", { mode: "classic", x: 1 })).status, 400);
  const bia = await put("token-bia-0000000000", { mode: "classic" });
  assert.equal(bia.status, 403);
  assert.deepEqual(await bia.json(), { error: "not_owner" });
  assert.equal((await put("token-ana-0000000000", { mode: "classic" }, "PUT", OTHER)).status, 404);
  assert.equal(modes.mode(SRV), "space", "nada mudou");
  assert.deepEqual(steps, []);
});

test("store fora: 503 e o servidor continua como estava", async () => {
  modeStore.failNext = true;
  const r = await put("token-ana-0000000000", { mode: "classic" });
  assert.equal(r.status, 503);
  assert.equal(modes.mode(SRV), "space");
  assert.deepEqual(steps, []);
});

test("Espaço → convencional ao vivo: quem está no mapa e quem só olha recebem o space.mode e saem; depois só vigiam", async () => {
  const bia = await connect();
  bia.send(hello("token-bia-0000000000"));
  await bia.wait((m) => m.t === "space.snapshot");
  const look = await connect();
  look.send(hello("token-bia-watch-0000", "observe"));
  await look.wait((m) => m.t === "hello.ok");

  const r = await put("token-ana-0000000000", { mode: "classic" });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { mode: "classic", changed: true });
  const event = { v: 1, t: "space.mode", d: { server_id: SRV, mode: "classic" } };
  assert.deepEqual(stripSv(await bia.wait((m) => m.t === "space.mode")), event);
  assert.equal(await bia.closed, 4410);
  assert.deepEqual(stripSv(await look.wait((m) => m.t === "space.mode")), event);
  assert.equal(await look.closed, 4410);
  assert.deepEqual(steps, ["sync:classic", "off"], "a voz convencional volta antes de alguém sair do mapa");
  assert.deepEqual(modeStore.docs.get(SRV)?.mode, "classic");
  assert.equal(modeStore.docs.get(SRV)?.by, ANA);

  const cfg = await config("token-bia-0000000000");
  assert.deepEqual([cfg.all, cfg.servers, cfg.classic], [false, [], [SRV]]);

  // Entrar no mapa: não há mais espaço.
  const late = await connect();
  late.send(hello("token-bia-0000000000"));
  assert.equal(await late.closed, 4403);
  // Só olhar (a barra lateral, a chamada): vira vigia do servidor convencional.
  const watch = await connect();
  watch.send(hello("token-bia-watch-0000", "observe"));
  await watch.wait((m) => m.t === "hello.ok");
  watch.send({ v: 1, t: "ping", id: "p1" });
  await watch.wait((m) => m.t === "pong" && m.re === "p1");
  watch.send({ v: 1, t: "avatar.move", seq: 1, d: { x: 1, y: 1, dir: "down", moving: false } });
  await watch.wait((m) => m.t === "error" && m.d?.code === "not_allowed");
  // De novo o mesmo tipo: nada a fazer, ninguém é avisado.
  steps.length = 0;
  const again = await put("token-ana-0000000000", { mode: "classic" });
  assert.deepEqual(await again.json(), { mode: "classic", changed: false });
  assert.deepEqual(steps, []);
  assert.equal(watch.ws.readyState, WebSocket.OPEN);
  // Abrir a vigia não é troca: nenhum space.mode até agora (o app mostraria "ficou convencional").
  assert.equal(watch.msgs.filter((m) => m.t === "space.mode").length, 0);

  // Convencional → Espaço: o vigia recebe o space.mode e fecha; a voz já não abre chamada nova.
  const back = await put("token-ana-0000000000", { mode: "space" });
  assert.deepEqual(await back.json(), { mode: "space", changed: true });
  assert.deepEqual(stripSv(await watch.wait((m) => m.t === "space.mode" && m.d?.mode === "space")), {
    v: 1,
    t: "space.mode",
    d: { server_id: SRV, mode: "space" },
  });
  assert.equal(await watch.closed, 4410);
  assert.deepEqual(steps, ["sync:space"], "virou Espaço: ninguém sai de mapa nenhum");
  // O mapa abre de novo.
  const again2 = await connect();
  again2.send(hello("token-bia-0000000000"));
  await again2.wait((m) => m.t === "space.snapshot");
  again2.ws.close();
  await again2.closed;
  assert.deepEqual((await config("token-bia-0000000000")).servers, [SRV]);
});

test("o operador não liga o servidor: ele é convencional e o dono não o transforma em Espaço (409)", async () => {
  const store = new MemoryModeStore();
  const m = new ServerModes({ store, operator: () => false, everyServer: false });
  await m.load();
  const s = new ModeService({ modes: m, cache, sync: async () => undefined, switchOff: async () => 0, log: silentLog });
  assert.equal(m.mode(SRV), "classic");
  assert.equal(m.defaultMode(), "classic");
  assert.equal(m.everySpace(), false);
  assert.deepEqual(await s.change(users["token-ana-0000000000"]!, SRV, "space"), {
    ok: false,
    status: 409,
    error: "not_available",
  });
  assert.equal(store.docs.size, 0);
});

test("duas trocas ao mesmo tempo (duas abas do dono): uma de cada vez, a última vale", async () => {
  const store = new MemoryModeStore();
  const m = new ServerModes({ store, operator: () => true, everyServer: true });
  await m.load();
  const [a, b, c] = await Promise.all([
    m.set(SRV, "classic", ANA, 1),
    m.set(SRV, "classic", ANA, 2),
    m.set(SRV, "space", ANA, 3),
  ]);
  assert.deepEqual([a, b, c], [
    { changed: true, from: "space" },
    { changed: false, from: "classic" },
    { changed: true, from: "classic" },
  ]);
  assert.equal(m.mode(SRV), "space");
  assert.equal(store.docs.get(SRV)?.at, 3);
  // A partida relê o que está gravado.
  const fresh = new ServerModes({ store, operator: () => true, everyServer: true });
  assert.equal(await fresh.load(), 1);
  assert.equal(fresh.mode(SRV), "space");
});

test("sem o banco na partida: falha alto (seguir sem os tipos ligaria o Espaço em servidor convencional)", async () => {
  const broken = { all: async () => Promise.reject(new Error("down")), save: async () => undefined };
  const m = new ServerModes({ store: broken, operator: () => true, everyServer: true });
  await assert.rejects(() => m.load(2), /server modes not loaded/);
  assert.equal(m.ready, false);
});

function stripSv(m: Record<string, unknown>) {
  const { sv: _sv, ...rest } = m;
  return rest;
}
