import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import {
  type HeroV5,
  type OwnedItem,
  type RpgHeroState,
  AMMO_GRADES,
  balance as B,
  BATCH_MAX,
  CLASS_IDS,
  CLASSES,
  createHero,
  generateItem,
  RpgCommand,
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
  projectNewcomer,
} = await import("./huntAccount.ts");
const { doneText, failText, planIntent, sendCommands } =
  await import("./huntActions.ts");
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
  ...extra,
});
const intent = (
  action: string,
  params: Record<string, unknown>,
  route: HuntRoute = "perfil",
): HuntIntent => ({ id: 1, route, instance: "npc-1", action, params });

/** The plan, checked against the schema of the server's protocol. */
function plan(h: HeroV5 | null, route: HuntRoute, it: HuntIntent) {
  const list = planIntent(it, { route, instance: "npc-1", hero: h });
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
  assert.equal(gear!.length, basesFor("cacador").length);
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
  assert.equal(buy("item:arma:espada", 1), null);
});

test("listas acima de 40 vão em partes, e o +7 só confirma na parte dele", () => {
  const h = hero();
  h.bag = Array.from({ length: BATCH_MAX + 1 }, () => piece({ slot: "anel" }));
  h.bag.push(sword({ refine: 7 }));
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
  const base = sword({ refine: 7 });
  const top = sword({ refine: 9 });
  const low = sword({ refine: 1 });
  const other = sword({ refine: 3 });
  h.bag = [base, low, top, other, piece({ slot: "anel" }, 10)];
  h.stones = 1;
  const a = projectAccount(input("ferreiro", stateOf(h)));
  const q = a.items[base.uid]!.forge!;
  assert.equal(q[0]!.stone, true);
  assert.equal(q[0]!.ok, false); // no ore
  assert.ok(q[0]!.desc.includes("cai para +6"));
  assert.ok(!q[0]!.safe!.includes("cai para"));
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
  assert.equal(smith({ uid, choice: 1 })![0]![1].action, "reforjar");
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
  const before = { ...hero(), bag: [sword({ refine: 7 })], stones: 1 };
  const it = intent(
    "smith",
    { uid: before.bag[0]!.uid, choice: 0 },
    "ferreiro",
  );
  const after = (refine: number, stones = 1) =>
    doneText(it, "ferreiro", before, {
      ...before,
      bag: [{ ...before.bag[0]!, refine }],
      stones,
    });
  assert.equal(after(8), "Subiu para +8.");
  assert.equal(after(6), "Falhou e caiu para +6.");
  assert.equal(after(7), "Falhou: continua +7.");
  assert.equal(after(7, 0), "Falhou, mas a Pedra segurou o +7.");
});

test("Mestre, Dojô e Mula: o que a tela mostra e o que ela manda", () => {
  const h = hero();
  const master = projectAccount(input("mestre", stateOf(h))).master;
  assert.deepEqual(
    master.map((m) => m.ok),
    [false, false, false],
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
  const at = { route: "mercador" as const, instance: "npc-1", hero: h };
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
