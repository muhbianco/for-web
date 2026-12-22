import { t } from "@lingui/core/macro";
import type {
  DungeonDef,
  DungeonLootOdds,
  LootSourceOdds,
  PartyReadiness,
  RpgLobbyView,
} from "@muchat/space-core/game/ot/balance";
import { LEGENDARIES, hasSeal } from "@muchat/space-core/game/ot/balance";

import {
  type SupplyView,
  type XpView,
  askedParty,
  membersWithoutRegion,
  recommendedGap,
  shortOfFullParty,
  shortOfGroup,
  shortOfSeal,
} from "./dungeonUi";
import {
  archetypeName,
  challengeAsk,
  challengeShortNote,
  groupAskFull,
  groupShortNote,
  riskText,
  slotName,
  supplyLeftText,
  supplyShortText,
  xpPartyText,
  xpPerLevel,
} from "./gameText";
import { pct, runRooms } from "./heroModel";
import { belowLevel, loopStopText, outcomeText } from "./partyUi";

/** O que a TV diz de uma DG e do grupo, em frases: os diálogos e a janela do jogo leem daqui. */

const span = (l: { min: number; max: number }) =>
  l.min === l.max ? String(l.max) : `${l.min}–${l.max}`;

/** "1 nível a cada 12 vitórias · num grupo de 3 do seu nível" (o que houver). */
export const xpPace = (v: XpView) =>
  [xpPerLevel(v), xpPartyText(v)].filter((x): x is string => !!x).join(" · ");

/** O XP que cai a cada nível (a DG ficou para trás), e não o corte que o selo segura. */
export const xpFalling = (v: XpView) =>
  v.tone === "cut" && v.holdsTo === null && v.rampTo === null;

/** O nível dos monstros e dos itens: "nível 36–40". */
export const itemLevels = (o: DungeonLootOdds) => span(o.itemLevels);

/** D127 e D123: o que o tipo pede, no lugar de "Recomendado" quando é o Chefe. */
export function levelAsk(d: DungeonDef): string {
  const { minLevel } = d;
  const gap = recommendedGap(d);
  return !hasSeal(d.kind)
    ? challengeAsk(d.party.max)
    : gap > 0
      ? t`A partir do nível ${minLevel}: a Caçada pede ${gap} níveis acima dela (qualquer nível entra)`
      : t`A partir do nível ${minLevel} (qualquer nível entra)`;
}

/** D130: a Masmorra é feita para o grupo, e a tela diz. */
export function partyAsk(d: DungeonDef): string {
  const { min, max } = d.party;
  return d.kind === "masmorra"
    ? groupAskFull(min, max, askedParty(d))
    : t`De ${min} a ${max} heróis`;
}

/** As salas da corrida, com quantos de cada monstro. */
export const roomTexts = (id: string, size: number): string[] =>
  runRooms(id, size).map((room) => {
    const count = new Map<LootSourceOdds["archetype"], number>();
    for (const e of room) {
      const a = e.archetype as LootSourceOdds["archetype"];
      count.set(a, (count.get(a) ?? 0) + 1);
    }
    return [...count]
      .map(([a, n]) => `${n > 1 ? `${n} × ` : ""}${archetypeName(a)}`)
      .join(" + ");
  });

/** O que cai, uma frase por coisa. */
export function dropTexts(o: DungeonLootOdds): string[] {
  const materials = o.materials.join(" e ");
  const levels = itemLevels(o);
  const slots = o.slots.map((s) => slotName(s)).join(", ");
  const names = o.legendaries
    .map((id) => LEGENDARIES.find((l) => l.id === id)?.name)
    .filter((x): x is string => !!x)
    .join(", ");
  const { perHero: ores, material: ore } = o.ore;
  const stone = pct(o.protectionStone);
  return [
    `${t`Equipamento de ${materials}, nível ${levels}, para a sua classe:`} ${slots}.`,
    ...(names && o.perHero.atLeastOne.lendario > 0
      ? [
          t`Lendário: qualquer item do jogo, com o perk numa habilidade da sua classe (o que não servir, dá para passar a outro jogador pela Mula ou pelo baú compartilhado). Às vezes vem um com nome: ${names}.`,
        ]
      : []),
    t`${ores} minérios de ${ore} (1 por sala vencida)`,
    ...(o.protectionStone > 0 ? [t`Pedra de Proteção: ${stone} no chefe`] : []),
  ];
}

/** Uma fonte de drop: quem é, de que nível e para quem vai o item. */
export function sourceTexts(
  s: LootSourceOdds,
  party: number,
): { name: string; level: string; who: string } {
  const lv = span(s.levels);
  const chance = pct(s.chance);
  const more = pct(s.chance - Math.floor(s.chance));
  return {
    name: `${s.count > 1 ? `${s.count} × ` : ""}${archetypeName(s.archetype)}`,
    level: t`nível ${lv}`,
    who: s.perPlayer
      ? t`1 item para cada um`
      : s.chance > 1
        ? t`1 item e ${more} de mais um, para alguém do grupo`
        : s.chance >= 1
          ? party > 1
            ? t`1 item para alguém do grupo`
            : t`1 item`
          : party > 1
            ? t`${chance} de item em cada, para alguém do grupo`
            : t`${chance} de item em cada`,
  };
}

export function sourcesNote(): string {
  return t`Conta de uma corrida vencida com o grupo todo vivo: quem cai antes de um abate não leva o item dele.`;
}

/** D98: o que falta quando um dos três papéis não está no grupo. */
export function rolesNote(): string {
  return t`Sem tanque o dano morre; sem suporte o tanque cai; sem dano chega o Cataclismo do chefe. Uns 10 a 20 níveis acima compensam um papel que falta.`;
}

export function askedLegend(): string {
  return t`✓ alguém tem na build ativa · • alguém tem no kit, fora da build ativa · ✗ ninguém do grupo tem`;
}

/** O que o grupo precisa saber antes de largar, na ordem em que pesa. `warn`: pede atenção. */
export function lobbyNotes(
  l: RpgLobbyView,
  d: DungeonDef | undefined,
  risk: PartyReadiness["risk"] | null | undefined,
  supply: SupplyView | null,
): { text: string; warn: boolean }[] {
  const out: { text: string; warn: boolean }[] = [];
  const add = (text: string | null, warn = true) => {
    if (text) out.push({ text, warn });
  };
  const n = l.members.length;
  const names = (list: readonly { name: string }[]) =>
    list.map((m) => m.name).join(", ");
  if (risk) add(riskText(risk));
  if (d) {
    const { minLevel } = d;
    const low = names(belowLevel(l.members, minLevel));
    if (low)
      add(
        d.kind === "regional"
          ? t`Abaixo do nível do Chefe (${minLevel}): ${low}. Entra, mas a DG vai pesar.`
          : t`Abaixo do nível recomendado (${minLevel}): ${low}. Entra, mas a DG vai pesar.`,
      );
    if (shortOfFullParty(d, n)) add(challengeShortNote(n, d.party.max));
    if (shortOfGroup(d, n))
      add(groupShortNote(n, askedParty(d), shortOfSeal(d, n)));
  }
  for (const x of supply?.short ?? []) add(supplyShortText(x));
  if (supply?.short.length)
    add(
      t`Quem fica sem poção no meio do chefe costuma derrubar o grupo. O Mercador vende.`,
      false,
    );
  if (supply?.left) add(supplyLeftText(supply.left), false);
  if (n > 1)
    add(
      t`O grupo divide a conta das poções: no fim da corrida, quem bebeu menos paga parte das de quem bebeu mais.`,
      false,
    );
  if (d) {
    const without = names(membersWithoutRegion(l.members, d));
    if (without)
      add(
        t`O Chefe de Região pede as Caçadas e Masmorras da região concluídas. Ainda sem: ${without}.`,
      );
    const { min } = d.party;
    if (n < min) add(t`Esta dungeon pede pelo menos ${min} heróis.`);
  }
  if (l.last) {
    const last = outcomeText(l.last);
    const { runs } = l;
    add(t`Última: ${last} · ${runs} corridas`, false);
  }
  add(loopStopText(l));
  if (l.loop)
    add(
      t`No loop, a próxima corrida começa sozinha quando a anterior acaba; para se o grupo cair.`,
      false,
    );
  return out;
}
