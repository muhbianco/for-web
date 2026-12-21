import type {
  Condition,
  Effect,
  ResourceInput,
  SkillDef,
  SkillHook,
  Talents,
} from "../../combat/types.ts";
import { CLASSES } from "../../content.ts";
import { type Balance, balance as gameBalance } from "../../formulas.ts";
import {
  type Acc,
  type Bag,
  applyMod,
  scaleMain,
  setPath,
} from "../compile.ts";
import { type BuildV2, type HeroSkillsV2, trackBuild } from "./build.ts";
import type {
  ClassKit,
  ForkPick,
  SkillContentV2,
  SkillFields,
  SkillMod,
  TalentMod,
} from "./schema.ts";

/**
 * Da build nova ao motor (GDD §8). Uma skill sai assim, nesta ordem:
 *
 * 1. a base da ficha (rank 1);
 * 2. as bifurcações escolhidas, I e depois II;
 * 3. os nós de trilha que mexem nela: primeiro os que mudam a skill (notáveis, especial, final),
 *    depois os fundamentais, que são número em cima do que a skill virou;
 * 4. os efeitos de lendário, como na build antiga;
 * 5. o fecho: os efeitos que seguem outro pegam a duração dele, o General tira o que é do próprio
 *    guerreiro, o rank entra (+6% no número principal por rank; em skill de apoio puro, +3% no
 *    valor dos buffs e debuffs; a fração da Devoção cresce sempre na taxa de apoio) e o
 *    Porta-Estandarte iguala a recarga à duração.
 *
 * O lutador recebe, além das skills, o que os nós somam nele: números, regras que a luta lê
 * (`Talents`), o recurso de classe e o alcance do golpe básico.
 */

interface AccV2 extends Acc {
  /** Efeitos tirados (o índice continua valendo para os outros mods). */
  removed: Set<number>;
  /** Efeito acrescentado → o efeito que ele segue (duração e aura). */
  follow: Map<number, number>;
  /** Efeito acrescentado → o fator do valor do efeito seguido que vira o valor dele. */
  followValue: Map<number, number>;
  fields: SkillFields;
  /** A IA padrão trocada por uma bifurcação ou um nó. */
  ai: Condition[] | null;
  /** A IA da ficha, para a troca de uma condição só. */
  baseAi: Condition[];
  /** General: o bônus dos buffs de grupo, que deixam de valer para quem soltou. */
  selfless: number | null;
  /** Porta-Estandarte: o efeito cuja duração vira a recarga. */
  cooldownFrom: number | null;
  /** O que os nós tiram do custo de mana (fração). */
  manaCut: number;
  /** `principal`: o que soma no número principal, junto com o rank (fração). */
  mainBonus: number;
  /** `depois`: os mods que entram depois do rank, com o número que dizem. */
  later: SkillMod[];
}

function numberAt(o: Bag, path: string): number | null {
  let cur: unknown = o;
  for (const k of path.split(".")) cur = (cur as Bag | undefined)?.[k];
  return typeof cur === "number" ? cur : null;
}

/** Soma em `to` os números de `from` × `ups`, campo a campo (o `soma` dos nós). */
function addInto(to: Bag, from: Bag, ups: number): void {
  for (const [k, v] of Object.entries(from)) {
    if (typeof v === "number")
      to[k] = (typeof to[k] === "number" ? (to[k] as number) : 0) + v * ups;
    else if (v && typeof v === "object")
      addInto((to[k] ??= {}) as Bag, v as Bag, ups);
  }
}

function applySkillMod(acc: AccV2, mod: SkillMod, ups: number): void {
  switch (mod.kind) {
    case "troca":
      acc.effects[mod.effect] = structuredClone(mod.with);
      acc.removed.delete(mod.effect);
      return;
    case "remove":
      for (const i of mod.effects) acc.removed.add(i);
      return;
    case "escala": {
      const list =
        mod.effects === "todos" ? acc.effects.map((_, i) => i) : mod.effects;
      for (const i of list) {
        const e = acc.effects[i] as Bag | undefined;
        if (!e || (mod.only && e.type !== mod.only)) continue;
        const v = numberAt(e, mod.field);
        if (v !== null) setPath(e, mod.field, v * (1 + mod.perUp * ups));
      }
      return;
    }
    case "junto":
      acc.effects.push(structuredClone(mod.add));
      acc.follow.set(acc.effects.length - 1, mod.effect);
      if (mod.value !== undefined)
        acc.followValue.set(acc.effects.length - 1, mod.value);
      return;
    case "ajustaGancho": {
      const h = acc.hooks[mod.hook] as Bag | undefined;
      if (h) Object.assign(h, mod.set);
      return;
    }
    case "escalaGancho":
      for (const h of acc.hooks) {
        if (h.on !== mod.on) continue;
        const v = numberAt(h as unknown as Bag, mod.field);
        if (v !== null)
          setPath(h as unknown as Bag, mod.field, v * (1 + mod.perUp * ups));
      }
      return;
    case "ajusta": {
      const e = acc.effects[mod.effect] as Bag | undefined;
      if (e) Object.assign(e, structuredClone(mod.set));
      return;
    }
    case "iaTroca":
      acc.ai = (acc.ai ?? acc.baseAi).map((c) =>
        c.kind === mod.from ? structuredClone(mod.to) : structuredClone(c),
      );
      return;
    case "iaMais": {
      const ai = structuredClone(acc.ai ?? acc.baseAi);
      // As condições valem por "ou": quem já sai sempre não ganha caso novo.
      if (!ai.some((c) => c.kind === "sempre"))
        for (const c of mod.ai) {
          const i = ai.findIndex((x) => x.kind === c.kind);
          if (i >= 0) ai[i] = structuredClone(c);
          else ai.push(structuredClone(c));
        }
      acc.ai = ai;
      return;
    }
    case "custo":
      acc.manaCut += mod.pct * ups;
      return;
    case "ia":
      acc.ai = structuredClone(mod.ai);
      return;
    case "skill":
      if (mod.set) {
        const { opener, ...rest } = structuredClone(mod.set);
        Object.assign(acc.fields, rest);
        // A primeira vez da skill junta o que cada mod pede (a recarga pronta de um nó, os
        // efeitos de outro).
        if (opener) acc.fields.opener = { ...acc.fields.opener, ...opener };
      }
      for (const [k, v] of Object.entries(mod.add ?? {})) {
        const key = k as "resourceCost" | "resourceGain" | "impact";
        acc.fields[key] = (acc.fields[key] ?? 0) + v * ups;
      }
      return;
    case "semProprio":
      acc.selfless = Math.max(acc.selfless ?? 0, mod.bonus);
      return;
    case "recargaDaDuracao":
      acc.cooldownFrom = mod.effect;
      return;
    case "principal":
      acc.mainBonus += mod.pct * ups;
      return;
    case "depois":
      acc.later.push(...mod.mods);
      return;
    default:
      applyMod(acc, mod, ups);
  }
}

/** Os buffs que ligam uma regra ou cobram um preço: o valor deles não cresce com o rank. */
const FLAG_BUFFS = new Set<string>([
  "golpeSagrado",
  "pocaoSemRecarga",
  "pocaoGratis",
  "sangria",
]);

/**
 * A skill tem número principal (dano, cura, escudo, contra-golpe, explosão, o retorno da Casca, a
 * Colheita) ou é apoio puro? A Devoção é apoio: a fração dela cresce na taxa de apoio.
 */
function hasMainNumber(effects: Effect[], hooks: SkillHook[]): boolean {
  const main = (e: Effect) =>
    [
      "dano",
      "dot",
      "cura",
      "hot",
      "escudo",
      "reviver",
      "anjo",
      "espinhos",
      "sementes",
      "colheita",
    ].includes(e.type);
  return (
    effects.some(main) ||
    hooks.some(
      (h) =>
        h.on === "contraGolpe" ||
        h.on === "explode" ||
        ((h.on === "acerto" || h.on === "esquiva" || h.on === "gasto") &&
          h.effects.some(main)),
    )
  );
}

export interface SkillPick {
  rank: number;
  /** [I, II]; `null` ou ausente = não escolhida. */
  forks?: (ForkPick | null)[];
}

export interface SkillCompileOpts {
  ai?: Condition[];
  /** Os mods que os nós de trilha põem nesta skill, com os ups (o rank do nó fundamental). */
  nodeMods?: { mod: SkillMod; ups: number }[];
  /** Os perks de lendário desta skill (items/legendary.ts), já sem repetição. */
  extra?: SkillMod[];
  /**
   * A Terceira via (D148): os mods que entram no lugar da bifurcação `fork`, seja qual for a opção
   * escolhida ali e o rank da skill. Duas na mesma bifurcação: vale a primeira.
   */
  vias?: { fork: number; mods: SkillMod[] }[];
}

export function compileSkillV2(
  content: SkillContentV2,
  pick: SkillPick,
  opts: SkillCompileOpts = {},
  B: Balance = gameBalance,
): SkillDef {
  const c = B.cfg.build;
  const acc: AccV2 = {
    effects: structuredClone(content.effects),
    hooks: structuredClone(content.hooks ?? []),
    flatCutMs: 0,
    pctCut: 0,
    removed: new Set(),
    follow: new Map(),
    followValue: new Map(),
    ai: null,
    baseAi: content.ai,
    fields: {
      ...(content.resourceCost ? { resourceCost: content.resourceCost } : {}),
      ...(content.resourceGain ? { resourceGain: content.resourceGain } : {}),
      ...(content.resourceHits ? { resourceHits: content.resourceHits } : {}),
      ...(content.resourceSpend
        ? { resourceSpend: { ...content.resourceSpend } }
        : {}),
      ...(content.resourceDump
        ? { resourceDump: { ...content.resourceDump } }
        : {}),
      ...(content.resourceEmpower
        ? { resourceEmpower: { ...content.resourceEmpower } }
        : {}),
      ...(content.impact ? { impact: content.impact } : {}),
      ...(content.charges ? { charges: content.charges } : {}),
      ...(content.threatMult ? { threatMult: content.threatMult } : {}),
      ...(content.school ? { school: content.school } : {}),
    },
    selfless: null,
    cooldownFrom: null,
    manaCut: 0,
    mainBonus: 0,
    later: [],
  };
  // O traço da classe diz quantas vezes o HoT dela acumula (druida: 2), como na build antiga.
  const traitStacks = CLASSES[content.cls].trait.hotStacks;
  const fillStacks = () => {
    if (!traitStacks) return;
    for (const e of acc.effects)
      if (e.type === "hot" && e.stacks === undefined) e.stacks = traitStacks;
  };
  fillStacks();

  const rank = Math.max(1, Math.min(c.rankMax, Math.floor(pick.rank)));
  content.forks.forEach((f, i) => {
    const via = opts.vias?.find((v) => v.fork === i);
    if (via) {
      for (const mod of via.mods) applySkillMod(acc, mod, 1);
      return;
    }
    const p = pick.forks?.[i];
    if (p !== "a" && p !== "b") return;
    if (rank < (c.forkRanks[i] ?? Infinity)) return;
    for (const mod of f[p].mods) applySkillMod(acc, mod, 1);
  });
  for (const { mod, ups } of opts.nodeMods ?? []) applySkillMod(acc, mod, ups);

  // Apoio puro ou não: decide antes dos lendários (o perk que põe dano num grito não muda isso).
  const live = () => acc.effects.filter((_, i) => !acc.removed.has(i));
  const main = hasMainNumber(live(), acc.hooks);
  for (const mod of opts.extra ?? []) applySkillMod(acc, mod, 1);
  fillStacks();

  // --- o fecho
  /** O efeito que segue outro pega a duração e a aura dele (e o valor, com `value`). */
  const settle = (i: number, ref: number) => {
    const src = acc.effects[ref] as Bag | undefined;
    const e = acc.effects[i] as Bag | undefined;
    if (!src || !e || acc.removed.has(ref)) {
      acc.removed.add(i);
      return;
    }
    if (typeof src.durationMs === "number") e.durationMs = src.durationMs;
    if (src.aura === true) e.aura = true;
    else delete e.aura;
    const factor = acc.followValue.get(i);
    if (factor !== undefined && typeof src.value === "number")
      e.value = src.value * factor;
    // O buff com `pick` que segue outro buff vai em quem o seguido vai (o preço do Elixir).
    if (e.type === "buff" && src.type === "buff" && e.pick !== undefined) {
      e.target = src.target;
      if (src.pick !== undefined) e.pick = src.pick;
      else delete e.pick;
    }
  };
  for (const [i, ref] of acc.follow) settle(i, ref);
  if (acc.selfless !== null)
    acc.effects.forEach((e, i) => {
      if (e.type !== "buff") return;
      if (e.target === "grupo") {
        e.value *= 1 + acc.selfless!;
        e.excludeCaster = true;
      } else acc.removed.add(i);
    });

  let ownCut = acc.pctCut;
  const support = 1 + c.supportPerPoint * (rank - 1);
  // `principal` (o "+X%" do perk de lendário) entra no mesmo lugar do rank.
  const plus = 1 + acc.mainBonus;
  if (main) {
    const m = (1 + c.rankPerPoint * (rank - 1)) * plus;
    acc.effects.forEach((e, i) => {
      // A Colheita adianta o que já foi plantado: a fração dela cresce na taxa de apoio.
      if (!acc.removed.has(i) && e.type !== "devocao")
        scaleMain(e, e.type === "colheita" ? support * plus : m);
    });
    for (const h of acc.hooks) {
      if (h.on === "acerto" || h.on === "esquiva" || h.on === "gasto")
        for (const e of h.effects) scaleMain(e, m);
      else if (
        h.on === "contraGolpe" ||
        h.on === "explode" ||
        h.on === "morteDot"
      )
        h.coef *= m;
    }
  }
  if (!main || content.supportRank) {
    // Aqui o valor dos buffs e debuffs também é número principal (o Refúgio do Santuário).
    const sup = support * plus;
    acc.effects.forEach((e, i) => {
      if (acc.removed.has(i)) return;
      // O buff que só liga uma regra (o golpe que vira sagrado, a poção sem recarga ou sem gasto)
      // não tem número para crescer; o preço (a sangria) também não.
      if (e.type === "buff") {
        if (!FLAG_BUFFS.has(e.stat)) e.value *= sup;
      } else if (e.type === "debuff") {
        e.value *= sup;
        if (e.bossValue !== undefined) e.bossValue *= sup;
      }
    });
  }
  // A Devoção: a fração que vai para quem protege cresce na taxa de apoio.
  acc.effects.forEach((e, i) => {
    if (!acc.removed.has(i) && e.type === "devocao") e.pct *= support * plus;
  });
  // As três do Monge crescem na taxa de apoio: a fração que a Purga apaga (até tudo), o corte do
  // golpe que o Interpor traz (até 90%) e o tempo da Serenidade.
  acc.effects.forEach((e, i) => {
    if (acc.removed.has(i)) return;
    if (e.type === "purga") e.pct = Math.min(1, e.pct * support * plus);
    else if (e.type === "interpor")
      e.cut = Math.min(0.9, e.cut * support * plus);
    else if (e.type === "serenidade")
      e.durationMs = Math.round((e.durationMs * support * plus) / 100) * 100;
  });
  // As três do Alquimista, também: o valor da poção arremessada, a fração que o Catalisar adianta
  // e o que a Transmutação entrega.
  acc.effects.forEach((e, i) => {
    if (acc.removed.has(i)) return;
    if (e.type === "pocao") e.mult *= support * plus;
    else if (e.type === "catalisar") {
      e.pct *= support * plus;
      // Acelerar: o que os DoTs valem a mais cresce na mesma taxa.
      if (e.accel) e.accel.mult = 1 + (e.accel.mult - 1) * support * plus;
    }
    else if (e.type === "transmutar") e.mult *= support * plus;
  });
  // O Escudo de Mana: a fração do golpe que a mana paga (a do herói e a do aliado), também.
  acc.effects.forEach((e, i) => {
    if (acc.removed.has(i) || e.type !== "escudoDeMana") return;
    e.pct *= support;
    if (e.ally) e.ally *= support;
  });

  // `depois`: o que entra com o número que diz, sem o rank. O efeito que segue outro pega a duração
  // e a aura do efeito já pronto.
  const firstLate = acc.effects.length;
  for (const mod of acc.later) applySkillMod(acc, mod, 1);
  for (const [i, ref] of acc.follow) if (i >= firstLate) settle(i, ref);

  // A bifurcação pode trocar a recarga base (Purificar em Massa) e pôr conjuração (Cura Maior).
  const baseCd = acc.fields.cooldownMs ?? content.cooldownMs;
  const castMs = acc.fields.castMs ?? content.castMs;
  let cooldownMs = Math.max(0, baseCd - acc.flatCutMs);
  let baseCooldownMs = baseCd;
  if (acc.cooldownFrom !== null && !acc.removed.has(acc.cooldownFrom)) {
    const src = acc.effects[acc.cooldownFrom] as Bag | undefined;
    if (src && src.aura !== true && typeof src.durationMs === "number") {
      cooldownMs = src.durationMs;
      baseCooldownMs = src.durationMs;
      ownCut = 0;
    }
  }

  const f = acc.fields;
  const pos = (v: number | undefined) => (v !== undefined && v > 0 ? v : 0);
  return {
    id: content.id,
    name: content.name,
    cooldownMs,
    ownCooldownCut: ownCut,
    baseCooldownMs,
    manaPct:
      content.manaPct *
      B.cfg.mana.costScale *
      (B.cfg.mana.classCost[content.cls] ?? 1) *
      (1 + c.manaPerRank * (rank - 1)) *
      Math.max(0, 1 - acc.manaCut),
    ...(f.threatMult ? { threatMult: f.threatMult } : {}),
    ...(castMs ? { castMs } : {}),
    condition: opts.ai && opts.ai.length > 0 ? opts.ai : (acc.ai ?? content.ai),
    ...(pos(f.resourceCost) ? { resourceCost: f.resourceCost } : {}),
    ...(pos(f.resourceGain) ? { resourceGain: f.resourceGain } : {}),
    ...(pos(f.resourceHits) ? { resourceHits: f.resourceHits } : {}),
    ...(f.resourceDump ? { resourceDump: f.resourceDump } : {}),
    ...(f.resourceSpend ? { resourceSpend: f.resourceSpend } : {}),
    ...(pos(f.resourceRefresh) ? { resourceRefresh: f.resourceRefresh } : {}),
    ...(f.resourceEmpower ? { resourceEmpower: f.resourceEmpower } : {}),
    ...(f.charges && f.charges > 1 ? { charges: f.charges } : {}),
    ...(pos(f.impact) ? { impact: f.impact } : {}),
    ...(f.autoCast ? { autoCast: f.autoCast } : {}),
    ...(f.opener ? { opener: f.opener } : {}),
    ...(f.school ? { school: f.school } : {}),
    ...(f.vulnerable ? { vulnerable: f.vulnerable } : {}),
    ...(content.needsAlly ? { needsAlly: true } : {}),
    effects: live(),
    ...(acc.hooks.length > 0 ? { hooks: acc.hooks } : {}),
  };
}

/** O que a build soma no lutador, fora as skills. */
export interface FighterPatch {
  skills: SkillDef[];
  resource?: ResourceInput;
  talents?: Talents;
  /** + no balde dos aumentos de dano do herói (0 = nada). */
  damageBonus: number;
  /** × em todo dano causado, fora do balde: o preço (1 = nada). */
  damageMult: number;
  /** Somam no traço da classe. */
  lifesteal: number;
  blockBonus: number;
  /** + penetração, em pontos planos (0 = nada). */
  penetration: number;
  /** + na cura causada, no dano sagrado e na potência dos escudos que o herói põe (0 = nada). */
  healBonus: number;
  holyBonus: number;
  shieldBonus: number;
  /** + na resistência a efeitos (soma com a do afixo, até o teto). */
  effectRes: number;
  /** + na cura contínua (soma com a do traço), no dano contínuo e na cura que vem do dano. */
  hotBonus: number;
  dotBonus: number;
  leechBonus: number;
  /** + chance de crítico e + esquiva planos; + no multiplicador de crítico; + no dano dos venenos. */
  critBonus: number;
  dodgeBonus: number;
  critMultBonus: number;
  poisonBonus: number;
  /** × nos derivados. */
  mult: {
    hp: number;
    def: number;
    threat: number;
    attackSpeed: number;
    mdef: number;
    atk: number;
    mp: number;
    matk: number;
    flee: number;
  };
  /** O golpe básico pega um segundo inimigo com esta fração (0 = não). */
  reach: number;
  /** O escudo não conta na luta. */
  noShield: boolean;
}

interface ActiveNode {
  mod: TalentMod;
  ups: number;
  /** Nó fundamental: entra depois dos que mudam a skill. */
  fundamental: boolean;
}

/** Os nós comprados, com os ups de cada um. */
function activeNodes(kit: ClassKit, hs: BuildV2, B: Balance): ActiveNode[] {
  const out: ActiveNode[] = [];
  const max = B.cfg.build.fundamentalRanks;
  for (const track of kit.tracks) {
    if (!hs.tree[track.id]) continue;
    const tb = trackBuild(hs, track.id);
    track.notables.forEach((n, i) => {
      if (tb.n[i])
        for (const mod of n.mods) out.push({ mod, ups: 1, fundamental: false });
    });
    if (tb.s)
      for (const mod of track.special.mods)
        out.push({ mod, ups: 1, fundamental: false });
    if (tb.final)
      for (const mod of track.final.mods)
        out.push({ mod, ups: 1, fundamental: false });
    track.fundamentals.forEach((n, i) => {
      const ups = Math.max(0, Math.min(max, Math.floor(tb.f[i] ?? 0)));
      if (ups > 0)
        for (const mod of n.mods) out.push({ mod, ups, fundamental: true });
    });
  }
  // Os que mudam a skill primeiro; os fundamentais (número) por cima.
  return [
    ...out.filter((n) => !n.fundamental),
    ...out.filter((n) => n.fundamental),
  ];
}

/**
 * A build inteira para a luta: as skills dos slots compiladas e o que os nós somam no lutador.
 * `hands` é a arma empunhada (os nós de duas mãos só contam com ela) e `aps`, os ataques por
 * segundo de base dela (o ganho de recurso que pede arma lenta). `rules` são as regras de classe
 * que os lendários vestidos ligam (os perks de Regra, D146): entram depois dos nós, como um nó de
 * um rank cada.
 */
export function compileBuildV2(
  kit: ClassKit,
  hs: HeroSkillsV2,
  ctx: { hands: 1 | 2; aps?: number },
  B: Balance = gameBalance,
  extra: Record<string, SkillMod[]> = {},
  rules: readonly TalentMod[] = [],
): FighterPatch {
  const add = {
    hp: 0,
    def: 0,
    threat: 0,
    attackSpeed: 0,
    damage2h: 0,
    basic: 0,
    doubleShot: 0,
    penetration: 0,
    mdef: 0,
    atk: 0,
    mp: 0,
    heal: 0,
    holy: 0,
    shield: 0,
    matk: 0,
    shieldTime: 0,
    effectRes: 0,
    hot: 0,
    hotTime: 0,
    dot: 0,
    leech: 0,
    crit: 0,
    critMult: 0,
    flee: 0,
    dodge: 0,
    poison: 0,
    dotTime: 0,
    unaware: 0,
  };
  /** As skills que um nó tira da luta (Ancião) e as escolas que um nó proíbe. */
  const banned = new Set<string>();
  const bannedSchools = new Set<string>();
  let conjure: Extract<TalentMod, { kind: "conjura" }> | null = null;
  let schoolConjure: Extract<TalentMod, { kind: "conjuraEscola" }> | null =
    null;
  let damageMult = 1;
  let lifesteal = 0;
  let blockBonus = 0;
  let impact = 0;
  let reach = 0;
  let noShield = false;
  const talents: Talents = {};
  const skillMods = new Map<string, { mod: SkillMod; ups: number }[]>();
  const vias = new Map<string, { fork: number; mods: SkillMod[] }[]>();
  let resource: ResourceInput | undefined;
  if (kit.resource) {
    // Só o que a luta lê: o nome e o texto são da tela.
    const k = kit.resource;
    resource = structuredClone({
      id: k.id,
      max: k.max,
      start: k.start,
      carryPct: k.carryPct,
      gain: k.gain,
      ...(k.states ? { states: k.states } : {}),
      ...(k.counts ? { counts: k.counts } : {}),
      ...(k.perPoint ? { perPoint: k.perPoint } : {}),
      ...(k.streak ? { streak: k.streak } : {}),
    });
  }

  // O que a classe traz sempre entra antes dos nós comprados.
  const innate = (kit.innate ?? []).map((mod) => ({ mod, ups: 1 }));
  const worn = rules.map((mod) => ({ mod, ups: 1 }));
  for (const { mod, ups } of [...innate, ...activeNodes(kit, hs, B), ...worn]) {
    switch (mod.kind) {
      case "stat": {
        const v = mod.value * ups;
        if (mod.stat === "block") blockBonus += v;
        else if (mod.stat === "lifesteal") lifesteal += v;
        else if (mod.stat === "damage") damageMult *= 1 + v;
        else if (mod.stat === "impact") impact += v;
        else add[mod.stat] += v;
        break;
      }
      case "talento":
        // O nó que pede uma empunhadura não liga nada com a outra (Castigar os Ímpios).
        if (mod.hands && mod.hands !== ctx.hands) break;
        Object.assign(talents, structuredClone(mod.set));
        break;
      case "recurso": {
        if (!resource) break;
        if (mod.gainMult)
          resource.gainMult = (resource.gainMult ?? 1) + mod.gainMult * ups;
        if (
          mod.gain &&
          (!mod.gain.hands || mod.gain.hands === ctx.hands) &&
          (mod.gain.maxAps === undefined ||
            (ctx.aps !== undefined && ctx.aps <= mod.gain.maxAps + 1e-9))
        ) {
          const on = mod.gain.on;
          if (mod.gain.chance !== undefined) {
            // O ganho com chance é um ganho à parte: não se mistura com o certo.
            if (mod.gain.add)
              resource.gain.push({
                on,
                value: mod.gain.add * ups,
                chance: mod.gain.chance,
              });
          } else {
            const g = resource.gain.find(
              (x) => x.on === on && x.chance === undefined,
            );
            if (g)
              g.value =
                g.value * (mod.gain.mult ?? 1) + (mod.gain.add ?? 0) * ups;
            else if (mod.gain.add)
              resource.gain.push({ on, value: mod.gain.add * ups });
          }
        }
        // O estado com o id de um que já existe toma o lugar dele (a Regra que muda o limiar).
        if (mod.state) {
          const states = (resource.states ??= []);
          const at = states.findIndex((x) => x.id === mod.state!.id);
          if (at >= 0) states[at] = { ...mod.state };
          else states.push({ ...mod.state });
        }
        if (mod.max) resource.max = Math.max(resource.max, mod.max);
        if (mod.perPoint) resource.perPoint = { ...mod.perPoint };
        if (mod.carry !== undefined) resource.carryPct = mod.carry;
        if (mod.start !== undefined)
          resource.start = Math.round(resource.max * mod.start);
        // A sequência: o nó liga o "sem custo" e troca o extra de uma escola (o que ele diz vale).
        if (mod.streak && resource.streak) {
          if (mod.streak.free) resource.streak.free = true;
          // A sequência que fecha mais cedo: a conta guarda até a magia anterior à que fecha.
          if (mod.streak.at !== undefined) {
            resource.streak.at = mod.streak.at;
            resource.max = mod.streak.at - 1;
          }
          if (mod.streak.bonus !== undefined)
            resource.streak.bonus = mod.streak.bonus;
          const extras = (resource.streak.extras ??= {});
          for (const [school, ex] of Object.entries(mod.streak.extras ?? {}))
            extras[school as keyof typeof extras] = {
              ...extras[school as keyof typeof extras],
              ...ex,
            };
        }
        break;
      }
      case "skill":
        for (const id of mod.skills) {
          const list = skillMods.get(id) ?? [];
          for (const m of mod.mods) list.push({ mod: m, ups });
          skillMods.set(id, list);
        }
        break;
      case "via":
        vias.set(mod.skill, [
          ...(vias.get(mod.skill) ?? []),
          { fork: mod.fork, mods: mod.mods },
        ]);
        break;
      case "contraFamilia":
        talents.vsFamilies = {
          families: [
            ...new Set([
              ...(talents.vsFamilies?.families ?? []),
              ...mod.families,
            ]),
          ],
          value: (talents.vsFamilies?.value ?? 0) + mod.value * ups,
        };
        break;
      case "alcance":
        if (ctx.hands === 2) reach = Math.max(reach, mod.reach);
        break;
      case "semEscudo":
        noShield = true;
        break;
      case "conjura":
        conjure = mod;
        break;
      case "semSkill":
        for (const id of mod.skills) banned.add(id);
        break;
      case "soma":
        addInto(talents as Bag, mod.set as Bag, ups);
        break;
      case "semEscola":
        for (const school of mod.schools) bannedSchools.add(school);
        break;
      case "conjuraEscola":
        schoolConjure = mod;
        break;
    }
  }
  // O ganho por golpe básico pelo tempo da arma (`hitPace`, D110): a conta por minuto é a mesma
  // em toda arma. Entra depois dos nós, para o ganho que eles somam valer igual.
  if (resource && kit.resource?.hitPace && ctx.aps) {
    const pace = kit.resource.hitPace / ctx.aps;
    for (const g of resource.gain)
      if ((g.on === "golpe" || g.on === "critico") && g.chance === undefined)
        g.value *= pace;
  }
  const damageBonus = ctx.hands === 2 ? add.damage2h : 0;
  if (add.basic !== 0) talents.basic = (talents.basic ?? 0) + add.basic;
  if (add.doubleShot !== 0)
    talents.doubleShot = (talents.doubleShot ?? 0) + add.doubleShot;
  if (impact !== 0) talents.impact = (talents.impact ?? 0) + impact;
  if (add.shieldTime !== 0)
    talents.shieldTime = (talents.shieldTime ?? 0) + add.shieldTime;
  if (add.hotTime !== 0) talents.hotTime = (talents.hotTime ?? 0) + add.hotTime;
  if (add.dotTime !== 0) talents.dotTime = (talents.dotTime ?? 0) + add.dotTime;
  if (add.unaware !== 0)
    talents.vsUnaware = (talents.vsUnaware ?? 0) + add.unaware;

  const skills: SkillDef[] = [];
  for (const id of hs.slots) {
    const content = kit.skills.find((s) => s.id === id);
    const rank = hs.ranks[id];
    if (!content || !rank || content.tier > hs.tier) continue;
    if (banned.has(id)) continue;
    const skill = compileSkillV2(
      content,
      { rank, forks: hs.forks[id] ?? [] },
      {
        ...(hs.ai[id] ? { ai: hs.ai[id] } : {}),
        nodeMods: skillMods.get(id) ?? [],
        extra: extra[id] ?? [],
        ...(vias.has(id) ? { vias: vias.get(id)! } : {}),
      },
      B,
    );
    // A escola é a da skill como ela sai: a bifurcação pode trocá-la (o Cometa é gelo).
    if (skill.school && bannedSchools.has(skill.school)) continue;
    skills.push(skill);
  }

  // Cruzado: o bloqueio sem escudo leva junto o que as trilhas dão de bloqueio "com escudo".
  if (talents.oathNoShield) talents.oathNoShield += blockBonus;

  // Ira Divina: a skill que sai no lugar é a do herói, com o rank, as bifurcações e os nós dele.
  const swap = conjure as Extract<TalentMod, { kind: "conjura" }> | null;
  const swapContent = swap
    ? kit.skills.find((s) => s.id === swap.cast)
    : undefined;
  if (swap && swapContent)
    talents.nthCast = {
      skill: swap.skill,
      every: swap.every,
      cast: compileSkillV2(
        swapContent,
        {
          rank: hs.ranks[swap.cast] ?? 1,
          forks: hs.forks[swap.cast] ?? [],
        },
        {
          nodeMods: [
            ...(skillMods.get(swap.cast) ?? []),
            ...(swap.mods ?? []).map((mod) => ({ mod, ups: 1 })),
          ],
          extra: extra[swap.cast] ?? [],
          ...(vias.has(swap.cast) ? { vias: vias.get(swap.cast)! } : {}),
        },
        B,
      ),
    };

  // Era do Gelo: a skill que sai de graça é a do herói, como na Ira Divina; se o preço de outro nó
  // proíbe a escola dela, não sai.
  const frost = schoolConjure as Extract<
    TalentMod,
    { kind: "conjuraEscola" }
  > | null;
  const frostContent = frost
    ? kit.skills.find((s) => s.id === frost.cast)
    : undefined;
  if (frost && frostContent) {
    const cast = compileSkillV2(
      frostContent,
      {
        rank: hs.ranks[frost.cast] ?? 1,
        forks: hs.forks[frost.cast] ?? [],
      },
      {
        nodeMods: skillMods.get(frost.cast) ?? [],
        extra: extra[frost.cast] ?? [],
        ...(vias.has(frost.cast) ? { vias: vias.get(frost.cast)! } : {}),
      },
      B,
    );
    if (!(cast.school && bannedSchools.has(cast.school)))
      talents.schoolCast = {
        school: frost.school,
        every: frost.every,
        cast,
        ...(frost.posture !== undefined ? { posture: frost.posture } : {}),
      };
  }

  return {
    skills,
    ...(resource ? { resource } : {}),
    ...(Object.keys(talents).length > 0 ? { talents } : {}),
    damageBonus,
    damageMult,
    lifesteal,
    blockBonus,
    penetration: add.penetration,
    healBonus: add.heal,
    holyBonus: add.holy,
    shieldBonus: add.shield,
    effectRes: add.effectRes,
    hotBonus: add.hot,
    dotBonus: add.dot,
    leechBonus: add.leech,
    critBonus: add.crit,
    dodgeBonus: add.dodge,
    critMultBonus: add.critMult,
    poisonBonus: add.poison,
    mult: {
      hp: 1 + add.hp,
      def: 1 + add.def,
      threat: 1 + add.threat,
      attackSpeed: 1 + add.attackSpeed,
      mdef: 1 + add.mdef,
      atk: 1 + add.atk,
      mp: 1 + add.mp,
      matk: 1 + add.matk,
      flee: 1 + add.flee,
    },
    reach,
    noShield,
  };
}

/** A skill como a tela mostra: compilada com as escolhas, sem lendário e sem trilha. */
export function previewSkillV2(
  content: SkillContentV2,
  pick: SkillPick,
  B: Balance = gameBalance,
): SkillDef {
  return compileSkillV2(content, pick, {}, B);
}
