import type { Effect, Family } from "../../combat/types.ts";
import {
  ALIADO_AMALDICOADO,
  ALIADO_CAIDO,
  CHEFE_PREPARANDO,
  PRECISA_CURA,
  SEMPRE,
  SO_EM_CHEFE,
  aliado,
  aliados,
  duracao,
  fixo,
  potencia,
  recarga,
  s,
  sag,
  valor,
} from "../dsl.ts";
import {
  ajusta,
  conjura,
  corte,
  custo,
  escala,
  fork,
  ganho,
  ia,
  iaTroca,
  junto,
  naSkill,
  nasSkills,
  node,
  opt,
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
 * Padre, o sacerdote (ficha 08b): cura no momento certo e impede que o golpe aconteça. Os números
 * partem da ficha e foram calibrados no motor; os desvios dela estão no D82 (`99-lacunas.md`).
 */

/** Julgado (GDD §6): o mesmo estado do Paladino, com a mesma cura de quem pôs ao bater no alvo. */
const JULGADO_CURA = 0.005;
const julgado = (durationMs: number, area = false): Effect => ({
  type: "estado",
  state: "julgado",
  durationMs,
  healPct: JULGADO_CURA,
  ...(area ? { targets: "area" as const } : {}),
});

/** A Graça cheia: o Curar e o Escudo Sagrado a gastam, valem +50% e saem fora da recarga global. */
const GRACA = { cost: 3, bonus: 0.5 };

const IMPIOS: Family[] = ["morto-vivo", "sombrio"];
const CURAS = ["curar", "purificar", "santuario"];
const TODAS = [
  "curar",
  "luz-sagrada",
  "escudo-sagrado",
  "purificar",
  "bencao",
  "santuario",
  "castigo-divino",
  "ressurreicao",
];

const guarda = (value: number, durationMs: number, aura = false): Effect => ({
  type: "buff",
  target: "grupo",
  stat: "reducao",
  value,
  durationMs,
  ...(aura ? { aura: true } : {}),
  group: SIGNATURE_GROUP.guarda,
});

const SKILLS: SkillContentV2[] = [
  {
    id: "curar",
    name: "Curar",
    cls: "padre",
    tier: 1,
    target: "aliado",
    text: "Cura um aliado em 30% do MATQ. Com 3 de Graça, gasta a Graça, cura +50% e sai fora da recarga global.",
    cooldownMs: s(2.5),
    manaPct: 0.08,
    resourceEmpower: GRACA,
    ai: [PRECISA_CURA],
    effects: [{ type: "cura", target: "aliado", coefMatk: 0.3 }],
    forks: [
      fork(
        opt("cura-rapida", "Cura Rápida", "−0,5 s de recarga.", [recarga(500)]),
        opt(
          "cura-maior",
          "Cura Maior",
          "+60% de cura, com 1 s de conjuração.",
          [potencia([0], 0.6), naSkill({ castMs: s(1) })],
        ),
      ),
      fork(
        opt(
          "luz-remanescente",
          "Luz Remanescente",
          "30% da cura que sobra vira escudo no aliado, por 8 s.",
          [fixo({ hooks: [{ on: "sobracura", shieldPct: 0.3 }] })],
        ),
        opt("prece", "Prece", "+30% em alvo abaixo de 35% da vida.", [
          fixo({
            hooks: [{ on: "bonus", when: "alvoAbaixo35", value: 0.3 }],
          }),
        ]),
      ),
    ],
  },
  {
    id: "luz-sagrada",
    name: "Luz Sagrada",
    cls: "padre",
    tier: 1,
    target: "alvo único",
    text: "140% do MATQ em dano sagrado; ×1,5 contra morto-vivo e sombrio.",
    cooldownMs: s(3),
    // D116 (08/12/2026): era 0,05, a skill de uso contínuo mais cara do jogo (1,67% da mana-base por
    // segundo; a Seta Arcana do mago, 1,33%), e levava 37% da mana do padre nas Masmorras 40 a 70,
    // onde ele bebia de 35 a 39 poções de mana por corrida. A mana do padre é para a cura.
    manaPct: 0.025,
    ai: [SEMPRE],
    effects: [
      {
        type: "dano",
        parts: [sag(1.4)],
        vsFamilies: { families: IMPIOS, mult: 1.5 },
      },
    ],
    forks: [
      fork(
        opt(
          "penitencia",
          "Penitência",
          "30% do dano cura o aliado com menos vida.",
          [fixo({ hooks: [{ on: "danoCura", pct: 0.3, target: "menorHp" }] })],
        ),
        opt(
          "clarao",
          "Clarão",
          "20% de chance de cegar o alvo: −30% de Precisão por 4 s.",
          [
            fixo({
              hooks: [
                {
                  on: "acerto",
                  chance: 0.2,
                  effects: [
                    {
                      type: "debuff",
                      stat: "precisao",
                      value: 0.3,
                      durationMs: s(4),
                      targets: "alvo",
                      group: "clarao",
                    },
                  ],
                },
              ],
            }),
          ],
        ),
      ),
      fork(
        opt(
          "julgamento-celeste",
          "Julgamento Celeste",
          "+15% de dano e deixa o alvo Julgado por 8 s.",
          [potencia([0], 0.15), fixo({ effects: [julgado(s(8))] })],
        ),
        opt("feixe", "Feixe", "Atravessa até 3 inimigos em linha.", [
          ajusta(0, { targets: { kind: "linha", max: 3 } }),
        ]),
      ),
    ],
  },
  {
    id: "escudo-sagrado",
    name: "Escudo Sagrado",
    cls: "padre",
    tier: 1,
    target: "alvo do chefe",
    text: "Em chefe: escudo de 40% do MATQ por 8 s em quem o chefe mira. Com 3 de Graça, gasta a Graça, vale +50% e sai fora da recarga global.",
    cooldownMs: s(12),
    manaPct: 0.1,
    resourceEmpower: GRACA,
    ai: [SO_EM_CHEFE],
    effects: [
      {
        type: "escudo",
        target: "alvo-do-chefe",
        coefMatk: 0.4,
        durationMs: s(8),
      },
    ],
    forks: [
      fork(
        opt("egide-de-luz", "Égide de Luz", "+20% no escudo.", [
          potencia([0], 0.2),
        ]),
        opt(
          "palavra-de-protecao",
          "Palavra de Proteção",
          "Sai também fora de chefe, para o aliado abaixo de 50% da vida. Com chefe na sala, segue em quem o chefe mira.",
          [ajusta(0, { follow: true }), ia(SO_EM_CHEFE, aliado(0.5))],
        ),
      ),
      fork(
        opt(
          "espinhos-de-luz",
          "Espinhos de Luz",
          "Ao quebrar, devolve ao atacante 50% do que absorveu, em dano sagrado.",
          [
            fixo({
              hooks: [{ on: "escudoQuebra", pct: 0.5, targets: "atacante" }],
            }),
          ],
        ),
        opt(
          "escudo-antecipado",
          "Escudo Antecipado",
          "Em chefe, espera o aviso do Golpe Pesado e segura esse golpe em dobro.",
          [iaTroca("soEmChefe", CHEFE_PREPARANDO), ajusta(0, { heavyMult: 2 })],
        ),
      ),
    ],
  },
  {
    id: "purificar",
    name: "Purificar",
    cls: "padre",
    tier: 2,
    target: "aliado",
    text: "Tira 1 efeito negativo do aliado que o tem e o cura em 15% do MATQ.",
    cooldownMs: s(6),
    manaPct: 0.06,
    ai: [ALIADO_AMALDICOADO],
    effects: [
      { type: "purificar", target: "aliado", count: 1, seek: true },
      { type: "cura", target: "aliado", coefMatk: 0.15 },
    ],
    forks: [
      fork(
        opt(
          "purificar-em-massa",
          "Em Massa",
          "Vale para o grupo inteiro; a recarga passa a 14 s.",
          [
            troca(0, { type: "purificar", target: "grupo", count: 1 }),
            troca(1, { type: "cura", target: "grupo", coefMatk: 0.15 }),
            naSkill({ cooldownMs: s(14) }),
          ],
        ),
        opt(
          "imunizar",
          "Imunizar",
          "Quem foi purificado fica imune ao mesmo efeito por 20 s.",
          [ajusta(0, { immuneMs: s(20) })],
        ),
      ),
      fork(
        opt(
          "luz-que-limpa",
          "Luz que Limpa",
          "Cada efeito tirado dá 1 de Graça.",
          [ajusta(0, { resource: 1 })],
        ),
        opt(
          "devolver-o-mal",
          "Devolver o Mal",
          "Cada efeito tirado volta para quem o pôs: 40% do MATQ por segundo em dano sagrado, por 4 s.",
          [ajusta(0, { returns: { coefPerSec: 0.4, durationMs: s(4) } })],
        ),
      ),
    ],
  },
  {
    id: "bencao",
    name: "Bênção",
    cls: "padre",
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
          "bencao-perene",
          "Bênção Perene",
          // D122 (10/12/2026): o texto diz o que a Guarda Longa não faz por ela. O número ficou: é a
          // bifurcação da build que calibra as Masmorras, e 7% não muda o que se vê (99-lacunas).
          "6% no lugar de 8%, enquanto o padre viver. Não tem duração para estender.",
          [troca(0, guarda(0.06, 0, true))],
        ),
        // D121 (10/12/2026): era só "14% por 8 s", na recarga de 24 s e sem hora: protegia um terço
        // do tempo, menos que a Bênção sem bifurcação. Agora é a palavra dita antes do golpe.
        opt(
          "palavra-de-poder",
          "Palavra de Poder",
          "14% por 8 s, com 15 s de recarga. Sai no aviso do Golpe Pesado ou com dois aliados abaixo de 70% da vida.",
          [
            troca(0, guarda(0.14, s(8))),
            naSkill({ cooldownMs: s(15) }),
            ia(CHEFE_PREPARANDO, aliados(2, 0.7)),
          ],
        ),
      ),
      fork(
        opt(
          "graca-divina",
          "Graça Divina",
          "Enquanto a bênção vale, o grupo recebe +10% de cura.",
          [
            junto(0, {
              type: "buff",
              target: "grupo",
              stat: "curaRecebida",
              value: 0.1,
              durationMs: 0,
            }),
          ],
        ),
        opt(
          "bencao-do-martir",
          "Bênção do Mártir",
          "A bênção vale em dobro para quem está abaixo de 30% da vida.",
          [
            junto(
              0,
              {
                type: "buff",
                target: "grupo",
                stat: "reducaoFerido",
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
    id: "santuario",
    name: "Santuário",
    cls: "padre",
    tier: 3,
    target: "grupo",
    text: "Por 8 s, cura o grupo em 2,2% do MATQ por segundo e tira 1 efeito negativo de cada um a cada 2 s.",
    cooldownMs: s(30),
    manaPct: 0.15,
    // O Refúgio e o Hino são bênçãos numa skill de cura: crescem com o rank na taxa de apoio.
    supportRank: true,
    ai: [PRECISA_CURA, ALIADO_AMALDICOADO],
    effects: [
      { type: "hot", target: "grupo", coefMatkPerSec: 0.022, durationMs: s(8) },
      {
        type: "purificar",
        target: "grupo",
        count: 1,
        everyMs: s(2),
        durationMs: s(8),
      },
    ],
    forks: [
      fork(
        opt("solo-consagrado", "Solo Consagrado", "+25% de cura e +1 s.", [
          potencia([0], 0.25),
          duracao([0, 1], s(1)),
        ]),
        opt(
          "refugio",
          "Refúgio",
          "Sem cura: enquanto dura, o grupo sofre −15% de dano. Sai no aviso do Golpe Pesado, com dois aliados abaixo de 70% da vida ou com um aliado com efeito negativo.",
          [
            troca(0, {
              type: "buff",
              target: "grupo",
              stat: "reducao",
              value: 0.15,
              durationMs: s(8),
            }),
            ia(CHEFE_PREPARANDO, aliados(2, 0.7), ALIADO_AMALDICOADO),
          ],
        ),
      ),
      fork(
        opt(
          "circulo-de-luz",
          "Círculo de Luz",
          "Enquanto dura, os inimigos sofrem 30% do MATQ por segundo em dano sagrado.",
          [
            junto(0, {
              type: "dot",
              element: "sagrado",
              coefPerSec: 0.3,
              durationMs: 0,
              targets: "area",
            }),
          ],
        ),
        opt(
          "hino",
          "Hino",
          "Enquanto dura, o grupo recupera 1,5% da mana por segundo.",
          [
            junto(0, {
              type: "buff",
              target: "grupo",
              stat: "regenManaPct",
              value: 0.015,
              durationMs: 0,
            }),
          ],
        ),
      ),
    ],
  },
  {
    id: "castigo-divino",
    name: "Castigo Divino",
    cls: "padre",
    tier: 3,
    target: "sala inteira",
    text: "Deixa o alvo Julgado por 6 s e causa 130% do MATQ em dano sagrado em todos os inimigos.",
    cooldownMs: s(12),
    manaPct: 0.1,
    ai: [SEMPRE],
    // A marca antes do golpe: o próprio Castigo já conta o alvo como Julgado.
    effects: [
      julgado(s(6)),
      { type: "dano", parts: [sag(1.3)], targets: "area" },
    ],
    forks: [
      fork(
        opt(
          "fogo-do-ceu",
          "Fogo do Céu",
          "Todos os inimigos ficam Julgados, por 8 s.",
          [troca(0, julgado(s(8), true))],
        ),
        opt(
          "castigo-concentrado",
          "Castigo Concentrado",
          "Alvo único: 230% do MATQ.",
          [troca(1, { type: "dano", parts: [sag(2.3)] })],
        ),
      ),
      fork(
        opt(
          "luz-que-cura",
          "Luz que Cura",
          "15% do dano vira cura, dividida entre os heróis vivos.",
          [fixo({ hooks: [{ on: "danoCura", pct: 0.15, target: "grupo" }] })],
        ),
        opt(
          "martelo-divino",
          "Martelo Divino",
          "Bate na Postura do chefe e atordoa o alvo por 1,5 s (lacaio e elite).",
          [
            somaNaSkill({ impact: 20 }),
            fixo({
              effects: [
                { type: "atordoar", durationMs: s(1.5), targets: "alvo" },
              ],
            }),
          ],
        ),
      ),
    ],
  },
  {
    id: "ressurreicao",
    name: "Ressurreição",
    cls: "padre",
    tier: 4,
    target: "aliado caído",
    text: "Levanta um aliado caído com 30% da vida.",
    cooldownMs: s(60),
    manaPct: 0.25,
    ai: [ALIADO_CAIDO],
    effects: [{ type: "reviver", hpPct: 0.3 }],
    forks: [
      fork(
        opt(
          "renascer",
          "Renascer",
          "Volta com 60% da vida; −15 s de recarga.",
          [valor(0, "hpPct", 0.3), recarga(s(15))],
        ),
        opt(
          "anjo-da-guarda",
          "Anjo da Guarda",
          "Em vez de levantar: marca por 20 s o aliado abaixo de 50% da vida, e o golpe que o mataria o deixa com 20%.",
          [
            troca(0, { type: "anjo", hpPct: 0.2, durationMs: s(20) }),
            ia(aliado(0.5)),
          ],
        ),
      ),
      fork(
        opt(
          "volta-limpa",
          "Volta Limpa",
          "Quem volta (ou é salvo pelo Anjo) ganha por 8 s um escudo de 20% da própria vida.",
          [ajusta(0, { shieldPct: 0.2, shieldMs: s(8) })],
        ),
        opt(
          "segunda-chance",
          "Segunda Chance",
          "Quem volta (ou é salvo pelo Anjo) tem as recargas zeradas.",
          [ajusta(0, { resetCooldowns: true })],
        ),
      ),
    ],
  },
];

const LUZ: TrackDef = {
  id: "luz",
  name: "Luz",
  cls: "padre",
  text: "Cura de resgate.",
  goal: "curar",
  fundamentals: [
    node("luz-cura", "Mãos de Luz", "+3% de cura causada.", [
      stat("heal", 0.03),
    ]),
    node("luz-mana", "Fôlego", "+2% de mana máxima.", [stat("mp", 0.02)]),
    node(
      "luz-custo",
      "Economia",
      "−1% no custo de mana do Curar, do Purificar e do Santuário.",
      [nasSkills(CURAS, [custo(0.01)])],
    ),
    node("luz-matk", "Clareza", "+2% de MATQ.", [stat("matk", 0.02)]),
  ],
  notables: [
    node(
      "amparo",
      "Amparo",
      "A cura direta em quem está abaixo de 35% da vida deixa nele, por 10 s, um escudo de 25% do valor da cura.",
      [talento({ rescueShield: { below: 0.35, pct: 0.25, seconds: 10 } })],
    ),
    node(
      "fluxo-de-graca",
      "Fluxo de Graça",
      "O Curar que gasta a Graça repete 50% da cura no outro aliado com menos vida.",
      [talento({ empowerSplash: 0.5 })],
    ),
    node(
      "triagem",
      "Triagem",
      "Com um golpe do chefe anunciado, o Curar vai primeiro em quem fica com menos vida depois dele, e a cura direta em quem vai levar o golpe vale +25%.",
      [talento({ triage: { bonus: 0.25 } })],
    ),
    node(
      "luz-compartilhada",
      "Luz Compartilhada",
      "A cura direta num aliado estende em 2 s as curas contínuas que outros heróis puseram nele.",
      [talento({ hotExtend: 2 })],
    ),
  ],
  special: node(
    "voto-de-cura",
    "Voto de Cura",
    "As curas do padre valem +25%. Preço: ele causa −60% de dano.",
    [stat("heal", 0.25), stat("damage", -0.6)],
  ),
  final: node(
    "milagre",
    "Milagre",
    "Uma vez por luta, com todos os heróis vivos abaixo de 40% da vida, cura cada um em 35% da vida máxima, sem custo.",
    [talento({ miracle: { below: 0.4, pct: 0.35 } })],
  ),
};

const RESGUARDO: TrackDef = {
  id: "resguardo",
  name: "Resguardo",
  cls: "padre",
  text: "Prevenção: o golpe que não chega.",
  goal: "curar",
  fundamentals: [
    node("resguardo-escudo", "Mãos que Guardam", "+8% de potência de escudo.", [
      stat("shield", 0.08),
    ]),
    node(
      "resguardo-duracao",
      "Guarda Longa",
      "+3% na duração dos escudos e da Bênção. A Bênção Perene, que não acaba, não ganha.",
      [
        stat("shieldTime", 0.03),
        nasSkills(["bencao"], [escala([0], "durationMs", 0.03)]),
      ],
    ),
    node("resguardo-firmeza", "Firmeza", "+2% de resistência a efeitos.", [
      stat("effectRes", 0.02),
    ]),
    node("resguardo-vida", "Vigor", "+2% de vida.", [stat("hp", 0.02)]),
  ],
  notables: [
    node(
      "escudo-residual",
      "Escudo Residual",
      "O Escudo Sagrado que acaba sem ser gasto devolve 50% da mana, na proporção do que sobrou dele.",
      [talento({ shieldRefund: 0.5 })],
    ),
    node(
      "veu-de-luz",
      "Véu de Luz",
      "Cada herói de quem o padre tira um efeito negativo ganha por 8 s um escudo de 10% do MATQ.",
      [talento({ purifyShield: { coef: 0.1, seconds: 8 } })],
    ),
    node(
      "previdencia",
      "Previdência",
      "No primeiro Golpe Pesado anunciado da luta, o alvo do chefe recebe um escudo de 40% do MATQ por 8 s, sem custo.",
      [talento({ foresight: { coef: 0.4, seconds: 8 } })],
    ),
    node(
      "luz-sobre-escudo",
      "Luz sobre Escudo",
      "A cura de outro herói em quem está sob um escudo do padre renova a duração do escudo.",
      [talento({ shieldRenew: true })],
    ),
  ],
  special: node(
    "pacifista",
    "Pacifista",
    "Os escudos do padre valem +40% e cada Escudo Sagrado lançado dá 1 de Graça. Preço: o padre não causa dano nenhum, nem com o golpe básico.",
    [stat("shield", 0.4), ganho("escudoPosto", { add: 1 }), stat("damage", -1)],
  ),
  final: node(
    "barreira-divina",
    "Barreira Divina",
    "A cada Pulso ou Talho anunciado, o grupo vivo recebe por 6 s um escudo de 15% do MATQ, sem custo (20 s de recarga própria).",
    [talento({ barrier: { coef: 0.15, seconds: 6, cooldown: 20 } })],
  ),
};

const INQUISIDOR: TrackDef = {
  id: "inquisidor",
  name: "Inquisidor",
  cls: "padre",
  text: "Dano sagrado que cura, autossuficiente.",
  goal: "dano",
  fundamentals: [
    node("inquisidor-sagrado", "Luz Ardente", "+2% de dano sagrado.", [
      stat("holy", 0.02),
    ]),
    node("inquisidor-matk", "Estudo", "+2% de MATQ.", [stat("matk", 0.02)]),
    node("inquisidor-recarga", "Presteza", "−1,5% de recarga das skills.", [
      nasSkills(TODAS, [corte(0.015)]),
    ]),
    node("inquisidor-vida", "Têmpera", "+3% de vida.", [stat("hp", 0.03)]),
  ],
  notables: [
    node(
      "penitente",
      "Penitente",
      "A Luz Sagrada cura o padre em 30% do dano que causa.",
      [
        nasSkills(
          ["luz-sagrada"],
          [fixo({ hooks: [{ on: "danoCura", pct: 0.3, target: "proprio" }] })],
        ),
      ],
    ),
    node(
      "chama-sagrada",
      "Chama Sagrada",
      "A Luz Sagrada deixa 10% do MATQ por segundo em dano sagrado, por 4 s.",
      [
        nasSkills(
          ["luz-sagrada"],
          [
            fixo({
              effects: [
                {
                  type: "dot",
                  element: "sagrado",
                  coefPerSec: 0.1,
                  durationMs: s(4),
                },
              ],
            }),
          ],
        ),
      ],
    ),
    node("ardor", "Ardor", "+2% de ATQ e MATQ por inimigo Julgado, até 5.", [
      talento({ statePower: { state: "julgado", per: 0.02, max: 5 } }),
    ]),
    node(
      "juizo-coletivo",
      "Juízo Coletivo",
      "O alvo que o padre deixou Julgado sofre +6% de dano sagrado de qualquer herói.",
      [talento({ stateHoly: 0.06 })],
    ),
  ],
  special: node(
    "flagelo",
    "Flagelo",
    "20% do dano das skills do padre vira cura, dividida entre os heróis vivos. Preço: as curas diretas dele valem −50%.",
    [talento({ scourge: { pct: 0.2, healCut: 0.5 } })],
  ),
  final: node(
    "ira-divina",
    "Ira Divina",
    "Depois de 3 usos da Luz Sagrada, o seguinte sai como um Castigo Divino, sem custo de mana.",
    [conjura("luz-sagrada", 3, "castigo-divino")],
  ),
};

/**
 * As builds recomendadas, sem ponto morto para os slots de cada uma (`inert.test.ts`). Os índices
 * são os da ordem dos nós na trilha. Nenhuma pede empunhadura: a de quem previne e a de quem bate
 * saem das skills dos slots, e todo padre da build antiga recebe a Luz de Masmorra. As três saíram
 * da medição (D82), não da ficha: o Voto de Cura e o Pacifista ficam fora delas, porque no conteúdo
 * de hoje quem perde dano perde a corrida contra o Cataclismo.
 */
const PLANS: ClassKit["plans"] = [
  {
    id: "luz-de-masmorra",
    name: "Luz de Masmorra",
    text: "O curandeiro único do grupo: cura de resgate, o Escudo no aviso do chefe, o Santuário e a Bênção. Bate pouco (o Círculo de Luz e o golpe básico) e depende de mana. Num grupo que já tem a Guarda de outro herói, a Ressurreição entra no lugar da Bênção.",
    family: "cetro",
    slots: ["curar", "escudo-sagrado", "santuario", "bencao"],
    forks: {
      curar: ["a", "b"],
      "luz-sagrada": ["a", "a"],
      "escudo-sagrado": ["a", "b"],
      purificar: ["a", "a"],
      bencao: ["a", "a"],
      santuario: ["a", "a"],
      "castigo-divino": ["a", "a"],
      ressurreicao: ["a", "a"],
    },
    tracks: [
      // Os quatro notáveis abrem o Milagre sem o Voto de Cura (−60% de dano).
      { track: "luz", f: [0, 3, 1, 2], n: [0, 1, 2, 3], final: true },
      // O Véu de Luz vale com o Santuário, que tira efeito negativo do grupo.
      { track: "resguardo", f: [0, 3, 2, 1], n: [1] },
      { track: "inquisidor", f: [1, 0, 2, 3], n: [] },
    ],
  },
  {
    id: "resguardo",
    name: "Resguardo",
    text: "O curandeiro que previne: o Escudo mais forte em quem o chefe mira, a Bênção forte dita no aviso do Golpe Pesado, a Barreira no Pulso e a purificação do grupo, com o Curar para o que passa. Cura menos que a Luz de Masmorra e não leva skill de dano: é build de grupo e não caça sozinho.",
    family: "cetro",
    // A build de quem já joga prevenindo; os outros padres recebem a Luz de Masmorra.
    forSlots: ["purificar"],
    slots: ["escudo-sagrado", "curar", "purificar", "bencao"],
    forks: {
      curar: ["a", "b"],
      "luz-sagrada": ["a", "a"],
      // D121: a Égide de Luz. A Palavra de Proteção é de quem caça; em chefe as duas põem o escudo
      // em quem ele mira, e a Égide põe 20% a mais.
      "escudo-sagrado": ["a", "b"],
      purificar: ["a", "a"],
      bencao: ["b", "a"],
      santuario: ["b", "b"],
      "castigo-divino": ["a", "a"],
      ressurreicao: ["a", "a"],
    },
    tracks: [
      // Os quatro notáveis abrem a Barreira Divina sem o Pacifista (o padre sem dano nenhum).
      { track: "resguardo", f: [0, 1, 3, 2], n: [0, 1, 2, 3], final: true },
      { track: "luz", f: [3, 1, 2, 0], n: [0, 1] },
      { track: "inquisidor", f: [1, 3, 2, 0], n: [] },
    ],
  },
  {
    id: "inquisidor-solo",
    name: "Inquisidor solo",
    text: "Caça sozinho e cura batendo; num grupo, o suporte que bate. Com o Flagelo, a cura direta cai à metade: não resgata quem leva o golpe grande, e sem tanque no grupo não segura ninguém.",
    family: "cajado",
    // A build de quem já leva o Castigo Divino; os outros padres recebem a Luz de Masmorra.
    forSlots: ["castigo-divino"],
    slots: ["luz-sagrada", "castigo-divino", "curar", "escudo-sagrado"],
    forks: {
      curar: ["b", "a"],
      "luz-sagrada": ["a", "a"],
      "escudo-sagrado": ["a", "a"],
      purificar: ["b", "b"],
      bencao: ["a", "a"],
      santuario: ["a", "a"],
      "castigo-divino": ["a", "a"],
      ressurreicao: ["a", "a"],
    },
    tracks: [
      // Sem o Penitente: sozinho, a Penitência já cura o padre, e o Flagelo cobre o resto.
      {
        track: "inquisidor",
        f: [1, 0, 2, 3],
        n: [1, 2, 3],
        special: true,
        final: true,
      },
      { track: "luz", f: [3, 1, 0, 2], n: [] },
      { track: "resguardo", f: [3, 0, 1, 2], n: [0] },
    ],
  },
];

export const PADRE_KIT: ClassKit = {
  cls: "padre",
  resource: {
    id: "graca",
    name: "Graça",
    text: "0 a 3: +1 a cada cura direta em que pelo menos um quarto entra (curar quem está de vida cheia não conta) e +1 quando um escudo do padre é gasto absorvendo dano. Com 3, o próximo Curar ou Escudo Sagrado gasta a Graça, vale +50% e sai fora da recarga global. Não se perde entre as salas.",
    max: 3,
    start: 0,
    carryPct: 1,
    // A cura inteligente (D25) sai quando 30% dela entra: a ficha pedia menos de 20% de sobra, e
    // com isso o curandeiro quase não via a Graça (D82). O corte só tira a cura desperdiçada.
    gain: [
      { on: "cura", value: 1, over: 0.75 },
      { on: "escudo", value: 1 },
    ],
  },
  passives: [
    {
      id: "devocao",
      name: "Devoção",
      text: "+10% de cura causada.",
    },
    {
      id: "vigilia",
      name: "Vigília",
      text: "O padre lê o aviso do chefe: o Escudo Antecipado, o Refúgio, a Triagem, a Previdência e a Barreira Divina agem antes do golpe anunciado.",
    },
    {
      id: "luz-sagrada-passiva",
      name: "Dano sagrado",
      text: "O dano sagrado do padre sai do MATQ, bate na MDEF do alvo, não erra e não é crítico.",
    },
  ],
  skills: SKILLS,
  tracks: [LUZ, RESGUARDO, INQUISIDOR],
  plans: PLANS,
  solo: "inquisidor-solo",
};
