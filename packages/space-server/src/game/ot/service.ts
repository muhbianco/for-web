import { createHash, randomInt, randomUUID } from "node:crypto";

import {
  CHEST_DOC_MAX_BYTES,
  type ClassId,
  type FighterInput,
  type HeroResult,
  type HeroV5,
  type OwnedItem,
  type RandomSource,
  type RpgBoardEvent,
  type RpgBoardRun,
  type RpgCommand,
  type RpgLobbyMember,
  type RpgRunEnd,
  type RpgRunEndView,
  type RpgRunEvent,
  type RpgRunFeedItem,
  type RpgRunMemberEnd,
  type RpgRunTickEvent,
  type RpgRunView,
  type RpgStateEvent,
  type RpgRankEvent,
  type RpgStatsEvent,
  type RpgSupplyEvent,
  type RunFrame,
  type RunResult,
  type RunSpoils,
  type SupplyForecast,
  ENGINE_VERSION,
  GAIN_MAX_RUNS,
  GATED_CLASS_IDS,
  Rng,
  autoEquipBag,
  buyAmmo,
  buyCommonItem,
  buyPotions,
  discardItem,
  bossMissing,
  bossRegions,
  buyBuildSlot,
  createVictoryXp,
  dismantleItem,
  dismantleItems,
  dungeonById,
  equipItem,
  evolveTier,
  fitHeroSkills,
  gainByDungeon,
  heroRunFighter,
  isV2,
  accountLevel,
  gearLook,
  memberCaps,
  meterOf,
  normalizeCleared,
  offeredClasses,
  skillManaCostFor,
  skillCooldownMs,
  planTransfer,
  potionShares,
  raiseAttributes,
  randomSource,
  refineItem,
  reforgeItem,
  rerollPerk,
  forgeSupreme,
  isWorn,
  jobXpOf,
  ammoSpend,
  ammoSum,
  ammoTotal,
  respecAttributes,
  respecSkills,
  runLoot,
  runRewards,
  sellItem,
  sellItems,
  setAmmo,
  setBelt,
  setBuildGoal,
  setBurstHold,
  setSkillAi,
  setSkillSlots,
  spendBuildPoints,
  spendSkillPoint,
  swapBuild,
  switchClass,
  unequipItem,
  usesAmmo,
  vaultMoveMany,
  balance as gameBalance,
} from "@muchat/space-core/game/ot/balance";

import type { AvatarGear, NpcKind } from "@muchat/space-core";

import type { Log } from "../../log.ts";
import type { SessionPort, Viewer } from "../../space/runtime.ts";
import { TokenBucket } from "../../ws/ratelimit.ts";
import {
  type ChestStore,
  type RpgChestDoc,
  MemoryChestStore,
  checkChestDoc,
  chestCredit,
  chestDebit,
  chestDocBytes,
  chestEvent,
  chestExpire,
  chestExpired,
  chestSettled,
  newChest,
} from "./chest.ts";
import {
  type RpgHeroDoc,
  type RunSpent,
  type RpgOutcome,
  type RpgTransfer,
  CHEST_PREFIX,
  RPG_DOC_MAX_BYTES,
  checkHeroDoc,
  chestKey,
  chestOut,
  closeDojo,
  heroLook,
  inRun,
  markCleared,
  markRun,
  newRpgHero,
  openDojo,
  rpgDocBytes,
  rpgHeroState,
  runHeroCopy,
  settleRunFitting,
  settleRunHero,
  transferIn,
  transferOut,
  transferSettled,
} from "./hero.ts";
import {
  type Lobby,
  type LobbyHero,
  type LobbyResult,
  lobbyView,
} from "./lobby.ts";
import {
  type RpgRunDoc,
  type RpgRunMember,
  type RunStore,
  MemoryRunStore,
  RUNS_RESUME_LIMIT,
  runToRules,
} from "./runs.ts";
import { type RunSimulator, type SimRun, LocalSimulator } from "./sim.ts";
import {
  type RecordStore,
  MemoryRecordStore,
  RANK_TOP,
  rankRow,
  recordOf,
} from "./records.ts";
import type { RpgStore } from "./store.ts";

/** `act`: na corrida, só o que mexe no poder do herói espera (28/11/2026). */
const POWER = true;
const FREE = false;

/** Taxas do operador (engine nova): só a de XP (`SPACE_GAME_RATES="exp=2"`). */
export interface RpgRates {
  exp: number;
}
export const DEFAULT_RPG_RATES: Readonly<RpgRates> = { exp: 1 };

/** O que o jogo idle precisa do Espaço em que a pessoa está; o SpaceRuntime implementa. */
/** O que o grupo mostra deste herói (a TV): classe, nível, o que a build ativa entrega e a arma. */
const lobbyHeroOf = (h: HeroV5): LobbyHero => ({
  cls: h.cls,
  level: h.level,
  caps: memberCaps(heroRunFighter(h)),
  look: gearLook(h.equipment),
});

export interface RpgHost {
  readonly serverId: string;
  gameAccess(viewer: Viewer): "ok" | "disabled" | "not_allowed";
  /** O boneco `instanceId` existe, é de treino, a pessoa pode usá-lo e está ao lado dele. */
  trainSpot(
    viewer: Viewer,
    instanceId: string,
  ): { ok: true; zone: string } | { ok: false; code: string; reason?: string };
  /** O NPC `instanceId` existe, é do tipo `kind`, a pessoa pode usá-lo e está ao lado. */
  npcSpot(
    viewer: Viewer,
    instanceId: string,
    kind: NpcKind,
  ): { ok: true } | { ok: false; code: string; reason?: string };
  /** O baú compartilhado `instanceId` existe, a pessoa pode usá-lo e está ao lado (28/11/2026). */
  chestSpot(
    viewer: Viewer,
    instanceId: string,
  ): { ok: true } | { ok: false; code: string; reason?: string };
  /** Um evento para todo mundo no Espaço (o baú mudou). */
  notifyAll(event: Record<string, unknown>): void;
  isTrainingAt(userId: string, instanceId: string): boolean;
  trainingOf(userId: string): string | null;
  /** Quantos outros treinam na mesma sala (o bônus social do Dojô, §2). */
  trainingPeers(userId: string): number;
  setTraining(userId: string, instanceId: string | null): void;
  /** O herói sob o nome no mapa e o que ele veste (null: sem herói). */
  setHero(
    userId: string,
    look: { level: number; vocation: number; gear: AvatarGear } | null,
  ): void;
  sessionOf(userId: string): SessionPort | null;
  displayName(userId: string): string;
  tvSpot(
    viewer: Viewer,
    tv: string,
  ): { ok: true; room: string } | { ok: false; code: string; reason?: string };
  lobbyCreate(
    tv: string,
    room: string,
    dungeon: string,
    member: RpgLobbyMember,
  ): LobbyResult;
  lobbyJoin(
    tv: string,
    id: string | undefined,
    member: RpgLobbyMember,
  ): LobbyResult;
  lobbyLeave(userId: string): void;
  lobbyStart(userId: string, auto?: boolean): LobbyResult;
  lobbyDisband(userId: string): LobbyResult;
  lobbyDungeon(userId: string, dungeon: string): LobbyResult;
  lobbyLoop(userId: string, on: boolean): LobbyResult;
  /** O líder pede a largada (espera quem se prepara e conta 3 s; 26/11/2026). */
  lobbyRequestStart(userId: string): LobbyResult;
  lobbyCancelStart(userId: string): LobbyResult;
  /** A ficha ou um NPC aberto (null: fechou); devolve o grupo da pessoa, se houver. */
  lobbyPrep(
    userId: string,
    what: import("@muchat/space-core/game/ot/balance").RpgPrepKind | null,
  ): Lobby | null;
  lobbyRunning(id: string, runId: string): void;
  lobbyAbort(id: string): void;
  lobbyRunEnded(
    runId: string,
    outcome: RpgRunEnd,
    levels: Record<string, number>,
    /** As regiões cujo chefe cada um pode enfrentar depois desta corrida (`RpgLobbyMember.regions`). */
    regions?: Record<string, number[]>,
  ): void;
  lobbyLoopFailed(
    id: string,
    why: import("@muchat/space-core/game/ot/balance").RpgLoopStop,
    detail?: string,
  ): void;
  isPresent(userId: string): boolean;
  /**
   * O herói trocou de classe, mexeu na build (Fase 4, D98) ou no que tem nas mãos: o grupo em que ele
   * está mostra a classe nova, o que a build ativa entrega e a arma.
   */
  lobbyHero(userId: string, hero: LobbyHero): void;
  lobbyOf(userId: string): Lobby | undefined;
  allLobbies(): Lobby[];
  sendRun(
    room: string,
    userIds: readonly string[],
    ev: Record<string, unknown>,
  ): void;
}

/**
 * A chave da previsão das poções (D140): a DG e os lutadores como entram na conta, sem o estoque de
 * poções (a previsão não olha) e com a munição limitada a `SUPPLY_AMMO_CAP`.
 */
function supplyKey(dungeon: string, fighters: readonly FighterInput[]): string {
  const shape = fighters.map((f) => ({
    ...f,
    potions: { ...f.potions, stock: 0, hpStock: 0, mpStock: 0 },
    ...(f.ammo
      ? {
          ammo: {
            ...f.ammo,
            loads: f.ammo.loads.map((l) => ({
              ...l,
              stock: Math.min(l.stock, SUPPLY_AMMO_CAP),
            })),
          },
        }
      : {}),
  }));
  return createHash("sha1")
    .update(JSON.stringify([dungeon, shape]))
    .digest("hex");
}

/** O registro que vai para quem chega no meio da corrida. */
const FEED_MAX = 40;
/** Fechamento que falhou (banco) tenta de novo depois disto. */
const SETTLE_RETRY_MS = 30_000;
const BOARD_MAX = 30;
const WATCHERS_MAX = 64;
/** O ganho por hora fica pronto por isto (abrir e fechar a aba não relê milhares de corridas). */
const STATS_CACHE_MS = 60_000;
const STATS_CACHE_MAX = 200;
/** O ranking de cada espaço fica guardado por isto (todo mundo vê o mesmo; a vitória nova apaga). */
const RANK_CACHE_MS = 30_000;
/** A previsão das poções fica guardada por grupo (D140): quantos grupos, no máximo. */
const SUPPLY_CACHE_MAX = 200;
/**
 * Uma previsão nova por grupo a cada tanto: quem troca de build sem parar não faz o servidor correr
 * uma luta por pedido. No intervalo a resposta sai sem previsão, e a tela pergunta de novo.
 */
const SUPPLY_MIN_GAP_MS = 3000;
/** Munição acima disto não muda a previsão (uma corrida não atira tanto): a chave não olha o resto. */
const SUPPLY_AMMO_CAP = 2000;
/** A carga das vitórias antigas no ranking: a versão (subir refaz) e o teto da leitura. */
const RANK_BACKFILL_VERSION = 1;
const RANK_BACKFILL_MAX = 50_000;

interface ActiveRun {
  doc: RpgRunDoc;
  /** Os quadros (null: a corrida veio de outra versão das regras; a tela fica sem a luta). */
  frames: RunFrame[] | null;
  sent: number;
  settling: boolean;
  nextTry: number;
  watchers: Set<string>;
  /** Quem saiu antes do fim (já fechou a parte dele). */
  left: Set<string>;
  /** O fechamento de quem saiu, para o resumo do fim. */
  leftEnds: Map<string, RpgRunMemberEnd>;
}

/** Comandos por pessoa: 4/s, rajada de 8. */
export const RPG_RATE = { rate: 4, burst: 8 };
const DEDUPE_IDS = 32;

/** Sorteios tirados antes da gravação: a tentativa repetida (conflito de CAS) dá o mesmo resultado. */
function drawn(n = 64): () => RandomSource {
  const xs = Array.from({ length: n }, () => randomInt(0, 2 ** 32) / 2 ** 32);
  return () => {
    let i = 0;
    return { next: () => xs[i++ % xs.length]! };
  };
}

/** A ação do herói do núcleo aplicada no documento (o herói novo no lugar). */
function apply<E extends string>(d: RpgHeroDoc, r: HeroResult<E>): RpgOutcome {
  if (!r.ok) return { ok: false, reason: r.error };
  d.hero = r.hero;
  return { ok: true };
}

/**
 * Poções e munição que o herói gastou até o segundo `sec` (para quem sai no meio). A munição sai do
 * que o quadro diz que resta (`am`, D75): o estoque da largada menos isso, repartido na ordem em que
 * o herói atira. Sem os quadros (a corrida que não pôde ser refeita depois de um restart), nada.
 */
function spentUntil(
  frames: RunFrame[] | null,
  member: number,
  sec: number,
  hero: HeroV5,
): RunSpent {
  let hp = 0;
  let mp = 0;
  let left: number | null = null;
  for (const f of frames ?? []) {
    if (f.s > sec) break;
    for (const e of f.e)
      if (e.k === "pocao" && e.a === member) e.mana ? mp++ : hp++;
    const am = f.am?.[member];
    if (am !== undefined && am >= 0) left = am;
  }
  const shots =
    left === null ? 0 : Math.max(0, ammoTotal(hero.ammo) - left);
  const ammoSpent = ammoSpend(hero.ammo, hero.ammoInUse, shots).spent;
  return {
    potionsUsed: { hp, mp },
    ammoUsed: ammoTotal(ammoSpent),
    ammoSpent,
  };
}

/** A munição que o herói `i` gastou na corrida inteira: o total e por tipo. */
function ammoSpentIn(
  result: RunResult,
  i: number,
): Pick<RunSpoils, "ammoUsed" | "ammoSpent"> {
  const ammoSpent = ammoSum(result.rooms.map((r) => r.heroes[i]?.ammoUsed));
  return { ammoUsed: ammoTotal(ammoSpent), ammoSpent };
}

export class RpgService {
  private readonly store: RpgStore;
  private readonly log: Log;
  private readonly now: () => number;
  private readonly rates: RpgRates;
  private readonly cacheMax: number;
  private readonly cache = new Map<string, RpgHeroDoc>();
  private readonly queues = new Map<string, Promise<void>>();
  private readonly buckets = new Map<string, TokenBucket>();
  private readonly recent = new Map<string, string[]>();
  private readonly delivering = new Set<string>();
  private readonly runStore: RunStore;
  private readonly records: RecordStore;
  /** O baú compartilhado de cada servidor (28/11/2026) e o último lido. */
  private readonly chests: ChestStore;
  private readonly chestCache = new Map<string, RpgChestDoc>();
  /** O ranking pronto (`rpg.rank`; global, um só para todo mundo). */
  private rank: { at: number; d: RpgRankEvent["d"] } | null = null;
  /** A previsão das poções de cada grupo (`rpg.lobby.supply`, D140) e a chave do que a gerou. */
  private readonly supply = new Map<
    string,
    { key: string; forecast: Promise<SupplyForecast | null>; at: number }
  >();
  /** Quem faz a conta da luta (no servidor de verdade, um worker: sim.ts). */
  private readonly sim: RunSimulator;
  /** O nome de um servidor do Muchat (o ranking diz de onde é cada herói). */
  private readonly serverName: (id: string) => string | null;
  /** As classes que este servidor deixa criar (as novas, só as que o operador abriu). */
  private readonly offered: readonly ClassId[];
  private readonly autoTick: boolean;
  private readonly active = new Map<string, ActiveRun>();
  /**
   * Quem está numa largada agora (entre ler os heróis e marcar a corrida): os comandos que mudam o
   * herói esperam ela sair. Sem isso, um save que chegava nesse meio respondia "ok" e a corrida
   * que acabava de sair lutava com o herói de antes (26/11/2026).
   */
  private readonly starting = new Set<string>();
  private ticker: ReturnType<typeof setInterval> | null = null;
  /** O ganho por hora já calculado, por pessoa e janela; a corrida que fecha apaga o da pessoa. */
  private readonly stats = new Map<string, { at: number; d: RpgStatsEvent["d"] }>();
  private victoryXp: ReturnType<typeof createVictoryXp> | null = null;
  private hostOf: (serverId: string) => RpgHost | null = () => null;

  constructor(deps: {
    store: RpgStore;
    log: Log;
    now?: () => number;
    rates?: RpgRates;
    cacheMax?: number;
    runStore?: RunStore;
    /** Os recordes do ranking (28/11/2026). */
    records?: RecordStore;
    /** O baú compartilhado de cada servidor (28/11/2026). */
    chests?: ChestStore;
    /** O nome de um servidor (o Stoat); sem ele, o ranking manda só o id. */
    serverName?: (id: string) => string | null;
    /**
     * As classes novas que o operador abriu (`SPACE_GAME_CLASSES`, Fase 5 do rework). Sem nada,
     * ninguém cria o herói de uma classe nova; quem já tem continua com ele.
     */
    openClasses?: readonly ClassId[];
    /** Onde a luta é calculada; sem ele, aqui mesmo (para o laço enquanto calcula). */
    sim?: RunSimulator;
    /** false nos testes: o teste chama `tickRuns()`. */
    autoTick?: boolean;
  }) {
    this.store = deps.store;
    this.log = deps.log;
    this.now = deps.now ?? Date.now;
    this.rates = deps.rates ?? DEFAULT_RPG_RATES;
    this.cacheMax = deps.cacheMax ?? 500;
    this.runStore = deps.runStore ?? new MemoryRunStore();
    this.records = deps.records ?? new MemoryRecordStore();
    this.chests = deps.chests ?? new MemoryChestStore();
    this.serverName = deps.serverName ?? (() => null);
    this.offered = offeredClasses(deps.openClasses ?? []);
    this.sim = deps.sim ?? new LocalSimulator();
    this.autoTick = deps.autoTick ?? true;
  }

  setHosts(hostOf: (serverId: string) => RpgHost | null): void {
    this.hostOf = hostOf;
  }

  /** Alguém entrou numa sala do mapa: se há corrida dessa sala, ele vê. */
  roomEntered(host: RpgHost, userId: string, room: string): void {
    const session = host.sessionOf(userId);
    if (!session) return;
    for (const run of this.active.values()) {
      if (run.doc.server !== host.serverId || run.doc.room !== room) continue;
      session.send(this.runSnapshot(run) as unknown as Record<string, unknown>);
    }
  }

  /**
   * As corridas como o grupo de cada uma (27/11/2026): na subida, o grupo que não voltou do snapshot
   * é refeito por elas antes de `resumeRuns` (o fim da corrida acha o grupo e o loop segue). Primeiro
   * as em andamento; depois as vitórias do loop que fecharam desde `endedSince` (`ended`: o grupo
   * estava no intervalo entre uma corrida e a próxima), da mais nova para a mais antiga, sem quem
   * saiu antes do fim.
   */
  async runningGroups(endedSince?: number): Promise<
    {
      id: string;
      server: string;
      tv: string;
      room: string;
      dungeon: string;
      members: RpgLobbyMember[];
      auto: boolean;
      ended?: true;
    }[]
  > {
    const running = (await this.runStore.running(RUNS_RESUME_LIMIT)).map(
      runToRules,
    );
    const ended =
      endedSince === undefined
        ? []
        : (await this.runStore.loopWinsSince(endedSince, RUNS_RESUME_LIMIT)).map(
            runToRules,
          );
    const group = (d: (typeof running)[number], isEnded: boolean) => ({
      id: d._id,
      server: d.server,
      tv: d.tv,
      room: d.room,
      dungeon: d.dungeon,
      ...(isEnded ? { ended: true as const } : {}),
      members: d.members
        .filter((m) => !(isEnded && d.left?.includes(m.userId)))
        .map((m) => ({
        user_id: m.userId,
        name: m.name,
        ...lobbyHeroOf(m.hero),
        // Quem corria o Chefe de Região já tinha a região dele (a próxima do loop confere).
        ...(regionOf(d.dungeon) !== null ? { regions: [regionOf(d.dungeon)!] } : {}),
      })),
      auto: d.auto === true,
    });
    return [
      ...running.map((d) => group(d, false)),
      ...ended.map((d) => group(d, true)),
    ];
  }

  /**
   * A carga do ranking (uma vez por versão): as vitórias que ainda estão no banco viram recordes. O
   * recorde só sobe, então repetir não estraga nada; a marca evita reler tudo a cada subida.
   */
  async backfillRecords(): Promise<{ wins: number; records: number } | null> {
    if (await this.records.backfilled(RANK_BACKFILL_VERSION)) return null;
    const wins = await this.runStore.wins(RANK_BACKFILL_MAX);
    let records = 0;
    for (const w of wins) {
      const rec = recordOf(w);
      if (rec && (await this.records.offer(rec))) records++;
    }
    await this.records.markBackfilled(RANK_BACKFILL_VERSION, this.now());
    this.rank = null;
    return { wins: wins.length, records };
  }

  /**
   * Corridas em andamento no banco (reinício, redeploy): voltam e fecham na hora certa. Todas voltam
   * de uma vez, ainda sem os quadros (quem abre o jogo já acha a dele); a luta de cada uma é refeita
   * em seguida, e quem entrou nesse meio recebe a foto de novo, com ela.
   */
  async resumeRuns(): Promise<number> {
    // A corrida que atravessou uma mudança de regra de item volta com os itens na de agora: sem isso, a
    // luta refeita sairia mais fraca que a gravada (D158: o refino da escada de 10 na de 20).
    const docs = (await this.runStore.running(RUNS_RESUME_LIMIT)).map(runToRules);
    const back = docs
      .filter((doc) => !this.active.has(doc._id))
      .map((doc) => this.activate(doc, null, 0));
    for (const run of back) {
      const { doc } = run;
      const gone = () => run.settling || this.active.get(doc._id) !== run;
      if (gone()) continue;
      const frames = await this.replay(doc);
      if (!frames || gone()) continue;
      const sec = Math.floor((this.now() - doc.started_at) / 1000);
      run.sent = Math.max(0, Math.min(sec, doc.seconds));
      run.frames = frames;
      this.hostOf(doc.server)?.sendRun(
        doc.room,
        [...doc.members.map((m) => m.userId), ...run.watchers],
        this.runSnapshot(run) as unknown as Record<string, unknown>,
      );
    }
    return back.length;
  }

  stopRuns(): void {
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
  }

  /** Um segundo das corridas: manda os quadros que chegaram e fecha a que acabou. */
  tickRuns(): Promise<void> {
    const now = this.now();
    const settling: Promise<void>[] = [];
    for (const run of [...this.active.values()]) {
      if (now >= run.doc.ends_at) {
        if (!run.settling && now >= run.nextTry)
          settling.push(this.settleRunDoc(run));
        continue;
      }
      if (!run.frames) continue;
      const sec = Math.min(
        Math.floor((now - run.doc.started_at) / 1000),
        run.frames.length,
      );
      if (sec <= run.sent) continue;
      const frames = run.frames.slice(run.sent, sec);
      run.sent = sec;
      const ev: RpgRunTickEvent = {
        v: 1,
        t: "rpg.run.tick",
        d: { id: run.doc._id, frames },
      };
      this.hostOf(run.doc.server)?.sendRun(
        run.doc.room,
        [...run.doc.members.map((h) => h.userId), ...run.watchers],
        ev as unknown as Record<string, unknown>,
      );
    }
    if (this.active.size === 0) this.stopRuns();
    return Promise.all(settling).then(() => undefined);
  }

  activeRuns(): RpgRunDoc[] {
    return [...this.active.values()].map((r) => r.doc);
  }

  /** Entrada do gateway: comando já validado pelo zod. Responde na mesma sessão. */
  handle(session: SessionPort, host: RpgHost, cmd: RpgCommand): void {
    const userId = session.viewer.user._id;
    const fail = (code: string, reason?: string) =>
      session.send({
        v: 1,
        t: "error",
        re: cmd.id,
        d: { code, ...(reason ? { reason } : {}) },
      });
    if (this.bucketOf(userId).take(this.now()) !== "ok")
      return fail("rate_limited");
    const access = host.gameAccess(session.viewer);
    if (access === "disabled") return fail("game_disabled");
    if (access === "not_allowed") return fail("not_allowed");
    this.enqueue(
      userId,
      () => this.run(session, host, cmd),
      () => fail("internal"),
    );
  }

  /** O runtime avisa que a pessoa saiu de perto do boneco: o treino fecha agora (credita). */
  trainingLeft(host: RpgHost, userId: string): void {
    this.enqueue(
      userId,
      async () => {
        const peers = host.trainingPeers(userId);
        const out = await this.mutate(userId, null, (d) =>
          closeDojo(d, this.now(), peers)
            ? { ok: true }
            : { ok: false, reason: "no_training" },
        );
        if (out && "doc" in out)
          this.push(host.sessionOf(userId), out.doc, undefined, host);
      },
      () => undefined,
    );
  }

  /** Alguém entrou no mapa: o nível do herói aparece sob o nome. */
  avatarJoined(host: RpgHost, userId: string): void {
    this.enqueue(
      userId,
      async () => {
        const doc = await this.load(userId);
        const at = host.trainingOf(userId);
        const t = doc?.dojo;
        if (
          at !== null &&
          (!t || t.server !== host.serverId || t.instance !== at)
        )
          host.setTraining(userId, null);
        host.setHero(userId, doc ? heroLook(doc) : null);
      },
      () => undefined,
    );
  }

  async idle(userId: string): Promise<void> {
    await this.queues.get(userId);
  }

  /** Esquece o herói do cache (o próximo comando lê do banco): testes e suporte que editaram o banco. */
  forget(userId: string): void {
    this.cache.delete(userId);
  }

  private enqueue(
    userId: string,
    job: () => Promise<void>,
    onError: () => void,
  ) {
    const prev = this.queues.get(userId) ?? Promise.resolve();
    const next = prev
      .then(job)
      .catch((err) => {
        this.log.error("rpg command failed", { err: String(err) });
        onError();
      })
      .finally(() => {
        if (this.queues.get(userId) === next) this.queues.delete(userId);
      });
    this.queues.set(userId, next);
  }

  private async run(
    session: SessionPort,
    host: RpgHost,
    cmd: RpgCommand,
  ): Promise<void> {
    const userId = session.viewer.user._id;
    const now = this.now();
    const fail = (code: string, reason?: string) =>
      session.send({
        v: 1,
        t: "error",
        re: cmd.id,
        d: { code, ...(reason ? { reason } : {}) },
      });
    /**
     * Uma ação do herói, gravada e respondida com o estado. Na corrida, só o que mexe no poder do
     * herói espera (`POWER`, 28/11/2026); antes era o contrário (tudo esperava, menos o Mercador).
     * Nunca no meio de uma largada.
     */
    const act = async (
      fn: (d: RpgHeroDoc) => RpgOutcome,
      log?: string,
      power = FREE,
    ) => {
      if (this.starting.has(userId))
        return fail("rpg_invalid", "run_starting");
      const out = await this.mutate(userId, null, (d) =>
        power && inRun(d, this.now())
          ? { ok: false, reason: "in_run" }
          : fn(d),
      );
      if (!out) return fail("rpg_invalid", "no_hero");
      if ("reason" in out) return fail("rpg_invalid", out.reason);
      this.remember(userId, cmd.id);
      if (log)
        this.log.info(log, { server: host.serverId, user: userId, cmd: cmd.t });
      // D98: o que mexe no poder do herói pode mexer no que a build entrega; quem está num grupo
      // leva a leitura nova para a TV. O Ferreiro muda a peça vestida (o refino, a Suprema).
      if ((power || cmd.t.startsWith("rpg.smith")) && host.lobbyOf(userId))
        host.lobbyHero(userId, lobbyHeroOf(out.doc.hero));
      return this.push(session, out.doc, cmd.id, host);
    };
    /** Na corrida, a peça vestida não passa pelo Ferreiro (mexe no poder); a da mochila passa. */
    const wornInRun = (d: RpgHeroDoc, uid: string) =>
      inRun(d, this.now()) && isWorn(d.hero, uid);
    const near = (instance: string, kind: NpcKind) => {
      const spot = host.npcSpot(session.viewer, instance, kind);
      if (!spot.ok) {
        fail(spot.code, spot.reason);
        return false;
      }
      return true;
    };

    // Reenvio de um comando já aplicado (reconexão): devolve o estado, não age de novo.
    if (
      cmd.t !== "rpg.open" &&
      !cmd.t.startsWith("rpg.lobby.") &&
      this.recent.get(userId)?.includes(cmd.id)
    )
      return this.push(session, await this.load(userId), cmd.id, host);

    switch (cmd.t) {
      case "rpg.open": {
        const cur = await this.load(userId);
        // Treino no Dojô que o runtime não vê mais (reconexão, reinício, outro servidor): fecha agora.
        const stale =
          cur?.dojo &&
          (cur.dojo.server !== host.serverId ||
            !host.isTrainingAt(userId, cur.dojo.instance));
        if (!cur || !stale) {
          this.push(session, cur, cmd.id, host);
          return this.sendOwnRun(session, cur);
        }
        const out = await this.mutate(userId, null, (d) =>
          closeDojo(d, now, 0)
            ? { ok: true }
            : { ok: false, reason: "no_training" },
        );
        host.setTraining(userId, null);
        return this.push(
          session,
          out && "doc" in out ? out.doc : await this.load(userId),
          cmd.id,
          host,
        );
      }
      case "rpg.class": {
        // Jogador novo (D34): escolhe a classe uma vez; quem já tem herói não troca por aqui.
        if (await this.load(userId)) return fail("rpg_invalid", "has_hero");
        if (!this.offered.includes(cmd.d.cls))
          return fail("rpg_invalid", "class_locked");
        const out = await this.mutate(
          userId,
          (t) => newRpgHero(userId, cmd.d.cls, t, randomUUID),
          () => ({ ok: true }),
        );
        if (!out) return fail("conflict");
        if ("reason" in out) return fail("rpg_invalid", out.reason);
        this.remember(userId, cmd.id);
        this.log.info("rpg hero created", {
          server: host.serverId,
          user: userId,
          cls: cmd.d.cls,
        });
        return this.push(session, out.doc, cmd.id, host);
      }
      case "rpg.dojo.start": {
        const spot = host.trainSpot(session.viewer, cmd.d.instance);
        if (!spot.ok) return fail(spot.code, spot.reason);
        const where = {
          instance: cmd.d.instance,
          server: host.serverId,
          zone: spot.zone,
        };
        // Troca de boneco: o treino anterior fecha com os colegas dele.
        const peers = host.trainingPeers(userId);
        const out = await this.mutate(userId, null, (d) =>
          openDojo(d, where, now, peers),
        );
        if (!out) return fail("rpg_invalid", "no_hero");
        if ("reason" in out) return fail("rpg_invalid", out.reason);
        host.setTraining(userId, cmd.d.instance);
        this.remember(userId, cmd.id);
        return this.push(session, out.doc, cmd.id, host);
      }
      case "rpg.dojo.stop": {
        const peers = host.trainingPeers(userId);
        const out = await this.mutate(userId, null, (d) =>
          closeDojo(d, now, peers)
            ? { ok: true }
            : { ok: false, reason: "no_training" },
        );
        host.setTraining(userId, null);
        if (!out || "reason" in out)
          return this.push(session, await this.load(userId), cmd.id, host);
        this.remember(userId, cmd.id);
        return this.push(session, out.doc, cmd.id, host);
      }
      // Na corrida (28/11/2026, o dono: "não quero mais bloqueio pra nada enquanto uma corrida
      // acontece, exceção para as coisas que mexem no poder do herói"): atributos, habilidades,
      // equipar e tirar, o Mestre, a troca de classe e o Ferreiro numa peça vestida esperam (`POWER`).
      // O resto (mochila, cofre, Mercador, Mula, poções) vale: a corrida saiu com o herói da largada.
      case "rpg.attrs":
        return act((d) => apply(d, raiseAttributes(d.hero, cmd.d.add)), undefined, POWER);
      case "rpg.skill.spend":
        return act(
          (d) => apply(d, spendSkillPoint(d.hero, cmd.d.skill, cmd.d.target)),
          undefined,
          POWER,
        );
      case "rpg.build.spend":
        return act(
          (d) => apply(d, spendBuildPoints(d.hero, cmd.d.targets)),
          undefined,
          POWER,
        );
      case "rpg.build.swap":
        return act((d) => apply(d, swapBuild(d.hero, cmd.d.to)), undefined, POWER);
      case "rpg.build.hold":
        return act((d) => apply(d, setBurstHold(d.hero, cmd.d.hold)), undefined, POWER);
      case "rpg.build.goal":
        // O objetivo é preferência do automático: não mexe na luta, então vale na corrida.
        return act((d) => apply(d, setBuildGoal(d.hero, cmd.d.goal)));
      case "rpg.skill.slots":
        return act((d) => apply(d, setSkillSlots(d.hero, cmd.d.slots)), undefined, POWER);
      case "rpg.skill.ai":
        return act(
          (d) => apply(d, setSkillAi(d.hero, cmd.d.skill, cmd.d.conditions)),
          undefined,
          POWER,
        );
      case "rpg.master": {
        if (!near(cmd.d.npc, "mestre")) return;
        return act(
          (d) =>
            apply(
              d,
              cmd.d.action === "evoluir"
                ? evolveTier(d.hero)
                : cmd.d.action === "redistribuir-atributos"
                  ? respecAttributes(d.hero)
                  : cmd.d.action === "abrir-build"
                    ? buyBuildSlot(d.hero)
                    : respecSkills(d.hero),
            ),
          "rpg master",
          POWER,
        );
      }
      case "rpg.hero.switch": {
        // Um herói por classe (28/11/2026): a tela Classes troca de qualquer lugar do Espaço. O treino
        // no Dojô fecha antes (com os colegas), como na largada.
        const cur = (await this.load(userId))?.hero;
        const from = cur?.cls;
        // Classe nova que o operador não abriu: só troca para ela quem já tem o herói dela.
        if (
          cur &&
          cmd.d.cls !== cur.cls &&
          !cur.roster?.[cmd.d.cls] &&
          !this.offered.includes(cmd.d.cls)
        )
          return fail("rpg_invalid", "class_locked");
        const peers = host.trainingPeers(userId);
        let created = false;
        let closed = false;
        await act(
          (d) => {
            closed = closeDojo(d, now, peers);
            const r = switchClass(d.hero, cmd.d.cls, randomUUID);
            if (r.ok) created = r.created;
            return apply(d, r);
          },
          undefined,
          POWER,
        );
        if (closed) host.setTraining(userId, null);
        const doc = await this.load(userId);
        if (doc && doc.hero.cls === cmd.d.cls && from !== cmd.d.cls) {
          this.log.info("rpg hero switch", {
            server: host.serverId,
            user: userId,
            from,
            to: cmd.d.cls,
            created,
            // `level` é o campo do log (info/warn): o nível do herói vai em outro nome.
            hero_level: doc.hero.level,
          });
          host.lobbyHero(userId, lobbyHeroOf(doc.hero));
        }
        return;
      }
      case "rpg.equip":
        return act((d) => apply(d, equipItem(d.hero, cmd.d.uid)), undefined, POWER);
      case "rpg.unequip":
        return act((d) => apply(d, unequipItem(d.hero, cmd.d.slot)), undefined, POWER);
      case "rpg.autoequip":
        // Ligar e desligar o "escolher o melhor" vale na corrida; aplicar troca o que está vestido.
        return act(
          (d) => {
            if (cmd.d.on !== undefined)
              d.hero = { ...d.hero, autoEquip: cmd.d.on };
            return cmd.d.apply ? apply(d, autoEquipBag(d.hero)) : { ok: true };
          },
          undefined,
          cmd.d.apply ? POWER : FREE,
        );
      case "rpg.discard":
        return act((d) => apply(d, discardItem(d.hero, cmd.d.uid)));
      case "rpg.supplies":
        return act((d) => {
          d.hero = { ...d.hero, supplies: { hp: cmd.d.hp, mp: cmd.d.mp } };
          return { ok: true };
        });
      case "rpg.belt":
        return act((d) => apply(d, setBelt(d.hero, cmd.d.kind, cmd.d.size)));
      case "rpg.ammo":
        return act((d) => apply(d, setAmmo(d.hero, cmd.d.grade)));
      case "rpg.shop.buy": {
        if (!near(cmd.d.npc, "mercador")) return;
        const b = cmd.d.buy;
        const roll = drawn();
        // Item novo vai para a mochila e vale na corrida desde 28/11/2026 (antes, só consumível).
        return act((d) =>
          apply(
            d,
            b.kind === "item"
              ? buyCommonItem(d.hero, b.base, randomUUID, roll())
              : b.kind === "pocao"
                ? buyPotions(d.hero, b.type, b.size, b.count)
                : buyAmmo(d.hero, b.grade, b.packs),
          ),
        );
      }
      case "rpg.shop.sell": {
        if (!near(cmd.d.npc, "mercador")) return;
        // Da mochila: o que está vestido não se vende.
        return act((d) =>
          apply(d, sellItem(d.hero, cmd.d.uid, cmd.d.confirm ?? false)),
        );
      }
      case "rpg.shop.sell.many": {
        if (!near(cmd.d.npc, "mercador")) return;
        return act((d) =>
          apply(d, sellItems(d.hero, cmd.d.uids, cmd.d.confirm ?? false)),
        );
      }
      case "rpg.smith.dismantle.many": {
        if (!near(cmd.d.npc, "ferreiro")) return;
        return act((d) => apply(d, dismantleItems(d.hero, cmd.d.uids)), "rpg smith");
      }
      case "rpg.smith": {
        if (!near(cmd.d.npc, "ferreiro")) return;
        const roll = drawn();
        // Refinar e reforjar a peça vestida mexem no poder e esperam a corrida; da mochila, valem
        // (28/11/2026). Desmontar é só da mochila.
        return act(
          (d) =>
            cmd.d.action !== "desmontar" && wornInRun(d, cmd.d.uid)
              ? { ok: false, reason: "in_run_worn" }
              : apply(
                  d,
                  cmd.d.action === "refinar"
                    ? refineItem(d.hero, cmd.d.uid, roll(), cmd.d.protect ?? false)
                    : cmd.d.action === "reforjar"
                      ? reforgeItem(d.hero, cmd.d.uid, roll(), cmd.d.locks ?? [])
                      : dismantleItem(d.hero, cmd.d.uid),
                ),
          "rpg smith",
        );
      }
      case "rpg.smith.perk": {
        if (!near(cmd.d.npc, "ferreiro")) return;
        const roll = drawn();
        // O perk muda a skill: na peça vestida, só depois da corrida; na da mochila, já.
        return act(
          (d) =>
            wornInRun(d, cmd.d.uid)
              ? { ok: false, reason: "in_run_worn" }
              : apply(d, rerollPerk(d.hero, cmd.d.uid, cmd.d.slot ?? 0, roll())),
          "rpg smith",
        );
      }
      case "rpg.smith.supreme": {
        if (!near(cmd.d.npc, "ferreiro")) return;
        const roll = drawn();
        // A Suprema muda a arma: com a base vestida, só depois da corrida (as outras saem da mochila).
        return act(
          (d) =>
            wornInRun(d, cmd.d.base)
              ? { ok: false, reason: "in_run_worn" }
              : apply(d, forgeSupreme(d.hero, cmd.d.base, cmd.d.uids, roll())),
          "rpg smith",
        );
      }
      // O Banqueiro (de volta em 28/11/2026): o cofre da conta, só de itens. Vale na corrida.
      case "rpg.vault.many": {
        if (!near(cmd.d.npc, "cofre")) return;
        return act((d) =>
          apply(d, vaultMoveMany(d.hero, cmd.d.action, cmd.d.uids)),
        );
      }
      // A Mula: a transferência para outra pessoa. Vale na corrida desde 28/11/2026.
      case "rpg.bank.transfer": {
        if (!near(cmd.d.npc, "banqueiro")) return;
        // Para quem está neste Espaço agora e já tem herói.
        if (!host.sessionOf(cmd.d.to)) return fail("rpg_invalid", "not_here");
        const target = await this.load(cmd.d.to);
        if (!target) return fail("rpg_invalid", "no_hero");
        const me = await this.load(userId);
        if (!me) return fail("rpg_invalid", "no_hero");
        const items = cmd.d.uids
          .map((u) => me.hero.bag.find((x) => x.uid === u))
          .filter((x): x is OwnedItem => !!x);
        if (items.length !== cmd.d.uids.length)
          return fail("rpg_invalid", "item-nao-encontrado");
        const plan = planTransfer({
          from: userId,
          to: cmd.d.to,
          gold: cmd.d.gold,
          items,
          balance: me.hero.gold,
          confirmations: cmd.d.confirmations,
        });
        if (!plan.ok) return fail("rpg_invalid", plan.error);
        const t: RpgTransfer = {
          id: randomUUID(),
          to: cmd.d.to,
          gold: cmd.d.gold,
          items,
          at: now,
        };
        const out = await this.mutate(userId, null, (d) =>
          transferOut(d, t, now),
        );
        if (!out) return fail("rpg_invalid", "no_hero");
        if ("reason" in out) return fail("rpg_invalid", out.reason);
        this.remember(userId, cmd.id);
        this.push(session, out.doc, cmd.id, host);
        this.log.info("rpg transfer out", {
          id: t.id,
          gold: t.gold,
          items: t.items.length,
          fee: plan.plan.fee,
        });
        this.deliver(out.doc, host);
        return;
      }
      case "rpg.lobby.create":
      case "rpg.lobby.join": {
        const spot = host.tvSpot(session.viewer, cmd.d.tv);
        if (!spot.ok) return fail(spot.code, spot.reason);
        const doc = await this.load(userId);
        if (!doc) return fail("rpg_invalid", "no_hero");
        if (inRun(doc, now)) return fail("rpg_invalid", "in_run");
        const member: RpgLobbyMember = {
          user_id: userId,
          name: host.displayName(userId),
          ...lobbyHeroOf(doc.hero),
          regions: bossRegions(doc.cleared ?? []),
        };
        const res =
          cmd.t === "rpg.lobby.create"
            ? host.lobbyCreate(cmd.d.tv, spot.room, cmd.d.dungeon, member)
            : host.lobbyJoin(cmd.d.tv, cmd.d.id, member);
        if (!res.ok) return fail("rpg_invalid", res.reason);
        return session.send({
          v: 1,
          t: "rpg.lobby",
          re: cmd.id,
          d: {
            tv: res.lobby.tv,
            id: res.lobby.id,
            lobby: lobbyView(res.lobby),
          },
        });
      }
      case "rpg.lobby.dungeon":
      case "rpg.lobby.loop": {
        const res =
          cmd.t === "rpg.lobby.dungeon"
            ? host.lobbyDungeon(userId, cmd.d.dungeon)
            : host.lobbyLoop(userId, cmd.d.on);
        if (!res.ok) return fail("rpg_invalid", res.reason);
        return session.send({
          v: 1,
          t: "rpg.lobby",
          re: cmd.id,
          d: {
            tv: res.lobby.tv,
            id: res.lobby.id,
            lobby: lobbyView(res.lobby),
          },
        });
      }
      case "rpg.lobby.leave": {
        if (cmd.d?.disband) {
          const res = host.lobbyDisband(userId);
          if (!res.ok) return fail("rpg_invalid", res.reason);
        } else host.lobbyLeave(userId);
        return session.send({
          v: 1,
          t: "rpg.lobby",
          re: cmd.id,
          d: { tv: "", lobby: null },
        });
      }
      case "rpg.lobby.start": {
        // A largada fica pedida (26/11/2026): espera quem está na ficha ou num NPC, conta 3 s e
        // sai pelo tique do runtime (`launchDue`). O que dá para conferir já, confere aqui.
        if (cmd.d?.cancel) {
          const res = host.lobbyCancelStart(userId);
          if (!res.ok) return fail("rpg_invalid", res.reason);
          return session.send({
            v: 1,
            t: "rpg.lobby",
            re: cmd.id,
            d: { tv: res.lobby.tv, id: res.lobby.id, lobby: lobbyView(res.lobby) },
          });
        }
        const peek = host.lobbyOf(userId);
        if (peek && peek.leader === userId) {
          const dg = dungeonById(peek.dungeon);
          if (!dg) return fail("rpg_invalid", "unknown_dungeon");
          if (
            peek.members.length < dg.party.min ||
            peek.members.length > dg.party.max
          )
            return fail("rpg_invalid", "party_size");
          if (
            dg.kind === "regional" &&
            peek.members.some((m) => !(m.regions ?? []).includes(dg.region.index))
          )
            return fail("rpg_invalid", "region");
        }
        const res = host.lobbyRequestStart(userId);
        if (!res.ok) return fail("rpg_invalid", res.reason);
        return session.send({
          v: 1,
          t: "rpg.lobby",
          re: cmd.id,
          d: { tv: res.lobby.tv, id: res.lobby.id, lobby: lobbyView(res.lobby) },
        });
      }
      case "rpg.lobby.prep": {
        const lobby = host.lobbyPrep(userId, cmd.d.what);
        return session.send({
          v: 1,
          t: "rpg.lobby",
          re: cmd.id,
          d: lobby
            ? { tv: lobby.tv, id: lobby.id, lobby: lobbyView(lobby) }
            : { tv: "", lobby: null, none: true },
        });
      }
      case "rpg.lobby.supply":
        return this.sendSupply(session, host, userId, cmd.id);
      case "rpg.run.leave":
        return this.leaveRun(session, host, cmd.id);
      case "rpg.run.watch": {
        const run = this.active.get(cmd.d.id);
        if (!run || run.doc.server !== host.serverId || run.settling)
          return fail("rpg_invalid", "no_run");
        if (run.watchers.size < WATCHERS_MAX) run.watchers.add(userId);
        return session.send({
          ...(this.runSnapshot(run) as unknown as Record<string, unknown>),
          re: cmd.id,
        });
      }
      case "rpg.stats":
        return this.sendStats(session, userId, cmd.d.days, cmd.id);
      case "rpg.rank":
        return this.sendRank(session, cmd.id);
      // O baú compartilhado (28/11/2026): ver, pôr e pegar, ao lado de um baú do mapa. Pôr e pegar
      // valem na corrida, como vender: só mexem na mochila, e a corrida saiu com o herói da largada.
      case "rpg.chest":
      case "rpg.chest.put":
      case "rpg.chest.take":
      case "rpg.chest.gold": {
        const spot = host.chestSpot(session.viewer, cmd.d.chest);
        if (!spot.ok) return fail(spot.code, spot.reason);
        if (cmd.t === "rpg.chest") {
          const c = await this.inQueue(chestKey(host.serverId), () =>
            this.loadChest(host.serverId),
          );
          return session.send(
            chestEvent(
              c ?? newChest(host.serverId, now),
              this.now(),
              cmd.id,
            ) as unknown as Record<string, unknown>,
          );
        }
        if (this.starting.has(userId))
          return fail("rpg_invalid", "run_starting");
        if (cmd.t === "rpg.chest.gold")
          return cmd.d.gold > 0
            ? this.chestPut(session, host, cmd.id, [], false, cmd.d.gold)
            : this.chestTake(session, host, cmd.id, [], -cmd.d.gold);
        return cmd.t === "rpg.chest.put"
          ? this.chestPut(session, host, cmd.id, cmd.d.uids, cmd.d.confirm ?? false)
          : this.chestTake(session, host, cmd.id, cmd.d.uids);
      }
      case "rpg.board": {
        const runs: RpgBoardRun[] = [];
        for (const r of this.active.values()) {
          if (r.doc.server !== host.serverId || runs.length >= BOARD_MAX)
            continue;
          runs.push({
            id: r.doc._id,
            dungeon: r.doc.dungeon,
            room: r.doc.room,
            tv: r.doc.tv,
            started_at: r.doc.started_at,
            ends_at: r.doc.ends_at,
            members: r.doc.members.map((m) => ({
              user_id: m.userId,
              name: m.name,
              cls: m.hero.cls,
              level: m.hero.level,
            })),
          });
        }
        const lobbies = host
          .allLobbies()
          .filter((l) => l.state !== "running")
          .slice(0, BOARD_MAX)
          .map(lobbyView);
        const ev: RpgBoardEvent = {
          v: 1,
          t: "rpg.board",
          re: cmd.id,
          d: { lobbies, runs },
        };
        return session.send(ev as unknown as Record<string, unknown>);
      }
    }
  }

  /**
   * O ganho por hora do herói em cada DG (a aba "Ganho" do medidor): as corridas fechadas da janela,
   * do cache se for de menos de um minuto. A leitura tem teto (`GAIN_MAX_RUNS`, as mais novas).
   */
  private async sendStats(
    session: SessionPort,
    userId: string,
    days: 1 | 7,
    re: string,
  ): Promise<void> {
    const now = this.now();
    const key = `${userId}:${days}`;
    let hit = this.stats.get(key);
    if (!hit || now - hit.at > STATS_CACHE_MS) {
      const since = now - days * 86_400_000;
      const { rows, capped } = await this.runStore.gainRows(
        userId,
        since,
        GAIN_MAX_RUNS,
      );
      this.victoryXp ??= createVictoryXp();
      const g = gainByDungeon(rows, {
        victoryXp: this.victoryXp,
        rate: this.rates.exp,
      });
      hit = {
        at: now,
        d: {
          days,
          since: capped ? (rows.at(-1)?.startedAt ?? since) : since,
          runs: g.runs,
          capped,
          lead_s: Math.round(g.leadSeconds * 10) / 10,
          dungeons: g.dungeons.map((x) => ({
            dungeon: x.dungeon,
            runs: x.runs,
            wins: x.wins,
            deaths: x.deaths,
            run_s: x.runSeconds,
            cycle_s: Math.round(x.cycleSeconds),
            xp: x.xp,
            job_xp: x.jobXp,
            gold: x.gold,
          })),
        },
      };
      if (this.stats.size >= STATS_CACHE_MAX)
        this.stats.delete(this.stats.keys().next().value!);
      this.stats.set(key, hit);
    }
    const ev: RpgStatsEvent = { v: 1, t: "rpg.stats", re, d: hit.d };
    session.send(ev as unknown as Record<string, unknown>);
  }

  /** O ranking de todos os servidores: o top 10 sozinho e em grupo (do cache por `RANK_CACHE_MS`). */
  private async sendRank(session: SessionPort, re: string): Promise<void> {
    const now = this.now();
    let hit = this.rank;
    if (!hit || now - hit.at > RANK_CACHE_MS) {
      const [solo, grupo] = await Promise.all([
        this.records.top("solo", RANK_TOP),
        this.records.top("grupo", RANK_TOP),
      ]);
      const row = (r: (typeof solo)[number]) => rankRow(r, this.serverName);
      hit = { at: now, d: { solo: solo.map(row), grupo: grupo.map(row) } };
      this.rank = hit;
    }
    const ev: RpgRankEvent = { v: 1, t: "rpg.rank", re, d: hit.d };
    session.send(ev as unknown as Record<string, unknown>);
  }

  /**
   * As poções que a próxima corrida pede de cada herói do grupo de quem pergunta (D140). A conta é
   * uma corrida no modo esperado, o custo de uma largada, e fica guardada por grupo: só é refeita
   * quando o grupo, a DG ou a build de alguém muda (o estoque não entra na chave), e no máximo uma
   * vez a cada `SUPPLY_MIN_GAP_MS` por grupo. Os outros heróis
   * vêm do cache, sem fila e sem banco: quem pergunta já está na fila dele, e esperar a fila de outro
   * travaria dois pedidos cruzados. Herói fora do cache: a resposta sai sem previsão e a leitura
   * dele fica pedida para a próxima.
   */
  private async sendSupply(
    session: SessionPort,
    host: RpgHost,
    userId: string,
    re: string,
  ): Promise<void> {
    const send = (d: RpgSupplyEvent["d"]) => {
      const ev: RpgSupplyEvent = { v: 1, t: "rpg.supply", re, d };
      session.send(ev as unknown as Record<string, unknown>);
    };
    const lobby = host.lobbyOf(userId);
    const dungeon = lobby ? dungeonById(lobby.dungeon) : undefined;
    if (!lobby || !dungeon)
      return send({ dungeon: null, won: false, you: userId, members: [] });
    const lobbyId = lobby.id;
    const members = lobby.members.map((m) => m.user_id);
    const mine = await this.load(userId);
    const heroes = members.map((id) => {
      const doc = id === userId ? mine : this.peek(id);
      if (!doc && id !== userId)
        this.enqueue(
          id,
          async () => void (await this.load(id)),
          () => undefined,
        );
      return doc ? runHeroCopy(doc.hero) : null;
    });
    let forecast: SupplyForecast | null = null;
    if (heroes.every((h) => h !== null)) {
      const fighters = heroes.map((h) => heroRunFighter(h!));
      const key = supplyKey(dungeon.id, fighters);
      const hit = this.supply.get(lobbyId);
      const now = this.now();
      if (hit && hit.key === key) forecast = await hit.forecast;
      else if (!hit || now - hit.at >= SUPPLY_MIN_GAP_MS) {
        // Guardada antes de ficar pronta: quem do grupo perguntar nesse meio espera a mesma conta.
        const entry = {
          key,
          at: now,
          forecast: this.sim.supply(dungeon.id, fighters).catch((err) => {
            this.log.warn("rpg supply forecast failed", {
              dungeon: dungeon.id,
              err: String(err),
            });
            // Sem previsão desta vez; a mesma build tenta de novo depois do intervalo.
            entry.key = "";
            return null;
          }),
        };
        this.supply.delete(lobbyId);
        if (this.supply.size >= SUPPLY_CACHE_MAX)
          this.supply.delete(this.supply.keys().next().value!);
        this.supply.set(lobbyId, entry);
        forecast = await entry.forecast;
      }
    }
    send({
      dungeon: dungeon.id,
      won: forecast?.won ?? false,
      you: userId,
      members: members.map((id, i) => {
        const h = heroes[i];
        return {
          user_id: id,
          hp: h ? h.potions.hp[h.belt.hp] : 0,
          mp: h ? h.potions.mp[h.belt.mp] : 0,
          need: (h && forecast?.need[i]) || null,
        };
      }),
    });
  }

  /** O herói se estiver no cache, sem banco e sem fila: só para quem consulta e não grava. */
  private peek(userId: string): RpgHeroDoc | null {
    const hit = this.cache.get(userId);
    return hit && hit.cleared !== undefined ? hit : null;
  }

  private forgetStats(userId: string) {
    for (const days of [1, 7]) this.stats.delete(`${userId}:${days}`);
  }

  /**
   * Lê, aplica e grava com CAS (uma nova tentativa se outro processo gravou antes). `create`: sem
   * herói, nasce um (só o `rpg.class`). Devolve o documento gravado, o motivo da recusa, ou null se
   * não há herói (e não cria) ou o conflito persistiu.
   */
  private async mutate(
    userId: string,
    create: ((now: number) => RpgHeroDoc) | null,
    fn: (d: RpgHeroDoc) => RpgOutcome,
  ): Promise<{ doc: RpgHeroDoc } | { reason: string } | null> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const cur = await this.load(userId, attempt > 0);
      const now = this.now();
      if (!cur && !create) return null;
      const next = cur ? structuredClone(cur) : create!(now);
      const out = fn(next);
      if (!out.ok) return { reason: out.reason };
      next.updated_at = now;
      if (rpgDocBytes(next) > RPG_DOC_MAX_BYTES) {
        this.log.error("rpg hero too large", { bytes: rpgDocBytes(next) });
        return { reason: "too_large" };
      }
      if (!cur) {
        if (await this.store.create(next)) {
          this.keep(next);
          return { doc: next };
        }
      } else {
        next.rev = cur.rev + 1;
        if (await this.store.save(next, cur.rev)) {
          this.keep(next);
          return { doc: next };
        }
      }
      this.cache.delete(userId);
    }
    return null;
  }

  /**
   * A contagem da largada acabou (pedida pelo líder ou pelo loop): na fila do líder, lê e confere
   * todos e solta a corrida. Se não der, a largada desiste e todos veem o motivo.
   */
  launchDue(
    host: RpgHost,
    leader: string,
    lobbyId: string,
    auto = true,
  ): void {
    this.enqueue(
      leader,
      async () => {
        const lobby = host.lobbyOf(leader);
        if (!lobby || lobby.id !== lobbyId || lobby.leader !== leader) {
          if (lobby?.id === lobbyId) host.lobbyLoopFailed(lobbyId, "leader_left");
          return;
        }
        if (!lobby.members.some((m) => host.isPresent(m.user_id))) {
          host.lobbyLoopFailed(lobbyId, "offline");
          return;
        }
        const started = await this.startRun(host, leader, auto);
        if (!started.ok) {
          host.lobbyLoopFailed(
            lobbyId,
            "start_failed",
            started.reason ?? started.code,
          );
          this.log.info("rpg lobby loop stopped", {
            server: host.serverId,
            tv: lobby.tv,
            reason: started.reason ?? started.code,
          });
        }
      },
      () => host.lobbyLoopFailed(lobbyId, "start_failed", "internal"),
    );
  }

  /**
   * O líder começa. Lê e valida todos, simula a corrida inteira com a semente do servidor, fora do
   * laço principal quando há worker (os quadros
   * da tela e o que cada um leva: XP com a taxa, ouro, itens já com id, minério, pedras,
   * poções e munição), fecha o grupo (só se ele não mudou enquanto os heróis eram lidos e a luta era
   * calculada), grava a corrida e marca cada herói.
   */
  private async startRun(
    host: RpgHost,
    userId: string,
    auto = false,
  ): Promise<
    | { ok: true; res: Extract<LobbyResult, { ok: true }> }
    | { ok: false; code: string; reason?: string }
  > {
    const peek = host.lobbyOf(userId);
    if (!peek) return { ok: false, code: "rpg_invalid", reason: "no_lobby" };
    if (peek.leader !== userId)
      return { ok: false, code: "rpg_invalid", reason: "not_leader" };
    const dungeon = dungeonById(peek.dungeon);
    if (!dungeon)
      return { ok: false, code: "rpg_invalid", reason: "unknown_dungeon" };
    const members = peek.members.map((m) => ({ ...m }));
    if (
      members.length < dungeon.party.min ||
      members.length > dungeon.party.max
    )
      return { ok: false, code: "rpg_invalid", reason: "party_size" };
    // Ninguém do grupo muda o herói daqui até a marca da corrida; o comando que já estava na fila
    // de alguém termina antes da leitura (lida na fila de cada um).
    const mine = members
      .map((m) => m.user_id)
      .filter((id) => !this.starting.has(id));
    for (const id of mine) this.starting.add(id);
    try {
      return await this.startRunLocked(host, userId, auto, peek, members);
    } finally {
      for (const id of mine) this.starting.delete(id);
    }
  }

  private async startRunLocked(
    host: RpgHost,
    userId: string,
    auto: boolean,
    peek: Lobby,
    members: Lobby["members"],
  ): Promise<
    | { ok: true; res: Extract<LobbyResult, { ok: true }> }
    | { ok: false; code: string; reason?: string }
  > {
    const dungeon = dungeonById(peek.dungeon)!;
    const docs = await Promise.all(
      members.map((m) =>
        m.user_id === userId
          ? this.load(m.user_id, true)
          : this.inQueue(m.user_id, () => this.load(m.user_id, true)),
      ),
    );
    const read = this.now();
    for (const d of docs) {
      if (!d) return { ok: false, code: "rpg_invalid", reason: "no_hero" };
      // Sem trava de nível (27/11/2026): o nível mínimo é só recomendação. O Chefe de Região só para quem concluiu as Caçadas e Masmorras da região (26/11/2026).
      if (bossMissing(dungeon, d.cleared ?? []).length > 0)
        return { ok: false, code: "rpg_invalid", reason: "region" };
      if (inRun(d, read))
        return { ok: false, code: "rpg_invalid", reason: "in_run" };
    }
    // A cópia que luta (e que a corrida guarda): sem mochila, cofre e as outras classes.
    const heroes = docs.map((d) => runHeroCopy(d!.hero));
    const fighters = heroes.map((h) => heroRunFighter(h));
    const seed = randomInt(0, 0xffff_ffff);
    let sim: SimRun;
    try {
      sim = await this.sim.run(dungeon.id, fighters, seed);
    } catch (err) {
      this.log.error("rpg run simulation failed", {
        dungeon: dungeon.id,
        members: members.length,
        err: String(err),
      });
      return { ok: false, code: "internal" };
    }
    const { result, frames } = sim;
    // A stamina saiu do jogo (27/11/2026): o XP de todos é o da corrida vezes a taxa do servidor.
    const xpMult = docs.map(() => this.rates.exp);
    const spoils = this.spoilsOf(
      dungeon,
      heroes,
      docs.map((d) => accountLevel(d!.hero)),
      xpMult,
      fighters,
      result,
      seed,
    );
    // Sem espera entre conferir e fechar: o grupo é o mesmo que foi lido. A comparação é com o que
    // se leu (`members`, `dungeon`): `peek` é o grupo vivo e muda junto.
    const again = host.lobbyOf(userId);
    const ids = (l: { user_id: string }[]) => l.map((m) => m.user_id).join(",");
    if (
      !again ||
      again.id !== peek.id ||
      again.leader !== userId ||
      again.dungeon !== dungeon.id ||
      ids(again.members) !== ids(members)
    )
      return { ok: false, code: "rpg_invalid", reason: "changed" };
    const res = host.lobbyStart(userId, auto);
    if (!res.ok) return { ok: false, code: "rpg_invalid", reason: res.reason };
    // O relógio da corrida anda daqui: o tempo da conta não come os primeiros segundos da tela.
    const now = this.now();
    const doc: RpgRunDoc = {
      _id: randomUUID(),
      v: 2,
      engine: ENGINE_VERSION,
      server: host.serverId,
      room: res.lobby.room,
      tv: res.lobby.tv,
      dungeon: dungeon.id,
      seed,
      started_at: now,
      ends_at: now + frames.length * 1000,
      members: members.map(
        (m, i): RpgRunMember => ({
          userId: m.user_id,
          name: m.name,
          hero: heroes[i]!,
          dead: !result.heroes[i]!.alive,
          spoils: spoils[i]!,
          xp_mult: xpMult[i]!,
        }),
      ),
      outcome: result.outcome,
      seconds: frames.length,
      status: "running",
      settled_at: null,
      ...(auto ? { auto: true } : {}),
    };
    try {
      await this.runStore.create(doc);
    } catch (err) {
      this.log.error("rpg run create failed", { err: String(err) });
      host.lobbyAbort(res.lobby.id);
      return { ok: false, code: "internal" };
    }
    host.lobbyRunning(res.lobby.id, doc._id);
    const mark = { id: doc._id, dungeon: dungeon.id, ends_at: doc.ends_at };
    await Promise.all(
      members.map(async (m, i) => {
        const job = async () => {
          // O treino que a corrida fecha leva o bônus dos colegas (antes fechava com 0).
          const peers = host.trainingPeers(m.user_id);
          const out = await this.mutate(m.user_id, null, (d) =>
            markRun(d, { ...mark, cls: heroes[i]!.cls }, this.now(), peers),
          );
          if (out && "doc" in out) {
            host.setTraining(m.user_id, null);
            this.push(host.sessionOf(m.user_id), out.doc, undefined, host);
          } else
            this.log.warn("rpg run member not marked", {
              run: doc._id,
              user: m.user_id,
              reason: out && "reason" in out ? out.reason : "conflict",
            });
        };
        if (m.user_id === userId) await job();
        else await this.inQueue(m.user_id, job);
      }),
    );
    const run = this.activate(doc, frames, 0);
    host.sendRun(
      doc.room,
      members.map((m) => m.user_id),
      this.runSnapshot(run) as unknown as Record<string, unknown>,
    );
    this.log.info("rpg run started", {
      server: doc.server,
      run: doc._id,
      dungeon: doc.dungeon,
      members: members.length,
      outcome: doc.outcome,
      seconds: doc.seconds,
    });
    return { ok: true, res };
  }

  /** O que cada herói leva (o sorteio do loot sai de outra semente, derivada da da corrida). */
  private spoilsOf(
    dungeon: NonNullable<ReturnType<typeof dungeonById>>,
    heroes: HeroV5[],
    /** O nível que dá o preço da poção de cada um: o maior da conta dele (D160). */
    shopLevels: number[],
    xpMult: number[],
    fighters: FighterInput[],
    result: RunResult,
    seed: number,
  ): RunSpoils[] {
    const levels = heroes.map((h) => h.level);
    const rewards = runRewards(dungeon, levels, result);
    const used = heroes.map((_, i) => ({
      hp: result.rooms.reduce((a, r) => a + r.heroes[i]!.hpPotions, 0),
      mp: result.rooms.reduce((a, r) => a + r.heroes[i]!.mpPotions, 0),
    }));
    // D142: o grupo rateia as poções que bebeu. O ouro de cada um já sai com a parte dele; quem sai
    // antes do fim não leva nada (como antes) e a parte dos outros não muda.
    const share = potionShares(
      heroes.map((h, i) => ({
        level: shopLevels[i]!,
        belt: h.belt,
        used: used[i]!,
        gold: rewards.heroes[i]!.gold,
      })),
    );
    const loot = runLoot(
      dungeon,
      heroes.map((h) => h.cls),
      result,
      randomSource(new Rng((seed ^ 0x9e37_79b9) >>> 0)),
    );
    return heroes.map((_, i) => {
      const xp = Math.floor(rewards.heroes[i]!.xp * xpMult[i]!);
      return {
        xp,
        // A Coroa do Mentor vestida na largada soma o bônus dela (jobXpOf).
        jobXp: jobXpOf(xp, heroes[i]!.equipment),
        gold: rewards.heroes[i]!.gold + share[i]!,
        ...(share[i] ? { potionShare: share[i]! } : {}),
        items: loot.items
          .filter((x) => x.hero === i)
          .map((x) => ({ ...x.item, uid: randomUUID() })),
        ores: loot.ores[i] ?? {},
        stones: loot.protectionStones[i] ?? 0,
        potionsUsed: used[i]!,
        // D75: o que a luta tirou do estoque, por tipo (o tiro improvisado não gasta nada).
        ...ammoSpentIn(result, i),
      };
    });
  }

  private activate(doc: RpgRunDoc, frames: RunFrame[] | null, sent: number) {
    const run: ActiveRun = {
      doc,
      frames,
      sent,
      settling: false,
      nextTry: 0,
      watchers: new Set(),
      left: new Set(),
      leftEnds: new Map(),
    };
    this.active.set(doc._id, run);
    if (!this.ticker && this.autoTick) {
      this.ticker = setInterval(() => void this.tickRuns(), 1000);
      this.ticker.unref?.();
    }
    return run;
  }

  /** Refaz os quadros da semente; só serve se as regras e o resultado batem com o gravado. */
  private async replay(doc: RpgRunDoc): Promise<RunFrame[] | null> {
    if (doc.engine !== ENGINE_VERSION || !dungeonById(doc.dungeon)) return null;
    try {
      const { result, frames } = await this.sim.run(
        doc.dungeon,
        doc.members.map((m) => heroRunFighter(m.hero)),
        doc.seed,
      );
      const same =
        result.outcome === doc.outcome && frames.length === doc.seconds;
      return same ? frames : null;
    } catch (err) {
      this.log.warn("rpg run replay failed", {
        run: doc._id,
        err: String(err),
      });
      return null;
    }
  }

  private runView(doc: RpgRunDoc): RpgRunView {
    return {
      id: doc._id,
      tv: doc.tv,
      room: doc.room,
      dungeon: doc.dungeon,
      started_at: doc.started_at,
      ends_at: doc.ends_at,
      auto: doc.auto ?? false,
      members: doc.members.map((m) => {
        const f = heroRunFighter(m.hero);
        return {
          user_id: m.userId,
          name: m.name,
          cls: m.hero.cls,
          level: m.hero.level,
          job: m.hero.job,
          proficiency: m.hero.proficiency,
          hp_max: Math.round(f.stats.hp),
          mp_max: Math.round(f.stats.mp),
          equipment: m.hero.equipment,
          skills: f.skills.map((s) => ({
            id: s.id,
            mana: Math.round(skillManaCostFor(s, f.stats)),
            cd_ms: Math.round(skillCooldownMs(s, f.stats.cooldownCut)),
            ...(s.resourceCost ? { res: s.resourceCost } : {}),
          })),
          supplies: m.hero.supplies,
          belt: m.hero.belt,
          potions: {
            hp: m.hero.potions.hp[m.hero.belt.hp],
            mp: m.hero.potions.mp[m.hero.belt.mp],
          },
          ...(usesAmmo(m.hero) ? { ammo: ammoTotal(m.hero.ammo) } : {}),
        };
      }),
    };
  }

  /** A corrida até o segundo de agora: o último quadro e o registro recente. */
  private runSnapshot(run: ActiveRun, end?: RpgRunEndView): RpgRunEvent {
    const frames = run.frames ?? [];
    const sec = end
      ? frames.length
      : Math.min(
          Math.floor((this.now() - run.doc.started_at) / 1000),
          frames.length,
        );
    const feed: RpgRunFeedItem[] = [];
    for (let i = sec - 1; i >= 0 && feed.length < FEED_MAX; i--) {
      const f = frames[i]!;
      for (let k = f.e.length - 1; k >= 0 && feed.length < FEED_MAX; k--)
        feed.push({ ...f.e[k]!, at: f.s, st: f.st });
    }
    feed.reverse();
    const view = this.runView(run.doc);
    return {
      v: 1,
      t: "rpg.run",
      d: {
        run: view,
        frame: sec > 0 ? (frames[sec - 1] ?? null) : null,
        feed,
        ...(end ? { end } : {}),
        ...(run.frames
          ? {
              // Com a vida máxima de cada um o medidor leva o pior momento do grupo (D113).
              meter: meterOf(
                frames,
                view.members.length,
                sec,
                view.members.map((m) => m.hp_max),
              ),
            }
          : {}),
      },
    };
  }

  private sendOwnRun(session: SessionPort, doc: RpgHeroDoc | null) {
    const id = doc?.run?.id;
    const run = id ? this.active.get(id) : undefined;
    if (run)
      session.send(this.runSnapshot(run) as unknown as Record<string, unknown>);
  }

  /** Sair da corrida: fecha a parte dele agora, sem a recompensa (o gasto até ali fica). */
  private async leaveRun(session: SessionPort, host: RpgHost, re: string) {
    const userId = session.viewer.user._id;
    const now = this.now();
    const fail = (reason: string) =>
      session.send({
        v: 1,
        t: "error",
        re,
        d: { code: "rpg_invalid", reason },
      });
    const hero = await this.load(userId);
    const runId = hero?.run?.id;
    const run = runId ? this.active.get(runId) : undefined;
    if (!hero || !runId || !run || run.settling || !inRun(hero, now))
      return fail("no_run");
    const i = run.doc.members.findIndex((m) => m.userId === userId);
    if (i < 0) return fail("no_run");
    const elapsed = Math.max(0, Math.floor((now - run.doc.started_at) / 1000));
    const spent = spentUntil(run.frames, i, elapsed, run.doc.members[i]!.hero);
    let end: RpgRunMemberEnd | null = null;
    const out = await this.mutate(userId, null, (d) => {
      const r = settleRunHero(
        d,
        runId,
        null,
        spent,
      );
      if (!r.ok) return r;
      end = {
        user_id: userId,
        dead: false,
        retreated: true,
        reward: null,
        left: [],
        potions_used: spent.potionsUsed,
        ammo_used: spent.ammoUsed,
        levels_gained: 0,
        jobs_gained: 0,
      };
      return { ok: true };
    });
    if (!out) return fail("no_run");
    if ("reason" in out) return fail(out.reason);
    run.left.add(userId);
    if (end) run.leftEnds.set(userId, end);
    this.remember(userId, re);
    this.push(session, out.doc, re, host);
    this.log.info("rpg run left", {
      server: host.serverId,
      run: runId,
      seconds: elapsed,
    });
    const lobby = host.lobbyOf(userId);
    if (lobby && lobby.runId === runId && lobby.loop)
      host.lobbyLoopFailed(lobby.id, "retreat");
    if (run.doc.members.every((m) => run.left.has(m.userId)))
      void this.settleRunDoc(run);
  }

  /**
   * Fecha a corrida: cada herói na fila dele (a marca garante uma vez só), depois a corrida no banco,
   * depois o resumo para a sala. Erro de banco: tenta de novo em 30 s.
   */
  private async settleRunDoc(run: ActiveRun): Promise<void> {
    run.settling = true;
    const { doc } = run;
    const now = this.now();
    const host = this.hostOf(doc.server);
    try {
      const abandoned = doc.members.every((m) => run.left.has(m.userId));
      const levels: Record<string, number> = {};
      const regions: Record<string, number[]> = {};
      const ends: RpgRunMemberEnd[] = [];
      for (const m of doc.members) {
        if (run.left.has(m.userId)) {
          ends.push(run.leftEnds.get(m.userId)!);
          continue;
        }
        let end: RpgRunMemberEnd = {
          user_id: m.userId,
          dead: m.dead,
          retreated: false,
          reward: null,
          left: [],
          potions_used: m.spoils.potionsUsed,
          ammo_used: m.spoils.ammoUsed,
          levels_gained: 0,
          jobs_gained: 0,
        };
        await this.inQueue(m.userId, async () => {
          // A mochila não tem limite (28/11/2026), mas o documento do herói tem: sem espaço nele, os
          // itens desta corrida ficam para trás e XP, ouro e minério entram (`settleRunFitting`). Antes,
          // a gravação recusada perdia a recompensa inteira sem aviso.
          let dropped = 0;
          const out = await this.mutate(m.userId, null, (d) => {
            const r = settleRunFitting(d, doc._id, m.spoils);
            if (!r.ok) return r;
            dropped = r.dropped.length;
            // A vitória do grupo conclui a DG para quem ficou até o fim (vivo ou não; 26/11/2026).
            if (doc.outcome === "vitoria") markCleared(d, doc.dungeon);
            end = {
              ...end,
              reward: {
                xp: m.spoils.xp,
                job_xp: m.spoils.jobXp,
                gold: m.spoils.gold,
                ...(m.spoils.potionShare
                  ? { potion_share: m.spoils.potionShare }
                  : {}),
                items: r.dropped.length > 0 ? [] : m.spoils.items,
                ores: m.spoils.ores,
                stones: m.spoils.stones,
              },
              left: [...r.settled.left, ...r.dropped],
              levels_gained: r.settled.levelsGained,
              jobs_gained: r.settled.jobsGained,
            };
            return { ok: true };
          });
          if (dropped > 0)
            this.log.warn("rpg run items left: hero too large", {
              run: doc._id,
              user: m.userId,
              items: dropped,
            });
          if (out && "doc" in out) {
            levels[m.userId] = out.doc.hero.level;
            regions[m.userId] = bossRegions(out.doc.cleared ?? []);
            this.push(
              host?.sessionOf(m.userId) ?? null,
              out.doc,
              undefined,
              host,
            );
          }
        });
        ends.push(end);
      }
      await this.runStore.settle(doc._id, now, [...run.left]);
      // O ranking (28/11/2026): a vitória pode ser recorde do herói ou do grupo. Falha aqui não
      // segura o fechamento: o recorde é estatística.
      if (!abandoned) {
        const rec = recordOf(doc);
        if (rec)
          await this.records
            .offer(rec)
            .then((up) => {
              if (up) this.rank = null;
            })
            .catch((err: unknown) =>
              this.log.warn("rpg record failed", { run: doc._id, err: String(err) }),
            );
      }
      for (const m of doc.members) this.forgetStats(m.userId);
      this.active.delete(doc._id);
      const outcome: RpgRunEnd = abandoned ? "retirada" : doc.outcome;
      host?.lobbyRunEnded(doc._id, outcome, levels, regions);
      host?.sendRun(
        doc.room,
        [...doc.members.map((m) => m.userId), ...run.watchers],
        this.runSnapshot(run, { outcome, members: ends }) as unknown as Record<
          string,
          unknown
        >,
      );
      this.log.info("rpg run settled", {
        server: doc.server,
        run: doc._id,
        outcome,
      });
    } catch (err) {
      run.settling = false;
      run.nextTry = this.now() + SETTLE_RETRY_MS;
      this.log.error("rpg run settle failed", {
        run: doc._id,
        err: String(err),
      });
    }
  }

  /**
   * Entrega as transferências da fila de saída de `sender`. O crédito roda na fila de quem recebe e
   * a baixa na de quem enviou, cada um sem esperar o outro. O crédito é por `id` (uma vez só); se o
   * processo cair no meio, a próxima leitura de quem enviou entrega de novo. Destino sem herói: volta.
   */
  private deliver(sender: RpgHeroDoc, host: RpgHost | null = null): void {
    for (const t of sender.outbox) {
      if (this.delivering.has(t.id)) continue;
      this.delivering.add(t.id);
      const done = () => this.delivering.delete(t.id);
      if (t.to.startsWith(CHEST_PREFIX)) {
        this.deliverToChest(sender._id, t, done);
        continue;
      }
      this.enqueue(
        t.to,
        async () => {
          const got = await this.mutate(t.to, null, (d) => transferIn(d, t));
          if (got === null && (await this.load(t.to, true))) {
            done();
            return;
          }
          if (got && "reason" in got)
            throw new Error(`transfer in: ${got.reason}`);
          const refund = got === null;
          if (got && host)
            this.push(host.sessionOf(t.to), got.doc, undefined, host);
          this.enqueue(
            sender._id,
            async () => {
              const out = await this.mutate(sender._id, null, (d) =>
                transferSettled(d, t.id, refund),
              );
              done();
              if (out && "doc" in out && host)
                this.push(host.sessionOf(sender._id), out.doc, undefined, host);
              this.log.info("rpg transfer", {
                id: t.id,
                gold: t.gold,
                items: t.items.length,
                refund,
              });
            },
            done,
          );
        },
        done,
      );
    }
  }

  // ------------------------------------------------------------ o baú compartilhado

  /** Avisa o Espaço que o baú mudou: quem está com ele aberto pede de novo. */
  private chestChanged(host: RpgHost | null, c: RpgChestDoc): void {
    host?.notifyAll({ v: 1, t: "rpg.chest.changed", d: { rev: c.rev } });
  }

  /**
   * Lê o baú (cache). O documento torto não é consertado: o motivo vai para o log e o comando falha.
   * Lido do banco com entregas sem baixa (o processo caiu no meio), entrega de novo.
   */
  private async loadChest(
    serverId: string,
    fresh = false,
  ): Promise<RpgChestDoc | null> {
    if (!fresh) {
      const hit = this.chestCache.get(serverId);
      if (hit) return structuredClone(hit);
    }
    const raw = await this.chests.get(serverId);
    if (!raw) {
      this.chestCache.delete(serverId);
      return null;
    }
    const checked = checkChestDoc(raw);
    if (!checked.ok) {
      this.log.error("rpg chest invalid", {
        server: serverId,
        reason: checked.reason,
      });
      throw new Error(`rpg chest ${serverId} invalid: ${checked.reason}`);
    }
    if (checked.rescaled > 0)
      this.log.info("rpg chest items rescaled", {
        server: serverId,
        items: checked.rescaled,
      });
    this.chestCache.set(serverId, checked.doc);
    if (checked.doc.outbox.length > 0) this.deliverChest(checked.doc);
    return structuredClone(checked.doc);
  }

  /** Muda o baú com CAS (na fila do baú, `chestKey`). null: outro processo gravou duas vezes antes. */
  private async mutateChest(
    serverId: string,
    fn: (c: RpgChestDoc) => RpgOutcome,
  ): Promise<{ doc: RpgChestDoc } | { reason: string } | null> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const cur = await this.loadChest(serverId, attempt > 0);
      const now = this.now();
      const next = cur ? structuredClone(cur) : newChest(serverId, now);
      const gone = chestExpire(next, now);
      if (gone > 0)
        this.log.info("rpg chest expired", { server: serverId, items: gone });
      const out = fn(next);
      if (!out.ok) return { reason: out.reason };
      next.updated_at = now;
      if (!cur) {
        // O baú que a janela mostra antes de existir tem rev 0: o primeiro gravado já é o 1, e quem
        // está com a janela aberta vê o aviso como novo.
        next.rev = 1;
        if (await this.chests.create(next)) {
          this.chestCache.set(serverId, next);
          return { doc: structuredClone(next) };
        }
      } else {
        next.rev = cur.rev + 1;
        if (await this.chests.save(next, cur.rev)) {
          this.chestCache.set(serverId, next);
          return { doc: structuredClone(next) };
        }
      }
      this.chestCache.delete(serverId);
    }
    return null;
  }

  /**
   * Pôr no baú, na fila de quem põe: a mochila vai para a fila de saída do herói, o baú credita e o
   * herói dá baixa, tudo nesta chamada (a resposta já sai com a mochila e o baú novos). O que falhar
   * no meio fica na fila de saída e é entregue em segundo plano.
   */
  private async chestPut(
    session: SessionPort,
    host: RpgHost,
    re: string,
    uids: string[],
    confirm: boolean,
    gold = 0,
  ): Promise<void> {
    const userId = session.viewer.user._id;
    const server = host.serverId;
    const fail = (reason: string) =>
      session.send({ v: 1, t: "error", re, d: { code: "rpg_invalid", reason } });
    const before = await this.inQueue(chestKey(server), () =>
      this.loadChest(server),
    );
    // Sem limite de itens (04/12/2026). O baú que já está no teto de tamanho recusa antes de mexer na
    // mochila, sem contar o que passou de 5 dias (a gravação tira antes de creditar). O que só passa
    // do teto com estes itens, o crédito recusa e devolve.
    if (before) {
      const now = this.now();
      const live = before.items.filter((x) => !chestExpired(before, x.uid, now));
      if (chestDocBytes({ ...before, items: live }) >= CHEST_DOC_MAX_BYTES)
        return fail("chest_full");
    }
    const t = {
      id: randomUUID(),
      to: chestKey(server),
      at: this.now(),
      name: host.displayName(userId),
    };
    // Esta chamada entrega: uma leitura do herói no meio não dispara outra entrega igual.
    this.delivering.add(t.id);
    let retry: RpgHeroDoc | null = null;
    try {
      const out = await this.mutate(userId, null, (d) =>
        chestOut(d, t, uids, confirm, gold),
      );
      if (!out) return fail("no_hero");
      if ("reason" in out) return fail(out.reason);
      this.remember(userId, re);
      const sent = out.doc.outbox.find((x) => x.id === t.id)!;
      const got = await this.inQueue(chestKey(server), () =>
        this.mutateChest(server, (c) =>
          chestCredit(c, sent, userId, this.now()),
        ),
      );
      if (got === null) {
        retry = out.doc;
        return this.push(session, out.doc, re, host);
      }
      const refund = "reason" in got;
      const settled = await this.mutate(userId, null, (d) =>
        transferSettled(d, t.id, refund),
      );
      if (!settled || "reason" in settled) retry = out.doc;
      const doc = settled && "doc" in settled ? settled.doc : out.doc;
      if (refund) {
        this.push(session, doc, undefined, host);
        return fail("chest_full");
      }
      this.push(session, doc, re, host);
      session.send(
        chestEvent(got.doc, this.now()) as unknown as Record<string, unknown>,
      );
      this.chestChanged(host, got.doc);
      this.log.info("rpg chest put", {
        server,
        user: userId,
        items: sent.items.length,
        gold: sent.gold,
      });
    } finally {
      this.delivering.delete(t.id);
      if (retry) this.deliver(retry, host);
    }
  }

  /**
   * Pegar do baú, na fila de quem pega: o baú tira os itens para a fila de saída dele, o herói credita
   * (a mochila não tem limite) e o baú dá baixa. Outra pessoa pegou antes:
   * `chest_gone`, nada muda.
   */
  private async chestTake(
    session: SessionPort,
    host: RpgHost,
    re: string,
    uids: string[],
    gold = 0,
  ): Promise<void> {
    const userId = session.viewer.user._id;
    const server = host.serverId;
    const fail = (reason: string) =>
      session.send({ v: 1, t: "error", re, d: { code: "rpg_invalid", reason } });
    if (!(await this.load(userId))) return fail("no_hero");
    const id = randomUUID();
    this.delivering.add(id);
    let pending: RpgChestDoc | null = null;
    try {
      const taken = await this.inQueue(chestKey(server), () =>
        this.mutateChest(server, (c) =>
          chestDebit(
            c,
            uids,
            { user: userId, name: host.displayName(userId) },
            id,
            this.now(),
            gold,
          ),
        ),
      );
      if (!taken) return fail("chest_busy");
      if ("reason" in taken) return fail(taken.reason);
      const t = taken.doc.outbox.find((x) => x.id === id)!;
      const got = await this.mutate(userId, null, (d) => transferIn(d, t));
      if (!got) {
        // Não gravou (ou o herói sumiu): a entrega em segundo plano decide, com leitura do banco.
        pending = taken.doc;
        return fail("chest_busy");
      }
      const refund = "reason" in got;
      const settled = await this.inQueue(chestKey(server), () =>
        this.mutateChest(server, (c) => chestSettled(c, id, refund, this.now())),
      );
      if (!settled) pending = taken.doc;
      const chest = settled && "doc" in settled ? settled.doc : taken.doc;
      if ("reason" in got) {
        // O documento do herói passou do tamanho que o banco aceita: tudo volta para o baú.
        if (settled) this.chestChanged(host, chest);
        return fail(got.reason);
      }
      this.remember(userId, re);
      this.push(session, got.doc, re, host);
      session.send(
        chestEvent(chest, this.now()) as unknown as Record<string, unknown>,
      );
      this.chestChanged(host, chest);
      this.log.info("rpg chest take", {
        server,
        user: userId,
        items: t.items.length,
        gold: t.gold,
      });
    } finally {
      this.delivering.delete(id);
      if (pending) this.deliverChest(pending);
    }
  }

  /** A entrega de `deliver` quando o destino é o baú: o baú credita, depois o herói dá baixa. */
  private deliverToChest(
    senderId: string,
    t: RpgTransfer,
    done: () => void,
  ): void {
    const server = t.to.slice(CHEST_PREFIX.length);
    this.enqueue(
      t.to,
      async () => {
        const got = await this.mutateChest(server, (c) =>
          chestCredit(c, t, senderId, this.now()),
        );
        if (got === null) {
          done();
          return;
        }
        const refund = "reason" in got;
        const host = this.hostOf(server);
        if (!refund) this.chestChanged(host, got.doc);
        this.enqueue(
          senderId,
          async () => {
            const out = await this.mutate(senderId, null, (d) =>
              transferSettled(d, t.id, refund),
            );
            done();
            if (out && "doc" in out && host)
              this.push(host.sessionOf(senderId), out.doc, undefined, host);
            this.log.info("rpg chest in", {
              server,
              items: t.items.length,
              refund,
            });
          },
          done,
        );
      },
      done,
    );
  }

  /**
   * As entregas do baú sem baixa (o processo caiu, ou o herói não gravou): o herói credita pelo id e
   * o baú dá baixa. Sem herói (ou herói que não cabe mais no banco), volta para o baú.
   */
  private deliverChest(c: RpgChestDoc): void {
    const server = c._id;
    for (const t of c.outbox) {
      if (this.delivering.has(t.id)) continue;
      this.delivering.add(t.id);
      const done = () => this.delivering.delete(t.id);
      this.enqueue(
        t.to,
        async () => {
          const got = await this.mutate(t.to, null, (d) => transferIn(d, t));
          if (got === null && (await this.load(t.to, true))) {
            done();
            return;
          }
          const refund = got === null || "reason" in got;
          const host = this.hostOf(server);
          if (got && "doc" in got && host)
            this.push(host.sessionOf(t.to), got.doc, undefined, host);
          this.enqueue(
            chestKey(server),
            async () => {
              const out = await this.mutateChest(server, (x) =>
                chestSettled(x, t.id, refund, this.now()),
              );
              done();
              if (out && "doc" in out && refund)
                this.chestChanged(host, out.doc);
              this.log.info("rpg chest out", {
                server,
                items: t.items.length,
                refund,
              });
            },
            done,
          );
        },
        done,
      );
    }
  }

  private inQueue<T>(userId: string, fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.enqueue(
        userId,
        async () => {
          try {
            resolve(await fn());
          } catch (err) {
            reject(err);
          }
        },
        () => undefined,
      );
    });
  }

  private push(
    session: SessionPort | null,
    doc: RpgHeroDoc | null,
    re: string | undefined,
    host: RpgHost | null,
  ) {
    if (doc) host?.setHero(doc._id, heroLook(doc));
    // O mapa segue o banco: sem treino no herói, sem "treinando" no avatar.
    if (doc && !doc.dojo) host?.setTraining(doc._id, null);
    if (!session) return;
    const ev: RpgStateEvent = {
      v: 1,
      t: "rpg.state",
      ...(re ? { re } : {}),
      d: {
        server_now: this.now(),
        rev: doc?.rev ?? 0,
        hero: doc ? rpgHeroState(doc, this.rates) : null,
        classes: [...this.offered],
      },
    };
    session.send(ev as unknown as Record<string, unknown>);
  }

  /**
   * Lê o herói (cache LRU). O documento torto não é consertado: o motivo vai para o log e o comando
   * falha (o dado fica como está no banco para o suporte olhar).
   */
  private async load(
    userId: string,
    fresh = false,
  ): Promise<RpgHeroDoc | null> {
    if (!fresh) {
      const hit = this.cache.get(userId);
      if (hit && hit.cleared !== undefined) {
        this.cache.delete(userId);
        this.cache.set(userId, hit);
        return structuredClone(hit);
      }
    }
    const raw = await this.store.get(userId);
    if (!raw) {
      this.cache.delete(userId);
      return null;
    }
    const checked = checkHeroDoc(raw);
    if (!checked.ok) {
      this.log.error("rpg hero invalid", {
        user: userId,
        reason: checked.reason,
      });
      throw new Error(`rpg hero ${userId} invalid: ${checked.reason}`);
    }
    // Primeiro a regra de item (27/11/2026) e a de tier pelo job (D51), depois as DGs concluídas: cada
    // um grava com CAS.
    let doc = checked.doc;
    if (
      checked.gearMoved > 0 ||
      checked.itemsRescaled > 0 ||
      checked.vaultFit ||
      checked.rosterFit
    )
      doc = await this.saveGearFit(doc, checked);
    doc = await this.fitSkills(doc);
    if (doc.cleared === undefined) doc = await this.backfillCleared(doc);
    this.keep(doc);
    if (doc.outbox.length > 0) this.deliver(doc);
    return structuredClone(doc);
  }

  /**
   * O herói gravado antes das DGs concluídas (26/11/2026) ganha a lista das vitórias guardadas em
   * `rpg_runs5` (30 dias: tudo desde o recomeço de 25/11) e grava na hora, com CAS. Se outro
   * processo gravou antes, a lista fica só no cache e vai na próxima gravação; se a consulta falhar,
   * segue sem a lista (o chefe fica trancado) e a próxima leitura tenta de novo.
   */
  private async backfillCleared(doc: RpgHeroDoc): Promise<RpgHeroDoc> {
    let cleared: string[];
    try {
      cleared = normalizeCleared(await this.runStore.victories(doc._id));
    } catch (err) {
      this.log.error("rpg cleared backfill failed", {
        user: doc._id,
        err: String(err),
      });
      return doc;
    }
    const next: RpgHeroDoc = { ...doc, cleared, rev: doc.rev + 1 };
    let saved = false;
    try {
      saved = await this.store.save(next, doc.rev);
    } catch (err) {
      this.log.error("rpg cleared backfill save failed", {
        user: doc._id,
        err: String(err),
      });
    }
    this.log.info("rpg cleared backfill", {
      user: doc._id,
      cleared: cleared.length,
      saved,
    });
    return saved ? next : { ...doc, cleared };
  }

  /**
   * D51 (26/11/2026): a regra de tier mudou para o job. O herói com tier ou skill acima do que o job dá
   * desce, perde a skill e recebe os pontos de volta, e isso é gravado na hora (fica no log). Se outro
   * processo gravou antes, segue com a versão adequada em memória: a próxima leitura refaz o mesmo.
   */
  private async fitSkills(doc: RpgHeroDoc): Promise<RpgHeroDoc> {
    // A leitura também leva o herói da build antiga para a nova, nas classes que já viraram (Fase 3
    // do rework): os pontos voltam gastos pela build recomendada e a antiga fica guardada 30 dias.
    const fit = fitHeroSkills(doc.hero, undefined, this.now());
    if (!fit.changed) return doc;
    const next: RpgHeroDoc = {
      ...doc,
      hero: fit.hero,
      rev: doc.rev + 1,
      updated_at: this.now(),
    };
    const saved = await this.store.save(next, doc.rev);
    this.log.info("rpg skills fit to job", {
      user: doc._id,
      job: doc.hero.job,
      from: doc.hero.skills.tier,
      to: fit.hero.skills.tier,
      migrated: !isV2(doc.hero.skills) && isV2(fit.hero.skills),
      saved,
    });
    return saved ? next : { ...doc, hero: fit.hero };
  }

  /**
   * O herói lido fora da regra de item de agora (27/11/2026): peça vestida que a regra não deixa (o
   * mago sem adaga; a aljava com arma de longe…), item da regra de antes (D64, D158) ou classe guardada
   * sem nível próprio (D160). `checkHeroDoc` já ajustou; aqui grava (CAS) e registra. Se outro processo gravou antes, segue com o herói ajustado no cache
   * e a próxima gravação leva.
   */
  private async saveGearFit(
    doc: RpgHeroDoc,
    fit: {
      gearMoved: number;
      itemsRescaled: number;
      vaultGold: number;
      rosterFit: boolean;
    },
  ): Promise<RpgHeroDoc> {
    const next: RpgHeroDoc = { ...doc, rev: doc.rev + 1, updated_at: this.now() };
    const saved = await this.store.save(next, doc.rev);
    this.log.info("rpg gear fit to rules", {
      user: doc._id,
      moved: fit.gearMoved,
      rescaled: fit.itemsRescaled,
      vault_gold: fit.vaultGold,
      roster_fit: fit.rosterFit,
      saved,
    });
    return saved ? next : doc;
  }

  private keep(doc: RpgHeroDoc) {
    this.cache.delete(doc._id);
    this.cache.set(doc._id, structuredClone(doc));
    while (this.cache.size > this.cacheMax) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  private remember(userId: string, id: string) {
    const ids = this.recent.get(userId) ?? [];
    ids.push(id);
    while (ids.length > DEDUPE_IDS) ids.shift();
    this.recent.set(userId, ids);
  }

  private bucketOf(userId: string): TokenBucket {
    let b = this.buckets.get(userId);
    if (!b) {
      b = new TokenBucket(RPG_RATE.rate, RPG_RATE.burst, 10_000, this.now());
      this.buckets.set(userId, b);
      if (this.buckets.size > this.cacheMax * 2)
        this.buckets.delete(this.buckets.keys().next().value as string);
    }
    return b;
  }
}

/**
 * Taxa do operador: `SPACE_GAME_RATES="exp=2"` (as chaves antigas de skill, magia e loot são
 * ignoradas na engine nova). Chave ausente ou inválida fica no padrão.
 */
export function ratesFromEnv(raw: string | undefined): RpgRates {
  const out: RpgRates = { ...DEFAULT_RPG_RATES };
  if (!raw) return out;
  for (const part of raw.split(",")) {
    const [k, v] = part.split("=").map((x) => x.trim());
    const n = Number(v);
    if (!k || !Number.isFinite(n) || n <= 0 || n > 1_000) continue;
    if (k === "exp") out.exp = n;
  }
  return out;
}

/**
 * As classes novas que o operador abriu: `SPACE_GAME_CLASSES="monge,alquimista"` (separadas por vírgula). Só
 * valem as que nasceram fechadas (`GATED_CLASS_IDS`); o resto é ignorado. Ausente: nenhuma.
 */
export function classesFromEnv(raw: string | undefined): ClassId[] {
  if (!raw) return [];
  const asked = raw.split(",").map((x) => x.trim().toLowerCase());
  return GATED_CLASS_IDS.filter((c) => asked.includes(c));
}

/** A região de um Chefe de Região (null para Caçada e Masmorra). */
function regionOf(dungeon: string): number | null {
  const d = dungeonById(dungeon);
  return d?.kind === "regional" ? d.region.index : null;
}
