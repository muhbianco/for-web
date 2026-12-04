import type { Effect } from "../../combat/types.ts";
import {
  CHEFE_PREPARANDO,
  PRECISA_CURA,
  SEMPRE,
  SO_EM_CHEFE,
  duracao,
  fixo,
  mag,
  potencia,
  s,
  valor,
} from "../dsl.ts";
import {
  ajusta,
  corte,
  custo,
  escala,
  fork,
  ia,
  junto,
  naSkill,
  nasSkills,
  node,
  opt,
  semSkill,
  somaNaSkill,
  stat,
  talento,
  troca,
} from "./dsl.ts";
import {
  type ClassKit,
  type SkillContentV2,
  type TrackDef,
  SIGNATURE_GROUP,
} from "./schema.ts";

/**
 * Druida, o guardião da natureza (ficha 08b): não cura de uma vez, planta. A força dele é o número
 * de coisas vivas ao mesmo tempo (a Seiva). Os números partem da ficha e foram calibrados no motor;
 * os desvios dela estão no D83 (`99-lacunas.md`).
 */

const TODAS = [
  "rejuvenescer",
  "espinhos",
  "casca-de-espinhos",
  "raizes",
  "cancao-da-floresta",
  "pele-de-carvalho",
  "colheita",
  "florescer",
];

/** O Rejuvenescer: a mesma taxa na skill, no Renovo e na Primavera. */
const REJUVENESCER = 0.045;

const impeto = (value: number, durationMs: number, aura = false): Effect => ({
  type: "buff",
  target: "grupo",
  stat: "dano",
  value,
  durationMs,
  ...(aura ? { aura: true } : {}),
  group: SIGNATURE_GROUP.impeto,
});

const SKILLS: SkillContentV2[] = [
  {
    id: "rejuvenescer",
    name: "Rejuvenescer",
    cls: "druida",
    tier: 1,
    target: "aliado",
    text: "Cura contínua num aliado: 4,5% do MATQ por segundo, por 10 s. Acumula 2 vezes no mesmo aliado.",
    cooldownMs: s(2.5),
    manaPct: 0.07,
    ai: [PRECISA_CURA],
    effects: [
      {
        type: "hot",
        target: "aliado",
        coefMatkPerSec: REJUVENESCER,
        durationMs: s(10),
      },
    ],
    forks: [
      fork(
        opt(
          "seiva-viva",
          "Seiva Viva",
          "+2,5 s de duração, e acumula 3 vezes.",
          [duracao([0], 2500), ajusta(0, { stacks: 3 })],
        ),
        opt("broto", "Broto", "Metade da cura sai na hora; o resto, em 5 s.", [
          ajusta(0, { durationMs: s(5) }),
          fixo({
            effects: [
              { type: "cura", target: "aliado", coefMatk: REJUVENESCER * 5 },
            ],
          }),
        ]),
      ),
      fork(
        opt(
          "seiva-purificadora",
          "Seiva Purificadora",
          "Tira 1 efeito negativo do aliado ao aplicar.",
          [
            fixo({
              effects: [{ type: "purificar", target: "aliado", count: 1 }],
            }),
          ],
        ),
        opt(
          "semear",
          "Semear",
          "Ao acabar ou ser colhida, a cura pula para o herói com menos vida, com metade da duração. A que pulou não pula de novo.",
          [ajusta(0, { reseed: 0.5 })],
        ),
      ),
    ],
  },
  {
    id: "espinhos",
    name: "Espinhos",
    cls: "druida",
    tier: 1,
    target: "alvo único",
    text: "100% do MATQ e mais 25% por segundo, por 8 s. O alvo causa −10% de dano por 10 s. 40% do dano do golpe cura o aliado com menos vida.",
    cooldownMs: s(8),
    manaPct: 0.05,
    ai: [SEMPRE],
    effects: [
      { type: "dano", parts: [mag(1)] },
      { type: "dot", element: "magico", coefPerSec: 0.25, durationMs: s(8) },
      {
        type: "debuff",
        stat: "danoCausado",
        value: 0.1,
        bossValue: 0.1,
        durationMs: s(10),
        targets: "alvo",
      },
    ],
    hooks: [{ on: "danoCura", pct: 0.4, target: "menorHp" }],
    forks: [
      fork(
        opt(
          "espinhos-venenosos",
          "Espinhos Venenosos",
          "+20% no dano contínuo, que passa a ser veneno.",
          [potencia([1], 0.2), ajusta(1, { poison: true })],
        ),
        opt("enfraquecer", "Enfraquecer", "−15% no lugar de −10%.", [
          valor(2, "value", 0.05),
          valor(2, "bossValue", 0.05),
        ]),
      ),
      fork(
        opt("espinhal", "Espinhal", "O dano contínuo pega em mais 1 inimigo.", [
          ajusta(1, { spread: 1 }),
        ]),
        opt(
          "seiva-roubada",
          "Seiva Roubada",
          "20% do dano contínuo também cura o aliado com menos vida.",
          [ajusta(1, { leech: 0.2 })],
        ),
      ),
    ],
  },
  {
    id: "casca-de-espinhos",
    name: "Casca de Espinhos",
    cls: "druida",
    tier: 1,
    target: "aliado",
    text: "Por 12 s, quem bater no herói mais visado leva 20% do MATQ em dano mágico, no máximo uma vez por segundo. A ameaça desse dano é do protegido.",
    cooldownMs: s(14),
    manaPct: 0.05,
    ai: [SEMPRE],
    effects: [
      {
        type: "espinhos",
        target: "aliado",
        coefMatk: 0.2,
        durationMs: s(12),
      },
    ],
    forks: [
      fork(
        opt(
          "casca-viva",
          "Casca Viva",
          "Cada golpe sofrido cura o protegido em 5% do MATQ, no máximo uma vez por segundo.",
          [ajusta(0, { healCoef: 0.05 })],
        ),
        opt(
          "espinhos-longos",
          "Espinhos Longos",
          "O retorno pega todos os inimigos que miram o protegido.",
          [ajusta(0, { all: true })],
        ),
      ),
      fork(
        opt(
          "bosque-andante",
          "Bosque Andante",
          "No grupo inteiro, com metade do efeito.",
          [
            ajusta(0, { target: "grupo" }),
            escala([0], "coefMatk", -0.5),
            escala([0], "healCoef", -0.5),
          ],
        ),
        opt(
          "raiz-de-ferro",
          "Raiz de Ferro",
          "O protegido sofre −10% de dano e gera +20% de ameaça.",
          [ajusta(0, { guard: 0.1, threat: 0.2 })],
        ),
      ),
    ],
  },
  {
    id: "raizes",
    name: "Fúria das Raízes",
    cls: "druida",
    tier: 2,
    target: "sala inteira",
    text: "80% do MATQ em todos os inimigos e lentidão de 25% (12% no chefe) por 8 s. 40% do dano cura o aliado com menos vida. Bate na Postura do chefe.",
    cooldownMs: s(10),
    manaPct: 0.08,
    impact: 15,
    ai: [SEMPRE],
    hooks: [{ on: "danoCura", pct: 0.4, target: "menorHp" }],
    effects: [
      { type: "dano", parts: [mag(0.8)], targets: "area" },
      {
        type: "debuff",
        stat: "velocidade",
        value: 0.25,
        bossValue: 0.12,
        durationMs: s(8),
        targets: "area",
      },
    ],
    forks: [
      fork(
        opt(
          "enredar",
          "Enredar",
          "25% de chance de prender por 2 s cada lacaio ou elite, e bate mais forte na Postura.",
          [
            fixo({
              effects: [
                {
                  type: "atordoar",
                  durationMs: s(2),
                  targets: "area",
                  chance: 0.25,
                },
              ],
            }),
            somaNaSkill({ impact: 15 }),
          ],
        ),
        opt(
          "raizes-sugadoras",
          "Raízes Sugadoras",
          "No lugar do golpe: 15% do MATQ por segundo em todos, por 6 s, e 40% desse dano cura o aliado com menos vida.",
          [
            troca(0, {
              type: "dot",
              element: "magico",
              coefPerSec: 0.15,
              durationMs: s(6),
              targets: "area",
              leech: 0.4,
            }),
          ],
        ),
      ),
      fork(
        opt("terra-viva", "Terra Viva", "+5 s de lentidão.", [
          duracao([1], 5000),
        ]),
        opt(
          "cipo",
          "Cipó",
          "Os lacaios viram para o tanque por 4 s; sem tanque vivo, para o druida.",
          [
            fixo({
              effects: [
                {
                  type: "provocar",
                  durationMs: s(4),
                  scope: "sala",
                  to: "tanque",
                  minions: true,
                },
              ],
            }),
          ],
        ),
      ),
    ],
  },
  {
    id: "cancao-da-floresta",
    name: "Canção de Guerra",
    cls: "druida",
    tier: 2,
    target: "grupo",
    text: "Ímpeto: o grupo causa +8% de dano por 20 s.",
    cooldownMs: s(24),
    manaPct: 0.06,
    signature: "impeto",
    ai: [SEMPRE],
    effects: [impeto(0.08, s(20))],
    forks: [
      fork(
        opt("coro", "Coro", "6% no lugar de 8%, enquanto o druida viver.", [
          troca(0, impeto(0.06, 0, true)),
        ]),
        opt("rufar", "Rufar", "12% por 8 s.", [troca(0, impeto(0.12, s(8)))]),
      ),
      fork(
        opt(
          "harmonia",
          "Harmonia",
          "Enquanto a canção vale, os aliados recuperam 1,25% da mana por segundo.",
          [
            junto(0, {
              type: "buff",
              target: "grupo",
              stat: "regenManaPct",
              value: 0.0125,
              excludeCaster: true,
              durationMs: 0,
            }),
          ],
        ),
        opt(
          "canto-da-fera",
          "Canto da Fera",
          "Enquanto a canção vale, o golpe básico do grupo sai 8% mais rápido.",
          [
            junto(0, {
              type: "buff",
              target: "grupo",
              stat: "velocidadeAtaque",
              value: 0.08,
              durationMs: 0,
            }),
          ],
        ),
      ),
    ],
  },
  {
    id: "pele-de-carvalho",
    name: "Pele de Carvalho",
    cls: "druida",
    tier: 3,
    target: "grupo",
    text: "Em chefe: o grupo sofre −12% de dano por 8 s.",
    cooldownMs: s(30),
    manaPct: 0.065,
    // O Renovo põe cura numa skill de proteção: a redução segue crescendo na taxa de apoio.
    supportRank: true,
    ai: [SO_EM_CHEFE, CHEFE_PREPARANDO],
    effects: [
      {
        type: "buff",
        target: "grupo",
        stat: "reducao",
        value: 0.12,
        durationMs: s(8),
      },
    ],
    forks: [
      fork(
        opt(
          "casca-antiga",
          "Casca Antiga",
          "Enquanto dura, o grupo recupera 1,5% da vida por segundo.",
          [
            junto(0, {
              type: "buff",
              target: "grupo",
              stat: "regenVidaPct",
              value: 0.015,
              durationMs: 0,
            }),
          ],
        ),
        opt(
          "carvalho-solitario",
          "Carvalho Solitário",
          "Num herói só, o mais visado: −30%.",
          [
            troca(0, {
              type: "buff",
              target: "aliado",
              stat: "reducao",
              value: 0.3,
              durationMs: s(8),
            }),
          ],
        ),
      ),
      fork(
        opt(
          "raizes-profundas",
          "Raízes Profundas",
          "A Pele espera o aviso do Golpe Pesado ou da Investida, e enquanto dura a Investida entra com 60% a menos em todo o grupo.",
          [
            junto(0, {
              type: "buff",
              target: "grupo",
              stat: "reducaoInvestida",
              value: 0.6,
              durationMs: 0,
            }),
            ia({ kind: "chefePreparando", charge: true }),
          ],
        ),
        opt(
          "renovo",
          "Renovo",
          "Quando a Pele acaba, cada herói recebe um Rejuvenescer de 10 s.",
          [
            fixo({
              effects: [
                {
                  type: "hot",
                  target: "grupo",
                  coefMatkPerSec: REJUVENESCER,
                  durationMs: s(10),
                  delayMs: s(8),
                },
              ],
            }),
          ],
        ),
      ),
    ],
  },
  {
    id: "colheita",
    name: "Colheita",
    cls: "druida",
    tier: 3,
    target: "o que o druida plantou",
    text: "As curas contínuas e os DoTs do druida entregam de uma vez 80% do que ainda faltava, e acabam. A cura só é colhida em quem a aproveita. Sai quando há um efeito com pelo menos metade do tempo pela frente. Sobe 3% por rank.",
    cooldownMs: s(20),
    manaPct: 0.08,
    ai: [{ kind: "colher", min: 1 }],
    effects: [{ type: "colheita", mult: 0.8 }],
    forks: [
      fork(
        opt("colheita-farta", "Colheita Farta", "+30% no que é colhido.", [
          potencia([0], 0.3),
        ]),
        opt("podar", "Podar", "Colhe só os DoTs; a recarga passa a 12 s.", [
          ajusta(0, { onlyDots: true }),
          naSkill({ cooldownMs: s(12) }),
        ]),
      ),
      fork(
        opt(
          "replantar",
          "Replantar",
          "Cada efeito colhido tem 50% de chance de voltar com metade da duração.",
          [ajusta(0, { replant: { chance: 0.5, pct: 0.5 } })],
        ),
        opt("ceifa", "Ceifa", "O dano colhido bate na Postura do chefe.", [
          somaNaSkill({ impact: 40 }),
        ]),
      ),
    ],
  },
  {
    id: "florescer",
    name: "Florescer",
    cls: "druida",
    tier: 4,
    target: "grupo",
    text: "Cura o grupo em 22,5% do MATQ.",
    cooldownMs: s(30),
    manaPct: 0.1,
    ai: [PRECISA_CURA],
    effects: [{ type: "cura", target: "grupo", coefMatk: 0.225 }],
    forks: [
      fork(
        opt(
          "primavera",
          "Primavera",
          "+20% de cura, e 4,5% do MATQ por segundo em todos, por 5 s.",
          [
            potencia([0], 0.2),
            fixo({
              effects: [
                {
                  type: "hot",
                  target: "grupo",
                  coefMatkPerSec: REJUVENESCER,
                  durationMs: s(5),
                },
              ],
            }),
          ],
        ),
        opt(
          "flor-unica",
          "Flor Única",
          "Num aliado só, com o triplo da cura.",
          [troca(0, { type: "cura", target: "aliado", coefMatk: 0.675 })],
        ),
      ),
      fork(
        opt("polen", "Pólen", "O grupo causa +6% de dano por 6 s.", [
          fixo({
            effects: [
              {
                type: "buff",
                target: "grupo",
                stat: "dano",
                value: 0.06,
                durationMs: s(6),
              },
            ],
          }),
        ]),
        opt(
          "sementes",
          "Sementes",
          "Por 30 s, os 3 próximos golpes que tirarem mais de 20% da vida de um herói o curam em 10% do MATQ.",
          [
            fixo({
              effects: [
                {
                  type: "sementes",
                  count: 3,
                  above: 0.2,
                  coefMatk: 0.1,
                  durationMs: s(30),
                },
              ],
            }),
          ],
        ),
      ),
    ],
  },
];

const BOSQUE: TrackDef = {
  id: "bosque-eterno",
  name: "Bosque Eterno",
  cls: "druida",
  text: "Cura contínua.",
  goal: "curar",
  fundamentals: [
    node("bosque-cura", "Seiva Farta", "+3% nas curas contínuas.", [
      stat("hot", 0.03),
    ]),
    node(
      "bosque-duracao",
      "Estação Longa",
      "+3% na duração das curas contínuas.",
      [stat("hotTime", 0.03)],
    ),
    node("bosque-mana", "Lençol d'Água", "+2% de mana máxima.", [
      stat("mp", 0.02),
    ]),
    node("bosque-custo", "Frugal", "−1% no custo de mana das skills.", [
      nasSkills(TODAS, [custo(0.01)]),
    ]),
  ],
  notables: [
    node(
      "raizes-fundas",
      "Raízes Fundas",
      "A cura contínua que sobra em quem está de vida cheia fica guardada, até 3 s dela, e entra depois do próximo golpe que ele sofrer.",
      [talento({ hotBank: { seconds: 3 } })],
    ),
    node(
      "floresta",
      "Floresta",
      "O Rejuvenescer num aliado deixa uma cópia de 40% no outro herói com menos vida.",
      [talento({ hotCopy: { skill: "rejuvenescer", pct: 0.4 } })],
    ),
    node(
      "estacoes",
      "Estações",
      "Cada cura contínua do druida de pé tira 2% do custo de mana das skills dele, até 10.",
      [talento({ hotMana: 0.02 })],
    ),
    node(
      "solo-fertil",
      "Solo Fértil",
      "A cura direta de outro herói e a poção, em quem tem uma cura contínua do druida, valem +10%.",
      [talento({ hotBless: 0.1 })],
    ),
  ],
  special: node(
    "arvore-da-vida",
    "Árvore da Vida",
    "As curas contínuas valem +30% e acumulam mais uma vez. Preço: o druida não causa dano direto (o golpe básico, o golpe das skills e o retorno da Casca); o dano contínuo segue.",
    [stat("hot", 0.3), talento({ hotStacks: 1, noDirect: true })],
  ),
  final: node(
    "coracao-do-bosque",
    "Coração do Bosque",
    "Com 6 de Seiva ou mais, a cada 3 s o druida cura cada herói vivo em 6% do MATQ.",
    [talento({ hotPulse: { min: 6, every: 3, coef: 0.06 } })],
  ),
};

const ESPINHEIRO: TrackDef = {
  id: "espinheiro",
  name: "Espinheiro",
  cls: "druida",
  text: "O dano contínuo que cura, autossuficiente.",
  goal: "dano",
  fundamentals: [
    node("espinheiro-dot", "Seiva Ácida", "+2% no dano contínuo.", [
      stat("dot", 0.02),
    ]),
    node("espinheiro-matk", "Faro", "+2% de MATQ.", [stat("matk", 0.02)]),
    node("espinheiro-cura", "Sede", "+3% na cura que vem do dano.", [
      stat("leech", 0.03),
    ]),
    node(
      "espinheiro-recarga",
      "Broto Ligeiro",
      "−1,5% de recarga das skills.",
      [nasSkills(TODAS, [corte(0.015)])],
    ),
  ],
  notables: [
    node(
      "veneno-verde",
      "Veneno Verde",
      "Os DoTs do druida são veneno e acumulam 2 vezes no mesmo inimigo.",
      [talento({ dotPoison: { stacks: 2, bonus: 0 } })],
    ),
    node(
      "sanguessuga",
      "Sanguessuga",
      "Sozinho ou abaixo de 50% da vida, a cura que vem do dano vai para o próprio druida; a que cai nele vale +25%.",
      [talento({ leechSelf: { below: 0.5, bonus: 0.25 } })],
    ),
    node(
      "espinhos-por-toda-parte",
      "Espinhos por Toda Parte",
      "A Casca de Espinhos devolve também 10% do golpe que o protegido sofreu.",
      [talento({ thornsBlow: 0.1 })],
    ),
    node(
      "ferida-aberta",
      "Ferida Aberta",
      "O inimigo com um DoT do druida sofre +10% de todo dano contínuo, de qualquer herói.",
      [talento({ openWound: 0.1 })],
    ),
  ],
  special: node(
    "predador",
    "Predador",
    "60% do dano das skills vira cura (no lugar de 40%), e os DoTs também curam. Preço: as curas diretas e contínuas do druida valem −40%.",
    [talento({ predator: { pct: 0.6, healCut: 0.4 } })],
  ),
  final: node(
    "praga-viva",
    "Praga Viva",
    "Quando morre um inimigo com DoTs do druida, eles pulam para outro inimigo vivo, com a duração inteira.",
    [talento({ dotJump: true })],
  ),
};

const GUARDIAO: TrackDef = {
  id: "guardiao-do-bosque",
  name: "Guardião do Bosque",
  cls: "druida",
  text: "Controle e proteção.",
  goal: "aguentar",
  fundamentals: [
    node(
      "guardiao-duracao",
      "Raízes Teimosas",
      "+3% na duração dos efeitos da Fúria das Raízes, da Pele de Carvalho e da Casca de Espinhos.",
      [
        nasSkills(["raizes"], [escala("todos", "durationMs", 0.03)]),
        // O Renovo começa quando a Pele acaba: a espera dele estica junto.
        nasSkills(
          ["pele-de-carvalho"],
          [escala([0], "durationMs", 0.03), escala("todos", "delayMs", 0.03)],
        ),
        nasSkills(["casca-de-espinhos"], [escala([0], "durationMs", 0.03)]),
      ],
    ),
    node(
      "guardiao-casca",
      "Madeira Dura",
      "+3% no efeito da Pele de Carvalho e da Casca de Espinhos.",
      [
        nasSkills(["pele-de-carvalho"], [escala([0], "value", 0.03)]),
        nasSkills(
          ["casca-de-espinhos"],
          [escala([0], "coefMatk", 0.03), escala([0], "healCoef", 0.03)],
        ),
      ],
    ),
    node("guardiao-impacto", "Peso da Terra", "+3% de impacto.", [
      stat("impact", 0.03),
    ]),
    node("guardiao-vida", "Cerne", "+3% de vida.", [stat("hp", 0.03)]),
  ],
  notables: [
    node(
      "chao-movedico",
      "Chão Movediço",
      "Enquanto estão lentos pela Fúria das Raízes, os inimigos causam −6% de dano.",
      [
        nasSkills(
          ["raizes"],
          [
            junto(1, {
              type: "debuff",
              stat: "danoCausado",
              value: 0.06,
              bossValue: 0.06,
              durationMs: 0,
              targets: "area",
            }),
          ],
        ),
      ],
    ),
    node(
      "muralha-de-espinhos",
      "Muralha de Espinhos",
      "Os lacaios que o chefe invoca nascem presos por 2 s.",
      [talento({ summonRoot: 2 })],
    ),
    node(
      "seiva-protetora",
      "Seiva Protetora",
      "A Pele de Carvalho tem duas cargas.",
      [nasSkills(["pele-de-carvalho"], [naSkill({ charges: 2 })])],
    ),
    node(
      "presa-facil",
      "Presa Fácil",
      "O inimigo lento ou preso sofre +10% de chance de crítico de todo herói.",
      [talento({ slowCrit: 0.1 })],
    ),
  ],
  special: node(
    "anciao",
    "Ancião",
    "A Pele de Carvalho e a Casca de Espinhos ficam sem prazo, desde o começo de toda luta, com metade do efeito. Preço: a Colheita e o Florescer não saem na luta.",
    [
      // Tudo o que a Pele carrega cai pela metade (a Casca Antiga, as Raízes Profundas), e ela
      // deixa de esperar o chefe.
      nasSkills(
        ["pele-de-carvalho"],
        [escala("todos", "value", -0.5), ajusta(0, { aura: true }), ia(SEMPRE)],
      ),
      nasSkills(
        ["casca-de-espinhos"],
        [
          escala([0], "coefMatk", -0.5),
          escala([0], "healCoef", -0.5),
          escala([0], "guard", -0.5),
          escala([0], "threat", -0.5),
          ajusta(0, { aura: true }),
        ],
      ),
      semSkill("colheita", "florescer"),
    ],
  ),
  final: node(
    "furia-da-floresta",
    "Fúria da Floresta",
    "Quando a Postura quebra, a janela de Vulnerável dura +2 s e cada herói vivo recupera 2% da própria vida por segundo enquanto ela dura.",
    [talento({ breakWindow: { seconds: 2, healPct: 0.02 } })],
  ),
};

/**
 * As builds recomendadas, sem ponto morto para os slots de cada uma (`inert.test.ts`). Os índices
 * são os da ordem dos nós na trilha. Nenhuma pede empunhadura: a Casca de Espinhos e a Colheita são
 * skills novas, então todo druida da build antiga recebe a primeira (D83).
 */
const PLANS: ClassKit["plans"] = [
  {
    id: "bosque",
    name: "Bosque",
    text: "O curandeiro de cura contínua que também bate: o Rejuvenescer em quem precisa, os Espinhos no alvo (o dano deles cura e enfraquece o inimigo), a Canção e o Florescer para o grupo. Não tem cura de resgate: um pico de dano mata antes de a cura contínua chegar.",
    family: "cetro",
    slots: ["rejuvenescer", "espinhos", "cancao-da-floresta", "florescer"],
    forks: {
      rejuvenescer: ["a", "b"],
      espinhos: ["b", "b"],
      "casca-de-espinhos": ["a", "a"],
      raizes: ["a", "a"],
      "cancao-da-floresta": ["a", "a"],
      "pele-de-carvalho": ["a", "b"],
      colheita: ["a", "a"],
      florescer: ["a", "b"],
    },
    tracks: [
      // Os quatro notáveis abrem o final. A Árvore da Vida fica de fora: o preço dela (nenhum dano
      // direto) custa ao grupo a corrida contra o Cataclismo (D83).
      { track: "bosque-eterno", f: [0, 1, 2, 3], n: [0, 1, 2, 3], final: true },
      // Para os Espinhos do slot: o dano contínuo, a cura que vem dele e o veneno que acumula.
      { track: "espinheiro", f: [1, 0, 3, 2], n: [0, 1, 3] },
      { track: "guardiao-do-bosque", f: [3], n: [] },
    ],
  },
  {
    id: "espinheiro-solo",
    name: "Espinheiro solo",
    text: "Caça sozinho e cura batendo: os DoTs, a Casca de Espinhos em si mesmo e a Colheita. Num grupo, entra como dano que cura: não tem cura contínua nem cura de grupo, e com o Predador as curas dele valem 40% a menos.",
    family: "cajado",
    // A build de quem já leva a Colheita; os outros druidas recebem o Bosque.
    forSlots: ["colheita"],
    slots: ["espinhos", "raizes", "casca-de-espinhos", "colheita"],
    // Com o Predador os DoTs já curam: a Seiva Roubada não somaria, então os Espinhos espalham.
    forks: {
      rejuvenescer: ["b", "b"],
      espinhos: ["a", "a"],
      "casca-de-espinhos": ["a", "b"],
      raizes: ["b", "a"],
      "cancao-da-floresta": ["a", "a"],
      "pele-de-carvalho": ["a", "a"],
      colheita: ["b", "a"],
      florescer: ["a", "a"],
    },
    tracks: [
      {
        track: "espinheiro",
        f: [0, 1, 2, 3],
        n: [0, 1, 2, 3],
        special: true,
        final: true,
      },
      // Sem cura contínua nos slots: do Bosque Eterno, só a mana.
      { track: "bosque-eterno", f: [2, 3], n: [] },
      { track: "guardiao-do-bosque", f: [3, 1, 0], n: [0] },
    ],
  },
  {
    id: "guardiao-de-regiao",
    name: "Guardião de Região",
    text: "Controle e proteção para salas grandes, invocados e Investida: as Raízes, a Casca de Espinhos, a Pele de Carvalho e a Canção. Cura pouco: pede um curandeiro ao lado.",
    family: "bastao",
    // A build de quem já leva a Casca de Espinhos (e não a Colheita).
    forSlots: ["casca-de-espinhos"],
    slots: [
      "raizes",
      "casca-de-espinhos",
      "pele-de-carvalho",
      "cancao-da-floresta",
    ],
    forks: {
      rejuvenescer: ["a", "b"],
      espinhos: ["b", "b"],
      "casca-de-espinhos": ["b", "a"],
      raizes: ["a", "b"],
      "cancao-da-floresta": ["b", "b"],
      "pele-de-carvalho": ["b", "a"],
      colheita: ["a", "a"],
      florescer: ["a", "a"],
    },
    tracks: [
      // Com o Ancião a Pele não tem recarga: a Seiva Protetora (duas cargas) fica de fora.
      {
        track: "guardiao-do-bosque",
        f: [1, 3, 0, 2],
        n: [0, 1, 3],
        special: true,
        final: true,
      },
      { track: "espinheiro", f: [1, 3, 2], n: [1, 2] },
      { track: "bosque-eterno", f: [2, 3], n: [] },
    ],
  },
];

export const DRUIDA_KIT: ClassKit = {
  cls: "druida",
  resource: {
    id: "seiva",
    name: "Seiva",
    text: "0 a 10: é a conta do que o druida tem vivo agora, as curas contínuas dele em heróis vivos e os DoTs dele em inimigos vivos. Cada ponto dá +1% de ATQ e MATQ. Não se guarda: o que acaba sai da conta.",
    max: 10,
    start: 0,
    carryPct: 0,
    gain: [],
    counts: "efeitos",
    perPoint: { stat: "poder", value: 0.01 },
  },
  passives: [
    {
      id: "ciclo-da-vida",
      name: "Ciclo da Vida",
      text: "+10% nas curas contínuas, e elas acumulam 2 vezes no mesmo aliado.",
    },
    {
      id: "cura-que-escolhe",
      name: "Cura que escolhe",
      text: "A cura do druida só sai em quem a aproveita, e a Colheita só colhe a cura que o alvo aproveita.",
    },
    {
      id: "seiva-do-inimigo",
      name: "Cura pelo dano",
      text: "Parte do dano dos Espinhos e da Fúria das Raízes vira cura no aliado com menos vida. Essa cura não leva a Cura causada.",
    },
  ],
  skills: SKILLS,
  tracks: [BOSQUE, ESPINHEIRO, GUARDIAO],
  plans: PLANS,
  solo: "espinheiro-solo",
};
