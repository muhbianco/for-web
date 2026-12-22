import {
  type ClassId,
  type HeroV5,
  type OwnedItem,
  type RpgHeroState,
  type RunSpoils,
  CLEARED_MAX,
  ITEM_RULES,
  applyRun,
  chestNeedsConfirm,
  checkHero,
  createHero,
  goldTransferFee,
  itemTransferFee,
  onClass,
  startDojo,
  stopDojo,
  upgradeItem,
  withCleared,
} from "@muchat/space-core/game/ot/balance";

/**
 * O herói da engine nova no servidor (Fase 8): o herói v5 do núcleo (balance/hero.ts) mais o que só o
 * servidor sabe — revisão, datas, o treino no Dojô (em que boneco e servidor), a corrida em
 * andamento e as transferências a caminho. Na virada todo mundo recomeça (D34): não há conversão do
 * v4, e a coleção é outra (store.ts), de modo que a antiga fica intacta para o rollback.
 */

export const RPG_VERSION = 5;

/** Treino no Dojô: onde e desde quando (o runtime confere se a pessoa segue ao lado do boneco). */
export interface RpgDojo {
  instance: string;
  server: string;
  zone: string;
  since: number;
}

export interface RpgRunMark {
  id: string;
  dungeon: string;
  ends_at: number;
  /**
   * A classe que correu (28/11/2026: um herói por classe). O fim credita o job nela mesmo que outra
   * esteja em uso (a troca fica para depois da corrida, mas a marca vencida deixa trocar). Ausente na
   * marca de antes: a classe em uso.
   */
  cls?: ClassId;
}
/** Marca de corrida que passou muito do fim (o processo caiu e ninguém fechou) deixa de prender. */
export const RUN_STALE_MS = 10 * 60_000;

/** Uma transferência saindo (o crédito no destino é por `id`, uma vez só). */
export interface RpgTransfer {
  id: string;
  /** A pessoa que recebe, ou o baú de um servidor (`chest:<servidor>`, 28/11/2026). */
  to: string;
  gold: number;
  items: OwnedItem[];
  at: number;
  /** Quem mandou, para o histórico do baú. */
  name?: string;
}

/** O destino `to` de um item posto no baú compartilhado do servidor. */
export const CHEST_PREFIX = "chest:";
export const chestKey = (serverId: string): string => CHEST_PREFIX + serverId;
export const INBOX_KEEP = 64;
export const OUTBOX_MAX = 16;

export interface RpgHeroDoc {
  _id: string;
  v: typeof RPG_VERSION;
  rev: number;
  created_at: number;
  updated_at: number;
  hero: HeroV5;
  /*
   * A stamina saiu do jogo (27/11/2026: o dono quer grindar à vontade, XP igual para todos). Documento
   * de antes disso ainda traz `stamina`/`stamina_at`: ninguém lê.
   */
  dojo: RpgDojo | null;
  run: RpgRunMark | null;
  outbox: RpgTransfer[];
  inbox: string[];
  /**
   * As DGs concluídas (o grupo venceu com o herói; 26/11/2026), ids canônicos. Ausente: documento de
   * antes disso; o serviço preenche na leitura com as vitórias guardadas em `rpg_runs5`.
   */
  cleared?: string[];
}

export type RpgOutcome = { ok: true } | { ok: false; reason: string };
const no = (reason: string): RpgOutcome => ({ ok: false, reason });
const yes: RpgOutcome = { ok: true };

/** Jogador novo com a classe escolhida (kit Comum do nível 1, D36). */
export function newRpgHero(
  userId: string,
  cls: ClassId,
  now: number,
  newId: () => string,
): RpgHeroDoc {
  return {
    _id: userId,
    v: RPG_VERSION,
    rev: 0,
    created_at: now,
    updated_at: now,
    hero: createHero(cls, newId),
    dojo: null,
    run: null,
    outbox: [],
    inbox: [],
    cleared: [],
  };
}

/**
 * Confere o documento lido do banco; o motivo vai para o log (nada é consertado em silêncio). A única
 * correção é a da regra de item que mudou (27/11/2026): a peça vestida que a classe não usa mais vai
 * para a mochila (`gearMoved`) e o item vai para a regra de agora (o afixo na faixa da raridade, D64; o
 * refino na escada de 20, D158;
 * `itemsRescaled`, também nos itens da fila de transferência). E o ouro do cofre de antes vai para a mão
 * (`vaultGold`, `vaultFit`: o cofre voltou em 28/11/2026, da conta e só de itens), e as classes guardadas
 * ganham nível próprio (`rosterFit`, D160). Quem lê grava e registra no log.
 */
export function checkHeroDoc(
  raw: unknown,
):
  | {
      ok: true;
      doc: RpgHeroDoc;
      gearMoved: number;
      itemsRescaled: number;
      vaultGold: number;
      vaultFit: boolean;
      rosterFit: boolean;
    }
  | { ok: false; reason: string } {
  const d = raw as Partial<RpgHeroDoc> | null;
  if (!d || typeof d !== "object") return { ok: false, reason: "vazio" };
  if (d.v !== RPG_VERSION)
    return { ok: false, reason: `versão ${String(d.v)}` };
  if (typeof d._id !== "string" || typeof d.rev !== "number")
    return { ok: false, reason: "cabeçalho" };
  // A regra de item em que o documento estava antes do ajuste (a fila de transferência acompanha).
  const rules =
    (d.hero as { itemRules?: number } | undefined)?.itemRules ?? 0;
  const h = checkHero(d.hero, undefined, { fitGear: true });
  if (!h.ok) return { ok: false, reason: `herói: ${h.reason}` };
  if (!Array.isArray(d.outbox) || !Array.isArray(d.inbox))
    return { ok: false, reason: "transferências" };
  if (
    d.cleared !== undefined &&
    (!Array.isArray(d.cleared) ||
      d.cleared.length > CLEARED_MAX ||
      d.cleared.some((x) => typeof x !== "string"))
  )
    return { ok: false, reason: "concluídas" };
  let rescaled = h.itemsRescaled;
  const outbox = rules < ITEM_RULES
    ? (d.outbox as RpgTransfer[]).map((t) => ({
        ...t,
        items: t.items.map((it) => {
          const up = upgradeItem(it, rules);
          if (up !== it) rescaled++;
          return up;
        }),
      }))
    : (d.outbox as RpgTransfer[]);
  return {
    ok: true,
    doc: { ...(d as RpgHeroDoc), hero: h.hero, outbox },
    gearMoved: h.gearMoved,
    itemsRescaled: rescaled,
    vaultGold: h.vaultGold,
    vaultFit: h.vaultFit,
    rosterFit: h.rosterFit,
  };
}

/** A DG vencida pelo grupo fica concluída para o herói (uma vez; ids canônicos). */
export function markCleared(d: RpgHeroDoc, dungeon: string): void {
  d.cleared = withCleared(d.cleared, dungeon);
}

export function inRun(d: RpgHeroDoc, now: number): boolean {
  return d.run !== null && now < d.run.ends_at + RUN_STALE_MS;
}

/** O código de vocação que o mapa usa para a animação de treino (1 magia, 2 cura, 3 arco, 4 corpo a corpo). */
const LOOK_VOCATION: Record<ClassId, number> = {
  mago: 1,
  padre: 2,
  druida: 2,
  cacador: 3,
  guerreiro: 4,
  paladino: 4,
  assassino: 4,
  monge: 4,
  alquimista: 4,
};

/** O herói no avatar do mapa: nível, classe e a aparência do que veste (família, peso, munição). */
export function heroLook(d: RpgHeroDoc) {
  const e = d.hero.equipment;
  const gear: Record<string, string> = {};
  if (e.arma) gear.weapon = e.arma.family;
  if (e.secundaria) gear.shield = e.secundaria.offhand;
  if (e.elmo) gear.head = e.elmo.weight;
  if (e.armadura) gear.body = e.armadura.weight;
  if (e.calcas) gear.legs = e.calcas.weight;
  if (e.botas) gear.feet = e.botas.weight;
  return {
    level: d.hero.level,
    vocation: LOOK_VOCATION[d.hero.cls],
    cls: d.hero.cls,
    gear,
  };
}

// ------------------------------------------------------------ Dojô

/** Fecha o treino no Dojô em `now` (credita o tempo; `others` = quantos treinam na mesma sala). */
export function closeDojo(d: RpgHeroDoc, now: number, others: number): boolean {
  if (!d.dojo) return false;
  const r = stopDojo({ ...d.hero, dojo: { since: d.dojo.since } }, now, others);
  if (r.ok) d.hero = r.hero;
  d.dojo = null;
  return true;
}

/** `peers`: os colegas do treino anterior (o runtime), creditados se este fechar para abrir outro. */
export function openDojo(
  d: RpgHeroDoc,
  where: { instance: string; server: string; zone: string },
  now: number,
  peers = 0,
): RpgOutcome {
  if (inRun(d, now)) return no("in_run");
  if (
    d.dojo &&
    d.dojo.instance === where.instance &&
    d.dojo.server === where.server
  )
    return yes;
  if (d.dojo) closeDojo(d, now, peers);
  const r = startDojo({ ...d.hero, dojo: null }, now);
  if (!r.ok) return no(r.error);
  d.dojo = { ...where, since: now };
  return yes;
}

// ------------------------------------------------------------ corrida

/** Marca a corrida no herói (o treino fecha antes, com o bônus dos colegas: `peers`). */
export function markRun(
  d: RpgHeroDoc,
  mark: RpgRunMark,
  now: number,
  peers = 0,
): RpgOutcome {
  if (inRun(d, now) && d.run?.id !== mark.id) return no("in_run");
  closeDojo(d, now, peers);
  d.run = mark;
  return yes;
}

/** O que o herói gastou na corrida (o que entra mesmo sem recompensa, para quem sai no meio). */
export type RunSpent = Pick<RunSpoils, "potionsUsed" | "ammoUsed" | "ammoSpent">;

export interface SettledHero {
  /** Itens que ficaram para trás (só quando o documento do herói não comporta mais; ver o serviço). */
  left: OwnedItem[];
  levelsGained: number;
  jobsGained: number;
}

/**
 * Fecha a corrida no herói (uma vez: a marca tem de ser desta corrida). `spoils` null = saiu antes
 * (sem recompensa); as poções e a munição gastas entram de qualquer jeito.
 */
export function settleRunHero(
  d: RpgHeroDoc,
  runId: string,
  spoils: RunSpoils | null,
  spent: RunSpent,
): { ok: true; settled: SettledHero } | { ok: false; reason: string } {
  if (d.run?.id !== runId) return { ok: false, reason: "no_run" };
  const s: RunSpoils = spoils ?? {
    xp: 0,
    jobXp: 0,
    gold: 0,
    items: [],
    ores: {},
    stones: 0,
    potionsUsed: spent.potionsUsed,
    ammoUsed: spent.ammoUsed,
    ...(spent.ammoSpent ? { ammoSpent: spent.ammoSpent } : {}),
  };
  // A classe que correu recebe o nível e o job (D160); ouro e itens são da conta.
  let settled: SettledHero = { left: [], levelsGained: 0, jobsGained: 0 };
  d.hero = onClass(d.hero, d.run.cls ?? d.hero.cls, (h) => {
    const r = applyRun(h, s);
    settled = {
      left: r.left,
      levelsGained: r.levelsGained,
      jobsGained: r.jobsGained,
    };
    return r.hero;
  });
  d.run = null;
  return { ok: true, settled };
}

/**
 * O fim da corrida que cabe no documento (28/11/2026): a mochila não tem limite, mas o documento do
 * herói tem (`maxBytes`). Sem espaço, os itens desta corrida ficam para trás (`dropped`) e XP, ouro,
 * minério e pedras entram; antes, a gravação recusada perdia a recompensa inteira sem aviso. Uma folga
 * de 1 KB cobre o que muda depois daqui (a DG concluída).
 */
export function settleRunFitting(
  d: RpgHeroDoc,
  runId: string,
  spoils: RunSpoils | null,
  maxBytes: number = RPG_DOC_MAX_BYTES,
):
  | { ok: true; settled: SettledHero; dropped: OwnedItem[] }
  | { ok: false; reason: string } {
  const before = { hero: d.hero, run: d.run };
  const spent: RunSpent = spoils ?? {
    potionsUsed: { hp: 0, mp: 0 },
    ammoUsed: 0,
  };
  const r = settleRunHero(d, runId, spoils, spent);
  if (!r.ok || !spoils || spoils.items.length === 0) return r.ok ? { ...r, dropped: [] } : r;
  if (rpgDocBytes(d) <= maxBytes - 1024) return { ...r, dropped: [] };
  d.hero = before.hero;
  d.run = before.run;
  const lean = settleRunHero(d, runId, { ...spoils, items: [] }, spent);
  return lean.ok ? { ...lean, dropped: spoils.items } : lean;
}

// ------------------------------------------------------------ transferência (Banqueiro)

/** Tira o ouro (com a taxa) e os itens da mochila e põe na fila de saída. */
export function transferOut(
  d: RpgHeroDoc,
  t: RpgTransfer,
  _now: number,
): RpgOutcome {
  // Vale na corrida desde 28/11/2026 (só o que mexe no poder do herói espera): sai da mochila, e a
  // corrida usa o herói da largada.
  if (d.outbox.length >= OUTBOX_MAX) return no("outbox_full");
  const items: OwnedItem[] = [];
  const bag = [...d.hero.bag];
  for (const it of t.items) {
    const i = bag.findIndex((x) => x.uid === it.uid);
    if (i < 0) return no("item-nao-encontrado");
    items.push(bag[i]!);
    bag.splice(i, 1);
  }
  const fee =
    (t.gold > 0 ? goldTransferFee(t.gold) : 0) +
    items.reduce((a, i) => a + itemTransferFee(i), 0);
  if (t.gold + fee > d.hero.gold) return no("sem-ouro");
  d.hero = { ...d.hero, gold: d.hero.gold - t.gold - fee, bag };
  d.outbox.push({ ...t, items });
  return yes;
}

/**
 * Credita no destino (uma vez por id), tudo na mochila (sem limite desde 28/11/2026). Um item que o
 * herói já tem (mesmo uid) não entra de novo: repetido, o documento inteiro seria recusado na leitura.
 */
export function transferIn(d: RpgHeroDoc, t: RpgTransfer): RpgOutcome {
  if (d.inbox.includes(t.id)) return yes;
  const owned = ownedUids(d.hero);
  const fresh = t.items.filter((x) => !owned.has(x.uid));
  d.hero = {
    ...d.hero,
    gold: d.hero.gold + t.gold,
    bag: [...d.hero.bag, ...fresh],
  };
  d.inbox.push(t.id);
  while (d.inbox.length > INBOX_KEEP) d.inbox.shift();
  return yes;
}

/**
 * Põe itens da mochila e ouro da mão no baú do servidor (28/11/2026): saem para a fila de saída, sem
 * taxa, e o baú credita pelo id. Vale na corrida, como vender: o que está vestido não sai, e a corrida
 * usa a cópia do herói da largada. +14 e Lendário pedem `confirmed`.
 */
export function chestOut(
  d: RpgHeroDoc,
  t: Omit<RpgTransfer, "items" | "gold">,
  uids: readonly string[],
  confirmed: boolean,
  gold = 0,
): RpgOutcome {
  if (!t.to.startsWith(CHEST_PREFIX)) return no("lista-invalida");
  if (d.outbox.length >= OUTBOX_MAX) return no("outbox_full");
  if (!Number.isInteger(gold) || gold < 0) return no("valor-invalido");
  if (new Set(uids).size !== uids.length || (uids.length === 0 && gold === 0))
    return no("lista-invalida");
  const want = new Set(uids);
  const items = d.hero.bag.filter((x) => want.has(x.uid));
  if (items.length !== want.size) return no("item-nao-encontrado");
  if (!confirmed && items.some((x) => chestNeedsConfirm(x)))
    return no("confirmacao");
  if (gold > d.hero.gold) return no("sem-ouro");
  d.hero = {
    ...d.hero,
    gold: d.hero.gold - gold,
    bag: d.hero.bag.filter((x) => !want.has(x.uid)),
  };
  d.outbox.push({ ...t, gold, items });
  return yes;
}

/** Baixa na origem; `refund`: o destino não existe e tudo volta (a taxa fica). */
export function transferSettled(
  d: RpgHeroDoc,
  id: string,
  refund: boolean,
): RpgOutcome {
  const i = d.outbox.findIndex((x) => x.id === id);
  if (i < 0) return yes;
  const t = d.outbox[i]!;
  d.outbox.splice(i, 1);
  if (refund)
    d.hero = {
      ...d.hero,
      gold: d.hero.gold + t.gold,
      bag: [...d.hero.bag, ...t.items],
    };
  return yes;
}

/** Todo id de item da conta: o vestido de cada classe, a mochila e o cofre. */
export function ownedUids(h: HeroV5): Set<string> {
  const out = new Set<string>();
  for (const it of Object.values(h.equipment)) if (it) out.add(it.uid);
  for (const s of Object.values(h.roster ?? {}))
    for (const it of Object.values(s?.equipment ?? {})) if (it) out.add(it.uid);
  for (const it of h.bag) out.add(it.uid);
  for (const it of h.vault?.items ?? []) out.add(it.uid);
  return out;
}

/**
 * O herói que a corrida guarda (`rpg_runs5`): o que luta (classe em uso, kit, atributos, skills,
 * poções). A mochila, o cofre e as outras classes ficam de fora: não lutam, e com a mochila sem limite e
 * as classes da conta o documento da corrida crescia à toa (28/11/2026).
 */
export function runHeroCopy(h: HeroV5): HeroV5 {
  const { roster: _r, vault: _v, ...rest } = h;
  return { ...rest, bag: [] };
}

// ------------------------------------------------------------ o que o app recebe

export function rpgHeroState(
  d: RpgHeroDoc,
  rates: { exp: number },
): RpgHeroState {
  return {
    hero: d.hero,
    dojo: d.dojo ? { instance: d.dojo.instance, since: d.dojo.since } : null,
    run: d.run,
    rates: { exp: rates.exp },
    cleared: d.cleared ?? [],
  };
}

/**
 * O teto do documento do herói. Era 64 KB; com a mochila sem limite (28/11/2026) subiu para 256 KB:
 * um item ocupa ~190 bytes (medido), então cabem ~1.200 itens. O app recebe o herói inteiro a cada
 * mudança, por isso o teto não some.
 *
 * 20/12/2026: 264 KB. A leitura que leva a build antiga para a nova guarda a antiga ao lado
 * (`fitHeroSkills`), e o documento cresce o tamanho da build nova mais 39 bytes por classe: até
 * 720 bytes sem IA, 1.664 com IA de tela em todas as skills e 2.256 no pior que o esquema aceita
 * (medido nas sete classes). O herói mais cheio da produção estava a 890 bytes dos 256 KB: migrado,
 * todo comando dele voltaria "too_large" até vender itens. Os 8 KB a mais cobrem a migração de quem
 * tem até três classes em qualquer caso; na produção ninguém tinha mais de duas.
 */
export const RPG_DOC_MAX_BYTES = 264 * 1024;
export function rpgDocBytes(d: RpgHeroDoc): number {
  return Buffer.byteLength(JSON.stringify(d), "utf8");
}
