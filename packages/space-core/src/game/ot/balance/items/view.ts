import {
  type AffixId,
  type ClassId,
  type FamilyDef,
  type FamilyId,
  type OffhandId,
  type RarityId,
  AFFIXES,
  FAMILIES,
  RARITIES,
} from "../content.ts";
import type { Equipment, ItemInstance } from "../equipment.ts";
import { type Balance, balance as gameBalance } from "../formulas.ts";
import { type Material, affixRange, itemName, materialOf } from "./generate.ts";
import { itemPerks, legendaryOf } from "./legendary.ts";
import { perkClass, perkText } from "./perks.ts";
import { isSupreme, supremePower } from "./supreme.ts";

/**
 * O item como a tela o mostra (spec §9.7): tooltip e o que a arte precisa para desenhar o ícone
 * (silhueta, material, moldura da raridade, brilho do refino). Nenhuma conta fica no componente.
 * O ícone em pixel art 32×32 é desenhado no cliente a partir deste descritor (na virada).
 */

export interface ItemVisual {
  /** Silhueta por família, peça ou mão secundária. */
  silhouette: string;
  material: Material;
  /** Cor da moldura e do nome. */
  rarityColor: string;
  /** +14 brilho; +18 partículas; +20 aura. */
  refineGlow: "nenhum" | "brilho" | "particulas" | "aura";
  /** D68: a Arma Suprema tem a moldura de sangue e fogo. */
  supreme: boolean;
}

export interface ItemTooltip {
  name: string;
  rarity: string;
  rarityColor: string;
  ilvl: number;
  requiredLevel: number;
  kind: string;
  /** Linha base: ATQ/MATQ da arma, DEF/MDEF da peça, DEF do escudo, bônus de focus e aljava. */
  base: { label: string; value: number }[];
  refine: number;
  affixes: {
    id: AffixId;
    label: string;
    value: number;
    text: string;
    /** D64: a faixa do sorteio deste afixo no iL e na raridade do item, como texto ("1,6–2,4"). */
    range: string;
    delta?: number;
  }[];
  /** Os perks do lendário (em laranja): a frase e a classe dona da skill (`null`: vale para todas). */
  perks?: { text: string; cls: ClassId | null }[];
  /** D68: a Arma Suprema; `power` em fração (0,15 = +15% no dano da arma, já somado em `base`). */
  supreme?: { power: number };
  visual: ItemVisual;
}

const AFFIX_LABEL: Record<AffixId, string> = {
  FOR: "FOR",
  AGI: "AGI",
  VIT: "VIT",
  INT: "INT",
  DES: "DES",
  SOR: "SOR",
  hpPct: "HP máx.",
  mpPct: "MP máx.",
  atkPct: "ATQ",
  matkPct: "MATQ",
  healPct: "Cura causada",
  defPct: "DEF",
  mdefPct: "MDEF",
  hit: "Precisão",
  flee: "Fuga",
  critRating: "Crítico",
  critMultPct: "Multiplicador crítico",
  hastePct: "Velocidade de ataque",
  cooldownPct: "Recarga",
  effectResPct: "Resistência a efeitos",
  lifestealPct: "Roubo de vida",
  hitDamagePct: "Dano por acerto",
  resourceGainPct: "Ganho de recurso",
  effectTimePct: "Duração dos seus efeitos",
  shieldPowerPct: "Potência de escudo",
  impactPct: "Impacto",
  potionPct: "Efeito de poção",
  vsStatedPct: "Dano em alvo com estado",
  areaCutPct: "Menos dano em área",
  guardHealPct: "Vida ao bloquear ou esquivar",
};

/** Os afixos de luta da Fase 6: a dica diz o que cada um faz, porque o nome sozinho não diz. */
const AFFIX_HINT: Partial<Record<AffixId, string>> = {
  hitDamagePct: "do ataque de skill a mais em cada golpe básico e de skill",
  resourceGainPct: "no recurso da classe que você ganha",
  effectTimePct:
    "no tempo do dano contínuo, da cura contínua e dos enfraquecimentos que você põe",
  shieldPowerPct: "no valor dos escudos que você põe",
  impactPct: "no que você enche da Postura do chefe",
  potionPct: "no valor da poção que você bebe ou arremessa",
  vsStatedPct: "de dano no inimigo com algum estado",
  areaCutPct: "do golpe que pega o grupo inteiro",
  guardHealPct: "da vida máxima a cada bloqueio ou esquiva",
};

function affixNumber(id: AffixId, value: number): string {
  // O Roubo de vida é pequeno de propósito (fração da vida máxima por segundo): duas casas.
  if (id === "lifestealPct")
    return `${(value * 100).toFixed(2).replace(".", ",")}%`;
  return AFFIXES[id].scale === "pct"
    ? `${(value * 100).toFixed(1).replace(".", ",")}%`
    : value.toFixed(1).replace(".", ",");
}

/** O nome do afixo como a dica do item mostra ("VIT", "Cura causada"…). */
export function affixLabel(id: AffixId): string {
  return AFFIX_LABEL[id];
}

/** D64: a faixa do sorteio do afixo no iL e na raridade, como texto ("1,6–2,4", "2,2%–4,4%"). */
export function affixRangeText(
  id: AffixId,
  ilvl: number,
  rarity: RarityId,
  B: Balance = gameBalance,
): string {
  const r = affixRange(id, ilvl, rarity, B);
  return `${affixNumber(id, r.min)}–${affixNumber(id, r.max)}`;
}

function affixText(id: AffixId, value: number): string {
  const n = affixNumber(id, value);
  if (id === "cooldownPct") return `−${n} ${AFFIX_LABEL[id]}`;
  // O único afixo cujo nome não diz o que faz: a dica explica (02/12/2026, quando passou a valer).
  if (id === "effectResPct")
    return `+${n} ${AFFIX_LABEL[id]}: maldição, sangramento, veneno e dreno de mana duram menos`;
  if (id === "lifestealPct")
    return `${AFFIX_LABEL[id]}: o dano que você causa devolve até ${n} da sua vida máxima por segundo`;
  const hint = AFFIX_HINT[id];
  if (id === "areaCutPct") return `${AFFIX_LABEL[id]}: −${n} ${hint}`;
  if (hint) return `${AFFIX_LABEL[id]}: +${n} ${hint}`;
  return `+${n} ${AFFIX_LABEL[id]}`;
}

/**
 * O especial da família de arma (§9.2) como a dica do item mostra; `null` quando a família não tem.
 * Até 02/12/2026 a dica não dizia nenhum deles (nem os que já valiam, como a lança).
 */
export function familySpecialText(f: FamilyDef): string | null {
  const pct = (v: number) =>
    `${String(Math.round(v * 1000) / 10).replace(".", ",")}%`;
  const secsOf = (ms: number) => String(ms / 1000).replace(".", ",");
  const out: string[] = [];
  // As identidades da Fase 2 (D79): o que só esta família faz, com o nome na frente.
  if (f.parry)
    out.push(
      `Aparar: +${pct(f.parry.block)} de bloqueio, com ou sem escudo; ao bloquear, revida com ${pct(f.parry.riposte)} do golpe básico`,
    );
  if (f.critBleed)
    out.push(
      `Talho: o crítico do golpe básico deixa o alvo sangrando (${pct(f.critBleed.coefPerSec)} do golpe por segundo, ${secsOf(f.critBleed.durationMs)} s)`,
    );
  if (f.reach)
    out.push(
      `Alcance: o golpe básico pega um segundo inimigo com ${pct(f.reach)} do dano`,
    );
  if (f.dotRefresh)
    out.push(
      "Ferir: o golpe básico que acerta renova o Veneno e o Sangramento que você pôs no alvo",
    );
  if (f.doubleShot)
    out.push(
      `Cadência: ${pct(f.doubleShot)} de chance de o tiro básico sair em dobro`,
    );
  if (f.singleShot)
    out.push(
      `Virote: +${pct(f.singleShot)} no golpe físico da skill de um golpe só num alvo`,
    );
  if (f.channel)
    out.push(
      `Canalização: +${pct(f.channel.bonus)} no dano e na cura das magias com conjuração ou com recarga de ${secsOf(f.channel.cooldownMs)} s ou mais`,
    );
  if (f.hybridHeal)
    out.push(
      "Harmonia: suas curas e escudos usam o maior entre o MATQ e o ATQ de skill",
    );
  if (f.holyBonus) out.push(`+${pct(f.holyBonus)} de dano sagrado`);
  if (f.kind === "ranged")
    out.push(
      "nas skills que não são tiro (as de quem não é Caçador), vale como arma de uma mão",
    );
  if (f.penetration) out.push(`ignora ${pct(f.penetration)} da defesa do alvo`);
  if (f.aoeBonus) out.push(`+${pct(f.aoeBonus)} de dano nas skills de área`);
  if (f.stunChance) {
    const secs = String((f.stunMs ?? 1000) / 1000).replace(".", ",");
    out.push(
      `cada golpe tem ${pct(f.stunChance)} de chance de atordoar lacaio ou elite por ${secs} s`,
    );
  }
  if (f.healBonus) out.push(`+${pct(f.healBonus)} de cura causada`);
  if (f.critMultBonus)
    out.push(`+${pct(f.critMultBonus)} de multiplicador crítico`);
  if (f.critRatingMult) out.push(`nota de crítico ×${f.critRatingMult}`);
  if (f.cooldownCut) out.push(`−${pct(f.cooldownCut)} de recarga`);
  return out.length > 0 ? out.join("; ") : null;
}

/** O que se vê nas mãos de um herói: a arma e a mão secundária, com o refino de cada uma. Só aparência. */
export interface GearLook {
  weapon: FamilyId | "";
  shield: OffhandId | "";
  /** O refino da arma e o da mão secundária. */
  refine: number;
  guard: number;
  supreme: boolean;
}

/** A aparência das mãos (22/12/2026): vai para o grupo e para a corrida sem nada da mochila. */
export function gearLook(e: Pick<Equipment, "arma" | "secundaria">): GearLook {
  return {
    weapon: e.arma?.family ?? "",
    shield: e.secundaria?.offhand ?? "",
    refine: e.arma?.refine ?? 0,
    guard: e.secundaria?.refine ?? 0,
    supreme: isSupreme(e.arma),
  };
}

export function itemVisual(item: ItemInstance): ItemVisual {
  const silhouette =
    item.slot === "arma"
      ? item.family
      : item.slot === "secundaria"
        ? item.offhand
        : "weight" in item
          ? `${item.slot}-${item.weight}`
          : item.slot;
  const r = item.refine;
  return {
    silhouette,
    material: materialOf(item.ilvl),
    rarityColor: RARITIES[item.rarity].color,
    refineGlow:
      r >= 20 ? "aura" : r >= 18 ? "particulas" : r >= 14 ? "brilho" : "nenhum",
    supreme: isSupreme(item),
  };
}

/** O tooltip; com `equipped`, cada afixo traz a diferença para o item vestido no mesmo slot. */
export function itemTooltip(
  item: ItemInstance,
  equipped?: ItemInstance,
  B: Balance = gameBalance,
): ItemTooltip {
  const leg = legendaryOf(item);
  const perks = itemPerks(item).flatMap((p) => {
    const text = perkText(p);
    return text ? [{ text, cls: perkClass(p) }] : [];
  });
  const rm = B.rarityMult(item.rarity);
  const base: ItemTooltip["base"] = [];
  let kind: string;
  if (item.slot === "arma") {
    const f = FAMILIES[item.family];
    const wb =
      B.weaponBaseValue(item.ilvl) *
      rm *
      B.refineMult(item.refine, true) *
      (1 + supremePower(item));
    kind = `${f.name} (${f.hands === 2 ? "2 mãos" : "1 mão"}, ${f.aps.toFixed(2).replace(".", ",")} ataques/s, escala ${f.scale})`;
    const special = familySpecialText(f);
    if (special) kind += ` · ${special}`;
    // D79: a arma tem dois ataques. O do golpe básico é o Golpe da família; o da skill física é o
    // fator da empunhadura (no arco e na besta, o de quem atira). Na arma mágica os dois são o mesmo
    // número, e a dica segue com um ATQ só.
    const skill = B.wieldFactor(f, null, true);
    if (f.atk > 0 && Math.abs(skill - f.atk) < 1e-9)
      base.push({ label: "ATQ", value: Math.round(wb * f.atk) });
    else {
      if (f.atk > 0)
        base.push({ label: "ATQ (golpe)", value: Math.round(wb * f.atk) });
      base.push({ label: "ATQ (skill)", value: Math.round(wb * skill) });
    }
    if (f.matk > 0)
      base.push({ label: "MATQ", value: Math.round(wb * f.matk) });
  } else if (item.slot === "secundaria") {
    switch (item.offhand) {
      case "escudo":
        kind = "Escudo";
        base.push({
          label: "DEF",
          value: Math.round(
            B.shieldDefValue(item.ilvl) * rm * B.refineMult(item.refine, false),
          ),
        });
        break;
      case "focus":
        kind = "Focus";
        base.push({
          label: "MATQ da arma",
          value: Math.round(B.cfg.items.focusMatkOfBase * 100),
        });
        break;
      case "aljava":
        kind = "Aljava";
        // D79: vale nos tiros — o golpe básico de qualquer classe e as skills do Caçador.
        base.push({
          label: "% no ATQ dos tiros (golpe básico; skills do Caçador)",
          value: Math.round(B.cfg.items.quiverAtk * 100),
        });
        break;
      case "punhal":
        kind = "Punhal (segunda lâmina)";
        // D79: na skill, + no ATQ; no golpe básico, a segunda lâmina bate.
        base.push({
          label: "% no ATQ (skill) da arma",
          value: Math.round(B.cfg.items.offDaggerAtk * 100),
        });
        base.push({
          label: `Golpe extra a cada ${B.cfg.items.offDaggerEvery} acertos do golpe básico (% do golpe)`,
          value: Math.round(B.cfg.items.offDaggerHit * 100),
        });
        break;
    }
  } else if (!("weight" in item)) {
    kind = item.slot === "colar" ? "Colar" : "Anel";
  } else {
    kind = `${item.slot} (${item.weight})`;
    const m = rm * B.refineMult(item.refine, false);
    base.push({
      label: "DEF",
      value: Math.round(B.armorDefPiece(item.ilvl, item.slot, item.weight) * m),
    });
    base.push({
      label: "MDEF",
      value: Math.round(
        B.armorMdefPiece(item.ilvl, item.slot, item.weight) * m,
      ),
    });
  }
  const theirs = new Map<AffixId, number>();
  for (const a of equipped?.affixes ?? [])
    theirs.set(a.id, (theirs.get(a.id) ?? 0) + a.value);
  const affixes = item.affixes.map((a) => ({
    id: a.id,
    label: AFFIX_LABEL[a.id],
    value: a.value,
    text: affixText(a.id, a.value),
    range: affixRangeText(a.id, item.ilvl, item.rarity, B),
    ...(equipped ? { delta: a.value - (theirs.get(a.id) ?? 0) } : {}),
  }));
  return {
    name: itemName(item, leg?.name),
    rarity: item.rarity,
    rarityColor: RARITIES[item.rarity].color,
    ilvl: item.ilvl,
    requiredLevel: Math.max(1, item.ilvl - B.cfg.items.requirementSlack),
    kind,
    base,
    refine: item.refine,
    affixes,
    ...(perks.length > 0 ? { perks } : {}),
    ...(isSupreme(item) ? { supreme: { power: supremePower(item) } } : {}),
    visual: itemVisual(item),
  };
}
