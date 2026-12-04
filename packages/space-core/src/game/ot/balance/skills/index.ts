import { type ClassId, CLASS_IDS } from "../content.ts";
import { ASSASSINO, CACADOR, MAGO } from "./dps.ts";
import type { SkillContent } from "./schema.ts";
import { DRUIDA, PADRE } from "./suportes.ts";
import { GUERREIRO, PALADINO } from "./tanques.ts";

/** As 42 skills do spec (§8), por classe, na ordem do spec. */
export const SKILLS_BY_CLASS: Record<ClassId, SkillContent[]> = {
  guerreiro: GUERREIRO,
  paladino: PALADINO,
  padre: PADRE,
  druida: DRUIDA,
  mago: MAGO,
  cacador: CACADOR,
  assassino: ASSASSINO,
  // As classes da Fase 5 nasceram na build nova (`skills/v2`): não têm skill na antiga.
  monge: [],
  alquimista: [],
};

export const SKILLS: SkillContent[] = Object.values(SKILLS_BY_CLASS).flat();

/**
 * As classes que têm a build de antes (6 skills e a árvore de adereços): as sete do lançamento. O
 * que mede o modelo antigo (os kits do gabarito, o §14 do spec) roda só nelas; a classe que nasceu
 * na build nova (o Monge, Fase 5) é medida na ficha dela (`skills/v2`).
 */
export const LEGACY_CLASS_IDS: readonly ClassId[] = CLASS_IDS.filter(
  (c) => SKILLS_BY_CLASS[c].length > 0,
);

/** Skill por classe e id (os ids se repetem entre classes? não; mas a busca é sempre pela classe). */
export function skillOf(cls: ClassId, id: string): SkillContent | undefined {
  return SKILLS_BY_CLASS[cls].find((s) => s.id === id);
}

/**
 * Os kits de referência do §8 ("Kits de referência usados no simulador"), 4 slots contra chefe, na
 * ordem de prioridade em que o gabarito os rodou.
 */
export const REFERENCE_KITS: Record<ClassId, string[]> = {
  guerreiro: [
    "golpe-provocador",
    "grito-de-guerra",
    "muralha-de-ferro",
    "ultima-resistencia",
  ],
  // D50: a Consagração (cura do paladino e, com a Terra Santa, do grupo) no lugar da Imposição.
  paladino: [
    "golpe-sagrado",
    "consagracao",
    "escudo-da-fe",
    "bencao-da-egide",
  ],
  padre: ["curar", "escudo-sagrado", "santuario", "bencao"],
  // D42, druida de batalha: cura contínua, dano que cura, dano em área e o buff do grupo.
  druida: ["rejuvenescer", "espinhos", "raizes", "cancao-da-floresta"],
  mago: ["meteoro", "raio-em-cadeia", "seta-arcana", "escudo-de-mana"],
  cacador: [
    "marca-do-cacador",
    "foco-mortal",
    "tiro-perfurante",
    "rajada-dupla",
  ],
  assassino: [
    "danca-das-laminas",
    "emboscada",
    "sequencia-letal",
    "lamina-envenenada",
  ],
  // Nasceu na build nova: o kit de referência dele é o plano de `sim/referenceBuild.ts`.
  monge: [],
  alquimista: [],
};

/**
 * Do T4 em diante (L70, quando começa a Invocação do §12.3), o kit de chefe muda onde a classe precisa
 * responder aos lacaios. O paladino trocava a Égide pela Consagração (P63); desde a D50 a Consagração
 * já está no kit de todo tier (com a Bênção da Égide), então nenhuma classe muda mais no T4.
 */
export const REFERENCE_KITS_T4: Partial<Record<ClassId, string[]>> = {
  // D66: o Cruzado troca a Bênção da Égide pela Devoção (tanca o que cai nos aliados).
  paladino: ["golpe-sagrado", "consagracao", "escudo-da-fe", "intervencao-divina"],
};

/** Kits solo (§8): tanques trocam uma defensiva por área; padre com Luz Sagrada; druida com Raízes. */
export const REFERENCE_SOLO_KITS: Record<ClassId, string[]> = {
  ...REFERENCE_KITS,
  guerreiro: [
    "golpe-provocador",
    "redemoinho",
    "muralha-de-ferro",
    "ultima-resistencia",
  ],
  paladino: [
    "golpe-sagrado",
    "consagracao",
    "escudo-da-fe",
    "imposicao-de-maos",
  ],
  padre: ["curar", "luz-sagrada", "escudo-sagrado", "bencao"],
  druida: ["rejuvenescer", "espinhos", "raizes", "pele-de-carvalho"],
};

export * from "./schema.ts";
