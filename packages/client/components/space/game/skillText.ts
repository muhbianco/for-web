import { t } from "@lingui/core/macro";
import {
  type BuffStat,
  type ClassId,
  type DebuffStat,
  type Effect,
  type Element,
  type EnemyScope,
  type EnemyState,
  type Family,
  type HeroStats,
  type School,
  type SkillDef,
  type SkillHook,
  type Targeting,
  skillInfoOf,
} from "@muchat/space-core/game/ot/balance";

import { familyName } from "./gameText";
import { num, pct, skillPower } from "./heroModel";

/**
 * O que uma skill faz, em frases (pedido do dono, 25/11/2026: "não dá pra saber o que elas fazem,
 * se aplica algum efeito por algum tempo, resfriamento"). Sai da skill já compilada (skills/
 * compile.ts: Potência, Eficiência, Mecânicas e lendários somados), a mesma que o motor usa; nada
 * aqui é texto escrito à mão por skill. Com os atributos do herói, o número vem pronto (≈ 240);
 * sem eles (a skill de outra pessoa), vem a fração do ATQ/MATQ.
 */

const secs = (ms: number) => {
  const v = ms / 1000;
  return `${Number.isInteger(v) ? v : v.toFixed(1).replace(".", ",")} s`;
};
const plus = (x: number) => `+${pct(x)}`;
const minus = (x: number) => `−${pct(x)}`;
const times = (x: number) =>
  `×${Number.isInteger(x) ? x : x.toFixed(2).replace(/0$/, "").replace(".", ",")}`;
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

function elementName(el: Element): string {
  return el === "magico"
    ? t`mágico`
    : el === "sagrado"
      ? t`sagrado`
      : t`físico`;
}

/** O dano/cura de um coeficiente: ≈ número (com o herói) ou a fração do ATQ/MATQ. */
function scaled(coef: number, el: Element, d: HeroStats | null): string {
  if (d) return `≈ ${num(coef * skillPower(d))}`;
  const p = pct(coef);
  return el === "magico" ? t`${p} do MATQ` : t`${p} do ATQ`;
}

function matkPart(coef: number, d: HeroStats | null): string {
  // A cura lê o `healAtk`: o MATQ, ou o maior entre ele e o ATQ de skill com o bastão (Harmonia).
  if (d) return `≈ ${num(coef * d.healAtk)}`;
  const p = pct(coef);
  return t`${p} do MATQ`;
}

function targetingText(x: Targeting | undefined): string {
  if (x === undefined || x === "alvo") return t`no alvo`;
  if (x === "area") return t`em todos os inimigos`;
  if (x === "primeiro") return t`no primeiro inimigo da fila`;
  if (x === "aleatorios") return t`em inimigos sorteados a cada golpe`;
  if (x === "outros") return t`nos outros inimigos`;
  if (x.kind === "cadeia") {
    const hops = x.hops;
    const loss = pct(x.falloff);
    return t`no alvo e em mais ${hops}, perdendo ${loss} a cada salto`;
  }
  const max = x.max;
  return t`em até ${max} inimigos em linha`;
}

const scopeWhere = (x: EnemyScope | undefined) =>
  x === "area" ? t`em todos os inimigos` : t`no alvo`;
const scopeWhom = (x: EnemyScope | undefined) =>
  x === "area" ? t`todos os inimigos` : t`o alvo`;

/** "morto-vivo e sombrio"; "fera, humanoide e dragão". */
function families(fs: Family[]): string {
  const names = fs.map((f) => familyName(f));
  if (names.length <= 1) return names[0] ?? "";
  const last = names[names.length - 1]!;
  const rest = names.slice(0, -1).join(", ");
  return t`${rest} e ${last}`;
}

/** O estado com nome que um efeito põe no inimigo (GDD §6). */
export function stateName(s: EnemyState): string {
  switch (s) {
    case "julgado":
      return t`Julgado`;
    case "marcado":
      return t`Marcado`;
    case "gelado":
      return t`Gelado`;
    case "corroido":
      return t`Corroído`;
  }
}

/** O elemento da magia (a Sintonia do Mago conta as seguidas do mesmo). */
function schoolName(s: School): string {
  switch (s) {
    case "fogo":
      return t`fogo`;
    case "gelo":
      return t`gelo`;
    case "arcano":
      return t`arcano`;
  }
}

/** O que um bônus faz, com o valor dele. */
export function buffText(stat: BuffStat, v: number, res?: string): string {
  const up = plus(v);
  const down = minus(v);
  const p = pct(v);
  switch (stat) {
    case "reducao":
      return t`${down} de dano recebido`;
    case "reducaoFisica":
      return t`${down} de dano físico recebido`;
    case "reducaoMagica":
      return t`${down} de dano mágico recebido`;
    case "reducaoCerteiro":
      return t`${down} de dano dos golpes certeiros`;
    case "dano":
      return t`${up} de dano causado`;
    case "poder":
      return t`${up} de ATQ e MATQ`;
    case "critico":
      // Um bônus de 100% ou mais é "crítico garantido" (a chance para no teto do motor).
      if (v >= 1) return t`chance de crítico no teto`;
      return t`${up} de chance de crítico`;
    case "multCritico":
      return t`${up} no dano do crítico`;
    case "fuga":
      return t`${up} de fuga`;
    case "esquiva":
      return t`${up} de esquiva`;
    case "precisao":
      return t`${up} de precisão`;
    case "hpMaxPct":
      return t`${up} de vida máxima`;
    case "curaRecebida":
      return t`${up} de cura recebida`;
    case "regenManaPct":
      return t`recupera ${p} da mana máxima por segundo`;
    case "regenVidaPct":
      return t`recupera ${p} da vida máxima por segundo`;
    case "ameacaArea":
      return t`${p} da ameaça também nos outros monstros`;
    case "rouboVida":
      return t`${up} de roubo de vida`;
    case "bloqueio":
      return t`${up} de bloqueio`;
    case "penetracao":
      return t`ignora ${p} da defesa do alvo`;
    case "golpeSagrado":
      return t`o seu dano físico sai como sagrado (bate na DEF mágica, não erra e não é crítico)`;
    case "recursoGolpe": {
      const r = resName(res);
      return t`cada golpe básico que acerta tem ${p} de chance de dar 1 de ${r}`;
    }
    case "reducaoFerido":
      return t`${down} de dano recebido, de novo, em quem está abaixo de 30% da vida`;
    case "velocidadeAtaque":
      return t`golpe básico ${p} mais rápido`;
    case "reducaoInvestida":
      return t`${down} de dano da Investida do chefe`;
    case "escolaLivre":
      return t`toda magia continua a sequência, seja qual for o elemento`;
    case "custoMana":
      return t`as skills custam ${p} menos mana`;
    case "adiamento":
      return t`${up} de Dano Adiado (mais do golpe vira dívida)`;
    case "recursoEsquiva": {
      const x = times(1 + v);
      const r = resName(res);
      return t`cada esquiva rende ${x} de ${r}, sem o limite por segundo`;
    }
    case "esquivaArea":
      return t`${p} de chance de escapar do golpe em todos (Pulso, Talho, Conjuração)`;
    case "resistenciaEfeitos":
      return t`os efeitos negativos duram ${p} menos`;
    case "pocaoValor":
      return t`as poções bebidas valem ${up}`;
    case "pocaoSemRecarga":
      return v >= 2
        ? t`as poções de vida e de mana não entram em recarga`
        : t`as poções de vida não entram em recarga`;
    case "pocaoGratis":
      return t`as poções bebidas não saem do estoque`;
    case "sangria":
      return t`perde ${p} da vida máxima por segundo (não morre disso)`;
    case "ameaca":
      return t`${up} de ameaça`;
  }
}

/** O que ganha quem volta à luta: levantado ou salvo pelo Anjo da Guarda. */
function comebackLines(e: {
  shieldPct?: number;
  shieldMs?: number;
  resetCooldowns?: boolean;
}): string[] {
  const out: string[] = [];
  if (e.shieldPct) {
    const p = pct(e.shieldPct);
    const dur = secs(e.shieldMs ?? 0);
    out.push(t`Quem volta ganha um escudo de ${p} da própria vida por ${dur}.`);
  }
  if (e.resetCooldowns) out.push(t`Quem volta tem as recargas zeradas.`);
  return out;
}

/** O recurso da classe pelo nome (Fúria); sem nome, "recurso da classe". */
function resName(res: string | undefined): string {
  return res ?? t`recurso da classe`;
}

/** O que uma redução faz no inimigo, com o valor dela. */
export function debuffText(stat: DebuffStat, v: number): string {
  const up = plus(v);
  const down = minus(v);
  const p = pct(v);
  switch (stat) {
    case "danoCausado":
      return t`${down} de dano causado`;
    case "danoRecebido":
      return t`${up} de dano recebido`;
    case "velocidade":
      return t`ataques ${p} mais lentos`;
    case "precisao":
      return t`${down} de precisão`;
    case "defesa":
      return t`${down} de DEF`;
    case "criticoRecebido":
      return t`${up} de chance de levar crítico`;
    case "criticoDano":
      return t`os críticos nele causam ${up} de dano`;
    case "defesaMagica":
      return t`${down} de DEF mágica`;
  }
}

/** As frases de um efeito (o principal primeiro, os detalhes depois). */
export function effectLines(
  e: Effect,
  d: HeroStats | null,
  res?: string,
): string[] {
  const out: string[] = [];
  switch (e.type) {
    case "dano": {
      const hits = e.hits ?? 1;
      const amount = e.parts
        .map((p) => {
          const a = scaled(p.coef, p.element, d);
          const el = elementName(p.element);
          return t`${a} de dano ${el}`;
        })
        .join(" + ");
      const where = targetingText(e.targets);
      out.push(
        hits > 1
          ? t`${hits} golpes de ${amount} ${where}.`
          : t`Causa ${amount} ${where}.`,
      );
      if (e.critFlat) {
        const v = plus(e.critFlat);
        out.push(t`${v} de chance de crítico.`);
      }
      if (e.lastHitCritFlat) {
        const v = plus(e.lastHitCritFlat);
        out.push(t`${v} de chance de crítico no último golpe.`);
      }
      if (e.critMult) {
        const v = plus(e.critMult);
        out.push(t`${v} no dano do crítico.`);
      }
      if (e.penetration) {
        const p = pct(e.penetration);
        out.push(t`Ignora ${p} da defesa do alvo.`);
      }
      if (e.ambush)
        out.push(t`Crítico garantido se o alvo não estiver atacando você.`);
      if (e.vsFamilies) {
        const m = times(e.vsFamilies.mult);
        const fs = families(e.vsFamilies.families);
        out.push(t`${m} contra ${fs}.`);
      }
      if (e.jumps) {
        const n = e.jumps;
        out.push(
          n === 1
            ? t`Salta para mais 1 inimigo, com o dano inteiro.`
            : t`Salta para mais ${n} inimigos, com o dano inteiro.`,
        );
      }
      if (e.shieldAtk) {
        const p = pct(e.shieldAtk);
        out.push(
          e.shieldAtk === 1
            ? t`Soma a DEF do seu escudo ao ataque do golpe.`
            : t`Soma ${p} da DEF do seu escudo ao ataque do golpe.`,
        );
      }
      if (e.back) {
        const p = pct(e.back);
        out.push(
          t`O salto que não acha outro inimigo volta ao alvo principal com ${p} da força.`,
        );
      }
      return out;
    }
    case "dot": {
      const per = scaled(e.coefPerSec, e.element, d);
      const el = elementName(e.element);
      const dur = secs(e.durationMs);
      const where = scopeWhere(e.targets);
      out.push(
        e.poison
          ? t`Veneno por ${dur}: ${per} de dano ${el} por segundo ${where}.`
          : e.kind === "queimadura"
            ? t`Queimando por ${dur}: ${per} de dano ${el} por segundo ${where}.`
            : t`Dano contínuo por ${dur}: ${per} de dano ${el} por segundo ${where}.`,
      );
      if (d) {
        const total = num(e.coefPerSec * skillPower(d) * (e.durationMs / 1000));
        out.push(t`≈ ${total} no total, em cada inimigo atingido.`);
      }
      if (e.stacks && e.stacks > 1) {
        const n = e.stacks;
        out.push(t`Acumula até ${n} vezes no mesmo alvo.`);
      }
      if (e.tickStun && e.tickStun.chance > 0) {
        const c = pct(e.tickStun.chance);
        const sd = secs(e.tickStun.durationMs);
        out.push(
          t`A cada segundo, ${c} de chance de atordoar lacaios e elites por ${sd}.`,
        );
      }
      if (e.selfHealPctMaxHpPerSec) {
        const p = pct(e.selfHealPctMaxHpPerSec);
        out.push(
          t`Enquanto queima, cada inimigo atingido cura você em ${p} da vida máxima por segundo.`,
        );
      }
      if (e.leech) {
        const p = pct(e.leech);
        out.push(t`${p} de cada tique cura o aliado com menos vida.`);
      }
      if (e.spread) {
        const n = e.spread;
        out.push(
          n === 1
            ? t`Pega também em mais 1 inimigo.`
            : t`Pega também em mais ${n} inimigos.`,
        );
      }
      if (e.perSpend)
        out.push(t`Este dano contínuo também vale por ponto gasto.`);
      if (e.upfront) {
        const p = pct(e.upfront);
        out.push(
          e.upfront >= 1
            ? t`Ao pegar, o alvo sofre na hora o total do efeito; depois ele corre inteiro.`
            : t`Ao pegar, o alvo sofre na hora ${p} do total do efeito; depois ele corre inteiro.`,
        );
      }
      if (e.end) {
        const a = scaled(e.end.coef, e.element, d);
        if (e.end.state) {
          const name = stateName(e.end.state);
          out.push(
            t`Quando acaba, cada inimigo com a marca ${name} sofre ${a} de dano ${el}.`,
          );
        } else
          out.push(
            t`Quando acaba, cada inimigo atingido sofre ${a} de dano ${el}.`,
          );
      }
      return out;
    }
    case "cura": {
      const parts: string[] = [];
      if (e.coefMatk) parts.push(matkPart(e.coefMatk, d));
      if (e.pctMaxHp) {
        const p = pct(e.pctMaxHp);
        parts.push(t`${p} da vida máxima`);
      }
      if (e.pctCasterMaxHp) {
        // A vida máxima é a sua, não a de quem recebe: com o herói, o número sai pronto.
        if (d) parts.push(`≈ ${num(e.pctCasterMaxHp * d.hp)}`);
        else {
          const p = pct(e.pctCasterMaxHp);
          parts.push(t`${p} da sua vida máxima`);
        }
      }
      const amount = parts.join(" + ");
      out.push(
        e.target === "grupo"
          ? t`Cura o grupo todo: ${amount}.`
          : e.target === "proprio"
            ? t`Cura você: ${amount}.`
            : t`Cura um aliado: ${amount}.`,
      );
      if (e.jumps) {
        const n = e.jumps;
        out.push(
          n === 1
            ? t`Salta para mais 1 aliado, o de menos vida.`
            : t`Salta para mais ${n} aliados, os de menos vida.`,
        );
      }
      if (e.noBonus) out.push(t`Esta cura não usa os seus bônus de cura.`);
      return out;
    }
    case "hot": {
      const parts: string[] = [];
      if (e.coefMatkPerSec) parts.push(matkPart(e.coefMatkPerSec, d));
      if (e.pctMaxHpPerSec) {
        const p = pct(e.pctMaxHpPerSec);
        parts.push(t`${p} da vida máxima`);
      }
      const amount = parts.join(" + ");
      const dur = secs(e.durationMs);
      out.push(
        e.target === "grupo"
          ? t`Cura contínua no grupo todo por ${dur}: ${amount} por segundo.`
          : t`Cura contínua em um aliado por ${dur}: ${amount} por segundo.`,
      );
      if (e.stacks && e.stacks > 1) {
        const n = e.stacks;
        out.push(t`Acumula até ${n} vezes no mesmo aliado.`);
      }
      if (e.delayMs) {
        const wait = secs(e.delayMs);
        out.push(t`Só começa a curar depois de ${wait}.`);
      }
      if (e.reseed) {
        const p = pct(e.reseed);
        out.push(
          t`Ao acabar, ou ao ser colhida, pula para o herói com menos vida com ${p} da duração; a que pulou não pula de novo.`,
        );
      }
      return out;
    }
    case "escudo": {
      const parts: string[] = [];
      if (e.coefMatk) parts.push(matkPart(e.coefMatk, d));
      if (e.pctMaxHp) {
        // Em você, a vida máxima é a sua: o número sai pronto.
        if (d && e.target === "proprio")
          parts.push(`≈ ${num(e.pctMaxHp * d.hp)}`);
        else {
          const p = pct(e.pctMaxHp);
          parts.push(t`${p} da vida máxima`);
        }
      }
      const amount = parts.join(" + ");
      const dur = secs(e.durationMs);
      out.push(
        e.target === "proprio"
          ? t`Escudo de ${amount} em você por ${dur}.`
          : e.target === "grupo"
            ? t`Escudo de ${amount} em cada um do grupo por ${dur}.`
            : e.target === "alvo-do-chefe"
              ? t`Escudo de ${amount} em quem o chefe estiver atacando, por ${dur}.`
              : t`Escudo de ${amount} em um aliado por ${dur}.`,
      );
      if (e.follow)
        out.push(
          t`Fora do aviso do Golpe Pesado, vai no aliado que a regra de uso escolher.`,
        );
      if (e.heavyMult && e.heavyMult !== 1) {
        const m = times(e.heavyMult);
        out.push(t`Contra o Golpe Pesado do chefe, o escudo vale ${m}.`);
      }
      return out;
    }
    case "escudoDeMana": {
      const dur = secs(e.durationMs);
      const p = pct(e.pct);
      out.push(
        t`Por ${dur}, ${p} do dano que você recebe sai da mana em vez da vida.`,
      );
      if (e.ally) {
        const a = pct(e.ally);
        out.push(
          t`Enquanto dura, ${a} de cada golpe no aliado com menos vida também sai da sua mana.`,
        );
      }
      if (e.burst) {
        const b = pct(e.burst);
        out.push(
          e.burst === 1
            ? t`Quando acaba, a mana que o escudo gastou vira dano em todos os inimigos.`
            : t`Quando acaba, ${b} da mana que o escudo gastou vira dano em todos os inimigos.`,
        );
      }
      return out;
    }
    case "buff": {
      const dur = secs(e.durationMs);
      const what = buffText(e.stat, e.value, res);
      if (e.aura)
        out.push(
          e.target === "grupo"
            ? e.excludeCaster
              ? t`Bônus nos aliados enquanto você estiver de pé: ${what}.`
              : t`Bônus no grupo todo enquanto você estiver de pé: ${what}.`
            : e.target === "aliado"
              ? t`Bônus no herói mais visado enquanto você estiver de pé: ${what}.`
              : t`Bônus em você enquanto estiver de pé: ${what}.`,
        );
      else
        out.push(
          e.target === "grupo"
            ? e.excludeCaster
              ? t`Bônus nos aliados por ${dur}: ${what}.`
              : t`Bônus no grupo todo por ${dur}: ${what}.`
            : e.target === "aliado"
              ? e.pick === "maiorDano"
                ? t`Bônus no aliado que mais causa dano por ${dur}: ${what}.`
                : e.pick === "tanque"
                  ? t`Bônus no tanque por ${dur}: ${what}.`
                  : t`Bônus no herói mais visado por ${dur}: ${what}.`
              : t`Bônus em você por ${dur}: ${what}.`,
        );
      if (e.requires === "duasMaos") out.push(t`Só com arma de duas mãos.`);
      if (e.vsState) {
        const name = stateName(e.vsState);
        out.push(t`Só vale contra alvo com a marca ${name}.`);
      }
      return out;
    }
    case "debuff": {
      const dur = secs(e.durationMs);
      const most = e.max;
      // Com teto (a Lança Tripla): o alvo primeiro, depois os outros até completar.
      const whom = most ? t`até ${most} inimigos` : scopeWhom(e.targets);
      // Só no chefe (Armadilha de Gelo: os lacaios ficam presos, o chefe só fica mais lento).
      if (e.value <= 0) {
        if (e.bossValue && e.bossValue > 0) {
          const b = debuffText(e.stat, e.bossValue);
          out.push(t`Enfraquece o chefe por ${dur}: ${b}.`);
        }
        return out;
      }
      const what = debuffText(e.stat, e.value);
      out.push(t`Enfraquece ${whom} por ${dur}: ${what}.`);
      if (e.bossValue !== undefined && e.bossValue !== e.value) {
        if (e.bossValue <= 0) out.push(t`Não pega no chefe.`);
        else {
          const b = debuffText(e.stat, e.bossValue);
          out.push(t`No chefe: ${b}.`);
        }
      }
      return out;
    }
    case "atordoar": {
      const dur = secs(e.durationMs);
      const max = e.max;
      const whom = max
        ? max === 1
          ? t`1 inimigo`
          : t`até ${max} inimigos`
        : scopeWhom(e.targets);
      if (e.chance !== undefined && e.chance < 1) {
        const c = pct(e.chance);
        out.push(t`${c} de chance de atordoar ${whom} por ${dur}.`);
      } else out.push(t`Atordoa ${whom} por ${dur}.`);
      return out;
    }
    case "provocar": {
      const dur = secs(e.durationMs);
      if (e.to === "tanque")
        out.push(
          e.scope === "sala"
            ? t`Vira a sala inteira para o tanque por ${dur}; sem tanque de pé, para você.`
            : t`Vira o alvo para o tanque por ${dur}; sem tanque de pé, para você.`,
        );
      else
        out.push(
          e.scope === "sala"
            ? t`Provoca a sala inteira por ${dur}: todos passam a atacar você.`
            : t`Provoca o alvo por ${dur}: ele passa a atacar você.`,
        );
      if (e.minions) out.push(t`Não pega no chefe.`);
      return out;
    }
    case "cortaAmeaca": {
      const p = pct(e.pct);
      out.push(t`Corta ${p} da sua ameaça: os monstros tendem a largar você.`);
      return out;
    }
    case "devocao": {
      // D66: o motor limita o desvio a 90% (o aliado sempre leva alguma parte).
      const p = pct(Math.min(0.9, e.pct));
      const dur = secs(e.durationMs);
      const min = pct(e.minHpPct);
      out.push(
        e.single
          ? t`Por ${dur}, ${p} do dano que os monstros causam no aliado não tanque com menos vida vem para você, com as suas defesas, o seu bloqueio e o seu escudo.`
          : t`Por ${dur}, ${p} do dano que os monstros causam em cada aliado que não é tanque vem para você, com as suas defesas, o seu bloqueio e o seu escudo.`,
      );
      out.push(
        t`Para de desviar enquanto você estiver abaixo de ${min} da vida.`,
      );
      if (e.resourceChance) {
        const c = pct(e.resourceChance);
        const r = resName(res);
        out.push(t`Cada golpe desviado tem ${c} de chance de dar 1 de ${r}.`);
      }
      if (e.blockHeal) {
        const h = pct(e.blockHeal);
        out.push(
          t`O protegido cura ${h} do que o seu bloqueio tira dos golpes desviados.`,
        );
      }
      return out;
    }
    case "estado": {
      const name = stateName(e.state);
      const most = e.max;
      if (e.durationMs > 0) {
        const dur = secs(e.durationMs);
        out.push(
          e.targets === "area"
            ? most
              ? t`Marca até ${most} inimigos por ${dur}: ${name}.`
              : t`Marca todos os inimigos por ${dur}: ${name}.`
            : t`Marca o alvo por ${dur}: ${name}.`,
        );
      } else
        out.push(
          e.targets === "area"
            ? t`Enquanto dura, marca todos os inimigos: ${name}.`
            : t`Enquanto dura, marca o alvo: ${name}.`,
        );
      if (e.healPct) {
        const p = pct(e.healPct);
        out.push(
          t`Bater num inimigo com a sua marca cura você em ${p} da vida máxima, no máximo uma vez por segundo.`,
        );
      }
      return out;
    }
    case "sacrificio": {
      const p = pct(e.pctMaxHp);
      out.push(t`Você perde ${p} da própria vida máxima (não mata).`);
      return out;
    }
    case "reviver": {
      const p = pct(e.hpPct);
      out.push(t`Revive um aliado caído com ${p} da vida.`);
      out.push(...comebackLines(e));
      return out;
    }
    case "anjo": {
      const p = pct(e.hpPct);
      const dur = secs(e.durationMs);
      out.push(
        e.group
          ? t`Por ${dur}, o primeiro golpe que mataria alguém do grupo o deixa com ${p} da vida.`
          : t`Marca um aliado por ${dur}: o golpe que o mataria nesse tempo o deixa com ${p} da vida e gasta a marca.`,
      );
      out.push(...comebackLines(e));
      return out;
    }
    case "purificar": {
      const n = e.count;
      const base =
        e.target === "grupo"
          ? n === 1
            ? t`Tira 1 efeito ruim de cada um do grupo`
            : t`Tira ${n} efeitos ruins de cada um do grupo`
          : n === 1
            ? t`Tira 1 efeito ruim de um aliado`
            : t`Tira ${n} efeitos ruins de um aliado`;
      if (e.everyMs && e.durationMs) {
        const every = secs(e.everyMs);
        const dur = secs(e.durationMs);
        out.push(t`${base}, a cada ${every} durante ${dur}.`);
      } else out.push(`${base}.`);
      if (e.chance !== undefined && e.chance < 1) {
        const c = pct(e.chance);
        out.push(t`${c} de chance de funcionar.`);
      }
      if (e.healPct) {
        const h = pct(e.healPct);
        out.push(
          t`Cada efeito tirado cura ${h} da vida máxima de quem o tinha.`,
        );
      }
      if (e.resource) {
        const v = num(e.resource);
        const r = resName(res);
        out.push(t`Cada efeito tirado dá ${v} de ${r}.`);
      }
      if (e.immuneMs) {
        const dur = secs(e.immuneMs);
        out.push(t`Quem foi purificado fica imune ao mesmo efeito por ${dur}.`);
      }
      if (e.returns) {
        const per = scaled(e.returns.coefPerSec, "sagrado", d);
        const dur = secs(e.returns.durationMs);
        out.push(
          t`Cada efeito tirado volta para quem o pôs: ${per} de dano sagrado por segundo, por ${dur}.`,
        );
      }
      return out;
    }
    case "recurso": {
      const r = resName(res);
      if (e.value > 0) {
        const v = num(e.value);
        out.push(t`Dá ${v} de ${r}.`);
      }
      if (e.durationMs) {
        const dur = secs(e.durationMs);
        out.push(t`Por ${dur}, nada gasta ${r}.`);
      }
      return out;
    }
    case "espinhos": {
      const amount = matkPart(e.coefMatk, d);
      const dur = secs(e.durationMs);
      if (e.aura)
        out.push(
          e.target === "grupo"
            ? t`Enquanto você estiver de pé, quem bater em um herói leva ${amount} em dano mágico, no máximo uma vez por segundo por protegido.`
            : t`Enquanto você e o protegido estiverem de pé, quem bater no herói mais visado leva ${amount} em dano mágico, no máximo uma vez por segundo.`,
        );
      else
        out.push(
          e.target === "grupo"
            ? t`Por ${dur}, quem bater em um herói leva ${amount} em dano mágico, no máximo uma vez por segundo por protegido.`
            : t`Por ${dur}, quem bater no herói mais visado leva ${amount} em dano mágico, no máximo uma vez por segundo.`,
        );
      if (e.all)
        out.push(t`O retorno pega todos os inimigos que miram o protegido.`);
      if (e.healCoef) {
        const h = matkPart(e.healCoef, d);
        out.push(
          t`Cada golpe sofrido cura o protegido em ${h}, no máximo uma vez por segundo.`,
        );
      }
      if (e.guard) {
        const g = minus(e.guard);
        out.push(t`O protegido sofre ${g} de dano.`);
      }
      if (e.threat) {
        const th = plus(e.threat);
        out.push(t`O protegido gera ${th} de ameaça.`);
      }
      out.push(t`A ameaça do retorno é do protegido.`);
      return out;
    }
    case "colheita": {
      const p = pct(e.mult);
      out.push(
        e.onlyDots
          ? t`Os seus DoTs entregam de uma vez ${p} do que ainda faltava, e acabam.`
          : t`As suas curas contínuas e os seus DoTs entregam de uma vez ${p} do que ainda faltava, e acabam.`,
      );
      if (!e.onlyDots)
        out.push(
          t`A cura só é colhida em quem a aproveita; a que fica segue curando.`,
        );
      out.push(
        t`Só colhe o efeito que ainda tem pelo menos metade do tempo pela frente.`,
      );
      if (e.replant) {
        const c = pct(e.replant.chance);
        const q = pct(e.replant.pct);
        out.push(
          t`Cada efeito colhido tem ${c} de chance de voltar com ${q} da duração.`,
        );
      }
      return out;
    }
    case "sementes": {
      const n = e.count;
      const above = pct(e.above);
      const amount = matkPart(e.coefMatk, d);
      const dur = secs(e.durationMs);
      out.push(
        t`Por ${dur}, os próximos ${n} golpes que tirarem mais de ${above} da vida de um herói curam esse herói em ${amount}.`,
      );
      return out;
    }
    case "estendeDots": {
      const more = secs(e.ms);
      out.push(
        e.kind === "veneno"
          ? t`Estica em ${more} os seus venenos que estão no alvo (por ponto gasto, na skill de gasto variável).`
          : t`Estica em ${more} o seu dano contínuo que está no alvo (por ponto gasto, na skill de gasto variável).`,
      );
      return out;
    }
    case "copiaDots": {
      out.push(
        e.kind === "veneno"
          ? t`Copia nos outros inimigos os seus venenos que estão no alvo, com o tempo que falta.`
          : t`Copia nos outros inimigos o seu dano contínuo que está no alvo, com o tempo que falta.`,
      );
      return out;
    }
    case "purga": {
      const p = pct(Math.min(1, e.pct));
      out.push(t`Apaga ${p} da dívida do Dano Adiado.`);
      if (e.healPct) {
        const h = pct(e.healPct);
        out.push(t`${h} do que apagou vira cura em você.`);
      }
      if (e.burstPct) {
        const b = pct(e.burstPct);
        out.push(t`${b} do que apagou vira dano físico em todos os inimigos.`);
      }
      return out;
    }
    case "interpor": {
      const dur = secs(e.durationMs);
      const cut = minus(Math.min(0.9, e.cut));
      const n = e.hits;
      out.push(
        n > 1
          ? t`Por ${dur}, os próximos ${n} golpes mirados num aliado que não é tanque vêm para você, com ${cut}.`
          : t`Por ${dur}, o próximo golpe mirado num aliado que não é tanque vem para você, com ${cut}.`,
      );
      out.push(
        e.dodge
          ? t`Você pode esquivar do golpe desviado.`
          : t`O golpe desviado não é esquivado; o golpe em todos e o dano contínuo não são desviados.`,
      );
      if (e.allyDamage) {
        const more = plus(e.allyDamage);
        const allyDur = secs(e.allyMs ?? 0);
        out.push(t`O aliado protegido causa ${more} de dano por ${allyDur}.`);
      }
      if (e.counter) {
        const a = scaled(e.counter, "fisico", d);
        out.push(t`Você devolve ${a} de dano físico em quem bateu.`);
      }
      return out;
    }
    case "serenidade": {
      const dur = secs(e.durationMs);
      const r = resName(res);
      out.push(
        t`Por ${dur}, nada gasta ${r} e todo golpe sofrido vira dívida do Dano Adiado inteiro.`,
      );
      if (e.purge) {
        const p = pct(e.purge);
        out.push(t`Ao acabar, apaga ${p} da dívida.`);
      }
      if (e.paySeconds) {
        const s = e.paySeconds;
        out.push(t`A dívida posta enquanto dura é paga em ${s} s.`);
      }
      return out;
    }
    case "pocao": {
      const v = pct(e.mult);
      out.push(
        e.target === "grupo"
          ? t`Arremessa 1 poção de vida do seu estoque: ${v} do valor dela em cada um do grupo.`
          : t`Arremessa 1 poção de vida do seu estoque no aliado que mais precisa: ${v} do valor dela, sem usar a recarga de poção de quem recebe.`,
      );
      if (e.hot) {
        // No grupo inteiro a recuperação vai pela metade (a regra do motor).
        const per = pct(
          e.hot.pctMaxHpPerSec * (e.target === "grupo" ? 0.5 : 1),
        );
        const dur = secs(e.hot.durationMs);
        out.push(
          t`Quem recebe recupera ${per} da vida máxima por segundo por ${dur}.`,
        );
      }
      if (e.manaPct) {
        const m = pct(e.manaPct);
        out.push(t`Quem recebe recupera ${m} da mana.`);
      }
      if (e.resetPotion)
        out.push(t`A recarga de poção de quem recebe volta a zero.`);
      out.push(t`Sem poção de vida no estoque, não sai.`);
      return out;
    }
    case "catalisar": {
      if (e.accel) {
        const x = times(e.accel.mult);
        const dur = secs(e.accel.ms);
        // Com `allies`, o bônus inteiro é só dos DoTs de quem lança (D110).
        const share = e.accel.allies ?? 1;
        if (share < 1) {
          const more = plus((e.accel.mult - 1) * share);
          out.push(
            t`Por ${dur}, os seus danos contínuos no alvo valem ${x} e os dos aliados, ${more}.`,
          );
        } else
          out.push(
            t`Por ${dur}, os danos contínuos no alvo, de qualquer herói, valem ${x}.`,
          );
      } else {
        const p = pct(e.pct);
        out.push(
          e.consume
            ? t`Os danos contínuos no alvo, de qualquer herói, causam na hora ${p} do que faltava e acabam.`
            : t`Os danos contínuos no alvo, de qualquer herói, causam na hora ${p} do que faltava e continuam.`,
        );
      }
      if (e.perState) {
        const more = plus(e.perState);
        out.push(t`${more} por estado diferente no alvo.`);
      }
      if (e.hots)
        out.push(
          t`Vale também nas curas contínuas dos aliados: adiantam a mesma fração e continuam.`,
        );
      if (e.refund) {
        const n = num(e.refund);
        const r = resName(res);
        const most = e.refundMax;
        out.push(
          most
            ? t`Devolve ${n} de ${r} por estado diferente no alvo, até ${most}.`
            : t`Devolve ${n} de ${r} por estado diferente no alvo.`,
        );
      }
      return out;
    }
    case "transmutar": {
      const p = pct(e.pct);
      const x = times(e.mult);
      out.push(
        e.target === "grupo"
          ? t`${p} da sua mana máxima vai, ${x}, dividida entre os aliados.`
          : t`${p} da sua mana máxima vai, ${x}, para o aliado com menos mana.`,
      );
      if (e.fromHp)
        out.push(
          t`Sem mana, você paga com a mesma fração da vida (não morre disso).`,
        );
      if (e.resource)
        out.push(
          t`Quem recebe ganha também recurso de classe: um quinto do teto dele, pelo menos 1.`,
        );
      if (e.recycleMs) {
        const dur = secs(e.recycleMs);
        const r = resName(res);
        out.push(
          t`Por ${dur}, cada poção bebida pelo grupo devolve 1 de ${r}.`,
        );
      }
      return out;
    }
    case "vacina": {
      const dur = secs(e.durationMs);
      out.push(
        e.target === "grupo"
          ? t`Por ${dur}, o próximo efeito negativo de chefe em cada um do grupo não pega.`
          : t`Por ${dur}, o próximo efeito negativo de chefe em quem recebeu não pega.`,
      );
      return out;
    }
    case "depois": {
      const what = e.effects
        .map((x) => effectLines(x, d, res)[0])
        .filter((l): l is string => !!l)
        .map((l) => lowerFirst(l.replace(/\.$/, "")))
        .join("; ");
      if (what) out.push(t`Ao acabar: ${what}.`);
      return out;
    }
  }
}

/** A frase de um gancho (o que a skill faz além do efeito principal); null: nada a dizer. */
export function hookLine(
  h: SkillHook,
  d: HeroStats | null,
  healing: boolean,
  res?: string,
): string | null {
  // Os efeitos do gancho: a frase principal de cada um, emendadas ("…; enfraquece o alvo…").
  const sub = (es: Effect[]) =>
    `${es
      .map((e) => effectLines(e, d, res)[0])
      .filter((l): l is string => !!l)
      .map((l) => lowerFirst(l.replace(/\.$/, "")))
      .join("; ")}.`;
  switch (h.on) {
    case "acerto": {
      if (h.chance <= 0) return null;
      const s = sub(h.effects);
      if (h.perHit && h.chance >= 1) return t`A cada golpe: ${s}`;
      if (h.chance >= 1)
        return h.spread
          ? t`Ao acertar, em outro inimigo: ${s}`
          : t`Ao acertar: ${s}`;
      const c = pct(h.chance);
      return h.spread
        ? t`Ao acertar, ${c} de chance, em outro inimigo: ${s}`
        : t`Ao acertar, ${c} de chance: ${s}`;
    }
    case "bloqueio": {
      if (h.chance <= 0) return null;
      const c = pct(h.chance);
      return t`Ao bloquear, ${c} de chance de zerar a recarga desta skill.`;
    }
    case "esquiva": {
      if (h.chance <= 0) return null;
      const c = pct(h.chance);
      const s = sub(h.effects);
      return t`Ao esquivar, ${c} de chance de contra-atacar: ${s}`;
    }
    case "bonus": {
      if (h.value <= 0) return null;
      const v = plus(h.value);
      const when =
        h.when === "3+inimigos"
          ? t`com 3 ou mais inimigos`
          : h.when === "alvoAbaixo35"
            ? t`contra alvos abaixo de 35% da vida`
            : h.when === "alvoAcima70"
              ? t`contra alvos acima de 70% da vida`
              : h.when === "aposBloqueio"
                ? t`logo depois de um bloqueio`
                : h.when === "alvoAbaixo"
                  ? (() => {
                      const p = pct(h.pct ?? 0);
                      return t`contra alvos abaixo de ${p} da vida`;
                    })()
                  : h.when === "estado"
                    ? (() => {
                        const name = stateName(h.state ?? "julgado");
                        return h.dots?.includes("sangramento")
                          ? t`em alvo sangrando ou com a marca ${name}`
                          : t`em alvo com a marca ${name}`;
                      })()
                    : h.when === "vulneravel"
                      ? t`em alvo Vulnerável (a Postura do chefe quebrada)`
                      : h.when === "repetido"
                        ? (() => {
                            const n = h.max ?? 0;
                            return t`por uso anterior desta skill na luta, até ${n} usos`;
                          })()
                        : (() => {
                            const fs = families(h.families ?? []);
                            return t`contra ${fs}`;
                          })();
      return healing ? t`${v} de cura ${when}.` : t`${v} de dano ${when}.`;
    }
    case "fluxo": {
      if (h.seconds <= 0) return null;
      const s = secs(h.seconds * 1000);
      return t`Cada acerto tira ${s} da recarga das outras skills.`;
    }
    case "danoCura": {
      if (h.pct <= 0) return null;
      const p = pct(h.pct);
      return h.target === "menorHp"
        ? t`${p} do dano causado cura o aliado com menos vida.`
        : h.target === "grupo"
          ? t`${p} do dano causado vira cura, dividida entre os heróis vivos.`
          : t`${p} do dano causado cura você.`;
    }
    case "porInimigo": {
      const r = resName(res);
      const gain = h.resource && h.resource > 0 ? num(h.resource) : null;
      if (h.healPctMaxHp <= 0)
        return gain ? t`Cada inimigo atingido dá ${gain} de ${r}.` : null;
      const p = pct(h.healPctMaxHp);
      return gain
        ? t`Cada inimigo atingido cura você em ${p} da vida máxima e dá ${gain} de ${r}.`
        : t`Cada inimigo atingido cura você em ${p} da vida máxima.`;
    }
    case "sobracura": {
      if (h.shieldPct <= 0) return null;
      const p = pct(h.shieldPct);
      return t`${p} da cura que passar do máximo vira escudo no alvo.`;
    }
    case "escudoQuebra": {
      const parts: string[] = [];
      if (h.pct > 0) {
        const p = pct(h.pct);
        parts.push(
          h.targets === "area"
            ? t`Quando o escudo quebra, ${p} do que ele absorveu vira dano sagrado em todos os inimigos.`
            : t`Quando o escudo quebra, ${p} do que ele absorveu vira dano sagrado em quem bateu.`,
        );
      }
      if (h.resource) {
        const v = num(h.resource);
        const r = resName(res);
        parts.push(t`Quando o escudo quebra, dá ${v} de ${r}.`);
      }
      return parts.length > 0 ? parts.join(" ") : null;
    }
    case "escudoDivide": {
      if (h.pct <= 0) return null;
      const p = pct(h.pct);
      return t`${p} do escudo vai também para o aliado com menos vida.`;
    }
    case "reflete": {
      if (h.pct <= 0) return null;
      const p = pct(h.pct);
      return t`Devolve ${p} do dano recebido enquanto dura.`;
    }
    case "contraGolpe": {
      if (h.coef <= 0) return null;
      const el = h.element ?? "fisico";
      const a = scaled(h.coef, el, d);
      const kind = elementName(el);
      const parts = [
        h.area
          ? t`Enquanto dura, cada bloqueio dispara ${a} de dano ${kind} em todos os inimigos`
          : h.all
            ? t`Enquanto dura, cada bloqueio devolve ${a} de dano ${kind} em todos os inimigos que estão atacando você`
            : t`Enquanto dura, cada bloqueio devolve ${a} de dano ${kind} em quem bateu`,
      ];
      if (h.stunMs) {
        const sd = secs(h.stunMs);
        parts.push(t`atordoa lacaios e elites por ${sd}`);
      }
      if (h.resource) {
        const v = num(h.resource);
        const r = resName(res);
        parts.push(t`dá ${v} de ${r}`);
      }
      if (h.impact) {
        const v = num(h.impact);
        parts.push(t`tira ${v} da Postura do chefe`);
      }
      return `${parts.join("; ")}.`;
    }
    case "manaVolta": {
      if (h.pct <= 0) return null;
      const p = pct(h.pct);
      return t`No fim, ${p} da mana gasta pelo escudo de mana volta.`;
    }
    case "recusaMorte":
      return t`Uma vez por luta, um golpe fatal deixa você com 1 de vida e solta esta skill, se ela estiver pronta.`;
    case "criticoAbaixo": {
      if (h.pct >= 1) return t`Sempre crítico.`;
      const p = pct(h.pct);
      return t`Sempre crítico em alvos abaixo de ${p} da vida.`;
    }
    case "repete": {
      if (h.pct <= 0) return null;
      const p = pct(h.pct);
      return t`Sai de novo logo depois, com ${p} do dano.`;
    }
    case "semCusto": {
      if (h.chance <= 0) return null;
      const c = pct(h.chance);
      return t`${c} de chance de não gastar mana.`;
    }
    case "gasto": {
      const r = resName(res);
      const min = num(h.min);
      const parts =
        h.effects.length > 0 ? [sub(h.effects).replace(/\.$/, "")] : [];
      if (h.impact) {
        const v = num(h.impact);
        parts.push(t`tira ${v} da Postura do chefe`);
      }
      if (parts.length === 0) return null;
      const what = parts.join("; ");
      return t`Gastando ${min} ou mais de ${r}: ${what}.`;
    }
    case "explode": {
      if (h.coef <= 0) return null;
      const a = scaled(h.coef, h.element, d);
      const kind = elementName(h.element);
      const name = stateName(h.state);
      return t`Enquanto dura, o inimigo com a marca ${name} que morre explode: ${a} de dano ${kind} nos outros.`;
    }
    case "critico": {
      if (h.resource <= 0) return null;
      const v = num(h.resource);
      const r = resName(res);
      return t`Cada crítico desta skill dá ${v} de ${r}.`;
    }
    case "abate": {
      const r = resName(res);
      if (h.reset && h.refund)
        return t`Se matar o alvo, zera a recarga e devolve o que gastou de ${r}.`;
      if (h.reset) return t`Se matar o alvo, zera a recarga.`;
      if (h.refund) return t`Se matar o alvo, devolve o que gastou de ${r}.`;
      return null;
    }
    case "alvoVulneravel": {
      if (h.resource <= 0) return null;
      const v = h.resource;
      const r = resName(res);
      return t`Em alvo Vulnerável, devolve ${v} de ${r}.`;
    }
    case "quebra":
      return t`Se quebrar a Postura do alvo, a recarga zera.`;
    case "preparo": {
      if (h.more <= 0) return null;
      const v = plus(h.more);
      return t`Com o chefe preparando um golpe anunciado, ${v} de impacto na Postura.`;
    }
    case "morteDot": {
      if (h.coef <= 0) return null;
      const a = scaled(h.coef, h.element, d);
      const kind = elementName(h.element);
      return h.kind === "queimadura"
        ? t`O inimigo que morre queimando explode: ${a} de dano ${kind} em todos os outros.`
        : t`O inimigo que morre com o dano contínuo desta skill explode: ${a} de dano ${kind} em todos os outros.`;
    }
    case "espalha": {
      const name = stateName(h.state);
      return h.src
        ? t`Em alvo com a marca ${name}, passa a marca, com o que o frasco deixou nele, para os outros inimigos que atinge.`
        : t`Em alvo com a marca ${name}, passa a marca para os outros inimigos que atinge.`;
    }
    case "derrete":
      return t`No chefe com Carapaça, conta como a quebra que a derruba.`;
  }
}

/**
 * Tudo o que a skill faz, na ordem: os efeitos, os ganchos, a ameaça e a conjuração; no fim, que
 * o chefe nunca é atordoado (quando a skill atordoa).
 */
export function skillLines(
  def: SkillDef,
  d: HeroStats | null,
  res?: string,
): string[] {
  const out = def.effects.flatMap((e) => effectLines(e, d, res));
  const healing = !def.effects.some(
    (e) => e.type === "dano" || e.type === "dot",
  );
  for (const h of def.hooks ?? []) {
    const line = hookLine(h, d, healing, res);
    if (line) out.push(line);
  }
  const r = resName(res);
  if (def.resourceDump) {
    const p = pct(def.resourceDump.perPoint);
    const above = num(def.resourceDump.above);
    const min = num(def.resourceCost ?? 0);
    out.push(
      def.resourceDump.above <= 0 && !def.resourceCost
        ? t`Zera ${r} ao sair: ${p} de dano a mais por ponto gasto.`
        : t`Zera ${r} ao sair (pede ${min}): ${p} de dano a mais por ponto acima de ${above}.`,
    );
  } else if (def.resourceSpend) {
    const min = num(def.resourceCost ?? 1);
    const max = num(def.resourceSpend.max);
    out.push(
      t`Gasta de ${min} a ${max} de ${r}: o dano direto e a cura valem por ponto gasto.`,
    );
  } else if (def.resourceCost) {
    const v = num(def.resourceCost);
    out.push(t`Gasta ${v} de ${r}.`);
  }
  if (def.resourceRefresh) {
    const v = num(def.resourceRefresh);
    out.push(
      t`Com ${v} de ${r}, gasta e sai na hora: não espera a recarga nem entra nela.`,
    );
  }
  if (def.resourceEmpower) {
    const v = num(def.resourceEmpower.cost);
    const b = plus(def.resourceEmpower.bonus);
    out.push(
      t`Com ${v} de ${r}, gasta e sai fora da recarga global: a cura e o escudo desta skill valem ${b}.`,
    );
  }
  if (def.charges && def.charges > 1) {
    const n = def.charges;
    out.push(
      t`${n} cargas: cada uma recarrega no tempo da recarga, uma depois da outra.`,
    );
  }
  if (def.resourceGain) {
    const v = num(def.resourceGain);
    out.push(t`Dá ${v} de ${r} ao sair.`);
  }
  if (def.impact) {
    const v = num(def.impact);
    out.push(t`Tira ${v} da Postura do chefe.`);
  }
  if (def.vulnerable?.ready)
    out.push(
      t`Quando a Postura de um inimigo quebra, a recarga desta skill zera.`,
    );
  if (def.vulnerable?.instant)
    out.push(t`Em alvo Vulnerável, sai sem conjuração.`);
  if (def.vulnerable?.free)
    out.push(
      t`A primeira em cada janela de alvo Vulnerável sai sem gastar o recurso da classe.`,
    );
  if (def.needsAlly)
    out.push(t`É para os outros: sem outro herói vivo no grupo, não sai.`);
  if (def.school) {
    const el = schoolName(def.school);
    out.push(t`Elemento: ${el}.`);
  }
  if (def.autoCast) {
    const p = pct(def.autoCast.hpBelow);
    const cd = secs(def.autoCast.cooldownMs);
    out.push(
      t`Sai sozinha, sem custo e fora da vez, quando a sua vida cai abaixo de ${p} (no máximo uma vez a cada ${cd}).`,
    );
  }
  if (def.opener) {
    if (def.opener.auto)
      out.push(
        t`No começo de cada sala sai sozinha, sem custo de mana e fora da vez.`,
      );
    // O que só a primeira de cada sala faz: a frase principal de cada efeito, emendadas.
    const first = (def.opener.effects ?? [])
      .map((e) => effectLines(e, d, res)[0])
      .filter((l): l is string => !!l)
      .map((l) => lowerFirst(l.replace(/.$/, "")));
    if (def.opener.impact) {
      const v = num(def.opener.impact);
      first.push(t`tira ${v} da Postura do chefe`);
    }
    if (first.length > 0) {
      const what = first.join("; ");
      out.push(t`Na primeira vez em cada sala, também: ${what}.`);
    }
  }
  if (def.threatMult && def.threatMult !== 1) {
    const m = times(def.threatMult);
    out.push(t`Gera ${m} de ameaça: o monstro tende a mirar você.`);
  }
  if (def.castMs) {
    const c = secs(def.castMs);
    out.push(t`Conjuração de ${c}: o efeito cai depois desse tempo.`);
  }
  const stuns =
    def.effects.some(
      (e) =>
        e.type === "atordoar" ||
        (e.type === "dot" && (e.tickStun?.chance ?? 0) > 0),
    ) ||
    (def.hooks ?? []).some(
      (h) =>
        (h.on === "acerto" || h.on === "esquiva") &&
        h.chance > 0 &&
        h.effects.some((e) => e.type === "atordoar"),
    ) ||
    (def.hooks ?? []).some((h) => h.on === "contraGolpe" && !!h.stunMs) ||
    (def.hooks ?? []).some(
      (h) => h.on === "gasto" && h.effects.some((e) => e.type === "atordoar"),
    ) ||
    (def.opener?.effects ?? []).some((e) => e.type === "atordoar");
  if (stuns) out.push(t`O chefe nunca é atordoado.`);
  return out;
}

/** Quanto dura o efeito mais longo (para a linha de cima do detalhe); 0: instantânea. */
export function longestEffectMs(def: SkillDef): number {
  let ms = 0;
  for (const e of def.effects)
    if ("durationMs" in e && typeof e.durationMs === "number")
      ms = Math.max(ms, e.durationMs);
  return ms;
}

/** O ícone de uma skill pelo que ela faz (o primeiro efeito do conteúdo). */
export function skillIcon(cls: ClassId, id: string): string {
  const s = skillInfoOf(cls, id);
  const e = s?.effects[0];
  if (!e) return "star";
  // A magia com elemento (o kit do Mago): o ícone é o do elemento, no dano e no dano contínuo.
  const school =
    s && "school" in s ? (s.school as School | undefined) : undefined;
  if (school && (e.type === "dano" || e.type === "dot"))
    return school === "gelo"
      ? "ac_unit"
      : school === "arcano"
        ? "auto_awesome"
        : "local_fire_department";
  switch (e.type) {
    case "dano": {
      const el = e.parts[0]?.element;
      if (el === "sagrado") return "flare";
      if (el === "magico")
        return cls === "druida"
          ? "eco"
          : cls === "padre"
            ? "flare"
            : "local_fire_department";
      if (e.targets === "area") return "cyclone";
      if (cls === "monge") return "front_hand";
      return cls === "cacador" ? "north_east" : "swords";
    }
    case "dot":
      return e.poison
        ? "science"
        : e.element === "magico"
          ? "whatshot"
          : "water_drop";
    case "cura":
      return "healing";
    case "hot":
      return "spa";
    case "escudo":
    case "escudoDeMana":
      return "shield";
    case "buff":
      return "trending_up";
    case "debuff":
      return "trending_down";
    case "provocar":
      return "campaign";
    case "atordoar":
      return "flash_on";
    case "reviver":
      return "favorite";
    case "purificar":
      return "water_drop";
    case "cortaAmeaca":
      return "visibility_off";
    case "devocao":
      return "link";
    case "recurso":
      return "bolt";
    case "estado":
      return "gavel";
    case "purga":
      return "air";
    case "interpor":
      return "shield_person";
    case "serenidade":
      return "self_improvement";
    case "pocao":
      return "medication_liquid";
    case "catalisar":
      return "bubble_chart";
    case "transmutar":
      return "swap_vert";
    case "vacina":
      return "vaccines";
  }
  return "star";
}
