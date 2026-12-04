import type { Effect } from "../../combat/types.ts";
import {
  SEMPRE,
  SENDO_ALVO,
  SO_EM_CHEFE,
  aliado,
  duracao,
  fixo,
  inimigos,
  mag,
  meuHp,
  potencia,
  recarga,
  s,
} from "../dsl.ts";
import {
  ajusta,
  conjuraEscola,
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
  remove,
  semEscola,
  semSkill,
  sequencia,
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
 * Mago, o arcanista (ficha 08c): cada magia tem um elemento, e a terceira seguida do mesmo sai
 * Sobrecarregada (a Sintonia). O traço não é dano: é o Véu de Mana (D76). Os números de dano são
 * 75% dos da ficha: é o que deixa o mago real de hoje sem perder ao migrar (a régua nova, D88);
 * a primeira medida e os desvios da ficha estão no D84 (`99-lacunas.md`).
 */

const TODAS = [
  "seta-arcana",
  "explosao-de-fogo",
  "lanca-de-gelo",
  "escudo-de-mana",
  "convergencia-arcana",
  "nevasca",
  "raio-em-cadeia",
  "meteoro",
];

/** As skills que podem pôr Gelado (o Meteoro, só como Cometa) e as que podem pôr Queimando. */
const DE_GELO = ["lanca-de-gelo", "nevasca", "meteoro"];
const DE_FOGO = ["explosao-de-fogo", "meteoro"];

/** O grupo do debuff de lentidão que vem com o Gelado: de várias fontes, vale a mais forte. */
const GELADO = "gelado";

const impeto = (value: number, durationMs: number, aura = false): Effect => ({
  type: "buff",
  target: "grupo",
  stat: "dano",
  value,
  durationMs,
  ...(aura ? { aura: true } : {}),
  group: SIGNATURE_GROUP.impeto,
});

/** O Gelado: o estado e a lentidão que vem com ele (metade no chefe). */
const gelado = (
  durationMs: number,
  targets: "alvo" | "area",
  slow = 0.2,
): Effect[] => [
  { type: "estado", state: "gelado", durationMs, targets },
  {
    type: "debuff",
    stat: "velocidade",
    value: slow,
    bossValue: slow / 2,
    durationMs,
    targets,
    group: GELADO,
  },
];

const SKILLS: SkillContentV2[] = [
  {
    id: "seta-arcana",
    name: "Seta Arcana",
    cls: "mago",
    tier: 1,
    target: "alvo único",
    text: "Arcano. 120% do MATQ.",
    cooldownMs: s(3),
    manaPct: 0.04,
    school: "arcano",
    ai: [SEMPRE],
    effects: [{ type: "dano", parts: [mag(1.2)] }],
    forks: [
      fork(
        opt("seta-dupla", "Seta Dupla", "40% de chance de sair uma 2ª seta.", [
          fixo({
            hooks: [
              {
                on: "acerto",
                chance: 0.4,
                effects: [{ type: "dano", parts: [mag(1.2)] }],
              },
            ],
          }),
        ]),
        opt("seta-pesada", "Seta Pesada", "240% do MATQ, com 5 s de recarga.", [
          troca(0, { type: "dano", parts: [mag(2.4)] }),
          naSkill({ cooldownMs: s(5) }),
        ]),
      ),
      fork(
        opt(
          "fluxo",
          "Fluxo",
          "Cada acerto tira 0,3 s da recarga das outras magias.",
          [fixo({ hooks: [{ on: "fluxo", seconds: 0.3 }] })],
        ),
        opt(
          "sobrecarga",
          "Sobrecarga Inicial",
          "+25% em alvo acima de 70% da vida.",
          [
            fixo({
              hooks: [{ on: "bonus", when: "alvoAcima70", value: 0.25 }],
            }),
          ],
        ),
      ),
    ],
  },
  {
    id: "explosao-de-fogo",
    name: "Explosão de Fogo",
    cls: "mago",
    tier: 1,
    target: "sala inteira",
    text: "Fogo. 85% do MATQ em todos os inimigos e Queimando: 15% por segundo, por 4 s. Sai contra 2 ou mais inimigos.",
    cooldownMs: s(10),
    manaPct: 0.08,
    school: "fogo",
    ai: [inimigos(2)],
    effects: [
      { type: "dano", parts: [mag(0.85)], targets: "area" },
      {
        type: "dot",
        element: "magico",
        coefPerSec: 0.15,
        durationMs: s(4),
        targets: "area",
        kind: "queimadura",
      },
    ],
    forks: [
      fork(
        opt("combustao", "Combustão", "+30% contra 3 ou mais inimigos.", [
          fixo({ hooks: [{ on: "bonus", when: "3+inimigos", value: 0.3 }] }),
        ]),
        opt(
          "bola-de-fogo",
          "Bola de Fogo",
          "Num alvo só: 190% do MATQ, e a queimadura em dobro. Sai sempre.",
          [
            troca(0, { type: "dano", parts: [mag(1.9)] }),
            ajusta(1, { coefPerSec: 0.3, targets: "alvo" }),
            ia(SEMPRE),
          ],
        ),
      ),
      fork(
        opt("inferno", "Inferno", "−3 s de recarga.", [recarga(3000)]),
        opt(
          "ignicao",
          "Ignição",
          "Ao pôr Queimando, o alvo sofre na hora a queimadura inteira; depois ela corre de novo.",
          [ajusta(1, { upfront: 1 })],
        ),
      ),
    ],
  },
  {
    id: "lanca-de-gelo",
    name: "Lança de Gelo",
    cls: "mago",
    tier: 1,
    target: "alvo único",
    text: "Gelo. 135% do MATQ e Gelado por 5 s: o alvo fica 20% mais lento (10% no chefe).",
    cooldownMs: s(4),
    manaPct: 0.045,
    school: "gelo",
    ai: [SEMPRE],
    effects: [{ type: "dano", parts: [mag(1.35)] }, ...gelado(s(5), "alvo")],
    forks: [
      fork(
        opt("estilhacar", "Estilhaçar", "+30% em alvo Gelado.", [
          fixo({
            hooks: [
              { on: "bonus", when: "estado", state: "gelado", value: 0.3 },
            ],
          }),
        ]),
        opt(
          "gelo-fino",
          "Gelo Fino",
          "A lentidão passa a 30%, inteira no chefe.",
          [ajusta(2, { value: 0.3, bossValue: 0.3 })],
        ),
      ),
      fork(
        opt(
          "lanca-tripla",
          "Lança Tripla",
          "Salta para mais 2 inimigos, cada salto 40% mais fraco, e deixa Gelado cada um.",
          [
            ajusta(0, { targets: { kind: "cadeia", hops: 2, falloff: 0.4 } }),
            ajusta(1, { targets: "area", max: 3 }),
            ajusta(2, { targets: "area", max: 3 }),
          ],
        ),
        opt(
          "coracao-de-gelo",
          "Coração de Gelo",
          "Cada lança dá ao mago um escudo de 4% do MATQ por 6 s.",
          [
            fixo({
              effects: [
                {
                  type: "escudo",
                  target: "proprio",
                  coefMatk: 0.04,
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
    id: "escudo-de-mana",
    name: "Escudo de Mana",
    cls: "mago",
    tier: 2,
    target: "próprio",
    text: "Por 12 s, 32% de cada golpe que o mago sofre sai da mana. Sai quando ele é o alvo ou está abaixo de 60% da vida. Sobe 3% por rank.",
    cooldownMs: s(30),
    manaPct: 0,
    ai: [SENDO_ALVO, meuHp(0.6)],
    effects: [{ type: "escudoDeMana", pct: 0.32, durationMs: s(12) }],
    forks: [
      fork(
        opt("barreira", "Barreira", "47% no lugar de 32%.", [
          ajusta(0, { pct: 0.47 }),
        ]),
        opt(
          "escudo-prismatico",
          "Escudo Prismático",
          "16% no mago e 16% no aliado com menos vida; sai também quando um aliado está abaixo de 60% da vida.",
          [
            ajusta(0, { pct: 0.16, ally: 0.16 }),
            ia(SENDO_ALVO, meuHp(0.6), aliado(0.6)),
          ],
        ),
      ),
      fork(
        opt(
          "retorno-arcano",
          "Retorno Arcano",
          "50% da mana que o escudo gastou volta quando ele acaba.",
          [fixo({ hooks: [{ on: "manaVolta", pct: 0.5 }] })],
        ),
        opt(
          "implosao",
          "Implosão",
          "Quando o escudo acaba, a mana que ele gastou vira dano em todos os inimigos.",
          [ajusta(0, { burst: 1 })],
        ),
      ),
    ],
  },
  {
    id: "convergencia-arcana",
    name: "Convergência Arcana",
    cls: "mago",
    tier: 2,
    target: "grupo",
    text: "Ímpeto: o grupo causa +8% de dano por 20 s. Não tem elemento: não mexe na Sintonia.",
    cooldownMs: s(24),
    manaPct: 0.06,
    signature: "impeto",
    ai: [SEMPRE],
    effects: [impeto(0.08, s(20))],
    forks: [
      fork(
        opt(
          "mare-arcana",
          "Maré Arcana",
          "6% no lugar de 8%, enquanto o mago viver.",
          [troca(0, impeto(0.06, 0, true))],
        ),
        opt("alinhamento", "Alinhamento", "12% por 8 s.", [
          troca(0, impeto(0.12, s(8))),
        ]),
      ),
      fork(
        opt(
          "mente-clara",
          "Mente Clara",
          "Enquanto a Convergência vale, as skills do grupo custam 8% menos mana.",
          [
            junto(0, {
              type: "buff",
              target: "grupo",
              stat: "custoMana",
              value: 0.08,
              durationMs: 0,
            }),
          ],
        ),
        opt(
          "ressonancia",
          "Ressonância",
          "Enquanto a Convergência vale, toda magia do mago continua a Sintonia, seja qual for o elemento.",
          [
            junto(0, {
              type: "buff",
              target: "proprio",
              stat: "escolaLivre",
              value: 1,
              durationMs: 0,
            }),
          ],
        ),
      ),
    ],
  },
  {
    id: "nevasca",
    name: "Nevasca",
    cls: "mago",
    tier: 3,
    target: "sala inteira",
    text: "Gelo. 52% do MATQ por segundo em todos os inimigos, por 6 s, e Gelado por 8 s: 20% mais lentos (10% no chefe).",
    cooldownMs: s(18),
    manaPct: 0.12,
    school: "gelo",
    ai: [SEMPRE],
    effects: [
      {
        type: "dot",
        element: "magico",
        coefPerSec: 0.52,
        durationMs: s(6),
        targets: "area",
      },
      ...gelado(s(8), "area"),
    ],
    forks: [
      fork(
        opt(
          "congelar",
          "Congelar",
          "Cada pulso tem 20% de chance de congelar um lacaio por 1 s, e a Nevasca bate na Postura do chefe.",
          [
            ajusta(0, { tickStun: { chance: 0.2, durationMs: 1000 } }),
            somaNaSkill({ impact: 10 }),
          ],
        ),
        opt("granizo", "Granizo", "+30% de dano. Não deixa Gelado nem lento.", [
          remove(1, 2),
          potencia([0], 0.3),
        ]),
      ),
      fork(
        opt("tempestade-de-gelo", "Tempestade de Gelo", "+3 s de duração.", [
          duracao([0, 1, 2], 3000),
        ]),
        opt(
          "zero-absoluto",
          "Zero Absoluto",
          "Quando a Nevasca acaba, cada inimigo Gelado sofre 130% do MATQ.",
          [ajusta(0, { end: { coef: 1.3, state: "gelado" } })],
        ),
      ),
    ],
  },
  {
    id: "raio-em-cadeia",
    name: "Raio em Cadeia",
    cls: "mago",
    tier: 3,
    target: "alvo + 3 saltos",
    text: "Arcano. 180% do MATQ no alvo e 3 saltos para outros inimigos, cada um 20% mais fraco.",
    cooldownMs: s(10),
    manaPct: 0.08,
    school: "arcano",
    ai: [SEMPRE],
    effects: [
      {
        type: "dano",
        parts: [mag(1.8)],
        targets: { kind: "cadeia", hops: 3, falloff: 0.2 },
      },
    ],
    forks: [
      fork(
        opt("condutor", "Condutor", "+30% de dano.", [potencia([0], 0.3)]),
        opt("relampago", "Relâmpago", "Sem saltos: 285% do MATQ no alvo.", [
          troca(0, { type: "dano", parts: [mag(2.85)] }),
        ]),
      ),
      fork(
        opt(
          "sobretensao",
          "Sobretensão",
          "Cada salto que não acha outro inimigo volta ao alvo principal com 10% da força. Com o Relâmpago não faz nada: ele não salta.",
          [ajusta(0, { back: 0.1 })],
        ),
        opt(
          "estatica",
          "Estática",
          "Cada raio da luta deixa o seguinte 10% mais forte, até 30%.",
          [
            fixo({
              hooks: [{ on: "bonus", when: "repetido", value: 0.1, max: 3 }],
            }),
          ],
        ),
      ),
    ],
  },
  {
    id: "meteoro",
    name: "Meteoro",
    cls: "mago",
    tier: 4,
    target: "sala inteira",
    text: "Fogo. 225% do MATQ em todos os inimigos, com 2 s de conjuração, e bate na Postura do chefe. Sai em chefe ou contra 3 ou mais.",
    cooldownMs: s(30),
    manaPct: 0.1,
    castMs: s(2),
    impact: 20,
    school: "fogo",
    ai: [SO_EM_CHEFE, inimigos(3)],
    effects: [{ type: "dano", parts: [mag(2.25)], targets: "area" }],
    forks: [
      fork(
        opt(
          "chuva-de-meteoros",
          "Chuva de Meteoros",
          "+10% de dano, e cai um 2º meteoro com 40% da força.",
          [potencia([0], 0.1), fixo({ hooks: [{ on: "repete", pct: 0.4 }] })],
        ),
        opt(
          "cometa",
          "Cometa",
          "Vira gelo: 255% do MATQ, congela os lacaios por 2 s, deixa todos Gelados por 5 s e bate forte na Postura do chefe.",
          [
            troca(0, { type: "dano", parts: [mag(2.55)], targets: "area" }),
            fixo({
              effects: [
                { type: "atordoar", durationMs: s(2), targets: "area" },
                ...gelado(s(5), "area"),
              ],
            }),
            naSkill({ school: "gelo" }),
            somaNaSkill({ impact: 40 }),
          ],
        ),
      ),
      fork(
        opt(
          "cratera",
          "Cratera",
          "Deixa fogo no chão: Queimando em todos, 12% do MATQ por segundo, por 6 s.",
          [
            fixo({
              effects: [
                {
                  type: "dot",
                  element: "magico",
                  coefPerSec: 0.12,
                  durationMs: s(6),
                  targets: "area",
                  kind: "queimadura",
                },
              ],
            }),
          ],
        ),
        opt(
          "impacto-certo",
          "Impacto Certo",
          "Quando a Postura de um inimigo quebra, a recarga do Meteoro zera, e em alvo Vulnerável ele cai sem conjuração.",
          [naSkill({ vulnerable: { ready: true, instant: true } })],
        ),
      ),
    ],
  },
];

const ARCANISTA: TrackDef = {
  id: "arcanista",
  name: "Arcanista",
  cls: "mago",
  text: "Alvo único e chefe: a magia arcana e a mana como arma.",
  goal: "dano",
  fundamentals: [
    node("arcanista-matk", "Estudo", "+1% de MATQ.", [stat("matk", 0.01)]),
    node("arcanista-recarga", "Fôlego Curto", "−1% de recarga das skills.", [
      nasSkills(TODAS, [corte(0.01)]),
    ]),
    node("arcanista-mana", "Reservatório", "+2% de mana máxima.", [
      stat("mp", 0.02),
    ]),
    node("arcanista-arcano", "Fio Arcano", "+1% de dano arcano.", [
      soma({ school: { arcano: 0.01 } }),
    ]),
  ],
  notables: [
    node(
      "mente-afiada",
      "Mente Afiada",
      "As magias arcanas critam, com metade da chance de crítico do mago.",
      [talento({ schoolCrit: { school: "arcano", pct: 0.5 } })],
    ),
    node(
      "economia",
      "Economia",
      "As magias arcanas custam 10% menos mana, e a magia Sobrecarregada não gasta mana.",
      [
        sequencia({ free: true }),
        nasSkills(["seta-arcana", "raio-em-cadeia"], [custo(0.1)]),
      ],
    ),
    node(
      "reserva-de-poder",
      "Reserva de Poder",
      "+0,5% de dano a cada 10% de mana acima de 50%.",
      [talento({ manaPower: { above: 0.5, per: 0.05 } })],
    ),
    node(
      "condutor-vivo",
      "Condutor Vivo",
      "Enquanto a Convergência do mago vale, cada skill de recarga de 20 s ou mais que um aliado lança devolve 3% da mana ao mago.",
      [
        talento({
          castMana: {
            group: SIGNATURE_GROUP.impeto,
            minCooldownMs: s(20),
            pct: 0.03,
          },
        }),
      ],
    ),
  ],
  special: node(
    "poder-bruto",
    "Poder Bruto",
    "+5% de dano. Preço: sem o Véu de Mana, e o Escudo de Mana não sai na luta.",
    [stat("damage", 0.05), soma({ veil: -1 }), semSkill("escudo-de-mana")],
  ),
  final: node(
    "singularidade",
    "Singularidade",
    "Com a mana em 90% ou mais, a próxima magia de recarga de 10 s ou mais gasta mais 25% da mana e sai com +25% de dano.",
    [
      talento({
        overflow: {
          above: 0.9,
          minCooldownMs: s(10),
          spend: 0.25,
          bonus: 0.25,
        },
      }),
    ],
  ),
};

const CRIOMANTE: TrackDef = {
  id: "criomante",
  name: "Criomante",
  cls: "mago",
  text: "Controle e defesa, autossuficiente.",
  goal: "dano",
  fundamentals: [
    node("criomante-gelo", "Frio", "+3% de dano de gelo.", [
      soma({ school: { gelo: 0.03 } }),
    ]),
    node(
      "criomante-duracao",
      "Inverno Longo",
      "+3% na duração do Gelado e na lentidão dele.",
      [
        nasSkills(DE_GELO, [
          escala("todos", "durationMs", 0.03, "estado"),
          escala("todos", "durationMs", 0.03, "debuff"),
          escala("todos", "value", 0.03, "debuff"),
          escala("todos", "bossValue", 0.03, "debuff"),
        ]),
      ],
    ),
    node("criomante-veu", "Véu Espesso", "+1% no Véu de Mana.", [
      soma({ veil: 0.01 }),
    ]),
    node("criomante-vida", "Sangue Frio", "+2% de vida.", [stat("hp", 0.02)]),
  ],
  notables: [
    node("geada", "Geada", "Os inimigos Gelados causam −8% de dano.", [
      talento({ stateWeak: { state: "gelado", value: 0.08 } }),
    ]),
    node(
      "armadura-de-gelo",
      "Armadura de Gelo",
      "Quem acerta o mago com o golpe básico corpo a corpo fica Gelado por 4 s.",
      [
        talento({
          struckState: {
            state: "gelado",
            seconds: 4,
            slow: 0.2,
            bossSlow: 0.1,
          },
        }),
      ],
    ),
    node(
      "frio-cortante",
      "Frio Cortante",
      "A Lança de Gelo bate na Postura do chefe. A Sobrecarga de gelo congela os lacaios por 2 s e bate o dobro na Postura.",
      [
        sequencia({ extras: { gelo: { stunMs: 2000, impact: 20 } } }),
        nasSkills(["lanca-de-gelo"], [somaNaSkill({ impact: 5 })]),
      ],
    ),
    node(
      "quebra-gelo",
      "Quebra-Gelo",
      "O inimigo lento ou preso sofre +10% de chance de crítico de todo herói.",
      [talento({ slowCrit: 0.1 })],
    ),
  ],
  special: node(
    "inverno-eterno",
    "Inverno Eterno",
    "A lentidão do mago vale inteira no chefe. Preço: as magias de fogo não saem na luta, e −15% de dano.",
    [talento({ slowBoss: true }), semEscola("fogo"), stat("damage", -0.15)],
  ),
  final: node(
    "era-do-gelo",
    "Era do Gelo",
    "A cada 8 magias de gelo, cai uma Nevasca de graça, fora da recarga, que tira metade da barra de Postura do chefe.",
    [conjuraEscola("gelo", 8, "nevasca", 0.5)],
  ),
};

const PIROMANTE: TrackDef = {
  id: "piromante",
  name: "Piromante",
  cls: "mago",
  text: "Salas e invocados: o fogo que fica e se espalha.",
  goal: "dano",
  fundamentals: [
    node("piromante-fogo", "Chama", "+1% de dano de fogo.", [
      soma({ school: { fogo: 0.01 } }),
    ]),
    node("piromante-duracao", "Lenha", "+3% na duração de Queimando.", [
      nasSkills(DE_FOGO, [escala("todos", "durationMs", 0.03, "dot")]),
    ]),
    node("piromante-area", "Labareda", "+1% de dano em área.", [
      soma({ areaBonus: 0.01 }),
    ]),
    node(
      "piromante-custo",
      "Fornalha",
      "−3% no custo de mana da Explosão de Fogo e do Meteoro.",
      [nasSkills(DE_FOGO, [custo(0.03)])],
    ),
  ],
  notables: [
    node(
      "calor",
      "Calor",
      "Cada inimigo Queimando devolve 0,3% da mana por segundo.",
      [talento({ dotMana: { kind: "queimadura", pct: 0.003 } })],
    ),
    node(
      "brasa",
      "Brasa",
      "Quando morre um inimigo com efeitos contínuos do mago, eles pulam para outro inimigo vivo, com a duração inteira.",
      [talento({ dotJump: true })],
    ),
    node(
      "combustivel",
      "Combustível",
      "O acerto de uma magia arcana renova a duração de Queimando no alvo.",
      [talento({ feedDots: { school: "arcano", kind: "queimadura" } })],
    ),
    node(
      "pavio",
      "Pavio",
      "O inimigo com um efeito contínuo do mago sofre +10% de todo dano contínuo, de qualquer herói.",
      [talento({ openWound: 0.1 })],
    ),
  ],
  special: node(
    "mente-em-chamas",
    "Mente em Chamas",
    "+15% de dano de fogo. Preço: as magias de gelo não saem na luta, e o Véu de Mana cai 5 pontos.",
    [soma({ school: { fogo: 0.15 }, veil: -0.05 }), semEscola("gelo")],
  ),
  final: node(
    "fenix",
    "Fênix",
    "Uma vez por corrida, o golpe que mataria o mago não mata: ele causa 600% do MATQ em todos os inimigos e fica com 30% da vida e da mana.",
    [talento({ rebirth: { coef: 6, hpPct: 0.3, mpPct: 0.3 } })],
  ),
};

/**
 * As builds recomendadas, sem ponto morto para os slots de cada uma (`inert.test.ts`). Os índices
 * são os da ordem dos nós na trilha. A build sai das skills dos slots, não da arma, na ordem: quem
 * leva o Raio em Cadeia recebe o Arcanista; sem ele, quem leva a Explosão de Fogo recebe o
 * Piromante; sem os dois, quem leva a Nevasca ou a Lança de Gelo recebe o Criomante solo; os outros,
 * o Arcanista (D84). O Poder Bruto tira o Véu de Mana: só entra para quem leva a Convergência (a
 * skill de grupo) e não leva o Escudo de Mana. As três gastam nas skills primeiro (`skillsFirst`).
 */
const PLANS: ClassKit["plans"] = [
  {
    id: "arcanista",
    name: "Arcanista",
    text: "Alvo único e chefe: a Seta e o Raio em sequência arcana, o Meteoro para a sala e a Convergência para o grupo. Com a Convergência nos slots leva o Poder Bruto, sem Véu nem Escudo de Mana: precisa de quem segure os golpes.",
    family: "cajado",
    skillsFirst: true,
    forSlots: ["raio-em-cadeia"],
    slots: ["raio-em-cadeia", "seta-arcana", "meteoro", "convergencia-arcana"],
    forks: {
      "seta-arcana": ["a", "a"],
      "explosao-de-fogo": ["a", "a"],
      "lanca-de-gelo": ["b", "a"],
      "escudo-de-mana": ["a", "a"],
      "convergencia-arcana": ["a", "a"],
      nevasca: ["a", "a"],
      "raio-em-cadeia": ["a", "a"],
      meteoro: ["a", "a"],
    },
    tracks: [
      {
        track: "arcanista",
        f: [0, 3, 1, 2],
        n: [0, 1, 2, 3],
        special: true,
        specialUnlessSlot: "escudo-de-mana",
        specialIfSlot: "convergencia-arcana",
        final: true,
      },
      { track: "criomante", f: [3], n: [0, 1] },
      { track: "piromante", f: [3, 1, 2, 0], n: [0] },
    ],
  },
  {
    id: "piromante",
    name: "Piromante",
    text: "Salas cheias e invocados: a Explosão e o Meteoro queimam a sala, a Seta mantém o fogo aceso e a Convergência faz toda magia contar para a Sobrecarga. Pouco dano num alvo só, e o Véu de Mana menor.",
    family: "cajado",
    skillsFirst: true,
    forSlots: ["explosao-de-fogo"],
    slots: [
      "explosao-de-fogo",
      "meteoro",
      "seta-arcana",
      "convergencia-arcana",
    ],
    forks: {
      "seta-arcana": ["a", "a"],
      "explosao-de-fogo": ["a", "b"],
      "lanca-de-gelo": ["b", "b"],
      "escudo-de-mana": ["a", "a"],
      "convergencia-arcana": ["a", "b"],
      nevasca: ["a", "a"],
      "raio-em-cadeia": ["a", "a"],
      meteoro: ["a", "a"],
    },
    tracks: [
      {
        track: "piromante",
        f: [0, 2, 1, 3],
        n: [0, 1, 2, 3],
        special: true,
        specialUnlessSlot: "nevasca",
        final: true,
      },
      { track: "arcanista", f: [0, 1, 3, 2], n: [0] },
      { track: "criomante", f: [3], n: [] },
    ],
  },
  {
    id: "criomante-solo",
    name: "Criomante solo",
    text: "Caça sozinho e controla a sala: a Lança e a Nevasca deixam tudo Gelado, o Cometa congela, e o Escudo de Mana e o Coração de Gelo seguram os golpes. É o mais lento dos três em chefe.",
    family: "cetro",
    skillsFirst: true,
    forSlots: ["nevasca", "lanca-de-gelo"],
    slots: ["lanca-de-gelo", "nevasca", "meteoro", "escudo-de-mana"],
    forks: {
      "seta-arcana": ["b", "a"],
      "explosao-de-fogo": ["a", "a"],
      "lanca-de-gelo": ["a", "b"],
      "escudo-de-mana": ["a", "a"],
      "convergencia-arcana": ["a", "a"],
      nevasca: ["a", "b"],
      "raio-em-cadeia": ["a", "a"],
      meteoro: ["b", "a"],
    },
    tracks: [
      {
        track: "criomante",
        f: [0, 3, 2, 1],
        n: [0, 1, 2, 3],
        final: true,
      },
      { track: "arcanista", f: [0, 1, 2], n: [1, 2] },
      { track: "piromante", f: [2, 3, 1], n: [] },
    ],
  },
];

export const MAGO_KIT: ClassKit = {
  cls: "mago",
  resource: {
    id: "sintonia",
    name: "Sintonia",
    text: "Cada magia tem um elemento: fogo, gelo ou arcano. A terceira seguida do mesmo elemento sai Sobrecarregada: +30% de dano e o extra do elemento. O arcano devolve 5% da mana; o gelo congela os lacaios atingidos por 1 s e bate na Postura; o fogo espalha Queimando do alvo para os outros inimigos. Trocar de elemento recomeça a conta. Recomeça a cada sala.",
    max: 2,
    start: 0,
    carryPct: 0,
    gain: [],
    streak: {
      at: 3,
      bonus: 0.3,
      extras: {
        arcano: { manaPct: 0.05 },
        gelo: { stunMs: 1000, impact: 10 },
        fogo: { spread: "queimadura" },
      },
    },
  },
  passives: [
    {
      id: "veu-de-mana",
      name: "Véu de Mana",
      text: "10% de cada golpe sofrido sai da mana, enquanto ela está acima de 30%.",
    },
    {
      id: "magia-certeira",
      name: "Magia certeira",
      text: "A magia não erra e não crita.",
    },
    {
      id: "gelado-e-queimando",
      name: "Gelado e Queimando",
      text: "Gelado: o inimigo fica lento (metade no chefe), e as magias e os nós de gelo cobram por isso. Queimando: o dano contínuo do fogo.",
    },
  ],
  skills: SKILLS,
  tracks: [ARCANISTA, CRIOMANTE, PIROMANTE],
  plans: PLANS,
  solo: "criomante-solo",
};
