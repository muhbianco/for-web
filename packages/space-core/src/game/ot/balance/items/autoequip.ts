import { fight } from "../combat/fight.ts";
import type { EnemyInput, FighterInput, HeroCarry } from "../combat/types.ts";
import { type GearSlot, CLASSES, FAMILIES } from "../content.ts";
import {
  type BalanceHero,
  type Equipment,
  type ItemInstance,
  type OffhandItem,
  cannotEquip,
  heroDerived,
  offhandMismatch,
} from "../equipment.ts";
import { heroFighter } from "../fighter.ts";
import { type Balance, balance as gameBalance } from "../formulas.ts";
import { createMonsters } from "../monsters/generate.ts";
import { type Reference, createReference } from "../reference.ts";
import { referenceBuild } from "../sim/referenceBuild.ts";
import { type AnyHeroSkills, buildGoal } from "../skills/v2/build.ts";
import type { BuildGoal } from "../skills/v2/schema.ts";
import { itemPerks } from "./legendary.ts";
import { perkClass, perkFork } from "./perks.ts";

/**
 * "Escolher o melhor sozinho" (spec §9.8, D112): compara itens pelo objetivo da build, com a mesma
 * conta do combate. Cada candidato passa por uma luta de prova de 30 s (modo esperado) contra um
 * chefe do nível do herói que bate (golpe físico, pulso mágico e uma maldição), com barra de Postura
 * e um lacaio parado ao lado. Dela saem:
 * - dano: o dano por segundo no chefe, mais metade do que pega no lacaio (é nele que a área e o
 *   alcance aparecem). Quem cai antes do fim perde o dano do resto da janela;
 * - aguentar: quanto tempo o herói ficaria de pé debaixo daquele fogo, sem poção de vida. É a
 *   duração da luta × (1 + vida no fim ÷ dano que entrou): enxerga vida, DEF, DEF mágica, bloqueio,
 *   esquiva, resistência a efeitos, escudo, o que o herói se cura e o que ele impede o chefe de bater;
 * - ameaça: a ameaça por segundo no chefe;
 * - impacto: o que ele tira da barra de Postura por segundo;
 * - cura: só no objetivo de curar, numa segunda luta, curta, com quatro feridos e o chefe parado
 *   (`cfg.autoEquip.ward`): a cura que ele põe por segundo. Na classe que arremessa (o Alquimista) a
 *   cura é a poção, que não lê o equipamento dele: o dano fica no lugar dela.
 * A nota é a soma dos pesos do objetivo (`cfg.autoEquip.goals`) sobre cada medida dividida pela do
 * equipamento de agora (1 = igual). O objetivo é o da build (`buildGoal`): o que o jogador escolheu
 * ou o da trilha principal.
 *
 * Colar e anel entram (não têm status base nem refino: só afixos, e a luta de prova enxerga todos).
 * Item com refino ≥ +14 nunca sai do corpo sem confirmação, e o Lendário cujo perk a luta de prova
 * não mede também não (o XP de job, o perk repetido que não soma, o da skill fora da build, o que só
 * vale no aliado): tirar esse sozinho seria decidir no escuro. Por espaço entram na conta os
 * `maxPerSlot` candidatos de maior nível de item: a mochila não tem limite e cada um custa uma luta.
 *
 * A empunhadura (D117, D119): a arma que obrigaria a tirar a mão secundária vestida nunca entra
 * sozinha, espera o ok do jogador. E a arma que deixaria a mão secundária vazia é medida também com
 * a mão secundária da mochila que combina com ela: a espada sozinha perde da arma de duas mãos do
 * tanque, e a espada com o escudo ganha. Quando o par é o melhor, entram os dois.
 *
 * A Terceira via (D148): o Lendário cuja via tomaria o lugar de uma opção de bifurcação que o
 * jogador escolheu também muda a build. A luta de prova enxerga a via (ela entra na nota), mas o
 * item nunca entra sozinho: espera o ok, como a empunhadura.
 */

/** Os slots que o automático mexe, na ordem (a arma primeiro: ela decide a mão secundária). */
export const AUTO_SLOTS: GearSlot[] = [
  "arma",
  "secundaria",
  "armadura",
  "elmo",
  "calcas",
  "botas",
  "colar",
  "anel",
];

/** A partir deste refino a peça é tratada como valiosa: sair do corpo, vender e desmontar perguntam. */
export const KEEP_REFINE_FROM = 14;
const SIM_SECONDS = 30;

// ------------------------------------------------------------ a nota antiga

/**
 * A nota de antes da D112, pelo papel da classe e contra um chefe que não bate. O automático não a
 * usa mais; fica para `scripts/limit-affixes.ts` (os afixos do herói do limite foram escolhidos com
 * ela e a calibragem lê o resultado) e para o teste da munição (D75).
 */
export interface HeroScore {
  dps: number;
  threatPerSecond: number;
  effectiveHp: number;
  /**
   * Cura/s é proporcional a MATQ × (1 + bônus de cura) com o mesmo kit. Na classe que arremessa
   * (o Alquimista), é o dano por segundo: a cura dele não vem do equipamento.
   */
  healPower: number;
}

export function scoreHero(
  hero: BalanceHero,
  skills: AnyHeroSkills,
  B: Balance = gameBalance,
  R: Reference = createReference(B),
): HeroScore {
  // A nota não olha a munição que o herói tem (D75): vale a comum, a do perfil de referência. Sem
  // isso, o caçador sem flecha trocaria o arco pela adaga sozinho e destrocaria ao comprar flecha.
  if (hero.ammo !== undefined) hero = { ...hero, ammo: undefined };
  const f = heroFighter(hero, skills, {}, B, R);
  const r = fight(
    [f],
    [
      {
        archetype: "chefe",
        level: hero.level,
        hp: 1e15,
        autoRaw: 0,
        attacksPerSecond: 0.5,
      },
    ],
    { maxSeconds: SIM_SECONDS, mode: "esperado" },
    B,
  );
  const d = heroDerived(hero, B);
  const dps = r.damage / SIM_SECONDS;
  return {
    dps,
    threatPerSecond: dps * d.threat,
    effectiveHp: d.hp / (1 - B.heroPhysicalReduction(d.def, hero.level)),
    // Com o bastão (Harmonia, D79) a cura lê o maior entre o MATQ e o ATQ de skill: `healAtk`.
    // A classe que arremessa (o Alquimista) não cura por magia: a cura dele é a poção, que não lê
    // o equipamento dele. O que o item dele muda é o dano, e é o dano que entra na nota (Fase 5).
    healPower: CLASSES[hero.cls].thrown
      ? dps
      : d.healAtk * (1 + (f.healBonus ?? 0)),
  };
}

/** Nota do papel, relativa ao herói como está (1 = igual). */
export function roleScore(
  role: "tanque" | "suporte" | "dps",
  s: HeroScore,
  base: HeroScore,
): number {
  const rel = (a: number, b: number) => (b > 0 ? a / b : a > 0 ? 2 : 1);
  if (role === "dps") return rel(s.dps, base.dps);
  if (role === "tanque")
    return (
      0.7 * rel(s.effectiveHp, base.effectiveHp) +
      0.3 * rel(s.threatPerSecond, base.threatPerSecond)
    );
  return (
    0.7 * rel(s.healPower, base.healPower) +
    0.3 * rel(s.effectiveHp, base.effectiveHp)
  );
}

// ------------------------------------------------------------ a luta de prova

/** O que a luta de prova mede (por segundo, menos `aguentar`, que é em segundos). */
export interface GoalMeasures {
  dano: number;
  aguentar: number;
  ameaca: number;
  impacto: number;
  /** Só no objetivo de curar; nos outros, 0 (o peso também é 0). */
  cura: number;
}

/** A vida dos inimigos de prova: nenhum morre na luta. */
const PROOF_HP = 1e15;
/** A do lacaio é menor para a fração que sobra dele dizer, com folga de precisão, o dano que levou. */
const SIDE_HP = 1e12;

/** O banco de prova: os inimigos e os feridos de cada nível, montados uma vez por chamada. */
export interface Proof {
  B: Balance;
  R: Reference;
  /** O chefe que bate e o lacaio parado, no nível do herói. */
  foes(level: number): EnemyInput[];
  /** A sala dos feridos: o chefe parado, o ferido e o estado em que ele começa. */
  ward(level: number): {
    foes: EnemyInput[];
    patient: FighterInput;
    carry: HeroCarry;
  };
}

export function createProof(
  B: Balance = gameBalance,
  R: Reference = createReference(B),
): Proof {
  const cfg = B.cfg.autoEquip;
  const M = createMonsters(B);
  const foesAt = new Map<number, EnemyInput[]>();
  const wardAt = new Map<number, ReturnType<Proof["ward"]>>();
  return {
    B,
    R,
    foes(level) {
      let out = foesAt.get(level);
      if (!out) {
        const row = M.row(level);
        const posture = B.cfg.posture;
        out = [
          {
            archetype: "chefe",
            level,
            hp: PROOF_HP,
            autoRaw: row.menorHit * cfg.fire.hit,
            attacksPerSecond: 1,
            pulse: { everySeconds: 5, raw: row.pulse * cfg.fire.pulse },
            curse: {
              everySeconds: 10,
              maxSeconds: 6,
              rawPerSecond: row.pulse * cfg.fire.curse,
              magic: true,
              targets: "grupo",
            },
            // A barra enche pelo impacto e pelo dano; o chefe de prova tem vida de sobra, então a
            // parte do dano é medida contra a vida que um chefe de verdade teria (um minuto do dano
            // de referência do nível).
            posture: {
              max: posture.bossMax.masmorra,
              hpPerBar: (posture.hpPerBar * row.soloDps * 60) / PROOF_HP,
            },
          },
          // O segundo alvo: é nele que a área e o alcance da arma aparecem. Não bate.
          {
            archetype: "lacaio",
            level,
            hp: SIDE_HP,
            autoRaw: 0,
            attacksPerSecond: 0.01,
          },
        ];
        foesAt.set(level, out);
      }
      return out;
    },
    ward(level) {
      let out = wardAt.get(level);
      if (!out) {
        const tank = referenceBuild("guerreiro", level, "grupo", B, R, {});
        const f = heroFighter(tank.hero, tank.skills, {}, B, R);
        // O ferido é só a vida e as defesas do tanque de referência: sem skill e sem poção.
        const patient: FighterInput = {
          ...f,
          skills: [],
          potions: { ...f.potions, stock: 0, hpStock: 0, mpStock: 0 },
        };
        out = {
          foes: [
            {
              archetype: "chefe",
              level,
              hp: PROOF_HP,
              autoRaw: 0,
              attacksPerSecond: 0.01,
            },
          ],
          patient,
          carry: {
            hp: f.stats.hp * cfg.ward.startHp,
            mp: f.stats.mp,
            alive: true,
            pots: 0,
            hpPots: 0,
            mpPots: 0,
            cooldowns: {},
            revived: false,
            cheatedDeath: false,
          },
        };
        wardAt.set(level, out);
      }
      return out;
    },
  };
}

/** O que a luta de prova mede no herói com este equipamento, para o objetivo. */
export function goalMeasures(
  hero: BalanceHero,
  skills: AnyHeroSkills,
  goal: BuildGoal,
  proof: Proof,
): GoalMeasures {
  const { B, R } = proof;
  const cfg = B.cfg.autoEquip;
  // A nota não olha a munição que o herói tem (D75): vale a comum, a do perfil de referência. Sem
  // isso, o caçador sem flecha trocaria o arco pela adaga sozinho e destrocaria ao comprar flecha.
  if (hero.ammo !== undefined) hero = { ...hero, ammo: undefined };
  const base = heroFighter(hero, skills, {}, B, R);
  // Sem poção de vida: ela entra por limiar, e um item um pouco pior que faz o herói beber uma a
  // mais sairia com nota melhor. A de mana fica, senão a build que gasta mana secaria.
  const f: FighterInput = {
    ...base,
    potions: { ...base.potions, stock: 0, hpStock: 0, mpStock: 100 },
  };
  const r = fight(
    [f],
    proof.foes(hero.level),
    { maxSeconds: cfg.seconds, mode: "esperado" },
    B,
  );
  const h = r.heroes[0]!;
  const hp = f.stats.hp;
  // O Dano Adiado que ficou por pagar é dano que entrou: sai da vida do fim.
  const owed = h.debt?.end ?? 0;
  const taken = Math.max(h.taken + owed, 0.001 * hp);
  const left = Math.max(0, h.hpPct * hp - owed);
  // Dano, ameaça e impacto pela janela inteira: quem cai antes do fim perde o resto dela.
  const side = Math.min(h.damage, (1 - (r.enemiesLeft[1] ?? 1)) * SIDE_HP);
  const dano = (h.damage - (1 - cfg.sideTarget) * side) / cfg.seconds;
  const out: GoalMeasures = {
    dano,
    aguentar: Math.max(1, r.seconds) * (1 + left / taken),
    ameaca: (h.threat[0] ?? 0) / cfg.seconds,
    impacto: (h.impact ?? 0) / cfg.seconds,
    cura: 0,
  };
  if (B.cfg.autoEquip.goals[goal].cura > 0) {
    if (CLASSES[hero.cls].thrown) out.cura = dano;
    else {
      const w = proof.ward(hero.level);
      const n = cfg.ward.patients;
      const wr = fight(
        [f, ...Array<FighterInput>(n).fill(w.patient)],
        w.foes,
        {
          maxSeconds: cfg.ward.seconds,
          mode: "esperado",
          carry: [undefined, ...Array<HeroCarry>(n).fill(w.carry)],
        },
        B,
      );
      const wh = wr.heroes[0]!;
      out.cura = wh.healed / cfg.ward.seconds;
    }
  }
  return out;
}

/** A nota do objetivo, relativa ao herói como está (1 = igual). */
export function goalScore(
  goal: BuildGoal,
  s: GoalMeasures,
  base: GoalMeasures,
  B: Balance = gameBalance,
): number {
  const w = B.cfg.autoEquip.goals[goal];
  const rel = (a: number, b: number) => (b > 0 ? a / b : a > 0 ? 2 : 1);
  let score = 0;
  for (const k of ["dano", "aguentar", "ameaca", "cura", "impacto"] as const)
    if (w[k] > 0) score += w[k] * rel(s[k], base[k]);
  return score;
}

// ------------------------------------------------------------ a escolha

export interface AutoEquipResult {
  equipment: Equipment;
  /** O objetivo que a conta usou (o da build). */
  goal: BuildGoal;
  /** O que trocou (o item que saiu volta para a mochila). */
  changes: { slot: GearSlot; from: ItemInstance | null; to: ItemInstance }[];
  /**
   * Trocas melhores que só saem com o ok do jogador: o item de agora é +14 ou mais (`refino`), é
   * um Lendário com perk que a luta de prova não mede (`perk`), a arma nova obriga a tirar a mão
   * secundária vestida (`empunhadura`, D117), ou o item novo traz uma Terceira via que tomaria o
   * lugar de uma opção de bifurcação escolhida (`via`, D148). No máximo uma por espaço.
   * `partner`: a mão secundária da mochila com que a arma foi medida e que entra junto com ela
   * (D119).
   */
  needsConfirmation: {
    slot: GearSlot;
    current: ItemInstance;
    candidate: ItemInstance;
    why: "refino" | "perk" | "empunhadura" | "via";
    partner?: OffhandItem;
  }[];
}

export interface AutoEquipOptions {
  /**
   * O jogador já aceitou mudar a empunhadura: a arma que tira a mão secundária entra sozinha quando
   * é a melhor, sem pedir o ok. É como joga o herói da jornada que caça sozinho (`sim/journey.ts`).
   */
  rewield?: boolean;
}

/** Com esta arma, a mão secundária de agora ainda cabe? */
function offhandFits(eq: Equipment): boolean {
  const off = eq.secundaria?.offhand;
  if (!off) return true;
  return offhandMismatch(off, eq.arma ? FAMILIES[eq.arma.family] : null) === null;
}

/** Os candidatos do espaço que entram na conta: os `max` de maior nível de item (depois, refino). */
function shortlist(
  candidates: ItemInstance[],
  slot: GearSlot,
  skip: (item: ItemInstance) => boolean,
  max: number,
): ItemInstance[] {
  const mine = candidates.filter((x) => x.slot === slot && !skip(x));
  if (mine.length <= max) return mine;
  return mine
    .map((item, i) => ({ item, i }))
    .sort(
      (a, b) =>
        b.item.ilvl - a.item.ilvl || b.item.refine - a.item.refine || a.i - b.i,
    )
    .slice(0, max)
    .map((x) => x.item);
}

/**
 * As mãos secundárias da mochila que o herói pode vestir com a arma de `eq` (D119), no máximo
 * `max`: a de maior nível de item de cada tipo primeiro (escudo, focus, aljava, punhal), depois as
 * outras, na mesma ordem. O espaço da mão secundária decide depois, entre todas, qual fica.
 */
function partnersFor(
  hero: BalanceHero,
  eq: Equipment,
  candidates: ItemInstance[],
  skip: (item: ItemInstance) => boolean,
  max: number,
  B: Balance,
): OffhandItem[] {
  const bare = { ...hero, equipment: { ...eq, secundaria: undefined } };
  const fit: { item: OffhandItem; i: number }[] = [];
  candidates.forEach((item, i) => {
    if (item.slot !== "secundaria" || skip(item)) return;
    if (!cannotEquip(bare, item, B)) fit.push({ item, i });
  });
  fit.sort(
    (a, b) =>
      b.item.ilvl - a.item.ilvl || b.item.refine - a.item.refine || a.i - b.i,
  );
  const kinds = new Set<string>();
  const first: OffhandItem[] = [];
  const rest: OffhandItem[] = [];
  for (const { item } of fit) {
    if (kinds.has(item.offhand)) rest.push(item);
    else {
      kinds.add(item.offhand);
      first.push(item);
    }
  }
  return [...first, ...rest].slice(0, max);
}

/** Um candidato do espaço, com o equipamento que resultaria e a nota dele. */
interface Trial {
  item: ItemInstance;
  eq: Equipment;
  score: number;
  /** A arma obrigaria a tirar a mão secundária vestida. */
  evicts: boolean;
  /** O item traz uma Terceira via que tomaria o lugar de uma opção escolhida (D148). */
  swaps: boolean;
  /** A mão secundária da mochila que entra junto (D119). */
  partner: OffhandItem | null;
}

/**
 * D148: a Terceira via do item tomaria o lugar de uma opção de bifurcação que o jogador escolheu:
 * a via é da classe do herói, a skill dela está num slot, há opção escolhida naquela bifurcação e
 * nenhum item já vestido traz a mesma via. Sem opção escolhida ali a via só soma, e o item entra
 * pela nota como qualquer outro.
 */
function swapsFork(
  hero: BalanceHero,
  skills: AnyHeroSkills,
  eq: Equipment,
  item: ItemInstance,
): boolean {
  const picks = (
    skills as { forks?: Record<string, (string | null)[] | undefined> }
  ).forks;
  if (!picks) return false;
  const vias = (it: ItemInstance | undefined) =>
    (it ? itemPerks(it) : []).flatMap((p) => {
      const v = perkClass(p) === hero.cls ? perkFork(p) : null;
      return v ? [v] : [];
    });
  const worn = Object.values(eq).flatMap((it) =>
    vias(it as ItemInstance | undefined),
  );
  return vias(item).some(
    (v) =>
      skills.slots.includes(v.skill) &&
      !!picks[v.skill]?.[v.fork] &&
      !worn.some((w) => w.skill === v.skill && w.fork === v.fork),
  );
}

export function autoEquip(
  hero: BalanceHero,
  skills: AnyHeroSkills,
  candidates: ItemInstance[],
  B: Balance = gameBalance,
  opts: AutoEquipOptions = {},
): AutoEquipResult {
  const proof = createProof(B);
  const { goal } = buildGoal(hero.cls, skills, B);
  let eq: Equipment = { ...hero.equipment };
  const changes: AutoEquipResult["changes"] = [];
  const needsConfirmation: AutoEquipResult["needsConfirmation"] = [];
  const used = new Set<ItemInstance>();
  // Um registro por espaço: o par põe a mão secundária, e o espaço dela pode trocá-la logo depois.
  const record = (
    slot: GearSlot,
    from: ItemInstance | null,
    to: ItemInstance,
  ) => {
    const prev = changes.find((c) => c.slot === slot);
    if (prev) prev.to = to;
    else changes.push({ slot, from, to });
  };

  for (const slot of AUTO_SLOTS) {
    const current =
      (eq as Record<string, ItemInstance | undefined>)[slot] ?? null;
    const list = shortlist(
      candidates,
      slot,
      (item) => used.has(item) || item === current,
      B.cfg.autoEquip.maxPerSlot,
    );
    if (list.length === 0) continue;
    const base = goalMeasures({ ...hero, equipment: eq }, skills, goal, proof);
    const scoreOf = (trialEq: Equipment) =>
      goalScore(
        goal,
        goalMeasures({ ...hero, equipment: trialEq }, skills, goal, proof),
        base,
        B,
      );
    const trials: Trial[] = [];
    for (const item of list) {
      const trialEq: Equipment = { ...eq, [slot]: item };
      const evicts = slot === "arma" && !offhandFits(trialEq);
      if (evicts) delete trialEq.secundaria;
      if (
        cannotEquip(
          { ...hero, equipment: { ...trialEq, [slot]: undefined } },
          item,
          B,
        )
      )
        continue;
      trials.push({
        item,
        eq: trialEq,
        score: scoreOf(trialEq),
        evicts,
        swaps: swapsFork(hero, skills, eq, item),
        partner: null,
      });
    }
    // D119: a arma que deixaria a mão secundária vazia é medida também com a mão secundária da
    // mochila que combina com ela, e fica com a melhor das duas notas.
    if (slot === "arma") {
      const pair = B.cfg.autoEquip.pair;
      const open = trials
        .filter((t) => !t.eq.secundaria)
        .map((t) => ({
          t,
          offs: partnersFor(
            hero,
            t.eq,
            candidates,
            (x) => used.has(x),
            pair.offhands,
            B,
          ),
        }))
        .filter((x) => x.offs.length > 0)
        .sort((a, b) => b.t.score - a.t.score)
        .slice(0, pair.weapons);
      for (const { t, offs } of open)
        for (const off of offs) {
          const pairEq: Equipment = { ...t.eq, secundaria: off };
          const score = scoreOf(pairEq);
          if (score > t.score) {
            t.score = score;
            t.eq = pairEq;
            t.partner = off;
            t.swaps =
              swapsFork(hero, skills, eq, t.item) ||
              swapsFork(hero, skills, eq, off);
          }
        }
    }
    let best: Trial | null = null;
    // D117: a arma que obrigaria a tirar a mão secundária vestida (a de duas mãos no lugar da
    // espada com escudo) muda a empunhadura, que é escolha da build: nunca entra sozinha.
    let rewield: Trial | null = null;
    // D148: o item cuja Terceira via tomaria o lugar de uma opção escolhida muda a build: também
    // não entra sozinho (num espaço vazio fica de fora, e o jogador veste se quiser).
    let rerouted: Trial | null = null;
    for (const t of trials) {
      if (t.score <= 1 + 1e-9) continue;
      if (t.evicts && current && !opts.rewield) {
        if (!rewield || t.score > rewield.score) rewield = t;
      } else if (t.swaps) {
        if (!rerouted || t.score > rerouted.score) rerouted = t;
      } else if (!best || t.score > best.score) best = t;
    }
    // Entra sozinha a melhor que mantém a empunhadura (abaixo); a outra espera o ok do jogador.
    const asked =
      rewield && current && (!best || rewield.score > best.score)
        ? rewield
        : null;
    if (asked && current)
      needsConfirmation.push({
        slot,
        current,
        candidate: asked.item,
        why: "empunhadura",
        ...(asked.partner ? { partner: asked.partner } : {}),
      });
    const askedVia =
      !asked && rerouted && current && (!best || rerouted.score > best.score)
        ? rerouted
        : null;
    if (askedVia && current)
      needsConfirmation.push({
        slot,
        current,
        candidate: askedVia.item,
        why: "via",
        ...(askedVia.partner ? { partner: askedVia.partner } : {}),
      });
    if (!best) continue;
    if (current) {
      // Sem os perks a nota não cai: a luta de prova não os enxerga, e o candidato ganhou de um
      // item que ela leu pela metade.
      const blind = (): boolean => {
        if (itemPerks(current).length === 0) return false;
        const bare: Equipment = { ...eq, [slot]: { ...current, perks: [] } };
        const s = goalMeasures(
          { ...hero, equipment: bare },
          skills,
          goal,
          proof,
        );
        return goalScore(goal, s, base, B) >= 1 - 1e-9;
      };
      const why =
        current.refine >= KEEP_REFINE_FROM
          ? ("refino" as const)
          : blind()
            ? ("perk" as const)
            : null;
      if (why) {
        if (!asked && !askedVia)
          needsConfirmation.push({
            slot,
            current,
            candidate: best.item,
            why,
            ...(best.partner ? { partner: best.partner } : {}),
          });
        continue;
      }
    }
    const offBefore = eq.secundaria ?? null;
    used.add(best.item);
    eq = best.eq;
    record(slot, current, best.item);
    if (best.partner) {
      used.add(best.partner);
      record("secundaria", offBefore, best.partner);
    }
  }
  return { equipment: eq, goal, changes, needsConfirmation };
}
