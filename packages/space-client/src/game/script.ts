import {
  type ClassId,
  type DotKind,
  type EnemyInput,
  type Family,
  type FightEvent,
  type RunFrame,
  type TimelineBody,
  type TimelineEvent,
  FOE_BASE,
  createMonsters,
  dungeonById,
  dungeonRooms,
  skillInfoOf,
} from "@muchat/space-core/game/ot/balance";

import { type Element, type HeroGear, isRanged } from "../render/heroArt.ts";
import { castFx } from "./skillFx.ts";

// A cara do herói pela arma e as cores dos elementos moram no heroArt (o mapa usa as mesmas).
export { ELEMENT_COLOR, heroGear, type HeroGear, type HeroLook, isRanged } from "../render/heroArt.ts";

/**
 * A dungeon vista de cima (Idle Hunt v5): a parte pura da cena. Diz onde cada um fica na sala, que
 * monstro é cada inimigo (a arte pela família, pelo arquétipo e pela região) e como os eventos de um
 * segundo da corrida viram um roteiro de ~0,8 s (golpe, tiro, magia, cura, mecânica, queda). Não
 * toca o Pixi nem o DOM: roda nos testes em node.
 *
 * O servidor manda um quadro por segundo (`rpg.run.tick`); a cena anima os eventos daquele
 * segundo e termina exatamente no estado do quadro. Evento que esta versão não conhece passa batido.
 *
 * Dois roteiros (Fase 7 do rework): `planTimeline` toca a luta na ordem e no ritmo em que ela foi,
 * pela linha do tempo do quadro (`tl`); `planSecond` espalha os eventos somados do segundo, para o
 * quadro de um servidor que ainda não manda a linha e para o modo sem movimento.
 */

export const TILE = 16;
/** A sala: 15 × 9 tiles, parede em cima, portas à esquerda e à direita na linha do meio. */
export const ROOM_W = 15;
export const ROOM_H = 9;
export const SCENE_W = ROOM_W * TILE;
export const SCENE_H = ROOM_H * TILE;
export const DOOR_ROW = 4;
/** As 4 salas de toda DG (§12.1): 3 de monstros e a do chefe. */
export const ROOMS = 4;
/** Janela em que os eventos de um segundo passam. */
export const SECOND_MS = 800;
/** Recém-chegado na sala: os golpes esperam o grupo chegar no lugar. */
export const ENTER_DELAY_MS = 350;

/** Um ponto da sala em px de arte: o meio dos pés de quem está ali. */
export interface Spot {
  x: number;
  y: number;
}

/** Pés de quem ocupa `size` × `size` tiles a partir do tile (tx, ty). */
export function tileSpot(tx: number, ty: number, size = 1): Spot {
  return { x: tx * TILE + (size * TILE) / 2, y: (ty + size) * TILE };
}

/** Logo fora das portas (o grupo entra pela esquerda e sai pela direita). */
export const DOOR_IN: Spot = { x: -TILE / 2, y: (DOOR_ROW + 1) * TILE };
export const DOOR_OUT: Spot = { x: SCENE_W + TILE / 2, y: (DOOR_ROW + 1) * TILE };

/** Linhas com um tile de folga entre os heróis, para o nome e a barra caberem. */
const HERO_ROWS: Record<number, readonly number[]> = { 1: [4], 2: [3, 5], 3: [2, 4, 6], 4: [1, 3, 5, 7] };

/**
 * Onde cada herói fica: quem bate de perto fica a um passo dos monstros (coluna 7, o golpe avança
 * até eles), o arco mais atrás (5) e a magia um pouco mais (4).
 */
export function heroSpots(gears: readonly HeroGear[]): Spot[] {
  const rows = HERO_ROWS[gears.length];
  return gears.map((g, i) => {
    const col = g.look === "varinha" || g.look === "cajado" ? 4 : isRanged(g.look) ? 5 : 7;
    const row = rows ? rows[i]! : 1 + (i % 7);
    return tileSpot(col, row);
  });
}

const BOSS_TILE = { x: 11, y: 3 } as const;
/** Lugares dos monstros, do mais à frente para trás, com folga para o nome. */
const SLOTS: readonly (readonly [number, number])[] = [
  [9, 4], [9, 2], [9, 6], [11, 3], [11, 5], [11, 1], [11, 7], [13, 4], [13, 2], [13, 6],
  [10, 3], [10, 5], [12, 2], [12, 6], [10, 1], [10, 7], [12, 4], [13, 1], [13, 7], [9, 1],
  [9, 7], [9, 3], [9, 5], [11, 2], [11, 4], [11, 6], [13, 3], [13, 5], [12, 1], [12, 7],
];

function underBoss(tx: number, ty: number) {
  return tx >= BOSS_TILE.x && tx <= BOSS_TILE.x + 1 && ty >= BOSS_TILE.y && ty <= BOSS_TILE.y + 1;
}

export interface MonsterSpot extends Spot {
  /** Tiles de lado: o chefe ocupa 2 × 2. */
  size: number;
}

/**
 * Onde cada monstro da sala fica, na ordem da corrida (o primeiro vivo é o alvo do grupo, então
 * fica na frente). O primeiro chefe vai para o fundo, em 2 × 2. Monstro a mais que os lugares
 * (os invocados) repete os lugares com um passo de lado.
 */
export function monsterSpots(bosses: readonly boolean[]): MonsterSpot[] {
  const bossAt = bosses.findIndex((b) => b);
  const free = SLOTS.filter(([x, y]) => bossAt < 0 || !underBoss(x, y));
  let n = 0;
  return bosses.map((boss, i) => {
    if (i === bossAt) return { ...tileSpot(BOSS_TILE.x, BOSS_TILE.y, 2), size: 2 };
    const k = n++;
    const [tx, ty] = free[k % free.length]!;
    const lap = Math.floor(k / free.length);
    const s = tileSpot(tx, ty);
    return { x: s.x + lap * 4, y: s.y, size: boss ? 2 : 1 };
  });
}

// ---- o elenco de cada sala --------------------------------------------------------

/** Um inimigo como a cena desenha: a arte (um desenho da casa), o nome e a vida cheia. */
export interface Foe {
  art: string;
  boss: boolean;
  name: string;
  hp: number;
  level: number;
  magic: boolean;
}

const BOSSES = new Set(["chefeMenor", "chefe", "regional"]);

/**
 * A arte de cada família (§11.2) com os desenhos que existem (render/game/art.ts): lacaios variam
 * no rodízio, a elite tem a sua, e a região escolhe o chefe e os elementais (pedra, gelo, fogo).
 */
const FAMILY_ART: Record<Family, { minion: string[]; elite: string }> = {
  fera: { minion: ["javali-bravo", "lobo-cinzento", "rato-do-musgo"], elite: "lobo-cinzento" },
  humanoide: { minion: ["cacador-da-toca"], elite: "cavaleiro-de-cinzas" },
  "morto-vivo": { minion: ["ossada-inquieta", "morcego-da-cripta"], elite: "mineiro-espectral" },
  sombrio: { minion: ["sombra-vazia", "morcego-vampiro"], elite: "arauto-do-vazio" },
  elemental: { minion: ["golem-de-carvao", "caranguejo-de-pedra"], elite: "automato-de-ferro" },
  dragao: { minion: ["serpente-da-comporta"], elite: "demonio-menor" },
  aberracao: { minion: ["aranha-tecela", "larva-gigante", "aranha-saltadora"], elite: "troll-do-lodo" },
};
const ELEMENTAL_BY_REGION: Record<number, { minion: string[]; elite: string }> = {
  5: { minion: ["espirito-da-nevasca"], elite: "gigante-de-gelo" },
  6: { minion: ["brasa-viva"], elite: "demonio-menor" },
};
const FERA_BY_REGION: Record<number, string[]> = { 5: ["lobo-glacial"], 9: ["harpia-de-granito"] };
/** O chefe de cada região (os desenhos grandes, 32 px). */
const BOSS_ART: Record<number, string> = {
  1: "rei-javali",
  2: "matriarca-do-musgo",
  3: "guardiao-da-forja",
  4: "medusa-ancia",
  5: "wyrm-de-gelo",
  6: "senhor-das-cinzas",
  7: "rei-das-comportas",
  8: "capataz-espectral",
  9: "rainha-aranha",
  10: "imperador-do-vazio",
};

const ARCH_NAME: Record<string, string> = {
  lacaio: "Lacaio",
  elite: "Elite",
  chefeMenor: "Chefe",
  chefe: "Chefe da masmorra",
  regional: "Chefe de Região",
};

const FAMILY_NAME: Record<Family, string> = {
  fera: "fera",
  humanoide: "humanoide",
  "morto-vivo": "morto-vivo",
  sombrio: "sombrio",
  elemental: "elemental",
  dragao: "dragão",
  aberracao: "aberração",
};

/** A arte de um inimigo da DG numa região (o `k` gira os lacaios). */
export function foeArt(e: Pick<EnemyInput, "archetype" | "family">, region: number, k: number): string {
  if (BOSSES.has(e.archetype)) return BOSS_ART[region] ?? "rei-javali";
  const fam = e.family ?? "fera";
  const base =
    fam === "elemental"
      ? (ELEMENTAL_BY_REGION[region] ?? FAMILY_ART.elemental)
      : fam === "fera" && FERA_BY_REGION[region]
        ? { minion: FERA_BY_REGION[region]!, elite: FAMILY_ART.fera.elite }
        : FAMILY_ART[fam];
  return e.archetype === "elite" ? base.elite : base.minion[k % base.minion.length]!;
}

let monsters: ReturnType<typeof createMonsters> | null = null;

/** O elenco das 4 salas da DG para um grupo de `members` (determinístico, como no servidor). */
export function roomFoes(dungeon: string, members: number): Foe[][] {
  const d = dungeonById(dungeon);
  if (!d) return [];
  monsters ??= createMonsters();
  const rooms = dungeonRooms(d, members, monsters);
  let k = 0;
  return rooms.map((list) =>
    list.map((e) => {
      const boss = BOSSES.has(e.archetype);
      const name =
        e.archetype === "regional"
          ? d.region.bossName
          : boss
            ? (ARCH_NAME[e.archetype] ?? "Chefe")
            : `${ARCH_NAME[e.archetype] ?? "Lacaio"} ${FAMILY_NAME[e.family ?? "fera"]}`;
      return { art: foeArt(e, d.region.index, k++), boss, name, hp: e.hp, level: e.level, magic: !!e.magicAuto };
    }),
  );
}

/** Um inimigo invocado pelo chefe (fora do elenco): lacaio da família do chefe. */
export function summonedFoe(dungeon: string): Foe {
  const d = dungeonById(dungeon);
  const fam = d?.region.families[0] ?? "fera";
  return { art: foeArt({ archetype: "lacaio", family: fam }, d?.region.index ?? 1, 0), boss: false, name: "Lacaio invocado", hp: 1, level: d?.level ?? 1, magic: false };
}

// ---- o roteiro de um segundo -------------------------------------------------------

/** "frasco": o arremesso do alquimista, que voa em arco (peça 71). */
export type Shot = "flecha" | "virote" | "orbe" | "lanca" | "frasco";
/**
 * "mana": poção de mana (o número sobe em azul; a vida não muda). "absorve": o escudo segurou (só na
 * luta em ordem; a vida não muda).
 */
export type HitHow = "dano" | "cura" | "mana" | "bloqueio" | "erro" | "imune" | "absorve";

/** Um passo do roteiro, `at` ms depois do começo do segundo. Atores como nos eventos: herói 0–3, inimigo 100+. */
export type Cue =
  | { k: "lunge"; at: number; who: number; to: number }
  | { k: "shot"; at: number; dur: number; from: number; to: number; shot: Shot; el: Element }
  | {
      k: "hit";
      at: number;
      who: number;
      v: number;
      el: Element | "cura" | "mana";
      how: HitHow;
      /** Crítico (número amarelo e maior) e tique de DoT (a cor do tipo); 26/11/2026. */
      crit?: boolean;
      dot?: DotKind;
      /** Cura que se repete a cada golpe (roubo de vida): um sinal discreto no lugar do efeito de cura. */
      steal?: true;
    }
  | { k: "burst"; at: number; who: number; el: Element }
  | { k: "slash"; at: number; who: number; el: Element }
  | { k: "die"; at: number; who: number }
  | { k: "fall"; at: number; who: number }
  | { k: "loot"; at: number; on: number; coins: boolean }
  // Efeitos de skill (fase 1, 26/11/2026; receitas em skillFx.ts).
  /** Lâminas girando em volta de quem soltou (Redemoinho). */
  | { k: "spin"; at: number; who: number; el: Element }
  /** Projéteis caindo do alto no alvo (Chuva de Flechas). */
  | { k: "rain"; at: number; who: number; art: "flecha"; n: number }
  /** Uma pedra caindo no alvo (Meteoro). */
  | { k: "drop"; at: number; who: number; art: "meteoro" }
  /** Raio de um ponto ao outro (Raio em Cadeia). */
  | { k: "beam"; at: number; from: number; to: number; el: Element }
  /** A skill saiu (evento `lanca`): a cena resolve os alvos pela receita (nuvem, anel, flocos, bolha). */
  | { k: "cast"; at: number; who: number; s: string };

export interface PlanInput {
  /** Os eventos do segundo, como vieram (tipos desconhecidos passam batido). */
  events: readonly { k: string }[];
  gears: readonly HeroGear[];
  classes: readonly ClassId[];
  /** Os inimigos da sala na ordem da corrida (ataque mágico ou não). */
  foes: readonly { magic: boolean }[];
  /** O grupo acabou de chegar: tudo começa depois disto. */
  delay?: number;
}

export interface Plan {
  cues: Cue[];
  /** Quando o último golpe ou queda acabou de passar. */
  end: number;
}

const MELEE_LAND = 90;
const SHOT_MS = 190;
const SPELL_MS = 210;
/** O frasco do alquimista leva um pouco mais: o arco precisa de tempo para ser lido. */
export const LOB_MS = 260;
/** Efeitos de skill (fase 1). */
export const SPIN_MS = 360;
export const RAIN_MS = 300;
export const DROP_MS = 320;
export const BEAM_MS = 200;
export const CAST_MS = 420;
const CHAIN_STEP = 70;
/** Folga no fim da janela para o último tiro chegar e o corpo cair. */
const TAIL = 330;
const MAX_STEP = 160;

/** A cor da magia de cada classe (o dano mágico do v5 não tem elemento: é o da classe). */
const MAGIC_OF_CLASS: Partial<Record<ClassId, Element>> = {
  mago: "fogo",
  druida: "terra",
  padre: "sagrado",
  paladino: "sagrado",
};

/** O elemento do dano de uma skill de herói: físico, sagrado ou a magia da classe. */
function skillElement(cls: ClassId | undefined, skill: string): Element {
  const s = cls ? skillInfoOf(cls, skill) : undefined;
  for (const e of s?.effects ?? [])
    if (e.type === "dano" || e.type === "dot") {
      const el = e.type === "dano" ? e.parts[0]?.element : e.element;
      if (el === "sagrado") return "sagrado";
      if (el === "magico") return (cls && MAGIC_OF_CLASS[cls]) ?? "energia";
      return "fisico";
    }
  return (cls && MAGIC_OF_CLASS[cls]) ?? "energia";
}

/** As mecânicas que caem em todos de uma vez (§12.3; a Conjuração desde a Fase 4). */
const AREA = new Set(["pulso", "cataclismo", "fase-final", "conjuracao"]);

/** As mecânicas avisadas que caem no grupo inteiro: a cena marca todos os heróis de pé. */
const WARNED_AREA = new Set(["pulso", "talho", "conjuracao"]);

/**
 * Um preparo de chefe que a cena mostra nele (D157): quem prepara, a mecânica, em quem ele mira (só
 * nas que vão num alvo), se cai em todos, a hora em que o aviso chegou (o relógio da cena, em ms) e
 * quanto faltava para o golpe.
 */
export interface Telegraph {
  who: number;
  s: string;
  target?: number;
  area: boolean;
  t0: number;
  ms: number;
}

/**
 * Os preparos depois dos eventos de um segundo. `cur`: os que a cena tinha; volta a mesma lista quando
 * nada mudou. O aviso acende um preparo (um por chefe e mecânica; o aviso repetido recomeça o dele); o
 * golpe apaga o dele; a Postura quebrada apaga todos os daquele chefe (o golpe anunciado não sai, e o
 * que continua valendo a luta avisa de novo); a sala nova apaga tudo. A troca de fase não apaga nada:
 * os golpes só chegam mais cedo.
 */
export function nextTelegraphs(events: readonly { k: string }[], cur: readonly Telegraph[], now: number): readonly Telegraph[] {
  let list = cur;
  for (const raw of events) {
    const e = raw as { k: string; a?: number; b?: number; s?: string; in?: number };
    if (e.k === "sala") {
      if (list.length > 0) list = [];
    } else if (e.k === "aviso") {
      if (e.a === undefined || e.a < FOE_BASE || !e.s || !e.in) continue;
      const t: Telegraph = { who: e.a, s: e.s, ...(e.b === undefined ? {} : { target: e.b }), area: WARNED_AREA.has(e.s), t0: now, ms: e.in * 100 };
      list = [...list.filter((x) => x.who !== t.who || x.s !== t.s), t];
    } else if (e.k === "mecanica" && e.a !== undefined && list.length > 0) {
      const left = list.filter((x) => x.who !== e.a || (e.s !== "quebra" && x.s !== e.s));
      if (left.length !== list.length) list = left;
    }
  }
  return list;
}

/**
 * O preparo que a cena mostra agora: o que cai primeiro. `grace`: quanto um preparo espera além do
 * tempo dele (o golpe chega com o segundo seguinte, e o chefe atordoado atrasa o relógio dele); passou
 * disso, sai da conta.
 */
export function shownTelegraph(list: readonly Telegraph[], now: number, grace: number): Telegraph | null {
  let best: Telegraph | null = null;
  for (const t of list) {
    if (now > t.t0 + t.ms + grace) continue;
    if (!best || t.t0 + t.ms < best.t0 + best.ms) best = t;
  }
  return best;
}

/** A janela em que a luta de um segundo passa quando vem em ordem; o resto do segundo é folga de rede. */
export const ORDER_MS = 850;
/** O corpo cai um instante depois do golpe que matou. */
const DEATH_AFTER = 30;
/** O número de um tique contínuo sai antes da queda de quem ele derrubou. */
const FLOW_BEFORE_DEATH = 60;
/** O número que não vem de golpe (cura, poção, tique, escudo) sobe um instante depois do gesto. */
const NUMBER_LEAD = 60;

/** De onde sai o instante de cada evento: espalhado na janela (os somados) ou o da luta (em ordem). */
interface Clock {
  start: number;
  /** O instante do evento `i`; a ação gasta a vez dela. */
  take(i: number): number;
  /** O instante em que o evento `i` cai, sem gastar a vez de ninguém. */
  peek(i: number): number;
  /** O instante é o do impacto: o gesto (o passo, o tiro) sai antes, o tempo de chegar. */
  early: boolean;
}

/**
 * O roteiro de um segundo pelos eventos somados. As ações (golpes, magias, poções) se espalham na
 * janela na ordem em que a simulação as fez; o ataque em área do chefe sai de uma vez em todos. A
 * queda e o abate esperam o golpe que matou chegar.
 */
/**
 * Os eventos somados do segundo com o roubo de vida marcado. O quadro somado não leva a marca; quem diz
 * é a linha do tempo do mesmo segundo. Quando o mesmo autor, alvo e origem também têm cura lançada, a
 * soma fica como cura comum.
 */
export function withSteals<E extends { k: string }>(events: readonly E[], line: readonly TimelineEvent[]): (E & { rv?: true })[] {
  const only = new Map<string, boolean>();
  for (const e of line)
    if (e.k === "magia" && e.cura) {
      const key = `${e.a}|${e.b}|${e.s}`;
      only.set(key, (only.get(key) ?? true) && e.rv === true);
    }
  return events.map((ev) => {
    const e = ev as { k: string } as FightEvent;
    return e.k === "magia" && e.cura && only.get(`${e.a}|${e.b}|${e.s}`) ? { ...ev, rv: true as const } : ev;
  });
}

export function planSecond(p: PlanInput): Plan {
  const start = Math.max(0, p.delay ?? 0);
  const actions = p.events.filter((e) => e.k === "golpe" || e.k === "magia" || e.k === "pocao").length;
  const span = Math.max(0, SECOND_MS - start - TAIL);
  const step = actions > 1 ? Math.min(MAX_STEP, span / (actions - 1)) : 0;
  let j = 0;
  return script(p, {
    start,
    take: () => Math.round(start + j++ * step),
    peek: () => Math.round(start + j * step),
    early: false,
  });
}

export interface TimelineInput extends Omit<PlanInput, "events"> {
  /** A linha do tempo do segundo (`unpackTimeline` do `tl` do quadro). */
  events: readonly TimelineEvent[];
}

/** O que tem número e vez própria dentro do décimo de segundo. */
const ACTION = new Set(["golpe", "magia", "pocao", "absorve"]);

const tickOf = (e: { t: number }) => (e.t >= 0 && e.t <= 9 ? Math.floor(e.t) : e.t > 9 ? 9 : 0);

/** O número como a tela mostra: inteiro, e nunca zero para o que acertou. */
function shown(e: TimelineEvent): TimelineEvent {
  if (!("v" in e) || !(e.v > 0)) return e;
  const v = Math.max(1, Math.round(e.v));
  return v === e.v ? e : { ...e, v };
}

/**
 * O roteiro de um segundo com a luta em ordem (Fase 7 do rework): cada acontecimento toca no décimo
 * de segundo em que a luta o fez, na ordem dela; os que caem no mesmo décimo se abrem dentro dele.
 * O número aparece no instante do acontecimento (o passo e o tiro saem antes, o tempo de chegar). O
 * que é contínuo (veneno, queimadura, cura por segundo) vem somado no segundo e se espalha pela
 * janela, sem passar da queda de quem ele derrubou.
 */
export function planTimeline(p: TimelineInput): Plan {
  const start = Math.max(0, Math.min(ORDER_MS / 2, p.delay ?? 0));
  // O primeiro décimo cai um passo depois do começo: o golpe de perto dele sai sem atraso.
  const slot = (ORDER_MS - start - MELEE_LAND) / 10;
  const ev = p.events;
  const perTick = new Array<number>(10).fill(0);
  let flows = 0;
  for (const e of ev) {
    if (e.fl) flows++;
    else if (ACTION.has(e.k)) perTick[tickOf(e)]!++;
  }
  const times = new Array<number>(ev.length).fill(start);
  const used = new Array<number>(10).fill(0);
  const death = new Map<number, number>();
  ev.forEach((e, i) => {
    if (e.fl) return;
    const d = tickOf(e);
    const n = perTick[d]!;
    // Quem não é ação (a skill que saiu, o aviso, o abate) cai junto com a ação seguinte do décimo.
    const k = ACTION.has(e.k) ? used[d]!++ : Math.min(used[d]!, Math.max(0, n - 1));
    times[i] = Math.round(start + MELEE_LAND + (d + (n > 0 ? k / n : 0)) * slot);
    if (e.k === "abate" || e.k === "queda") death.set(e.b, times[i]!);
  });
  let f = 0;
  ev.forEach((e, i) => {
    if (!e.fl) return;
    const spread = start + ((f++ + 0.5) * (ORDER_MS - start)) / flows;
    const dies = "b" in e && typeof e.b === "number" ? death.get(e.b) : undefined;
    times[i] = Math.round(dies === undefined ? spread : Math.min(spread, Math.max(start, dies - FLOW_BEFORE_DEATH)));
  });
  const plan = script(
    { ...p, events: ev.map(shown) },
    { start, take: (i) => times[i] ?? start, peek: (i) => times[i] ?? start, early: true },
  );
  // A vida fecha no quadro assim que o último passo sai: o que ainda voa na tela é só desenho.
  return { cues: plan.cues, end: (plan.cues.at(-1)?.at ?? start) + 40 };
}

/** Os eventos de um segundo viram passos; o relógio diz quando cada um cai. */
function script(p: PlanInput, clock: Clock): Plan {
  const start = clock.start;
  // Em ordem, o impacto nunca passa na frente do anterior: o tiro do primeiro décimo demora a
  // chegar, e o golpe de perto do décimo seguinte espera por ele.
  let floor = start;
  const depart = (t: number, lead: number) => {
    if (!clock.early) return t;
    floor = Math.max(t, start + lead, floor);
    return floor - lead;
  };
  const cues: Cue[] = [];
  const landed = new Map<number, number>();
  let area = null as { key: string; t: number; n: number; last: number } | null;
  let end = start;
  const push = (c: Cue, dur = 0) => {
    cues.push(c);
    end = Math.max(end, c.at + dur);
  };
  const hit = (
    who: number,
    at: number,
    v: number,
    el: Element | "cura" | "mana",
    how: HitHow,
    tag: { crit?: boolean; dot?: DotKind; steal?: boolean } = {},
  ) => {
    push({ k: "hit", at, who, v, el, how, ...(tag.crit ? { crit: true } : {}), ...(tag.dot ? { dot: tag.dot } : {}), ...(tag.steal ? { steal: true } : {}) }, 120);
    if (how !== "cura" && how !== "mana") landed.set(who, at);
  };

  for (let i = 0; i < p.events.length; i++) {
    const e = p.events[i] as TimelineBody & { fl?: true; rv?: true };
    // O número que não vem de golpe. O contínuo (somado no segundo) já chega com o lugar dele na
    // janela e não entra na fila dos impactos.
    const flow = clock.early && e.fl === true;
    const numberAt = (t: number) => (flow ? t : depart(t, NUMBER_LEAD) + NUMBER_LEAD);
    switch (e.k) {
      case "golpe": {
        area = null;
        const t = clock.take(i);
        const how: HitHow = e.bl === "erro" ? "erro" : e.bl === "bloqueio" ? "bloqueio" : e.v > 0 ? "dano" : "imune";
        if (e.a >= FOE_BASE) {
          if (p.foes[e.a - FOE_BASE]?.magic) {
            const t0 = depart(t, SPELL_MS);
            push({ k: "shot", at: t0, dur: SPELL_MS, from: e.a, to: e.b, shot: "orbe", el: "morte" }, SPELL_MS);
            hit(e.b, t0 + SPELL_MS, e.v, "morte", how);
          } else {
            const t0 = depart(t, MELEE_LAND);
            push({ k: "lunge", at: t0, who: e.a, to: e.b }, 140);
            hit(e.b, t0 + MELEE_LAND, e.v, "fisico", how);
          }
          break;
        }
        const g = p.gears[e.a];
        const crit = { crit: e.cr === true };
        if (g && (g.look === "arco" || g.look === "besta")) {
          const t0 = depart(t, SHOT_MS);
          push({ k: "shot", at: t0, dur: SHOT_MS, from: e.a, to: e.b, shot: g.look === "besta" ? "virote" : "flecha", el: "fisico" }, SHOT_MS);
          hit(e.b, t0 + SHOT_MS, e.v, "fisico", how, crit);
        } else if (g && (g.look === "varinha" || g.look === "cajado")) {
          const el = MAGIC_OF_CLASS[p.classes[e.a]!] ?? g.element;
          const t0 = depart(t, SHOT_MS);
          push({ k: "shot", at: t0, dur: SHOT_MS, from: e.a, to: e.b, shot: "orbe", el }, SHOT_MS);
          hit(e.b, t0 + SHOT_MS, e.v, el, how, crit);
          if (how === "dano") push({ k: "burst", at: t0 + SHOT_MS, who: e.b, el }, 200);
        } else {
          const t0 = depart(t, MELEE_LAND);
          push({ k: "lunge", at: t0, who: e.a, to: e.b }, 140);
          hit(e.b, t0 + MELEE_LAND, e.v, "fisico", how, crit);
        }
        break;
      }
      case "magia": {
        if (e.cura) {
          area = null;
          hit(e.b, numberAt(clock.take(i)), e.v, "cura", "cura", { steal: e.rv === true });
          break;
        }
        if (e.a < FOE_BASE) {
          const cls = p.classes[e.a];
          const el = skillElement(cls, e.s);
          const fx = castFx(e.s);
          // Skill com receita de acerto (fase 1): os alvos de quem soltou saem juntos, um efeito só.
          if (!e.dt && e.b >= FOE_BASE && fx?.on === "acerto") {
            const missed = e.bl === "erro";
            const how: HitHow = missed ? "erro" : "dano";
            const crit = { crit: e.cr === true };
            const key = `${e.a}|${e.s}`;
            const first = area?.key !== key;
            if (first) {
              const lead = fx.kind === "giro" ? 120 : fx.kind === "chuva" ? RAIN_MS : fx.kind === "queda" ? DROP_MS : NUMBER_LEAD;
              area = { key, t: depart(clock.take(i), lead), n: 0, last: e.a };
            }
            const g = area!;
            switch (fx.kind) {
              case "giro":
                if (first) push({ k: "spin", at: g.t, who: e.a, el }, SPIN_MS);
                if (!missed) push({ k: "slash", at: g.t + 120, who: e.b, el }, 200);
                hit(e.b, g.t + 120, e.v, el, how, crit);
                break;
              case "chuva":
                push({ k: "rain", at: g.t, who: e.b, art: fx.art, n: fx.n }, RAIN_MS);
                hit(e.b, g.t + RAIN_MS, e.v, el, how, crit);
                break;
              case "queda":
                push({ k: "drop", at: g.t, who: e.b, art: fx.art }, DROP_MS);
                if (!missed) push({ k: "burst", at: g.t + DROP_MS, who: e.b, el }, 200);
                hit(e.b, g.t + DROP_MS, e.v, el, how, crit);
                break;
              case "cadeia": {
                const at = g.t + g.n * CHAIN_STEP;
                // O raio é branco-azulado (o tom de gelo da paleta), não o fogo da magia do mago.
                push({ k: "beam", at, from: g.last, to: e.b, el: "gelo" }, BEAM_MS);
                if (!missed) push({ k: "burst", at: at + 60, who: e.b, el: "gelo" }, 200);
                hit(e.b, at + 60, e.v, el, how, crit);
                g.last = e.b;
                break;
              }
            }
            g.n++;
            break;
          }
          area = null;
          const t = clock.take(i);
          // Skill num aliado sem cura (escudo, reforço): um brilho, sem dano.
          if (e.b < FOE_BASE) {
            push({ k: "burst", at: t, who: e.b, el: "sagrado" }, 200);
            break;
          }
          if (e.dt) {
            hit(e.b, numberAt(t), e.v, el, "dano", { dot: e.dt });
            break;
          }
          const melee = !isRanged(p.gears[e.a]?.look ?? "punhos");
          // A skill errou o alvo (Precisão × Fuga): o golpe sai, sem o impacto.
          const missed = e.bl === "erro";
          const how: HitHow = missed ? "erro" : "dano";
          const crit = { crit: e.cr === true };
          // O alquimista arremessa: todo frasco do kit dele sai em arco, com a arma que for, e
          // estoura no verde da classe (peça 71). O número segue na cor do dano.
          if (cls === "alquimista" && skillInfoOf(cls, e.s)) {
            const t0 = depart(t, LOB_MS);
            push({ k: "shot", at: t0, dur: LOB_MS, from: e.a, to: e.b, shot: "frasco", el }, LOB_MS);
            if (!missed) push({ k: "burst", at: t0 + LOB_MS, who: e.b, el: "terra" }, 200);
            hit(e.b, t0 + LOB_MS, e.v, el, how, crit);
            break;
          }
          if (el === "fisico" && melee) {
            const t0 = depart(t, MELEE_LAND);
            push({ k: "lunge", at: t0, who: e.a, to: e.b }, 140);
            if (!missed) push({ k: "slash", at: t0 + MELEE_LAND, who: e.b, el }, 200);
            hit(e.b, t0 + MELEE_LAND, e.v, el, how, crit);
          } else {
            const shot: Shot = el === "fisico" ? (cls === "cacador" ? "flecha" : "lanca") : "orbe";
            const t0 = depart(t, SPELL_MS);
            push({ k: "shot", at: t0, dur: SPELL_MS, from: e.a, to: e.b, shot, el }, SPELL_MS);
            if (!missed) push({ k: "burst", at: t0 + SPELL_MS, who: e.b, el }, 200);
            hit(e.b, t0 + SPELL_MS, e.v, el, how, crit);
          }
          break;
        }
        // Tique contínuo de um monstro (a maldição, o dreno), na luta em ordem: só o número.
        if (e.fl) {
          area = null;
          hit(e.b, numberAt(clock.take(i)), e.v, "morte", "dano", e.dt ? { dot: e.dt } : {});
          break;
        }
        // Mecânica do chefe (§12.3): em área (Pulso, Cataclismo) sai de uma vez em todos.
        if (AREA.has(e.s)) {
          const el: Element = e.s === "cataclismo" ? "fogo" : "morte";
          const key = `${e.a}|${e.s}`;
          if (area?.key !== key) area = { key, t: depart(clock.take(i), 120), n: 0, last: e.a };
          push({ k: "burst", at: area.t + 120, who: e.b, el }, 200);
          hit(e.b, area.t + 120, e.v, el, "dano");
          break;
        }
        area = null;
        const t = clock.take(i);
        if (e.s === "golpe-pesado" || e.s === "investida" || e.s === "marca") {
          const t0 = depart(t, MELEE_LAND);
          push({ k: "lunge", at: t0, who: e.a, to: e.b }, 140);
          push({ k: "slash", at: t0 + MELEE_LAND, who: e.b, el: "fisico" }, 200);
          hit(e.b, t0 + MELEE_LAND, e.v, "fisico", "dano");
        } else {
          const t0 = depart(t, SPELL_MS);
          push({ k: "shot", at: t0, dur: SPELL_MS, from: e.a, to: e.b, shot: "orbe", el: "morte" }, SPELL_MS);
          push({ k: "burst", at: t0 + SPELL_MS, who: e.b, el: "morte" }, 200);
          hit(e.b, t0 + SPELL_MS, e.v, "morte", "dano");
        }
        break;
      }
      case "lanca": {
        const fx = castFx(e.s);
        if (fx?.on === "lancamento" && e.a < FOE_BASE) push({ k: "cast", at: clock.peek(i), who: e.a, s: e.s }, CAST_MS);
        break;
      }
      case "pocao": {
        area = null;
        const t = depart(clock.take(i), NUMBER_LEAD);
        if (e.mana) hit(e.a, t + NUMBER_LEAD, e.v, "mana", "mana");
        else hit(e.a, t + NUMBER_LEAD, e.v, "cura", "cura");
        break;
      }
      case "absorve":
        // O escudo segurou (só a luta em ordem conta isto): o número em quem tem o escudo.
        area = null;
        hit(e.b, depart(clock.take(i), NUMBER_LEAD) + NUMBER_LEAD, e.v, "fisico", "absorve");
        break;
      case "mecanica":
        // O chefe anuncia (a tela escreve qual): um brilho escuro nele. A Postura quebrada é do
        // grupo: o brilho sai claro.
        push(
          {
            k: "burst",
            at: clock.peek(i),
            who: e.a,
            el: e.s === "quebra" ? "sagrado" : "morte",
          },
          200,
        );
        break;
      case "cataclismo":
        // O buff do chefe que cresce (D24): uma chama nele a cada marca.
        push({ k: "burst", at: clock.peek(i), who: e.a, el: "fogo" }, 200);
        break;
      case "abate": {
        const at = (landed.get(e.b) ?? clock.peek(i)) + DEATH_AFTER;
        push({ k: "die", at, who: e.b }, 200);
        break;
      }
      case "queda": {
        const at = (landed.get(e.b) ?? clock.peek(i)) + DEATH_AFTER;
        push({ k: "fall", at, who: e.b }, 200);
        break;
      }
      default:
        // "sala" e "descanso": a cena troca a sala antes do roteiro. "aviso": a faixa da tela mostra.
        break;
    }
  }
  cues.sort((a, b) => a.at - b.at);
  return { cues, end };
}

/** Vida mostrada depois de um passo do roteiro (a cena fecha o segundo com a vida do quadro). */
export function afterHit(hp: number, max: number, c: { v: number; how: HitHow }): number {
  if (c.how === "cura") return Math.min(max, hp + c.v);
  if (c.how === "dano" || c.how === "bloqueio") return Math.max(0, hp - c.v);
  return hp;
}

export type FrameStep = "reset" | "animate" | "same" | "snap";

/**
 * O que fazer com o quadro que chegou: outra corrida (ou a primeira) começa do estado, sem
 * animar; o segundo seguinte anima; o mesmo segundo de novo (o servidor reenviou o estado ao
 * voltar) não faz nada; um pulo para frente anima só o último segundo, por cima do estado.
 */
export function frameStep(prev: { run: string; s: number } | null, run: string, s: number): FrameStep {
  if (!prev || prev.run !== run) return "reset";
  if (s === prev.s) return "same";
  if (s > prev.s) return "animate";
  return "snap";
}

/** A sala acabou e há outra depois: hora do grupo andar até a porta. */
export function roomCleared(frame: Pick<RunFrame, "st" | "x">, stages = ROOMS): boolean {
  return frame.x.length > 0 && frame.x.every((v) => v <= 0) && frame.st < stages - 1;
}

/** O nome cabe na largura; senão corta em palavra (ou letra) com reticências. */
export function fitName(name: string, maxW: number, measure: (s: string) => number): string {
  if (measure(name) <= maxW) return name;
  const words = name.split(" ");
  for (let n = words.length - 1; n >= 1; n--) {
    const s = `${words.slice(0, n).join(" ")}…`;
    if (measure(s) <= maxW) return s;
  }
  for (let n = name.length - 1; n >= 1; n--) {
    const s = `${name.slice(0, n).trimEnd()}…`;
    if (measure(s) <= maxW) return s;
  }
  return "…";
}

/**
 * A cor do número de dano (26/11/2026, pedido do dono): físico branco, crítico amarelo (e maior),
 * mágico magenta, veneno verde, queimadura laranja. O que o dono não listou: sangramento
 * vermelho-escuro, sagrado dourado-claro e o dano que o herói recebe em vermelho. Cura (+, verde) e
 * mana (+, azul) seguem as do elemento.
 */
export const DAMAGE_COLOR = {
  fisico: 0xffffff,
  critico: 0xffd21f,
  magico: 0xe05cff,
  veneno: 0x8eff3c,
  queimadura: 0xff8a1e,
  sangramento: 0xd9343f,
  sagrado: 0xffe9a3,
  recebido: 0xff5c5c,
} as const;

export function damageColor(
  c: { el: Element | "cura" | "mana"; crit?: boolean; dot?: DotKind },
  onHero: boolean,
): number {
  if (onHero) return DAMAGE_COLOR.recebido;
  if (c.dot === "veneno" || c.dot === "queimadura" || c.dot === "sangramento") return DAMAGE_COLOR[c.dot];
  if (c.crit) return DAMAGE_COLOR.critico;
  if (c.el === "fisico") return DAMAGE_COLOR.fisico;
  if (c.el === "sagrado") return DAMAGE_COLOR.sagrado;
  return DAMAGE_COLOR.magico;
}
