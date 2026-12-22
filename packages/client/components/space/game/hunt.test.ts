import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import {
  type HeroV5,
  type OwnedItem,
  type RpgHeroState,
  type RpgLobbyView,
  AMMO_GRADES,
  balance as B,
  BATCH_MAX,
  BUILD_BATCH_MAX,
  CLASS_IDS,
  CLASSES,
  createHero,
  DUNGEONS,
  evolveTier,
  FAMILIES,
  generateItem,
  heroRunFighter,
  KITS_V2,
  offhandMismatch,
  packFrames,
  RpgCommand,
  simulateRun,
  switchClass,
} from "@muchat/space-core/game/ot/balance";

import type { Chest, HuntInput, HuntRoute } from "./huntAccount.ts";
import type { HuntIntent } from "./huntActions.ts";

// The texts come through the lingui macro, which only the build expands: here it is the plain text.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@lingui/core/macro")
      return { url: "test:macro", shortCircuit: true };
    const local =
      !!context.parentURL?.includes("/space/game/") &&
      /^\.\/\w+$/.test(specifier);
    return next(local ? `${specifier}.ts` : specifier, context);
  },
  load(url, context, next) {
    return url === "test:macro"
      ? {
          format: "module",
          shortCircuit: true,
          source:
            "export const t = (s, ...v) => s.reduce((a, x, i) => a + v[i - 1] + x);",
        }
      : next(url, context);
  },
});
const {
  baseId,
  comparable,
  HUNT_CLASSES,
  Insights,
  projectAccount,
  projectBattle,
  projectNewcomer,
  projectPlan,
  projectRaise,
} = await import("./huntAccount.ts");
const { doneText, failText, planIntent, sendCommands, studyIntent } =
  await import("./huntActions.ts");
const { BuildDraft, projectBuild } = await import("./huntBuild.ts");
const { basesFor } = await import("./heroModel.ts");

let n = 0;
const uid = () => `i${++n}`;
const fixed = { next: () => 0.5 };
const piece = (
  base: Parameters<typeof generateItem>[0],
  ilvl = 1,
  rarity: Parameters<typeof generateItem>[2] = "raro",
  extra: Partial<OwnedItem> = {},
) =>
  ({
    ...generateItem(base, ilvl, rarity, fixed),
    uid: uid(),
    ...extra,
  }) as OwnedItem;
const sword = (extra: Partial<OwnedItem> = {}) =>
  piece({ slot: "arma", family: "espada" }, 40, "lendario", extra);

function hero(cls: (typeof CLASS_IDS)[number] = "guerreiro"): HeroV5 {
  return { ...createHero(cls, uid), gold: 5000 };
}
const stateOf = (h: HeroV5, extra: Partial<RpgHeroState> = {}) =>
  ({
    hero: h,
    dojo: null,
    run: null,
    rates: { exp: 1 },
    ...extra,
  }) as RpgHeroState;
const input = (
  route: HuntRoute,
  state: RpgHeroState,
  extra: Partial<HuntInput> = {},
): HuntInput => ({
  route,
  player: "Ana",
  state,
  clock: 1_000_000,
  offered: CLASS_IDS,
  people: [{ id: "p2", name: "Bia" }],
  inGroup: false,
  title: "",
  instance: "npc-1",
  peers: 0,
  chest: null,
  insights: new Insights(),
  draft: new BuildDraft(),
  raise: null,
  shopping: null,
  ...extra,
});
const intent = (
  action: string,
  params: Record<string, unknown>,
  route: HuntRoute = "perfil",
): HuntIntent => ({ id: 1, route, instance: "npc-1", action, params });

/** A group of two, Ana leading. */
const lobbyOf = (extra: Partial<RpgLobbyView> = {}): RpgLobbyView => ({
  id: "l1",
  room: "sala",
  tv: "npc-1",
  dungeon: DUNGEONS[0]!.id,
  leader: "ana",
  max: 5,
  expires_at: 0,
  members: [
    { name: "Ana", user_id: "ana", cls: "mago", level: 1 },
    { name: "Bia", user_id: "bia", cls: "padre", level: 1 },
  ],
  loop: false,
  state: "forming",
  run_id: null,
  runs: 0,
  next_at: null,
  last: null,
  stopped: null,
  stopped_detail: null,
  ...extra,
});

/** The plan, checked against the schema of the server's protocol. */
function plan(
  h: HeroV5 | null,
  route: HuntRoute,
  it: HuntIntent,
  draft = new BuildDraft(),
) {
  const list = planIntent(it, { route, instance: "npc-1", hero: h, draft });
  for (const [t, d] of list ?? [])
    assert.ok(
      RpgCommand.safeParse({ v: 1, id: "1", t, d }).success,
      `${t} ${JSON.stringify(d)}`,
    );
  return list;
}

test("os índices fixos do jogo são os do núcleo", () => {
  // TITLES and ARMOR of account_view.gd.
  assert.deepEqual([...HUNT_CLASSES].sort(), [...CLASS_IDS].sort());
  assert.deepEqual(
    HUNT_CLASSES.map((c) => CLASSES[c].armor),
    [
      "pesada",
      "pesada",
      "leve",
      "leve",
      "media",
      "media",
      "media",
      "media",
      "leve",
    ],
  );
  assert.deepEqual(
    HUNT_CLASSES.map((c) => CLASSES[c].titles[3]),
    [
      "Senhor da Guerra",
      "Cruzado",
      "Grão-Mestre",
      "Arcebispo",
      "Arquidruida",
      "Grão-Artífice",
      "Patrulheiro",
      "Mestre das Sombras",
      "Arquimago",
    ],
  );
  assert.deepEqual(Object.keys(AMMO_GRADES), ["comum", "afiada", "runica"]);
  // The price of a point (`cost` in account_view.gd).
  for (let v = 1; v < 200; v++)
    assert.equal(
      B.statCostTo(v + 1) - B.statCostTo(v),
      1 + Math.max(0, Math.ceil((v + 1 - 50) / 10)),
    );
});

test("a conta: herói em uso, classes guardadas, o vestido e a mochila do mais novo ao mais velho", () => {
  const first = hero("guerreiro");
  const swapped = switchClass(first, "mago", uid);
  assert.ok(swapped.ok);
  const h = {
    ...swapped.hero,
    bag: [sword(), piece({ slot: "anel" })],
    supplies: { hp: 0.45, mp: 0.3 },
  };
  const a = projectAccount(input("perfil", stateOf(h)));
  assert.equal(a.active, 8);
  assert.deepEqual(Object.keys(a.classes), ["0", "8"]);
  assert.deepEqual(a.bag, [h.bag[1]!.uid, h.bag[0]!.uid]);
  assert.deepEqual(a.thresholds, [45, 30]);
  const mine = a.classes[8] as { gear: string[]; stats: number[] };
  assert.equal(mine.gear.length, 8);
  assert.ok(mine.gear.every((u) => u === "" || a.items[u]));
  assert.equal(mine.stats.length, 6);
  const weapon = a.items[h.bag[0]!.uid]!;
  assert.deepEqual(
    [weapon.slot, weapon.art, weapon.rarity, weapon.usable, weapon.mark],
    [0, 8, 4, false, 2],
  );
  assert.ok(weapon.lines!.length > 3);
  // Only what the screen of now uses.
  assert.deepEqual([a.vault, a.shared, a.people], [[], [], []]);
  assert.deepEqual(a.offers, [[], [], []]);
  assert.equal(weapon.forge, undefined);
  assert.equal(JSON.stringify(a).includes("null"), false);
});

test("em corrida, toda tela sabe o caminho de volta para a batalha; fora dela, nada", () => {
  const h = hero("mago");
  const d = DUNGEONS[0]!;
  const run = { id: "r1", dungeon: d.id, ends_at: 0 };
  for (const route of ["perfil", "classes", "mercador", "treino"] as const) {
    const at = (extra: Partial<RpgHeroState>, over?: boolean) =>
      projectAccount(input(route, stateOf(h, extra), { over })).battle;
    assert.deepEqual(at({ run }), { name: d.name }, route);
    // An empty object, not a missing field: the game keeps what a field had before.
    assert.deepEqual(at({}), {}, route);
    // The page sees the end of the run before the account does.
    assert.deepEqual(at({ run }, true), {}, route);
  }
  assert.deepEqual(projectBattle(stateOf(h, { run })), { name: d.name });
  // It is not a command: the page opens the run by itself.
  const at = {
    route: "perfil" as const,
    instance: "npc-1",
    hero: h,
    draft: new BuildDraft(),
  };
  assert.equal(planIntent(intent("battle", {}), at), null);
});

test("sem herói: só a escolha, com as classes fechadas marcadas", () => {
  const a = projectNewcomer("Ana", ["guerreiro", "mago"]);
  assert.equal(a.active, -1);
  assert.deepEqual(a.closed, [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(plan(null, "classes", intent("switch", { cls: "mago" })), [
    ["rpg.class", { cls: "mago" }],
  ]);
  assert.equal(
    planIntent(intent("equip", {}), {
      route: "perfil",
      instance: "npc-1",
      hero: null,
      draft: new BuildDraft(),
    }),
    null,
  );
});

test("a comparação sai em pedaços e entra na conta", () => {
  const h = { ...hero("guerreiro"), bag: [] as OwnedItem[] };
  h.level = 60;
  h.bag = [
    sword(),
    ...Array.from({ length: 30 }, () => piece({ slot: "anel" }, 10)),
  ];
  const at = input("perfil", stateOf(h));
  assert.equal(at.insights.work(h, comparable(at), 0), true);
  assert.equal(projectAccount(at).items[h.bag[0]!.uid]!.mark, 0);
  let turns = 0;
  while (at.insights.work(h, comparable(at), 2)) turns++;
  assert.ok(turns > 0);
  const it = projectAccount(at).items[h.bag[0]!.uid]!;
  assert.equal(it.mark, 1);
  assert.equal(it.verdict![1], 1);
  assert.ok(it.lines!.some(([text]) => text.includes("→")));
  // Another hero, another fight.
  assert.equal(at.insights.get({ ...h, level: 61 }, h.bag[0]!), undefined);
});

test("Mercador: ofertas com preço de verdade, e a compra vai pelo nome", () => {
  const h = hero("cacador");
  const a = projectAccount(input("mercador", stateOf(h)));
  const [potions, ammo, gear] = a.offers as { id: string; price: number }[][];
  assert.equal(potions!.length, 6);
  assert.equal(ammo!.length, 3);
  assert.equal(gear!.length, basesFor("cacador", true).length);
  assert.ok([...potions!, ...ammo!, ...gear!].every((o) => o.price > 0));
  const buy = (offer: string, count: number) =>
    plan(h, "mercador", intent("buy", { offer, count }, "mercador"));
  assert.deepEqual(buy("pocao:mp:media", 10), [
    [
      "rpg.shop.buy",
      {
        npc: "npc-1",
        buy: { kind: "pocao", type: "mp", size: "media", count: 10 },
      },
    ],
  ]);
  assert.deepEqual(buy("municao:runica", 2)![0]![1].buy, {
    kind: "municao",
    grade: "runica",
    packs: 2,
  });
  for (const base of basesFor("cacador"))
    assert.deepEqual(buy(baseId(base), 1)![0]![1].buy, { kind: "item", base });
  assert.equal(buy(gear![0]!.id, 2), null);
  assert.equal(buy("pocao:hp:gigante", 1), null);
  assert.equal(buy("pocao:hp:media", 0), null);
  assert.equal(buy("item:arma:inventada", 1), null);
});

test("listas acima de 40 vão em partes, e o +14 só confirma na parte dele", () => {
  const h = hero();
  h.bag = Array.from({ length: BATCH_MAX + 1 }, () => piece({ slot: "anel" }));
  h.bag.push(sword({ refine: 14 }));
  const uids = h.bag.map((x) => x.uid);
  const sold = plan(h, "mercador", intent("sell", { uids }, "mercador"))!;
  assert.deepEqual(
    sold.map(([, d]) => [(d.uids as string[]).length, d.confirm]),
    [
      [BATCH_MAX, undefined],
      [2, true],
    ],
  );
  assert.equal(
    plan(h, "bau", intent("move", { uids, put: true, confirm: true }, "bau"))!
      .length,
    2,
  );
  assert.deepEqual(
    plan(h, "cofre", intent("move", { uids: ["a"], put: false }, "cofre")),
    [["rpg.vault.many", { npc: "npc-1", action: "retirar", uids: ["a"] }]],
  );
  assert.equal(
    plan(h, "bau", intent("move", { uids: ["a", "a"], put: true }, "bau")),
    null,
  );
});

test("Ferreiro: cotações reais e o pedido certo em cada aba", () => {
  const h = hero();
  h.level = 60;
  const base = sword({ refine: 15, fails: { 16: 2 } });
  const top = sword({ refine: 18 });
  const low = sword({ refine: 2 });
  const other = sword({ refine: 6 });
  h.bag = [base, low, top, other, piece({ slot: "anel" }, 10)];
  h.stones = 1;
  const a = projectAccount(input("ferreiro", stateOf(h)));
  const q = a.items[base.uid]!.forge!;
  assert.equal(q[0]!.stone, true);
  assert.equal(q[0]!.ok, false); // no ore
  assert.ok(q[0]!.desc.includes("cai para +14"));
  assert.ok(!q[0]!.safe!.includes("cai para"));
  // Each failure at this level counts on this piece: 70% and two failures are 80%.
  assert.ok(q[0]!.desc.includes("com 80% de chance"), q[0]!.desc);
  assert.ok(q[0]!.fails!.includes("2 vezes no +16"), q[0]!.fails);
  const sure = a.items[low.uid]!.forge![0]!;
  assert.equal(sure.fails, undefined);
  assert.ok(sure.desc.includes("Até o +8 é certo"), sure.desc);
  assert.ok(sure.desc.includes("+5% → +7,5%"), sure.desc);
  assert.deepEqual(q[3]!.consume, [top.uid, low.uid]);
  assert.equal(q[3]!.ok, true);
  const ring = a.items[h.bag[4]!.uid]!.forge!;
  assert.equal(ring[0], null);
  assert.equal(ring[2], null);
  assert.equal(ring[3], null);
  const smith = (params: Record<string, unknown>) =>
    plan(h, "ferreiro", intent("smith", params, "ferreiro"));
  const uid = base.uid;
  assert.deepEqual(smith({ uid, choice: 0, uids: [], protect: true }), [
    ["rpg.smith", { npc: "npc-1", action: "refinar", uid, protect: true }],
  ]);
  assert.deepEqual(smith({ uid: low.uid, choice: 0, protect: true }), [
    ["rpg.smith", { npc: "npc-1", action: "refinar", uid: low.uid }],
  ]);
  assert.deepEqual(smith({ uid, choice: 1 }), [
    ["rpg.smith", { npc: "npc-1", action: "reforjar", uid }],
  ]);
  assert.equal(smith({ uid, choice: 2 })![0]![0], "rpg.smith.perk");
  assert.deepEqual(smith({ uid, choice: 3, uids: q[3]!.consume })![0]![1], {
    npc: "npc-1",
    base: uid,
    uids: [top.uid, low.uid],
  });
  assert.equal(smith({ uid, choice: 4, uids: [low.uid] })!.length, 1);
  assert.equal(smith({ uid: "sumiu", choice: 0 }), null);
  assert.equal(smith({ uid, choice: 9 }), null);
});

test("o que saiu do Ferreiro é lido na conta, não no pedido", () => {
  const before = { ...hero(), bag: [sword({ refine: 17 })], stones: 1 };
  const it = intent(
    "smith",
    { uid: before.bag[0]!.uid, choice: 0 },
    "ferreiro",
  );
  const after = (refine: number, stones = 1) =>
    doneText(it, "ferreiro", before, {
      ...before,
      bag: [
        {
          ...before.bag[0]!,
          refine,
          ...(refine > 17 ? {} : { fails: { 18: 1 } }),
        },
      ],
      stones,
    });
  const next = "Chance do +18 nesta peça: 65%.";
  assert.equal(after(18), "Subiu para +18.");
  assert.equal(after(16), `Falhou e caiu para +16. ${next}`);
  assert.equal(after(17), `Falhou: continua +17. ${next}`);
  assert.equal(after(17, 0), `Falhou, mas a Pedra segurou o +17. ${next}`);
  // Reforjar: only the loose lines are told, the locked ones did not change.
  const lines = (values: number[]) => ({
    ...before,
    bag: [
      {
        ...before.bag[0]!,
        affixes: (["FOR", "VIT", "AGI"] as const).map((id, i) => ({
          id,
          value: values[i]!,
        })),
      },
    ],
  });
  const said = doneText(
    intent(
      "smith",
      { uid: before.bag[0]!.uid, choice: 1, locks: [0, 2] },
      "ferreiro",
    ),
    "ferreiro",
    lines([10, 11, 12]),
    lines([10, 21, 12]),
  );
  assert.ok(said.includes("21") && said.includes("11"), said);
  assert.ok(!said.includes("10") && !said.includes("12"), said);
});

test("Mestre, Dojô e Mula: o que a tela mostra e o que ela manda", () => {
  const h = hero();
  const master = projectAccount(input("mestre", stateOf(h))).master;
  assert.deepEqual(
    master.map((m) => m.ok),
    [false, false, false, true],
  );
  assert.equal(
    plan(h, "mestre", intent("master", { choice: 1 }, "mestre"))![0]![1].action,
    "redistribuir-atributos",
  );
  const there = stateOf(h, { dojo: { instance: "outro", since: 0 } });
  const away = projectAccount(input("treino", there));
  assert.deepEqual(
    [away.training, away.training_elsewhere, away.training_rate],
    [false, true, 0],
  );
  const here = projectAccount(
    input("treino", stateOf(h, { dojo: { instance: "npc-1", since: 0 } }), {
      peers: 2,
    }),
  );
  assert.equal(here.training, true);
  assert.ok(here.training_rate > 0);
  assert.deepEqual(
    plan(h, "treino", intent("dojo", { start: false }, "treino")),
    [["rpg.dojo.stop", {}]],
  );
  const mule = projectAccount(input("banqueiro", stateOf(h)));
  assert.deepEqual(mule.people, [{ id: "p2", name: "Bia" }]);
  const send = { to: "p2", gold: 100, uids: [], confirmations: 1 };
  assert.equal(
    plan(h, "banqueiro", intent("send", send, "banqueiro"))![0]![0],
    "rpg.bank.transfer",
  );
  assert.equal(
    plan(h, "banqueiro", intent("send", { ...send, gold: 1.5 }, "banqueiro")),
    null,
  );
});

test("o baú: revisão, prazo no relógio daqui e histórico", () => {
  const it = sword();
  const chest: Chest = {
    rev: 7,
    items: [piece({ slot: "anel" }), it],
    put_at: { [it.uid]: 900_000 },
    ttl_ms: 500_000,
    gold: 30,
    log: [
      {
        at: 900_000,
        user_id: "p2",
        name: "Bia",
        action: "pos",
        items: [{ name: "Espada", rarity: "raro", refine: 2 }],
        count: 3,
      },
    ],
  };
  const a = projectAccount(input("bau", stateOf(hero()), { chest }));
  assert.equal(a.revision, 7);
  assert.equal(a.shared[0], it.uid);
  const left = a.items[it.uid]!.expires - Date.now() / 1000;
  assert.ok(Math.abs(left - 400) < 3, String(left));
  assert.deepEqual(a.history[0]!.slice(1), [
    "Bia",
    "pôs",
    "Espada +2, e mais 2",
  ]);
  assert.deepEqual(
    plan(hero(), "bau", intent("gold", { amount: -20 }, "bau")),
    [["rpg.chest.gold", { chest: "npc-1", gold: -20 }]],
  );
});

test("um pedido fora da tela, de outro NPC ou malformado não vira comando", () => {
  const h = hero();
  const at = {
    route: "mercador" as const,
    instance: "npc-1",
    hero: h,
    draft: new BuildDraft(),
  };
  assert.equal(planIntent(intent("smith", { uid: "a", choice: 0 }), at), null);
  assert.equal(
    planIntent(
      {
        ...intent("buy", { offer: "municao:comum", count: 1 }),
        instance: "npc-2",
      },
      at,
    ),
    null,
  );
  for (const action of ["toString", "constructor", "rpg.class", ""])
    assert.equal(planIntent(intent(action, {}), at), null);
  assert.equal(
    plan(h, "perfil", intent("attrs", { add: [0, 0, 0, 0, 0, 0] })),
    null,
  );
  assert.equal(
    plan(h, "perfil", intent("attrs", { add: [1, 0, 0, 0, 0, -1] })),
    null,
  );
  assert.deepEqual(
    plan(h, "perfil", intent("attrs", { add: [2, 0, 0, 0, 0, 1] })),
    [["rpg.attrs", { add: { FOR: 2, SOR: 1 } }]],
  );
  assert.equal(plan(h, "perfil", intent("supplies", { hp: 1.2, mp: 0 })), null);
  assert.deepEqual(plan(h, "perfil", intent("grade", { kind: 0, grade: 2 })), [
    ["rpg.belt", { kind: "hp", size: "grande" }],
  ]);
  const worn = h.equipment.arma!.uid;
  assert.deepEqual(
    plan(h, "perfil", intent("equip", { uid: worn, wear: false, slot: 0 })),
    [["rpg.unequip", { slot: "arma" }]],
  );
  assert.equal(
    plan(h, "perfil", intent("equip", { uid: worn, wear: false, slot: 3 })),
    null,
  );
});

/** The server's side of the link: `answer` says what comes back for each command. */
function link(answer: (n: number) => { t: string; d?: object } | null) {
  const fns = new Set<(e: never) => void>();
  const sent: string[] = [];
  return {
    sent,
    listeners: () => fns.size,
    gameSend(type: string) {
      const id = `c${sent.push(type)}`;
      const back = answer(sent.length);
      if (back)
        queueMicrotask(() => {
          for (const fn of [...fns]) fn({ d: {}, ...back, re: id } as never);
        });
      return id;
    },
    onGame(fn: (e: never) => void) {
      fns.add(fn);
      return () => fns.delete(fn);
    },
  };
}

test("os comandos vão um a um, param na recusa e nunca se repetem", async () => {
  const list = [1, 2, 3].map(() => ["rpg.vault.many", {}] as [string, object]);
  const good = link(() => ({ t: "rpg.state" }));
  assert.deepEqual(await sendCommands(good as never, list as never), {
    ok: true,
  });
  assert.equal(good.sent.length, 3);
  assert.equal(good.listeners(), 0);

  const half = link((n) =>
    n === 2 ? { t: "error", d: { code: "not_near" } } : { t: "rpg.state" },
  );
  const refused = await sendCommands(half as never, list as never);
  assert.deepEqual(refused, { ok: false, done: 1, code: "not_near" });
  assert.equal(half.sent.length, 2);
  const uids = Array.from({ length: 90 }, (_, i) => `u${i}`);
  const said = failText(refused as never, intent("move", { uids, put: true }));
  assert.ok(said.startsWith("Só 40 de 90 foram."), said);

  // The third one finds the server's bucket empty and goes again; nothing is lost.
  const busy = link((n) =>
    n === 3 || n === 4
      ? { t: "error", d: { code: "rate_limited" } }
      : { t: "rpg.state" },
  );
  assert.deepEqual(await sendCommands(busy as never, list as never), {
    ok: true,
  });
  assert.equal(busy.sent.length, 5);
  assert.equal(busy.listeners(), 0);

  const mute = link(() => null);
  const lost = await sendCommands(mute as never, list as never, 20);
  assert.deepEqual(lost, { ok: false, done: 0, code: "timeout" });
  assert.equal(mute.sent.length, 1);
  assert.equal(mute.listeners(), 0);
});

// ------------------------------------------------------------ the build

/** With points to spend: job 60 in the tier 3, or everything open at job 120. */
function veteran(
  cls: (typeof CLASS_IDS)[number] = "guerreiro",
  job = 60,
): HeroV5 {
  let h = { ...hero(cls), level: job, job } as HeroV5;
  for (;;) {
    const r = evolveTier(h);
    if (!r.ok) return h;
    h = r.hero;
  }
}
const study = (
  h: HeroV5,
  draft: InstanceType<typeof BuildDraft>,
  action: string,
  params: Record<string, unknown>,
) =>
  studyIntent(intent(action, params), {
    route: "perfil",
    instance: "npc-1",
    hero: h,
    draft,
  });

test("a build da janela é a do herói: slots, pontos, ranks e o motivo de cada recusa", () => {
  const h = veteran();
  const b = projectBuild(h, new BuildDraft())!;
  assert.equal(b.skills.length, 8);
  assert.equal(b.nodes.length, 30);
  assert.equal(b.node_why.length, 30);
  assert.equal(b.node_text.length, 30);
  assert.deepEqual(b.slots, h.skills.slots);
  assert.ok(b.slots.length > 0, "o herói novo já leva skills nos slots");
  assert.ok(b.free > 0);
  assert.equal(b.marks, 0);
  assert.ok(b.skills.some((x) => x.learned && x.why === ""));
  assert.match(b.skills.find((x) => !x.learned)!.opens, /job 70/);
  assert.match(b.node_why[5]!, /Invista mais \d+ na trilha/);
  for (const x of b.skills) {
    assert.equal(x.forks.length, 4);
    assert.ok(x.lines.length > 0);
    assert.ok(x.numbers.length >= 2);
    assert.ok(x.kinds.every(([text]) => !/77|7777/.test(text as string)));
  }
});

test("o rascunho segue a regra do servidor e só vai quando a pessoa confirma", () => {
  const h = veteran();
  const draft = new BuildDraft();
  const skill = projectBuild(h, draft)!.skills.find((x) => !x.why)!;
  const rank = { kind: "rank", skill: skill.id };
  assert.deepEqual(study(h, draft, "draft", { op: "add", target: rank }), {
    kind: "draft",
  });
  const b = projectBuild(h, draft)!;
  const now = b.skills.find((x) => x.id === skill.id)!;
  assert.equal(now.rank, skill.rank + 1);
  assert.equal(now.was, skill.rank);
  assert.equal(b.marks, 1);
  assert.equal(b.free, projectBuild(h, new BuildDraft())!.free - b.cost);
  assert.ok(now.numbers.some(([, a, z, dir]) => a !== z && dir !== 0));

  // A closed node does not go in, and nothing of another class does.
  const track = KITS_V2.guerreiro!.tracks[0]!.id;
  study(h, draft, "draft", { op: "add", target: { kind: "final", track } });
  assert.equal(draft.size, 1);
  assert.equal(
    study(h, draft, "draft", {
      op: "add",
      target: { kind: "rank", skill: "curar" },
    }),
    null,
  );

  assert.deepEqual(plan(h, "perfil", intent("spend", {}), draft), [
    ["rpg.build.spend", { targets: [rank] }],
  ]);
  // The build is not changed with marks on the table.
  assert.equal(plan(h, "perfil", intent("build", { to: 1 }), draft), null);
  study(h, draft, "draft", { op: "undo" });
  assert.equal(plan(h, "perfil", intent("spend", {}), draft), null);
  assert.deepEqual(plan(h, "perfil", intent("build", { to: 1 }), draft), [
    ["rpg.build.swap", { to: 1 }],
  ]);
});

test("o rascunho longo vai em partes, e a parte que foi não é cobrada de novo", () => {
  const h = veteran("guerreiro", 120);
  const draft = new BuildDraft();
  const own = projectBuild(h, draft)!;
  for (const x of own.skills.filter((s) => s.learned))
    for (let i = 0; i < 9; i++)
      study(h, draft, "draft", {
        op: "add",
        target: { kind: "rank", skill: x.id },
      });
  assert.ok(draft.size > BUILD_BATCH_MAX);
  const list = plan(h, "perfil", intent("spend", {}), draft)!;
  assert.equal(list.length, Math.ceil(draft.size / BUILD_BATCH_MAX));
  const left = draft.size - BUILD_BATCH_MAX;
  draft.sent(1);
  assert.equal(draft.size, left);
  // The marks of a class that is not in use anymore go out by themselves.
  assert.equal(projectBuild(hero("mago"), draft)!.marks, 0);
});

test("slots, regra de uso, rajada e objetivo viram os comandos de sempre", () => {
  const h = veteran();
  const slots = [...h.skills.slots].reverse();
  assert.deepEqual(plan(h, "perfil", intent("slots", { slots })), [
    ["rpg.skill.slots", { slots }],
  ]);
  for (const bad of [["curar"], [slots[0], slots[0]], "x"])
    assert.equal(plan(h, "perfil", intent("slots", { slots: bad })), null);

  const skill = slots[0]!;
  const rule = (conditions: unknown) =>
    plan(h, "perfil", intent("rule", { skill, conditions }));
  assert.deepEqual(rule(null), [["rpg.skill.ai", { skill, conditions: null }]]);
  assert.deepEqual(
    rule([{ kind: "inimigos", min: 3 }, { kind: "soEmChefe" }]),
    [
      [
        "rpg.skill.ai",
        {
          skill,
          conditions: [{ kind: "inimigos", min: 3 }, { kind: "soEmChefe" }],
        },
      ],
    ],
  );
  assert.equal(rule([]), null);
  assert.equal(rule([{ kind: "inimigos", min: 21 }]), null);
  assert.equal(rule([{ kind: "meuHpAbaixo", pct: 2 }]), null);
  assert.equal(rule([{ kind: "inventada" }]), null);
  assert.equal(rule(Array(4).fill({ kind: "sempre" })), null);
  // Every ready-made rule is one the server takes.
  for (const cls of CLASS_IDS) {
    const all = veteran(cls, 120);
    for (const x of projectBuild(all, new BuildDraft())!.skills) {
      assert.ok(x.learned);
      for (const conditions of [...x.preset_rules, x.conditions])
        if (conditions.length > 0)
          assert.deepEqual(
            plan(
              all,
              "perfil",
              intent("rule", { skill: x.id, conditions }),
            )![0]![1],
            { skill: x.id, conditions },
            `${cls} ${x.id}`,
          );
    }
  }

  assert.deepEqual(plan(h, "perfil", intent("hold", { hold: false })), [
    ["rpg.build.hold", { hold: false }],
  ]);
  assert.deepEqual(plan(h, "perfil", intent("goal", { goal: 0 })), [
    ["rpg.build.goal", { goal: null }],
  ]);
  assert.deepEqual(plan(h, "perfil", intent("goal", { goal: 1 })), [
    ["rpg.build.goal", { goal: "dano" }],
  ]);
});

test("a ficha: a prévia dos atributos, o melhor da mochila e o descarte", () => {
  const h = { ...hero(), level: 40 } as HeroV5;
  const better = sword();
  h.bag = [better];
  const draft = new BuildDraft();
  const asked = study(h, draft, "raise", {
    add: [5, 0, 0, 0, 0, 0],
    level: 60,
  });
  assert.equal(asked?.kind, "raise");
  const r = projectRaise(h, asked!.kind === "raise" ? asked!.raise : null);
  assert.equal(r.level, 60);
  assert.ok(r.main.some(([, a, b, dir]) => a !== b && dir === 1));
  assert.equal(r.versus.length, 6);
  assert.equal(r.versus[0]!.length, 4);
  assert.equal(study(h, draft, "raise", { add: [1], level: 60 }), null);

  assert.deepEqual(study(h, draft, "plan", {}), { kind: "plan" });
  const p = projectPlan(h);
  assert.equal(p.goals.length, 5);
  assert.ok(p.text);
  assert.ok(
    [...p.changes.map((c) => c[2]), ...p.confirm.map((c) => c[2])].includes(
      better.uid,
    ),
  );
  assert.deepEqual(plan(h, "perfil", intent("auto", {})), [
    ["rpg.autoequip", { apply: true }],
  ]);
  assert.deepEqual(
    plan(h, "perfil", intent("swap", { uid: "a", partner: "b" })),
    [
      ["rpg.equip", { uid: "a" }],
      ["rpg.equip", { uid: "b" }],
    ],
  );
  assert.deepEqual(plan(h, "perfil", intent("discard", { uid: "a" })), [
    ["rpg.discard", { uid: "a" }],
  ]);
  // Nothing the page works out alone reaches the server.
  for (const action of ["draft", "raise", "plan"])
    assert.equal(plan(h, "perfil", intent(action, {})), null);
});

test("as bancadas: reforjar com travas, o 2º perk, a Suprema escolhida e a terceira build", () => {
  const h = hero();
  const arms = [sword({ refine: 18 }), sword(), sword(), sword({ refine: 6 })];
  h.bag = arms;
  const a = projectAccount(input("ferreiro", stateOf(h)));
  const it = a.items[arms[0]!.uid]!;
  assert.equal(it.forge!.length, 5);
  const lines = arms[0]!.affixes.length;
  assert.equal(it.forge![1]!.affixes!.length, lines);
  // The price by how many are locked: three times more for each one.
  assert.equal(it.forge![1]!.lock_gold!.length, lines);
  assert.equal(it.forge![1]!.lock_gold![0], it.forge![1]!.gold);
  assert.equal(it.forge![1]!.lock_gold![2], it.forge![1]!.gold * 9);
  assert.deepEqual(
    [...it.forge![3]!.group!].sort(),
    arms
      .slice(1)
      .map((x) => x.uid)
      .sort(),
  );
  assert.equal(it.forge![3]!.need, B.cfg.supreme.inputs - 1);
  assert.equal(a.fused.length, 21);
  assert.equal(a.fused[20], 14);
  assert.ok(it.find.includes("espada") || it.find.includes("arma"));
  const smith = (params: Record<string, unknown>) =>
    plan(
      h,
      "ferreiro",
      intent("smith", { uid: arms[0]!.uid, ...params }, "ferreiro"),
    );
  assert.deepEqual(smith({ choice: 1, locks: [1] })![0]![1].locks, [1]);
  assert.ok(!("locks" in smith({ choice: 1, locks: [] })![0]![1]));
  // Every line locked, a line that is not there, the same one twice: nothing is sent.
  for (const locks of [arms[0]!.affixes.map((_, i) => i), [99], [0, 0], "0"])
    assert.equal(smith({ choice: 1, locks }), null, JSON.stringify(locks));
  // The bench that is gone: a game from before gets no answer, and nothing is charged.
  assert.equal(smith({ choice: 5, affix: 0 }), null);
  assert.equal(smith({ choice: 2, slot: 1 })![0]![1].slot, 1);
  assert.equal(smith({ choice: 2, slot: 2 }), null);
  assert.deepEqual(
    plan(h, "mestre", intent("master", { choice: 3 }, "mestre")),
    [["rpg.master", { npc: "npc-1", action: "abrir-build" }]],
  );
  const master = projectAccount(input("mestre", stateOf(h)));
  assert.equal(master.master.length, 4);
  assert.equal(master.summary.length, 2);
});

test("o Mercador: o que a corrida pede, a munição em uso e tudo o que ele vende", () => {
  const h = hero("cacador");
  const shopping = {
    dungeon: "x",
    items: [{ kind: "hp" as const, has: 1, from: 5, to: 8, next: 7, many: 52 }],
  };
  const a = projectAccount(input("mercador", stateOf(h), { shopping }));
  const belt = (
    a.offers[0]! as { note: string; quick: [string, number][] }[]
  ).find((o) => o.note)!;
  assert.deepEqual(
    belt.quick.map(([, n]) => n),
    [10, 50, 7, 52],
  );
  const gear = a.offers[2]! as {
    id: string;
    other: boolean;
    lines: unknown[];
  }[];
  assert.ok(gear.some((o) => o.other) && gear.some((o) => !o.other));
  assert.ok(gear.every((o) => o.lines.length > 0));
  const other = gear.find((o) => o.other)!;
  assert.ok(
    plan(
      h,
      "mercador",
      intent("buy", { offer: other.id, count: 1 }, "mercador"),
    ),
  );
  assert.ok(
    plan(h, "mercador", intent("grade", { kind: 2, grade: 0 }, "mercador")),
  );
});

test("TV do Idle Hunt usa o catálogo, a TV e a autoridade de quem está na sala", async () => {
  const { destinations, projectTv, planTv } = await import("./huntTv.ts");
  const state = stateOf(hero("mago"));
  const choices = destinations(state, null, "ana");
  const row = choices.find((x) => x.kind === "cacada" && !x.lock)!;
  assert.ok(row && choices.some((x) => x.lock));
  const room = {
    instance: "npc-1",
    me: "ana",
    hero: state,
    mine: null,
    lobbies: [],
    board: null,
    supply: null,
    now: 1000,
    roomTitle: () => null,
  };
  const base = projectTv(room, choices);
  const cmd = (
    action: string,
    params: Record<string, unknown>,
    data = base,
  ) => {
    const list = planTv(intent(action, params, "tv"), "npc-1", data);
    for (const [t, d] of list ?? [])
      assert.ok(RpgCommand.safeParse({ v: 1, id: "1", t, d }).success, t);
    return list;
  };
  assert.deepEqual(cmd("create", { dungeon: row.id, tv: "fake" }), [
    ["rpg.lobby.create", { dungeon: row.id, tv: "npc-1" }],
  ]);
  assert.equal(
    cmd("create", { dungeon: choices.find((x) => x.lock)!.id }),
    null,
  );
  assert.equal(cmd("start", { dungeon: row.id }), null);
  assert.equal(
    planTv(intent("create", { dungeon: row.id }, "tv"), "other", base),
    null,
  );
  const l = {
    id: "l1",
    room: "sala",
    tv: "npc-1",
    dungeon: row.id,
    leader: "ana",
    max: 5,
    expires_at: 1234,
    members: [{ name: "Ana", user_id: "ana", cls: "mago" as const, level: 1 }],
    loop: false,
    state: "forming" as const,
    run_id: null,
    runs: 0,
    next_at: null,
    last: null,
    stopped: null,
    stopped_detail: null,
  };
  const party = projectTv({ ...room, mine: l }, destinations(state, l, "ana"));
  const start = { lobby: l.id, dungeon: row.id };
  assert.deepEqual(cmd("start", start, party), [["rpg.lobby.start", {}]]);
  // The TV opened in the middle of the group's own fight leads back to it, on the board or not.
  const fighting = projectTv(
    { ...room, mine: { ...l, state: "running", run_id: "r9" } },
    destinations(state, l, "ana"),
  );
  assert.equal((fighting.party as { run: string }).run, "r9");
  assert.equal((party.party as { run: string }).run, "");
  assert.deepEqual(cmd("watch", { id: "r9" }, fighting), [
    ["rpg.run.watch", { id: "r9" }],
  ]);
  assert.equal(cmd("watch", { id: "r8" }, fighting), null);
  assert.equal(cmd("watch", { id: "" }, party), null);
  assert.equal(cmd("start", { ...start, lobby: "old" }, party), null);
  assert.equal(
    cmd(
      "start",
      start,
      projectTv({ ...room, mine: { ...l, pending: true } }, choices),
    ),
    null,
  );
  assert.equal(
    cmd(
      "start",
      start,
      projectTv({ ...room, mine: { ...l, leader: "kai" } }, choices),
    ),
    null,
  );
  assert.deepEqual(cmd("loop", { lobby: l.id, on: true }, party), [
    ["rpg.lobby.loop", { on: true }],
  ]);
  assert.equal(cmd("join", { id: "l1" }, base), null);
  assert.deepEqual(
    cmd("join", { id: "l1" }, projectTv({ ...room, lobbies: [l] }, choices)),
    [["rpg.lobby.join", { tv: "npc-1", id: "l1" }]],
  );
  assert.equal(
    cmd(
      "join",
      { id: "l1" },
      projectTv({ ...room, lobbies: [{ ...l, tv: "other" }] }, choices),
    ),
    null,
  );
  assert.deepEqual(cmd("leave", start, party), [["rpg.lobby.leave", {}]]);
  assert.equal(cmd("watch", { id: "foreign" }, party), null);
  // Cancelling is the leader's, and only while the start is waiting.
  assert.equal(cmd("cancel", { lobby: l.id }, party), null);
  const waiting = projectTv(
    { ...room, mine: { ...l, pending: true, start_at: 4000 } },
    choices,
  );
  assert.deepEqual(cmd("cancel", { lobby: l.id }, waiting), [
    ["rpg.lobby.start", { cancel: true }],
  ]);
  // A group of one has nobody else to close it for.
  assert.equal(cmd("disband", { lobby: l.id }, party), null);
});

test("um destino por inteiro: salas, chances e XP para o tamanho do grupo pedido", async () => {
  const { projectDungeon, regionsOf } = await import("./huntTv.ts");
  const state = stateOf({ ...hero("mago"), level: 60 });
  const boss = DUNGEONS.find((d) => d.kind === "regional" && d.level >= 60)!;
  const at = (size: number, st = state) =>
    projectDungeon(boss.id, size, st, null, "ana") as {
      size: number;
      sizes: number[];
      rooms: unknown[];
      odds: unknown[];
      sources: unknown[];
      xp_line: unknown[];
      lock: string;
    };
  const five = at(5);
  assert.equal(five.size, 5);
  assert.ok(five.sizes.includes(5) && five.rooms.length > 0);
  assert.ok(five.odds.length > 0 && five.sources.length > 0);
  assert.equal(five.xp_line.length, 2);
  // A size the destination does not take falls back to one that it does.
  assert.ok(five.sizes.includes(at(99).size));
  assert.ok(five.lock.startsWith("Conclua antes:"));
  const all = DUNGEONS.map((d) => d.id);
  assert.equal(at(5, stateOf(state.hero, { cleared: all })).lock, "");
  assert.deepEqual(projectDungeon("nada", 5, state, null, "ana"), {});
  const regions = regionsOf(state);
  assert.equal(regions.filter((r) => r.current).length, 1);
});

test("a largada: quem falta, a contagem no relógio do servidor e quem pode cancelar", async () => {
  const { projectStart } = await import("./huntTv.ts");
  const state = stateOf(hero("mago"));
  const l = lobbyOf({
    pending: true,
    prep: [{ user_id: "bia", what: "ferreiro" }],
  });
  const wait = projectStart(l, "ana", 1000, state) as Record<string, unknown>;
  assert.deepEqual(
    [(wait.waiting as string[][])[0]![0], wait.mine, wait.left_ms, wait.leader],
    ["Bia", false, -1, true],
  );
  const go = lobbyOf({ pending: true, prep: [], start_at: 4000 });
  assert.deepEqual(
    [1000, 9000]
      .map((now) => projectStart(go, "bia", now, state))
      .map((x) => [
        (x as { left_ms: number }).left_ms,
        (x as { leader: boolean }).leader,
      ]),
    [
      [3000, false],
      [0, false],
    ],
  );
  assert.deepEqual(projectStart(lobbyOf(), "ana", 0, state), {});
});

test("a corrida na janela: a barra, o medidor, o fim de cada um e o que pode ser pedido", async () => {
  const R = await import("./huntRun.ts");
  const { applyFrames, runStateFrom } =
    await import("../../../../space-client/src/runState.ts");
  const party = [hero("mago"), hero("padre")];
  const fighters = party.map((h) => heroRunFighter(h));
  const dungeon = DUNGEONS.find((d) => d.kind === "cacada")!;
  const result = simulateRun(dungeon, fighters, {
    mode: "aleatorio",
    random: fixed,
    record: true,
    timeline: true,
  });
  const names = ["ana", "bia"];
  const run = {
    id: "r1",
    tv: "npc-1",
    room: "sala",
    dungeon: dungeon.id,
    started_at: 0,
    ends_at: 0,
    auto: false,
    members: party.map((h, i) => ({
      user_id: names[i]!,
      name: names[i]!,
      cls: h.cls,
      level: h.level,
      job: h.job,
      proficiency: h.proficiency,
      hp_max: Math.round(fighters[i]!.stats.hp),
      mp_max: Math.round(fighters[i]!.stats.mp),
      equipment: h.equipment,
      skills: fighters[i]!.skills.map((x) => ({ id: x.id, mana: 1, cd_ms: 9 })),
      supplies: h.supplies,
      belt: h.belt,
      potions: { hp: 3, mp: 2 },
    })),
  } as unknown as Parameters<typeof runStateFrom>[0]["run"];
  const frames = packFrames(result.frames!);
  const live = applyFrames(runStateFrom({ run }), frames.slice(0, 5));
  const cast = R.projectCast(run, "bia", party[1]!);
  assert.deepEqual([cast.focus, cast.member, cast.belt.length], [1, true, 2]);
  assert.equal(R.projectCast(run, "kai", null).member, false);
  const moment = R.projectMoment(live, "ana", party[0]!);
  assert.equal(moment.heroes.length, 2);
  assert.equal(moment.foes.length, live.frame!.x.length);
  assert.ok(moment.flasks.length === 2 && moment.bars.level[0] === "Nível 1");
  // The icons of the effects go with the art, the colour and the explanation of each one.
  assert.deepEqual(
    [moment.fx.heroes.length, moment.fx.foes.length],
    [2, moment.foes.length],
  );
  const chips = frames.flatMap((_, i) => {
    const { fx } = R.projectMoment(
      applyFrames(runStateFrom({ run }), frames.slice(0, i + 1)),
      "ana",
      party[0]!,
    );
    return [...fx.heroes, ...fx.foes].flat();
  });
  assert.ok(chips.length > 0, "no effect in the whole run");
  for (const c of chips) {
    assert.match(c.hue, /^#[0-9a-f]{6}$/);
    assert.ok(c.icon && c.t > 0 && c.n >= 1 && typeof c.good === "boolean");
    assert.ok(c.tip.split("\n").length >= 3, c.tip);
    assert.match(c.tip, /\nOrigem: /);
  }
  const meter = R.projectMeter(live, "ana");
  assert.ok(meter.dmg.length === 2 && meter.dmg.some((x) => x.mine));
  assert.ok(meter.dmg[0]!.part >= meter.dmg[1]!.part);
  assert.deepEqual(R.projectEnd(live, "ana", null, null), {
    end: {},
    items: {},
  });

  // The end: what fell for me is compared with what I wear; for the others it is only read.
  const loot = () => piece({ slot: "anel" }, 1, "raro");
  const over = {
    ...applyFrames(live, frames.slice(5)),
    end: {
      outcome: "vitoria",
      members: names.map((user_id, i) => ({
        user_id,
        dead: i === 1,
        retreated: false,
        reward: {
          xp: 50,
          job_xp: 20,
          gold: 9,
          ores: {},
          stones: 0,
          items: [loot()],
        },
        left: [],
        potions_used: { hp: 1, mp: 0 },
        ammo_used: 0,
        levels_gained: 1,
        jobs_gained: 0,
      })),
    },
  } as unknown as typeof live;
  const after = lobbyOf({ state: "ready", loop: false });
  const { end, items } = R.projectEnd(over, "ana", stateOf(party[0]!), after);
  assert.ok("members" in end && end.win && end.party.leader);
  assert.deepEqual(
    end.members!.map((m) => [m.mine, m.fell, m.items.length]),
    [
      [true, "", 1],
      [false, "caiu", 1],
    ],
  );
  assert.equal(Object.keys(items).length, 2);
  const mine = (items as Record<string, { lines: unknown[] }>)[
    "0:" + over.end!.members[0]!.reward!.items[0]!.uid
  ];
  assert.ok(mine && mine.lines.length > 0);

  const ask = (
    action: string,
    params = {},
    st: typeof live | null = over,
    l: ReturnType<typeof lobbyOf> | null = after,
    me = "ana",
  ) => {
    const c = R.planRun(intent(action, params, "tv"), st, l, me);
    if (c)
      assert.ok(
        RpgCommand.safeParse({ v: 1, id: "1", t: c[0], d: c[1] }).success,
        c[0],
      );
    return c;
  };
  const running = lobbyOf({ state: "running", run_id: "r1" });
  assert.deepEqual(ask("leave", {}, live, running), ["rpg.run.leave", {}]);
  // Who only watches does not leave the run of the others, nor does an ended run have a way out.
  assert.equal(ask("leave", {}, live, running, "kai"), null);
  assert.equal(ask("leave"), null);
  assert.deepEqual(ask("again"), ["rpg.lobby.start", {}]);
  assert.equal(ask("again", {}, live, running), null);
  assert.equal(ask("again", {}, over, after, "bia"), null);
  assert.deepEqual(ask("loop", { on: true }), ["rpg.lobby.loop", { on: true }]);
  assert.equal(ask("loop", { on: false }), null);
  const next = lobbyOf({ state: "ready", pending: true, prep: [] });
  assert.equal(ask("again", {}, over, next), null);
  assert.deepEqual(ask("cancel", {}, over, next), [
    "rpg.lobby.start",
    { cancel: true },
  ]);
  assert.deepEqual(ask("gain", { days: 30 }), ["rpg.stats", { days: 1 }]);
  assert.equal(ask("format"), null);
  assert.deepEqual(R.projectNext(live, next, "ana", 0, null), {});
  assert.ok("place" in R.projectNext(over, next, "ana", 0, null));
  assert.deepEqual(R.projectNext(over, next, "kai", 0, null), {});
});

test("a Suprema conserva a raridade base, mas mostra o refino e o visual próprios", async () => {
  const { huntGear } = await import("./huntGear.ts");
  const h = hero("assassino");
  const axe = piece({ slot: "arma", family: "machado" }, 1, "lendario", {
    supreme: { power: 0.15, inputs: 3 },
    refine: 20,
  });
  if (axe.slot !== "arma") throw Error("Esperava um machado");
  h.equipment = { arma: axe };
  const ordinary = sword({ refine: 7 });
  h.bag = [ordinary];
  const view = projectAccount(input("ferreiro", stateOf(h)));
  const it = view.items[axe.uid]!;
  assert.equal(it.rarity, 4);
  assert.equal(it.kind, "machado");
  assert.equal(it.supreme, true);
  assert.equal(it.refine, 20);
  assert.ok(it.find.includes("suprema"));
  assert.equal(it.forge?.[3], null);
  assert.equal(view.items[ordinary.uid]?.supreme, false);
  assert.equal(view.fused[20], Math.floor(20 * B.cfg.supreme.refineKeep));
  assert.deepEqual(huntGear(h.equipment), {
    weapon: "machado",
    shield: "",
    refine: 20,
    guard: 0,
    supreme: true,
  });
  assert.equal(huntGear({}).weapon, "");
});

test("todas as famílias das nove classes são projetadas sem juntar armas do mesmo ícone", async () => {
  const { huntGear } = await import("./huntGear.ts");
  let pairs = 0;
  let secondary = 0;
  for (const id of CLASS_IDS) {
    const cls = CLASSES[id];
    for (const family of cls.weapons) {
      const weapon = piece({ slot: "arma", family });
      if (weapon.slot !== "arma") throw Error("Esperava arma");
      assert.equal(huntGear({ arma: weapon }).weapon, family);
      pairs++;
      for (const offhand of cls.offhands) {
        if (offhandMismatch(offhand, FAMILIES[family])) continue;
        const off = piece({ slot: "secundaria", offhand });
        if (off.slot !== "secundaria") throw Error("Esperava mão secundária");
        assert.equal(
          huntGear({ arma: weapon, secundaria: off }).shield,
          offhand,
        );
        secondary++;
      }
    }
  }
  assert.equal(pairs, 41);
  assert.equal(secondary, 27);
});
