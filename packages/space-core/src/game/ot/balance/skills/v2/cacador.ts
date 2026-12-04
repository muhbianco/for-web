import type { Effect } from "../../combat/types.ts";
import {
  SEMPRE,
  SO_EM_CHEFE,
  duracao,
  fis,
  fixo,
  inimigos,
  potencia,
  recarga,
  s,
} from "../dsl.ts";
import {
  ajusta,
  alcance,
  conjura,
  corte,
  escala,
  estado,
  fork,
  ganho,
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
 * Caçador, o atirador (ficha 08c): o tiro básico enche o Foco, e o Foco paga o tiro pesado ou vira
 * uma tempestade de flechas. Três jeitos de jogar: o tiro que decide (Atirador de Elite), o tiro
 * que não para (Batedor) e o terreno preparado (Armadilheiro). Os números partem da ficha e foram
 * calibrados no motor contra o caçador da build antiga (D85); com a régua nova (D88) as skills de
 * dano subiram 80% e o Batedor ganhou no tiro básico, para chegar à linha do mago (`99-lacunas.md`).
 */

/** As skills de tiro, as que gastam Foco e as armadilhas: é por esses grupos que os nós falam. */
const TIROS = [
  "rajada-dupla",
  "chuva-de-flechas",
  "tiro-carregado",
  "tiro-perfurante",
];
const GASTAM = ["tiro-carregado", "tiro-perfurante"];
const TODAS = [
  ...TIROS,
  "marca-do-cacador",
  "armadilha-explosiva",
  "armadilha-de-gelo",
  "foco-mortal",
];
const ARMADILHAS = ["armadilha-explosiva", "armadilha-de-gelo"];

/** Os coeficientes de base (rank 1) das skills de dano. */
const RAJADA = 0.9;
const CHUVA = 0.63;
const CARREGADO = 1.8;
const PERFURANTE = 3.2;
const EXPLOSIVA = 0.9;
const GELO = 1.8;

/** A Exposição da Marca: o alvo sofre mais dano de todo o grupo. */
const exposta = (value: number, durationMs: number): Effect => ({
  type: "debuff",
  stat: "danoRecebido",
  value,
  durationMs,
  targets: "alvo",
  group: SIGNATURE_GROUP.exposicao,
});

const SKILLS: SkillContentV2[] = [
  {
    id: "rajada-dupla",
    name: "Rajada Dupla",
    cls: "cacador",
    tier: 1,
    target: "alvo único",
    text: "Dois tiros de 90% do ATQ.",
    cooldownMs: s(6),
    manaPct: 0.04,
    ai: [SEMPRE],
    effects: [{ type: "dano", parts: [fis(RAJADA)], hits: 2 }],
    forks: [
      fork(
        opt(
          "rajada-tripla",
          "Rajada Tripla",
          "Um terceiro tiro, com 75% do dano de um.",
          [fixo({ effects: [{ type: "dano", parts: [fis(RAJADA * 0.75)] }] })],
        ),
        opt(
          "flecha-certeira",
          "Flecha Certeira",
          "Um tiro só, de 180% do ATQ, com +15% de chance de crítico.",
          [
            troca(0, {
              type: "dano",
              parts: [fis(RAJADA * 2)],
              critFlat: 0.15,
            }),
          ],
        ),
      ),
      fork(
        opt(
          "flecha-perfurante",
          "Flecha Perfurante",
          "Cada tiro tem 60% de chance de acertar também outro inimigo.",
          [
            fixo({
              hooks: [
                {
                  on: "acerto",
                  chance: 0.6,
                  spread: true,
                  effects: [{ type: "dano", parts: [fis(RAJADA)] }],
                },
              ],
            }),
          ],
        ),
        opt("ritmo", "Ritmo", "A Rajada dá 4 de Foco.", [
          somaNaSkill({ resourceGain: 4 }),
        ]),
      ),
    ],
  },
  {
    id: "chuva-de-flechas",
    name: "Chuva de Flechas",
    cls: "cacador",
    tier: 1,
    target: "sala inteira",
    text: "63% do ATQ em todos os inimigos.",
    cooldownMs: s(12),
    manaPct: 0.08,
    ai: [inimigos(3)],
    effects: [{ type: "dano", parts: [fis(CHUVA)], targets: "area" }],
    forks: [
      fork(
        opt("saraivada", "Saraivada", "+30% de dano.", [potencia([0], 0.3)]),
        opt(
          "flechas-farpadas",
          "Flechas Farpadas",
          "Deixa todos Sangrando: 22% do ATQ por segundo, por 4 s. Passa a sair também contra um alvo só.",
          [
            fixo({
              effects: [
                {
                  type: "dot",
                  element: "fisico",
                  coefPerSec: 0.22,
                  durationMs: s(4),
                  targets: "area",
                  kind: "sangramento",
                },
              ],
            }),
            ia(SEMPRE),
          ],
        ),
      ),
      fork(
        opt("ceu-fechado", "Céu Fechado", "−3 s de recarga.", [recarga(3000)]),
        opt(
          "barragem",
          "Barragem",
          "Três ondas, cada uma com 57% do dano. Os atingidos ficam 20% mais lentos por 4 s (o chefe, 10%).",
          [
            ajusta(0, { hits: 3 }),
            potencia([0], -0.43),
            fixo({
              effects: [
                {
                  type: "debuff",
                  stat: "velocidade",
                  value: 0.2,
                  bossValue: 0.1,
                  durationMs: s(4),
                  targets: "area",
                  group: "barragem",
                },
              ],
            }),
          ],
        ),
      ),
    ],
  },
  {
    id: "tiro-carregado",
    name: "Tiro Carregado",
    cls: "cacador",
    tier: 1,
    target: "alvo único",
    text: "Gasta 50 de Foco: um tiro de 180% do ATQ.",
    cooldownMs: s(4),
    manaPct: 0.03,
    resourceCost: 50,
    ai: [SEMPRE],
    effects: [{ type: "dano", parts: [fis(CARREGADO)] }],
    forks: [
      fork(
        opt(
          "tiro-de-precisao",
          "Tiro de Precisão",
          "Espera 80 de Foco e gasta todo ele: +2% de dano por ponto acima de 50.",
          [
            naSkill({
              resourceCost: 80,
              resourceDump: { above: 50, perPoint: 0.02 },
            }),
          ],
        ),
        opt(
          "tiro-rapido",
          "Tiro Rápido",
          "Gasta 30 de Foco e causa 55% do dano.",
          [naSkill({ resourceCost: 30 }), potencia([0], -0.45)],
        ),
      ),
      fork(
        opt(
          "atravessar",
          "Atravessar",
          "30% de penetração, e o tiro atravessa até 3 inimigos em linha.",
          [
            ajusta(0, {
              penetration: 0.3,
              targets: { kind: "linha", max: 3 },
            }),
          ],
        ),
        opt(
          "tiro-na-ferida",
          "Tiro na Ferida",
          "+5% de dano em alvo Sangrando ou Marcado.",
          [
            fixo({
              hooks: [
                {
                  on: "bonus",
                  when: "estado",
                  state: "marcado",
                  dots: ["sangramento"],
                  value: 0.05,
                },
              ],
            }),
          ],
        ),
      ),
    ],
  },
  {
    id: "marca-do-cacador",
    name: "Marca do Caçador",
    cls: "cacador",
    tier: 2,
    target: "alvo único",
    text: "Exposição: o alvo sofre +8% de dano de todo o grupo por 20 s e fica Marcado.",
    cooldownMs: s(24),
    manaPct: 0.075,
    signature: "exposicao",
    ai: [SEMPRE],
    effects: [
      exposta(0.08, s(20)),
      { type: "estado", state: "marcado", durationMs: s(20), targets: "alvo" },
    ],
    forks: [
      fork(
        opt(
          "cacada-prolongada",
          "Caçada Prolongada",
          "6% no lugar de 8%, mas dura até a próxima marca.",
          [
            ajusta(0, { value: 0.06, durationMs: s(26) }),
            ajusta(1, { durationMs: s(26) }),
          ],
        ),
        opt("presa-exposta", "Presa Exposta", "12% por 8 s.", [
          ajusta(0, { value: 0.12, durationMs: s(8) }),
          ajusta(1, { durationMs: s(8) }),
        ]),
      ),
      fork(
        opt(
          "ponto-fraco",
          "Ponto Fraco",
          "Enquanto a marca dura, o alvo sofre +3% de chance de crítico de todo o grupo.",
          [
            junto(0, {
              type: "debuff",
              stat: "criticoRecebido",
              value: 0.03,
              durationMs: 0,
              targets: "alvo",
            }),
          ],
        ),
        opt(
          "rastro-de-sangue",
          "Rastro de Sangue",
          "A marca pega todos os inimigos da sala.",
          [ajusta(0, { targets: "area" }), ajusta(1, { targets: "area" })],
        ),
      ),
    ],
  },
  {
    id: "armadilha-explosiva",
    name: "Armadilha Explosiva",
    cls: "cacador",
    tier: 2,
    target: "sala inteira",
    text: "90% do ATQ em todos os inimigos; quem pisou nela fica Sangrando: 22% do ATQ por segundo, por 6 s.",
    cooldownMs: s(14),
    manaPct: 0.07,
    ai: [SEMPRE],
    effects: [
      { type: "dano", parts: [fis(EXPLOSIVA)], targets: "area" },
      {
        type: "dot",
        element: "fisico",
        coefPerSec: 0.22,
        durationMs: s(6),
        targets: "alvo",
        kind: "sangramento",
      },
    ],
    forks: [
      fork(
        opt("campo-minado", "Campo Minado", "Duas cargas.", [
          naSkill({ charges: 2 }),
        ]),
        opt(
          "armadilha-de-urso",
          "Armadilha de Urso",
          "Num alvo só: 190% do ATQ, e prende o lacaio por 3 s. Bate na Postura do chefe.",
          [
            troca(0, { type: "dano", parts: [fis(1.9)] }),
            fixo({
              effects: [
                {
                  type: "atordoar",
                  durationMs: s(3),
                  targets: "alvo",
                  max: 1,
                },
              ],
            }),
            naSkill({ impact: 20 }),
          ],
        ),
      ),
      fork(
        opt(
          "isca",
          "Isca",
          "Os lacaios da sala viram para o tanque do grupo por 4 s.",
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
        opt(
          "estilhacos-de-ferro",
          "Estilhaços de Ferro",
          "O Sangrando da armadilha acumula 2 vezes.",
          [ajusta(1, { stacks: 2 })],
        ),
      ),
    ],
  },
  {
    id: "armadilha-de-gelo",
    name: "Armadilha de Gelo",
    cls: "cacador",
    tier: 3,
    target: "primeiro inimigo",
    text: "180% do ATQ no primeiro inimigo, atordoado por 2 s. O chefe não é atordoado: fica 20% mais lento por 4 s.",
    cooldownMs: s(20),
    manaPct: 0.08,
    ai: [SEMPRE],
    effects: [
      { type: "dano", parts: [fis(GELO)], targets: "primeiro" },
      { type: "atordoar", durationMs: s(2), targets: "alvo", max: 1 },
      {
        type: "debuff",
        stat: "velocidade",
        value: 0,
        bossValue: 0.2,
        durationMs: s(4),
        targets: "alvo",
        group: "armadilha",
      },
    ],
    forks: [
      fork(
        opt(
          "estilhacos",
          "Estilhaços de Gelo",
          "O atordoamento pega mais 5 inimigos.",
          [ajusta(1, { max: 6 })],
        ),
        opt(
          "gelo-eterno",
          "Gelo Eterno",
          "+2 s de atordoamento e de lentidão. Bate forte na Postura do chefe.",
          [duracao([1, 2], 2000), naSkill({ impact: 30 })],
        ),
      ),
      fork(
        opt(
          "terreno-gelado",
          "Terreno Gelado",
          "O gelo fica no chão: todos os inimigos ficam 20% mais lentos por 6 s (o chefe, 10%).",
          [
            fixo({
              effects: [
                {
                  type: "debuff",
                  stat: "velocidade",
                  value: 0.2,
                  bossValue: 0.1,
                  durationMs: s(6),
                  targets: "area",
                  group: "terreno-gelado",
                },
              ],
            }),
          ],
        ),
        opt(
          "preparado",
          "Preparado",
          "Nasce armada: no começo de cada sala ela sai sozinha, sem custo e fora da vez.",
          [naSkill({ opener: { auto: true } })],
        ),
      ),
    ],
  },
  {
    id: "foco-mortal",
    name: "Foco Mortal",
    cls: "cacador",
    tier: 3,
    target: "próprio",
    text: "+12% de chance de crítico e +24% no multiplicador de crítico por 6 s.",
    cooldownMs: s(30),
    manaPct: 0.06,
    ai: [SO_EM_CHEFE],
    effects: [
      {
        type: "buff",
        target: "proprio",
        stat: "critico",
        value: 0.12,
        durationMs: s(6),
      },
      {
        type: "buff",
        target: "proprio",
        stat: "multCritico",
        value: 0.24,
        durationMs: s(6),
      },
    ],
    forks: [
      fork(
        opt("concentracao", "Concentração", "+3 s de duração.", [
          duracao([0, 1], 3000),
        ]),
        opt(
          "olho-do-predador",
          "Olho do Predador",
          "Vale 50% a mais, mas só contra alvo Marcado.",
          [
            ajusta(0, { value: 0.18, vsState: "marcado" }),
            ajusta(1, { value: 0.36, vsState: "marcado" }),
          ],
        ),
      ),
      fork(
        opt("folego-preso", "Fôlego Preso", "Ao ligar, enche 8 de Foco.", [
          fixo({ effects: [{ type: "recurso", value: 8 }] }),
        ]),
        opt("tiro-limpo", "Tiro Limpo", "Enquanto dura, +15% de penetração.", [
          junto(0, {
            type: "buff",
            target: "proprio",
            stat: "penetracao",
            value: 0.15,
            durationMs: 0,
          }),
        ]),
      ),
    ],
  },
  {
    id: "tiro-perfurante",
    name: "Tiro Perfurante",
    cls: "cacador",
    tier: 4,
    target: "linha (até 3)",
    text: "Gasta 50 de Foco: 320% do ATQ com 50% de penetração, em até 3 inimigos em linha.",
    cooldownMs: s(30),
    manaPct: 0.1,
    resourceCost: 50,
    ai: [SO_EM_CHEFE, inimigos(3)],
    effects: [
      {
        type: "dano",
        parts: [fis(PERFURANTE)],
        penetration: 0.5,
        targets: { kind: "linha", max: 3 },
      },
    ],
    forks: [
      fork(
        opt(
          "disparo-fatal",
          "Disparo Fatal",
          "+25% de dano, e sempre crítico em alvo abaixo de 30% de vida.",
          [
            potencia([0], 0.25),
            fixo({ hooks: [{ on: "criticoAbaixo", pct: 0.3 }] }),
          ],
        ),
        opt(
          "flecha-negra",
          "Flecha Negra",
          "Metade do dano na hora, e o alvo e mais dois ficam Sangrando: 45% do ATQ por segundo, por 8 s.",
          [
            potencia([0], -0.5),
            fixo({
              effects: [
                {
                  type: "dot",
                  element: "fisico",
                  coefPerSec: PERFURANTE * 0.14,
                  durationMs: s(8),
                  targets: "alvo",
                  kind: "sangramento",
                  spread: 2,
                },
              ],
            }),
          ],
        ),
      ),
      fork(
        opt(
          "abrir-caminho",
          "Abrir Caminho",
          "O alvo fica com −20% de DEF por 6 s.",
          [
            fixo({
              effects: [
                {
                  type: "debuff",
                  stat: "defesa",
                  value: 0.2,
                  durationMs: s(6),
                  targets: "alvo",
                },
              ],
            }),
          ],
        ),
        opt("um-tiro", "Um Tiro", "Se matar o alvo, a recarga zera.", [
          fixo({ hooks: [{ on: "abate", reset: true }] }),
        ]),
      ),
    ],
  },
];

const ATIRADOR: TrackDef = {
  id: "atirador-de-elite",
  name: "Atirador de Elite",
  cls: "cacador",
  text: "O tiro que decide: besta, chefe.",
  goal: "dano",
  fundamentals: [
    node("atirador-penetracao", "Ponta de Aço", "+0,6% de penetração.", [
      stat("penetration", 0.006),
    ]),
    node(
      "atirador-gasto",
      "Mão Firme",
      "+2% no dano do Tiro Carregado e do Tiro Perfurante.",
      [nasSkills(GASTAM, [potencia([0, 1], 0.02)])],
    ),
    node("atirador-critico", "Olho Clínico", "+0,6% de chance de crítico.", [
      stat("crit", 0.006),
    ]),
    node(
      "atirador-multiplicador",
      "Golpe Certeiro",
      "+0,6% no multiplicador de crítico.",
      [stat("critMult", 0.006)],
    ),
  ],
  notables: [
    node(
      "peso-do-tiro",
      "Peso do Tiro",
      "Com arma de 0,7 ataque por segundo ou menos (a besta), o tiro básico dá +20% de Foco.",
      [
        ganho("golpe", { mult: 1.2, maxAps: 0.7 }),
        ganho("critico", { mult: 1.2, maxAps: 0.7 }),
      ],
    ),
    node(
      "cabeca-fria",
      "Cabeça Fria",
      "+5% de chance de crítico no Tiro Carregado e no Tiro Perfurante e, com 80 de Foco ou mais, em todo tiro.",
      [
        estado("cabeca-fria", 80, "critico", 0.05),
        nasSkills(GASTAM, [ajusta(0, { critFlat: 0.05 })]),
      ],
    ),
    node(
      "calibre",
      "Calibre",
      "O Tiro Carregado causa +0,5% de dano por 1% de penetração do caçador.",
      [talento({ penScale: { skills: ["tiro-carregado"], per: 0.005 } })],
    ),
    node(
      "tiro-combinado",
      "Tiro Combinado",
      "O Tiro Carregado deixa o grupo com +5% de chance de crítico por 4 s.",
      [
        nasSkills(
          ["tiro-carregado"],
          [
            fixo({
              effects: [
                {
                  type: "buff",
                  target: "grupo",
                  stat: "critico",
                  value: 0.05,
                  durationMs: s(4),
                },
              ],
            }),
          ],
        ),
      ],
    ),
  ],
  special: node(
    "um-tiro-uma-morte",
    "Um Tiro, Uma Morte",
    "O Tiro Carregado e o Tiro Perfurante causam +35% de dano. Preço: o tiro básico causa −5%.",
    [nasSkills(GASTAM, [potencia([0, 1], 0.35)]), stat("basic", -0.05)],
  ),
  final: node(
    "olho-mortal",
    "Olho Mortal",
    "Depois de três Tiros Carregados, o quarto é crítico garantido e não custa mana.",
    [
      conjura("tiro-carregado", 3, "tiro-carregado", [
        fixo({ hooks: [{ on: "criticoAbaixo", pct: 2 }] }),
      ]),
    ],
  ),
};

const BATEDOR: TrackDef = {
  id: "batedor",
  name: "Batedor",
  cls: "cacador",
  text: "O tiro que não para: arco, dano constante.",
  goal: "dano",
  fundamentals: [
    node("batedor-velocidade", "Mão Leve", "+1,5% de velocidade de ataque.", [
      stat("attackSpeed", 0.015),
    ]),
    node("batedor-tiro", "Flecha Boa", "+2% no dano do tiro básico.", [
      stat("basic", 0.02),
    ]),
    node("batedor-sangramento", "Ponta Serrilhada", "+3% no dano contínuo.", [
      stat("dot", 0.03),
    ]),
    node(
      "batedor-sequencia",
      "Tiro em Sequência",
      "+1% no dano da Rajada Dupla e da Chuva de Flechas.",
      [
        nasSkills(
          ["rajada-dupla", "chuva-de-flechas"],
          [potencia([0, 1], 0.01)],
        ),
      ],
    ),
  ],
  notables: [
    node(
      "flecha-na-corda",
      "Flecha na Corda",
      "+12% de chance de o tiro básico sair em dobro.",
      [stat("doubleShot", 0.12)],
    ),
    node(
      "sangue-na-trilha",
      "Sangue na Trilha",
      "O tiro básico em alvo Marcado deixa Sangrando: 5% do ATQ por segundo, por 4 s, até 3 vezes.",
      [
        talento({
          hitBleed: {
            src: "sangue-na-trilha",
            state: "marcado",
            coefPerSec: 0.05,
            seconds: 4,
            max: 3,
          },
        }),
      ],
    ),
    node(
      "passo-de-caca",
      "Passo de Caça",
      "Depois de uma skill, o que falta para o próximo tiro básico cai 15%.",
      [talento({ swingReset: 0.15 })],
    ),
    node(
      "batedor-do-grupo",
      "Batedor do Grupo",
      "Enquanto a Marca do Caçador dura, o grupo tem +6% de Precisão.",
      [
        nasSkills(
          ["marca-do-cacador"],
          [
            junto(0, {
              type: "buff",
              target: "grupo",
              stat: "precisao",
              value: 0.06,
              durationMs: 0,
            }),
          ],
        ),
      ],
    ),
  ],
  special: node(
    "chuva-constante",
    "Chuva Constante",
    "O tiro básico pega um segundo inimigo com 40% do dano. Preço: o Tiro Carregado e o Tiro Perfurante não saem.",
    [alcance(0.4), semSkill("tiro-carregado", "tiro-perfurante")],
  ),
  final: node(
    "tempestade-de-flechas",
    "Tempestade de Flechas",
    "Com o Foco cheio começa a tempestade: cada tiro básico gasta 25 de Foco e leva uma flecha a mais, com 45% do dano, até o Foco acabar. A flecha a mais não gasta munição, e na tempestade o tiro não enche o Foco.",
    [talento({ volley: { shots: 4, pct: 0.45 } })],
  ),
};

const ARMADILHEIRO: TrackDef = {
  id: "armadilheiro",
  name: "Armadilheiro",
  cls: "cacador",
  text: "O terreno preparado: controle, autossuficiente.",
  goal: "dano",
  fundamentals: [
    node("armadilheiro-dano", "Pólvora", "+3% no dano das armadilhas.", [
      nasSkills(ARMADILHAS, [potencia([0, 1], 0.03)]),
    ]),
    node("armadilheiro-recarga", "Mãos Ágeis", "−1% de recarga das skills.", [
      nasSkills(TODAS, [corte(0.01)]),
    ]),
    node(
      "armadilheiro-controle",
      "Nó Firme",
      "+3% na duração do que as armadilhas põem nos inimigos, menos o Sangrando.",
      [
        nasSkills(
          ["armadilha-de-gelo"],
          [escala([1, 2, 3, 4], "durationMs", 0.03)],
        ),
        nasSkills(
          ["armadilha-explosiva"],
          [escala([2, 3, 4], "durationMs", 0.03)],
        ),
      ],
    ),
    node("armadilheiro-vida", "Couro Curtido", "+3% de vida.", [
      stat("hp", 0.03),
    ]),
  ],
  notables: [
    node(
      "terreno-preparado",
      "Terreno Preparado",
      "A Armadilha Explosiva nasce armada: no começo de cada sala ela sai sozinha, sem custo e fora da vez.",
      [
        nasSkills(
          ["armadilha-explosiva"],
          [naSkill({ opener: { auto: true } })],
        ),
      ],
    ),
    node(
      "gatilho-sensivel",
      "Gatilho Sensível",
      "Quando a vida do caçador cai abaixo de 70%, a Armadilha de Gelo dispara sozinha, sem custo e fora da vez (uma vez a cada 20 s).",
      [
        nasSkills(
          ["armadilha-de-gelo"],
          [naSkill({ autoCast: { hpBelow: 0.7, cooldownMs: s(20) } })],
        ),
      ],
    ),
    node(
      "rede",
      "Rede",
      "+15% de dano do caçador em alvo atordoado ou lento.",
      [talento({ vsSlowed: 0.15 })],
    ),
    node(
      "zona-de-abate",
      "Zona de Abate",
      "Quem a armadilha pega sofre +6% de dano de todo o grupo por 6 s (Exposição).",
      [
        nasSkills(
          ["armadilha-explosiva"],
          [
            fixo({
              effects: [
                {
                  type: "debuff",
                  stat: "danoRecebido",
                  value: 0.06,
                  durationMs: s(6),
                  targets: "area",
                  group: SIGNATURE_GROUP.exposicao,
                },
              ],
            }),
          ],
        ),
        nasSkills(
          ["armadilha-de-gelo"],
          [
            fixo({
              effects: [
                {
                  type: "debuff",
                  stat: "danoRecebido",
                  value: 0.06,
                  durationMs: s(6),
                  targets: "alvo",
                  group: SIGNATURE_GROUP.exposicao,
                },
              ],
            }),
          ],
        ),
      ],
    ),
  ],
  special: node(
    "mestre-do-terreno",
    "Mestre do Terreno",
    "As armadilhas causam +40% de dano e recarregam 25% mais rápido. Preço: os tiros causam −20% (o básico e as skills de tiro).",
    [
      nasSkills(ARMADILHAS, [potencia([0, 1], 0.4), corte(0.25)]),
      stat("basic", -0.2),
      nasSkills(TIROS, [potencia([0, 1, 2], -0.2)]),
    ],
  ),
  final: node(
    "emboscada-perfeita",
    "Emboscada Perfeita",
    "A primeira vez de cada armadilha na sala atordoa todos os lacaios por 3 s. No chefe, ela o deixa 25% mais lento por 6 s e bate forte na Postura.",
    [
      nasSkills(ARMADILHAS, [
        naSkill({
          opener: {
            effects: [
              { type: "atordoar", durationMs: s(3), targets: "area" },
              {
                type: "debuff",
                stat: "velocidade",
                value: 0,
                bossValue: 0.25,
                durationMs: s(6),
                targets: "alvo",
                group: "emboscada",
              },
            ],
            impact: 25,
          },
        }),
      ]),
    ],
  ),
};

/**
 * As builds recomendadas, sem ponto morto para os slots de cada uma (`inert.test.ts`). Os índices
 * são os da ordem dos nós na trilha. Nenhuma pede empunhadura: o Armadilheiro e o Atirador são de
 * quem já leva a skill nova de cada um (a Armadilha Explosiva, o Tiro Carregado), então todo
 * caçador da build antiga recebe o Batedor (D85). A do Armadilheiro vem antes da do Atirador
 * porque também leva o Tiro Carregado: quem tem as duas skills nos slots é armadilheiro.
 */
const PLANS: ClassKit["plans"] = [
  {
    id: "batedor",
    name: "Batedor",
    text: "Dano constante de arco: o tiro básico pega dois inimigos, o alvo Marcado sangra e a Tempestade de Flechas começa quando o Foco enche. Não tem tiro pesado: não aproveita a janela do chefe como o Atirador.",
    family: "arco",
    slots: [
      "marca-do-cacador",
      "foco-mortal",
      "chuva-de-flechas",
      "rajada-dupla",
    ],
    forks: {
      "rajada-dupla": ["a", "b"],
      "chuva-de-flechas": ["b", "a"],
      "tiro-carregado": ["b", "b"],
      "marca-do-cacador": ["a", "b"],
      "armadilha-explosiva": ["a", "b"],
      "armadilha-de-gelo": ["a", "a"],
      "foco-mortal": ["a", "b"],
      "tiro-perfurante": ["a", "b"],
    },
    tracks: [
      // A Chuva Constante tira o Tiro Perfurante da luta: quem o leva num slot fica sem ela.
      {
        track: "batedor",
        f: [0, 1, 3, 2],
        n: [0, 1, 2, 3],
        special: true,
        specialUnlessSlot: "tiro-perfurante",
        final: true,
      },
      // Do Armadilheiro: vida e recarga.
      { track: "armadilheiro", f: [3, 1], n: [] },
      // Do Atirador, o que vale no tiro básico: crítico, multiplicador, a Cabeça Fria e a
      // penetração. A Mão Firme só entra para quem ficou sem a Chuva Constante (leva o Tiro
      // Perfurante num slot): com ela não há tiro que gaste Foco, e os pontos acabam antes.
      { track: "atirador-de-elite", f: [2, 3, 0, 1], n: [1] },
    ],
  },
  {
    id: "armadilheiro-solo",
    name: "Armadilheiro solo",
    text: "Caça sozinho sem apanhar: as armadilhas abrem a sala e prendem, e a Chuva de Flechas segura o resto. Em chefe é o mais fraco dos três: os tiros valem 20% a menos.",
    family: "arco",
    // A build de quem já leva a Armadilha Explosiva.
    forSlots: ["armadilha-explosiva"],
    slots: [
      "armadilha-de-gelo",
      "armadilha-explosiva",
      "chuva-de-flechas",
      "tiro-carregado",
    ],
    forks: {
      "rajada-dupla": ["a", "a"],
      "chuva-de-flechas": ["b", "b"],
      "tiro-carregado": ["b", "a"],
      "marca-do-cacador": ["a", "b"],
      "armadilha-explosiva": ["a", "b"],
      "armadilha-de-gelo": ["a", "a"],
      "foco-mortal": ["a", "a"],
      "tiro-perfurante": ["b", "b"],
    },
    tracks: [
      {
        track: "armadilheiro",
        f: [0, 3, 1, 2],
        n: [0, 1, 2, 3],
        special: true,
        final: true,
      },
      // Do Batedor: o sangramento das armadilhas e o tiro básico.
      { track: "batedor", f: [2, 0, 1], n: [0, 2] },
      { track: "atirador-de-elite", f: [2], n: [] },
    ],
  },
  {
    id: "atirador-de-elite",
    name: "Atirador de Elite",
    text: "O tiro pesado no chefe, de besta: a Flecha Certeira ajuda a encher o Foco, e o Foco inteiro vai num Tiro Carregado no alvo que a marca não larga. Em sala cheia rende pouco e, sozinho, não fecha a Caçada do próprio nível. Contra inimigos em linha, o Tiro Perfurante entra no lugar da Rajada.",
    family: "besta",
    // A build de quem já leva o Tiro Carregado (e não a Armadilha Explosiva).
    forSlots: ["tiro-carregado"],
    slots: [
      "marca-do-cacador",
      "foco-mortal",
      "rajada-dupla",
      "tiro-carregado",
    ],
    forks: {
      "rajada-dupla": ["b", "b"],
      "chuva-de-flechas": ["a", "a"],
      "tiro-carregado": ["a", "b"],
      "marca-do-cacador": ["a", "a"],
      "armadilha-explosiva": ["b", "b"],
      "armadilha-de-gelo": ["b", "a"],
      "foco-mortal": ["b", "a"],
      "tiro-perfurante": ["a", "a"],
    },
    tracks: [
      {
        track: "atirador-de-elite",
        f: [1, 2, 3, 0],
        n: [0, 1, 2, 3],
        special: true,
        final: true,
      },
      // Do Batedor: a velocidade, o tiro básico e o sangramento no alvo Marcado. Do
      // Armadilheiro: recarga e vida.
      { track: "batedor", f: [0, 1, 2], n: [1] },
      { track: "armadilheiro", f: [1, 3], n: [] },
    ],
  },
];

export const CACADOR_KIT: ClassKit = {
  cls: "cacador",
  resource: {
    id: "foco",
    name: "Foco",
    text: "0 a 100: +5 por tiro básico que acerta, e mais 2 se for crítico. O Tiro Carregado e o Tiro Perfurante gastam. Metade passa para a sala seguinte.",
    max: 100,
    start: 0,
    carryPct: 0.5,
    gain: [
      { on: "golpe", value: 5 },
      { on: "critico", value: 2 },
    ],
  },
  passives: [
    {
      id: "olho-de-aguia",
      name: "Olho de Águia",
      text: "+10% de Precisão.",
    },
    {
      id: "municao",
      name: "Munição",
      text: "Cada tiro básico gasta uma flecha ou um virote, e a munição escolhida muda o tiro. As skills não gastam munição.",
    },
  ],
  skills: SKILLS,
  tracks: [ATIRADOR, BATEDOR, ARMADILHEIRO],
  plans: PLANS,
  solo: "armadilheiro-solo",
};
