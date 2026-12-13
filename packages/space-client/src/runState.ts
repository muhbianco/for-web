import {
  type HeroCarry,
  type MechanicEvent,
  type RpgRunEndView,
  type RpgRunFeedItem,
  type RpgRunView,
  type RunFrame,
  type RunMeter,
  addFrame,
  cloneMeter,
  emptyMeter,
} from "@muchat/space-core/game/ot/balance";

/**
 * A corrida como o app acompanha (Idle Hunt v5, Fase 8): o último segundo, o registro recente e o que
 * a tela conta por cima dos quadros — poções que sobram no cinto, XP de cada herói, as marcas do
 * Cataclismo no chefe (D24) e a mecânica anunciada. Puro: o SpaceView só guarda o resultado.
 */
export interface RunState {
  run: RpgRunView;
  frame: RunFrame | null;
  /**
   * Os segundos que chegaram na última leva (os mais novos, até `RUN_FRESH_MAX`), `frame` por
   * último: a cena toca os que vieram juntos em vez de pular para o último (Fase 7).
   */
  fresh?: RunFrame[];
  feed: RpgRunFeedItem[];
  end: RpgRunEndView | null;
  /** Poções que sobram no cinto de cada herói (vida e mana do tamanho equipado). */
  potions: { hp: number; mp: number }[];
  /** O último segundo em que cada herói bebeu (−1: ainda não). */
  potionAt: number[];
  /** O último segundo de cada gole por tipo (a recarga do cinto depende do tamanho de cada um). */
  drank: { hp: number; mp: number }[];
  /** XP dos abates que o app viu, por herói (sem o bônus de fim nem o corte da derrota, D130). */
  xp: number[];
  /** O app viu a corrida desde o 1º segundo (senão o XP de antes de chegar não está em `xp`). */
  xpFromStart: boolean;
  /** Marcas do Cataclismo no chefe da sala (D24: uma por pulso, até o fim). */
  cataclysm: number;
  /**
   * A mecânica de chefe da faixa do meio. Fase 4 (D97): nasce no AVISO (`at` é o segundo dele e
   * `in`, os décimos de segundo até o golpe cair) e ganha `hit`, o segundo em que caiu. A que não
   * avisa (a quebra da Postura, a troca de fase, ou a que o app pegou já caindo) nasce com `hit`.
   */
  mechanic: {
    s: MechanicEvent;
    a: number;
    b?: number;
    at: number;
    in?: number;
    hit?: number;
  } | null;
  /** Cada herói soltou cada skill pela última vez neste segundo (a barra pisca). */
  casts: Record<string, number>[];
  /** O medidor (dano, dano recebido e cura de cada herói; 26/11/2026). */
  meter: RunMeter;
  /** O medidor conta desde o começo (o servidor mandou o total, ou o app viu o 1º segundo). */
  meterFromStart: boolean;
}

/**
 * A corrida que chegou abre sozinha na tela? (`me` está nela e ela não acabou; quem chama confere.)
 * A primeira de um grupo, sim; a seguinte do laço (`auto`), só para quem estava com a anterior aberta
 * no resumo — sendo membro dela OU assistindo ao mesmo grupo (a mesma TV da mesma sala). Sem isso,
 * quem entrava no grupo de uma dupla com a corrida rolando e a abria para ver ficava preso no
 * resumo dela quando começava a corrida com ele (26/11/2026). Quem fechou a tela segue fechado.
 */
export function followsNextRun(o: {
  run: { auto?: boolean; room: string; tv: string };
  stageOpen: boolean;
  open: {
    ended: boolean;
    room: string;
    tv: string;
    member: boolean;
  } | null;
}): boolean {
  if (!o.run.auto || o.stageOpen) return true;
  const open = o.open;
  if (!open || !open.ended) return false;
  return open.member || (open.room === o.run.room && open.tv === o.run.tv);
}

/** Quanto do registro o app guarda. */
export const RUN_FEED_MAX = 40;
/** Quantos segundos de uma mesma leva a cena ainda toca (mais que isto, pula para os últimos). */
export const RUN_FRESH_MAX = 4;

/** Aviso mais longo que isto (décimos de segundo) é preparo longo: segura a faixa até cair. */
const LONG_WARNING = 20;

/** A mecânica avisada ainda não caiu e a janela dela não passou (`now`: o segundo da corrida). */
function preparing(
  m: NonNullable<RunState["mechanic"]>,
  now: number,
): boolean {
  return m.hit === undefined && m.in !== undefined && now < m.at + m.in / 10;
}

/**
 * Até que segundo a faixa da mecânica fica na tela: a avisada, até cair e mais 1 s (ou até a janela
 * passar, se a quebra da Postura a cancelou); a que não avisa, `toast` segundos.
 */
export function mechanicUntil(
  m: NonNullable<RunState["mechanic"]>,
  toast: number,
): number {
  if (m.hit !== undefined) return m.hit + (m.in === undefined ? toast : 1);
  return m.at + Math.ceil((m.in ?? 0) / 10) + 1;
}

function countEvent(st: RunState, ev: RpgRunFeedItem): void {
  switch (ev.k) {
    case "pocao": {
      const p = st.potions[ev.a];
      if (p) {
        if (ev.mana) p.mp = Math.max(0, p.mp - 1);
        else p.hp = Math.max(0, p.hp - 1);
      }
      if (ev.a < st.potionAt.length)
        st.potionAt[ev.a] = Math.max(st.potionAt[ev.a]!, ev.at);
      const d = st.drank[ev.a];
      if (d) {
        if (ev.mana) d.mp = Math.max(d.mp, ev.at);
        else d.hp = Math.max(d.hp, ev.at);
      }
      return;
    }
    case "abate":
      if (ev.xp)
        ev.xp.forEach((x, i) => {
          if (i < st.xp.length) st.xp[i] = st.xp[i]! + x;
        });
      return;
    case "sala":
      st.cataclysm = 0;
      st.mechanic = null;
      return;
    case "cataclismo":
      st.cataclysm = Math.max(st.cataclysm, ev.n);
      return;
    case "aviso": {
      // Um preparo longo (a Conjuração, a Marca) não sai da faixa por um aviso curto no meio dele.
      const cur = st.mechanic;
      if (cur && preparing(cur, ev.at) && (cur.in ?? 0) > ev.in) return;
      st.mechanic = {
        s: ev.s,
        a: ev.a,
        ...(ev.b === undefined ? {} : { b: ev.b }),
        at: ev.at,
        in: ev.in,
      };
      return;
    }
    case "mecanica": {
      const cur = st.mechanic;
      const warned =
        cur && cur.hit === undefined && cur.s === ev.s && cur.a === ev.a
          ? cur
          : null;
      // Outra mecânica caiu no meio de um preparo longo: o registro mostra, a faixa não troca. A
      // quebra da Postura e a troca de fase sempre entram (a quebra cancela o que se preparava).
      if (
        !warned &&
        ev.s !== "quebra" &&
        ev.s !== "fase" &&
        cur &&
        preparing(cur, ev.at) &&
        (cur.in ?? 0) > LONG_WARNING
      )
        return;
      const b = ev.b ?? warned?.b;
      st.mechanic = {
        s: ev.s,
        a: ev.a,
        ...(b === undefined ? {} : { b }),
        at: warned ? warned.at : ev.at,
        ...(warned?.in === undefined ? {} : { in: warned.in }),
        hit: ev.at,
      };
      return;
    }
    case "lanca": {
      const c = st.casts[ev.a];
      if (c) c[ev.s] = ev.at;
      return;
    }
  }
}

/** O estado a partir do `rpg.run` (quem chega no meio, ou o começo). */
export function runStateFrom(d: {
  run: RpgRunView;
  frame?: RunFrame | null;
  feed?: RpgRunFeedItem[];
  carry?: HeroCarry[];
  end?: RpgRunEndView;
  meter?: RunMeter;
}): RunState {
  const run = d.run;
  const feed = Array.isArray(d.feed) ? d.feed : [];
  const frame = d.frame ?? null;
  const fromStart = !frame || frame.s <= 1 || feed.some((e) => e.k === "sala" && e.st === 0);
  const st: RunState = {
    run,
    frame,
    feed: feed.slice(-RUN_FEED_MAX),
    end: d.end ?? null,
    potions: run.members.map((m, i) => {
      const c = d.carry?.[i];
      // O estado no fim de `frame` já conta as poções de antes; sem ele, o começo menos o registro.
      return c ? { hp: c.hpPots ?? c.pots, mp: c.mpPots ?? 0 } : { ...m.potions };
    }),
    potionAt: run.members.map(() => -1),
    drank: run.members.map(() => ({ hp: -1, mp: -1 })),
    xp: run.members.map(() => 0),
    xpFromStart: fromStart,
    cataclysm: 0,
    mechanic: null,
    casts: run.members.map(() => ({})),
    ...meterFrom(
      d.meter,
      run.members.map((m) => m.hp_max),
      frame,
    ),
  };
  const carried = !!d.carry;
  for (const ev of feed) {
    if (carried && ev.k === "pocao") {
      // As poções já vieram contadas no `carry`: só a hora em que bebeu.
      if (ev.a < st.potionAt.length) st.potionAt[ev.a] = Math.max(st.potionAt[ev.a]!, ev.at);
      const d = st.drank[ev.a];
      if (d) {
        if (ev.mana) d.mp = Math.max(d.mp, ev.at);
        else d.hp = Math.max(d.hp, ev.at);
      }
      continue;
    }
    countEvent(st, ev);
  }
  return st;
}

/** O medidor de quem chega: o total do servidor, ou zerado a partir do segundo que chegou. */
function meterFrom(
  m: RunMeter | undefined,
  hpMax: number[],
  frame: RunFrame | null,
): Pick<RunState, "meter" | "meterFromStart"> {
  const heroes = hpMax.length;
  const ok =
    !!m &&
    Array.isArray(m.dmg) &&
    m.dmg.length === heroes &&
    Array.isArray(m.taken) &&
    Array.isArray(m.heal);
  if (ok)
    return {
      meter: cloneMeter({
        ...m!,
        dmgBy: Array.isArray(m!.dmgBy) ? m!.dmgBy : m!.dmg.map(() => ({})),
        healBy: Array.isArray(m!.healBy) ? m!.healBy : m!.dmg.map(() => ({})),
        // O servidor de antes do D113 não manda a vida máxima: o app põe a dele, e o pior momento
        // passa a contar do segundo seguinte (o medidor guarda desde quando).
        hpMax: Array.isArray(m!.hpMax) ? m!.hpMax : hpMax,
      }),
      meterFromStart: true,
    };
  const meter = emptyMeter(heroes, hpMax);
  meter.s = frame?.s ?? 0;
  return { meter, meterFromStart: !frame || frame.s <= 1 };
}

/** Os segundos que chegaram depois (`rpg.run.tick`). Quadros repetidos (já vistos) são ignorados. */
export function applyFrames(cur: RunState, frames: RunFrame[]): RunState {
  if (frames.length === 0) return cur;
  const seen = cur.frame?.s ?? 0;
  const st: RunState = {
    ...cur,
    feed: [...cur.feed],
    potions: cur.potions.map((p) => ({ ...p })),
    potionAt: [...cur.potionAt],
    drank: cur.drank.map((d) => ({ ...d })),
    xp: [...cur.xp],
    casts: cur.casts.map((c) => ({ ...c })),
    meter: cloneMeter(cur.meter),
  };
  let last: RunFrame | null = null;
  const fresh: RunFrame[] = [];
  for (const f of frames) {
    if (f.s <= seen) continue;
    last = f;
    fresh.push(f);
    addFrame(st.meter, f);
    for (const ev of f.e) {
      const item = { ...ev, at: f.s, st: f.st } as RpgRunFeedItem;
      st.feed.push(item);
      countEvent(st, item);
    }
  }
  if (!last) return cur;
  st.frame = last;
  st.fresh = fresh.slice(-RUN_FRESH_MAX);
  st.feed = st.feed.slice(-RUN_FEED_MAX);
  return st;
}
