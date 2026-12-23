import type { AmmoStock } from "../ammo.ts";
import type { AmmoGrade } from "../content.ts";
import type { HeroStats } from "../formulas.ts";
import { type Balance, balance as gameBalance } from "../formulas.ts";
import type {
  BossDot,
  BuffStat,
  Condition,
  DebuffStat,
  DotKind,
  Effect,
  Element,
  EnemyInput,
  EnemyScope,
  EnemyState,
  FighterInput,
  FightEvent,
  FightFrame,
  FightOptions,
  FightResult,
  FrameAggro,
  FrameStatus,
  KillEvent,
  MechanicEvent,
  ResourceGain,
  School,
  SkillDef,
  SkillHook,
  StreakExtra,
  Talents,
  Targeting,
  TimelineBody,
  TimelineEvent,
} from "./types.ts";
import { FOE_BASE } from "./types.ts";

/**
 * O motor de luta da engine nova (spec §5): tiques de 0,1 s, a ordem do golpe, os tipos de dano, a
 * diferença de nível, a ameaça (110% para trocar, provocar a 150%), a IA das skills com condições e
 * "Segurar explosão", poções de 1 por segundo, a regeneração e os efeitos e adereços das 42 skills.
 *
 * Dois modos: "esperado" troca cada rolagem pelo valor médio (é o modelo do gabarito em Python, que
 * calibrou o spec, e serve para a paridade e para afinar números); "aleatorio" rola de verdade, com a
 * fonte de números passada em `opts.random` (é o jogo e o Monte Carlo da §14.9). No modo esperado,
 * as chances de adereço (proc) viram um acumulador: dispara quando a soma das chances passa de 1, o
 * que mantém a taxa média sem sorteio.
 *
 * A ordem de um tique segue a do gabarito: alvo de cada inimigo → Cataclismo → ações dos inimigos →
 * cada herói vivo, na ordem do grupo (mana, HoTs, poção, auto-ataque, DoTs, skill).
 */

export const TICK_SECONDS = 0.1;

/**
 * O custo de mana de uma skill compilada para quem a solta (D44): a INT barateia
 * (cfg.mana.costCutPerInt). A ficha, a tela da corrida e o motor usam esta conta.
 */
export function skillManaCostFor(
  s: Pick<SkillDef, "manaPct">,
  stats: Pick<HeroStats, "manaBase" | "attrs">,
  B: Balance = gameBalance,
): number {
  return (
    (s.manaPct * stats.manaBase) /
    (1 + B.cfg.mana.costCutPerInt * stats.attrs.INT)
  );
}

/** Fonte de números em [0, 1) a partir do RNG com semente do jogo (game/rng.ts). */
export function randomSource(rng: { u32(): number }): { next(): number } {
  return { next: () => rng.u32() / 4294967296 };
}

interface Timed {
  stat: BuffStat | DebuffStat;
  value: number;
  until: number;
  /** A skill que pôs e o herói (a tela da corrida lê; `selfless` também). */
  src?: string;
  by?: number;
  /** Não vale para quem soltou (`excludeCaster` do efeito). */
  selfless?: boolean;
  /** Sem prazo: sai quando quem soltou cai. */
  aura?: boolean;
}

/** O que a tela precisa saber de um dano (só gravação: não muda a luta). */
interface HitTag {
  crit?: boolean;
  dot?: DotKind;
  /** A cura que se repete a cada golpe (roubo de vida); só a linha do tempo leva (`TimelineEvent.rv`). */
  rv?: boolean;
}

interface Dot {
  key: string;
  /** Para a tela: a cor do número do tique. */
  kind: DotKind;
  perSec: number;
  until: number;
  /** A duração de uma aplicação, em segundos: é o que a adaga renova (Ferir, D79). */
  dur: number;
  enemy: number;
  nextPulse: number;
  /** Veio do golpe básico (o Talho do machado): conta como dano de ataque básico. */
  auto?: boolean;
  tickStun?: { chance: number; durationMs: number };
  /** Cura de quem conjurou, em fração do HP máximo por segundo, enquanto o inimigo queima. */
  selfHeal?: number;
  /** Multiplicador de ameaça da skill que pôs o DoT (Consagração ×2), como no dano direto. */
  threatMult?: number;
  /** A fração de cada tique que vira cura (Seiva Roubada, Raízes Sugadoras, Predador). */
  leech?: number;
  /** O teto de camadas com que foi posto, quando passa de 1: o que a Praga Viva respeita ao pular. */
  cap?: number;
  /**
   * O que o DoT causa ao acabar num inimigo vivo: `coef` × o ataque de quem pôs, com os
   * multiplicadores da skill na hora em que ela saiu (Zero Absoluto).
   */
  end?: { coef: number; mult: number; element: Element; state?: EnemyState };
}

/** Uma cura contínua num herói. */
interface Hot {
  key: string;
  perSec: number;
  pctMaxHpPerSec: number;
  until: number;
  src: Hero;
  /** A duração de uma aplicação (s) e o teto de camadas: o que o Semear e o Replantar leem. */
  dur: number;
  cap: number;
  /** Quando começa a curar (Renovo); sem o campo, já. */
  from?: number;
  /** Semear: ao acabar ou ser colhida, pula com esta fração da duração. */
  reseed?: number;
}

/** A Casca de Espinhos num herói. */
interface Thorns {
  by: Hero;
  coef: number;
  until: number;
  /** A cura por golpe sofrido (× MATQ de quem pôs), a proteção e a ameaça a mais do protegido. */
  heal: number;
  guard: number;
  threat: number;
  all: boolean;
  aura: boolean;
  src: string;
  /** Quando o retorno e a cura voltam a valer (uma vez por segundo cada um). */
  nextAt: number;
  healAt: number;
}

/**
 * Um efeito do chefe no herói. No DoT (D71): `by` é o chefe que pôs; com `raw`, `value` é o golpe
 * bruto por segundo (cortado pela DEF ou MDEF); sem ele, a fração do HP máx./s (dano verdadeiro).
 */
interface HeroDebuff {
  kind: string;
  until: number;
  value: number;
  by?: number;
  /** O chefe que pôs, quando o efeito não tem `by` (Drenar Mana): só a tela lê. */
  from?: number;
  raw?: boolean;
  magic?: boolean;
  /** Peste (Fase 4): as camadas, e os segundos que ela dura em quem a recebe no pulo. */
  stacks?: number;
  jump?: number;
}

/**
 * Os DoTs de chefe (D71 e a Peste da Fase 4): todos saem com a purificação e contam como "aliado
 * amaldiçoado".
 */
const BOSS_DOTS: ReadonlySet<string> = new Set<string>([
  "maldicao",
  "sangramento",
  "veneno",
  "peste",
]);
/** Os golpes mirados num herói só (o Interpor os desvia) e os que caem em todos de uma vez. */
const AIMED_HITS: ReadonlySet<string> = new Set<string>([
  "golpe",
  "golpe-pesado",
  "investida",
  "marca",
]);
/** O golpe básico mágico: um golpe, para o afixo "Dano por acerto". */
const ON_HIT = { onHit: true } as const;
const AREA_HITS: ReadonlySet<string> = new Set<string>([
  "pulso",
  "talho",
  "conjuracao",
]);
const DOT_KIND: Record<string, DotKind> = {
  maldicao: "dot",
  sangramento: "sangramento",
  veneno: "veneno",
  peste: "veneno",
};

/** Um estado com nome num inimigo: até quando, quem pôs e quanto cura quem bate nele. */
interface StateMark {
  until: number;
  by: number;
  /** A fração da vida máxima que quem pôs cura ao bater no alvo (uma vez por segundo). */
  own: number;
  /** A mesma cura para qualquer herói que bata (Marca do Juízo). */
  all: number;
  /** + no dano sagrado que o alvo sofre de qualquer herói (Juízo Coletivo). */
  holy: number;
  /** A skill ou o nó que pôs (só a tela lê). */
  src: string;
}

/** Abaixo de que fração da vida vale a redução de dano de quem está ferido (`reducaoFerido`). */
const WOUNDED_BELOW = 0.3;
/** Quanto dura o escudo de quem volta à luta quando o efeito não diz (Volta Limpa). */
const BACK_SHIELD_MS = 8000;
/** Juramento do Boticário: a poção de mana só vai para quem está abaixo desta fração de mana. */
const THROW_MANA_BELOW = 0.7;
/**
 * A poção arremessada com cargas guarda a última para a emergência: quem não é tanque na linha de
 * emergência, ou o tanque abaixo disto.
 */
const RESERVE_TANK_BELOW = 0.35;

interface Hero {
  i: number;
  input: FighterInput;
  ch: HeroStats;
  hp: number;
  mp: number;
  alive: boolean;
  revived: boolean;
  cheatedDeath: boolean;
  /** Ameaça em cada inimigo. */
  threat: number[];
  cds: Map<string, number>;
  gcd: number;
  auto: number;
  potCd: number;
  /** A recarga da poção de mana quando cada poção tem a sua (`potions.cooldownRule: separada`). */
  mpCd: number;
  /** A última poção bebida (`alterna`: com as duas abaixo do limite, a vez é da outra). */
  lastPot: "hp" | "mp" | null;
  pots: number;
  /** Estoques separados de vida e mana (null = um estoque só, `pots`). */
  hpPots: number | null;
  mpPots: number | null;
  /**
   * D75: o que resta de cada carga de munição (na ordem de `input.ammo.loads`) e a carga em uso;
   * `ammoAt` no fim da lista é o tiro improvisado. null = o lutador não conta munição (o gabarito, o
   * simulador e quem não usa arco nem besta).
   */
  ammoLeft: number[] | null;
  ammoStart: number[] | null;
  ammoAt: number;
  shield: number;
  shieldUntil: number;
  /** A skill do escudo atual (só a tela lê). */
  shieldSrc?: string;
  /** Quem pôs o escudo atual (só o contador de contribuição lê). */
  shieldBy: Hero | null;
  /** O que acontece quando o escudo atual quebra (Reflexo Sagrado, Espinhos de Luz). */
  shieldBreak: {
    pct: number;
    targets: "area" | "atacante";
    caster: Hero;
    absorbed: number;
    /** O recurso que a quebra dá a quem pôs o escudo (Escudo Renovado). */
    resource: number;
  } | null;
  /** O escudo atual veio de uma skill e ainda não deu o ganho de "escudo gasto" a quem o pôs. */
  shieldGain: boolean;
  /** Quanto cada ponto do escudo atual segura de um golpe certeiro (Escudo Antecipado: 2). */
  shieldHeavy: number;
  /** O escudo atual: com quanto nasceu, quanto dura (s) e a mana que custou (Escudo Residual). */
  shieldFull: number;
  shieldDur: number;
  shieldCost: number;
  /** Anjo da Guarda: o golpe fatal até `until` deixa o herói com `hpPct` da vida. */
  ward: {
    until: number;
    hpPct: number;
    by: Hero;
    src: string;
    shieldPct: number;
    shieldMs: number;
    reset: boolean;
  } | null;
  /** Imunizar: o efeito negativo (pelo tipo) que não pega neste herói, e até quando. */
  immune: Map<string, number>;
  manaShield: {
    pct: number;
    until: number;
    spent: number;
    refund: number;
    src?: string;
    /** A fração do golpe no aliado com menos vida que sai desta mana (Escudo Prismático). */
    ally?: number;
    /** No fim, a mana gasta × isto vira dano em todos os inimigos (Implosão). */
    burst?: number;
  } | null;
  /** D66 Devoção: quem protege este herói (parte do dano dos monstros vai para ele). */
  devotion: {
    by: Hero;
    pct: number;
    until: number;
    minHp: number;
    src: string;
    /** Mártir: a chance de cada golpe desviado dar 1 do recurso a quem protege. */
    resource?: number;
    /** Laço de Luz: a fração do que o bloqueio de quem protege tirou que cura este herói. */
    heal?: number;
  } | null;
  buffs: Map<string, Timed>;
  /** Efeitos negativos no herói (Maldição, Drenar Mana), removíveis por purificação. */
  debuffs: Map<string, HeroDebuff>;
  hots: Hot[];
  dots: Dot[];
  /** A Casca de Espinhos que o protege (uma por herói: a nova substitui). */
  thorns: Thorns | null;
  /** Raízes Fundas: a cura contínua guardada para o próximo golpe, e de quem é. */
  bank: number;
  bankBy: Hero | null;
  /** Quando o Coração do Bosque pulsa de novo. */
  pulseAt: number;
  /** Ganchos que valem por um tempo (Espinhos de Aço enquanto a Muralha dura). */
  windows: { hook: SkillHook; until: number; src?: string }[];
  /** Conjuração em andamento (Meteoro). */
  casting: { skill: SkillDef; until: number; ally: Hero | undefined } | null;
  /** Bloqueou desde o último uso desta skill (Martelo da Justiça). */
  blockedSince: Set<string>;
  /** Acumuladores de chance do modo esperado. */
  acc: Map<string, number>;
  /** Golpes básicos que acertaram desde o último golpe do punhal (D79). */
  offHits: number;
  /** Recurso de classe (Fase 3): o que tem agora, o que entrou e o que as skills gastaram. */
  res: number;
  resGained: number;
  resSpent: number;
  /** Até quando nada gasta o recurso (o efeito `recurso` com duração e o Frenesi). */
  resHoldUntil: number;
  /** Frenesi (Fúria Imortal): até quando vale; depois, quantos golpes básicos não enchem o recurso. */
  frenzyUntil: number;
  resLockHits: number;
  /**
   * Dano Adiado (Monge): a dívida por pagar, quanto ela cobra por segundo e o inimigo do último
   * golpe adiado; e o que virou dívida, o que foi pago com vida e o que foi apagado nesta luta.
   */
  debt: number;
  debtRate: number;
  debtBy: number;
  debtIn: number;
  debtPaid: number;
  debtPurged: number;
  /** Alquimista: até quando a Vacina vale neste herói e até quando o Reciclar dele conta. */
  vaccineUntil: number;
  recycleUntil: number;
  /** Solvente Universal: a janela de Vulnerável (o fim dela) em que a skill já saiu de graça. */
  looseAt: number;
  /** Destilar: o recurso gasto que ainda não pagou uma poção; a Panaceia Viva já saiu nesta luta. */
  distilled: number;
  autoTonicUsed: boolean;
  /** Grande Explosão: a skill saiu com o recurso cheio e detona os DoTs de quem atingir. */
  blast: boolean;
  /** Serenidade: até quando dura, o que apaga ao acabar e até quando a dívida dela cobra devagar. */
  serenity: {
    until: number;
    purge: number;
    paySeconds: number;
    slowUntil: number;
    done: boolean;
  } | null;
  /** Interpor: até quando vale, quantos golpes ainda desvia e com que regras. */
  interpose: {
    until: number;
    left: number;
    cut: number;
    dodge: boolean;
    allyDamage: number;
    allyMs: number;
    counter: number;
    src: string;
  } | null;
  /** Quando cada ganho de recurso com limite por tempo volta a valer (`ResourceGain.everyMs`). */
  resGate: Map<string, number>;
  /** Passo Leve: o próximo golpe básico é crítico. Mil Palmas: as esquivas contadas e o golpe pronto. */
  nextCrit: boolean;
  dodgeCount: number;
  comboReady: boolean;
  /** Recarga própria das skills que disparam sozinhas (`autoCast`): id → quando volta. */
  autoCds: Map<string, number>;
  /** A Muralha de Guerra já segurou um golpe nesta luta. */
  lastWallUsed: boolean;
  /** O bônus do golpe que gastou todo o recurso (`resourceDump`), enquanto a skill resolve. */
  dumpBonus: number;
  /** Os pontos que a skill de gasto variável gastou, enquanto ela resolve (0 = fora dela). */
  spendPoints: number;
  /** Dia do Juízo: a skill de gasto variável saiu com o recurso cheio e acerta todos. */
  spendWide: boolean;
  /** As cargas das skills com cargas: id → quando cada uma volta. */
  charges: Map<string, number[]>;
  /** Os buffs dele que só contam contra alvo com um estado (`buff.vsState`). */
  vsBuffs: {
    key: string;
    stat: BuffStat;
    value: number;
    until: number;
    vs: EnemyState;
  }[];
  /** As skills com `opener` que já saíram nesta luta. */
  opened: Set<string>;
  /** Tem skill que nasce armada (`opener.auto`) e ela ainda não saiu nesta luta. */
  arming: boolean;
  /** A rajada (`volley`) está correndo: os golpes básicos saem em dobro e gastam o recurso. */
  volleying: boolean;
  /** Até quando o herói não sofre golpes (Intervenção Divina). */
  immuneUntil: number;
  /** A Intervenção Divina dele já saiu nesta corrida. */
  intervened: boolean;
  /** O Ressurgir dele já saiu nesta luta. */
  reviveUsed: boolean;
  /** Quando ele volta a curar por bater em alvo Julgado (uma vez por segundo). */
  stateHealAt: number;
  /** O bônus da skill que saiu com o recurso cheio (`resourceEmpower`), enquanto ela resolve. */
  empower: number;
  /** A mana que a skill em andamento custou (o escudo guarda para o Escudo Residual). */
  castCost: number;
  /** O Milagre e a Previdência dele já saíram nesta luta; quando a Barreira Divina volta. */
  miracleUsed: boolean;
  foresightUsed: boolean;
  barrierAt: number;
  /** Quantas vezes a skill do `nthCast` saiu desde a última troca (Ira Divina). */
  nthCount: number;
  /** Os inimigos em que o herói já acertou um golpe (Primeiro Sangue). */
  struck: Set<number>;
  /** O recurso que o herói tinha quando a skill que o gasta saiu, e quanto ela gastou (0 fora dela). */
  castRes: number;
  lastSpent: number;
  /** Quando a Praga estoura de novo. */
  burstAt: number;
  /** A Distração dele já saiu nesta luta. */
  standInUsed: boolean;
  /**
   * A sequência do recurso (`streak`): a escola da última skill com escola. A conta é o `res`.
   * `schoolCount`: as skills da escola do `schoolCast` desde a última que saiu de graça.
   */
  school: School | null;
  schoolCount: number;
  /** + no dano da skill em andamento (a Sobrecarregada, a Singularidade), enquanto ela resolve. */
  castBonus: number;
  /** A escola da skill Sobrecarregada em andamento: o extra dela entra quando a skill resolve. */
  surge: School | null;
  /** Quantas vezes cada skill já resolveu nesta luta (o gancho `bonus` `repetido`). */
  repeats: Map<string, number>;
  /** O Roubo de vida do equipamento: a vida que ele ainda pode devolver agora, e até quando foi contada. */
  leech: number;
  leechAt: number;
  /** O fogo que vira vida (Pirotécnico): a mesma conta, num balde só dele. */
  fireLeech: number;
  fireLeechAt: number;
  damage: number;
  autoDamage: number;
  healed: number;
  potionsUsed: number;
  autos: number;
  hpPotions: number;
  mpPotions: number;
  casts: Record<string, number>;
  /** Contribuição (só leitura): dano que chegou à vida, o que os escudos dele seguraram, esquivas e bloqueios. */
  taken: number;
  absorbed: number;
  dodges: number;
  blocks: number;
  /** O impacto que ele pôs na Postura dos inimigos (o que encheu a barra). */
  impact: number;
}

interface Enemy {
  i: number;
  input: EnemyInput;
  hp: number;
  alive: boolean;
  target: Hero | null;
  forced: Hero | null;
  forcedUntil: number;
  stunnedUntil: number;
  /** De quem e de que veio o atordoamento que vale agora (só a tela lê). */
  stunnedBy: { a: number; o: string } | null;
  /** Postura: o que já encheu, o tamanho da barra agora e até quando está Vulnerável. */
  posture: number;
  postureMax: number;
  vulnerableUntil: number;
  autoTimer: number;
  busterTimer: number;
  pulseTimer: number;
  curseTimer: number;
  summonTimer: number;
  drainTimer: number;
  chargeTimer: number;
  /** Fase 4: quem a Investida vai pegar (escolhido quando a janela de aviso abre). */
  chargeTarget: Hero | null;
  /** Fase 4: a Marca de Execução (o contador, o marcado e se este ciclo já marcou alguém). */
  execTimer: number;
  execTarget: Hero | null;
  execPicked: boolean;
  /** Fase 4: a Conjuração e a Peste. */
  conjTimer: number;
  plagueTimer: number;
  /** Fase 4: quantas vezes a Postura deste inimigo quebrou (a Carapaça cai na primeira). */
  broken: number;
  /** Derreter: a Carapaça caiu sem a Postura quebrar. */
  melted: boolean;
  /** Acelerar: até quando os DoTs neste inimigo valem × `dotHaste`. */
  dotHasteUntil: number;
  dotHaste: number;
  /** Quem acelerou, e a fração do bônus que vale nos DoTs dos outros heróis (D110). */
  dotHasteBy: Hero | null;
  dotHasteAllies: number;
  finalTimer: number;
  /** Quantos pulsos de Cataclismo este chefe já soltou (D89: cada um tira mais que o anterior). */
  cataclysms: number;
  /** Já passou do limiar da fase 2. */
  inPhase: boolean;
  /** Rodízio de quem a mecânica escolhe no modo esperado. */
  pick: number;
  debuffs: Map<string, Timed>;
  /** Os estados com nome (Julgado). */
  states: Map<EnemyState, StateMark>;
  /** As mecânicas já avisadas neste ciclo (só a linha do tempo usa; não entra em nenhuma conta). */
  warned: Set<MechanicEvent>;
}

const BOSSES = new Set(["chefe", "chefeMenor", "regional"]);

/** Quem o Drenar Mana pega: as classes que vivem de magia. */
const CASTERS = new Set(["padre", "druida", "mago"]);

/** O multiplicador total de dano de uma skill (soma das partes × golpes): ≥ 300% obedece "Segurar explosão". */
export function skillTotalMultiplier(s: SkillDef): number {
  let total = 0;
  for (const e of s.effects)
    if (e.type === "dano")
      for (const p of e.parts)
        total = Math.max(
          total,
          p.element === "fisico" ? p.coef * (e.hits ?? 1) : p.coef,
        );
  return total;
}

function conditions(s: SkillDef): Condition[] {
  return Array.isArray(s.condition) ? s.condition : [s.condition];
}

/** O que saiu de cada munição nesta luta (só o que foi gasto). */
function ammoUsedOf(
  loads: { grade: AmmoGrade }[],
  start: number[],
  left: number[],
): AmmoStock {
  const used: AmmoStock = {};
  loads.forEach((l, j) => {
    const n = (start[j] ?? 0) - (left[j] ?? 0);
    if (n > 0) used[l.grade] = (used[l.grade] ?? 0) + n;
  });
  return used;
}

export function fight(
  heroInputs: FighterInput[],
  enemyInputs: EnemyInput[],
  opts: FightOptions,
  B: Balance = gameBalance,
): FightResult {
  const cfg = B.cfg;
  const DT = TICK_SECONDS;
  const expected = opts.mode === "esperado";
  const rnd = (): number => {
    if (!opts.random) throw new Error("modo aleatório sem fonte de números");
    return opts.random.next();
  };

  const ammoOf = (input: FighterInput, i: number): number[] | null =>
    input.ammo
      ? input.ammo.loads.map((l, j) =>
          Math.max(0, Math.floor(opts.carry?.[i]?.ammo?.[j] ?? l.stock)),
        )
      : null;
  /** A primeira carga que ainda tem munição (o tamanho da lista = nenhuma). */
  const ammoNext = (left: number[], from: number): number => {
    let at = from;
    while (at < left.length && left[at]! <= 0) at++;
    return at;
  };
  const ammoStats = (input: FighterInput, at: number): HeroStats =>
    input.ammo
      ? (input.ammo.loads[at]?.stats ?? input.ammo.empty)
      : input.stats;

  /**
   * D91: a provocação do tanque entra pronta em cada sala. As recargas passam de uma sala para a outra
   * (D40), e a do golpe que provoca caía em qualquer ponto dos primeiros segundos da sala nova: com a
   * ameaça zerada, a primeira magia do herói de dano passava a do tanque e o chefe virava para ele
   * antes de a provocação voltar. Só a skill que provoca para o próprio tanque, e só do tanque.
   */
  const opensReady = (input: FighterInput, id: string): boolean =>
    cfg.threat.tauntReadyOnRoom &&
    input.role === "tanque" &&
    input.skills.some(
      (s) =>
        s.id === id && s.effects.some((e) => e.type === "provocar" && !e.to),
    );

  const heroes: Hero[] = heroInputs.map((input, i) => {
    const ammoLeft = ammoOf(input, i);
    const ammoAt = ammoLeft ? ammoNext(ammoLeft, 0) : 0;
    return newHero(input, i, ammoLeft, ammoAt);
  });
  function newHero(
    input: FighterInput,
    i: number,
    ammoLeft: number[] | null,
    ammoAt: number,
  ): Hero {
    return {
      i,
      input,
      ch: ammoStats(input, ammoAt),
      hp: opts.carry?.[i]?.hp ?? input.stats.hp,
      mp: opts.carry?.[i]?.mp ?? input.stats.mp,
      alive: opts.carry?.[i]?.alive ?? true,
      revived: opts.carry?.[i]?.revived ?? false,
      cheatedDeath: opts.carry?.[i]?.cheatedDeath ?? false,
      threat: enemyInputs.map(() => 0),
      cds: new Map(
        Object.entries(opts.carry?.[i]?.cooldowns ?? {}).filter(
          ([id]) => !opensReady(input, id),
        ),
      ),
      gcd: 0,
      auto: 0,
      potCd: 0,
      mpCd: 0,
      lastPot: null,
      pots: opts.carry?.[i]?.pots ?? input.potions.stock,
      hpPots: opts.carry?.[i]?.hpPots ?? input.potions.hpStock ?? null,
      mpPots: opts.carry?.[i]?.mpPots ?? input.potions.mpStock ?? null,
      ammoLeft,
      ammoStart: ammoLeft ? [...ammoLeft] : null,
      ammoAt,
      shield: 0,
      shieldUntil: 0,
      shieldBy: null,
      shieldBreak: null,
      shieldGain: false,
      shieldHeavy: 1,
      shieldFull: 0,
      shieldDur: 0,
      shieldCost: 0,
      ward: null,
      immune: new Map(),
      manaShield: null,
      devotion: null,
      buffs: new Map(),
      debuffs: new Map(),
      hots: [],
      dots: [],
      windows: [],
      casting: null,
      blockedSince: new Set(),
      acc: new Map(),
      offHits: 0,
      res: Math.max(
        0,
        Math.min(
          input.resource?.max ?? 0,
          opts.carry?.[i]?.resource ?? input.resource?.start ?? 0,
        ),
      ),
      resGained: 0,
      resSpent: 0,
      resHoldUntil: 0,
      frenzyUntil: 0,
      resLockHits: 0,
      debt: Math.max(0, opts.carry?.[i]?.debt ?? 0),
      debtRate:
        Math.max(0, opts.carry?.[i]?.debt ?? 0) /
        Math.max(1, input.talents?.stagger?.seconds ?? 1),
      debtBy: 0,
      debtIn: 0,
      debtPaid: 0,
      debtPurged: 0,
      vaccineUntil: 0,
      recycleUntil: 0,
      looseAt: 0,
      distilled: Math.max(0, opts.carry?.[i]?.distilled ?? 0),
      autoTonicUsed: false,
      blast: false,
      serenity: null,
      interpose: null,
      resGate: new Map(),
      nextCrit: false,
      dodgeCount: 0,
      comboReady: false,
      autoCds: new Map(),
      lastWallUsed: false,
      dumpBonus: 0,
      spendPoints: 0,
      spendWide: false,
      charges: new Map(
        Object.entries(opts.carry?.[i]?.charges ?? {}).map(([id, list]) => [
          id,
          [...list],
        ]),
      ),
      vsBuffs: [],
      opened: new Set(),
      arming: input.skills.some((s) => s.opener?.auto === true),
      volleying: false,
      immuneUntil: 0,
      intervened: opts.carry?.[i]?.intervened ?? false,
      reviveUsed: false,
      stateHealAt: 0,
      empower: 0,
      castCost: 0,
      miracleUsed: false,
      foresightUsed: false,
      barrierAt: 0,
      nthCount: 0,
      struck: new Set(),
      castRes: 0,
      lastSpent: 0,
      burstAt: 0,
      standInUsed: false,
      school: null,
      schoolCount: 0,
      castBonus: 0,
      surge: null,
      repeats: new Map(),
      leech: 0,
      leechAt: 0,
      fireLeech: 0,
      fireLeechAt: 0,
      thorns: null,
      bank: 0,
      bankBy: null,
      pulseAt: 0,
      damage: 0,
      autoDamage: 0,
      healed: 0,
      potionsUsed: 0,
      autos: 0,
      hpPotions: 0,
      mpPotions: 0,
      casts: {},
      taken: 0,
      absorbed: 0,
      dodges: 0,
      blocks: 0,
      impact: 0,
    };
  }
  /**
   * D75: cada ataque básico de arco ou besta gasta 1 da munição em uso (acertando ou não, como no
   * Tibia); as skills não gastam. Acabou a carga, a próxima da lista entra no tiro seguinte; acabou
   * tudo, o herói atira improvisado e não gasta mais nada.
   */
  const spendAmmo = (h: Hero): void => {
    const left = h.ammoLeft;
    if (!left || h.ammoAt >= left.length) return;
    left[h.ammoAt]!--;
    if (left[h.ammoAt]! > 0) return;
    h.ammoAt = ammoNext(left, h.ammoAt);
    h.ch = ammoStats(h.input, h.ammoAt);
  };
  const ammoTotalLeft = (h: Hero): number =>
    h.ammoLeft ? h.ammoLeft.reduce((a, b) => a + b, 0) : -1;
  const tracksAmmo = heroes.some((h) => h.ammoLeft);
  const tracksResource = heroes.some((h) => h.input.resource);
  const tracksPosture = enemyInputs.some((x) => x.posture);
  /** Quantas Posturas quebraram na luta. */
  let breaks = 0;
  /** Alguém pôs roubo de vida por buff ou por estado do recurso (só então o golpe consulta). */
  let stealBuffs = heroes.some((h) =>
    h.input.resource?.states?.some((s) => s.stat === "rouboVida"),
  );
  /** Alguém pôs um estado num inimigo (só então o golpe e a morte consultam). */
  let tracksStates = false;
  /** Alguém pôs chance de crítico a mais num inimigo (Ponto Fraco): só então o golpe consulta. */
  let critDebuffs = false;
  /** Alguém ligou o golpe sagrado (Ira Sagrada): só então o golpe físico consulta o buff. */
  let holyStrikes = false;
  /** Alguma Devoção no ar cura o protegido pelo bloqueio de quem protege (Laço de Luz). */
  let bondHeals = false;
  /** A cura que está saindo é o eco de outra (Elo Sagrado): não ecoa de novo. */
  let echoing = false;
  /** Alguém pôs a redução de dano de quem está ferido (Bênção do Mártir): só então o golpe consulta. */
  let woundGuards = false;
  /** Quem tem a Devoção sempre ligada (Corpo Fechado) e quem tem a Intervenção Divina. */
  const devoters = heroes.filter((h) => h.input.talents?.devotion);
  const interveners = heroes.filter((h) => h.input.talents?.intervention);
  /** Quem tem a Previdência (o escudo no primeiro Golpe Pesado) e quem tem a Barreira Divina. */
  const foreseers = heroes.filter((h) => h.input.talents?.foresight);
  const barriers = heroes.filter((h) => h.input.talents?.barrier);
  /** Os nós do Druida que a luta consulta em lugares quentes: só quem os tem entra na conta. */
  const blessers = heroes.filter((h) => h.input.talents?.hotBless);
  const wounders = heroes.filter((h) => h.input.talents?.openWound);
  const plaguers = heroes.filter((h) => h.input.talents?.dotJump);
  /** Quem tem o Veneno no Sangue (só parte dos venenos pula). */
  const poisoners = heroes.filter((h) => h.input.talents?.poisonJump);
  const rooters = heroes.filter((h) => h.input.talents?.summonRoot);
  const hunters = heroes.filter((h) => h.input.talents?.slowCrit);
  const growers = heroes.filter((h) => h.input.talents?.breakWindow);
  /** Alguém do grupo tem Dano Adiado: só então o quadro leva a dívida. */
  const tracksDebt = heroes.some((h) => h.input.talents?.stagger);
  /** Quem está com o Interpor no ar; e se alguém pôs o Dano Adiado a mais ou a esquiva do golpe em todos. */
  let interposers: Hero[] = [];
  let staggerBuffs = false;
  let areaDodges = false;
  /** Os nós do Alquimista que a luta consulta em lugares quentes: só quem os tem entra na conta. */
  const pharmacists = heroes.filter((h) => h.input.talents?.potionAura);
  const corrosives = heroes.filter((h) => h.input.talents?.corrodedDots);
  const chainers = heroes.filter((h) =>
    h.input.skills.some((s) => s.hooks?.some((k) => k.on === "morteDot")),
  );
  /**
   * Alguém pôs resistência a efeitos, um buff de poção, a sangria, o buff de ameaça, a Vacina, o
   * Reciclar ou a pressa dos DoTs: só então a luta consulta.
   */
  let effectWards = false;
  let potionBuffs = false;
  let bleeders = false;
  let threatBuffs = false;
  let vaccines = false;
  let recyclers = false;
  let dotHastes = false;
  /** O Elixir da Vida: a marca do grupo, que salva o primeiro golpe fatal. */
  let partyWard: Hero["ward"] = null;
  /** Os efeitos que saem depois (`depois`). */
  const pending: {
    at: number;
    by: Hero;
    skill: SkillDef;
    effects: Effect[];
  }[] = [];
  /** Alguém pôs o debuff que aumenta o dano dos críticos no alvo (Nervo Exposto). */
  let critWounds = false;
  /** Alguém pôs velocidade de ataque ou proteção contra a Investida: só então a luta consulta. */
  let hasteBuffs = false;
  let chargeGuards = false;
  /** Os nós do Mago que a luta consulta em lugares quentes: só quem os tem entra na conta. */
  const chillers = heroes.filter((h) => h.input.talents?.stateWeak);
  const conductors = heroes.filter((h) => h.input.talents?.castMana);
  /** Alguma skill fica pronta na quebra da Postura (`vulnerable.ready`). */
  const breakReady = heroes.some((h) =>
    h.input.skills.some((s) => s.vulnerable?.ready),
  );
  /**
   * Alguém pôs o buff que barateia as skills, o que solta a escola da sequência, ou o escudo de
   * mana que cobre um aliado: só então a luta consulta.
   */
  let manaEases = false;
  let freeSchools = false;
  let manaLends = false;
  /** As Sementes plantadas (uma leva por vez). */
  let seeds: {
    by: Hero;
    left: number;
    above: number;
    coef: number;
    until: number;
    src: string;
  } | null = null;
  const newEnemy = (input: EnemyInput, i: number): Enemy => ({
    i,
    input,
    hp: input.hp,
    alive: true,
    target: null,
    forced: null,
    forcedUntil: 0,
    stunnedUntil: 0,
    stunnedBy: null,
    posture: 0,
    postureMax: input.posture?.max ?? 0,
    vulnerableUntil: 0,
    autoTimer: 0,
    busterTimer: input.buster?.everySeconds ?? Infinity,
    pulseTimer: input.pulse?.everySeconds ?? Infinity,
    curseTimer: input.curse?.everySeconds ?? Infinity,
    summonTimer: input.summon?.everySeconds ?? Infinity,
    drainTimer: input.manaDrain?.everySeconds ?? Infinity,
    chargeTimer: input.charge?.everySeconds ?? Infinity,
    chargeTarget: null,
    execTimer: input.execution?.everySeconds ?? Infinity,
    execTarget: null,
    execPicked: false,
    conjTimer: input.conjure?.everySeconds ?? Infinity,
    plagueTimer: input.plague?.everySeconds ?? Infinity,
    broken: 0,
    melted: false,
    dotHasteUntil: 0,
    dotHaste: 1,
    dotHasteBy: null,
    dotHasteAllies: 1,
    finalTimer: 0,
    cataclysms: 0,
    inPhase: false,
    pick: 0,
    debuffs: new Map(),
    states: new Map(),
    warned: new Set(),
  });
  const enemies: Enemy[] = enemyInputs.map(newEnemy);
  /** Os da sala; daqui para a frente, só invocados. */
  const roomEnemies = enemies.length;
  /** D71: algum chefe da sala invoca lacaios que os heróis de dano atacam primeiro. */
  const priorityAdds = enemyInputs.some((x) => x.summon?.priority === true);
  const kills: KillEvent[] = [];
  const recorded = new Set<number>();
  // ------------------------------------------------------------ gravador da tela (Fase 8)
  /** O impacto de cada herói já mandado nos quadros (com uma casa): o quadro leva só o que entrou. */
  const impactSent: number[] = [];
  /**
   * D114: a fatia da vida máxima dos inimigos que saiu com eles Vulneráveis (a soma da luta) e o
   * que os quadros já mandaram dela, em centésimos de %.
   */
  let vulnerableCut = 0;
  let vulnerableSent = 0;
  const rec = opts.record
    ? {
        frames: [] as FightFrame[],
        events: [] as FightEvent[],
        acc: new Map<
          string,
          {
            a: number;
            b: number;
            s: string;
            v: number;
            cura: boolean;
            blocked: boolean;
            crit: boolean;
            dot: DotKind | null;
          }
        >(),
        /** A linha do tempo (`opts.timeline`): os acontecimentos em ordem; null = desligada. */
        line: opts.timeline ? ([] as TimelineEvent[]) : null,
        /** O que é contínuo (tiques), somado no segundo para a linha do tempo. */
        flow: new Map<
          string,
          {
            a: number;
            b: number;
            s: string;
            v: number;
            cura: boolean;
            dot: DotKind | null;
            rv: boolean;
          }
        >(),
      }
    : null;
  /** A cura que está saindo agora é tique de HoT (na linha do tempo vai somada, não golpe a golpe). */
  let flowing = false;
  /**
   * A cura que está saindo agora vem de um tique, ou de uma taxa por segundo: na linha do tempo vai
   * somada, como a de `flowing`. Só a gravação lê (`flowing` também decide o Solo Fértil na luta).
   */
  let summed = false;
  /** O décimo de segundo de agora dentro do quadro (0–9). */
  const tickNow = (): number =>
    Math.min(9, Math.max(0, Math.round((t - Math.floor(t + 1e-9)) * 10)));
  /** Só na linha do tempo (o quadro de sempre não muda). */
  const mark = (ev: TimelineBody & Pick<TimelineEvent, "rv">) => {
    if (rec?.line) rec.line.push({ ...ev, t: tickNow() });
  };
  /** De onde vem o dano ou a cura que está saindo agora ("auto" = ataque básico). */
  let source = "auto";
  let foeSource = "golpe";
  const who = (h: Hero) => heroes.indexOf(h);
  /** A INT barateia a skill (cfg.mana.costCutPerInt; D44). */
  const intCut = (h: Hero) =>
    1 / (1 + B.cfg.mana.costCutPerInt * h.ch.attrs.INT);
  const emit = (ev: FightEvent) => {
    if (!rec) return;
    rec.events.push(ev);
    mark(ev);
  };
  const add = (
    a: number,
    b: number,
    s: string,
    v: number,
    cura: boolean,
    blocked = false,
    tag: HitTag = {},
  ) => {
    if (!rec || !(v > 0)) return;
    const crit = tag.crit ?? false;
    const dot = tag.dot ?? null;
    const rv = tag.rv ?? false;
    if (rec.line) {
      if (dot || flowing || summed) {
        const fk = `${a}|${b}|${s}|${cura ? 1 : 0}|${dot ?? ""}|${rv ? 1 : 0}`;
        const f = rec.flow.get(fk);
        if (f) f.v += v;
        else rec.flow.set(fk, { a, b, s, v, cura, dot, rv });
      } else {
        const tv = Math.round(v * 10) / 10;
        if (!cura && (s === "auto" || s === "golpe"))
          mark({
            k: "golpe",
            a,
            b,
            v: tv,
            ...(blocked ? { bl: "bloqueio" as const } : {}),
            ...(crit ? { cr: true as const } : {}),
          });
        else
          mark({
            k: "magia",
            a,
            b,
            v: tv,
            s,
            ...(cura ? { cura: true as const } : {}),
            ...(rv ? { rv: true as const } : {}),
            ...(crit ? { cr: true as const } : {}),
          });
      }
    }
    const key = `${a}|${b}|${s}|${cura ? 1 : 0}|${crit ? "c" : ""}|${dot ?? ""}`;
    const x = rec.acc.get(key);
    if (x) {
      x.v += v;
      x.blocked ||= blocked;
    } else rec.acc.set(key, { a, b, s, v, cura, blocked, crit, dot });
  };
  const announce = (e: Enemy, s: MechanicEvent, b?: Hero) =>
    emit({
      k: "mecanica",
      a: FOE_BASE + e.i,
      s,
      ...(b ? { b: who(b) } : {}),
    });
  const flushFrame = (second: number) => {
    if (!rec) return;
    const e: FightEvent[] = [];
    for (const x of rec.acc.values()) {
      const v = Math.round(x.v);
      if (v <= 0) continue;
      if (!x.cura && (x.s === "auto" || x.s === "golpe"))
        e.push({
          k: "golpe",
          a: x.a,
          b: x.b,
          v,
          ...(x.blocked ? { bl: "bloqueio" as const } : {}),
          ...(x.crit ? { cr: true as const } : {}),
        });
      else
        e.push({
          k: "magia",
          a: x.a,
          b: x.b,
          v,
          s: x.s,
          ...(x.cura ? { cura: true as const } : {}),
          ...(x.crit ? { cr: true as const } : {}),
          ...(x.dot ? { dt: x.dot } : {}),
        });
    }
    rec.acc.clear();
    e.push(...rec.events);
    rec.events = [];
    let ev: TimelineEvent[] | null = null;
    if (rec.line) {
      ev = rec.line;
      rec.line = [];
      for (const f of rec.flow.values()) {
        const v = Math.round(f.v * 10) / 10;
        if (v <= 0) continue;
        ev.push({
          k: "magia",
          a: f.a,
          b: f.b,
          v,
          s: f.s,
          ...(f.cura ? { cura: true as const } : {}),
          ...(f.rv ? { rv: true as const } : {}),
          ...(f.dot ? { dt: f.dot } : {}),
          t: 9,
          fl: true,
        });
      }
      rec.flow.clear();
    }
    const u = statusesAt(second);
    // Fase 4 (D99): o que cada herói pôs na Postura neste segundo; a soma dos quadros fecha com o
    // total da luta porque a conta anda pelo total já arredondado, não segundo a segundo.
    const ip = tracksPosture
      ? heroes.map((h, i) => {
          const total = Math.round(h.impact * 10) / 10;
          const v = Math.round((total - (impactSent[i] ?? 0)) * 10) / 10;
          impactSent[i] = total;
          return v;
        })
      : undefined;
    // D114: como o impacto, a conta anda pelo total já arredondado, e a soma dos quadros fecha.
    const cutTotal = Math.round(vulnerableCut * 1e4);
    const vd = cutTotal - vulnerableSent;
    vulnerableSent = cutTotal;
    rec.frames.push({
      s: second,
      h: heroes.map((h) => Math.max(0, Math.round(h.hp))),
      m: heroes.map((h) => Math.max(0, Math.round(h.mp))),
      x: enemies.map((x) => Math.max(0, Math.round(x.hp))),
      e,
      ...(u ? { u } : {}),
      g: aggroAt(),
      ...(tracksAmmo ? { am: heroes.map(ammoTotalLeft) } : {}),
      ...(tracksResource
        ? {
            r: heroes.map((h) =>
              h.input.resource ? Math.round(h.res * 10) / 10 : -1,
            ),
          }
        : {}),
      ...(tracksPosture
        ? {
            pp: enemies.map((x) =>
              x.input.posture && x.alive
                ? Math.min(100, Math.round((100 * x.posture) / x.postureMax))
                : -1,
            ),
          }
        : {}),
      ...(ip && ip.some((v) => v > 0) ? { ip } : {}),
      ...(vd > 0 ? { vd } : {}),
      ...(tracksDebt
        ? {
            dv: heroes.map((h) =>
              h.input.talents?.stagger ? Math.max(0, Math.round(h.debt)) : -1,
            ),
          }
        : {}),
      ...(ev ? { ev } : {}),
    });
  };
  /**
   * O aviso de uma mecânica (Fase 4: no quadro e na linha do tempo): sai uma vez por ciclo, quando o
   * contador entra na janela de aviso (`window`; sem ele, a de `cfg.monsters.warningSeconds`); o
   * ciclo fecha quando a mecânica dispara. `pace`: quanto o contador anda por tique (a fase 2
   * acelera), para o tempo que falta sair em segundos de verdade.
   */
  const warn = (
    e: Enemy,
    s: MechanicEvent,
    timer: number,
    pace: number,
    b?: Hero | null,
    window: number = cfg.monsters.warningSeconds,
  ) => {
    if (!rec) return;
    if (timer <= 0) {
      e.warned.delete(s);
      return;
    }
    if (timer > window || e.warned.has(s)) return;
    e.warned.add(s);
    emit({
      k: "aviso",
      a: FOE_BASE + e.i,
      s,
      ...(b && b.alive ? { b: who(b) } : {}),
      // Quantos tiques até o contador zerar (um tique é um décimo de segundo).
      in: Math.max(1, Math.ceil(timer / pace)),
    });
  };
  /** Quem cada inimigo mira e a ameaça de cada herói em % da do alvo (só lê o estado). */
  const aggroAt = (): (FrameAggro | null)[] =>
    enemies.map((x) => {
      if (!x.alive) return null;
      const tg = x.target && x.target.alive ? x.target : null;
      const base = tg
        ? tg.threat[x.i]!
        : Math.max(0, ...heroes.map((h) => (h.alive ? h.threat[x.i]! : 0)));
      return {
        a: tg ? who(tg) : -1,
        // O alvo é 100% por definição (no começo da sala ele é escolhido com ameaça 0).
        p: heroes.map((h) =>
          h === tg
            ? 100
            : h.alive && base > 0
              ? Math.round((100 * h.threat[x.i]!) / base)
              : 0,
        ),
      };
    });
  /** Os efeitos ativos no fim do segundo (só lê o estado; nada da luta muda). */
  const statusesAt = (now: number): FightFrame["u"] | null => {
    const left = (until: number) =>
      Math.min(999, Math.max(1, Math.ceil(until - now - 1e-9)));
    const srcOf = (key: string) => key.split(":")[0]!;
    const part = (v: number) => Math.round(v * 1e4) / 1e4;
    let any = false;
    const push = (out: FrameStatus[], st: FrameStatus) => {
      out.push(st);
      any = true;
    };
    const h = heroes.map((q) => {
      const out: FrameStatus[] = [];
      if (!q.alive) return out;
      for (const [key, b] of q.buffs)
        if (b.until > now)
          push(out, {
            s: b.src ?? srcOf(key),
            k: "buff",
            st: b.stat,
            t: left(b.until),
            p: part(b.value),
            // O buff que outro herói pôs neste (Carvalho Solitário) diz de quem é.
            ...(b.by !== undefined && b.by !== q.i ? { a: b.by } : {}),
          });
      for (const [key, b] of partyBuffs)
        if (b.until > now)
          push(out, {
            s: b.src ?? srcOf(key),
            k: "buff",
            st: b.stat,
            t: left(b.until),
            p: part(b.value),
            ...(b.by !== undefined ? { a: b.by } : {}),
          });
      const hots = new Map<string, FrameStatus>();
      for (const x of q.hots) {
        if (x.until <= now || (x.from ?? 0) > now) continue;
        const by = who(x.src);
        const id = x.key + "|" + by;
        const cur = hots.get(id);
        if (cur) {
          cur.n = (cur.n ?? 1) + 1;
          cur.t = Math.max(cur.t, left(x.until));
        } else
          hots.set(id, { s: srcOf(x.key), k: "hot", t: left(x.until), a: by });
      }
      for (const st of hots.values()) push(out, st);
      for (const [key, d] of q.debuffs) {
        const from = d.by ?? d.from;
        if (d.until > now)
          push(out, {
            s: key,
            k: "debuff",
            t: left(d.until),
            ...(from !== undefined ? { a: FOE_BASE + from } : {}),
            ...(d.stacks && d.stacks > 1 ? { n: d.stacks } : {}),
          });
      }
      // Fase 4: o marcado para a Execução (o tempo que falta para o golpe).
      for (const e of enemies)
        if (e.alive && e.execTarget === q)
          push(out, {
            s: "marca",
            k: "debuff",
            t: left(now + e.execTimer),
            a: FOE_BASE + e.i,
          });
      if (q.shield > 0 && q.shieldUntil > now)
        push(out, {
          s: q.shieldSrc ?? "escudo",
          k: "escudo",
          t: left(q.shieldUntil),
          v: Math.round(q.shield),
          ...(q.shieldBy && q.shieldBy !== q ? { a: who(q.shieldBy) } : {}),
        });
      if (q.manaShield && q.manaShield.until > now)
        push(out, {
          s: q.manaShield.src ?? "escudo-de-mana",
          k: "mana",
          t: left(q.manaShield.until),
          p: part(q.manaShield.pct),
        });
      // A sequência do recurso (a Sintonia): a escola e quantas seguidas já saíram.
      if (q.school && q.res > 0 && q.input.resource?.streak)
        push(out, {
          s: q.school,
          k: "buff",
          st: "escola",
          t: 999,
          n: Math.round(q.res),
        });
      if (q.ward && q.ward.until > now)
        push(out, {
          s: q.ward.src,
          k: "buff",
          st: "anjo",
          t: left(q.ward.until),
          p: part(q.ward.hpPct),
          a: who(q.ward.by),
        });
      if (q.thorns && q.thorns.until > now && q.thorns.by.alive)
        push(out, {
          s: q.thorns.src,
          k: "buff",
          st: "espinhos",
          t: left(q.thorns.until),
          a: who(q.thorns.by),
        });
      if (q.devotion && q.devotion.until > now && q.devotion.by.alive)
        push(out, {
          s: q.devotion.src,
          k: "buff",
          st: "devocao",
          t: left(q.devotion.until),
          p: part(q.devotion.pct),
          a: who(q.devotion.by),
        });
      else if (devoters.length > 0 && q.input.role !== "tanque") {
        // Corpo Fechado: o fio de quem protege o tempo todo.
        const p = devoters.find(
          (x) =>
            x !== q &&
            x.alive &&
            ratio(x) >= x.input.talents!.devotion!.minHpPct,
        );
        if (p)
          push(out, {
            s: "corpo-fechado",
            k: "buff",
            st: "devocao",
            t: 999,
            p: part(p.input.talents!.devotion!.pct),
            a: who(p),
          });
      }
      return out;
    });
    const dots = new Map<number, Map<string, FrameStatus>>();
    for (const q of heroes)
      for (const d of q.dots) {
        if (d.until <= now) continue;
        const per = dots.get(d.enemy) ?? new Map<string, FrameStatus>();
        dots.set(d.enemy, per);
        const id = d.key + "|" + q.i;
        const cur = per.get(id);
        if (cur) {
          cur.n = (cur.n ?? 1) + 1;
          cur.t = Math.max(cur.t, left(d.until));
        } else
          per.set(id, {
            s: srcOf(d.key),
            k: "dot",
            t: left(d.until),
            a: q.i,
            dk: d.kind,
          });
      }
    const x = enemies.map((e) => {
      const out: FrameStatus[] = [];
      if (!e.alive) return out;
      // Carapaça (Fase 4): à mostra no chefe até a primeira quebra da Postura.
      if (e.input.armor && e.broken === 0)
        push(out, {
          s: "carapaca",
          k: "buff",
          st: "reducao",
          t: 999,
          p: part(e.input.armor.reduction),
        });
      for (const [key, b] of e.debuffs)
        if (b.until > now)
          push(out, {
            s: b.src ?? srcOf(key),
            k: "debuff",
            st: b.stat,
            t: left(b.until),
            p: part(b.value),
            ...(b.by !== undefined ? { a: b.by } : {}),
          });
      for (const st of dots.get(e.i)?.values() ?? []) push(out, st);
      for (const [name, m] of e.states)
        if (m.until > now)
          push(out, {
            s: name,
            k: "estado",
            t: left(m.until),
            a: m.by,
            o: m.src,
            // A cura de quem pôs a marca, quando ela cura (Julgado).
            ...(m.own > 0 || m.all > 0
              ? { p: part(Math.max(m.own, m.all)) }
              : {}),
          });
      if (e.stunnedUntil > now)
        push(out, {
          s: "atordoado",
          k: "atordoado",
          t: left(e.stunnedUntil),
          ...e.stunnedBy,
        });
      if (e.forced && e.forcedUntil > now)
        push(out, {
          s: "provocar",
          k: "provocado",
          t: left(e.forcedUntil),
          a: who(e.forced),
        });
      return out;
    });
    return any ? { h, x } : null;
  };

  const recordKills = () => {
    for (const e of enemies)
      if (!e.alive && !recorded.has(e.i)) {
        recorded.add(e.i);
        kills.push({
          enemy: e.i,
          archetype: e.input.archetype,
          level: e.input.level,
          seconds: Math.round(t * 10) / 10,
          summoned: e.i >= roomEnemies,
          alive: heroes.map((h) => h.alive),
        });
        emit({ k: "abate", b: FOE_BASE + e.i });
      }
  };
  const partyBuffs = new Map<string, Timed>();
  const partyPurges: {
    count: number;
    every: number;
    next: number;
    until: number;
    /** Quem pôs, a skill e o efeito (o que a purificação dele faz a mais). */
    by: Hero;
    skill: SkillDef;
    eff: Extract<Effect, { type: "purificar" }>;
  }[] = [];

  let t = 0;
  let total = 0;
  let deaths = 0;
  let firstDeath: FightResult["firstDeath"] = null;
  let roundRobin = 0;

  const active = (m: Map<string, Timed>, stat: Timed["stat"]): Timed[] => {
    const out: Timed[] = [];
    for (const b of m.values()) if (b.stat === stat && b.until > t) out.push(b);
    return out;
  };
  const sum = (xs: Timed[]): number => xs.reduce((a, b) => a + b.value, 0);
  const prod = (xs: Timed[]): number =>
    xs.reduce((a, b) => a * (1 - b.value), 1);
  const aliveHeroes = (): Hero[] => heroes.filter((h) => h.alive);
  const aliveEnemies = (): Enemy[] => enemies.filter((e) => e.alive);
  const focus = (h?: Hero): Enemy | null => {
    // D71: invocados de prioridade (`summon.priority`) puxam os heróis de dano; o tanque e o suporte
    // ficam no chefe. O mais antigo primeiro, como os lacaios da sala.
    if (h && h.input.role === "dps" && priorityAdds)
      for (let k = roomEnemies; k < enemies.length; k++)
        if (enemies[k]!.alive) return enemies[k]!;
    return enemies.find((e) => e.alive) ?? null;
  };
  const isBoss = (e: Enemy) => BOSSES.has(e.input.archetype);
  /** Buff do próprio herói + o do grupo. */
  /** Os buffs de grupo que valem para este herói: o que não vale para quem soltou fica de fora. */
  const partyActive = (h: Hero, stat: BuffStat): Timed[] => {
    const list: Timed[] = [];
    for (const b of partyBuffs.values())
      if (b.stat === stat && b.until > t && !(b.selfless && b.by === h.i))
        list.push(b);
    return list;
  };
  /** O que os nós de trilha dão sempre no mesmo atributo de um buff: o crítico e a esquiva planos. */
  const innate = (h: Hero, stat: BuffStat): number =>
    stat === "critico"
      ? (h.input.critBonus ?? 0)
      : stat === "esquiva"
        ? (h.input.dodgeBonus ?? 0)
        : 0;
  const buffOf = (h: Hero, stat: BuffStat): number =>
    sum(active(h.buffs, stat)) +
    sum(partyActive(h, stat)) +
    resState(h, stat) +
    innate(h, stat);
  const maxHp = (h: Hero): number => h.ch.hp * (1 + buffOf(h, "hpMaxPct"));
  /** Ardor: + no ATQ e no MATQ por inimigo vivo com o estado, até o teto. */
  const statePower = (h: Hero): number => {
    const sp = h.input.talents?.statePower;
    if (!sp || !tracksStates) return 0;
    let n = 0;
    for (const e of enemies)
      if (e.alive && (e.states.get(sp.state)?.until ?? 0) > t) n++;
    return sp.per * Math.min(sp.max, n);
  };
  /** O multiplicador de ATQ e MATQ do herói agora: os buffs de poder e o Ardor. */
  const powerOf = (h: Hero): number => 1 + buffOf(h, "poder") + statePower(h);
  /** Juízo Coletivo: o que o alvo marcado sofre a mais de dano sagrado. */
  const stateHoly = (e: Enemy): number => {
    if (!tracksStates) return 0;
    let n = 0;
    for (const m of e.states.values()) if (m.until > t) n += m.holy;
    return n;
  };
  /** Ameaça no alvo e, com o bônus de ameaça em área (D49), a fração dela nos outros monstros vivos. */
  const gainThreat = (h: Hero, e: Enemy, v: number) => {
    // Vanguarda: quem bate no alvo que outro herói provocou gera menos ameaça nele.
    const guard =
      e.forced && e.forced !== h && e.forcedUntil > t && e.forced.alive
        ? (e.forced.input.talents?.tauntShield ?? 0)
        : 0;
    if (guard > 0) v *= 1 - guard;
    // Raiz de Ferro: o protegido pela Casca de Espinhos chama mais atenção.
    const th = h.thorns;
    if (th && th.threat > 0 && th.until > t && th.by.alive) v *= 1 + th.threat;
    // Montanha Imóvel: com a dívida alta, o monge chama mais atenção.
    const dg = h.input.talents?.debtGuard;
    if (dg && h.debt > dg.above * maxHp(h)) v *= 1 + dg.threat;
    // Elixir do Gigante: quem tomou chama mais atenção.
    if (threatBuffs) v *= 1 + buffOf(h, "ameaca");
    h.threat[e.i]! += v;
    const area = buffOf(h, "ameacaArea");
    if (area > 0)
      for (const x of enemies)
        if (x !== e && x.alive) h.threat[x.i]! += v * area;
  };
  const ratio = (h: Hero): number => h.hp / maxHp(h);
  /**
   * Afixo "Resistência a efeitos" (§9.5): × na duração dos efeitos negativos que o chefe põe no herói
   * (Maldição, Sangramento, Veneno e Drenar Mana).
   */
  const effectTime = (h: Hero): number =>
    1 -
    Math.min(
      1,
      Math.max(
        0,
        (h.input.effectRes ?? 0) +
          (effectWards ? buffOf(h, "resistenciaEfeitos") : 0),
      ),
    );
  /** O efeito negativo de chefe não pega: a imunidade do Imunizar, ou a Vacina (que se gasta). */
  const immuneTo = (q: Hero, kind: string): boolean => {
    if ((q.immune.get(kind) ?? 0) > t) return true;
    if (vaccines && q.vaccineUntil > t) {
      q.vaccineUntil = 0;
      return true;
    }
    return false;
  };
  /**
   * "Cura causada" (traço do padre, maça e afixo): × em toda cura que a skill do herói faz, a que
   * escala com MATQ e a que é fração da vida máxima (D75, motor 30; até o 29, só a de MATQ, e a maça
   * não fazia nada no paladino). Não entra no roubo de vida, na cura que vem do dano causado, na
   * regeneração nem na poção.
   */
  const healMult = (h: Hero): number => 1 + (h.input.healBonus ?? 0);
  /**
   * O ataque que a cura, a cura contínua e o escudo leem: o MATQ; com o bastão (Harmonia, D79), o
   * maior entre o MATQ e o ATQ de skill, como a skill de dano já faz.
   */
  const healPower = (h: Hero): number =>
    h.input.weapon?.hybridHeal ? Math.max(h.ch.matk, h.ch.skillAtk) : h.ch.matk;
  /**
   * Quantas vezes o mesmo HoT de quem conjura fica no mesmo alvo. O número já vem na skill compilada
   * (o traço do druida, Ciclo da Vida, põe 2 nos HoTs dele); sem número, a aplicação nova renova a
   * anterior.
   */
  const hotCap = (h: Hero, eff: { stacks?: number }): number =>
    (eff.stacks ?? 1) + (h.input.talents?.hotStacks ?? 0);

  /** Chance: rola no aleatório; no esperado, acumula e dispara a cada 1 inteiro. */
  const proc = (h: Hero, key: string, chance: number): boolean => {
    if (chance <= 0) return false;
    if (chance >= 1) return true;
    if (!expected) return rnd() < chance;
    const v = (h.acc.get(key) ?? 0) + chance;
    if (v >= 1) {
      h.acc.set(key, v - 1);
      return true;
    }
    h.acc.set(key, v);
    return false;
  };

  // -------------------------------------------------------------- recurso de classe (Fase 3)

  /** Soma `v` ao recurso do herói, sem passar do máximo. Quem não tem recurso não faz nada. */
  const gainRes = (h: Hero, v: number): void => {
    const r = h.input.resource;
    if (!r || v <= 0 || !h.alive) return;
    const next = Math.min(r.max, h.res + v * (r.gainMult ?? 1));
    h.resGained += next - h.res;
    h.res = next;
    // Frenesi (Fúria Imortal): o recurso cheio abre a janela em que nada o gasta.
    const fz = h.input.talents?.frenzy;
    if (
      fz &&
      h.res + 1e-9 >= r.max &&
      h.frenzyUntil <= t &&
      h.resLockHits <= 0
    ) {
      h.frenzyUntil = t + fz.seconds;
      h.resHoldUntil = Math.max(h.resHoldUntil, h.frenzyUntil);
    }
  };
  /** O ganho do recurso do herói para um evento (0 sem recurso ou sem a regra). */
  const resOn = (h: Hero, on: ResourceGain["on"]): number => {
    const gain = h.input.resource?.gain;
    if (!gain) return 0;
    let n = 0;
    for (const g of gain)
      if (g.on === on && g.chance === undefined && g.everyMs === undefined)
        n += g.value;
    return n;
  };
  /**
   * O ganho com limite por tempo (`ResourceGain.everyMs`): vale se a janela anterior já fechou, e
   * abre outra. Fluir (o buff `recursoEsquiva`) tira o limite da esquiva enquanto dura, e a
   * esquiva dá +x a mais.
   */
  const resGated = (h: Hero, on: ResourceGain["on"]): number => {
    const gain = h.input.resource?.gain;
    if (!gain) return 0;
    let n = 0;
    for (const g of gain) {
      if (g.on !== on || g.everyMs === undefined) continue;
      const more = on === "esquiva" ? buffOf(h, "recursoEsquiva") : 0;
      const key = `${on}:${g.everyMs}`;
      if (more <= 0 && (h.resGate.get(key) ?? -Infinity) > t + 1e-9) continue;
      h.resGate.set(key, t + g.everyMs / 1000);
      n += g.value * (1 + Math.max(0, more));
    }
    return n;
  };
  /**
   * O ganho com chance (`ResourceGain.chance`), sempre em pontos inteiros: `weight` é a chance de
   * o evento ter acontecido (a de acertar, no modo esperado).
   */
  const procRes = (h: Hero, on: ResourceGain["on"], weight = 1): void => {
    const gain = h.input.resource?.gain;
    if (!gain || weight <= 0) return;
    for (const g of gain)
      if (
        g.on === on &&
        g.chance !== undefined &&
        proc(h, `recurso:${on}`, weight * g.chance)
      )
        gainRes(h, g.value);
  };
  /** Quantos pontos a skill de gasto variável gastaria agora: os inteiros que o herói tem, até o teto. */
  const spendOf = (h: Hero, s: SkillDef): number =>
    s.resourceSpend
      ? Math.min(s.resourceSpend.max, Math.floor(h.res + 1e-9))
      : 0;
  /** Os estados do recurso que valem agora (Enfurecido), somados no atributo pedido. */
  const resState = (h: Hero, stat: BuffStat): number => {
    const r = h.input.resource;
    if (!r) return 0;
    let n = 0;
    // Seiva: cada ponto do recurso soma no atributo.
    if (r.perPoint && r.perPoint.stat === stat) n += r.perPoint.value * h.res;
    for (const s of r.states ?? [])
      if (s.stat === stat && h.res + 1e-9 >= s.min) n += s.value;
    return n;
  };

  const die = (h: Hero, cause: "golpe" | "cataclismo" | "mecanica") => {
    h.alive = false;
    h.hp = 0;
    h.casting = null;
    for (const [key, b] of partyBuffs)
      if (b.aura && b.by === h.i) partyBuffs.delete(key);
    for (const [key, b] of h.buffs) if (b.aura) h.buffs.delete(key);
    // O que ele mantinha nos outros cai com ele: o buff sem prazo num aliado e a Casca de Espinhos.
    for (const q of heroes) {
      if (q === h) continue;
      for (const [key, b] of q.buffs)
        if (b.aura && b.by === h.i) q.buffs.delete(key);
      if (q.thorns?.by === h) q.thorns = null;
    }
    h.thorns = null;
    h.bank = 0;
    // Distração: quando um tanque cai, quem tem o nó segura os inimigos que o miravam (uma vez).
    if (h.input.role === "tanque")
      for (const q of heroes) {
        const st = q.input.talents?.standIn;
        if (!st || !q.alive || q.standInUsed) continue;
        q.standInUsed = true;
        const until = t + st.seconds;
        for (const x of enemies)
          if (x.alive && x.target === h) {
            x.forced = q;
            x.forcedUntil = until;
          }
        q.buffs.set("distracao:esquiva", {
          stat: "esquiva",
          value: st.dodge,
          until,
          src: "distracao",
          by: q.i,
        });
        break;
      }
    deaths++;
    emit({ k: "queda", b: who(h) });
    if (!firstDeath)
      firstDeath = {
        seconds: Math.round(t * 10) / 10,
        cls: h.input.cls,
        cause,
      };
  };

  // -------------------------------------------------------------- efeitos vivos (Druida)

  /** A cura contínua já começou (a do Renovo espera a Pele de Carvalho acabar). */
  const started = (x: Hot): boolean => !((x.from ?? 0) > t);
  /** As curas contínuas do herói que estão curando agora, em aliados vivos. */
  const ownHots = (h: Hero): number => {
    let n = 0;
    for (const q of heroes)
      if (q.alive)
        for (const x of q.hots)
          if (x.src === h && x.until > t && started(x)) n++;
    return n;
  };
  /** Os efeitos vivos do herói: as curas contínuas dele e os DoTs dele em inimigos vivos (a Seiva). */
  const ownEffects = (h: Hero): number => {
    let n = ownHots(h);
    for (const d of h.dots) if (d.until > t && enemies[d.enemy]?.alive) n++;
    return n;
  };
  /**
   * Põe a cura contínua no herói, no teto de camadas dela: a que chega toma o lugar da que acaba
   * antes. Com `gentle`, só toma o lugar se durar mais (a que pula não encurta a que já estava).
   */
  const plantHot = (q: Hero, x: Hot, gentle = false): void => {
    const mine = q.hots.filter(
      (y) => y.key === x.key && y.src === x.src && y.until > t,
    );
    if (mine.length >= x.cap) {
      const oldest = mine.reduce((a, b) => (a.until <= b.until ? a : b));
      if (gentle && oldest.until >= x.until) return;
      q.hots.splice(q.hots.indexOf(oldest), 1);
    }
    q.hots.push(x);
  };
  /** Semear: a cura contínua que acabou ou foi colhida pula para o herói vivo com menos vida. */
  const reseed = (x: Hot): void => {
    if (!x.reseed || !x.src.alive) return;
    let best: Hero | null = null;
    for (const q of heroes)
      if (q.alive && (!best || ratio(q) < ratio(best))) best = q;
    if (!best) return;
    const seconds = x.dur * x.reseed;
    plantHot(
      best,
      {
        key: x.key,
        perSec: x.perSec,
        pctMaxHpPerSec: x.pctMaxHpPerSec,
        until: t + seconds,
        src: x.src,
        dur: seconds,
        cap: x.cap,
      },
      true,
    );
  };
  /** O que a cura contínua ainda vai curar no herói. */
  const hotLeft = (q: Hero, x: Hot): number =>
    (x.perSec + x.pctMaxHpPerSec * maxHp(q)) * (x.until - t);
  /** A Colheita colhe esta cura contínua: é do herói, já começou e o alvo aproveita a cura (D25). */
  const reapable = (h: Hero, q: Hero, x: Hot): boolean =>
    x.src === h &&
    x.until > t &&
    started(x) &&
    maxHp(q) - q.hp >= cfg.skills.healMinUseful * hotLeft(q, x);
  /**
   * Quantos efeitos frescos a Colheita da skill colheria agora: os que ainda têm pelo menos metade
   * do tempo pela frente. É o que a IA conta para soltar a skill; a Colheita em si colhe todos.
   */
  const reapCount = (h: Hero, s: SkillDef): number => {
    const eff = s.effects.find((x) => x.type === "colheita");
    if (!eff || eff.type !== "colheita") return 0;
    const fresh = (x: { until: number; dur: number }) =>
      (x.until - t) * 2 >= x.dur;
    let n = 0;
    for (const d of h.dots)
      if (d.until - t >= 1 && fresh(d) && enemies[d.enemy]?.alive) n++;
    if (!eff.onlyDots)
      for (const q of heroes)
        if (q.alive)
          for (const x of q.hots) if (fresh(x) && reapable(h, q, x)) n++;
    return n;
  };
  /** O herói vivo que mais inimigos miram; no empate, o tanque e depois o de menos vida. */
  const mostTargeted = (): Hero | null => {
    let best: Hero | null = null;
    let top = -1;
    for (const q of heroes) {
      if (!q.alive) continue;
      const n =
        enemies.filter((x) => x.alive && x.target === q).length +
        (q.input.role === "tanque" ? 0.5 : 0);
      if (n > top || (n === top && best !== null && ratio(q) < ratio(best))) {
        best = q;
        top = n;
      }
    }
    return best;
  };
  /**
   * A cura que vem do dano do herói (o gancho de cura por dano, o DoT que cura): vai para o aliado
   * com menos vida. Sanguessuga: a que cai nele mesmo vale mais, e com a vida baixa ela é dele.
   */
  const leechHeal = (h: Hero, amount: number, rv = false): void => {
    if (amount <= 0) return;
    amount *= 1 + (h.input.leechBonus ?? 0);
    let target = lowest(Infinity) ?? h;
    const own = h.input.talents?.leechSelf;
    if (own && (target === h || ratio(h) < own.below)) {
      target = h;
      amount *= 1 + own.bonus;
    }
    heal(target, amount, h, rv);
  };
  /** Praga Viva: os DoTs de quem tem o nó pulam do inimigo que morreu para outro vivo, inteiros. */
  const plague = (dead: Enemy): void => {
    for (const p of plaguers) {
      if (!p.alive) continue;
      const x = enemies.find((y) => y.alive);
      if (!x) return;
      for (const d of p.dots) {
        if (d.enemy !== dead.i || d.until <= t) continue;
        const there = p.dots.filter(
          (y) => y !== d && y.key === d.key && y.enemy === x.i && y.until > t,
        );
        // No teto de camadas do alvo novo, a que chega toma o lugar da que acaba antes. Só marca
        // como vencida: a lista pode estar sendo percorrida pelo laço dos tiques.
        if (there.length >= (d.cap ?? 1))
          there.reduce((a, b) => (a.until <= b.until ? a : b)).until = 0;
        d.enemy = x.i;
        d.until = t + d.dur;
      }
    }
    // Veneno no Sangue: só os venenos, e só a fração do nó (arredondada para cima).
    for (const p of poisoners) {
      if (!p.alive || p.input.talents!.dotJump) continue;
      const x = enemies.find((y) => y.alive);
      if (!x) return;
      const pct = p.input.talents!.poisonJump!;
      let k = 0;
      for (const d of p.dots) {
        if (d.enemy !== dead.i || d.until <= t || d.kind !== "veneno") continue;
        k++;
        if (Math.ceil(k * pct - 1e-9) <= Math.ceil((k - 1) * pct - 1e-9))
          continue;
        const there = p.dots.filter(
          (y) => y !== d && y.key === d.key && y.enemy === x.i && y.until > t,
        );
        if (there.length >= (d.cap ?? 1))
          there.reduce((a, b) => (a.until <= b.until ? a : b)).until = 0;
        d.enemy = x.i;
        d.until = t + d.dur;
      }
    }
  };
  /** Quantos venenos do herói estão vivos no inimigo. */
  const poisonsOn = (h: Hero, e: Enemy): number => {
    let n = 0;
    for (const d of h.dots)
      if (d.enemy === e.i && d.until > t && d.kind === "veneno") n++;
    return n;
  };
  /** Dose Letal: cada veneno do herói no alvo, até o teto, faz os venenos dele causarem mais. */
  const poisonMult = (h: Hero, e: Enemy): number => {
    const m = h.input.talents?.poisonMass;
    return m ? 1 + m.per * Math.min(m.max, poisonsOn(h, e)) : 1;
  };
  /** Presa Fácil: o inimigo lento ou preso sofre mais crítico de todo herói. */
  const preyCrit = (e: Enemy): number => {
    // Ponto Fraco: o que o alvo sofre a mais de chance de crítico, de todo herói.
    const weak = critDebuffs ? sum(active(e.debuffs, "criticoRecebido")) : 0;
    if (hunters.length === 0) return weak;
    if (!(e.stunnedUntil > t) && active(e.debuffs, "velocidade").length === 0)
      return weak;
    let v = 0;
    for (const p of hunters)
      if (p.alive) v = Math.max(v, p.input.talents!.slowCrit!);
    return v + weak;
  };
  /** O retorno da Casca de Espinhos em quem bateu no protegido (`d`: o golpe, já com as defesas). */
  const thornsBack = (h: Hero, th: Thorns, e: Enemy, d: number): void => {
    const by = th.by;
    const foes = th.all
      ? enemies.filter((x) => x.alive && (x === e || x.target === h))
      : [e];
    // Espinhos por Toda Parte: parte do golpe volta para quem bateu.
    const blow = (by.input.talents?.thornsBlow ?? 0) * Math.max(0, d);
    const was = source;
    source = th.src;
    for (const x of foes) {
      const y = heroHit(by, x, th.coef * pmOf(by), "magico", {
        canCrit: false,
        sure: true,
        skill: true,
      });
      const before = by.threat[x.i]!;
      const dealt = deal(by, x, y.value + (x === e ? blow : 0));
      // A ameaça do retorno é de quem apanhou, não de quem pôs a casca.
      by.threat[x.i] = before;
      gainThreat(h, x, dealt * h.ch.threat);
    }
    source = was;
  };
  /**
   * O que o golpe sofrido solta em quem ficou de pé: a cura da Casca Viva, o que as Raízes Fundas
   * guardaram e as Sementes.
   */
  const afterBlow = (
    h: Hero,
    lost: number,
    th: Thorns | null,
    tick: boolean,
  ): void => {
    const was = source;
    if (th && th.heal > 0 && th.healAt <= t + 1e-9) {
      th.healAt = t + 1;
      source = th.src;
      heal(
        h,
        th.heal *
          healPower(th.by) *
          powerOf(th.by) *
          pmOf(th.by) *
          healMult(th.by),
        th.by,
        true,
      );
    }
    if (h.bank > 0) {
      const v = h.bank;
      h.bank = 0;
      source = "raizes-fundas";
      // Sob um DoT do chefe com cura contínua por cima, guarda e devolve a cada tique.
      summed = tick;
      heal(h, v, h.bankBy && h.bankBy.alive ? h.bankBy : null, true);
      summed = false;
    }
    if (
      seeds &&
      seeds.left > 0 &&
      seeds.until > t &&
      seeds.by.alive &&
      lost > seeds.above * maxHp(h)
    ) {
      seeds.left--;
      source = seeds.src;
      heal(
        h,
        seeds.coef *
          healPower(seeds.by) *
          powerOf(seeds.by) *
          pmOf(seeds.by) *
          healMult(seeds.by),
        seeds.by,
      );
    }
    source = was;
  };

  // -------------------------------------------------------------- herói → inimigo

  const enemyReduction = (
    e: Enemy,
    heroLevel: number,
    magic: boolean,
    pen: number,
  ): number => {
    const mon = B.monsterStats(e.input.archetype, e.input.level);
    const defMult = prod(active(e.debuffs, magic ? "defesaMagica" : "defesa"));
    const d = (magic ? mon.mdef : mon.def) * (1 - pen) * defMult;
    return B.reduction(
      d,
      heroLevel,
      magic ? cfg.defense.magicCap : cfg.defense.monsterPhysicalCap,
    );
  };

  interface HitOpts {
    critFlat?: number;
    critMult?: number;
    pen?: number;
    canCrit?: boolean;
    /** DoT no modo aleatório: o erro já foi rolado no golpe que o aplicou; vale a rolagem média. */
    dot?: boolean;
    forceCrit?: boolean;
    /**
     * Golpe que segue outro que já acertou (o Alcance da lança, o punhal, o revide da espada): não
     * rola erro. Crítico e rolagem seguem como em qualquer golpe.
     */
    sure?: boolean;
    /**
     * Golpe de skill (não o ataque básico): híbrido, usa o maior ataque do herói, ATQ ou MATQ
     * (27/11/2026, o dono: "o druida pode escolher força em vez de INT; a ótica é a habilidade ser
     * híbrida"). O elemento segue decidindo defesa, crítico e erro. As 7 referências não mudam: o
     * elemento das skills de cada classe já é o do maior ataque da build de referência.
     *
     * D79: o ATQ da skill é o `skillAtk` (o fator de empunhadura), não o Golpe da família; o golpe
     * básico segue no `atk`.
     */
    skill?: boolean;
    /** Somado ao ataque antes dos multiplicadores (a DEF do escudo no Golpe de Escudo). */
    flat?: number;
    /** É um golpe (o básico ou o de uma skill de dano): o afixo "Dano por acerto" soma nele. */
    onHit?: boolean;
    /**
     * A magia crita com esta fração da chance de crítico do herói (Mente Afiada). Sem o campo,
     * magia não crita.
     */
    magicCrit?: number;
  }

  /**
   * Dano de 1 golpe do herói no inimigo, antes dos bônus % (passo 6) e já com a defesa do alvo.
   * No modo esperado o valor já é a média (erro e crítico dentro) e `pHit`/`pCrit` dizem com que
   * chance o golpe acerta e dá crítico: é o que as identidades de arma (D79) leem.
   */
  const heroHit = (
    h: Hero,
    e: Enemy,
    mult: number,
    element: Element,
    o: HitOpts = {},
  ): {
    value: number;
    landed: boolean;
    crit?: boolean;
    pHit?: number;
    pCrit?: number;
  } => {
    const ch = h.ch;
    const arch = e.input.archetype;
    const m = e.input.level;
    const power = powerOf(h);
    const avgRoll = (ch.minRoll + 1) / 2;
    const roll = () => ch.minRoll + (1 - ch.minRoll) * rnd();
    const best = Math.max(ch.skillAtk, ch.matk);
    const flat = o.flat ?? 0;
    // Afixo "Dano por acerto" (Fase 6): o golpe básico e o golpe de skill somam uma fração do
    // ataque de skill do herói, fora do valor do golpe. É o mesmo tanto por golpe com qualquer
    // arma, então vale mais em quem bate muitas vezes. Dano contínuo, revide e gancho de skill
    // não são golpe.
    const onHit = h.input.gear?.hitDamage;
    const extra = onHit && o.onHit && mult > 0 ? best * power * onHit : 0;
    // Ira Sagrada: enquanto o buff vale, o golpe físico sai como sagrado (a penetração é da DEF).
    const turned =
      holyStrikes && element === "fisico" && buffOf(h, "golpeSagrado") > 0;
    if (turned || element === "sagrado") {
      const red =
        1 - enemyReduction(e, ch.level, true, turned ? 0 : (o.pen ?? 0));
      const r = expected || o.dot ? avgRoll : roll();
      // A maça (D79) e os nós de trilha: + no dano sagrado.
      const holy =
        1 +
        (h.input.weapon?.holyBonus ?? 0) +
        (h.input.holyBonus ?? 0) +
        stateHoly(e);
      return {
        value:
          (((o.skill ? best : ch.atk) + flat) * power * mult + extra) *
          r *
          red *
          holy,
        landed: true,
      };
    }
    const magic = element === "magico";
    const base = ((o.skill ? best : magic ? ch.matk : ch.atk) + flat) * power;
    const mon = B.monsterStats(arch, m);
    // Magia não crita; com a Mente Afiada, a da escola crita com parte da chance do herói.
    const share = magic ? (o.magicCrit ?? 0) : 1;
    let c =
      (o.canCrit ?? true) && share > 0
        ? B.critChance(ch.critRating, mon.critRes, o.critFlat ?? 0) * share
        : 0;
    if (o.forceCrit && !magic) c = 1;
    const critMult =
      cfg.crit.multiplier +
      (o.critMult ?? 0) +
      (critWounds ? sum(active(e.debuffs, "criticoDano")) : 0);
    const hit = ch.hit * (1 + buffOf(h, "precisao"));
    const miss = magic || o.sure ? 0 : B.heroMissChance(hit, mon.flee, false);
    const red =
      1 -
      enemyReduction(
        e,
        ch.level,
        magic,
        (o.pen ?? 0) + ch.penetration + buffOf(h, "penetracao"),
      );
    if (expected || o.dot) {
      const expMult = (1 - c) * avgRoll + c * critMult;
      const landed = expected ? 1 - miss : 1;
      return {
        value: (base * mult + extra) * expMult * landed * red,
        landed: true,
        pHit: landed,
        pCrit: c,
      };
    }
    if (rnd() < miss) return { value: 0, landed: false };
    const crit = rnd() < c;
    const r = crit ? critMult : roll();
    return { value: (base * mult + extra) * r * red, landed: true, crit };
  };

  const hasState = (e: Enemy, st: EnemyState): boolean =>
    (e.states.get(st)?.until ?? 0) > t;
  /** O inimigo tem um DoT vivo de um destes tipos, de qualquer herói? */
  const hasDot = (e: Enemy, kinds: readonly DotKind[]): boolean =>
    heroes.some((q) =>
      q.dots.some(
        (d) => d.enemy === e.i && d.until > t && kinds.includes(d.kind),
      ),
    );
  /** Os buffs do herói que só contam contra alvo com um estado (`buff.vsState`), no atributo. */
  const buffVs = (h: Hero, stat: BuffStat, e: Enemy): number => {
    let n = 0;
    for (const b of h.vsBuffs)
      if (b.stat === stat && b.until > t && hasState(e, b.vs)) n += b.value;
    return n;
  };
  /** Julgado: quem pôs (com a Marca do Juízo, qualquer herói) cura ao bater, uma vez por segundo. */
  const stateHeal = (h: Hero, e: Enemy) => {
    const m = e.states.get("julgado");
    if (!m || m.until <= t || h.stateHealAt > t + 1e-9 || !h.alive) return;
    const pct = h.i === m.by ? Math.max(m.own, m.all) : m.all;
    if (pct <= 0) return;
    h.stateHealAt = t + 1;
    const owner = heroes[m.by];
    const was = source;
    source = "julgado";
    heal(
      h,
      pct * maxHp(h),
      owner && owner !== h && owner.alive ? owner : null,
      true,
    );
    source = was;
  };
  /** Chama do Juízo: o inimigo com o estado que morre explode nos outros, por quem tem a janela aberta. */
  const stateDeath = (e: Enemy) => {
    for (const q of heroes) {
      if (!q.alive) continue;
      for (const w of q.windows) {
        if (
          w.until <= t ||
          w.hook.on !== "explode" ||
          !hasState(e, w.hook.state)
        )
          continue;
        const hk = w.hook;
        const was = source;
        source = w.src ?? "explode";
        for (const x of aliveEnemies()) {
          const y = heroHit(q, x, hk.coef, hk.element, {
            canCrit: false,
            sure: true,
            skill: true,
          });
          deal(q, x, y.value);
        }
        source = was;
      }
    }
  };

  /**
   * Quantos estados diferentes o inimigo tem (a Catálise do Alquimista): cada tipo de DoT vivo
   * nele, cada estado com nome (o Corroído é um), a lentidão (quando não é a do Gelado), o
   * atordoamento e a janela de Vulnerável.
   */
  const statesOn = (e: Enemy): number => {
    const kinds = new Set<DotKind>();
    for (const q of heroes)
      for (const d of q.dots)
        if (d.enemy === e.i && d.until > t) kinds.add(d.kind);
    let n = kinds.size;
    for (const m of e.states.values()) if (m.until > t) n++;
    if (!hasState(e, "gelado") && active(e.debuffs, "velocidade").length > 0)
      n++;
    if (e.stunnedUntil > t) n++;
    if (e.vulnerableUntil > t) n++;
    return n;
  };
  /** Reação em Cadeia: o inimigo que morre com o DoT de quem tem o gancho explode nos outros. */
  const dotDeath = (e: Enemy) => {
    for (const q of chainers) {
      if (!q.alive) continue;
      for (const { s, hook } of equippedHooks(q, "morteDot")) {
        if (
          hook.on !== "morteDot" ||
          !q.dots.some(
            (d) => d.enemy === e.i && d.until > t && d.kind === hook.kind,
          )
        )
          continue;
        const was = source;
        source = s.id;
        for (const x of aliveEnemies()) {
          const y = heroHit(q, x, hook.coef, hook.element, {
            canCrit: false,
            sure: true,
            skill: true,
          });
          deal(q, x, y.value);
        }
        source = was;
      }
    }
  };

  /** Passos 6 a 10 do lado do inimigo: bônus %, Marca, diferença de nível; ameaça e roubo de vida. */
  const deal = (
    h: Hero,
    e: Enemy,
    amount: number,
    tag: HitTag = {},
  ): number => {
    let mult = 1;
    // Árvore da Vida: o preço é o dano direto; o contínuo segue.
    if (h.input.talents?.noDirect && !tag.dot) amount = 0;
    for (const b of partyActive(h, "dano")) mult *= 1 + b.value;
    for (const b of active(e.debuffs, "danoRecebido")) mult *= 1 + b.value;
    // Ferida Aberta: o alvo com um DoT de quem tem o nó sofre mais de todo dano contínuo.
    if (tag.dot && wounders.length > 0)
      for (const p of wounders)
        if (p.alive && p.dots.some((d) => d.enemy === e.i && d.until > t)) {
          mult *= 1 + p.input.talents!.openWound!;
          break;
        }
    if (h.input.damageMult !== undefined) mult *= h.input.damageMult;
    // Corpo Fechado: o preço da Devoção sempre ligada só pesa enquanto há quem proteger.
    const cut = h.input.talents?.devotion?.damageCut;
    if (
      cut &&
      heroes.some((q) => q !== h && q.alive && q.input.role !== "tanque")
    )
      mult *= 1 - cut;
    // Os aumentos do próprio herói somam entre si num balde só (o buff próprio de dano, o estado do
    // recurso, os nós de trilha): a pilha de nós cresce em linha, não em produto. O buff de grupo,
    // o que o alvo sofre a mais e o preço ficam fora, cada um multiplicando.
    let inc =
      sum(active(h.buffs, "dano")) +
      resState(h, "dano") +
      (h.input.damageBonus ?? 0);
    const tl = h.input.talents;
    if (tl) {
      // Cheiro de Sangue: o alvo Sangrando (de qualquer herói) ou Vulnerável.
      if (
        tl.vsBleedOrVulnerable &&
        (e.vulnerableUntil > t ||
          heroes.some((q) =>
            q.dots.some(
              (d) => d.enemy === e.i && d.until > t && d.kind === "sangramento",
            ),
          ))
      )
        inc += tl.vsBleedOrVulnerable;
      // Sem Escudo, Sem Medo: mais dano quanto menos vida.
      if (tl.missingHp)
        inc += Math.min(
          tl.missingHp.cap,
          tl.missingHp.perPct * Math.max(0, 1 - ratio(h)) * 100,
        );
      // Rede: o alvo atordoado ou lento.
      if (
        tl.vsSlowed &&
        (e.stunnedUntil > t || active(e.debuffs, "velocidade").length > 0)
      )
        inc += tl.vsSlowed;
      // Os nós contra família de monstro e contra alvo com estado (Castigar os Ímpios).
      if (
        tl.vsFamilies &&
        e.input.family &&
        tl.vsFamilies.families.includes(e.input.family)
      )
        inc += tl.vsFamilies.value;
      if (tl.vsState && hasState(e, tl.vsState.state)) inc += tl.vsState.value;
      // Corrosivo: o alvo com algum estado. Juramento do Boticário: o preço é o dano das skills.
      if (tl.vsStated && statesOn(e) > 0) inc += tl.vsStated;
      if (tl.skillCut && source !== "auto") mult *= 1 - tl.skillCut;
      // Pelas Costas e Sozinho no Escuro: o inimigo que não mira o herói, e o que mira.
      if (tl.vsUnaware && e.target !== h) inc += tl.vsUnaware;
      if (tl.vsAware && e.target === h) inc += tl.vsAware;
      // Oportunista: o alvo atordoado ou Vulnerável.
      if (tl.vsHelpless && (e.stunnedUntil > t || e.vulnerableUntil > t))
        inc += tl.vsHelpless;
      // Mestre dos Venenos: o preço é parte do dano direto; o contínuo segue.
      if (tl.directCut && !tag.dot) mult *= 1 - tl.directCut;
      // Reserva de Poder: mais dano quanto mais mana acima do limiar.
      if (tl.manaPower)
        inc +=
          tl.manaPower.per * Math.max(0, h.mp / h.ch.mp - tl.manaPower.above);
    }
    mult *= 1 + inc;
    // Carapaça (Fase 4): o chefe sofre menos até a Postura dele quebrar pela primeira vez.
    if (e.input.armor && e.broken === 0 && !e.melted)
      mult *= 1 - e.input.armor.reduction;
    amount *= mult * (1 + B.levelDiffMod(h.ch.level - e.input.level));
    add(
      who(h),
      FOE_BASE + e.i,
      source,
      Math.min(amount, Math.max(0, e.hp)),
      false,
      false,
      tag,
    );
    const died = e.alive && e.hp - amount <= 0;
    const landedOn = Math.min(amount, Math.max(0, e.hp));
    // D114 (só para a tela): o que saiu da vida do inimigo com ele Vulnerável. O golpe que quebra a
    // Postura fica de fora: a janela abre depois dele.
    if (rec && landedOn > 0 && e.vulnerableUntil > t)
      vulnerableCut += landedOn / e.input.hp;
    // Flagelo: parte do dano das skills (o golpe básico fica de fora) vira cura no grupo.
    const scourge =
      tl?.scourge && source !== "auto"
        ? tl.scourge.pct * Math.min(amount, Math.max(0, e.hp))
        : 0;
    e.hp -= amount;
    if (e.hp <= 0) e.alive = false;
    if (died && (plaguers.length > 0 || poisoners.length > 0)) plague(e);
    total += amount;
    h.damage += amount;
    gainThreat(h, e, amount * h.ch.threat);
    // Postura (Fase 4): todo dano enche a barra — dano igual a `hpPerBar` da vida máxima vale uma
    // barra do tamanho inicial. O impacto das skills soma por cima.
    const ps = e.input.posture;
    if (ps?.hpPerBar && e.alive && landedOn > 0)
      addImpact(h, e, (ps.max * landedOn) / (ps.hpPerBar * e.input.hp));
    if (scourge > 0) {
      const alive = aliveHeroes();
      const was = source;
      const flow = flowing;
      source = "flagelo";
      if (tag.dot) flowing = true;
      for (const q of alive) heal(q, scourge / alive.length, h, true);
      flowing = flow;
      source = was;
    }
    const steal =
      (h.input.lifesteal ?? 0) + (stealBuffs ? buffOf(h, "rouboVida") : 0);
    if (steal > 0) {
      // O do tique de DoT vem somado no segundo, como o próprio tique.
      if (tag.dot) summed = true;
      heal(h, amount * steal, null, true);
      summed = false;
    }
    // Roubo de vida do equipamento (Fase 6): o dano devolve vida até uma fração da vida MÁXIMA por
    // segundo. O balde enche nessa taxa e guarda alguns segundos dela (a arma lenta não perde).
    const leech = h.input.gear?.leech;
    if (leech && h.alive) {
      const perSecond = leech * maxHp(h);
      h.leech = Math.min(
        perSecond * cfg.gearLeech.bucketSeconds,
        h.leech + (t - h.leechAt) * perSecond,
      );
      h.leechAt = t;
      const give = Math.min(amount * cfg.gearLeech.ofDamage, h.leech);
      if (give > 0) {
        h.leech -= give;
        // A regra é uma taxa por segundo, e a tela a recebe assim: somada no segundo. Solta, vinha uma
        // cura de menos de 1 ponto a cada tique de DoT (umas 12 por segundo no Alquimista).
        const was = source;
        source = "equipamento";
        summed = true;
        heal(h, give, null, true);
        summed = false;
        source = was;
      }
    }
    if (tracksStates) {
      stateHeal(h, e);
      if (died) stateDeath(e);
    }
    if (died && chainers.length > 0) dotDeath(e);
    return amount;
  };

  /**
   * O fogo que vira vida (Pirotécnico): uma fração do dano de fogo, até uma fração da vida MÁXIMA
   * por segundo, no balde do Roubo de vida do equipamento (D110). Antes era sem teto: em sala
   * cheia o dano em área devolvia muito mais do que os 5% dizem.
   */
  const fireHeal = (h: Hero, dealt: number): void => {
    const fl = h.input.talents?.fireLeech;
    if (!fl || !h.alive || dealt <= 0) return;
    const perSecond = fl.perSecond * maxHp(h);
    h.fireLeech = Math.min(
      perSecond * cfg.gearLeech.bucketSeconds,
      h.fireLeech + (t - h.fireLeechAt) * perSecond,
    );
    h.fireLeechAt = t;
    const give = Math.min(dealt * fl.ofDamage, h.fireLeech);
    if (give <= 0) return;
    h.fireLeech -= give;
    heal(h, give, null, true);
  };

  /**
   * Cura (capada no HP máximo, com a cura recebida do alvo); devolve quanto sobrou. `rv`: a que se
   * repete a cada golpe dado ou recebido, sem ninguém lançar (muda só o que a tela desenha).
   */
  const heal = (
    h: Hero,
    amount: number,
    src: Hero | null,
    rv = false,
  ): number => {
    if (!h.alive) return 0;
    const allyCut = h.input.talents?.allyHealCut;
    if (allyCut && src && src !== h) amount *= 1 - allyCut;
    amount *=
      1 +
      sum(active(partyBuffs, "curaRecebida")) +
      sum(active(h.buffs, "curaRecebida"));
    // Solo Fértil: a cura direta de outro herói, ou a poção, em quem tem a cura contínua de quem
    // tem o nó.
    if (blessers.length > 0 && (src || source === "pocao") && !flowing)
      for (const p of blessers)
        if (
          p !== src &&
          p.alive &&
          h.hots.some((x) => x.src === p && x.until > t && started(x))
        ) {
          amount *= 1 + p.input.talents!.hotBless!;
          break;
        }
    // Voto de Proteção: sob um escudo de quem tem o nó, a cura entra maior.
    if (h.shield > 0 && h.shieldUntil > t && h.shieldBy) {
      const vow = h.shieldBy.input.talents?.shieldHeal;
      if (vow) amount *= 1 + vow;
      // Luz sobre Escudo: a cura de outro herói renova a duração do escudo de quem tem o nó.
      if (
        src &&
        src !== h.shieldBy &&
        h.shieldDur > 0 &&
        h.shieldBy.input.talents?.shieldRenew
      )
        h.shieldUntil = Math.max(h.shieldUntil, t + h.shieldDur);
    }
    const real = Math.min(amount, maxHp(h) - h.hp);
    h.hp += real;
    if (source !== "pocao" && (src || source !== "auto"))
      add(who(src ?? h), who(h), source, real, true, false, { rv });
    if (src) {
      src.healed += real;
      const share =
        (cfg.threat.healShare * real) / Math.max(1, aliveHeroes().length);
      for (const e of enemies) if (e.alive) src.threat[e.i]! += share;
    }
    // Elo Sagrado: parte da cura que vem de um aliado se repete no aliado com menos vida.
    const echo = h.input.talents?.healEcho;
    if (echo && src && src !== h && real > 0 && !echoing) {
      let other: Hero | null = null;
      for (const q of heroes)
        if (
          q !== h &&
          q.alive &&
          ratio(q) < 1 &&
          (!other || ratio(q) < ratio(other))
        )
          other = q;
      if (other) {
        const was = source;
        source = "elo-sagrado";
        echoing = true;
        heal(other, real * echo, h, rv);
        echoing = false;
        source = was;
      }
    }
    return Math.max(0, amount - real);
  };

  const stun = (h: Hero, e: Enemy, ms: number, src: string) => {
    if (!e.alive || isBoss(e)) return;
    const until = t + ms / 1000;
    if (until <= e.stunnedUntil) return;
    e.stunnedUntil = until;
    e.stunnedBy = { a: who(h), o: src };
  };

  /**
   * Postura: o impacto enche a barra do inimigo. Cheia, ele fica Vulnerável (não age, sofre mais e
   * o que estava preparando é cancelado) e a barra volta maior. Vulnerável não acumula impacto.
   */
  const addImpact = (h: Hero, e: Enemy, v: number) => {
    const p = e.input.posture;
    if (!p || !e.alive || v <= 0 || e.vulnerableUntil > t) return;
    const put =
      v * (1 + (h.input.talents?.impact ?? 0)) * (h.input.impactMult ?? 1);
    e.posture += put;
    h.impact += put;
    if (e.posture + 1e-9 < e.postureMax) return;
    // O que passou da barra fica para a próxima (até metade dela): todo ponto de impacto conta, e
    // um bônus pequeno de impacto não some no degrau.
    const over = Math.max(0, e.posture - e.postureMax);
    e.postureMax *= 1 + (p.growth ?? cfg.posture.growth);
    e.posture = Math.min(over, e.postureMax / 2);
    breaks++;
    e.broken++;
    announce(e, "quebra");
    // Fúria da Floresta: a janela dura mais.
    let longer = 0;
    for (const q of growers)
      if (q.alive)
        longer = Math.max(longer, q.input.talents!.breakWindow!.seconds);
    // Abrir a Guarda: quando é o monge que quebra, a janela dura mais (vale o maior).
    const own = h.input.talents?.breakOwn;
    if (own) longer = Math.max(longer, own.seconds);
    e.vulnerableUntil = t + cfg.posture.vulnerableSeconds + longer;
    e.debuffs.set("vulneravel", {
      stat: "danoRecebido",
      value: cfg.posture.vulnerableBonus,
      until: e.vulnerableUntil,
      src: "vulneravel",
      by: who(h),
    });
    // O contador que já estava na janela de aviso recomeça: o golpe anunciado não sai.
    const w = cfg.monsters.warningSeconds;
    if (e.input.buster && e.busterTimer <= w)
      e.busterTimer = e.input.buster.everySeconds;
    if (e.input.pulse && e.pulseTimer <= w)
      e.pulseTimer = e.input.pulse.everySeconds;
    if (e.input.charge && e.chargeTimer <= w) {
      e.chargeTimer = e.input.charge.everySeconds;
      e.chargeTarget = null;
    }
    // Fase 4: a marca some e a Conjuração é interrompida.
    const ex = e.input.execution;
    if (ex && e.execTimer <= ex.delaySeconds) {
      e.execTimer = ex.everySeconds;
      e.execTarget = null;
      e.execPicked = false;
    }
    const cj = e.input.conjure;
    if (cj && e.conjTimer <= cj.castSeconds) e.conjTimer = cj.everySeconds;
    e.warned.clear();
    // Impacto Certo: a skill que espera a janela fica pronta na quebra.
    if (breakReady)
      for (const q of heroes)
        if (q.alive)
          for (const s of q.input.skills)
            if (s.vulnerable?.ready) q.cds.delete(s.id);
    for (const q of heroes) {
      const tl = q.input.talents;
      if (!tl || !q.alive) continue;
      // Ataque Coordenado: crítico para o grupo enquanto durar a janela.
      if (tl.breakCrit)
        partyBuffs.set("ataque-coordenado", {
          stat: "critico",
          value: tl.breakCrit,
          until: e.vulnerableUntil,
          src: "ataque-coordenado",
          by: who(q),
        });
      // Carga!: cada aliado volta a ter a skill do primeiro slot.
      if (tl.breakReset)
        for (const a of heroes) {
          const first = a.input.skills[0];
          if (a !== q && a.alive && first) a.cds.delete(first.id);
        }
      // Hora Certa: o recurso enche e as skills que o gastam ficam prontas.
      if (tl.breakFinish && q.input.resource) {
        gainRes(q, q.input.resource.max);
        for (const sk of q.input.skills)
          if (sk.resourceSpend || sk.resourceDump) q.cds.delete(sk.id);
      }
      // Fúria da Floresta: enquanto a janela dura, cada herói vivo cura parte da própria vida.
      if (tl.breakWindow && tl.breakWindow.healPct > 0)
        for (const a of heroes)
          if (a.alive)
            plantHot(a, {
              key: "furia-da-floresta:hot",
              perSec: 0,
              pctMaxHpPerSec: tl.breakWindow.healPct * healMult(q),
              until: e.vulnerableUntil,
              src: q,
              dur: e.vulnerableUntil - t,
              cap: 1,
            });
    }
  };

  /**
   * O especial do martelo (§9.2): `hits` golpes físicos acertaram o inimigo; cada um tem a chance da
   * arma de atordoá-lo. Golpe em chefe não conta (ele nunca é atordoado): não rola nem enche o
   * acumulador do modo esperado.
   */
  const weaponStun = (h: Hero, e: Enemy, hits = 1) => {
    const ws = h.input.weaponStun;
    if (!ws || !e.alive || isBoss(e)) return;
    const chance = 1 - Math.pow(1 - ws.chance, hits);
    if (proc(h, "arma:atordoar", chance)) stun(h, e, ws.durationMs, "arma");
  };

  /** O especial do machado (§9.2): × no dano de um efeito que cai na sala inteira. */
  const areaMult = (h: Hero, targets: Targeting | undefined): number =>
    targets === "area" || targets === "outros"
      ? 1 + (h.input.areaBonus ?? 0) + (h.input.talents?.areaBonus ?? 0)
      : 1;

  /**
   * Lâminas Banhadas: o golpe básico que acertou deixa um veneno fraco no alvo, até o teto de
   * camadas. No modo esperado o erro já vem dentro do valor, como no Talho do machado.
   */
  const hitPoison = (h: Hero, e: Enemy): void => {
    const tl = h.input.talents;
    const hp = tl?.hitPoison;
    if (!tl || !hp || !e.alive) return;
    const cap = Math.max(hp.max, tl.hitPoisonMax ?? 0);
    const seconds = hp.seconds * (1 + (tl.dotTime ?? 0));
    const per =
      heroHit(h, e, hp.coefPerSec, "fisico", { canCrit: false, dot: true })
        .value *
      (1 + (h.input.poisonBonus ?? 0)) *
      (1 + (h.input.dotBonus ?? 0));
    const key = "laminas-banhadas:veneno";
    const mine = h.dots.filter(
      (d) => d.key === key && d.enemy === e.i && d.until > t,
    );
    if (mine.length >= cap) {
      const oldest = mine.reduce((a, b) => (a.until <= b.until ? a : b));
      h.dots.splice(h.dots.indexOf(oldest), 1);
    }
    h.dots.push({
      key,
      kind: "veneno",
      perSec: per,
      until: t + seconds,
      dur: seconds,
      enemy: e.i,
      nextPulse: t + 1,
      auto: true,
      ...(cap > 1 ? { cap } : {}),
    });
  };

  /**
   * O cajado, Canalização (D79): × no dano e na cura da magia que tem conjuração ou recarga base
   * longa (a partir de `cooldownMs`). A magia rápida não ganha nada: é a do cetro.
   */
  const channelMult = (h: Hero, s: SkillDef): number => {
    const c = h.input.weapon?.channel;
    if (!c) return 1;
    const long = (s.baseCooldownMs ?? s.cooldownMs) >= c.cooldownMs;
    return s.castMs || long ? 1 + c.bonus : 1;
  };

  /**
   * Sangue na Trilha: o golpe básico que acertou deixa o alvo Sangrando, até o teto de camadas (a
   * nova toma o lugar da mais velha). No modo esperado o erro já vem dentro do valor, como no Talho
   * do machado. É dano de golpe básico.
   */
  const hitBleed = (h: Hero, e: Enemy): void => {
    const hb = h.input.talents?.hitBleed;
    if (!hb || !e.alive || (hb.state && !hasState(e, hb.state))) return;
    const per =
      heroHit(h, e, hb.coefPerSec, "fisico", { canCrit: false, dot: true })
        .value *
      (1 + (h.input.dotBonus ?? 0));
    const key = `${hb.src}:sangramento`;
    const mine = h.dots.filter(
      (d) => d.key === key && d.enemy === e.i && d.until > t,
    );
    if (mine.length >= hb.max) {
      const oldest = mine.reduce((a, b) => (a.until <= b.until ? a : b));
      h.dots.splice(h.dots.indexOf(oldest), 1);
    }
    h.dots.push({
      key,
      kind: "sangramento",
      perSec: per,
      until: t + hb.seconds,
      dur: hb.seconds,
      enemy: e.i,
      nextPulse: t + 1,
      auto: true,
      ...(hb.max > 1 ? { cap: hb.max } : {}),
    });
  };

  /**
   * Tempestade de Flechas: com o recurso cheio começa a rajada; nela cada golpe básico gasta
   * 1/`shots` do teto do recurso, leva uma flecha a mais e não enche o recurso. Acaba quando o
   * recurso não paga o próximo golpe. Com o recurso preso (`resHoldUntil`), a rajada não gasta.
   * Devolve se o golpe de agora é da rajada.
   */
  const volleyShot = (h: Hero, shots: number): boolean => {
    const r = h.input.resource;
    if (!r) return false;
    if (!h.volleying && h.res + 1e-9 >= r.max) h.volleying = true;
    if (!h.volleying) return false;
    const per = r.max / shots;
    if (h.res + 1e-9 < per) {
      h.volleying = false;
      return false;
    }
    if (!(h.resHoldUntil > t)) {
      const spent = Math.min(h.res, per);
      h.res -= spent;
      h.resSpent += spent;
    }
    return true;
  };

  /**
   * O golpe básico e o que a arma faz nele (D79). No modo esperado `hitP` é a chance de acertar e
   * `critP` a de dar crítico (o valor do golpe já é a média); no aleatório os dois são 0 ou 1. O
   * mesmo código serve aos dois modos: o que depende de acertar acumula `hitP`.
   */
  const basicAttack = (
    h: Hero,
    e: Enemy,
    again = false,
    free = false,
    scale = 1,
  ): void => {
    const ch = h.ch;
    const w = h.input.weapon;
    const tl = h.input.talents;
    const magic = ch.kind === "magic";
    // Os nós do golpe básico (Chuva Constante; o preço do Um Tiro, Uma Morte) e a rajada, que
    // pode trazer o segundo golpe mais fraco (`scale`).
    const basic = (1 + (tl?.basic ?? 0)) * scale;
    const volley =
      !again && tl?.volley ? volleyShot(h, tl.volley.shots) : false;
    const vs = h.vsBuffs.length > 0;
    const phys = {
      critFlat:
        buffOf(h, "critico") + preyCrit(e) + (vs ? buffVs(h, "critico", e) : 0),
      critMult:
        buffOf(h, "multCritico") +
        ch.critMultBonus +
        (vs ? buffVs(h, "multCritico", e) : 0),
      onHit: true,
    };
    // Primeiro Sangue: o primeiro golpe do herói em cada inimigo é crítico.
    const first = h.input.talents?.firstBlood === true && !h.struck.has(e.i);
    // Passo Leve: depois de uma esquiva, o próximo golpe básico é crítico.
    const sure = first || (h.nextCrit && !magic);
    if (h.nextCrit && !magic) h.nextCrit = false;
    const r = magic
      ? heroHit(h, e, h.input.magicAutoAttack ?? 0.6, "magico", ON_HIT)
      : heroHit(h, e, 1, "fisico", sure ? { ...phys, forceCrit: true } : phys);
    if (first && r.landed) h.struck.add(e.i);
    h.autos++;
    if (!free) spendAmmo(h);
    // Errou (Precisão × Fuga): a tela mostra; antes o golpe sumia (26/11/2026).
    if (!r.landed)
      emit({
        k: "golpe",
        a: who(h),
        b: FOE_BASE + e.i,
        v: 0,
        bl: "erro",
      });
    const hitP = r.pHit ?? (r.landed ? 1 : 0);
    const critP = r.pCrit ?? (r.crit ? 1 : 0);
    h.autoDamage += deal(h, e, r.value * basic, { crit: r.crit ?? false });
    // Recurso de classe: o golpe básico que acerta enche (e o crítico dele, a mais). Na rajada
    // nenhum tiro enche: nem o golpe dela, nem a flecha a mais, nem o tiro em dobro da Cadência.
    const fills = !free && !volley && !(again && h.volleying);
    if (fills && h.resLockHits > 0) h.resLockHits--;
    else if (fills) {
      gainRes(h, hitP * (resOn(h, "golpe") + critP * resOn(h, "critico")));
      if (h.input.resource) {
        procRes(h, "golpe", hitP);
        // Cruzada: enquanto o buff dura, o golpe básico que acerta pode dar 1 do recurso.
        const extra = buffOf(h, "recursoGolpe");
        if (extra > 0 && proc(h, "recurso:golpe:buff", hitP * extra))
          gainRes(h, 1);
      }
    }
    // Sangue na Trilha: o golpe que acerta deixa o alvo Sangrando.
    if (tl?.hitBleed && hitP > 0) hitBleed(h, e);
    // O golpe em dobro. Na rajada (Tempestade de Flechas), todo golpe leva uma flecha a mais, que
    // não gasta munição. Dentro e fora dela, a Cadência do arco (D79) e o que os nós somam: o
    // segundo é um tiro inteiro e gasta a sua flecha.
    if (!again) {
      if (volley) {
        const x = e.alive ? e : focus(h);
        if (x) basicAttack(h, x, true, true, tl?.volley?.pct ?? 1);
      }
      const twice = (w?.doubleShot ?? 0) + (tl?.doubleShot ?? 0);
      if (twice > 0 && proc(h, "arma:cadencia", twice)) {
        const x = e.alive ? e : focus(h);
        if (x) basicAttack(h, x, true);
      }
    }
    if (r.landed && !magic) weaponStun(h, e);
    if (hitP > 0) hitPoison(h, e);
    if (!w) return;

    if (hitP <= 0) return;

    // Lança, Alcance: o golpe que acerta pega um segundo inimigo com uma fração do dano.
    if (w.reach) {
      const x = otherEnemy(e);
      if (x) {
        const y = heroHit(h, x, w.reach, "fisico", { ...phys, sure: true });
        h.autoDamage += deal(h, x, y.value * basic * (expected ? hitP : 1), {
          crit: y.crit ?? false,
        });
      }
    }
    // Machado, Talho: o crítico do golpe básico deixa o alvo Sangrando. Um Talho por alvo: o novo
    // renova o anterior. No esperado, o erro já vem dentro do valor do sangramento. Na tela a fonte
    // é "talho" (o tique sai com a cor do sangramento); na conta, é dano de golpe básico.
    if (w.critBleed && e.alive && proc(h, "arma:talho", critP)) {
      const per = heroHit(h, e, w.critBleed.coefPerSec, "fisico", {
        canCrit: false,
        dot: true,
      }).value;
      const key = "talho:sangramento";
      h.dots = h.dots.filter((d) => !(d.key === key && d.enemy === e.i));
      h.dots.push({
        key,
        kind: "sangramento",
        perSec: per,
        until: t + w.critBleed.durationMs / 1000,
        dur: w.critBleed.durationMs / 1000,
        enemy: e.i,
        nextPulse: t + 1,
        auto: true,
      });
    }
    // Punhal: a cada `every` golpes básicos que acertam, a segunda lâmina dá o golpe dela.
    if (w.offDagger) {
      h.offHits += hitP;
      if (h.offHits >= w.offDagger.every - 1e-9) {
        h.offHits -= w.offDagger.every;
        const x = e.alive ? e : focus(h);
        if (x) {
          const y = heroHit(h, x, w.offDagger.mult, "fisico", {
            ...phys,
            sure: true,
          });
          h.autoDamage += deal(h, x, y.value, { crit: y.crit ?? false });
          // O golpe da segunda lâmina é um golpe: conta para o recurso e deixa o veneno.
          gainRes(h, resOn(h, "golpe"));
          hitPoison(h, x);
        }
      }
    }
    // Adaga, Ferir: o golpe que acerta mantém a ferida aberta: renova o Veneno e o Sangramento do
    // herói naquele alvo. Queimadura, dano sagrado e magia contínua não são ferida e seguem o tempo
    // deles (a Consagração do paladino de adaga ficava permanente: +27% de dano, medido).
    if (w.dotRefresh && e.alive && proc(h, "arma:ferir", hitP))
      for (const d of h.dots)
        if (
          d.enemy === e.i &&
          d.until > t &&
          (d.kind === "veneno" || d.kind === "sangramento")
        )
          d.until = Math.max(d.until, t + d.dur);
  };

  // -------------------------------------------------------------- inimigo → herói

  const takenMult = (
    h: Hero,
    e: Enemy,
    magic: boolean,
    certeiro: boolean,
  ): number => {
    let m = 1;
    for (const b of active(h.buffs, "reducao")) m *= 1 - b.value;
    for (const b of partyActive(h, "reducao")) m *= 1 - b.value;
    m *= 1 - resState(h, "reducao");
    // Raiz de Ferro: a Casca de Espinhos que também protege.
    const th = h.thorns;
    if (th && th.guard > 0 && th.until > t && th.by.alive) m *= 1 - th.guard;
    for (const b of active(e.debuffs, "danoCausado")) m *= 1 - b.value;
    // Geada: o inimigo com o estado causa menos.
    if (chillers.length > 0 && tracksStates)
      for (const p of chillers) {
        const sw = p.input.talents!.stateWeak!;
        if (p.alive && hasState(e, sw.state)) {
          m *= 1 - sw.value;
          break;
        }
      }
    for (const b of active(
      partyBuffs,
      magic ? "reducaoMagica" : "reducaoFisica",
    ))
      m *= 1 - b.value;
    for (const b of active(h.buffs, magic ? "reducaoMagica" : "reducaoFisica"))
      m *= 1 - b.value;
    if (certeiro)
      for (const b of active(partyBuffs, "reducaoCerteiro")) m *= 1 - b.value;
    // Bênção do Mártir: a proteção que só vale para quem está ferido.
    if (woundGuards && ratio(h) < WOUNDED_BELOW) {
      for (const b of active(h.buffs, "reducaoFerido")) m *= 1 - b.value;
      for (const b of partyActive(h, "reducaoFerido")) m *= 1 - b.value;
    }
    const tl = h.input.talents;
    // Intocável: o golpe que entra pesa mais. Montanha Imóvel: com a dívida alta, pesa menos.
    if (tl?.takenMore) m *= 1 + tl.takenMore;
    if (tl?.debtGuard && h.debt > tl.debtGuard.above * maxHp(h))
      m *= 1 - tl.debtGuard.cut;
    // Afixo "Menos dano em área" (Fase 6): o golpe que pega o grupo inteiro.
    const areaCut = h.input.gear?.areaCut;
    if (areaCut && AREA_HITS.has(foeSource)) m *= 1 - areaCut;
    return m;
  };

  /** Afixo "Vida ao bloquear ou esquivar" (Fase 6): a cura sai com a origem "equipamento". */
  const guardHeal = (h: Hero): void => {
    const v = h.input.gear?.guardHeal;
    if (!v || !h.alive) return;
    const was = source;
    source = "equipamento";
    heal(h, v * maxHp(h), null, true);
    source = was;
  };

  const equippedHooks = (
    h: Hero,
    on: SkillHook["on"],
  ): { s: SkillDef; hook: SkillHook }[] => {
    const out: { s: SkillDef; hook: SkillHook }[] = [];
    for (const s of h.input.skills)
      for (const hook of s.hooks ?? [])
        if (hook.on === on) out.push({ s, hook });
    return out;
  };

  const hurt = (
    h: Hero,
    e: Enemy,
    raw: number,
    o: {
      magic?: boolean;
      certeiro?: boolean;
      devoted?: boolean;
      /** D71: tique de DoT de chefe (a cor do número). */
      dot?: DotKind;
      /** O golpe que o Interpor trouxe e que não pode ser esquivado. */
      noAvoid?: boolean;
    } = {},
  ) => {
    if (!h.alive) return;
    // Intervenção Divina: o aliado salvo não sofre golpes por alguns segundos.
    if (h.immuneUntil > t) return;
    // Interpor: o golpe mirado num aliado que não é tanque vem para o monge, menor.
    if (
      interposers.length > 0 &&
      !o.devoted &&
      !o.dot &&
      h.input.role !== "tanque" &&
      AIMED_HITS.has(foeSource)
    ) {
      const p = interposers.find(
        (q) =>
          q !== h &&
          q.alive &&
          q.interpose !== null &&
          q.interpose.until > t &&
          q.interpose.left > 0,
      );
      const ip = p?.interpose;
      if (p && ip) {
        ip.left--;
        if (ip.left <= 0) {
          interposers = interposers.filter((q) => q !== p);
          p.buffs.delete(`${ip.src}:interpor`);
        }
        const was = foeSource;
        foeSource = ip.src;
        hurt(p, e, raw * (1 - ip.cut), {
          ...o,
          devoted: true,
          noAvoid: !ip.dodge,
        });
        foeSource = was;
        // Mestre e Discípulo: o protegido bate mais forte por um tempo.
        if (ip.allyDamage > 0)
          h.buffs.set(`${ip.src}:dano`, {
            stat: "dano",
            value: ip.allyDamage,
            until: t + ip.allyMs / 1000,
            src: ip.src,
            by: who(p),
          });
        // Contragolpe: o monge devolve em quem bateu.
        if (ip.counter > 0 && e.alive && p.alive) {
          const wasSrc = source;
          source = ip.src;
          const y = heroHit(p, e, ip.counter, "fisico", {
            critFlat: buffOf(p, "critico"),
            critMult: buffOf(p, "multCritico") + p.ch.critMultBonus,
            sure: true,
            skill: true,
          });
          deal(p, e, y.value, { crit: y.crit ?? false });
          source = wasSrc;
        }
        return;
      }
    }
    // Sombra que Dança: o golpe em todos pode errar o herói.
    if (areaDodges && !o.dot && AREA_HITS.has(foeSource)) {
      const miss = Math.min(1, buffOf(h, "esquivaArea"));
      if (miss > 0) {
        if (expected) raw *= 1 - miss;
        else if (rnd() < miss) {
          h.dodges++;
          emit({ k: "golpe", a: FOE_BASE + e.i, b: who(h), v: 0, bl: "erro" });
          return;
        }
      }
    }
    // D66 Devoção: parte do golpe vai para o paladino, com as defesas dele; o resto segue no aliado.
    let dv = h.devotion;
    if (
      dv &&
      !(dv.until > t && dv.by !== h && dv.by.alive && ratio(dv.by) >= dv.minHp)
    )
      dv = null;
    // Corpo Fechado: a Devoção sempre ligada de quem tem o nó; com a skill no ar, vale a maior.
    if (
      devoters.length > 0 &&
      !o.devoted &&
      !o.dot &&
      h.input.role !== "tanque"
    )
      for (const p of devoters) {
        const a = p.input.talents!.devotion!;
        if (p === h || !p.alive || ratio(p) < a.minHpPct) continue;
        if (!dv || a.pct > dv.pct)
          dv = {
            by: p,
            pct: Math.min(0.9, a.pct),
            until: Infinity,
            minHp: a.minHpPct,
            src: "corpo-fechado",
          };
      }
    if (!o.devoted && !o.dot && dv) {
      const part = raw * dv.pct;
      const was = foeSource;
      foeSource = dv.src;
      hurt(dv.by, e, part, { ...o, devoted: true });
      foeSource = was;
      raw -= part;
      // Mártir: o golpe desviado pode dar o recurso a quem protege.
      if (dv.resource && proc(dv.by, "recurso:devocao", dv.resource))
        gainRes(dv.by, 1);
    }
    /** O golpe que sobra para este herói, antes de esquiva e bloqueio (a Intervenção Divina o leva). */
    const rawOwn = raw;
    const ch = h.ch;
    const m = e.input.level;
    const magic = o.magic ?? false;
    const tl = h.input.talents;
    // Pilar: o golpe certeiro entra menor enquanto a skill está em recarga.
    if (o.certeiro && tl?.heavyCut && (h.cds.get(tl.heavyCut.skill) ?? 0) > t)
      raw *= 1 - tl.heavyCut.pct;
    // Raízes Profundas: a Investida entra menor enquanto a proteção dura.
    if (chargeGuards && (foeSource === "investida" || foeSource === "marca"))
      raw *= 1 - Math.min(0.9, buffOf(h, "reducaoInvestida"));
    // Fortaleza: o bloqueio vale contra magia (a esquiva, não).
    const magicBlock = magic && (tl?.blockMagic ?? false);
    const blockCut = tl?.blockReduce ?? cfg.block.reduce;
    let blockedNow = false;
    /** A fração do golpe que o bloqueio tirou (no modo esperado, a média). */
    let blockFrac = 0;
    if (!o.certeiro && !o.dot && (!magic || magicBlock)) {
      const attackers = enemies.filter((x) => x.alive && x.target === h).length;
      const hitE =
        B.monsterStats(e.input.archetype, m).hit *
        prod(active(e.debuffs, "precisao"));
      const av =
        magicBlock || o.noAvoid || tl?.noDodge
          ? 0
          : B.avoidChance(ch.flee, ch.luck, hitE, m, {
            attackers: Math.max(1, attackers),
            fleeMult: 1 + buffOf(h, "fuga"),
            flat: buffOf(h, "esquiva"),
            ...(tl?.dodgeCap !== undefined ? { cap: tl.dodgeCap } : {}),
          });
      // A espada (Aparar, D79) bloqueia com ou sem escudo; o bônus de bloqueio do traço segue
      // pedindo escudo.
      const parry = h.input.weapon?.parry;
      // Cruzado: de duas mãos e sem escudo, o juramento ainda bloqueia. Guarda Atenta: o golpe que
      // chega pela Devoção é mais fácil de bloquear.
      const oath =
        ch.block > 0
          ? (h.input.blockBonus ?? 0)
          : h.input.hands === 2
            ? (tl?.oathNoShield ?? 0)
            : 0;
      const blk =
        ch.block +
        oath +
        (parry?.block ?? 0) +
        buffOf(h, "bloqueio") +
        (o.devoted ? (tl?.devotionBlock ?? 0) : 0);
      let dodged = false;
      let blocked = false;
      if (expected) {
        raw *= 1 - av;
        raw *= 1 - blockCut * blk;
        blockFrac = blockCut * blk;
        dodged = proc(h, "evento:esquiva", av);
        blocked = proc(h, "evento:bloqueio", blk);
      } else {
        if (rnd() < av) dodged = true;
        else if (rnd() < blk) {
          raw *= 1 - blockCut;
          blockFrac = blockCut;
          blocked = true;
        }
      }
      if (dodged) {
        h.dodges++;
        gainRes(h, resOn(h, "esquiva"));
        // O Chi da esquiva tem limite por segundo (`everyMs`).
        if (h.input.resource) gainRes(h, resGated(h, "esquiva"));
        // Passo Leve e Mil Palmas.
        if (tl?.dodgeCrit) h.nextCrit = true;
        const dc = tl?.dodgeCombo;
        if (dc && ++h.dodgeCount >= dc.every) {
          h.dodgeCount = 0;
          h.comboReady = true;
        }
        // Sangue por Sangue: a esquiva cura.
        if (tl?.dodgeHeal) {
          const was = source;
          source = "sangue-por-sangue";
          heal(h, tl.dodgeHeal * maxHp(h), null, true);
          source = was;
        }
        guardHeal(h);
        // Mil Cortes: a esquiva adianta a recarga da skill.
        if (tl?.dodgeCooldown) {
          const until = h.cds.get(tl.dodgeCooldown.skill);
          if (until !== undefined && until > t)
            h.cds.set(tl.dodgeCooldown.skill, until - tl.dodgeCooldown.seconds);
        }
      }
      if (blocked) {
        h.blocks++;
        gainRes(h, resOn(h, "bloqueio"));
        guardHeal(h);
      }
      if (dodged)
        for (const { s, hook } of equippedHooks(h, "esquiva"))
          if (hook.on === "esquiva" && proc(h, `${s.id}:esquiva`, hook.chance))
            for (const eff of hook.effects)
              // Redemoinho de Golpes: o contra-ataque acerta todos os inimigos.
              for (const x of hook.all ? aliveEnemies() : [e])
                applyEffect(h, s, eff, x, undefined, { landed: true });
      if (blocked) {
        // Escudo de Todos: o bloqueio dá um escudo pequeno ao aliado com menos vida.
        const bs = tl?.blockShield;
        if (bs) {
          let other: Hero | null = null;
          for (const q of heroes)
            if (q !== h && q.alive && (!other || ratio(q) < ratio(other)))
              other = q;
          const amount = bs.pct * maxHp(h) * (1 + (h.input.shieldBonus ?? 0));
          if (other && !(other.shield >= amount && other.shieldUntil > t)) {
            other.shield = amount;
            other.shieldUntil = t + bs.seconds * (1 + (tl?.shieldTime ?? 0));
            other.shieldSrc = "escudo-de-todos";
            other.shieldBy = h;
            other.shieldBreak = null;
            other.shieldGain = false;
            other.shieldHeavy = 1;
            other.shieldCost = 0;
            other.shieldDur = 0;
          }
        }
        for (const s of h.input.skills) h.blockedSince.add(s.id);
        for (const { s, hook } of equippedHooks(h, "bloqueio"))
          if (
            hook.on === "bloqueio" &&
            proc(h, `${s.id}:bloqueio`, hook.chance)
          )
            h.cds.delete(s.id);
        // O revide da espada: quem bloqueou devolve uma fração do golpe básico em quem bateu.
        if (parry && e.alive) {
          const was = source;
          source = "auto";
          const y = heroHit(h, e, parry.riposte, "fisico", {
            critFlat: buffOf(h, "critico"),
            critMult: buffOf(h, "multCritico") + ch.critMultBonus,
            sure: true,
          });
          h.autoDamage += deal(h, e, y.value, { crit: y.crit ?? false });
          source = was;
        }
        // Contra-Golpe: enquanto a janela dura, o bloqueio devolve um golpe de skill.
        for (const w of h.windows) {
          if (w.until <= t || w.hook.on !== "contraGolpe") continue;
          const hk = w.hook;
          const foes = hk.area
            ? aliveEnemies()
            : hk.all
              ? enemies.filter((x) => x.alive && x.target === h)
              : e.alive
                ? [e]
                : [];
          const was = source;
          source = w.src ?? "contra-golpe";
          for (const x of foes) {
            const y = heroHit(h, x, hk.coef, hk.element ?? "fisico", {
              critFlat: buffOf(h, "critico"),
              critMult: buffOf(h, "multCritico") + ch.critMultBonus,
              sure: true,
              skill: true,
            });
            deal(h, x, y.value, { crit: y.crit ?? false });
            if (hk.stunMs) stun(h, x, hk.stunMs, source);
            if (hk.impact) addImpact(h, x, hk.impact);
          }
          source = was;
          if (hk.resource) gainRes(h, hk.resource);
        }
      }
      if (!expected && dodged) {
        emit({ k: "golpe", a: FOE_BASE + e.i, b: who(h), v: 0, bl: "erro" });
        return;
      }
      if (blocked) blockedNow = true;
    }
    // Armadura de Gelo: o golpe básico físico que acerta deixa quem bateu no estado, e lento.
    const ss = tl?.struckState;
    if (
      ss &&
      !magic &&
      !o.dot &&
      !o.devoted &&
      !o.certeiro &&
      foeSource === "golpe" &&
      e.alive
    )
      chill(
        h,
        e,
        ss.state,
        ss.seconds,
        isBoss(e) && !tl?.slowBoss ? ss.bossSlow : ss.slow,
        "armadura-de-gelo",
      );
    const red = magic
      ? B.magicReduction(ch.mdef, m)
      : B.heroPhysicalReduction(ch.def, m);
    let d =
      raw *
      B.capTakenMultiplier(
        (1 - red) * takenMult(h, e, magic, o.certeiro ?? false),
      ) *
      (1 - B.levelDiffMod(ch.level - m));
    // Laço de Luz: quem está sob a Devoção deste herói cura parte do que o bloqueio dele tirou.
    if (bondHeals && blockFrac > 0 && blockFrac < 1) {
      const saved = (d * blockFrac) / (1 - blockFrac);
      for (const q of heroes) {
        const b = q.devotion;
        if (q === h || !q.alive || !b || b.by !== h || b.until <= t || !b.heal)
          continue;
        const was = source;
        source = b.src;
        heal(q, saved * b.heal, h, true);
        source = was;
      }
    }
    if (!o.dot)
      for (const w of h.windows)
        if (w.until > t && w.hook.on === "reflete" && e.alive)
          deal(h, e, d * w.hook.pct);
    // Casca de Espinhos: quem bate no protegido leva o retorno, no máximo uma vez por segundo.
    const th = h.thorns;
    const thorny = th !== null && !o.dot && th.until > t && th.by.alive;
    if (th && thorny && e.alive && th.nextAt <= t + 1e-9) {
      th.nextAt = t + 1;
      thornsBack(h, th, e, d);
    }
    // A mana paga parte do golpe: o Escudo de Mana (skill, sem piso) ou o Véu de Mana (traço do
    // mago, D76, só com a mana acima do piso). Com os dois vale o maior, não a soma.
    const veil = h.input.manaGuard;
    // Os nós mexem na fração do Véu, para cima e para baixo; ela não desce de zero.
    const veilPct = veil ? Math.max(0, veil.pct + (tl?.veil ?? 0)) : 0;
    const shieldPct =
      h.manaShield && h.manaShield.until > t ? h.manaShield.pct : 0;
    if (h.manaShield && shieldPct > 0 && shieldPct >= veilPct) {
      const take = Math.min(d * shieldPct, h.mp);
      h.mp -= take;
      h.manaShield.spent += take;
      d -= take;
    } else if (veil && veilPct > 0) {
      const take = Math.min(
        d * veilPct,
        Math.max(0, h.mp - veil.floor * ch.mp),
      );
      h.mp -= take;
      d -= take;
    }
    // Escudo Prismático: parte do golpe no aliado com menos vida sai da mana de quem tem o escudo.
    if (manaLends && d > 0)
      for (const p of heroes) {
        const ms = p.manaShield;
        if (p === h || !p.alive || !ms || !ms.ally || ms.until <= t) continue;
        let low: Hero | null = null;
        for (const q of heroes)
          if (q !== p && q.alive && (!low || ratio(q) < ratio(low))) low = q;
        if (low !== h) continue;
        const take = Math.min(d * ms.ally, p.mp);
        p.mp -= take;
        ms.spent += take;
        d -= take;
      }
    if (h.shield > 0 && h.shieldUntil > t) {
      // Escudo Antecipado: contra o golpe certeiro, cada ponto do escudo segura mais.
      const k = o.certeiro && h.shieldHeavy > 1 ? h.shieldHeavy : 1;
      const a = Math.min(h.shield * k, d);
      h.shield -= a / k;
      if (k > 1 && h.shield < 1e-9) h.shield = 0;
      d -= a;
      if (a > 0) {
        if (h.shieldBy) h.shieldBy.absorbed += a;
        mark({
          k: "absorve",
          a: FOE_BASE + e.i,
          b: who(h),
          v: Math.round(a * 10) / 10,
          ...(h.shieldSrc ? { s: h.shieldSrc } : {}),
        });
      }
      // Recurso de classe: o escudo de skill gasto inteiro absorvendo dá o ganho a quem o pôs.
      if (a > 0 && h.shield <= 0 && h.shieldGain) {
        h.shieldGain = false;
        if (h.shieldBy) gainRes(h.shieldBy, resOn(h.shieldBy, "escudo"));
      }
      if (h.shieldBreak) {
        h.shieldBreak.absorbed += a;
        if (h.shield <= 0) breakShield(h, e);
      }
    }
    // Dano Adiado (Monge): parte do golpe que sobrou não entra na hora, vira dívida. A cobrança
    // recomeça do golpe: a dívida inteira é paga no prazo, a contar de agora.
    const sg = tl?.stagger;
    if (sg && !tl.noStagger && !o.dot && d > 0) {
      let pct = sg.pct + (staggerBuffs ? buffOf(h, "adiamento") : 0);
      const big = tl.staggerBig;
      if (big && d > big.above * maxHp(h)) pct += big.extra;
      const put = d * Math.min(1, Math.max(0, pct));
      if (put > 0) {
        d -= put;
        h.debt += put;
        h.debtIn += put;
        h.debtBy = e.i;
        const calm = h.serenity;
        const slow = calm && calm.slowUntil > t ? calm.paySeconds : 0;
        h.debtRate = h.debt / Math.max(1, sg.seconds, slow);
      }
    }
    // Muralha de Guerra: uma vez por luta, o golpe certeiro que mataria é bloqueado inteiro e o
    // grupo recebe a proteção.
    if (tl?.lastWall && o.certeiro && !h.lastWallUsed && d >= h.hp) {
      h.lastWallUsed = true;
      h.blocks++;
      blockedNow = true;
      d = 0;
      partyBuffs.set("muralha-de-guerra", {
        stat: "reducao",
        value: tl.lastWall.value,
        until: t + tl.lastWall.seconds,
        src: "muralha-de-guerra",
        by: who(h),
      });
    }
    // Intervenção Divina: uma vez por corrida, o golpe que mataria o aliado vai inteiro para quem
    // tem o nó, com as defesas dele, e o aliado fica imune a golpes por alguns segundos.
    if (interveners.length > 0 && !o.devoted && !o.dot && d >= h.hp) {
      const p = interveners.find((q) => q !== h && q.alive && !q.intervened);
      if (p) {
        p.intervened = true;
        h.immuneUntil = t + p.input.talents!.intervention!.seconds;
        const was = foeSource;
        foeSource = "intervencao";
        hurt(p, e, rawOwn, { ...o, devoted: true });
        foeSource = was;
        return;
      }
    }
    add(
      FOE_BASE + e.i,
      who(h),
      foeSource,
      Math.max(0, d),
      false,
      blockedNow,
      o.dot ? { dot: o.dot } : {},
    );
    const lost = Math.max(0, Math.min(d, h.hp));
    h.taken += lost;
    h.hp -= d;
    // Frenesi: a vida não desce de 1 por golpe. Vale o Frenesi que já estava aberto: o recurso que
    // o próprio golpe dá entra depois, senão o golpe que mata enchia a barra, abria o Frenesi e se
    // anulava (quanto maior o golpe, mais certo), e o herói não morria de golpe grande nunca.
    if (h.frenzyUntil > t && h.hp < 1) h.hp = 1;
    // Recurso de classe: apanhar enche (por 1% da vida máxima perdida), para quem ficou de pé.
    if (lost > 0 && h.hp > 0)
      gainRes(h, resOn(h, "sofrido") * (lost / maxHp(h)) * 100);
    if (h.hp <= 0 && h.alive) {
      if (h.ward && wardSaves(h)) return;
      if (partyWard && groupWard(h)) return;
      if (!h.cheatedDeath && tryCheatDeath(h)) return;
      if (!h.cheatedDeath && tl?.rebirth) {
        rebirth(h, tl.rebirth);
        return;
      }
      die(h, o.dot ? "mecanica" : "golpe");
      return;
    }
    if (lost > 0) {
      afterBlow(h, lost, th && thorny ? th : null, !!o.dot);
      tryAutoCast(h);
    }
  };

  /** Anjo da Guarda: o golpe fatal dentro do prazo deixa o herói com parte da vida e gasta a marca. */
  const wardSaves = (h: Hero): boolean => {
    const w = h.ward;
    h.ward = null;
    if (!w || w.until <= t) return false;
    const was = source;
    source = w.src;
    h.hp = 0;
    heal(h, w.hpPct * maxHp(h), w.by.alive && w.by !== h ? w.by : null);
    source = was;
    // A cura recebida pode estar cortada: quem foi salvo fica com pelo menos 1 de vida.
    if (h.hp < 1) h.hp = 1;
    blessBack(w.by, h, w, w.src);
    return true;
  };

  /** Elixir da Vida: a marca do grupo salva o primeiro herói que levaria o golpe fatal. */
  const groupWard = (h: Hero): boolean => {
    const w = partyWard;
    partyWard = null;
    if (!w || w.until <= t) return false;
    h.ward = w;
    return wardSaves(h);
  };

  /**
   * Fênix: uma vez por corrida, o golpe que mataria vira uma explosão em todos os inimigos e o
   * herói fica de pé com parte da vida e da mana.
   */
  const rebirth = (h: Hero, rb: NonNullable<Talents["rebirth"]>): void => {
    h.cheatedDeath = true;
    h.hp = Math.max(1, rb.hpPct * maxHp(h));
    h.mp = Math.max(h.mp, rb.mpPct * h.ch.mp);
    const was = source;
    source = "fenix";
    for (const x of aliveEnemies()) {
      const y = heroHit(h, x, rb.coef * pmOf(h), "magico", {
        canCrit: false,
        sure: true,
        skill: true,
      });
      deal(h, x, y.value);
    }
    source = was;
  };

  /**
   * Um escudo que não vem de uma skill de escudo (nó de trilha, o que uma cura deixa): não
   * substitui um escudo maior que ainda vale e, sem `gain`, não conta para o recurso de quem o pôs.
   */
  const lendShield = (
    q: Hero,
    by: Hero,
    amount: number,
    seconds: number,
    src: string,
    gain = false,
  ): boolean => {
    if (!q.alive || amount <= 0) return false;
    if (q.shield >= amount && q.shieldUntil > t) return false;
    q.shield = amount;
    q.shieldUntil = t + seconds;
    q.shieldSrc = src;
    q.shieldBy = by;
    q.shieldBreak = null;
    q.shieldGain = gain;
    q.shieldHeavy = 1;
    q.shieldFull = amount;
    q.shieldDur = seconds;
    q.shieldCost = 0;
    return true;
  };
  /** O valor de um escudo de `coef` × MATQ posto por `by`, e quanto os escudos dele duram a mais. */
  const shieldOf = (by: Hero, coef: number): number =>
    coef * healPower(by) * powerOf(by) * (1 + (by.input.shieldBonus ?? 0));
  const shieldTimeOf = (by: Hero): number =>
    1 + (by.input.talents?.shieldTime ?? 0);

  /** O que o reviver e o Anjo da Guarda dão a mais a quem volta: o escudo e as recargas zeradas. */
  const blessBack = (
    by: Hero,
    q: Hero,
    o: { shieldPct?: number; shieldMs?: number; reset?: boolean },
    src: string,
  ) => {
    if (o.shieldPct)
      lendShield(
        q,
        by,
        o.shieldPct * maxHp(q) * (1 + (by.input.shieldBonus ?? 0)),
        ((o.shieldMs ?? BACK_SHIELD_MS) / 1000) * shieldTimeOf(by),
        src,
      );
    if (o.reset) {
      q.cds.clear();
      q.charges.clear();
      q.gcd = 0;
    }
  };

  /** As skills que disparam sozinhas com a vida baixa (Última Linha): sem custo e fora da vez. */
  const tryAutoCast = (h: Hero) => {
    for (const s of h.input.skills) {
      const ac = s.autoCast;
      if (!ac || !h.alive) continue;
      if (ratio(h) >= ac.hpBelow || (h.autoCds.get(s.id) ?? 0) > t) continue;
      h.autoCds.set(s.id, t + ac.cooldownMs / 1000);
      h.casts[s.id] = (h.casts[s.id] ?? 0) + 1;
      emit({ k: "lanca", a: who(h), s: s.id });
      resolve(h, s, undefined);
    }
  };

  /**
   * As skills que nascem armadas (`opener.auto`): no começo da sala saem sozinhas, sem custo de
   * mana e fora da vez. A recarga (e as cargas) que vinha da sala anterior não conta: começa dali.
   */
  const fireOpeners = (h: Hero) => {
    for (const s of h.input.skills) {
      if (!s.opener?.auto || !h.alive || !focus(h)) continue;
      h.cds.delete(s.id);
      h.charges.delete(s.id);
      const gcd = h.gcd;
      doCast(h, s, undefined, 0);
      h.gcd = gcd;
    }
  };

  const breakShield = (h: Hero, attacker: Enemy) => {
    const sb = h.shieldBreak;
    h.shieldBreak = null;
    if (!sb || !sb.caster.alive) return;
    if (sb.resource > 0) gainRes(sb.caster, sb.resource);
    const amount = sb.absorbed * sb.pct;
    if (amount <= 0) return;
    const targets =
      sb.targets === "area" ? aliveEnemies() : attacker.alive ? [attacker] : [];
    for (const x of targets) {
      const red = 1 - enemyReduction(x, sb.caster.ch.level, true, 0);
      deal(sb.caster, x, amount * red);
    }
  };

  /** Recusa da Morte (5/5): uma vez por luta, golpe fatal com a skill pronta → 1 HP e a skill sai. */
  const tryCheatDeath = (h: Hero): boolean => {
    for (const { s } of equippedHooks(h, "recusaMorte")) {
      if ((h.cds.get(s.id) ?? 0) > t) continue;
      const cost = s.manaPct * h.ch.manaBase * intCut(h);
      if (cost > h.mp) continue;
      h.cheatedDeath = true;
      h.hp = 1;
      doCast(h, s, undefined, cost);
      return true;
    }
    return false;
  };

  // -------------------------------------------------------------- IA

  const lowest = (below: number): Hero | null => {
    let best: Hero | null = null;
    for (const q of heroes) {
      if (!q.alive) continue;
      const r = ratio(q);
      if (r >= below) continue;
      if (!best || r < ratio(best)) best = q;
    }
    return best;
  };

  const fallen = (): Hero | null =>
    heroes.find((q) => !q.alive && !q.revived) ?? null;

  /** HP que o HoT já posto no aliado ainda vai curar. */
  const pendingHot = (q: Hero): number => {
    let out = 0;
    for (const x of q.hots)
      if (x.until > t)
        out +=
          (x.perSec + x.pctMaxHpPerSec * maxHp(q)) *
          (x.until - Math.max(t, x.from ?? 0));
    return out;
  };

  /** Quanto a skill cura neste aliado (direta + HoT inteiro), com os bônus de quem conjura e de quem recebe. */
  const expectedHeal = (h: Hero, s: SkillDef, q: Hero): number => {
    const hb = healMult(h);
    const power = powerOf(h);
    const pm = pmOf(h);
    const chan = channelMult(h, s);
    // Predador (o preço nas curas dele) e a duração das curas contínuas.
    const tl = h.input.talents;
    const cut = tl?.predator ? 1 - tl.predator.healCut : 1;
    const hotTime = 1 + (tl?.hotTime ?? 0);
    const received =
      1 +
      sum(active(partyBuffs, "curaRecebida")) +
      sum(active(q.buffs, "curaRecebida"));
    let out = 0;
    for (const eff of s.effects) {
      if (eff.type === "cura" && eff.target !== "proprio") {
        const bonus = eff.noBonus ? 1 : hb;
        let amount =
          (eff.coefMatk ?? 0) * healPower(h) * power * pm * bonus +
          (eff.pctMaxHp ?? 0) * maxHp(q) * bonus;
        if (eff.pctCasterMaxHp) amount += eff.pctCasterMaxHp * maxHp(h) * bonus;
        // Na skill de gasto variável esta é a cura de um ponto: ela gasta só os que rendem.
        amount *= (1 + skillBonus(h, s, null, q)) * chan;
        out += amount * received * cut;
      } else if (eff.type === "hot") {
        const per =
          (eff.coefMatkPerSec ?? 0) *
            healPower(h) *
            power *
            pm *
            (hb + (h.input.hotBonus ?? 0)) +
          (eff.pctMaxHpPerSec ?? 0) * maxHp(q) * hb;
        out += per * chan * (eff.durationMs / 1000) * received * cut * hotTime;
      } else if (eff.type === "pocao") {
        // A poção tem valor fixo: num herói de pouca vida ela conta só até a vida máxima dele, senão a
        // cura inteligente a acharia desperdício e ele ficaria sem.
        out += Math.min(
          maxHp(q),
          h.input.potions.hp *
            eff.mult *
            (1 + (tl?.potionThrow ?? 0)) *
            (q.ch.potionMult ?? 1) *
            received,
        );
      }
    }
    return out;
  };

  /**
   * A cura de gasto variável num aliado gasta só os pontos que rendem nele: o que falta de vida em
   * pontos de cura, arredondado, pelo menos 1 e no máximo o que o herói pode gastar.
   */
  const healPoints = (h: Hero, s: SkillDef, q: Hero): number => {
    const have = spendOf(h, s);
    const unit = expectedHeal(h, s, q);
    if (unit <= 0) return have;
    const need = Math.max(0, maxHp(q) - q.hp);
    return Math.max(1, Math.min(have, Math.round(need / unit)));
  };

  /**
   * Cura inteligente (D25): sai quando a cura rende (pelo menos `healMinUseful` dela entra) e vai para
   * quem aproveita mais; com tanque precisando, o tanque. Na de grupo, a conta é sobre o grupo inteiro.
   */
  /**
   * Abaixo de que fração do HP o aliado passa à frente do tanque (D26): sem poção, a linha cheia; com
   * poção, a linha de quem tem poção (0 = nunca, o tanque continua primeiro).
   */
  const emergencyLine = (q: Hero): number => {
    const gate = cfg.skills.healEmergencyPotionGate;
    // Só a poção de vida conta: quem carrega só poção de mana está sem poção para este fim. Com o
    // estoque único (calibragem, relatório), `hpPots` é nulo e vale o total, como sempre foi.
    const hasHpPotion = q.hpPots === null ? q.pots > 0 : q.hpPots > 0;
    const noPotion =
      gate === "nenhum" || !hasHpPotion || (gate === "agora" && q.potCd > 0);
    return noPotion
      ? cfg.skills.healEmergencyBelow
      : cfg.skills.healEmergencyWithPotionBelow;
  };

  /**
   * Fase 4, um golpe grande de cada vez: quanto falta para o golpe `self` de `e` cair, empurrado
   * para depois de qualquer outro golpe grande que já esteja em preparo (o Pulso, o Talho ou a
   * Investida que já avisou, a Marca que já escolheu o alvo, a Conjuração em curso) mais a folga. Só vale no chefe
   * que tem Marca ou Conjuração; nos outros devolve o tempo como veio.
   */
  const spaced = (
    e: Enemy,
    self: "pulso" | "investida" | "marca" | "conjuracao",
    timer: number,
  ): number => {
    const ex = e.input.execution;
    const cj = e.input.conjure;
    if (!ex && !cj) return timer;
    const lull = cfg.bossMechanics.lullSeconds;
    let out = timer;
    for (let pass = 0; pass < 2; pass++) {
      if (
        self !== "pulso" &&
        e.input.pulse &&
        e.pulseTimer <= cfg.monsters.warningSeconds &&
        Math.abs(out - e.pulseTimer) < lull
      )
        out = e.pulseTimer + lull;
      if (
        self !== "investida" &&
        e.input.charge &&
        e.chargeTimer <= cfg.monsters.warningSeconds &&
        Math.abs(out - e.chargeTimer) < lull
      )
        out = e.chargeTimer + lull;
      if (
        self !== "marca" &&
        ex &&
        e.execPicked &&
        Math.abs(out - e.execTimer) < lull
      )
        out = e.execTimer + lull;
      // Enquanto ele conjura nada mais cai: nem antes do fim do preparo, nem na folga depois.
      if (
        self !== "conjuracao" &&
        cj &&
        e.conjTimer <= cj.castSeconds &&
        out < e.conjTimer + lull
      )
        out = e.conjTimer + lull;
    }
    return out;
  };

  /** Fase 4: o golpe mirado em `q` que `e` anunciou (Investida, Marca) mais a Conjuração. */
  const aimedRaw = (e: Enemy, q: Hero): number => {
    const mult =
      (e.input.charge &&
      e.chargeTarget === q &&
      e.chargeTimer <= cfg.monsters.warningSeconds
        ? e.input.charge.mult
        : 0) +
      (e.input.execution &&
      e.execTarget === q &&
      e.execTimer <= e.input.execution.delaySeconds
        ? e.input.execution.mult
        : 0);
    const m = e.input.level;
    const hit =
      mult > 0
        ? e.input.autoRaw *
          mult *
          (e.inPhase && e.input.phase ? e.input.phase.damageMult : 1) *
          B.capTakenMultiplier(
            (1 - B.heroPhysicalReduction(q.ch.def, m)) *
              takenMult(q, e, false, false),
          ) *
          (1 - B.levelDiffMod(q.ch.level - m))
        : 0;
    return hit + conjureHit(e, q);
  };

  /**
   * Fase 4: o que a Conjuração que `e` prepara vai tirar de `q`, com as defesas dele (0 fora da
   * janela de preparo). É uma estimativa para a IA.
   */
  const conjureHit = (e: Enemy, q: Hero): number => {
    const cj = e.input.conjure;
    if (!cj || !e.alive || e.conjTimer > cj.castSeconds) return 0;
    const m = e.input.level;
    const magic = cj.magic ?? true;
    const red = magic
      ? B.magicReduction(q.ch.mdef, m)
      : B.heroPhysicalReduction(q.ch.def, m);
    return (
      cj.raw *
      (e.inPhase && e.input.phase ? e.input.phase.damageMult : 1) *
      B.capTakenMultiplier((1 - red) * takenMult(q, e, magic, false)) *
      (1 - B.levelDiffMod(q.ch.level - m))
    );
  };

  /**
   * O golpe anunciado que vai cair em `q` (o Golpe Pesado em quem o chefe mira, o Pulso ou o Talho
   * em todos), já com as defesas dele e descontado o escudo que ele tem. É uma estimativa para a IA.
   */
  const announced = (q: Hero): number => {
    const w = cfg.monsters.warningSeconds;
    let out = 0;
    for (const e of enemies) {
      if (!e.alive) continue;
      const m = e.input.level;
      const lvl = 1 - B.levelDiffMod(q.ch.level - m);
      const dmg = e.inPhase && e.input.phase ? e.input.phase.damageMult : 1;
      if (e.input.buster && e.busterTimer <= w && e.target === q)
        out +=
          e.input.autoRaw *
          e.input.buster.mult *
          dmg *
          B.capTakenMultiplier(
            (1 - B.heroPhysicalReduction(q.ch.def, m)) *
              takenMult(q, e, false, true),
          ) *
          lvl;
      if (e.input.pulse && e.pulseTimer <= w) {
        const magic = e.input.pulse.magic ?? true;
        const red = magic
          ? B.magicReduction(q.ch.mdef, m)
          : B.heroPhysicalReduction(q.ch.def, m);
        out +=
          e.input.pulse.raw *
          dmg *
          B.capTakenMultiplier((1 - red) * takenMult(q, e, magic, false)) *
          lvl;
      }
      // Fase 4: o golpe mirado (Investida e Marca de Execução) e a Conjuração.
      out += aimedRaw(e, q);
    }
    if (out <= 0) return 0;
    return Math.max(
      0,
      out - (q.shield > 0 && q.shieldUntil > t ? q.shield : 0),
    );
  };

  /**
   * Fase 4: só a parte nova do anunciado — o golpe mirado em `q` (Investida, Marca de Execução) e
   * a Conjuração —, descontado o escudo dele. É com ela que a cura se adianta ao aviso.
   */
  const aimedHit = (q: Hero): number => {
    let out = 0;
    for (const e of enemies) if (e.alive) out += aimedRaw(e, q);
    if (out <= 0) return 0;
    return Math.max(
      0,
      out - (q.shield > 0 && q.shieldUntil > t ? q.shield : 0),
    );
  };

  /**
   * Fase 4 (os avisos de verdade): a vida do aliado como a cura a enxerga — a de agora menos o golpe
   * mirado ou a Conjuração que o chefe já anunciou para ele. Sem aviso é a vida de agora.
   */
  const dire = (q: Hero): number => ratio(q) - aimedHit(q) / maxHp(q);

  /**
   * D135: o Golpe Pesado que cai em `q` nos próximos `within` segundos, com as defesas dele e
   * descontado o escudo que ele tem. O Golpe Pesado tem hora certa, então a cura conta com ele
   * antes do aviso. É uma estimativa para a IA.
   */
  const busterHit = (q: Hero, within: number): number => {
    if (within <= 0) return 0;
    let out = 0;
    for (const e of enemies) {
      if (!e.alive || !e.input.buster || e.target !== q) continue;
      if (e.busterTimer > within) continue;
      const m = e.input.level;
      out +=
        e.input.autoRaw *
        e.input.buster.mult *
        (e.inPhase && e.input.phase ? e.input.phase.damageMult : 1) *
        B.capTakenMultiplier(
          (1 - B.heroPhysicalReduction(q.ch.def, m)) *
            takenMult(q, e, false, true),
        ) *
        (1 - B.levelDiffMod(q.ch.level - m));
    }
    if (out <= 0) return 0;
    return Math.max(
      0,
      out - (q.shield > 0 && q.shieldUntil > t ? q.shield : 0),
    );
  };

  const healPlan = (
    h: Hero,
    s: SkillDef,
    /** D94: sem a vez do tanque (a regra "em quem mais precisa"). */
    anyone = false,
  ): { ok: boolean; ally?: Hero } => {
    const useful = cfg.skills.healMinUseful;
    // D135: `ahead` é o Golpe Pesado que a cura contínua ainda pega (0 nas outras curas).
    const need = (q: Hero, ahead = 0) =>
      Math.max(0, maxHp(q) - q.hp + ahead - pendingHot(q));
    const group = s.effects.some(
      (x) =>
        (x.type === "cura" || x.type === "hot" || x.type === "pocao") &&
        x.target === "grupo",
    );
    const alive = aliveHeroes();
    const potion = s.effects.some((x) => x.type === "pocao");
    if (group) {
      let full = 0;
      let lands = 0;
      for (const q of alive) {
        const amount = expectedHeal(h, s, q);
        full += amount;
        lands += Math.min(amount, need(q));
      }
      return { ok: full > 0 && lands >= useful * full };
    }
    const hot = s.effects.find(
      (x) => x.type === "hot" && x.target === "aliado",
    );
    const key =
      hot && hot.type === "hot"
        ? `${s.id}:hot:${hot.coefMatkPerSec ?? 0}:${hot.pctMaxHpPerSec ?? 0}`
        : null;
    const cap = hot && hot.type === "hot" ? hotCap(h, hot) : Infinity;
    // D135: a cura contínua conta com o Golpe Pesado que cai enquanto ela dura.
    const hotSeconds =
      hot && hot.type === "hot" && cfg.skills.healHotBracesBuster
        ? (hot.durationMs / 1000) * (1 + (h.input.talents?.hotTime ?? 0))
        : 0;
    let best: { q: Hero; lands: number } | null = null;
    let bestTank: { q: Hero; lands: number } | null = null;
    let emergency: Hero | null = null;
    // Triagem: entre os que a cura aproveita, quem fica com menos vida depois do golpe anunciado.
    const triage = h.input.talents?.triage !== undefined;
    let doomed: { q: Hero; left: number } | null = null;
    const better = (
      a: { q: Hero; lands: number } | null,
      q: Hero,
      lands: number,
    ) => !a || lands > a.lands || (lands === a.lands && ratio(q) < ratio(a.q));
    for (const q of alive) {
      if (
        key &&
        q.hots.filter((x) => x.key === key && x.src === h && x.until > t)
          .length >= cap
      )
        continue;
      // A poção arremessada é para os outros: ele mesmo bebe do próprio estoque (D110).
      if (potion && q === h) continue;
      const amount = expectedHeal(h, s, q);
      if (amount <= 0) continue;
      const lands = Math.min(amount, need(q, busterHit(q, hotSeconds)));
      // A poção arremessada não espera render em quem está na linha de emergência.
      const urgent =
        potion && q.input.role !== "tanque" && dire(q) < emergencyLine(q);
      // D136: nenhuma cura espera render em quem o golpe que o chefe já anunciou (Investida, Marca
      // de Execução, Conjuração) deixaria quase sem vida, desde que ela ainda cure alguma coisa.
      const doomedSoon =
        cfg.skills.healDoomedNoWait &&
        lands > 0 &&
        aimedHit(q) > 0 &&
        dire(q) <= cfg.skills.healDoomedBelow;
      if (lands < useful * amount && !urgent && !doomedSoon) continue;
      if (triage) {
        const hit = announced(q);
        const left = (q.hp - hit) / maxHp(q);
        if (hit > 0 && (!doomed || left < doomed.left)) doomed = { q, left };
      }
      if (better(best, q, lands)) best = { q, lands };
      if (q.input.role === "tanque") {
        if (better(bestTank, q, lands)) bestTank = { q, lands };
      } else if (
        dire(q) < emergencyLine(q) &&
        (!emergency || dire(q) < dire(emergency))
      )
        emergency = q;
    }
    if (doomed) return { ok: true, ally: doomed.q };
    // D135: perto do Golpe Pesado, o tanque que ele deixaria quase sem vida não espera a emergência
    // (só com a vez do tanque: a regra "em quem mais precisa" segue sem ela).
    const guarded = (q: Hero, other: Hero): boolean => {
      if (anyone || !cfg.skills.healTankFirst) return false;
      const hit = busterHit(q, cfg.skills.healBusterGuardSeconds);
      return (
        hit > 0 &&
        ratio(q) - hit / maxHp(q) <=
          Math.min(dire(other), cfg.skills.healBusterGuardBelow)
      );
    };
    if (
      emergency &&
      !(
        bestTank &&
        (ratio(bestTank.q) <= dire(emergency) || guarded(bestTank.q, emergency))
      )
    )
      return { ok: true, ally: emergency };
    if (potion && (s.charges ?? 1) > 1 && alive.length > 1) {
      const busy = (h.charges.get(s.id) ?? []).filter((u) => u > t).length;
      if (s.charges! - busy <= 1) {
        // A última carga: a emergência de quem não é tanque; senão, o tanque em perigo.
        if (emergency) return { ok: true, ally: emergency };
        return bestTank && ratio(bestTank.q) < RESERVE_TANK_BELOW
          ? { ok: true, ally: bestTank.q }
          : { ok: false };
      }
    }
    const pick =
      (cfg.skills.healTankFirst && !anyone ? bestTank : null) ?? best;
    return pick ? { ok: true, ally: pick.q } : { ok: false };
  };

  const conditionHolds = (
    h: Hero,
    c: Condition,
    s: SkillDef,
  ): { ok: boolean; ally?: Hero } => {
    switch (c.kind) {
      case "precisaCura":
        return healPlan(h, s, c.anyone === true);
      case "sempre":
        return { ok: true };
      case "soEmChefe":
        return { ok: enemies.some((e) => e.alive && isBoss(e)) };
      case "inimigos":
        return { ok: aliveEnemies().length >= c.min };
      case "aliadoAbaixo": {
        // A poção arremessada é para os outros: ele mesmo bebe do próprio estoque.
        if (s.effects.some((x) => x.type === "pocao")) {
          let best: Hero | null = null;
          for (const q of heroes) {
            if (!q.alive || q === h || ratio(q) >= c.pct) continue;
            if (!best || ratio(q) < ratio(best)) best = q;
          }
          return best ? { ok: true, ally: best } : { ok: false };
        }
        const ally = lowest(c.pct);
        return ally ? { ok: true, ally } : { ok: false };
      }
      case "aliadosAbaixo":
        return {
          ok: heroes.filter((q) => q.alive && ratio(q) < c.pct).length >= c.min,
        };
      case "aliadoComMpAbaixo": {
        // A Transmutação dá a mana de quem lança: ele não conta como quem precisa.
        if (s.effects.some((x) => x.type === "transmutar"))
          return {
            ok: heroes.some(
              (q) => q.alive && q !== h && q.mp / q.ch.mp < c.pct,
            ),
          };
        return { ok: heroes.some((q) => q.alive && q.mp / q.ch.mp < c.pct) };
      }
      case "aliadoAmaldicoado": {
        const cursed = (q: Hero) =>
          q.alive &&
          [...q.debuffs.values()].some(
            (d) => BOSS_DOTS.has(d.kind) && d.until > t,
          );
        // A purificação que procura o aflito leva a skill para ele: entre eles, o de menos vida.
        if (s.effects.some((x) => x.type === "purificar" && x.seek)) {
          let ally: Hero | null = null;
          for (const q of heroes)
            if (cursed(q) && (!ally || ratio(q) < ratio(ally))) ally = q;
          return ally ? { ok: true, ally } : { ok: false };
        }
        return { ok: heroes.some(cursed) };
      }
      case "aliadoCaido":
        return { ok: fallen() !== null };
      case "meuHpAbaixo":
        return { ok: ratio(h) < c.pct };
      case "sendoAlvo":
        return { ok: enemies.some((e) => e.alive && e.target === h) };
      case "chefePreparando":
        return {
          ok: enemies.some(
            (e) =>
              e.alive &&
              ((e.input.buster !== undefined &&
                e.busterTimer <= cfg.monsters.warningSeconds) ||
                (c.charge === true &&
                  e.input.charge !== undefined &&
                  e.chargeTimer <= cfg.monsters.warningSeconds) ||
                // Fase 4: a Marca de Execução, quando o marcado sou eu; a Conjuração, quando ela
                // pesa em mim (no tanque ela mal arranha: a defesa dele fica para o Golpe Pesado).
                conjureHit(e, h) >=
                  cfg.bossMechanics.conjureReactPct * maxHp(h) ||
                (e.input.execution !== undefined &&
                  e.execTarget === h &&
                  e.execTimer <= e.input.execution.delaySeconds)),
          ),
        };
      case "perdiAggro":
        return { ok: looseFoes(h).length > 0 };
      case "recurso":
        return {
          ok: h.input.resource !== undefined && h.res + 1e-9 >= c.min,
        };
      case "alvoAbaixo": {
        const e = focus(h);
        return { ok: e !== null && e.hp / e.input.hp < c.pct };
      }
      case "colher":
        return { ok: reapCount(h, s) >= c.min };
      case "chefeVulneravel": {
        const e = focus(h);
        return {
          ok:
            (e !== null && e.vulnerableUntil > t) ||
            (!c.strict &&
              !enemies.some((x) => x.alive && x.input.posture !== undefined)),
        };
      }
      case "aliadoAlvoAnunciado": {
        let ally: Hero | null = null;
        let worst = 0;
        for (const q of heroes) {
          if (q === h || !q.alive) continue;
          const hit = announced(q);
          if (hit > worst) {
            worst = hit;
            ally = q;
          }
        }
        return ally ? { ok: true, ally } : { ok: false };
      }
      case "invocados": {
        let n = 0;
        for (let k = roomEnemies; k < enemies.length; k++)
          if (enemies[k]!.alive) n++;
        return { ok: n >= (c.min ?? 1) };
      }
      case "alvoComDots": {
        const e = focus(h);
        if (!e) return { ok: false };
        let n = 0;
        for (const q of heroes)
          for (const d of q.dots)
            if (d.enemy === e.i && d.until - t >= d.dur / 2) n++;
        return { ok: n >= c.min };
      }
      case "divida": {
        const res = h.input.resource;
        const brimming =
          c.full !== undefined &&
          res !== undefined &&
          h.res + 1e-9 >= res.max &&
          h.debt > c.full * maxHp(h) &&
          !bossPreparing();
        return { ok: brimming || h.debt > c.pct * maxHp(h) };
      }
    }
  };

  /** Um chefe está com um golpe anunciado em preparo (a janela de aviso de qualquer mecânica). */
  const bossPreparing = (): boolean => {
    const w = cfg.monsters.warningSeconds;
    return enemies.some(
      (e) =>
        e.alive &&
        ((e.input.buster !== undefined && e.busterTimer <= w) ||
          (e.input.pulse !== undefined && e.pulseTimer <= w) ||
          (e.input.charge !== undefined && e.chargeTimer <= w) ||
          (e.input.execution !== undefined &&
            e.execPicked &&
            e.execTimer <= e.input.execution.delaySeconds) ||
          (e.input.conjure !== undefined &&
            e.conjTimer <= e.input.conjure.castSeconds)),
    );
  };
  /** O valor da assinatura de Ímpeto que vale para o herói agora (o grupo "impeto" dos buffs). */
  const impetoOf = (h: Hero): number => {
    const b = partyBuffs.get("impeto");
    return b && b.until > t && !(b.selfless && b.by === h.i) ? b.value : 0;
  };

  /**
   * Os monstros soltos para o tanque `h`: vivos e mirando um herói vivo que não é ele nem outro
   * tanque (o que está com outro tanque já está seguro; dois tanques não roubam um do outro).
   */
  const looseFoes = (h: Hero): Enemy[] =>
    enemies.filter(
      (e) =>
        e.alive &&
        e.target !== null &&
        e.target.alive &&
        e.target !== h &&
        e.target.input.role !== "tanque",
    );
  const tauntScope = (s: SkillDef): "alvo" | "sala" | null => {
    for (const eff of s.effects)
      if (eff.type === "provocar" && !eff.to) return eff.scope;
    return null;
  };
  /**
   * A provocação só sai quando algum monstro escapou do tanque (26/11/2026, pedido do dono: "o
   * guerreiro só provoca de novo quando não estiver com o aggro dos bichos"). Vale para a skill que
   * só provoca (o Grito de Guerra): a de sala espera 2 soltos, ou 1 sem provocação de alvo pronta.
   * O golpe que também é o dano do tanque (Golpe Provocador, Golpe Sagrado) segue na recarga e vai
   * no monstro solto quando houver (`tauntFoe`): segurado, o tanque sozinho nunca o soltava (o
   * paladino empacava no L40) e perdia dano em grupo. Sozinho não há a quem provocar: nada muda.
   */
  const tauntAllowed = (h: Hero, s: SkillDef): boolean => {
    const scope = tauntScope(s);
    if (!scope) return true;
    if (!heroes.some((q) => q !== h && q.alive)) return true;
    if (s.effects.some((e) => e.type === "dano")) return true;
    // A que também protege o tanque (o Grito dá −10% de dano recebido) sai como defesa quando ele
    // segura 2+ monstros e já perdeu 30% da vida: a provocação de quebra não encurta a que está no ar.
    if (
      s.effects.some((e) => e.type === "buff" && e.target === "proprio") &&
      ratio(h) < cfg.threat.tauntDefendBelow &&
      enemies.filter((e) => e.alive && e.target === h).length >= 2
    )
      return true;
    const loose = looseFoes(h).length;
    if (loose === 0) return false;
    if (scope === "alvo" || loose >= 2) return true;
    return !h.input.skills.some(
      (q) =>
        q !== s &&
        tauntScope(q) === "alvo" &&
        (h.cds.get(q.id) ?? 0) <= t &&
        q.manaPct * h.ch.manaBase * intCut(h) <= h.mp,
    );
  };
  /** O monstro da provocação de alvo: o solto que bate no aliado com menos vida. */
  const tauntFoe = (h: Hero, s: SkillDef): Enemy | null => {
    if (h.input.talents?.noTaunt || tauntScope(s) !== "alvo") return null;
    let best: Enemy | null = null;
    for (const e of looseFoes(h))
      if (!best || ratio(e.target!) < ratio(best.target!)) best = e;
    return best;
  };

  const anyCondition = (h: Hero, s: SkillDef): { ok: boolean; ally?: Hero } => {
    let ok = false;
    let ally: Hero | undefined;
    for (const c of conditions(s)) {
      const r = conditionHolds(h, c, s);
      if (r.ok) {
        ok = true;
        if (r.ally && !ally) ally = r.ally;
      }
    }
    return ally ? { ok, ally } : { ok };
  };

  /** D66: a Devoção só sai com aliado vivo (que não seja tanque) para proteger. */
  const devotionAllowed = (h: Hero, s: SkillDef): boolean =>
    !s.effects.some((x) => x.type === "devocao") ||
    heroes.some((q) => q !== h && q.alive && q.input.role !== "tanque");

  const burstHeld = (h: Hero, s: SkillDef): boolean => {
    if (h.input.role === "tanque") return false;
    // D94: a build que solta as explosões aceita tomar o monstro do tanque.
    if (h.input.burstFree) return false;
    if (skillTotalMultiplier(s) < cfg.threat.burstMultiplierFrom) return false;
    const e = focus();
    if (!e) return false;
    const tanks = heroes.filter((q) => q.alive && q.input.role === "tanque");
    if (tanks.length === 0) return false;
    const top = Math.max(...tanks.map((q) => q.threat[e.i]!));
    return h.threat[e.i]! > cfg.threat.burstGuard * top;
  };

  // -------------------------------------------------------------- efeitos

  interface Ctx {
    landed: boolean;
    /** Um efeito de dano da skill já rodou (o segundo não apaga o acerto do primeiro). */
    struck?: boolean;
    /** Dano causado pela skill nesta conjuração (para Luz Purificadora e Penitência). */
    dealt?: number;
    /** Multiplicador extra (2º meteoro). */
    scale?: number;
  }

  const skillBonus = (
    h: Hero,
    s: SkillDef,
    e: Enemy | null,
    healTarget?: Hero,
  ): number => {
    let b = h.dumpBonus + h.castBonus;
    // Calibre: as skills listadas ganham com a penetração do herói.
    const ps = h.input.talents?.penScale;
    if (ps && ps.skills.includes(s.id))
      b += ps.per * 100 * (h.ch.penetration + buffOf(h, "penetracao"));
    // Os nós por escola: + no dano das skills da escola.
    if (s.school) b += h.input.talents?.school?.[s.school] ?? 0;
    for (const hook of s.hooks ?? []) {
      if (hook.on !== "bonus") continue;
      switch (hook.when) {
        case "alvoAbaixo": {
          const p = hook.pct ?? 0;
          if (healTarget ? ratio(healTarget) < p : e && e.hp / e.input.hp < p)
            b += hook.value;
          break;
        }
        case "3+inimigos":
          if (aliveEnemies().length >= 3) b += hook.value;
          break;
        case "alvoAbaixo35":
          if (
            healTarget
              ? ratio(healTarget) < 0.35
              : e && e.hp / e.input.hp < 0.35
          )
            b += hook.value;
          break;
        case "alvoAcima70":
          if (e && e.hp / e.input.hp > 0.7) b += hook.value;
          break;
        case "familia":
          if (e?.input.family && hook.families?.includes(e.input.family))
            b += hook.value;
          break;
        case "aposBloqueio":
          if (h.blockedSince.has(s.id)) b += hook.value;
          break;
        case "estado":
          if (
            e &&
            ((hook.state && hasState(e, hook.state)) ||
              (hook.dots && hasDot(e, hook.dots)))
          )
            b += hook.value;
          break;
        case "vulneravel":
          if (e && e.vulnerableUntil > t) b += hook.value;
          break;
        case "repetido":
          b +=
            hook.value *
            Math.min(hook.max ?? Infinity, h.repeats.get(s.id) ?? 0);
          break;
      }
    }
    return b;
  };

  const damageTargets = (
    eff: Extract<Effect, { type: "dano" }>,
    e: Enemy | null,
  ): { x: Enemy; scale: number }[] => {
    const alive = aliveEnemies();
    const tg = eff.targets ?? "alvo";
    if (tg === "area") return alive.map((x) => ({ x, scale: 1 }));
    if (tg === "outros")
      return alive.filter((x) => x !== e).map((x) => ({ x, scale: 1 }));
    if (tg === "alvo" || tg === "primeiro" || tg === "aleatorios") {
      if (!e) return [];
      // Corrente: o golpe de alvo único salta para mais `jumps` inimigos, inteiro.
      if (tg === "alvo" && eff.jumps) {
        const at = Math.max(0, alive.indexOf(e));
        return [...alive.slice(at), ...alive.slice(0, at)]
          .slice(0, eff.jumps + 1)
          .map((x) => ({ x, scale: 1 }));
      }
      return [{ x: e, scale: 1 }];
    }
    if (tg.kind === "linha")
      return alive.slice(0, tg.max).map((x) => ({ x, scale: 1 }));
    // Cadeia: o alvo e mais `hops` saltos, perdendo `falloff` a cada salto.
    const start = e ? alive.indexOf(e) : 0;
    const order = [...alive.slice(start), ...alive.slice(0, start)];
    const list = order
      .slice(0, tg.hops + 1)
      .map((x, k) => ({ x, scale: Math.pow(1 - tg.falloff, k) }));
    // Sobretensão: sem inimigo para um salto, parte dele volta ao alvo principal.
    if (eff.back && list.length > 0)
      for (let k = list.length; k <= tg.hops; k++)
        list[0]!.scale += eff.back * Math.pow(1 - tg.falloff, k);
    return list;
  };

  const pickRandomEnemy = (): Enemy | null => {
    const alive = aliveEnemies();
    if (alive.length === 0) return null;
    if (expected) return alive[roundRobin++ % alive.length]!;
    return alive[Math.floor(rnd() * alive.length)]!;
  };

  const otherEnemy = (e: Enemy | null): Enemy | null => {
    const others = aliveEnemies().filter((x) => x !== e);
    if (others.length === 0) return null;
    return expected ? others[0]! : others[Math.floor(rnd() * others.length)]!;
  };

  /**
   * Potência aplicada na hora da luta, nos coeficientes de ATQ/MATQ (não nos % de HP), como no
   * gabarito. Skills compiladas (skills/compile.ts) já trazem a Potência e chegam com rank 1.
   */
  const pmOf = (h: Hero): number => B.potencyMult(h.input.potencyRank);

  const applyDamage = (
    h: Hero,
    s: SkillDef,
    eff: Extract<Effect, { type: "dano" }>,
    e: Enemy | null,
    ctx: Ctx,
  ) => {
    const hits = eff.hits ?? 1;
    const pm = pmOf(h);
    const vs = h.vsBuffs.length > 0;
    const critMult =
      buffOf(h, "multCritico") + h.ch.critMultBonus + (eff.critMult ?? 0);
    const below = (s.hooks ?? []).find((x) => x.on === "criticoAbaixo");
    const critHook = (s.hooks ?? []).find((x) => x.on === "critico");
    const tl = h.input.talents;
    // Sangue Frio: a skill que gasta o recurso e saiu com ele alto tem mais crítico.
    const spendCrit =
      tl?.spendCrit && h.castRes + 1e-9 >= tl.spendCrit.min
        ? tl.spendCrit.value
        : 0;
    const area = areaMult(h, eff.targets);
    const physical = eff.parts.some((p) => p.element === "fisico");
    // A besta, Virote (D79): + no golpe físico da skill de um golpe só num alvo só.
    const single =
      hits === 1 &&
      (eff.targets === undefined ||
        eff.targets === "alvo" ||
        eff.targets === "primeiro");
    const bolt = single ? 1 + (h.input.weapon?.singleShot ?? 0) : 1;
    const channel = channelMult(h, s);
    // Mente Afiada: a magia da escola crita com parte da chance do herói.
    const sharp = h.input.talents?.schoolCrit;
    const magicCrit = sharp && s.school === sharp.school ? sharp.pct : 0;
    const shieldFlat = eff.shieldAtk
      ? eff.shieldAtk * (h.input.shieldDef ?? 0)
      : 0;
    // Dia do Juízo: a skill de gasto variável que saiu com o recurso cheio acerta todos.
    const wide = h.spendWide && s.resourceSpend !== undefined;
    const wideOthers = wide ? (h.input.talents?.fullSpend?.others ?? 1) : 1;
    let any = false;
    let enemiesHit = 0;
    for (const { x: target, scale: reach } of damageTargets(
      wide ? { ...eff, targets: "area" } : eff,
      e,
    )) {
      const scale = target === e ? reach : reach * wideOthers;
      let dealtHere = 0;
      // O gabarito soma "valor × golpes" de uma vez; com o último golpe diferente, golpe a golpe.
      // Primeiro Sangue: só o primeiro golpe no inimigo é crítico, então a conta vai golpe a golpe.
      const opening = tl?.firstBlood === true && !h.struck.has(target.i);
      const loops =
        !expected ||
        eff.lastHitCritFlat ||
        eff.targets === "aleatorios" ||
        opening
          ? hits
          : 1;
      for (let k = 0; k < loops; k++) {
        const x =
          eff.targets === "aleatorios" ? (pickRandomEnemy() ?? target) : target;
        let critFlat =
          (eff.critFlat ?? 0) + buffOf(h, "critico") + preyCrit(x) + spendCrit;
        if (k === hits - 1) critFlat += eff.lastHitCritFlat ?? 0;
        if (vs) critFlat += buffVs(h, "critico", x);
        if (eff.ambush && x.target !== h) critFlat = 1;
        const firstNow = tl?.firstBlood === true && !h.struck.has(x.i);
        const forceCrit =
          (below?.on === "criticoAbaixo" && x.hp / x.input.hp < below.pct) ||
          firstNow;
        let d = 0;
        let landed = false;
        let crit = false;
        /** A chance de este golpe ter sido crítico (no aleatório, 0 ou 1): o gancho de crítico lê. */
        let critP = 0;
        for (const p of eff.parts) {
          const n =
            p.element === "fisico"
              ? loops === 1
                ? hits
                : 1
              : loops === 1
                ? 1
                : k === 0
                  ? 1
                  : 0;
          if (n === 0) continue;
          const r = heroHit(h, x, p.coef * pm, p.element, {
            critFlat,
            critMult: vs ? critMult + buffVs(h, "multCritico", x) : critMult,
            pen: p.element === "sagrado" ? 0 : eff.penetration,
            forceCrit,
            skill: true,
            flat: p.element === "fisico" ? shieldFlat : 0,
            // O golpe é um só, mesmo com duas partes (física e mágica): o afixo soma na primeira.
            onHit: p === eff.parts[0],
            ...(magicCrit > 0 ? { magicCrit } : {}),
          });
          d += r.value * n * (p.element === "fisico" ? bolt : 1);
          landed ||= r.landed;
          crit ||= r.crit ?? false;
          if (critHook)
            critP = Math.max(
              critP,
              (r.pCrit ?? (r.crit ? 1 : 0)) * (r.pHit ?? 1),
            );
        }
        if (
          eff.vsFamilies &&
          x.input.family &&
          eff.vsFamilies.families.includes(x.input.family)
        )
          d *= eff.vsFamilies.mult;
        d *=
          (1 + skillBonus(h, s, x)) * scale * (ctx.scale ?? 1) * area * channel;
        // Gasto variável: o golpe vale por ponto gasto.
        if (s.resourceSpend) d *= h.spendPoints;
        any ||= landed;
        if (d <= 0 && !landed) {
          // Errou (Precisão × Fuga): só para a tela, sem sorteio (26/11/2026).
          emit({
            k: "magia",
            a: who(h),
            b: FOE_BASE + x.i,
            v: 0,
            s: s.id,
            bl: "erro",
          });
          continue;
        }
        const dealt = deal(h, x, d, { crit });
        dealtHere += dealt;
        if (s.threatMult)
          gainThreat(h, x, dealt * h.ch.threat * (s.threatMult - 1));
        if (landed) {
          if (firstNow) h.struck.add(x.i);
          onHit(h, s, x, loops === 1 ? hits : 1);
          // Tempestade de Aço: cada crítico da skill dá o recurso.
          if (critHook?.on === "critico")
            gainRes(h, critHook.resource * critP * (loops === 1 ? hits : 1));
          // No esperado, uma volta do laço vale os `hits` golpes de uma vez.
          if (physical) weaponStun(h, x, loops === 1 ? hits : 1);
        }
      }
      if (dealtHere > 0) enemiesHit++;
      ctx.dealt = (ctx.dealt ?? 0) + dealtHere;
    }
    // Com dois efeitos de dano na skill (o Tremor, nos outros inimigos), a skill acertou se algum
    // acertou: contra um alvo só, o segundo não acha ninguém e apagava o acerto do primeiro, e com
    // ele o impacto na Postura e o que mais dependesse do golpe.
    ctx.landed = ctx.struck ? ctx.landed || any : any;
    ctx.struck = true;
    for (const hook of s.hooks ?? []) {
      if (hook.on === "porInimigo") {
        heal(h, enemiesHit * hook.healPctMaxHp * maxHp(h) * healMult(h), null);
        if (hook.resource) gainRes(h, enemiesHit * hook.resource);
        if (hook.resourceHits)
          gainRes(h, enemiesHit * hook.resourceHits * resOn(h, "golpe"));
      }
    }
  };

  /** Ganchos de acerto: procs (Seta Dupla, Julgamento, Clarão, Espinheiro) e Fluxo. */
  const onHit = (h: Hero, s: SkillDef, x: Enemy, hits = 1) => {
    // Combustível: o acerto de uma skill da escola renova os DoTs do tipo que o herói tem no alvo.
    const fd = h.input.talents?.feedDots;
    if (fd && s.school === fd.school)
      for (const d of h.dots)
        if (d.enemy === x.i && d.kind === fd.kind && d.until > t)
          d.until = t + d.dur;
    for (const hook of s.hooks ?? []) {
      if (hook.on === "fluxo") {
        for (const [id, until] of h.cds)
          if (id !== s.id) h.cds.set(id, until - hook.seconds);
      } else if (hook.on === "acerto") {
        // No modo esperado uma volta do laço vale todos os golpes: o gancho por golpe roda um a um.
        const times = hook.perHit ? hits : 1;
        for (let n = 0; n < times; n++) {
          if (!proc(h, `${s.id}:acerto`, hook.chance)) continue;
          const target = hook.spread ? otherEnemy(x) : x;
          if (!target) continue;
          const sub: SkillDef = {
            ...s,
            hooks: (s.hooks ?? []).filter(
              (k) => k.on !== "acerto" && k.on !== "fluxo",
            ),
          };
          for (const eff of hook.effects)
            applyEffect(h, sub, eff, target, undefined, { landed: true });
        }
      }
    }
  };

  /** O herói vivo que mais causou dano na luta, fora quem pergunta; empate, o de papel de dano. */
  const topDamage = (h: Hero): Hero => {
    let best: Hero | null = null;
    for (const q of heroes) {
      if (q === h || !q.alive) continue;
      if (
        !best ||
        q.damage > best.damage ||
        (q.damage === best.damage &&
          q.input.role === "dps" &&
          best.input.role !== "dps")
      )
        best = q;
    }
    return best ?? h;
  };
  /**
   * Solvente Universal: a skill que sai solta nesta janela de Vulnerável (uma vez por janela, sem
   * gastar o recurso; a recarga corre normal).
   */
  const looseNow = (h: Hero, s: SkillDef): boolean => {
    if (s.vulnerable?.free !== true) return false;
    const window = focus(h)?.vulnerableUntil ?? 0;
    return window > t && h.looseAt !== window;
  };
  /** O herói tem uma poção de vida para arremessar (do estoque, ou a que o Destilar já pagou). */
  const canThrow = (h: Hero): boolean => {
    const ds = h.input.talents?.distill;
    if (ds && h.distilled + 1e-9 >= ds.every) return true;
    return h.hpPots === null ? h.pots > 0 : h.hpPots > 0;
  };
  /** Gasta 1 poção de vida do estoque do herói; o Destilar paga a próxima com o recurso gasto. */
  const spendHpPotion = (h: Hero): void => {
    const ds = h.input.talents?.distill;
    if (ds && h.distilled + 1e-9 >= ds.every) {
      h.distilled -= ds.every;
      return;
    }
    h.pots--;
    if (h.hpPots !== null) h.hpPots--;
    h.potionsUsed++;
    h.hpPotions++;
  };
  /** Reciclar: a poção que alguém bebeu devolve 1 do recurso a quem está com a janela aberta. */
  const recycle = (): void => {
    for (const p of heroes) if (p.alive && p.recycleUntil > t) gainRes(p, 1);
  };
  /**
   * A poção arremessada (Tônico): o valor da poção de vida de quem lança, com o que o alvo ganha
   * de poção, em quem a skill escolheu. Com `spend`, sai do estoque dele.
   */
  const throwPotion = (
    h: Hero,
    eff: Extract<Effect, { type: "pocao" }>,
    ally: Hero | undefined,
    spend: boolean,
  ): void => {
    if (spend) {
      if (!canThrow(h)) return;
      spendHpPotion(h);
    }
    const tl = h.input.talents;
    const base = h.input.potions.hp * eff.mult * (1 + (tl?.potionThrow ?? 0));
    const list =
      eff.target === "grupo" ? aliveHeroes() : healTargets("aliado", h, ally);
    for (const q of list) {
      if (!q.alive) continue;
      let amount = base * (q.ch.potionMult ?? 1);
      // Receita da Casa: em quem tem cura contínua ou escudo de outro herói, vale mais.
      if (
        tl?.potionSynergy &&
        (q.hots.some((x) => x.src !== h && x.until > t && started(x)) ||
          (q.shield > 0 &&
            q.shieldUntil > t &&
            q.shieldBy !== null &&
            q.shieldBy !== h))
      )
        amount *= 1 + tl.potionSynergy;
      if (tl?.potionLow && ratio(q) < tl.potionLow.below)
        amount *= 1 + tl.potionLow.value;
      heal(q, amount, h);
      if (eff.hot) {
        const seconds = eff.hot.durationMs / 1000;
        plantHot(q, {
          key: "pocao:hot",
          perSec: 0,
          // No grupo inteiro (Borrifar) a recuperação vai pela metade.
          pctMaxHpPerSec:
            eff.hot.pctMaxHpPerSec * (eff.target === "grupo" ? 0.5 : 1),
          until: t + seconds,
          src: h,
          dur: seconds,
          cap: 1,
        });
      }
      if (eff.manaPct) q.mp = Math.min(q.ch.mp, q.mp + eff.manaPct * q.ch.mp);
      if (eff.resetPotion) {
        q.potCd = 0;
        q.mpCd = 0;
      }
    }
    // Juramento do Boticário: uma poção de mana vai junto, para o aliado com menos mana.
    if (spend && tl?.throwMana && eff.target === "aliado") {
      let low: Hero | null = null;
      for (const q of heroes)
        if (q !== h && q.alive && (!low || q.mp / q.ch.mp < low.mp / low.ch.mp))
          low = q;
      const has = h.mpPots === null ? h.pots > 0 : h.mpPots > 0;
      if (has && low && low.mp / low.ch.mp < THROW_MANA_BELOW) {
        h.pots--;
        if (h.mpPots !== null) h.mpPots--;
        h.potionsUsed++;
        h.mpPotions++;
        low.mp = Math.min(
          low.ch.mp,
          low.mp +
            h.input.potions.mp *
              (1 + (tl.potionThrow ?? 0)) *
              (low.ch.manaPotionMult ?? 1),
        );
      }
    }
  };
  /**
   * Catalisar: os DoTs vivos no inimigo, de qualquer herói, causam `pct` do que faltava, por
   * conta de `h`; com `consume`, acabam. Com `own`, só os DoTs do próprio `h` (a Grande
   * Explosão, D110: cobrar o DoT do grupo é do Catalisar). Devolve o dano causado.
   */
  const detonate = (
    h: Hero,
    e: Enemy,
    pct: number,
    consume: boolean,
    own = false,
  ): number => {
    let out = 0;
    for (const q of own ? [h] : heroes)
      for (const d of q.dots) {
        if (d.enemy !== e.i || d.until <= t || !e.alive) continue;
        const left = d.perSec * (d.until - t) * pct;
        // O `until` zerado é o DoT que saiu do lugar: não dispara o fim dele.
        if (consume) d.until = 0;
        out += deal(h, e, left, { dot: d.kind });
      }
    return out;
  };

  const healTargets = (
    target: "aliado" | "grupo" | "proprio",
    h: Hero,
    ally: Hero | undefined,
  ): Hero[] => {
    if (target === "grupo") return heroes;
    if (target === "proprio") return [h];
    const a = ally ?? lowest(Infinity);
    return a ? [a] : [];
  };

  /** Os inimigos de um efeito: o alvo; a sala; ou a sala até `max`, o alvo primeiro. */
  const scoped = (
    targets: EnemyScope | undefined,
    max: number | undefined,
    e: Enemy | null,
  ): Enemy[] => {
    if (targets !== "area") return e ? [e] : [];
    const alive = aliveEnemies();
    if (max === undefined) return alive;
    const at = e ? Math.max(0, alive.indexOf(e)) : 0;
    return [...alive.slice(at), ...alive.slice(0, at)].slice(0, max);
  };

  const applyEffect = (
    h: Hero,
    s: SkillDef,
    eff: Effect,
    e: Enemy | null,
    ally: Hero | undefined,
    ctx: Ctx,
  ) => {
    const dur = (ms: number) => t + ms / 1000;
    const hb = healMult(h);
    const power = powerOf(h);
    const pm = pmOf(h);
    switch (eff.type) {
      case "dano":
        applyDamage(h, s, eff, e, ctx);
        return;
      case "dot": {
        if (!ctx.landed) return;
        // Espinheiro: o DoT de um alvo só pega em mais alguns inimigos vivos.
        const targets =
          eff.targets === "area"
            ? aliveEnemies()
            : e
              ? eff.spread
                ? [
                    e,
                    ...aliveEnemies()
                      .filter((x) => x !== e)
                      .slice(0, eff.spread),
                  ]
                : [e]
              : [];
        const green = h.input.talents?.dotPoison;
        const cap = Math.max(eff.stacks ?? 1, green?.stacks ?? 1);
        // O nó de duração do dano contínuo.
        const ms = eff.durationMs * (1 + (h.input.talents?.dotTime ?? 0));
        const leech = Math.max(
          eff.leech ?? 0,
          h.input.talents?.predator?.pct ?? 0,
        );
        for (const x of targets) {
          let per = heroHit(h, x, eff.coefPerSec * pm, eff.element, {
            canCrit: false,
            dot: !expected,
            skill: true,
          }).value;
          if (eff.poison) per *= 1 + (h.input.poisonBonus ?? 0);
          const cast =
            (1 + skillBonus(h, s, x)) *
            areaMult(h, eff.targets) *
            channelMult(h, s);
          per *= cast;
          // Os nós do druida: + no dano contínuo; o Veneno Verde.
          if (h.input.dotBonus) per *= 1 + h.input.dotBonus;
          if (green) per *= 1 + green.bonus;
          // Na skill de gasto variável, o DoT que pede vale por ponto gasto (Estripar).
          if (eff.perSpend && s.resourceSpend) per *= h.spendPoints;
          const key = `${s.id}:dot:${eff.element}:${eff.coefPerSec}`;
          // Toxicologia: no alvo Corroído por quem tem o nó, o DoT de um aliado dele dura mais.
          let long = 1;
          for (const p of corrosives) {
            const ex = x.states.get("corroido");
            if (p !== h && p.alive && ex && ex.until > t && ex.by === who(p)) {
              long = 1 + p.input.talents!.corrodedDots!;
              break;
            }
          }
          const mine = h.dots.filter(
            (d) => d.key === key && d.enemy === x.i && d.until > t,
          );
          if (mine.length >= cap) {
            const oldest = mine.reduce((a, b) => (a.until <= b.until ? a : b));
            h.dots.splice(h.dots.indexOf(oldest), 1);
          }
          h.dots.push({
            key,
            kind: eff.poison || green ? "veneno" : (eff.kind ?? "dot"),
            perSec: per,
            until: dur(ms * long),
            dur: (ms * long) / 1000,
            enemy: x.i,
            nextPulse: t + 1,
            ...(eff.tickStun && eff.tickStun.chance > 0
              ? { tickStun: eff.tickStun }
              : {}),
            ...(eff.selfHealPctMaxHpPerSec
              ? { selfHeal: eff.selfHealPctMaxHpPerSec * hb }
              : {}),
            ...(s.threatMult ? { threatMult: s.threatMult } : {}),
            ...(leech > 0 ? { leech } : {}),
            ...(cap > 1 ? { cap } : {}),
            ...(eff.end
              ? {
                  end: {
                    coef: eff.end.coef,
                    mult: cast,
                    element: eff.element,
                    ...(eff.end.state ? { state: eff.end.state } : {}),
                  },
                }
              : {}),
          });
          // Ignição: parte do total do DoT sai na hora, como dano contínuo.
          if (eff.upfront)
            deal(h, x, per * (eff.durationMs / 1000) * eff.upfront, {
              dot: eff.poison || green ? "veneno" : (eff.kind ?? "dot"),
            });
        }
        return;
      }
      case "estendeDots": {
        if (!ctx.landed || !e) return;
        // Na skill de gasto variável, por ponto gasto.
        const more = (eff.ms * (s.resourceSpend ? h.spendPoints : 1)) / 1000;
        for (const d of h.dots)
          if (
            d.enemy === e.i &&
            d.until > t &&
            (!eff.kind || d.kind === eff.kind)
          )
            d.until += more;
        return;
      }
      case "copiaDots": {
        if (!e) return;
        const mine = h.dots.filter(
          (d) =>
            d.enemy === e.i &&
            d.until > t &&
            (!eff.kind || d.kind === eff.kind),
        );
        for (const x of aliveEnemies()) {
          if (x === e) continue;
          for (const d of mine) {
            const there = h.dots.filter(
              (y) => y.key === d.key && y.enemy === x.i && y.until > t,
            );
            // No teto de camadas, a cópia só toma o lugar da que acaba antes dela.
            if (there.length >= (d.cap ?? 1)) {
              const oldest = there.reduce((a, b) =>
                a.until <= b.until ? a : b,
              );
              if (oldest.until >= d.until) continue;
              h.dots.splice(h.dots.indexOf(oldest), 1);
            }
            h.dots.push({ ...d, enemy: x.i });
          }
        }
        return;
      }
      case "cura": {
        const src = eff.target === "proprio" ? null : h;
        let list = healTargets(eff.target, h, ally);
        // Quem recebe a cura inteira; os que vêm depois são os do salto.
        const direct = list.length;
        // Corrente: a cura de um aliado salta para os de menos vida. Com `jumpBelow` (Onda de Luz,
        // D155), só para quem está abaixo dessa fração da vida: sem ninguém assim, não há salto.
        if (eff.jumps && eff.target === "aliado")
          list = [
            ...list,
            ...aliveHeroes()
              .filter(
                (q) =>
                  !list.includes(q) &&
                  (eff.jumpBelow === undefined || ratio(q) < eff.jumpBelow),
              )
              .sort((a, b) => ratio(a) - ratio(b))
              .slice(0, eff.jumps),
          ];
        const tl = h.input.talents;
        const hr = tl?.healResource;
        // Graça: a cura que quase não sobra dá o recurso, uma vez por skill lançada.
        const hg = h.input.resource?.gain.find((g) => g.on === "cura");
        let gained = false;
        let cast = 0;
        for (const [qi, q] of list.entries()) {
          let amount = 0;
          if (eff.coefMatk)
            amount +=
              eff.coefMatk * healPower(h) * power * pm * (eff.noBonus ? 1 : hb);
          if (eff.pctMaxHp)
            amount += eff.pctMaxHp * maxHp(q) * (eff.noBonus ? 1 : hb);
          if (eff.pctCasterMaxHp)
            amount += eff.pctCasterMaxHp * maxHp(h) * (eff.noBonus ? 1 : hb);
          amount *= (1 + skillBonus(h, s, null, q)) * channelMult(h, s);
          if (s.resourceSpend) amount *= h.spendPoints;
          // Onda de Luz: o salto leva só uma parte da cura, e não dá o recurso de classe.
          const splash = qi >= direct && eff.jumpScale !== undefined;
          if (splash) amount *= eff.jumpScale!;
          // A skill que saiu com o recurso cheio vale mais; o Flagelo cobra das curas diretas.
          if (h.empower > 0) amount *= 1 + h.empower;
          if (tl?.scourge) amount *= 1 - tl.scourge.healCut;
          if (tl?.predator) amount *= 1 - tl.predator.healCut;
          // Triagem: a cura direta em quem vai levar o golpe anunciado vale mais.
          if (tl?.triage && src && eff.target === "aliado" && announced(q) > 0)
            amount *= 1 + tl.triage.bonus;
          // O que repete (Fluxo de Graça) é a cura inteira, não a parte do salto.
          if (!splash) cast = amount;
          // Fé Recompensada: curar alguém com a vida baixa dá o recurso.
          if (hr && !splash && q.alive && ratio(q) < hr.below)
            gainRes(h, hr.value);
          const low =
            tl?.rescueShield !== undefined &&
            q.alive &&
            ratio(q) < tl.rescueShield.below;
          const before = q.hp;
          const over = heal(q, amount, src);
          const landed = Math.max(0, q.hp - before);
          if (hg && !gained && !splash && src && landed + over > 0) {
            if (hg.over === undefined || over < hg.over * (landed + over)) {
              gained = true;
              gainRes(h, hg.value);
            }
          }
          for (const hook of s.hooks ?? [])
            if (hook.on === "sobracura" && over > 0 && q.alive) {
              q.shield = Math.max(q.shield, over * hook.shieldPct);
              q.shieldUntil = Math.max(q.shieldUntil, dur(8000));
              q.shieldSrc = s.id;
              q.shieldBy = h;
              q.shieldDur = 8;
            }
          // Amparo: a cura em quem estava com a vida baixa deixa um escudo.
          if (low && tl?.rescueShield)
            lendShield(
              q,
              h,
              (landed + over) * tl.rescueShield.pct,
              tl.rescueShield.seconds * shieldTimeOf(h),
              "amparo",
            );
          // Luz Compartilhada: a cura direta estende as curas contínuas que outros puseram no alvo.
          if (tl?.hotExtend && src && q.alive)
            for (const x of q.hots)
              if (x.src !== h && x.until > t) x.until += tl.hotExtend;
        }
        // Fluxo de Graça: a cura que saiu com o recurso cheio repete parte no outro aliado ferido.
        if (
          tl?.empowerSplash &&
          h.empower > 0 &&
          eff.target === "aliado" &&
          cast > 0
        ) {
          let other: Hero | null = null;
          for (const q of heroes)
            if (
              q.alive &&
              !list.includes(q) &&
              ratio(q) < 1 &&
              (!other || ratio(q) < ratio(other))
            )
              other = q;
          if (other) heal(other, cast * tl.empowerSplash, h);
        }
        return;
      }
      case "hot": {
        const targets =
          eff.target === "grupo" ? aliveHeroes() : ally ? [ally] : [];
        const chan = channelMult(h, s);
        const per =
          (eff.coefMatkPerSec ?? 0) *
          healPower(h) *
          power *
          pm *
          (hb + (h.input.hotBonus ?? 0)) *
          chan;
        const tl = h.input.talents;
        // Predador: o preço nas curas contínuas. Os nós de duração e de camadas.
        const cut = tl?.predator ? 1 - tl.predator.healCut : 1;
        const cap = hotCap(h, eff);
        const seconds = (eff.durationMs / 1000) * (1 + (tl?.hotTime ?? 0));
        // Renovo: a cura que só começa depois.
        const from = eff.delayMs ? dur(eff.delayMs) : 0;
        const key = `${s.id}:hot:${eff.coefMatkPerSec ?? 0}:${eff.pctMaxHpPerSec ?? 0}`;
        for (const q of targets) {
          // O teto conta só os HoTs de quem conjura: dois heróis com a mesma skill não se atropelam.
          const hot: Hot = {
            key,
            perSec: per * cut,
            pctMaxHpPerSec: (eff.pctMaxHpPerSec ?? 0) * hb * chan * cut,
            until: (from || t) + seconds,
            src: h,
            dur: seconds,
            cap,
            ...(from ? { from } : {}),
            ...(eff.reseed ? { reseed: eff.reseed } : {}),
          };
          plantHot(q, hot);
          // Floresta: a cura contínua num aliado deixa uma cópia menor no outro com menos vida.
          const copy = tl?.hotCopy;
          if (copy && copy.skill === s.id && eff.target === "aliado") {
            let other: Hero | null = null;
            for (const a of heroes)
              if (a !== q && a.alive && (!other || ratio(a) < ratio(other)))
                other = a;
            if (other)
              plantHot(other, {
                key: key + ":copia",
                perSec: hot.perSec * copy.pct,
                pctMaxHpPerSec: hot.pctMaxHpPerSec * copy.pct,
                until: hot.until,
                src: h,
                dur: seconds,
                cap: 1,
              });
          }
        }
        return;
      }
      case "devocao": {
        // Teto de 90%: o aliado sempre leva alguma parte (o motor não desvia o golpe inteiro). Não
        // pega em outro tanque (como a do Cruzado do Ragnarok): o guerreiro se defende melhor que o
        // paladino, e desviar o golpe dele enfraquecia o grupo de dois tanques (Região do 500: 97% →
        // 92% no relatório).
        const pct = Math.min(0.9, eff.pct);
        let pool = heroes.filter(
          (q) => q !== h && q.alive && q.input.role !== "tanque",
        );
        // Devoção Total: só o aliado com menos vida na hora.
        if (eff.single && pool.length > 1)
          pool = [pool.reduce((a, b) => (ratio(b) < ratio(a) ? b : a))];
        for (const q of pool)
          q.devotion = {
            by: h,
            pct,
            until: dur(eff.durationMs),
            minHp: eff.minHpPct,
            src: s.id,
            ...(eff.resourceChance ? { resource: eff.resourceChance } : {}),
            ...(eff.blockHeal ? { heal: eff.blockHeal } : {}),
          };
        if (eff.blockHeal) bondHeals = true;
        break;
      }
      case "escudo": {
        const amountFor = (tt: Hero) =>
          ((eff.pctMaxHp ?? 0) * maxHp(tt) +
            (eff.coefMatk ?? 0) * healPower(h) * power * pm) *
          (1 + (h.input.shieldBonus ?? 0)) *
          (1 + h.empower);
        // Escudo Residual: o escudo guarda a mana que custou, dividida entre os alvos.
        const refund = h.input.talents?.shieldRefund !== undefined;
        // Baluarte: os escudos de quem tem o nó duram mais.
        const until =
          t +
          (eff.durationMs / 1000) * (1 + (h.input.talents?.shieldTime ?? 0));
        let targets: Hero[];
        if (eff.target === "proprio") targets = [h];
        else if (eff.target === "grupo") targets = aliveHeroes();
        else if (eff.target === "aliado")
          targets = [ally ?? lowest(Infinity) ?? h];
        else {
          const mark = e && e.target && e.target.alive ? e.target : h;
          // Palavra de Proteção: fora de chefe, o escudo segue o aliado da IA. Com chefe na sala ele
          // fica em quem o chefe mira (D121): indo no aliado ferido, saía de cima do tanque, e a
          // build perdia mais Masmorras com a bifurcação do que sem bifurcação nenhuma.
          const boss =
            eff.follow === true && enemies.some((x) => x.alive && isBoss(x));
          targets = [eff.follow && ally && !boss ? ally : mark];
        }
        const breakHook = (s.hooks ?? []).find((x) => x.on === "escudoQuebra");
        for (const tt of targets) {
          // D154: o escudo maior fica. Um escudo de skill menor que o que o alvo ainda tem não
          // entra (antes ele trocava, e o alvo perdia proteção); igual ou maior troca e renova o
          // tempo. O de Elo (`keep`, D147) também não entra sobre um igual.
          const next = amountFor(tt);
          if (
            tt.shieldUntil > t &&
            (tt.shield > next || (eff.keep && tt.shield >= next))
          )
            continue;
          tt.shield = next;
          tt.shieldUntil = until;
          tt.shieldSrc = s.id;
          tt.shieldBy = h;
          tt.shieldGain = true;
          tt.shieldHeavy = eff.heavyMult ?? 1;
          tt.shieldFull = tt.shield;
          tt.shieldDur = until - t;
          tt.shieldCost = refund ? h.castCost / targets.length : 0;
          tt.shieldBreak =
            breakHook && breakHook.on === "escudoQuebra"
              ? {
                  pct: breakHook.pct,
                  targets: breakHook.targets,
                  caster: h,
                  absorbed: 0,
                  resource: breakHook.resource ?? 0,
                }
              : null;
        }
        for (const hook of s.hooks ?? [])
          if (hook.on === "escudoDivide") {
            const other = heroes
              .filter((q) => q.alive && !targets.includes(q))
              .sort((a, b) => ratio(a) - ratio(b))[0];
            if (other) {
              other.shield = Math.max(
                other.shield,
                amountFor(targets[0]!) * hook.pct,
              );
              other.shieldUntil = Math.max(other.shieldUntil, until);
              other.shieldSrc = s.id;
              other.shieldBy = h;
              other.shieldGain = true;
              other.shieldDur = until - t;
            }
          }
        // Recurso de classe: a skill que põe escudo dá o ganho, uma vez por lançamento.
        if (h.input.resource) gainRes(h, resOn(h, "escudoPosto"));
        return;
      }
      case "escudoDeMana": {
        const ret = (s.hooks ?? []).find((x) => x.on === "manaVolta");
        h.manaShield = {
          pct: eff.pct,
          until: dur(eff.durationMs),
          spent: 0,
          refund: ret && ret.on === "manaVolta" ? ret.pct : 0,
          src: s.id,
          ...(eff.ally ? { ally: eff.ally } : {}),
          ...(eff.burst ? { burst: eff.burst } : {}),
        };
        if (eff.ally) manaLends = true;
        return;
      }
      case "buff": {
        if (eff.requires === "duasMaos" && h.input.hands !== 2) return;
        // Olho do Predador: o buff próprio que só conta contra alvo com o estado fica à parte.
        if (eff.vsState) {
          const key = `${s.id}:${eff.stat}`;
          h.vsBuffs = h.vsBuffs.filter((b) => b.key !== key);
          h.vsBuffs.push({
            key,
            stat: eff.stat,
            value: eff.value,
            until: eff.aura ? Infinity : dur(eff.durationMs),
            vs: eff.vsState,
          });
          return;
        }
        // O buff de um aliado só vai em quem a IA escolheu ou em quem mais inimigos miram.
        const one =
          eff.target !== "aliado"
            ? h
            : eff.pick === "maiorDano"
              ? topDamage(h)
              : eff.pick === "tanque"
                ? (heroes.find((q) => q.alive && q.input.role === "tanque") ??
                  ally ??
                  mostTargeted() ??
                  h)
                : (ally ?? mostTargeted() ?? h);
        const map = eff.target === "grupo" ? partyBuffs : one.buffs;
        const key = eff.group ?? `${s.id}:${eff.stat}`;
        const until = eff.aura ? Infinity : dur(eff.durationMs);
        // No mesmo grupo vale o mais forte: o de outro herói que ainda dura e é maior fica.
        const cur = eff.group ? map.get(key) : undefined;
        const kept =
          cur !== undefined &&
          cur.until > t &&
          cur.by !== who(h) &&
          cur.value > eff.value;
        if (!kept) {
          if (eff.aura && eff.target === "aliado")
            for (const q of heroes)
              if (q !== one && q.buffs.get(key)?.by === who(h))
                q.buffs.delete(key);
          map.set(key, {
            stat: eff.stat,
            value: eff.value,
            until,
            src: s.id,
            by: who(h),
            ...(eff.excludeCaster ? { selfless: true } : {}),
            ...(eff.aura ? { aura: true } : {}),
          });
          if (eff.stat === "rouboVida") stealBuffs = true;
          if (eff.stat === "golpeSagrado") holyStrikes = true;
          if (eff.stat === "reducaoFerido") woundGuards = true;
          if (eff.stat === "velocidadeAtaque") hasteBuffs = true;
          if (eff.stat === "reducaoInvestida") chargeGuards = true;
          if (eff.stat === "adiamento") staggerBuffs = true;
          if (eff.stat === "resistenciaEfeitos") effectWards = true;
          if (
            eff.stat === "pocaoValor" ||
            eff.stat === "pocaoSemRecarga" ||
            eff.stat === "pocaoGratis"
          )
            potionBuffs = true;
          if (eff.stat === "sangria") bleeders = true;
          if (eff.stat === "ameaca") threatBuffs = true;
          if (eff.stat === "esquivaArea") areaDodges = true;
          if (eff.stat === "custoMana") manaEases = true;
          if (eff.stat === "escolaLivre") freeSchools = true;
          if (eff.stat === "hpMaxPct")
            for (const q of eff.target === "grupo" ? aliveHeroes() : [one])
              q.hp += q.ch.hp * eff.value;
        }
        // A janela dos ganchos que valem enquanto o buff dura: uma por gancho (a skill com dois
        // buffs não abre duas).
        for (const hook of s.hooks ?? [])
          if (
            hook.on === "reflete" ||
            hook.on === "contraGolpe" ||
            hook.on === "explode"
          ) {
            const open = h.windows.find((w) => w.hook === hook && w.until > t);
            if (open) open.until = Math.max(open.until, until);
            else h.windows.push({ hook, until, src: s.id });
          }
        return;
      }
      case "recurso": {
        gainRes(h, eff.value);
        if (eff.durationMs && h.input.resource)
          h.resHoldUntil = Math.max(h.resHoldUntil, dur(eff.durationMs));
        return;
      }
      case "debuff": {
        const targets = scoped(eff.targets, eff.max, e);
        // Inverno Eterno: a lentidão de quem tem o nó vale inteira no chefe.
        const whole =
          eff.stat === "velocidade" && h.input.talents?.slowBoss === true;
        for (const x of targets) {
          const value =
            isBoss(x) && !whole ? (eff.bossValue ?? eff.value) : eff.value;
          if (value <= 0) continue;
          // No mesmo grupo vale o mais forte (a Exposição de duas classes não soma nem se atropela).
          const cur = eff.group ? x.debuffs.get(eff.group) : undefined;
          if (cur && cur.until > t && cur.by !== who(h) && cur.value > value)
            continue;
          if (eff.stat === "criticoRecebido") critDebuffs = true;
          if (eff.stat === "criticoDano") critWounds = true;
          x.debuffs.set(eff.group ?? `${s.id}:${eff.stat}`, {
            stat: eff.stat,
            value,
            until: dur(
              eff.durationMs * (1 + (h.input.talents?.debuffTime ?? 0)),
            ),
            src: s.id,
            by: who(h),
          });
        }
        return;
      }
      case "atordoar": {
        const pool =
          eff.targets === "area"
            ? aliveEnemies()
            : e
              ? [e, ...aliveEnemies().filter((x) => x !== e)]
              : [];
        let n = 0;
        for (const x of pool) {
          if (n >= (eff.max ?? Infinity)) break;
          if (isBoss(x)) continue;
          if (
            eff.chance !== undefined &&
            !proc(h, `${s.id}:atordoar`, eff.chance)
          )
            continue;
          stun(h, x, eff.durationMs, s.id);
          n++;
        }
        return;
      }
      case "purga": {
        const cut = h.debt * Math.min(1, Math.max(0, eff.pct));
        if (cut <= 0) return;
        // A cobrança cai na mesma proporção: o que sobra segue no prazo que tinha.
        h.debtRate *= 1 - cut / h.debt;
        h.debt -= cut;
        h.debtPurged += cut;
        if (eff.healPct) heal(h, cut * eff.healPct, null);
        if (eff.burstPct)
          for (const x of aliveEnemies()) deal(h, x, cut * eff.burstPct);
        // Dívida Alheia: o apagado cai no alvo do monge.
        if (eff.focusPct) {
          const x = e && e.alive ? e : focus(h);
          if (x && x.alive) deal(h, x, cut * eff.focusPct);
        }
        return;
      }
      case "interpor": {
        const until = dur(eff.durationMs);
        h.interpose = {
          until,
          left: Math.max(1, Math.round(eff.hits)),
          cut: Math.min(0.9, Math.max(0, eff.cut)),
          dodge: eff.dodge === true,
          allyDamage: eff.allyDamage ?? 0,
          allyMs: eff.allyMs ?? 0,
          counter: eff.counter ?? 0,
          src: s.id,
        };
        if (!interposers.includes(h)) interposers.push(h);
        // Só para a tela: o ícone de que o monge está de guarda (não soma nada).
        h.buffs.set(`${s.id}:interpor`, {
          stat: "adiamento",
          value: 0,
          until,
          src: s.id,
          by: who(h),
        });
        return;
      }
      case "serenidade": {
        const until = dur(eff.durationMs);
        h.serenity = {
          until,
          purge: eff.purge ?? 0,
          paySeconds: eff.paySeconds ?? 0,
          slowUntil: until + (eff.paySeconds ?? 0),
          done: false,
        };
        // Enquanto dura, todo o golpe vira dívida e nada gasta o recurso.
        h.buffs.set(`${s.id}:adiamento`, {
          stat: "adiamento",
          value: 1,
          until,
          src: s.id,
          by: who(h),
        });
        staggerBuffs = true;
        if (h.input.resource) h.resHoldUntil = Math.max(h.resHoldUntil, until);
        return;
      }
      case "provocar": {
        // Caminho do Punho: as provocações de quem tem o nó não pegam.
        if (h.input.talents?.noTaunt) return;
        // Cipó: os inimigos viram para o tanque vivo; sem tanque, para quem conjurou.
        const holder =
          eff.to === "tanque"
            ? (heroes.find((q) => q.alive && q.input.role === "tanque") ?? h)
            : h;
        const pool = eff.scope === "sala" ? aliveEnemies() : e ? [e] : [];
        const targets = eff.minions ? pool.filter((x) => !isBoss(x)) : pool;
        for (const x of targets) {
          // Não soma nem encurta: a do mesmo tanque vale até a que acabar por último.
          x.forcedUntil =
            x.forced === holder
              ? Math.max(x.forcedUntil, dur(eff.durationMs))
              : dur(eff.durationMs);
          x.forced = holder;
          const top = Math.max(...heroes.map((q) => q.threat[x.i]!));
          holder.threat[x.i] = Math.max(
            holder.threat[x.i]!,
            top * cfg.threat.tauntTop,
          );
        }
        return;
      }
      case "cortaAmeaca":
        for (let k = 0; k < h.threat.length; k++)
          h.threat[k] = h.threat[k]! * (1 - eff.pct);
        return;
      case "reviver": {
        const q = fallen();
        if (!q) return;
        raise(q, eff.hpPct);
        blessBack(
          h,
          q,
          {
            ...(eff.shieldPct ? { shieldPct: eff.shieldPct } : {}),
            ...(eff.shieldMs ? { shieldMs: eff.shieldMs } : {}),
            ...(eff.resetCooldowns ? { reset: true } : {}),
          },
          s.id,
        );
        return;
      }
      case "anjo": {
        if (eff.group) {
          partyWard = {
            until: dur(eff.durationMs),
            hpPct: eff.hpPct,
            by: h,
            src: s.id,
            shieldPct: eff.shieldPct ?? 0,
            shieldMs: eff.shieldMs ?? BACK_SHIELD_MS,
            reset: eff.resetCooldowns === true,
          };
          return;
        }
        const q = ally ?? lowest(Infinity);
        if (!q) return;
        q.ward = {
          until: dur(eff.durationMs),
          hpPct: eff.hpPct,
          by: h,
          src: s.id,
          shieldPct: eff.shieldPct ?? 0,
          shieldMs: eff.shieldMs ?? BACK_SHIELD_MS,
          reset: eff.resetCooldowns === true,
        };
        return;
      }
      case "estado": {
        if (!ctx.landed) return;
        const targets = scoped(eff.targets, eff.max, e);
        // A duração dos debuffs de quem tem o nó vale também no estado que ele põe (Corrosivo).
        const longer = 1 + (h.input.talents?.debuffTime ?? 0);
        for (const x of targets)
          mark_(
            h,
            x,
            eff.state,
            (eff.durationMs / 1000) * longer,
            eff.healPct ?? 0,
            s.id,
          );
        return;
      }
      case "espinhos": {
        const targets =
          eff.target === "grupo"
            ? aliveHeroes()
            : [ally ?? mostTargeted() ?? h];
        for (const q of targets)
          q.thorns = {
            by: h,
            coef: eff.coefMatk,
            until: eff.aura ? Infinity : dur(eff.durationMs),
            heal: eff.healCoef ?? 0,
            guard: eff.guard ?? 0,
            threat: eff.threat ?? 0,
            all: eff.all === true,
            aura: eff.aura === true,
            src: s.id,
            nextAt: 0,
            healAt: 0,
          };
        return;
      }
      case "colheita": {
        // Replantar: o efeito colhido pode voltar com parte da duração.
        const again = (): boolean =>
          eff.replant !== undefined &&
          proc(h, s.id + ":replantar", eff.replant.chance);
        const back = eff.replant?.pct ?? 0;
        if (!eff.onlyDots)
          for (const q of aliveHeroes()) {
            const sown: Hot[] = [];
            for (const x of q.hots) {
              if (!reapable(h, q, x)) continue;
              heal(q, hotLeft(q, x) * eff.mult, h);
              // Semear: a colhida também pula (a cópia leva a regra; a original a perde).
              if (x.reseed) {
                sown.push({ ...x });
                delete x.reseed;
              }
              x.until = again() ? t + x.dur * back : 0;
            }
            for (const x of sown) reseed(x);
          }
        let reaped = 0;
        for (const d of [...h.dots]) {
          const x = enemies[d.enemy];
          if (d.until <= t || !x || !x.alive) continue;
          const left = d.perSec * (d.until - t) * eff.mult;
          d.until = again() ? t + d.dur * back : 0;
          const dealt = deal(h, x, left, { dot: d.kind });
          reaped += dealt;
          if (d.leech) leechHeal(h, dealt * d.leech);
        }
        ctx.dealt = (ctx.dealt ?? 0) + reaped;
        // O impacto da skill (Ceifa) é do dano colhido: sem dano, nada.
        ctx.landed = reaped > 0;
        return;
      }
      case "sementes":
        seeds = {
          by: h,
          left: eff.count,
          above: eff.above,
          coef: eff.coefMatk,
          until: dur(eff.durationMs),
          src: s.id,
        };
        return;
      case "sacrificio": {
        // Não mata: para em 1 de vida.
        const lost = Math.min(eff.pctMaxHp * maxHp(h), Math.max(0, h.hp - 1));
        h.hp -= lost;
        h.taken += lost;
        return;
      }
      case "pocao":
        throwPotion(h, eff, ally, true);
        return;
      case "catalisar": {
        if (!e) return;
        const states = eff.perState || eff.refund ? statesOn(e) : 0;
        if (eff.refund)
          gainRes(
            h,
            Math.min(eff.refund * states, eff.refundMax ?? Infinity),
          );
        if (eff.accel) {
          e.dotHasteUntil = dur(eff.accel.ms);
          e.dotHasteBy = h;
          e.dotHasteAllies = eff.accel.allies ?? 1;
          e.dotHaste =
            1 + (eff.accel.mult - 1) * (1 + (eff.perState ?? 0) * states);
          dotHastes = true;
        } else {
          const got = detonate(
            h,
            e,
            eff.pct * (1 + (eff.perState ?? 0) * states),
            eff.consume === true,
          );
          ctx.dealt = (ctx.dealt ?? 0) + got;
        }
        // Catálise Benigna: as curas contínuas dos aliados também adiantam a parte delas.
        if (eff.hots)
          for (const q of aliveHeroes())
            for (const x of q.hots)
              if (x.until > t && started(x))
                heal(q, hotLeft(q, x) * eff.pct, h);
        return;
      }
      case "transmutar": {
        const others = heroes.filter((q) => q !== h && q.alive);
        let low: Hero | null = null;
        for (const q of others)
          if (!low || q.mp / q.ch.mp < low.mp / low.ch.mp) low = q;
        const list = eff.target === "grupo" ? others : low ? [low] : [];
        // Sem ninguém para receber, não gasta nada.
        if (list.length === 0) return;
        const want = eff.pct * h.ch.mp;
        let paid = Math.min(h.mp, want);
        h.mp -= paid;
        // Sangue em Ouro: o que faltou de mana sai da vida, na mesma fração; não mata.
        if (eff.fromHp && paid + 1e-9 < want) {
          const lack = (want - paid) / want;
          const lost = Math.min(
            eff.pct * lack * maxHp(h),
            Math.max(0, h.hp - 1),
          );
          h.hp -= lost;
          h.taken += lost;
          paid = want;
        }
        for (const q of list) {
          q.mp = Math.min(q.ch.mp, q.mp + (paid * eff.mult) / list.length);
          // Pedra Bruta: o recurso de classe de quem recebe.
          if (
            eff.resource &&
            q.input.resource &&
            !q.input.resource.counts &&
            !q.input.resource.streak
          )
            gainRes(q, Math.max(1, q.input.resource.max * 0.2));
        }
        if (eff.recycleMs) {
          h.recycleUntil = dur(eff.recycleMs);
          recyclers = true;
        }
        return;
      }
      case "vacina": {
        const list =
          eff.target === "grupo"
            ? aliveHeroes()
            : healTargets("aliado", h, ally);
        for (const q of list) q.vaccineUntil = dur(eff.durationMs);
        vaccines = true;
        return;
      }
      case "depois":
        pending.push({
          at: dur(eff.durationMs),
          by: h,
          skill: s,
          effects: eff.effects,
        });
        return;
      case "purificar": {
        if (
          eff.chance !== undefined &&
          !proc(h, `${s.id}:purificar`, eff.chance)
        )
          return;
        const targets =
          eff.target === "grupo"
            ? aliveHeroes()
            : healTargets("aliado", h, ally);
        for (const q of targets) cleanse(h, s, eff, q);
        if (eff.everyMs && eff.durationMs)
          partyPurges.push({
            count: eff.count,
            every: eff.everyMs / 1000,
            next: dur(eff.everyMs),
            until: dur(eff.durationMs),
            by: h,
            skill: s,
            eff,
          });
        return;
      }
    }
  };

  /** Levanta o herói caído com `hpPct` da vida. */
  const raise = (q: Hero, hpPct: number) => {
    q.alive = true;
    q.revived = true;
    q.hp = hpPct * maxHp(q);
    q.dots = [];
    // Quem volta, volta limpo: o DoT do chefe e o Drenar Mana que estavam nele quando caiu não
    // continuam contando (o prazo deles é absoluto e seguia correndo com o herói no chão).
    q.debuffs.clear();
  };

  /** Põe o estado no inimigo, com a cura de quem bate (a de quem pôs e a da Marca do Juízo). */
  const mark_ = (
    h: Hero,
    x: Enemy,
    state: EnemyState,
    seconds: number,
    own: number,
    src: string,
  ) => {
    const cur = x.states.get(state);
    x.states.set(state, {
      until: t + seconds,
      by: who(h),
      own,
      all: h.input.talents?.stateHealAll ?? 0,
      // O que o alvo sofre a mais de dano sagrado não se perde quando outro herói renova a marca.
      holy: Math.max(
        h.input.talents?.stateHoly ?? 0,
        cur && cur.until > t ? cur.holy : 0,
      ),
      src,
    });
    tracksStates = true;
  };

  /**
   * Põe o estado com a lentidão dele, no grupo de debuff que tem o nome do estado (Armadura de
   * Gelo). A lentidão mais forte que já está no alvo fica.
   */
  const chill = (
    h: Hero,
    x: Enemy,
    state: EnemyState,
    seconds: number,
    slow: number,
    src: string,
  ) => {
    mark_(h, x, state, seconds, 0, src);
    if (slow <= 0) return;
    const cur = x.debuffs.get(state);
    if (cur && cur.until > t && cur.value > slow) return;
    x.debuffs.set(state, {
      stat: "velocidade",
      value: slow,
      until: t + seconds,
      src: state,
      by: who(h),
    });
  };

  /** Zero Absoluto: o DoT que acaba num inimigo vivo (com o estado, quando pede) causa o golpe do fim. */
  const dotEnd = (h: Hero, x: Dot): void => {
    const e = enemies[x.enemy];
    const end = x.end;
    if (!end || !e || !e.alive) return;
    if (end.state && !hasState(e, end.state)) return;
    const was = source;
    source = x.key.split(":")[0]!;
    const y = heroHit(h, e, end.coef * pmOf(h), end.element, {
      canCrit: false,
      sure: true,
      skill: true,
    });
    deal(h, e, y.value * end.mult);
    source = was;
  };

  /** Os inimigos que a skill atinge: os do primeiro golpe dela; no DoT de área, a sala. */
  const reached = (s: SkillDef, e: Enemy | null): Enemy[] => {
    for (const eff of s.effects) {
      if (eff.type === "dano") return damageTargets(eff, e).map((y) => y.x);
      if (eff.type === "dot" && eff.targets === "area") return aliveEnemies();
    }
    return e ? [e] : [];
  };

  /** Sintonia: a conta da sequência se o herói lançar agora uma skill desta escola. */
  const streakNext = (h: Hero, school: School): number =>
    h.school === school || (freeSchools && buffOf(h, "escolaLivre") > 0)
      ? h.res + 1
      : 1;

  /** O extra da escola na skill Sobrecarregada (`ResourceInput.streak.extras`). */
  const surgeExtra = (
    h: Hero,
    s: SkillDef,
    e: Enemy | null,
    ex: StreakExtra,
  ): void => {
    if (ex.manaPct) h.mp = Math.min(h.ch.mp, h.mp + ex.manaPct * h.ch.mp);
    if (ex.stunMs)
      for (const x of reached(s, e)) stun(h, x, ex.stunMs, s.id);
    if (ex.impact && e) addImpact(h, e, ex.impact);
    if (ex.spread && e) {
      const others = aliveEnemies().filter((x) => x !== e);
      for (const d of [...h.dots]) {
        if (d.enemy !== e.i || d.kind !== ex.spread || d.until <= t) continue;
        for (const x of others)
          if (
            !h.dots.some(
              (y) => y.key === d.key && y.enemy === x.i && y.until > t,
            )
          )
            h.dots.push({ ...d, enemy: x.i, nextPulse: t + 1 });
      }
    }
  };

  /**
   * Uma skill que sai de graça e fora da vez (Era do Gelo): sem custo e sem recarga, e sem mexer
   * no que a skill em andamento guardou. `posture`: a fração da barra de Postura que ela tira.
   */
  const freeCast = (h: Hero, s: SkillDef, posture: number): void => {
    if (!h.alive) return;
    const keep = {
      bonus: h.castBonus,
      surge: h.surge,
      dump: h.dumpBonus,
      points: h.spendPoints,
      wide: h.spendWide,
      empower: h.empower,
    };
    h.castBonus = 0;
    h.surge = null;
    h.dumpBonus = 0;
    h.spendPoints = 0;
    h.spendWide = false;
    h.empower = 0;
    h.casts[s.id] = (h.casts[s.id] ?? 0) + 1;
    emit({ k: "lanca", a: who(h), s: s.id });
    resolve(h, s, undefined);
    const e = focus(h);
    if (posture > 0 && e)
      addImpact(
        h,
        e,
        (posture * e.postureMax) /
          ((1 + (h.input.talents?.impact ?? 0)) * (h.input.impactMult ?? 1)),
      );
    h.castBonus = keep.bonus;
    h.surge = keep.surge;
    h.dumpBonus = keep.dump;
    h.spendPoints = keep.points;
    h.spendWide = keep.wide;
    h.empower = keep.empower;
  };

  /** Tira até `count` efeitos negativos do herói e devolve os que saíram. */
  const purge = (q: Hero, count: number): HeroDebuff[] => {
    const out: HeroDebuff[] = [];
    for (const [k, d] of q.debuffs) {
      if (out.length >= count) break;
      if (d.until > t) {
        q.debuffs.delete(k);
        out.push(d);
      }
    }
    return out;
  };

  /**
   * A purificação de `h` em `q`: tira os efeitos e faz o que a skill e os nós dele acrescentam
   * (recurso por efeito tirado, imunidade, o efeito devolvido ao chefe, o Véu de Luz).
   */
  const cleanse = (
    h: Hero,
    s: SkillDef,
    eff: Extract<Effect, { type: "purificar" }>,
    q: Hero,
  ) => {
    const gone = purge(q, eff.count);
    if (gone.length === 0) return;
    if (eff.healPct) heal(q, eff.healPct * gone.length * maxHp(q), h);
    if (eff.resource) gainRes(h, eff.resource * gone.length);
    if (eff.immuneMs)
      for (const d of gone) q.immune.set(d.kind, t + eff.immuneMs / 1000);
    if (eff.returns && h.alive)
      for (const d of gone) {
        const from = d.by !== undefined ? enemies[d.by] : undefined;
        const x = from && from.alive ? from : focus(h);
        if (!x) continue;
        const per = heroHit(h, x, eff.returns.coefPerSec * pmOf(h), "sagrado", {
          canCrit: false,
          dot: !expected,
          skill: true,
        }).value;
        const key = `${s.id}:dot:devolvido`;
        h.dots = h.dots.filter((y) => !(y.key === key && y.enemy === x.i));
        h.dots.push({
          key,
          kind: "dot",
          perSec: per,
          until: t + eff.returns.durationMs / 1000,
          dur: eff.returns.durationMs / 1000,
          enemy: x.i,
          nextPulse: t + 1,
        });
      }
    const veil = h.input.talents?.purifyShield;
    if (veil && h.alive)
      lendShield(
        q,
        h,
        shieldOf(h, veil.coef),
        veil.seconds * shieldTimeOf(h),
        "veu-de-luz",
      );
  };

  /** Os efeitos da skill (no fim da conjuração, se tiver) e os ganchos que dependem do dano. */
  const resolve = (h: Hero, s: SkillDef, ally: Hero | undefined) => {
    const prevSource = source;
    source = s.id;
    try {
      resolveSkill(h, s, ally);
    } finally {
      source = prevSource;
    }
  };

  const resolveSkill = (h: Hero, s: SkillDef, ally: Hero | undefined) => {
    const e = tauntFoe(h, s) ?? focus(h);
    const ctx: Ctx = { landed: true };
    // O que a skill lê do alvo e do chefe vale como estava antes do golpe dela.
    const wasVulnerable = e !== null && e.vulnerableUntil > t;
    const breaksBefore = breaks;
    const prep = s.hooks?.find((k) => k.on === "preparo");
    const impactMult =
      prep && prep.on === "preparo" && bossPreparing() ? 1 + prep.more : 1;
    for (const eff of s.effects) applyEffect(h, s, eff, e, ally, ctx);
    // A primeira vez da skill na sala (`opener`): os efeitos a mais.
    const op = s.opener && !h.opened.has(s.id) ? s.opener : null;
    if (op) {
      h.opened.add(s.id);
      for (const eff of op.effects ?? []) applyEffect(h, s, eff, e, ally, ctx);
    }
    // Dia do Juízo: a skill de gasto variável que saiu com o recurso cheio deixa todos com o estado.
    const fs = h.input.talents?.fullSpend;
    if (fs && h.spendWide && s.resourceSpend)
      for (const x of aliveEnemies())
        mark_(h, x, fs.state, fs.seconds, fs.healPct ?? 0, s.id);
    for (const hook of s.hooks ?? []) {
      if (hook.on === "repete") {
        const again: Ctx = { landed: true, scale: hook.pct };
        for (const eff of s.effects)
          if (eff.type === "dano")
            applyEffect(h, s, eff, focus(h), ally, again);
      } else if (hook.on === "danoCura" && (ctx.dealt ?? 0) > 0) {
        if (hook.target === "grupo") {
          // Luz que Cura: a cura dividida em partes iguais entre os heróis vivos.
          const alive = aliveHeroes();
          for (const q of alive)
            heal(q, (ctx.dealt! * hook.pct) / alive.length, h);
          continue;
        }
        if (hook.target === "proprio") heal(h, ctx.dealt! * hook.pct, null);
        // Para o aliado com menos vida. O Predador sobe a fração; a Sanguessuga a traz para o herói.
        else
          leechHeal(
            h,
            ctx.dealt! *
              Math.max(hook.pct, h.input.talents?.predator?.pct ?? 0),
          );
      } else if (hook.on === "gasto" && h.spendPoints + 1e-9 >= hook.min) {
        for (const eff of hook.effects) applyEffect(h, s, eff, e, ally, ctx);
        if (hook.impact && ctx.landed && e) addImpact(h, e, hook.impact);
      } else if (hook.on === "abate" && e && !e.alive) {
        // Assassinato: a skill matou o alvo dela.
        if (hook.reset) h.cds.delete(s.id);
        if (hook.refund && h.lastSpent > 0 && h.input.resource) {
          const back = Math.min(h.lastSpent, h.input.resource.max - h.res);
          h.res += back;
          h.resSpent -= back;
        }
      } else if (hook.on === "alvoVulneravel" && wasVulnerable) {
        // Golpe Vital: o golpe em alvo Vulnerável devolve recurso.
        gainRes(h, hook.resource);
      }
    }
    for (const hook of s.hooks ?? []) {
      // Mistura: o estado que o herói pôs no alvo passa para os outros que a skill atinge.
      if (hook.on === "espalha" && e && ctx.landed) {
        const d = e.states.get(hook.state);
        if (d && d.until > t && d.by === who(h))
          for (const x of reached(s, e)) {
            if (x === e) continue;
            const cur = x.states.get(hook.state);
            if (!(cur && cur.until >= d.until))
              x.states.set(hook.state, { ...d });
            // Com `src`, os debuffs que essa skill dele pôs no alvo vão junto, com o tempo que
            // falta (no mesmo grupo continua valendo o mais forte de outro herói).
            if (hook.src)
              for (const [key, b] of e.debuffs) {
                if (b.src !== hook.src || b.by !== who(h) || !(b.until > t))
                  continue;
                const had = x.debuffs.get(key);
                if (
                  had &&
                  had.until > t &&
                  (had.by !== who(h) ? had.value > b.value : had.until >= b.until)
                )
                  continue;
                x.debuffs.set(key, { ...b });
              }
          }
      }
      // Derreter: a Carapaça do chefe cai como se a Postura tivesse quebrado.
      else if (hook.on === "derrete" && e && ctx.landed && e.input.armor)
        e.melted = true;
    }
    // Grande Explosão: os DoTs dele em quem a skill atingiu saem de uma vez e acabam.
    if (h.blast) {
      h.blast = false;
      for (const x of reached(s, e)) detonate(h, x, 1, true, true);
    }
    // O dano de fogo que vira vida (Pirotécnico): o da skill que queima.
    if (
      h.input.talents?.fireLeech &&
      (ctx.dealt ?? 0) > 0 &&
      s.effects.some((x) => x.type === "dot" && x.kind === "queimadura")
    )
      fireHeal(h, ctx.dealt!);
    if (s.impact && ctx.landed) {
      const wide = s.effects.some(
        (x) =>
          (x.type === "dano" || x.type === "atordoar") && x.targets === "area",
      );
      for (const x of wide ? aliveEnemies() : e ? [e] : [])
        addImpact(h, x, s.impact * impactMult);
    }
    // Golpe de Uma Polegada: a skill que quebrou a Postura volta sem recarga.
    if (breaks > breaksBefore && s.hooks?.some((k) => k.on === "quebra"))
      h.cds.delete(s.id);
    // O impacto a mais da primeira vez da skill na sala (`opener.impact`).
    if (op?.impact && ctx.landed) {
      const wide = [...s.effects, ...(op.effects ?? [])].some(
        (x) =>
          (x.type === "dano" || x.type === "atordoar") && x.targets === "area",
      );
      for (const x of wide ? aliveEnemies() : e ? [e] : [])
        addImpact(h, x, op.impact);
    }
    // Sintonia: o extra da escola da skill Sobrecarregada.
    if (h.surge) {
      const ex = h.input.resource?.streak?.extras?.[h.surge];
      if (ex) surgeExtra(h, s, e, ex);
    }
    if (s.hooks?.some((k) => k.on === "bonus" && k.when === "repetido"))
      h.repeats.set(s.id, (h.repeats.get(s.id) ?? 0) + 1);
    h.dumpBonus = 0;
    h.spendPoints = 0;
    h.spendWide = false;
    h.empower = 0;
    h.castRes = 0;
    h.lastSpent = 0;
    h.castBonus = 0;
    h.surge = null;
    h.blockedSince.delete(s.id);
  };

  /** Gasta, põe em recarga e dispara (ou começa a conjurar). */
  const doCast = (
    h: Hero,
    s: SkillDef,
    ally: Hero | undefined,
    cost: number,
  ) => {
    // Singularidade: com a mana cheia, a skill de escola e recarga longa gasta mais e sai mais forte.
    const of = h.input.talents?.overflow;
    const flood =
      of !== undefined &&
      s.school !== undefined &&
      (s.baseCooldownMs ?? s.cooldownMs) >= of.minCooldownMs &&
      h.mp + 1e-9 >= of.above * h.ch.mp;
    h.mp -= cost;
    h.castCost = cost;
    h.castBonus = 0;
    h.surge = null;
    if (of && flood) {
      h.mp = Math.max(0, h.mp - of.spend * h.ch.mp);
      h.castBonus += of.bonus;
    }
    // Sintonia: a sequência da mesma escola; a que completa a conta sai Sobrecarregada.
    const st = h.input.resource?.streak;
    if (st && s.school) {
      const n = streakNext(h, s.school);
      h.school = s.school;
      h.resGained += 1;
      if (n >= st.at) {
        h.res = 0;
        h.resSpent += st.at;
        h.castBonus += st.bonus;
        h.surge = s.school;
      } else h.res = n;
    }
    for (const hook of s.hooks ?? [])
      if (hook.on === "semCusto" && proc(h, `${s.id}:semCusto`, hook.chance))
        h.mp += cost;
    // Graça: com o recurso para pagar, a skill o gasta, vale mais e sai fora da recarga global.
    const emp =
      s.resourceEmpower &&
      h.input.resource &&
      h.res + 1e-9 >= s.resourceEmpower.cost
        ? s.resourceEmpower
        : null;
    h.empower = emp ? emp.bonus : 0;
    // Mãos Rápidas: com o recurso para pagar, a skill o gasta e a recarga fica como estava.
    const quick =
      h.input.resource !== undefined &&
      s.resourceRefresh !== undefined &&
      h.res + 1e-9 >= s.resourceRefresh;
    const loose = looseNow(h, s);
    if (h.input.resource) {
      // O golpe que gasta tudo ganha por ponto acima do mínimo (com o recurso preso, pelo que tem).
      h.dumpBonus = s.resourceDump
        ? s.resourceDump.perPoint * Math.max(0, h.res - s.resourceDump.above)
        : 0;
      // Gasto variável: os pontos inteiros que tem, até o teto; cheio, o Dia do Juízo acerta todos.
      // A cura num aliado gasta só os pontos que rendem nele.
      h.spendPoints = spendOf(h, s);
      const first = s.effects[0];
      if (
        s.resourceSpend &&
        first?.type === "cura" &&
        first.target === "aliado"
      ) {
        const q = ally ?? lowest(Infinity);
        if (q) h.spendPoints = healPoints(h, s, q);
      }
      h.spendWide =
        s.resourceSpend !== undefined &&
        h.input.talents?.fullSpend !== undefined &&
        h.res + 1e-9 >= h.input.resource.max;
      // Grande Explosão: com o recurso cheio, a skill gasta tudo e vale mais por ponto.
      const fd = h.input.talents?.fullDump;
      h.blast =
        fd !== undefined &&
        fd.skill === s.id &&
        h.res + 1e-9 >= h.input.resource.max;
      if (h.blast) h.castBonus += fd!.perPoint * h.res;
      const want = s.resourceDump || h.blast
        ? h.res
        : s.resourceSpend
          ? h.spendPoints
          : quick
            ? s.resourceRefresh!
            : emp
              ? emp.cost
              : loose
                ? 0
                : (s.resourceCost ?? 0);
      // O que a skill que gasta o recurso tinha na saída (Sangue Frio) e gastou (Assassinato).
      h.castRes = s.resourceDump || s.resourceSpend ? h.res : 0;
      const spent = h.resHoldUntil > t ? 0 : Math.min(h.res, want);
      h.res -= spent;
      h.resSpent += spent;
      h.lastSpent = spent;
      // Destilar: o recurso gasto vai pagando poções.
      if (h.input.talents?.distill) h.distilled += spent;
      gainRes(h, (s.resourceGain ?? 0) + resOn(h, "lancar"));
      // A skill que conta como golpes básicos para o recurso (Palma de Ferro).
      if (s.resourceHits) gainRes(h, s.resourceHits * resOn(h, "golpe"));
    }
    // Mil Palmas: com as esquivas contadas, o golpe da skill sai várias vezes.
    const combo = h.input.talents?.dodgeCombo;
    if (combo && h.comboReady && combo.skill === s.id) {
      h.comboReady = false;
      h.castBonus += combo.hits - 1;
    }
    const base = (s.baseCooldownMs ?? s.cooldownMs) / 1000;
    const cd = Math.max(
      cfg.cooldown.floorOfBase * base,
      (s.cooldownMs / 1000) *
        (1 - h.ch.cooldownCut) *
        (1 - (s.ownCooldownCut ?? 0)),
    );
    // Solvente Universal: em alvo Vulnerável a skill sai sem gastar o recurso, uma vez por janela.
    if (loose) h.looseAt = focus(h)?.vulnerableUntil ?? 0;
    if (quick) {
      // A recarga não começa (e a que estava correndo segue).
    } else if (s.charges && s.charges > 1) {
      // Cargas: usa uma pronta; ela volta depois das que já estão recarregando. A recarga da skill
      // é a da carga que volta primeiro.
      const list = h.charges.get(s.id) ?? [];
      while (list.length < s.charges) list.push(0);
      let at = list.findIndex((u) => u <= t);
      if (at < 0) at = list.indexOf(Math.min(...list));
      list[at] = Math.max(t, ...list.filter((u) => u > t)) + cd;
      h.charges.set(s.id, list);
      h.cds.set(s.id, Math.min(...list));
    } else h.cds.set(s.id, t + cd);
    h.gcd = emp ? 0 : cfg.skills.gcdMs / 1000;
    // Passo de Caça: depois de uma skill, o que falta para o próximo golpe básico cai uma fração.
    const sr = h.input.talents?.swingReset;
    if (sr && h.auto > 0) h.auto *= 1 - Math.min(1, sr);
    // Ira Divina: depois de N usos, o uso seguinte sai como a outra skill, sem custo de mana.
    const nc = h.input.talents?.nthCast;
    let out = s;
    if (nc && nc.skill === s.id) {
      if (h.nthCount >= nc.every) {
        h.nthCount = 0;
        h.mp += cost;
        out = nc.cast;
      } else h.nthCount++;
    }
    // Impacto Certo: em alvo Vulnerável a skill sai sem conjuração.
    const instant =
      out.vulnerable?.instant === true && (focus(h)?.vulnerableUntil ?? 0) > t;
    const castMs = instant ? 0 : (out.castMs ?? 0);
    h.casts[out.id] = (h.casts[out.id] ?? 0) + 1;
    emit({ k: "lanca", a: who(h), s: out.id });
    if (castMs && rec?.line && rec.line.length > 0)
      rec.line[rec.line.length - 1]!.c = Math.round(castMs / 100);
    if (castMs) h.casting = { skill: out, until: t + castMs / 1000, ally };
    else resolve(h, out, ally);
    // Condutor Vivo: a skill de recarga longa de um aliado devolve mana a quem mantém o buff de grupo.
    if (conductors.length > 0) {
      const long = s.baseCooldownMs ?? s.cooldownMs;
      for (const p of conductors) {
        const cm = p.input.talents!.castMana!;
        if (p === h || !p.alive || long < cm.minCooldownMs) continue;
        const b = partyBuffs.get(cm.group);
        if (b && b.until > t && b.by === p.i)
          p.mp = Math.min(p.ch.mp, p.mp + cm.pct * p.ch.mp);
      }
    }
    // Era do Gelo: a cada tantas skills da escola, a outra skill sai de graça.
    const sc = h.input.talents?.schoolCast;
    if (sc && s.school === sc.school && ++h.schoolCount >= sc.every) {
      h.schoolCount = 0;
      freeCast(h, sc.cast, sc.posture ?? 0);
    }
  };

  /** A skill tem o que fazer? (HoT que já acumulou o máximo em todos; ninguém para reviver.) */
  const pickAlly = (
    h: Hero,
    s: SkillDef,
    ally: Hero | undefined,
  ): { ok: boolean; ally?: Hero } => {
    const first = s.effects[0];
    if (first && first.type === "buff" && first.aura) {
      const on = (eff: Effect): boolean => {
        if (eff.type !== "buff" || !eff.aura) return false;
        const key = eff.group ?? s.id + ":" + eff.stat;
        // O de um aliado só está em quem o recebeu: vale enquanto esse herói vive.
        if (eff.target === "aliado")
          return heroes.some((q) => {
            const x = q.alive ? q.buffs.get(key) : undefined;
            return x !== undefined && x.aura === true && x.by === h.i;
          });
        const b = (eff.target === "grupo" ? partyBuffs : h.buffs).get(key);
        return b !== undefined && b.aura === true && b.by === h.i;
      };
      if (s.effects.every(on)) return { ok: false };
    }
    // A Casca sem prazo (Ancião) não sai de novo enquanto está em alguém vivo.
    if (
      first &&
      first.type === "espinhos" &&
      first.aura &&
      heroes.some(
        (q) =>
          q.alive &&
          q.thorns !== null &&
          q.thorns.by === h &&
          q.thorns.aura &&
          q.thorns.src === s.id,
      )
    )
      return { ok: false };
    for (const eff of s.effects) {
      if (eff.type === "reviver" && !fallen()) return { ok: false };
      if (eff.type === "pocao" && !canThrow(h)) return { ok: false };
      // A poção arremessada num aliado nunca é nele mesmo: sem alvo, vai em quem tem menos vida.
      if (
        eff.type === "pocao" &&
        eff.target === "aliado" &&
        (!ally || ally === h)
      ) {
        let best: Hero | null = null;
        for (const q of heroes)
          if (q.alive && q !== h && (!best || ratio(q) < ratio(best))) best = q;
        if (!best) return { ok: false };
        ally = best;
      }
      if (eff.type === "hot" && eff.target === "aliado") {
        const cap = hotCap(h, eff);
        const key = `${s.id}:hot:${eff.coefMatkPerSec ?? 0}:${eff.pctMaxHpPerSec ?? 0}`;
        const count = (q: Hero) =>
          q.hots.filter((x) => x.key === key && x.src === h && x.until > t)
            .length;
        const below = conditions(s).find((c) => c.kind === "aliadoAbaixo");
        const limit = below && below.kind === "aliadoAbaixo" ? below.pct : 1;
        if (!ally || count(ally) >= cap) {
          let best: Hero | null = null;
          for (const q of heroes)
            if (q.alive && count(q) < cap && ratio(q) < limit)
              if (!best || ratio(q) < ratio(best)) best = q;
          if (!best) return { ok: false };
          ally = best;
        }
      }
    }
    return ally ? { ok: true, ally } : { ok: true };
  };

  // -------------------------------------------------------------- laço

  while (
    t < opts.maxSeconds &&
    enemies.some((e) => e.alive) &&
    heroes.some((h) => h.alive)
  ) {
    const alive = aliveHeroes();

    // Os efeitos que ficaram para depois (`depois`): saem na hora marcada, se quem lançou está vivo.
    if (pending.length > 0)
      for (let i = pending.length - 1; i >= 0; i--) {
        const p = pending[i]!;
        if (p.at > t + 1e-9) continue;
        pending.splice(i, 1);
        if (!p.by.alive) continue;
        for (const eff of p.effects)
          applyEffect(p.by, p.skill, eff, focus(p.by), undefined, {
            landed: true,
          });
      }

    // Alvo de cada inimigo: provocação; senão quem passar de 110% da ameaça do alvo atual.
    for (const e of enemies) {
      if (!e.alive) continue;
      if (e.forced && e.forcedUntil > t && e.forced.alive) e.target = e.forced;
      else {
        // D65 (27/11/2026): com a ameaça zerada (o começo de cada sala), abre quem chama mais atenção
        // — o multiplicador de ameaça da classe com a VIT: o tanque; sem tanque, o suporte; empate, a
        // ordem — e não o 1º da lista, que no jogo é quem criou o grupo. Antes o mago que criava o
        // grupo levava o 1º golpe de todos os monstros de cada sala, antes de o tanque agir.
        let best = alive[0]!;
        for (const q of alive) if (q.ch.threat > best.ch.threat) best = q;
        for (const q of alive) if (q.threat[e.i]! > best.threat[e.i]!) best = q;
        if (
          !e.target ||
          !e.target.alive ||
          best.threat[e.i]! > cfg.threat.switchAt * e.target.threat[e.i]!
        )
          e.target = best;
      }
    }

    // Cataclismo: fração do HP máximo de cada herói, dano verdadeiro, a cada N s. D89: cada pulso tira
    // `growth` a mais que o anterior (a marca na tela é a mesma conta), até ninguém ficar de pé.
    let wiped = false;
    for (const e of enemies) {
      const c = e.input.cataclysm;
      if (!e.alive || !c || t < c.atSeconds) continue;
      if (Math.trunc(t / DT) % Math.trunc(c.everySeconds / DT) !== 0) continue;
      const n = ++e.cataclysms;
      if (rec) emit({ k: "cataclismo", a: FOE_BASE + e.i, n });
      const pct = c.pct + (c.growth ?? 0) * (n - 1);
      for (const q of heroes) {
        if (!q.alive) continue;
        q.taken += Math.max(0, Math.min(pct * maxHp(q), q.hp));
        q.hp -= pct * maxHp(q);
        if (q.hp <= 0) die(q, "cataclismo");
      }
      if (!heroes.some((q) => q.alive)) wiped = true;
    }
    if (wiped) break;

    // Ações dos inimigos (atordoado não age; lentidão atrasa os relógios).
    for (const e of [...enemies]) {
      if (!e.alive || !e.target) continue;
      if (e.stunnedUntil > t || e.vulnerableUntil > t) continue;
      // Fase 2 (desde o 150): mais dano e intervalos menores abaixo do limiar.
      const ph = e.input.phase;
      if (ph && !e.inPhase && e.hp <= ph.at * e.input.hp) {
        e.inPhase = true;
        announce(e, "fase");
      }
      const dmg = e.inPhase && ph ? ph.damageMult : 1;
      const tick = e.inPhase && ph ? DT / ph.intervalMult : DT;
      const pace = tick * prod(active(e.debuffs, "velocidade"));
      e.autoTimer -= pace;
      if (e.autoTimer <= 0) {
        hurt(e.target, e, e.input.autoRaw * dmg, {
          magic: e.input.magicAuto ?? false,
        });
        e.autoTimer += 1 / e.input.attacksPerSecond;
      }
      if (e.input.buster) {
        e.busterTimer -= tick;
        warn(e, "golpe-pesado", e.busterTimer, tick, e.target);
        // Previdência: no primeiro Golpe Pesado anunciado, o alvo já recebe o escudo.
        if (
          foreseers.length > 0 &&
          e.busterTimer <= cfg.monsters.warningSeconds &&
          e.target.alive
        )
          for (const p of foreseers) {
            const fs = p.input.talents!.foresight!;
            if (p.foresightUsed || !p.alive) continue;
            p.foresightUsed = true;
            lendShield(
              e.target,
              p,
              shieldOf(p, fs.coef),
              fs.seconds * shieldTimeOf(p),
              "previdencia",
              true,
            );
          }
        if (e.busterTimer <= 0) {
          if (e.target.alive) {
            announce(e, "golpe-pesado", e.target);
            foeSource = "golpe-pesado";
            hurt(e.target, e, e.input.autoRaw * e.input.buster.mult * dmg, {
              certeiro: true,
            });
            foeSource = "golpe";
          }
          e.busterTimer += e.input.buster.everySeconds;
        }
      }
      // Barreira Divina: a cada golpe em todos anunciado (o Pulso, o Talho e, desde a Fase 4, a
      // Conjuração), o grupo recebe um escudo (recarga própria).
      const raiseBarriers = () => {
        for (const p of barriers) {
          const bd = p.input.talents!.barrier!;
          if (!p.alive || p.barrierAt > t) continue;
          p.barrierAt = t + bd.cooldown;
          for (const q of aliveHeroes())
            lendShield(
              q,
              p,
              shieldOf(p, bd.coef),
              bd.seconds * shieldTimeOf(p),
              "barreira-divina",
            );
        }
      };
      if (e.input.pulse) {
        // Fase 4: um golpe grande de cada vez. O Pulso que ainda não avisou espera a folga depois
        // da Marca ou da Conjuração em preparo; o que já avisou cai como avisou.
        if (e.pulseTimer > cfg.monsters.warningSeconds)
          e.pulseTimer = spaced(e, "pulso", e.pulseTimer);
        e.pulseTimer -= tick;
        warn(
          e,
          (e.input.pulse.magic ?? true) ? "pulso" : "talho",
          e.pulseTimer,
          tick,
        );
        if (barriers.length > 0 && e.pulseTimer <= cfg.monsters.warningSeconds)
          raiseBarriers();
        if (e.pulseTimer <= 0) {
          const magicPulse = e.input.pulse.magic ?? true;
          const name = magicPulse ? "pulso" : "talho";
          announce(e, name);
          foeSource = name;
          for (const q of heroes)
            if (q.alive)
              hurt(q, e, e.input.pulse.raw * dmg, { magic: magicPulse });
          foeSource = "golpe";
          e.pulseTimer += e.input.pulse.everySeconds;
        }
      }
      // (o espaçamento dos golpes grandes está em `spaced`, acima do laço dos inimigos)
      const pickNonTank = (skip: readonly Hero[] = []): Hero | null => {
        const pool = heroes.filter(
          (q) => q.alive && q.input.role !== "tanque" && !skip.includes(q),
        );
        if (pool.length === 0) return null;
        return expected
          ? pool[e.pick++ % pool.length]!
          : pool[Math.floor(rnd() * pool.length)]!;
      };
      const cu = e.input.curse;
      if (cu) {
        e.curseTimer -= tick;
        warn(e, cu.kind ?? "maldicao", e.curseTimer, tick);
        if (e.curseTimer <= 0) {
          const kind: BossDot = cu.kind ?? "maldicao";
          const hit: Hero[] = [];
          if (cu.targets === "grupo")
            hit.push(...heroes.filter((q) => q.alive));
          else
            for (let k = 0; k < (cu.targets ?? 1); k++) {
              const q = pickNonTank(hit);
              if (q) hit.push(q);
            }
          if (hit.length > 0)
            announce(e, kind, hit.length === 1 ? hit[0] : undefined);
          const raw = cu.rawPerSecond !== undefined;
          for (const q of hit) {
            // Imunizar: o efeito que acabou de ser tirado não pega de novo.
            if (immuneTo(q, kind)) continue;
            q.debuffs.set(kind, {
              kind,
              until: t + cu.maxSeconds * effectTime(q),
              // A fase 2 vale no DoT como no golpe (o bruto; a fração do HP fica como era).
              value: raw ? cu.rawPerSecond! * dmg : (cu.pctPerSecond ?? 0),
              by: e.i,
              ...(raw ? { raw: true, magic: cu.magic ?? true } : {}),
            });
          }
          e.curseTimer += cu.everySeconds;
        }
      }
      const md = e.input.manaDrain;
      if (md) {
        e.drainTimer -= tick;
        warn(e, "dreno", e.drainTimer, tick);
        if (e.drainTimer <= 0) {
          announce(e, "dreno");
          for (const q of heroes)
            if (
              q.alive &&
              CASTERS.has(q.input.cls) &&
              !immuneTo(q, "drenar")
            )
              q.debuffs.set("drenar", {
                kind: "drenar",
                until: t + md.durationSeconds * effectTime(q),
                value: md.pctPerSecond,
                from: e.i,
              });
          e.drainTimer += md.everySeconds;
        }
      }
      const ca = e.input.charge;
      if (ca) {
        if (e.chargeTimer > cfg.monsters.warningSeconds)
          e.chargeTimer = spaced(e, "investida", e.chargeTimer);
        e.chargeTimer -= tick;
        // Fase 4: o alvo é escolhido quando a janela abre — o aviso diz quem é e o grupo responde.
        if (
          e.chargeTimer <= cfg.monsters.warningSeconds &&
          !(e.chargeTarget && e.chargeTarget.alive)
        )
          e.chargeTarget = pickNonTank();
        warn(e, "investida", e.chargeTimer, tick, e.chargeTarget);
        if (e.chargeTimer <= 0) {
          const q = e.chargeTarget;
          if (q && q.alive) {
            announce(e, "investida", q);
            foeSource = "investida";
            hurt(q, e, e.input.autoRaw * ca.mult * dmg);
            foeSource = "golpe";
          }
          e.chargeTarget = null;
          e.chargeTimer += ca.everySeconds;
        }
      }
      // Marca de Execução (Fase 4): marca um não tanque e, passado o prazo, o golpe cai nele. O
      // marcado que cai antes leva a marca junto (ela não troca de alvo).
      const ex = e.input.execution;
      if (ex) {
        if (!e.execPicked) e.execTimer = spaced(e, "marca", e.execTimer);
        e.execTimer -= tick;
        if (e.execTimer <= ex.delaySeconds && !e.execPicked) {
          e.execPicked = true;
          e.execTarget = pickNonTank();
        }
        if (e.execTarget)
          warn(e, "marca", e.execTimer, tick, e.execTarget, ex.delaySeconds);
        if (e.execTimer <= 0) {
          const q = e.execTarget;
          if (q && q.alive) {
            announce(e, "marca", q);
            foeSource = "marca";
            hurt(q, e, e.input.autoRaw * ex.mult * dmg);
            foeSource = "golpe";
          }
          e.execTarget = null;
          e.execPicked = false;
          e.warned.delete("marca");
          e.execTimer += ex.everySeconds;
        }
      }
      // Conjuração (Fase 4): prepara à vista de todos; se terminar, dano no grupo inteiro.
      const cj = e.input.conjure;
      if (cj) {
        if (e.conjTimer > cj.castSeconds)
          e.conjTimer = spaced(e, "conjuracao", e.conjTimer);
        e.conjTimer -= tick;
        warn(e, "conjuracao", e.conjTimer, tick, null, cj.castSeconds);
        if (barriers.length > 0 && e.conjTimer <= cfg.monsters.warningSeconds)
          raiseBarriers();
        if (e.conjTimer <= 0) {
          announce(e, "conjuracao");
          foeSource = "conjuracao";
          for (const q of heroes)
            if (q.alive) hurt(q, e, cj.raw * dmg, { magic: cj.magic ?? true });
          foeSource = "golpe";
          e.conjTimer += cj.everySeconds;
        }
      }
      // Peste (Fase 4): mais uma camada em quem já a carrega; sem ninguém, começa num não tanque.
      const pl = e.input.plague;
      if (pl) {
        e.plagueTimer -= tick;
        warn(e, "peste", e.plagueTimer, tick);
        if (e.plagueTimer <= 0) {
          const carrier = heroes.find((q) => {
            const d = q.alive ? q.debuffs.get("peste") : undefined;
            return d !== undefined && d.until > t && d.by === e.i;
          });
          const q = carrier ?? pickNonTank();
          // Imunizar: o efeito que acabou de ser tirado não pega de novo.
          if (q && !immuneTo(q, "peste")) {
            announce(e, "peste", q);
            const cur = carrier ? q.debuffs.get("peste") : undefined;
            q.debuffs.set("peste", {
              kind: "peste",
              until: t + pl.seconds * effectTime(q),
              value: pl.rawPerSecond * dmg,
              by: e.i,
              raw: true,
              magic: pl.magic ?? true,
              stacks: Math.min(pl.maxStacks, (cur?.stacks ?? 0) + 1),
              jump: pl.seconds,
            });
          }
          e.plagueTimer += pl.everySeconds;
        }
      }
      const su = e.input.summon;
      if (su) {
        e.summonTimer -= tick;
        warn(e, "invocacao", e.summonTimer, tick);
        if (e.summonTimer <= 0) {
          announce(e, "invocacao");
          const prey: Hero[] = [];
          const preyPool = heroes.filter(
            (q) => q.alive && q.input.role !== "tanque",
          ).length;
          for (let k = 0; k < su.count; k++) {
            const add = newEnemy(su.minion, enemies.length);
            // Muralha de Espinhos: os invocados nascem presos.
            for (const p of rooters)
              if (p.alive)
                stun(
                  p,
                  add,
                  p.input.talents!.summonRoot! * 1000,
                  "muralha-de-espinhos",
                );
            // D71: nasce no pescoço de um não tanque (um para cada, depois repete); fica nele até alguém
            // passar a ameaça (o tanque puxa com ameaça em área ou provocação).
            if (su.hunt) {
              if (prey.length >= preyPool) prey.length = 0;
              const q = pickNonTank(prey);
              if (q) {
                prey.push(q);
                add.target = q;
              }
            }
            enemies.push(add);
            for (const q of heroes) q.threat.push(0);
          }
          e.summonTimer += su.everySeconds;
        }
      }
      const fp = e.input.finalPhase;
      if (fp && e.hp <= fp.at * e.input.hp) {
        e.finalTimer -= tick;
        if (e.finalTimer <= 0) {
          for (const q of heroes) {
            if (!q.alive) continue;
            q.taken += Math.max(0, Math.min(fp.pct * maxHp(q), q.hp));
            q.hp -= fp.pct * maxHp(q);
            if (q.hp <= 0) die(q, "mecanica");
          }
          e.finalTimer += fp.everySeconds;
        }
      }
    }
    if (!heroes.some((q) => q.alive)) break;

    // Purificações periódicas do grupo (Santuário).
    for (const p of partyPurges)
      if (p.until > t && p.next <= t) {
        for (const q of aliveHeroes()) cleanse(p.by, p.skill, p.eff, q);
        p.next += p.every;
      }

    // Heróis.
    for (const h of heroes) {
      if (!h.alive) continue;
      const ch = h.ch;
      // Seiva: o recurso contado é o número de efeitos vivos do herói agora.
      const counted = h.input.resource;
      if (counted?.counts) {
        const next = Math.min(counted.max, ownEffects(h));
        if (next > h.res) h.resGained += next - h.res;
        else h.resSpent += h.res - next;
        h.res = next;
      }
      // Fim do Frenesi: o recurso zera e os golpes básicos seguintes não o enchem.
      const fz = h.input.talents?.frenzy;
      if (fz && h.frenzyUntil > 0 && h.frenzyUntil <= t) {
        h.frenzyUntil = 0;
        h.res = 0;
        h.resLockHits = fz.lockHits;
      }
      if (h.hp > maxHp(h)) h.hp = maxHp(h);
      // Peste (Fase 4): acabou sem ser purificada — pula para o próximo herói vivo, com as camadas.
      const pest = h.debuffs.get("peste");
      if (pest && pest.until <= t) {
        h.debuffs.delete("peste");
        const from = enemies[pest.by ?? 0];
        if (from?.alive && pest.jump) {
          const at = heroes.indexOf(h);
          for (let k = 1; k < heroes.length; k++) {
            const q = heroes[(at + k) % heroes.length]!;
            if (!q.alive || immuneTo(q, "peste")) continue;
            q.debuffs.set("peste", {
              ...pest,
              until: t + pest.jump * effectTime(q),
            });
            break;
          }
        }
      }
      // Serenidade: ao acabar, o Vazio apaga parte da dívida; passado o prazo lento, some.
      const calm = h.serenity;
      if (calm && !calm.done && calm.until <= t) {
        calm.done = true;
        if (calm.purge > 0 && h.debt > 0) {
          const cut = h.debt * Math.min(1, calm.purge);
          h.debtRate *= 1 - cut / h.debt;
          h.debt -= cut;
          h.debtPurged += cut;
        }
      }
      if (calm && calm.done && calm.slowUntil <= t) h.serenity = null;
      // Dano Adiado: a dívida cobra por segundo, direto da vida (as defesas já valeram no golpe).
      if (h.debt > 0) {
        const pay = Math.min(h.debt, h.debtRate * DT);
        h.debt -= pay;
        if (h.debt < 1e-6) h.debt = 0;
        h.debtPaid += pay;
        const by = enemies[h.debtBy] ?? enemies[0]!;
        add(FOE_BASE + by.i, who(h), "divida", pay, false, false, {
          dot: "dot",
        });
        h.taken += Math.max(0, Math.min(pay, h.hp));
        h.hp -= pay;
        if (h.hp <= 0) {
          if (!(h.ward && wardSaves(h)) && !(partyWard && groupWard(h)))
            die(h, "golpe");
          if (!h.alive) continue;
        }
      }
      // Maldição e Drenar Mana: por segundo, até acabar ou ser purificado.
      for (const d of h.debuffs.values()) {
        if (d.until <= t) continue;
        if (BOSS_DOTS.has(d.kind)) {
          const by = enemies[d.by ?? 0] ?? enemies[0]!;
          const dk = DOT_KIND[d.kind] ?? "dot";
          if (d.raw) {
            // D71: o golpe bruto do DoT, cortado como um golpe (DEF ou MDEF, nível, reduções, escudos).
            foeSource = d.kind;
            hurt(h, by, d.value * (d.stacks ?? 1) * DT, {
              magic: d.magic ?? true,
              dot: dk,
            });
            foeSource = "golpe";
          } else {
            const v = d.value * maxHp(h) * DT;
            add(FOE_BASE + by.i, who(h), d.kind, v, false, false, { dot: dk });
            h.taken += Math.max(0, Math.min(v, h.hp));
            h.hp -= v;
          }
          if (!h.alive) break;
        } else if (d.kind === "drenar")
          h.mp = Math.max(0, h.mp - d.value * ch.mp * DT);
      }
      if (!h.alive) continue;
      if (h.hp <= 0) {
        die(h, "mecanica");
        continue;
      }
      // Ressurgir: com o recurso para pagar e um aliado caído, levanta-o (uma vez por luta).
      const rv = h.input.talents?.revive;
      if (rv && !h.reviveUsed && h.res + 1e-9 >= rv.cost) {
        const q = fallen();
        if (q) {
          h.reviveUsed = true;
          h.res -= rv.cost;
          h.resSpent += rv.cost;
          h.casts.ressurgir = (h.casts.ressurgir ?? 0) + 1;
          emit({ k: "lanca", a: who(h), s: "ressurgir" });
          raise(q, rv.hpPct);
        }
      }
      // Milagre: uma vez por luta, com o grupo vivo inteiro com a vida baixa, cura todos.
      const mi = h.input.talents?.miracle;
      if (mi && !h.miracleUsed) {
        const alive = aliveHeroes();
        if (alive.every((q) => ratio(q) < mi.below)) {
          h.miracleUsed = true;
          h.casts.milagre = (h.casts.milagre ?? 0) + 1;
          emit({ k: "lanca", a: who(h), s: "milagre" });
          source = "milagre";
          for (const q of alive) heal(q, mi.pct * maxHp(q) * healMult(h), h);
          source = "auto";
        }
      }
      // Escudo Residual: o escudo que acabou sem ser gasto devolve parte da mana a quem o pôs.
      if (h.shieldCost > 0 && h.shieldUntil <= t) {
        const by = h.shieldBy;
        const back = by?.input.talents?.shieldRefund;
        if (by && by.alive && back && h.shield > 0 && h.shieldFull > 0)
          by.mp = Math.min(
            by.ch.mp,
            by.mp + h.shieldCost * back * Math.min(1, h.shield / h.shieldFull),
          );
        h.shieldCost = 0;
      }
      const regen =
        ch.mp * cfg.regen.mpPctPerSecond +
        cfg.regen.mpPerIntPerSecond * ch.attrs.INT +
        ch.mp *
          sum(
            active(partyBuffs, "regenManaPct").filter(
              (b) => !(b.selfless && b.by === h.i),
            ),
          );
      h.mp = Math.min(ch.mp, h.mp + regen * DT);
      // Calor: cada inimigo vivo com um DoT do tipo, deste herói, devolve mana.
      const dm = h.input.talents?.dotMana;
      if (dm) {
        const lit = new Set<number>();
        for (const d of h.dots)
          if (d.kind === dm.kind && d.until > t && enemies[d.enemy]?.alive)
            lit.add(d.enemy);
        if (lit.size > 0)
          h.mp = Math.min(ch.mp, h.mp + lit.size * dm.pct * ch.mp * DT);
      }
      // A regeneração da VIT (27/11/2026) soma com a dos buffs.
      const hpRegen = buffOf(h, "regenVidaPct") + (ch.hpRegenPct ?? 0);
      if (hpRegen > 0) heal(h, maxHp(h) * hpRegen * DT, null);
      // Efeito Colateral: quem tomou o Elixir perde vida por segundo; não morre disso.
      if (bleeders) {
        const drip = buffOf(h, "sangria");
        if (drip > 0) {
          const lost = Math.min(drip * maxHp(h) * DT, Math.max(0, h.hp - 1));
          h.hp -= lost;
          h.taken += lost;
        }
      }

      if (h.manaShield && h.manaShield.until <= t) {
        const ms = h.manaShield;
        h.mp = Math.min(ch.mp, h.mp + ms.spent * ms.refund);
        h.manaShield = null;
        // Implosão: a mana que o escudo gastou volta como dano em todos os inimigos.
        if (ms.burst && ms.spent > 0) {
          source = ms.src ?? "escudo-de-mana";
          for (const x of aliveEnemies()) deal(h, x, ms.spent * ms.burst);
          source = "auto";
        }
      }

      const sown: Hot[] = [];
      const kept = { over: 0, cap: 0, by: null as Hero | null };
      h.hots = h.hots.filter((x) => {
        if (x.until > t) {
          // Renovo: a cura que ainda não começou espera.
          if (!started(x)) return true;
          source = x.key.split(":")[0]!;
          flowing = true;
          const over = heal(
            h,
            (x.perSec + x.pctMaxHpPerSec * maxHp(h)) * DT,
            x.src,
          );
          flowing = false;
          source = "auto";
          // Raízes Fundas: o que sobrou num alvo de vida cheia fica guardado.
          // Dívida Partilhada: a cura contínua que sobraria no monge apaga dívida.
          const owed = h.input.talents?.debtHot;
          if (owed && over > 0 && h.debt > 0) {
            const cut = Math.min(h.debt, over * owed);
            h.debtRate *= 1 - cut / h.debt;
            h.debt -= cut;
            h.debtPurged += cut;
          }
          const bank = x.src.input.talents?.hotBank;
          if (bank && x.src.alive) {
            kept.over += over;
            kept.cap += (x.perSec + x.pctMaxHpPerSec * maxHp(h)) * bank.seconds;
            kept.by = x.src;
          }
          return true;
        }
        // Semear: a que acabou pula (depois do laço: a lista está sendo percorrida).
        if (x.reseed) sown.push(x);
        return false;
      });
      if (kept.by) {
        h.bank = Math.min(h.bank + kept.over, Math.max(h.bank, kept.cap));
        h.bankBy = kept.by;
      }
      for (const x of sown) reseed(x);
      // Coração do Bosque: com o recurso alto, o herói pulsa uma cura em todos.
      const beat = h.input.talents?.hotPulse;
      if (beat && h.res + 1e-9 >= beat.min && h.pulseAt <= t + 1e-9) {
        h.pulseAt = t + beat.every;
        const amount =
          beat.coef *
          healPower(h) *
          powerOf(h) *
          pmOf(h) *
          (healMult(h) + (h.input.hotBonus ?? 0));
        source = "coracao-do-bosque";
        flowing = true;
        for (const q of aliveHeroes()) heal(q, amount, h);
        flowing = false;
        source = "auto";
      }

      h.potCd -= DT;
      h.mpCd -= DT;
      // Alquimista: o que as poções deste herói valem a mais, a recarga delas e o estoque.
      let potVal = 1;
      let potCdMult = 1;
      let potFree = false;
      let potNoCd = 0;
      const ptl = h.input.talents;
      if (ptl?.potionSelf) potVal += ptl.potionSelf;
      if (ptl?.potionHaste) potCdMult /= 1 + ptl.potionHaste;
      for (const p of pharmacists)
        if (p !== h && p.alive) {
          const pa = p.input.talents!.potionAura!;
          potVal += pa.value;
          potCdMult *= 1 - pa.cooldown;
          break;
        }
      if (potionBuffs) {
        potVal += buffOf(h, "pocaoValor");
        potNoCd = buffOf(h, "pocaoSemRecarga");
        potFree = buffOf(h, "pocaoGratis") > 0;
      }
      const hasHp = h.hpPots === null ? h.pots > 0 : h.hpPots > 0;
      const hasMp = h.mpPots === null ? h.pots > 0 : h.mpPots > 0;
      const potRule = cfg.potions.cooldownRule ?? "compartilhada";
      if (potRule === "separada") {
        // Cada poção do cinto com a sua recarga: a de mana não espera a de vida.
        const at = h.input.potionAt ?? { hp: 0.5, mp: 0.3 };
        if (h.potCd <= 0 && hasHp && ratio(h) < at.hp) {
          const before = h.hp;
          source = "pocao";
          heal(h, h.input.potions.hp * (ch.potionMult ?? 1) * potVal, null);
          source = "auto";
          emit({ k: "pocao", a: who(h), v: Math.round(h.hp - before) });
          if (!potFree) spendHpPotion(h);
          if (recyclers) recycle();
          h.potCd =
            potNoCd > 0
              ? 0
              : ((h.input.potions.hpCooldownMs ?? cfg.potions.cooldownMs) /
                  1000) *
                potCdMult;
        }
        const stillMp = h.mpPots === null ? h.pots > 0 : h.mpPots > 0;
        if (h.mpCd <= 0 && stillMp && h.mp / ch.mp < at.mp) {
          const before = h.mp;
          h.mp = Math.min(
            ch.mp,
            h.mp + h.input.potions.mp * (ch.manaPotionMult ?? 1) * potVal,
          );
          emit({
            k: "pocao",
            a: who(h),
            v: Math.round(h.mp - before),
            mana: true,
          });
          if (!potFree) {
            h.pots--;
            if (h.mpPots !== null) h.mpPots--;
            h.potionsUsed++;
            h.mpPotions++;
          }
          if (recyclers) recycle();
          h.mpCd =
            potNoCd >= 2
              ? 0
              : ((h.input.potions.mpCooldownMs ?? cfg.potions.cooldownMs) /
                  1000) *
                potCdMult;
        }
      } else if (h.potCd <= 0 && (hasHp || hasMp)) {
        const at = h.input.potionAt ?? { hp: 0.5, mp: 0.3 };
        // D46: mana crítica passa na frente (só para quem bebe mana; a vida não pode estar crítica).
        const crit = cfg.potions.manaCritical;
        const wantsMp = hasMp && h.mp / ch.mp < at.mp;
        const manaFirst =
          (hasMp &&
            h.mp / ch.mp < Math.min(crit.mpBelow, at.mp) &&
            ratio(h) >= crit.hpAbove) ||
          // `alterna`: as duas abaixo do limite e a última foi de vida: agora é a de mana.
          (potRule === "alterna" &&
            wantsMp &&
            h.lastPot === "hp" &&
            ratio(h) >= crit.hpAbove);
        if (!manaFirst && ratio(h) < at.hp && hasHp) {
          h.lastPot = "hp";
          const before = h.hp;
          source = "pocao";
          heal(h, h.input.potions.hp * (ch.potionMult ?? 1) * potVal, null);
          source = "auto";
          emit({ k: "pocao", a: who(h), v: Math.round(h.hp - before) });
          if (!potFree) spendHpPotion(h);
          if (recyclers) recycle();
          h.potCd =
            potNoCd > 0
              ? 0
              : ((h.input.potions.hpCooldownMs ?? cfg.potions.cooldownMs) /
                  1000) *
                potCdMult;
        } else if (h.mp / ch.mp < at.mp && hasMp) {
          h.lastPot = "mp";
          const before = h.mp;
          h.mp = Math.min(
            ch.mp,
            h.mp + h.input.potions.mp * (ch.manaPotionMult ?? 1) * potVal,
          );
          emit({
            k: "pocao",
            a: who(h),
            v: Math.round(h.mp - before),
            mana: true,
          });
          if (!potFree) {
            h.pots--;
            if (h.mpPots !== null) h.mpPots--;
            h.potionsUsed++;
            h.mpPotions++;
          }
          if (recyclers) recycle();
          h.potCd =
            potNoCd >= 2
              ? 0
              : ((h.input.potions.mpCooldownMs ?? cfg.potions.cooldownMs) /
                  1000) *
                potCdMult;
        }
      }

      if (h.casting) {
        if (h.casting.until <= t) {
          const c = h.casting;
          h.casting = null;
          resolve(h, c.skill, c.ally);
        }
      } else {
        h.auto -= DT;
        if (h.auto <= 0) {
          const e = focus(h);
          if (e) basicAttack(h, e);
          // Canto da Fera: o golpe básico sai mais rápido enquanto o buff dura.
          // Vento a Favor: com o Ímpeto valendo no grupo, o mesmo valor em velocidade de ataque.
          const wind = h.input.talents?.impetoHaste ? impetoOf(h) : 0;
          h.auto +=
            1 /
            (hasteBuffs || wind > 0
              ? ch.attacksPerSecond *
                (1 + (hasteBuffs ? buffOf(h, "velocidadeAtaque") : 0) + wind)
              : ch.attacksPerSecond);
        }
      }

      h.dots = h.dots.filter((x) => {
        if (x.until <= t) {
          // O `until` zerado é o DoT que a Praga Viva tirou do lugar: não acabou, não dispara.
          if (x.end && x.until > 0) dotEnd(h, x);
          return false;
        }
        const e = enemies[x.enemy];
        if (e && e.alive) {
          source = x.key.split(":")[0]!;
          const dealt = deal(
            h,
            e,
            x.perSec *
              DT *
              (x.kind === "veneno" ? poisonMult(h, e) : 1) *
              (dotHastes && e.dotHasteUntil > t
                ? h === e.dotHasteBy
                  ? e.dotHaste
                  : 1 + (e.dotHaste - 1) * e.dotHasteAllies
                : 1),
            { dot: x.kind },
          );
          if (x.auto) h.autoDamage += dealt;
          // Pirotécnico: parte do dano da queimadura vira vida em quem a pôs.
          if (x.kind === "queimadura" && h.input.talents?.fireLeech) {
            flowing = true;
            fireHeal(h, dealt);
            flowing = false;
          }
          if (x.threatMult)
            gainThreat(h, e, dealt * h.ch.threat * (x.threatMult - 1));
          if (x.selfHeal) {
            flowing = true;
            heal(h, x.selfHeal * maxHp(h) * DT, null);
            flowing = false;
          }
          // O DoT que cura (Seiva Roubada, Raízes Sugadoras, Predador): parte do tique vira cura.
          if (x.leech) {
            flowing = true;
            leechHeal(h, dealt * x.leech, true);
            flowing = false;
          }
          if (x.tickStun && t >= x.nextPulse) {
            x.nextPulse += 1;
            if (proc(h, `${x.key}:pulso`, x.tickStun.chance))
              stun(h, e, x.tickStun.durationMs, x.key.split(":")[0]!);
          }
          source = "auto";
        }
        return true;
      });
      // Panaceia Viva: uma vez por luta, o aliado que cai abaixo do limiar ganha um Tônico que
      // não gasta poção.
      const at = h.input.talents?.autoTonic;
      if (at && !h.autoTonicUsed) {
        let low: Hero | null = null;
        for (const q of heroes)
          if (q.alive && (!low || q.hp / maxHp(q) < low.hp / maxHp(low)))
            low = q;
        if (low && low.hp / maxHp(low) < at.below) {
          h.autoTonicUsed = true;
          const was = source;
          source = "panaceia-viva";
          throwPotion(
            h,
            { type: "pocao", target: "aliado", mult: at.mult },
            low,
            false,
          );
          source = was;
        }
      }
      // Terra Arrasada: o inimigo com uma queimadura do herói bate mais fraco.
      const bw = h.input.talents?.burnWeaken;
      if (bw)
        for (const d of h.dots) {
          const e = enemies[d.enemy];
          if (d.kind === "queimadura" && d.until > t && e?.alive)
            e.debuffs.set("terra-arrasada", {
              stat: "danoCausado",
              value: bw,
              until: t + 2 * DT,
              src: "terra-arrasada",
              by: h.i,
            });
        }
      // Ponto de Fusão: cada estado diferente no alvo faz ele sofrer mais de todo o grupo.
      const sm = h.input.talents?.stateMelt;
      if (sm)
        for (const e of enemies) {
          const n = e.alive ? Math.min(sm.max, statesOn(e)) : 0;
          if (n > 0)
            e.debuffs.set("ponto-de-fusao", {
              stat: "danoRecebido",
              value: sm.per * n,
              until: t + 2 * DT,
              src: "ponto-de-fusao",
              by: h.i,
            });
        }
      const venom = h.input.talents;
      if (venom?.poisonWeaken || venom?.poisonBurst) {
        // Toxina Debilitante: o inimigo bate mais fraco por veneno do herói nele, até o teto.
        const pw = venom.poisonWeaken;
        if (pw)
          for (const e of enemies) {
            const n = e.alive ? Math.min(pw.max, poisonsOn(h, e)) : 0;
            if (n > 0)
              e.debuffs.set("toxina-debilitante", {
                stat: "danoCausado",
                value: pw.per * n,
                until: t + 2 * DT,
                src: "toxina-debilitante",
                by: h.i,
              });
          }
        // Praga: de tempos em tempos, os venenos no alvo causam de uma vez alguns segundos deles.
        const pb = venom.poisonBurst;
        const e = pb && h.burstAt <= t + 1e-9 ? focus(h) : null;
        if (pb && e && poisonsOn(h, e) > 0) {
          h.burstAt = t + pb.every;
          let per = 0;
          for (const d of h.dots)
            if (d.enemy === e.i && d.until > t && d.kind === "veneno")
              per += d.perSec;
          source = "praga";
          deal(h, e, per * pb.seconds * poisonMult(h, e), { dot: "veneno" });
          source = "auto";
        }
      }

      if (h.arming) {
        h.arming = false;
        fireOpeners(h);
      }
      h.gcd -= DT;
      if (h.gcd > 0 || h.casting) continue;
      for (const s of h.input.skills) {
        // Mãos Rápidas: com o recurso para pagar, a skill sai mesmo em recarga.
        const quick =
          s.resourceRefresh !== undefined &&
          h.input.resource !== undefined &&
          h.res + 1e-9 >= s.resourceRefresh;
        if (!quick && (h.cds.get(s.id) ?? 0) > t) continue;
        // Estações: cada cura contínua do herói de pé barateia as skills dele.
        const ease = h.input.talents?.hotMana;
        // Economia: a Sobrecarregada não gasta mana. Mente Clara: o buff que barateia as skills.
        const st = h.input.resource?.streak;
        const free =
          st?.free === true &&
          s.school !== undefined &&
          streakNext(h, s.school) >= st.at;
        const full = free
          ? 0
          : s.manaPct *
            ch.manaBase *
            intCut(h) *
            (manaEases ? Math.max(0, 1 - buffOf(h, "custoMana")) : 1);
        const cost = ease
          ? full * Math.max(0, 1 - ease * Math.min(10, ownHots(h)))
          : full;
        if (cost > h.mp) continue;
        if (
          h.input.resource &&
          (s.resourceCost ?? 0) > h.res + 1e-9 &&
          !looseNow(h, s)
        )
          continue;
        const cond = anyCondition(h, s);
        if (!cond.ok) continue;
        if (!tauntAllowed(h, s)) continue;
        if (burstHeld(h, s)) continue;
        if (!devotionAllowed(h, s)) continue;
        if (s.needsAlly && aliveHeroes().length < 2) continue;
        const target = pickAlly(h, s, cond.ally);
        if (!target.ok) continue;
        doCast(h, s, target.ally, cost);
        break;
      }
    }

    recordKills();
    if (rec && Math.floor(t + DT + 1e-9) > Math.floor(t + 1e-9))
      flushFrame(Math.floor(t + DT + 1e-9));
    t += DT;
  }
  if (rec) {
    recordKills();
    const last = rec.frames.at(-1)?.s ?? 0;
    if (rec.events.length > 0 || rec.acc.size > 0 || last < Math.ceil(t - 1e-9))
      flushFrame(Math.max(last + 1, Math.ceil(t - 1e-9)));
  }

  return {
    win: enemies.every((e) => !e.alive),
    seconds: Math.round(t * 10) / 10,
    deaths,
    firstDeath,
    damage: total,
    enemiesLeft: enemies.map((e) => Math.max(0, e.hp) / e.input.hp),
    kills,
    ...(rec ? { frames: rec.frames } : {}),
    ...(tracksPosture ? { breaks } : {}),
    heroes: heroes.map((h) => ({
      cls: h.input.cls,
      damage: h.damage,
      autoDamage: h.autoDamage,
      healed: h.healed,
      hpPct: h.hp / h.ch.hp,
      potionsUsed: h.potionsUsed,
      autos: h.autos,
      ...(h.ammoLeft && h.ammoStart && h.input.ammo
        ? { ammoUsed: ammoUsedOf(h.input.ammo.loads, h.ammoStart, h.ammoLeft) }
        : {}),
      hpPotions: h.hpPotions,
      mpPotions: h.mpPotions,
      alive: h.alive,
      casts: h.casts,
      taken: h.taken,
      absorbed: h.absorbed,
      dodges: h.dodges,
      blocks: h.blocks,
      ...(tracksPosture ? { impact: h.impact } : {}),
      ...(h.input.resource
        ? {
            resource: {
              gained: h.resGained,
              spent: h.resSpent,
              end: h.res,
            },
          }
        : {}),
      ...(h.input.talents?.stagger
        ? {
            debt: {
              deferred: h.debtIn,
              paid: h.debtPaid,
              purged: h.debtPurged,
              end: h.debt,
            },
          }
        : {}),
      threat: [...h.threat],
      carry: {
        hp: Math.max(0, h.hp),
        mp: h.mp,
        alive: h.alive,
        pots: h.pots,
        ...(h.hpPots !== null ? { hpPots: h.hpPots } : {}),
        ...(h.mpPots !== null ? { mpPots: h.mpPots } : {}),
        ...(h.ammoLeft ? { ammo: [...h.ammoLeft] } : {}),
        cooldowns: Object.fromEntries(
          [...h.cds]
            .map(([id, until]) => [id, Math.max(0, until - t)] as const)
            .filter(([, left]) => left > 0),
        ),
        revived: h.revived,
        cheatedDeath: h.cheatedDeath,
        ...(h.input.resource
          ? { resource: h.res * h.input.resource.carryPct }
          : {}),
        ...(h.charges.size > 0
          ? {
              charges: Object.fromEntries(
                [...h.charges].map(([id, list]) => [
                  id,
                  list.map((u) => Math.max(0, u - t)),
                ]),
              ),
            }
          : {}),
        ...(h.intervened ? { intervened: true } : {}),
        ...(h.debt > 0 ? { debt: h.debt } : {}),
        ...(h.distilled > 0 ? { distilled: h.distilled } : {}),
      },
    })),
  };
}
