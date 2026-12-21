import {
  type ClassId,
  FOE_BASE,
  type FrameStatus,
  KITS_V2,
  type RunFrame,
} from "@muchat/space-core/game/ot/balance";

/**
 * Os efeitos de skill na cena da corrida (fase 1, 26/11/2026, pedido do dono: "um efeito para cada
 * skill; a Nuvem Tóxica cobre os inimigos com uma fumaça verde de veneno"). Puro: o roteiro
 * (`planSecond`) e a cena leem daqui. Skill sem receita segue como antes (avanço e corte, ou
 * projétil e estrela, na cor do elemento).
 *
 * Duas portas de entrada, pelos dados que já chegam em cada segundo:
 *  - `on: "acerto"`: o efeito sai em cada acerto da skill (eventos `magia`), agrupado por quem
 *    soltou — a skill de área vira um efeito só, não um projétil por alvo;
 *  - `on: "lancamento"`: o efeito sai quando a skill é solta (evento `lanca`): as que não dão dano
 *    na hora (DoT, escudo), e a cena resolve os alvos (os monstros vivos, o próprio herói, o grupo).
 * O que dura (a nuvem, o círculo no chão, o gelo, a bolha) vem dos efeitos ativos do quadro
 * (`lingerFor`): aparece e some junto com o efeito do jogo.
 */

/** Cores dos efeitos (as do número de dano e das marcas, para a cena falar a mesma língua). */
export const FX_COLOR = {
  veneno: 0x8eff3c,
  sagrado: 0xffd86b,
  gelo: 0xbfe8ff,
  mana: 0x6aa8ff,
  escudo: 0xf3d27a,
  branco: 0xffffff,
} as const;

export type CastFx =
  /** Lâminas girando em volta de quem solta e um corte em cada alvo (Redemoinho). */
  | { on: "acerto"; kind: "giro" }
  /** Projéteis caindo do alto em cada alvo (Chuva de Flechas). */
  | { on: "acerto"; kind: "chuva"; art: "flecha"; n: number }
  /** Uma pedra caindo em cada alvo e o estouro (Meteoro). */
  | { on: "acerto"; kind: "queda"; art: "meteoro" }
  /** Raio de quem solta ao 1º alvo e de um alvo ao seguinte (Raio em Cadeia). */
  | { on: "acerto"; kind: "cadeia" }
  /** A nuvem que abre em cada monstro vivo (Nuvem Tóxica). */
  | { on: "lancamento"; kind: "nuvem"; color: number }
  /** O anel que abre no chão de cada monstro vivo (Consagração). */
  | { on: "lancamento"; kind: "anel"; color: number }
  /** Flocos caindo em cada monstro vivo (Nevasca). */
  | { on: "lancamento"; kind: "flocos"; color: number }
  /** A bolha que estoura em volta de quem ganha o escudo. */
  | {
      on: "lancamento";
      kind: "bolha";
      color: number;
      alvo: "proprio" | "grupo" | "quemTemEscudo";
    };

export const CAST_FX: Readonly<Record<string, CastFx>> = {
  redemoinho: { on: "acerto", kind: "giro" },
  "chuva-de-flechas": { on: "acerto", kind: "chuva", art: "flecha", n: 3 },
  meteoro: { on: "acerto", kind: "queda", art: "meteoro" },
  "raio-em-cadeia": { on: "acerto", kind: "cadeia" },
  fumaca: { on: "lancamento", kind: "nuvem", color: FX_COLOR.veneno },
  consagracao: { on: "lancamento", kind: "anel", color: FX_COLOR.sagrado },
  nevasca: { on: "lancamento", kind: "flocos", color: FX_COLOR.gelo },
  "escudo-da-fe": {
    on: "lancamento",
    kind: "bolha",
    color: FX_COLOR.escudo,
    alvo: "proprio",
  },
  "escudo-de-mana": {
    on: "lancamento",
    kind: "bolha",
    color: FX_COLOR.mana,
    alvo: "proprio",
  },
  "escudo-sagrado": {
    on: "lancamento",
    kind: "bolha",
    color: FX_COLOR.branco,
    alvo: "quemTemEscudo",
  },
};

export function castFx(skill: string): CastFx | null {
  return CAST_FX[skill] ?? null;
}

/** O que fica desenhado num herói ou monstro enquanto um efeito do jogo está ativo nele. */
export interface LingerFx {
  art: "nuvem" | "glifo" | "floco" | "bolha" | "elo";
  color: number;
  /** Embaixo da unidade (no chão), por cima dela ou em volta dela. */
  layer: "chao" | "cima" | "volta";
  /** No elo: o herói da outra ponta (quem protege). */
  from?: number;
}

/**
 * O efeito que dura, pelo efeito ativo do quadro (a skill que pôs e o tipo). Um por skill e unidade:
 * duas camadas da mesma Nuvem Tóxica são uma nuvem só.
 */
export function lingerFor(
  st: Pick<FrameStatus, "s" | "k"> & Partial<Pick<FrameStatus, "st" | "a">>,
): LingerFx | null {
  // D66: a Devoção liga o aliado ao paladino que toma parte do dano dele.
  if (st.k === "buff" && st.st === "devocao" && st.a !== undefined)
    return { art: "elo", color: FX_COLOR.sagrado, layer: "chao", from: st.a };
  if (st.k === "dot" && st.s === "fumaca")
    return { art: "nuvem", color: FX_COLOR.veneno, layer: "cima" };
  if (st.k === "dot" && st.s === "consagracao")
    return { art: "glifo", color: FX_COLOR.sagrado, layer: "chao" };
  if ((st.k === "dot" || st.k === "debuff") && st.s === "nevasca")
    return { art: "floco", color: FX_COLOR.gelo, layer: "cima" };
  if (st.k === "mana")
    return { art: "bolha", color: FX_COLOR.mana, layer: "volta" };
  if (st.k === "escudo")
    return {
      art: "bolha",
      color: st.s === "escudo-sagrado" ? FX_COLOR.branco : FX_COLOR.escudo,
      layer: "volta",
    };
  return null;
}

/** As que duram numa unidade, sem repetir a mesma arte (a chave é a arte e a cor). */
export function lingersOf(
  list:
    | readonly (Pick<FrameStatus, "s" | "k"> & Partial<Pick<FrameStatus, "st" | "a">>)[]
    | undefined,
): LingerFx[] {
  const out: LingerFx[] = [];
  const seen = new Set<string>();
  for (const st of list ?? []) {
    const fx = lingerFor(st);
    if (!fx) continue;
    const key = `${fx.art}|${fx.color}|${fx.from ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(fx);
  }
  return out;
}

// ---- assinaturas de classe (peças 70 e 71, D150 e D151) ----------------------------

/**
 * O que só uma classe faz na cena, lido do estado da luta e nunca inventado pela tela. Cada uma
 * nasce e some junto com o fato que ela mostra:
 *  - guerreiro: o estandarte fincado enquanto o Estandarte de Guerra dele vale no grupo, e a chama
 *    da Fúria enquanto ele está Enfurecido;
 *  - paladino: o resplendor atrás dele enquanto está em Convicção (o estado da Fé);
 *  - monge: uma esfera girando por ponto de Chi;
 *  - padre: a auréola com a Graça cheia (a próxima cura sai mais forte);
 *  - druida: um broto aos pés de quem tem uma cura contínua dele e um ramo de espinhos aos pés de
 *    quem está com a Casca de Espinhos dele;
 *  - mago: uma runa por ponto de Sintonia, na cor do elemento da sequência;
 *  - caçador: a mira no inimigo Marcado por ele e a armadilha aos pés do inimigo que caiu numa;
 *  - assassino: uma lâmina por ponto de Combo.
 * O frasco do alquimista não é um estado: é o gesto de cada frasco (o roteiro, `script.ts`).
 */
export interface ClassSign {
  kind:
    | "estandarte"
    | "furia"
    | "conviccao"
    | "chi"
    | "graca"
    | "broto"
    | "espinhos"
    | "sintonia"
    | "mira"
    | "armadilha"
    | "combo";
  /** O herói dono da assinatura (o índice no grupo). */
  ref: number;
  /** De 0 a 1: quanto do recurso acima do limiar (1 com a barra cheia); nas que não medem, 1. */
  k: number;
  /** Em quem ela aparece, quando não é no dono: o herói (índice) ou o inimigo (FOE_BASE + índice). */
  on?: number;
  /** Quantas: as esferas de Chi, as runas da Sintonia, as lâminas do Combo. */
  n?: number;
  /** A cor, quando vem do fato e não da classe (o elemento da Sintonia). */
  color?: number;
}

const BANNER_SKILL = "estandarte-de-guerra";
const RAGE_STATE = "enfurecido";
const CONVICTION_STATE = "conviccao";
const THORN_STAT = "espinhos";
const SCHOOL_STAT = "escola";
const MARKED_STATE = "marcado";
/** As armadilhas do caçador (o DoT da explosiva e a lentidão da de gelo ficam no inimigo). */
const TRAP_SKILLS = new Set(["armadilha-explosiva", "armadilha-de-gelo"]);

/** A cor de cada elemento do mago (as dos números de dano: fogo, gelo e energia). */
export const SCHOOL_COLOR: Readonly<Record<string, number>> = {
  fogo: 0xff9a3c,
  gelo: 0x8fd8ff,
  arcano: 0xc98cff,
};

const skillIds = (cls: ClassId) =>
  new Set((KITS_V2[cls]?.skills ?? []).map((s) => s.id));
const DRUID_SKILLS = skillIds("druida");

/** O efeito é deste herói: o autor vem escrito, ou (sozinho, sem autor) está nele mesmo. */
const mine = (st: Pick<FrameStatus, "a">, i: number, j: number) =>
  st.a === i || (st.a === undefined && j === i);

export function classSigns(
  classes: readonly ClassId[],
  frame:
    | (Pick<RunFrame, "h" | "r" | "u"> & Partial<Pick<RunFrame, "x">>)
    | null
    | undefined,
): ClassSign[] {
  if (!frame) return [];
  const out: ClassSign[] = [];
  const onHeroes = frame.u?.h ?? [];
  const onFoes = frame.u?.x ?? [];
  const heroUp = (j: number) => (frame.h[j] ?? 0) > 0;
  // Sem a vida dos inimigos no quadro, vale o efeito: ele some quando o inimigo cai.
  const foeUp = (j: number) => !frame.x || (frame.x[j] ?? 0) > 0;
  /** Quanto o recurso passou do estado do kit (null: não está nele). */
  const above = (cls: ClassId, state: string, r: number): number | null => {
    const res = KITS_V2[cls]?.resource;
    const st = res?.states?.find((x) => x.id === state);
    if (!res || !st || r < st.min) return null;
    return Math.max(0, Math.min(1, (r - st.min) / Math.max(1, res.max - st.min)));
  };
  /** Os pontos inteiros de um recurso que enche aos poucos (4,9 de Chi são 4 esferas). */
  const points = (cls: ClassId, r: number): [n: number, k: number] => {
    const max = KITS_V2[cls]?.resource?.max ?? 1;
    const n = Math.max(0, Math.min(max, Math.floor(r + 1e-6)));
    return [n, n / max];
  };
  classes.forEach((cls, i) => {
    if (!heroUp(i)) return;
    const r = frame.r?.[i] ?? -1;
    switch (cls) {
      case "guerreiro": {
        const k = above(cls, RAGE_STATE, r);
        if (k !== null) out.push({ kind: "furia", ref: i, k });
        // O buff do grupo diz de quem é (`a`); sozinho, o do próprio guerreiro vem sem autor.
        const planted = onHeroes.some((list, j) =>
          list.some(
            (st) => st.k === "buff" && st.s === BANNER_SKILL && mine(st, i, j),
          ),
        );
        if (planted) out.push({ kind: "estandarte", ref: i, k: 1 });
        break;
      }
      case "paladino": {
        const k = above(cls, CONVICTION_STATE, r);
        if (k !== null) out.push({ kind: "conviccao", ref: i, k });
        break;
      }
      case "monge": {
        const [n, k] = points(cls, r);
        if (n > 0) out.push({ kind: "chi", ref: i, k, n });
        break;
      }
      case "padre": {
        const max = KITS_V2.padre?.resource?.max;
        if (max !== undefined && r >= max)
          out.push({ kind: "graca", ref: i, k: 1 });
        break;
      }
      case "druida":
        onHeroes.forEach((list, j) => {
          if (!heroUp(j)) return;
          const own = list.filter(
            (st) => DRUID_SKILLS.has(st.s) && mine(st, i, j),
          );
          if (own.some((st) => st.k === "hot"))
            out.push({ kind: "broto", ref: i, k: 1, on: j });
          if (own.some((st) => st.k === "buff" && st.st === THORN_STAT))
            out.push({ kind: "espinhos", ref: i, k: 1, on: j });
        });
        break;
      case "mago": {
        const [n, k] = points(cls, r);
        if (n <= 0) break;
        const school = (onHeroes[i] ?? []).find(
          (st) => st.k === "buff" && st.st === SCHOOL_STAT,
        );
        const color = school ? SCHOOL_COLOR[school.s] : undefined;
        out.push({
          kind: "sintonia",
          ref: i,
          k,
          n,
          ...(color !== undefined ? { color } : {}),
        });
        break;
      }
      case "cacador":
        onFoes.forEach((list, j) => {
          if (!foeUp(j)) return;
          // O efeito no inimigo diz quem pôs; sem autor, só vale com o caçador sozinho.
          const own = list.filter(
            (st) =>
              st.a === i || (st.a === undefined && classes.length === 1),
          );
          if (own.some((st) => st.k === "estado" && st.s === MARKED_STATE))
            out.push({ kind: "mira", ref: i, k: 1, on: FOE_BASE + j });
          if (own.some((st) => TRAP_SKILLS.has(st.s)))
            out.push({ kind: "armadilha", ref: i, k: 1, on: FOE_BASE + j });
        });
        break;
      case "assassino": {
        const [n, k] = points(cls, r);
        if (n > 0) out.push({ kind: "combo", ref: i, k, n });
        break;
      }
      default:
        break;
    }
  });
  return out;
}

/** A chave de uma assinatura na cena: o tipo, o dono e em quem ela aparece. */
export function classSignKey(s: ClassSign): string {
  return `${s.kind}|${s.ref}|${s.on ?? ""}`;
}
