import assert from "node:assert/strict";
import test from "node:test";

import { type ClassId, CLASS_IDS, CLASSES, FAMILIES } from "../content.ts";
import { cannotEquip } from "../equipment.ts";
import { balance as B } from "../formulas.ts";
import { createReference } from "../reference.ts";
import { LEGACY_CLASS_IDS } from "../skills/index.ts";
import { MAX_SLOTS, skillPoints } from "../skills/tree.ts";
import { pointsSpentV2 } from "../skills/v2/build.ts";
import { KITS_V2 } from "../skills/v2/index.ts";
import { belowLimitFighter, limitFighter } from "./calibration.ts";
import {
  REFERENCE_PLANS,
  referenceBuild,
  referenceGear,
  referencePlan,
} from "./referenceBuild.ts";

// D91: o herói de referência da calibragem veste a build recomendada da classe, com a arma dela.

const CLASSES_ALL = CLASS_IDS as readonly ClassId[];
const RL = createReference(B, "limite");

test("cada classe tem a build de grupo (a primeira do kit) e a solo que o kit aponta", () => {
  for (const cls of CLASSES_ALL) {
    const kit = KITS_V2[cls]!;
    assert.equal(REFERENCE_PLANS.grupo[cls], kit.plans[0].id, `${cls}: grupo`);
    const solo = referencePlan(cls, "solo");
    if (kit.solo) assert.equal(solo.id, kit.solo, `${cls}: solo`);
    // Sem `solo` no kit (guerreiro e paladino): a de duas mãos feita para caçar sozinho.
    else assert.equal(solo.wield, "duasMaos", `${cls}: solo de duas mãos`);
  }
});

test("a arma e a mão secundária da build são as que a classe pode vestir juntas", () => {
  for (const cls of CLASSES_ALL)
    for (const role of ["grupo", "solo"] as const) {
      const plan = referencePlan(cls, role);
      const gear = referenceGear(cls, plan);
      assert.ok(
        CLASSES[cls].weapons.includes(gear.weapon),
        `${cls}/${plan.id}`,
      );
      if (plan.family) assert.equal(gear.weapon, plan.family);
      if (plan.wield === "escudo") assert.equal(gear.offhand, "escudo");
      if (plan.wield === "duasMaos") {
        assert.equal(FAMILIES[gear.weapon].hands, 2, `${cls}/${plan.id}`);
        assert.equal(gear.offhand, null, `${cls}/${plan.id}`);
      }
      const { hero } = referenceBuild(cls, 300, role, B, RL);
      assert.equal(hero.equipment.arma?.family, gear.weapon);
      assert.equal(hero.equipment.secundaria?.offhand ?? null, gear.offhand);
      for (const item of Object.values(hero.equipment))
        assert.equal(cannotEquip(hero, item, B), null, `${cls}/${plan.id}`);
    }
});

test("a build de referência gasta os pontos do job pelo plano e põe as skills dele nos slots", () => {
  for (const cls of CLASSES_ALL)
    for (const role of ["grupo", "solo"] as const)
      for (const L of [40, 150, 500]) {
        const { hero, skills, plan } = referenceBuild(cls, L, role, B, RL);
        assert.equal(skills.v, 2);
        assert.ok(skills.slots.length <= MAX_SLOTS);
        const learned = plan.slots.filter((id) => skills.ranks[id]);
        assert.deepEqual(
          skills.slots.slice(0, learned.length),
          learned,
          `${cls}/${plan.id} L${L}`,
        );
        const spent = pointsSpentV2(skills, B);
        const have = skillPoints(hero.job, B);
        assert.ok(
          spent <= have,
          `${cls}/${plan.id} L${L}: ${spent} de ${have}`,
        );
        // No topo o plano gasta tudo.
        if (L === 500) assert.equal(spent, have, `${cls}/${plan.id}`);
      }
});

test("o herói do limite e o do farm lutam com a build nova; `kit: antigo` guarda o de antes", () => {
  for (const cls of CLASSES_ALL) {
    const now = limitFighter(cls, 300, {}, B);
    const old = limitFighter(cls, 300, { kit: "antigo" }, B);
    const plan = referencePlan(cls, "grupo");
    const ids = now.skills.map((s) => s.id);
    for (const id of plan.slots) assert.ok(ids.includes(id), `${cls}: ${id}`);
    // O kit de antes continua montável (as comparações de antes e depois usam); a classe que
    // nasceu na build nova não tem um.
    assert.equal(
      old.skills.length > 0,
      LEGACY_CLASS_IDS.includes(cls),
      `${cls}: kit antigo`,
    );
    const solo = limitFighter(cls, 300, { solo: true }, B);
    for (const id of referencePlan(cls, "solo").slots)
      assert.ok(
        solo.skills.map((s) => s.id).includes(id),
        `${cls} solo: ${id}`,
      );
    const farm = belowLimitFighter(cls, 300, {}, B);
    assert.deepEqual(
      farm.skills.map((s) => s.id),
      ids,
      `${cls}: o farm usa a mesma build de grupo`,
    );
  }
});

test("`kit fora do meta` é a mesma build com os slots na ordem da ficha", () => {
  for (const cls of CLASSES_ALL) {
    const kit = KITS_V2[cls]!;
    const b = referenceBuild(cls, 500, "grupo", B, RL, {}, true);
    assert.deepEqual(
      b.skills.slots,
      kit.skills.slice(0, MAX_SLOTS).map((s) => s.id),
      cls,
    );
  }
});
