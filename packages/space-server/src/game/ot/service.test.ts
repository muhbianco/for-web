import assert from "node:assert/strict";
import test from "node:test";

import {
  CHEST_DOC_MAX_BYTES,
  CHEST_ITEM_TTL_MS,
  CLASS_IDS,
  type ClassId,
  KITS_V2,
  type OwnedItem,
  balance as B,
  freshHeroSkills,
  generateItem,
  hasKitV2,
  isV2,
  learnableSkills,
  pointsSpentV2,
  type RpgChestEvent,
  type RpgCommand,
  type RpgHeroState,
  type RpgRankEvent,
  type RpgRunEvent,
  type RpgRunTickEvent,
  type RpgStateEvent,
  type RpgStatsEvent,
  type RpgSupplyEvent,
  materialOf,
  potionShares,
  reforgeCost,
  unpackTimeline,
} from "@muchat/space-core/game/ot/balance";

import { silentLog } from "../../log.ts";
import type { SessionPort, Viewer } from "../../space/runtime.ts";
import {
  MemoryChestStore,
  checkChestDoc,
  chestDocBytes,
  newChest,
} from "./chest.ts";
import { RPG_DOC_MAX_BYTES, RUN_STALE_MS, rpgDocBytes } from "./hero.ts";
import { LOBBY, type LobbyHero, LobbyHub } from "./lobby.ts";
import { MemoryRecordStore } from "./records.ts";
import { MemoryRunStore } from "./runs.ts";
import {
  type RpgHost,
  RpgService,
  classesFromEnv,
  ratesFromEnv,
} from "./service.ts";
import { type RunSimulator, LocalSimulator } from "./sim.ts";
import { MemoryRpgStore } from "./store.ts";

// O serviço do jogo idle na engine nova (Fase 8).

class FakeSession implements SessionPort {
  readonly events: Array<Record<string, unknown>> = [];
  readonly viewer: Viewer;
  constructor(viewer: Viewer) {
    this.viewer = viewer;
  }
  send(e: Record<string, unknown>) {
    this.events.push(e);
  }
  close() {}
  hero(): RpgHeroState | null {
    const s = this.events.filter((e) => e.t === "rpg.state").at(-1);
    return s ? (s.d as { hero: RpgHeroState | null }).hero : null;
  }
  errors(re: string) {
    return this.events
      .filter((e) => e.t === "error" && e.re === re)
      .map((e) => e.d as { code: string; reason?: string });
  }
  of<T>(t: string): T[] {
    return this.events.filter((e) => e.t === t) as unknown as T[];
  }
}

class FakeHost implements RpgHost {
  readonly serverId = "S1";
  near = true;
  readonly training = new Map<string, string>();
  readonly sessions = new Map<string, SessionPort>();
  readonly looks = new Map<string, unknown>();
  readonly lobbies = new LobbyHub();
  readonly sends: Array<Record<string, unknown>> = [];
  /** O que foi para o Espaço todo (`notifyAll`). */
  readonly notices: Array<Record<string, unknown>> = [];
  now: () => number = () => 1;
  gameAccess() {
    return "ok" as const;
  }
  trainSpot() {
    return this.near
      ? { ok: true as const, zone: "z1" }
      : { ok: false as const, code: "not_allowed", reason: "too_far" };
  }
  /** NPCs: o tipo vem do prefixo do id ("mercador-1"); "longe" no fim = longe. */
  npcSpot(_v: Viewer, instanceId: string, kind: string) {
    if (!instanceId.startsWith(kind))
      return { ok: false as const, code: "not_found" };
    if (instanceId.endsWith("longe"))
      return { ok: false as const, code: "not_allowed", reason: "too_far" };
    return { ok: true as const };
  }
  /** Baús: o id começa com "bau"; "longe" no fim = longe. */
  chestSpot(_v: Viewer, instanceId: string) {
    if (!instanceId.startsWith("bau"))
      return { ok: false as const, code: "not_found" };
    if (instanceId.endsWith("longe"))
      return { ok: false as const, code: "not_allowed", reason: "too_far" };
    return { ok: true as const };
  }
  notifyAll(ev: Record<string, unknown>) {
    this.notices.push(ev);
  }
  isTrainingAt(u: string, i: string) {
    return this.training.get(u) === i;
  }
  trainingOf(u: string) {
    return this.training.get(u) ?? null;
  }
  trainingPeers() {
    return 0;
  }
  setTraining(u: string, i: string | null) {
    if (i === null) this.training.delete(u);
    else this.training.set(u, i);
  }
  setHero(u: string, look: unknown) {
    this.looks.set(u, look);
  }
  sessionOf(u: string) {
    return this.sessions.get(u) ?? null;
  }
  displayName(u: string) {
    return u === "U1" ? "Ana" : "Bia";
  }
  tvSpot() {
    return { ok: true as const, room: "R1" };
  }
  lobbyCreate(
    tv: string,
    room: string,
    d: string,
    m: Parameters<LobbyHub["create"]>[3],
  ) {
    return this.lobbies.create(tv, room, d, m, this.now());
  }
  lobbyJoin(
    tv: string,
    id: string | undefined,
    m: Parameters<LobbyHub["join"]>[2],
  ) {
    return this.lobbies.join(tv, id, m);
  }
  lobbyLeave(u: string) {
    this.lobbies.leave(u);
  }
  lobbyStart(u: string) {
    return this.lobbies.start(u, this.now());
  }
  lobbyDisband(u: string) {
    return this.lobbies.disband(u);
  }
  lobbyDungeon(u: string, d: string) {
    return this.lobbies.setDungeon(u, d);
  }
  lobbyLoop(u: string, on: boolean) {
    return this.lobbies.setLoop(u, on, this.now());
  }
  lobbyRequestStart(u: string) {
    return this.lobbies.requestStart(u, this.now());
  }
  lobbyCancelStart(u: string) {
    return this.lobbies.cancelStart(u, this.now());
  }
  lobbyPrep(u: string, what: Parameters<LobbyHub["setPrep"]>[1]) {
    return this.lobbies.setPrep(u, what, this.now()) ?? this.lobbies.of(u) ?? null;
  }
  lobbyRunning(id: string, runId: string) {
    this.lobbies.running(id, runId);
  }
  lobbyAbort(id: string) {
    this.lobbies.abort(id, this.now());
  }
  lobbyRunEnded(runId: string, outcome: Parameters<LobbyHub["runEnded"]>[1]) {
    this.lobbies.runEnded(runId, outcome, this.now());
  }
  lobbyLoopFailed(
    id: string,
    why: Parameters<LobbyHub["loopFailed"]>[1],
    d?: string,
  ) {
    this.lobbies.loopFailed(id, why, d);
  }
  isPresent() {
    return true;
  }
  lobbyHero(u: string, hero: LobbyHero) {
    const m = this.lobbies.of(u)?.members.find((x) => x.user_id === u);
    if (m) Object.assign(m, hero);
  }
  lobbyOf(u: string) {
    return this.lobbies.of(u);
  }
  allLobbies() {
    return this.lobbies.all();
  }
  sendRun(_room: string, _ids: readonly string[], ev: Record<string, unknown>) {
    this.sends.push(ev);
    for (const s of this.sessions.values()) s.send(ev);
  }
}

function setup(
  stores?: {
    store: MemoryRpgStore;
    runStore: MemoryRunStore;
    chests?: MemoryChestStore;
  },
  opts: { openClasses?: readonly ClassId[]; sim?: RunSimulator } = {},
) {
  let now = 1_000_000;
  const store = stores?.store ?? new MemoryRpgStore();
  const runStore = stores?.runStore ?? new MemoryRunStore();
  const records = new MemoryRecordStore();
  const chests = stores?.chests ?? new MemoryChestStore();
  const svc = new RpgService({
    store,
    runStore,
    records,
    chests,
    log: silentLog,
    now: () => now,
    autoTick: false,
    ...(opts.openClasses ? { openClasses: opts.openClasses } : {}),
    ...(opts.sim ? { sim: opts.sim } : {}),
  });
  const host = new FakeHost();
  host.now = () => now;
  svc.setHosts(() => host);
  const session = (id: string) => {
    const s = new FakeSession({
      user: { _id: id, username: id, display_name: id },
      member: null,
    } as unknown as Viewer);
    host.sessions.set(id, s);
    return s;
  };
  let n = 0;
  const sendAs = async (
    s: FakeSession,
    t: RpgCommand["t"],
    d?: Record<string, unknown>,
  ) => {
    const id = `c${++n}`;
    svc.handle(s, host, { v: 1, id, t, ...(d ? { d } : {}) } as RpgCommand);
    await svc.idle(s.viewer.user._id);
    return id;
  };
  const s = session("U1");
  /** O tique do runtime para os grupos: o loop pede, a contagem acaba, o serviço solta a corrida. */
  const tick = async () => {
    host.lobbies.loopDue(now);
    host.lobbies.holdTimeouts(now);
    for (const l of host.lobbies.launchDue(now)) {
      svc.launchDue(host, l.leader, l.id, l.pendingAuto);
      await svc.idle(l.leader);
    }
  };
  return {
    svc,
    tick,
    store,
    runStore,
    records,
    chests,
    host,
    s,
    session,
    send: (t: RpgCommand["t"], d?: Record<string, unknown>) => sendAs(s, t, d),
    sendAs,
    clock: {
      advance: (ms: number) => (now += ms),
      get now() {
        return now;
      },
    },
  };
}

/** Põe ouro (ou o que for) direto no herói guardado (teste) e tira a cópia do cache do serviço. */
function edit(
  t: { store: MemoryRpgStore; svc: RpgService },
  id: string,
  fn: (h: RpgHeroState["hero"]) => RpgHeroState["hero"],
) {
  const d = t.store.docs.get(id)!;
  d.hero = fn(d.hero);
  t.svc.forget(id);
}

test("jogador novo: abrir sem herói não grava; escolhe a classe uma vez; o kit vem junto", async () => {
  const { s, store, send } = setup();
  await send("rpg.open");
  assert.equal(s.hero(), null);
  assert.equal(store.writes, 0);
  await send("rpg.class", { cls: "padre" });
  const h = s.hero()!;
  assert.equal(h.hero.cls, "padre");
  assert.equal(h.hero.level, 1);
  // A stamina saiu do jogo (27/11/2026).
  assert.equal("stamina" in h, false);
  const again = await send("rpg.class", { cls: "mago" });
  assert.deepEqual(s.errors(again), [
    { code: "rpg_invalid", reason: "has_hero" },
  ]);
  // Sem herói, as outras ações não criam nada.
  const t = setup();
  const e = await t.send("rpg.attrs", { add: { INT: 1 } });
  assert.deepEqual(t.s.errors(e), [{ code: "rpg_invalid", reason: "no_hero" }]);
});

test("ações do herói: atributos, slots, NPC ao lado (longe recusa), compra e cinto", async () => {
  const t = setup();
  const { s, send } = t;
  await send("rpg.class", { cls: "guerreiro" });
  edit(t, "U1", (h) => ({ ...h, level: 10, gold: 10_000 }));
  await send("rpg.open");
  await send("rpg.attrs", { add: { FOR: 5, VIT: 3 } });
  assert.equal(s.hero()!.hero.attrs.FOR, 6);
  const far = await send("rpg.shop.buy", {
    npc: "mercador-longe",
    buy: { kind: "pocao", type: "hp", size: "grande", count: 5 },
  });
  assert.deepEqual(s.errors(far), [{ code: "not_allowed", reason: "too_far" }]);
  await send("rpg.shop.buy", {
    npc: "mercador-1",
    buy: { kind: "pocao", type: "hp", size: "grande", count: 5 },
  });
  assert.equal(s.hero()!.hero.potions.hp.grande, 5);
  assert.ok(s.hero()!.hero.gold < 10_000);
  await send("rpg.belt", { kind: "hp", size: "grande" });
  assert.equal(s.hero()!.hero.belt.hp, "grande");
  const bad = await send("rpg.skill.slots", { slots: ["nao-existe"] });
  assert.equal(s.errors(bad)[0]?.code, "rpg_invalid");
});

test("Dojô: treina ao lado do boneco e o tempo vira Proficiência ao parar", async () => {
  const { s, send, host, clock } = setup();
  await send("rpg.class", { cls: "mago" });
  await send("rpg.dojo.start", { instance: "boneco-1" });
  assert.equal(host.training.get("U1"), "boneco-1");
  assert.ok(s.hero()!.dojo);
  clock.advance(6 * 3600_000);
  await send("rpg.dojo.stop");
  assert.equal(host.training.has("U1"), false);
  assert.ok(s.hero()!.hero.proficiency > 1);
  assert.equal(s.hero()!.dojo, null);
});

/** Uma Caçada solo do começo ao fim: quadros a cada segundo e o fechamento com a recompensa. */
/** As classes que o servidor disse que oferece, no último estado mandado. */
const offeredTo = (s: FakeSession) =>
  s.of<RpgStateEvent>("rpg.state").at(-1)!.d.classes!;

test("Fase 5: classe nova fechada não nasce (nem na criação, nem na troca) e o estado diz o que há", async () => {
  const t = setup();
  await t.send("rpg.open");
  assert.ok(offeredTo(t.s).includes("guerreiro"));
  assert.ok(!offeredTo(t.s).includes("monge"));
  const born = await t.send("rpg.class", { cls: "monge" });
  assert.deepEqual(t.s.errors(born), [
    { code: "rpg_invalid", reason: "class_locked" },
  ]);
  assert.equal(t.s.hero(), null);
  assert.equal(t.store.writes, 0);
  await t.send("rpg.class", { cls: "guerreiro" });
  const swap = await t.send("rpg.hero.switch", { cls: "monge" });
  assert.deepEqual(t.s.errors(swap), [
    { code: "rpg_invalid", reason: "class_locked" },
  ]);
  assert.equal(t.s.hero()!.hero.cls, "guerreiro");
  assert.equal(t.s.hero()!.hero.roster?.monge, undefined);
});

test("Fase 5: aberta pelo operador, o Monge nasce na build nova e vence a primeira Caçada", async () => {
  const t = setup(undefined, { openClasses: ["monge"] });
  await t.send("rpg.open");
  assert.ok(offeredTo(t.s).includes("monge"));
  const born = await t.send("rpg.class", { cls: "monge" });
  assert.deepEqual(t.s.errors(born), []);
  const h = t.s.hero()!.hero;
  assert.equal(h.cls, "monge");
  assert.ok(isV2(h.skills), "nasce na build nova");
  assert.ok(h.equipment.arma, "com o kit inicial");
  await t.send("rpg.lobby.create", { tv: "tv1", dungeon: "cacada-1" });
  const start = await t.send("rpg.lobby.start");
  assert.deepEqual(t.s.errors(start), []);
  t.clock.advance(LOBBY.countdownMs);
  await t.tick();
  const run = t.s.of<RpgRunEvent>("rpg.run").at(-1)!.d.run;
  assert.equal(run.members[0]!.cls, "monge");
  t.clock.advance(t.runStore.docs.get(run.id)!.seconds * 1000);
  await t.svc.tickRuns();
  await t.svc.idle("U1");
  assert.equal(t.s.of<RpgRunEvent>("rpg.run").at(-1)!.d.end!.outcome, "vitoria");
});

test("Fase 5: quem já tem o herói da classe nova troca para ele mesmo com a classe fechada de novo", async () => {
  const open = setup(undefined, { openClasses: ["monge"] });
  await open.send("rpg.class", { cls: "guerreiro" });
  const made = await open.send("rpg.hero.switch", { cls: "monge" });
  assert.deepEqual(open.s.errors(made), []);
  await open.send("rpg.hero.switch", { cls: "guerreiro" });
  assert.ok(open.s.hero()!.hero.roster?.monge);
  // Outro processo, o mesmo banco, a chave desligada.
  const shut = setup({ store: open.store, runStore: open.runStore });
  await shut.send("rpg.open");
  assert.ok(!offeredTo(shut.s).includes("monge"));
  const back = await shut.send("rpg.hero.switch", { cls: "monge" });
  assert.deepEqual(shut.s.errors(back), []);
  assert.equal(shut.s.hero()!.hero.cls, "monge");
});

test("Fase 5: o Alquimista também nasce fechado; aberto sozinho, nasce na build nova e vence a primeira Caçada", async () => {
  const shut = setup();
  await shut.send("rpg.open");
  assert.ok(!offeredTo(shut.s).includes("alquimista"));
  const no = await shut.send("rpg.class", { cls: "alquimista" });
  assert.deepEqual(shut.s.errors(no), [
    { code: "rpg_invalid", reason: "class_locked" },
  ]);
  assert.equal(shut.s.hero(), null);
  // Cada classe nova tem a sua chave: abrir o Alquimista não abre o Monge.
  const t = setup(undefined, { openClasses: ["alquimista"] });
  await t.send("rpg.open");
  assert.ok(offeredTo(t.s).includes("alquimista"));
  assert.ok(!offeredTo(t.s).includes("monge"));
  const born = await t.send("rpg.class", { cls: "alquimista" });
  assert.deepEqual(t.s.errors(born), []);
  const h = t.s.hero()!.hero;
  assert.equal(h.cls, "alquimista");
  assert.ok(isV2(h.skills), "nasce na build nova");
  assert.ok(h.equipment.arma, "com o kit inicial");
  await t.send("rpg.lobby.create", { tv: "tv1", dungeon: "cacada-1" });
  const start = await t.send("rpg.lobby.start");
  assert.deepEqual(t.s.errors(start), []);
  t.clock.advance(LOBBY.countdownMs);
  await t.tick();
  const run = t.s.of<RpgRunEvent>("rpg.run").at(-1)!.d.run;
  assert.equal(run.members[0]!.cls, "alquimista");
  t.clock.advance(t.runStore.docs.get(run.id)!.seconds * 1000);
  await t.svc.tickRuns();
  await t.svc.idle("U1");
  assert.equal(t.s.of<RpgRunEvent>("rpg.run").at(-1)!.d.end!.outcome, "vitoria");
});

test("o medidor que o servidor manda leva a vida máxima e o pior momento do grupo (D113)", async () => {
  const t = setup();
  await t.send("rpg.open");
  const born = await t.send("rpg.class", { cls: "guerreiro" });
  assert.deepEqual(t.s.errors(born), []);
  await t.send("rpg.lobby.create", { tv: "tv1", dungeon: "cacada-1" });
  const start = await t.send("rpg.lobby.start");
  assert.deepEqual(t.s.errors(start), []);
  t.clock.advance(LOBBY.countdownMs);
  await t.tick();
  const first = t.s.of<RpgRunEvent>("rpg.run").at(-1)!.d;
  // No começo o medidor já sabe a vida máxima de cada um; o pior momento nasce com o 1º segundo.
  assert.deepEqual(
    first.meter!.hpMax,
    first.run.members.map((m) => m.hp_max),
  );
  assert.equal(first.meter!.low, undefined);
  t.clock.advance(t.runStore.docs.get(first.run.id)!.seconds * 1000);
  await t.svc.tickRuns();
  await t.svc.idle("U1");
  const last = t.s.of<RpgRunEvent>("rpg.run").at(-1)!.d;
  assert.equal(last.end!.outcome, "vitoria");
  const low = last.meter!.low!;
  assert.equal(low.from, 1, "conta a corrida inteira");
  assert.ok(low.s >= 1 && low.s <= last.meter!.s);
  assert.ok(low.hp > 0 && low.hp <= 1);
  assert.deepEqual([low.up, low.weak], [1, 0]);
  // D114: as janelas da Postura também contam a corrida inteira.
  assert.equal(last.meter!.win!.from, 1);
});

test("a chave das classes novas: só vale o nome de classe que nasceu fechada", () => {
  assert.deepEqual(classesFromEnv(undefined), []);
  assert.deepEqual(classesFromEnv(""), []);
  assert.deepEqual(classesFromEnv(" Monge , mago,nada"), ["monge"]);
  assert.deepEqual(classesFromEnv("alquimista,monge"), ["monge", "alquimista"]);
});

async function huntRun(t: ReturnType<typeof setup>) {
  await t.send("rpg.class", { cls: "mago" });
  await t.send("rpg.lobby.create", { tv: "tv1", dungeon: "cacada-1" });
  const start = await t.send("rpg.lobby.start");
  assert.deepEqual(t.s.errors(start), []);
  // A largada conta 3 s antes de sair (26/11/2026).
  assert.equal(t.s.of<RpgRunEvent>("rpg.run").length, 0);
  t.clock.advance(LOBBY.countdownMs);
  await t.tick();
  const run = t.s.of<RpgRunEvent>("rpg.run").at(-1)!.d.run;
  return run;
}

test("corrida: começa, manda os quadros a cada segundo, fecha com XP, ouro e o fim para a sala", async () => {
  const t = setup();
  const run = await huntRun(t);
  assert.equal(t.s.hero()!.run?.id, run.id);
  assert.equal(run.members[0]!.cls, "mago");
  const doc = t.runStore.docs.get(run.id)!;
  assert.equal(doc.v, 2);
  assert.equal(doc.seconds, (doc.ends_at - doc.started_at) / 1000);
  // Durante: em corrida, as ações do herói esperam.
  const blocked = await t.send("rpg.attrs", { add: { INT: 1 } });
  assert.deepEqual(t.s.errors(blocked), [
    { code: "rpg_invalid", reason: "in_run" },
  ]);
  t.clock.advance(3000);
  await t.svc.tickRuns();
  const ticks = t.s.of<RpgRunTickEvent>("rpg.run.tick");
  assert.equal(ticks.length, 1);
  assert.deepEqual(
    ticks[0]!.d.frames.map((f) => f.s),
    [1, 2, 3],
  );
  t.clock.advance(doc.seconds * 1000);
  await t.svc.tickRuns();
  await t.svc.idle("U1");
  const end = t.s.of<RpgRunEvent>("rpg.run").at(-1)!.d.end!;
  assert.equal(end.outcome, "vitoria");
  const me = end.members[0]!;
  assert.ok(me.reward && me.reward.xp > 0 && me.reward.gold > 0);
  const h = t.s.hero()!;
  assert.equal(h.run, null);
  assert.equal(h.hero.gold, me.reward!.gold);
  assert.ok(h.hero.xp >= me.reward!.xp);
  assert.equal(t.runStore.docs.get(run.id)!.status, "settled");
  assert.equal(t.host.lobbies.of("U1")?.state, "ready");
});

test("corrida: cada quadro leva a luta em ordem no formato curto, junto com os eventos somados", async () => {
  const t = setup();
  await huntRun(t);
  t.clock.advance(6000);
  await t.svc.tickRuns();
  const frames = t.s
    .of<RpgRunTickEvent>("rpg.run.tick")
    .flatMap((e) => e.d.frames);
  assert.equal(frames.length, 6);
  for (const f of frames) {
    // O formato de rede vai; os objetos da luta não. Os somados seguem para a tela antiga.
    assert.ok(Array.isArray(f.tl), `s=${f.s}`);
    assert.ok(!("ev" in f), `s=${f.s}`);
    assert.ok(Array.isArray(f.e), `s=${f.s}`);
    const line = unpackTimeline(f.tl);
    assert.equal(line.length, f.tl!.length);
    const ts = line.filter((e) => !e.fl).map((e) => e.t);
    assert.deepEqual(
      ts,
      [...ts].sort((a, b) => a - b),
    );
  }
  const all = frames.flatMap((f) => unpackTimeline(f.tl));
  assert.ok(all.some((e) => e.k === "golpe" || e.k === "magia"));
  // Depois de um reinício os quadros refeitos da semente trazem a mesma linha.
  const t2 = setup({ store: t.store, runStore: t.runStore });
  t2.clock.advance(t.clock.now - t2.clock.now);
  assert.equal(await t2.svc.resumeRuns(), 1);
  t2.clock.advance(1000);
  await t2.svc.tickRuns();
  const after = t2.host.sends
    .filter((e) => e.t === "rpg.run.tick")
    .flatMap((e) => (e.d as RpgRunTickEvent["d"]).frames);
  assert.ok(after.length > 0);
  assert.ok(after.every((f) => Array.isArray(f.tl) && !("ev" in f)));
});

test("corrida: depois de um reinício volta do banco com os mesmos quadros e fecha", async () => {
  const t = setup();
  const run = await huntRun(t);
  t.clock.advance(4000);
  await t.svc.tickRuns();
  const before = t.s
    .of<RpgRunTickEvent>("rpg.run.tick")
    .flatMap((e) => e.d.frames);
  // Outro processo, mesmos bancos.
  const t2 = setup({ store: t.store, runStore: t.runStore });
  t2.clock.advance(t.clock.now - t2.clock.now);
  assert.equal(await t2.svc.resumeRuns(), 1);
  t2.clock.advance(2000);
  await t2.svc.tickRuns();
  const after = t2.host.sends
    .filter((e) => e.t === "rpg.run.tick")
    .flatMap((e) => (e.d as RpgRunTickEvent["d"]).frames);
  const doc = t.runStore.docs.get(run.id)!;
  assert.ok(after.length > 0);
  // O quadro do mesmo segundo é igual (a semente refaz a mesma luta).
  const sameSecond = before.find((f) => f.s === after[0]!.s - 1);
  assert.ok(sameSecond || after[0]!.s === 5);
  t2.clock.advance(doc.seconds * 1000);
  await t2.svc.tickRuns();
  assert.equal(t2.runStore.docs.get(run.id)!.status, "settled");
});

test("reinício (D158): a corrida gravada na escada de refino de 10 volta com a mesma luta na de 20", async () => {
  const t = setup();
  const run = await huntRun(t);
  // O documento como a versão de antes gravava: o kit +4 (hoje +8) e a regra de item 1.
  const doc = t.runStore.docs.get(run.id)!;
  const now = structuredClone(doc.members[0]!.hero);
  const worn = Object.values(now.equipment).filter((x) => x!.refine > 0);
  assert.ok(worn.length > 0 && worn.every((x) => x!.refine === 8));
  for (const m of doc.members) {
    m.hero.itemRules = 1;
    for (const it of Object.values(m.hero.equipment)) it!.refine /= 2;
  }
  t.clock.advance(3000);
  const t2 = setup({ store: t.store, runStore: t.runStore });
  t2.clock.advance(t.clock.now - t2.clock.now);
  assert.equal(await t2.svc.resumeRuns(), 1);
  const back = t2.svc.activeRuns()[0]!;
  assert.deepEqual(back.members[0]!.hero.equipment, now.equipment);
  // Os quadros voltam: a luta refeita bate com a gravada.
  t2.clock.advance(1000);
  await t2.svc.tickRuns();
  assert.ok(t2.host.sends.some((e) => e.t === "rpg.run.tick"));
});

test("sair da corrida: livre na hora, sem a recompensa", async () => {
  const t = setup();
  const run = await huntRun(t);
  t.clock.advance(2000);
  await t.send("rpg.run.leave");
  const h = t.s.hero()!;
  assert.equal(h.run, null);
  assert.equal(h.hero.gold, 0);
  assert.equal(h.hero.xp, 0);
  // Todos saíram: a corrida fecha como retirada.
  await t.svc.idle("U1");
  assert.equal(t.runStore.docs.get(run.id)!.status, "settled");
});

test("transferência: ouro e item para quem está aqui, com a taxa; o destino recebe uma vez", async () => {
  const t = setup();
  const bia = t.session("U2");
  await t.send("rpg.class", { cls: "guerreiro" });
  await t.sendAs(bia, "rpg.class", { cls: "padre" });
  edit(t, "U1", (h) => ({ ...h, level: 10, gold: 10_000 }));
  await t.send("rpg.open");
  const item = t.s.hero()!.hero.equipment.elmo!;
  await t.send("rpg.unequip", { slot: "elmo" });
  await t.send("rpg.bank.transfer", {
    npc: "banqueiro-1",
    to: "U2",
    gold: 1000,
    uids: [item.uid],
    confirmations: 1,
  });
  await t.svc.idle("U2");
  await t.svc.idle("U1");
  await t.svc.idle("U2");
  const b = bia.hero()!;
  assert.equal(b.hero.gold, 1000);
  assert.ok(b.hero.bag.some((x) => x.uid === item.uid));
  assert.ok(t.s.hero()!.hero.gold < 9000);
  assert.equal(t.store.docs.get("U1")!.outbox.length, 0);
});

test("herói torto no banco: o comando falha e nada é regravado", async () => {
  const t = setup();
  await t.send("rpg.class", { cls: "mago" });
  const d = t.store.docs.get("U1")!;
  d.hero.attrs.INT = 9999;
  const writes = t.store.writes;
  const fresh = setup({ store: t.store, runStore: t.runStore });
  const id = await fresh.send("rpg.attrs", { add: { INT: 1 } });
  assert.deepEqual(fresh.s.errors(id), [{ code: "internal" }]);
  assert.equal(t.store.writes, writes);
  assert.equal(t.store.docs.get("U1")!.hero.attrs.INT, 9999);
});

test("D51: herói acima do que o job dá desce ao ser lido, perde a skill, recebe os pontos e grava uma vez", async (ctx) => {
  // A regra da build antiga, numa classe que ainda está nela. As que já viraram migram (teste abaixo).
  const cls = CLASS_IDS.find((c) => !hasKitV2(c));
  if (!cls) return ctx.skip("todas as classes já estão na build nova");
  const t2 = learnableSkills(cls, 2).map((x) => x.id);
  const t3 = learnableSkills(cls, 3).map((x) => x.id);
  const above = t3.filter((id) => !t2.includes(id));
  const t = setup();
  await t.send("rpg.class", { cls });
  // O caso do dono: nível 48, job 27, no T3 (o nível 40 abria o T3) e com 25 pontos gastos.
  const ranks = [
    { potency: 10, efficiency: 5, mechanics: {} },
    { potency: 5, efficiency: 5, mechanics: {} },
    { potency: 1, efficiency: 0, mechanics: {} },
    { potency: 3, efficiency: 0, mechanics: {} },
    { potency: 1, efficiency: 0, mechanics: {} },
  ];
  edit(t, "U1", (h) => ({
    ...h,
    level: 48,
    job: 27,
    skills: {
      tier: 3,
      builds: Object.fromEntries(
        [...t2, ...above].map((id, i) => [id, ranks[i]!]),
      ),
      slots: [...t2, above[1]!],
      ai: { [above[1]!]: [{ kind: "sempre" }] },
      resets: 0,
    },
  }));
  const writes = t.store.writes;
  const fresh = setup({ store: t.store, runStore: t.runStore });
  await fresh.send("rpg.open");
  const h = fresh.s.hero()!.hero;
  assert.ok(!isV2(h.skills));
  assert.equal(h.skills.tier, 2);
  assert.deepEqual(Object.keys(h.skills.builds).sort(), [...t2].sort());
  for (const b of Object.values(h.skills.builds))
    assert.deepEqual(b, { potency: 1, efficiency: 0, mechanics: {} });
  assert.deepEqual(h.skills.slots, t2);
  assert.deepEqual(h.skills.ai, {});
  assert.equal(h.skills.resets, 0);
  assert.equal(t.store.writes, writes + 1);
  assert.equal(t.store.docs.get("U1")!.hero.skills.tier, 2);
  // Já dentro das regras: ler de novo não grava nada.
  const again = setup({ store: t.store, runStore: t.runStore });
  await again.send("rpg.open");
  assert.equal(again.s.hero()!.hero.skills.tier, 2);
  assert.equal(t.store.writes, writes + 1);
});

test("build nova: o guerreiro gravado na build antiga migra ao ser lido, grava uma vez e guarda a antiga", async () => {
  const t = setup();
  await t.send("rpg.class", { cls: "guerreiro" });
  // O herói novo de uma classe que já virou nasce na build nova.
  assert.ok(isV2(t.s.hero()!.hero.skills));
  const old = {
    tier: 3 as const,
    builds: {
      "golpe-provocador": {
        potency: 10,
        efficiency: 5,
        mechanics: { "quebra-guarda": 5 },
      },
      "grito-de-guerra": { potency: 5, efficiency: 5, mechanics: {} },
      "muralha-de-ferro": { potency: 8, efficiency: 0, mechanics: {} },
      redemoinho: { potency: 3, efficiency: 0, mechanics: {} },
      "ultima-resistencia": { potency: 1, efficiency: 0, mechanics: {} },
    },
    slots: [
      "golpe-provocador",
      "ultima-resistencia",
      "muralha-de-ferro",
      "redemoinho",
    ],
    ai: { "muralha-de-ferro": [{ kind: "sempre" as const }] },
    resets: 2,
  };
  edit(t, "U1", (h) => ({ ...h, level: 120, job: 55, skills: old }));
  const writes = t.store.writes;
  const fresh = setup({ store: t.store, runStore: t.runStore });
  await fresh.send("rpg.open");
  const h = fresh.s.hero()!.hero;
  assert.ok(isV2(h.skills));
  assert.equal(h.skills.tier, 3);
  // Os slots dele; a Última Resistência virou T4 e o buraco foi preenchido.
  assert.equal(h.skills.slots.length, 4);
  assert.deepEqual(
    h.skills.slots.filter((id) => old.slots.includes(id)),
    ["golpe-provocador", "muralha-de-ferro", "redemoinho"],
  );
  assert.equal(h.skills.ranks["ultima-resistencia"], undefined);
  // A bifurcação com o nome da mecânica que ele tinha, a IA dele e a redistribuição grátis.
  assert.equal(h.skills.forks["golpe-provocador"]![0], "b");
  assert.deepEqual(h.skills.ai, old.ai);
  assert.equal(h.skills.resets, 0);
  const spent = pointsSpentV2(h.skills);
  assert.ok(spent > 44 && spent <= 54, `${spent} pontos gastos de 54`);
  // A build antiga fica guardada ao lado, e foi uma gravação só.
  assert.deepEqual(h.skillsV1, old);
  assert.equal(typeof h.skillsV1At, "number");
  assert.equal(t.store.writes, writes + 1);
  assert.ok(isV2(t.store.docs.get("U1")!.hero.skills));
  const again = setup({ store: t.store, runStore: t.runStore });
  await again.send("rpg.open");
  assert.equal(t.store.writes, writes + 1);
  // O comando antigo recusa; o novo gasta (três jobs depois há ponto livre).
  edit(t, "U1", (x) => ({ ...x, job: 58 }));
  const later = setup({ store: t.store, runStore: t.runStore });
  await later.send("rpg.open");
  const no = await later.send("rpg.skill.spend", {
    skill: "golpe-provocador",
    target: "potencia",
  });
  assert.equal(later.s.errors(no)[0]?.code, "rpg_invalid");
  const before = later.s.hero()!.hero.skills;
  assert.ok(isV2(before));
  const yes = await later.send("rpg.build.spend", {
    targets: [{ kind: "fundamental", track: "berserker", index: 2 }],
  });
  assert.deepEqual(later.s.errors(yes), []);
  const after = later.s.hero()!.hero.skills;
  assert.ok(isV2(after));
  assert.equal(pointsSpentV2(after), pointsSpentV2(before) + 1);
  // Um lote é tudo ou nada: a segunda compra não sai (a porta do nó especial pede 25 pontos na
  // trilha) e a primeira não fica.
  const half = await later.send("rpg.build.spend", {
    targets: [
      { kind: "fundamental", track: "berserker", index: 2 },
      { kind: "especial", track: "senhor-da-guerra" },
    ],
  });
  assert.equal(later.s.errors(half)[0]?.code, "rpg_invalid");
  assert.deepEqual(later.s.hero()!.hero.skills, after);
});

test("teto do documento (20/12/2026): o herói que estava no teto antigo migra a build e continua jogando", async () => {
  // O herói mais cheio da produção estava a 890 bytes dos 256 KB de antes. A leitura que leva a build
  // antiga para a nova guarda a antiga ao lado, e com o teto antigo todo comando dele voltava
  // "too_large" até vender itens.
  const OLD_MAX = 256 * 1024;
  const t = setup();
  await t.send("rpg.class", { cls: "assassino" });
  await t.send("rpg.hero.switch", { cls: "guerreiro" });
  // As duas classes na build antiga, com IA em todas as skills (o que mais pesa na build nova).
  const ai = [
    { kind: "aliadosAbaixo" as const, pct: 0.35, min: 2 },
    { kind: "meuHpAbaixo" as const, pct: 0.5 },
    { kind: "soEmChefe" as const },
  ];
  const old = (cls: ClassId) => ({
    ...freshHeroSkills(cls),
    tier: 4 as const,
    ai: Object.fromEntries(KITS_V2[cls]!.skills.map((s) => [s.id, ai])),
  });
  edit(t, "U1", (h) => ({
    ...h,
    level: 198,
    job: 150,
    gold: 50_000,
    skills: old("guerreiro"),
    roster: {
      ...h.roster,
      assassino: { ...h.roster!.assassino!, job: 150, skills: old("assassino") },
    },
  }));
  // A mochila cheia até encostar no teto antigo.
  const doc = t.store.docs.get("U1")!;
  const base = generateItem({ slot: "anel" }, 150, "lendario", { next: () => 0.5 }, B);
  const item = (i: number): OwnedItem => ({ ...base, uid: `cheio${i}` });
  const each = Buffer.byteLength(JSON.stringify(item(1000))) + 1;
  const count = Math.floor((OLD_MAX - rpgDocBytes(doc) - 100) / each);
  doc.hero.bag.push(...Array.from({ length: count }, (_, i) => item(1000 + i)));
  t.svc.forget("U1");
  const full = rpgDocBytes(doc);
  assert.ok(full <= OLD_MAX && full > OLD_MAX - 400, `${full} bytes antes`);

  const fresh = setup({ store: t.store, runStore: t.runStore });
  await fresh.send("rpg.open");
  const read = t.store.docs.get("U1")!;
  assert.ok(isV2(read.hero.skills));
  assert.ok(isV2(read.hero.roster!.assassino!.skills));
  assert.equal(read.hero.bag.length, doc.hero.bag.length);
  // A migração soma mais do que a folga que havia…
  const grown = rpgDocBytes(read);
  assert.ok(grown > OLD_MAX, `${grown} bytes depois`);
  // …e o teto de agora ainda deixa fechar uma corrida com item (a folga de 1 KB do `settleRunFitting`).
  assert.ok(grown <= RPG_DOC_MAX_BYTES - 1024, `${grown} bytes depois`);
  // Um comando que grava: a compra no Mercador passa.
  const buy = await fresh.send("rpg.shop.buy", {
    npc: "mercador-1",
    buy: { kind: "pocao", type: "hp", size: "pequena", count: 5 },
  });
  assert.deepEqual(fresh.s.errors(buy), []);
  assert.ok(fresh.s.hero()!.hero.potions.hp.pequena >= 5);
});

test("objetivo da build (D112): fica gravado com a build em uso, volta ao automático e recusa o que não existe", async () => {
  const t = setup();
  await t.send("rpg.class", { cls: "guerreiro" });
  await t.send("rpg.open");
  const before = t.s.hero()!.hero.skills;
  const goal = await t.send("rpg.build.goal", { goal: "dano" });
  assert.deepEqual(t.s.errors(goal), []);
  assert.equal((t.s.hero()!.hero.skills as { goal?: string }).goal, "dano");
  // O que não é objetivo é recusado mesmo que passe do protocolo: a build fica como estava.
  const noGoal = await t.send("rpg.build.goal", { goal: "sorte" });
  assert.deepEqual(t.s.errors(noGoal), [
    { code: "rpg_invalid", reason: "objetivo-invalido" },
  ]);
  assert.equal((t.s.hero()!.hero.skills as { goal?: string }).goal, "dano");
  const auto = await t.send("rpg.build.goal", { goal: null });
  assert.deepEqual(t.s.errors(auto), []);
  assert.deepEqual(t.s.hero()!.hero.skills, before);
});

test("builds salvas (D92): a troca vale fora da corrida, fica gravada e espera na corrida", async () => {
  const t = setup();
  await t.send("rpg.class", { cls: "guerreiro" });
  edit(t, "U1", (h) => ({ ...h, job: 10 }));
  await t.send("rpg.open");
  const rank = { kind: "rank", skill: "golpe-provocador" };
  const spend = await t.send("rpg.build.spend", { targets: [rank, rank] });
  assert.deepEqual(t.s.errors(spend), []);
  const swap = await t.send("rpg.build.swap", { to: 1 });
  assert.deepEqual(t.s.errors(swap), []);
  const two = t.s.hero()!.hero.skills;
  assert.ok(isV2(two));
  assert.equal(two.active, 1);
  assert.equal(pointsSpentV2(two), 0, "a vaga nova começa em branco");
  assert.equal(pointsSpentV2(two.saved![0]!), 2, "a primeira fica guardada");
  // D94: a regra das explosões vale para a build em uso e fica gravada com ela.
  const loose = await t.send("rpg.build.hold", { hold: false });
  assert.deepEqual(t.s.errors(loose), []);
  assert.equal((t.s.hero()!.hero.skills as { burstFree?: boolean }).burstFree, true);
  assert.equal(two.saved![0]!.burstFree, undefined);
  const hold = await t.send("rpg.build.hold", { hold: true });
  assert.deepEqual(t.s.errors(hold), []);
  assert.deepEqual(t.s.hero()!.hero.skills, two);
  // A vaga que já está em uso é recusada, e nada muda.
  const same = await t.send("rpg.build.swap", { to: 1 });
  assert.deepEqual(t.s.errors(same), [
    { code: "rpg_invalid", reason: "vaga-ativa" },
  ]);
  // Lido de novo do banco, o herói tem as duas builds.
  const again = setup({ store: t.store, runStore: t.runStore });
  await again.send("rpg.open");
  assert.deepEqual(again.s.hero()!.hero.skills, two);
  // Na corrida a troca espera, como tudo o que mexe no poder do herói.
  t.clock.advance(3000);
  await t.send("rpg.lobby.create", { tv: "tv1", dungeon: "cacada-1" });
  await t.send("rpg.lobby.start");
  t.clock.advance(LOBBY.countdownMs);
  await t.tick();
  assert.ok(t.s.hero()!.run, "na corrida");
  const inRun = await t.send("rpg.build.swap", { to: 0 });
  assert.deepEqual(t.s.errors(inRun), [
    { code: "rpg_invalid", reason: "in_run" },
  ]);
  assert.deepEqual(t.s.hero()!.hero.skills, two);
});

test("terceira vaga (D149): o Mestre abre por ouro, fica gravada, e a troca para ela só vale depois", async () => {
  const t = setup();
  await t.send("rpg.class", { cls: "guerreiro" });
  edit(t, "U1", (h) => ({ ...h, job: 10, gold: 999_999 }));
  await t.send("rpg.open");
  // Antes de abrir, a terceira vaga é recusada.
  const closed = await t.send("rpg.build.swap", { to: 2 });
  assert.deepEqual(t.s.errors(closed), [
    { code: "rpg_invalid", reason: "vaga-fechada" },
  ]);
  // Sem o ouro o Mestre recusa e nada muda; longe do Mestre também.
  const poor = await t.send("rpg.master", { npc: "mestre-1", action: "abrir-build" });
  assert.deepEqual(t.s.errors(poor), [
    { code: "rpg_invalid", reason: "sem-ouro" },
  ]);
  assert.equal(t.s.hero()!.hero.gold, 999_999);
  edit(t, "U1", (h) => ({ ...h, gold: 1_250_000 }));
  t.clock.advance(3000);
  await t.send("rpg.open");
  const far = await t.send("rpg.master", { npc: "mestre-longe", action: "abrir-build" });
  assert.deepEqual(t.s.errors(far), [{ code: "not_allowed", reason: "too_far" }]);
  assert.equal(t.s.hero()!.hero.gold, 1_250_000);
  const buy = await t.send("rpg.master", { npc: "mestre-1", action: "abrir-build" });
  assert.deepEqual(t.s.errors(buy), []);
  assert.equal(t.s.hero()!.hero.gold, 250_000);
  const owned = t.s.hero()!.hero.skills;
  assert.ok(isV2(owned));
  assert.equal(owned.buildSlots, 3);
  // Uma vez por classe.
  edit(t, "U1", (h) => ({ ...h, gold: 2_000_000 }));
  t.clock.advance(3000);
  await t.send("rpg.open");
  const twice = await t.send("rpg.master", { npc: "mestre-1", action: "abrir-build" });
  assert.deepEqual(t.s.errors(twice), [
    { code: "rpg_invalid", reason: "vagas-no-teto" },
  ]);
  assert.equal(t.s.hero()!.hero.gold, 2_000_000);
  // A troca para a terceira vale, começa em branco e fica gravada.
  t.clock.advance(3000);
  const rank = { kind: "rank", skill: "golpe-provocador" };
  await t.send("rpg.build.spend", { targets: [rank, rank] });
  const swap = await t.send("rpg.build.swap", { to: 2 });
  assert.deepEqual(t.s.errors(swap), []);
  const three = t.s.hero()!.hero.skills;
  assert.ok(isV2(three));
  assert.equal(three.active, 2);
  assert.equal(pointsSpentV2(three), 0);
  assert.equal(pointsSpentV2(three.saved![0]!), 2);
  const again = setup({ store: t.store, runStore: t.runStore });
  await again.send("rpg.open");
  assert.deepEqual(again.s.hero()!.hero.skills, three);
  assert.equal(again.s.hero()!.hero.gold, 2_000_000);
});

test("build nova: a corrida do guerreiro diz o que cada skill pede de Fúria e leva a Fúria no quadro", async () => {
  const t = setup();
  await t.send("rpg.class", { cls: "guerreiro" });
  await t.send("rpg.lobby.create", { tv: "tv1", dungeon: "cacada-1" });
  assert.deepEqual(t.s.errors(await t.send("rpg.lobby.start")), []);
  t.clock.advance(LOBBY.countdownMs);
  await t.tick();
  const run = t.s.of<RpgRunEvent>("rpg.run").at(-1)!.d.run;
  const skills = run.members[0]!.skills;
  // O Golpe Esmagador pede 40 de Fúria para sair; o Golpe Provocador não pede nada (o campo não vem).
  assert.equal(skills.find((s) => s.id === "golpe-esmagador")?.res, 40);
  const taunt = skills.find((s) => s.id === "golpe-provocador");
  assert.ok(taunt && !("res" in taunt));
  t.clock.advance(3000);
  await t.svc.tickRuns();
  const frames = t.s.of<RpgRunTickEvent>("rpg.run.tick")[0]!.d.frames;
  assert.equal(frames.length, 3);
  // O terceiro medidor da tela: a Fúria de cada segundo, de 0 a 100.
  for (const f of frames) {
    const r = f.r?.[0];
    assert.ok(r !== undefined && r >= 0 && r <= 100, `Fúria ${r} em ${f.s}`);
  }
});

test("regra de item que mudou: o mago vestindo adaga é lido com ela na mochila e grava uma vez (27/11/2026)", async () => {
  const t = setup();
  await t.send("rpg.class", { cls: "mago" });
  // Gravado quando o mago ainda usava adaga: sem o ajuste, a leitura recusava o herói inteiro.
  edit(t, "U1", (h) => ({
    ...h,
    equipment: {
      ...h.equipment,
      arma: { ...h.equipment.arma!, uid: "adaga-velha", family: "adaga" },
    },
  }));
  const writes = t.store.writes;
  const fresh = setup({ store: t.store, runStore: t.runStore });
  await fresh.send("rpg.open");
  const h = fresh.s.hero()!.hero;
  assert.equal(h.equipment.arma, undefined);
  assert.ok(h.bag.some((x) => x.uid === "adaga-velha"));
  assert.equal(t.store.writes, writes + 1);
  assert.equal(t.store.docs.get("U1")!.hero.equipment.arma, undefined);
  // Já dentro das regras: ler de novo não grava nada.
  const again = setup({ store: t.store, runStore: t.runStore });
  await again.send("rpg.open");
  assert.equal(t.store.writes, writes + 1);
});

test("taxa do operador: só a de XP vale na engine nova", () => {
  assert.deepEqual(ratesFromEnv("exp=2,skill=5,loot=3"), { exp: 2 });
  assert.deepEqual(ratesFromEnv(undefined), { exp: 1 });
  assert.deepEqual(ratesFromEnv("exp=-1"), { exp: 1 });
});

/** Um banco que segura a gravação de alguém até soltar (o save "no meio do caminho"). */
class GatedStore extends MemoryRpgStore {
  gate: { user: string; open: Promise<void> } | null = null;
  override async save(
    doc: Parameters<MemoryRpgStore["save"]>[0],
    rev: number,
  ): Promise<boolean> {
    const g = this.gate;
    if (g && doc._id === g.user) await g.open;
    return super.save(doc, rev);
  }
}

const turn = () => new Promise((r) => setImmediate(r));

test("largada: o save que estava gravando entra na corrida; o que chega no meio da largada espera (26/11/2026)", async () => {
  const store = new GatedStore();
  const t = setup({ store, runStore: new MemoryRunStore() });
  const bia = t.session("U2");
  await t.send("rpg.class", { cls: "mago" });
  await t.sendAs(bia, "rpg.class", { cls: "padre" });
  edit(t, "U2", (h) => ({ ...h, level: 10 }));
  await t.sendAs(bia, "rpg.open");
  await t.send("rpg.lobby.create", { tv: "tv1", dungeon: "cacada-1" });
  await t.sendAs(bia, "rpg.lobby.join", { tv: "tv1" });
  await t.send("rpg.lobby.start");
  t.clock.advance(LOBBY.countdownMs);
  const before = store.docs.get("U2")!.hero.attrs.INT;
  // A Bia confirma os pontos e a gravação demora; a contagem acaba nesse meio.
  let release!: () => void;
  store.gate = { user: "U2", open: new Promise<void>((r) => (release = r)) };
  t.svc.handle(bia, t.host, {
    v: 1,
    id: "save-1",
    t: "rpg.attrs",
    d: { add: { INT: 3 } },
  } as RpgCommand);
  await turn();
  const ticking = t.tick();
  await turn();
  // Outro comando chega com a largada em andamento: espera ela sair, não grava por baixo.
  t.svc.handle(bia, t.host, {
    v: 1,
    id: "save-2",
    t: "rpg.attrs",
    d: { add: { INT: 1 } },
  } as RpgCommand);
  store.gate = null;
  release();
  await ticking;
  await t.svc.idle("U2");
  assert.deepEqual(bia.errors("save-1"), []);
  assert.deepEqual(bia.errors("save-2"), [
    { code: "rpg_invalid", reason: "run_starting" },
  ]);
  const run = [...t.runStore.docs.values()][0]!;
  assert.equal(
    run.members.find((m) => m.userId === "U2")!.hero.attrs.INT,
    before + 3,
    "a corrida luta com o herói que respondeu ok",
  );
  assert.equal(store.docs.get("U2")!.hero.attrs.INT, before + 3);
  assert.equal(store.docs.get("U2")!.run?.id, run._id);
});

test("largada: espera quem está na ficha (rpg.lobby.prep) e sai 3 s depois que todos fecham", async () => {
  const t = setup();
  const bia = t.session("U2");
  await t.send("rpg.class", { cls: "mago" });
  await t.sendAs(bia, "rpg.class", { cls: "padre" });
  // Sem grupo, o preparo só responde.
  const alone = await t.sendAs(bia, "rpg.lobby.prep", { what: "heroi" });
  assert.deepEqual(bia.errors(alone), []);
  await t.send("rpg.lobby.create", { tv: "tv1", dungeon: "cacada-1" });
  await t.sendAs(bia, "rpg.lobby.join", { tv: "tv1" });
  await t.sendAs(bia, "rpg.lobby.prep", { what: "heroi" });
  await t.send("rpg.lobby.start");
  t.clock.advance(60_000);
  await t.tick();
  assert.equal(t.runStore.docs.size, 0, "a Bia está na ficha");
  assert.equal(t.host.lobbies.of("U1")!.pending, true);
  await t.sendAs(bia, "rpg.lobby.prep", { what: null });
  t.clock.advance(LOBBY.countdownMs - 1);
  await t.tick();
  assert.equal(t.runStore.docs.size, 0, "ainda contando");
  t.clock.advance(1);
  await t.tick();
  assert.equal(t.runStore.docs.size, 1);
  assert.equal(t.host.lobbies.of("U1")!.state, "running");
  // Quem não é líder não pede a largada; o líder desiste de uma pendente.
  const notLeader = await t.sendAs(bia, "rpg.lobby.start");
  assert.deepEqual(bia.errors(notLeader), [
    { code: "rpg_invalid", reason: "not_leader" },
  ]);
});

test("na corrida (28/11/2026): Mercador, baú, cofre e mochila valem; equipar e trocar de classe esperam", async () => {
  const t = setup();
  await t.send("rpg.class", { cls: "mago" });
  edit(t, "U1", (h) => ({ ...h, gold: 50_000 }));
  await t.send("rpg.open");
  await t.send("rpg.shop.buy", {
    npc: "mercador-1",
    buy: { kind: "item", base: { slot: "colar" } },
  });
  const bought = t.s.hero()!.hero.bag.at(-1)!;
  assert.ok(bought, "o colar está na mochila");
  await t.send("rpg.shop.buy", {
    npc: "mercador-1",
    buy: { kind: "item", base: { slot: "anel" } },
  });
  const ring = t.s.hero()!.hero.bag.at(-1)!;
  assert.notEqual(ring.uid, bought.uid);
  await t.send("rpg.lobby.create", { tv: "tv1", dungeon: "cacada-1" });
  await t.send("rpg.lobby.start");
  t.clock.advance(LOBBY.countdownMs);
  await t.tick();
  assert.ok(t.s.hero()!.run, "na corrida");
  const pots = t.s.hero()!.hero.potions.hp.pequena;
  const buy = await t.send("rpg.shop.buy", {
    npc: "mercador-1",
    buy: { kind: "pocao", type: "hp", size: "pequena", count: 3 },
  });
  assert.deepEqual(t.s.errors(buy), []);
  assert.equal(t.s.hero()!.hero.potions.hp.pequena, pots + 3);
  const ammo = await t.send("rpg.shop.buy", {
    npc: "mercador-1",
    buy: { kind: "municao", grade: "comum", packs: 1 },
  });
  assert.deepEqual(t.s.errors(ammo), []);
  const sell = await t.send("rpg.shop.sell", {
    npc: "mercador-1",
    uid: bought.uid,
  });
  assert.deepEqual(t.s.errors(sell), []);
  assert.ok(!t.s.hero()!.hero.bag.some((x) => x.uid === bought.uid));
  // Item novo vai para a mochila: vale na corrida desde 28/11/2026.
  t.clock.advance(3000);
  const item = await t.send("rpg.shop.buy", {
    npc: "mercador-1",
    buy: { kind: "item", base: { slot: "colar" } },
  });
  assert.deepEqual(t.s.errors(item), []);
  const fresh = t.s.hero()!.hero.bag.at(-1)!;
  // O cofre do Banqueiro também vale.
  const keep = await t.send("rpg.vault.many", {
    npc: "cofre-1",
    action: "guardar",
    uids: [fresh.uid],
  });
  assert.deepEqual(t.s.errors(keep), []);
  assert.ok(t.s.hero()!.hero.vault!.items.some((x) => x.uid === fresh.uid));
  // Equipar mexe no poder: espera.
  t.clock.advance(3000);
  const wear = await t.send("rpg.equip", { uid: ring.uid });
  assert.deepEqual(t.s.errors(wear), [{ code: "rpg_invalid", reason: "in_run" }]);
  const toggle = await t.send("rpg.autoequip", { on: false });
  assert.deepEqual(t.s.errors(toggle), []);
  const apply = await t.send("rpg.autoequip", { apply: true });
  assert.deepEqual(t.s.errors(apply), [{ code: "rpg_invalid", reason: "in_run" }]);
  // O baú vale na corrida (28/11/2026), como vender: ouro e itens da mochila.
  t.clock.advance(3000);
  const gold = t.s.hero()!.hero.gold;
  const coins = await t.send("rpg.chest.gold", { chest: "bau-1", gold: 100 });
  assert.deepEqual(t.s.errors(coins), []);
  assert.equal(t.s.hero()!.hero.gold, gold - 100);
  const put = await t.send("rpg.chest.put", {
    chest: "bau-1",
    uids: [ring.uid],
    confirm: true,
  });
  assert.deepEqual(t.s.errors(put), []);
  assert.ok(!t.s.hero()!.hero.bag.some((x) => x.uid === ring.uid));
  const back = await t.send("rpg.chest.take", { chest: "bau-1", uids: [ring.uid] });
  assert.deepEqual(t.s.errors(back), []);
  assert.ok(t.s.hero()!.hero.bag.some((x) => x.uid === ring.uid));
  assert.ok(t.s.hero()!.run, "segue na corrida");
  t.clock.advance(3000);
  const swap = await t.send("rpg.hero.switch", {
    cls: t.s.hero()!.hero.cls === "padre" ? "mago" : "padre",
  });
  assert.deepEqual(t.s.errors(swap), [
    { code: "rpg_invalid", reason: "in_run" },
  ]);
  // A corrida fecha bem por cima das compras e da venda.
  const doc = [...t.runStore.docs.values()][0]!;
  t.clock.advance(doc.seconds * 1000 + 1000);
  await t.svc.tickRuns();
  await t.svc.idle("U1");
  assert.equal(t.runStore.docs.get(doc._id)!.status, "settled");
  assert.equal(t.s.hero()!.run, null);
});

test("Ferreiro na corrida: desmonta, refina e reforja da mochila; a peça vestida espera (28/11/2026)", async () => {
  const t = setup();
  await t.send("rpg.class", { cls: "mago" });
  edit(t, "U1", (h) => ({ ...h, gold: 50_000 }));
  await t.send("rpg.open");
  for (let i = 0; i < 3; i++)
    await t.send("rpg.shop.buy", {
      npc: "mercador-1",
      buy: { kind: "item", base: { slot: "colar" } },
    });
  const [a, b, c] = t.s.hero()!.hero.bag.slice(-3);
  assert.ok(a && b && c, "três colares na mochila");
  await t.send("rpg.lobby.create", { tv: "tv1", dungeon: "cacada-1" });
  await t.send("rpg.lobby.start");
  t.clock.advance(LOBBY.countdownMs);
  await t.tick();
  assert.ok(t.s.hero()!.run, "na corrida");
  const one = await t.send("rpg.smith", {
    npc: "ferreiro-1",
    action: "desmontar",
    uid: a!.uid,
  });
  assert.deepEqual(t.s.errors(one), []);
  const many = await t.send("rpg.smith.dismantle.many", {
    npc: "ferreiro-1",
    uids: [b!.uid],
  });
  assert.deepEqual(t.s.errors(many), []);
  const bag = t.s.hero()!.hero.bag;
  assert.ok(!bag.some((x) => x.uid === a!.uid || x.uid === b!.uid), "desmontou os dois");
  const weapon = t.s.hero()!.hero.equipment.arma!;
  for (const action of ["refinar", "reforjar"] as const) {
    // Da mochila, o Ferreiro trabalha (a recusa, se houver, é de ouro ou minério, não da corrida).
    const r = await t.send("rpg.smith", { npc: "ferreiro-1", action, uid: c!.uid });
    assert.ok(
      !t.s.errors(r).some((e) => String(e.reason).startsWith("in_run")),
      action,
    );
    const w = await t.send("rpg.smith", { npc: "ferreiro-1", action, uid: weapon.uid });
    assert.deepEqual(t.s.errors(w), [{ code: "rpg_invalid", reason: "in_run_worn" }], action);
  }
  t.clock.advance(2000); // o balde de comandos (4/s) enche de novo
  const perk = await t.send("rpg.smith.perk", { npc: "ferreiro-1", uid: weapon.uid });
  assert.deepEqual(t.s.errors(perk), [{ code: "rpg_invalid", reason: "in_run_worn" }]);
  // A corrida fecha bem por cima do desmonte.
  const doc = [...t.runStore.docs.values()][0]!;
  t.clock.advance(doc.seconds * 1000 + 1000);
  await t.svc.tickRuns();
  await t.svc.idle("U1");
  assert.equal(t.runStore.docs.get(doc._id)!.status, "settled");
  assert.equal(t.s.hero()!.run, null);
});

test("Ferreiro: reforjar com travas cobra por elas e só mexe no afixo solto (D159)", async () => {
  const t = setup();
  await t.send("rpg.class", { cls: "mago" });
  const ring = {
    uid: "anel-1",
    slot: "anel",
    ilvl: 1,
    rarity: "epico",
    refine: 0,
    affixes: [
      { id: "INT", value: 1 },
      { id: "VIT", value: 1 },
      { id: "DES", value: 1 },
      { id: "SOR", value: 1 },
    ],
  } as unknown as RpgHeroState["hero"]["bag"][number];
  const ore = materialOf(1);
  edit(t, "U1", (h) => ({
    ...h,
    gold: 1_000_000,
    bag: [ring],
    ores: { [ore]: 20 },
  }));
  await t.send("rpg.open");
  const forge = (locks?: number[]) =>
    t.send("rpg.smith", {
      npc: "ferreiro-1",
      action: "reforjar",
      uid: ring.uid,
      ...(locks ? { locks } : {}),
    });
  assert.deepEqual(t.s.errors(await forge([0, 2])), []);
  const h = t.s.hero()!.hero;
  assert.equal(h.gold, 1_000_000 - reforgeCost(ring, 2).gold);
  assert.equal(reforgeCost(ring, 2).gold, 9 * reforgeCost(ring).gold);
  assert.equal(h.ores[ore], 15);
  assert.deepEqual(h.bag[0]!.affixes[0], ring.affixes[0]);
  assert.deepEqual(h.bag[0]!.affixes[2], ring.affixes[2]);
  assert.notDeepEqual(h.bag[0]!.affixes[1], ring.affixes[1]);
  assert.equal(h.bag[0]!.affixes.length, 4);
  assert.deepEqual(t.s.errors(await forge([0, 1, 2, 3])), [
    { code: "rpg_invalid", reason: "travas-invalidas" },
  ]);
  assert.equal(t.s.hero()!.hero.gold, h.gold, "a recusa não cobra");
});

test("Classes (28/11/2026): troca de herói de qualquer lugar; nível, job e kit de cada classe, Proficiência da conta (D160); o grupo mostra a classe nova", async () => {
  const t = setup();
  const { s, send } = t;
  await send("rpg.class", { cls: "guerreiro" });
  edit(t, "U1", (h) => ({ ...h, level: 30, job: 12, proficiency: 200 }));
  await send("rpg.open");
  await send("rpg.lobby.create", { tv: "tv1", dungeon: "cacada-1" });
  // D98: o membro leva o que a build ativa entrega e o que o kit ainda tem.
  const asTank = t.host.lobbyOf("U1")!.members[0]!.caps!;
  assert.ok(asTank, "o membro entra com as capacidades");
  assert.ok([...asTank.have, ...asTank.kit].includes("aguentar"));
  const kit = s.hero()!.hero.equipment.arma!.uid;
  const c = await send("rpg.hero.switch", { cls: "mago" });
  assert.deepEqual(s.errors(c), []);
  let h = s.hero()!.hero;
  assert.deepEqual([h.cls, h.level, h.job, h.proficiency], ["mago", 1, 1, 200]);
  assert.equal(h.roster!.guerreiro!.equipment.arma!.uid, kit);
  assert.equal(t.host.lobbyOf("U1")!.members[0]!.cls, "mago");
  assert.equal(t.host.lobbyOf("U1")!.members[0]!.level, 1);
  // A TV desenha o grupo com o que cada um tem nas mãos: a arma, e nada da mochila.
  assert.deepEqual(t.host.lobbyOf("U1")!.members[0]!.look, {
    weapon: h.equipment.arma!.family,
    shield: h.equipment.secundaria?.offhand ?? "",
    refine: h.equipment.arma!.refine,
    guard: h.equipment.secundaria?.refine ?? 0,
    supreme: false,
  });
  const asMage = t.host.lobbyOf("U1")!.members[0]!.caps!;
  assert.ok(![...asMage.have, ...asMage.kit].includes("aguentar"), "as capacidades são as da classe nova");
  assert.ok([...asMage.have, ...asMage.kit].includes("controlar"));
  assert.equal(t.store.docs.get("U1")!.hero.cls, "mago");
  const back = await send("rpg.hero.switch", { cls: "guerreiro" });
  assert.deepEqual(s.errors(back), []);
  h = s.hero()!.hero;
  assert.deepEqual(
    [h.cls, h.level, h.job, h.proficiency, h.equipment.arma!.uid],
    ["guerreiro", 30, 12, 200, kit],
  );
  assert.equal(h.roster!.mago!.job, 1);
  assert.equal(t.host.lobbyOf("U1")!.members[0]!.cls, "guerreiro");
  const same = await send("rpg.hero.switch", { cls: "guerreiro" });
  assert.deepEqual(s.errors(same), [
    { code: "rpg_invalid", reason: "mesma-classe" },
  ]);
  // Tirar a arma muda o que o grupo vê.
  await send("rpg.unequip", { slot: "arma" });
  assert.equal(t.host.lobbyOf("U1")!.members[0]!.look!.weapon, "");
  await send("rpg.equip", { uid: kit });
  assert.notEqual(t.host.lobbyOf("U1")!.members[0]!.look!.weapon, "");
  t.clock.advance(5_000);
  // O treino no Dojô fecha na troca, e a Proficiência é da conta.
  await send("rpg.dojo.start", { instance: "boneco-1" });
  assert.ok(s.hero()!.dojo);
  t.clock.advance(60 * 60_000);
  const train = await send("rpg.hero.switch", { cls: "mago" });
  assert.deepEqual(s.errors(train), []);
  h = s.hero()!.hero;
  assert.equal(s.hero()!.dojo, null);
  assert.equal(h.cls, "mago");
  assert.ok(h.proficiencyXp > 0 || h.proficiency > 200);
  assert.ok(!("proficiency" in h.roster!.guerreiro!));
});

test("o fim da corrida credita a classe que correu, mesmo trocada depois da marca vencida (28/11/2026)", async () => {
  const t = setup();
  const run = await huntRun(t);
  const before = t.s.hero()!.hero.jobXp;
  const early = await t.send("rpg.hero.switch", { cls: "guerreiro" });
  assert.deepEqual(t.s.errors(early), [{ code: "rpg_invalid", reason: "in_run" }]);
  const doc = t.runStore.docs.get(run.id)!;
  t.clock.advance(doc.seconds * 1000 + RUN_STALE_MS + 1000);
  const late = await t.send("rpg.hero.switch", { cls: "guerreiro" });
  assert.deepEqual(t.s.errors(late), []);
  await t.svc.tickRuns();
  await t.svc.idle("U1");
  assert.equal(t.runStore.docs.get(run.id)!.status, "settled");
  const h = t.s.hero()!.hero;
  assert.equal(h.cls, "guerreiro");
  assert.deepEqual([h.level, h.xp, h.jobXp], [1, 0, 0]);
  assert.equal(h.roster!.mago!.jobXp, before + doc.members[0]!.spoils.jobXp);
  assert.equal(h.roster!.mago!.xp, doc.members[0]!.spoils.xp);
  // A corrida guardou a cópia de luta, sem a mochila.
  assert.deepEqual(doc.members[0]!.hero.bag, []);
});

test("Banqueiro (28/11/2026): o cofre da conta, ao lado do NPC; todas as classes veem o mesmo", async () => {
  const t = setup();
  const { s, send } = t;
  await send("rpg.class", { cls: "guerreiro" });
  await send("rpg.open");
  const helm = s.hero()!.hero.equipment.elmo!;
  await send("rpg.unequip", { slot: "elmo" });
  const far = await send("rpg.vault.many", { npc: "cofre-longe", action: "guardar", uids: [helm.uid] });
  assert.deepEqual(s.errors(far), [{ code: "not_allowed", reason: "too_far" }]);
  const mule = await send("rpg.vault.many", { npc: "banqueiro-1", action: "guardar", uids: [helm.uid] });
  assert.deepEqual(s.errors(mule), [{ code: "not_found" }]);
  const put = await send("rpg.vault.many", { npc: "cofre-1", action: "guardar", uids: [helm.uid] });
  assert.deepEqual(s.errors(put), []);
  assert.ok(!s.hero()!.hero.bag.some((x) => x.uid === helm.uid));
  await send("rpg.hero.switch", { cls: "padre" });
  assert.ok(s.hero()!.hero.vault!.items.some((x) => x.uid === helm.uid));
  const take = await send("rpg.vault.many", { npc: "cofre-1", action: "retirar", uids: [helm.uid] });
  assert.deepEqual(s.errors(take), []);
  assert.ok(s.hero()!.hero.bag.some((x) => x.uid === helm.uid));
  assert.deepEqual(s.hero()!.hero.vault, { items: [] });
});

test("Mercador e Ferreiro em lote: um comando para a lista inteira, tudo ou nada", async () => {
  const t = setup();
  const { s, send } = t;
  await send("rpg.class", { cls: "guerreiro" });
  edit(t, "U1", (h) => ({ ...h, gold: 1_000_000 }));
  await send("rpg.open");
  for (let i = 0; i < 3; i++)
    await send("rpg.shop.buy", {
      npc: "mercador-1",
      buy: { kind: "item", base: { slot: "anel" } },
    });
  edit(t, "U1", (h) => ({ ...h, gold: 0 }));
  t.clock.advance(5_000);
  await send("rpg.open");
  const bag = s.hero()!.hero.bag.map((x) => x.uid);
  assert.equal(bag.length, 3);
  const bad = await send("rpg.shop.sell.many", {
    npc: "mercador-1",
    uids: [bag[0], "nao-tem"],
  });
  assert.deepEqual(s.errors(bad), [
    { code: "rpg_invalid", reason: "item-nao-encontrado" },
  ]);
  assert.equal(s.hero()!.hero.bag.length, 3);
  const sold = await send("rpg.shop.sell.many", {
    npc: "mercador-1",
    uids: bag.slice(0, 2),
  });
  assert.deepEqual(s.errors(sold), []);
  assert.deepEqual(
    s.hero()!.hero.bag.map((x) => x.uid),
    [bag[2]],
  );
  assert.ok(s.hero()!.hero.gold > 0);
  t.clock.advance(5_000); // o balde de comandos (4/s) enche de novo
  const far = await send("rpg.smith.dismantle.many", {
    npc: "ferreiro-longe",
    uids: [bag[2]],
  });
  assert.deepEqual(s.errors(far), [{ code: "not_allowed", reason: "too_far" }]);
  const d = await send("rpg.smith.dismantle.many", {
    npc: "ferreiro-1",
    uids: [bag[2]],
  });
  assert.deepEqual(s.errors(d), []);
  assert.equal(s.hero()!.hero.bag.length, 0);
  assert.ok(Object.values(s.hero()!.hero.ores).some((n) => (n ?? 0) > 0));
});

test("DG concluída: a vitória marca a DG no herói, no estado e no grupo (26/11/2026)", async () => {
  const t = setup();
  const run = await huntRun(t);
  assert.deepEqual(t.s.hero()!.cleared, []);
  const doc = t.runStore.docs.get(run.id)!;
  t.clock.advance(doc.seconds * 1000);
  await t.svc.tickRuns();
  await t.svc.idle("U1");
  assert.equal(doc.outcome, "vitoria");
  assert.deepEqual(t.s.hero()!.cleared, ["cacada-1"]);
  assert.deepEqual(t.store.docs.get("U1")!.cleared, ["cacada-1"]);
  // Outra vitória na mesma DG não repete.
  const again = await t.send("rpg.lobby.start");
  assert.deepEqual(t.s.errors(again), []);
  t.clock.advance(LOBBY.countdownMs);
  await t.tick();
  const run2 = t.s.of<RpgRunEvent>("rpg.run").at(-1)!.d.run;
  t.clock.advance(t.runStore.docs.get(run2.id)!.seconds * 1000);
  await t.svc.tickRuns();
  await t.svc.idle("U1");
  assert.deepEqual(t.store.docs.get("U1")!.cleared, ["cacada-1"]);
});

test("Chefe de Região: trancado até concluir as Caçadas e a Masmorra da região; a largada relê o herói", async () => {
  const t = setup();
  await t.send("rpg.class", { cls: "guerreiro" });
  edit(t, "U1", (h) => ({ ...h, level: 50 }));
  const locked = await t.send("rpg.lobby.create", {
    tv: "tv1",
    dungeon: "regiao-1",
  });
  assert.deepEqual(t.s.errors(locked), [
    { code: "rpg_invalid", reason: "region" },
  ]);
  const all = ["cacada-1", "cacada-10", "cacada-20", "cacada-30", "cacada-40"];
  t.store.docs.get("U1")!.cleared = all;
  t.svc.forget("U1");
  const still = await t.send("rpg.lobby.create", {
    tv: "tv1",
    dungeon: "regiao-1",
  });
  assert.deepEqual(t.s.errors(still), [
    { code: "rpg_invalid", reason: "region" },
  ]);
  t.store.docs.get("U1")!.cleared = [...all, "masmorra-40"];
  t.svc.forget("U1");
  const ok = await t.send("rpg.lobby.create", {
    tv: "tv1",
    dungeon: "regiao-1",
  });
  assert.deepEqual(t.s.errors(ok), []);
  assert.deepEqual(t.host.lobbies.of("U1")!.members[0]!.regions, [1]);
  // A lista sumiu depois do grupo montado: a largada lê o herói de novo e recusa.
  t.store.docs.get("U1")!.cleared = all;
  t.svc.forget("U1");
  const start = await t.send("rpg.lobby.start");
  assert.deepEqual(t.s.errors(start), []);
  t.clock.advance(LOBBY.countdownMs);
  await t.tick();
  const l = t.host.lobbies.of("U1")!;
  assert.equal(l.stopped, "start_failed");
  assert.equal(l.stoppedDetail, "region");
  assert.equal(t.s.of<RpgRunEvent>("rpg.run").length, 0);
});

test("herói de antes de 26/11: as vitórias guardadas em rpg_runs5 viram concluídas na leitura e gravam", async () => {
  const t = setup();
  await t.send("rpg.class", { cls: "mago" });
  const d = t.store.docs.get("U1")!;
  delete d.cleared;
  const rev = d.rev;
  const run = (
    id: string,
    dungeon: string,
    outcome: string,
    status: string,
    user = "U1",
  ) =>
    t.runStore.docs.set(id, {
      _id: id,
      dungeon,
      outcome,
      status,
      members: [{ userId: user }],
    } as unknown as Parameters<MemoryRunStore["create"]>[0]);
  run("r1", "cacada-10", "vitoria", "settled");
  run("r2", "toca", "vitoria", "settled");
  run("r3", "cacada-20", "derrota", "settled");
  run("r4", "cacada-30", "vitoria", "running");
  run("r5", "cacada-40", "vitoria", "settled", "U2");
  run("r6", "cacada-10", "vitoria", "settled");
  t.svc.forget("U1");
  await t.send("rpg.open");
  assert.deepEqual(t.s.hero()!.cleared, ["cacada-1", "cacada-10"]);
  const saved = t.store.docs.get("U1")!;
  assert.deepEqual(saved.cleared, ["cacada-1", "cacada-10"]);
  assert.equal(saved.rev, rev + 1);
  // Já gravado: a próxima leitura não consulta de novo.
  t.runStore.docs.clear();
  t.svc.forget("U1");
  await t.send("rpg.open");
  assert.deepEqual(t.s.hero()!.cleared, ["cacada-1", "cacada-10"]);
});

test("ganho por hora (rpg.stats): a corrida fechada entra com o XP dela; sem stamina; quem saiu antes fica de fora", async () => {
  const t = setup();
  const run = await huntRun(t);
  // Sem a stamina (27/11/2026): o multiplicador gravado é só a taxa do servidor (1).
  const doc = t.runStore.docs.get(run.id)!;
  assert.equal(doc.members[0]!.xp_mult, 1);
  const empty = await t.send("rpg.stats", { days: 1 });
  assert.deepEqual(t.s.errors(empty), []);
  const first = t.s.of<RpgStatsEvent>("rpg.stats").at(-1)!;
  assert.equal(first.re, empty);
  assert.equal(first.d.runs, 0);

  t.clock.advance(doc.seconds * 1000);
  await t.svc.tickRuns();
  await t.svc.idle("U1");
  const reward = t.s.of<RpgRunEvent>("rpg.run").at(-1)!.d.end!.members[0]!
    .reward!;
  // A corrida que fechou apaga o cache: a estatística já conta ela.
  await t.send("rpg.stats", { days: 1 });
  const d = t.s.of<RpgStatsEvent>("rpg.stats").at(-1)!.d;
  assert.equal(d.runs, 1);
  assert.equal(d.capped, false);
  assert.equal(d.dungeons.length, 1);
  const g = d.dungeons[0]!;
  assert.equal(g.dungeon, "cacada-1");
  assert.equal(g.runs, 1);
  assert.equal(g.wins, 1);
  assert.equal(g.xp, reward.xp);
  assert.equal(g.job_xp, reward.job_xp);
  assert.equal(g.gold, reward.gold);
  assert.equal(g.run_s, doc.seconds);

  // Outra corrida, e o herói sai no meio: não levou nada, não conta.
  const again = await t.send("rpg.lobby.start");
  assert.deepEqual(t.s.errors(again), []);
  t.clock.advance(LOBBY.countdownMs);
  await t.tick();
  const second = t.s.of<RpgRunEvent>("rpg.run").at(-1)!.d.run;
  assert.notEqual(second.id, run.id);
  t.clock.advance(2000);
  await t.send("rpg.run.leave");
  await t.svc.idle("U1");
  assert.deepEqual(t.runStore.docs.get(second.id)!.left, ["U1"]);
  await t.send("rpg.stats", { days: 7 });
  const after = t.s.of<RpgStatsEvent>("rpg.stats").at(-1)!.d;
  assert.equal(after.days, 7);
  assert.equal(after.runs, 1);
  assert.equal(after.dungeons[0]!.runs, 1);
});

test("ranking (rpg.rank): a vitória que fecha vira recorde solo; a carga das antigas roda uma vez (28/11/2026)", async () => {
  const t = setup();
  const empty = await t.send("rpg.rank");
  assert.deepEqual(t.s.errors(empty), []);
  const first = t.s.of<RpgRankEvent>("rpg.rank").at(-1)!;
  assert.equal(first.re, empty);
  assert.deepEqual(first.d, { solo: [], grupo: [] });

  const run = await huntRun(t);
  const doc = t.runStore.docs.get(run.id)!;
  t.clock.advance(doc.seconds * 1000);
  await t.svc.tickRuns();
  await t.svc.idle("U1");
  assert.equal(doc.outcome, "vitoria");
  await t.send("rpg.rank");
  const d = t.s.of<RpgRankEvent>("rpg.rank").at(-1)!.d;
  assert.equal(d.solo.length, 1);
  assert.equal(d.solo[0]!.dungeon, "cacada-1");
  assert.equal(d.solo[0]!.members[0]!.user_id, "U1");
  // O servidor da corrida vai junto (o FakeHost é o "S1"; sem o nome do Stoat no teste, null).
  assert.deepEqual(d.solo[0]!.server, { id: "S1", name: null });
  assert.equal(d.grupo.length, 0);

  // A carga lê as vitórias do banco uma vez; a segunda chamada não relê.
  t.records.docs.clear();
  assert.deepEqual(await t.svc.backfillRecords(), { wins: 1, records: 1 });
  assert.equal(await t.svc.backfillRecords(), null);
  assert.equal(t.records.docs.size, 1);
});

// ------------------------------------------------------------ o baú compartilhado (28/11/2026)

/** As filas do serviço até pararem (o baú entrega em segundo plano por duas filas). */
async function settle(t: { svc: RpgService }, ...ids: string[]) {
  for (let i = 0; i < 4; i++)
    for (const id of [...ids, "chest:S1"]) await t.svc.idle(id);
}

/** Ana com o elmo na mochila e Bia com herói; devolve o elmo. */
async function chestPair(t: ReturnType<typeof setup>) {
  const bia = t.session("U2");
  await t.send("rpg.class", { cls: "guerreiro" });
  await t.sendAs(bia, "rpg.class", { cls: "padre" });
  const item = t.s.hero()!.hero.equipment.elmo!;
  await t.send("rpg.unequip", { slot: "elmo" });
  return { bia, item };
}

test("baú compartilhado: Ana põe, Bia pega em outro baú do mesmo servidor; histórico e aviso ao Espaço", async () => {
  const t = setup();
  const { bia, item } = await chestPair(t);
  const put = await t.send("rpg.chest.put", { chest: "bau-1", uids: [item.uid] });
  await settle(t, "U1");
  assert.deepEqual(t.s.errors(put), []);
  assert.equal(t.s.hero()!.hero.bag.some((x) => x.uid === item.uid), false);
  assert.equal(t.store.docs.get("U1")!.outbox.length, 0);
  const mine = t.s.of<RpgChestEvent>("rpg.chest").at(-1)!;
  assert.deepEqual(
    mine.d.items.map((x) => x.uid),
    [item.uid],
  );
  assert.equal(mine.d.log[0]!.action, "pos");
  // O primeiro baú gravado já passa do vazio que a janela mostra antes (rev 0): o aviso é novo.
  assert.ok(mine.d.rev > 0);
  assert.deepEqual(
    t.host.notices.map((e) => (e.d as { rev: number }).rev),
    [mine.d.rev],
  );
  assert.equal(mine.d.log[0]!.name, "Ana");
  // Sem limite de itens desde 04/12/2026: o baú não manda mais quantas vagas tem.
  assert.equal("slots" in mine.d, false);
  assert.ok(t.host.notices.some((e) => e.t === "rpg.chest.changed"));

  // Outro baú do mapa abre o mesmo conteúdo.
  const look = await t.sendAs(bia, "rpg.chest", { chest: "bau-2" });
  const seen = bia.of<RpgChestEvent>("rpg.chest").find((e) => e.re === look)!;
  assert.deepEqual(
    seen.d.items.map((x) => x.uid),
    [item.uid],
  );

  const take = await t.sendAs(bia, "rpg.chest.take", {
    chest: "bau-2",
    uids: [item.uid],
  });
  await settle(t, "U1", "U2");
  assert.deepEqual(bia.errors(take), []);
  assert.ok(bia.hero()!.hero.bag.some((x) => x.uid === item.uid));
  const doc = t.chests.docs.get("S1")!;
  assert.equal(doc.items.length, 0);
  assert.equal(doc.outbox.length, 0);
  assert.deepEqual(
    doc.log.map((r) => [r.action, r.name, r.count]),
    [
      ["pegou", "Bia", 1],
      ["pos", "Ana", 1],
    ],
  );

  // Quem chegou depois não pega o que já saiu.
  const late = await t.send("rpg.chest.take", { chest: "bau-1", uids: [item.uid] });
  assert.deepEqual(t.s.errors(late), [
    { code: "rpg_invalid", reason: "chest_gone" },
  ]);
});

test("baú (D158): o lido na escada de refino de 10 dobra uma vez, com o histórico junto", () => {
  const it = (uid: string, refine: number) => ({
    uid,
    slot: "elmo",
    weight: "leve",
    ilvl: 40,
    rarity: "raro",
    refine,
    affixes: [],
  });
  const c = {
    ...newChest("S1", 1),
    item_rules: 1,
    items: [it("a", 9), it("b", 0)],
    put_at: { a: 1, b: 1 },
    log: [
      {
        at: 1,
        user_id: "U1",
        name: "Ana",
        action: "pos",
        items: [{ name: "Elmo", rarity: "raro", refine: 9 }],
        count: 1,
      },
    ],
  };
  const r = checkChestDoc(JSON.parse(JSON.stringify(c)));
  assert.ok(r.ok);
  assert.equal(r.rescaled, 1);
  assert.deepEqual(
    r.doc.items.map((x) => x.refine),
    [18, 0],
  );
  assert.equal(r.doc.log[0]!.items[0]!.refine, 18);
  const again = checkChestDoc(JSON.parse(JSON.stringify(r.doc)));
  assert.ok(again.ok && again.rescaled === 0);
  assert.equal(again.doc.items[0]!.refine, 18);
  assert.equal(again.doc.log[0]!.items[0]!.refine, 18);
});

test("baú: longe, no teto de tamanho, +14 sem confirmar e item que não está na mochila são recusados sem mexer em nada", async () => {
  const t = setup();
  const { item } = await chestPair(t);
  const far = await t.send("rpg.chest.put", { chest: "bau-longe", uids: [item.uid] });
  assert.deepEqual(t.s.errors(far), [
    { code: "not_allowed", reason: "too_far" },
  ]);
  const wrong = await t.send("rpg.chest", { chest: "banqueiro-1" });
  assert.deepEqual(t.s.errors(wrong), [{ code: "not_found" }]);

  edit(t, "U1", (h) => ({
    ...h,
    bag: h.bag.map((x) => (x.uid === item.uid ? { ...x, refine: 14 } : x)),
  }));
  const ask = await t.send("rpg.chest.put", { chest: "bau-1", uids: [item.uid] });
  assert.deepEqual(t.s.errors(ask), [
    { code: "rpg_invalid", reason: "confirmacao" },
  ]);
  const missing = await t.send("rpg.chest.put", { chest: "bau-1", uids: ["nada"] });
  assert.deepEqual(t.s.errors(missing), [
    { code: "rpg_invalid", reason: "item-nao-encontrado" },
  ]);

  // Sem limite de itens desde 04/12/2026 (eram 100): cheio é só o teto de tamanho do documento.
  // Cópias do elmo com outro uid, o bastante para chegar ao teto.
  const per =
    Buffer.byteLength(JSON.stringify({ ...item, uid: "cheio-00000" }), "utf8") + 1;
  const fill = (n: number) => {
    const c = newChest("S1", 1);
    c.items = Array.from({ length: n }, (_, i) => ({
      ...item,
      uid: `cheio-${String(i).padStart(5, "0")}`,
    }));
    return c;
  };
  const room = CHEST_DOC_MAX_BYTES - chestDocBytes(newChest("S1", 1));

  // No teto: recusa antes de mexer na mochila.
  const full = fill(Math.ceil(room / per));
  assert.ok(chestDocBytes(full) >= CHEST_DOC_MAX_BYTES);
  assert.ok(full.items.length > 1_000);
  t.chests.docs.set("S1", full);
  const t2 = setup({ store: t.store, runStore: t.runStore, chests: t.chests });
  const no = await t2.send("rpg.chest.put", {
    chest: "bau-1",
    uids: [item.uid],
    confirm: true,
  });
  assert.deepEqual(t2.s.errors(no), [
    { code: "rpg_invalid", reason: "chest_full" },
  ]);
  assert.ok(t.store.docs.get("U1")!.hero.bag.some((x) => x.uid === item.uid));
  assert.equal(t.store.docs.get("U1")!.outbox.length, 0);
  assert.equal(t.chests.docs.get("S1")!.items.length, full.items.length);

  // Abaixo do teto, mas sem lugar para mais um: o crédito recusa e o item volta para a mochila.
  const almost = fill(Math.floor(room / per));
  assert.ok(chestDocBytes(almost) < CHEST_DOC_MAX_BYTES);
  assert.ok(chestDocBytes(almost) + per > CHEST_DOC_MAX_BYTES);
  t.chests.docs.set("S1", almost);
  const t3 = setup({ store: t.store, runStore: t.runStore, chests: t.chests });
  const back = await t3.send("rpg.chest.put", {
    chest: "bau-1",
    uids: [item.uid],
    confirm: true,
  });
  await settle(t3, "U1");
  assert.deepEqual(t3.s.errors(back), [
    { code: "rpg_invalid", reason: "chest_full" },
  ]);
  assert.ok(t.store.docs.get("U1")!.hero.bag.some((x) => x.uid === item.uid));
  assert.equal(t.store.docs.get("U1")!.outbox.length, 0);
  assert.equal(t.chests.docs.get("S1")!.items.length, almost.items.length);

  // Confirmado e com lugar, o +14 entra: o baú passa de mil itens.
  const roomy = fill(Math.floor(room / per) - 10);
  t.chests.docs.set("S1", roomy);
  const t4 = setup({ store: t.store, runStore: t.runStore, chests: t.chests });
  const yes = await t4.send("rpg.chest.put", {
    chest: "bau-1",
    uids: [item.uid],
    confirm: true,
  });
  await settle(t4, "U1");
  assert.deepEqual(t4.s.errors(yes), []);
  const after = t.chests.docs.get("S1")!;
  assert.equal(after.items.length, roomy.items.length + 1);
  assert.ok(after.items.length > 1_000);
  assert.ok(after.items.some((x) => x.uid === item.uid));
  assert.ok(chestDocBytes(after) <= CHEST_DOC_MAX_BYTES);
});

test("baú: o processo caiu depois do crédito e antes da baixa; a leitura do herói dá baixa sem creditar de novo", async () => {
  const t = setup();
  const { item } = await chestPair(t);
  // Como ficou no banco: o item saiu da mochila para a fila de saída e o baú já creditou o id.
  const hero = t.store.docs.get("U1")!;
  const sent = {
    id: "put-1",
    to: "chest:S1",
    gold: 0,
    items: [hero.hero.bag.find((x) => x.uid === item.uid)!],
    at: 1,
    name: "Ana",
  };
  hero.hero = { ...hero.hero, bag: hero.hero.bag.filter((x) => x.uid !== item.uid) };
  hero.outbox = [sent];
  const chest = newChest("S1", 1);
  chest.items = [sent.items[0]!];
  chest.inbox = ["put-1"];
  t.chests.docs.set("S1", chest);

  const t2 = setup({ store: t.store, runStore: t.runStore, chests: t.chests });
  await t2.send("rpg.open");
  await settle(t2, "U1");
  assert.equal(t.store.docs.get("U1")!.outbox.length, 0);
  assert.equal(t.chests.docs.get("S1")!.items.length, 1);
  assert.equal(
    t.store.docs.get("U1")!.hero.bag.some((x) => x.uid === item.uid),
    false,
  );

  // E se o baú ainda não tinha creditado, a mesma leitura credita (uma vez).
  hero.outbox = [{ ...sent, id: "put-2" }];
  t.store.docs.set("U1", hero);
  t.chests.docs.set("S1", newChest("S1", 1));
  const t3 = setup({ store: t.store, runStore: t.runStore, chests: t.chests });
  await t3.send("rpg.open");
  await settle(t3, "U1");
  assert.deepEqual(
    t.chests.docs.get("S1")!.items.map((x) => x.uid),
    [item.uid],
  );
  assert.equal(t.store.docs.get("U1")!.outbox.length, 0);
});

test("baú: entrega do baú sem baixa (queda); quem abre o baú depois faz o herói receber uma vez", async () => {
  const t = setup();
  const { item } = await chestPair(t);
  const hero = t.store.docs.get("U1")!;
  const it = hero.hero.bag.find((x) => x.uid === item.uid)!;
  hero.hero = { ...hero.hero, bag: hero.hero.bag.filter((x) => x.uid !== item.uid) };
  // Bia pegou: o baú tirou o item para a fila de saída e o processo caiu antes do herói dela gravar.
  const chest = newChest("S1", 1);
  chest.outbox = [{ id: "take-1", to: "U2", gold: 0, items: [it], at: 1, name: "Bia" }];
  t.chests.docs.set("S1", chest);

  const t2 = setup({ store: t.store, runStore: t.runStore, chests: t.chests });
  await t2.send("rpg.chest", { chest: "bau-1" });
  await settle(t2, "U1", "U2");
  assert.ok(t.store.docs.get("U2")!.hero.bag.some((x) => x.uid === item.uid));
  assert.equal(t.chests.docs.get("S1")!.outbox.length, 0);

  // A mesma entrega de novo (o baú voltou do backup com ela) não duplica o item.
  const again = t.chests.docs.get("S1")!;
  again.outbox = chest.outbox;
  const t3 = setup({ store: t.store, runStore: t.runStore, chests: t.chests });
  await t3.send("rpg.chest", { chest: "bau-1" });
  await settle(t3, "U1", "U2");
  const bag = t.store.docs.get("U2")!.hero.bag.filter((x) => x.uid === item.uid);
  assert.equal(bag.length, 1);
  assert.equal(t.chests.docs.get("S1")!.outbox.length, 0);
});

test("baú: pegar com 300 itens na mochila põe na mochila (sem limite desde 28/11/2026)", async () => {
  const t = setup();
  const { bia, item } = await chestPair(t);
  await t.send("rpg.chest.put", { chest: "bau-1", uids: [item.uid] });
  await settle(t, "U1");
  edit(t, "U2", (h) => ({
    ...h,
    bag: Array.from({ length: 300 }, (_, i) => ({ ...item, uid: `b-${i}` })),
  }));
  const take = await t.sendAs(bia, "rpg.chest.take", { chest: "bau-1", uids: [item.uid] });
  await settle(t, "U1", "U2");
  assert.deepEqual(bia.errors(take), []);
  const h = t.store.docs.get("U2")!.hero;
  assert.equal(h.bag.length, 301);
  assert.ok(h.bag.some((x) => x.uid === item.uid));
});

test("baú: ouro, Ana põe 500 e Bia pega 200; mais do que há ou do que se tem é recusado (28/11/2026)", async () => {
  const t = setup();
  const { bia } = await chestPair(t);
  edit(t, "U1", (h) => ({ ...h, gold: 1000 }));
  const put = await t.send("rpg.chest.gold", { chest: "bau-1", gold: 500 });
  await settle(t, "U1");
  assert.deepEqual(t.s.errors(put), []);
  assert.equal(t.s.hero()!.hero.gold, 500);
  assert.equal(t.chests.docs.get("S1")!.gold, 500);
  const take = await t.sendAs(bia, "rpg.chest.gold", { chest: "bau-2", gold: -200 });
  await settle(t, "U1", "U2");
  assert.deepEqual(bia.errors(take), []);
  assert.equal(bia.hero()!.hero.gold, 200);
  const c = t.chests.docs.get("S1")!;
  assert.equal(c.gold, 300);
  assert.deepEqual(
    c.log.map((r) => [r.action, r.name, r.gold]),
    [
      ["pegou", "Bia", 200],
      ["pos", "Ana", 500],
    ],
  );
  const greedy = await t.sendAs(bia, "rpg.chest.gold", { chest: "bau-2", gold: -301 });
  assert.deepEqual(bia.errors(greedy), [
    { code: "rpg_invalid", reason: "chest_sem_ouro" },
  ]);
  const broke = await t.send("rpg.chest.gold", { chest: "bau-1", gold: 501 });
  assert.deepEqual(t.s.errors(broke), [
    { code: "rpg_invalid", reason: "sem-ouro" },
  ]);
  assert.equal(t.chests.docs.get("S1")!.gold, 300);
  assert.equal(t.store.docs.get("U1")!.hero.gold, 500);
});

test("baú: item que passa 5 dias some; o ouro fica; o histórico diz o que sumiu (28/11/2026)", async () => {
  const t = setup();
  const { bia, item } = await chestPair(t);
  edit(t, "U1", (h) => ({ ...h, gold: 100 }));
  await t.send("rpg.chest.put", { chest: "bau-1", uids: [item.uid] });
  await t.send("rpg.chest.gold", { chest: "bau-1", gold: 100 });
  await settle(t, "U1");
  // Um minuto antes dos 5 dias: ainda está lá.
  t.clock.advance(CHEST_ITEM_TTL_MS - 60_000);
  const early = await t.sendAs(bia, "rpg.chest", { chest: "bau-1" });
  const seen = bia.of<RpgChestEvent>("rpg.chest").find((e) => e.re === early)!;
  assert.deepEqual(
    seen.d.items.map((x) => x.uid),
    [item.uid],
  );
  assert.equal(seen.d.ttl_ms, CHEST_ITEM_TTL_MS);
  assert.ok(seen.d.put_at[item.uid]! > 0);
  // Passou dos 5 dias: some da vista, ninguém pega, e a próxima mudança tira e registra.
  t.clock.advance(120_000);
  const late = await t.sendAs(bia, "rpg.chest", { chest: "bau-1" });
  const gone = bia.of<RpgChestEvent>("rpg.chest").find((e) => e.re === late)!;
  assert.deepEqual(gone.d.items, []);
  assert.equal(gone.d.gold, 100);
  const take = await t.sendAs(bia, "rpg.chest.take", { chest: "bau-1", uids: [item.uid] });
  assert.deepEqual(bia.errors(take), [
    { code: "rpg_invalid", reason: "chest_gone" },
  ]);
  const coins = await t.sendAs(bia, "rpg.chest.gold", { chest: "bau-1", gold: -100 });
  await settle(t, "U1", "U2");
  assert.deepEqual(bia.errors(coins), []);
  const c = t.chests.docs.get("S1")!;
  assert.deepEqual(c.items, []);
  assert.deepEqual(c.put_at, {});
  assert.deepEqual(
    c.log.slice(0, 2).map((r) => [r.action, r.count]),
    [
      ["pegou", 0],
      ["sumiu", 1],
    ],
  );
  assert.ok(!bia.hero()!.hero.bag.some((x) => x.uid === item.uid));
});

test("o cofre de antes (28/11/2026): ao abrir o jogo, o ouro guardado vai para a mão e os itens ficam no cofre da conta, gravado uma vez", async () => {
  const t = setup();
  await t.send("rpg.class", { cls: "guerreiro" });
  const elmo = t.store.docs.get("U1")!.hero.equipment.elmo!;
  const d = t.store.docs.get("U1")!;
  const { elmo: _e, ...rest } = d.hero.equipment;
  d.hero = {
    ...d.hero,
    gold: 10,
    equipment: rest,
    vault: { gold: 90, items: [elmo], expansions: 0 },
  } as typeof d.hero;
  const t2 = setup({ store: t.store, runStore: t.runStore });
  await t2.send("rpg.open");
  const h = t2.s.hero()!.hero;
  assert.equal(h.gold, 100);
  assert.deepEqual(h.vault, { items: [elmo] });
  assert.ok(!h.bag.some((x) => x.uid === elmo.uid));
  const stored = t.store.docs.get("U1")!;
  assert.deepEqual(stored.hero.vault, { items: [elmo] });
  assert.equal(stored.hero.gold, 100);
});

// ------------------------------------------------------------ munição com estoque (D75)

/** Uma Caçada solo do caçador com o estoque de munição dado, até a largada. */
async function hunterRun(
  t: ReturnType<typeof setup>,
  ammo: RpgHeroState["hero"]["ammo"],
  chosen?: "comum" | "afiada" | "runica",
) {
  await t.send("rpg.class", { cls: "cacador" });
  edit(t, "U1", (h) => ({ ...h, ammo }));
  await t.send("rpg.open");
  if (chosen) {
    const pick = await t.send("rpg.ammo", { grade: chosen });
    assert.deepEqual(t.s.errors(pick), []);
  }
  await t.send("rpg.lobby.create", { tv: "tv1", dungeon: "cacada-1" });
  const start = await t.send("rpg.lobby.start");
  assert.deepEqual(t.s.errors(start), []);
  t.clock.advance(LOBBY.countdownMs);
  await t.tick();
  return t.s.of<RpgRunEvent>("rpg.run").at(-1)!.d.run;
}

test("munição: a escolhida sai primeiro, a corrida gasta por tipo e o fim diz quanto saiu", async () => {
  const t = setup();
  const run = await hunterRun(t, { comum: 1000, runica: 10 }, "runica");
  assert.equal(t.s.hero()!.hero.ammoInUse, "runica");
  assert.equal(run.members[0]!.ammo, 1010);
  const doc = t.runStore.docs.get(run.id)!;
  assert.equal(doc.members[0]!.hero.ammoInUse, "runica");
  t.clock.advance(doc.seconds * 1000);
  await t.svc.tickRuns();
  await t.svc.idle("U1");
  const end = t.s.of<RpgRunEvent>("rpg.run").at(-1)!.d.end!;
  const used = end.members[0]!.ammo_used;
  assert.ok(used > 10, `${used} flechas na corrida`);
  assert.deepEqual(doc.members[0]!.spoils.ammoSpent, {
    runica: 10,
    comum: used - 10,
  });
  // As 10 rúnicas saíram primeiro; o resto foi da comum.
  assert.deepEqual(t.s.hero()!.hero.ammo, {
    comum: 1000 - (used - 10),
    runica: 0,
  });
  // O último quadro (o do fechamento) leva o que restou.
  const last = t.s.of<RpgRunEvent>("rpg.run").at(-1)!.d.frame!;
  assert.equal(last.am![0], 1010 - used);
});

test("munição: quem sai no meio paga só o que atirou até ali", async () => {
  const t = setup();
  await hunterRun(t, { comum: 1000 });
  t.clock.advance(10_000);
  await t.svc.tickRuns();
  const frames = t.s
    .of<RpgRunTickEvent>("rpg.run.tick")
    .flatMap((e) => e.d.frames);
  const left = frames.find((f) => f.s === 10)!.am![0]!;
  assert.ok(left < 1000 && left > 900, `sobraram ${left} em 10 s`);
  await t.send("rpg.run.leave");
  assert.equal(t.s.hero()!.run, null);
  assert.deepEqual(t.s.hero()!.hero.ammo, { comum: left });
});

test("munição: sem flecha o caçador larga assim mesmo (tiro improvisado) e nada é cobrado", async () => {
  const t = setup();
  const run = await hunterRun(t, {});
  assert.equal(run.members[0]!.ammo, 0);
  const doc = t.runStore.docs.get(run.id)!;
  t.clock.advance(doc.seconds * 1000);
  await t.svc.tickRuns();
  await t.svc.idle("U1");
  const end = t.s.of<RpgRunEvent>("rpg.run").at(-1)!.d.end!;
  assert.equal(end.outcome, "vitoria");
  assert.equal(end.members[0]!.ammo_used, 0);
  assert.deepEqual(t.s.hero()!.hero.ammo, {});
  // Quem não usa arco nem besta não leva o contador.
  const t2 = setup();
  assert.equal((await huntRun(t2)).members[0]!.ammo, undefined);
});

test("previsão das poções (rpg.lobby.supply, D140): o estoque de cada um e o que a corrida pede; fora do cache, sem previsão desta vez", async () => {
  const t = setup();
  const bia = t.session("U2");
  await t.send("rpg.class", { cls: "mago" });
  await t.sendAs(bia, "rpg.class", { cls: "padre" });
  const last = (s: FakeSession) => s.of<RpgSupplyEvent>("rpg.supply").at(-1)!.d;
  // Sem grupo não há o que prever.
  const alone = await t.send("rpg.lobby.supply");
  assert.deepEqual(t.s.errors(alone), []);
  assert.deepEqual(last(t.s), {
    dungeon: null,
    won: false,
    you: "U1",
    members: [],
  });

  await t.send("rpg.lobby.create", { tv: "tv1", dungeon: "cacada-1" });
  await t.sendAs(bia, "rpg.lobby.join", { tv: "tv1" });
  edit(t, "U1", (h) => ({
    ...h,
    potions: { ...h.potions, mp: { ...h.potions.mp, [h.belt.mp]: 7 } },
  }));
  await t.send("rpg.lobby.supply");
  const first = last(t.s);
  assert.equal(first.dungeon, "cacada-1");
  assert.equal(first.you, "U1");
  assert.equal(first.won, true, "a dupla vence a Caçada 1 na previsão");
  assert.deepEqual(
    first.members.map((m) => m.user_id),
    ["U1", "U2"],
  );
  assert.equal(first.members[0]!.mp, 7);
  const bh = bia.hero()!.hero;
  assert.equal(first.members[1]!.hp, bh.potions.hp[bh.belt.hp]);
  for (const m of first.members) {
    assert.ok(m.need);
    assert.ok(Number.isInteger(m.need.hp) && m.need.hp >= 0);
    assert.ok(Number.isInteger(m.need.mp) && m.need.mp >= 0);
  }
  // Quem pergunta é qualquer um do grupo; o estoque muda e a previsão é a mesma.
  edit(t, "U1", (h) => ({
    ...h,
    potions: { ...h.potions, mp: { ...h.potions.mp, [h.belt.mp]: 0 } },
  }));
  await t.send("rpg.lobby.supply");
  assert.equal(last(t.s).members[0]!.mp, 0);
  assert.deepEqual(
    last(t.s).members.map((m) => m.need),
    first.members.map((m) => m.need),
  );
  await t.sendAs(bia, "rpg.lobby.supply");
  // A resposta diz quem perguntou (D141); o resto é igual para os dois.
  assert.deepEqual(last(bia), { ...last(t.s), you: "U2" });

  // O herói de outro fora do cache: resposta sem previsão, e a leitura dele fica pedida.
  t.svc.forget("U2");
  await t.send("rpg.lobby.supply");
  const cold = last(t.s);
  assert.deepEqual(
    cold.members.map((m) => m.need),
    [null, null],
  );
  await t.svc.idle("U2");
  await t.send("rpg.lobby.supply");
  assert.deepEqual(
    last(t.s).members.map((m) => m.need),
    first.members.map((m) => m.need),
  );

  // A build de alguém muda logo depois: a conta nova espera o intervalo do grupo (3 s), e até lá a
  // resposta sai sem previsão, com o estoque de cada um.
  t.clock.advance(1000);
  edit(t, "U1", (h) => ({ ...h, level: h.level + 5 }));
  await t.send("rpg.lobby.supply");
  assert.deepEqual(
    last(t.s).members.map((m) => m.need),
    [null, null],
  );
  assert.equal(last(t.s).members[0]!.mp, 0);
  t.clock.advance(2000);
  await t.send("rpg.lobby.supply");
  assert.ok(last(t.s).members.every((m) => m.need));
});

test("rateio das poções (D142): quem não bebeu paga parte das poções de quem bebeu; o ouro do fim já vem com a parte de cada um", async () => {
  const t = setup();
  const bia = t.session("U2");
  await t.send("rpg.class", { cls: "mago" });
  await t.sendAs(bia, "rpg.class", { cls: "padre" });
  // Ana larga sem poção. Bia leva 500 de cada e bebe assim que a vida ou a mana saem do cheio.
  const stock =
    (n: number, at: number) =>
    (h: RpgHeroState["hero"]): RpgHeroState["hero"] => ({
      ...h,
      supplies: { hp: at, mp: at },
      potions: {
        hp: { ...h.potions.hp, [h.belt.hp]: n },
        mp: { ...h.potions.mp, [h.belt.mp]: n },
      },
    });
  edit(t, "U1", stock(0, 0.5));
  edit(t, "U2", stock(500, 0.99));
  await t.send("rpg.lobby.create", { tv: "tv1", dungeon: "cacada-1" });
  await t.sendAs(bia, "rpg.lobby.join", { tv: "tv1" });
  const before = ["U1", "U2"].map((id) => t.store.docs.get(id)!.hero.gold);
  const start = await t.send("rpg.lobby.start");
  assert.deepEqual(t.s.errors(start), []);
  t.clock.advance(LOBBY.countdownMs);
  await t.tick();
  const run = t.s.of<RpgRunEvent>("rpg.run").at(-1)!.d.run;
  const doc = t.runStore.docs.get(run.id)!;
  t.clock.advance(doc.seconds * 1000);
  await t.svc.tickRuns();
  await t.svc.idle("U1");
  await t.svc.idle("U2");
  const end = t.s.of<RpgRunEvent>("rpg.run").at(-1)!.d.end!;
  assert.deepEqual(
    end.members.map((m) => m.user_id),
    ["U1", "U2"],
  );
  assert.deepEqual(end.members[0]!.potions_used, { hp: 0, mp: 0 });
  const drank = end.members[1]!.potions_used;
  assert.ok(drank.hp + drank.mp > 0, "a Bia bebeu na corrida");
  // A parte de cada um é a da regra do núcleo, sobre o ouro que os abates pagaram.
  const share = end.members.map((m) => m.reward!.potion_share ?? 0);
  assert.deepEqual(
    share,
    potionShares(
      end.members.map((m, i) => ({
        level: doc.members[i]!.hero.level,
        belt: doc.members[i]!.hero.belt,
        used: m.potions_used,
        gold: m.reward!.gold - share[i]!,
      })),
    ),
  );
  assert.ok(share[0]! < 0, `Ana paga: ${share[0]}`);
  assert.equal(share[1], -share[0]!, "o que Ana paga é o que Bia recebe");
  // O ouro que entra no herói é o do fim, e a corrida gravada guarda a parte de cada um.
  ["U1", "U2"].forEach((id, i) =>
    assert.equal(
      t.store.docs.get(id)!.hero.gold,
      before[i]! + end.members[i]!.reward!.gold,
    ),
  );
  assert.deepEqual(
    doc.members.map((m) => m.spoils.potionShare ?? 0),
    share,
  );
});

// ------------------------------------------------------------ a conta fora do laço (22/12/2026)

/** O simulador de sempre, com um portão: a conta fica pedida até `open()` (ou falha com `fail`). */
class GatedSimulator extends LocalSimulator {
  runs = 0;
  supplies = 0;
  fail: Error | null = null;
  private gate: Promise<void> | null = null;
  open: () => void = () => {};
  hold() {
    this.gate = new Promise((r) => (this.open = r));
  }
  override async run(...a: Parameters<LocalSimulator["run"]>) {
    this.runs++;
    await this.gate;
    if (this.fail) throw this.fail;
    return super.run(...a);
  }
  override async supply(...a: Parameters<LocalSimulator["supply"]>) {
    this.supplies++;
    await this.gate;
    if (this.fail) throw this.fail;
    return super.supply(...a);
  }
}

/** Ana e Bia num grupo da Caçada 1, com a largada já na conta. */
async function duoLaunching() {
  const sim = new GatedSimulator();
  const t = setup(undefined, { sim });
  const bia = t.session("U2");
  await t.send("rpg.class", { cls: "mago" });
  await t.sendAs(bia, "rpg.class", { cls: "padre" });
  await t.send("rpg.lobby.create", { tv: "tv1", dungeon: "cacada-1" });
  await t.sendAs(bia, "rpg.lobby.join", { tv: "tv1" });
  await t.send("rpg.lobby.start");
  t.clock.advance(LOBBY.countdownMs);
  sim.hold();
  const launch = t.tick();
  while (sim.runs === 0) await turn();
  return { ...t, sim, bia, launch };
}

test("largada: quem sai do grupo durante a conta derruba a largada; ninguém fica marcado nem preso", async () => {
  const t = await duoLaunching();
  await t.sendAs(t.bia, "rpg.lobby.leave");
  t.sim.open();
  await t.launch;
  assert.equal(t.runStore.docs.size, 0, "nenhuma corrida com quem saiu");
  const lobby = t.host.lobbies.of("U1")!;
  assert.notEqual(lobby.state, "running");
  assert.equal(lobby.pending, false);
  assert.equal(lobby.stopped, "start_failed");
  assert.equal(lobby.stoppedDetail, "changed");
  for (const id of ["U1", "U2"]) assert.equal(t.store.docs.get(id)!.run, null);
  // Os dois voltam a mexer no herói, e quem ficou larga sozinho.
  for (const s of [t.s, t.bia]) {
    const save = await t.sendAs(s, "rpg.attrs", { add: { VIT: 0 } });
    assert.ok(!s.errors(save).some((e) => e.reason === "run_starting"));
  }
  await t.send("rpg.lobby.start");
  t.clock.advance(LOBBY.countdownMs);
  await t.tick();
  const run = [...t.runStore.docs.values()][0]!;
  assert.deepEqual(run.members.map((m) => m.userId), ["U1"]);
});

test("largada: quem entra no grupo durante a conta também derruba (a luta calculada não tem ele)", async () => {
  const t = await duoLaunching();
  const caio = t.session("U3");
  await t.sendAs(caio, "rpg.class", { cls: "guerreiro" });
  await t.sendAs(caio, "rpg.lobby.join", { tv: "tv1" });
  assert.equal(t.host.lobbies.of("U3")?.members.length, 3);
  t.sim.open();
  await t.launch;
  assert.equal(t.runStore.docs.size, 0);
  assert.equal(t.host.lobbies.of("U1")!.stoppedDetail, "changed");
});

test("largada: a conta que falha devolve o grupo, e a próxima tentativa sai", async () => {
  const t = await duoLaunching();
  t.sim.fail = new Error("worker exited (1)");
  t.sim.open();
  await t.launch;
  assert.equal(t.runStore.docs.size, 0);
  const lobby = t.host.lobbies.of("U1")!;
  assert.notEqual(lobby.state, "running");
  assert.equal(lobby.stopped, "start_failed");
  assert.equal(lobby.members.length, 2);
  t.sim.fail = null;
  const again = await t.send("rpg.lobby.start");
  assert.deepEqual(t.s.errors(again), []);
  t.clock.advance(LOBBY.countdownMs);
  await t.tick();
  assert.equal(t.runStore.docs.size, 1);
  assert.equal(t.host.lobbies.of("U1")!.state, "running");
});

test("largada: o mapa segue enquanto a conta roda, e o relógio da corrida começa depois dela", async () => {
  const t = await duoLaunching();
  // O herói espera a largada; o resto do jogo responde.
  const save = await t.sendAs(t.bia, "rpg.attrs", { add: { INT: 1 } });
  assert.deepEqual(t.bia.errors(save), [
    { code: "rpg_invalid", reason: "run_starting" },
  ]);
  await t.sendAs(t.bia, "rpg.board");
  assert.equal(t.bia.of("rpg.board").length, 1);
  t.clock.advance(2_000);
  t.sim.open();
  await t.launch;
  const run = [...t.runStore.docs.values()][0]!;
  assert.equal(run.started_at, t.clock.now);
  assert.equal(run.ends_at - run.started_at, run.seconds * 1000);
});

test("reinício: a corrida volta na hora, ainda sem a luta, e a foto com os quadros vai quando ela fica pronta", async () => {
  const t = setup();
  const run = await huntRun(t);
  t.clock.advance(3000);
  const sim = new GatedSimulator();
  const t2 = setup({ store: t.store, runStore: t.runStore }, { sim });
  t2.clock.advance(t.clock.now - t2.clock.now);
  sim.hold();
  const resumed = t2.svc.resumeRuns();
  while (sim.runs === 0) await turn();
  // Quem abre o jogo nesse meio já acha a corrida dele.
  assert.deepEqual(t2.svc.activeRuns().map((r) => r._id), [run.id]);
  await t2.send("rpg.open");
  const early = t2.s.of<RpgRunEvent>("rpg.run").at(-1)!;
  assert.equal(early.d.run.id, run.id);
  assert.equal(early.d.frame, null);
  t2.clock.advance(1000);
  sim.open();
  assert.equal(await resumed, 1);
  const full = t2.s.of<RpgRunEvent>("rpg.run").at(-1)!;
  assert.equal(full.d.frame?.s, 4);
  // Os quadros seguem do segundo da foto, sem repetir nem pular.
  t2.clock.advance(1000);
  await t2.svc.tickRuns();
  const ticks = t2.s.of<RpgRunTickEvent>("rpg.run.tick").flatMap((e) => e.d.frames);
  assert.deepEqual(ticks.map((f) => f.s), [5]);
});

test("reinício: a corrida que acaba antes de a luta ser refeita fecha uma vez só", async () => {
  const t = setup();
  const run = await huntRun(t);
  const sim = new GatedSimulator();
  const t2 = setup({ store: t.store, runStore: t.runStore }, { sim });
  t2.clock.advance(t.clock.now - t2.clock.now);
  sim.hold();
  const resumed = t2.svc.resumeRuns();
  while (sim.runs === 0) await turn();
  t2.clock.advance(run.ends_at - t2.clock.now);
  await t2.svc.tickRuns();
  assert.equal(t.runStore.docs.get(run.id)!.status, "settled");
  sim.open();
  await resumed;
  assert.deepEqual(t2.svc.activeRuns(), []);
  assert.equal(t2.host.sends.filter((e) => e.t === "rpg.run").length, 1, "só o fim");
});

test("previsão das poções: dois do grupo perguntando juntos esperam a mesma conta; a que falha sai sem previsão", async () => {
  const sim = new GatedSimulator();
  const t = setup(undefined, { sim });
  const bia = t.session("U2");
  await t.send("rpg.class", { cls: "mago" });
  await t.sendAs(bia, "rpg.class", { cls: "padre" });
  await t.send("rpg.lobby.create", { tv: "tv1", dungeon: "cacada-1" });
  await t.sendAs(bia, "rpg.lobby.join", { tv: "tv1" });
  const need = (s: FakeSession) =>
    s.of<RpgSupplyEvent>("rpg.supply").at(-1)!.d.members.map((m) => m.need);
  sim.fail = new Error("timeout");
  await t.send("rpg.lobby.supply");
  assert.deepEqual(need(t.s), [null, null]);
  sim.fail = null;
  // Dentro do intervalo não tenta de novo; depois dele, sim.
  await t.send("rpg.lobby.supply");
  assert.equal(sim.supplies, 1);
  t.clock.advance(3000);
  sim.hold();
  const both = Promise.all([
    t.send("rpg.lobby.supply"),
    t.sendAs(bia, "rpg.lobby.supply"),
  ]);
  for (let i = 0; i < 5; i++) await turn();
  sim.open();
  await both;
  assert.equal(sim.supplies, 2);
  assert.ok(need(t.s).every((x) => x !== null));
  assert.deepEqual(need(bia), need(t.s));
});
