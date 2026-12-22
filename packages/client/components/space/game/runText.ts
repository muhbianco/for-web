import { t } from "@lingui/core/macro";
import type { RunState } from "@muchat/space-client";
import {
  type RpgRunMemberEnd,
  skillInfoOf,
} from "@muchat/space-core/game/ot/balance";

import { weaponSourceName } from "./gameText";
import { BOSS_ARCHETYPES, num } from "./heroModel";
import { type RunStory, clockText, potionsDry, shareText } from "./runStory";
import { runCast } from "./runUi";

/** How the run went, a sentence per line, for the end card of the page and of the game's window. */
export function storyTexts(
  s: RunStory,
  state: RunState,
  outcome: string,
  ends: readonly RpgRunMemberEnd[],
): string[] {
  const { members } = state.run;
  const solo = members.length === 1;
  const heroName = (i: number) => members[i]?.name ?? "?";
  const sourceName = (i: number, id: string) => {
    const cls = members[i]?.cls;
    if (id === "auto") return t`Ataque básico`;
    if (id === "pocao") return t`Poção`;
    return (cls && skillInfoOf(cls, id)?.name) ?? weaponSourceName(id) ?? id;
  };
  const out: string[] = [];
  // Na derrota, primeiro onde parou: a sala e, se o chefe estava de pé, quanto faltava nele.
  const last = state.frame;
  if (outcome === "derrota" && last) {
    const c = runCast(state);
    const room = last.st + 1;
    const rooms = c.rooms.length;
    let left: string | null = null;
    last.x.forEach((hp, i) => {
      const e = c.enemyOf(last.st, i);
      if (e && BOSS_ARCHETYPES.has(e.archetype) && hp > 0)
        left = shareText(hp / e.hp);
    });
    out.push(
      left
        ? t`O grupo caiu na sala ${room} de ${rooms}, com o chefe a ${left} da vida.`
        : t`O grupo caiu na sala ${room} de ${rooms}.`,
    );
  }
  // O pior momento do grupo (D113). Na derrota ele é o fim, que a linha de cima já contou.
  const low = s.low;
  if (low && outcome !== "derrota") {
    const boss = runCast(state).rooms[low.st]?.some((e) =>
      BOSS_ARCHETYPES.has(e.archetype),
    );
    const room = low.st + 1;
    const where = boss ? t`no chefe` : t`na sala ${room}`;
    const when = clockText(low.s);
    const group = shareText(low.hp);
    const who = heroName(low.weak);
    const weak = shareText(low.weakHp);
    const up = low.up;
    const all = members.length;
    if (low.kind === "folga")
      out.push(
        solo
          ? t`A vida de ${who} nunca ficou abaixo de ${group}.`
          : t`O grupo nunca ficou abaixo de ${group} da vida.`,
      );
    else if (low.kind === "meio")
      out.push(
        solo
          ? t`O pior momento foi aos ${when}, ${where}: ${who} com ${group} da vida.`
          : t`O pior momento foi aos ${when}, ${where}: o grupo com ${group} da vida.`,
      );
    else if (solo)
      out.push(
        t`Por um fio aos ${when}, ${where}: ${who} ficou com ${group} da vida.`,
      );
    else if (up < all)
      out.push(
        t`Por um fio aos ${when}, ${where}: só ${up} de ${all} de pé, com ${group} da vida do grupo.`,
      );
    else
      out.push(
        t`Por um fio aos ${when}, ${where}: ${who} ficou com ${weak} da vida e o grupo com ${group}.`,
      );
  }
  // As poções que acabaram (D137): na derrota é a primeira coisa a olhar; na vitória, o aviso de
  // que na próxima faltam. Do que o servidor conta no fim contra o que havia no cinto no começo.
  const dry = potionsDry(
    members.map((m) => m.potions),
    members.map((m) => ends.find((x) => x.user_id === m.user_id)?.potions_used),
    state.meter,
  );
  for (const p of dry) {
    const who = heroName(p.hero);
    const when = p.s > 0 ? clockText(p.s) : null;
    if (p.mana)
      out.push(
        when
          ? solo
            ? t`As poções de mana acabaram aos ${when}.`
            : t`As poções de mana de ${who} acabaram aos ${when}.`
          : solo
            ? t`As poções de mana acabaram antes do fim.`
            : t`As poções de mana de ${who} acabaram antes do fim.`,
      );
    else
      out.push(
        when
          ? solo
            ? t`As poções de vida acabaram aos ${when}.`
            : t`As poções de vida de ${who} acabaram aos ${when}.`
          : solo
            ? t`As poções de vida acabaram antes do fim.`
            : t`As poções de vida de ${who} acabaram antes do fim.`,
      );
  }
  const d = s.damage;
  if (d) {
    const who = heroName(d.hero);
    const share = shareText(d.share);
    const source = d.by ? sourceName(d.hero, d.by) : null;
    const sourceShare = shareText(d.byShare);
    if (solo) {
      if (source)
        out.push(t`O que mais deu dano foi ${source} (${sourceShare}).`);
    } else
      out.push(
        source
          ? t`${who} fez ${share} do dano; ${source} foi o que mais pesou.`
          : t`${who} fez ${share} do dano.`,
      );
  }
  const k = s.taken;
  if (k) {
    const who = heroName(k.hero);
    const share = shareText(k.share);
    out.push(t`${who} recebeu ${share} do dano que o grupo tomou.`);
  }
  const h = s.heal;
  if (h) {
    const who = heroName(h.hero);
    const share = shareText(h.share);
    const total = num(h.total);
    const source = h.by ? sourceName(h.hero, h.by) : null;
    if (solo)
      out.push(
        source
          ? t`${total} de vida curada; ${source} foi o que mais pesou.`
          : t`${total} de vida curada.`,
      );
    else
      out.push(
        source
          ? t`${who} fez ${share} da cura; ${source} foi o que mais pesou.`
          : t`${who} fez ${share} da cura.`,
      );
  }
  const p = s.posture;
  if (p) {
    const breaks = p.breaks;
    // A janela de Vulnerável (D114): quanto da vida do chefe saiu com a Postura quebrada.
    const w = p.window;
    const when = w ? clockText(w.s) : "";
    const cut = w ? shareText(w.cut) : "";
    if (w && breaks === 1) {
      const who = heroName(0);
      out.push(
        solo
          ? t`A Postura do chefe quebrou aos ${when} e ${who} tirou ${cut} da vida dele na janela.`
          : t`A Postura do chefe quebrou aos ${when} e o grupo tirou ${cut} da vida dele na janela.`,
      );
    } else
      out.push(
        breaks === 0
          ? t`A Postura do chefe encheu, mas não quebrou.`
          : breaks === 1
            ? t`A Postura do chefe quebrou 1 vez.`
            : t`A Postura do chefe quebrou ${breaks} vezes.`,
      );
    if (p.lead && !solo) {
      const who = heroName(p.lead.hero);
      const share = shareText(p.lead.share);
      out.push(t`${who} foi quem mais encheu a barra (${share}).`);
    }
    if (w && breaks > 1) {
      const who = heroName(0);
      out.push(
        solo
          ? t`Na melhor janela, aos ${when}, ${who} tirou ${cut} da vida dele.`
          : t`Na melhor janela, aos ${when}, o grupo tirou ${cut} da vida dele.`,
      );
    }
  }
  const pulses = state.cataclysm;
  if (pulses > 0)
    out.push(
      pulses === 1
        ? t`O Cataclismo pulsou 1 vez.`
        : t`O Cataclismo pulsou ${pulses} vezes.`,
    );
  return out;
}
