import assert from "node:assert/strict";
import test from "node:test";

import {
  type BuildCaps,
  CAPABILITIES,
  bossAsks,
  dungeonAsks,
  fighterCapabilities,
  kitCapabilities,
  memberCaps,
  partyReadiness,
} from "./capabilities.ts";
import type { ClassId } from "./content.ts";
import { DUNGEONS } from "./dungeons/catalog.ts";
import { balance as B } from "./formulas.ts";
import { createMonsters } from "./monsters/generate.ts";
import { limitFighter } from "./sim/calibration.ts";
import { KITS_V2 } from "./skills/v2/index.ts";

// D98 (Fase 4 do rework): as capacidades que o chefe pede e o que a build ativa entrega.

const M = createMonsters(B);
const L = 300;
const caps = (cls: ClassId, plan: string): BuildCaps =>
  memberCaps(limitFighter(cls, L, { plan }, B), B);
const asksOf = (id: string) => dungeonAsks(DUNGEONS.find((d) => d.id === id)!, B, M);

/**
 * A tabela revista contra a matriz do GDD §4 (04/12/2026): o que cada build recomendada entrega,
 * só das capacidades que alguma mecânica pede, e a assinatura que ela leva num slot. Mudou uma
 * ficha ou um plano? Rode `_fase3-ferramentas/capacidades.mts`, confira e atualize aqui.
 */
const REVIEWED: [ClassId, string, string, string | null][] = [
  ["guerreiro", "bastiao-de-masmorra", "aguentar proteger", "impeto"],
  ["guerreiro", "berserker-solo", "aguentar controlar quebrar", null],
  ["guerreiro", "quebrador", "aguentar controlar quebrar recursos", "impeto"],
  ["paladino", "egide-de-regiao", "aguentar proteger interceptar sustentar controlar", "guarda"],
  ["paladino", "juiz-de-escudo", "aguentar sustentar controlar", null],
  ["paladino", "juiz-solo", "sustentar controlar", null],
  ["paladino", "hospitalario", "proteger sustentar resgatar controlar", "guarda"],
  ["padre", "luz-de-masmorra", "aguentar proteger sustentar resgatar purificar controlar", "guarda"],
  // D121: sem interceptar. A build leva a Égide de Luz, e a Palavra de Proteção só segue o aliado
  // fora de chefe.
  ["padre", "resguardo", "aguentar proteger sustentar resgatar purificar", "guarda"],
  ["padre", "inquisidor-solo", "aguentar sustentar resgatar controlar", null],
  ["druida", "bosque", "sustentar recursos", "impeto"],
  ["druida", "espinheiro-solo", "sustentar controlar", null],
  ["druida", "guardiao-de-regiao", "interceptar sustentar controlar quebrar", "impeto"],
  ["assassino", "envenenador", "proteger controlar", "guarda"],
  ["assassino", "carrasco", "quebrar", null],
  ["assassino", "duelista-solo", "", null],
  ["cacador", "batedor", "controlar", "exposicao"],
  ["cacador", "armadilheiro-solo", "controlar quebrar", "exposicao"],
  ["cacador", "atirador-de-elite", "", "exposicao"],
  ["mago", "arcanista", "controlar recursos", "impeto"],
  ["mago", "piromante", "controlar", "impeto"],
  ["mago", "criomante-solo", "controlar quebrar", null],
  // Fase 5 (D101): a Montanha só aguenta (não protege ninguém: a fraqueza declarada da ficha); o
  // Guarda-Costas troca isso por tirar o golpe mirado do aliado.
  ["monge", "montanha", "aguentar", "exposicao"],
  ["monge", "vendaval-solo", "controlar quebrar", null],
  ["monge", "guarda-costas", "interceptar controlar quebrar", "exposicao"],
  // Fase 5 (D102): o Boticário sustenta e resgata com a poção (sem escudo: não protege nem
  // intercepta); o Corrosivo troca isso por Carapaça derretida (o Derreter), área e mana.
  ["alquimista", "boticario", "sustentar resgatar purificar", "exposicao"],
  ["alquimista", "corrosivo", "controlar quebrar recursos", "exposicao"],
  ["alquimista", "bombardeiro-solo", "controlar recursos", "exposicao"],
];

test("D98: o que cada build recomendada entrega (tabela revista) e a assinatura no slot", () => {
  const plans = Object.entries(KITS_V2).flatMap(([cls, kit]) =>
    kit.plans.map((p) => `${cls}/${p.id}`),
  );
  assert.deepEqual(
    REVIEWED.map(([cls, plan]) => `${cls}/${plan}`).sort(),
    plans.sort(),
    "a tabela cobre todas as builds recomendadas",
  );
  for (const [cls, plan, have, signature] of REVIEWED) {
    const got = fighterCapabilities(limitFighter(cls, L, { plan }, B));
    assert.equal(got.have.join(" "), have, `${cls}/${plan}`);
    assert.equal(got.signature ?? null, signature, `${cls}/${plan}: assinatura`);
  }
});

test("D98: o kit da classe cobre tudo o que uma build recomendada dela entrega", () => {
  for (const [cls, plan, have] of REVIEWED) {
    const kit = kitCapabilities(cls, B);
    for (const c of have.split(" ").filter(Boolean))
      assert.ok(kit.includes(c as (typeof CAPABILITIES)[number]), `${cls}/${plan}: ${c} fora do kit`);
    const m = caps(cls, plan);
    assert.ok(
      m.kit.every((c) => !m.have.includes(c)),
      `${cls}/${plan}: o que está no kit não repete o que a build tem`,
    );
  }
  // Nenhuma capacidade pedida fica sem pelo menos duas classes de hoje no kit (com o Monge e o
  // Alquimista da Fase 5 o GDD pede três).
  for (const c of CAPABILITIES) {
    const n = Object.keys(KITS_V2).filter((cls) =>
      kitCapabilities(cls as ClassId, B).includes(c),
    ).length;
    assert.ok(n >= 2, `${c}: só ${n} classe(s)`);
  }
});

test("D98: o que o chefe pede cresce com o nível (GDD §9)", () => {
  const names = (id: string) => asksOf(id).map((a) => a.mechanic);
  assert.deepEqual(names("masmorra-40"), ["golpe-pesado", "talho", "sangramento"]);
  assert.ok(names("masmorra-70").includes("marca"));
  assert.ok(!names("masmorra-70").includes("conjuracao"));
  assert.ok(names("masmorra-110").includes("conjuracao"));
  assert.ok(!names("masmorra-140").includes("carapaca"));
  assert.ok(names("masmorra-160").includes("carapaca"));
  assert.ok(!names("masmorra-190").includes("peste"));
  assert.ok(names("masmorra-210").includes("peste"));
  // O Chefe de Região também pede (o chefe dele é de outro arquétipo).
  assert.ok(names("regiao-1").length > 0);
  assert.ok(names("regiao-10").includes("peste"));
  // A saída principal vem primeiro; a Exposição também responde à Carapaça.
  const carapace = asksOf("masmorra-210").find((a) => a.mechanic === "carapaca")!;
  assert.deepEqual(carapace.answers, ["quebrar", "sustentar", "recursos"]);
  assert.equal(carapace.category, "exposicao");
  assert.deepEqual(
    bossAsks({ archetype: "chefe", level: 1, hp: 1, autoRaw: 1, attacksPerSecond: 1 }),
    [],
  );
});

test("D98: o grupo diante do chefe — tem, tem no kit, falta, e a frase de risco", () => {
  const asks = asksOf("masmorra-210");
  assert.equal(partyReadiness([undefined, undefined], asks), null, "servidor antigo");
  assert.equal(partyReadiness([caps("mago", "arcanista")], []), null, "chefe sem pedido");

  // O trio de farm: tudo coberto menos interceptar (ninguém do trio tem, nem no kit: D121) e
  // quebrar (o guerreiro tem).
  const trio = partyReadiness(
    [caps("guerreiro", "bastiao-de-masmorra"), caps("padre", "luz-de-masmorra"), caps("mago", "arcanista")],
    asks,
  )!;
  const state = (r: typeof trio, c: string) => r.asked.find((x) => x.cap === c)?.state;
  assert.deepEqual(trio.signatures, { exposicao: false, impeto: true, guarda: true });
  assert.equal(state(trio, "interceptar"), "falta");
  assert.equal(state(trio, "quebrar"), "kit");
  assert.equal(state(trio, "purificar"), "tem");
  // A Marca sem quem intercepte passa a depender de outra saída: é o risco, antes da Investida.
  assert.deepEqual(trio.risk, { mechanic: "marca", missing: "interceptar", fallback: "proteger" });

  // Sem cura nem purificação: a Marca fica sem saída nenhuma.
  const bare = partyReadiness(
    [caps("guerreiro", "berserker-solo"), caps("mago", "criomante-solo"), caps("cacador", "atirador-de-elite")],
    asks,
  )!;
  assert.equal(state(bare, "resgatar"), "falta");
  assert.equal(state(bare, "proteger"), "kit");
  assert.deepEqual(bare.risk, { mechanic: "marca", missing: "interceptar" });

  // O grupo de 5 que fecha tudo não tem frase de risco e acende as três categorias.
  const full = partyReadiness(
    [
      caps("paladino", "egide-de-regiao"),
      caps("padre", "resguardo"),
      caps("druida", "bosque"),
      caps("cacador", "batedor"),
      caps("assassino", "carrasco"),
    ],
    asks,
  )!;
  assert.deepEqual(full.signatures, { exposicao: true, impeto: true, guarda: true });
  assert.ok(full.asked.every((x) => x.state === "tem"));
  assert.equal(full.risk, undefined);

  // A Exposição responde à Carapaça mesmo sem quem quebre.
  const only: BuildCaps = { have: ["aguentar", "proteger", "interceptar", "sustentar", "resgatar", "purificar", "controlar", "recursos"], kit: [] };
  const armor = asks.filter((a) => a.mechanic === "carapaca");
  assert.deepEqual(partyReadiness([{ have: [], kit: [], signature: "exposicao" }], armor)!.risk, undefined);
  assert.deepEqual(partyReadiness([{ ...only, have: ["sustentar"] }], armor)!.risk, {
    mechanic: "carapaca",
    missing: "quebrar",
    fallback: "sustentar",
  });
});
