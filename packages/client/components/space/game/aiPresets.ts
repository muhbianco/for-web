import {
  type ClassId,
  type Condition,
  type Effect,
  type SkillDef,
  balance as B,
  CLASSES,
  skillTotalMultiplier,
} from "@muchat/space-core/game/ot/balance";

/**
 * As regras de IA prontas, com nome (rework, GDD §8, D94): em vez de montar condições, o jogador
 * escolhe entre três ou quatro regras que fazem sentido para aquela skill. Cada uma é só uma lista
 * de condições que o servidor já aceita (`rpg.skill.ai`), então nada muda no motor nem no que é
 * gravado; o editor de condições continua existindo, como o modo avançado.
 *
 * Puro (sem texto traduzido): os nomes ficam em `gameText.ts` (`aiPresetText`).
 */

export type AiPresetId =
  | "padrao"
  | "sempre"
  | "chefe"
  | "sala-cheia"
  | "recurso-cheio"
  | "cura-rende"
  | "cura-tanque-primeiro"
  | "cura-quem-precisa"
  | "alguem-em-perigo"
  | "grupo-ferido"
  | "em-perigo"
  | "golpe-anunciado"
  | "sou-o-alvo"
  | "perdi-o-monstro"
  | "amaldicoado"
  | "aliado-caido"
  | "sem-mana"
  | "na-quebra"
  | "aliado-na-mira"
  | "lacaios";

export interface AiPreset {
  id: AiPresetId;
  /** `null`: a regra que a build dá à skill (apaga a do jogador). */
  conditions: Condition[] | null;
}

/** O que a skill faz, pelo que ela leva depois de compilada (rank, bifurcações e nós). */
export interface SkillKind {
  /** Bate em inimigo (dano direto ou contínuo). */
  damage: boolean;
  /** Pega mais de um inimigo (dano, controle ou marca). */
  area: boolean;
  /** Atrapalha o inimigo sem bater: enfraquece, atordoa ou marca. */
  control: boolean;
  /** Cura ou põe escudo num aliado. */
  heal: boolean;
  /** Cura ou põe escudo no grupo inteiro. */
  groupHeal: boolean;
  /** Protege os outros sem curar (defesa no grupo ou num aliado, a Devoção, o Anjo da Guarda). */
  allyGuard: boolean;
  /** Protege só quem usa (cura, escudo ou defesa em si mesmo). */
  selfGuard: boolean;
  /** Deixa o herói ou o grupo batendo mais forte por um tempo. */
  boost: boolean;
  taunt: boolean;
  cleanse: boolean;
  revive: boolean;
  /** Devolve mana a aliados. */
  mana: boolean;
}

/** Os bônus que são defesa (e não dano): abrem as regras de quem protege. */
const GUARD_STATS: ReadonlySet<string> = new Set([
  "reducao",
  "reducaoFisica",
  "reducaoMagica",
  "reducaoCerteiro",
  "hpMaxPct",
  "bloqueio",
  "esquiva",
  "fuga",
  "regenVidaPct",
  "curaRecebida",
]);

const hitsMany = (e: Extract<Effect, { type: "dano" }>): boolean => {
  const t = e.targets;
  if (t === undefined || t === "alvo") return (e.jumps ?? 0) > 0;
  return true;
};

export function skillKind(def: SkillDef): SkillKind {
  const k: SkillKind = {
    damage: false,
    area: false,
    control: false,
    heal: false,
    groupHeal: false,
    allyGuard: false,
    selfGuard: false,
    boost: false,
    taunt: false,
    cleanse: false,
    revive: false,
    mana: false,
  };
  for (const e of def.effects) {
    switch (e.type) {
      case "dano":
        k.damage = true;
        if (hitsMany(e)) k.area = true;
        break;
      case "dot":
        k.damage = true;
        if (e.targets === "area") k.area = true;
        break;
      case "debuff":
      case "atordoar":
      case "estado":
        k.control = true;
        if (e.targets === "area") k.area = true;
        break;
      case "cura":
      case "hot":
        if (e.target === "proprio") k.selfGuard = true;
        else k.heal = true;
        if (e.target === "grupo") k.groupHeal = true;
        break;
      case "escudo":
        if (e.target === "proprio") k.selfGuard = true;
        else k.heal = true;
        if (e.target === "grupo") k.groupHeal = true;
        break;
      case "devocao":
      case "anjo":
        k.allyGuard = true;
        break;
      case "escudoDeMana":
        k.selfGuard = true;
        break;
      case "provocar":
        k.taunt = true;
        break;
      case "purificar":
        k.cleanse = true;
        break;
      case "reviver":
        k.revive = true;
        break;
      case "buff":
        if (e.stat === "regenManaPct") k.mana = true;
        else if (!GUARD_STATS.has(e.stat)) k.boost = true;
        else if (e.target === "proprio") k.selfGuard = true;
        else k.allyGuard = true;
        break;
    }
  }
  return k;
}

/**
 * A skill é uma explosão num herói que não é tanque: é nela que a luta aplica a regra de papel que
 * segura a skill pela ameaça do tanque (`threat.burstMultiplierFrom`). No tanque a regra não existe.
 */
export function isBurst(cls: ClassId, def: SkillDef): boolean {
  return (
    CLASSES[cls].role !== "tanque" &&
    skillTotalMultiplier(def) >= B.cfg.threat.burstMultiplierFrom
  );
}

/** O golpe grande (o mesmo corte da explosão, sem olhar a classe): vale guardar para a janela. */
const isBig = (def: SkillDef): boolean =>
  skillTotalMultiplier(def) >= B.cfg.threat.burstMultiplierFrom;

const P = (id: AiPresetId, ...conditions: Condition[]): AiPreset => ({
  id,
  conditions,
});

/** O máximo de regras prontas por skill, sem contar a padrão da build. */
export const AI_PRESET_MAX = 4;

/**
 * As regras prontas de uma skill: a padrão da build primeiro, depois as que servem ao que ela faz,
 * da mais específica para a mais geral ("Sempre" fecha a lista). `resourceMax` é o teto do recurso
 * da classe (sem recurso, a regra do recurso cheio não aparece).
 */
export function aiPresets(def: SkillDef, resourceMax?: number): AiPreset[] {
  const k = skillKind(def);
  const out: AiPreset[] = [];
  // "Sempre" é a mais geral e fecha a lista: as específicas ficam com as outras vagas.
  const add = (p: AiPreset) => {
    if (out.length < AI_PRESET_MAX - 1 && !out.some((x) => x.id === p.id))
      out.push(p);
  };
  if (k.revive) add(P("aliado-caido", { kind: "aliadoCaido" }));
  if (k.cleanse) add(P("amaldicoado", { kind: "aliadoAmaldicoado" }));
  if (k.heal) {
    if (k.groupHeal) {
      add(P("cura-rende", { kind: "precisaCura" }));
      // A cura de grupo espera o grupo ferido antes de olhar um aliado só.
      add(P("grupo-ferido", { kind: "aliadosAbaixo", pct: 0.6, min: 2 }));
    } else {
      // A regra de papel à mostra: a cura num aliado só vai no tanque primeiro, ou em quem mais
      // precisa (a mesma condição, sem a vez do tanque).
      add(P("cura-tanque-primeiro", { kind: "precisaCura" }));
      add(P("cura-quem-precisa", { kind: "precisaCura", anyone: true }));
    }
    add(P("alguem-em-perigo", { kind: "aliadoAbaixo", pct: 0.4 }));
  }
  if (k.mana) add(P("sem-mana", { kind: "aliadoComMpAbaixo", pct: 0.5 }));
  if (k.taunt) add(P("perdi-o-monstro", { kind: "perdiAggro" }));
  if (k.allyGuard) {
    // Quem protege os outros sabe em quem o golpe anunciado vai cair (Fase 4).
    add(P("aliado-na-mira", { kind: "aliadoAlvoAnunciado" }));
    add(P("golpe-anunciado", { kind: "chefePreparando" }));
    add(P("alguem-em-perigo", { kind: "aliadoAbaixo", pct: 0.4 }));
  }
  if (k.selfGuard && !k.damage) {
    add(P("em-perigo", { kind: "meuHpAbaixo", pct: 0.5 }));
    add(P("golpe-anunciado", { kind: "chefePreparando" }));
    add(P("sou-o-alvo", { kind: "sendoAlvo" }));
  }
  const spends =
    (def.resourceCost ?? 0) > 0 ||
    !!def.resourceDump ||
    !!def.resourceSpend ||
    !!def.resourceEmpower;
  if (k.damage || k.control) {
    if (k.area) add(P("sala-cheia", { kind: "inimigos", min: 3 }));
    // O golpe grande pode esperar a janela da Postura quebrada (Fase 4).
    if (k.damage && isBig(def))
      add(P("na-quebra", { kind: "chefeVulneravel" }));
    // Só no golpe: a cura que espera o recurso cheio deixaria de olhar quem precisa dela.
    if (k.damage && spends && resourceMax)
      add(P("recurso-cheio", { kind: "recurso", min: resourceMax }));
    if (k.area) add(P("lacaios", { kind: "invocados" }));
    add(P("chefe", { kind: "soEmChefe" }));
  } else if (k.boost) {
    // O bônus de dano rende mais dentro da janela.
    add(P("na-quebra", { kind: "chefeVulneravel" }));
    add(P("chefe", { kind: "soEmChefe" }));
  }
  return [
    { id: "padrao", conditions: null },
    ...out,
    P("sempre", { kind: "sempre" }),
  ];
}

const same = (a: Condition[], b: Condition[]): boolean =>
  a.length === b.length &&
  a.every((c, i) => {
    const d = b[i]!;
    const ka = Object.keys(c).sort();
    const kb = Object.keys(d).sort();
    return (
      ka.length === kb.length &&
      ka.every(
        (key, j) =>
          key === kb[j] &&
          (c as Record<string, unknown>)[key] ===
            (d as Record<string, unknown>)[key],
      )
    );
  });

/**
 * Qual regra pronta está valendo: a padrão quando o jogador não escreveu a dele, a pronta que bate
 * com a regra escrita, ou `null` quando a regra escrita não é nenhuma delas (feita no avançado).
 */
export function activeAiPreset(
  presets: AiPreset[],
  custom: Condition[] | undefined,
): AiPresetId | null {
  if (!custom) return "padrao";
  return (
    presets.find((p) => p.conditions && same(p.conditions, custom))?.id ?? null
  );
}
