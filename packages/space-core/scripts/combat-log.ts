// O diário de uma corrida, lido da linha do tempo (Fase 1 do rework): cada acontecimento na ordem em
// que saiu, com o décimo de segundo. Serve para ver a luta como ela foi (o aviso do chefe antes do
// golpe, quem bloqueou, que escudo segurou) e para medir o peso dos quadros com e sem a linha do tempo.
// Só leitura: nada é gravado.
//
//   node scripts/combat-log.ts [dg=masmorra-110] [grupo=paladino,padre,mago,cacador,assassino]
//                              [semente=7] [de=0] [ate=20] [--tamanho]
import { randomSource } from "../src/game/ot/balance/combat/fight.ts";
import {
  type TimelineEvent,
  FOE_BASE,
} from "../src/game/ot/balance/combat/types.ts";
import { type ClassId, CLASS_IDS } from "../src/game/ot/balance/content.ts";
import { dungeonById } from "../src/game/ot/balance/dungeons/catalog.ts";
import { simulateRun } from "../src/game/ot/balance/run/simulate.ts";
import { limitFighter } from "../src/game/ot/balance/sim/calibration.ts";
import { SKILLS_BY_CLASS } from "../src/game/ot/balance/skills/index.ts";
import { Rng } from "../src/game/rng.ts";

const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const sizeOnly = process.argv.includes("--tamanho");
const dungeon = dungeonById(args[0] ?? "masmorra-110");
if (!dungeon) throw new Error(`DG desconhecida: ${args[0]}`);
const classes = (args[1] ?? "paladino,padre,mago,cacador,assassino").split(
  ",",
) as ClassId[];
for (const c of classes)
  if (!CLASS_IDS.includes(c)) throw new Error(`classe desconhecida: ${c}`);
const seed = Number(args[2] ?? 7);
const from = Number(args[3] ?? 0);
const to = Number(args[4] ?? 20);

const party = classes.map((c) => limitFighter(c, dungeon.level));
const run = (timeline: boolean) =>
  simulateRun(dungeon, party, {
    mode: "aleatorio",
    random: randomSource(new Rng(seed)),
    record: true,
    timeline,
  });
const r = run(true);
const frames = r.frames!;

const skillName = new Map<string, string>();
for (const c of CLASS_IDS)
  for (const s of SKILLS_BY_CLASS[c]) skillName.set(s.id, s.name);
const name = (i: number): string =>
  i >= FOE_BASE ? `monstro ${i - FOE_BASE + 1}` : (classes[i] ?? `herói ${i}`);
const skill = (id: string | undefined): string =>
  id ? (skillName.get(id) ?? id) : "";

function line(ev: TimelineEvent): string | null {
  switch (ev.k) {
    case "golpe":
      if (ev.bl === "erro") return `${name(ev.a)} erra ${name(ev.b)}`;
      return `${name(ev.a)} bate em ${name(ev.b)}: ${ev.v}${ev.cr ? " (crítico)" : ""}${ev.bl === "bloqueio" ? " (bloqueado)" : ""}`;
    case "magia":
      if (ev.bl === "erro")
        return `${name(ev.a)} erra ${skill(ev.s)} em ${name(ev.b)}`;
      if (ev.cura)
        return `${name(ev.a)} cura ${name(ev.b)} com ${skill(ev.s)}: ${ev.v}${ev.fl ? " (no segundo)" : ""}`;
      return `${name(ev.a)} acerta ${name(ev.b)} com ${skill(ev.s)}: ${ev.v}${ev.cr ? " (crítico)" : ""}${ev.fl ? " (no segundo)" : ""}`;
    case "lanca":
      return `${name(ev.a)} lança ${skill(ev.s)}${ev.c ? ` (conjura ${ev.c / 10} s)` : ""}`;
    case "aviso":
      return `AVISO: ${name(ev.a)} prepara ${ev.s}${ev.b !== undefined ? ` em ${name(ev.b)}` : ""}, cai em ${ev.in / 10} s`;
    case "mecanica":
      return `${name(ev.a)} solta ${ev.s}${ev.b !== undefined ? ` em ${name(ev.b)}` : ""}`;
    case "absorve":
      return `escudo de ${name(ev.b)} segura ${ev.v}${ev.s ? ` (${skill(ev.s)})` : ""}`;
    case "abate":
      return `${name(ev.b)} cai`;
    case "queda":
      return `${name(ev.b)} MORRE`;
    case "pocao":
      return `${name(ev.a)} bebe poção de ${ev.mana ? "mana" : "vida"}: +${ev.v}`;
    case "cataclismo":
      return `${name(ev.a)}: Cataclismo, marca ${ev.n}`;
  }
}

if (!sizeOnly) {
  console.log(
    `${dungeon.id} · ${classes.join(" + ")} · semente ${seed} · ${r.outcome} em ${r.seconds} s`,
  );
  for (const f of frames) {
    if (f.s <= from || f.s > to) continue;
    for (const ev of f.ev ?? []) {
      const text = line(ev);
      if (text)
        console.log(
          `${(f.s - 1 + ev.t / 10).toFixed(1).padStart(6)} s  ${text}`,
        );
    }
  }
}

// O peso do que vai para a tela: o quadro de sempre e o quadro com a linha do tempo.
const bytes = (x: unknown): number => Buffer.byteLength(JSON.stringify(x));
const plain = run(false).frames!;
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
const count = (k: "e" | "ev"): number =>
  sum(frames.map((f) => (k === "e" ? f.e.length : (f.ev?.length ?? 0))));
const perFrame = (total: number): string =>
  (total / frames.length / 1024).toFixed(2);
const total = { plain: bytes(plain), timed: bytes(frames) };
const evOnly = sum(frames.map((f) => bytes(f.ev ?? [])));
const eOnly = sum(frames.map((f) => bytes(f.e)));
console.log(
  `\n${frames.length} quadros · eventos somados: ${count("e")} · na linha do tempo: ${count("ev")}`,
);
console.log(
  `quadro de sempre: ${perFrame(total.plain)} KB/quadro (eventos somados: ${perFrame(eOnly)})`,
);
console.log(
  `com a linha do tempo: ${perFrame(total.timed)} KB/quadro (só a linha: ${perFrame(evOnly)})`,
);
console.log(
  `trocando os eventos somados pela linha: ${perFrame(total.timed - eOnly)} KB/quadro`,
);
