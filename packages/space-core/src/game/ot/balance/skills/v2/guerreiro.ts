import {
  CHEFE_PREPARANDO,
  PERDI_AGGRO,
  SEMPRE,
  SENDO_ALVO,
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
  SEM_ESCUDO,
  ajustaGancho,
  alcance,
  corte,
  escala,
  estado,
  fork,
  ganho,
  ganhoGeral,
  junto,
  naSkill,
  nasSkills,
  node,
  opt,
  recargaDaDuracao,
  remove,
  semProprio,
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
 * Guerreiro, a muralha de guerra (ficha 08a): aguenta na frente e fica mais perigoso quanto mais
 * apanha. Os números são os da ficha, a calibrar no motor. O impacto na Postura é provisório até a
 * Fase 4 dar o tamanho das barras.
 */

const GRITOS = ["grito-de-guerra"];
const GRITOS_E_ESTANDARTE = ["grito-de-guerra", "estandarte-de-guerra"];

const SKILLS: SkillContentV2[] = [
  {
    id: "golpe-provocador",
    name: "Golpe Provocador",
    cls: "guerreiro",
    tier: 1,
    target: "alvo único",
    text: "150% ATQ; provoca o alvo por 4 s; +15 de Fúria.",
    cooldownMs: s(8),
    manaPct: 0.04,
    threatMult: 1.6,
    resourceGain: 15,
    ai: [SEMPRE],
    effects: [
      { type: "dano", parts: [fis(1.5)] },
      { type: "provocar", durationMs: s(4), scope: "alvo" },
    ],
    forks: [
      fork(
        opt(
          "desafio",
          "Desafio",
          "Por 10 s, 20% da ameaça que o guerreiro gera no alvo vale também nos outros monstros.",
          [
            fixo({
              effects: [
                {
                  type: "buff",
                  target: "proprio",
                  stat: "ameacaArea",
                  value: 0.2,
                  durationMs: s(10),
                },
              ],
            }),
          ],
        ),
        opt(
          "quebra-guarda",
          "Quebra-Guarda",
          "Por 6 s, os golpes do guerreiro ignoram 15% da DEF do alvo.",
          [
            fixo({
              effects: [
                {
                  type: "buff",
                  target: "proprio",
                  stat: "penetracao",
                  value: 0.15,
                  durationMs: s(6),
                },
              ],
            }),
          ],
        ),
      ),
      fork(
        opt(
          "revide",
          "Revide",
          "Ao bloquear, 20% de chance de zerar a recarga.",
          [
            fixo({
              hooks: [{ on: "bloqueio", chance: 0.2, resetCooldown: true }],
            }),
          ],
        ),
        opt(
          "golpe-brutal",
          "Golpe Brutal",
          "+40% de dano; deixa de provocar.",
          [potencia([0], 0.4), remove(1)],
        ),
      ),
    ],
  },
  {
    id: "grito-de-guerra",
    name: "Grito de Guerra",
    cls: "guerreiro",
    tier: 1,
    target: "sala inteira",
    text: "Provoca a sala por 3 s; −10% de dano recebido por 6 s.",
    cooldownMs: s(15),
    manaPct: 0.06,
    ai: [inimigos(2), PERDI_AGGRO],
    effects: [
      { type: "provocar", durationMs: s(3), scope: "sala" },
      {
        type: "buff",
        target: "proprio",
        stat: "reducao",
        value: 0.1,
        durationMs: s(6),
      },
    ],
    forks: [
      fork(
        opt(
          "intimidar",
          "Intimidar",
          "Os provocados causam −10% de dano por 6 s.",
          [
            fixo({
              effects: [
                {
                  type: "debuff",
                  stat: "danoCausado",
                  value: 0.1,
                  bossValue: 0.1,
                  durationMs: s(6),
                  targets: "area",
                  group: "intimidar",
                },
              ],
            }),
          ],
        ),
        opt(
          "brado-de-furia",
          "Brado de Fúria",
          "Sem a redução de dano; +30 de Fúria.",
          [remove(1), somaNaSkill({ resourceGain: 30 })],
        ),
      ),
      fork(
        opt("eco", "Eco", "+3 s na provocação e na redução de dano.", [
          duracao([0, 1], s(3)),
        ]),
        opt(
          "grito-atordoante",
          "Grito Atordoante",
          "Lacaios e elites ficam atordoados por 1,5 s; o grito bate na Postura do chefe.",
          [
            fixo({
              effects: [
                { type: "atordoar", durationMs: 1500, targets: "area" },
              ],
            }),
            somaNaSkill({ impact: 15 }),
          ],
        ),
      ),
    ],
  },
  {
    id: "golpe-esmagador",
    name: "Golpe Esmagador",
    cls: "guerreiro",
    tier: 1,
    target: "alvo único",
    text: "Gasta 40 de Fúria; 220% ATQ; impacto alto na Postura.",
    cooldownMs: s(6),
    manaPct: 0.02,
    resourceCost: 40,
    impact: 30,
    ai: [SEMPRE],
    effects: [{ type: "dano", parts: [fis(2.2)] }],
    forks: [
      fork(
        opt("tremor", "Tremor", "70% do golpe nos outros inimigos.", [
          fixo({
            effects: [
              { type: "dano", parts: [fis(2.2 * 0.7)], targets: "outros" },
            ],
          }),
        ]),
        opt(
          "sangria",
          "Sangria",
          "Deixa o alvo Sangrando: 30% ATQ por segundo por 6 s.",
          [
            fixo({
              effects: [
                {
                  type: "dot",
                  element: "fisico",
                  coefPerSec: 0.3,
                  durationMs: s(6),
                  kind: "sangramento",
                },
              ],
            }),
          ],
        ),
      ),
      fork(
        opt(
          "executar",
          "Executar",
          "+60% de dano em alvo abaixo de 30% da vida.",
          [
            fixo({
              hooks: [
                { on: "bonus", when: "alvoAbaixo", pct: 0.3, value: 0.6 },
              ],
            }),
          ],
        ),
        opt(
          "golpe-continuo",
          "Golpe Contínuo",
          "Gasta toda a Fúria: +1% de dano por ponto acima de 40.",
          [naSkill({ resourceDump: { above: 40, perPoint: 0.01 } })],
        ),
      ),
    ],
  },
  {
    id: "muralha-de-ferro",
    name: "Muralha de Ferro",
    cls: "guerreiro",
    tier: 2,
    target: "próprio",
    text: "−30% de dano recebido por 8 s.",
    cooldownMs: s(30),
    manaPct: 0.08,
    ai: [SENDO_ALVO, CHEFE_PREPARANDO],
    effects: [
      {
        type: "buff",
        target: "proprio",
        stat: "reducao",
        value: 0.3,
        durationMs: s(8),
      },
    ],
    forks: [
      fork(
        opt(
          "espinhos-de-aco",
          "Espinhos de Aço",
          "Enquanto dura, reflete 15% do dano recebido.",
          [fixo({ hooks: [{ on: "reflete", pct: 0.15 }] })],
        ),
        opt(
          "muralha-viva",
          "Muralha Viva",
          "A redução cai para 15%, mas vale para o grupo todo.",
          [
            troca(0, {
              type: "buff",
              target: "grupo",
              stat: "reducao",
              value: 0.15,
              durationMs: s(8),
            }),
          ],
        ),
      ),
      fork(
        opt("inabalavel", "Inabalável", "+3 s de duração.", [
          duracao([0], s(3)),
        ]),
        opt(
          "ultima-linha",
          "Última Linha",
          "Liga sozinha quando a vida cai abaixo de 30% (recarga própria de 60 s).",
          [naSkill({ autoCast: { hpBelow: 0.3, cooldownMs: s(60) } })],
        ),
      ),
    ],
  },
  {
    id: "estandarte-de-guerra",
    name: "Estandarte de Guerra",
    cls: "guerreiro",
    tier: 2,
    target: "grupo",
    text: "Ímpeto: o grupo causa +8% de dano por 20 s.",
    cooldownMs: s(24),
    manaPct: 0.075,
    signature: "impeto",
    ai: [SEMPRE],
    effects: [
      {
        type: "buff",
        target: "grupo",
        stat: "dano",
        value: 0.08,
        durationMs: s(20),
        group: SIGNATURE_GROUP.impeto,
      },
    ],
    forks: [
      fork(
        opt(
          "hasteado",
          "Hasteado",
          "6% no lugar de 8%, mas vale enquanto o guerreiro viver.",
          [
            troca(0, {
              type: "buff",
              target: "grupo",
              stat: "dano",
              value: 0.06,
              durationMs: 0,
              aura: true,
              group: SIGNATURE_GROUP.impeto,
            }),
          ],
        ),
        opt("toque-de-carga", "Toque de Carga", "12% por 8 s.", [
          troca(0, {
            type: "buff",
            target: "grupo",
            stat: "dano",
            value: 0.12,
            durationMs: s(8),
            group: SIGNATURE_GROUP.impeto,
          }),
        ]),
      ),
      fork(
        opt(
          "bandeira-de-sangue",
          "Bandeira de Sangue",
          "Enquanto o estandarte vale, os aliados ganham 3% de roubo de vida.",
          [
            junto(0, {
              type: "buff",
              target: "grupo",
              stat: "rouboVida",
              value: 0.03,
              durationMs: 0,
              excludeCaster: true,
            }),
          ],
        ),
        opt(
          "bandeira-de-ferro",
          "Bandeira de Ferro",
          "Enquanto o estandarte vale, os aliados sofrem −4% de dano (soma com a Guarda).",
          [
            junto(0, {
              type: "buff",
              target: "grupo",
              stat: "reducao",
              value: 0.04,
              durationMs: 0,
              excludeCaster: true,
            }),
          ],
        ),
      ),
    ],
  },
  {
    id: "redemoinho",
    name: "Redemoinho",
    cls: "guerreiro",
    tier: 3,
    target: "sala inteira",
    text: "Gasta 20 de Fúria; 105% ATQ em todos os inimigos.",
    cooldownMs: s(10),
    manaPct: 0.06,
    threatMult: 1.6,
    resourceCost: 20,
    ai: [inimigos(3)],
    effects: [{ type: "dano", parts: [fis(1.05)], targets: "area" }],
    forks: [
      fork(
        opt(
          "laminas-giratorias",
          "Lâminas Giratórias",
          "+40% de dano contra 3 ou mais inimigos.",
          [
            fixo({
              hooks: [{ on: "bonus", when: "3+inimigos", value: 0.4 }],
            }),
          ],
        ),
        opt(
          "ciclone",
          "Ciclone",
          "3 giros de 60% ATQ no lugar de um de 105%.",
          [
            troca(0, {
              type: "dano",
              parts: [fis(0.6)],
              hits: 3,
              targets: "area",
            }),
          ],
        ),
      ),
      fork(
        opt(
          "folego",
          "Fôlego",
          "Cura 2% da vida máxima por inimigo atingido.",
          [fixo({ hooks: [{ on: "porInimigo", healPctMaxHp: 0.02 }] })],
        ),
        opt(
          "vendaval-de-aco",
          "Vendaval de Aço",
          "+8 de Fúria por inimigo atingido.",
          [
            fixo({
              hooks: [{ on: "porInimigo", healPctMaxHp: 0, resource: 8 }],
            }),
          ],
        ),
      ),
    ],
  },
  {
    id: "contra-golpe",
    name: "Contra-Golpe",
    cls: "guerreiro",
    tier: 3,
    target: "próprio",
    text: "Por 6 s, cada bloqueio devolve um golpe de 120% ATQ em quem bateu.",
    cooldownMs: s(20),
    manaPct: 0.05,
    ai: [SENDO_ALVO],
    // O buff de valor zero é a janela: é ele que marca os 6 s em que o gancho vale.
    effects: [
      {
        type: "buff",
        target: "proprio",
        stat: "bloqueio",
        value: 0,
        durationMs: s(6),
      },
    ],
    hooks: [{ on: "contraGolpe", coef: 1.2 }],
    forks: [
      fork(
        opt(
          "escudada",
          "Escudada",
          "O contra-golpe atordoa lacaio e elite por 1 s e bate na Postura do chefe.",
          [ajustaGancho(0, { stunMs: 1000, impact: 8 })],
        ),
        opt(
          "aparar",
          "Aparar",
          "Com arma de duas mãos, +25% de bloqueio enquanto o efeito dura.",
          [
            junto(0, {
              type: "buff",
              target: "proprio",
              stat: "bloqueio",
              value: 0.25,
              durationMs: 0,
              requires: "duasMaos",
              group: "aparar",
            }),
          ],
        ),
      ),
      fork(
        opt("represalia", "Represália", "+10 de Fúria por contra-golpe.", [
          ajustaGancho(0, { resource: 10 }),
        ]),
        opt(
          "muralha-de-lancas",
          "Muralha de Lanças",
          "O contra-golpe acerta todos os inimigos que estão batendo no guerreiro.",
          [ajustaGancho(0, { all: true })],
        ),
      ),
    ],
  },
  {
    id: "ultima-resistencia",
    name: "Última Resistência",
    cls: "guerreiro",
    tier: 4,
    target: "próprio",
    text: "Cura 8,5% da vida máxima; +20% de vida máxima por 3,5 s.",
    cooldownMs: s(30),
    manaPct: 0.035,
    ai: [meuHp(0.35)],
    effects: [
      { type: "cura", target: "proprio", pctMaxHp: 0.085 },
      {
        type: "buff",
        target: "proprio",
        stat: "hpMaxPct",
        value: 0.2,
        durationMs: 3500,
      },
    ],
    forks: [
      fork(
        opt(
          "recusa-da-morte",
          "Recusa da Morte",
          "Uma vez por luta, o golpe fatal deixa o guerreiro com 1 de vida e dispara a skill.",
          [fixo({ hooks: [{ on: "recusaMorte" }] })],
        ),
        opt(
          "furia-final",
          "Fúria Final",
          "Fúria cheia enquanto o efeito dura: nada a gasta.",
          [junto(1, { type: "recurso", value: 100, durationMs: 0 })],
        ),
      ),
      fork(
        opt(
          "segundo-folego",
          "Segundo Fôlego",
          "+6,5% de cura e +3 s de duração.",
          [valor(0, "pctMaxHp", 0.065), duracao([1], s(3))],
        ),
        opt(
          "tudo-ou-nada",
          "Tudo ou Nada",
          "Sem a cura; +30% de dano por 6 s.",
          [
            remove(0),
            fixo({
              effects: [
                {
                  type: "buff",
                  target: "proprio",
                  stat: "dano",
                  value: 0.3,
                  durationMs: s(6),
                },
              ],
            }),
          ],
        ),
      ),
    ],
  },
];

const BASTIAO: TrackDef = {
  id: "bastiao",
  name: "Bastião",
  cls: "guerreiro",
  text: "Tanque de chefe, de escudo.",
  goal: "aguentar",
  fundamentals: [
    node("bastiao-bloqueio", "Guarda", "+2% de bloqueio (pede escudo).", [
      stat("block", 0.02),
    ]),
    node("bastiao-vida", "Vigor", "+3% de vida.", [stat("hp", 0.03)]),
    node("bastiao-ameaca", "Presença", "+4% de ameaça.", [
      stat("threat", 0.04),
    ]),
    node("bastiao-defesa", "Couraça", "+2% de DEF.", [stat("def", 0.02)]),
  ],
  notables: [
    node(
      "guarda-alta",
      "Guarda Alta",
      "O bloqueio corta 75% do golpe (era 60%).",
      [talento({ blockReduce: 0.75 })],
    ),
    node("escudo-e-furia", "Escudo e Fúria", "Cada bloqueio dá 8 de Fúria.", [
      ganho("bloqueio", { add: 8 }),
    ]),
    node(
      "pilar",
      "Pilar",
      "Com a Muralha de Ferro em recarga, o Golpe Pesado ainda entra com −15%.",
      [talento({ heavyCut: { skill: "muralha-de-ferro", pct: 0.15 } })],
    ),
    node(
      "vanguarda",
      "Vanguarda",
      "Quem bate no alvo provocado pelo guerreiro gera 15% menos ameaça.",
      [talento({ tauntShield: 0.15 })],
    ),
  ],
  special: node(
    "fortaleza",
    "Fortaleza",
    "O bloqueio passa a valer contra magia. Preço: −20% de dano causado.",
    [talento({ blockMagic: true }), stat("damage", -0.2)],
  ),
  final: node(
    "muralha-de-guerra",
    "Muralha de Guerra",
    "Uma vez por luta, o Golpe Pesado que mataria o guerreiro é bloqueado inteiro e o grupo recebe −30% de dano por 4 s.",
    [talento({ lastWall: { value: 0.3, seconds: 4 } })],
  ),
};

const BERSERKER: TrackDef = {
  id: "berserker",
  name: "Berserker",
  cls: "guerreiro",
  text: "Duas mãos, autossuficiente.",
  goal: "dano",
  fundamentals: [
    node(
      "berserker-duas-maos",
      "Peso do Aço",
      "+2% de dano com arma de duas mãos.",
      [stat("damage2h", 0.02)],
    ),
    node("berserker-roubo", "Sangue Quente", "+0,6% de roubo de vida.", [
      stat("lifesteal", 0.006),
    ]),
    node("berserker-furia", "Ira", "+5% de Fúria ganha.", [ganhoGeral(0.05)]),
    node("berserker-velocidade", "Ímpeto", "+2% de velocidade de ataque.", [
      stat("attackSpeed", 0.02),
    ]),
  ],
  notables: [
    node(
      "sede-insaciavel",
      "Sede Insaciável",
      "Enfurecido, a Sede de Batalha vai de 6% para 10%.",
      [estado("sede-insaciavel", 50, "rouboVida", 0.04)],
    ),
    node(
      "dor-e-combustivel",
      "Dor é Combustível",
      "A Fúria ganha ao apanhar dobra.",
      [ganho("sofrido", { mult: 2 })],
    ),
    node(
      "golpes-largos",
      "Golpes Largos",
      "O golpe básico de duas mãos acerta um segundo inimigo com 40% do dano.",
      [alcance(0.4)],
    ),
    node(
      "cheiro-de-sangue",
      "Cheiro de Sangue",
      "+15% de dano em alvo Sangrando ou Vulnerável.",
      [talento({ vsBleedOrVulnerable: 0.15 })],
    ),
  ],
  special: node(
    "sem-escudo-sem-medo",
    "Sem Escudo, Sem Medo",
    "+1% de dano a cada 2% de vida que falta (teto +40%). Preço: o escudo não conta e a cura de aliados entra com −30%.",
    [
      talento({ missingHp: { perPct: 0.005, cap: 0.4 }, allyHealCut: 0.3 }),
      SEM_ESCUDO,
    ],
  ),
  final: node(
    "furia-imortal",
    "Fúria Imortal",
    "Com a Fúria cheia, Frenesi de 8 s: as skills não gastam Fúria e a vida não desce de 1. Depois, a Fúria zera e os 10 golpes seguintes não geram nada.",
    [talento({ frenzy: { seconds: 8, lockHits: 10 } })],
  ),
};

const SENHOR_DA_GUERRA: TrackDef = {
  id: "senhor-da-guerra",
  name: "Senhor da Guerra",
  cls: "guerreiro",
  text: "Segundo tanque, comando.",
  goal: "aguentar",
  fundamentals: [
    node(
      "senhor-duracao",
      "Voz Firme",
      "+4% de duração do Grito de Guerra e do Estandarte.",
      [nasSkills(GRITOS_E_ESTANDARTE, [escala("todos", "durationMs", 0.04)])],
    ),
    node("senhor-recarga", "Fôlego de Comando", "−1,5% de recarga do Grito.", [
      nasSkills(GRITOS, [corte(0.015)]),
    ]),
    node("senhor-vida", "Veterano", "+2% de vida.", [stat("hp", 0.02)]),
    node("senhor-impacto", "Peso", "+3% de impacto na Postura.", [
      stat("impact", 0.03),
    ]),
  ],
  notables: [
    node(
      "voz-de-comando",
      "Voz de Comando",
      "O Grito de Guerra devolve 4% de mana aos aliados (1% por segundo por 4 s).",
      [
        nasSkills(GRITOS, [
          fixo({
            effects: [
              {
                type: "buff",
                target: "grupo",
                stat: "regenManaPct",
                value: 0.01,
                durationMs: s(4),
                excludeCaster: true,
              },
            ],
          }),
        ]),
      ],
    ),
    node("quebra-linhas", "Quebra-Linhas", "+40% de impacto na Postura.", [
      stat("impact", 0.4),
    ]),
    node(
      "porta-estandarte",
      "Porta-Estandarte",
      "A recarga do Estandarte passa a ser igual à duração.",
      [nasSkills(["estandarte-de-guerra"], [recargaDaDuracao(0)])],
    ),
    node(
      "ataque-coordenado",
      "Ataque Coordenado",
      "Chefe Vulnerável dá ao grupo +6% de crítico enquanto a janela dura.",
      [talento({ breakCrit: 0.06 })],
    ),
  ],
  special: node(
    "general",
    "General",
    "O Grito e o Estandarte valem 50% a mais nos aliados. Preço: não valem no próprio guerreiro.",
    [nasSkills(GRITOS_E_ESTANDARTE, [semProprio(0.5)])],
  ),
  final: node(
    "carga",
    "Carga!",
    "Ao quebrar a Postura, cada aliado zera a recarga da skill do primeiro slot.",
    [talento({ breakReset: true })],
  ),
};

/**
 * As builds recomendadas (ficha 08a, "Builds de exemplo"): 149 pontos no job 150, sem ponto morto
 * para os slots e a empunhadura de cada uma. Os índices são os da ordem dos nós na trilha.
 */
const PLANS: ClassKit["plans"] = [
  {
    id: "bastiao-de-masmorra",
    name: "Bastião de Masmorra",
    text: "Segura o chefe e protege o grupo. O menor dano do grupo.",
    wield: "escudo",
    family: "espada",
    slots: [
      "golpe-provocador",
      "muralha-de-ferro",
      "contra-golpe",
      "estandarte-de-guerra",
    ],
    forks: {
      "golpe-provocador": ["a", "a"],
      "grito-de-guerra": ["a", "a"],
      "golpe-esmagador": ["a", "a"],
      "muralha-de-ferro": ["b", "a"],
      "estandarte-de-guerra": ["a", "b"],
      redemoinho: ["a", "a"],
      // Sem skill que gaste Fúria, a barra vive cheia: a Represália (+Fúria) não daria nada.
      "contra-golpe": ["a", "b"],
      "ultima-resistencia": ["a", "a"],
    },
    tracks: [
      // Vida e DEF antes do bloqueio e da ameaça.
      {
        track: "bastiao",
        f: [1, 3, 0, 2],
        n: [0, 1, 2, 3],
        special: true,
        final: true,
      },
      { track: "senhor-da-guerra", f: [2], n: [] },
      // A Fúria de quem apanha: roubo de vida, velocidade e Fúria (o nó de duas mãos fica de fora).
      { track: "berserker", f: [1, 3, 2], n: [0, 1] },
    ],
  },
  {
    id: "berserker-solo",
    name: "Berserker solo",
    text: "Caça sozinho no nível. Sem escudo e com 30% a menos de cura: não segura chefe de Masmorra.",
    wield: "duasMaos",
    family: "machado",
    slots: [
      "golpe-provocador",
      "golpe-esmagador",
      "redemoinho",
      "ultima-resistencia",
    ],
    forks: {
      "golpe-provocador": ["b", "b"],
      "grito-de-guerra": ["b", "b"],
      "golpe-esmagador": ["b", "a"],
      "muralha-de-ferro": ["a", "b"],
      "estandarte-de-guerra": ["b", "a"],
      redemoinho: ["a", "b"],
      "contra-golpe": ["b", "a"],
      "ultima-resistencia": ["a", "b"],
    },
    tracks: [
      {
        track: "berserker",
        f: [0, 1, 2, 3],
        n: [0, 1, 2, 3],
        special: true,
        final: true,
      },
      // Vida, impacto e o Quebra-Linhas: o Golpe Esmagador abrindo a Postura do chefe.
      { track: "senhor-da-guerra", f: [2, 3], n: [1] },
      // Sem escudo, da trilha do Bastião só vida, DEF e ameaça servem.
      { track: "bastiao", f: [1, 3, 2], n: [] },
    ],
  },
  {
    id: "quebrador",
    name: "Quebrador",
    text: "Segundo tanque que abre a janela de dano. Não aguenta o Golpe Pesado sozinho.",
    wield: "duasMaos",
    family: "martelo",
    slots: [
      "grito-de-guerra",
      "golpe-esmagador",
      "estandarte-de-guerra",
      "muralha-de-ferro",
    ],
    forks: {
      "golpe-provocador": ["b", "b"],
      "grito-de-guerra": ["a", "b"],
      "golpe-esmagador": ["a", "b"],
      "muralha-de-ferro": ["a", "b"],
      "estandarte-de-guerra": ["b", "a"],
      redemoinho: ["b", "b"],
      "contra-golpe": ["b", "a"],
      "ultima-resistencia": ["a", "a"],
    },
    tracks: [
      {
        track: "senhor-da-guerra",
        f: [0, 1, 2, 3],
        n: [0, 1, 2, 3],
        special: true,
        final: true,
      },
      { track: "berserker", f: [0, 1, 2, 3], n: [0, 1] },
    ],
  },
];

export const GUERREIRO_KIT: ClassKit = {
  cls: "guerreiro",
  resource: {
    id: "furia",
    name: "Fúria",
    text: "0 a 100: +6 por golpe básico que acerta e +1 a cada 1% da vida perdida. Metade passa para a sala seguinte.",
    max: 100,
    start: 0,
    carryPct: 0.5,
    gain: [
      { on: "golpe", value: 6 },
      { on: "sofrido", value: 1 },
    ],
    states: [{ id: "enfurecido", min: 50, stat: "dano", value: 0.1 }],
  },
  passives: [
    {
      id: "sede-de-batalha",
      name: "Sede de Batalha",
      text: "6% do dano causado volta como vida.",
    },
    {
      id: "enfurecido",
      name: "Enfurecido",
      text: "Com 50 ou mais de Fúria: +10% de dano.",
    },
  ],
  skills: SKILLS,
  tracks: [BASTIAO, BERSERKER, SENHOR_DA_GUERRA],
  plans: PLANS,
};
