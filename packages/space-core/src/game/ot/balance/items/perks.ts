import type { Effect, SkillHook } from "../combat/types.ts";
import type { ClassId } from "../content.ts";
import { efeito, fis, fixo, gancho, potencia, valor } from "../skills/dsl.ts";
import { SKILLS_BY_CLASS } from "../skills/index.ts";
import {
  ajusta,
  corte,
  depois,
  entreSalas,
  escala,
  estado,
  ganho,
  naSkill,
  nasSkills,
  porPonto,
  principal,
  sequencia,
  somaNaSkill,
  talento,
  terceiraVia,
  teto,
} from "../skills/v2/dsl.ts";
import { KITS_V2 } from "../skills/v2/index.ts";
import type { SkillMod, TalentMod } from "../skills/v2/schema.ts";
import type { RandomSource } from "./generate.ts";

/**
 * O perk dos lendários (27/11/2026, pedido do dono): cada skill tem o seu, no molde dos lendários do
 * spec (§9.5: "Grito de Guerra também causa 80% ATQ", "Escudo da Fé +10%", "Curar tem 15% de chance
 * de não gastar mana", "−20% de recarga"...).
 *
 * Reescritos contra a build nova (D90, peça 15 da Fase 3 do rework): um perk para cada uma das 56
 * skills dos sete kits (as 8 do Monge entraram na Fase 5, D101), e cada um vale em qualquer
 * bifurcação da skill dele. Por isso quase todos mexem
 * no que não depende de índice de efeito: o número principal da skill (`principal`: o dano, a cura,
 * o escudo, o DoT; em skill de apoio puro, o valor dos buffs e debuffs), a recarga ou um efeito a
 * mais que entra por fora. O que o texto promete em valor fixo entra depois do rank (`depois`), e o
 * rank não o aumenta.
 *
 * O tamanho rola numa faixa (`min`–`max`, em passos de `step`); o item guarda o valor que saiu (o
 * texto e o efeito saem dele). A régua: um perk no teto vale por volta de +3% a +5% do que o herói
 * faz quando a skill é do núcleo da build; o piso da faixa é a metade.
 *
 * O mesmo perk em mais de um item não soma: vale o maior (items/legendary.ts).
 *
 * Os perks de Regra (D146, 20/12/2026; doc 09, seção 5): um por classe. Não é número numa skill:
 * muda uma regra da classe, como um nó especial pequeno (`talents`, o mesmo vocabulário dos nós de
 * trilha). Não tem tamanho, vale só para a classe dona e rola junto com os das skills dela. Na tela
 * o tipo se chama Aspecto. É o primeiro dos três tipos novos.
 *
 * Os perks de Elo (D147, 20/12/2026): o segundo tipo, um por classe. Liga duas skills: a skill que
 * dispara (`skills`) passa a fazer também um pedaço da outra, com o número que o texto diz (entra
 * depois do rank), ou sai como a outra de tempos em tempos. Como a Regra, não tem tamanho e vale só
 * para a classe dona; como o perk de skill, só vale com a skill que dispara num slot. A outra skill
 * não precisa de slot. Nenhum repete uma bifurcação que a skill já tem.
 *
 * A Terceira via (D148, 20/12/2026): o terceiro tipo, um por classe. É a opção C de uma bifurcação,
 * que não existe na árvore: com o item vestido e a skill num slot, ela entra no lugar da opção
 * escolhida ali (aberta ou não). É troca, não soma: quem veste abre mão da A e da B. Como os outros
 * dois, não tem tamanho e vale só para a classe dona. Fica numa skill que não é a do Elo da classe,
 * menos no Mago, em que o Meteoro é a skill dos três planos.
 */

/**
 * Um perk no item: a skill e o tamanho que saiu. `v: 2` marca o valor já na faixa de hoje; sem a
 * marca, o valor foi rolado antes da D90 e vale pela posição dele na faixa de antes (`legacy`).
 * No perk de Regra, no de Elo e na Terceira via, `skill` é o id do perk e `value` é sempre 1.
 */
export interface ItemPerk {
  skill: string;
  value: number;
  v?: 2;
}

/**
 * O tipo do perk: o número numa skill (os 72 de sempre), a Regra da classe (D146), o Elo entre
 * duas skills dela (D147) ou a Terceira via de uma bifurcação (D148).
 */
export type PerkKind = "numero" | "regra" | "elo" | "via";

/** O perk da Coroa do Mentor (+XP de job): não é skill, e a rolagem nunca cai nele. */
export const JOB_XP_PERK = "xp-de-job";

export interface PerkTemplate {
  min: number;
  max: number;
  step: number;
  /** A frase do tooltip; `v` já formatado ("12%"). */
  text: (v: string) => string;
  mods: (v: number) => SkillMod[];
  /**
   * A faixa do perk desta skill antes da D90, quando era outra: o valor gravado nela vira o da mesma
   * posição na faixa de hoje (o teto de antes é o teto de hoje).
   */
  legacy?: readonly [number, number];
  /**
   * O perk de Regra (D146), o de Elo (D147) e a Terceira via (D148): a classe dona, o nome dele e
   * o que liga. No Elo, `kind` é "elo" e `skills` são as skills que disparam: fora dos slots, o
   * perk não faz nada. Na Terceira via, `kind` é "via", `skills` é a skill da bifurcação e `fork`
   * diz qual das duas (0 = I, 1 = II).
   */
  rule?: {
    cls: ClassId;
    name: string;
    talents: readonly TalentMod[];
    kind?: "elo" | "via";
    skills?: readonly string[];
    fork?: 0 | 1;
    /** Na Terceira via: o que a opção C faz, sem o "no lugar da bifurcação" (a caixa da bifurcação). */
    effect?: string;
  };
}

const pctOf = (v: number): string => {
  const p = Math.round(v * 1000) / 10;
  return `${Number.isInteger(p) ? p : p.toFixed(1).replace(".", ",")}%`;
};

type Mods = PerkTemplate["mods"];
type Text = PerkTemplate["text"];

const perk = (
  min: number,
  max: number,
  text: Text,
  mods: Mods,
  o: { step?: number; legacy?: readonly [number, number] } = {},
): PerkTemplate => ({
  min,
  max,
  step: o.step ?? 0.01,
  text,
  mods,
  ...(o.legacy ? { legacy: o.legacy } : {}),
});

/** "+X" no número principal da skill. */
const mais = (
  min: number,
  max: number,
  name: string,
  legacy?: readonly [number, number],
): PerkTemplate =>
  perk(
    min,
    max,
    (v) => `${name} +${v}.`,
    (v) => [principal(v)],
    legacy ? { legacy } : {},
  );

/** "−X de recarga". */
const recarga = (
  min: number,
  max: number,
  name: string,
  legacy?: readonly [number, number],
): PerkTemplate =>
  perk(
    min,
    max,
    (v) => `${name} −${v} de recarga.`,
    (v) => [corte(v)],
    legacy ? { legacy } : {},
  );

/** Um gancho com o campo `field` no valor rolado. */
const hook =
  (add: SkillHook, field: string): Mods =>
  (v) => [gancho(add, field, v)];

/** Um perk de Regra: sem tamanho (o valor é sempre 1) e sem efeito numa skill só dele. */
const regra = (
  cls: ClassId,
  name: string,
  text: string,
  talents: TalentMod[],
): PerkTemplate => ({
  min: 1,
  max: 1,
  step: 1,
  // Na tela o tipo se chama Aspecto: "regra" já é a palavra da IA da skill ("Montar a regra").
  text: () => `Aspecto · ${name}: ${text}`,
  mods: () => [],
  rule: { cls, name, talents },
});

/**
 * Um perk de Elo: a skill que dispara (`skills`) faz também um pedaço de outra, ou sai como ela.
 * Sem tamanho.
 */
const elo = (
  cls: ClassId,
  name: string,
  skills: string[],
  text: string,
  talents: TalentMod[],
): PerkTemplate => ({
  min: 1,
  max: 1,
  step: 1,
  text: () => `Elo · ${name}: ${text}`,
  mods: () => [],
  rule: { cls, name, talents, kind: "elo", skills },
});

/**
 * Uma Terceira via: a opção C da bifurcação `fork` (0 = I, 1 = II) da skill. Os mods entram como os
 * de uma opção da árvore (antes do rank), no lugar da que estiver escolhida ali. Sem tamanho.
 */
const via = (
  cls: ClassId,
  name: string,
  skill: string,
  fork: 0 | 1,
  text: string,
  mods: SkillMod[],
): PerkTemplate => {
  const of = KITS_V2[cls]?.skills.find((x) => x.id === skill)?.name ?? skill;
  return {
    min: 1,
    max: 1,
    step: 1,
    text: () =>
      `Terceira via · ${name}: no lugar da ${fork === 0 ? "1ª" : "2ª"} bifurcação de ${of}, ${text}`,
    mods: () => [],
    rule: {
      cls,
      name,
      talents: [terceiraVia(skill, fork, mods)],
      kind: "via",
      skills: [skill],
      fork,
      effect: text,
    },
  };
};

/** A skill passa a fazer também estes efeitos e ganchos, com o número que dizem (depois do rank). */
const tambem = (
  skill: string,
  o: { effects?: Effect[]; hooks?: SkillHook[] },
): TalentMod => nasSkills([skill], [depois(fixo(o))]);

export const PERKS: Record<string, PerkTemplate> = {
  // ---------------------------------------------------------------- Guerreiro
  "golpe-provocador": perk(
    0.06,
    0.12,
    (v) => `Golpe Provocador cura o guerreiro em ${v} do dano causado.`,
    hook({ on: "danoCura", pct: 0, target: "proprio" }, "pct"),
  ),
  "grito-de-guerra": perk(
    0.6,
    1,
    (v) => `Grito de Guerra também causa ${v} ATQ.`,
    (v) => [
      depois(
        efeito(
          { type: "dano", parts: [fis(0)], targets: "area" },
          ["parts.0.coef"],
          v,
        ),
      ),
    ],
    { step: 0.05 },
  ),
  "golpe-esmagador": mais(0.06, 0.12, "Golpe Esmagador"),
  "muralha-de-ferro": recarga(0.1, 0.2, "Muralha de Ferro", [0.06, 0.12]),
  "estandarte-de-guerra": mais(
    0.06,
    0.12,
    "Estandarte de Guerra",
    [0.02, 0.04],
  ),
  redemoinho: mais(0.08, 0.16, "Redemoinho", [0.006, 0.012]),
  "contra-golpe": perk(
    0.08,
    0.16,
    (v) => `O golpe devolvido do Contra-Golpe +${v}.`,
    (v) => [principal(v)],
  ),
  "ultima-resistencia": recarga(
    0.1,
    0.2,
    "Última Resistência",
    [0.025, 0.05],
  ),

  // ---------------------------------------------------------------- Paladino
  "golpe-sagrado": perk(
    0.08,
    0.16,
    (v) => `Golpe Sagrado tem ${v} de chance de atordoar lacaio por 1 s.`,
    hook(
      {
        on: "acerto",
        chance: 0,
        effects: [{ type: "atordoar", durationMs: 1000, targets: "alvo" }],
      },
      "chance",
    ),
  ),
  "escudo-da-fe": mais(0.06, 0.14, "Escudo da Fé"),
  julgamento: mais(0.06, 0.12, "Julgamento"),
  consagracao: mais(0.08, 0.16, "Consagração", [1000, 2000]),
  "bencao-da-egide": mais(0.06, 0.12, "Bênção da Égide", [0.02, 0.04]),
  "imposicao-de-maos": perk(
    0.05,
    0.1,
    (v) =>
      `Imposição de Mãos também dá ao aliado um escudo de ${v} do HP máximo (6 s).`,
    (v) => [
      depois(
        efeito(
          { type: "escudo", target: "aliado", pctMaxHp: 0, durationMs: 6000 },
          ["pctMaxHp"],
          v,
        ),
      ),
    ],
  ),
  "ira-sagrada": recarga(0.1, 0.2, "Ira Sagrada"),
  "intervencao-divina": perk(
    0.1,
    0.2,
    (v) => `A fração do dano que a Devoção desvia +${v}.`,
    (v) => [principal(v)],
  ),

  // ---------------------------------------------------------------- Padre
  curar: perk(
    0.1,
    0.2,
    (v) => `Curar tem ${v} de chance de não gastar mana.`,
    hook({ on: "semCusto", chance: 0 }, "chance"),
  ),
  "luz-sagrada": mais(0.05, 0.1, "Luz Sagrada", [0.15, 0.3]),
  "escudo-sagrado": mais(0.08, 0.16, "Escudo Sagrado"),
  purificar: recarga(0.1, 0.2, "Purificar"),
  bencao: mais(0.06, 0.12, "Bênção", [0.02, 0.04]),
  santuario: mais(0.1, 0.2, "Santuário"),
  "castigo-divino": mais(0.08, 0.16, "Castigo Divino"),
  ressurreicao: recarga(0.1, 0.2, "Ressurreição"),

  // ---------------------------------------------------------------- Druida
  rejuvenescer: mais(0.08, 0.16, "Rejuvenescer", [1, 1]),
  espinhos: mais(0.05, 0.1, "Espinhos", [0.3, 0.6]),
  "casca-de-espinhos": mais(0.1, 0.2, "Casca de Espinhos"),
  raizes: mais(0.08, 0.16, "Fúria das Raízes", [0.1, 0.2]),
  "cancao-da-floresta": mais(0.06, 0.12, "Canção de Guerra", [0.01, 0.02]),
  "pele-de-carvalho": recarga(0.1, 0.2, "Pele de Carvalho", [0.03, 0.05]),
  colheita: recarga(0.1, 0.2, "Colheita"),
  florescer: mais(0.1, 0.2, "Florescer"),

  // ---------------------------------------------------------------- Mago
  "seta-arcana": mais(0.06, 0.12, "Seta Arcana", [0.2, 0.4]),
  "explosao-de-fogo": mais(0.08, 0.16, "Explosão de Fogo", [0.03, 0.05]),
  "lanca-de-gelo": mais(0.06, 0.12, "Lança de Gelo"),
  "escudo-de-mana": recarga(0.1, 0.2, "Escudo de Mana", [0.08, 0.16]),
  "convergencia-arcana": mais(0.06, 0.12, "Convergência Arcana"),
  nevasca: mais(0.08, 0.16, "Nevasca"),
  "raio-em-cadeia": mais(0.08, 0.16, "Raio em Cadeia", [0.1, 0.2]),
  meteoro: recarga(0.1, 0.2, "Meteoro", [0.15, 0.25]),

  // ---------------------------------------------------------------- Caçador
  "rajada-dupla": mais(0.08, 0.16, "Rajada Dupla", [0.03, 0.05]),
  "chuva-de-flechas": recarga(0.15, 0.25, "Chuva de Flechas"),
  "tiro-carregado": mais(0.08, 0.16, "Tiro Carregado"),
  "marca-do-cacador": mais(0.06, 0.12, "Marca do Caçador", [0.02, 0.04]),
  "armadilha-explosiva": mais(0.08, 0.16, "Armadilha Explosiva"),
  "armadilha-de-gelo": recarga(0.1, 0.2, "Armadilha de Gelo", [500, 1000]),
  // O efeito 1 é o multiplicador de crítico em toda bifurcação (as que mexem nele trocam só o valor).
  "foco-mortal": perk(
    0.08,
    0.16,
    (v) => `Foco Mortal dá +${v} de multiplicador de crítico a mais.`,
    (v) => [depois(valor(1, "value", v))],
    { legacy: [0.1, 0.2] },
  ),
  // O efeito 0 é o tiro em toda bifurcação.
  "tiro-perfurante": perk(
    0.1,
    0.2,
    (v) => `Tiro Perfurante ignora +${v} da defesa.`,
    (v) => [valor(0, "penetration", v)],
  ),

  // ---------------------------------------------------------------- Assassino
  "lamina-envenenada": mais(0.06, 0.12, "Lâmina Envenenada", [0.15, 0.3]),
  "esquiva-sombria": recarga(0.1, 0.2, "Esquiva Sombria", [0.03, 0.05]),
  estripar: mais(0.08, 0.16, "Estripar"),
  "sequencia-letal": mais(0.08, 0.16, "Sequência Letal"),
  "cortina-de-fumaca": mais(0.06, 0.12, "Cortina de Fumaça"),
  fumaca: mais(0.08, 0.16, "Nuvem Tóxica", [1500, 3000]),
  // Com o Garrote a Emboscada não causa dano: o perk vale no tempo do atordoamento dela.
  emboscada: perk(
    0.08,
    0.16,
    (v) =>
      `Emboscada +${v} de dano; com o Garrote, +${v} no tempo do atordoamento.`,
    (v) => [principal(v), escala("todos", "durationMs", v, "atordoar")],
    { legacy: [0.4, 0.6] },
  ),
  "danca-das-laminas": mais(0.08, 0.16, "Dança das Lâminas"),

  // ---------------------------------------------------------------- Monge (Fase 5 do rework)
  "palma-de-ferro": mais(0.08, 0.16, "Palma de Ferro"),
  "postura-do-salgueiro": recarga(0.1, 0.2, "Postura do Salgueiro"),
  // O efeito 0 é a purga em toda bifurcação. Com a Transmutar a Dor, soma na cura dela.
  "purgar-tormento": perk(
    0.06,
    0.12,
    (v) => `Purgar Tormento cura o monge em ${v} do que apagou.`,
    (v) => [valor(0, "healPct", v)],
  ),
  "chute-giratorio": mais(0.08, 0.16, "Chute Giratório"),
  "ponto-de-pressao": mais(0.06, 0.12, "Ponto de Pressão"),
  interpor: recarga(0.1, 0.2, "Interpor"),
  "palma-trovejante": mais(0.08, 0.16, "Palma Trovejante"),
  serenidade: recarga(0.1, 0.2, "Serenidade"),

  // ---------------------------------------------------------------- Alquimista (Fase 5 do rework)
  "fogo-alquimico": mais(0.08, 0.16, "Fogo Alquímico"),
  // O número principal do Tônico é o valor da poção arremessada.
  tonico: mais(0.06, 0.12, "Tônico"),
  antidoto: recarga(0.1, 0.2, "Antídoto"),
  "frasco-de-acido": mais(0.06, 0.12, "Frasco de Ácido"),
  // A fração que o Catalisar adianta (e, com o Acelerar, o que os DoTs valem a mais).
  catalisar: mais(0.08, 0.16, "Catalisar"),
  "elixir-de-batalha": mais(0.06, 0.12, "Elixir de Batalha"),
  // O que a Transmutação entrega.
  transmutacao: mais(0.08, 0.16, "Transmutação"),
  "grande-obra": recarga(0.1, 0.2, "Grande Obra"),

  // ---------------------------------------------------------------- Regra (D146): um por classe
  // Os tamanhos saíram da medida de 20/12 (herói do topo, com e sem o perk: dano, escada solo e
  // cinco grupos de 5). Bloquear com duas mãos (a ideia da ficha para o guerreiro) piorava o
  // Berserker: bloquear tira a Fúria que vem do dano sofrido.
  "sangue-quente": regra(
    "guerreiro",
    "Sangue Quente",
    "o guerreiro fica Enfurecido já com 30 de Fúria, e o Enfurecido vale +15% de dano.",
    [estado("enfurecido", 30, "dano", 0.15)],
  ),
  // A Fé de quem não bloqueia: o Juiz de duas mãos só a tinha do Escudo da Fé gasto.
  provacao: regra(
    "paladino",
    "Provação",
    "+1 de Fé a cada 10% da vida máxima que o paladino perde.",
    [ganho("sofrido", { add: 0.1 })],
  ),
  "setimo-portal": regra("monge", "Sétimo Portal", "o teto do Chi sobe para 7.", [
    teto(7),
  ]),
  // Bater também enche a Graça: o padre que bate chega ao Curar e ao Escudo com ela pronta.
  "graca-pela-luz": regra(
    "padre",
    "Graça pela Luz",
    "a Luz Sagrada e o Castigo Divino dão 1 de Graça cada.",
    [
      nasSkills(
        ["luz-sagrada", "castigo-divino"],
        [somaNaSkill({ resourceGain: 1 })],
      ),
    ],
  ),
  // Subir o teto da Seiva (a ideia da ficha) não mudava nada: a conta não passa de 10 em luta.
  "seiva-farta": regra(
    "druida",
    "Seiva Farta",
    "cada ponto de Seiva vale o dobro: +2% de ATQ e MATQ.",
    [porPonto("poder", 0.02)],
  ),
  // Guardar Reagentes passa a valer alguma coisa: gastar tudo deixa o alquimista sem a guarda.
  "frascos-a-mao": regra(
    "alquimista",
    "Frascos à Mão",
    "com 4 Reagentes ou mais, o alquimista sofre −6% de dano.",
    [estado("frascos-a-mao", 4, "reducao", 0.06)],
  ),
  // A sequência curta deixa alternar dois elementos: a Sobrecarga vale um pouco menos e o extra
  // do elemento sai mais vezes. Com +15% e +20% o perk tirava dano.
  "sintonia-curta": regra(
    "mago",
    "Sintonia Curta",
    "a Sobrecarga sai na segunda magia seguida do mesmo elemento, com +25% de dano no lugar de +30%.",
    [sequencia({ at: 2, bonus: 0.25 })],
  ),
  // Só passar o Foco inteiro entre as salas não se sentia na medida; a corrida começa com ele cheio.
  "folego-de-caca": regra(
    "cacador",
    "Fôlego de Caça",
    "o caçador começa a corrida com o Foco cheio, e o Foco passa inteiro de uma sala para a seguinte.",
    [entreSalas(1, 1)],
  ),
  // O golpe básico entre as skills: é o Passo de Caça do Batedor, maior. Devolver Combo nos
  // finalizadores (a ideia da ficha) não mudava nada: quem limita o finalizador é a recarga.
  "sem-pausa": regra(
    "assassino",
    "Sem Pausa",
    "depois de lançar uma skill, o que falta para o próximo golpe básico cai pela metade.",
    [talento({ swingReset: 0.5 })],
  ),

  // ---------------------------------------------------------------- os Elos (D147)
  // A Muralha de quem não leva o Contra-Golpe num slot: o tanque devolve golpe na janela dela.
  "resposta-de-ferro": elo(
    "guerreiro",
    "Resposta de Ferro",
    ["muralha-de-ferro"],
    "enquanto a Muralha de Ferro dura, cada bloqueio devolve um golpe de 60% do ATQ em quem bateu, como o Contra-Golpe.",
    [tambem("muralha-de-ferro", { hooks: [{ on: "contraGolpe", coef: 0.6 }] })],
  ),
  // A ideia da ficha: o Julgamento cheio renova o Escudo da Fé, e o escudo gasto devolve Fé. Com
  // 10% da vida o Elo rendia mais que o Escudo da Fé inteiro (20% a cada 20 s; o Julgamento sai a
  // cada 8 s): no Juiz solo segurava 45% do dano. Com 4% é metade do ritmo da skill.
  "fe-que-guarda": elo(
    "paladino",
    "Fé que Guarda",
    ["julgamento"],
    "o Julgamento que gasta 3 de Fé põe no paladino um Escudo da Fé pequeno, de 4% da vida máxima por 10 s; não troca um escudo maior.",
    [
      tambem("julgamento", {
        hooks: [
          {
            on: "gasto",
            min: 3,
            effects: [
              {
                type: "escudo",
                target: "proprio",
                pctMaxHp: 0.04,
                durationMs: 10_000,
                keep: true,
              },
            ],
          },
        ],
      }),
    ],
  ),
  // A Palma está nas três builds: a dívida do Dano Adiado cai sem o Purgar num slot e sem Chi.
  "palma-serena": elo(
    "monge",
    "Palma Serena",
    ["palma-de-ferro"],
    "a Palma de Ferro apaga 15% da dívida do Dano Adiado, como um Purgar Tormento pequeno, sem gastar Chi.",
    [tambem("palma-de-ferro", { effects: [{ type: "purga", pct: 0.15 }] })],
  ),
  // A ideia da ficha: o padre que bate também protege (30% do Escudo Sagrado). A Luz sai a cada
  // 3 s e o Escudo a cada 12 s: com os 12% da ficha o Elo rendia mais que a skill inteira (segurava
  // 30% do dano do Inquisidor solo). Com 5% é metade do ritmo dela.
  "abrigo-da-luz": elo(
    "padre",
    "Abrigo da Luz",
    ["luz-sagrada"],
    "a Luz Sagrada põe um Escudo Sagrado pequeno, de 5% do MATQ por 8 s, no aliado com menos vida; não troca um escudo maior.",
    [
      tambem("luz-sagrada", {
        effects: [
          {
            type: "escudo",
            target: "aliado",
            coefMatk: 0.05,
            durationMs: 8000,
            keep: true,
          },
        ],
      }),
    ],
  ),
  // As Raízes espalham os Espinhos: mais um dano contínuo vivo por inimigo é mais um ponto de Seiva.
  // Uma cura pequena nos Espinhos (contínua ou na hora) não mudava nada, e a contínua tirava
  // vitórias do Bosque: a IA contava com ela e segurava o Florescer e o Rejuvenescer de verdade.
  "raiz-brava": elo(
    "druida",
    "Raiz Brava",
    ["raizes"],
    "as Raízes deixam em todos os inimigos atingidos o dano contínuo dos Espinhos, bem mais fraco: 4% do MATQ por segundo, por 8 s.",
    [
      tambem("raizes", {
        effects: [
          {
            type: "dot",
            element: "magico",
            coefPerSec: 0.04,
            durationMs: 8000,
            targets: "area",
          },
        ],
      }),
    ],
  ),
  // "Catalisar aplica Corroído" (a ideia da ficha) quase não mudava nada: o Frasco já mantém o
  // estado em 20 de cada 24 s. O Frasco está nas três builds e catalisa os DoTs do grupo.
  "gatilho-acido": elo(
    "alquimista",
    "Gatilho Ácido",
    ["frasco-de-acido"],
    "o Frasco de Ácido também catalisa, como o Catalisar: os DoTs que estão no alvo, de qualquer aliado, causam na hora 30% do que faltava e continuam.",
    [tambem("frasco-de-acido", { effects: [{ type: "catalisar", pct: 0.3 }] })],
  ),
  // O gelo da Lança e da Nevasca prepara o Meteoro. Deixar Queimando no Meteoro já é uma
  // bifurcação dele (Cratera), e a Seta que sai como Raio em Cadeia valia demais no Arcanista
  // (+9% no chefe) e tirava dano do Piromante, que não tem o Raio num slot.
  "choque-termico": elo(
    "mago",
    "Choque Térmico",
    ["meteoro"],
    "o Meteoro causa +30% de dano em inimigo Gelado (a Lança de Gelo e a Nevasca deixam Gelado).",
    [
      tambem("meteoro", {
        hooks: [{ on: "bonus", when: "estado", state: "gelado", value: 0.3 }],
      }),
    ],
  ),
  // "A armadilha dá 30 de Foco" (a ideia da ficha) não mudava nada: no Armadilheiro quem limita o
  // Tiro Carregado é a recarga, não o Foco. Deixar Sangrando na Chuva já é uma bifurcação dela.
  // A Chuva está no Batedor e no Armadilheiro.
  "chuva-certeira": elo(
    "cacador",
    "Chuva Certeira",
    ["chuva-de-flechas"],
    "a Chuva de Flechas dá ao caçador metade do Foco Mortal por 4 s: +6% de chance de crítico e +12% no multiplicador de crítico.",
    [
      tambem("chuva-de-flechas", {
        effects: [
          {
            type: "buff",
            target: "proprio",
            stat: "critico",
            value: 0.06,
            durationMs: 4000,
          },
          {
            type: "buff",
            target: "proprio",
            stat: "multCritico",
            value: 0.12,
            durationMs: 4000,
          },
        ],
      }),
    ],
  ),
  // O finalizador rompe o veneno da Lâmina e da Fumaça (e o sangramento que ele mesmo abre).
  "veia-aberta": elo(
    "assassino",
    "Veia Aberta",
    ["estripar"],
    "o Estripar rompe os DoTs do alvo: o veneno da Lâmina Envenenada e todo outro dano contínuo, de qualquer aliado, causam na hora 6% do que faltava e continuam.",
    [tambem("estripar", { effects: [{ type: "catalisar", pct: 0.06 }] })],
  ),

  // ---------------------------------------------------------------- as Terceiras vias (D148)
  // No lugar do Executar ou do Golpe Contínuo: o golpe que cresce na luta longa.
  avalanche: via(
    "guerreiro",
    "Avalanche",
    "golpe-esmagador",
    1,
    "cada Golpe Esmagador da luta deixa o seguinte 4% mais forte, até 20%.",
    [fixo({ hooks: [{ on: "bonus", when: "repetido", value: 0.04, max: 5 }] })],
  ),
  // No lugar da Sentença ou do Golpe de Escudo: o golpe do tanque pega a sala.
  "arco-de-luz": via(
    "paladino",
    "Arco de Luz",
    "golpe-sagrado",
    1,
    "o golpe acerta também mais um inimigo.",
    [valor(0, "jumps", 1)],
  ),
  // No lugar do Eco da Dor ou da Calma: a dívida apagada vai inteira para um alvo só.
  "divida-alheia": via(
    "monge",
    "Dívida Alheia",
    "purgar-tormento",
    1,
    "100% do que a purga apagou vira dano no alvo do monge.",
    [valor(0, "focusPct", 1)],
  ),
  // No lugar da Luz Remanescente ou da Prece: a cura de um vira cura de dois.
  "onda-de-luz": via(
    "padre",
    "Onda de Luz",
    "curar",
    1,
    "a cura salta para mais um aliado que esteja abaixo de metade da vida, o de menos vida, com um terço da força.",
    // D155: sem a condição a via valia mais que o dobro das outras no grupo de um curandeiro só
    // (+1,1 degrau nas Masmorras 560 a 700). Cortar a força para um quinto não mudava nada; o
    // salto só em quem precisa leva a +0,6.
    [ajusta(0, { jumps: 1, jumpScale: 1 / 3, jumpBelow: 0.5 })],
  ),
  // No lugar da Seiva Purificadora ou do Semear: a mesma cura, mais depressa.
  "estacao-das-chuvas": via(
    "druida",
    "Estação das Chuvas",
    "rejuvenescer",
    1,
    "a cura contínua entrega o mesmo total em 60% do tempo.",
    [
      escala([0], "durationMs", -0.4, "hot"),
      escala([0], "coefMatkPerSec", 1 / 0.6 - 1, "hot"),
    ],
  ),
  // No lugar da Corrosão ou do Derreter: o frasco deixa dano contínuo dele mesmo.
  "acido-vivo": via(
    "alquimista",
    "Ácido Vivo",
    "frasco-de-acido",
    1,
    "o frasco deixa no alvo um ácido de 8% ATQ por segundo, por 10 s.",
    [
      fixo({
        effects: [
          {
            type: "dot",
            element: "fisico",
            coefPerSec: 0.08,
            durationMs: 10000,
          },
        ],
      }),
    ],
  ),
  // No lugar da Cratera ou do Impacto Certo: meteoros menores, sem conjuração, duas vezes mais.
  "estrela-cadente": via(
    "mago",
    "Estrela Cadente",
    "meteoro",
    1,
    "o Meteoro cai sem conjuração e com metade da recarga, com 60% do dano.",
    [naSkill({ castMs: 0, cooldownMs: 15000 }), potencia([0], -0.4)],
  ),
  // No lugar do Atravessar ou do Tiro na Ferida: o crítico devolve Foco.
  "pulso-firme": via(
    "cacador",
    "Pulso Firme",
    "tiro-carregado",
    1,
    "o tiro que sai crítico devolve 10 de Foco.",
    [fixo({ hooks: [{ on: "critico", resource: 10 }] })],
  ),
  // No lugar da Necrose ou da Lâmina Dupla: o veneno que sustenta. É o fôlego que a classe não tem.
  "beijo-da-vibora": via(
    "assassino",
    "Beijo da Víbora",
    "lamina-envenenada",
    1,
    "3% do dano do veneno da Lâmina cura o aliado com menos vida.",
    [ajusta(1, { leech: 0.03 })],
  ),

  // ---------------------------------------------------------------- fora das skills
  [JOB_XP_PERK]: perk(
    0.05,
    0.05,
    (v) => `+${v} de XP de job.`,
    () => [],
  ),
};

/** O valor no formato da faixa ("12%"). */
export function perkValueText(_t: PerkTemplate, v: number): string {
  return pctOf(v);
}

/**
 * O tamanho do perk na faixa de hoje. O valor rolado antes da D90 numa faixa que mudou vira o da
 * mesma posição (o meio de antes é o meio de hoje), no passo da faixa; o resto fica dentro dela.
 */
export function perkValue(p: ItemPerk): number {
  const t = PERKS[p.skill];
  if (!t) return p.value;
  if (p.v === 2 || !t.legacy) return Math.min(t.max, Math.max(t.min, p.value));
  const [lo, hi] = t.legacy;
  const pos =
    hi > lo ? Math.min(1, Math.max(0, (p.value - lo) / (hi - lo))) : 0.5;
  const steps = Math.round((t.max - t.min) / t.step);
  return Number((t.min + Math.round(pos * steps) * t.step).toFixed(6));
}

/** A frase do perk; `null` se a skill não existe mais (o item fica sem o efeito). */
export function perkText(p: ItemPerk): string | null {
  const t = PERKS[p.skill];
  return t ? t.text(perkValueText(t, perkValue(p))) : null;
}

/** A classe dona do perk: a da skill dele ou a da Regra (`null` para o da Coroa, que vale para todas). */
export function perkClass(p: ItemPerk): ClassId | null {
  const rule = PERKS[p.skill]?.rule;
  if (rule) return rule.cls;
  for (const [cls, kit] of Object.entries(KITS_V2))
    if (kit.skills.some((s) => s.id === p.skill)) return cls as ClassId;
  return null;
}

const kindOf = (id: string): PerkKind => {
  const rule = PERKS[id]?.rule;
  return rule ? (rule.kind ?? "regra") : "numero";
};

/** O tipo do perk: a Regra da classe (D146), o Elo (D147), a Terceira via (D148) ou o número numa skill. */
export function perkKind(p: ItemPerk): PerkKind {
  return kindOf(p.skill);
}

/**
 * As skills de que o perk de Elo e a Terceira via precisam num slot (fora dos slots não fazem
 * nada); nos outros tipos, nada.
 */
export function perkTriggers(p: ItemPerk): readonly string[] {
  return PERKS[p.skill]?.rule?.skills ?? [];
}

/**
 * A bifurcação que a Terceira via toma: a skill, qual das duas (0 = I, 1 = II) e o que a opção C
 * faz, como frase solta (o texto do perk sem o "no lugar da bifurcação").
 */
export function perkFork(
  p: ItemPerk,
): { skill: string; fork: 0 | 1; text: string } | null {
  const rule = PERKS[p.skill]?.rule;
  const skill = rule?.skills?.[0];
  if (rule?.kind !== "via" || skill === undefined) return null;
  const text = rule.effect ?? "";
  return {
    skill,
    fork: rule.fork ?? 1,
    text: text.charAt(0).toUpperCase() + text.slice(1),
  };
}

/** O efeito do perk na skill, para a compilação da build nova. */
export function perkMods(p: ItemPerk): SkillMod[] {
  const t = PERKS[p.skill];
  return t ? t.mods(perkValue(p)) : [];
}

/** O que o perk de Regra, o de Elo ou a Terceira via liga, para um herói da classe `cls`; de outra, nada. */
export function perkTalents(p: ItemPerk, cls: ClassId): readonly TalentMod[] {
  const rule = PERKS[p.skill]?.rule;
  return rule && rule.cls === cls ? rule.talents : [];
}

/** Os perks de Regra de uma classe (hoje, um); com `kind`, os de Elo ou as Terceiras vias (um de cada). */
export function rulePerks(
  cls: ClassId,
  kind: Exclude<PerkKind, "numero"> = "regra",
): string[] {
  return Object.keys(PERKS).filter((id) => {
    const rule = PERKS[id]!.rule;
    return rule?.cls === cls && (rule.kind ?? "regra") === kind;
  });
}

/** A faixa do perk de uma skill, formatada ("de 8% a 16%"; `null` se for fixo). */
export function perkRangeText(skill: string): string | null {
  const t = PERKS[skill];
  if (!t || t.min === t.max) return null;
  return `de ${perkValueText(t, t.min)} a ${perkValueText(t, t.max)}`;
}

/**
 * Os perks que um lendário da classe pode ter: os das skills do kit dela, a Regra dela (D146), o
 * Elo dela (D147) e a Terceira via dela (D148), todos com a mesma chance.
 */
export function perkPool(cls: ClassId): string[] {
  const ids = (KITS_V2[cls]?.skills ?? SKILLS_BY_CLASS[cls]).map((s) => s.id);
  return [
    ...ids.filter((id) => Object.hasOwn(PERKS, id)),
    ...rulePerks(cls),
    ...rulePerks(cls, "elo"),
    ...rulePerks(cls, "via"),
  ];
}

/**
 * Rola um perk para a classe: uma das skills dela, a Regra, o Elo ou a Terceira via (menos os de
 * `exclude`, os que o item já tem), com o tamanho em passos de `step` entre `min` e `max`, todos
 * com a mesma chance. A Regra, o Elo e a Terceira via não têm tamanho.
 *
 * `avoid`: os tipos que não podem sair. É a regra da Arma Suprema (D148): os dois perks dela são
 * de tipos diferentes, e o que rola foge do tipo do outro.
 */
export function rollPerk(
  cls: ClassId,
  exclude: readonly string[],
  rng: RandomSource,
  avoid: readonly PerkKind[] = [],
): ItemPerk {
  const all = perkPool(cls);
  const free = all.filter((id) => !exclude.includes(id));
  const pool = free.filter((id) => !avoid.includes(kindOf(id)));
  const list = pool.length > 0 ? pool : free.length > 0 ? free : all;
  const skill =
    list[Math.min(list.length - 1, Math.floor(rng.next() * list.length))]!;
  const t = PERKS[skill]!;
  const steps = Math.round((t.max - t.min) / t.step);
  const k = Math.min(steps, Math.floor(rng.next() * (steps + 1)));
  return { skill, value: Number((t.min + k * t.step).toFixed(6)), v: 2 };
}
