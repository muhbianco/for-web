import { z } from "zod";

/**
 * Conteúdo declarativo do rebalanceamento (spec §0.3): classes (§6), famílias de arma, mão secundária,
 * armaduras, raridades e munição (§9). É dado, não código: a engine interpreta e os testes validam com
 * os schemas abaixo. Skills, adereços, afixos, monstros e DGs entram nas fases seguintes.
 */

export const STATS = ["FOR", "AGI", "VIT", "INT", "DES", "SOR"] as const;
export type Stat = (typeof STATS)[number];
export type Stats = Record<Stat, number>;

export const CLASS_IDS = [
  "guerreiro",
  "paladino",
  "padre",
  "druida",
  "mago",
  "cacador",
  "assassino",
  // Fase 5 do rework: as duas classes novas entram no fim, para a ordem das sete não mudar.
  "monge",
  "alquimista",
] as const;
export type ClassId = (typeof CLASS_IDS)[number];

/**
 * As classes que nasceram depois do lançamento (Fase 5 do rework). O servidor só deixa criar o
 * herói de uma delas quando o operador abre (`SPACE_GAME_CLASSES`): o deploy sobe com elas
 * fechadas e a abertura é uma chave, sem deploy. Quem já tem o herói continua com ele.
 */
export const GATED_CLASS_IDS: readonly ClassId[] = ["monge", "alquimista"];

/** As classes que um servidor oferece para criar: as do lançamento e, das novas, as que ele abriu. */
export function offeredClasses(open: readonly ClassId[] = []): ClassId[] {
  return CLASS_IDS.filter(
    (c) => !GATED_CLASS_IDS.includes(c) || open.includes(c),
  );
}

export const FAMILY_IDS = [
  "espada",
  "machado",
  "lanca",
  "martelo",
  "maca",
  "adaga",
  "katar",
  "arco",
  "besta",
  "cajado",
  "cetro",
  "bastao",
] as const;
export type FamilyId = (typeof FAMILY_IDS)[number];

/** Punhal (27/11/2026): a segunda lâmina do Assassino, com arma corpo a corpo de uma mão. */
export const OFFHAND_IDS = ["escudo", "focus", "aljava", "punhal"] as const;
export type OffhandId = (typeof OFFHAND_IDS)[number];

export const ARMOR_WEIGHTS = ["leve", "media", "pesada"] as const;
export type ArmorWeight = (typeof ARMOR_WEIGHTS)[number];

export const ARMOR_SLOTS = ["elmo", "armadura", "calcas", "botas"] as const;
export type ArmorSlot = (typeof ARMOR_SLOTS)[number];

export const RARITY_IDS = [
  "comum",
  "incomum",
  "raro",
  "epico",
  "lendario",
] as const;
export type RarityId = (typeof RARITY_IDS)[number];

const stat = z.enum(STATS);
const share = z.number().min(0).max(1);

/** As 6 linhas de proficiência: bônus máximo (com Proficiência 5000) de cada derivado. */
const ProficiencyWeights = z.object({
  hp: share,
  mp: share,
  atk: share,
  matk: share,
  def: share,
  mdef: share,
});
export type ProficiencyWeights = z.infer<typeof ProficiencyWeights>;

export const ClassSchema = z.object({
  id: z.enum(CLASS_IDS),
  role: z.enum(["tanque", "suporte", "dps"]),
  /** Títulos por tier: T1 (início), T2 (job 20), T3 (job 40), T4 (job 70). */
  titles: z.tuple([z.string(), z.string(), z.string(), z.string()]),
  weapons: z.array(z.enum(FAMILY_IDS)).min(1),
  offhands: z.array(z.enum(OFFHAND_IDS)),
  armor: z.enum(ARMOR_WEIGHTS),
  hp0: z.number().positive(),
  hpPerLevel: z.number().positive(),
  mp0: z.number().positive(),
  mpPerLevel: z.number().positive(),
  /** Multiplicador de ameaça sobre o dano (§5). */
  threat: z.number().positive(),
  proficiency: ProficiencyWeights,
  /**
   * A build de referência: fatia do gasto de pontos, NA ORDEM do spec (o alocador desempata pela
   * ordem, e os afixos do perfil vão para os dois primeiros por peso). É só o perfil de teste e a
   * sugestão da UI; o jogador distribui como quiser.
   */
  referenceBuild: z.array(z.tuple([stat, z.number().positive()])).min(1),
  referenceWeapon: z.enum(FAMILY_IDS),
  referenceOffhand: z.enum(OFFHAND_IDS).nullable(),
  /**
   * As skills físicas da classe são tiros (D79): com arco ou besta, a aljava vale também nelas
   * (`items.quiverAtk`). Nas outras classes a aljava vale só no golpe básico.
   */
  shots: z.boolean().optional(),
  /**
   * A classe arremessa (o Alquimista): o ATQ de status dela vem da DES com qualquer arma, como o de
   * quem atira. Sem isto a adaga dele pediria FOR, que a build dele não tem.
   */
  thrown: z.boolean().optional(),
  /** O traço da classe (§6). Os números ficam aqui; o efeito é interpretado pela engine. */
  trait: z.object({
    id: z.string(),
    name: z.string(),
    lifesteal: z.number().optional(),
    blockBonus: z.number().optional(),
    healBonus: z.number().optional(),
    hotBonus: z.number().optional(),
    /** Quantas vezes o mesmo HoT da classe acumula no mesmo alvo (sem o traço, o HoT renova). */
    hotStacks: z.number().int().optional(),
    /**
     * Véu de Mana (D76): esta fração de cada golpe que o herói sofre é paga com mana em vez de vida,
     * 1 de mana por ponto de dano, só com a mana que estiver acima de `manaGuardFloor` (fração da
     * mana máxima).
     */
    manaGuard: z.number().min(0).max(1).optional(),
    manaGuardFloor: z.number().min(0).max(1).optional(),
    hitBonusPct: z.number().optional(),
    poisonBonus: z.number().optional(),
  }),
});
export type ClassDef = z.infer<typeof ClassSchema>;

export const CLASSES: Record<ClassId, ClassDef> = {
  guerreiro: {
    id: "guerreiro",
    role: "tanque",
    titles: ["Recruta", "Guerreiro", "Vanguarda", "Senhor da Guerra"],
    weapons: ["espada", "machado", "lanca", "adaga", "martelo"],
    offhands: ["escudo"],
    armor: "pesada",
    hp0: 150,
    hpPerLevel: 15,
    mp0: 30,
    mpPerLevel: 3,
    threat: 5,
    proficiency: {
      hp: 0.8,
      mp: 0.2,
      atk: 0.4,
      matk: 0.05,
      def: 0.5,
      mdef: 0.3,
    },
    referenceBuild: [
      ["VIT", 45],
      ["FOR", 35],
      ["AGI", 10],
      ["DES", 10],
    ],
    referenceWeapon: "espada",
    referenceOffhand: "escudo",
    trait: { id: "sede-de-batalha", name: "Sede de Batalha", lifesteal: 0.06 },
  },
  paladino: {
    id: "paladino",
    role: "tanque",
    titles: ["Escudeiro", "Paladino", "Templário", "Cruzado"],
    weapons: ["espada", "lanca", "martelo", "adaga", "maca", "besta"],
    offhands: ["escudo", "aljava"],
    armor: "pesada",
    hp0: 145,
    hpPerLevel: 14,
    mp0: 50,
    mpPerLevel: 6,
    threat: 5,
    proficiency: {
      hp: 0.7,
      mp: 0.4,
      atk: 0.3,
      matk: 0.35,
      def: 0.5,
      mdef: 0.6,
    },
    referenceBuild: [
      ["VIT", 45],
      ["FOR", 35],
      ["INT", 10],
      ["DES", 10],
    ],
    referenceWeapon: "espada",
    referenceOffhand: "escudo",
    trait: { id: "juramento", name: "Juramento", blockBonus: 0.15 },
  },
  padre: {
    id: "padre",
    role: "suporte",
    titles: ["Acólito", "Padre", "Sumo Sacerdote", "Arcebispo"],
    weapons: ["cajado", "maca", "besta", "cetro", "bastao"],
    offhands: ["escudo", "aljava", "focus"],
    armor: "leve",
    hp0: 100,
    hpPerLevel: 7,
    mp0: 80,
    mpPerLevel: 10,
    threat: 1,
    proficiency: {
      hp: 0.4,
      mp: 0.7,
      atk: 0.05,
      matk: 0.55,
      def: 0.2,
      mdef: 0.45,
    },
    referenceBuild: [
      ["INT", 50],
      ["VIT", 30],
      ["DES", 20],
    ],
    referenceWeapon: "cajado",
    referenceOffhand: null,
    trait: { id: "devocao", name: "Devoção", healBonus: 0.1 },
  },
  druida: {
    id: "druida",
    role: "suporte",
    titles: [
      "Aprendiz do Bosque",
      "Druida",
      "Guardião do Bosque",
      "Arquidruida",
    ],
    weapons: ["cajado", "adaga", "lanca", "bastao", "katar", "cetro"],
    offhands: ["escudo", "focus"],
    armor: "media",
    hp0: 105,
    hpPerLevel: 8,
    mp0: 80,
    mpPerLevel: 9,
    threat: 1,
    proficiency: {
      hp: 0.45,
      mp: 0.65,
      atk: 0.15,
      matk: 0.5,
      def: 0.3,
      mdef: 0.4,
    },
    referenceBuild: [
      ["INT", 45],
      ["VIT", 25],
      ["DES", 20],
      ["AGI", 10],
    ],
    referenceWeapon: "bastao",
    referenceOffhand: null,
    trait: {
      id: "ciclo-da-vida",
      name: "Ciclo da Vida",
      hotBonus: 0.1,
      // "HoT acumula 2× no mesmo alvo" (§6): é daqui que a luta lê (D75; antes o 2 estava escrito na
      // skill Rejuvenescer e este número não era lido).
      hotStacks: 2,
    },
  },
  mago: {
    id: "mago",
    role: "dps",
    titles: ["Aprendiz", "Mago", "Feiticeiro", "Arquimago"],
    // 27/11/2026 (o dono): a adaga saiu do mago — não servia em nada (nem caçar, nem no grupo).
    weapons: ["cajado", "cetro", "bastao"],
    offhands: ["focus", "escudo"],
    armor: "leve",
    hp0: 90,
    hpPerLevel: 5,
    mp0: 90,
    mpPerLevel: 12,
    threat: 0.8,
    proficiency: {
      hp: 0.3,
      mp: 0.7,
      atk: 0.05,
      matk: 0.6,
      def: 0.15,
      mdef: 0.45,
    },
    referenceBuild: [
      ["INT", 55],
      ["DES", 30],
      ["VIT", 15],
    ],
    referenceWeapon: "cajado",
    referenceOffhand: null,
    trait: {
      id: "veu-de-mana",
      name: "Véu de Mana",
      // D76 (02/12/2026, o dono: "um traço pra classe mago que não seja somente dano; no nosso grupo
      // mago já é o que dá mais dano disparado"): 10% de cada golpe sofrido sai da mana, enquanto ela
      // estiver acima de 30%. Não mexe no dano do mago, então não mexe na tabela de monstros (o mago
      // calibra a vida deles). O auto-ataque mágico de 60% é do cajado e do cetro, igual nas outras
      // classes; dar 70% ao mago foi medido e recusado (+1,1% a 2,4% na vida de todo monstro).
      // Subir o 10% fecha a fraqueza do mago no solo: com 15% ele vence a Caçada do próprio nível
      // em 71% das vezes no 140 e em 100% no 290 (hoje 3% e 24%; com 10%, 36% e 96%).
      // Cuidado ao mexer no número: o mago que sobrevive muda a Caçada do grupo com cura e sem
      // tanque (o padre cura o mago, ganha a ameaça da cura e os monstros viram para ele). O golpe do
      // grupo de 5 das Caçadas 210 a 240 foi regerado com o véu em 10%; outro valor pede rodar
      // `monsters.test.ts` e, se cair, `gen-edge.ts --hunt-parties 5 --ids <as Caçadas>`.
      manaGuard: 0.1,
      manaGuardFloor: 0.3,
    },
  },
  cacador: {
    id: "cacador",
    role: "dps",
    titles: ["Arqueiro", "Caçador", "Sentinela", "Patrulheiro"],
    weapons: ["arco", "besta", "adaga", "lanca"],
    offhands: ["aljava", "escudo"],
    armor: "media",
    hp0: 110,
    hpPerLevel: 8,
    mp0: 60,
    mpPerLevel: 6,
    threat: 0.8,
    proficiency: {
      hp: 0.4,
      mp: 0.35,
      atk: 0.6,
      matk: 0.05,
      def: 0.25,
      mdef: 0.25,
    },
    referenceBuild: [
      ["DES", 50],
      ["AGI", 25],
      ["SOR", 15],
      ["VIT", 10],
    ],
    referenceWeapon: "arco",
    referenceOffhand: "aljava",
    shots: true,
    trait: { id: "olho-de-aguia", name: "Olho de Águia", hitBonusPct: 0.1 },
  },
  assassino: {
    id: "assassino",
    role: "dps",
    titles: ["Gatuno", "Assassino", "Algoz", "Mestre das Sombras"],
    weapons: ["katar", "adaga", "espada", "lanca", "arco", "machado"],
    offhands: ["escudo", "aljava", "punhal"],
    armor: "media",
    hp0: 115,
    hpPerLevel: 9,
    mp0: 50,
    mpPerLevel: 5,
    threat: 0.7,
    proficiency: {
      hp: 0.45,
      mp: 0.3,
      atk: 0.6,
      matk: 0.05,
      def: 0.25,
      mdef: 0.25,
    },
    referenceBuild: [
      ["SOR", 35],
      ["FOR", 30],
      ["AGI", 25],
      ["VIT", 10],
    ],
    referenceWeapon: "katar",
    referenceOffhand: null,
    trait: { id: "laminas-gemeas", name: "Lâminas Gêmeas", poisonBonus: 0.2 },
  },
  // Fase 5 do rework (ficha 08a): o tanque que não diminui o golpe, desvia ou adia. Armadura leve e
  // arma de duas mãos; o Dano Adiado e o Corpo Leve são nós inatos do kit (`skills/v2/monge.ts`),
  // não números daqui.
  monge: {
    id: "monge",
    role: "tanque",
    titles: ["Noviço", "Monge", "Mestre", "Grão-Mestre"],
    weapons: ["bastao", "katar", "lanca"],
    offhands: [],
    armor: "leve",
    hp0: 135,
    hpPerLevel: 12,
    mp0: 40,
    mpPerLevel: 4,
    threat: 5,
    proficiency: {
      hp: 0.7,
      mp: 0.25,
      atk: 0.4,
      matk: 0.05,
      def: 0.3,
      mdef: 0.6,
    },
    referenceBuild: [
      ["AGI", 35],
      ["VIT", 35],
      ["FOR", 20],
      ["DES", 10],
    ],
    referenceWeapon: "bastao",
    referenceOffhand: null,
    trait: { id: "dano-adiado", name: "Dano Adiado" },
  },
  // Fase 5 do rework (ficha 08b): o suporte que não cura por magia. Devolve vida com a poção do
  // próprio estoque; o que as poções dele valem a mais e a recarga delas são nós inatos do kit
  // (`skills/v2/alquimista.ts`), não números daqui. As skills dele não são tiros: a aljava vale
  // só no golpe básico.
  alquimista: {
    id: "alquimista",
    role: "suporte",
    titles: ["Ervanário", "Alquimista", "Artífice", "Grão-Artífice"],
    weapons: ["besta", "adaga", "cetro"],
    offhands: ["aljava", "escudo", "focus"],
    armor: "media",
    hp0: 105,
    hpPerLevel: 8,
    mp0: 60,
    mpPerLevel: 7,
    threat: 0.9,
    proficiency: {
      hp: 0.45,
      mp: 0.45,
      atk: 0.2,
      matk: 0.2,
      def: 0.3,
      mdef: 0.35,
    },
    referenceBuild: [
      ["DES", 40],
      ["INT", 25],
      ["VIT", 20],
      ["AGI", 15],
    ],
    referenceWeapon: "adaga",
    referenceOffhand: "escudo",
    thrown: true,
    trait: { id: "mestre-das-pocoes", name: "Mestre das Poções" },
  },
};

export const FamilySchema = z.object({
  id: z.enum(FAMILY_IDS),
  name: z.string(),
  /**
   * Multiplicadores sobre a base da arma (12 + 2,4·iL). Desde a D79 o `atk` é o Golpe: vale no golpe
   * básico. A skill física lê o fator da empunhadura (`items.wield`), igual para as famílias da
   * mesma empunhadura; só a arma mágica segue com o `atk` dela na skill física.
   */
  atk: z.number().min(0),
  matk: z.number().min(0),
  hands: z.union([z.literal(1), z.literal(2)]),
  /** Ataques por segundo antes da AGI. */
  aps: z.number().positive(),
  /** Atributo que dá +1% do ATQ/MATQ da arma por ponto. */
  scale: stat,
  /** Corpo a corpo e à distância usam o status de ATQ de cada um; mágica bate com MATQ e não erra. */
  kind: z.enum(["melee", "ranged", "magic"]),
  /** Especiais da família (§9.2). */
  penetration: z.number().optional(),
  /** +x no dano das skills de área (as que caem na sala inteira), golpe e DoT. */
  aoeBonus: z.number().optional(),
  /**
   * Cada golpe físico que acerta (ataque básico ou golpe de skill) tem esta chance de atordoar o
   * alvo por `stunMs`. Como todo atordoamento, pega lacaio e elite; chefe nunca.
   */
  stunChance: z.number().optional(),
  stunMs: z.number().positive().optional(),
  /** Fase 4 do rework: o impacto do herói na Postura do chefe × isto (o martelo dobra). */
  impactMult: z.number().positive().optional(),
  healBonus: z.number().optional(),
  critMultBonus: z.number().optional(),
  critRatingMult: z.number().optional(),
  cooldownCut: z.number().optional(),
  magicAutoAttack: z.number().optional(),
  ammo: z.enum(["flecha", "virote"]).optional(),
  // ---- As identidades da Fase 2 do rework (D79): uma coisa que só a família faz. ----
  /** Adaga, Ferir: cada golpe básico que acerta renova a duração dos DoTs do portador no alvo. */
  dotRefresh: z.boolean().optional(),
  /**
   * Espada, Aparar: + na chance de bloqueio, com ou sem escudo, e, ao bloquear, o revide: um golpe
   * de `riposte` do golpe básico em quem bateu.
   */
  parry: z
    .object({ block: z.number().positive(), riposte: z.number().positive() })
    .optional(),
  /** Maça: + no dano sagrado. */
  holyBonus: z.number().optional(),
  /** Arco, Cadência: chance de o tiro básico sair em dobro. */
  doubleShot: z.number().optional(),
  /** Lança, Alcance: o golpe básico pega um segundo inimigo com esta fração do dano. */
  reach: z.number().optional(),
  /** Bastão, Harmonia: o golpe básico soma esta fração do MATQ em dano mágico. */
  hybridHeal: z.boolean().optional(),
  /**
   * Machado, Talho: crítico de golpe básico deixa o alvo Sangrando: `coefPerSec` do golpe básico por
   * segundo durante `durationMs` (o novo renova o anterior).
   */
  critBleed: z
    .object({
      coefPerSec: z.number().positive(),
      durationMs: z.number().positive(),
    })
    .optional(),
  /** Besta, Virote: + no golpe físico da skill de um golpe só. */
  singleShot: z.number().optional(),
  /**
   * Cajado, Canalização: + no dano e na cura da magia com conjuração ou com recarga base a partir de
   * `cooldownMs`.
   */
  channel: z
    .object({ bonus: z.number().positive(), cooldownMs: z.number().positive() })
    .optional(),
});
export type FamilyDef = z.infer<typeof FamilySchema>;

/**
 * A tabela de famílias (D79, Fase 2 do rework). Golpe × ataques por segundo dá o golpe básico por
 * segundo: 0,90 nas armas de uma mão e de distância, 1,00 nas de corpo a corpo de duas mãos (a maça
 * fica em 0,80: o que ela dá é cura e dano sagrado). A skill física não lê o Golpe (`items.wield`).
 * Cada família tem uma coisa que só ela faz; o que conta golpe (Ferir, Talho, Cadência) é o que dá
 * valor à arma rápida.
 */
export const FAMILIES: Record<FamilyId, FamilyDef> = {
  espada: {
    id: "espada",
    name: "Espada",
    atk: 0.92,
    matk: 0,
    hands: 1,
    aps: 0.95,
    scale: "FOR",
    kind: "melee",
    parry: { block: 0.05, riposte: 0.35 },
  },
  machado: {
    id: "machado",
    name: "Machado",
    atk: 1.43,
    matk: 0,
    hands: 2,
    aps: 0.7,
    scale: "FOR",
    kind: "melee",
    aoeBonus: 0.1,
    critBleed: { coefPerSec: 0.2, durationMs: 4000 },
  },
  lanca: {
    id: "lanca",
    name: "Lança",
    atk: 1.18,
    matk: 0,
    hands: 2,
    aps: 0.85,
    scale: "FOR",
    kind: "melee",
    penetration: 0.1,
    reach: 0.3,
  },
  martelo: {
    id: "martelo",
    name: "Martelo de guerra",
    atk: 1.67,
    matk: 0,
    hands: 2,
    aps: 0.6,
    scale: "FOR",
    kind: "melee",
    stunChance: 0.05,
    stunMs: 1000,
    impactMult: 2,
  },
  maca: {
    id: "maca",
    name: "Maça",
    atk: 1,
    matk: 0.6,
    hands: 1,
    aps: 0.85,
    scale: "FOR",
    kind: "melee",
    healBonus: 0.05,
    holyBonus: 0.1,
  },
  adaga: {
    id: "adaga",
    name: "Adaga",
    atk: 0.69,
    matk: 0,
    hands: 1,
    aps: 1.3,
    scale: "DES",
    kind: "melee",
    critMultBonus: 0.05,
    dotRefresh: true,
  },
  katar: {
    id: "katar",
    name: "Katar",
    atk: 0.88,
    matk: 0,
    hands: 2,
    aps: 1.1,
    scale: "FOR",
    kind: "melee",
    critRatingMult: 2,
  },
  arco: {
    id: "arco",
    name: "Arco",
    atk: 1.09,
    matk: 0,
    hands: 2,
    aps: 0.75,
    scale: "DES",
    kind: "ranged",
    ammo: "flecha",
    doubleShot: 0.1,
  },
  besta: {
    id: "besta",
    name: "Besta",
    atk: 1.64,
    matk: 0,
    hands: 2,
    aps: 0.55,
    scale: "DES",
    kind: "ranged",
    penetration: 0.15,
    ammo: "virote",
    singleShot: 0.15,
  },
  cajado: {
    id: "cajado",
    name: "Cajado",
    atk: 0.5,
    matk: 1.6,
    hands: 2,
    aps: 0.7,
    scale: "INT",
    kind: "magic",
    magicAutoAttack: 0.6,
    channel: { bonus: 0.1, cooldownMs: 15000 },
  },
  cetro: {
    id: "cetro",
    name: "Cetro",
    atk: 0.4,
    matk: 1.15,
    hands: 1,
    aps: 0.8,
    scale: "INT",
    kind: "magic",
    cooldownCut: 0.05,
  },
  bastao: {
    id: "bastao",
    name: "Bastão",
    atk: 0.9,
    matk: 1.3,
    hands: 2,
    aps: 0.75,
    scale: "FOR",
    kind: "melee",
    hybridHeal: true,
  },
};

/** §9.3: peso de cada peça e de cada tipo de armadura. */
export const ARMOR_SLOT_WEIGHT: Record<ArmorSlot, number> = {
  elmo: 0.8,
  armadura: 1.5,
  calcas: 1.1,
  botas: 0.6,
};

export const ARMOR_WEIGHT: Record<ArmorWeight, { def: number; mdef: number }> =
  {
    leve: { def: 0.5, mdef: 1.2 },
    media: { def: 0.8, mdef: 0.8 },
    pesada: { def: 1.2, mdef: 0.6 },
  };

/** §9.4: raridade. */
export const RaritySchema = z.object({
  id: z.enum(RARITY_IDS),
  mult: z.number().min(1),
  affixes: z.number().int().min(0),
  unique: z.boolean(),
  color: z.string(),
});
export type RarityDef = z.infer<typeof RaritySchema>;

export const RARITIES: Record<RarityId, RarityDef> = {
  comum: { id: "comum", mult: 1, affixes: 0, unique: false, color: "cinza" },
  incomum: {
    id: "incomum",
    mult: 1.05,
    affixes: 1,
    unique: false,
    color: "verde",
  },
  raro: { id: "raro", mult: 1.1, affixes: 2, unique: false, color: "azul" },
  epico: { id: "epico", mult: 1.15, affixes: 3, unique: false, color: "roxo" },
  lendario: {
    id: "lendario",
    mult: 1.2,
    affixes: 3,
    unique: true,
    color: "laranja",
  },
};

/** §9.2: munição; o bônus soma ao ATQ à distância. */
export const AMMO_GRADES = { comum: 0, afiada: 0.05, runica: 0.1 } as const;
export type AmmoGrade = keyof typeof AMMO_GRADES;

/** §9.1: os slots que entram nos derivados (mochila e munição ficam como hoje, fora daqui). */
export const GEAR_SLOTS = [
  "arma",
  "secundaria",
  "elmo",
  "armadura",
  "calcas",
  "botas",
  "colar",
  "anel",
] as const;
export type GearSlot = (typeof GEAR_SLOTS)[number];

/** §9.3: colar e anel não têm status base e vêm com +1 afixo além da raridade. */
export const JEWEL_EXTRA_AFFIXES = 1;

export const AFFIX_IDS = [
  ...STATS,
  "hpPct",
  "mpPct",
  "atkPct",
  "matkPct",
  "healPct",
  "defPct",
  "mdefPct",
  "hit",
  "flee",
  "critRating",
  "critMultPct",
  "hastePct",
  "cooldownPct",
  "effectResPct",
  // Fase 6 (Itens 2.0): os afixos de luta. Entram no fim da lista, e o sorteio de afixo passa a ter
  // mais opções por slot (um item sorteado com a mesma semente não sai igual ao de antes).
  "lifestealPct",
  "hitDamagePct",
  "resourceGainPct",
  "effectTimePct",
  "shieldPowerPct",
  "impactPct",
  "potionPct",
  "vsStatedPct",
  "areaCutPct",
  "guardHealPct",
] as const;
export type AffixId = (typeof AFFIX_IDS)[number];

const ARMOR_PIECES: GearSlot[] = ["elmo", "armadura", "calcas", "botas"];

export const AffixSchema = z.object({
  id: z.enum(AFFIX_IDS),
  /**
   * Como o valor escala: `atributo` = 1 + iL/40; `rating` = 2 × (1 + iL/40) (planos, crescem com o
   * item); `pct` = fração fixa entre min e max (vale igual do nível 1 ao 500). Rolagem de ±20%.
   */
  scale: z.enum(["atributo", "rating", "pct"]),
  min: z.number().optional(),
  max: z.number().optional(),
  slots: z.array(z.enum(GEAR_SLOTS)).min(1),
});
export type AffixDef = z.infer<typeof AffixSchema>;

/**
 * §9.5. O afixo "+oz de capacidade" da mochila saiu pela decisão do dono de 25/11/2026 (capacidade só
 * pelos pontos). Onde o spec diz "escudo", vale a mão secundária só quando for escudo (a engine confere).
 */
export const AFFIXES: Record<AffixId, AffixDef> = {
  FOR: { id: "FOR", scale: "atributo", slots: [...GEAR_SLOTS] },
  AGI: { id: "AGI", scale: "atributo", slots: [...GEAR_SLOTS] },
  VIT: { id: "VIT", scale: "atributo", slots: [...GEAR_SLOTS] },
  INT: { id: "INT", scale: "atributo", slots: [...GEAR_SLOTS] },
  DES: { id: "DES", scale: "atributo", slots: [...GEAR_SLOTS] },
  SOR: { id: "SOR", scale: "atributo", slots: [...GEAR_SLOTS] },
  hpPct: {
    id: "hpPct",
    scale: "pct",
    min: 0.02,
    max: 0.04,
    slots: [...ARMOR_PIECES, "colar", "anel"],
  },
  mpPct: {
    id: "mpPct",
    scale: "pct",
    min: 0.02,
    max: 0.04,
    slots: [...ARMOR_PIECES, "colar", "anel"],
  },
  atkPct: {
    id: "atkPct",
    scale: "pct",
    min: 0.02,
    max: 0.04,
    slots: ["arma", "anel", "colar"],
  },
  matkPct: {
    id: "matkPct",
    scale: "pct",
    min: 0.02,
    max: 0.04,
    slots: ["arma", "anel", "colar"],
  },
  healPct: {
    id: "healPct",
    scale: "pct",
    min: 0.02,
    max: 0.05,
    slots: ["arma", "colar"],
  },
  defPct: {
    id: "defPct",
    scale: "pct",
    min: 0.03,
    max: 0.06,
    slots: [...ARMOR_PIECES, "secundaria"],
  },
  mdefPct: {
    id: "mdefPct",
    scale: "pct",
    min: 0.03,
    max: 0.06,
    slots: [...ARMOR_PIECES, "secundaria"],
  },
  hit: {
    id: "hit",
    scale: "rating",
    slots: ["arma", "anel", "botas", "elmo"],
  },
  flee: {
    id: "flee",
    scale: "rating",
    slots: ["arma", "anel", "botas", "elmo"],
  },
  critRating: {
    id: "critRating",
    scale: "rating",
    slots: ["arma", "anel", "botas", "elmo"],
  },
  critMultPct: {
    id: "critMultPct",
    scale: "pct",
    min: 0.03,
    max: 0.06,
    slots: ["arma", "anel"],
  },
  hastePct: {
    id: "hastePct",
    scale: "pct",
    min: 0.02,
    max: 0.05,
    slots: ["arma", "anel", "botas"],
  },
  cooldownPct: {
    id: "cooldownPct",
    scale: "pct",
    min: 0.01,
    max: 0.03,
    slots: ["elmo", "colar"],
  },
  effectResPct: {
    id: "effectResPct",
    scale: "pct",
    min: 0.05,
    max: 0.1,
    slots: ["colar", "anel"],
  },
  // ---- Fase 6 (09-rework-itens.md, seção 4): todos lidos na luta, nenhum é atributo nem derivado.
  /**
   * Roubo de vida do equipamento: o dano que o herói causa volta como vida, até esta fração da vida
   * MÁXIMA por segundo (`gearLeech` no config). Não é fração do dano: no topo o dano por segundo de
   * quem só bate é de 2 a 8 vezes a própria vida, e 1,8% do dano numa peça só subia o teto solo do
   * Caçador de 50 a 120 níveis (medição da Fase 6, D104).
   */
  lifestealPct: {
    id: "lifestealPct",
    scale: "pct",
    min: 0.001,
    max: 0.003,
    slots: ["arma", "anel"],
  },
  /**
   * O golpe básico e o golpe de skill somam esta fração do ataque de skill ao dano. É o mesmo tanto
   * por golpe com qualquer arma: vale mais em quem bate muitas vezes. A faixa foi medida contra o
   * afixo de ATQ (D104): no meio dela, as builds de muitos golpes ganham um pouco mais que com
   * +3% de ATQ, e as de golpe grande ou de dano contínuo, menos.
   */
  hitDamagePct: {
    id: "hitDamagePct",
    scale: "pct",
    min: 0.025,
    max: 0.045,
    slots: ["arma", "anel"],
  },
  /** O recurso da classe (Fúria, Fé, Chi, Combo…) enche mais rápido. */
  resourceGainPct: {
    id: "resourceGainPct",
    scale: "pct",
    min: 0.03,
    max: 0.06,
    slots: ["elmo", "colar"],
  },
  /** Dano contínuo, cura contínua e enfraquecimentos que o herói põe duram mais. */
  effectTimePct: {
    id: "effectTimePct",
    scale: "pct",
    min: 0.04,
    max: 0.08,
    slots: ["colar", "anel"],
  },
  /** Os escudos que o herói põe valem mais. */
  shieldPowerPct: {
    id: "shieldPowerPct",
    scale: "pct",
    min: 0.04,
    max: 0.08,
    slots: ["secundaria", "armadura"],
  },
  /** O herói enche mais a Postura do chefe. */
  impactPct: {
    id: "impactPct",
    scale: "pct",
    min: 0.05,
    max: 0.1,
    slots: ["arma", "calcas"],
  },
  /** A poção que o herói bebe ou arremessa vale mais. */
  potionPct: {
    id: "potionPct",
    scale: "pct",
    min: 0.04,
    max: 0.08,
    slots: ["calcas", "colar"],
  },
  /**
   * Mais dano no inimigo que tem algum estado (dano contínuo, marca, lentidão), de qualquer herói.
   * A ficha pedia 3% a 6%; medido (D104), com o estado no alvo o afixo dá quase o valor inteiro
   * em dano, então a faixa é a do afixo de ATQ: vale igual com o estado e nada sem ele.
   */
  vsStatedPct: {
    id: "vsStatedPct",
    scale: "pct",
    min: 0.02,
    max: 0.04,
    slots: ["arma", "anel"],
  },
  /** O golpe que pega o grupo inteiro (Pulso, Talho) entra menor. */
  areaCutPct: {
    id: "areaCutPct",
    scale: "pct",
    min: 0.02,
    max: 0.04,
    slots: ["armadura", "elmo"],
  },
  /** Cada bloqueio e cada esquiva curam esta fração da vida máxima. */
  guardHealPct: {
    id: "guardHealPct",
    scale: "pct",
    min: 0.005,
    max: 0.01,
    slots: ["secundaria", "botas"],
  },
};
