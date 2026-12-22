import { z } from "zod";

import { validAllocation } from "./attributes.ts";
import {
  AFFIX_IDS,
  ARMOR_SLOTS,
  ARMOR_WEIGHTS,
  CLASS_IDS,
  FAMILY_IDS,
  OFFHAND_IDS,
  RARITY_IDS,
} from "./content.ts";
import { cannotEquip } from "./equipment.ts";
import { type Balance, balance as gameBalance } from "./formulas.ts";
import {
  HERO_VERSION,
  type HeroV5,
  type OwnedItem,
  balanceHero,
  fitItemRules,
  fitVault,
  fitWornGear,
  fitRoster,
  heroAs,
  rosterClasses,
} from "./hero.ts";
import { MATERIALS } from "./items/generate.ts";
import { LEGENDARIES } from "./items/legendary.ts";
import { PERKS } from "./items/perks.ts";
import { skillPoints, skillPointsSpent } from "./skills/tree.ts";
import {
  BUILD_SLOTS,
  FREE_BUILD_SLOTS,
  isV2,
  pointsSpentV2,
} from "./skills/v2/build.ts";
import { BUILD_GOALS } from "./skills/v2/schema.ts";

/**
 * Validação do herói v5 lido do banco (Fase 8). Um documento que não passa NÃO é consertado em
 * silêncio (o erro do `normalizeHero` antigo, que zerava atributos e mochila): volta o motivo, e o
 * servidor recusa e registra.
 */

const count = z.number().int().min(0).max(1e12);
const common = {
  uid: z.string().min(1).max(64),
  ilvl: z.number().int().min(1).max(500),
  rarity: z.enum(RARITY_IDS),
  refine: z.number().int().min(0).max(20),
  affixes: z
    .array(z.object({ id: z.enum(AFFIX_IDS), value: z.number().finite() }))
    .max(6),
  legendary: z
    .string()
    .refine((x) => LEGENDARIES.some((l) => l.id === x))
    .optional(),
  // Os perks rolados no Ferreiro (27/11/2026): até 2 (o 2º só vale na Arma Suprema, D68).
  perks: z
    .array(
      z.object({
        skill: z.string().refine((x) => Object.hasOwn(PERKS, x)),
        value: z.number().finite().min(0).max(1e4),
        // D90: o valor já na faixa de hoje; sem a marca, vale pela posição na faixa de antes.
        v: z.literal(2).optional(),
      }),
    )
    .max(2)
    .optional(),
  // D158: as falhas do refino por nível tentado (cada uma soma na chance daquele nível).
  fails: z
    .partialRecord(
      z.string().regex(/^([1-9]|1[0-9]|20)$/),
      z.number().int().min(1).max(99),
    )
    .optional(),
};
const item = z.union([
  z.object({
    ...common,
    slot: z.literal("arma"),
    family: z.enum(FAMILY_IDS),
    // D68 Arma Suprema: o a mais no dano base (0,10–0,20 hoje; o teto do schema é folga). D111:
    // quantas Lendárias a forja consumiu (a arma de antes não tem o campo).
    supreme: z
      .object({
        power: z.number().min(0).max(1),
        inputs: z.number().int().min(2).max(9).optional(),
      })
      .strict()
      .optional(),
  }),
  z.object({
    ...common,
    slot: z.literal("secundaria"),
    offhand: z.enum(OFFHAND_IDS),
  }),
  z.object({
    ...common,
    slot: z.enum(ARMOR_SLOTS),
    weight: z.enum(ARMOR_WEIGHTS),
  }),
  z.object({ ...common, slot: z.enum(["colar", "anel"]) }),
]);
const itemList = z.array(item);
/** Confere uma lista de itens lida do banco com o esquema do herói (o baú compartilhado, 28/11/2026). */
export function checkItems(
  raw: unknown,
): { ok: true; items: OwnedItem[] } | { ok: false; reason: string } {
  const p = itemList.safeParse(raw);
  return p.success
    ? { ok: true, items: p.data as unknown as OwnedItem[] }
    : { ok: false, reason: `item ${p.error.issues[0]?.path.join(".") ?? "?"}` };
}
const stats = z.object({
  FOR: z.number().int().min(1),
  AGI: z.number().int().min(1),
  VIT: z.number().int().min(1),
  INT: z.number().int().min(1),
  DES: z.number().int().min(1),
  SOR: z.number().int().min(1),
});
const materials = z.partialRecord(z.enum(MATERIALS), count);

const tier = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);
const skillAi = z.record(z.string(), z.array(z.any()).min(1).max(3));
/** A build antiga: Potência, Eficiência e Mecânicas por skill. */
const skillsV1 = z.object({
  tier,
  builds: z.record(
    z.string(),
    z.object({
      potency: z.number().int().min(1).max(20),
      efficiency: z.number().int().min(0).max(5),
      mechanics: z.record(z.string(), z.number().int().min(0).max(5)),
    }),
  ),
  slots: z.array(z.string()).max(4),
  ai: skillAi,
  resets: z.number().int().min(0),
});
/** A build nova (Fase 3 do rework): rank, bifurcações e trilhas. As regras confere `fitHeroSkills`. */
const buildV2 = {
  ranks: z.record(z.string(), z.number().int().min(1).max(10)),
  forks: z.record(
    z.string(),
    z.array(z.union([z.literal("a"), z.literal("b"), z.null()])).max(2),
  ),
  tree: z.record(
    z.string(),
    z.object({
      f: z.array(z.number().int().min(0).max(5)).max(4),
      n: z.array(z.boolean()).max(4),
      s: z.boolean(),
      final: z.boolean(),
    }),
  ),
  slots: z.array(z.string()).max(4),
  ai: skillAi,
  // D94: a build que solta as explosões (sem o campo, segura pela ameaça do tanque).
  burstFree: z.boolean().optional(),
  // D112: o objetivo que o jogador escolheu para a build (sem o campo, o da trilha principal).
  goal: z.enum(BUILD_GOALS).optional(),
  // D156: o que o herói vestia quando a build foi guardada, slot → `uid` da peça. Só referência: a
  // peça que não está mais com o herói é pulada na troca, por isso não se confere aqui.
  gear: z
    .record(z.string().min(1).max(16), z.string().min(1).max(64))
    .refine((g) => Object.keys(g).length <= 16, "gear")
    .optional(),
};
const skillsV2 = z.object({
  v: z.literal(2),
  tier,
  ...buildV2,
  resets: z.number().int().min(0),
  // As builds salvas (GDD §8): a vaga da ativa e as guardadas, pelo número da vaga. `buildSlots`:
  // quantas vagas a classe tem quando abriu a terceira no Mestre (D149); sem o campo, as de graça.
  buildSlots: z
    .number()
    .int()
    .min(FREE_BUILD_SLOTS)
    .max(BUILD_SLOTS)
    .optional(),
  active: z
    .number()
    .int()
    .min(0)
    .max(BUILD_SLOTS - 1)
    .optional(),
  saved: z.array(z.object(buildV2).nullable()).max(BUILD_SLOTS).optional(),
});

const level = z.number().int().min(1).max(500);
const proficiency = {
  proficiency: z.number().int().min(1).max(5000),
  proficiencyXp: z.number().min(0).finite(),
};

/** O que é de cada classe (28/11/2026): o da classe em uso fica no herói; o das outras, em `roster`. */
const classState = {
  job: z.number().int().min(1).max(150),
  jobXp: count,
  attrs: stats,
  attrResets: z.number().int().min(0),
  // A nova primeiro: a antiga não tem `v` e a nova não tem `builds`, uma não passa pela outra.
  skills: z.union([skillsV2, skillsV1]),
  // A build antiga de quem foi migrado, guardada por 30 dias (`SKILLS_V1_KEEP_MS`).
  skillsV1: skillsV1.optional(),
  skillsV1At: z.number().int().min(0).optional(),
  equipment: z.record(z.string(), item),
};

export const heroV5Schema = z.object({
  v: z.literal(HERO_VERSION),
  cls: z.enum(CLASS_IDS),
  level,
  xp: count,
  ...proficiency,
  ...classState,
  // D160 (22/12/2026): o nível é de cada classe e a Proficiência, da conta. O documento de antes vem sem
  // o nível e com a Proficiência em cada uma: a leitura acerta (`fitRoster`).
  roster: z
    .partialRecord(
      z.enum(CLASS_IDS),
      z.object({
        ...classState,
        level: level.optional(),
        xp: count.optional(),
        ...z.object(proficiency).partial().shape,
      }),
    )
    .optional(),
  // Sem teto desde 28/11/2026 (mochila sem limite): o limite físico é o do documento no servidor.
  bag: z.array(item),
  gold: count,
  potions: z.object({
    hp: z.object({ pequena: count, media: count, grande: count }),
    mp: z.object({ pequena: count, media: count, grande: count }),
  }),
  belt: z.object({
    hp: z.enum(["pequena", "media", "grande"]),
    mp: z.enum(["pequena", "media", "grande"]),
  }),
  ammo: z.partialRecord(z.enum(["comum", "afiada", "runica"]), count),
  ammoInUse: z.enum(["comum", "afiada", "runica"]).optional(),
  ores: materials,
  essence: count,
  stones: count,
  // O cofre da conta (de volta em 28/11/2026, só itens). `gold` e `expansions` são do cofre de antes:
  // a leitura leva o ouro para a mão (`fitVault`).
  vault: z
    .object({
      items: z.array(item),
      gold: count.optional(),
      expansions: z.number().int().min(0).max(100).optional(),
    })
    .optional(),
  supplies: z.object({
    hp: z.number().min(0).max(1),
    mp: z.number().min(0).max(1),
  }),
  autoEquip: z.boolean(),
  dojo: z.object({ since: z.number().int().min(0) }).nullable(),
  itemRules: z.number().int().min(0).optional(),
});

export type HeroCheck =
  | {
      ok: true;
      hero: HeroV5;
      /** Peças tiradas por `fitGear` (regra de item que mudou). */
      gearMoved: number;
      /** Itens levados para a faixa de afixo de agora por `fitGear` (D64). */
      itemsRescaled: number;
      /** O ouro do cofre de antes que foi para a mão (`fitVault`, 28/11/2026). */
      vaultGold: number;
      /** O cofre de antes mudou de forma (ouro ou ampliação saíram): o servidor grava. */
      vaultFit: boolean;
      /** As classes guardadas eram da regra de antes (D160: `fitRoster`): o servidor grava. */
      rosterFit: boolean;
    }
  | { ok: false; reason: string };

/**
 * Confere forma e coerência de cada classe da conta (pontos de atributo pelo nível, de skill pelo job,
 * o que está vestido cabe), as classes guardadas sem a classe em uso e os ids únicos em tudo o que a
 * conta tem (o vestido de cada classe, a mochila e o cofre).
 */
export function checkHero(
  doc: unknown,
  B: Balance = gameBalance,
  opts: {
    /**
     * Antes de conferir o que está vestido, tira o que a regra de item de agora não deixa vestir
     * (`fitWornGear`, 27/11/2026). É o que a leitura do servidor usa; sem isso, a regra que mudou
     * recusaria o herói inteiro.
     */
    fitGear?: boolean;
  } = {},
): HeroCheck {
  const p = heroV5Schema.safeParse(doc);
  if (!p.success)
    return { ok: false, reason: `forma: ${p.error.issues[0]?.path.join(".")}` };
  const read = p.data as unknown as HeroV5;
  if (read.roster?.[read.cls])
    return { ok: false, reason: "classe em uso também guardada" };
  // As classes e o cofre de antes, e as regras de item de agora, antes de conferir.
  const roster = opts.fitGear ? fitRoster(read) : { hero: read, changed: false };
  const vault = opts.fitGear
    ? fitVault(roster.hero)
    : { hero: roster.hero, gold: 0 };
  const rules = opts.fitGear
    ? fitItemRules(vault.hero, B)
    : { hero: vault.hero, rescaled: 0 };
  const fit = opts.fitGear
    ? fitWornGear(rules.hero, B)
    : { hero: rules.hero, moved: [] };
  const h = fit.hero;
  const uids = [
    ...h.bag.map((x) => x.uid),
    ...(h.vault?.items ?? []).map((x) => x.uid),
  ];
  for (const cls of [h.cls, ...rosterClasses(h)]) {
    const c = heroAs(h, cls)!;
    const bad = classProblem(c, B);
    if (bad) return { ok: false, reason: cls === h.cls ? bad : `${cls}: ${bad}` };
    uids.push(...Object.values(c.equipment).map((x) => x!.uid));
  }
  if (new Set(uids).size !== uids.length)
    return { ok: false, reason: "item repetido" };
  return {
    ok: true,
    hero: h,
    gearMoved: fit.moved.length,
    itemsRescaled: rules.rescaled,
    vaultGold: vault.gold,
    vaultFit: vault.hero !== roster.hero,
    rosterFit: roster.changed,
  };
}

/** O que está errado na classe em uso de `h` (pontos e o que veste), ou `null`. */
function classProblem(h: HeroV5, B: Balance): string | null {
  if (!validAllocation(h.level, h.attrs, B))
    return "atributos acima dos pontos do nível";
  const spent = isV2(h.skills)
    ? pointsSpentV2(h.skills, B)
    : skillPointsSpent(h.skills);
  if (spent > skillPoints(h.job, B)) return "skills acima dos pontos do job";
  if (isV2(h.skills))
    for (const b of h.skills.saved ?? [])
      if (b && pointsSpentV2(b, B) > skillPoints(h.job, B))
        return "build guardada acima dos pontos do job";
  for (const [slot, it] of Object.entries(h.equipment)) {
    if (!it || it.slot !== slot) return `slot ${slot}`;
    const others = { ...h.equipment } as Record<string, unknown>;
    delete others[slot];
    const err = cannotEquip(
      balanceHero({ ...h, equipment: others as HeroV5["equipment"] }),
      it,
      B,
    );
    // O requisito de nível vale para vestir, não para continuar vestido.
    if (err && err !== "nivel-baixo") return `${slot}: ${err}`;
  }
  return null;
}
