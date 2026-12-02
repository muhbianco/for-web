import assert from "node:assert/strict";
import test from "node:test";

import { fight } from "../../combat/fight.ts";
import type { EnemyInput, FighterInput } from "../../combat/types.ts";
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
import { MAX_SLOTS } from "../tree.ts";
import {
  type HeroSkillsV2,
  type TrackBuild,
  emptyTrack,
  freshHeroSkillsV2,
} from "./build.ts";
import { KITS_V2 } from "./index.ts";
import type { ClassKit, ForkPick } from "./schema.ts";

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
    // Vida que acaba: dá para ver alvo abaixo de 30% e a luta terminar mais cedo.
    hp: f.stats.atk * 30,
    autoRaw: hits.lacaio,
    attacksPerSecond: 1,
  };
  return {
    chefe: [boss],
    "chefe mágico": [{ ...boss, magicAuto: true }],
    lacaios: [minion, minion, minion, minion],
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

/** Um aliado de dano da build antiga: o buff de grupo e a ameaça precisam de mais alguém. */
function ally(): FighterInput {
  const cls: ClassId = "cacador";
  const ref = R.referenceHero(cls, L);
  return heroFighter(
    structuredClone(R.referenceBalanceHero(cls, L)),
    referenceSkills(cls, ref.tier, ref.job, false),
  );
}

/** As empunhaduras da classe na bateria: a primeira arma de uma mão (com escudo) e a de duas. */
function wields(cls: ClassId): { family: FamilyId; shield: boolean }[] {
  const weapons = CLASSES[cls].weapons as readonly FamilyId[];
  const one = weapons.find((w) => FAMILIES[w].hands === 1);
  const two = weapons.find((w) => FAMILIES[w].hands === 2);
  const canShield = (CLASSES[cls].offhands as readonly string[]).includes(
    "escudo",
  );
  return [
    ...(one ? [{ family: one, shield: canShield }] : []),
    ...(two ? [{ family: two, shield: false }] : []),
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
function battery(kit: ClassKit, hs: HeroSkillsV2): Map<string, string> {
  const out = new Map<string, string>();
  for (const w of wields(kit.cls)) {
    const f = heroFighter(heroOf(kit.cls, w.family, w.shield), hs);
    for (const [name, foes] of Object.entries(scenarios(f)))
      for (const party of [[f], [f, ally()]])
        out.set(
          `${w.family} · ${name} · ${party.length}`,
          fingerprint(fight(party, foes, { maxSeconds: 60, mode: "esperado" })),
        );
  }
  return out;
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
        ...[0, 1, 2].map((k) => rest[(at + k) % rest.length]!),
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
    const bases = slotSets.map((slots) => battery(kit, build(kit, slots)));
    const changes = (tree: Record<string, Partial<TrackBuild>>): boolean =>
      slotSets.some(
        (slots, k) =>
          differs(bases[k]!, battery(kit, build(kit, slots, {}, tree))).length >
          0,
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
}
