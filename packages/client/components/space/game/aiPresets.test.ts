import assert from "node:assert/strict";
import test from "node:test";

import {
  type ClassId,
  type Condition,
  type SkillDef,
  conditionSchema,
  KITS_V2,
  previewSkillV2,
} from "@muchat/space-core/game/ot/balance";

import {
  activeAiPreset,
  AI_PRESET_MAX,
  aiPresets,
  isBurst,
  skillKind,
} from "./aiPresets.ts";

// As regras de IA prontas, com nome (D94): o que cada skill oferece sai do que ela faz.

const def = (cls: ClassId, id: string): SkillDef => {
  const s = KITS_V2[cls]!.skills.find((x) => x.id === id);
  assert.ok(s, `${cls} sem a skill ${id}`);
  return previewSkillV2(s, { rank: 1 });
};
const ids = (cls: ClassId, id: string, resourceMax?: number) =>
  aiPresets(def(cls, id), resourceMax).map((p) => p.id);

test("regras prontas: toda skill das fichas tem a padrão e de uma a quatro regras que o servidor aceita", () => {
  let skills = 0;
  for (const [cls, kit] of Object.entries(KITS_V2)) {
    if (!kit) continue;
    for (const s of kit.skills) {
      skills++;
      const list = aiPresets(previewSkillV2(s, { rank: 1 }), kit.resource?.max);
      const where = `${cls} ${s.id}`;
      assert.equal(list[0]!.id, "padrao", where);
      assert.equal(list[0]!.conditions, null, where);
      assert.ok(list.length >= 2 && list.length <= AI_PRESET_MAX + 1, where);
      assert.equal(new Set(list.map((p) => p.id)).size, list.length, where);
      for (const p of list.slice(1)) {
        assert.ok(p.conditions && p.conditions.length >= 1, `${where} ${p.id}`);
        assert.ok(p.conditions.length <= 3, `${where} ${p.id}`);
        for (const c of p.conditions)
          assert.ok(
            conditionSchema.safeParse(c).success,
            `${where} ${p.id}: ${JSON.stringify(c)}`,
          );
      }
      // "Sempre" é a mais geral e fecha a lista.
      assert.equal(list.at(-1)!.id, "sempre", where);
    }
  }
  assert.ok(skills >= 56, `só ${skills} skills conferidas`);
});

test("regras prontas: a provocação do tanque pode esperar perder o monstro; o golpe de dano pode esperar o chefe", () => {
  assert.deepEqual(ids("guerreiro", "golpe-provocador"), [
    "padrao",
    "perdi-o-monstro",
    "chefe",
    "sempre",
  ]);
  const k = skillKind(def("guerreiro", "golpe-provocador"));
  assert.ok(k.taunt && k.damage && !k.heal);
});

test("regras prontas: a cura de um aliado e a do grupo", () => {
  // A cura num aliado só mostra a regra de papel: o tanque primeiro, ou quem mais precisa.
  assert.deepEqual(ids("padre", "curar"), [
    "padrao",
    "cura-tanque-primeiro",
    "cura-quem-precisa",
    "alguem-em-perigo",
    "sempre",
  ]);
  const single = aiPresets(def("padre", "curar"));
  assert.deepEqual(
    single.find((p) => p.id === "cura-quem-precisa")!.conditions,
    [{ kind: "precisaCura", anyone: true }],
  );
  assert.equal(
    activeAiPreset(single, [{ kind: "precisaCura" }]),
    "cura-tanque-primeiro",
  );
  assert.equal(
    activeAiPreset(single, [{ kind: "precisaCura", anyone: true }]),
    "cura-quem-precisa",
  );
  // Na cura de grupo não há vez do tanque: a regra é só "quando rende".
  const group = ids("padre", "santuario");
  assert.ok(group.includes("grupo-ferido"), group.join(","));
  assert.ok(group.includes("cura-rende"), group.join(","));
  assert.ok(!group.includes("cura-quem-precisa"), group.join(","));
});

test("regra de papel: explosão é a skill de dano grande de quem não é tanque", () => {
  let burst = 0;
  for (const [cls, kit] of Object.entries(KITS_V2)) {
    if (!kit) continue;
    for (const s of kit.skills) {
      const d = previewSkillV2(s, { rank: 10 });
      const is = isBurst(cls as ClassId, d);
      if (is) burst++;
      if (cls === "guerreiro" || cls === "paladino")
        assert.equal(is, false, `${cls} ${s.id}`);
      // Toda explosão bate: a regra não pega cura nem apoio.
      if (is) assert.ok(skillKind(d).damage, `${cls} ${s.id}`);
    }
  }
  assert.ok(burst >= 3, `só ${burst} explosões nas fichas`);
});

test("regras prontas: ressuscitar e purificar abrem com a regra do que elas resolvem", () => {
  assert.equal(ids("padre", "ressurreicao")[1], "aliado-caido");
  assert.equal(ids("padre", "purificar")[1], "amaldicoado");
});

test("regras prontas: a defesa de quem usa tem em perigo, golpe anunciado e sou o alvo", () => {
  assert.deepEqual(ids("guerreiro", "muralha-de-ferro"), [
    "padrao",
    "em-perigo",
    "golpe-anunciado",
    "sou-o-alvo",
    "sempre",
  ]);
});

test("regras prontas: a skill de área tem sala cheia; a que gasta o recurso, recurso cheio no teto da classe", () => {
  assert.ok(ids("guerreiro", "redemoinho").includes("sala-cheia"));
  assert.ok(!ids("guerreiro", "golpe-provocador").includes("sala-cheia"));
  const fe = KITS_V2.paladino!.resource!.max;
  const list = aiPresets(def("paladino", "julgamento"), fe);
  const full = list.find((p) => p.id === "recurso-cheio");
  assert.deepEqual(full?.conditions, [{ kind: "recurso", min: fe }]);
  // Sem recurso na classe, a regra não aparece.
  assert.ok(!ids("paladino", "julgamento").includes("recurso-cheio"));
});

test("regras prontas da Fase 4: guardar para a quebra, aliado na mira e lacaios do chefe", () => {
  // O golpe grande (no rank que o deixa grande) e o bônus de dano podem esperar a janela.
  const big = aiPresets(
    previewSkillV2(KITS_V2.mago!.skills.find((s) => s.id === "meteoro")!, {
      rank: 10,
    }),
  );
  assert.deepEqual(big.find((p) => p.id === "na-quebra")?.conditions, [
    { kind: "chefeVulneravel" },
  ]);
  assert.ok(ids("guerreiro", "estandarte-de-guerra").includes("na-quebra"));
  // O golpe comum não ganha a regra.
  assert.ok(!ids("mago", "seta-arcana").includes("na-quebra"));
  // Quem protege os outros abre com o aliado na mira do golpe anunciado.
  const guard = aiPresets(def("padre", "bencao"));
  assert.equal(guard[1]!.id, "aliado-na-mira");
  assert.deepEqual(guard[1]!.conditions, [{ kind: "aliadoAlvoAnunciado" }]);
  // A defesa de quem usa não: nela o alvo é o próprio herói.
  assert.ok(!ids("guerreiro", "muralha-de-ferro").includes("aliado-na-mira"));
  // A skill de área pode esperar os lacaios; a de um alvo só, não.
  const area = aiPresets(def("mago", "nevasca"));
  assert.deepEqual(area.find((p) => p.id === "lacaios")?.conditions, [
    { kind: "invocados" },
  ]);
  assert.ok(!ids("mago", "lanca-de-gelo").includes("lacaios"));
  assert.equal(activeAiPreset(big, [{ kind: "chefeVulneravel" }]), "na-quebra");
});

test("regras prontas: qual está valendo", () => {
  const list = aiPresets(def("guerreiro", "golpe-provocador"));
  assert.equal(activeAiPreset(list, undefined), "padrao");
  assert.equal(activeAiPreset(list, [{ kind: "soEmChefe" }]), "chefe");
  assert.equal(activeAiPreset(list, [{ kind: "sempre" }]), "sempre");
  // A ordem das chaves não importa; os números, sim.
  const heal = aiPresets(def("padre", "curar"));
  const flipped = [{ pct: 0.4, kind: "aliadoAbaixo" }] as Condition[];
  assert.equal(activeAiPreset(heal, flipped), "alguem-em-perigo");
  assert.equal(
    activeAiPreset(heal, [{ kind: "aliadoAbaixo", pct: 0.55 }]),
    null,
  );
  // Duas condições não são nenhuma regra pronta de uma só.
  assert.equal(
    activeAiPreset(list, [{ kind: "soEmChefe" }, { kind: "perdiAggro" }]),
    null,
  );
});
