import type { SkillHook } from "../combat/types.ts";
import type { ClassId } from "../content.ts";
import { efeito, fis, gancho, valor } from "../skills/dsl.ts";
import { SKILLS_BY_CLASS } from "../skills/index.ts";
import { corte, depois, escala, principal } from "../skills/v2/dsl.ts";
import { KITS_V2 } from "../skills/v2/index.ts";
import type { SkillMod } from "../skills/v2/schema.ts";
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
 */

/**
 * Um perk no item: a skill e o tamanho que saiu. `v: 2` marca o valor já na faixa de hoje; sem a
 * marca, o valor foi rolado antes da D90 e vale pela posição dele na faixa de antes (`legacy`).
 */
export interface ItemPerk {
  skill: string;
  value: number;
  v?: 2;
}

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

/** A classe dona da skill do perk (`null` para o da Coroa, que vale para todas). */
export function perkClass(p: ItemPerk): ClassId | null {
  for (const [cls, kit] of Object.entries(KITS_V2))
    if (kit.skills.some((s) => s.id === p.skill)) return cls as ClassId;
  return null;
}

/** O efeito do perk na skill, para a compilação da build nova. */
export function perkMods(p: ItemPerk): SkillMod[] {
  const t = PERKS[p.skill];
  return t ? t.mods(perkValue(p)) : [];
}

/** A faixa do perk de uma skill, formatada ("de 8% a 16%"; `null` se for fixo). */
export function perkRangeText(skill: string): string | null {
  const t = PERKS[skill];
  if (!t || t.min === t.max) return null;
  return `de ${perkValueText(t, t.min)} a ${perkValueText(t, t.max)}`;
}

/** As skills em que o perk de um lendário da classe pode cair: as do kit dela. */
export function perkPool(cls: ClassId): string[] {
  const ids = (KITS_V2[cls]?.skills ?? SKILLS_BY_CLASS[cls]).map((s) => s.id);
  return ids.filter((id) => Object.hasOwn(PERKS, id));
}

/**
 * Rola um perk para a classe: uma das skills dela (menos as de `exclude`, as que o item já tem), com
 * o tamanho em passos de `step` entre `min` e `max`, todos com a mesma chance.
 */
export function rollPerk(
  cls: ClassId,
  exclude: readonly string[],
  rng: RandomSource,
): ItemPerk {
  const all = perkPool(cls);
  const pool = all.filter((id) => !exclude.includes(id));
  const list = pool.length > 0 ? pool : all;
  const skill =
    list[Math.min(list.length - 1, Math.floor(rng.next() * list.length))]!;
  const t = PERKS[skill]!;
  const steps = Math.round((t.max - t.min) / t.step);
  const k = Math.min(steps, Math.floor(rng.next() * (steps + 1)));
  return { skill, value: Number((t.min + k * t.step).toFixed(6)), v: 2 };
}
