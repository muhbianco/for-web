import { t } from "@lingui/core/macro";
import {
  type StatusTone,
  sortStatuses,
  statusTone,
} from "@muchat/space-client";
import {
  type BuffStat,
  type ClassId,
  type DebuffStat,
  type FrameStatus,
  type RpgRunMemberView,
  FOE_BASE,
  KITS_V2,
  skillInfoOf,
} from "@muchat/space-core/game/ot/balance";

import {
  mechanicHint,
  mechanicName,
  trackNodeOf,
  weaponSourceName,
} from "./gameText";
import { num, pct } from "./heroModel";
import { buffText, debuffText, skillIcon } from "./skillText";

const ICON: Record<StatusTone, string> = {
  buff: "trending_up",
  hot: "spa",
  shield: "shield",
  mana: "auto_awesome",
  poison: "science",
  burn: "local_fire_department",
  magic: "cyclone",
  bleed: "water_drop",
  holy: "flare",
  debuff: "trending_down",
  curse: "skull",
  stun: "flash_on",
  taunt: "campaign",
  frost: "ac_unit",
};

function toneText(tone: StatusTone): string {
  switch (tone) {
    case "buff":
      return t`bônus`;
    case "hot":
      return t`cura por segundo`;
    case "shield":
      return t`escudo`;
    case "mana":
      return t`escudo de mana`;
    case "poison":
      return t`veneno`;
    case "burn":
      return t`queimadura`;
    case "magic":
      return t`dano mágico por segundo`;
    case "bleed":
      return t`sangramento`;
    case "holy":
      return t`dano sagrado por segundo`;
    case "debuff":
      return t`enfraquecido`;
    case "curse":
      return t`maldição`;
    case "stun":
      return t`atordoado`;
    case "taunt":
      return t`provocado`;
    case "frost":
      return t`gelo`;
  }
}

function statText(stat: string | undefined): string | null {
  switch (stat) {
    case "reducao":
    case "reducaoFisica":
    case "reducaoMagica":
    case "reducaoCerteiro":
      return t`recebe menos dano`;
    case "dano":
      return t`causa mais dano`;
    case "poder":
      return t`ataque e magia mais fortes`;
    case "critico":
    case "multCritico":
      return t`mais crítico`;
    case "fuga":
    case "esquiva":
      return t`esquiva mais`;
    case "precisao":
      return t`mexe na precisão`;
    case "hpMaxPct":
      return t`vida máxima maior`;
    case "curaRecebida":
      return t`recebe mais cura`;
    case "regenManaPct":
      return t`recupera mana`;
    case "regenVidaPct":
      return t`recupera vida`;
    case "ameacaArea":
      return t`ameaça em todos os monstros`;
    case "danoCausado":
      return t`causa menos dano`;
    case "danoRecebido":
      return t`recebe mais dano`;
    case "velocidade":
      return t`ataca mais devagar`;
    case "defesa":
      return t`defesa menor`;
    case "devocao":
      return t`parte do dano vai para o paladino`;
    case "reducaoFerido":
      return t`recebe menos dano com a vida baixa`;
    case "anjo":
      return t`o golpe que mataria deixa de pé`;
    case "espinhos":
      return t`quem bate leva dano de volta`;
    case "velocidadeAtaque":
      return t`golpe básico mais rápido`;
    case "reducaoInvestida":
      return t`a Investida do chefe entra mais fraca`;
    case "criticoRecebido":
      return t`leva mais crítico`;
    case "escolaLivre":
      return t`toda magia continua a sequência`;
    case "custoMana":
      return t`as skills custam menos mana`;
    case "escola":
      return t`magias seguidas do mesmo elemento`;
    default:
      return null;
  }
}

/** Quem as frases citam: o herói que carrega os efeitos e o nome de cada inimigo (null: o chefe). */
export interface StatusCast {
  self?: string;
  foe?: (i: number) => string | null;
}

export interface StatusView {
  st: FrameStatus;
  tone: StatusTone;
  name: string;
  icon: string;
  /** A frase do leitor de tela e da lista de efeitos. */
  text: string;
  /** A explicação do ícone, uma linha por assunto: o que é, quanto falta e de onde veio. */
  tip: string;
}

/** Os efeitos que se renovam sozinhos enquanto a causa está no alvo: o prazo é sempre 1 s. */
const HELD: ReadonlySet<string> = new Set([
  "terra-arrasada",
  "ponto-de-fusao",
  "toxina-debilitante",
]);

/** Cada linha da explicação é uma frase: maiúscula no começo e um ponto no fim. */
const sentence = (s: string) =>
  `${s[0]!.toUpperCase()}${s.slice(1)}${s.endsWith(".") ? "" : "."}`;

/**
 * Um ícone por causa: a skill que põe dois bônus com o mesmo prazo vira um só, e o estado com nome
 * leva junto a redução que veio com ele (a lentidão do Gelado, a Exposição do Marcado).
 */
function grouped(list: readonly FrameStatus[]): FrameStatus[][] {
  const out: FrameStatus[][] = [];
  for (const st of list) if (st.k === "estado") out.push([st]);
  for (const st of list) {
    if (st.k === "estado") continue;
    const same = st.st
      ? out.find(([x]) =>
          x!.k === "estado"
            ? st.k === "debuff" &&
              (x!.s === st.s ||
                (x!.o === st.s && x!.a === st.a && x!.t === st.t))
            : x!.st !== undefined &&
              x!.s === st.s &&
              x!.k === st.k &&
              x!.a === st.a &&
              x!.t === st.t,
        )
      : undefined;
    if (same) same.push(st);
    else out.push([st]);
  }
  return out;
}

/** O que o estado com nome faz no inimigo (GDD §6). */
function stateText(s: string, p: string | null, by: string | null) {
  switch (s) {
    case "julgado":
      return p && by
        ? t`${by} recupera ${p} da vida máxima ao bater neste alvo, uma vez por segundo`
        : t`as habilidades do Paladino aproveitam o alvo Julgado`;
    case "marcado":
      return t`as habilidades do Caçador aproveitam o alvo Marcado`;
    case "gelado":
      return t`as magias de gelo do Mago aproveitam o alvo Gelado`;
    case "corroido":
      return t`as habilidades do Alquimista aproveitam o alvo Corroído`;
    default:
      return null;
  }
}

/** O bônus sem valor: o motor só avisa que a janela da habilidade está aberta. */
function windowText(s: string): string | null {
  if (s === "contra-golpe") return t`devolve um golpe quando bloqueia`;
  if (s === "interpor") return t`entra na frente do golpe que iria num aliado`;
  return null;
}

/** O que o efeito faz em quem o carrega, com o valor quando o motor manda. */
function whatText(
  st: FrameStatus,
  by: string | null,
  res: string | undefined,
): string | null {
  const p = st.p === undefined ? null : pct(st.p);
  switch (st.k) {
    case "escudo": {
      if (!st.v) return null;
      const v = num(st.v);
      return t`segura mais ${v} de dano antes da vida`;
    }
    case "mana":
      return p
        ? t`${p} do dano recebido sai da mana em vez da vida`
        : t`parte do dano recebido sai da mana em vez da vida`;
    case "hot":
      return t`recupera vida a cada segundo`;
    case "dot":
      return t`perde vida a cada segundo`;
    case "atordoado":
      return t`não age enquanto durar`;
    case "provocado":
      return by ? t`só ataca ${by}` : t`só ataca quem provocou`;
    case "estado":
      return stateText(st.s, p, by);
    case "debuff":
      switch (st.s) {
        case "maldicao":
          return t`perde vida a cada segundo (dano mágico); a purificação tira`;
        case "sangramento":
        case "veneno":
          return t`perde vida a cada segundo (dano físico); a purificação tira`;
        case "peste":
          return t`perde vida a cada segundo, junta camadas e pula para outro herói se ninguém purificar`;
        case "drenar":
          return t`perde mana a cada segundo`;
        case "marca":
          return mechanicHint(st.s);
      }
      if (st.st && st.p !== undefined) {
        const what = debuffText(st.st as DebuffStat, st.p);
        return st.s === "vulneravel" ? t`não age; ${what}` : what;
      }
      return statText(st.st);
    case "buff":
      if (st.p === 0) return windowText(st.s);
      if (st.st === "devocao" && p)
        return by
          ? t`${p} do dano recebido vai para ${by}`
          : t`${p} do dano recebido vai para quem protege`;
      if (st.st === "anjo" && p)
        return t`o golpe que mataria deixa com ${p} da vida`;
      if (st.st && st.p !== undefined && st.st !== "espinhos")
        return buffText(st.st as BuffStat, st.p, res);
      return statText(st.st);
  }
}

/** De onde o efeito veio: a habilidade, o nó, a arma ou o ataque, e de quem. */
function originText(
  st: FrameStatus,
  name: string,
  cls: ClassId | null,
  by: string | null,
  cast: StatusCast,
): string | null {
  if (st.s === "carapaca") return t`Origem: defesa do próprio chefe`;
  if (st.k === "debuff" && !st.st) {
    const foe =
      st.a !== undefined && st.a >= FOE_BASE
        ? cast.foe?.(st.a - FOE_BASE)
        : undefined;
    if (foe === null) return t`Origem: ataque do chefe`;
    return foe ? t`Origem: ataque de ${foe}` : t`Origem: ataque do inimigo`;
  }
  if (st.s === "vulneravel")
    return by
      ? t`Origem: Postura quebrada por ${by}`
      : t`Origem: Postura quebrada`;
  if (!by) return null;
  if (st.k === "provocado") return t`Origem: provocação de ${by}`;
  if (st.st === "escola") {
    const res = cls ? KITS_V2[cls]?.resource?.name : undefined;
    return res ? t`Origem: ${res}, recurso de ${by}` : t`Origem: ${by}`;
  }
  const id = st.o ?? st.s;
  // O Talho é o golpe especial da arma.
  if (id === "arma" || id === "talho") return t`Origem: arma de ${by}`;
  if (id === "pocao") return t`Origem: poção de ${by}`;
  const skill = cls ? skillInfoOf(cls, id)?.name : undefined;
  if (skill)
    return skill === name
      ? t`Origem: habilidade de ${by}`
      : t`Origem: habilidade ${skill}, de ${by}`;
  const node = trackNodeOf(id);
  if (node)
    return node.name === name
      ? t`Origem: trilha ${node.track}, de ${by}`
      : t`Origem: ${node.name}, da trilha ${node.track}, de ${by}`;
  return t`Origem: ${by}`;
}

function lastsText(st: FrameStatus): string {
  if (st.s === "carapaca") return t`Dura até a Postura quebrar`;
  if (st.st === "escola") return t`Dura enquanto a sequência continuar`;
  if (st.t >= 999) return t`Sem prazo para acabar`;
  if (HELD.has(st.s)) return t`Dura enquanto a causa estiver no alvo`;
  return st.s === "marca" ? t`O golpe cai em ${st.t} s` : t`Acaba em ${st.t} s`;
}

/** Os efeitos com nome, ícone e frase (pronto para a tela e para o teste). */
export function statusViews(
  list: readonly FrameStatus[] | undefined,
  members: readonly Pick<RpgRunMemberView, "cls" | "name">[],
  own: ClassId | null,
  cast: StatusCast = {},
): StatusView[] {
  if (!list?.length) return [];
  const views = grouped(list).map((group): StatusView => {
    const st = group[0]!;
    const authorCls =
      (st.a !== undefined ? members[st.a]?.cls : undefined) ?? own;
    const tone = statusTone(st, authorCls);
    const skill = authorCls ? skillInfoOf(authorCls, st.s) : undefined;
    const name =
      st.s === "maldicao" ||
      st.s === "sangramento" ||
      st.s === "veneno" ||
      st.s === "peste" ||
      st.s === "marca"
        ? mechanicName(st.s)
        : st.s === "drenar"
          ? mechanicName("dreno")
          : st.k === "atordoado"
            ? t`Atordoado`
            : st.s === "vulneravel"
              ? t`Vulnerável`
              : st.s === "pocao"
                ? t`Poção`
                : st.s === "carapaca"
                  ? t`Carapaça`
                  : st.k === "provocado"
                    ? t`Provocado`
                    : st.k === "estado"
                      ? (weaponSourceName(st.s) ?? st.s)
                      : (skill?.name ??
                        weaponSourceName(st.s) ??
                        (st.k === "escudo" ? t`Escudo` : st.s));
    const icon =
      st.s === "carapaca"
        ? ICON.shield
        : st.k === "estado"
          ? st.s === "marcado"
            ? "my_location"
            : st.s === "corroido"
              ? "science"
              : tone === "frost"
                ? ICON.frost
                : "gavel"
          : st.st === "escola"
            ? st.s === "gelo"
              ? ICON.frost
              : st.s === "fogo"
                ? ICON.burn
                : ICON.mana
            : tone === "buff" && authorCls && skill
              ? skillIcon(authorCls, st.s)
              : ICON[tone];
    const by = st.a !== undefined && members[st.a] ? members[st.a]!.name : null;
    const whose = by ?? (own ? (cast.self ?? null) : null);
    const res = authorCls ? KITS_V2[authorCls]?.resource?.name : undefined;
    const does = group
      .map((x) => whatText(x, whose, res))
      .filter((x): x is string => !!x);
    const layers =
      st.n && st.n > 1
        ? st.st === "escola"
          ? t`${st.n} seguidas`
          : t`${st.n} camadas`
        : null;
    const label = st.k === "estado" ? t`marca` : toneText(tone);
    const bits = [
      // A marca não é dano por segundo: é o que as skills e os nós de quem a pôs leem.
      `${name}: ${label}`,
      ...group.map((x) => statText(x.st)),
      st.k === "escudo" && st.v ? t`segura ${num(st.v)}` : null,
      layers,
      // 999 é o teto do quadro: o efeito que não tem prazo (aura, proteção contínua).
      st.t >= 999
        ? st.s === "carapaca"
          ? t`até a Postura quebrar`
          : t`enquanto durar`
        : t`${st.t} s`,
      by && st.k !== "provocado" ? t`de ${by}` : null,
      by && st.k === "provocado" ? t`preso em ${by}` : null,
    ].filter(Boolean);
    const tip = [
      [name, label.toLowerCase() === name.toLowerCase() ? null : label, layers]
        .filter(Boolean)
        .join(" · "),
      ...[...does, lastsText(st), originText(st, name, authorCls, whose, cast)]
        .filter((x): x is string => !!x)
        .map(sentence),
    ].join("\n");
    return { st, tone, name, icon, text: bits.join(" · "), tip };
  });
  return sortStatuses(views);
}
