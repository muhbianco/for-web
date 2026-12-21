import type { GameWireEvent } from "@muchat/space-client";
import { type RunState, applyFrames, runStateFrom } from "@muchat/space-client";
import {
  type ClassId,
  type HeroV5,
  type OwnedItem,
  type RpgChestLogRow,
  type RpgHeroState,
  type RpgLobbyView,
  type RpgRunEndView,
  type RpgRunView,
  type RunFrame,
  type RunResult,
  CHEST_DOC_MAX_BYTES,
  CHEST_ITEM_TTL_MS,
  CLASS_IDS,
  ammoSum,
  ammoTotal,
  applyRun,
  autoEquipBag,
  chestNeedsConfirm,
  itemTooltip,
  balanceHero,
  bossMissing,
  bossRegions,
  buyAmmo,
  buyBuildSlot,
  buyCommonItem,
  buyPotions,
  createHero,
  discardItem,
  dismantleItem,
  dismantleItems,
  dungeonById,
  equipItem,
  evolveTier,
  forgeSupreme,
  heroDerived,
  isV2,
  isWorn,
  heroRunFighter,
  jobXpOf,
  memberCaps,
  packFrames,
  planTransfer,
  potionShares,
  raiseAttributes,
  refineItem,
  reenchantItem,
  reforgeItem,
  rerollPerk,
  respecAttributes,
  respecSkills,
  runLoot,
  runRewards,
  sellItem,
  sellItems,
  setAmmo,
  setBelt,
  setBuildGoal,
  setBurstHold,
  setSkillAi,
  setSkillSlots,
  simulateRun,
  skillCooldownMs,
  spendBuildPoints,
  spendSkillPoint,
  startDojo,
  stopDojo,
  supplyForecast,
  swapBuild,
  switchClass,
  unequipItem,
  usesAmmo,
  vaultMoveMany,
  withCleared,
} from "@muchat/space-core/game/ot/balance";

import type { TvLink } from "../../components/space/game/TvMenu";
import { grow, newUid, seeded } from "./scenarios";

/** O que o laboratório guarda e a página desenha (o lugar do SpaceUiState do app). */
export interface LabWorld {
  rpg: {
    hero: RpgHeroState | null;
    serverNow: number;
    at: number;
    rev: number;
  };
  lobbies: Record<string, RpgLobbyView>;
  runs: Record<string, RunState>;
  runOpen: string | null;
  notice: string | null;
  /** Só do laboratório: o kit fixo de cada pessoa (todas soltando sempre), para a vitrine de efeitos. */
  kits?: Record<string, string[]>;
}

type Fail = { ok: false; error: string };
type Done = { ok: true; hero: HeroV5 };

/**
 * O servidor de mentira do laboratório das telas: recebe os comandos `rpg.*` do protocolo v5 e os
 * aplica com as funções puras do núcleo (balance/hero.ts), exatamente como o servidor de verdade vai
 * fazer; responde com `rpg.state` (com o `re`) ou `error` (code "refused" e o motivo do núcleo). A
 * corrida roda no simulador com `record` e solta um quadro por "segundo" (acelerável).
 */
/** O baú do laboratório (28/11/2026): itens, quando entraram, ouro e histórico. */
export interface LabChest {
  rev: number;
  items: OwnedItem[];
  put_at: Record<string, number>;
  gold: number;
  log: RpgChestLogRow[];
}
export const emptyChest = (): LabChest => ({
  rev: 0,
  items: [],
  put_at: {},
  gold: 0,
  log: [],
});

export class LabServer implements TvLink {
  private seq = 0;
  private readonly listeners = new Set<(e: GameWireEvent) => void>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private rng = seeded(42);
  constructor(
    private world: LabWorld,
    private readonly onChange: (w: LabWorld) => void,
    public speed = 1,
  ) {}

  /** O mundo agora (para a página do laboratório). */
  get current(): LabWorld {
    return this.world;
  }

  get me(): string {
    return "u-ana";
  }

  /** O baú compartilhado do laboratório (28/11/2026): o conteúdo e quem mexeu. */
  chest: LabChest = emptyChest();
  /** `&longe=1`: o servidor diz que a pessoa saiu de perto do baú. */
  chestFar = false;
  private chestView() {
    const now = Date.now();
    const items = this.chest.items.filter(
      (x) => (this.chest.put_at[x.uid] ?? now) + CHEST_ITEM_TTL_MS > now,
    );
    return {
      rev: this.chest.rev,
      items,
      put_at: Object.fromEntries(
        items.map((x) => [x.uid, this.chest.put_at[x.uid] ?? now]),
      ),
      ttl_ms: CHEST_ITEM_TTL_MS,
      gold: this.chest.gold,
      log: this.chest.log,
    };
  }
  chestLog(
    name: string,
    action: RpgChestLogRow["action"],
    items: OwnedItem[],
    at = Date.now(),
    gold = 0,
  ): RpgChestLogRow {
    return {
      ...(gold > 0 ? { gold } : {}),
      at,
      user_id: name === "Ana" ? "u-ana" : `u-${name.toLowerCase()}`,
      name,
      action,
      items: items.slice(0, 3).map((it) => ({
        name: itemTooltip(it).name,
        rarity: it.rarity,
        refine: it.refine,
      })),
      count: items.length,
    };
  }
  private chestChanged() {
    this.emit({ t: "rpg.chest", d: this.chestView() });
    this.emit({ t: "rpg.chest.changed", d: { rev: this.chest.rev } });
  }
  /** Outra pessoa (Bia) pega o item mais novo do baú: a janela aberta só recebe o aviso e pede de novo. */
  chestOther(): string | null {
    const it = this.chest.items.at(-1);
    if (!it) return null;
    this.chest = {
      ...this.chest,
      rev: this.chest.rev + 1,
      items: this.chest.items.slice(0, -1),
      log: [this.chestLog("Bia", "pegou", [it]), ...this.chest.log].slice(0, 40),
    };
    this.emit({ t: "rpg.chest.changed", d: { rev: this.chest.rev } });
    return it.uid;
  }

  gameSend(t: string, d: Record<string, unknown> = {}): string {
    const id = `lab${++this.seq}`;
    setTimeout(() => this.handle(id, t, d), 120);
    return id;
  }
  onGame(listener: (e: GameWireEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  /** No laboratório toda classe está aberta (a chave do operador não existe aqui). */
  gameClasses(): readonly ClassId[] {
    return CLASS_IDS;
  }
  requestBoard() {}
  knowsRun(id: string) {
    return !!this.world.runs[id];
  }
  watchRun(id: string) {
    this.set({ runOpen: id });
  }
  watchTv() {
    this.set({
      notice: "A TV abriria o player da sala (fora do laboratório).",
    });
  }

  /** Troca o mundo inteiro (o cenário escolhido na página). */
  load(w: LabWorld) {
    clearInterval(this.timer);
    this.world = w;
    this.onChange(w);
  }

  private set(p: Partial<LabWorld>) {
    this.world = { ...this.world, ...p };
    this.onChange(this.world);
  }
  private emit(e: GameWireEvent) {
    for (const l of [...this.listeners]) l(e);
  }
  private hero(): HeroV5 | null {
    return this.world.rpg.hero?.hero ?? null;
  }
  /** As DGs concluídas do herói (o servidor manda no estado; 26/11/2026). */
  private cleared(): string[] {
    return this.world.rpg.hero?.cleared ?? [];
  }
  private save(
    re: string,
    hero: HeroV5 | null,
    extra: Partial<RpgHeroState> = {},
  ) {
    const cur = this.world.rpg.hero;
    const next = hero
      ? {
          ...(cur ?? {
            dojo: null,
            run: null,
            rates: { exp: 1 },
          }),
          ...extra,
          hero,
        }
      : null;
    const rev = this.world.rpg.rev + 1;
    this.set({
      rpg: { hero: next, serverNow: Date.now(), at: Date.now(), rev },
    });
    this.emit({
      t: "rpg.state",
      re,
      d: { server_now: Date.now(), rev, hero: next },
    });
    if (hero) this.syncMember(hero);
  }
  /** Como o servidor (D98): quem está num grupo leva a classe, o nível e as capacidades da build ativa. */
  private syncMember(h: HeroV5) {
    const mine = Object.entries(this.world.lobbies).find(([, l]) =>
      l.members.some((m) => m.user_id === this.me),
    );
    if (!mine) return;
    const [key, l] = mine;
    const caps = memberCaps(heroRunFighter(h));
    const cur = l.members.find((m) => m.user_id === this.me)!;
    if (
      cur.cls === h.cls &&
      cur.level === h.level &&
      JSON.stringify(cur.caps) === JSON.stringify(caps)
    )
      return;
    const next = {
      ...l,
      members: l.members.map((m) =>
        m.user_id === this.me ? { ...m, cls: h.cls, level: h.level, caps } : m,
      ),
    };
    this.set({ lobbies: { ...this.world.lobbies, [key]: next } });
    this.emit({ t: "rpg.lobby", d: { tv: next.tv, id: next.id, lobby: next } });
  }
  private refuse(re: string, reason: string, code = "refused") {
    this.emit({ t: "error", re, d: { code, reason } });
  }
  private apply(
    re: string,
    r: Done | Fail | { ok: boolean; hero?: HeroV5; error?: string },
  ) {
    if (!r.ok) return this.refuse(re, (r as Fail).error);
    this.save(re, (r as Done).hero);
  }

  private handle(re: string, t: string, d: Record<string, unknown>) {
    const h = this.hero();
    if (t === "rpg.open") return this.save(re, h);
    if (t === "rpg.class") {
      if (h) return this.refuse(re, "has_hero", "has_hero");
      return this.save(re, createHero(d.cls as ClassId, newUid));
    }
    if (!h) return this.refuse(re, "no_hero", "no_hero");
    const inRun = !!this.world.rpg.hero?.run;
    // Na corrida o servidor só segura o que mexe no poder do herói (28/11/2026) e o que abriria
    // outra corrida; o Ferreiro numa peça vestida também espera.
    const power = [
      "rpg.attrs",
      "rpg.skill.spend",
      "rpg.build.spend",
      "rpg.build.swap",
      "rpg.build.hold",
      "rpg.skill.slots",
      "rpg.skill.ai",
      "rpg.master",
      "rpg.hero.switch",
      "rpg.equip",
      "rpg.unequip",
      "rpg.dojo.start",
      "rpg.lobby.create",
      "rpg.lobby.join",
      "rpg.lobby.dungeon",
      "rpg.lobby.start",
    ];
    if (inRun && (power.includes(t) || (t === "rpg.autoequip" && d.apply === true)))
      return this.refuse(re, "in_run", "in_run");
    const worn = (uid: unknown) => isWorn(h, String(uid));
    if (
      inRun &&
      ((t === "rpg.smith" && d.action !== "desmontar" && worn(d.uid)) ||
        (t === "rpg.smith.perk" && worn(d.uid)) ||
        (t === "rpg.smith.supreme" && worn(d.base)))
    )
      return this.refuse(re, "in_run_worn", "rpg_invalid");
    const rng = this.rng;
    switch (t) {
      case "rpg.dojo.start": {
        const r = startDojo(h, Date.now());
        if (!r.ok) return this.refuse(re, r.error);
        return this.save(re, r.hero, {
          dojo: { instance: String(d.instance), since: Date.now() },
        });
      }
      case "rpg.dojo.stop": {
        const r = stopDojo(h, Date.now(), 0);
        if (!r.ok) return this.refuse(re, r.error);
        return this.save(re, r.hero, { dojo: null });
      }
      case "rpg.attrs":
        return this.apply(re, raiseAttributes(h, d.add as never));
      case "rpg.skill.spend":
        return this.apply(
          re,
          spendSkillPoint(h, String(d.skill), d.target as never),
        );
      case "rpg.build.spend":
        return this.apply(re, spendBuildPoints(h, d.targets as never));
      case "rpg.build.swap":
        return this.apply(re, swapBuild(h, Number(d.to)));
      case "rpg.build.hold":
        return this.apply(re, setBurstHold(h, d.hold === true));
      case "rpg.build.goal":
        return this.apply(re, setBuildGoal(h, (d.goal ?? null) as never));
      case "rpg.skill.slots":
        return this.apply(re, setSkillSlots(h, d.slots as string[]));
      case "rpg.skill.ai":
        return this.apply(
          re,
          setSkillAi(h, String(d.skill), d.conditions as never),
        );
      case "rpg.master":
        return this.apply(
          re,
          d.action === "evoluir"
            ? evolveTier(h)
            : d.action === "redistribuir-atributos"
              ? respecAttributes(h)
              : d.action === "abrir-build"
                ? buyBuildSlot(h)
                : respecSkills(h),
        );
      case "rpg.hero.switch":
        return this.apply(re, switchClass(h, d.cls as ClassId, newUid));
      case "rpg.vault.many":
        return this.apply(
          re,
          vaultMoveMany(h, d.action as "guardar" | "retirar", d.uids as string[]),
        );
      case "rpg.equip":
        return this.apply(re, equipItem(h, String(d.uid)));
      case "rpg.unequip":
        return this.apply(re, unequipItem(h, d.slot as never));
      case "rpg.autoequip": {
        let next = h;
        if (typeof d.on === "boolean") next = { ...next, autoEquip: d.on };
        if (d.apply) {
          const r = autoEquipBag(next);
          if (!r.ok) return this.refuse(re, r.error);
          next = r.hero;
        }
        return this.save(re, next);
      }
      case "rpg.discard":
        return this.apply(re, discardItem(h, String(d.uid)));
      case "rpg.supplies":
        return this.save(re, {
          ...h,
          supplies: { hp: Number(d.hp), mp: Number(d.mp) },
        });
      case "rpg.belt":
        return this.apply(
          re,
          setBelt(h, d.kind as "hp" | "mp", d.size as never),
        );
      case "rpg.ammo":
        return this.apply(re, setAmmo(h, d.grade as never));
      case "rpg.shop.buy": {
        const b = d.buy as Record<string, unknown>;
        if (b.kind === "pocao")
          return this.apply(
            re,
            buyPotions(
              h,
              b.type as "hp" | "mp",
              b.size as never,
              Number(b.count),
            ),
          );
        if (b.kind === "municao")
          return this.apply(re, buyAmmo(h, b.grade as never, Number(b.packs)));
        return this.apply(re, buyCommonItem(h, b.base as never, newUid, rng));
      }
      case "rpg.shop.sell":
        return this.apply(re, sellItem(h, String(d.uid), d.confirm === true));
      case "rpg.shop.sell.many":
        return this.apply(
          re,
          sellItems(h, d.uids as string[], d.confirm === true),
        );
      case "rpg.smith.dismantle.many":
        return this.apply(re, dismantleItems(h, d.uids as string[]));
      case "rpg.smith":
        return this.apply(
          re,
          d.action === "refinar"
            ? refineItem(
                h,
                String(d.uid),
                { next: Math.random },
                d.protect === true,
              )
            : d.action === "reforjar"
              ? reforgeItem(h, String(d.uid), { next: Math.random })
              : d.action === "reencantar"
                ? reenchantItem(h, String(d.uid), Number(d.affix ?? 0), {
                    next: Math.random,
                  })
                : dismantleItem(h, String(d.uid)),
        );
      case "rpg.smith.perk":
        return this.apply(
          re,
          rerollPerk(h, String(d.uid), Number(d.slot ?? 0), {
            next: Math.random,
          }),
        );
      case "rpg.smith.supreme":
        return this.apply(
          re,
          forgeSupreme(h, String(d.base), (d.uids as unknown[]).map(String), {
            next: Math.random,
          }),
        );
      case "rpg.chest.gold": {
        const g = Number(d.gold);
        if (g > 0 && g > h.gold) return this.refuse(re, "sem-ouro", "rpg_invalid");
        if (g < 0 && -g > this.chest.gold)
          return this.refuse(re, "chest_sem_ouro", "rpg_invalid");
        this.chest = {
          ...this.chest,
          rev: this.chest.rev + 1,
          gold: this.chest.gold + g,
          log: [
            this.chestLog("Ana", g > 0 ? "pos" : "pegou", [], Date.now(), Math.abs(g)),
            ...this.chest.log,
          ].slice(0, 40),
        };
        this.save(re, { ...h, gold: h.gold - g });
        return this.chestChanged();
      }
      case "rpg.chest":
        if (this.chestFar) return this.refuse(re, "too_far", "not_allowed");
        return this.emit({ t: "rpg.chest", re, d: this.chestView() });
      case "rpg.chest.put": {
        const uids = (d.uids as string[]) ?? [];
        const items = h.bag.filter((x) => uids.includes(x.uid));
        if (items.length !== uids.length)
          return this.refuse(re, "item-nao-encontrado", "rpg_invalid");
        if (!d.confirm && items.some((x) => chestNeedsConfirm(x)))
          return this.refuse(re, "confirmacao", "rpg_invalid");
        // Sem limite de itens (04/12/2026): só o teto de tamanho, como no servidor.
        if (
          new TextEncoder().encode(
            JSON.stringify({ ...this.chest, items: [...this.chest.items, ...items] }),
          ).length > CHEST_DOC_MAX_BYTES
        )
          return this.refuse(re, "chest_full", "rpg_invalid");
        this.chest = {
          ...this.chest,
          rev: this.chest.rev + 1,
          items: [...this.chest.items, ...items],
          put_at: {
            ...this.chest.put_at,
            ...Object.fromEntries(items.map((x) => [x.uid, Date.now()])),
          },
          log: [this.chestLog("Ana", "pos", items), ...this.chest.log].slice(0, 40),
        };
        this.save(re, { ...h, bag: h.bag.filter((x) => !uids.includes(x.uid)) });
        return this.chestChanged();
      }
      case "rpg.chest.take": {
        const uids = (d.uids as string[]) ?? [];
        const items = this.chest.items.filter((x) => uids.includes(x.uid));
        if (items.length !== uids.length)
          return this.refuse(re, "chest_gone", "rpg_invalid");
        this.chest = {
          ...this.chest,
          rev: this.chest.rev + 1,
          items: this.chest.items.filter((x) => !uids.includes(x.uid)),
          log: [this.chestLog("Ana", "pegou", items), ...this.chest.log].slice(0, 40),
        };
        this.save(re, { ...h, bag: [...h.bag, ...items] });
        return this.chestChanged();
      }
      case "rpg.bank.transfer": {
        const uids = (d.uids as string[]) ?? [];
        const items = h.bag.filter((x) => uids.includes(x.uid));
        const p = planTransfer({
          from: this.me,
          to: String(d.to),
          gold: Number(d.gold),
          items,
          balance: h.gold,
          confirmations: Number(d.confirmations),
        });
        if (!p.ok) return this.refuse(re, p.error);
        return this.save(re, {
          ...h,
          gold: h.gold - p.plan.debit,
          bag: h.bag.filter((x) => !uids.includes(x.uid)),
        });
      }
      case "rpg.lobby.create": {
        const dg = dungeonById(String(d.dungeon));
        if (dg && bossMissing(dg, this.cleared()).length > 0)
          return this.refuse(re, "region", "rpg_invalid");
        const l = this.lobby(String(d.dungeon), String(d.tv));
        this.set({ lobbies: { [l.id]: l } });
        return this.emit({
          t: "rpg.lobby",
          re,
          d: { tv: l.tv, id: l.id, lobby: l },
        });
      }
      case "rpg.lobby.dungeon": {
        const cur = Object.values(this.world.lobbies)[0];
        if (!cur) return this.refuse(re, "no_lobby");
        const d2 = dungeonById(String(d.dungeon));
        // Como o servidor: o chefe pede a região de todos do grupo (26/11/2026).
        if (
          d2?.kind === "regional" &&
          cur.members.some((m) => !(m.regions ?? []).includes(d2.region.index))
        )
          return this.refuse(re, "region", "rpg_invalid");
        const l = {
          ...cur,
          dungeon: String(d.dungeon),
          max: d2?.party.max ?? cur.max,
        };
        this.set({ lobbies: { [l.id]: l } });
        return this.emit({
          t: "rpg.lobby",
          re,
          d: { tv: l.tv, id: l.id, lobby: l },
        });
      }
      case "rpg.lobby.loop": {
        const cur = Object.values(this.world.lobbies)[0];
        if (!cur) return this.refuse(re, "no_lobby");
        const l = { ...cur, loop: d.on === true, stopped: null };
        this.set({ lobbies: { [l.id]: l } });
        return this.emit({
          t: "rpg.lobby",
          re,
          d: { tv: l.tv, id: l.id, lobby: l },
        });
      }
      case "rpg.lobby.leave":
        this.set({ lobbies: {} });
        return this.emit({ t: "rpg.lobby", re, d: { tv: "", lobby: null } });
      case "rpg.lobby.start": {
        const cur = Object.values(this.world.lobbies)[0];
        if (!cur) return this.refuse(re, "no_lobby");
        this.emit({
          t: "rpg.lobby",
          re,
          d: { tv: cur.tv, id: cur.id, lobby: { ...cur, state: "running" } },
        });
        this.startRun(cur);
        return;
      }
      case "rpg.run.leave": {
        const open = this.world.runOpen && this.world.runs[this.world.runOpen];
        clearInterval(this.timer);
        if (open)
          this.set({
            runs: {
              ...this.world.runs,
              [open.run.id]: {
                ...open,
                end: {
                  outcome: "retirada" as never,
                  members: open.run.members.map((m) => ({
                    user_id: m.user_id,
                    dead: false,
                    retreated: m.user_id === this.me,
                    reward: null,
                    left: [],
                    potions_used: { hp: 0, mp: 0 },
                    ammo_used: 0,
                    levels_gained: 0,
                    jobs_gained: 0,
                  })),
                },
              },
            },
          });
        return this.save(re, h, { run: null });
      }
      case "rpg.run.watch":
        return this.emit({ t: "rpg.run", re, d: {} });
      case "rpg.lobby.supply": {
        // D140: a previsão de verdade, para o grupo da cena (eu e os bots com 100 poções de cada).
        const cur = Object.values(this.world.lobbies)[0];
        const dg = cur ? dungeonById(cur.dungeon) : undefined;
        if (!cur || !dg)
          return this.emit({
            t: "rpg.supply",
            re,
            d: { dungeon: null, won: false, you: this.me, members: [] },
          });
        const heroes = this.partyHeroes(cur);
        const forecast = supplyForecast(
          dg,
          heroes.map((x) => heroRunFighter(x)),
        );
        return this.emit({
          t: "rpg.supply",
          re,
          d: {
            dungeon: dg.id,
            won: forecast?.won ?? false,
            you: this.me,
            members: cur.members.map((m, i) => ({
              user_id: m.user_id,
              hp: heroes[i]!.potions.hp[heroes[i]!.belt.hp],
              mp: heroes[i]!.potions.mp[heroes[i]!.belt.mp],
              need: forecast?.need[i] ?? null,
            })),
          },
        });
      }
      case "rpg.rank": {
        // Um ranking de exemplo (28/11/2026): nomes inventados, o "u-ana" é quem joga no laboratório.
        const at = Date.now() - 3 * 86_400_000;
        const m = (user_id: string, name: string, cls: ClassId, level: number) => ({ user_id, name, cls, level });
        const srv = (i: number) => (i % 2 ? { id: "s2", name: "Taverna do Bia" } : { id: "s1", name: "Piloto" });
        const solo = [
          ["masmorra-490", m("u-x1", "Kael", "assassino", 300)],
          ["regiao-6", m("u-ana", "Ana", "mago", 290)],
          ["masmorra-260", m("u-x2", "Lia", "cacador", 260)],
          ["cacada-240", m("u-x3", "Tom", "druida", 241)],
          ["regiao-4", m("u-x4", "Rui", "paladino", 200)],
        ].map(([dungeon, mm], i) => ({ dungeon: dungeon as string, at: at + i * 3_600_000, members: [mm as ReturnType<typeof m>], server: srv(i) }));
        const grupo = [
          ["regiao-12", [m("u-x1", "Kael", "assassino", 500), m("u-x5", "Bia", "guerreiro", 500), m("u-x6", "Caio", "padre", 500), m("u-x2", "Lia", "cacador", 500), m("u-ana", "Ana", "mago", 500)]],
          ["masmorra-560", [m("u-x5", "Bia", "guerreiro", 480), m("u-x6", "Caio", "padre", 480), m("u-ana", "Ana", "mago", 480)]],
          ["regiao-8", [m("u-x4", "Rui", "paladino", 400), m("u-x3", "Tom", "druida", 400)]],
        ].map(([dungeon, ms], i) => ({ dungeon: dungeon as string, at: at + i * 7_200_000, members: ms as ReturnType<typeof m>[], server: srv(i + 1) }));
        return this.emit({ t: "rpg.rank", re, d: { solo, grupo } });
      }
      case "rpg.stats": {
        // Um histórico de exemplo (a aba Ganho do medidor): três DGs, uma com quedas.
        const days = d.days === 7 ? 7 : 1;
        const k = days === 7 ? 6 : 1;
        const g = (
          dungeon: string,
          runs: number,
          runS: number,
          xp: number,
          goldPer: number,
          wins = runs,
          deaths = 0,
        ) => ({
          dungeon,
          runs: runs * k,
          wins: wins * k,
          deaths: deaths * k,
          run_s: runs * k * runS,
          cycle_s: runs * k * (runS + 12),
          xp: runs * k * xp,
          job_xp: Math.round(runs * k * xp * 0.3),
          gold: runs * k * goldPer,
        });
        return this.emit({
          t: "rpg.stats",
          re,
          d: {
            days,
            since: Date.now() - days * 86_400_000,
            runs: 101 * k,
            capped: false,
            lead_s: 12.3,
            dungeons: [
              g("masmorra-60", 48, 128, 33567, 4538),
              g("regiao-1", 22, 92, 18000, 2600),
              g("cacada-60", 31, 75, 9000, 1200, 29, 2),
            ],
          },
        });
      }
      default:
        return this.refuse(re, "invalid_message", "invalid_message");
    }
  }

  private lobby(dungeon: string, tv: string): RpgLobbyView {
    const h = this.hero()!;
    const d = dungeonById(dungeon);
    return {
      id: `lb-${dungeon}`,
      tv,
      room: "sala-lab",
      dungeon,
      leader: this.me,
      members: [
        {
          user_id: this.me,
          name: "Ana",
          cls: h.cls,
          level: h.level,
          regions: bossRegions(this.cleared()),
          caps: memberCaps(heroRunFighter(h)),
        },
      ],
      max: d?.party.max ?? 4,
      expires_at: Date.now() + 600_000,
      state: "forming",
      run_id: null,
      runs: 0,
      loop: false,
      next_at: null,
      last: null,
      stopped: null,
      stopped_detail: null,
    };
  }

  /** Os heróis do grupo como entram na corrida: eu, e um bot de cada classe com 100 poções. */
  private partyHeroes(lobby: RpgLobbyView): HeroV5[] {
    const me = this.hero()!;
    // A vitrine fixa o kit (e a IA "sempre") de cada um, para todas as skills aparecerem.
    const withKit = (h: HeroV5, uid: string): HeroV5 => {
      const kit = this.world.kits?.[uid];
      if (!kit) return h;
      const sempre = (ids: string[]) =>
        Object.fromEntries(ids.map((id) => [id, [{ kind: "sempre" as const }]]));
      // Na build nova a vitrine só troca os slots (pelas skills que o herói já aprendeu) e a IA.
      const skills = h.skills;
      if (isV2(skills)) {
        const slots = kit.filter((id) => skills.ranks[id]);
        return { ...h, skills: { ...skills, slots, ai: sempre(slots) } };
      }
      const builds = { ...skills.builds };
      for (const id of kit)
        builds[id] ??= { potency: 5, efficiency: 0, mechanics: {} };
      return {
        ...h,
        skills: { ...skills, slots: kit, builds, ai: sempre(kit) },
      };
    };
    return lobby.members.map((m) =>
      withKit(
        m.user_id === this.me
          ? me
          : {
              ...grow(m.cls, m.level, Math.max(1, Math.round(m.level * 0.62))),
              potions: {
                hp: { pequena: 100, media: 0, grande: 0 },
                mp: { pequena: 100, media: 0, grande: 0 },
              },
            },
        m.user_id,
      ),
    );
  }

  /**
   * Uma corrida de verdade no simulador: eu e os bots do grupo, `record: true`, um quadro por
   * segundo (÷ `speed`). No fim, a recompensa e o loot pelas mesmas funções do núcleo.
   */
  startRun(
    lobby: RpgLobbyView,
    opts: { seek?: number | "chefe" | "fim"; open?: boolean } = {},
  ) {
    const me = this.hero()!;
    const d = dungeonById(lobby.dungeon)!;
    const heroes = this.partyHeroes(lobby);
    const res: RunResult = simulateRun(
      d,
      heroes.map((x) => heroRunFighter(x)),
      {
        mode: "aleatorio",
        random: seeded(7),
        record: true,
        timeline: true,
      },
    );
    const view: RpgRunView = {
      id: `run-${Date.now()}`,
      tv: lobby.tv,
      room: lobby.room,
      dungeon: d.id,
      started_at: Date.now(),
      ends_at: Date.now() + res.seconds * 1000,
      auto: false,
      members: lobby.members.map((m, i) => {
        const x = heroes[i]!;
        const dv = heroDerived(balanceHero(x));
        return {
          user_id: m.user_id,
          name: m.name,
          cls: x.cls,
          level: x.level,
          hp_max: Math.round(dv.hp),
          mp_max: Math.round(dv.mp),
          equipment: x.equipment,
          job: x.job,
          proficiency: x.proficiency,
          // Como o servidor (service.ts runView): mana e recarga final de cada skill.
          skills: heroRunFighter(x).skills.map((s) => ({
            id: s.id,
            mana: Math.round(s.manaPct * dv.manaBase),
            cd_ms: Math.round(skillCooldownMs(s, dv.cooldownCut)),
            ...(s.resourceCost ? { res: s.resourceCost } : {}),
          })),
          supplies: x.supplies,
          belt: x.belt,
          potions: { hp: x.potions.hp[x.belt.hp], mp: x.potions.mp[x.belt.mp] },
          // Como o servidor (D75): a munição da largada de quem atira de arco ou besta.
          ...(usesAmmo(x) ? { ammo: ammoTotal(x.ammo) } : {}),
        };
      }),
    };
    // Como o servidor (Fase 7): a luta em ordem vai no formato curto de rede.
    const frames = packFrames(res.frames ?? []);
    let st = runStateFrom({ run: view, frame: null, feed: [] });
    let i = 0;
    // "chefe": uns segundos depois do 2º pulso do Cataclismo (ou da entrada do chefe); "fim": tudo.
    const cata = frames.findIndex((f) =>
      f.e.some((e) => e.k === "cataclismo" && e.n >= 2),
    );
    const boss = frames.findIndex((f) => f.st === 3);
    const seek =
      opts.seek === "fim"
        ? frames.length
        : opts.seek === "chefe"
          ? Math.min(
              frames.length - 1,
              cata >= 0 ? cata + 1 : Math.max(0, boss) + 12,
            )
          : Math.min(frames.length, opts.seek ?? 0);
    if (seek > 0) {
      st = applyFrames(st, frames.slice(0, seek));
      i = seek;
    }
    this.set({
      runs: { ...this.world.runs, [view.id]: st },
      runOpen: opts.open === false ? this.world.runOpen : view.id,
      lobbies: Object.fromEntries(
        Object.entries(this.world.lobbies).map(([k, l]) => [
          k,
          { ...l, state: "running" as const, run_id: view.id },
        ]),
      ),
    });
    this.save("", me, {
      run: { id: view.id, dungeon: d.id, ends_at: view.ends_at },
    });
    const finish = () => {
      clearInterval(this.timer);
      this.endRun(view, res, heroes, frames);
    };
    if (i >= frames.length) return finish();
    clearInterval(this.timer);
    // speed 0: o quadro fica parado (as capturas).
    if (this.speed <= 0) return;
    this.timer = setInterval(() => {
      const cur = this.world.runs[view.id];
      if (!cur) return clearInterval(this.timer);
      const f: RunFrame | undefined = frames[i++];
      if (!f) return finish();
      this.set({
        runs: { ...this.world.runs, [view.id]: applyFrames(cur, [f]) },
      });
    }, 1000 / this.speed);
  }

  private endRun(
    view: RpgRunView,
    res: RunResult,
    heroes: HeroV5[],
    frames: RunFrame[],
  ) {
    const d = dungeonById(view.dungeon)!;
    const rewards = runRewards(
      d,
      heroes.map((h) => h.level),
      res,
    );
    const loot = runLoot(
      d,
      heroes.map((h) => h.cls),
      res,
      seeded(5),
    );
    // Como o servidor (D75): o que a luta tirou do estoque, por tipo.
    const spentAmmo = (i: number) =>
      ammoSum(res.rooms.map((r) => r.heroes[i]?.ammoUsed));
    const used = view.members.map((m, i) => ({
      hp: Math.max(0, m.potions.hp - (res.heroes[i]?.hpPots ?? m.potions.hp)),
      mp: Math.max(0, m.potions.mp - (res.heroes[i]?.mpPots ?? m.potions.mp)),
    }));
    // Como o servidor (D142): o grupo rateia as poções que bebeu.
    const share = potionShares(
      heroes.map((h, i) => ({
        level: h.level,
        belt: h.belt,
        used: used[i]!,
        gold: rewards.heroes[i]!.gold,
      })),
    );
    const end: RpgRunEndView = {
      outcome: res.outcome,
      members: view.members.map((m, i) => {
        const items: OwnedItem[] = loot.items
          .filter((x) => x.hero === i)
          .map((x) => ({ ...x.item, uid: newUid() }));
        const alive = res.heroes[i]?.alive ?? false;
        return {
          user_id: m.user_id,
          dead: !alive,
          retreated: false,
          reward: {
            xp: rewards.heroes[i]!.xp,
            job_xp: jobXpOf(rewards.heroes[i]!.xp, heroes[i]!.equipment),
            gold: rewards.heroes[i]!.gold + share[i]!,
            ...(share[i] ? { potion_share: share[i]! } : {}),
            items,
            ores: loot.ores[i] ?? {},
            stones: loot.protectionStones[i] ?? 0,
          },
          left: [],
          potions_used: used[i]!,
          ammo_used: ammoTotal(spentAmmo(i)),
          levels_gained: 0,
          jobs_gained: 0,
        };
      }),
    };
    const meIdx = view.members.findIndex((m) => m.user_id === this.me);
    const mine = end.members[meIdx];
    let hero = this.hero()!;
    if (mine?.reward) {
      const r = applyRun(hero, {
        xp: mine.reward.xp,
        jobXp: mine.reward.job_xp,
        gold: mine.reward.gold,
        items: mine.reward.items,
        ores: mine.reward.ores,
        stones: mine.reward.stones,
        potionsUsed: mine.potions_used,
        ammoUsed: mine.ammo_used,
        ammoSpent: spentAmmo(meIdx),
      });
      if (r.ok) {
        hero = r.hero;
        mine.levels_gained = r.levelsGained;
        mine.jobs_gained = r.jobsGained;
        mine.left = r.left;
      }
    }
    const cur = this.world.runs[view.id];
    const last = frames.at(-1);
    this.set({
      runs: {
        ...this.world.runs,
        [view.id]: {
          ...(cur ?? runStateFrom({ run: view })),
          ...(last ? { frame: last } : {}),
          end,
        },
      },
      lobbies: Object.fromEntries(
        Object.entries(this.world.lobbies).map(([k, l]) => [
          k,
          {
            ...l,
            state: "ready" as const,
            run_id: null,
            runs: l.runs + 1,
            last: res.outcome,
            ...(res.outcome === "derrota" && l.loop
              ? { loop: false, stopped: "derrota" as const }
              : {}),
          },
        ]),
      ),
    });
    this.save("", hero, {
      run: null,
      // A vitória do grupo conclui a DG (26/11/2026).
      ...(res.outcome === "vitoria"
        ? { cleared: withCleared(this.cleared(), view.dungeon) }
        : {}),
    });
  }
}
