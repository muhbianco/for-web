import type {
  ArchetypeKey,
  BossDot,
  BossVariant,
  EnemyInput,
  Family,
} from "../combat/types.ts";
import type { DungeonEdge } from "../dungeons/edge.generated.ts";
import {
  type Balance,
  type DungeonType,
  balance as gameBalance,
} from "../formulas.ts";
import { createReference } from "../reference.ts";
import { type SimOptions, createEncounters } from "../sim/encounters.ts";
import { MONSTER_TABLE } from "./table.generated.ts";

/**
 * O gerador de monstros (spec §0.4 e §11): o status de cada arquétipo no nível m sai das MESMAS
 * fórmulas de jogador, aplicadas aos perfis de referência — com as skills de verdade, as regras de
 * tier e a IA do gabarito no perfil (P39). O que custa simular (DPS de referência) e os golpes ficam
 * numa tabela gerada (scripts/gen-monsters.ts → table.generated.ts), versionada; o jogo só lê.
 */

/**
 * As referências que calibram os monstros (D91): a build recomendada de grupo de cada classe na build
 * nova, com a arma dela. O DPS solo de referência é o das três classes de dano contra um alvo só com
 * essa mesma build, como era com o kit de chefe da build antiga.
 */
export const MONSTER_REFERENCE: SimOptions = { source: "build" };

/** A referência de antes da D91 (as 42 skills antigas, Potência esperada), para comparar. */
export const MONSTER_REFERENCE_V1: SimOptions = {
  source: "spec",
  referenceAi: "gabarito",
};

/**
 * Uma linha da tabela, medida nos heróis do perfil do LIMITE (D41: item da faixa do `limit` do config,
 * com os afixos da classe), não no Raro +8 (o +4 do spec); o aperto de cada DG vem por cima
 * (dungeons/edge.generated.ts).
 */
export interface MonsterRow {
  /** DPS_solo_ref(m): média de mago, caçador e assassino em alvo único, 60 s. */
  soloDps: number;
  /** DPS_grupo_ref(m): guerreiro + padre + mago + caçador, 80 s. */
  partyDps: number;
  /** Golpes brutos (antes da defesa do herói). */
  lacaioHit: number;
  menorHit: number;
  bossHit: number;
  pulse: number;
}

/** Calcula a linha do nível m (é o que o script grava na tabela). */
export function computeMonsterRow(
  m: number,
  B: Balance = gameBalance,
  ref: SimOptions = MONSTER_REFERENCE,
): MonsterRow {
  const E = createEncounters(B, "limite");
  const R = createReference(B, "limite");
  const hits = R.monsterHits(m);
  return {
    soloDps: E.referenceSoloDps(m, ref),
    partyDps: E.referencePartyDps(m, ref),
    lacaioHit: hits.lacaio,
    menorHit: hits.chefeMenor,
    bossHit: hits.chefe,
    pulse: hits.pulso,
  };
}

export interface MonsterOptions {
  /** Tamanho do grupo (a escala; Masmorra e Regional usam no mínimo 3). */
  partySize: number;
  type: DungeonType;
  family?: Family;
  magic?: boolean;
  /** D41: o aperto da DG (dungeons/edge.generated.ts): o golpe de todo monstro e o Cataclismo do chefe. */
  edge?: DungeonEdge;
  /** D71: a variação do chefe (sem ela, arcano). */
  variant?: BossVariant;
}

export function createMonsters(
  B: Balance = gameBalance,
  /** A tabela gerada; com um config afinado, passe `null` para calcular na hora. */
  table: readonly MonsterRow[] | null = B === gameBalance
    ? MONSTER_TABLE
    : null,
) {
  const cfg = B.cfg;
  const mon = cfg.monsters;
  const mech = cfg.bossMechanics;
  const cache = new Map<number, MonsterRow>();

  function row(m: number): MonsterRow {
    const top = cfg.levels.maxLevel;
    const lv = Math.max(
      1,
      Math.min(cfg.levels.maxDungeonLevel ?? top, Math.round(m)),
    );
    // Acima do teto do herói (o fim de jogo, 501–600): o mesmo ritmo de crescimento do 400 ao 500,
    // coluna por coluna (nenhum herói de referência existe lá para calcular a linha).
    if (lv > top) {
      const a = row(top - 100);
      const b = row(top);
      const k = ((lv - top) / 100) * (mon.endgameGrowth ?? 1);
      const grow = (x: number, y: number) => y * (y / x) ** k;
      return {
        soloDps: grow(a.soloDps, b.soloDps),
        partyDps: grow(a.partyDps, b.partyDps),
        lacaioHit: grow(a.lacaioHit, b.lacaioHit),
        menorHit: grow(a.menorHit, b.menorHit),
        bossHit: grow(a.bossHit, b.bossHit),
        pulse: grow(a.pulse, b.pulse),
      };
    }
    const fromTable = table?.[lv];
    if (fromTable) return fromTable;
    let r = cache.get(lv);
    if (!r) {
      r = computeMonsterRow(lv, B);
      cache.set(lv, r);
    }
    return r;
  }

  const base = (
    archetype: ArchetypeKey,
    m: number,
    o: MonsterOptions,
    hp: number,
    autoRaw: number,
  ): EnemyInput => ({
    archetype,
    level: m,
    hp,
    autoRaw,
    attacksPerSecond: cfg.archetypes[archetype].aps,
    ...(o.family ? { family: o.family } : {}),
    ...(o.magic ? { magicAuto: true } : {}),
  });

  /**
   * Golpe de lacaio e elite pelo conteúdo: na Caçada cai (D17); nas salas de Masmorra e Região sobe
   * (D28, para a sala sem tanque cobrar). O lacaio da Invocação fica com o golpe do spec.
   */
  const roomHitMult = (
    o: MonsterOptions,
    summoned: boolean,
    arch: "lacaio" | "elite" = "lacaio",
  ): number =>
    o.type !== "cacada"
      ? summoned
        ? 1
        : mon.groupHitMult[arch]
      : o.partySize <= 1
        ? mon.huntHitMult.solo
        : mon.huntHitMult.duo;

  /** D41: o aperto do limite por tipo de DG, sobre a vida e o golpe de todo monstro. */
  const hpMult = (o: MonsterOptions): number => mon.limitHp[o.type];
  const hitMult = (o: MonsterOptions): number =>
    mon.limitHit[o.type] * (o.edge?.party?.[o.partySize] ?? o.edge?.hit ?? 1);

  /**
   * Lacaio: HP = 3 s × DPS_solo_ref × escala(n) (o spec; D22); golpe = 6% do HP do caçador ÷
   * (1 − redução dele), × o redutor da Caçada.
   */
  function lacaio(m: number, o: MonsterOptions, summoned = false): EnemyInput {
    const r = row(m);
    return base(
      "lacaio",
      m,
      o,
      mon.lacaioHpSeconds *
        r.soloDps *
        B.partyScale(o.partySize, o.type) *
        hpMult(o),
      r.lacaioHit * roomHitMult(o, summoned) * hitMult(o),
    );
  }

  /** Elite: 4× o HP (o spec; D22) e 1,8× o golpe do lacaio. */
  function elite(m: number, o: MonsterOptions): EnemyInput {
    const l = lacaio(m, o, true);
    return base(
      "elite",
      m,
      o,
      mon.eliteHpMult * l.hp,
      mon.eliteHitMult *
        row(m).lacaioHit *
        roomHitMult(o, false, "elite") *
        hitMult(o),
    );
  }

  /** Chefe menor da Caçada: 25 s do DPS solo de referência × escala(n); Cataclismo aos 120 s. */
  function chefeMenor(m: number, o: MonsterOptions): EnemyInput {
    const r = row(m);
    return {
      ...base(
        "chefeMenor",
        m,
        o,
        mon.menorHpSeconds *
          r.soloDps *
          B.partyScale(o.partySize, o.type) *
          hpMult(o),
        r.menorHit * hitMult(o),
      ),
      cataclysm: {
        // D53: a Caçada solo tem o tempo dela (o da classe mais lenta no limite); sem aperto, o do config.
        // D91: o grupo de 2 a 5 tem o dele, por tamanho (o do herói sozinho vem cedo demais para o grupo).
        atSeconds:
          o.edge?.partyCataclysmAt?.[o.partySize] ??
          o.edge?.cataclysmAt ??
          mon.menorCataclysmAtSeconds,
        pct: mon.cataclysmPct,
        growth: mon.cataclysmGrowthPct,
        everySeconds: mon.cataclysmEverySeconds,
      },
    };
  }

  /**
   * D71: a vida efetiva do caçador de referência do nível contra golpe mágico e físico (o que o Pulso e o
   * lacaio usam no spec): sai da própria linha, então vale também acima do 500.
   */
  function hunterEhp(m: number, magic: boolean): number {
    const r = row(m);
    return magic ? r.pulse / mon.pulsePct : r.lacaioHit / mon.lacaioHitPct;
  }

  /** D71: o DoT do chefe da variação (sem `variants`, a Maldição de antes). */
  function bossDot(
    m: number,
    o: MonsterOptions,
  ): NonNullable<EnemyInput["curse"]> {
    if (!mech.variants) return { ...mech.curse };
    const d = mech.dots[o.variant ?? "arcano"];
    return {
      everySeconds: d.everySeconds,
      maxSeconds: d.maxSeconds,
      rawPerSecond: d.pct * hunterEhp(m, d.magic) * hitMult(o),
      magic: d.magic,
      kind: d.kind as BossDot,
      targets: d.targets as number | "grupo",
    };
  }

  /** As mecânicas da faixa do chefe (§12.3). */
  function bandMechanics(m: number, o: MonsterOptions): Partial<EnemyInput> {
    const out: Partial<EnemyInput> = {};
    if (m >= mech.curseFrom) out.curse = bossDot(m, o);
    if (m >= mech.summonFrom) {
      const su = mech.summon;
      out.summon = {
        everySeconds: su.everySeconds,
        count: su.countBySize?.[o.partySize] ?? su.count,
        // D71: o invocado tem uma fração da vida do lacaio da sala (que é feita para o grupo inteiro).
        minion: (() => {
          const x = lacaio(m, { ...o, magic: false }, true);
          return { ...x, hp: x.hp * (su.hpMult ?? 1) };
        })(),
        ...(su.hunt ? { hunt: true } : {}),
        ...(su.priority ? { priority: true } : {}),
      };
    }
    if (m >= mech.drainFrom) out.manaDrain = { ...mech.manaDrain };
    // Investida: o multiplicador do config vale sobre o golpe do chefe menor (D16); o motor multiplica o do chefe.
    if (m >= mech.chargeFrom) {
      const r = row(m);
      out.charge = {
        everySeconds: mech.charge.everySeconds,
        mult: (mech.charge.mult * r.menorHit) / r.bossHit,
      };
    }
    if (m >= mech.phaseFrom) out.phase = { ...mech.phase };
    // Fase 4 (D97). A Marca de Execução vale sobre o golpe do chefe menor, como a Investida (D16).
    if (m >= mech.executionFrom) {
      const r = row(m);
      out.execution = {
        everySeconds: mech.execution.everySeconds,
        delaySeconds: mech.execution.delaySeconds,
        mult: (mech.execution.mult * r.menorHit) / r.bossHit,
      };
    }
    if (m >= mech.armorFrom) out.armor = { ...mech.armor };
    if (m >= mech.plagueFrom) {
      const pl = mech.plague;
      out.plague = {
        everySeconds: pl.everySeconds,
        seconds: pl.seconds,
        rawPerSecond: pl.pct * hunterEhp(m, pl.magic) * hitMult(o),
        maxStacks: pl.maxStacks,
        magic: pl.magic,
      };
    }
    return out;
  }

  /** Chefe de masmorra: 80 s do DPS de grupo de referência × escala(n) ÷ 3,25, com as mecânicas da faixa. */
  function chefe(m: number, o: MonsterOptions): EnemyInput {
    const r = row(m);
    const scale = B.partyScale(o.partySize, "masmorra");
    // D71: o chefe físico (sanguinário e peçonhento) troca o Pulso mágico pelo Talho, na DEF.
    const variant = mech.variants ? (o.variant ?? "arcano") : undefined;
    const physical = variant !== undefined && variant !== "arcano";
    const pulseRaw = mech.variants
      ? mon.pulsePct * hunterEhp(m, !physical) * hitMult(o) * mech.pulseMult
      : r.pulse * hitMult(o);
    return {
      ...base(
        "chefe",
        m,
        o,
        ((mon.masmorraHpSeconds * r.partyDps * scale) / mon.masmorraHpDivisor) *
          hpMult(o),
        r.bossHit * hitMult(o),
      ),
      buster: { everySeconds: mon.busterEverySeconds, mult: mon.busterMult },
      pulse: {
        everySeconds: mon.pulseEverySeconds,
        raw: pulseRaw,
        ...(physical ? { magic: false } : {}),
      },
      ...(variant ? { variant } : {}),
      // Fase 4 (D97): a Conjuração é o Pulso (ou o Talho) do chefe, mais forte e com 4 s de aviso.
      ...(m >= mech.conjureFrom
        ? {
            conjure: {
              everySeconds: mech.conjure.everySeconds,
              castSeconds: mech.conjure.castSeconds,
              raw: pulseRaw * mech.conjure.mult,
              ...(physical ? { magic: false } : {}),
            },
          }
        : {}),
      // Fase 4 (D96): a barra de Postura, do mesmo tamanho em todo nível e em todo grupo.
      posture: {
        max: cfg.posture.bossMax.masmorra,
        hpPerBar: cfg.posture.hpPerBar,
      },
      cataclysm: {
        atSeconds: o.edge?.cataclysmAt ?? mon.cataclysmAtSeconds,
        pct: mon.cataclysmPct,
        growth: mon.cataclysmGrowthPct,
        everySeconds: mon.cataclysmEverySeconds,
      },
      ...bandMechanics(m, o),
    };
  }

  /** Chefe de Região: o chefe de masmorra com 3 fases (100–50–25%) e todas as mecânicas da faixa. */
  function regional(m: number, o: MonsterOptions): EnemyInput {
    const c = chefe(m, o);
    return {
      ...c,
      // D63: o chefe de Região cobra o tanque (Golpe Pesado maior, Pulso menor).
      buster: { ...c.buster!, mult: mon.regionalBusterMult },
      pulse: { ...c.pulse!, raw: c.pulse!.raw * mon.regionalPulseMult },
      ...(c.conjure
        ? {
            conjure: {
              ...c.conjure,
              raw: c.conjure.raw * mon.regionalPulseMult,
            },
          }
        : {}),
      archetype: "regional",
      posture: { ...c.posture!, max: cfg.posture.bossMax.regional },
      phase: { ...mech.phase },
      finalPhase: { ...mech.regionalFinal },
    };
  }

  return { row, lacaio, elite, chefeMenor, chefe, regional };
}

export type Monsters = ReturnType<typeof createMonsters>;
