import assert from "node:assert/strict";
import test from "node:test";

import { parseRpgCommand } from "./protocol.ts";

// O contrato dos comandos `rpg.*` da engine nova (Fase 8).

const send = (t: string, d?: unknown) =>
  parseRpgCommand(
    JSON.stringify({ v: 1, id: "c1", t, ...(d === undefined ? {} : { d }) }),
  );

test("os comandos novos passam com os dados certos", () => {
  const good: [string, unknown?][] = [
    ["rpg.open"],
    ["rpg.class", { cls: "cacador" }],
    ["rpg.dojo.start", { instance: "boneco-1" }],
    ["rpg.dojo.stop"],
    ["rpg.attrs", { add: { FOR: 5, VIT: 2 } }],
    // O painel deixa a chave com 0 ao voltar com o "−" (26/11/2026).
    ["rpg.attrs", { add: { FOR: 5, AGI: 0 } }],
    ["rpg.skill.spend", { skill: "curar", target: "potencia" }],
    [
      "rpg.skill.spend",
      { skill: "curar", target: { mechanic: "cura-rapida" } },
    ],
    ["rpg.build.spend", { targets: [{ kind: "rank", skill: "redemoinho" }] }],
    [
      "rpg.build.spend",
      {
        targets: [
          { kind: "rank", skill: "redemoinho" },
          { kind: "bifurcacao", skill: "redemoinho", fork: 1, pick: "b" },
          { kind: "fundamental", track: "bastiao", index: 3 },
          { kind: "notavel", track: "bastiao", index: 0 },
          { kind: "especial", track: "bastiao" },
          { kind: "final", track: "bastiao" },
        ],
      },
    ],
    ["rpg.skill.slots", { slots: ["curar", "santuario"] }],
    ["rpg.build.swap", { to: 1 }],
    ["rpg.build.swap", { to: 0 }],
    // D149: a terceira vaga passa no protocolo; quem diz se a classe a tem é o núcleo.
    ["rpg.build.swap", { to: 2 }],
    ["rpg.build.hold", { hold: false }],
    ["rpg.build.hold", { hold: true }],
    ["rpg.build.goal", { goal: "dano" }],
    ["rpg.build.goal", { goal: "quebrar" }],
    ["rpg.build.goal", { goal: null }],
    ["rpg.skill.ai", { skill: "curar", conditions: [{ kind: "precisaCura" }] }],
    [
      "rpg.skill.ai",
      { skill: "curar", conditions: [{ kind: "precisaCura", anyone: true }] },
    ],
    ["rpg.skill.ai", { skill: "curar", conditions: null }],
    ["rpg.master", { npc: "mestre-1", action: "evoluir" }],
    ["rpg.master", { npc: "mestre-1", action: "abrir-build" }],
    ["rpg.equip", { uid: "i1" }],
    ["rpg.unequip", { slot: "elmo" }],
    ["rpg.autoequip", { apply: true }],
    ["rpg.belt", { kind: "hp", size: "grande" }],
    ["rpg.ammo", { grade: "runica" }],
    ["rpg.supplies", { hp: 0.5, mp: 0.3 }],
    [
      "rpg.shop.buy",
      {
        npc: "m",
        buy: { kind: "pocao", type: "mp", size: "media", count: 20 },
      },
    ],
    [
      "rpg.shop.buy",
      { npc: "m", buy: { kind: "municao", grade: "afiada", packs: 2 } },
    ],
    [
      "rpg.shop.buy",
      {
        npc: "m",
        buy: { kind: "item", base: { slot: "elmo", weight: "leve" } },
      },
    ],
    ["rpg.shop.sell", { npc: "m", uid: "i1", confirm: true }],
    ["rpg.shop.sell.many", { npc: "m", uids: ["i1", "i2"], confirm: true }],
    ["rpg.smith.dismantle.many", { npc: "f", uids: ["i1"] }],
    ["rpg.hero.switch", { cls: "mago" }],
    ["rpg.vault.many", { npc: "cofre-1", action: "guardar", uids: ["a", "b"] }],
    ["rpg.smith", { npc: "f", action: "refinar", uid: "i1", protect: true }],
    ["rpg.chest", { chest: "bau-1" }],
    ["rpg.chest.put", { chest: "bau-1", uids: ["i1"], confirm: true }],
    ["rpg.chest.take", { chest: "bau-1", uids: ["i1", "i2"] }],
    ["rpg.chest.gold", { chest: "bau-1", gold: -500 }],
    [
      "rpg.bank.transfer",
      { npc: "b", to: "u2", gold: 100, uids: [], confirmations: 1 },
    ],
    ["rpg.lobby.create", { tv: "tv1", dungeon: "masmorra-40" }],
    ["rpg.lobby.loop", { on: true }],
    ["rpg.run.leave"],
    ["rpg.board"],
    ["rpg.stats", { days: 1 }],
    ["rpg.stats", { days: 7 }],
  ];
  for (const [t, d] of good) {
    const r = send(t, d);
    assert.ok(r && r.ok, `${t}: ${JSON.stringify(r)}`);
  }
});

test("dados errados e comandos antigos são recusados; o que não é rpg. passa adiante", () => {
  const bad: [string, unknown?][] = [
    ["rpg.class", { cls: "cavaleiro" }],
    ["rpg.attrs", { add: { FOR: 0 } }],
    ["rpg.skill.slots", { slots: ["a", "b", "c", "d", "e"] }],
    ["rpg.build.swap", { to: 3 }],
    ["rpg.build.swap", { to: -1 }],
    ["rpg.build.swap", { to: 0.5 }],
    ["rpg.build.swap", {}],
    ["rpg.build.swap", { to: 1, extra: true }],
    ["rpg.build.hold", {}],
    ["rpg.build.hold", { hold: 1 }],
    ["rpg.build.hold", { hold: true, extra: true }],
    ["rpg.build.goal", {}],
    ["rpg.build.goal", { goal: "sorte" }],
    ["rpg.build.goal", { goal: "dano", extra: true }],
    [
      "rpg.skill.ai",
      { skill: "curar", conditions: [{ kind: "precisaCura", anyone: "sim" }] },
    ],
    ["rpg.build.spend", { targets: [] }],
    ["rpg.build.spend", { target: { kind: "rank", skill: "redemoinho" } }],
    [
      "rpg.build.spend",
      {
        targets: Array.from({ length: 31 }, () => ({
          kind: "rank",
          skill: "redemoinho",
        })),
      },
    ],
    ["rpg.build.spend", { targets: [{ kind: "rank" }] }],
    [
      "rpg.build.spend",
      {
        targets: [
          { kind: "bifurcacao", skill: "redemoinho", fork: 2, pick: "a" },
        ],
      },
    ],
    [
      "rpg.build.spend",
      { targets: [{ kind: "notavel", track: "bastiao", index: 4 }] },
    ],
    [
      "rpg.build.spend",
      { targets: [{ kind: "especial", track: "b", index: 0 }] },
    ],
    ["rpg.skill.ai", { skill: "curar", conditions: [] }],
    ["rpg.skill.ai", { skill: "curar", conditions: [{ kind: "qualquer" }] }],
    ["rpg.belt", { kind: "hp", size: "enorme" }],
    ["rpg.ammo", { grade: "dourada" }],
    ["rpg.ammo", { grade: "comum", count: 5 }],
    [
      "rpg.shop.buy",
      { npc: "m", buy: { kind: "pocao", type: "hp", size: "media", count: 0 } },
    ],
    [
      "rpg.bank.transfer",
      { npc: "b", to: "u2", gold: 1, uids: [], confirmations: 3 },
    ],
    ["rpg.equip", { uid: "i1", extra: 1 }],
    // A estatística só tem as janelas de 24 h e 7 dias (o teto da leitura).
    ["rpg.stats", { days: 30 }],
    ["rpg.stats", {}],
    // Os do modelo antigo (D2: sem renascimento; vocação e treino OT saíram).
    ["rpg.vocation", { vocation: 1 }],
    // O ouro no cofre não voltou com o Banqueiro (28/11/2026: o ouro é da conta), e a troca de classe
    // saiu do Mestre (virou rpg.hero.switch).
    ["rpg.bank", { npc: "b", gold: -500 }],
    ["rpg.vault.many", { npc: "b", action: "retirar", uids: [] }],
    ["rpg.master.class", { npc: "mestre-1", cls: "mago" }],
    // O baú: ouro zero e mais de 40 itens num comando.
    ["rpg.chest.gold", { chest: "bau-1", gold: 0 }],
    [
      "rpg.chest.put",
      { chest: "bau-1", uids: Array.from({ length: 41 }, (_, i) => `i${i}`) },
    ],
    ["rpg.rebirth", {}],
    ["rpg.train.start", { instance: "x", skill: "espada" }],
  ];
  for (const [t, d] of bad) {
    const r = send(t, d);
    // Com o id, para o gateway responder na hora (`re`).
    assert.deepEqual(r, { ok: false, error: "invalid_message", id: "c1" }, t);
  }
  assert.equal(
    parseRpgCommand(JSON.stringify({ v: 1, id: "x", t: "move" })),
    null,
  );
  assert.equal(parseRpgCommand("não é json"), null);
});

test("mensagem recusada sem id válido não inventa um", () => {
  const r = parseRpgCommand(JSON.stringify({ v: 1, t: "rpg.attrs", d: {} }));
  assert.deepEqual(r, { ok: false, error: "invalid_message" });
});
