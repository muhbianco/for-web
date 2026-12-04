import type { Condition, Effect } from "../../combat/types.ts";
import {
  ALIADO_AMALDICOADO,
  PRECISA_CURA,
  SEMPRE,
  aliado,
  aliadoMp,
  aliados,
  fis,
  fixo,
  s,
  valor,
} from "../dsl.ts";
import {
  ajusta,
  corte,
  depois,
  escala,
  fork,
  ganho,
  ia,
  junto,
  naSkill,
  nasSkills,
  node,
  opt,
  remove,
  semSkill,
  soma,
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
 * Alquimista, o artífice de campo (ficha 08b): não cura por magia. Devolve vida com a poção do
 * próprio estoque, faz o chefe sofrer mais e cobra os DoTs que os outros plantaram. Os números são
 * os da ficha, a calibrar no motor; o que a ficha não diz (recargas, custos, impacto) e os desvios
 * dela estão no D102 (`99-lacunas.md`).
 */

/** O alvo tem um DoT com pelo menos metade do tempo pela frente (o que o Catalisar cobra). */
const COM_DOT: Condition = { kind: "alvoComDots", min: 1 };

/** A Exposição do Frasco de Ácido: o alvo sofre mais dano de todo o grupo. */
const exposto = (value: number, durationMs: number): Effect => ({
  type: "debuff",
  stat: "danoRecebido",
  value,
  durationMs,
  targets: "alvo",
  group: SIGNATURE_GROUP.exposicao,
});

/** O Elixir de Batalha: o dano e a mana por segundo de quem toma. */
const elixir = (
  target: "aliado" | "grupo",
  damage: number,
  durationMs: number,
): Effect[] => [
  {
    type: "buff",
    target,
    stat: "dano",
    value: damage,
    durationMs,
    ...(target === "aliado" ? { pick: "maiorDano" as const } : {}),
  },
  {
    type: "buff",
    target,
    stat: "regenManaPct",
    value: 0.02,
    durationMs,
    ...(target === "aliado" ? { pick: "maiorDano" as const } : {}),
  },
];

const SKILLS: SkillContentV2[] = [
  {
    id: "fogo-alquimico",
    name: "Fogo Alquímico",
    cls: "alquimista",
    tier: 1,
    target: "sala inteira",
    text: "Gasta 1 Reagente; 65% ATQ em todos os inimigos e Queimando: 14% ATQ por segundo por 6 s.",
    cooldownMs: s(6),
    manaPct: 0.04,
    resourceCost: 1,
    impact: 5,
    ai: [SEMPRE],
    effects: [
      { type: "dano", parts: [fis(0.65)], targets: "area" },
      {
        type: "dot",
        element: "fisico",
        coefPerSec: 0.14,
        durationMs: s(6),
        targets: "area",
        kind: "queimadura",
      },
    ],
    forks: [
      fork(
        opt(
          "napalm",
          "Napalm",
          "A queimadura dura +4 s e acumula 2 vezes.",
          [ajusta(1, { durationMs: s(10), stacks: 2 })],
        ),
        opt(
          "frasco-de-gelo",
          "Frasco de Gelo",
          "No lugar de queimar, deixa os inimigos Gelados: 25% mais lentos por 6 s (metade no chefe).",
          [
            troca(1, {
              type: "estado",
              state: "gelado",
              durationMs: s(6),
              targets: "area",
            }),
            fixo({
              effects: [
                {
                  type: "debuff",
                  stat: "velocidade",
                  value: 0.25,
                  bossValue: 0.125,
                  durationMs: s(6),
                  targets: "area",
                  group: "gelado",
                },
              ],
            }),
          ],
        ),
      ),
      fork(
        opt(
          "reacao-em-cadeia",
          "Reação em Cadeia",
          "O inimigo que morre queimando explode: 45% ATQ em todos os outros.",
          [
            fixo({
              hooks: [
                {
                  on: "morteDot",
                  kind: "queimadura",
                  coef: 0.45,
                  element: "fisico",
                },
              ],
            }),
          ],
        ),
        opt(
          "fogo-grego",
          "Fogo Grego",
          "Alvo único: 150% ATQ, e a queimadura vale o dobro.",
          [
            troca(0, { type: "dano", parts: [fis(1.5)] }),
            ajusta(1, { targets: "alvo" }),
            escala([1], "coefPerSec", 1, "dot"),
            ajusta(2, { targets: "alvo" }),
          ],
        ),
      ),
    ],
  },
  {
    id: "tonico",
    name: "Tônico",
    cls: "alquimista",
    tier: 1,
    target: "aliado",
    text: "Arremessa 1 poção de vida do estoque dele no aliado que mais precisa: preparada por ele, vale 350% do valor dela e deixa 4% da vida máxima por segundo por 6 s. Não usa a recarga de poção de quem recebe. Duas cargas: a segunda fica para quem está em perigo. É para os outros: ele bebe do próprio cinto, e sozinho o Tônico não sai.",
    cooldownMs: s(6),
    manaPct: 0.02,
    charges: 2,
    needsAlly: true,
    ai: [PRECISA_CURA],
    effects: [
      {
        type: "pocao",
        target: "aliado",
        mult: 3.5,
        hot: { pctMaxHpPerSec: 0.04, durationMs: s(6) },
      },
    ],
    forks: [
      fork(
        opt(
          "tonico-duradouro",
          "Tônico Duradouro",
          "A recuperação que o Tônico deixa passa a 7% da vida máxima por segundo.",
          [ajusta(0, { hot: { pctMaxHpPerSec: 0.07, durationMs: s(6) } })],
        ),
        opt(
          "estimulante",
          "Estimulante",
          "Quem recebe recupera 15% da mana e fica com a recarga de poção zerada.",
          [ajusta(0, { manaPct: 0.15, resetPotion: true })],
        ),
      ),
      fork(
        opt("dose-dupla", "Dose Dupla", "450% do valor da poção.", [
          valor(0, "mult", 1),
        ]),
        opt(
          "borrifar",
          "Borrifar",
          "150% do valor no grupo inteiro, com uma poção só; a recuperação vai pela metade.",
          [
            ajusta(0, { target: "grupo", mult: 1.5 }),
            ia(aliados(2, 0.75)),
          ],
        ),
      ),
    ],
  },
  {
    id: "antidoto",
    name: "Antídoto",
    cls: "alquimista",
    tier: 1,
    target: "aliado",
    text: "Gasta 1 Reagente; tira 1 efeito negativo de um aliado e dá 30% de resistência a efeitos por 8 s.",
    cooldownMs: s(8),
    manaPct: 0.03,
    resourceCost: 1,
    ai: [ALIADO_AMALDICOADO],
    effects: [
      { type: "purificar", target: "aliado", count: 1, seek: true },
      {
        type: "buff",
        target: "aliado",
        stat: "resistenciaEfeitos",
        value: 0.3,
        durationMs: s(8),
      },
    ],
    forks: [
      fork(
        opt(
          "vacina",
          "Vacina",
          "Por 20 s, o próximo efeito negativo de chefe em quem recebeu não pega.",
          [
            fixo({
              effects: [
                { type: "vacina", target: "aliado", durationMs: s(20) },
              ],
            }),
          ],
        ),
        opt(
          "panaceia",
          "Panaceia",
          "Tira todos os efeitos negativos; a recarga passa a 16 s.",
          [ajusta(0, { count: 99 }), naSkill({ cooldownMs: s(16) })],
        ),
      ),
      fork(
        opt("soro", "Soro", "Vale no grupo inteiro.", [
          ajusta(0, { target: "grupo" }),
          ajusta(1, { target: "grupo" }),
          ajusta(2, { target: "grupo" }),
        ]),
        opt(
          "contraveneno",
          "Contraveneno",
          "Cada efeito tirado cura 3% da vida máxima de quem o tinha.",
          [ajusta(0, { healPct: 0.03 })],
        ),
      ),
    ],
  },
  {
    id: "frasco-de-acido",
    name: "Frasco de Ácido",
    cls: "alquimista",
    tier: 2,
    target: "alvo único",
    text: "Gasta 2 Reagentes; 120% ATQ e deixa o alvo Corroído. Exposição: o alvo sofre +8% de dano de todo o grupo por 20 s.",
    cooldownMs: s(24),
    manaPct: 0.075,
    resourceCost: 2,
    impact: 15,
    signature: "exposicao",
    supportRank: true,
    ai: [SEMPRE],
    effects: [
      { type: "dano", parts: [fis(1.2)] },
      exposto(0.08, s(20)),
      { type: "estado", state: "corroido", durationMs: s(20), targets: "alvo" },
    ],
    forks: [
      fork(
        opt(
          "acido-persistente",
          "Ácido Persistente",
          "6% no lugar de 8%, mas dura até o próximo Frasco de Ácido.",
          [
            ajusta(1, { value: 0.06, durationMs: s(26) }),
            ajusta(2, { durationMs: s(26) }),
          ],
        ),
        opt("agua-regia", "Água-Régia", "12% por 8 s.", [
          ajusta(1, { value: 0.12, durationMs: s(8) }),
          ajusta(2, { durationMs: s(8) }),
        ]),
      ),
      fork(
        opt(
          "corrosao",
          "Corrosão",
          "Enquanto a Exposição vale, o alvo fica com −15% de DEF e de MDEF.",
          [
            junto(1, {
              type: "debuff",
              stat: "defesa",
              value: 0.15,
              durationMs: 0,
              targets: "alvo",
            }),
            junto(1, {
              type: "debuff",
              stat: "defesaMagica",
              value: 0.15,
              durationMs: 0,
              targets: "alvo",
            }),
          ],
        ),
        opt(
          "derreter",
          "Derreter",
          "No chefe com Carapaça, o frasco conta como a quebra que a derruba.",
          [fixo({ hooks: [{ on: "derrete" }] })],
        ),
      ),
    ],
  },
  {
    id: "catalisar",
    name: "Catalisar",
    cls: "alquimista",
    tier: 2,
    target: "alvo único",
    text: "Gasta 2 Reagentes; os DoTs que estão no alvo, de qualquer aliado, causam na hora 30% do que faltava e continuam.",
    cooldownMs: s(15),
    manaPct: 0.05,
    resourceCost: 2,
    impact: 10,
    ai: [COM_DOT],
    effects: [{ type: "catalisar", pct: 0.3 }],
    forks: [
      fork(
        opt("detonar", "Detonar", "60% do que faltava; os DoTs acabam.", [
          ajusta(0, { pct: 0.6, consume: true }),
        ]),
        opt(
          "acelerar",
          "Acelerar",
          "No lugar do dano na hora, por 6 s os DoTs dele no alvo valem o dobro e os dos aliados, +25%.",
          // D110: o bônus inteiro nos DoTs do grupo punha o Alquimista 20% à frente de um dano puro.
          [ajusta(0, { accel: { mult: 2, ms: s(6), allies: 0.25 } })],
        ),
      ),
      fork(
        opt(
          "reacao-instavel",
          "Reação Instável",
          "+5% por estado diferente no alvo.",
          [ajusta(0, { perState: 0.05 })],
        ),
        opt(
          "catalise-benigna",
          "Catálise Benigna",
          "Vale também nas curas contínuas dos aliados: elas adiantam a mesma fração e continuam.",
          [ajusta(0, { hots: true })],
        ),
      ),
    ],
  },
  {
    id: "elixir-de-batalha",
    name: "Elixir de Batalha",
    cls: "alquimista",
    tier: 3,
    target: "aliado",
    text: "Gasta 3 Reagentes; o aliado que mais causa dano ganha +15% de dano e 2% da mana por segundo por 10 s.",
    cooldownMs: s(30),
    manaPct: 0.06,
    resourceCost: 3,
    ai: [SEMPRE],
    effects: elixir("aliado", 0.15, s(10)),
    forks: [
      fork(
        opt(
          "elixir-do-gigante",
          "Elixir do Gigante",
          "Vai no tanque: +20% de vida máxima e +30% de ameaça, no lugar do dano.",
          [
            troca(0, {
              type: "buff",
              target: "aliado",
              stat: "hpMaxPct",
              value: 0.2,
              durationMs: s(10),
              pick: "tanque",
            }),
            ajusta(1, { pick: "tanque" }),
            junto(0, {
              type: "buff",
              target: "aliado",
              stat: "ameaca",
              value: 0.3,
              durationMs: 0,
              pick: "tanque",
            }),
          ],
        ),
        opt("elixir-da-furia", "Elixir da Fúria", "+25% de dano, por 6 s.", [
          ajusta(0, { value: 0.25, durationMs: s(6) }),
          ajusta(1, { durationMs: s(6) }),
        ]),
      ),
      fork(
        opt("rodada", "Rodada", "Metade do valor, no grupo inteiro.", [
          escala("todos", "value", -0.5, "buff"),
          ajusta(0, { target: "grupo" }),
          ajusta(1, { target: "grupo" }),
          ajusta(2, { target: "grupo" }),
        ]),
        opt(
          "efeito-colateral",
          "Efeito Colateral",
          "+10% a mais; quem tomou perde 2% da vida máxima por segundo enquanto dura (não morre disso).",
          [
            valor(0, "value", 0.1),
            depois(
              junto(0, {
                type: "buff",
                target: "aliado",
                stat: "sangria",
                value: 0.02,
                durationMs: 0,
                pick: "maiorDano",
              }),
            ),
          ],
        ),
      ),
    ],
  },
  {
    id: "transmutacao",
    name: "Transmutação",
    cls: "alquimista",
    tier: 3,
    target: "aliado",
    text: "20% da mana máxima do alquimista vai, ×1,5, para o aliado com menos mana.",
    cooldownMs: s(20),
    manaPct: 0,
    ai: [aliadoMp(0.5)],
    effects: [{ type: "transmutar", pct: 0.2, mult: 1.5, target: "menorMp" }],
    forks: [
      fork(
        opt(
          "sangue-em-ouro",
          "Sangue em Ouro",
          "Sem mana, paga com a mesma fração da vida (não morre disso).",
          [ajusta(0, { fromHp: true })],
        ),
        opt("circulacao", "Circulação", "Divide entre todos os aliados.", [
          ajusta(0, { target: "grupo" }),
        ]),
      ),
      fork(
        opt(
          "pedra-bruta",
          "Pedra Bruta",
          "Quem recebe ganha também recurso de classe: 20% do teto dele, pelo menos 1.",
          [ajusta(0, { resource: true })],
        ),
        opt(
          "reciclar",
          "Reciclar",
          "Por 10 s, cada poção bebida pelo grupo devolve 1 Reagente.",
          [ajusta(0, { recycleMs: s(10) })],
        ),
      ),
    ],
  },
  {
    id: "grande-obra",
    name: "Grande Obra",
    cls: "alquimista",
    tier: 4,
    target: "grupo",
    text: "Por 10 s as poções de vida do grupo não entram em recarga e toda poção bebida vale +25%. Pede um aliado vivo: sozinho não sai.",
    cooldownMs: s(60),
    manaPct: 0.08,
    needsAlly: true,
    ai: [aliado(0.35), aliados(2, 0.55)],
    effects: [
      {
        type: "buff",
        target: "grupo",
        stat: "pocaoSemRecarga",
        value: 1,
        durationMs: s(10),
      },
      {
        type: "buff",
        target: "grupo",
        stat: "pocaoValor",
        value: 0.25,
        durationMs: s(10),
      },
    ],
    forks: [
      fork(
        opt(
          "elixir-da-vida",
          "Elixir da Vida",
          "No lugar disso: por 10 s, o primeiro golpe fatal no grupo deixa o herói com 25% da vida.",
          [
            troca(0, {
              type: "anjo",
              group: true,
              hpPct: 0.25,
              durationMs: s(10),
            }),
            remove(1),
          ],
        ),
        opt(
          "banquete",
          "Banquete",
          "Dura 15 s e vale também para a poção de mana.",
          [
            ajusta(0, { value: 2, durationMs: s(15) }),
            ajusta(1, { durationMs: s(15) }),
          ],
        ),
      ),
      fork(
        opt(
          "ouro-potavel",
          "Ouro Potável",
          "As poções bebidas enquanto dura não saem do estoque.",
          [
            junto(0, {
              type: "buff",
              target: "grupo",
              stat: "pocaoGratis",
              value: 1,
              durationMs: 0,
            }),
          ],
        ),
        opt(
          "obra-prima",
          "Obra-Prima",
          "Ao acabar, cada aliado ganha 5 s de Elixir de Batalha: +15% de dano e 2% da mana por segundo.",
          [
            junto(0, {
              type: "depois",
              durationMs: 0,
              effects: elixir("grupo", 0.15, s(5)),
            }),
          ],
        ),
      ),
    ],
  },
];

const BOTICARIO: TrackDef = {
  id: "boticario",
  name: "Boticário",
  cls: "alquimista",
  text: "Sustento por poção.",
  goal: "curar",
  fundamentals: [
    node(
      "boticario-arremesso",
      "Braço Firme",
      "+4% no valor das poções arremessadas.",
      [soma({ potionThrow: 0.04 })],
    ),
    node(
      "boticario-cinto",
      "Cinto Cheio",
      "As poções dele recarregam 5% mais rápido.",
      [soma({ potionHaste: 0.05 })],
    ),
    node("boticario-tonico", "Mão Pronta", "−1,5% de recarga do Tônico.", [
      nasSkills(["tonico"], [corte(0.015)]),
    ]),
    node("boticario-vida", "Corpo Curtido", "+2% de vida.", [
      stat("hp", 0.02),
    ]),
  ],
  notables: [
    node(
      "mao-certa",
      "Mão Certa",
      "A poção arremessada em quem está abaixo de 40% da vida vale +20%.",
      [talento({ potionLow: { below: 0.4, value: 0.2 } })],
    ),
    node(
      "farmacia-de-campo",
      "Farmácia de Campo",
      "Os aliados bebem as próprias poções com +30% de valor e −30% de recarga.",
      [talento({ potionAura: { value: 0.3, cooldown: 0.3 } })],
    ),
    node(
      "destilar",
      "Destilar",
      "A cada 10 Reagentes gastos, a próxima poção de vida que ele usa, bebida ou arremessada, não sai do estoque.",
      [talento({ distill: { every: 10 } })],
    ),
    node(
      "receita-da-casa",
      "Receita da Casa",
      "A poção arremessada em quem tem cura contínua ou escudo de outro herói vale +15%.",
      [talento({ potionSynergy: 0.15 })],
    ),
  ],
  special: node(
    "juramento-do-boticario",
    "Juramento do Boticário",
    "O Tônico ganha uma terceira carga e leva junto uma poção de mana para o aliado com menos mana (abaixo de 70%). Preço: as skills dele causam −50% de dano.",
    [
      nasSkills(["tonico"], [naSkill({ charges: 3 })]),
      talento({ throwMana: true, skillCut: 0.5 }),
    ],
  ),
  final: node(
    "panaceia-viva",
    "Panaceia Viva",
    "Uma vez por luta, quando um herói cai abaixo de 20% da vida, sai sozinho um Tônico de 200% que não gasta poção.",
    [talento({ autoTonic: { below: 0.2, mult: 2 } })],
  ),
};

const CORROSIVO: TrackDef = {
  id: "corrosivo",
  name: "Corrosivo",
  cls: "alquimista",
  text: "Debuff e catálise.",
  goal: "dano",
  fundamentals: [
    node(
      "corrosivo-duracao",
      "Mistura Estável",
      "+3% de duração dos debuffs e dos estados que ele põe.",
      [soma({ debuffTime: 0.03 })],
    ),
    node(
      "corrosivo-estado",
      "Olho Clínico",
      "+3% de dano em alvo com algum estado.",
      [soma({ vsStated: 0.03 })],
    ),
    node("corrosivo-poder", "Dose Forte", "+2% de ATQ e de MATQ.", [
      stat("atk", 0.02),
      stat("matk", 0.02),
    ]),
    node("corrosivo-impacto", "Frasco Pesado", "+3% de impacto na Postura.", [
      stat("impact", 0.03),
    ]),
  ],
  notables: [
    node(
      "acido-que-come",
      "Ácido que Come",
      "O inimigo Corroído causa −6% de dano.",
      [talento({ stateWeak: { state: "corroido", value: 0.06 } })],
    ),
    node(
      "reagente-volatil",
      "Reagente Volátil",
      "Catalisar devolve 1 Reagente por estado diferente no alvo, até 2.",
      [nasSkills(["catalisar"], [ajusta(0, { refund: 1, refundMax: 2 })])],
    ),
    node(
      "mistura",
      "Mistura",
      "O Fogo Alquímico em alvo Corroído passa o Corroído, com a Exposição dele, para os outros inimigos que atinge.",
      [
        nasSkills(
          ["fogo-alquimico"],
          [
            fixo({
              hooks: [
                { on: "espalha", state: "corroido", src: "frasco-de-acido" },
              ],
            }),
          ],
        ),
      ],
    ),
    node(
      "ponto-de-fusao",
      "Ponto de Fusão",
      "Cada estado diferente no alvo, até 4, faz ele sofrer +2% de dano de todo o grupo.",
      [talento({ stateMelt: { per: 0.02, max: 4 } })],
    ),
  ],
  special: node(
    "toxicologia",
    "Toxicologia",
    "Os DoTs que os aliados põem em alvo Corroído duram +30%. Preço: o Tônico e o Antídoto não saem, mesmo num slot.",
    [talento({ corrodedDots: 0.3 }), semSkill("tonico", "antidoto")],
  ),
  final: node(
    "solvente-universal",
    "Solvente Universal",
    "Quando a Postura de um inimigo quebra, o Catalisar fica pronto, e o primeiro em cada janela de alvo Vulnerável sai sem gastar Reagentes.",
    [
      nasSkills(
        ["catalisar"],
        [naSkill({ vulnerable: { ready: true, free: true } })],
      ),
    ],
  ),
};

const BOMBARDEIRO: TrackDef = {
  id: "bombardeiro",
  name: "Bombardeiro",
  cls: "alquimista",
  text: "Área, autossuficiente.",
  goal: "dano",
  fundamentals: [
    node("bombardeiro-area", "Carga Larga", "+3% de dano em área.", [
      soma({ areaBonus: 0.03 }),
    ]),
    node("bombardeiro-poder", "Pólvora Fina", "+2% de ATQ e de MATQ.", [
      stat("atk", 0.02),
      stat("matk", 0.02),
    ]),
    node(
      "bombardeiro-velocidade",
      "Mãos Ligeiras",
      "+2% de velocidade de ataque.",
      [stat("attackSpeed", 0.02)],
    ),
    node("bombardeiro-vida", "Couro Chamuscado", "+3% de vida.", [
      stat("hp", 0.03),
    ]),
  ],
  notables: [
    node(
      "maos-cheias",
      "Mãos Cheias",
      "O golpe básico crítico dá 1 Reagente a mais.",
      [ganho("critico", { add: 1 })],
    ),
    node(
      "estilhacos",
      "Estilhaços",
      "O Fogo Alquímico deixa todos os inimigos Sangrando: 7% ATQ por segundo por 6 s.",
      [
        nasSkills(
          ["fogo-alquimico"],
          [
            fixo({
              effects: [
                {
                  type: "dot",
                  element: "fisico",
                  coefPerSec: 0.07,
                  durationMs: s(6),
                  targets: "area",
                  kind: "sangramento",
                },
              ],
            }),
          ],
        ),
      ],
    ),
    node("pavio-curto", "Pavio Curto", "O Fogo Alquímico tem duas cargas.", [
      nasSkills(["fogo-alquimico"], [naSkill({ charges: 2 })]),
    ]),
    node(
      "terra-arrasada",
      "Terra Arrasada",
      "O inimigo com a queimadura dele causa −6% de dano.",
      [talento({ burnWeaken: 0.06 })],
    ),
  ],
  special: node(
    "pirotecnico",
    "Pirotécnico",
    "+30% de dano em área, e 5% do dano de fogo vira vida, até 1% da vida máxima por segundo. Preço: as poções que ele bebe perdem os +30% do Mestre das Poções, o Antídoto e o Elixir de Batalha custam o dobro de Reagentes, e o Tônico passa a custar 2.",
    [
      soma({ areaBonus: 0.3 }),
      talento({ fireLeech: { ofDamage: 0.05, perSecond: 0.01 } }),
      soma({ potionSelf: -0.3 }),
      nasSkills(["antidoto"], [somaNaSkill({ resourceCost: 1 })]),
      nasSkills(["elixir-de-batalha"], [somaNaSkill({ resourceCost: 3 })]),
      nasSkills(["tonico"], [somaNaSkill({ resourceCost: 2 })]),
    ],
  ),
  final: node(
    "grande-explosao",
    "Grande Explosão",
    "Com 6 Reagentes, o Fogo Alquímico gasta todos: +40% de dano por Reagente, e os DoTs dele em quem o fogo atinge saem de uma vez.",
    [talento({ fullDump: { skill: "fogo-alquimico", perPoint: 0.4 } })],
  ),
};

/**
 * As builds recomendadas (ficha 08b, "Builds de exemplo"), sem ponto morto para os slots de cada uma
 * (`inert.test.ts`). Os índices são os da ordem dos nós na trilha.
 */
const PLANS: ClassKit["plans"] = [
  {
    id: "boticario",
    name: "Boticário",
    text: "Sustenta um grupo sem curandeiro de magia, com as poções do próprio estoque. Gasta ouro a cada corrida, e não tem resgate grande nem reviver.",
    wield: "escudo",
    family: "adaga",
    forSlots: ["antidoto", "grande-obra"],
    slots: ["tonico", "frasco-de-acido", "grande-obra", "antidoto"],
    forks: {
      "fogo-alquimico": ["a", "a"],
      tonico: ["a", "a"],
      antidoto: ["a", "a"],
      "frasco-de-acido": ["a", "a"],
      catalisar: ["a", "a"],
      "elixir-de-batalha": ["b", "a"],
      transmutacao: ["b", "b"],
      "grande-obra": ["b", "a"],
    },
    tracks: [
      // Sem outro suporte no grupo a Receita da Casa não dá nada: fica de fora.
      {
        track: "boticario",
        f: [0, 2, 1, 3],
        n: [0, 1, 2],
        special: true,
        final: true,
      },
      // Sem Catalisar nem Fogo Alquímico no slot, o Reagente Volátil e a Mistura ficam de fora; com
      // o Ácido Persistente a duração não conta, e o Frasco quebra a Postura no mesmo arremesso com
      // ou sem o impacto a mais: o que sobra na trilha é dano.
      { track: "corrosivo", f: [1, 2], n: [0] },
      // Vida, dano e mais Reagentes (o Antídoto e o Frasco saem mais vezes).
      { track: "bombardeiro", f: [3, 1, 2], n: [0] },
    ],
  },
  {
    id: "corrosivo",
    name: "Corrosivo",
    text: "Segundo suporte dos grupos de dano contínuo: Exposição, Carapaça derretida e os DoTs do grupo valendo mais. Com a Toxicologia não cura ninguém.",
    wield: "duasMaos",
    family: "besta",
    forSlots: ["catalisar", "elixir-de-batalha"],
    slots: [
      "frasco-de-acido",
      "catalisar",
      "fogo-alquimico",
      "elixir-de-batalha",
    ],
    forks: {
      "fogo-alquimico": ["a", "a"],
      tonico: ["a", "a"],
      antidoto: ["a", "a"],
      "frasco-de-acido": ["b", "b"],
      // D110: o Acelerar. O Detonar encerra os DoTs dos aliados, e o grupo de DoT andava mais
      // devagar com ele do que com um mago no lugar.
      catalisar: ["b", "a"],
      "elixir-de-batalha": ["b", "a"],
      transmutacao: ["b", "a"],
      "grande-obra": ["b", "b"],
    },
    tracks: [
      {
        track: "corrosivo",
        f: [1, 2, 0, 3],
        n: [0, 1, 2, 3],
        special: true,
        final: true,
      },
      // Os 29 pontos que sobram: os Estilhaços (mais um DoT para o Catalisar cobrar) e vida. A
      // Terra Arrasada pede 30 pontos na trilha; com as Mãos Cheias ele passava do mago como quinto
      // do grupo no topo (114 s contra 122 s na Masmorra 490), e ele é o segundo suporte.
      { track: "bombardeiro", f: [1, 0, 3, 2], n: [1] },
      { track: "boticario", f: [3], n: [] },
    ],
  },
  {
    id: "bombardeiro-solo",
    name: "Bombardeiro solo",
    text: "Caçadas e salas cheias: queima, detona e se segura com a própria poção. No grupo rende perto de um dano puro e ajuda menos que um suporte.",
    wield: "escudo",
    family: "adaga",
    forSlots: ["fogo-alquimico"],
    // Sozinho o Tônico e a Grande Obra não saem (são para os outros): o quarto slot é o Elixir.
    slots: [
      "fogo-alquimico",
      "catalisar",
      "frasco-de-acido",
      "elixir-de-batalha",
    ],
    forks: {
      "fogo-alquimico": ["a", "b"],
      tonico: ["b", "a"],
      antidoto: ["b", "b"],
      "frasco-de-acido": ["a", "a"],
      catalisar: ["b", "a"],
      "elixir-de-batalha": ["b", "b"],
      transmutacao: ["a", "b"],
      "grande-obra": ["b", "a"],
    },
    tracks: [
      {
        track: "bombardeiro",
        f: [1, 0, 3, 2],
        n: [0, 1, 2, 3],
        special: true,
        final: true,
      },
      // O que sobra vai no Corrosivo, que os slots dele já usam (o Ácido e o Catalisar), e no que
      // o Boticário tem para quem bebe sozinho: a recarga da poção e a vida.
      { track: "corrosivo", f: [1, 2], n: [0, 1] },
      { track: "boticario", f: [1, 3], n: [] },
    ],
  },
];

export const ALQUIMISTA_KIT: ClassKit = {
  cls: "alquimista",
  resource: {
    id: "reagentes",
    name: "Reagentes",
    text: "0 a 6: +1 a cada 2 golpes básicos de adaga que acertam; a besta e o cetro, mais lentos, ganham mais por golpe, e por minuto dá o mesmo. Os frascos gastam de 1 a 3. Não se perdem entre as salas.",
    max: 6,
    start: 0,
    carryPct: 1,
    gain: [{ on: "golpe", value: 1 / 2 }],
    // D110: o ganho é pelo tempo da arma. Por golpe, só a adaga enchia a barra para a Grande Explosão.
    hitPace: 1.3,
  },
  passives: [
    {
      id: "mestre-das-pocoes",
      name: "Mestre das Poções",
      text: "As poções que ele mesmo bebe valem +30% e recarregam 50% mais rápido.",
    },
    {
      id: "mao-de-arremesso",
      name: "Mão de Arremesso",
      text: "O ATQ dele vem da Destreza com qualquer arma: o frasco é arremessado.",
    },
    {
      id: "catalise",
      name: "Catálise",
      text: "As skills dele leem os estados do alvo: cada tipo de dano contínuo, Corroído, Gelado, Marcado, Julgado, lento, atordoado e Vulnerável.",
    },
  ],
  innate: [talento({ potionSelf: 0.3, potionHaste: 0.5 })],
  skills: SKILLS,
  tracks: [BOTICARIO, CORROSIVO, BOMBARDEIRO],
  plans: PLANS,
  solo: "bombardeiro-solo",
};
