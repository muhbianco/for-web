import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { Rng } from "../../../rng.ts";
import { randomSource } from "../combat/fight.ts";
import type { FighterInput } from "../combat/types.ts";
import { type ClassId, CLASS_IDS } from "../content.ts";
import { type DungeonDef, DUNGEONS } from "../dungeons/catalog.ts";
import { ENGINE_VERSION, simulateRun } from "../run/simulate.ts";
import {
  FARM_TRIOS,
  LIMIT_GROUP_PARTIES,
  REGION_PARTIES,
  belowLimitFighter,
  limitFighter,
} from "./calibration.ts";

/**
 * A trava de "mesma semente, mesmo resultado" (Fase 1 do rework): uma bateria fixa de corridas —
 * sozinho, Masmorra, Região e farm; modo esperado e aleatório — resumida num hash. Refatoração,
 * gravação nova ou campo novo no resultado não podem mexer nele.
 *
 * Mudou de propósito (regra de luta, conteúdo, tabela gerada)? Suba o `ENGINE_VERSION` e regrave os
 * dois hashes: `GOLDEN_PRINT=1 node --test src/game/ot/balance/sim/golden.test.ts` imprime os novos.
 * O hash só olha os campos listados aqui, com 10 algarismos: campo novo no resultado não o muda.
 *
 * D99 (04/12/2026): o quadro ganhou `ip` (o impacto de cada herói na Postura, por segundo). O
 * resultado das corridas é o mesmo (`runs` não mudou) e o motor segue no 39; só o hash dos
 * quadros foi regravado.
 *
 * D101 (04/12/2026, motor 40): o Monge entrou. A bateria ganhou as corridas dele sozinho (ela roda
 * toda classe) e os quadros, uma Masmorra com ele de tanque. Antes de regravar, a bateria só das
 * sete classes deu os dois hashes de antes (`99108e3efd8a0b63` e `a45ba0c8ab189b14`): nada mudou
 * na luta delas.
 *
 * D102 (04/12/2026, motor 40): o Alquimista entrou, do mesmo jeito (as corridas dele sozinho e, nos
 * quadros, uma Masmorra com ele de suporte único). O motor fica no 40, que não foi publicado: a
 * bateria só das oito classes deu os dois hashes de antes (`8eb0d273f14fe616` e
 * `7034715a3d4701ba`), então nada mudou na luta delas.
 *
 * D110 (04/12/2026, motor 41): o conserto do Alquimista (o Reagente pelo tempo da arma, a poção
 * arremessada só nos outros, o teto do fogo que vira vida, a Grande Explosão só nos DoTs dele e o
 * Acelerar pela metade nos aliados). A bateria só das oito classes deu o hash de antes
 * (`8eb0d273f14fe616`) e os quadros não mudaram: só as corridas dele sozinho mexem no hash.
 *
 * D114 (08/12/2026): o quadro ganhou `vd` (a vida que saiu do inimigo Vulnerável, por segundo).
 * O resultado das corridas é o mesmo (`runs` não mudou) e o motor segue no 41; só o hash dos
 * quadros foi regravado. Sem o campo novo, os quadros dão o hash de antes (`c6571e1ea1ea59b9`).
 *
 * D116 (08/12/2026, motor 42): a Luz Sagrada do padre custa metade da mana. Das 73 corridas da
 * bateria, 11 têm a skill; no modo esperado, dano, cura, tempo e resultado são os mesmos em todas,
 * e o que muda são as poções: 946 → 796 de mana no total e uma de vida a mais num trio de farm
 * (hash `187787983649e0be`; com o custo de antes, o hash de antes, `0e8f03588389ad57`). Depois o
 * aperto foi regerado, e das 97 DGs só duas mudam, porque o trio de tanque, padre e mago aguenta
 * mais golpe com a mana que sobra: a Masmorra 40 (0,918 → 1,004) e a 70 (1,328 → 1,351). A bateria
 * tem a 70, e o hash gravado é o da tabela nova. Os quadros não mudaram: nenhuma corrida gravada
 * leva a skill nem passa por essas duas Masmorras.
 *
 * 43 (D118): a build de caçar sozinho do assassino passou a ser medida no katar, sem escudo, e o
 * golpe sozinho de 20 das 50 Caçadas foi regerado (entre −3,9% e +0,9%). Regra de luta nenhuma
 * mudou: o hash das corridas muda só pela tabela (o de antes, `21debabde92207f7`), e os quadros
 * gravados são os mesmos.
 *
 * 44 (D121): duas bifurcações do padre, a Palavra de Proteção (o escudo fica em quem o chefe mira) e
 * a Palavra de Poder (15 s, no aviso do Golpe Pesado). Nenhum herói da bateria as leva e nenhuma
 * tabela mudou: os dois hashes são os mesmos do 43.
 *
 * 45 (D124): o golpe e o Cataclismo do grupo das Caçadas foram regerados com o piso do grupo de quem
 * chega. A bateria só tem Caçada sozinho (o golpe e o tempo de quem caça sozinho não mudaram) e os
 * quadros gravados não passam por Caçada em grupo: os dois hashes são os mesmos do 43 e do 44.
 *
 * 46 (D125): o XP da Caçada com o selo não cai a cada nível do herói. Regra de luta nenhuma mudou, a
 * bateria não mede recompensa e os quadros gravados não passam por Caçada com herói dentro da janela
 * do selo: os dois hashes são os mesmos do 43 ao 45.
 *
 * 47 (D126): a mesma regra na Masmorra. As Masmorras dos quadros gravados (110 e 150) têm os heróis
 * no nível delas, onde o XP é o mesmo com a janela e sem ela: os dois hashes são os mesmos do 43 ao 46.
 *
 * 48 (D128): a Caçada 40 cobra a distância do aperto aos poucos na janela do selo. A bateria não mede
 * recompensa e os quadros gravados não passam pela Caçada 40 com herói do 50 ao 59: os dois hashes
 * são os mesmos do 43 ao 47.
 *
 * 50 (D135): a cura se prepara para o Golpe Pesado do chefe (nos segundos antes dele, o tanque que o
 * golpe deixaria quase sem vida passa à frente da emergência). É regra de luta: os dois hashes
 * mudam. Com `healBusterGuardSeconds: 0` no config, a bateria dá os dois hashes do 49
 * (`2c4256e9c3844884` e `54d6d40543031be0`). A cura contínua que conta com o golpe que vem
 * (`healHotBracesBuster`) está desligada; ligada, o hash das corridas vira `c22185426a89c7ef`.
 *
 * 51 (D136): a cura não espera render em quem o golpe que o chefe já anunciou deixaria com 5% da
 * vida ou menos. É regra de luta: os dois hashes mudam. Com `healDoomedNoWait: false` no config, a
 * bateria dá os dois hashes do 50 (`40a4d3a95b870d73` e `bfa1db68f15c1497`).
 *
 * 52 (D139): o aperto das 37 Masmorras gerado de novo com as regras de hoje (mesma régua). Nenhuma
 * regra de luta mudou: mudam os dois hashes porque a bateria joga Masmorras, e o golpe e o
 * Cataclismo de 30 delas são outros. Com a tabela de antes a bateria dá os dois hashes do 51
 * (`22eab293859a70cc` e `922b9f13b701ca62`).
 *
 * 53 (D143): o custo de mana das skills do caçador desce de ×0,89 para ×0,65. O que a luta decide
 * não muda em nenhuma das 219 corridas da bateria (resultado, tempo, dano, cura, poções de vida,
 * tiros e skills de cada herói são os mesmos); mudam os dois hashes porque eles guardam também a mana
 * que sobrou e as poções de mana bebidas. Com `classCost.cacador: 0.89` a bateria dá os dois hashes
 * do 52 (`de0a01f205c75551` e `aeb586e0326cf47a`).
 *
 * 54 (D154): o escudo maior fica. Um escudo de skill menor que o que o alvo ainda tem não entra no
 * lugar dele. Mudam os dois hashes porque a bateria joga grupos em que dois escudos de skill caem no
 * mesmo herói. Com a regra de antes (o escudo de skill sempre troca) a bateria dá os dois hashes do 53
 * (`6478f6abc2bef984` e `db56db3a7faa4206`).
 *
 * 55 (D155): a Onda de Luz (a Terceira via do Padre) só salta para aliado abaixo de metade da vida.
 * Os dois hashes são os do 54: nenhum herói da bateria veste perk, e a regra só muda a luta de quem
 * veste esse.
 *
 * 22/12/2026 (a versão segue 55): só o hash dos quadros mudou. Os efeitos passaram a levar o valor
 * (`p`), a origem do atordoamento e do estado com nome (`o`) e quem pôs (`a`) no efeito negativo do
 * herói, no escudo que veio de outro e no atordoamento: é o que a explicação do ícone escreve. Sem
 * esses campos os quadros dão o hash de antes (`0cc38670ae0c80b7`).
 */
const GOLDEN = {
  engine: 55,
  runs: "588dc74ea04f68eb",
  frames: "3780f44f58ee3902",
};

const num = (x: number): number => Number(x.toPrecision(10));
const nums = (xs: readonly number[]): number[] => xs.map(num);
const counts = (o: Record<string, number>): [string, number][] =>
  Object.entries(o)
    .map(([k, v]) => [k, num(v)] as [string, number])
    .sort((a, b) => (a[0] < b[0] ? -1 : 1));

/** A DG do tipo mais perto do nível (os ids não seguem o nível um a um). */
const dungeonAt = (kind: DungeonDef["kind"], level: number): DungeonDef =>
  DUNGEONS.filter((d) => d.kind === kind).reduce((a, b) =>
    Math.abs(b.level - level) < Math.abs(a.level - level) ? b : a,
  );

interface Case {
  dungeon: DungeonDef;
  party: FighterInput[];
  label: string;
}

const limit = (classes: readonly ClassId[], level: number, solo = false) =>
  classes.map((c) => limitFighter(c, level, { solo }));

function battery(): Case[] {
  const out: Case[] = [];
  for (const level of [40, 150, 300, 490])
    for (const cls of CLASS_IDS)
      out.push({
        dungeon: dungeonAt("cacada", level),
        party: limit([cls], dungeonAt("cacada", level).level, true),
        label: `solo ${cls}`,
      });
  for (const level of [70, 110, 290, 490])
    for (const comp of LIMIT_GROUP_PARTIES)
      out.push({
        dungeon: dungeonAt("masmorra", level),
        party: limit(comp, level),
        label: comp.join("+"),
      });
  for (const level of [100, 300, 500])
    for (const comp of REGION_PARTIES)
      out.push({
        dungeon: dungeonAt("regional", level),
        party: limit(comp, level),
        label: comp.join("+"),
      });
  for (const comp of FARM_TRIOS)
    out.push({
      dungeon: dungeonAt("masmorra", 70),
      party: comp.map((c) => belowLimitFighter(c, 70)),
      label: `farm ${comp.join("+")}`,
    });
  return out;
}

/** O que a corrida decidiu, campo a campo (nada de `JSON.stringify` do objeto inteiro). */
function digest(
  c: Case,
  mode: "esperado" | "aleatorio",
  seed: number,
): unknown {
  const r = simulateRun(
    c.dungeon,
    c.party,
    mode === "esperado"
      ? { mode }
      : { mode, random: randomSource(new Rng(seed)) },
  );
  return [
    c.dungeon.id,
    c.label,
    mode,
    seed,
    r.outcome,
    r.seconds,
    r.heroes.map((h) => [
      num(h.hp),
      num(h.mp),
      h.alive,
      h.pots,
      h.hpPots ?? null,
      h.mpPots ?? null,
      h.ammo ?? null,
      counts(h.cooldowns),
      h.revived,
      h.cheatedDeath,
    ]),
    r.rooms.map((room) => [
      room.win,
      room.seconds,
      room.deaths,
      num(room.damage),
      nums(room.enemiesLeft),
      room.kills.map((k) => [k.enemy, k.seconds, k.summoned, k.alive]),
      room.firstDeath,
      room.heroes.map((h) => [
        num(h.damage),
        num(h.autoDamage),
        num(h.healed),
        num(h.hpPct),
        h.potionsUsed,
        h.hpPotions,
        h.mpPotions,
        h.autos,
        h.alive,
        counts(h.casts),
        nums(h.threat),
      ]),
    ]),
  ];
}

const sha = (x: unknown): string =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);

test("trava: a bateria de corridas dá o mesmo resultado, campo a campo", () => {
  const all: unknown[] = [];
  for (const c of battery()) {
    all.push(digest(c, "esperado", 0));
    all.push(digest(c, "aleatorio", 20261202));
    all.push(digest(c, "aleatorio", 977));
  }
  const hash = sha(all);
  if (process.env.GOLDEN_PRINT) console.log(`runs: "${hash}" (${all.length})`);
  assert.equal(
    ENGINE_VERSION,
    GOLDEN.engine,
    "o motor mudou de versão: regrave os hashes desta trava (ver o comentário no topo)",
  );
  assert.equal(
    hash,
    GOLDEN.runs,
    "o resultado de alguma corrida mudou sem o ENGINE_VERSION subir",
  );
});

test("trava: os quadros gravados para a tela são os mesmos, byte a byte", () => {
  const frames: unknown[] = [];
  for (const [kind, comp, level, seed] of [
    ["masmorra", LIMIT_GROUP_PARTIES[0]!, 110, 7],
    ["regional", REGION_PARTIES[0]!, 300, 11],
    ["cacada", ["cacador"], 150, 13],
    // Fase 5: o Monge de tanque (a dívida do Dano Adiado vai no quadro, `dv`).
    ["masmorra", ["monge", "padre", "mago", "cacador", "assassino"], 150, 17],
    // Fase 5: o Alquimista de suporte único (a poção arremessada e a recuperação que ela deixa).
    ["masmorra", ["guerreiro", "alquimista", "mago", "cacador", "assassino"], 150, 19],
  ] as const) {
    const d = dungeonAt(kind, level);
    for (const mode of ["esperado", "aleatorio"] as const)
      frames.push(
        simulateRun(d, limit(comp, d.level, comp.length === 1), {
          mode,
          ...(mode === "aleatorio"
            ? { random: randomSource(new Rng(seed)) }
            : {}),
          record: true,
        }).frames,
      );
  }
  const hash = sha(frames);
  if (process.env.GOLDEN_PRINT) console.log(`frames: "${hash}"`);
  assert.equal(
    hash,
    GOLDEN.frames,
    "os quadros da tela mudaram sem o ENGINE_VERSION subir",
  );
});
