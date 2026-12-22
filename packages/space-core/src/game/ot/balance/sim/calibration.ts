import type { FighterInput } from "../combat/types.ts";
import { type ClassId, type RarityId, STATS } from "../content.ts";
import { HUNT_FARM_ABOVE } from "../dungeons/catalog.ts";
import { heroFighter } from "../fighter.ts";
import { type Balance, balance as gameBalance } from "../formulas.ts";
import { type ReferenceOptions, createReference } from "../reference.ts";
import { learnableSkills, MAX_SLOTS } from "../skills/tree.ts";
import { limitMechanics, referenceSkills } from "./encounters.ts";
import { referenceBuild, referencePotions } from "./referenceBuild.ts";

/**
 * Os grupos que calibram o aperto de cada DG (D41, scripts/gen-edge.ts) e que os testes cobram: no
 * perfil do limite, cada um vence a DG no modo esperado e 9 em 10 corridas no aleatório. A DG fica no
 * ponto do mais frágil deles, para mais de uma composição servir (o dono: "não estou pedindo que
 * isso seja engessado").
 */

/**
 * Masmorra e Região (5): tanque + cura + 3 de dano (com o padre e, desde a D42, com o druida de
 * batalha como cura única); tanque + 2 curas + 2; 2 tanques + cura + 2; e, desde a D50, o paladino
 * de tanque único (com padre e com druida): ele não segura como o guerreiro, mas mantém a party viva.
 */
export const LIMIT_GROUP_PARTIES: readonly (readonly ClassId[])[] = [
  ["guerreiro", "padre", "mago", "cacador", "assassino"],
  ["guerreiro", "druida", "mago", "cacador", "assassino"],
  ["guerreiro", "padre", "druida", "mago", "cacador"],
  ["guerreiro", "paladino", "padre", "mago", "cacador"],
  // D50: o paladino de tanque único (com padre e com druida) também tem de manter a party viva.
  ["paladino", "padre", "mago", "cacador", "assassino"],
  ["paladino", "druida", "mago", "cacador", "assassino"],
];

/**
 * D53: o farm de Masmorra do próprio nível — tanque + cura + dano ABAIXO do limite (`belowLimitFighter`)
 * vencem ~9 em 10. Mais perto do limite, a composição pesa menos (o dono: "conforme os players vão
 * chegando do limite, vai reduzindo a necessidade da comp"). São referências, não obrigação.
 */
export const FARM_TRIOS: readonly (readonly ClassId[])[] = [
  ["guerreiro", "padre", "mago"],
  ["paladino", "druida", "cacador"],
  // Mais gente não pode deixar o farm mais difícil (a sala cresce com o grupo): o de 4 e o de 5
  // abaixo do limite também farmam (o mago da jornada em grupo de 4 empacava no L80). D134: com
  // rolagem, nas 37 Masmorras o de 4 e o de 5 vencem 99,4% e o trio 94,9%; o de 5 só fica atrás do
  // trio nas Masmorras 40, 60 e 80 (94% contra 99%), com uma cura para quatro.
  ["guerreiro", "padre", "mago", "cacador"],
  ["guerreiro", "padre", "mago", "cacador", "assassino"],
];

/**
 * D53: a Região (o chefe do 500 e os de cada 50 níveis) — 4 heróis no limite perfeito vencem, apertado,
 * em cada uma destas composições: tanque, tanque, cura, dano; tanque, cura, cura, dano; tanque, cura,
 * dano, dano.
 */
export const REGION_PARTIES: readonly (readonly ClassId[])[] = [
  ["guerreiro", "paladino", "padre", "mago"],
  ["guerreiro", "padre", "druida", "cacador"],
  ["guerreiro", "padre", "mago", "assassino"],
];

/** Caçada sozinho: cada classe de dano (o tanque e o suporte caçam com folga, D41). */
export const LIMIT_HUNT_SOLO: readonly (readonly ClassId[])[] = [
  ["mago"],
  ["cacador"],
  ["assassino"],
];

/**
 * Caçada em grupo: cada tamanho com o seu golpe (DungeonEdge.party). No limite, cada grupo vence a
 * Caçada do próprio nível; e, desde a D124, os mesmos grupos com o herói de quem chega
 * (`arrivingFighter`, 10 acima dela) vencem a Caçada que o jogo recomenda a eles.
 */
export const LIMIT_HUNT_GROUPS: Readonly<
  Record<number, readonly (readonly ClassId[])[]>
> = {
  2: [
    ["mago", "cacador"],
    ["guerreiro", "assassino"],
  ],
  3: [
    ["guerreiro", "mago", "cacador"],
    ["padre", "mago", "assassino"],
  ],
  // 27/11/2026 (pedido do dono): a Caçada abriu para 4 e 5 e cresce com eles; cada tamanho tem o seu
  // golpe, calibrado como o do trio (um grupo com tanque e sem cura, outro com cura e sem tanque).
  4: [
    ["guerreiro", "mago", "cacador", "assassino"],
    ["padre", "mago", "cacador", "assassino"],
  ],
  5: [
    ["guerreiro", "druida", "mago", "cacador", "assassino"],
    ["padre", "druida", "mago", "cacador", "assassino"],
  ],
};

/**
 * De que kit sai o herói de calibragem. O padrão (D91) é a build nova: a build recomendada da classe,
 * a de grupo ou, com `solo`, a de quem caça sozinho (sim/referenceBuild.ts). "antigo" é o kit de
 * referência de antes (as skills antigas com a Potência esperada), que fica para comparar.
 */
export type CalibrationKit = "novo" | "antigo";

export interface CalibrationBuild {
  /** A build de quem caça sozinho no lugar da de grupo. */
  solo?: boolean;
  kit?: CalibrationKit;
  /** Uma build recomendada da classe pelo id, no lugar da do papel (a matriz mede todas). */
  plan?: string;
}

const buildOf = (o: CalibrationBuild) =>
  o.plan ? { plan: o.plan } : o.solo ? ("solo" as const) : ("grupo" as const);

/**
 * D53: o herói abaixo do limite — os itens do nível na raridade de referência com o refino do farm
 * (`limit.farmRefine`), afixos e atributos de referência e a build recomendada, com as poções do jogo.
 */
export function belowLimitFighter(
  cls: ClassId,
  level: number,
  opts: CalibrationBuild = {},
  B: Balance = gameBalance,
): FighterInput {
  const R0 = createReference(B);
  const L = Math.max(1, level);
  const potions = referencePotions(cls, L, B, R0);
  if (opts.kit !== "antigo") {
    const b = referenceBuild(cls, L, buildOf(opts), B, R0, {
      refine: B.cfg.limit.farmRefine,
    });
    return heroFighter(b.hero, b.skills, { potions }, B, R0);
  }
  const h = R0.referenceBalanceHero(cls, L, { refine: B.cfg.limit.farmRefine });
  const hs = referenceSkills(
    cls,
    B.tierFor(h.job),
    h.job,
    opts.solo ?? false,
    B,
    "gabarito",
  );
  return heroFighter(h, hs, { potions }, B, R0);
}

// D53: o herói solo que farma a Caçada está este tanto acima dela. O número mora no catálogo, que
// tira dele o nível recomendado da Caçada (D123); aqui segue exportado para o gerador.
export { HUNT_FARM_ABOVE };

/**
 * D95: quem acaba de chegar à Caçada `hunt` — o herói 10 níveis acima dela (D53: é quem a farma), com
 * a build de caça da classe e os itens da Caçada de baixo (`limit.arriving`), com as poções do jogo.
 * É o piso do golpe e do Cataclismo da Caçada no gerador, e o que a jornada solo confere.
 *
 * D124: quem chega em grupo é o mesmo herói. Ele vem com a build de caça (é a que traz de casa) ou,
 * com `build: "grupo"`, com a de grupo da classe; o gerador cobra as duas.
 */
export function arrivingFighter(
  cls: ClassId,
  hunt: number,
  B: Balance = gameBalance,
  build: "solo" | "grupo" = "solo",
): FighterInput {
  const R0 = createReference(B);
  const { itemsBelow, refine } = B.cfg.limit.arriving;
  const L = Math.max(1, hunt + HUNT_FARM_ABOVE);
  const potions = referencePotions(cls, L, B, R0);
  const b = referenceBuild(cls, L, build, B, R0, {
    refine,
    ilvl: Math.max(1, hunt - itemsBelow),
  });
  return heroFighter(b.hero, b.skills, { potions }, B, R0);
}

/** Um degrau abaixo do limite num eixo (D41: o relatório mede quanto cada um perde). */
export interface LimitStep {
  id: "refino" | "raridade" | "nivel" | "atributos" | "kit";
  label: string;
}

export const LIMIT_STEPS: readonly LimitStep[] = [
  { id: "refino", label: "refino −6" },
  { id: "raridade", label: "raridade −1" },
  { id: "nivel", label: "nível −5" },
  { id: "atributos", label: "atributos iguais" },
  { id: "kit", label: "kit fora do meta" },
];

const RARITY_ORDER = ["comum", "incomum", "raro", "epico", "lendario"] as const;

/**
 * O herói no perfil do limite (item da faixa, afixos e atributos da classe e a build recomendada, com
 * a arma dela), com as poções do jogo; com `step`, um degrau abaixo num eixo. É o herói do gerador do
 * aperto, dos testes e do relatório.
 */
export function limitFighter(
  cls: ClassId,
  level: number,
  opts: CalibrationBuild & { step?: LimitStep["id"] } = {},
  B: Balance = gameBalance,
): FighterInput {
  const RL = createReference(B, "limite");
  const R0 = createReference(B);
  const L = Math.max(1, opts.step === "nivel" ? level - 5 : level);
  const bands = B.cfg.limit.bands;
  const band = bands.find((b) => L <= b.upTo) ?? bands[bands.length - 1]!;
  const ref: ReferenceOptions =
    opts.step === "refino"
      ? { refine: Math.max(0, band.refine - 6) }
      : opts.step === "raridade"
        ? {
            rarity:
              RARITY_ORDER[
                Math.max(0, RARITY_ORDER.indexOf(band.rarity as RarityId) - 1)
              ]!,
          }
        : opts.step === "atributos"
          ? {
              attrs: B.allocateByWeights(
                B.attributePoints(L),
                STATS.map((s) => [s, 1] as const),
              ),
            }
          : {};
  const potions = referencePotions(cls, L, B, R0);
  if (opts.kit !== "antigo") {
    // "kit fora do meta": a mesma build com os slots na ordem da ficha (a IA já é a padrão).
    const b = referenceBuild(
      cls,
      L,
      buildOf(opts),
      B,
      RL,
      ref,
      opts.step === "kit",
    );
    return heroFighter(b.hero, b.skills, { potions }, B, R0);
  }
  const h = RL.referenceBalanceHero(cls, L, ref);
  const hs = referenceSkills(
    cls,
    B.tierFor(h.job),
    h.job,
    opts.solo ?? false,
    B,
    "gabarito",
  );
  limitMechanics(cls, hs);
  if (opts.step === "kit") {
    // O kit na ordem em que as skills se aprendem, com a IA padrão de cada uma.
    hs.slots = learnableSkills(cls, hs.tier)
      .map((s) => s.id)
      .slice(0, MAX_SLOTS);
    hs.ai = {};
  }
  return heroFighter(h, hs, { potions }, B, R0);
}
