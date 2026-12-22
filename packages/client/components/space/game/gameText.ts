import { t } from "@lingui/core/macro";
import type {
  AmmoGrade,
  ArchetypeKey,
  AskingMechanic,
  BuildGoal,
  Capability,
  ClassId,
  Condition,
  DungeonDef,
  DungeonKind,
  Family,
  GearSlot,
  ItemBase,
  MechanicEvent,
  OffhandId,
  PartyReadiness,
  PotionSize,
  RarityId,
  SignatureCategory,
  Stat,
} from "@muchat/space-core/game/ot/balance";

import {
  balance as B,
  CLASSES,
  FAMILIES,
  KEEP_REFINE_FROM,
  KITS_V2,
} from "@muchat/space-core/game/ot/balance";

import type { AiPresetId } from "./aiPresets";
import type { JoinView, PartyRole, XpView } from "./dungeonUi";
import type { AmmoState, DerivedKey } from "./heroModel";

/**
 * Os textos das telas do Idle Hunt v5 (macro `t` de @lingui/core, extraído pelo `lingui extract`;
 * cada função lê o idioma na hora da chamada, então nunca no topo do módulo). Nomes de conteúdo
 * (skills, mecânicas, regiões, títulos, itens) vêm do núcleo, em português, como na engine antiga.
 */

export function roleName(role: "tanque" | "suporte" | "dps"): string {
  return role === "tanque"
    ? t`Tanque`
    : role === "suporte"
      ? t`Suporte`
      : t`Dano`;
}

/** O que cada classe faz, em uma linha (o jogador novo escolhe por isto). */
export function classBlurb(cls: ClassId): string {
  switch (cls) {
    case "guerreiro":
      return t`Segura os monstros com muita vida e cura um pouco a cada golpe.`;
    case "paladino":
      return t`Defende o grupo de golpes e de magia; bate com dano sagrado.`;
    case "padre":
      return t`Cura direta, escudos e ressurreição: mantém o grupo de pé.`;
    case "druida":
      return t`Cura ao longo do tempo, devolve mana e enfraquece os monstros.`;
    case "mago":
      return t`Magia em área e golpes de explosão; nunca erra.`;
    case "cacador":
      return t`Ataca de longe sem parar; gasta flechas e ajuda com utilidades.`;
    case "assassino":
      return t`Corpo a corpo de crítico alto e veneno; precisa de sorte.`;
    case "monge":
      return t`Tanque sem escudo: adia parte de cada golpe como dívida e a apaga com Chi; esquiva muito e precisa de cura.`;
    case "alquimista":
      return t`Suporte de frascos: arremessa a poção do próprio estoque nos aliados, corrói o chefe e cobra de uma vez os danos contínuos do grupo; gasta ouro, não mana.`;
  }
}

/** O que o traço da classe faz, com os números do conteúdo (a tela mostra depois do nome). */
export function traitText(cls: ClassId): string {
  const trait = CLASSES[cls].trait;
  const pct = (x: number | undefined) => Math.round((x ?? 0) * 100);
  switch (cls) {
    case "guerreiro": {
      const steal = pct(trait.lifesteal);
      return t`recupera como vida ${steal}% do dano que causa.`;
    }
    case "paladino": {
      const block = pct(trait.blockBonus);
      return t`com escudo, +${block}% de chance de bloqueio.`;
    }
    case "padre": {
      const heal = pct(trait.healBonus);
      return t`+${heal}% em toda cura de habilidade.`;
    }
    case "druida": {
      const hot = pct(trait.hotBonus);
      const stacks = trait.hotStacks ?? 1;
      return t`+${hot}% na cura contínua, que acumula ${stacks} vezes no mesmo alvo.`;
    }
    case "mago": {
      const veil = pct(trait.manaGuard);
      const floor = pct(trait.manaGuardFloor);
      return t`${veil}% de cada golpe sofrido sai da mana em vez da vida, enquanto a mana estiver acima de ${floor}%.`;
    }
    case "cacador": {
      const hit = pct(trait.hitBonusPct);
      return t`+${hit}% de precisão.`;
    }
    case "assassino": {
      const poison = pct(trait.poisonBonus);
      return t`+${poison}% de dano de veneno.`;
    }
    case "monge": {
      // Os números do traço estão na passiva inata da ficha (o kit), não na classe.
      const sets = (KITS_V2[cls]?.innate ?? []).flatMap((m) =>
        m.kind === "talento" ? [m.set] : [],
      );
      const stagger = sets.find((s) => s.stagger)?.stagger;
      const bigHit = sets.find((s) => s.staggerBig)?.staggerBig;
      const part = pct(stagger?.pct);
      const seconds = stagger?.seconds ?? 0;
      const big = pct((stagger?.pct ?? 0) + (bigHit?.extra ?? 0));
      const above = pct(bigHit?.above);
      return t`${part}% de cada golpe sofrido vira dívida, paga aos poucos em ${seconds} s (${big}% no golpe maior que ${above}% da vida máxima). A dívida segue de sala em sala e pode matar.`;
    }
    case "alquimista": {
      // Como no monge: os números do traço estão na passiva inata da ficha.
      const sets = (KITS_V2[cls]?.innate ?? []).flatMap((m) =>
        m.kind === "talento" ? [m.set] : [],
      );
      const value = pct(sets.find((s) => s.potionSelf)?.potionSelf);
      const haste = pct(sets.find((s) => s.potionHaste)?.potionHaste);
      return t`as poções que ele mesmo bebe valem +${value}% e recarregam ${haste}% mais rápido.`;
    }
  }
}

export function statName(s: Stat): string {
  return s;
}

export function statBlurb(s: Stat): string {
  switch (s) {
    case "FOR":
      return t`Força: ATQ corpo a corpo e das armas de força.`;
    case "AGI":
      return t`Agilidade: esquiva e velocidade de ataque.`;
    case "VIT":
      return t`Vitalidade: +1% de vida por ponto, defesa, mais cura na poção de vida, regeneração de vida em combate e ameaça (segura o monstro).`;
    case "INT":
      return t`Inteligência: +1% de mana, MATQ, defesa mágica e mais mana na poção de mana.`;
    case "DES":
      return t`Destreza: ATQ à distância, precisão, golpe mínimo e recarga.`;
    case "SOR":
      return t`Sorte: crítico, esquiva perfeita e um pouco de tudo.`;
  }
}

/**
 * O nome de uma fonte de dano que não é skill da classe: a identidade de arma que aparece sozinha no
 * registro, no medidor e no ícone de efeito (D79: o sangramento do Talho do machado).
 */
export function weaponSourceName(s: string): string | undefined {
  if (s === "talho") return t`Talho`;
  // A cura do afixo "Vida ao bloquear ou esquivar" (Fase 6).
  if (s === "equipamento") return t`Equipamento`;
  // O Dano Adiado do Monge: o que a dívida cobra por segundo.
  if (s === "divida") return t`Dívida (Dano Adiado)`;
  // A marca do Paladino (o que ela cura sai com este nome no medidor).
  if (s === "julgado") return t`Julgado`;
  // A marca do Caçador (o que os tiros dele cobram).
  if (s === "marcado") return t`Marcado`;
  // O estado do Mago: o inimigo lento, que as magias e os nós de gelo cobram.
  if (s === "gelado") return t`Gelado`;
  // O estado do Alquimista: o inimigo que o Frasco de Ácido corroeu.
  if (s === "corroido") return t`Corroído`;
  // A sequência do recurso do Mago: o elemento das magias seguidas (o efeito no herói).
  if (s === "fogo") return t`Sequência de fogo`;
  if (s === "gelo") return t`Sequência de gelo`;
  if (s === "arcano") return t`Sequência arcana`;
  // O que um nó de trilha faz sozinho na luta leva o nome do nó (Escudo de Todos, Corpo Fechado).
  return trackNodeOf(s)?.name;
}

let nodeNames: Map<string, { name: string; track: string }> | null = null;
/** O nó de trilha e a trilha dele, pelo id. */
export function trackNodeOf(
  id: string,
): { name: string; track: string } | undefined {
  if (!nodeNames) {
    nodeNames = new Map();
    for (const kit of Object.values(KITS_V2))
      for (const tr of kit?.tracks ?? [])
        for (const n of [
          ...tr.fundamentals,
          ...tr.notables,
          tr.special,
          tr.final,
        ])
          nodeNames.set(n.id, { name: n.name, track: tr.name });
  }
  return nodeNames.get(id);
}

export function derivedName(k: DerivedKey): string {
  switch (k) {
    case "hp":
      return t`Vida`;
    case "mp":
      return t`Mana`;
    case "atk":
      return t`ATQ (golpe)`;
    case "skillAtk":
      return t`ATQ (skill)`;
    case "matk":
      return t`MATQ`;
    case "def":
      return t`DEF`;
    case "mdef":
      return t`DEF mágica`;
    case "hit":
      return t`Precisão`;
    case "flee":
      return t`Fuga`;
    case "critRating":
      return t`Crítico (nota)`;
    case "attacksPerSecond":
      return t`Ataques/s`;
    case "cooldownCut":
      return t`Recarga −`;
    case "block":
      return t`Bloqueio`;
    case "potionMult":
      return t`Poção de vida`;
    case "manaPotionMult":
      return t`Poção de mana`;
  }
}

/** O objetivo da build (D112): o que o "escolher o melhor sozinho" procura no equipamento. */
export function goalName(g: BuildGoal): string {
  switch (g) {
    case "dano":
      return t`Dano`;
    case "aguentar":
      return t`Aguentar`;
    case "curar":
      return t`Curar`;
    case "quebrar":
      return t`Abrir a janela`;
  }
}

/** O que cada objetivo procura, em uma linha. */
export function goalText(g: BuildGoal): string {
  switch (g) {
    case "dano":
      return t`Procura o dano por segundo, com um pouco de defesa.`;
    case "aguentar":
      return t`Procura ficar de pé debaixo do chefe e segurar a ameaça.`;
    case "curar":
      return t`Procura a cura nos aliados e, depois, aguentar.`;
    case "quebrar":
      return t`Procura quebrar a Postura do chefe, com o dano logo atrás.`;
  }
}

export function slotName(s: GearSlot): string {
  switch (s) {
    case "arma":
      return t`Arma`;
    case "secundaria":
      return t`Mão secundária`;
    case "elmo":
      return t`Elmo`;
    case "armadura":
      return t`Armadura`;
    case "calcas":
      return t`Calças`;
    case "botas":
      return t`Botas`;
    case "colar":
      return t`Colar`;
    case "anel":
      return t`Anel`;
  }
}

export function rarityName(r: RarityId): string {
  switch (r) {
    case "comum":
      return t`Comum`;
    case "incomum":
      return t`Incomum`;
    case "raro":
      return t`Raro`;
    case "epico":
      return t`Épico`;
    case "lendario":
      return t`Lendário`;
  }
}

export function sizeName(s: PotionSize): string {
  return s === "pequena" ? t`Pequena` : s === "media" ? t`Média` : t`Grande`;
}

export function ammoName(g: AmmoGrade): string {
  return g === "comum" ? t`Comum` : g === "afiada" ? t`Afiada` : t`Rúnica`;
}

/** O aviso de munição da ficha, do Mercador e da largada (D75); null quando não há o que avisar. */
export function ammoWarnText(a: AmmoState): string | null {
  if (!a.ranged || a.level === "ok") return null;
  const loss = Math.round(a.improvisedLoss * 100);
  return a.level === "sem"
    ? t`Sem munição: o tiro sai improvisado, com ${loss}% a menos de ATQ. Compre no Mercador.`
    : t`Munição baixa: ${a.total} para uma corrida que pode gastar ${a.need}. Acabando, o tiro sai improvisado (${loss}% a menos de ATQ).`;
}

export function weightName(w: string): string {
  return w === "leve" ? t`leve` : w === "media" ? t`média` : t`pesada`;
}

const pctText = (v: number) =>
  (Math.round(v * 1000) / 10).toLocaleString("pt-BR", {
    maximumFractionDigits: 1,
  });

/**
 * A penalidade da armadura um peso acima do da classe, por peça, com os números do config
 * (27/11/2026: tem de ficar evidente na dica do item e no Arsenal, não só no Arsenal).
 */
export function overweightText(): string {
  const i = B.cfg.items;
  return t`−${pctText(i.overweightHaste)}% de velocidade de ataque, −${pctText(i.overweightCooldown)}% de recarga e −${pctText(i.overweightMatk)}% de MATQ (magia e cura) por peça`;
}

/** O nome da mão secundária (um lugar só: o punhal entrou em 27/11/2026). */
export function offhandName(o: OffhandId): string {
  switch (o) {
    case "escudo":
      return t`Escudo`;
    case "focus":
      return t`Focus`;
    case "aljava":
      return t`Aljava`;
    case "punhal":
      return t`Punhal`;
  }
}

/** Uma peça que o Mercador vende: a família da arma, a mão secundária ou o lugar com o peso. */
export function baseName(b: ItemBase): string {
  if (b.slot === "arma") return FAMILIES[b.family].name;
  if (b.slot === "secundaria") return offhandName(b.offhand);
  return "weight" in b
    ? `${slotName(b.slot)} (${weightName(b.weight)})`
    : slotName(b.slot);
}

/** "Caçada 40", "Masmorra 40"; o Chefe de Região pelo nome dele (o catálogo da TV). */
export function dungeonTitle(d: DungeonDef): string {
  const level = d.level;
  switch (d.kind) {
    case "cacada":
      return t`Caçada ${level}`;
    case "masmorra":
      return t`Masmorra ${level}`;
    case "regional":
      return d.name;
  }
}

export function kindName(k: DungeonKind): string {
  return k === "cacada"
    ? t`Caçada`
    : k === "masmorra"
      ? t`Masmorra`
      : t`Chefe de Região`;
}

/**
 * O tipo de DG numa frase, com os números do núcleo (o tamanho do grupo e o item do chefe):
 * `party` de `kindParty` e `boss` de `bossLoot` (dungeonUi.ts).
 */
export function kindBlurb(
  k: DungeonKind,
  party: { min: number; max: number; asked: number },
  boss: { perPlayer: boolean; floor: RarityId },
): string {
  const { min, max, asked } = party;
  const rarity = rarityName(boss.floor);
  const item = boss.perPlayer
    ? t`1 item ${rarity} ou melhor para cada um`
    : t`1 item ${rarity} ou melhor para alguém do grupo`;
  switch (k) {
    case "cacada":
      return t`De ${min} a ${max} heróis. Três salas de monstros e um chefe menor: dá para ir sozinho. O chefe dá ${item}.`;
    case "masmorra":
      return t`De ${min} a ${max} heróis, feita para ${asked} ou mais: o chefe tem mecânicas e pede tanque, cura e dano. Sozinho ou em dupla, só bem acima do nível dela. O chefe dá ${item}.`;
    case "regional":
      return t`De ${min} a ${max} heróis. O chefe da região, em 3 fases: é o desafio dela e pede o grupo cheio. Abre quando as Caçadas e Masmorras da região estão concluídas. O chefe dá ${item}.`;
  }
}

/**
 * D127: o Chefe de Região não leva o selo "Recomendada" (nenhum nível garante a vitória nele); a tela
 * diz o que ele pede. As frases dele (estas duas, a da legenda acima e as do cartão e da linha do
 * catálogo, em DungeonPicker.tsx) contam a mesma medida (monsters.test.ts, "D127"): no nível dele vence
 * o grupo de cinco com tanque e cura; com menos gente, só no limite do equipamento ou vários níveis
 * acima. Se o aperto do Chefe mudar, mudam juntas.
 */
/** No detalhe, no lugar do "Recomendado: a partir do nível N". */
export function challengeAsk(max: number): string {
  return t`É o desafio da região, não o farm. No nível dele, pede o grupo cheio: ${max} heróis, com tanque e cura. Com menos gente, só com o melhor equipamento do nível ou vários níveis acima dele (qualquer nível entra).`;
}

/** No saguão, quando o grupo diante do Chefe tem menos gente que o máximo. */
export function challengeShortNote(members: number, max: number): string {
  return t`O Chefe de Região pede o grupo cheio: ${max} heróis, e o grupo tem ${members}. Com menos gente, só com o melhor equipamento do nível ou vários níveis acima dele.`;
}

/**
 * D130: a Masmorra é feita para o grupo (`askedParty` e `shortOfGroup`, dungeonUi.ts). As frases
 * dela (estas quatro e a da legenda acima) contam a mesma medida: no nível dela vence o trio com
 * tanque, cura e dano; sozinho ninguém vence dentro da janela do selo, e a dupla de tanque com cura
 * só de 10 a 28 níveis acima. Se o aperto da Masmorra mudar, mudam juntas.
 */
/** No cartão e na linha do catálogo. */
export function groupAsk(asked: number): string {
  return t`Pede ${asked} ou mais: tanque, cura e dano`;
}

/** No detalhe, na linha "Grupo". */
export function groupAskFull(min: number, max: number, asked: number): string {
  return t`De ${min} a ${max} heróis. Feita para ${asked} ou mais, com tanque, cura e dano: sozinho ou em dupla, só bem acima do nível dela.`;
}

/**
 * No detalhe, quando o tamanho escolhido é menor que o que ela pede. `noSeal` (D131,
 * `shortOfSeal`): com esse tamanho a Masmorra também não segura o XP da recomendada.
 */
export function groupShortXp(asked: number, noSeal: boolean): string {
  return noSeal
    ? t`Com menos de ${asked} heróis, só se vence a Masmorra bem acima do nível dela, e ela não segura o XP: ele cai com a distância de nível.`
    : t`Com menos de ${asked} heróis, só se vence a Masmorra bem acima do nível dela.`;
}

/** No saguão, quando o grupo diante da Masmorra tem menos gente do que ela pede. */
export function groupShortNote(
  members: number,
  asked: number,
  noSeal: boolean,
): string {
  return noSeal
    ? t`A Masmorra pede ${asked} ou mais, com tanque, cura e dano, e o grupo tem ${members}. Com menos gente, só bem acima do nível dela, e ela não segura o XP: ele cai com a distância de nível.`
    : t`A Masmorra pede ${asked} ou mais, com tanque, cura e dano, e o grupo tem ${members}. Com menos gente, só bem acima do nível dela.`;
}

/**
 * D130: o que fica da corrida perdida (`rewards.defeatShare` do núcleo). Com a parte em 1, a frase de
 * antes da D130.
 */
export function defeatKeepText(): string {
  const share = B.cfg.rewards.defeatShare;
  if (share >= 1)
    return t`Ninguém perde XP ao cair: leva o que rendeu até cair, sem o bônus de fim.`;
  if (share === 0.5)
    return t`Ninguém perde o XP que já tinha. Desta corrida fica metade do XP e do ouro dos abates, e os itens que caíram.`;
  const pct = Math.round(share * 100);
  return t`Ninguém perde o XP que já tinha. Desta corrida ficam ${pct}% do XP e do ouro dos abates, e os itens que caíram.`;
}

/** No detalhe da DG, junto do XP da vitória; `null` quando a derrota paga tudo. */
export function defeatKeepShort(): string | null {
  const share = B.cfg.rewards.defeatShare;
  if (share >= 1) return null;
  if (share === 0.5)
    return t`Na derrota fica metade do XP e do ouro dos abates.`;
  const pct = Math.round(share * 100);
  return t`Na derrota ficam ${pct}% do XP e do ouro dos abates.`;
}

/**
 * D129: quanto XP cada DG paga ao herói no nível dele, por vitória (`xpView`, a conta do servidor).
 * As frases contam a regra do núcleo: a diferença de nível (`xpLevelDiffMult`, com os números de
 * `xpRule`), o selo que segura o XP da recomendada (D125 e D126) e a ponte da Caçada 40 (D128). Se
 * a regra mudar, mudam juntas.
 */
const xpFmt = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });

/** "9.508 XP por vitória". */
export function xpPerWin(v: XpView): string {
  const xp = xpFmt.format(v.xp);
  return t`${xp} XP por vitória`;
}

/** Quantas vitórias enchem o nível de agora; `null` no nível máximo. */
export function xpPerLevel(v: XpView): string | null {
  if (v.runs === null) return null;
  const runs = xpFmt.format(v.runs);
  return v.runs === 1
    ? t`sobe de nível a cada vitória`
    : t`1 nível a cada ${runs} vitórias`;
}

/** Com quem a conta foi feita, quando não é sozinho. */
export function xpPartyText(v: XpView): string | null {
  if (v.party <= 1) return null;
  return v.real ? t`com o seu grupo` : t`num grupo de ${v.party} do seu nível`;
}

/** A etiqueta: quanto do XP cheio da DG o herói leva. */
export function xpTag(v: XpView): string {
  const extra = v.paid - 100;
  return v.tone === "bonus"
    ? t`+${extra}% de XP`
    : v.tone === "cut"
      ? t`${v.paid}% do XP cheio`
      : t`XP cheio`;
}

/** Por que a DG paga o que paga (no detalhe). `lv`: o nível que vale, o do herói ou a média do grupo. */
export function xpWhy(
  v: XpView,
  rule: {
    free: number;
    step: number;
    floor: number;
    bonusStep: number;
    bonusMax: number;
  },
): string {
  const lv = v.counts ?? v.level;
  const { paid } = v;
  const { free, step, floor, bonusStep, bonusMax } = rule;
  const to = v.holdsTo ?? v.rampTo ?? 0;
  if (v.tone === "bonus")
    return t`Os monstros estão acima do nível ${lv}: cada nível de diferença soma ${bonusStep}% de XP, até ${bonusMax}%.`;
  if (v.tone === "full") {
    if (v.holdsTo !== null)
      return t`Paga o XP cheio, e segue assim enquanto ela for a recomendada (até o nível ${to}).`;
    if (v.rampTo !== null)
      return t`Paga o XP cheio no nível ${lv}. Nesta Caçada ele desce um pouco a cada nível, até o ${to}.`;
    return t`Paga o XP cheio: os monstros estão perto do nível ${lv}.`;
  }
  if (v.holdsTo !== null)
    return t`Os monstros estão abaixo do nível ${lv}, então ela paga ${paid}% do XP cheio. Não cai mais enquanto ela for a recomendada (até o nível ${to}).`;
  if (v.rampTo !== null)
    return t`Os monstros estão abaixo do nível ${lv}, então ela paga ${paid}% do XP cheio. Nesta Caçada ele desce um pouco a cada nível, até o ${to}.`;
  return t`Os monstros estão abaixo do nível ${lv}, então ela paga ${paid}% do XP cheio: cada nível além de ${free} acima do monstro tira ${step}%, até o mínimo de ${floor}%.`;
}

/** No grupo, quando o nível que vale para o XP não é o do herói (P66). */
export function xpGroupNote(v: XpView): string | null {
  if (v.counts === null) return null;
  return t`No seu grupo vale a média dos níveis (${v.counts}), não o seu (${v.level}).`;
}

/**
 * D132: o cartão de um grupo aberto, para quem pensa em entrar (`joinView`, dungeonUi.ts), e a linha
 * do saguão com o XP do grupo que a DG pede (`askedGroupXp`). Contam as medidas das frases da
 * Masmorra (D130 e D131) e do Chefe (D127): se o grupo pedido mudar, mudam juntas.
 */
/** O que a minha entrada faz ao tamanho do grupo; `null` quando não há o que dizer. */
export function joinGroupText(
  kind: DungeonKind,
  v: Pick<JoinView, "group" | "size" | "asked">,
): string | null {
  const { size, asked } = v;
  if (v.group === "ok") return null;
  if (kind === "regional")
    return v.group === "reaches"
      ? t`Com você o grupo fecha os ${asked} que o Chefe de Região pede.`
      : t`Com você o grupo fica com ${size}, e o Chefe de Região pede os ${asked}.`;
  return v.group === "reaches"
    ? t`Com você o grupo chega aos ${asked} que a Masmorra pede.`
    : t`Com você o grupo fica com ${size}, e a Masmorra pede ${asked} ou mais.`;
}

/** O papel que eu trago e faltava no grupo. */
export function joinFillsText(role: PartyRole): string {
  const name = roleName(role);
  return t`Você entra como ${name}, papel que faltava no grupo.`;
}

/** Os papéis que faltam mesmo comigo; `null` quando não falta nenhum. */
export function joinMissingText(missing: readonly PartyRole[]): string | null {
  const [first, second] = missing.map(roleName);
  if (!first) return null;
  return second
    ? t`Mesmo com você, o grupo fica sem ${first} e sem ${second}.`
    : t`Mesmo com você, o grupo fica sem ${first}.`;
}

/** No saguão, antes do XP do grupo que a DG pede. */
export function askedGroupLabel(kind: DungeonKind, asked: number): string {
  return kind === "regional"
    ? t`Com os ${asked} que ele pede:`
    : t`Com os ${asked} que ela pede:`;
}

/** Depois do XP que a DG segura enquanto é a recomendada (D125 e D126). */
export function xpHoldsText(to: number): string {
  return t`segue assim até o nível ${to}`;
}

export function archetypeName(a: ArchetypeKey): string {
  switch (a) {
    case "lacaio":
      return t`Lacaio`;
    case "elite":
      return t`Elite`;
    case "chefeMenor":
      return t`Chefe`;
    case "chefe":
      return t`Chefe da masmorra`;
    case "regional":
      return t`Chefe de Região`;
  }
}

export function familyName(f: Family | undefined): string {
  switch (f) {
    case "fera":
      return t`fera`;
    case "humanoide":
      return t`humanoide`;
    case "morto-vivo":
      return t`morto-vivo`;
    case "sombrio":
      return t`sombrio`;
    case "elemental":
      return t`elemental`;
    case "dragao":
      return t`dragão`;
    case "aberracao":
      return t`aberração`;
    default:
      return "";
  }
}

export function mechanicName(m: MechanicEvent): string {
  switch (m) {
    case "golpe-pesado":
      return t`Golpe Pesado`;
    case "pulso":
      return t`Pulso Sombrio`;
    case "talho":
      return t`Talho`;
    case "maldicao":
      return t`Maldição`;
    case "sangramento":
      return t`Sangramento`;
    case "veneno":
      return t`Veneno`;
    case "invocacao":
      return t`Invocação`;
    case "dreno":
      return t`Drenar Mana`;
    case "investida":
      return t`Investida`;
    case "fase":
      return t`Fase nova`;
    case "quebra":
      return t`Postura quebrada`;
    case "marca":
      return t`Marca de Execução`;
    case "conjuracao":
      return t`Conjuração`;
    case "peste":
      return t`Peste`;
  }
}

/** A capacidade que uma mecânica de chefe pede (GDD §4), como a TV a mostra. */
export function capabilityName(c: Capability): string {
  switch (c) {
    case "aguentar":
      return t`Aguentar`;
    case "proteger":
      return t`Proteger o grupo`;
    case "interceptar":
      return t`Interceptar`;
    case "sustentar":
      return t`Sustentar`;
    case "resgatar":
      return t`Resgatar`;
    case "purificar":
      return t`Purificar`;
    case "controlar":
      return t`Controlar a sala`;
    case "quebrar":
      return t`Quebrar a Postura`;
    case "recursos":
      return t`Recursos`;
  }
}

/** O que a capacidade resolve, em uma linha (a dica na TV). */
export function capabilityHint(c: Capability): string {
  switch (c) {
    case "aguentar":
      return t`Segurar o Golpe Pesado: a defesa do tanque na hora, ou um escudo em quem o chefe mira.`;
    case "proteger":
      return t`Escudo ou redução de dano para o grupo inteiro.`;
    case "interceptar":
      return t`Tirar de um aliado o golpe mirado nele.`;
    case "sustentar":
      return t`Cura contínua ou de grupo.`;
    case "resgatar":
      return t`Cura forte num aliado, reviver ou impedir a queda.`;
    case "purificar":
      return t`Tirar o dano por segundo que o chefe põe.`;
    case "controlar":
      return t`Dano em área, lentidão ou atordoamento nos lacaios e invocados.`;
    case "quebrar":
      return t`Skill de impacto alto (ou martelo) para encher a barra de Postura.`;
    case "recursos":
      return t`Mana para o grupo.`;
  }
}

/** A categoria de assinatura de grupo (GDD §5). */
export function signatureName(c: SignatureCategory): string {
  switch (c) {
    case "exposicao":
      return t`Exposição`;
    case "impeto":
      return t`Ímpeto`;
    case "guarda":
      return t`Guarda`;
  }
}

/** O que a categoria faz, em uma linha. */
export function signatureHint(c: SignatureCategory): string {
  switch (c) {
    case "exposicao":
      return t`O alvo sofre mais dano de todos.`;
    case "impeto":
      return t`O grupo causa mais dano.`;
    case "guarda":
      return t`O grupo sofre menos dano.`;
  }
}

/** A mecânica que pede a capacidade: as da luta e a Carapaça, que é um estado do chefe. */
export function askingMechanicName(m: AskingMechanic): string {
  return m === "carapaca" ? t`Carapaça` : mechanicName(m);
}

/** A frase de risco da TV: a mecânica que ficou sem saída, ou sem a saída principal. */
export function riskText(r: NonNullable<PartyReadiness["risk"]>): string {
  const mechanic = askingMechanicName(r.mechanic);
  const missing = capabilityName(r.missing);
  if (r.fallback === undefined)
    return t`Sem resposta para ${mechanic}: ninguém do grupo tem "${missing}" na build ativa.`;
  const fallback = capabilityName(r.fallback);
  return t`Sem "${missing}" no grupo: ${mechanic} vai depender de "${fallback}".`;
}

/** D140: quem pode ficar sem poção na próxima corrida (o que leva e a faixa que ela costuma pedir). */
export function supplyShortText(x: {
  name: string;
  kind: "hp" | "mp";
  has: number;
  from: number;
  to: number | null;
}): string {
  const { name, has, from, to } = x;
  // Sem teto: o grupo cai na previsão, e a conta é só o que o herói bebe até lá.
  if (to === null)
    return x.kind === "mp"
      ? t`Poções de mana de ${name}: leva ${has}, e esta corrida pede pelo menos ${from}.`
      : t`Poções de vida de ${name}: leva ${has}, e esta corrida pede pelo menos ${from}.`;
  return x.kind === "mp"
    ? t`Poções de mana de ${name}: leva ${has}, e esta corrida costuma pedir de ${from} a ${to}.`
    : t`Poções de vida de ${name}: leva ${has}, e esta corrida costuma pedir de ${from} a ${to}.`;
}

/** D140: para quantas corridas as poções do grupo dão e de quem acabam primeiro. */
export function supplyLeftText(x: {
  runs: number;
  name: string;
  kind: "hp" | "mp";
}): string {
  const { runs, name } = x;
  if (runs <= 1)
    return x.kind === "mp"
      ? t`As poções do grupo dão para mais uma corrida: as de mana de ${name} acabam primeiro.`
      : t`As poções do grupo dão para mais uma corrida: as de vida de ${name} acabam primeiro.`;
  return x.kind === "mp"
    ? t`As poções do grupo dão para cerca de ${runs} corridas: as de mana de ${name} acabam primeiro.`
    : t`As poções do grupo dão para cerca de ${runs} corridas: as de vida de ${name} acabam primeiro.`;
}

/** D142: no fim da corrida, o que o rateio das poções pôs ou tirou do ouro do herói. */
export function potionShareText(share: number): string {
  const n = xpFmt.format(Math.abs(share));
  return share > 0
    ? t`Rateio das poções: recebeu ${n} de ouro do grupo (já somado acima).`
    : t`Rateio das poções: pagou ${n} de ouro ao grupo (já descontado acima).`;
}

/** D141: no Mercador, o que a corrida do grupo pede da poção que está no cinto. */
export function supplyShopText(
  dungeon: string,
  x: { from: number; to: number | null },
): string {
  const { from, to } = x;
  return to === null
    ? t`Seu grupo em ${dungeon}: a corrida pede pelo menos ${from} destas.`
    : t`Seu grupo em ${dungeon}: a corrida costuma pedir de ${from} a ${to} destas.`;
}

/** O que a mecânica faz, em uma linha (o aviso na tela da corrida). */
export function mechanicHint(m: MechanicEvent): string {
  switch (m) {
    case "golpe-pesado":
      return t`Golpe certeiro e pesado no alvo do chefe.`;
    case "pulso":
      return t`Dano mágico em todo o grupo.`;
    case "talho":
      return t`Dano físico em todo o grupo: defesa, esquiva e bloqueio contam.`;
    case "maldicao":
      return t`Dano mágico a cada segundo em alguém, até ser purificado.`;
    case "sangramento":
      return t`Dois heróis sangram a cada segundo (dano físico) até serem purificados.`;
    case "veneno":
      return t`O grupo todo envenenado (dano físico a cada segundo) até ser purificado.`;
    case "invocacao":
      return t`O chefe chamou lacaios: eles vão atrás de quem não é tanque.`;
    case "dreno":
      return t`Quem usa magia perde mana por alguns segundos.`;
    case "investida":
      return t`Golpe forte em alguém que não é o tanque.`;
    case "fase":
      return t`O chefe ficou mais forte e mais rápido.`;
    case "quebra": {
      const seconds = B.cfg.posture.vulnerableSeconds;
      const more = Math.round(B.cfg.posture.vulnerableBonus * 100);
      return t`O chefe fica Vulnerável por ${seconds} s: não age, sofre ${more}% a mais e perde o golpe que preparava.`;
    }
    case "marca":
      return t`Um golpe enorme em quem foi marcado. Escudo, cura, alguém na frente dele, ou a Postura quebrada antes.`;
    case "conjuracao":
      return t`Se o chefe terminar, dano pesado em todo o grupo. Quebrar a Postura interrompe.`;
    case "peste":
      return t`Dano a cada segundo que junta camadas e, sem purificar, pula para outro herói.`;
  }
}

// ------------------------------------------------------------ IA das skills (§5)

export type ConditionKind = Condition["kind"];

export const CONDITION_KINDS: ConditionKind[] = [
  "sempre",
  "soEmChefe",
  "inimigos",
  "precisaCura",
  "aliadoAbaixo",
  "aliadosAbaixo",
  "aliadoComMpAbaixo",
  "meuHpAbaixo",
  "aliadoAmaldicoado",
  "aliadoCaido",
  "chefePreparando",
  "aliadoAlvoAnunciado",
  "chefeVulneravel",
  "invocados",
  "perdiAggro",
  "sendoAlvo",
];

/** `res` é o nome do recurso da classe (Fúria, Fé), quando a tela sabe de quem é a skill. */
export function conditionText(c: Condition, res?: string): string {
  switch (c.kind) {
    case "sempre":
      return t`Sempre`;
    case "soEmChefe":
      return t`Só no chefe`;
    case "inimigos":
      return t`${c.min}+ inimigos`;
    case "aliadoAbaixo":
      return t`Aliado abaixo de ${Math.round(c.pct * 100)}%`;
    case "aliadosAbaixo":
      return t`${c.min}+ aliados abaixo de ${Math.round(c.pct * 100)}%`;
    case "aliadoComMpAbaixo":
      return t`Aliado com mana abaixo de ${Math.round(c.pct * 100)}%`;
    case "precisaCura":
      return c.anyone
        ? t`Quando a cura rende, sem a vez do tanque`
        : t`Quando a cura rende`;
    case "aliadoAmaldicoado":
      return t`Aliado amaldiçoado`;
    case "aliadoCaido":
      return t`Aliado caído`;
    case "meuHpAbaixo":
      return t`Minha vida abaixo de ${Math.round(c.pct * 100)}%`;
    case "chefePreparando":
      return c.charge
        ? t`Chefe preparando golpe ou Investida`
        : t`Chefe preparando golpe`;
    case "colher":
      return c.min <= 1
        ? t`Com um efeito para colher`
        : t`Com ${c.min}+ efeitos para colher`;
    case "perdiAggro":
      return t`Perdi o monstro`;
    case "sendoAlvo":
      return t`Quando sou o alvo`;
    case "recurso":
      return res
        ? t`Com ${c.min} ou mais de ${res}`
        : t`Com ${c.min} ou mais do recurso da classe`;
    case "alvoAbaixo":
      return t`Alvo abaixo de ${Math.round(c.pct * 100)}% da vida`;
    case "chefeVulneravel":
      return c.strict
        ? t`Só com o chefe Vulnerável (Postura quebrada)`
        : t`Chefe Vulnerável (Postura quebrada)`;
    case "divida": {
      const debt = Math.round(c.pct * 100);
      if (c.full === undefined) return t`Dívida acima de ${debt}% da vida`;
      const small = Math.round(c.full * 100);
      const r = res ?? t`recurso da classe`;
      return t`Dívida acima de ${debt}% da vida, ou ${r} cheio e dívida acima de ${small}%`;
    }
    case "aliadoAlvoAnunciado":
      return t`Aliado na mira do golpe anunciado`;
    case "alvoComDots":
      return c.min <= 1
        ? t`Alvo com dano contínuo ainda pela metade`
        : t`Alvo com ${c.min}+ danos contínuos ainda pela metade`;
    case "invocados": {
      const min = c.min ?? 1;
      return min <= 1
        ? t`Com lacaios do chefe de pé`
        : t`${min}+ lacaios do chefe de pé`;
    }
  }
}

/** A condição nova com os números padrão (o editor ajusta depois). */
export function defaultCondition(kind: ConditionKind): Condition {
  switch (kind) {
    case "inimigos":
      return { kind, min: 3 };
    case "aliadoAbaixo":
    case "aliadoComMpAbaixo":
      return { kind, pct: 0.5 };
    case "aliadosAbaixo":
      return { kind, pct: 0.6, min: 2 };
    case "meuHpAbaixo":
      return { kind, pct: 0.4 };
    case "recurso":
      return { kind, min: 50 };
    case "invocados":
      return { kind, min: 1 };
    case "divida":
      return { kind, pct: 0.3 };
    case "alvoComDots":
      return { kind, min: 1 };
    default:
      return { kind } as Condition;
  }
}

/**
 * As regras de IA prontas (D94): o nome que vai no botão e, em `hint`, o que a regra faz. `res` é
 * o nome do recurso da classe, para a regra que espera ele encher.
 */
export function aiPresetText(
  id: AiPresetId,
  res?: string,
): { name: string; hint: string } {
  switch (id) {
    case "padrao":
      return {
        name: t`Padrão da build`,
        hint: t`A regra que a build dá à skill.`,
      };
    case "sempre":
      return {
        name: t`Sempre`,
        hint: t`Usa assim que a recarga volta.`,
      };
    case "chefe":
      return {
        name: t`Só no chefe`,
        hint: t`Guarda para a sala do chefe.`,
      };
    case "sala-cheia":
      return {
        name: t`Sala cheia`,
        hint: t`Só com 3 ou mais inimigos de pé.`,
      };
    case "recurso-cheio":
      return {
        name: res ? t`${res} no máximo` : t`Recurso no máximo`,
        hint: t`Espera o recurso da classe encher antes de gastar.`,
      };
    case "cura-rende":
      return {
        name: t`Quando a cura rende`,
        hint: t`Cura quem perdeu vida bastante para a cura não sobrar.`,
      };
    case "cura-tanque-primeiro":
      return {
        name: t`Tanque primeiro`,
        hint: t`Cura quando rende; o tanque vem primeiro quando precisa.`,
      };
    case "cura-quem-precisa":
      return {
        name: t`Quem mais precisa`,
        hint: t`Cura quando rende, em quem aproveita mais, sem a vez do tanque.`,
      };
    case "alguem-em-perigo":
      return {
        name: t`Alguém em perigo`,
        hint: t`Só com um aliado abaixo de 40% da vida.`,
      };
    case "grupo-ferido":
      return {
        name: t`Grupo ferido`,
        hint: t`Só com 2 ou mais aliados abaixo de 60% da vida.`,
      };
    case "em-perigo":
      return {
        name: t`Em perigo`,
        hint: t`Só com a minha vida abaixo de 50%.`,
      };
    case "golpe-anunciado":
      return {
        name: t`Golpe anunciado`,
        hint: t`Guarda para quando o chefe prepara o golpe.`,
      };
    case "sou-o-alvo":
      return {
        name: t`Sou o alvo`,
        hint: t`Só quando um monstro está batendo em mim.`,
      };
    case "perdi-o-monstro":
      return {
        name: t`Perdi o monstro`,
        hint: t`Só quando um monstro está batendo em quem não é tanque.`,
      };
    case "amaldicoado":
      return {
        name: t`Aliado amaldiçoado`,
        hint: t`Só com um aliado sob maldição.`,
      };
    case "aliado-caido":
      return {
        name: t`Aliado caído`,
        hint: t`Só com um aliado caído.`,
      };
    case "sem-mana":
      return {
        name: t`Aliado sem mana`,
        hint: t`Só com um aliado abaixo de 50% da mana.`,
      };
    case "na-quebra":
      return {
        name: t`Guardar para a quebra`,
        hint: t`No chefe, só com a Postura quebrada (ele Vulnerável). Onde não há barra de Postura, usa sempre.`,
      };
    case "aliado-na-mira":
      return {
        name: t`Aliado na mira`,
        hint: t`Só quando o golpe que o chefe anuncia vai cair num aliado.`,
      };
    case "lacaios":
      return {
        name: t`Lacaios do chefe`,
        hint: t`Guarda para quando o chefe chama lacaios.`,
      };
  }
}

// ------------------------------------------------------------ erros

/** Os motivos das recusas (do núcleo e do servidor), numa frase que diz o que fazer. */
export function errorText(code?: string, reason?: string): string {
  const r = reason ?? code ?? "";
  switch (r) {
    case "sem-ouro":
      return t`Ouro insuficiente.`;
    case "mochila-cheia":
      return t`O herói já guarda itens demais. Venda ou desmonte algo da mochila.`;
    case "sem-minerio":
      return t`Faltam minérios da região do item.`;
    case "sem-pedra":
      return t`Você não tem Pedra de Proteção.`;
    case "sem-essencia":
      return t`Falta Essência (sai de desmontar lendário).`;
    case "nao-lendario":
      return t`Só item Lendário tem perk.`;
    case "perk-invalido":
      return t`Esse perk não existe neste item.`;
    case "perks-cheios":
      return t`Este lendário já tem 2 perks.`;
    case "nao-refinavel":
      return t`Este item não pode ser refinado.`;
    case "sem-afixo":
      return t`Esta peça não tem afixos.`;
    case "travas-invalidas":
      return t`Deixe pelo menos um afixo solto para o sorteio.`;
    case "no-maximo":
      return t`O item já está no +${B.cfg.refine.max}.`;
    case "confirmacao":
    case "confirmacao-dupla":
      return t`Este item é +${KEEP_REFINE_FROM} ou mais: confirme de novo.`;
    case "classe-nao-usa":
      return t`Sua classe não usa este item.`;
    case "peso-acima-da-classe":
      return t`Armadura pesada demais para a sua classe.`;
    case "nivel-baixo":
      return t`Seu nível ainda não é o pedido pelo item.`;
    case "duas-maos-com-escudo":
      return t`Arma de duas mãos não combina com escudo.`;
    case "focus-sem-arma-magica-de-uma-mao":
      return t`O focus só vai com arma mágica de uma mão.`;
    case "aljava-sem-arma-de-distancia":
      return t`A aljava só vai com arco ou besta.`;
    case "punhal-sem-arma-de-uma-mao":
      return t`O punhal só vai com arma corpo a corpo de uma mão (adaga ou espada).`;
    case "sem-pontos":
      return t`Sem pontos livres.`;
    case "pedido-vazio":
      return t`Marque algum ponto antes de confirmar.`;
    case "potencia-no-teto":
      return t`A Potência chegou ao teto do seu tier. Evolua no Mestre.`;
    case "eficiencia-no-teto":
    case "mecanica-no-teto":
      return t`Já está no máximo.`;
    case "mecanica-bloqueada":
      return t`Esta mecânica libera num tier acima.`;
    case "marco-nao-alcancado":
      return t`Você ainda não chegou ao marco da próxima evolução.`;
    case "pontos-nao-gastos":
      return t`Gaste os pontos de habilidade que ainda cabem na árvore antes de evoluir.`;
    case "tier-maximo":
      return t`Você já está no último tier.`;
    case "vaga-fechada":
      return t`Esta classe ainda não abriu a terceira vaga de build. O Mestre abre por ouro.`;
    case "vagas-no-teto":
      return t`Esta classe já tem as três vagas de build.`;
    case "ja-treinando":
    case "training":
      return t`Você já está treinando no Dojô.`;
    case "treinando":
      return t`Pare o treino no Dojô antes de trocar de classe.`;
    case "classe-desconhecida":
      return t`Essa classe não existe.`;
    case "mesma-classe":
      return t`Você já é dessa classe.`;
    case "lista-invalida":
      return t`Seleção inválida: marque os itens de novo.`;
    case "in_run":
      return t`Seu herói está numa dungeon: isso muda o poder dele e fica para quando a corrida acabar.`;
    case "in_run_worn":
      return t`Essa peça está vestida: mexer nela fica para quando a corrida acabar. As da mochila valem agora.`;
    case "run_starting":
      return t`A corrida está largando agora; tente de novo num instante.`;
    case "no_start":
      return t`Não há largada para cancelar.`;
    case "not_near":
      return t`Chegue mais perto.`;
    case "no_hero":
      return t`Escolha a classe primeiro.`;
    case "has_hero":
      return t`Você já tem um herói.`;
    case "class_locked":
      return t`Esta classe ainda não foi liberada neste servidor.`;
    case "changed":
      return t`O herói mudou enquanto isso. Confira e tente de novo.`;
    case "game_disabled":
      return t`O jogo está desligado neste servidor.`;
    case "rate_limited":
      return t`Devagar: muitos comandos seguidos.`;
    case "para-si-mesmo":
      return t`Escolha outra pessoa.`;
    case "valor-invalido":
    case "quantidade-invalida":
      return t`Valor inválido.`;
    case "full":
      return t`O grupo está cheio.`;
    case "level":
      return t`Alguém do grupo ainda não tem o nível desta dungeon.`;
    case "region":
      return t`O Chefe de Região só abre para quem concluiu as Caçadas e Masmorras da região. Alguém do grupo ainda não concluiu.`;
    case "not_leader":
      return t`Só quem montou o grupo pode fazer isso.`;
    case "tv_busy":
      return t`Já tem um grupo se formando nesta TV. Entre nele ou espere.`;
    case "in_lobby":
      return t`Você já está em outro grupo. Saia dele primeiro.`;
    case "no_lobby":
      return t`Esse grupo não existe mais.`;
    case "no_run":
      return t`Essa corrida já acabou.`;
    case "chest_full":
      return t`O baú chegou ao tamanho máximo. Alguém precisa pegar algo antes.`;
    case "chest_sem_ouro":
      return t`O baú não tem esse ouro todo (alguém pegou antes?).`;
    case "chest_gone":
      return t`Esse item não está mais no baú: alguém pegou antes, ou ele passou de 5 dias.`;
    case "chest_busy":
    case "outbox_full":
      return t`O baú está ocupado agora. Tente de novo num instante.`;
    case "too_large":
      return t`Seu herói já guarda itens demais: venda ou desmonte algo da mochila antes.`;
    case "too_far":
      return t`Chegue mais perto.`;
    default:
      return t`Não deu certo agora. Tente de novo.`;
  }
}
