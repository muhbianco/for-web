import type { Condition, Effect } from "../../combat/types.ts";
import {
  PRECISA_CURA,
  SEMPRE,
  SENDO_ALVO,
  duracao,
  fis,
  fixo,
  potencia,
  s,
  sag,
  valor,
} from "../dsl.ts";
import {
  contraFamilia,
  corte,
  escala,
  escalaGancho,
  fork,
  ganho,
  ia,
  junto,
  naSkill,
  nasSkills,
  node,
  opt,
  remove,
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
 * Paladino, o guardião sagrado (ficha 08a): não diminui o próprio dano, recebe o dos outros. Os
 * números são os da ficha, a calibrar no motor; os desvios dela estão no D81 (`99-lacunas.md`).
 */

/** Quanto quem pôs o Julgado cura da própria vida ao bater no alvo (uma vez por segundo). */
const JULGADO_CURA = 0.005;
const JULGADO_MS = s(8);

/** Julgado (GDD §6): o estado que as skills e os nós do paladino leem. */
const julgado = (durationMs: number, area = false): Effect => ({
  type: "estado",
  state: "julgado",
  durationMs,
  healPct: JULGADO_CURA,
  ...(area ? { targets: "area" as const } : {}),
});

const fe = (min: number): Condition => ({ kind: "recurso", min });

const CURAS = ["imposicao-de-maos", "consagracao"];

const SKILLS: SkillContentV2[] = [
  {
    id: "golpe-sagrado",
    name: "Golpe Sagrado",
    cls: "paladino",
    tier: 1,
    target: "alvo único",
    text: "92% físico + 92% sagrado; provoca o alvo por 4 s.",
    cooldownMs: s(8),
    manaPct: 0.04,
    threatMult: 2.4,
    ai: [SEMPRE],
    effects: [
      { type: "dano", parts: [fis(0.92), sag(0.92)] },
      { type: "provocar", durationMs: s(4), scope: "alvo" },
    ],
    forks: [
      fork(
        opt(
          "martelo-da-justica",
          "Martelo da Justiça",
          "Depois de bloquear, o próximo Golpe Sagrado causa +40%.",
          [
            fixo({
              hooks: [{ on: "bonus", when: "aposBloqueio", value: 0.4 }],
            }),
          ],
        ),
        opt(
          "luz-purificadora",
          "Luz Purificadora",
          "10% do dano cura o aliado com menos vida.",
          [fixo({ hooks: [{ on: "danoCura", pct: 0.1, target: "menorHp" }] })],
        ),
      ),
      fork(
        opt("sentenca", "Sentença", "Deixa o alvo Julgado por 8 s.", [
          fixo({ effects: [julgado(JULGADO_MS)] }),
        ]),
        opt(
          "golpe-de-escudo",
          "Golpe de Escudo",
          "Soma a DEF do escudo ao ataque do golpe; bate na Postura do chefe.",
          [valor(0, "shieldAtk", 1), somaNaSkill({ impact: 15 })],
        ),
      ),
    ],
  },
  {
    id: "escudo-da-fe",
    name: "Escudo da Fé",
    cls: "paladino",
    tier: 1,
    target: "próprio",
    text: "Escudo de 20% da vida máxima por 10 s.",
    cooldownMs: s(20),
    manaPct: 0.08,
    ai: [SENDO_ALVO],
    effects: [
      { type: "escudo", target: "proprio", pctMaxHp: 0.2, durationMs: s(10) },
    ],
    forks: [
      fork(
        opt(
          "egide-compartilhada",
          "Égide Compartilhada",
          "25% do escudo vai também ao aliado com menos vida.",
          [fixo({ hooks: [{ on: "escudoDivide", pct: 0.25 }] })],
        ),
        opt(
          "fe-inabalavel",
          "Fé Inabalável",
          "+10% da vida máxima no escudo.",
          [valor(0, "pctMaxHp", 0.1)],
        ),
      ),
      fork(
        opt(
          "reflexo-sagrado",
          "Reflexo Sagrado",
          "Ao quebrar, causa 150% do que absorveu como dano sagrado em área.",
          [
            fixo({
              hooks: [{ on: "escudoQuebra", pct: 1.5, targets: "area" }],
            }),
          ],
        ),
        opt("escudo-renovado", "Escudo Renovado", "Ao quebrar, +2 de Fé.", [
          fixo({
            hooks: [
              { on: "escudoQuebra", pct: 0, targets: "area", resource: 2 },
            ],
          }),
        ]),
      ),
    ],
  },
  {
    id: "julgamento",
    name: "Julgamento",
    cls: "paladino",
    tier: 1,
    target: "alvo único",
    text: "Gasta até 3 de Fé: 80% sagrado por Fé; deixa o alvo Julgado por 8 s.",
    cooldownMs: s(6),
    manaPct: 0.03,
    resourceCost: 1,
    resourceSpend: { max: 3 },
    // Espera os 3 pontos: o golpe vale por ponto e o Veredito pede os três.
    ai: [fe(3)],
    effects: [{ type: "dano", parts: [sag(0.8)] }, julgado(JULGADO_MS)],
    forks: [
      fork(
        opt(
          "veredito",
          "Veredito",
          "Com 3 de Fé, atordoa lacaio e elite por 2 s e bate na Postura do chefe.",
          [
            fixo({
              hooks: [
                {
                  on: "gasto",
                  min: 3,
                  effects: [
                    { type: "atordoar", durationMs: s(2), targets: "alvo" },
                  ],
                  impact: 20,
                },
              ],
            }),
          ],
        ),
        opt(
          "absolvicao",
          "Absolvição",
          "Em vez de dano, cura um aliado em 6% da vida máxima do paladino por Fé.",
          [
            troca(0, { type: "cura", target: "aliado", pctCasterMaxHp: 0.06 }),
            remove(1),
            ia(PRECISA_CURA),
          ],
        ),
      ),
      fork(
        opt("corrente", "Corrente", "Salta para mais 2 alvos.", [
          valor(0, "jumps", 2),
        ]),
        opt("sentenca-final", "Sentença Final", "+50% em alvo Julgado.", [
          fixo({
            hooks: [
              { on: "bonus", when: "estado", state: "julgado", value: 0.5 },
            ],
          }),
        ]),
      ),
    ],
  },
  {
    id: "consagracao",
    name: "Consagração",
    cls: "paladino",
    tier: 2,
    target: "sala inteira",
    text: "200% sagrado em 6 s, em todos; cura o paladino em 2% da vida por segundo por inimigo no fogo.",
    cooldownMs: s(15),
    manaPct: 0.08,
    ai: [SEMPRE],
    effects: [
      {
        type: "dot",
        element: "sagrado",
        coefPerSec: 2 / 6,
        durationMs: s(6),
        targets: "area",
        selfHealPctMaxHpPerSec: 0.02,
      },
    ],
    forks: [
      fork(
        opt(
          "terra-santa",
          "Terra Santa",
          "Enquanto dura, o grupo cura 1,5% da vida por segundo.",
          [
            junto(0, {
              type: "hot",
              target: "grupo",
              pctMaxHpPerSec: 0.015,
              durationMs: 0,
            }),
          ],
        ),
        opt(
          "solo-ardente",
          "Solo Ardente",
          "+50% de dano; não cura o paladino.",
          [potencia([0], 0.5), valor(0, "selfHealPctMaxHpPerSec", -0.02)],
        ),
      ),
      fork(
        opt(
          "expurgo",
          "Expurgo",
          "+50% contra morto-vivo e sombrio; deixa todos Julgados por 8 s.",
          [
            fixo({
              hooks: [
                {
                  on: "bonus",
                  when: "familia",
                  families: ["morto-vivo", "sombrio"],
                  value: 0.5,
                },
              ],
              effects: [julgado(JULGADO_MS, true)],
            }),
          ],
        ),
        opt("santuario-movel", "Santuário Móvel", "Dura +4 s.", [
          duracao([0], s(4)),
        ]),
      ),
    ],
  },
  {
    id: "bencao-da-egide",
    name: "Bênção da Égide",
    cls: "paladino",
    tier: 2,
    target: "grupo",
    text: "Guarda: o grupo sofre −8% de dano por 20 s.",
    cooldownMs: s(24),
    manaPct: 0.075,
    signature: "guarda",
    ai: [SEMPRE],
    effects: [
      {
        type: "buff",
        target: "grupo",
        stat: "reducao",
        value: 0.08,
        durationMs: s(20),
        group: SIGNATURE_GROUP.guarda,
      },
    ],
    forks: [
      fork(
        opt("aura", "Aura", "6% no lugar de 8%, enquanto o paladino viver.", [
          troca(0, {
            type: "buff",
            target: "grupo",
            stat: "reducao",
            value: 0.06,
            durationMs: 0,
            aura: true,
            group: SIGNATURE_GROUP.guarda,
          }),
        ]),
        opt("egide-erguida", "Égide Erguida", "14% por 8 s.", [
          troca(0, {
            type: "buff",
            target: "grupo",
            stat: "reducao",
            value: 0.14,
            durationMs: s(8),
            group: SIGNATURE_GROUP.guarda,
          }),
        ]),
      ),
      fork(
        opt(
          "imunidade-sagrada",
          "Imunidade Sagrada",
          "Enquanto a bênção vale, −10% no dano de golpes certeiros.",
          [
            junto(0, {
              type: "buff",
              target: "grupo",
              stat: "reducaoCerteiro",
              value: 0.1,
              durationMs: 0,
            }),
          ],
        ),
        opt(
          "luz-que-guarda",
          "Luz que Guarda",
          "A bênção vale em dobro contra magia.",
          [
            junto(
              0,
              {
                type: "buff",
                target: "grupo",
                stat: "reducaoMagica",
                value: 0,
                durationMs: 0,
              },
              1,
            ),
          ],
        ),
      ),
    ],
  },
  {
    id: "imposicao-de-maos",
    name: "Imposição de Mãos",
    cls: "paladino",
    tier: 3,
    target: "aliado",
    text: "Cura 20% da vida máxima de um aliado.",
    cooldownMs: s(30),
    manaPct: 0.08,
    ai: [PRECISA_CURA],
    effects: [{ type: "cura", target: "aliado", pctMaxHp: 0.2 }],
    forks: [
      fork(
        opt(
          "maos-abencoadas",
          "Mãos Abençoadas",
          "Tira 1 efeito negativo do aliado.",
          [
            fixo({
              effects: [{ type: "purificar", target: "aliado", count: 1 }],
            }),
          ],
        ),
        opt(
          "maos-rapidas",
          "Mãos Rápidas",
          "Com 2 de Fé, gasta a Fé e sai sem esperar nem entrar em recarga.",
          [naSkill({ resourceRefresh: 2 })],
        ),
      ),
      fork(
        opt(
          "sacrificio",
          "Sacrifício",
          "Cura 35%; o paladino perde 10% da própria vida máxima.",
          [
            valor(0, "pctMaxHp", 0.15),
            fixo({ effects: [{ type: "sacrificio", pctMaxHp: 0.1 }] }),
          ],
        ),
        opt(
          "bencao-duradoura",
          "Bênção Duradoura",
          "Deixa 2% da vida por segundo por 6 s.",
          [
            fixo({
              effects: [
                {
                  type: "hot",
                  target: "aliado",
                  pctMaxHpPerSec: 0.02,
                  durationMs: s(6),
                },
              ],
            }),
          ],
        ),
      ),
    ],
  },
  {
    id: "ira-sagrada",
    name: "Ira Sagrada",
    cls: "paladino",
    tier: 3,
    target: "próprio",
    text: "Por 10 s, o dano físico do paladino sai como sagrado e ele causa +20% de dano.",
    cooldownMs: s(30),
    manaPct: 0.06,
    supportRank: true,
    ai: [SEMPRE],
    effects: [
      {
        type: "buff",
        target: "proprio",
        stat: "golpeSagrado",
        value: 1,
        durationMs: s(10),
      },
      {
        type: "buff",
        target: "proprio",
        stat: "dano",
        value: 0.2,
        durationMs: s(10),
      },
    ],
    forks: [
      fork(
        opt(
          "vingador",
          "Vingador",
          "Enquanto dura, cada bloqueio dispara 60% sagrado em todos os inimigos.",
          [
            fixo({
              hooks: [
                {
                  on: "contraGolpe",
                  coef: 0.6,
                  area: true,
                  element: "sagrado",
                },
              ],
            }),
          ],
        ),
        opt(
          "cruzada",
          "Cruzada",
          "Enquanto dura, cada golpe básico que acerta tem 50% de dar 1 de Fé.",
          [
            junto(0, {
              type: "buff",
              target: "proprio",
              stat: "recursoGolpe",
              value: 0.5,
              durationMs: 0,
            }),
          ],
        ),
      ),
      fork(
        opt(
          "luz-cegante",
          "Luz Cegante",
          "Enquanto dura, os inimigos ficam com −15% de Precisão (chefe: −8%).",
          [
            junto(0, {
              type: "debuff",
              stat: "precisao",
              value: 0.15,
              bossValue: 0.08,
              durationMs: 0,
              targets: "area",
            }),
          ],
        ),
        opt(
          "chama-do-juizo",
          "Chama do Juízo",
          "Enquanto dura, os inimigos ficam Julgados, e o Julgado que morre explode: 100% sagrado nos outros.",
          [
            junto(0, julgado(0, true)),
            fixo({
              hooks: [
                {
                  on: "explode",
                  state: "julgado",
                  coef: 1,
                  element: "sagrado",
                },
              ],
            }),
          ],
        ),
      ),
    ],
  },
  {
    // O id é o da skill antiga que a Devoção substituiu (D66): heróis e perks já gravados.
    id: "intervencao-divina",
    name: "Devoção",
    cls: "paladino",
    tier: 4,
    target: "grupo",
    text: "Por 12 s, 30% do dano que os aliados não tanques sofrem vai para o paladino, com as defesas dele.",
    cooldownMs: s(15),
    manaPct: 0.06,
    ai: [SEMPRE],
    effects: [{ type: "devocao", pct: 0.3, durationMs: s(12), minHpPct: 0.25 }],
    forks: [
      fork(
        opt("graca", "Graça", "+5 s de duração.", [duracao([0], s(5))]),
        opt(
          "devocao-total",
          "Devoção Total",
          "50%, mas só para o aliado com menos vida na hora.",
          [
            troca(0, {
              type: "devocao",
              pct: 0.5,
              durationMs: s(12),
              minHpPct: 0.25,
              single: true,
            }),
          ],
        ),
      ),
      fork(
        opt(
          "martir",
          "Mártir",
          "Cada golpe desviado para o paladino tem 25% de dar 1 de Fé.",
          [valor(0, "resourceChance", 0.25)],
        ),
        opt(
          "laco-de-luz",
          "Laço de Luz",
          "O protegido cura 20% do que o bloqueio do paladino tira dos golpes.",
          [valor(0, "blockHeal", 0.2)],
        ),
      ),
    ],
  },
];

const EGIDE: TrackDef = {
  id: "egide",
  name: "Égide",
  cls: "paladino",
  text: "O escudo do grupo.",
  goal: "aguentar",
  fundamentals: [
    node(
      "egide-bloqueio",
      "Guarda",
      "+2% de bloqueio (pede escudo, ou o Cruzado).",
      [stat("block", 0.02)],
    ),
    node("egide-escudo", "Luz Firme", "+4% de potência de escudo.", [
      stat("shield", 0.04),
    ]),
    node("egide-vida", "Vigor", "+3% de vida.", [stat("hp", 0.03)]),
    node("egide-mdef", "Véu", "+2% de MDEF.", [stat("mdef", 0.02)]),
  ],
  notables: [
    node("baluarte", "Baluarte", "Os escudos do paladino duram 50% a mais.", [
      talento({ shieldTime: 0.5 }),
    ]),
    node(
      "guarda-atenta",
      "Guarda Atenta",
      "O dano que chega pela Devoção tem +10% de chance de bloqueio.",
      [talento({ devotionBlock: 0.1 })],
    ),
    node(
      "escudo-de-todos",
      "Escudo de Todos",
      "Ao bloquear, o aliado com menos vida ganha por 6 s um escudo de 3% da vida do paladino.",
      [talento({ blockShield: { pct: 0.03, seconds: 6 } })],
    ),
    node(
      "voto-de-protecao",
      "Voto de Proteção",
      "Quem está sob um escudo do paladino recebe +10% de cura de qualquer fonte.",
      [talento({ shieldHeal: 0.1 })],
    ),
  ],
  special: node(
    "corpo-fechado",
    "Corpo Fechado",
    "A Devoção fica ligada o tempo todo a 20%, sem ocupar slot (com a skill no ar, vale a maior das duas). Preço: −15% de dano causado enquanto houver um aliado protegido.",
    [talento({ devotion: { pct: 0.2, minHpPct: 0.25, damageCut: 0.15 } })],
  ),
  final: node(
    // `intervencao-divina` é o id da skill Devoção.
    "intervencao",
    "Intervenção Divina",
    "Uma vez por corrida, o golpe que mataria um aliado vai para o paladino e o aliado fica imune a golpes por 3 s.",
    [talento({ intervention: { seconds: 3 } })],
  ),
};

const JUIZ: TrackDef = {
  id: "juiz",
  name: "Juiz",
  cls: "paladino",
  text: "Dano sagrado, autossuficiente.",
  goal: "dano",
  fundamentals: [
    node("juiz-sagrado", "Chama", "+2% de dano sagrado.", [stat("holy", 0.02)]),
    node("juiz-ataque", "Braço Firme", "+2% de dano com arma de duas mãos.", [
      stat("damage2h", 0.02),
    ]),
    node("juiz-velocidade", "Fervor", "+2% de velocidade de ataque.", [
      stat("attackSpeed", 0.02),
    ]),
    node("juiz-impios", "Caça aos Ímpios", "+3% contra morto-vivo e sombrio.", [
      contraFamilia(["morto-vivo", "sombrio"], 0.03),
    ]),
  ],
  notables: [
    node(
      "zelo",
      "Zelo",
      "O golpe básico com arma de uma mão tem 20% de dar 1 de Fé.",
      [ganho("golpe", { add: 1, chance: 0.2, hands: 1 })],
    ),
    node(
      "fogo-sagrado",
      "Fogo Sagrado",
      "O Julgamento deixa 30% sagrado por segundo por 4 s.",
      [
        nasSkills(
          ["julgamento"],
          [
            fixo({
              effects: [
                {
                  type: "dot",
                  element: "sagrado",
                  coefPerSec: 0.3,
                  durationMs: s(4),
                },
              ],
            }),
          ],
        ),
      ],
    ),
    node(
      "castigar-os-impios",
      "Castigar os Ímpios",
      "Com arma de duas mãos: +20% de dano do paladino em alvo Julgado.",
      [talento({ vsState: { state: "julgado", value: 0.2 } }, 2)],
    ),
    node(
      "marca-do-juizo",
      "Marca do Juízo",
      "Qualquer herói que bate em alvo Julgado pelo paladino cura 1% da própria vida (uma vez por segundo).",
      [talento({ stateHealAll: 0.01 })],
    ),
  ],
  special: node(
    "cruzado",
    "Cruzado",
    "Com arma de duas mãos e sem escudo, o paladino bloqueia como se tivesse um: os 15% do Juramento e o que a Guarda der. Preço: o Golpe Sagrado deixa de provocar.",
    [
      talento({ oathNoShield: 0.15 }),
      nasSkills(["golpe-sagrado"], [remove(1)]),
    ],
  ),
  final: node(
    "dia-do-juizo",
    "Dia do Juízo",
    "O Julgamento espera a Fé cheia: com 5, acerta também os outros inimigos com metade do golpe e deixa todos Julgados por 10 s.",
    [
      talento({
        fullSpend: {
          state: "julgado",
          seconds: 10,
          healPct: JULGADO_CURA,
          others: 0.5,
        },
      }),
      nasSkills(["julgamento"], [ia(fe(5))]),
    ],
  ),
};

const HOSPITALARIO: TrackDef = {
  id: "hospitalario",
  name: "Hospitalário",
  cls: "paladino",
  text: "O tanque que cura.",
  goal: "aguentar",
  fundamentals: [
    node("hospitalario-cura", "Mãos Firmes", "+3% de cura causada.", [
      stat("heal", 0.03),
    ]),
    node("hospitalario-mana", "Fôlego", "+2% de mana máxima.", [
      stat("mp", 0.02),
    ]),
    node("hospitalario-vida", "Vigor", "+3% de vida.", [stat("hp", 0.03)]),
    node(
      "hospitalario-recarga",
      "Prontidão",
      "−1,5% de recarga da Imposição de Mãos e da Consagração.",
      [nasSkills(CURAS, [corte(0.015)])],
    ),
  ],
  notables: [
    node(
      "maos-que-curam",
      "Mãos que Curam",
      "A Imposição de Mãos tem duas cargas.",
      [nasSkills(["imposicao-de-maos"], [naSkill({ charges: 2 })])],
    ),
    node(
      "luz-constante",
      "Luz Constante",
      "As curas da Consagração (a do paladino e a Terra Santa) e a Luz Purificadora curam +30%.",
      [
        nasSkills(
          ["consagracao"],
          [
            escala("todos", "selfHealPctMaxHpPerSec", 0.3),
            escala("todos", "pctMaxHpPerSec", 0.3),
          ],
        ),
        nasSkills(["golpe-sagrado"], [escalaGancho("danoCura", "pct", 0.3)]),
      ],
    ),
    node(
      "fe-recompensada",
      "Fé Recompensada",
      "Curar com uma skill alguém abaixo de 35% da vida dá 1 de Fé.",
      [talento({ healResource: { below: 0.35, value: 1 } })],
    ),
    node(
      "elo-sagrado",
      "Elo Sagrado",
      "Metade da cura que o paladino recebe de aliados se repete no aliado com menos vida.",
      [talento({ healEcho: 0.5 })],
    ),
  ],
  special: node(
    "voto-do-curador",
    "Voto do Curador",
    "As curas do paladino valem +40%. Preço: o Golpe Sagrado deixa de provocar.",
    [stat("heal", 0.4), nasSkills(["golpe-sagrado"], [remove(1)])],
  ),
  final: node(
    "ressurgir",
    "Ressurgir",
    "Uma vez por luta, com 5 de Fé e um aliado caído, o paladino gasta a Fé e o levanta com 20% da vida.",
    [talento({ revive: { cost: 5, hpPct: 0.2 } })],
  ),
};

/**
 * As builds recomendadas (ficha 08a, "Builds de exemplo"), sem ponto morto para os slots e a
 * empunhadura de cada uma (`inert.test.ts`). Os índices são os da ordem dos nós na trilha.
 */
const PLANS: ClassKit["plans"] = [
  {
    id: "egide-de-regiao",
    name: "Égide de Região",
    text: "Protege o grupo do Pulso e da Investida com a Devoção sempre ligada (Corpo Fechado); o slot dela fica para a Consagração. Menos dano e menos ameaça que o Guerreiro.",
    wield: "escudo",
    family: "maca",
    // A build de quem já joga protegendo o grupo; os outros de escudo recebem o Juiz de escudo.
    forSlots: ["intervencao-divina", "bencao-da-egide"],
    slots: ["golpe-sagrado", "escudo-da-fe", "bencao-da-egide", "consagracao"],
    forks: {
      "golpe-sagrado": ["a", "b"],
      // Sem skill que gaste Fé nos slots, o Escudo Renovado e o Mártir não dariam nada.
      "escudo-da-fe": ["a", "a"],
      julgamento: ["a", "a"],
      consagracao: ["a", "b"],
      "bencao-da-egide": ["a", "b"],
      "imposicao-de-maos": ["a", "b"],
      "ira-sagrada": ["a", "a"],
      "intervencao-divina": ["a", "b"],
    },
    tracks: [
      // Com a Devoção num slot o Corpo Fechado não daria nada (a skill cobre o tempo todo, e mais
      // forte): os pontos dele seguem para o resto do plano.
      {
        track: "egide",
        f: [2, 0, 1, 3],
        n: [0, 1, 2, 3],
        special: true,
        specialUnlessSlot: "intervencao-divina",
        final: true,
      },
      // A Consagração é a cura e a recarga que a trilha do Hospitalário melhora aqui.
      { track: "hospitalario", f: [2, 1, 3, 0], n: [1] },
      // O Braço Firme pede arma de duas mãos: fica de fora.
      { track: "juiz", f: [0, 2, 3], n: [] },
    ],
  },
  {
    id: "juiz-de-escudo",
    name: "Juiz de escudo",
    text: "Caça sozinho e segura o farm de Masmorra: o Julgamento com a Fé que o bloqueio dá, atrás do Escudo da Fé. Menos dano que o Juiz de duas mãos e menos proteção que a Égide.",
    wield: "escudo",
    family: "maca",
    slots: ["golpe-sagrado", "julgamento", "consagracao", "escudo-da-fe"],
    forks: {
      "golpe-sagrado": ["a", "a"],
      "escudo-da-fe": ["b", "b"],
      julgamento: ["a", "b"],
      consagracao: ["a", "a"],
      "bencao-da-egide": ["a", "a"],
      "imposicao-de-maos": ["b", "b"],
      "ira-sagrada": ["a", "b"],
      "intervencao-divina": ["a", "a"],
    },
    tracks: [
      // De escudo, o Juiz vai até onde não pede arma de duas mãos: o Zelo e o Fogo Sagrado. O Braço
      // Firme e o Castigar os Ímpios ficam de fora, e sem eles a Marca e o Dia do Juízo não abrem.
      { track: "juiz", f: [0, 2, 3], n: [0, 1] },
      // O Escudo da Fé e o Escudo de Todos dão o que os nós de escudo pedem; sem a Devoção no slot,
      // a Guarda Atenta fica de fora e o Corpo Fechado entra.
      { track: "egide", f: [0, 2, 1, 3], n: [0, 2, 3], special: true },
      // A Consagração é a cura dele: a cura e a recarga da trilha do Hospitalário entram nela.
      { track: "hospitalario", f: [2, 0, 3], n: [1] },
    ],
  },
  {
    id: "juiz-solo",
    name: "Juiz solo",
    text: "Caça sozinho, forte em região de morto-vivo. Sem escudo e sem provocação: não é tanque de grupo.",
    wield: "duasMaos",
    family: "lanca",
    slots: ["golpe-sagrado", "julgamento", "consagracao", "ira-sagrada"],
    forks: {
      "golpe-sagrado": ["b", "a"],
      "escudo-da-fe": ["b", "b"],
      julgamento: ["a", "b"],
      consagracao: ["b", "a"],
      "bencao-da-egide": ["b", "a"],
      "imposicao-de-maos": ["b", "b"],
      "ira-sagrada": ["b", "b"],
      "intervencao-divina": ["a", "a"],
    },
    tracks: [
      // O Zelo pede arma de uma mão: fica de fora.
      {
        track: "juiz",
        f: [1, 0, 2, 3],
        n: [1, 2, 3],
        special: true,
        final: true,
      },
      // Vida e mana abrem a Luz Constante; a Prontidão encurta a Consagração.
      { track: "hospitalario", f: [2, 1, 3], n: [1] },
      // Com o Cruzado, a Guarda vale sem escudo: os últimos pontos vão nela.
      { track: "egide", f: [2, 3, 0], n: [] },
    ],
  },
  {
    id: "hospitalario",
    name: "Hospitalário",
    text: "Segundo tanque que cobre a cura de um grupo sem suporte. Não provoca: precisa de outro tanque no chefe.",
    wield: "escudo",
    family: "espada",
    slots: [
      "julgamento",
      "consagracao",
      "imposicao-de-maos",
      "bencao-da-egide",
    ],
    forks: {
      "golpe-sagrado": ["b", "a"],
      "escudo-da-fe": ["a", "b"],
      julgamento: ["b", "a"],
      consagracao: ["a", "b"],
      "bencao-da-egide": ["b", "a"],
      "imposicao-de-maos": ["b", "b"],
      "ira-sagrada": ["b", "a"],
      "intervencao-divina": ["a", "b"],
    },
    tracks: [
      {
        track: "hospitalario",
        f: [0, 2, 3, 1],
        n: [0, 1, 2, 3],
        special: true,
        final: true,
      },
      { track: "egide", f: [2, 0, 3, 1], n: [2] },
      { track: "juiz", f: [2], n: [] },
    ],
  },
];

export const PALADINO_KIT: ClassKit = {
  cls: "paladino",
  resource: {
    id: "fe",
    name: "Fé",
    text: "0 a 5: +1 ao bloquear e +1 quando um escudo do paladino é gasto absorvendo dano. Não se perde entre as salas.",
    max: 5,
    start: 0,
    carryPct: 1,
    gain: [
      { on: "bloqueio", value: 1 },
      { on: "escudo", value: 1 },
    ],
    states: [{ id: "conviccao", min: 3, stat: "reducao", value: 0.05 }],
  },
  passives: [
    {
      id: "juramento",
      name: "Juramento",
      text: "+15% de bloqueio com escudo.",
    },
    {
      id: "dano-sagrado",
      name: "Dano sagrado",
      text: "O dano sagrado bate na MDEF do alvo, não erra e não é crítico.",
    },
    {
      id: "conviccao",
      name: "Convicção",
      text: "Com 3 ou mais de Fé: −5% de dano recebido.",
    },
  ],
  skills: SKILLS,
  tracks: [EGIDE, JUIZ, HOSPITALARIO],
  plans: PLANS,
};
