import { t } from "@lingui/core/macro";
import {
  type HeroV5,
  type OwnedItem,
  AMMO_GRADES,
  balance as B,
  BATCH_MAX,
  BUILD_GOALS,
  CLASS_IDS,
  isSupreme,
  itemPerks,
  itemTooltip,
  KITS_V2,
  MAX_SLOTS,
  perkText,
  POTION_SIZES,
  sellNeedsConfirm,
  stoneMatters,
  validLocks,
} from "@muchat/space-core/game/ot/balance";

import { errorText } from "./gameText";
import type { GameLink } from "./gameUi";
import {
  basesFor,
  findItem,
  GEAR_ORDER,
  gold,
  newBuildHero,
  pct,
  STAT_ORDER,
} from "./heroModel";
import { type HuntRaise, type HuntRoute, baseId } from "./huntAccount";
import { type BuildDraft, readRule, readTarget } from "./huntBuild";

/** What the player asked for in the game's window. Only the names travel: never a price or a total. */
export interface HuntIntent {
  id: number;
  route: string;
  instance: string;
  action: string;
  params: Record<string, unknown>;
}

export type Command = [type: string, data: Record<string, unknown>];

/** The screens an action may come from (the hero's two are one: the game goes from one to the other). */
const FROM: Record<string, readonly HuntRoute[]> = {
  equip: ["perfil", "classes"],
  attrs: ["perfil", "classes"],
  supplies: ["perfil", "classes"],
  grade: ["perfil", "classes", "mercador"],
  discard: ["perfil", "classes"],
  auto: ["perfil", "classes"],
  swap: ["perfil", "classes"],
  goal: ["perfil", "classes"],
  spend: ["perfil", "classes"],
  slots: ["perfil", "classes"],
  rule: ["perfil", "classes"],
  hold: ["perfil", "classes"],
  build: ["perfil", "classes"],
  switch: [
    "perfil",
    "classes",
    "mercador",
    "ferreiro",
    "banqueiro",
    "cofre",
    "mestre",
    "treino",
    "bau",
  ],
  buy: ["mercador"],
  sell: ["mercador"],
  smith: ["ferreiro"],
  send: ["banqueiro"],
  move: ["cofre", "bau"],
  gold: ["bau"],
  master: ["mestre"],
  dojo: ["treino"],
};
const MASTER = [
  "evoluir",
  "redistribuir-atributos",
  "redistribuir-skills",
  "abrir-build",
];
const AMMO = Object.keys(AMMO_GRADES);
const MAX_GOLD = 1e12;

const int = (v: unknown, min: number, max: number): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max
    ? v
    : null;
const share = (v: unknown) =>
  typeof v === "number" && v >= 0 && v <= 1 ? v : null;
const text = (v: unknown) => (typeof v === "string" && v ? v : null);
function uidsOf(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length === 0) return null;
  if (!v.every((x) => typeof x === "string" && x)) return null;
  return new Set(v).size === v.length ? (v as string[]) : null;
}
/** More pieces than a command takes go one part after the other. */
function parts(uids: string[], make: (uids: string[]) => Command): Command[] {
  const out: Command[] = [];
  for (let i = 0; i < uids.length; i += BATCH_MAX)
    out.push(make(uids.slice(i, i + BATCH_MAX)));
  return out;
}

/** Up to this many points of one attribute go in one command. */
const MAX_RAISE = 5000;

/** The six numbers of the attribute editor, or null when they are not that. */
function raiseOf(raw: unknown): HuntRaise["add"] | null {
  if (!Array.isArray(raw) || raw.length !== STAT_ORDER.length) return null;
  const add: HuntRaise["add"] = {};
  for (const [i, x] of raw.entries()) {
    const n = int(x, 0, MAX_RAISE);
    if (n === null) return null;
    if (n > 0) add[STAT_ORDER[i]!] = n;
  }
  return add;
}

/** What the screens work out with the page alone: the server hears nothing until the player confirms. */
export type Study =
  | { kind: "draft" }
  | { kind: "raise"; raise: HuntRaise }
  | { kind: "plan" };

/** Applies a request that stays in the page, or null when it is not one. */
export function studyIntent(
  intent: HuntIntent,
  at: {
    route: HuntRoute;
    instance: string;
    hero: HeroV5 | null;
    draft: BuildDraft;
  },
): Study | null {
  const { action, params: p } = intent;
  const h = at.hero;
  if (!h || intent.instance !== at.instance) return null;
  if (at.route !== "perfil" && at.route !== "classes") return null;
  if (action === "plan") return { kind: "plan" };
  if (action === "raise") {
    const add = raiseOf(p.add);
    const level = int(p.level, 1, 500);
    return add && level ? { kind: "raise", raise: { add, level } } : null;
  }
  if (action !== "draft") return null;
  const own = newBuildHero(h);
  if (!own) return null;
  if (p.op === "undo") at.draft.undo();
  else if (p.op === "clear") at.draft.clear();
  else {
    const target = p.op === "add" ? readTarget(h, p.target) : null;
    if (!target) return null;
    at.draft.add(own, target);
  }
  return { kind: "draft" };
}

/**
 * The server commands of an intent, the same ones the dialogs send, or null when it is not one: out
 * of its screen, for another NPC, with a value of the wrong kind. What is allowed is the server's to say.
 */
export function planIntent(
  intent: HuntIntent,
  at: {
    route: HuntRoute;
    instance: string;
    hero: HeroV5 | null;
    draft: BuildDraft;
  },
): Command[] | null {
  const { action, params: p } = intent;
  const from = Object.hasOwn(FROM, action) ? FROM[action]! : null;
  if (!from?.includes(at.route) || intent.instance !== at.instance) return null;
  const h = at.hero;
  if (action === "switch") {
    const cls = CLASS_IDS.find((c) => c === p.cls);
    return cls ? [[h ? "rpg.hero.switch" : "rpg.class", { cls }]] : null;
  }
  if (!h) return null;
  const npc = at.instance;
  switch (action) {
    case "equip": {
      const uid = text(p.uid);
      if (!uid) return null;
      if (p.wear === true) return [["rpg.equip", { uid }]];
      const slot = GEAR_ORDER[int(p.slot, 0, GEAR_ORDER.length - 1) ?? -1];
      return slot && h.equipment[slot]?.uid === uid
        ? [["rpg.unequip", { slot }]]
        : null;
    }
    case "attrs": {
      const add = raiseOf(p.add);
      return add && Object.keys(add).length > 0
        ? [["rpg.attrs", { add }]]
        : null;
    }
    case "discard": {
      const uid = text(p.uid);
      return uid ? [["rpg.discard", { uid }]] : null;
    }
    case "auto":
      return [["rpg.autoequip", { apply: true }]];
    case "swap": {
      // An arm may come with the off hand it was measured with: one after the other.
      const uid = text(p.uid);
      if (!uid) return null;
      const partner = text(p.partner);
      return [
        ["rpg.equip", { uid }],
        ...(partner ? [["rpg.equip", { uid: partner }] as Command] : []),
      ];
    }
    case "goal": {
      const goal = int(p.goal, 0, BUILD_GOALS.length);
      return goal === null
        ? null
        : [["rpg.build.goal", { goal: goal ? BUILD_GOALS[goal - 1] : null }]];
    }
    case "spend":
      return at.draft.size > 0 ? at.draft.commands() : null;
    case "slots": {
      const kit = KITS_V2[h.cls]?.skills ?? [];
      const slots = Array.isArray(p.slots) ? p.slots : null;
      if (!slots || slots.length > MAX_SLOTS) return null;
      if (new Set(slots).size !== slots.length) return null;
      return slots.every((id) => kit.some((s) => s.id === id))
        ? [["rpg.skill.slots", { slots }]]
        : null;
    }
    case "rule": {
      const rule = readRule(h, p.skill, p.conditions);
      return rule ? [["rpg.skill.ai", { ...rule }]] : null;
    }
    case "hold":
      return typeof p.hold === "boolean"
        ? [["rpg.build.hold", { hold: p.hold }]]
        : null;
    case "build": {
      const to = int(p.to, 0, 2);
      return to === null || at.draft.size > 0
        ? null
        : [["rpg.build.swap", { to }]];
    }
    case "supplies": {
      const hp = share(p.hp);
      const mp = share(p.mp);
      return hp === null || mp === null ? null : [["rpg.supplies", { hp, mp }]];
    }
    case "grade": {
      const kind = int(p.kind, 0, 2);
      const grade = int(p.grade, 0, 2);
      if (kind === null || grade === null) return null;
      return kind === 2
        ? [["rpg.ammo", { grade: AMMO[grade] }]]
        : [
            [
              "rpg.belt",
              { kind: kind === 0 ? "hp" : "mp", size: POTION_SIZES[grade] },
            ],
          ];
    }
    case "buy": {
      const offer = text(p.offer);
      const count = int(p.count, 1, 10_000);
      if (!offer || count === null) return null;
      const [kind, a, b] = offer.split(":");
      const size = POTION_SIZES.find((s) => s === b);
      if (kind === "pocao" && (a === "hp" || a === "mp") && size)
        return [["rpg.shop.buy", { npc, buy: { kind, type: a, size, count } }]];
      if (kind === "municao" && AMMO.includes(a ?? ""))
        return [
          ["rpg.shop.buy", { npc, buy: { kind, grade: a, packs: count } }],
        ];
      const base = basesFor(h.cls, true).find((x) => baseId(x) === offer);
      return base && count === 1
        ? [["rpg.shop.buy", { npc, buy: { kind: "item", base } }]]
        : null;
    }
    case "sell": {
      const uids = uidsOf(p.uids);
      if (!uids) return null;
      // The game asked already, naming the refined and the Legendary ones.
      const risky = new Set(
        h.bag.filter((x) => sellNeedsConfirm(x)).map((x) => x.uid),
      );
      return parts(uids, (list) => [
        "rpg.shop.sell.many",
        {
          npc,
          uids: list,
          ...(list.some((u) => risky.has(u)) ? { confirm: true } : {}),
        },
      ]);
    }
    case "smith": {
      const choice = int(p.choice, 0, 4);
      if (choice === 4) {
        const uids = uidsOf(p.uids);
        return uids
          ? parts(uids, (list) => [
              "rpg.smith.dismantle.many",
              { npc, uids: list },
            ])
          : null;
      }
      const uid = text(p.uid);
      const item = uid ? findItem(h, uid)?.item : undefined;
      if (!item) return null;
      if (choice === 0)
        return [
          [
            "rpg.smith",
            {
              npc,
              action: "refinar",
              uid,
              ...(p.protect === true && h.stones > 0 && stoneMatters(item)
                ? { protect: true }
                : {}),
            },
          ],
        ];
      if (choice === 1) {
        // The lines that stay, by their place on the piece. A game from before the locks sends none.
        const locks = p.locks ?? [];
        if (
          !Array.isArray(locks) ||
          (locks.length > 0 && !validLocks(item, locks as number[]))
        )
          return null;
        return [
          [
            "rpg.smith",
            {
              npc,
              action: "reforjar",
              uid,
              ...(locks.length > 0 ? { locks } : {}),
            },
          ],
        ];
      }
      if (choice === 2) {
        const slot = int(p.slot ?? 0, 0, 1);
        return slot === null
          ? null
          : [["rpg.smith.perk", { npc, uid, action: "rolar", slot }]];
      }
      const uids = choice === 3 ? uidsOf(p.uids) : null;
      return uids ? [["rpg.smith.supreme", { npc, base: uid, uids }]] : null;
    }
    case "send": {
      const to = text(p.to);
      const amount = int(p.gold, 0, MAX_GOLD);
      const uids =
        Array.isArray(p.uids) && p.uids.length === 0 ? [] : uidsOf(p.uids);
      const confirmations = int(p.confirmations, 1, 2);
      if (!to || amount === null || !uids || confirmations === null)
        return null;
      return [
        ["rpg.bank.transfer", { npc, to, gold: amount, uids, confirmations }],
      ];
    }
    case "move": {
      const uids = uidsOf(p.uids);
      if (!uids || typeof p.put !== "boolean") return null;
      if (at.route === "cofre")
        return parts(uids, (list) => [
          "rpg.vault.many",
          { npc, action: p.put ? "guardar" : "retirar", uids: list },
        ]);
      return parts(uids, (list) =>
        p.put
          ? [
              "rpg.chest.put",
              {
                chest: npc,
                uids: list,
                ...(p.confirm === true ? { confirm: true } : {}),
              },
            ]
          : ["rpg.chest.take", { chest: npc, uids: list }],
      );
    }
    case "gold": {
      const amount = int(p.amount, -MAX_GOLD, MAX_GOLD);
      return amount ? [["rpg.chest.gold", { chest: npc, gold: amount }]] : null;
    }
    case "master": {
      const choice = int(p.choice, 0, MASTER.length - 1);
      return choice === null
        ? null
        : [["rpg.master", { npc, action: MASTER[choice] }]];
    }
    case "dojo":
      return p.start === true
        ? [["rpg.dojo.start", { instance: npc }]]
        : p.start === false
          ? [["rpg.dojo.stop", {}]]
          : null;
  }
  return null;
}

const pieces = (n: number) => (n === 1 ? t`1 item` : t`${n} itens`);

/** What came out of it, for the line the game shows: the anvil's result is only known afterwards. */
export function doneText(
  intent: HuntIntent,
  route: HuntRoute,
  before: HeroV5 | null,
  after: HeroV5 | null,
): string {
  const p = intent.params;
  const many = Array.isArray(p.uids) ? p.uids.length : 0;
  const uid = typeof p.uid === "string" ? p.uid : "";
  const item: OwnedItem | undefined = after
    ? findItem(after, uid)?.item
    : undefined;
  const old: OwnedItem | undefined = before
    ? findItem(before, uid)?.item
    : undefined;
  switch (intent.action) {
    case "switch": {
      return t`Classe pronta para jogar.`;
    }
    case "equip":
      return p.wear === true ? t`Vestido.` : t`Foi para a mochila.`;
    case "attrs":
      return t`Atributos aplicados.`;
    case "supplies":
      return t`Limites salvos.`;
    case "grade":
      return t`Suprimento trocado.`;
    case "discard":
      return t`Descartado.`;
    case "auto":
      return t`Trocas aplicadas.`;
    case "swap":
      return t`Trocado.`;
    case "goal":
      return p.goal === 0
        ? t`Objetivo de volta ao automático.`
        : t`Objetivo da build trocado.`;
    case "spend":
      return t`Pontos confirmados.`;
    case "slots":
      return t`Habilidades da corrida salvas.`;
    case "rule":
      return p.conditions === null
        ? t`A regra voltou à padrão da build.`
        : t`Regra de uso salva.`;
    case "hold":
      return p.hold === true
        ? t`A build segura a rajada até o tanque abrir vantagem.`
        : t`A build solta a rajada assim que puder.`;
    case "build":
      return t`Build trocada.`;
    case "buy":
      return t`Comprado.`;
    case "sell": {
      const earned = (after?.gold ?? 0) - (before?.gold ?? 0);
      return t`Vendido: ${pieces(many)} por ${gold(earned)} de ouro.`;
    }
    case "smith": {
      if (p.choice === 4) return t`Desmontou ${pieces(many)}.`;
      if (!item) return t`Pronto.`;
      if (p.choice === 1) {
        // Only what was drawn: the locked lines did not change.
        const locks = Array.isArray(p.locks) ? p.locks : [];
        const loose = (x: OwnedItem | undefined) =>
          x
            ? itemTooltip(x)
                .affixes.filter((_, i) => !locks.includes(i))
                .map((a) => a.text)
                .join(" · ")
            : "";
        return t`Saiu: ${loose(item)}. Era: ${loose(old)}.`;
      }
      if (p.choice === 2) {
        const slot = p.slot === 1 ? 1 : 0;
        const said = (x: OwnedItem | undefined) => {
          const perk = x && itemPerks(x)[slot];
          return perk ? (perkText(perk) ?? perk.skill) : "";
        };
        const was = said(old);
        return was
          ? t`Novo perk: ${said(item)}. Era: ${was}.`
          : t`Novo perk: ${said(item)}`;
      }
      if (p.choice === 3) {
        if (!isSupreme(item)) return t`Pronto.`;
        const second = itemPerks(item)[1];
        const power = pct(item.supreme.power);
        return second
          ? t`Saiu a Arma Suprema: +${power} de poder. 2º perk: ${perkText(second) ?? second.skill}`
          : t`Saiu a Arma Suprema: +${power} de poder.`;
      }
      const from = old?.refine ?? item.refine;
      if (item.refine > from) return t`Subiu para +${item.refine}.`;
      const next = pct(B.refineChance(from, item.fails?.[from + 1] ?? 0));
      const better = t`Chance do +${from + 1} nesta peça: ${next}.`;
      if (item.refine < from)
        return `${t`Falhou e caiu para +${item.refine}.`} ${better}`;
      return (after?.stones ?? 0) < (before?.stones ?? 0)
        ? `${t`Falhou, mas a Pedra segurou o +${item.refine}.`} ${better}`
        : `${t`Falhou: continua +${item.refine}.`} ${better}`;
    }
    case "send":
      return t`Entregue.`;
    case "move":
      return route === "cofre"
        ? p.put === true
          ? t`${pieces(many)} no cofre.`
          : t`${pieces(many)} na mochila.`
        : p.put === true
          ? t`${pieces(many)} no baú. Qualquer pessoa do servidor pode pegar.`
          : t`${pieces(many)} na mochila.`;
    case "gold": {
      const amount = typeof p.amount === "number" ? p.amount : 0;
      return amount > 0
        ? t`${gold(amount)} de ouro no baú.`
        : t`${gold(-amount)} de ouro na sua mão.`;
    }
    case "master":
      return p.choice === 0
        ? t`Você evoluiu.`
        : p.choice === 3
          ? t`A terceira vaga de build está aberta.`
          : t`Os pontos estão livres para distribuir de novo.`;
    case "dojo":
      return p.start === true ? t`Treino começou.` : t`Treino guardado.`;
  }
  return t`Pronto.`;
}

// ------------------------------------------------------------ sending

const ANSWER_MS = 10_000;
/** The server takes 4 commands per second after a burst of 8; a long list of items goes past it. */
const PACE_MS = 300;
const PACE_TRIES = 10;

export type Outcome =
  | { ok: true }
  | { ok: false; done: number; code: string; reason?: string };

/**
 * Sends the commands one after the other and stops at the first refusal. Nothing is sent twice: a
 * command without an answer may have worked. "rate_limited" is refused before anything is read, so
 * that one waits its turn. It outlives the screen, which may close meanwhile.
 */
export async function sendCommands(
  link: Pick<GameLink, "gameSend" | "onGame">,
  list: readonly Command[],
  answerMs = ANSWER_MS,
): Promise<Outcome> {
  const send = ([type, data]: Command) =>
    new Promise<{ code: string; reason?: string } | null>((resolve) => {
      const end = (r: { code: string; reason?: string } | null) => {
        clearTimeout(timer);
        off();
        resolve(r);
      };
      const timer = setTimeout(() => end({ code: "timeout" }), answerMs);
      let id = "";
      const off = link.onGame((e) => {
        if (!id || e.re !== id) return;
        if (e.t !== "error") return end(null);
        const d = e.d as { code?: string; reason?: string };
        end({
          code: d.code ?? "internal",
          ...(d.reason ? { reason: d.reason } : {}),
        });
      });
      id = link.gameSend(type, data);
    });
  for (const [done, command] of list.entries()) {
    let refusal = await send(command);
    for (let i = 0; refusal?.code === "rate_limited" && i < PACE_TRIES; i++) {
      await new Promise((resolve) => setTimeout(resolve, PACE_MS));
      refusal = await send(command);
    }
    if (refusal) return { ok: false, done, ...refusal };
  }
  return { ok: true };
}

/** Why it did not go through, and what did when it was a long list. */
export function failText(
  outcome: Extract<Outcome, { ok: false }>,
  intent: HuntIntent,
): string {
  const why =
    outcome.code === "timeout"
      ? t`O servidor não respondeu a tempo. Confira a conta antes de repetir.`
      : errorText(outcome.code, outcome.reason);
  const total = Array.isArray(intent.params.uids)
    ? intent.params.uids.length
    : 0;
  if (outcome.done === 0) return why;
  const some =
    intent.action === "spend"
      ? t`Só uma parte dos pontos foi confirmada.`
      : intent.action === "swap"
        ? t`A arma entrou, mas a mão secundária não.`
        : t`Só ${outcome.done * BATCH_MAX} de ${total} foram.`;
  return `${some} ${why}`;
}
