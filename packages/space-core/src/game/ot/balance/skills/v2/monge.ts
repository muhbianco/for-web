import type { Condition, Effect } from "../../combat/types.ts";
import {
  CHEFE_PREPARANDO,
  PERDI_AGGRO,
  SEMPRE,
  SENDO_ALVO,
  fis,
  fixo,
  inimigos,
  meuHp,
  s,
  valor,
} from "../dsl.ts";
import {
  ajusta,
  ajustaGancho,
  fork,
  ganho,
  ia,
  junto,
  naSkill,
  nasSkills,
  node,
  opt,
  porPonto,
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
 * Monge, o punho que não cai (ficha 08a): não diminui o golpe, desvia ou adia. A vida dele não
 * despenca; acumula uma dívida que ele apaga com Chi. Os números são os da ficha, a calibrar no
 * motor; o que a ficha não diz (recargas, custos, impacto) e os desvios dela estão no D101
 * (`99-lacunas.md`).
 */

const chi = (min: number): Condition => ({ kind: "recurso", min });

/**
 * A dívida que faz o monge gastar Chi para apagar: acima de 30% da vida máxima (a de um Golpe
 * Pesado) ou, com o Chi cheio, acima de 10%. Apagar dívida pequena gasta o Chi que o golpe grande
 * vai pedir: medido na Masmorra 70, era o que o derrubava.
 */
const DIVIDA_ALTA: Condition = { kind: "divida", pct: 0.3, full: 0.1 };

/** A Exposição do Ponto de Pressão: o alvo sofre mais dano de todo o grupo. */
const exposto = (value: number, durationMs: number): Effect => ({
  type: "debuff",
  stat: "danoRecebido",
  value,
  durationMs,
  targets: "alvo",
  group: SIGNATURE_GROUP.exposicao,
});

/** O alvo está Vulnerável (sem barra de Postura na sala não há o que esperar, e vale sempre). */
const NA_QUEBRA: Condition = { kind: "chefeVulneravel" };
/** Só com o alvo Vulnerável de verdade. */
const SO_NA_QUEBRA: Condition = { kind: "chefeVulneravel", strict: true };

const SKILLS: SkillContentV2[] = [
  {
    id: "palma-de-ferro",
    name: "Palma de Ferro",
    cls: "monge",
    tier: 1,
    target: "alvo único",
    text: "140% ATQ; provoca o alvo por 4 s; conta 2 golpes para o Chi; bate na Postura.",
    cooldownMs: s(8),
    manaPct: 0.04,
    threatMult: 1.6,
    resourceHits: 2,
    impact: 10,
    ai: [SEMPRE],
    effects: [
      { type: "dano", parts: [fis(1.4)] },
      { type: "provocar", durationMs: s(4), scope: "alvo" },
    ],
    forks: [
      fork(
        opt("palma-ecoante", "Palma Ecoante", "Acerta mais um inimigo.", [
          valor(0, "jumps", 1),
        ]),
        opt(
          "golpe-no-centro",
          "Golpe no Centro",
          "+50% de impacto na Postura.",
          [somaNaSkill({ impact: 5 })],
        ),
      ),
      fork(
        opt(
          "sequencia",
          "Sequência",
          "3 golpes de 55% do ATQ; conta 3 golpes para o Chi.",
          [
            ajusta(0, { parts: [fis(0.55)], hits: 3 }),
            naSkill({ resourceHits: 3 }),
          ],
        ),
        opt(
          "palma-pesada",
          "Palma Pesada",
          "1 golpe de 190% do ATQ; conta 1 golpe só para o Chi.",
          [ajusta(0, { parts: [fis(1.9)] }), naSkill({ resourceHits: 1 })],
        ),
      ),
    ],
  },
  {
    id: "postura-do-salgueiro",
    name: "Postura do Salgueiro",
    cls: "monge",
    tier: 1,
    target: "próprio",
    text: "+20% de esquiva por 8 s.",
    cooldownMs: s(16),
    manaPct: 0.05,
    supportRank: true,
    ai: [SENDO_ALVO],
    effects: [
      {
        type: "buff",
        target: "proprio",
        stat: "esquiva",
        value: 0.2,
        durationMs: s(8),
      },
    ],
    forks: [
      fork(
        opt(
          "desviar-e-devolver",
          "Desviar e Devolver",
          "Com a skill num slot, cada esquiva contra-ataca com 80% do ATQ.",
          [
            fixo({
              hooks: [
                {
                  on: "esquiva",
                  chance: 1,
                  effects: [{ type: "dano", parts: [fis(0.8)] }],
                },
              ],
            }),
          ],
        ),
        opt(
          "raiz-firme",
          "Raiz Firme",
          "Troca a esquiva por +15% de Dano Adiado enquanto dura.",
          [
            troca(0, {
              type: "buff",
              target: "proprio",
              stat: "adiamento",
              value: 0.15,
              durationMs: s(8),
            }),
          ],
        ),
      ),
      fork(
        opt(
          "fluir",
          "Fluir",
          "Enquanto dura, cada esquiva dá 2 de Chi, sem o limite de 1 por segundo.",
          [
            junto(0, {
              type: "buff",
              target: "proprio",
              stat: "recursoEsquiva",
              value: 1,
              durationMs: 0,
            }),
          ],
        ),
        opt(
          "sombra-que-danca",
          "Sombra que Dança",
          "Enquanto dura, 30% dos golpes em todos (Pulso, Talho, Conjuração) não o acertam.",
          [
            junto(0, {
              type: "buff",
              target: "proprio",
              stat: "esquivaArea",
              value: 0.3,
              durationMs: 0,
            }),
          ],
        ),
      ),
    ],
  },
  {
    id: "purgar-tormento",
    name: "Purgar Tormento",
    cls: "monge",
    tier: 1,
    target: "próprio",
    text: "Gasta 2 de Chi; apaga 50% da dívida do Dano Adiado.",
    cooldownMs: s(4),
    manaPct: 0.03,
    resourceCost: 2,
    ai: [DIVIDA_ALTA],
    effects: [{ type: "purga", pct: 0.5 }],
    forks: [
      fork(
        opt(
          "purga-completa",
          "Purga Completa",
          "Gasta 3 de Chi e apaga 80%.",
          [somaNaSkill({ resourceCost: 1 }), valor(0, "pct", 0.3)],
        ),
        opt(
          "transmutar-a-dor",
          "Transmutar a Dor",
          "25% do que apagou vira cura no monge.",
          [valor(0, "healPct", 0.25)],
        ),
      ),
      fork(
        opt(
          "eco-da-dor",
          "Eco da Dor",
          "50% do que apagou vira dano em todos os inimigos.",
          [valor(0, "burstPct", 0.5)],
        ),
        opt(
          "calma",
          "Calma",
          "−20% de dano recebido por 4 s depois da purga.",
          [
            fixo({
              effects: [
                {
                  type: "buff",
                  target: "proprio",
                  stat: "reducao",
                  value: 0.2,
                  durationMs: s(4),
                },
              ],
            }),
          ],
        ),
      ),
    ],
  },
  {
    id: "chute-giratorio",
    name: "Chute Giratório",
    cls: "monge",
    tier: 2,
    target: "sala inteira",
    text: "90% ATQ em todos os inimigos; gera 60% a mais de ameaça.",
    cooldownMs: s(10),
    manaPct: 0.06,
    threatMult: 1.6,
    ai: [inimigos(2)],
    effects: [{ type: "dano", parts: [fis(0.9)], targets: "area" }],
    forks: [
      fork(
        opt("tufao", "Tufão", "Provoca a sala por 2 s.", [
          fixo({
            effects: [{ type: "provocar", durationMs: s(2), scope: "sala" }],
          }),
        ]),
        opt(
          "rasteira",
          "Rasteira",
          "Lacaios e elites ficam 25% mais lentos por 4 s; bate na Postura.",
          [
            fixo({
              effects: [
                {
                  type: "debuff",
                  stat: "velocidade",
                  value: 0.25,
                  bossValue: 0,
                  durationMs: s(4),
                  targets: "area",
                },
              ],
            }),
            somaNaSkill({ impact: 10 }),
          ],
        ),
      ),
      fork(
        opt(
          "giro-continuo",
          "Giro Contínuo",
          "Cada inimigo atingido conta como um golpe para o Chi.",
          [
            fixo({
              hooks: [{ on: "porInimigo", healPctMaxHp: 0, resourceHits: 1 }],
            }),
          ],
        ),
        opt(
          "chute-voador",
          "Chute Voador",
          "Alvo único: 200% do ATQ; interrompe lacaio e elite por 1 s.",
          [
            troca(0, { type: "dano", parts: [fis(2)] }),
            fixo({
              effects: [
                { type: "atordoar", durationMs: s(1), targets: "alvo" },
              ],
            }),
            ia(SEMPRE),
          ],
        ),
      ),
    ],
  },
  {
    id: "ponto-de-pressao",
    name: "Ponto de Pressão",
    cls: "monge",
    tier: 2,
    target: "alvo único",
    text: "Exposição: o alvo sofre +8% de dano de todo o grupo por 20 s.",
    cooldownMs: s(24),
    manaPct: 0.075,
    signature: "exposicao",
    ai: [SEMPRE],
    effects: [exposto(0.08, s(20))],
    forks: [
      fork(
        opt(
          "meridianos",
          "Meridianos",
          "6% no lugar de 8%, mas dura até o próximo Ponto de Pressão.",
          [ajusta(0, { value: 0.06, durationMs: s(26) })],
        ),
        opt("cinco-pontos", "Cinco Pontos", "12% por 8 s.", [
          ajusta(0, { value: 0.12, durationMs: s(8) }),
        ]),
      ),
      fork(
        opt(
          "nervo-exposto",
          "Nervo Exposto",
          "Enquanto a Exposição vale, os críticos de todo o grupo no alvo causam +15%.",
          [
            junto(0, {
              type: "debuff",
              stat: "criticoDano",
              value: 0.15,
              durationMs: 0,
              targets: "alvo",
            }),
          ],
        ),
        opt(
          "paralisia",
          "Paralisia",
          "Enquanto a Exposição vale, o alvo ataca 8% mais devagar.",
          [
            junto(0, {
              type: "debuff",
              stat: "velocidade",
              value: 0.08,
              durationMs: 0,
              targets: "alvo",
            }),
          ],
        ),
      ),
    ],
  },
  {
    id: "interpor",
    name: "Interpor",
    cls: "monge",
    tier: 3,
    target: "aliado",
    text: "Por 8 s, o próximo golpe mirado num aliado que não é tanque vem para o monge, com −40%.",
    cooldownMs: s(20),
    manaPct: 0.05,
    ai: [{ kind: "aliadoAlvoAnunciado" }, PERDI_AGGRO],
    effects: [{ type: "interpor", durationMs: s(8), cut: 0.4, hits: 1 }],
    forks: [
      fork(
        opt("guarda-costas", "Guarda-Costas", "Desvia 2 golpes.", [
          valor(0, "hits", 1),
        ]),
        opt(
          "troca-de-lugar",
          "Troca de Lugar",
          "O golpe interceptado pode ser esquivado.",
          [ajusta(0, { dodge: true })],
        ),
      ),
      fork(
        opt(
          "mestre-e-discipulo",
          "Mestre e Discípulo",
          "O protegido causa +10% de dano por 6 s.",
          [ajusta(0, { allyDamage: 0.1, allyMs: s(6) })],
        ),
        opt(
          "contragolpe",
          "Contragolpe",
          "Devolve 150% do ATQ em quem bateu.",
          [ajusta(0, { counter: 1.5 })],
        ),
      ),
    ],
  },
  {
    id: "palma-trovejante",
    name: "Palma Trovejante",
    cls: "monge",
    tier: 3,
    target: "alvo único",
    text: "Gasta 3 de Chi; 260% ATQ; impacto muito alto na Postura; atordoa lacaio e elite por 2 s.",
    cooldownMs: s(5),
    manaPct: 0.03,
    resourceCost: 3,
    impact: 45,
    ai: [SEMPRE],
    effects: [
      { type: "dano", parts: [fis(2.6)] },
      { type: "atordoar", durationMs: s(2), targets: "alvo" },
    ],
    forks: [
      fork(
        opt(
          "onda-de-choque",
          "Onda de Choque",
          "60% do ATQ nos outros inimigos.",
          [
            fixo({
              effects: [
                { type: "dano", parts: [fis(0.6)], targets: "outros" },
              ],
            }),
          ],
        ),
        opt("dedo-de-aco", "Dedo de Aço", "Ignora 30% da DEF do alvo.", [
          ajusta(0, { penetration: 0.3 }),
        ]),
      ),
      fork(
        opt(
          "trovao-guardado",
          "Trovão Guardado",
          "+40% em alvo Vulnerável; ela passa a esperar 5 de Chi ou a quebra da Postura.",
          [
            fixo({
              hooks: [{ on: "bonus", when: "vulneravel", value: 0.4 }],
            }),
            ia(chi(5), NA_QUEBRA),
          ],
        ),
        opt(
          "quebra-montanhas",
          "Quebra-Montanhas",
          "+60% de impacto com o chefe preparando um golpe anunciado.",
          [fixo({ hooks: [{ on: "preparo", more: 0.6 }] })],
        ),
      ),
    ],
  },
  {
    id: "serenidade",
    name: "Serenidade",
    cls: "monge",
    tier: 4,
    target: "próprio",
    text: "Por 6 s o Chi não é gasto e todo golpe sofrido vira dívida do Dano Adiado.",
    cooldownMs: s(45),
    manaPct: 0.08,
    ai: [CHEFE_PREPARANDO, meuHp(0.4)],
    effects: [{ type: "serenidade", durationMs: s(6) }],
    forks: [
      fork(
        opt("vazio", "Vazio", "Ao acabar, apaga 40% da dívida.", [
          ajusta(0, { purge: 0.4 }),
        ]),
        opt(
          "tempestade-interior",
          "Tempestade Interior",
          "+30% de velocidade de ataque enquanto dura.",
          [
            junto(0, {
              type: "buff",
              target: "proprio",
              stat: "velocidadeAtaque",
              value: 0.3,
              durationMs: 0,
            }),
          ],
        ),
      ),
      fork(
        opt(
          "corpo-de-diamante",
          "Corpo de Diamante",
          "A dívida da Serenidade é paga em 12 s.",
          [ajusta(0, { paySeconds: 12 })],
        ),
        opt(
          "iluminacao",
          "Iluminação",
          "Ao ligar, o grupo recupera 10% da mana em 2 s.",
          [
            fixo({
              effects: [
                {
                  type: "buff",
                  target: "grupo",
                  stat: "regenManaPct",
                  value: 0.05,
                  durationMs: s(2),
                },
              ],
            }),
          ],
        ),
      ),
    ],
  },
];

const MONTANHA: TrackDef = {
  id: "montanha",
  name: "Montanha",
  cls: "monge",
  text: "Tanque de chefe por adiamento.",
  goal: "aguentar",
  fundamentals: [
    node("montanha-vida", "Corpo de Rocha", "+3% de vida.", [
      stat("hp", 0.03),
    ]),
    node(
      "montanha-adiamento",
      "Fôlego de Pedra",
      "+2% de Dano Adiado (30% → 40% no rank 5).",
      [soma({ stagger: { pct: 0.02 } })],
    ),
    node("montanha-mdef", "Mente Quieta", "+2% de MDEF.", [stat("mdef", 0.02)]),
    node("montanha-ameaca", "Presença", "+4% de ameaça.", [
      stat("threat", 0.04),
    ]),
  ],
  notables: [
    node("respiracao", "Respiração", "A dívida é paga em 8 s.", [
      soma({ stagger: { seconds: 2 } }),
    ]),
    node(
      "pele-de-pedra",
      "Pele de Pedra",
      "Do golpe maior que 25% da vida máxima, mais 15% vai para a dívida (60% → 75%).",
      [soma({ staggerBig: { extra: 0.15 } })],
    ),
    node(
      "meditacao-em-luta",
      "Meditação em Luta",
      "Purgar Tormento tem duas cargas.",
      [nasSkills(["purgar-tormento"], [naSkill({ charges: 2 })])],
    ),
    node(
      "divida-partilhada",
      "Dívida Partilhada",
      "A cura contínua que sobraria no monge apaga dívida.",
      [talento({ debtHot: 1 })],
    ),
  ],
  special: node(
    "inabalavel",
    "Inabalável",
    "+20% de Dano Adiado (60% com o Fôlego de Pedra cheio). Preço: o monge não esquiva mais.",
    [soma({ stagger: { pct: 0.2 } }), talento({ noDodge: true })],
  ),
  final: node(
    "montanha-imovel",
    "Montanha Imóvel",
    "Com a dívida acima de 30% da vida máxima, sofre −15% de dano e gera +50% de ameaça.",
    [talento({ debtGuard: { above: 0.3, cut: 0.15, threat: 0.5 } })],
  ),
};

const VENDAVAL: TrackDef = {
  id: "vendaval",
  name: "Vendaval",
  cls: "monge",
  text: "Esquiva e contra-ataque, autossuficiente.",
  goal: "dano",
  fundamentals: [
    node("vendaval-esquiva", "Pés Leves", "+2% de esquiva.", [
      stat("dodge", 0.02),
    ]),
    node("vendaval-fuga", "Corpo Solto", "+3% de Fuga.", [stat("flee", 0.03)]),
    node(
      "vendaval-velocidade",
      "Mãos de Vento",
      "+2% de velocidade de ataque.",
      [stat("attackSpeed", 0.02)],
    ),
    node("vendaval-critico", "Olho Vivo", "+2% de crítico.", [
      stat("crit", 0.02),
    ]),
  ],
  notables: [
    node(
      "passo-leve",
      "Passo Leve",
      "Depois de esquivar, o próximo golpe básico é crítico.",
      [talento({ dodgeCrit: true })],
    ),
    node(
      "golpes-rapidos",
      "Mãos Rápidas",
      "Chi a cada 2 golpes básicos, no lugar de 3.",
      [ganho("golpe", { mult: 1.5 })],
    ),
    node(
      "redemoinho-de-golpes",
      "Redemoinho de Golpes",
      "O contra-ataque do Desviar e Devolver acerta todos os inimigos.",
      [nasSkills(["postura-do-salgueiro"], [ajustaGancho(0, { all: true })])],
    ),
    node(
      "vento-a-favor",
      "Vento a Favor",
      "Com o Ímpeto valendo no grupo, o monge ganha o mesmo valor em velocidade de ataque.",
      [talento({ impetoHaste: true })],
    ),
  ],
  special: node(
    "intocavel",
    "Intocável",
    "+25% de esquiva, e o teto de esquiva do monge sobe de 60% para 75%. Preço: sem Dano Adiado, e cada golpe que entra causa +20%.",
    [
      stat("dodge", 0.25),
      talento({ dodgeCap: 0.75, noStagger: true, takenMore: 0.2 }),
    ],
  ),
  final: node(
    "mil-palmas",
    "Mil Palmas",
    "A cada 5 esquivas, a próxima Palma de Ferro bate 5 vezes.",
    [talento({ dodgeCombo: { every: 5, skill: "palma-de-ferro", hits: 5 } })],
  ),
};

const PUNHO_DE_FERRO: TrackDef = {
  id: "punho-de-ferro",
  name: "Punho de Ferro",
  cls: "monge",
  text: "Postura e dano.",
  goal: "quebrar",
  fundamentals: [
    node("punho-ataque", "Punho Cerrado", "+2% de ATQ.", [stat("atk", 0.02)]),
    node("punho-impacto", "Peso do Golpe", "+3% de impacto na Postura.", [
      stat("impact", 0.03),
    ]),
    node(
      "punho-critico",
      "Ponto Certo",
      "+3% no multiplicador de crítico.",
      [stat("critMult", 0.03)],
    ),
    node("punho-penetracao", "Dedos de Aço", "+1% de penetração.", [
      stat("penetration", 0.01),
    ]),
  ],
  notables: [
    node(
      "punho-carregado",
      "Punho Carregado",
      "+3% de dano por Chi guardado.",
      [porPonto("dano", 0.03)],
    ),
    node(
      "golpe-vital",
      "Golpe Vital",
      "A Palma Trovejante em alvo Vulnerável devolve 2 de Chi; ela passa a esperar 5 de Chi ou a quebra da Postura.",
      [
        nasSkills(
          ["palma-trovejante"],
          [
            fixo({ hooks: [{ on: "alvoVulneravel", resource: 2 }] }),
            ia(chi(5), NA_QUEBRA),
          ],
        ),
      ],
    ),
    node(
      "guarda-aberta",
      "Guarda Aberta",
      "Quando uma Postura quebra, o Ponto de Pressão volta sem recarga.",
      [
        nasSkills(
          ["ponto-de-pressao"],
          [naSkill({ vulnerable: { ready: true } })],
        ),
      ],
    ),
    node(
      "abrir-a-guarda",
      "Abrir a Guarda",
      "Quando é o monge que quebra a Postura, a janela de Vulnerável dura +2 s para o grupo (não soma com outro prolongamento).",
      [talento({ breakOwn: { seconds: 2 } })],
    ),
  ],
  special: node(
    "caminho-do-punho",
    "Caminho do Punho",
    "+25% de dano e de impacto. Preço: as provocações do monge não pegam, e a Palma de Ferro e o Chute Giratório deixam de gerar ameaça a mais.",
    [
      stat("damage2h", 0.25),
      stat("impact", 0.25),
      talento({ noTaunt: true }),
      nasSkills(
        ["palma-de-ferro", "chute-giratorio"],
        [naSkill({ threatMult: 1 })],
      ),
    ],
  ),
  final: node(
    "golpe-de-uma-polegada",
    "Golpe de Uma Polegada",
    "A Palma Trovejante espera 5 de Chi (ou o alvo Vulnerável), gasta tudo e causa +50% por ponto acima de 3; se quebrar a Postura, volta sem recarga.",
    [
      nasSkills(
        ["palma-trovejante"],
        [
          naSkill({ resourceDump: { above: 3, perPoint: 0.5 } }),
          ia(chi(5), SO_NA_QUEBRA),
          fixo({ hooks: [{ on: "quebra", reset: true }] }),
        ],
      ),
    ],
  ),
};

/**
 * As builds recomendadas (ficha 08a, "Builds de exemplo"), sem ponto morto para os slots de cada uma
 * (`inert.test.ts`). Os índices são os da ordem dos nós na trilha. Todas as armas do monge são de
 * duas mãos: o que escolhe a build é o que o herói tem nos slots.
 */
const PLANS: ClassKit["plans"] = [
  {
    id: "montanha",
    name: "Montanha",
    text: "Tanque de chefe: adia o golpe e apaga a dívida com Chi. Sem cura contínua no grupo a dívida o derruba, e ele não protege os aliados.",
    wield: "duasMaos",
    family: "bastao",
    forSlots: ["purgar-tormento", "serenidade"],
    slots: [
      "palma-de-ferro",
      "purgar-tormento",
      "serenidade",
      "ponto-de-pressao",
    ],
    forks: {
      "palma-de-ferro": ["b", "a"],
      "postura-do-salgueiro": ["b", "b"],
      "purgar-tormento": ["a", "b"],
      "chute-giratorio": ["a", "a"],
      "ponto-de-pressao": ["a", "b"],
      interpor: ["a", "a"],
      "palma-trovejante": ["b", "b"],
      serenidade: ["a", "a"],
    },
    tracks: [
      {
        track: "montanha",
        f: [1, 0, 2, 3],
        n: [0, 1, 2, 3],
        special: true,
        final: true,
      },
      // Sem a Palma Trovejante no slot, o Golpe Vital fica de fora.
      { track: "punho-de-ferro", f: [1, 0, 2, 3], n: [0, 2] },
      { track: "vendaval", f: [2], n: [] },
    ],
  },
  {
    id: "vendaval-solo",
    name: "Vendaval solo",
    text: "Caçadas e salas cheias: esquiva, contra-ataca e enche o Chi sozinho. Sem Dano Adiado, um Golpe Pesado o derruba: não é tanque de chefe.",
    wield: "duasMaos",
    family: "katar",
    forSlots: ["postura-do-salgueiro", "chute-giratorio"],
    slots: [
      "palma-de-ferro",
      "postura-do-salgueiro",
      "palma-trovejante",
      "chute-giratorio",
    ],
    forks: {
      "palma-de-ferro": ["a", "a"],
      "postura-do-salgueiro": ["a", "a"],
      "purgar-tormento": ["b", "a"],
      "chute-giratorio": ["b", "a"],
      "ponto-de-pressao": ["b", "a"],
      interpor: ["b", "b"],
      "palma-trovejante": ["a", "a"],
      serenidade: ["b", "b"],
    },
    tracks: [
      // Sozinho não há Ímpeto no grupo: o Vento a Favor fica de fora.
      {
        track: "vendaval",
        f: [0, 1, 2, 3],
        n: [0, 1, 2],
        special: true,
        final: true,
      },
      { track: "punho-de-ferro", f: [0, 2, 3, 1], n: [0, 1] },
      { track: "montanha", f: [0], n: [] },
    ],
  },
  {
    id: "guarda-costas",
    name: "Guarda-costas",
    text: "Segundo tanque: intercepta o golpe mirado, quebra a Postura e acende a Exposição. Com o Caminho do Punho não segura monstro nenhum: precisa do tanque principal.",
    wield: "duasMaos",
    family: "lanca",
    forSlots: ["interpor"],
    slots: [
      "palma-trovejante",
      "interpor",
      "ponto-de-pressao",
      "palma-de-ferro",
    ],
    forks: {
      "palma-de-ferro": ["b", "b"],
      "postura-do-salgueiro": ["b", "b"],
      "purgar-tormento": ["b", "b"],
      "chute-giratorio": ["b", "b"],
      "ponto-de-pressao": ["b", "a"],
      interpor: ["a", "a"],
      "palma-trovejante": ["b", "b"],
      serenidade: ["a", "a"],
    },
    tracks: [
      {
        track: "punho-de-ferro",
        f: [1, 0, 2, 3],
        n: [0, 1, 2, 3],
        special: true,
        final: true,
      },
      { track: "montanha", f: [1, 0, 2], n: [0, 1] },
      { track: "vendaval", f: [2], n: [] },
    ],
  },
];

export const MONGE_KIT: ClassKit = {
  cls: "monge",
  resource: {
    id: "chi",
    name: "Chi",
    text: "0 a 5: +1 a cada 3 golpes básicos que acertam e +1 ao esquivar (no máximo 1 por segundo). Não se perde entre as salas.",
    max: 5,
    start: 0,
    carryPct: 1,
    gain: [
      { on: "golpe", value: 1 / 3 },
      { on: "esquiva", value: 1, everyMs: 1000 },
    ],
  },
  passives: [
    {
      id: "dano-adiado",
      name: "Dano Adiado",
      text: "30% de cada golpe sofrido não entra na hora: vira dívida, paga em 6 s (a segunda barra sobre a vida); do golpe maior que 25% da vida máxima, 60%. Não diminui o total, espalha.",
    },
    {
      id: "corpo-leve",
      name: "Corpo Leve",
      text: "+15% de esquiva.",
    },
  ],
  // O golpe grande: sem os 60%, o Golpe Pesado (certeiro, e com armadura leve) tirava 88% da vida
  // do monge de uma vez na Masmorra 70, e o trio de farm não vencia nenhuma de 8 corridas.
  innate: [
    talento({
      stagger: { pct: 0.3, seconds: 6 },
      staggerBig: { above: 0.25, extra: 0.3 },
    }),
    stat("dodge", 0.15),
  ],
  skills: SKILLS,
  tracks: [MONTANHA, VENDAVAL, PUNHO_DE_FERRO],
  plans: PLANS,
  solo: "vendaval-solo",
};
