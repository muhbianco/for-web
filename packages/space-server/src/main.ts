/**
 * Muchat space server: map, presence and movement (Phase 2) and room media
 * (Phase 3, when the space's LiveKit key is configured). Runs in stoat-net
 * behind Caddy `/_muchat/space*`. Configuration by env only.
 */
import { Redis } from "ioredis";
import { MongoClient } from "mongodb";

import { MongoChestStore } from "./game/ot/chest.ts";
import { MongoRecordStore } from "./game/ot/records.ts";
import { MongoRunStore } from "./game/ot/runs.ts";
import { MongoRpgStore } from "./game/ot/store.ts";
import { RpgService, classesFromEnv, ratesFromEnv } from "./game/ot/service.ts";
import { WorkerSimulator } from "./game/ot/sim.ts";
import { gameSwitch } from "./game/switch.ts";
import { jsonLog as log } from "./log.ts";
import { startLoopDelayLog } from "./loopDelay.ts";
import { LiveKitRoomAdmin, LiveKitTokenMinter, RedisLeaseStore } from "./media/adapters.ts";
import { MediaController } from "./media/controller.ts";
import { MarkdownNews } from "./news/markdown.ts";
import type { ParticipantLite } from "./media/ports.ts";
import { Sweeper } from "./media/sweeper.ts";
import { MediaHub } from "./space/roomMedia.ts";
import { ModeService, MongoModeStore, ServerModes } from "./space/modes.ts";
import { SpatialSwitch } from "./space/spatialSwitch.ts";
import { Registry } from "./space/registry.ts";
import { MongoProfileStore } from "./space/profiles.ts";
import { MongoDecorStore } from "./space/decorStore.ts";
import { MongoSpotStore } from "./space/spotStore.ts";
import { LOBBY_BETWEEN_RUNS_MS, LOBBY_RESUME_TTL_MS, MongoLobbyStore } from "./game/ot/lobbyStore.ts";
import { MongoAssignmentStore } from "./space/store.ts";
import { MongoTvStore } from "./space/tv.ts";
import { MemberCache, StoatApi } from "./stoat/api.ts";
import { BonfireClient } from "./stoat/bonfire.ts";
import { StoatCache } from "./stoat/cache.ts";
import { loadStructure, routeBonfireEvent, StructureSync } from "./stoat/structure.ts";
import { Gateway } from "./ws/gateway.ts";

function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === "") throw new Error(`missing env ${name}`);
  return v;
}

/**
 * Room media: the space's own LiveKit key (never Stoat's), the lease store the
 * livekit-gate reads, and the sweeper. Without the key the space runs as
 * presence only, as in Phase 2.
 */
function startMedia(onSnapshot: (rooms: Map<string, ParticipantLite[]>, failed: Set<string>) => void) {
  const key = process.env.LIVEKIT_SPACE_KEY;
  const secret = process.env.LIVEKIT_SPACE_SECRET;
  if (!key || !secret) {
    log.warn("room media off: LIVEKIT_SPACE_KEY / LIVEKIT_SPACE_SECRET not set");
    return null;
  }
  const redis = new Redis(env("REDIS_URL", "redis://redis:6379"), {
    connectTimeout: 2_000,
    commandTimeout: 2_000,
    maxRetriesPerRequest: 1,
  });
  let lastRedisError = 0;
  redis.on("error", (err) => {
    // ioredis repeats this on every reconnect attempt: one line per 30 s is enough.
    if (Date.now() - lastRedisError > 30_000) log.warn("redis error", { err: String(err) });
    lastRedisError = Date.now();
  });
  const lk = new LiveKitRoomAdmin(env("LIVEKIT_URL", "http://livekit:7880"), key, secret, 3);
  const leases = new RedisLeaseStore(redis);
  const controller = new MediaController({
    lk,
    leases,
    minter: new LiveKitTokenMinter(key, secret),
    publicUrl: env("LIVEKIT_PUBLIC_URL", "wss://chat.muhbianco.com.br/livekit"),
    events: {
      onRemoveRetryExhausted: (room, identity) => log.info("media removal retries done", { room, identity }),
    },
  });
  const hub = new MediaHub({ media: controller, log });
  const sweeper = new Sweeper({
    lk,
    leases,
    isCurrentRoom: (name) => hub.isCurrentRoom(name),
    onRemoved: (room, identity, reason) => log.info("media swept", { room, identity, reason }),
    onSnapshot,
  });
  hub.startRenewals();
  sweeper.start();
  return {
    hub,
    lk,
    redis,
    ready: () => redis.status === "ready",
    async stop() {
      // Grants are NOT revoked on shutdown: leases outlive a redeploy (120 s)
      // and the next process adopts them, so calls do not drop.
      sweeper.stop();
      hub.stop();
      controller.stop();
      await redis.quit().catch(() => undefined);
    },
  };
}

async function main() {
  const botToken = env("SPACE_BOT_TOKEN");
  const mongo = new MongoClient(env("MONGO_URL", "mongodb://database:27017"), {
    serverSelectionTimeoutMS: 5_000,
    connectTimeoutMS: 5_000,
    maxPoolSize: 5,
  });
  await mongo.connect();
  const cache = new StoatCache();
  const api = new StoatApi(env("STOAT_API_URL", "http://api:14702"), botToken);
  const members = new MemberCache(api);
  // Only servers switched on for the space (ADR 0006): comma-separated ids,
  // or "*" in the lab. Phase 2 has no Redis key yet.
  const enabledIds = env("SPACE_ENABLED_SERVERS", "").split(",").map((s) => s.trim()).filter(Boolean);
  const everyServer = enabledIds.includes("*");
  const operator = everyServer ? () => true : (id: string) => enabledIds.includes(id);
  // O tipo de cada servidor (29/11/2026): dentro do que o operador liga, o dono escolhe Espaço ou
  // convencional. Sem escolha gravada é Espaço (como todos eram). Lido antes de tudo: sem ele, a
  // chave da voz trataria servidor convencional como Espaço e cortaria a chamada.
  const modes = new ServerModes({ store: new MongoModeStore(mongo), operator, everyServer });
  const chosen = await modes.load();
  log.info("server modes loaded", { chosen });
  const enabled = (id: string) => modes.spaceOn(id);
  // Refúgio (ADR 0009): off everywhere unless listed. Read straight from the
  // environment: env() throws when a variable is missing, and this process
  // grants the rooms' voice.
  const game = gameSwitch(process.env.SPACE_GAME_SERVERS);
  // Idle game (docs/espaco/jogo/ot): same switch; rates are the operator's, read the same way.
  // Dungeon runs (stage O5) live in rpg_runs; a failed index build is logged, never fatal (voice).
  const runStore = new MongoRunStore(mongo);
  void runStore.ensureIndexes().catch((err) => log.warn("rpg runs indexes failed", { err: String(err) }));
  // O ranking (28/11/2026): recordes numa coleção própria (as corridas somem em 30 dias).
  const records = new MongoRecordStore(mongo);
  // O baú compartilhado de cada servidor (28/11/2026): um documento por servidor, pelo _id.
  const chests = new MongoChestStore(mongo);
  void records.ensureIndexes().catch((err) => log.warn("rpg records indexes failed", { err: String(err) }));
  // As lutas são calculadas noutra thread: uma Masmorra em grupo parava este laço (o mapa, as portas,
  // a entrada nas salas) por centenas de ms.
  const sim = new WorkerSimulator({ log });
  const rpg = new RpgService({
    store: new MongoRpgStore(mongo),
    runStore,
    records,
    chests,
    // O ranking é de todo o Muchat e diz o servidor de cada herói (o nome de agora, do Stoat).
    serverName: (id) => cache.servers.get(id)?.name ?? null,
    log,
    rates: ratesFromEnv(process.env.SPACE_GAME_RATES),
    // As classes novas (Fase 5) nascem fechadas: o operador abre cada uma aqui, sem deploy de código.
    openClasses: classesFromEnv(process.env.SPACE_GAME_CLASSES),
    sim,
  });
  // The sweeper's view of LiveKit feeds presence (ADR 0008); the registry
  // exists only after media starts, hence the late binding.
  let onSnapshot: Parameters<typeof startMedia>[0] = () => undefined;
  const media = startMedia((rooms, failed) => onSnapshot(rooms, failed));
  const lobbyStore = new MongoLobbyStore(mongo);
  const registry = new Registry({
    cache,
    store: new MongoAssignmentStore(mongo),
    decorStore: new MongoDecorStore(mongo),
    tvStore: new MongoTvStore(mongo),
    spotStore: new MongoSpotStore(mongo),
    members,
    log,
    enabled,
    everyServer,
    gameAvailable: game.available,
    rpg: {
      trainingLeft: (rt, userId) => rpg.trainingLeft(rt, userId),
      avatarJoined: (rt, userId) => rpg.avatarJoined(rt, userId),
      roomEntered: (rt, userId, room) => rpg.roomEntered(rt, userId, room),
    launchDue: (rt, leader, id, auto) => rpg.launchDue(rt, leader, id, auto),
    },
    media: media ? { hub: media.hub, lk: media.lk } : undefined,
  });
  // Runs reach their rooms through the live runtime; the ones a restart cut come back from the store.
  rpg.setHosts((serverId) => registry.liveRuntime(serverId));
  onSnapshot = (rooms, failed) => {
    for (const rt of registry.all()) rt.observeLiveKit(rooms, failed);
  };
  // Structure (servers, channels, roles) from Stoat's database, read-only:
  // the bot's own view hides private rooms. Bonfire tells when to refresh and
  // brings member changes.
  const structure = new StructureSync({
    load: () => loadStructure(mongo.db(env("STOAT_DB", "revolt"))),
    cache,
    log,
  });
  await structure.start();
  // Os grupos de DG voltam antes das corridas (27/11/2026, o dono: "é importante que nenhum grupo
  // se perca pra seguir na DG pós-deploy"): os gravados no desligamento e, para cada corrida em
  // andamento sem grupo, o grupo refeito por ela. Precisa da estrutura (abre o espaço do servidor)
  // e vem antes de `resumeRuns`: o fim de cada corrida acha o grupo e o loop marca a próxima.
  try {
    // A vitória do loop que fechou há pouco: o grupo estava no intervalo (12 s, ou mais com alguém
    // na ficha) quando o processo de antes parou.
    const runs = await rpg.runningGroups(Date.now() - LOBBY_BETWEEN_RUNS_MS);
    const groups = await registry.restoreLobbies(lobbyStore, runs, Date.now() - LOBBY_RESUME_TTL_MS);
    log.info("rpg groups restored", { ...groups, running: runs.length });
  } catch (err) {
    log.error("rpg groups restore failed", { err: String(err) });
  }
  void rpg
    .backfillRecords()
    .then((r) => r && log.info("rpg records backfilled", r))
    .catch((err) => log.warn("rpg records backfill failed", { err: String(err) }));
  void rpg
    .resumeRuns()
    .then((n) => n > 0 && log.info("rpg runs resumed", { runs: n }))
    .catch((err) => log.error("rpg runs resume failed", { err: String(err) }));
  const bonfire = new BonfireClient(env("STOAT_WS_URL", "ws://events:14703"), botToken, cache, log, (event) =>
    routeBonfireEvent(event, cache, structure),
  );
  // The switch (ADR 0006): enabled servers carry the key the patched delta
  // reads to refuse classic voice. Kept equal to SPACE_ENABLED_SERVERS after
  // every structure change (new servers too) and every minute.
  let switchTimer: ReturnType<typeof setInterval> | undefined;
  let voiceSync: () => Promise<void> = () => Promise.resolve();
  if (media) {
    const r = media.redis;
    const spatial = new SpatialSwitch({
      store: {
        set: (k, v) => r.set(k, v),
        del: (k) => r.del(k),
        async keysWithPrefix(prefix) {
          const out: string[] = [];
          let cursor = "0";
          do {
            const [next, keys] = await r.scan(cursor, "MATCH", `${prefix}*`, "COUNT", 200);
            out.push(...keys);
            cursor = next;
          } while (cursor !== "0" && out.length < 100_000);
          return out;
        },
      },
      lk: media.lk,
      cache,
      enabled,
      log,
      // Quem está numa chamada convencional de um servidor que virou Espaço tem esse tempo para o
      // app levá-lo à sala do mapa; depois a chamada que sobrar fecha (29/11/2026).
      graceMs: 15_000,
    });
    voiceSync = () => spatial.sync();
    cache.on((change) => {
      if (change.kind !== "member") void spatial.sync();
    });
    void spatial.sync();
    switchTimer = setInterval(() => void spatial.sync(), 60_000);
    switchTimer.unref?.();
  }
  // Quadro de avisos: a pasta de `.md` do repo `muchat` (news/markdown.ts). Sem a chave, quadro vazio.
  const news = process.env.SPACE_NEWS_DIR ? new MarkdownNews({ dir: process.env.SPACE_NEWS_DIR, log }) : undefined;
  const modeService = new ModeService({
    modes,
    cache,
    sync: () => voiceSync(),
    switchOff: (serverId, event) => registry.switchOff(serverId, event),
    log,
  });
  const stoatDb = mongo.db(env("STOAT_DB", "revolt"));
  const gateway = new Gateway({
    auth: api,
    members,
    cache,
    runtimes: registry,
    profiles: new MongoProfileStore(mongo),
    rpg,
    news,
    modes: {
      mode: (id) => modes.mode(id),
      everySpace: () => modes.everySpace(),
      defaultMode: () => modes.defaultMode(),
      change: (user, id, mode) => modeService.change(user, id, mode),
    },
    // Os servidores da pessoa numa consulta só (o /v1/config de cada app).
    serversOf: async (userId) => {
      const docs = await stoatDb
        .collection<{ _id: { server: string; user: string } }>("server_members")
        .find({ "_id.user": userId }, { projection: { _id: 1 }, limit: 1_000, maxTimeMS: 3_000 })
        .toArray();
      return docs.map((d) => d._id.server);
    },
    allowedOrigins: env("SPACE_ALLOWED_ORIGINS", "https://chat.muhbianco.com.br").split(",").map((s) => s.trim()),
    log,
    ready: (): Record<string, boolean> =>
      media ? { bonfire: bonfire.connected, redis: media.ready() } : { bonfire: bonfire.connected },
  });
  bonfire.start();
  const port = Number(env("SPACE_PORT", "8095"));
  await gateway.listen(port);
  log.info("space server listening", { port, enabled_servers: enabledIds.length, media: Boolean(media), game_servers: game.count, news: Boolean(news) });
  // ADR 0009, decision 10: the yardstick for anything new in this process.
  const stopLoopDelay = startLoopDelayLog(log);

  const shutdown = async (signal: string) => {
    log.info("shutting down", { signal });
    stopLoopDelay();
    bonfire.stop();
    structure.stop();
    if (switchTimer) clearInterval(switchTimer);
    rpg.stopRuns();
    // Before the sockets close (a closed socket is still an avatar on the map, but say it first).
    const saved = await registry.saveSpots();
    log.info("resume spots saved", saved);
    // Os grupos de DG (27/11/2026): o próximo processo os traz de volta antes das corridas.
    // A largada que ainda está na conta para aqui, logo depois da foto dos grupos (tirada na chamada):
    // nela o grupo está pendente, e o próximo processo larga. Sem isso ela podia sair depois da foto.
    const saving = registry.saveLobbies(lobbyStore);
    await sim.close();
    const groups = await saving;
    log.info("dungeon groups saved", groups);
    await gateway.close().catch(() => undefined);
    await media?.stop();
    await mongo.close().catch(() => undefined);
    process.exit(0);
  };
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err) => {
  log.error("fatal", { err: String(err) });
  process.exit(1);
});
