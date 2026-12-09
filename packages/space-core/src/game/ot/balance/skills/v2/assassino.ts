import type { Condition, Effect } from "../../combat/types.ts";
import {
  SEMPRE,
  SENDO_ALVO,
  SO_EM_CHEFE,
  duracao,
  fis,
  fixo,
  inimigos,
  meuHp,
  potencia,
  s,
  valor,
} from "../dsl.ts";
import {
  ajusta,
  fork,
  ganho,
  ia,
  iaMais,
  naSkill,
  nasSkills,
  node,
  opt,
  remove,
  somaNaSkill,
  stat,
  talento,
  teto,
  troca,
} from "./dsl.ts";
import {
  type ClassKit,
  type SkillContentV2,
  type TrackDef,
  SIGNATURE_GROUP,
} from "./schema.ts";

/**
 * Assassino, a lâmina oculta (ficha 08c): junta Combo com as geradoras e com o crítico do golpe
 * básico e gasta nos finalizadores. Três caminhos: o golpe na hora certa (Carrasco), o veneno que
 * acumula (Envenenador) e a esquiva de quem caça sozinho (Duelista). Os números partem da ficha,
 * foram calibrados no motor (D86) e os de dano subiram 65% com a régua nova (D88, `99-lacunas.md`).
 */

/** A IA dos finalizadores: esperam o Combo. */
const combo = (min: number): Condition => ({ kind: "recurso", min });

const guarda = (value: number, durationMs: number, aura = false): Effect => ({
  type: "buff",
  target: "grupo",
  stat: "reducao",
  value,
  durationMs,
  ...(aura ? { aura: true } : {}),
  group: SIGNATURE_GROUP.guarda,
});

/** O veneno fraco do golpe básico (Lâminas Banhadas) e o de cada golpe da Sequência (Fio Envenenado). */
const VENENO_BANHADO = 0.03;
const VENENO_DO_FIO = 0.016;

const SKILLS: SkillContentV2[] = [
  {
    id: "lamina-envenenada",
    name: "Lâmina Envenenada",
    cls: "assassino",
    tier: 1,
    target: "alvo único",
    text: "Geradora: 155% do ATQ e veneno de 21% do ATQ por segundo, por 6 s. +1 de Combo.",
    cooldownMs: s(6),
    manaPct: 0.04,
    resourceGain: 1,
    ai: [SEMPRE],
    effects: [
      { type: "dano", parts: [fis(1.55)] },
      {
        type: "dot",
        element: "fisico",
        coefPerSec: 0.21,
        durationMs: s(6),
        poison: true,
      },
    ],
    forks: [
      fork(
        opt("toxina", "Toxina", "+30% no veneno.", [potencia([1], 0.3)]),
        opt(
          "veneno-paralisante",
          "Veneno Paralisante",
          "O alvo ataca 15% mais devagar por 6 s.",
          [
            fixo({
              effects: [
                {
                  type: "debuff",
                  stat: "velocidade",
                  value: 0.15,
                  bossValue: 0.15,
                  durationMs: s(6),
                  targets: "alvo",
                  group: "veneno-paralisante",
                },
              ],
            }),
          ],
        ),
      ),
      fork(
        opt("necrose", "Necrose", "O veneno acumula 2 vezes.", [
          ajusta(1, { stacks: 2 }),
        ]),
        opt(
          "lamina-dupla",
          "Lâmina Dupla",
          "2 golpes de 88% no lugar de um de 155%, e +1 de Combo (2 no total).",
          [
            troca(0, { type: "dano", parts: [fis(0.88)], hits: 2 }),
            somaNaSkill({ resourceGain: 1 }),
          ],
        ),
      ),
    ],
  },
  {
    id: "esquiva-sombria",
    name: "Esquiva Sombria",
    cls: "assassino",
    tier: 1,
    target: "próprio",
    text: "Por 6 s: Fuga ×1,5 e +10% de esquiva. Corta 50% da ameaça. Sai quando o assassino é o alvo ou está abaixo de 60% da vida.",
    cooldownMs: s(20),
    manaPct: 0.06,
    // O Contra-Ataque põe dano numa skill de apoio: a Fuga e a esquiva seguem na taxa de apoio.
    supportRank: true,
    ai: [meuHp(0.6), SENDO_ALVO],
    effects: [
      {
        type: "buff",
        target: "proprio",
        stat: "fuga",
        value: 0.5,
        durationMs: s(6),
      },
      {
        type: "buff",
        target: "proprio",
        stat: "esquiva",
        value: 0.1,
        durationMs: s(6),
      },
      { type: "cortaAmeaca", pct: 0.5 },
    ],
    forks: [
      fork(
        opt(
          "contra-ataque",
          "Contra-Ataque",
          "Cada esquiva do assassino tem 40% de chance de devolver 165% do ATQ.",
          [
            fixo({
              hooks: [
                {
                  on: "esquiva",
                  chance: 0.4,
                  effects: [{ type: "dano", parts: [fis(1.65)] }],
                },
              ],
            }),
          ],
        ),
        opt("desvanecer", "Desvanecer", "Corta 80% da ameaça.", [
          valor(2, "pct", 0.3),
        ]),
      ),
      fork(
        opt("passo-sombrio", "Passo Sombrio", "+3 s de duração.", [
          duracao([0, 1], 3000),
        ]),
        opt(
          "sair-das-sombras",
          "Sair das Sombras",
          "Ao lançar: +2 de Combo e, por 3 s, a chance de crítico vai ao teto. A Esquiva passa a sair sempre que está pronta.",
          [
            fixo({
              effects: [
                { type: "recurso", value: 2 },
                {
                  type: "buff",
                  target: "proprio",
                  stat: "critico",
                  value: 1,
                  durationMs: s(3),
                },
              ],
            }),
            ia(SEMPRE),
          ],
        ),
      ),
    ],
  },
  {
    id: "estripar",
    name: "Estripar",
    cls: "assassino",
    tier: 1,
    target: "alvo único",
    text: "Finalizador: gasta até 5 de Combo. Por ponto: 26% do ATQ e Sangrando de 5,8% do ATQ por segundo, por 8 s. Espera 5 de Combo.",
    cooldownMs: s(8),
    manaPct: 0.05,
    resourceCost: 1,
    resourceSpend: { max: 5 },
    ai: [combo(5)],
    effects: [
      { type: "dano", parts: [fis(0.26)] },
      {
        type: "dot",
        element: "fisico",
        coefPerSec: 0.058,
        durationMs: s(8),
        kind: "sangramento",
        perSpend: true,
      },
    ],
    forks: [
      fork(
        opt(
          "evisceracao",
          "Evisceração",
          "Só o golpe: 52% do ATQ por ponto, sem o sangramento.",
          [remove(1), potencia([0], 1)],
        ),
        opt(
          "hemorragia",
          "Hemorragia",
          "Só o sangramento, que dura 16 s e acumula 2 vezes.",
          [remove(0), duracao([1], 8000), ajusta(1, { stacks: 2 })],
        ),
      ),
      fork(
        opt(
          "golpe-de-misericordia",
          "Golpe de Misericórdia",
          "+50% em alvo abaixo de 30% da vida.",
          [
            fixo({
              hooks: [
                { on: "bonus", when: "alvoAbaixo", pct: 0.3, value: 0.5 },
              ],
            }),
          ],
        ),
        opt(
          "envenenar-a-ferida",
          "Envenenar a Ferida",
          "Cada ponto gasto estica em meio segundo os venenos do assassino que estão no alvo.",
          [
            fixo({
              effects: [{ type: "estendeDots", ms: 500, kind: "veneno" }],
            }),
          ],
        ),
      ),
    ],
  },
  {
    id: "sequencia-letal",
    name: "Sequência Letal",
    cls: "assassino",
    tier: 2,
    target: "alvo único",
    text: "Geradora: 4 golpes de 82% do ATQ. +2 de Combo. Bate na Postura do chefe.",
    cooldownMs: s(10),
    manaPct: 0.07,
    resourceGain: 2,
    impact: 10,
    ai: [SEMPRE],
    effects: [{ type: "dano", parts: [fis(0.82)], hits: 4 }],
    forks: [
      fork(
        opt("furia-das-laminas", "Fúria das Lâminas", "+25% de dano.", [
          potencia([0], 0.25),
        ]),
        opt(
          "danca-curta",
          "Dança Curta",
          "6 golpes de 58% no lugar de 4 de 82%.",
          [troca(0, { type: "dano", parts: [fis(0.58)], hits: 6 })],
        ),
      ),
      fork(
        opt(
          "golpe-final",
          "Golpe Final",
          "+30% de chance de crítico no último golpe.",
          [valor(0, "lastHitCritFlat", 0.3)],
        ),
        opt(
          "fio-envenenado",
          "Fio Envenenado",
          "Cada golpe deixa um veneno fraco: 1,6% do ATQ por segundo, por 10 s, até 6 no mesmo alvo.",
          [
            fixo({
              hooks: [
                {
                  on: "acerto",
                  chance: 1,
                  perHit: true,
                  effects: [
                    {
                      type: "dot",
                      element: "fisico",
                      coefPerSec: VENENO_DO_FIO,
                      durationMs: s(10),
                      poison: true,
                      stacks: 6,
                    },
                  ],
                },
              ],
            }),
          ],
        ),
      ),
    ],
  },
  {
    id: "cortina-de-fumaca",
    name: "Cortina de Fumaça",
    cls: "assassino",
    tier: 2,
    target: "grupo",
    text: "Guarda: o grupo sofre −8% de dano por 20 s.",
    cooldownMs: s(24),
    manaPct: 0.06,
    signature: "guarda",
    ai: [SEMPRE],
    effects: [guarda(0.08, s(20))],
    forks: [
      fork(
        opt(
          "nevoa",
          "Névoa",
          "6% no lugar de 8%, enquanto o assassino viver.",
          [troca(0, guarda(0.06, 0, true))],
        ),
        opt("bomba-de-fumaca", "Bomba de Fumaça", "14% por 8 s.", [
          troca(0, guarda(0.14, s(8))),
        ]),
      ),
      fork(
        opt("sumir", "Sumir", "Ao lançar, o assassino perde toda a ameaça.", [
          fixo({ effects: [{ type: "cortaAmeaca", pct: 1 }] }),
        ]),
        opt(
          "olhos-ardendo",
          "Olhos Ardendo",
          "Ao lançar, os inimigos ficam com −15% de Precisão por 20 s.",
          [
            fixo({
              effects: [
                {
                  type: "debuff",
                  stat: "precisao",
                  value: 0.15,
                  bossValue: 0.15,
                  durationMs: s(20),
                  targets: "area",
                  group: "olhos-ardendo",
                },
              ],
            }),
          ],
        ),
      ),
    ],
  },
  {
    // O id antigo fica (era a Fumaça): quem já tinha a skill nos slots não perde nada.
    id: "fumaca",
    name: "Nuvem Tóxica",
    cls: "assassino",
    tier: 3,
    target: "sala inteira",
    text: "Veneno em todos os inimigos: 18% do ATQ por segundo, por 12 s. Sai em chefe ou com 2 inimigos ou mais.",
    cooldownMs: s(20),
    manaPct: 0.08,
    ai: [inimigos(2), SO_EM_CHEFE],
    effects: [
      {
        type: "dot",
        element: "fisico",
        coefPerSec: 0.18,
        durationMs: s(12),
        targets: "area",
        poison: true,
      },
    ],
    forks: [
      fork(
        opt("fumaca-densa", "Nuvem Densa", "+30% no veneno.", [
          potencia([0], 0.3),
        ]),
        opt(
          "gas-paralisante",
          "Gás Paralisante",
          "Os inimigos atacam 20% mais devagar (10% no chefe) por 8 s, e a nuvem bate na Postura do chefe.",
          [
            fixo({
              effects: [
                {
                  type: "debuff",
                  stat: "velocidade",
                  value: 0.2,
                  bossValue: 0.1,
                  durationMs: s(8),
                  targets: "area",
                  group: "gas-paralisante",
                },
              ],
            }),
            somaNaSkill({ impact: 20 }),
          ],
        ),
      ),
      fork(
        opt("cortina", "Névoa Persistente", "+6 s de duração.", [
          duracao([0], 6000),
        ]),
        opt(
          "contagio",
          "Contágio",
          "Os venenos do assassino que estão no alvo dele são copiados nos outros inimigos, com o tempo que falta.",
          [fixo({ effects: [{ type: "copiaDots", kind: "veneno" }] })],
        ),
      ),
    ],
  },
  {
    id: "emboscada",
    name: "Emboscada",
    cls: "assassino",
    tier: 3,
    target: "alvo único",
    text: "Finalizador: 230% do ATQ, e gasta todo o Combo: +20% por ponto. Crítico garantido se o alvo não mira o assassino. Bate na Postura do chefe. Espera 5 de Combo.",
    cooldownMs: s(20),
    manaPct: 0.08,
    impact: 15,
    resourceDump: { above: 0, perPoint: 0.2 },
    ai: [combo(5)],
    effects: [{ type: "dano", parts: [fis(2.3)], ambush: true }],
    forks: [
      fork(
        opt(
          "golpe-nas-costas",
          "Golpe nas Costas",
          "+40% de multiplicador de crítico.",
          [valor(0, "critMult", 0.4)],
        ),
        opt(
          "garrote",
          "Garrote",
          "No lugar do golpe: atordoa o lacaio ou elite por 3 s e bate muito forte na Postura do chefe. Não gasta o Combo e sai sempre que está pronta.",
          [
            troca(0, { type: "atordoar", durationMs: s(3) }),
            naSkill({ impact: 60, resourceDump: undefined }),
            ia(SEMPRE),
          ],
        ),
      ),
      fork(
        opt(
          "assassinato",
          "Assassinato",
          "Se a Emboscada mata o alvo, o Combo gasto volta e a recarga zera. Abaixo de 15% da vida do alvo ela sai sem esperar o Combo.",
          [
            fixo({ hooks: [{ on: "abate", reset: true, refund: true }] }),
            // Soma o caso, não troca a regra: com o Garrote ela segue saindo sempre.
            iaMais({ kind: "alvoAbaixo", pct: 0.15 }),
          ],
        ),
        opt(
          "ponto-vital",
          "Ponto Vital",
          "+50% em alvo Vulnerável, e a Emboscada bate o dobro na Postura do chefe.",
          [
            fixo({ hooks: [{ on: "bonus", when: "vulneravel", value: 0.5 }] }),
            somaNaSkill({ impact: 15 }),
          ],
        ),
      ),
    ],
  },
  {
    id: "danca-das-laminas",
    name: "Dança das Lâminas",
    cls: "assassino",
    tier: 4,
    target: "inimigos aleatórios",
    text: "8 golpes de 92% do ATQ em inimigos aleatórios, com +20% de chance de crítico. Sai em chefe ou com 3 inimigos ou mais.",
    cooldownMs: s(30),
    manaPct: 0.09,
    ai: [SO_EM_CHEFE, inimigos(3)],
    effects: [
      {
        type: "dano",
        parts: [fis(0.92)],
        hits: 8,
        critFlat: 0.2,
        targets: "aleatorios",
      },
    ],
    forks: [
      fork(
        opt("frenesi", "Frenesi", "+25% de dano.", [potencia([0], 0.25)]),
        opt("danca-focada", "Dança Focada", "Todos os golpes no alvo.", [
          ajusta(0, { targets: "alvo" }),
        ]),
      ),
      fork(
        opt(
          "laminas-sangrentas",
          "Lâminas Sangrentas",
          "A Dança cura 8% da vida máxima do assassino por inimigo atingido.",
          [fixo({ hooks: [{ on: "porInimigo", healPctMaxHp: 0.08 }] })],
        ),
        opt(
          "tempestade-de-aco",
          "Tempestade de Aço",
          "Cada crítico da Dança dá 1 de Combo.",
          [fixo({ hooks: [{ on: "critico", resource: 1 }] })],
        ),
      ),
    ],
  },
];

// Os fundamentais de dano das três trilhas valem metade dos da ficha, e as skills de base valem
// mais: com os da ficha, o assassino só alcançava o kit antigo depois de encher a trilha (D86).
const CARRASCO: TrackDef = {
  id: "carrasco",
  name: "Carrasco",
  cls: "assassino",
  text: "O golpe na hora certa: crítico, finalizador e a janela do chefe.",
  goal: "dano",
  fundamentals: [
    node("carrasco-critico", "Fio da Navalha", "+1% de chance de crítico.", [
      stat("crit", 0.01),
    ]),
    node(
      "carrasco-mult",
      "Golpe Certeiro",
      "+2% de multiplicador de crítico.",
      [stat("critMult", 0.02)],
    ),
    // A ficha dava +2% de dano no inimigo que não mira o assassino: somado ao Pelas Costas, o
    // Carrasco passava do kit antigo atrás de um tanque sem aparecer no boneco (D86).
    node(
      "carrasco-finalizador",
      "Golpe Limpo",
      "+1% no dano do Estripar e da Emboscada.",
      [
        nasSkills(["estripar"], [potencia([0, 1], 0.01)]),
        nasSkills(["emboscada"], [potencia([0], 0.01)]),
      ],
    ),
    node("carrasco-atk", "Mão Firme", "+1% de ATQ.", [stat("atk", 0.01)]),
  ],
  notables: [
    node(
      "primeiro-sangue",
      "Primeiro Sangue",
      "O primeiro golpe do assassino em cada inimigo é crítico.",
      [talento({ firstBlood: true })],
    ),
    node(
      "sangue-frio",
      "Sangue Frio",
      "O finalizador que sai com 5 de Combo ou mais tem +15% de chance de crítico.",
      [talento({ spendCrit: { min: 5, value: 0.15 } })],
    ),
    node(
      "oportunista",
      "Oportunista",
      "+20% de dano no alvo atordoado ou Vulnerável.",
      [talento({ vsHelpless: 0.2 })],
    ),
    node(
      "hora-certa",
      "Hora Certa",
      "O teto do Combo sobe para 7, e o Estripar gasta até 7. Quando a Postura do chefe quebra, o Combo enche e o Estripar e a Emboscada ficam prontos na hora.",
      [
        teto(7),
        nasSkills(["estripar"], [naSkill({ resourceSpend: { max: 7 } })]),
        talento({ breakFinish: true }),
      ],
    ),
  ],
  special: node(
    "tudo-num-golpe",
    "Tudo num Golpe",
    "O Estripar e a Emboscada causam +50%. Preço: a Lâmina Envenenada e a Sequência Letal causam −30%, e o assassino tem −15% de vida máxima.",
    [
      nasSkills(["estripar"], [potencia([0, 1], 0.5)]),
      nasSkills(["emboscada"], [potencia([0], 0.5)]),
      nasSkills(
        ["lamina-envenenada", "sequencia-letal"],
        [potencia([0, 1], -0.3)],
      ),
      stat("hp", -0.15),
    ],
  ),
  final: node(
    "sentenca-de-morte",
    "Sentença de Morte",
    "A Emboscada causa +100% em alvo abaixo de 25% da vida, e abaixo disso ela sai sem esperar o Combo.",
    [
      nasSkills(
        ["emboscada"],
        [
          fixo({
            hooks: [{ on: "bonus", when: "alvoAbaixo", pct: 0.25, value: 1 }],
          }),
          iaMais({ kind: "alvoAbaixo", pct: 0.25 }),
        ],
      ),
    ],
  ),
};

const ENVENENADOR: TrackDef = {
  id: "envenenador",
  name: "Envenenador",
  cls: "assassino",
  text: "Dano sustentado: o veneno que acumula.",
  goal: "dano",
  fundamentals: [
    node("envenenador-veneno", "Dose Dupla", "+1,5% no dano de veneno.", [
      stat("poison", 0.015),
    ]),
    node(
      "envenenador-duracao",
      "Veneno Lento",
      "+3% na duração do dano contínuo.",
      [stat("dotTime", 0.03)],
    ),
    node(
      "envenenador-velocidade",
      "Mãos Ligeiras",
      "+1% de velocidade de ataque.",
      [stat("attackSpeed", 0.01)],
    ),
    node("envenenador-atk", "Lâmina Afiada", "+1% de ATQ.", [
      stat("atk", 0.01),
    ]),
  ],
  notables: [
    node(
      "laminas-banhadas",
      "Lâminas Banhadas",
      "O golpe básico que acerta deixa um veneno fraco: 3% do ATQ por segundo, por 6 s, até 5 no mesmo alvo.",
      [
        talento({
          hitPoison: { coefPerSec: VENENO_BANHADO, seconds: 6, max: 5 },
        }),
      ],
    ),
    node(
      "dose-letal",
      "Dose Letal",
      "Os venenos do assassino causam +3% por veneno dele no alvo, contando até 5.",
      [talento({ poisonMass: { per: 0.03, max: 5 } })],
    ),
    node(
      "veneno-no-sangue",
      "Veneno no Sangue",
      "Quando um inimigo envenenado morre, metade dos venenos do assassino que estavam nele pula para outro inimigo, com a duração inteira.",
      [talento({ poisonJump: 0.5 })],
    ),
    node(
      "toxina-debilitante",
      "Toxina Debilitante",
      "O inimigo causa −1% de dano por veneno do assassino nele, contando até 5.",
      [talento({ poisonWeaken: { per: 0.01, max: 5 } })],
    ),
  ],
  special: node(
    "mestre-dos-venenos",
    "Mestre dos Venenos",
    "Os venenos causam +50%, e o teto das Lâminas Banhadas sobe para 10. Preço: os golpes diretos (o golpe básico e o golpe das skills) causam −15%.",
    [stat("poison", 0.5), talento({ hitPoisonMax: 10, directCut: 0.15 })],
  ),
  final: node(
    "praga",
    "Praga",
    "A cada 10 s, os venenos do assassino no alvo dele causam de uma vez o que dariam em 1 s, e seguem.",
    [talento({ poisonBurst: { every: 10, seconds: 1 } })],
  ),
};

const DUELISTA: TrackDef = {
  id: "duelista",
  name: "Duelista",
  cls: "assassino",
  text: "Esquiva e sustento: quem caça sozinho.",
  goal: "dano",
  fundamentals: [
    node("duelista-esquiva", "Reflexo", "+2% de esquiva.", [
      stat("dodge", 0.02),
    ]),
    node("duelista-fuga", "Pé Leve", "+3% de Fuga.", [stat("flee", 0.03)]),
    node("duelista-roubo", "Sede de Sangue", "+0,6% de roubo de vida.", [
      stat("lifesteal", 0.006),
    ]),
    node("duelista-vida", "Couro Curtido", "+3% de vida.", [stat("hp", 0.03)]),
  ],
  notables: [
    node("riposte", "Riposte", "Cada esquiva dá 1 de Combo.", [
      ganho("esquiva", { add: 1 }),
    ]),
    node(
      "danca-das-sombras",
      "Dança das Sombras",
      "A Esquiva Sombria tem duas cargas.",
      [nasSkills(["esquiva-sombria"], [naSkill({ charges: 2 })])],
    ),
    node(
      "sangue-por-sangue",
      "Sangue por Sangue",
      "Cada esquiva cura 2% da vida máxima.",
      [talento({ dodgeHeal: 0.02 })],
    ),
    node(
      "distracao",
      "Distração",
      "Uma vez por luta, quando um tanque cai, os inimigos que o miravam viram para o assassino por 6 s, e ele ganha +30% de esquiva nesse tempo.",
      [talento({ standIn: { seconds: 6, dodge: 0.3 } })],
    ),
  ],
  special: node(
    "sozinho-no-escuro",
    "Sozinho no Escuro",
    "+15% de dano no inimigo que mira o assassino e +10% de esquiva. Preço: o Pelas Costas vira ao contrário, −15% de dano no inimigo que não o mira.",
    [talento({ vsAware: 0.15 }), stat("unaware", -0.25), stat("dodge", 0.1)],
  ),
  final: node(
    "mil-cortes",
    "Mil Cortes",
    "Cada esquiva tira 1 s da recarga da Dança das Lâminas, e a Dança cura 20% da vida máxima por inimigo atingido.",
    [
      talento({
        dodgeCooldown: { skill: "danca-das-laminas", seconds: 1 },
      }),
      nasSkills(
        ["danca-das-laminas"],
        [fixo({ hooks: [{ on: "porInimigo", healPctMaxHp: 0.2 }] })],
      ),
    ],
  ),
};

/**
 * As builds recomendadas, sem ponto morto para os slots de cada uma (`inert.test.ts`). Os índices
 * são os da ordem dos nós na trilha. A empunhadura escolhe: de duas mãos (o katar), quem leva a
 * Esquiva Sombria nos slots recebe o Duelista e quem não leva, o Carrasco; escudo recebe o Duelista;
 * uma mão sem escudo (a adaga, com ou sem punhal) fica com o Envenenador, a primeira (D86, D118). A
 * ordem da lista é a da escolha: o Duelista vem antes do Carrasco.
 */
const PLANS: ClassKit["plans"] = [
  {
    id: "envenenador",
    name: "Envenenador",
    text: "Dano sustentado para luta longa: os venenos acumulam no alvo, e com a adaga o golpe básico os renova. Leva a Guarda do grupo. O golpe direto vale 15% a menos: demora a matar o invocado que acabou de nascer.",
    // Sem `family`: medida no katar da referência, montada em FOR (a adaga escala com DES).
    slots: ["lamina-envenenada", "estripar", "fumaca", "cortina-de-fumaca"],
    forks: {
      "lamina-envenenada": ["a", "a"],
      "esquiva-sombria": ["b", "a"],
      estripar: ["b", "b"],
      "sequencia-letal": ["b", "b"],
      "cortina-de-fumaca": ["a", "b"],
      fumaca: ["a", "b"],
      emboscada: ["a", "a"],
      "danca-das-laminas": ["a", "b"],
    },
    tracks: [
      {
        track: "envenenador",
        f: [3, 2, 0, 1],
        n: [0, 1, 2, 3],
        special: true,
        // Quem leva a Emboscada bate direto: o Mestre dos Venenos tiraria mais do que dá.
        specialUnlessSlot: "emboscada",
        final: true,
      },
      // A segunda trilha é a defesa: o crítico do Carrasco subia o número só no fim da jornada (D86).
      { track: "duelista", f: [3, 2, 0, 1], n: [] },
      // O Golpe Limpo serve ao Estripar; sem o Oportunista, que esta build não atordoa nem quebra a
      // Postura. Quem fica sem o Mestre dos Venenos (leva a Emboscada) põe os 10 pontos aqui.
      { track: "carrasco", f: [2, 0, 1], n: [0] },
    ],
  },
  {
    id: "duelista-solo",
    name: "Duelista solo",
    text: "Caça sozinho: esquiva, devolve o golpe e se cura esquivando. Segura um chefe menor. Atrás de um tanque rende menos que os outros dois: o dano dele é maior no inimigo que o mira. De escudo caça mais devagar, com um pouco mais de folga.",
    // D118: de duas mãos, no katar da referência (sem `family`). De espada e escudo a mesma build
    // caçava de 15% a 28% mais devagar e quase não ficava mais segura. É de quem leva a Esquiva
    // Sombria, que o Carrasco não leva; quem veste escudo segue recebendo esta.
    wield: "duasMaos",
    forSlots: ["esquiva-sombria"],
    alsoWield: "escudo",
    slots: [
      "esquiva-sombria",
      "lamina-envenenada",
      "estripar",
      "danca-das-laminas",
    ],
    forks: {
      "lamina-envenenada": ["b", "b"],
      "esquiva-sombria": ["a", "b"],
      estripar: ["b", "b"],
      "sequencia-letal": ["a", "a"],
      "cortina-de-fumaca": ["b", "a"],
      fumaca: ["a", "a"],
      emboscada: ["a", "a"],
      "danca-das-laminas": ["b", "a"],
    },
    tracks: [
      {
        track: "duelista",
        f: [0, 1, 2, 3],
        n: [0, 1, 2, 3],
        special: true,
        final: true,
      },
      // Os venenos do golpe básico e da Lâmina, que pulam para o próximo inimigo quando um cai.
      { track: "envenenador", f: [0, 3], n: [0, 1, 2] },
      // O Golpe Limpo, pelo sangramento do Estripar.
      { track: "carrasco", f: [2], n: [] },
    ],
  },
  {
    id: "carrasco",
    name: "Carrasco",
    text: "O golpe na hora certa: junta até 7 de Combo e descarrega no Estripar e na Emboscada. Quando a Postura do chefe quebra, o Combo enche e os dois ficam prontos na hora. Não leva a Guarda do grupo nem a Esquiva.",
    wield: "duasMaos",
    family: "katar",
    slots: ["lamina-envenenada", "sequencia-letal", "emboscada", "estripar"],
    forks: {
      "lamina-envenenada": ["a", "b"],
      "esquiva-sombria": ["b", "b"],
      estripar: ["a", "a"],
      "sequencia-letal": ["a", "a"],
      "cortina-de-fumaca": ["a", "a"],
      fumaca: ["a", "a"],
      emboscada: ["a", "b"],
      "danca-das-laminas": ["a", "b"],
    },
    tracks: [
      // Sem o Tudo num Golpe: medido, ele dá pouco e custa a vida e as geradoras (D86).
      { track: "carrasco", f: [3, 0, 1, 2], n: [0, 1, 2, 3], final: true },
      // O veneno da Lâmina e o do golpe básico, e a Dose Letal em cima dos dois.
      { track: "envenenador", f: [0, 1], n: [0, 1] },
      { track: "duelista", f: [3, 2, 0, 1], n: [] },
    ],
  },
];

export const ASSASSINO_KIT: ClassKit = {
  cls: "assassino",
  resource: {
    id: "combo",
    name: "Combo",
    text: "0 a 5: +1 por Lâmina Envenenada, +2 por Sequência Letal e +1 por crítico do golpe básico. Os finalizadores gastam: o Estripar vale por ponto e a Emboscada gasta tudo. Não se perde entre as salas.",
    max: 5,
    start: 0,
    carryPct: 1,
    gain: [{ on: "critico", value: 1 }],
  },
  passives: [
    {
      id: "laminas-gemeas",
      name: "Lâminas Gêmeas",
      text: "+20% no dano de veneno.",
    },
    {
      id: "pelas-costas",
      name: "Pelas Costas",
      text: "+10% de dano no inimigo que não mira o assassino.",
    },
  ],
  // Pelas Costas: a passiva que a build antiga não tinha.
  innate: [stat("unaware", 0.1)],
  skills: SKILLS,
  tracks: [CARRASCO, ENVENENADOR, DUELISTA],
  plans: PLANS,
  solo: "duelista-solo",
};
