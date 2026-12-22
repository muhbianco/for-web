import { Rng } from "../../../rng.ts";
import { ammoSum, ammoTotal } from "../ammo.ts";
import { randomSource } from "../combat/fight.ts";
import type { FighterInput } from "../combat/types.ts";
import { type ClassId, ARMOR_SLOTS, CLASSES, FAMILIES } from "../content.ts";
import { type DungeonDef, DUNGEONS } from "../dungeons/catalog.ts";
import { type Balance, balance as gameBalance } from "../formulas.ts";
import {
  type HeroV5,
  type OwnedItem,
  applyRun,
  autoEquipBag,
  buyAmmo,
  buyPotions,
  createHero,
  equipItem,
  evolveTier,
  heroRunFighter,
  raiseAttributes,
  refineItem,
  sellItem,
  spendSkillPoint,
  usesAmmo,
} from "../hero.ts";
import { KEEP_REFINE_FROM } from "../items/autoequip.ts";
import { jobXpOf } from "../items/legendary.ts";
import { createMonsters } from "../monsters/generate.ts";
import { ammoPackPrice, potionPrice } from "../npcs/merchant.ts";
import { runLoot } from "../run/loot.ts";
import { runRewards } from "../run/rewards.ts";
import { simulateRun } from "../run/simulate.ts";
import { learnableSkills, skillCapacity } from "../skills/tree.ts";
import { isV2 } from "../skills/v2/build.ts";
import { KITS_V2 } from "../skills/v2/index.ts";
import { planBuild, planFor } from "../skills/v2/plan.ts";
import { createEncounters } from "./encounters.ts";
import {
  REFERENCE_BELT,
  referenceGear,
  referencePlan,
} from "./referenceBuild.ts";

/**
 * A jornada de um jogador (P81, pedida pelo dono em 25/11/2026): um herói recém-criado sobe com as regras
 * do jogo, corrida a corrida — XP, ouro, drops e minério de verdade; distribui os atributos e gasta os
 * pontos de habilidade como o perfil de referência; evolui no marco; auto-equipa; vende o que sobra;
 * refina até +8 o que veste e repõe as poções. Mede se ele acompanha a curva do conteúdo (o perfil
 * Raro +8 do próprio nível) e onde empaca. O modo "grupo" faz Masmorra do 40 em diante com 3
 * companheiros no perfil de referência do nível dele.
 *
 * O jogador da jornada aperta "aplicar" depois de cada corrida e dá o ok à troca do Lendário cujo
 * perk a luta de prova não mede (D120): sem esse ok, o padre que ganhava um cetro Lendário no 40
 * chegava ao 90 com ele, 50 níveis de item atrás, e empacava. Em grupo não dá o ok à arma que tira a
 * mão secundária (D117).
 */

export interface JourneyOptions {
  /** Até que nível (padrão 100). */
  to?: number;
  /** "solo": só Caçada; "grupo": Masmorra do 40 em diante, Caçada antes. */
  mode?: "solo" | "grupo";
  /** Proficiência: "dojo" = a recomendada para o nível (treinou), "nenhuma" = fica em 1. */
  proficiency?: "dojo" | "nenhuma";
  /** Teto de corridas (a jornada para e registra onde ficou). */
  maxRuns?: number;
  /** Derrotas seguidas que contam como "empacou" no nível. */
  stuckAfter?: number;
  /**
   * Depois de tantas derrotas seguidas, caça na Caçada de baixo (10 níveis abaixo) até subir de
   * nível, como faria um jogador que bateu na parede. Sem isso, insiste na do próprio nível.
   */
  retreatAfter?: number;
  /**
   * "selo": o jogador que segue a tela (D123). Entra sempre na DG mais alta do tipo que o jogo marca
   * como recomendada para o nível dele (`DungeonDef.minLevel`), sem a prudência do jogador da jornada
   * (não farma 10 abaixo, não recua depois da derrota). É a prova de que a recomendação do jogo leva
   * alguém do 1 ao 100.
   */
  follow?: "selo";
  seed?: number;
}

export interface JourneyLevelMark {
  level: number;
  runs: number;
  losses: number;
  /** Nível médio dos itens vestidos menos o nível do herói (quanto o equipamento fica atrás). */
  gearLag: number;
  /** Refino médio do que veste. */
  refine: number;
  gold: number;
}

export interface JourneyResult {
  cls: ClassId;
  reached: number;
  runs: number;
  losses: number;
  /**
   * O tempo de luta somado de todas as corridas, em segundos (D118: o número de corridas não vê que a
   * corrida mais curta rende mais por hora).
   */
  seconds: number;
  stuckAt: number | null;
  /** Ouro em poções / ouro ganho, na jornada toda. */
  potionShare: number;
  /** Ouro em munição / ouro ganho (só quem usa arco ou besta; D75). */
  ammoShare: number;
  /** Corridas em que a munição acabou no meio (o resto foi tiro improvisado). */
  ammoDry: number;
  marks: JourneyLevelMark[];
  /**
   * Quando o herói chegou a cada nível (índice = nível): corridas e segundos de luta acumulados até
   * ali. É o ritmo trecho a trecho, que os marcos não mostram (D125).
   */
  reachedAt: { runs: number; seconds: number }[];
  /** O herói no fim (onde chegou ou empacou), para medir a corrida que travou. */
  hero: HeroV5;
}

const MARKS = [10, 20, 30, 40, 50, 70, 100, 150, 200];

/** Quanta munição o jogador da jornada mantém (D75): cobre a corrida mais longa medida, com folga. */
const AMMO_KEEP = 500;

/**
 * Até quantos níveis acima dele o jogador da jornada tenta uma DG (a entrada "R − 5" da D14). É a
 * regra dele, não a do jogo: a recomendação da tela (`minLevel`) mudou na D123 e ele seguiu igual.
 */
const TRIES_ABOVE = 5;

/** A Caçada (ou Masmorra) mais alta que o jogador da jornada tenta (até `TRIES_ABOVE` acima dele). */
function pickDungeon(
  level: number,
  kind: DungeonDef["kind"],
  cautious: boolean,
): DungeonDef {
  let best: DungeonDef | null = null;
  for (const d of DUNGEONS)
    if (
      d.kind === kind &&
      d.level - TRIES_ABOVE <= level &&
      (!cautious || d.level <= level) &&
      (!best || d.level > best.level)
    )
      best = d;
  return best ?? DUNGEONS.find((d) => d.kind === "cacada")!;
}

/** A DG do tipo que a tela marca como recomendada para o nível: a mais alta com `minLevel` até ele. */
function sealedDungeon(level: number, kind: DungeonDef["kind"]): DungeonDef {
  let best: DungeonDef | null = null;
  for (const d of DUNGEONS)
    if (
      d.kind === kind &&
      d.minLevel <= level &&
      (!best || d.level > best.level)
    )
      best = d;
  return best ?? DUNGEONS.find((d) => d.kind === "cacada")!;
}

/** Atributos até a distribuição de referência do nível. */
function allocate(h: HeroV5, B: Balance): HeroV5 {
  const target = B.allocateByWeights(
    B.attributePoints(h.level),
    CLASSES[h.cls].referenceBuild,
  );
  const add: Partial<Record<keyof HeroV5["attrs"], number>> = {};
  for (const k of Object.keys(target) as (keyof HeroV5["attrs"])[]) {
    const d = target[k] - h.attrs[k];
    if (d > 0) add[k] = d;
  }
  if (Object.keys(add).length === 0) return h;
  const r = raiseAttributes(h, add, B);
  return r.ok ? r.hero : h;
}

/**
 * A build nova na jornada: evolui no marco e fica com a build recomendada da empunhadura no job de
 * agora. É a build recomendada refeita a cada passo (como quem redistribui sem custo): a jornada
 * mede o que a build que o jogo oferece rende em cada job, não o caminho de compra ponto a ponto.
 */
function growBuild(h: HeroV5, solo: boolean, B: Balance): HeroV5 {
  const kit = KITS_V2[h.cls];
  if (!kit || !isV2(h.skills)) return h;
  for (let e = evolveTier(h, B); e.ok; e = evolveTier(h, B)) h = e.hero;
  const arma = h.equipment.arma;
  // Sozinho, o herói veste a build de caça da classe, a mesma que calibra as Caçadas (D91): com a de
  // grupo o tanque e o suporte não caçam nem a Caçada de baixo. Em grupo, a da empunhadura.
  const plan = solo
    ? referencePlan(h.cls, "solo")
    : planFor(
        kit,
        {
          hands: arma ? FAMILIES[arma.family].hands : 1,
          shield: h.equipment.secundaria?.offhand === "escudo",
        },
        h.skills.slots,
      );
  const built = planBuild(h.cls, h.job, plan, B);
  return { ...h, skills: { ...built, resets: h.skills.resets } };
}

/**
 * Sozinho, o herói veste a arma que a build de caça pede assim que tem uma, como quem segue a build
 * recomendada: "escolher o melhor sozinho" olha só a nota do item e trocava o machado do Berserker por
 * uma adaga com escudo. Vale a arma da família da build que esteja até uma faixa (10 níveis de item)
 * atrás da que o herói veste; sem nenhuma, fica a que o jogo escolheu.
 */
function wearPlanWeapon(h: HeroV5, B: Balance): HeroV5 {
  if (!KITS_V2[h.cls]) return h;
  const want = referenceGear(h.cls, referencePlan(h.cls, "solo")).weapon;
  const cur = h.equipment.arma;
  if (cur?.family === want) return h;
  const best = h.bag
    .filter((x) => x.slot === "arma" && x.family === want)
    .sort((a, b) => b.ilvl - a.ilvl || b.refine - a.refine)[0];
  if (!best || (cur && best.ilvl < cur.ilvl - 10)) return h;
  const r = equipItem(h, best.uid, B);
  return r.ok ? r.hero : h;
}

/** Gasta os pontos de habilidade: Potência nas skills dos slots, depois Eficiência; evolui no marco. */
function growSkills(h: HeroV5, solo: boolean, B: Balance): HeroV5 {
  if (isV2(h.skills)) return growBuild(h, solo, B);
  for (let guard = 0; guard < 400; guard++) {
    let spent = false;
    for (const target of ["potencia", "eficiencia"] as const) {
      for (const id of h.skills.slots) {
        const r = spendSkillPoint(h, id, target, B);
        if (r.ok) {
          h = r.hero;
          spent = true;
          break;
        }
      }
      if (spent) break;
    }
    if (!spent) {
      // Sobrou ponto e não cabe nos slots: põe em qualquer skill aprendida com espaço.
      const sk = h.skills;
      if (isV2(sk)) break;
      const s = learnableSkills(h.cls, sk.tier).find(
        (x) =>
          sk.builds[x.id] && skillCapacity(x, sk.builds[x.id]!, sk.tier, B) > 0,
      );
      const m = s?.mechanics.find(
        (x) =>
          x.unlockTier <= sk.tier &&
          (sk.builds[s.id]!.mechanics[x.id] ?? 0) < B.cfg.skills.mechanicMax,
      );
      const r = s
        ? spendSkillPoint(h, s.id, m ? { mechanic: m.id } : "eficiencia", B)
        : null;
      if (r && r.ok) {
        h = r.hero;
        continue;
      }
      const e = evolveTier(h, B);
      if (e.ok) {
        h = e.hero;
        continue;
      }
      break;
    }
  }
  return h;
}

/** Refina até +8 (o certo) o que veste (arma, armadura, escudo), enquanto tiver ouro e minério. */
function refine(h: HeroV5, rng: () => number, B: Balance): HeroV5 {
  const slots = ["arma", ...ARMOR_SLOTS, "secundaria"] as const;
  for (let guard = 0; guard < 80; guard++) {
    let done = false;
    for (const slot of slots) {
      const it = (h.equipment as Record<string, OwnedItem | undefined>)[slot];
      if (!it || it.refine >= 8) continue;
      const r = refineItem(h, it.uid, { next: rng }, false, B);
      if (r.ok) {
        h = r.hero;
        done = true;
      }
    }
    if (!done) break;
  }
  return h;
}

function gearMarks(h: HeroV5): { lag: number; refine: number } {
  const worn = Object.values(h.equipment).filter(Boolean) as OwnedItem[];
  if (worn.length === 0) return { lag: -h.level, refine: 0 };
  const il = worn.reduce((a, x) => a + x.ilvl, 0) / worn.length;
  const rf = worn.reduce((a, x) => a + x.refine, 0) / worn.length;
  return { lag: il - h.level, refine: rf };
}

export function simulateJourney(
  cls: ClassId,
  opts: JourneyOptions = {},
  B: Balance = gameBalance,
): JourneyResult {
  const to = opts.to ?? 100;
  const mode = opts.mode ?? "solo";
  const maxRuns = opts.maxRuns ?? 6000;
  const stuckAfter = opts.stuckAfter ?? 12;
  const rng = new Rng(opts.seed ?? 1);
  const rand = randomSource(rng);
  const roll = () => rand.next();
  const M = createMonsters(B);
  const E = createEncounters(B);
  let n = 0;
  const newId = () => `j${++n}`;
  let h = createHero(cls, newId, B);
  // O cinto do herói de referência (o alquimista leva a poção de vida grande).
  const beltSize = REFERENCE_BELT[cls];
  if (beltSize) h = { ...h, belt: { ...h.belt, hp: beltSize } };
  let runs = 0;
  let losses = 0;
  let seconds = 0;
  let streak = 0;
  let earned = 0;
  let spentOnPotions = 0;
  let spentOnAmmo = 0;
  let ammoDry = 0;
  let stuckAt: number | null = null;
  let cautiousUntil = 0;
  /** O nível em que bateu na parede e foi para a Caçada de baixo (`retreatAfter`). */
  let retreatAt: number | null = null;
  const marks: JourneyLevelMark[] = [];
  let nextMark = 0;
  const reachedAt: JourneyResult["reachedAt"] = [
    { runs: 0, seconds: 0 },
    { runs: 0, seconds: 0 },
  ];

  while (h.level < to && runs < maxRuns) {
    h = allocate(h, B);
    h = growSkills(h, mode === "solo", B);
    if (opts.proficiency === "dojo")
      h = {
        ...h,
        proficiency: Math.max(h.proficiency, B.recommendedProficiency(h.level)),
      };
    const group = mode === "grupo" && h.level >= 40;
    // Perdeu: volta para a do próprio nível (ou abaixo) até subir de nível, como um jogador faria.
    const retreating = !group && retreatAt === h.level;
    // D53: sozinho se farma a Caçada 10 abaixo, fora da zona de entrada (lá, a do próprio nível).
    const farm = !group && h.level > B.cfg.limit.entryHuntsUpTo ? 10 : 0;
    const kind = group ? "masmorra" : "cacada";
    const d =
      opts.follow === "selo"
        ? sealedDungeon(h.level, kind)
        : pickDungeon(
            (retreating ? h.level - 10 : h.level) - farm,
            kind,
            cautiousUntil > h.level || streak > 0 || retreating,
          );
    const me = heroRunFighter(h, B);
    const party: FighterInput[] = group
      ? [
          me,
          ...(["guerreiro", "padre", "mago", "cacador", "druida"] as const)
            .filter((c) => c !== cls)
            .slice(0, 3)
            // D91: os parceiros são os heróis de referência na build nova (a de grupo de cada classe).
            .map((c) => E.fighter(c, h.level, { source: "build" })),
        ]
      : [me];
    const r = simulateRun(d, party, { mode: "aleatorio", random: rand }, B, M);
    runs++;
    seconds += r.seconds;
    const won = r.outcome === "vitoria";
    if (!won) {
      losses++;
      streak++;
      cautiousUntil = h.level + 1;
      if (opts.retreatAfter !== undefined && streak >= opts.retreatAfter)
        retreatAt = h.level;
    } else streak = 0;
    const levels = party.map(() => h.level);
    const rw = runRewards(d, levels, r, B).heroes[0]!;
    const loot = runLoot(
      d,
      party.map((p) => p.cls),
      r,
      rand,
      B,
    );
    const items = loot.items
      .filter((x) => x.hero === 0)
      .map((x) => ({ ...x.item, uid: newId() }));
    const potionsUsed = {
      hp: r.rooms.reduce((a, x) => a + x.heroes[0]!.hpPotions, 0),
      mp: r.rooms.reduce((a, x) => a + x.heroes[0]!.mpPotions, 0),
    };
    // D75: cada ataque básico de arco ou besta gastou 1 munição do estoque.
    const ammoSpent = ammoSum(r.rooms.map((x) => x.heroes[0]!.ammoUsed));
    const applied = applyRun(
      h,
      {
        xp: rw.xp,
        jobXp: jobXpOf(rw.xp, h.equipment, B),
        gold: rw.gold,
        items,
        ores: loot.ores[0] ?? {},
        stones: loot.protectionStones[0] ?? 0,
        potionsUsed,
        ammoUsed: ammoTotal(ammoSpent),
        ammoSpent,
      },
      B,
    );
    if (usesAmmo(h) && ammoTotal(ammoSpent) >= ammoTotal(h.ammo)) ammoDry++;
    if (applied.ok) h = applied.hero;
    while (reachedAt.length <= h.level) reachedAt.push({ runs, seconds });
    earned += rw.gold;
    // Veste o melhor e vende o resto (o +14 fica). Sozinho ele aceita a arma que muda a empunhadura
    // (logo abaixo volta para a da build de caça); em grupo guarda a do papel, como o jogo faz sem
    // o ok do jogador (D117): era aqui que o guerreiro largava o escudo e virava o grupo sem tanque.
    const ae = autoEquipBag(h, B, { rewield: mode === "solo" });
    if (ae.ok) {
      h = ae.hero;
      // D120: o ok do jogador ao Lendário de perk que a conta não mede (a peça que mediu melhor entra).
      for (const c of ae.confirm) {
        if (c.why !== "perk") continue;
        for (const uid of [c.uid, c.partner]) {
          const e = uid ? equipItem(h, uid, B) : null;
          if (e?.ok) h = e.hero;
        }
      }
    }
    if (mode === "solo") h = wearPlanWeapon(h, B);
    for (const it of [...h.bag])
      if (it.refine < KEEP_REFINE_FROM) {
        const s = sellItem(h, it.uid, true, B);
        if (s.ok) h = s.hero;
      }
    // Repõe a munição comum (D75): pacotes até ter `AMMO_KEEP`, antes das poções (é o mais barato).
    if (usesAmmo(h)) {
      const pack = ammoPackPrice("comum", h.level, B);
      const want = Math.ceil(
        Math.max(0, AMMO_KEEP - ammoTotal(h.ammo)) / pack.units,
      );
      const can = Math.min(want, Math.floor(h.gold / Math.max(1, pack.gold)));
      if (can > 0) {
        const b = buyAmmo(h, "comum", can, B);
        if (b.ok) {
          h = b.hero;
          spentOnAmmo += b.cost;
        }
      }
    }
    // Repõe as poções do cinto até 100 pequenas de cada (ou o mesmo em poções maiores), com o
    // ouro que tiver.
    for (const kind of ["hp", "mp"] as const) {
      const size = h.belt[kind];
      const mult = B.cfg.potions.sizes[size].mult;
      const want = Math.ceil(100 / mult) - h.potions[kind][size];
      const price = potionPrice(h.level, B)[kind] * mult;
      const can = Math.min(want, Math.floor(h.gold / Math.max(1, price)));
      if (can > 0) {
        const b = buyPotions(h, kind, size, can, B);
        if (b.ok) {
          h = b.hero;
          spentOnPotions += b.cost;
        }
      }
    }
    // D158: o refino vem depois da poção. Na escada de 20 sempre há um degrau que cabe no troco, e quem
    // refinava antes ia para a corrida seguinte sem poção (medido em 12 sementes por classe: com a
    // poção primeiro, a escada de 10 e a de 20 dão as mesmas corridas e derrotas).
    h = refine(h, roll, B);
    while (nextMark < MARKS.length && h.level >= MARKS[nextMark]!) {
      const g = gearMarks(h);
      marks.push({
        level: MARKS[nextMark]!,
        runs,
        losses,
        gearLag: Math.round(g.lag * 10) / 10,
        refine: Math.round(g.refine * 10) / 10,
        gold: h.gold,
      });
      nextMark++;
    }
    if (streak >= stuckAfter) {
      stuckAt = h.level;
      break;
    }
  }
  return {
    cls,
    reached: h.level,
    runs,
    losses,
    seconds,
    stuckAt,
    potionShare: earned > 0 ? spentOnPotions / earned : 0,
    ammoShare: earned > 0 ? spentOnAmmo / earned : 0,
    ammoDry,
    marks,
    reachedAt,
    hero: h,
  };
}
