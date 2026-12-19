import {
  type ArchetypeKey,
  type ClassId,
  type DungeonDef,
  type DungeonKind,
  type DungeonLootOdds,
  type MechanicAsk,
  type PartyReadiness,
  type RarityId,
  type Region,
  type RpgHeroState,
  type RpgLobbyMember,
  type RpgLobbyView,
  type RpgSupplyEvent,
  balance as B,
  bossMissing,
  CLASSES,
  createMonsters,
  createVictoryXp,
  createVictoryXpFull,
  dungeonAsks,
  dungeonLootOdds,
  ALL_DUNGEONS,
  hasSeal,
  normalizeCleared,
  partyReadiness,
  RARITY_IDS,
  ALL_REGIONS,
  supplyCheck,
  xpSealOf,
} from "@muchat/space-core/game/ot/balance";

/**
 * A tela de escolha de DG na TV (26/11/2026): as recomendadas para o nível, o catálogo por região
 * com "Concluída" e a trava do Chefe de Região, e o detalhe com o que cai e as chances. Só dados,
 * sem texto (os textos ficam em `gameText.ts` e nos componentes), para rodar nos testes do node.
 * Os números de drop saem do núcleo (`dungeonLootOdds`), o mesmo código do sorteio do servidor.
 */

export type DungeonFilter = DungeonKind | "todas";

export const KINDS: DungeonKind[] = ["cacada", "masmorra", "regional"];

/** O que impede o herói de entrar: só o resto da região (o chefe). O nível não trava. */
export type DungeonLock =
  | { why: "region"; missing: DungeonDef[] };

export interface DungeonRow {
  def: DungeonDef;
  done: boolean;
  lock: DungeonLock | null;
  recommended: boolean;
  /** O Chefe de Região ao alcance do nível do herói: o desafio da vez, sem o selo (D127). */
  challenge: boolean;
}

export interface RegionGroup {
  region: Region;
  /** A região do nível do herói (abre sozinha). */
  current: boolean;
  rows: DungeonRow[];
  /** Concluídas e total da região (todas as DGs dela, qualquer que seja o filtro). */
  done: number;
  total: number;
}

/**
 * A trava do herói para a DG: só o chefe de Região, que pede o resto da região. Desde 27/11/2026 o
 * nível não trava (o dono: "não vamos mais impedir ninguém de entrar em DG de level mais alto"): o
 * nível mínimo é só a recomendação.
 */
export function dungeonLock(
  d: DungeonDef,
  _level: number,
  cleared: readonly string[],
): DungeonLock | null {
  const missing = bossMissing(d, cleared);
  return missing.length > 0 ? { why: "region", missing } : null;
}

/**
 * As recomendadas pelo nível (o selo "Recomendada"): a mais alta de cada tipo que o jogo recomenda ao
 * herói. O `minLevel` vem do núcleo e é o nível que a calibragem garante (D123): a Masmorra no próprio
 * nível, a Caçada depois da zona de entrada 10 abaixo do herói. O Chefe de Região não entra (D127):
 * nenhum nível garante a vitória nele, e ele aparece como o desafio (`regionChallenge`).
 */
export function recommendedDungeons(level: number): DungeonDef[] {
  const best = new Map<DungeonKind, DungeonDef>();
  for (const d of ALL_DUNGEONS)
    if (hasSeal(d.kind) && d.minLevel <= level) best.set(d.kind, d);
  return KINDS.flatMap((k) => (best.has(k) ? [best.get(k)!] : []));
}

/**
 * D127: o desafio da vez — o Chefe de Região mais alto ao alcance do nível do herói (o do 50 do 50 ao
 * 99). Fica junto das recomendadas com a etiqueta "Desafio" e o que ele pede, no lugar do selo.
 */
export function regionChallenge(level: number): DungeonDef | null {
  let best: DungeonDef | null = null;
  for (const d of ALL_DUNGEONS)
    if (!hasSeal(d.kind) && d.level <= level && (!best || d.level > best.level))
      best = d;
  return best;
}

/**
 * D127: o Chefe de Região pede o grupo cheio. Verdadeiro quando o grupo diante dele tem menos gente
 * que o máximo: aí só vence no nível dele com o melhor equipamento, ou vários níveis acima.
 */
export function shortOfFullParty(d: DungeonDef, members: number): boolean {
  return !hasSeal(d.kind) && members < d.party.max;
}

/**
 * D130: o grupo que a DG pede, e a conta de quem está sem grupo é feita com ele. A Caçada joga-se
 * sozinho. A Masmorra é feita para três: a sala dela não fica menor que a de um trio
 * (`partyScale.masmorraMin`) e o selo dela vale para o trio com tanque, cura e dano (D53). O Chefe
 * de Região pede o grupo cheio (D127).
 */
export function askedParty(d: DungeonDef): number {
  if (d.kind === "regional") return d.party.max;
  if (d.kind !== "masmorra") return d.party.min;
  return Math.min(
    d.party.max,
    Math.max(d.party.min, B.cfg.partyScale.masmorraMin),
  );
}

/**
 * D130: a Masmorra diante de menos gente do que ela pede. Medido com os heróis de referência:
 * sozinho, nenhuma das nove classes vence a Masmorra recomendada em nenhum nível da janela dela (só
 * o guerreiro, de 15 a 19 níveis acima da X40); em dupla, nenhuma das 21 no nível dela, e a de
 * tanque com cura só de 10 a 28 níveis acima. O trio com tanque, cura e dano vence 19 ou 20 em 20.
 */
export function shortOfGroup(d: DungeonDef, members: number): boolean {
  return d.kind === "masmorra" && members < askedParty(d);
}

/**
 * D131: o grupo tem menos gente do que o selo da Masmorra pede (`rewards.sealMinParty`), e o XP
 * dela cai com a distância de nível, como em qualquer DG que não é a recomendada. É a regra do
 * núcleo (`xpSealOf`); aqui só para a frase.
 */
export function shortOfSeal(d: DungeonDef, members: number): boolean {
  return d.kind === "masmorra" && members < B.cfg.rewards.sealMinParty;
}

/** Quantos níveis acima dela a DG é recomendada: 10 na Caçada de depois da zona de entrada, 0 no resto. */
export function recommendedGap(d: DungeonDef): number {
  return Math.max(0, d.minLevel - d.level);
}

export function dungeonRow(
  d: DungeonDef,
  level: number,
  cleared: readonly string[],
): DungeonRow {
  const done = new Set(normalizeCleared(cleared));
  return {
    def: d,
    done: done.has(d.id),
    lock: dungeonLock(d, level, cleared),
    recommended: recommendedDungeons(level).some((x) => x.id === d.id),
    challenge: regionChallenge(level)?.id === d.id,
  };
}

/** O catálogo por região, com o filtro de tipo; as regiões sem DG no filtro somem. */
export function dungeonCatalog(
  level: number,
  cleared: readonly string[],
  filter: DungeonFilter,
): RegionGroup[] {
  const done = new Set(normalizeCleared(cleared));
  const rec = new Set(recommendedDungeons(level).map((d) => d.id));
  const challenge = regionChallenge(level)?.id;
  return ALL_REGIONS.map((region) => {
    const all = ALL_DUNGEONS.filter((d) => d.region.index === region.index);
    return {
      region,
      current: level >= region.from && level <= region.to,
      rows: all
        .filter((d) => filter === "todas" || d.kind === filter)
        .map((def) => ({
          def,
          done: done.has(def.id),
          lock: dungeonLock(def, level, cleared),
          recommended: rec.has(def.id),
          challenge: def.id === challenge,
        })),
      done: all.filter((d) => done.has(d.id)).length,
      total: all.length,
    };
  }).filter((g) => g.rows.length > 0);
}

/** Os tamanhos de grupo da DG (o seletor das chances). */
export function partySizes(d: DungeonDef): number[] {
  return Array.from(
    { length: d.party.max - d.party.min + 1 },
    (_, i) => d.party.min + i,
  );
}

/**
 * O tamanho que as chances e o XP usam de saída: o do meu grupo (dentro do que a DG aceita); sem
 * grupo, o que a DG pede (D130: sozinho na Caçada, três na Masmorra, o grupo cheio no Chefe). Até a
 * D130 era sempre sozinho, e a Masmorra mostrava o XP de uma vitória que o herói sozinho não tem.
 */
export function partySizeFor(d: DungeonDef, members?: number): number {
  const n = members ?? askedParty(d);
  return Math.min(d.party.max, Math.max(d.party.min, n));
}

export interface RarityRow {
  rarity: RarityId;
  /** Chance de levar pelo menos um desta raridade numa corrida. */
  chance: number;
  /** Quantos desta raridade, em média, por corrida. */
  expected: number;
}

/** As 5 raridades, da Comum à Lendária, com a chance de cada uma para o herói. */
export function rarityRows(o: DungeonLootOdds): RarityRow[] {
  return RARITY_IDS.map((r) => ({
    rarity: r,
    chance: o.perHero.atLeastOne[r],
    expected: o.perHero.expected[r],
  }));
}

/** O destaque do cartão: as duas raridades mais altas que podem sair. */
export function topRarities(o: DungeonLootOdds, n = 2): RarityRow[] {
  return rarityRows(o)
    .filter((r) => r.chance > 0)
    .slice(-n)
    .reverse();
}

/** As chances da DG para o herói (classe) num grupo de `n`. */
export function oddsFor(d: DungeonDef, n: number, cls?: ClassId) {
  return dungeonLootOdds(d, n, cls);
}

/**
 * O que o chefe de cada tipo dá, para a legenda dos tipos: um item para o grupo ou um para cada um,
 * e a raridade mais baixa que sai dele (do `cfg.loot` do núcleo, nunca escrito à mão).
 */
export function bossLoot(kind: DungeonKind): {
  perPlayer: boolean;
  floor: RarityId;
} {
  const arch: ArchetypeKey =
    kind === "cacada"
      ? "chefeMenor"
      : kind === "masmorra"
        ? "chefe"
        : "regional";
  const src = B.cfg.loot.sources[arch];
  const weights: Partial<Record<RarityId, number>> = src.rarity;
  const floor = RARITY_IDS.find((r) => (weights[r] ?? 0) > 0) ?? RARITY_IDS[0]!;
  return { perPlayer: src.perPlayer, floor };
}

/**
 * O tamanho de grupo do tipo (todas as DGs do tipo pedem o mesmo; a primeira serve): quantos entram
 * e, em `asked`, quantos ela pede (D130).
 */
export function kindParty(kind: DungeonKind): {
  min: number;
  max: number;
  asked: number;
} {
  const d = ALL_DUNGEONS.find((x) => x.kind === kind)!;
  return { ...d.party, asked: askedParty(d) };
}

/** Quem do grupo ainda não pode enfrentar o chefe (o servidor manda as regiões de cada um). */
export function membersWithoutRegion(
  members: readonly RpgLobbyMember[],
  d: DungeonDef,
): RpgLobbyMember[] {
  if (d.kind !== "regional") return [];
  // Servidor anterior a 26/11/2026 não manda `regions`: sem dado, ninguém aparece.
  return members.filter(
    (m) => m.regions !== undefined && !m.regions.includes(d.region.index),
  );
}

const asksCache = new Map<string, MechanicAsk[]>();

/** O que o chefe da DG pede (Fase 4, D98); a conta monta as salas, então fica guardada por DG. */
export function dungeonAsksOf(d: DungeonDef): MechanicAsk[] {
  let asks = asksCache.get(d.id);
  if (!asks) asksCache.set(d.id, (asks = dungeonAsks(d, B)));
  return asks;
}

/**
 * O grupo diante do que o chefe da DG pede: as três categorias de assinatura, cada capacidade
 * pedida (tem, tem no kit, falta) e a frase de risco. `null` com servidor anterior à D98 (os
 * membros vêm sem `caps`) ou quando o chefe não pede nada.
 */
export function readinessOf(
  members: readonly RpgLobbyMember[],
  d: DungeonDef,
): PartyReadiness | null {
  return partyReadiness(
    members.map((m) => m.caps),
    dungeonAsksOf(d),
  );
}

/** O nível dos monstros e dos itens da DG: "36–40", ou "1" quando é um só (das salas de verdade). */
export function levelsText(d: DungeonDef): string {
  const { min, max } = dungeonLootOdds(d, 1).itemLevels;
  return min === max ? String(max) : `${min}–${max}`;
}

// ------------------------------------------------------------ XP por vitória (D129)

/** Quem entra na conta do XP: os níveis do grupo e qual deles sou eu. */
export interface XpParty {
  levels: number[];
  me: number;
  /** É o meu grupo de verdade, com mais gente (e não `n` heróis do meu nível). */
  real: boolean;
}

/**
 * O grupo da conta do XP: o meu grupo de verdade quando é ele que tem o tamanho pedido; senão,
 * `size` heróis do meu nível (sozinho, ou o tamanho escolhido no detalhe), dentro do que a DG aceita.
 */
export function xpParty(
  d: DungeonDef,
  level: number,
  size: number,
  group?: { levels: readonly number[]; me: number } | null,
): XpParty {
  const n = partySizeFor(d, size);
  if (
    group &&
    group.levels.length === n &&
    group.levels[group.me] !== undefined
  )
    return { levels: [...group.levels], me: group.me, real: n > 1 };
  return { levels: Array<number>(n).fill(level), me: 0, real: false };
}

/** `bonus`: os monstros estão acima do herói; `full`: XP cheio; `cut`: o herói está acima deles. */
export type XpTone = "bonus" | "full" | "cut";

export interface XpView {
  /** O XP do herói numa vitória com todos vivos, já com a taxa do servidor (a conta do servidor). */
  xp: number;
  /** Vitórias assim para um nível inteiro do herói; `null` no nível máximo. */
  runs: number | null;
  /** Quanto do XP cheio da DG o herói leva, em % inteiro (100 = cheio). */
  paid: number;
  tone: XpTone;
  /** A DG é a recomendada e o XP fica como está até este nível (D125 e D126). */
  holdsTo: number | null;
  /** D128: na primeira Caçada do aperto o XP desce um pouco a cada nível, até este. */
  rampTo: number | null;
  /** O nível que vale para o herói quando não é o dele: a média do grupo (P66). */
  counts: number | null;
  level: number;
  party: number;
  real: boolean;
}

/** A regra da diferença de nível em números, para o texto (do `cfg.xp` do núcleo). */
export function xpRule(): {
  free: number;
  step: number;
  floor: number;
  bonusStep: number;
  bonusMax: number;
} {
  const x = B.cfg.xp;
  return {
    free: x.diffFree,
    step: Math.round(x.diffPenaltyPerLevel * 100),
    floor: Math.round(x.diffFloor * 100),
    bonusStep: Math.round(x.diffBonusPerLevel * 100),
    bonusMax: Math.round(x.diffBonusMax * 100),
  };
}

let victory: {
  xp: ReturnType<typeof createVictoryXp>;
  full: ReturnType<typeof createVictoryXpFull>;
} | null = null;

/**
 * D129: quanto XP a DG paga ao herói no nível dele, por vitória. A conta é a do servidor
 * (`createVictoryXp`, as salas de verdade) vezes a taxa em vigor; `paid` compara com o XP cheio da
 * mesma vitória, e o resto diz por que ele é o que é: o selo que segura, a ponte da Caçada 40, a
 * média do grupo. `null`: DG fora do catálogo.
 */
export function xpView(d: DungeonDef, party: XpParty, rate = 1): XpView | null {
  if (!victory) {
    const monsters = createMonsters(B);
    victory = {
      xp: createVictoryXp(B, monsters),
      full: createVictoryXpFull(B, monsters),
    };
  }
  const { levels, me } = party;
  const raw = victory.xp(d.id, levels)?.[me];
  const full = victory.full(d.id, levels.length);
  if (raw === undefined || !full) return null;
  const level = levels[me]!;
  const xp = Math.floor(raw * rate);
  const need = B.xpToNext(level);
  const paid = Math.round((raw / full) * 100);
  // O nível que a regra usa (`xpDeltas`): a média do grupo até 20 níveis de diferença, senão o próprio.
  const spread = Math.max(...levels) - Math.min(...levels);
  const used =
    spread > B.cfg.rewards.sharedDeltaSpread
      ? level
      : Math.round(levels.reduce((a, b) => a + b, 0) / levels.length);
  // D131: o selo da Masmorra só vale para o grupo que ela pede (a regra do núcleo).
  const seal = xpSealOf(d, levels.length);
  const sealed = !!seal && used >= seal.from && used <= seal.to;
  return {
    xp,
    runs: need > 0 ? Math.max(1, Math.ceil(need / Math.max(1, xp))) : null,
    paid,
    tone: paid > 100 ? "bonus" : paid < 100 ? "cut" : "full",
    holdsTo: sealed && !seal.ramp ? seal.to : null,
    rampTo: sealed && seal.ramp ? seal.to : null,
    counts: used !== level ? used : null,
    level,
    party: levels.length,
    real: party.real,
  };
}

// ------------------------------------------------------------ Entrar num grupo (D132)

export type PartyRole = "tanque" | "suporte" | "dps";
const PARTY_ROLES: PartyRole[] = ["tanque", "suporte", "dps"];

/** O que muda, para mim e para o grupo, se eu entrar num grupo aberto. */
export interface JoinView {
  /** O XP de uma vitória para mim, com o grupo como fica comigo (a conta do servidor). */
  xp: XpView | null;
  /** O grupo comigo. */
  size: number;
  /** O grupo que a DG pede (`askedParty`); 1 na Caçada. */
  asked: number;
  /**
   * `reaches`: faltava gente e comigo o grupo chega ao que a DG pede; `short`: comigo ainda falta;
   * `ok`: o grupo já tinha o tamanho, ou a DG não pede grupo.
   */
  group: "reaches" | "short" | "ok";
  /** O papel que faltava no grupo e eu trago; `null` na Caçada, onde papel não conta. */
  fills: PartyRole | null;
  /** Os papéis que faltam mesmo comigo (vazio na Caçada). */
  missing: PartyRole[];
}

/**
 * D132: o cartão de um grupo aberto, visto por quem pensa em entrar. O XP é o de `xpView` com o
 * grupo como fica comigo (os níveis de quem está lá e o meu, e eu por último); o tamanho é medido
 * contra o que a DG pede (D127 e D130) e os papéis, contra tanque, cura e dano, que a Masmorra e o
 * Chefe cobram.
 */
export function joinView(
  d: DungeonDef,
  members: readonly { level: number; cls: ClassId }[],
  me: { level: number; cls: ClassId },
  rate = 1,
): JoinView {
  const levels = [...members.map((m) => m.level), me.level];
  const size = levels.length;
  const asked = askedParty(d);
  const has = (classes: readonly ClassId[], role: PartyRole) =>
    classes.some((c) => CLASSES[c].role === role);
  const before = members.map((m) => m.cls);
  const after = [...before, me.cls];
  const roles = d.kind !== "cacada";
  const mine = CLASSES[me.cls].role;
  return {
    xp: xpView(d, { levels, me: size - 1, real: true }, rate),
    size,
    asked,
    group: size < asked ? "short" : members.length < asked ? "reaches" : "ok",
    fills: roles && !has(before, mine) ? mine : null,
    missing: roles ? PARTY_ROLES.filter((r) => !has(after, r)) : [],
  };
}

/**
 * D132: o XP de uma vitória para mim com o grupo que a DG pede, quando o meu ainda não tem esse
 * tamanho: quem está comigo e, nas vagas que faltam, heróis do meu nível. `null` quando o grupo já
 * tem o tamanho, ou a DG não pede grupo (a Caçada). No saguão fica ao lado do XP do grupo de agora:
 * é o número do grupo para o qual a Masmorra e o Chefe foram feitos, e com menos de três a Masmorra
 * nem segura o XP (D131).
 */
export function askedGroupXp(
  d: DungeonDef,
  party: XpParty,
  rate = 1,
): XpView | null {
  const asked = askedParty(d);
  const { levels, me } = party;
  const mine = levels[me];
  if (mine === undefined || levels.length >= asked) return null;
  const more = Array<number>(asked - levels.length).fill(mine);
  return xpView(d, { levels: [...levels, ...more], me, real: false }, rate);
}

/** Com menos corridas de estoque que isto, o saguão diz para quantas as poções do grupo dão (D140). */
export const SUPPLY_RUNS_SHOWN = 10;

/** Um herói que pode ficar sem um tipo de poção na próxima corrida. */
export interface SupplyShort {
  user_id: string;
  name: string;
  kind: "hp" | "mp";
  /** O que ele leva no cinto. */
  has: number;
  /**
   * A faixa que a corrida costuma pedir: a previsão e a previsão com a folga. `to` null: o grupo cai
   * na previsão, e `from` é só o que o herói bebe até lá (pede pelo menos isso).
   */
  from: number;
  to: number | null;
}

export interface SupplyView {
  /** Quem pode ficar sem poção, na ordem do grupo (mana antes de vida). */
  short: SupplyShort[];
  /** Ninguém em falta e estoque curto: quantas corridas ele aguenta e de quem acaba primeiro. */
  left: { runs: number; name: string; kind: "hp" | "mp" } | null;
}

/**
 * As poções do grupo diante do que a próxima corrida pede (D140). `null` sem resposta do servidor,
 * com resposta de outro grupo ou de outra DG (chegou atrasada), ou sem previsão para ninguém.
 */
export function supplyView(
  l: RpgLobbyView,
  s: RpgSupplyEvent["d"] | null | undefined,
): SupplyView | null {
  if (!s || s.dungeon !== l.dungeon) return null;
  if (
    s.members.length !== l.members.length ||
    s.members.some((m, i) => m.user_id !== l.members[i]!.user_id)
  )
    return null;
  const short: SupplyShort[] = [];
  let left: SupplyView["left"] = null;
  let any = false;
  for (let i = 0; i < s.members.length; i++) {
    const m = s.members[i]!;
    if (!m.need) continue;
    any = true;
    const name = l.members[i]!.name;
    for (const kind of ["mp", "hp"] as const) {
      const c = supplyCheck(m[kind], m.need[kind], s.won);
      if (c.short)
        short.push({
          user_id: m.user_id,
          name,
          kind,
          has: m[kind],
          from: m.need[kind],
          to: s.won ? c.asked : null,
        });
      else if (c.runs !== null && (left === null || c.runs < left.runs))
        left = { runs: c.runs, name, kind };
    }
  }
  if (!any) return null;
  const tight =
    short.length === 0 && left !== null && left.runs < SUPPLY_RUNS_SHOWN;
  return { short, left: tight ? left : null };
}

/** D141: o que a corrida do grupo pede de uma poção do meu cinto, e quanto falta comprar. */
export interface SupplyBuy {
  kind: "hp" | "mp";
  /** O que eu levo desse tamanho agora. */
  has: number;
  /** A faixa da corrida, como em `SupplyShort`; `to` null: o grupo cai na previsão (piso). */
  from: number;
  to: number | null;
  /** Quantas faltam para a próxima corrida; 0: já dá. */
  next: number;
  /** Quantas faltam para `SUPPLY_RUNS_SHOWN` corridas; null no piso. */
  many: number | null;
}

export interface SupplyShopping {
  dungeon: string;
  items: SupplyBuy[];
}

/**
 * O que o Mercador mostra na poção do cinto de quem está num grupo (D141): a mesma conta do aviso
 * da TV, para a minha linha da resposta. O estoque é o do herói na tela, que muda na compra; o da
 * resposta pode estar velho. Para várias corridas a folga entra uma vez só: as outras vão no ritmo
 * previsto, que é como o saguão conta quantas corridas o estoque dá. null: fora de grupo, sem
 * previsão, ou a corrida não bebe.
 */
export function supplyShopping(
  s: RpgSupplyEvent["d"] | null | undefined,
  hero: Pick<RpgHeroState["hero"], "potions" | "belt">,
): SupplyShopping | null {
  if (!s || !s.dungeon) return null;
  const me = s.members.find((m) => m.user_id === s.you);
  if (!me?.need) return null;
  const items: SupplyBuy[] = [];
  for (const kind of ["hp", "mp"] as const) {
    const need = me.need[kind];
    if (need <= 0) continue;
    const has = hero.potions[kind][hero.belt[kind]];
    const c = supplyCheck(has, need, s.won);
    items.push({
      kind,
      has,
      from: need,
      to: s.won ? c.asked : null,
      next: Math.max(0, c.asked - has),
      many: s.won
        ? Math.max(0, need * (SUPPLY_RUNS_SHOWN - 1) + c.asked - has)
        : null,
    });
  }
  return items.length > 0 ? { dungeon: s.dungeon, items } : null;
}
