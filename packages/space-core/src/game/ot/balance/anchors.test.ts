import assert from "node:assert/strict";
import test from "node:test";

import { anchorClasses, CALIBRATION_ANCHORS } from "./anchors.ts";
import { CLASS_IDS, CLASSES } from "./content.ts";
import { computeMonsterRow } from "./monsters/generate.ts";
import { MONSTER_TABLE } from "./monsters/table.generated.ts";

// As âncoras da calibragem (Fase 1 do rework): quais classes fazem a tabela de monstros e as poções.

test("âncoras: cada lista só tem classe do papel certo", () => {
  const A = CALIBRATION_ANCHORS;
  for (const c of A.bossHitTanks) assert.equal(CLASSES[c].role, "tanque", c);
  for (const c of A.soloDps) assert.equal(CLASSES[c].role, "dps", c);
  assert.equal(CLASSES[A.softTarget].role, "dps");
  // O grupo do DPS de referência é a PT clássica: 1 tanque, 1 suporte e 2 de dano.
  const roles = A.partyDps.map((c) => CLASSES[c].role).sort();
  assert.deepEqual(roles, ["dps", "dps", "suporte", "tanque"]);
});

test("âncoras: quem está fora da calibragem (o druida e, da Fase 5, o monge e o alquimista)", () => {
  const inside = new Set(anchorClasses());
  const outside = CLASS_IDS.filter((c) => !inside.has(c));
  // Classe nova aparece aqui: decidir se ela ancora alguma coisa é mudança de balanceamento.
  // O Monge e o Alquimista nasceram fora (D101, D102): o mundo calibrado é o das sete, e eles são
  // medidos contra esse mundo.
  assert.deepEqual(outside, ["druida", "monge", "alquimista"]);
});

test("âncoras: a linha calculada com elas é a da tabela gerada, nos 10 algarismos gravados", () => {
  for (const L of [1, 40, 150, 300, 500]) {
    const live = computeMonsterRow(L);
    const rounded = Object.fromEntries(
      Object.entries(live).map(([k, v]) => [k, Number(v.toPrecision(10))]),
    );
    assert.deepEqual(rounded, MONSTER_TABLE[L], `nível ${L}`);
  }
});
