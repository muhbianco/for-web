import type {
  DotKind,
  FightFrame,
  MechanicEvent,
  PackedEvent,
  PackedTimeline,
  TimelineEvent,
} from "../combat/types.ts";

/**
 * A linha do tempo da luta no formato de rede (Fase 7 do rework). O quadro de uma corrida vai para
 * cada jogador uma vez por segundo; com os acontecimentos como objetos ele crescia pela metade. Aqui
 * cada acontecimento vira uma lista curta de números (e o id da skill):
 *
 *   golpe       [t, 0, a, b, v, marcas?]      marcas: 1 errou · 2 bloqueado · 4 crítico
 *   magia       [t, 1, a, b, v, s, marcas?]   marcas: 1 errou · 2 roubo de vida (só com a 8) ·
 *                                             4 crítico · 8 cura · 16 contínuo ·
 *                                             32 × o tipo de DoT (1 veneno, 2 queimadura,
 *                                             3 sangramento, 4 dot)
 *   lanca       [t, 2, a, s, c?]
 *   abate       [t, 3, b]
 *   queda       [t, 4, b]
 *   pocao       [t, 5, a, v, mana?]           mana: 1
 *   mecanica    [t, 6, a, s, b?]
 *   aviso       [t, 7, a, s, in, b?]
 *   cataclismo  [t, 8, a, n]
 *   absorve     [t, 9, a, b, v, s?]
 *
 * Ida e volta devolvem a mesma linha do tempo (`wire.test.ts`). Tipo que esta versão não conhece
 * passa batido na volta: o servidor pode ganhar um tipo novo sem quebrar a tela de quem ainda não
 * atualizou.
 */

const MISS = 1;
const BLOCK = 2;
/** A mesma marca do bloqueio, que só o golpe tem: a tela de antes a ignora na magia. */
const LEECH = 2;
const CRIT = 4;
const HEAL = 8;
const FLOW = 16;
const DOT_SHIFT = 32;
const DOTS: readonly DotKind[] = ["veneno", "queimadura", "sangramento", "dot"];

/** A linha do tempo de um segundo, pronta para a rede. */
export function packTimeline(ev: readonly TimelineEvent[]): PackedTimeline {
  const out: PackedTimeline = [];
  for (const e of ev) {
    switch (e.k) {
      case "golpe": {
        const f =
          (e.bl === "erro" ? MISS : 0) |
          (e.bl === "bloqueio" ? BLOCK : 0) |
          (e.cr ? CRIT : 0);
        out.push(f ? [e.t, 0, e.a, e.b, e.v, f] : [e.t, 0, e.a, e.b, e.v]);
        break;
      }
      case "magia": {
        const f =
          (e.bl === "erro" ? MISS : 0) |
          (e.cr ? CRIT : 0) |
          (e.cura ? HEAL : 0) |
          (e.cura && e.rv ? LEECH : 0) |
          (e.fl ? FLOW : 0) |
          (e.dt ? DOT_SHIFT * (DOTS.indexOf(e.dt) + 1) : 0);
        out.push(
          f ? [e.t, 1, e.a, e.b, e.v, e.s, f] : [e.t, 1, e.a, e.b, e.v, e.s],
        );
        break;
      }
      case "lanca":
        out.push(e.c ? [e.t, 2, e.a, e.s, e.c] : [e.t, 2, e.a, e.s]);
        break;
      case "abate":
        out.push([e.t, 3, e.b]);
        break;
      case "queda":
        out.push([e.t, 4, e.b]);
        break;
      case "pocao":
        out.push(e.mana ? [e.t, 5, e.a, e.v, 1] : [e.t, 5, e.a, e.v]);
        break;
      case "mecanica":
        out.push(
          e.b === undefined ? [e.t, 6, e.a, e.s] : [e.t, 6, e.a, e.s, e.b],
        );
        break;
      case "aviso":
        out.push(
          e.b === undefined
            ? [e.t, 7, e.a, e.s, e.in]
            : [e.t, 7, e.a, e.s, e.in, e.b],
        );
        break;
      case "cataclismo":
        out.push([e.t, 8, e.a, e.n]);
        break;
      case "absorve":
        out.push(
          e.s === undefined
            ? [e.t, 9, e.a, e.b, e.v]
            : [e.t, 9, e.a, e.b, e.v, e.s],
        );
        break;
    }
  }
  return out;
}

const num = (x: unknown): x is number =>
  typeof x === "number" && Number.isFinite(x);
const str = (x: unknown): x is string => typeof x === "string";

function unpackEvent(p: PackedEvent): TimelineEvent | null {
  const [t, kind, x1, x2, x3, x4, x5] = p;
  if (!num(t) || !num(kind)) return null;
  switch (kind) {
    case 0: {
      if (!num(x1) || !num(x2) || !num(x3)) return null;
      const f = num(x4) ? x4 : 0;
      return {
        k: "golpe",
        a: x1,
        b: x2,
        v: x3,
        ...(f & MISS
          ? { bl: "erro" as const }
          : f & BLOCK
            ? { bl: "bloqueio" as const }
            : {}),
        ...(f & CRIT ? { cr: true as const } : {}),
        t,
      };
    }
    case 1: {
      if (!num(x1) || !num(x2) || !num(x3) || !str(x4)) return null;
      const f = num(x5) ? x5 : 0;
      const dt = DOTS[Math.floor(f / DOT_SHIFT) - 1];
      return {
        k: "magia",
        a: x1,
        b: x2,
        v: x3,
        s: x4,
        ...(f & HEAL ? { cura: true as const } : {}),
        ...(f & HEAL && f & LEECH ? { rv: true as const } : {}),
        ...(f & MISS ? { bl: "erro" as const } : {}),
        ...(f & CRIT ? { cr: true as const } : {}),
        ...(dt ? { dt } : {}),
        t,
        ...(f & FLOW ? { fl: true as const } : {}),
      };
    }
    case 2:
      if (!num(x1) || !str(x2)) return null;
      return { k: "lanca", a: x1, s: x2, t, ...(num(x3) ? { c: x3 } : {}) };
    case 3:
      return num(x1) ? { k: "abate", b: x1, t } : null;
    case 4:
      return num(x1) ? { k: "queda", b: x1, t } : null;
    case 5:
      if (!num(x1) || !num(x2)) return null;
      return {
        k: "pocao",
        a: x1,
        v: x2,
        ...(x3 === 1 ? { mana: true as const } : {}),
        t,
      };
    case 6:
      if (!num(x1) || !str(x2)) return null;
      return {
        k: "mecanica",
        a: x1,
        s: x2 as MechanicEvent,
        ...(num(x3) ? { b: x3 } : {}),
        t,
      };
    case 7:
      if (!num(x1) || !str(x2) || !num(x3)) return null;
      return {
        k: "aviso",
        a: x1,
        s: x2 as MechanicEvent,
        ...(num(x4) ? { b: x4 } : {}),
        in: x3,
        t,
      };
    case 8:
      if (!num(x1) || !num(x2)) return null;
      return { k: "cataclismo", a: x1, n: x2, t };
    case 9:
      if (!num(x1) || !num(x2) || !num(x3)) return null;
      return {
        k: "absorve",
        a: x1,
        b: x2,
        v: x3,
        ...(str(x4) ? { s: x4 } : {}),
        t,
      };
    default:
      return null;
  }
}

/**
 * A linha do tempo de volta, como a luta a escreveu. Recebe o que veio da rede: o que não tiver a
 * forma esperada (ou for de um tipo desconhecido) fica de fora, sem erro.
 */
export function unpackTimeline(tl: unknown): TimelineEvent[] {
  if (!Array.isArray(tl)) return [];
  const out: TimelineEvent[] = [];
  for (const p of tl) {
    if (!Array.isArray(p)) continue;
    const e = unpackEvent(p as PackedEvent);
    if (e) out.push(e);
  }
  return out;
}

/**
 * Os quadros de uma corrida prontos para a rede: a linha do tempo de cada um passa para o formato
 * curto (`tl`) e os objetos (`ev`) saem. Quadro sem linha do tempo volta como veio.
 */
export function packFrames<F extends Pick<FightFrame, "ev" | "tl">>(
  frames: readonly F[],
): F[] {
  return frames.map((f) => {
    if (!f.ev) return f;
    const { ev, ...rest } = f;
    return { ...rest, tl: packTimeline(ev) } as F;
  });
}
