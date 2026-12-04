import assert from "node:assert/strict";
import test from "node:test";

import { fight } from "../../combat/fight.ts";
import type {
  EnemyInput,
  FighterInput,
  HeroCarry,
} from "../../combat/types.ts";
import {
  type ClassId,
  type FamilyId,
  CLASSES,
  FAMILIES,
} from "../../content.ts";
import type { BalanceHero } from "../../equipment.ts";
import { heroFighter } from "../../fighter.ts";
import { reference as R } from "../../reference.ts";
import { referenceSkills } from "../../sim/encounters.ts";
import { referenceBuild } from "../../sim/referenceBuild.ts";
import { MAX_SLOTS } from "../tree.ts";
import {
  type HeroSkillsV2,
  type TrackBuild,
  emptyTrack,
  freshHeroSkillsV2,
  trackById,
} from "./build.ts";
import { KITS_V2 } from "./index.ts";
import { planBuild } from "./plan.ts";
import type { BuildPlan, ClassKit, ForkPick } from "./schema.ts";

/**
 * Nenhuma escolha paga é inerte NA LUTA. A compilação já prova que cada opção muda a skill e cada nó
 * muda o lutador (`compile.test.ts`); aqui a prova é a que importa para quem joga: ligada sozinha,
 * cada opção de bifurcação e cada nó de trilha muda o resultado de pelo menos uma luta da bateria.
 * Foi esta bateria que achou o buff próprio de dano que a luta não lia.
 *
 * Vale para toda classe que já tem kit na build nova: a ficha que entrar ganha a prova de graça.
 */

const L = 150;

/** As lutas da bateria: cada uma dá chance a um tipo de efeito de aparecer. */
function scenarios(f: FighterInput): Record<string, EnemyInput[]> {
  const hits = R.monsterHits(L);
  const boss: EnemyInput = {
    archetype: "chefe",
    level: L,
    hp: 1e12,
    // Mais fraco que o chefe de grupo: a dupla tem de durar a luta para a Postura quebrar.
    autoRaw: hits.chefe * 0.4,
    attacksPerSecond: 0.8,
    // Postura, Golpe Pesado e um pulso em todos: impacto, golpe certeiro e dano nos aliados.
    posture: { max: 100 },
    buster: { everySeconds: 10, mult: 2.5 },
    pulse: { everySeconds: 6, raw: hits.pulso * 0.4 },
  };
  const minion: EnemyInput = {
    archetype: "lacaio",
    level: L,
    // Uma família de monstro, para o que cobra por ela.
    family: "morto-vivo",
    // Vida que acaba: dá para ver alvo abaixo de 30% e a luta terminar mais cedo.
    hp: f.stats.atk * 30,
    autoRaw: hits.lacaio,
    attacksPerSecond: 1,
  };
  return {
    chefe: [boss],
    // Bate com magia e amaldiçoa o grupo: MDEF, e o que tira efeito negativo.
    "chefe mágico": [
      {
        ...boss,
        magicAuto: true,
        curse: {
          everySeconds: 8,
          maxSeconds: 6,
          pctPerSecond: 0.02,
          targets: "grupo",
        },
      },
    ],
    lacaios: [minion, minion, minion, minion],
    // Um chefe que mata em segundos: o que segura a morte com a vida baixa aparece aqui.
    letal: [
      {
        archetype: "chefe",
        level: L,
        hp: 1e12,
        autoRaw: hits.chefe * 2.5,
        attacksPerSecond: 1,
      },
    ],
    // Um golpe certeiro que mata, com a vida ainda cheia: o que segura golpe fatal aparece aqui.
    fatal: [
      {
        archetype: "chefe",
        level: L,
        hp: 1e12,
        autoRaw: 1,
        attacksPerSecond: 1,
        buster: { everySeconds: 12, mult: 1e9 },
      },
    ],
    // O golpe que mata vai num aliado, e a parte dele que um tanque puxa para si não mata o
    // tanque: o que salva o aliado, ou o levanta, aparece aqui.
    investida: [
      {
        archetype: "chefe",
        level: L,
        hp: 1e12,
        autoRaw: 1,
        attacksPerSecond: 1,
        charge: { everySeconds: 12, mult: f.stats.hp * 3 },
      },
    ],
    // Um talho físico em todos, forte o bastante para passar de um escudo pequeno, com o tanque
    // bloqueando: a cura que alcança mais de um aliado ferido aparece aqui.
    talho: [
      {
        archetype: "chefe",
        level: L,
        hp: 1e12,
        autoRaw: hits.chefe * 0.4,
        attacksPerSecond: 0.8,
        pulse: { everySeconds: 5, raw: hits.pulso * 2, magic: false },
      },
    ],
    // Um chefe de Postura curta que invoca lacaios caçadores: a janela de Vulnerável de quem bate
    // pouco na barra e o que mexe com os invocados aparecem aqui.
    invocação: [
      {
        archetype: "chefe",
        level: L,
        hp: 1e12,
        autoRaw: hits.chefe * 0.4,
        attacksPerSecond: 0.8,
        posture: { max: 25 },
        summon: {
          everySeconds: 10,
          count: 2,
          minion: { ...minion, hp: 1e12 },
          hunt: true,
        },
      },
    ],
    // Um chefe com Carapaça e Postura longa: o que derruba a Carapaça sem quebrar a barra aparece
    // aqui (o Derreter do Alquimista).
    carapaça: [{ ...boss, posture: { max: 400 }, armor: { reduction: 0.3 } }],
    // Uma fila de monstros fracos com o chefe atrás, e ninguém ali bate de verdade (quem luta
    // sozinho dura a luta toda): o golpe que mata o alvo dele, e o que isso devolve, aparecem
    // aqui.
    abate: [
      ...Array.from({ length: 12 }, () => ({
        ...minion,
        hp: f.stats.atk * 3,
        autoRaw: 1,
      })),
      {
        archetype: "chefe",
        level: L,
        hp: 1e12,
        autoRaw: 1,
        attacksPerSecond: 1,
      },
    ],
  };
}

/** Tudo o que a luta devolve e que uma escolha pode mexer. */
function fingerprint(r: ReturnType<typeof fight>): string {
  const n = (v: number) => Math.round(v * 1e6) / 1e6;
  return JSON.stringify({
    win: r.win,
    seconds: n(r.seconds),
    left: r.enemiesLeft.map(n),
    breaks: r.breaks ?? 0,
    heroes: r.heroes.map((h) => ({
      alive: h.alive,
      damage: n(h.damage),
      auto: n(h.autoDamage),
      healed: n(h.healed),
      taken: n(h.taken),
      absorbed: n(h.absorbed),
      blocks: n(h.blocks),
      potions: h.potionsUsed,
      casts: h.casts,
      resource: h.resource
        ? [n(h.resource.gained), n(h.resource.spent), n(h.resource.end)]
        : null,
      threat: h.threat.map(n),
      hp: n(h.carry.hp),
      mp: n(h.carry.mp),
    })),
  });
}

function heroOf(cls: ClassId, family: FamilyId, shield: boolean): BalanceHero {
  const hero = structuredClone(R.referenceBalanceHero(cls, L));
  if (hero.equipment.arma) hero.equipment.arma.family = family;
  if (!shield) delete hero.equipment.secundaria;
  return hero;
}

/**
 * Um aliado da build antiga: de dano (o buff de grupo e a ameaça precisam de mais alguém) ou de
 * cura (o que lê a cura que vem de um aliado).
 */
function ally(cls: ClassId = "cacador"): FighterInput {
  const ref = R.referenceHero(cls, L);
  return heroFighter(
    structuredClone(R.referenceBalanceHero(cls, L)),
    referenceSkills(cls, ref.tier, ref.job, false),
  );
}

/** O aliado com a build de grupo da build nova: é ela que traz as assinaturas (o Ímpeto). */
function allyV2(cls: ClassId): FighterInput {
  const b = referenceBuild(cls, L, "grupo");
  return heroFighter(b.hero, b.skills);
}

/**
 * As classes em que o segundo do trio vem com a build nova de grupo. O druida do Monge: a Canção
 * (o Ímpeto que o Vento a Favor lê) e a cura contínua (a que a Dívida Partilhada lê).
 */
const TRIO_V2: Partial<Record<ClassId, ClassId | [ClassId, ClassId]>> = {
  monge: "druida",
  // O Alquimista cobra o que os outros plantam: o veneno do Assassino (o Catalisar, a Toxicologia,
  // o recurso que a Pedra Bruta devolve) e a cura contínua do Druida (a Catálise Benigna).
  alquimista: ["assassino", "druida"],
};

/**
 * As bifurcações que a prova dos nós liga, na base e na build com o nó: o nó que mexe na opção de
 * uma bifurcação não tem o que mexer sem ela (o Redemoinho de Golpes, no contra-ataque do Desviar
 * e Devolver).
 */
const NODE_FORKS: Partial<Record<ClassId, HeroSkillsV2["forks"]>> = {
  monge: { "postura-do-salgueiro": ["a", null] },
};

/**
 * As skills que a prova das bifurcações põe ao lado de uma skill, no lugar das três seguintes da
 * ficha, quando a opção só aparece com elas. O Reciclar da Transmutação devolve Reagente: precisa
 * de quem gaste a barra, e desde o D110 (o Reagente pelo tempo da arma) só o Fogo não a esvazia
 * nem com a besta.
 */
const FORK_CONTEXT: Partial<Record<ClassId, Record<string, string[]>>> = {
  alquimista: {
    transmutacao: ["frasco-de-acido", "catalisar", "elixir-de-batalha"],
  },
};

/** Os dois aliados do trio da bateria, quando não são o caçador e o padre. */
const TRIO: Partial<Record<ClassId, [ClassId, ClassId]>> = {
  padre: ["cacador", "druida"],
  druida: ["paladino", "padre"],
  // Um tanque no trio: a Distração do Duelista lê o tanque que cai.
  assassino: ["guerreiro", "padre"],
  // O trio do Caçador tem um tanque no lugar do outro caçador: a Isca vira os lacaios para ele.
  cacador: ["guerreiro", "padre"],
};

/** As empunhaduras da classe na bateria: a primeira arma de uma mão (com escudo) e a de duas. */
type WieldCase = { family: FamilyId; shield: boolean };

/** As que entram a mais: a besta do Caçador, a arma lenta que o Peso do Tiro pede. */
const EXTRA_WIELDS: Partial<Record<ClassId, WieldCase[]>> = {
  cacador: [{ family: "besta", shield: false }],
};

function wields(cls: ClassId): WieldCase[] {
  const weapons = CLASSES[cls].weapons as readonly FamilyId[];
  const one = weapons.find((w) => FAMILIES[w].hands === 1);
  const two = weapons.find((w) => FAMILIES[w].hands === 2);
  const canShield = (CLASSES[cls].offhands as readonly string[]).includes(
    "escudo",
  );
  return [
    ...(one ? [{ family: one, shield: canShield }] : []),
    ...(two ? [{ family: two, shield: false }] : []),
    ...(EXTRA_WIELDS[cls] ?? []),
  ];
}

function build(
  kit: ClassKit,
  slots: string[],
  forks: HeroSkillsV2["forks"] = {},
  tree: Record<string, Partial<TrackBuild>> = {},
): HeroSkillsV2 {
  const hs = freshHeroSkillsV2(kit.cls);
  for (const s of kit.skills) hs.ranks[s.id] = 10;
  const full: HeroSkillsV2["tree"] = {};
  for (const [id, t] of Object.entries(tree))
    full[id] = { ...emptyTrack(), ...t };
  return { ...hs, tier: 4, slots, forks, tree: full };
}

/** Todas as lutas da bateria com esta build, numa impressão só por (empunhadura, luta, grupo). */
function battery(
  kit: ClassKit,
  hs: HeroSkillsV2,
  cases: WieldCase[] = wields(kit.cls),
): Map<string, string> {
  const out = new Map<string, string>();
  // O terceiro é quem cura: para o Padre, um druida (a cura de outro herói é o que a Luz
  // Compartilhada e a Luz sobre Escudo leem). O trio do Druida tem um tanque no lugar do caçador
  // (a Casca de Espinhos, o Cipó e a Pele num herói só leem quem segura o chefe).
  const [second, third] = TRIO[kit.cls] ?? ["cacador", "padre"];
  const v2 = TRIO_V2[kit.cls];
  for (const w of cases) {
    const f = heroFighter(heroOf(kit.cls, w.family, w.shield), hs);
    const trio = Array.isArray(v2)
      ? [f, allyV2(v2[0]), allyV2(v2[1])]
      : [f, v2 ? allyV2(v2) : ally(second), ally(third)];
    const all = scenarios(f);
    for (const [name, foes] of Object.entries(all))
      for (const party of [[f], [f, ally()], trio])
        out.set(
          `${w.family} · ${name} · ${party.length}`,
          fingerprint(fight(party, foes, { maxSeconds: 60, mode: "esperado" })),
        );
    for (const party of [[f], [f, ally()], trio])
      out.set(
        `${w.family} · seco · ${party.length}`,
        fingerprint(
          fight(party, all.chefe!, {
            maxSeconds: 60,
            mode: "esperado",
            carry: party.map(dry),
          }),
        ),
      );
  }
  return out;
}

/**
 * O herói que chega à sala quase sem mana (a quarta sala de uma corrida longa): o que só aparece
 * com a mana no fim (o Sangue em Ouro do Alquimista) aparece na luta "seco".
 */
function dry(p: FighterInput): HeroCarry {
  return {
    hp: p.stats.hp,
    mp: p.stats.mp * 0.05,
    alive: true,
    pots: p.potions.stock,
    cooldowns: {},
    revived: false,
    cheatedDeath: false,
  };
}

/** A empunhadura em que a build recomendada luta: a arma dela, com escudo se ela pede. */
function wieldOf(cls: ClassId, p: BuildPlan): WieldCase {
  const hands = p.wield === "duasMaos" ? 2 : 1;
  const family =
    p.family ??
    (CLASSES[cls].weapons as readonly FamilyId[]).find(
      (w) => FAMILIES[w].hands === hands,
    )!;
  return { family, shield: p.wield === "escudo" };
}

/** Em quais lutas da bateria as duas builds diferem. */
function differs(a: Map<string, string>, b: Map<string, string>): string[] {
  return [...a.keys()].filter((k) => a.get(k) !== b.get(k));
}

for (const kit of Object.values(KITS_V2)) {
  const ids = kit.skills.map((s) => s.id);

  test(`${kit.cls}: nenhuma opção de bifurcação é inerte na luta`, () => {
    const inert: string[] = [];
    for (const s of kit.skills) {
      // A skill no primeiro slot e as três seguintes da ficha para dar contexto.
      const rest = ids.filter((id) => id !== s.id);
      const at = ids.indexOf(s.id);
      const slots = [
        s.id,
        ...(FORK_CONTEXT[kit.cls]?.[s.id] ??
          [0, 1, 2].map((k) => rest[(at + k) % rest.length]!)),
      ];
      const base = battery(kit, build(kit, slots));
      s.forks.forEach((f, i) => {
        for (const p of ["a", "b"] as ForkPick[]) {
          const picks: (ForkPick | null)[] = [null, null];
          picks[i] = p;
          const with_ = battery(kit, build(kit, slots, { [s.id]: picks }));
          if (differs(base, with_).length === 0)
            inert.push(`${s.id}: ${f[p].id}`);
        }
      });
    }
    assert.deepEqual(inert, [], "opções que não mudam nenhuma luta da bateria");
  });

  test(`${kit.cls}: nenhum nó de trilha é inerte na luta`, () => {
    const slotSets = [ids.slice(0, MAX_SLOTS), ids.slice(MAX_SLOTS)];
    const forks = NODE_FORKS[kit.cls] ?? {};
    const bases = slotSets.map((slots) =>
      battery(kit, build(kit, slots, forks)),
    );
    const changes = (tree: Record<string, Partial<TrackBuild>>): boolean =>
      slotSets.some(
        (slots, k) =>
          differs(bases[k]!, battery(kit, build(kit, slots, forks, tree)))
            .length > 0,
      );
    const inert: string[] = [];
    for (const t of kit.tracks) {
      t.fundamentals.forEach((n, i) => {
        const f = [0, 0, 0, 0];
        f[i] = 5;
        if (!changes({ [t.id]: { f } })) inert.push(`${t.id}: ${n.id}`);
      });
      t.notables.forEach((n, i) => {
        const got = [false, false, false, false];
        got[i] = true;
        if (!changes({ [t.id]: { n: got } })) inert.push(`${t.id}: ${n.id}`);
      });
      if (!changes({ [t.id]: { s: true } }))
        inert.push(`${t.id}: ${t.special.id}`);
      if (!changes({ [t.id]: { final: true } }))
        inert.push(`${t.id}: ${t.final.id}`);
    }
    assert.deepEqual(inert, [], "nós que não mudam nenhuma luta da bateria");
  });
  test(`${kit.cls}: nenhuma compra de uma build recomendada é inerte com os slots dela`, () => {
    // A build que o jogo entrega pronta (na migração, na tela) não pode ter ponto morto: tirando uma
    // compra de cada vez, alguma luta da bateria tem de mudar.
    const inert: string[] = [];
    for (const p of kit.plans) {
      const hs = planBuild(kit.cls, 150, p);
      const cases = [wieldOf(kit.cls, p)];
      const base = battery(kit, hs, cases);
      const without = (what: string, other: HeroSkillsV2) => {
        if (differs(base, battery(kit, other, cases)).length === 0)
          inert.push(`${p.id}: ${what}`);
      };
      for (const id of hs.slots)
        (hs.forks[id] ?? []).forEach((pick, i) => {
          if (!pick) return;
          const picks = [...hs.forks[id]!];
          picks[i] = null;
          without(`${id} ${i === 0 ? "I" : "II"}`, {
            ...hs,
            forks: { ...hs.forks, [id]: picks },
          });
        });
      for (const [track, tb] of Object.entries(hs.tree)) {
        const def = trackById(kit, track)!;
        const withTrack = (t: TrackBuild): HeroSkillsV2 => ({
          ...hs,
          tree: { ...hs.tree, [track]: t },
        });
        tb.f.forEach((rank, i) => {
          if (rank === 0) return;
          const f = [...tb.f];
          f[i] = 0;
          without(def.fundamentals[i]!.id, withTrack({ ...tb, f }));
        });
        tb.n.forEach((got, i) => {
          if (!got) return;
          const n = [...tb.n];
          n[i] = false;
          without(def.notables[i]!.id, withTrack({ ...tb, n }));
        });
        if (tb.s) without(def.special.id, withTrack({ ...tb, s: false }));
        if (tb.final) without(def.final.id, withTrack({ ...tb, final: false }));
      }
    }
    assert.deepEqual(
      inert,
      [],
      "compras que não mudam nenhuma luta da bateria",
    );
  });
}
