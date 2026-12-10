// Capacidades (GDD §4 e §9, Fase 4 do rework, D98): o que cada mecânica de chefe pede e o que a build
// ATIVA de cada herói entrega. É o que a TV mostra antes da corrida: as três categorias de assinatura
// (acesas ou apagadas), as capacidades que o chefe da DG pede (tem, tem no kit, falta) e uma frase de
// risco. Nada aqui entra na luta: é leitura da build, derivada dos efeitos das skills nos slots.
import type {
  Effect,
  EnemyInput,
  FighterInput,
  MechanicEvent,
  SkillDef,
} from "./combat/types.ts";
import { CLASSES, type ClassId } from "./content.ts";
import { type DungeonDef, dungeonRooms } from "./dungeons/catalog.ts";
import { type Balance, balance as gameBalance } from "./formulas.ts";
import { createMonsters, type Monsters } from "./monsters/generate.ts";
import { compileSkillV2 } from "./skills/v2/compile.ts";
import { KITS_V2 } from "./skills/v2/index.ts";
import {
  type ForkPick,
  SIGNATURE_GROUP,
  type SignatureCategory,
} from "./skills/v2/schema.ts";

/**
 * As capacidades que alguma mecânica de chefe pede (GDD §4: 2, 3, 4, 5, 6, 7, 8, 9 e 13). Segurar
 * (1), Explodir (10), Dano sustentado (11) e Enfraquecer (12) não são resposta de nenhuma mecânica,
 * então a TV não as mostra e elas não têm regra aqui.
 */
export const CAPABILITIES = [
  "aguentar",
  "proteger",
  "interceptar",
  "sustentar",
  "resgatar",
  "purificar",
  "controlar",
  "quebrar",
  "recursos",
] as const;
export type Capability = (typeof CAPABILITIES)[number];

export const SIGNATURE_CATEGORIES: readonly SignatureCategory[] = [
  "exposicao",
  "impeto",
  "guarda",
];

/** O que o membro do grupo leva para a TV (`RpgLobbyMember.caps`). */
export interface BuildCaps {
  /** O que a build ativa entrega (as skills nos slots e os nós comprados). */
  have: Capability[];
  /** O que o kit da classe tem e a build ativa não: dá para cobrir trocando a build. */
  kit: Capability[];
  /** A categoria da assinatura de grupo que está num slot. */
  signature?: SignatureCategory;
}

/** A skill que os kits tratam como de quebra tem pelo menos este impacto (as comuns: 5 a 20). */
export const BREAKER_IMPACT = 25;

const MITIGATION = new Set([
  "reducao",
  "reducaoFisica",
  "reducaoMagica",
  "reducaoCerteiro",
]);
const SELF_GUARD = new Set([...MITIGATION, "bloqueio", "hpMaxPct"]);

function effectsOf(s: SkillDef): Effect[] {
  return [
    ...s.effects,
    ...(s.hooks ?? []).flatMap((h) => ("effects" in h ? h.effects : [])),
    ...(s.opener?.effects ?? []),
  ];
}

function signatureOf(s: SkillDef): SignatureCategory | undefined {
  for (const x of effectsOf(s))
    if ((x.type === "buff" || x.type === "debuff") && x.group)
      for (const c of SIGNATURE_CATEGORIES)
        if (SIGNATURE_GROUP[c] === x.group) return c;
  return undefined;
}

/** O que uma skill compilada entrega, na mão de um herói deste papel. */
function skillCapabilities(
  s: SkillDef,
  role: FighterInput["role"],
  impactMult: number,
): Set<Capability> {
  const out = new Set<Capability>();
  for (const x of effectsOf(s)) {
    switch (x.type) {
      case "escudo":
        if (x.target === "grupo") out.add("proteger");
        // O escudo que vai em quem o chefe mira segura o Golpe Pesado; o que vai num aliado tira o
        // golpe mirado de cima dele. O que segue o aliado só fora de chefe (Palavra de Proteção,
        // D121) não conta: com chefe na sala ele fica em quem o chefe mira.
        if (x.target === "alvo-do-chefe") out.add("aguentar");
        if (x.target === "aliado") out.add("interceptar");
        if (x.target === "proprio" && role === "tanque") out.add("aguentar");
        break;
      case "buff":
        if (x.target === "grupo" && (MITIGATION.has(x.stat) || x.stat === "reducaoFerido"))
          out.add("proteger");
        if (
          x.target === "proprio" &&
          role === "tanque" &&
          // O Dano Adiado a mais segura o golpe certeiro; a esquiva, não (ele não é esquivado).
          (SELF_GUARD.has(x.stat) || x.stat === "adiamento")
        )
          out.add("aguentar");
        if (x.stat === "reducaoInvestida") out.add("interceptar");
        if (x.target !== "proprio" && (x.stat === "regenManaPct" || x.stat === "custoMana"))
          out.add("recursos");
        if (x.target !== "proprio" && x.stat === "regenVidaPct") out.add("sustentar");
        // A Grande Obra: as poções do grupo sem recarga e valendo mais.
        if (x.target === "grupo" && (x.stat === "pocaoSemRecarga" || x.stat === "pocaoValor"))
          out.add("sustentar");
        break;
      case "pocao":
        // A poção arremessada do Alquimista: num aliado é o resgate dele; no grupo, ou com a
        // recuperação que ela deixa, sustenta.
        if (x.target === "grupo") out.add("sustentar");
        else out.add("resgatar");
        if (x.hot) out.add("sustentar");
        break;
      case "transmutar":
        // A mana dele vai para um aliado.
        out.add("recursos");
        break;
      case "vacina":
        // O próximo efeito negativo não pega: responde à Peste como quem purifica.
        out.add("purificar");
        break;
      case "devocao":
        // Parte de todo golpe nos aliados vai para quem protege: o mirado e o de grupo.
        out.add("interceptar");
        if (!x.single) out.add("proteger");
        break;
      case "interpor":
        // O golpe mirado num aliado vem para o monge.
        out.add("interceptar");
        break;
      case "serenidade":
        // Todo o golpe vira dívida enquanto dura: é a defesa do tanque para o golpe anunciado.
        if (role === "tanque") out.add("aguentar");
        break;
      case "hot":
        out.add("sustentar");
        break;
      case "cura":
        if (x.target === "grupo") out.add("sustentar");
        if (x.target === "aliado") out.add("resgatar");
        break;
      case "dot":
        if (x.leech) out.add("sustentar");
        if (x.targets === "area") out.add("controlar");
        break;
      case "espinhos":
        if (x.healCoef) out.add("sustentar");
        break;
      case "sementes":
        out.add("sustentar");
        break;
      case "reviver":
      case "anjo":
        out.add("resgatar");
        break;
      case "purificar":
        out.add("purificar");
        break;
      case "dano":
        if ((x.targets !== undefined && x.targets !== "alvo" && x.targets !== "primeiro") || x.jumps)
          out.add("controlar");
        break;
      case "atordoar":
        out.add("controlar");
        break;
      case "debuff":
        if (x.targets === "area" && (x.stat === "velocidade" || x.stat === "danoCausado"))
          out.add("controlar");
        break;
      case "provocar":
        if (x.scope === "sala") out.add("controlar");
        break;
      default:
        break;
    }
  }
  for (const h of s.hooks ?? []) {
    // A cura que vem do dano e vai para outro herói sustenta o grupo.
    if (h.on === "danoCura" && h.target !== "proprio") out.add("sustentar");
    // O Derreter derruba a Carapaça como uma quebra.
    if (h.on === "derrete") out.add("quebrar");
    if ("impact" in h && (h.impact ?? 0) * impactMult >= BREAKER_IMPACT)
      out.add("quebrar");
  }
  if ((s.impact ?? 0) * impactMult >= BREAKER_IMPACT) out.add("quebrar");
  if ((s.opener?.impact ?? 0) * impactMult >= BREAKER_IMPACT) out.add("quebrar");
  return out;
}

/** O que os nós comprados entregam por conta própria (as regras de `Talents` que a luta lê). */
function talentCapabilities(f: Pick<FighterInput, "talents">): Set<Capability> {
  const t = f.talents;
  const out = new Set<Capability>();
  if (!t) return out;
  if (t.barrier) out.add("proteger");
  if (t.devotion) {
    out.add("proteger");
    out.add("interceptar");
  }
  // A Panaceia Viva: o Tônico que sai sozinho em quem cai abaixo da linha.
  if (t.revive || t.miracle || t.rescueShield || t.autoTonic) out.add("resgatar");
  if (t.summonRoot) out.add("controlar");
  if (t.hotMana) out.add("recursos");
  return out;
}

/** O que a build do lutador entrega: as skills nos slots, o martelo e os nós. */
export function fighterCapabilities(
  f: Pick<FighterInput, "role" | "skills" | "talents" | "impactMult">,
): { have: Capability[]; signature?: SignatureCategory } {
  const got = talentCapabilities(f);
  let signature: SignatureCategory | undefined;
  for (const s of f.skills) {
    for (const c of skillCapabilities(s, f.role, f.impactMult ?? 1)) got.add(c);
    signature ??= signatureOf(s);
  }
  return {
    have: CAPABILITIES.filter((c) => got.has(c)),
    ...(signature ? { signature } : {}),
  };
}

const FORKS: (ForkPick | null)[][] = [
  [null, null],
  ["a", null],
  ["b", null],
  ["a", "a"],
  ["a", "b"],
  ["b", "a"],
  ["b", "b"],
];
const kitCache = new WeakMap<Balance, Map<ClassId, Capability[]>>();

/**
 * O que o kit da classe consegue entregar em alguma build: cada skill no rank máximo, com cada
 * combinação de bifurcações, sem e com os mods que os nós das trilhas põem nela, mais as regras
 * que os nós ligam. É uma leitura do que existe no kit, não de uma build que caiba nos pontos.
 */
export function kitCapabilities(
  cls: ClassId,
  B: Balance = gameBalance,
): Capability[] {
  let byCls = kitCache.get(B);
  if (!byCls) kitCache.set(B, (byCls = new Map()));
  const hit = byCls.get(cls);
  if (hit) return hit;
  const kit = KITS_V2[cls];
  const got = new Set<Capability>();
  if (kit) {
    const role = CLASSES[cls].role;
    const nodes = kit.tracks.flatMap((track) => [
      ...track.fundamentals,
      ...track.notables,
      track.special,
      track.final,
    ]);
    for (const node of nodes)
      for (const mod of node.mods)
        if (mod.kind === "talento")
          for (const c of talentCapabilities({ talents: mod.set })) got.add(c);
    for (const content of kit.skills) {
      const nodeMods = nodes.flatMap((node) =>
        node.mods.flatMap((mod) =>
          mod.kind === "skill" && mod.skills.includes(content.id)
            ? mod.mods.map((m) => ({ mod: m, ups: 1 }))
            : [],
        ),
      );
      for (const forks of FORKS)
        for (const opts of nodeMods.length > 0 ? [{}, { nodeMods }] : [{}])
          for (const c of skillCapabilities(
            compileSkillV2(content, { rank: B.cfg.build.rankMax, forks }, opts, B),
            role,
            1,
          ))
            got.add(c);
    }
  }
  const out = CAPABILITIES.filter((c) => got.has(c));
  byCls.set(cls, out);
  return out;
}

/** O que o membro leva para a TV: o que a build ativa entrega e o que o kit ainda tem. */
export function memberCaps(f: FighterInput, B: Balance = gameBalance): BuildCaps {
  const now = fighterCapabilities(f);
  return {
    have: now.have,
    kit: kitCapabilities(f.cls, B).filter((c) => !now.have.includes(c)),
    ...(now.signature ? { signature: now.signature } : {}),
  };
}

/** A mecânica que pede: o nome do evento da luta, ou a Carapaça (que é um estado do chefe). */
export type AskingMechanic = MechanicEvent | "carapaca";

export interface MechanicAsk {
  mechanic: AskingMechanic;
  /** As saídas, a principal primeiro (GDD §9). */
  answers: Capability[];
  /** A categoria de assinatura que também responde (a Exposição contra a Carapaça). */
  category?: SignatureCategory;
  /** Mecânica que incomoda mas não derruba o grupo sozinha: só vira a frase de risco por último. */
  minor?: true;
}

/** O que o chefe pede, da mecânica mais perigosa para a menos (é a ordem da frase de risco). */
export function bossAsks(boss: EnemyInput): MechanicAsk[] {
  const out: MechanicAsk[] = [];
  if (boss.execution)
    out.push({ mechanic: "marca", answers: ["interceptar", "proteger", "resgatar"] });
  if (boss.conjure)
    out.push({
      mechanic: "conjuracao",
      answers: ["quebrar", "proteger", "sustentar", "resgatar"],
    });
  if (boss.plague) out.push({ mechanic: "peste", answers: ["purificar", "sustentar"] });
  if (boss.buster) out.push({ mechanic: "golpe-pesado", answers: ["aguentar"] });
  if (boss.pulse)
    out.push({
      mechanic: (boss.pulse.magic ?? true) ? "pulso" : "talho",
      answers: ["proteger", "sustentar"],
    });
  // O DoT do chefe (D71: Maldição, Sangramento e os outros): a purificação tira; sem ela, é cura.
  if (boss.curse)
    out.push({
      mechanic: boss.curse.kind ?? "maldicao",
      answers: ["purificar", "sustentar"],
    });
  if (boss.summon)
    out.push({ mechanic: "invocacao", answers: ["controlar"], minor: true });
  if (boss.charge)
    out.push({ mechanic: "investida", answers: ["interceptar"], minor: true });
  if (boss.manaDrain)
    out.push({ mechanic: "dreno", answers: ["recursos"], minor: true });
  if (boss.armor)
    out.push({
      mechanic: "carapaca",
      answers: ["quebrar", "sustentar", "recursos"],
      category: "exposicao",
      minor: true,
    });
  return out;
}

/** O que o chefe da DG pede (o da última sala; as mecânicas vêm do nível, não do tamanho do grupo). */
export function dungeonAsks(
  d: DungeonDef,
  B: Balance = gameBalance,
  M: Monsters = createMonsters(B),
): MechanicAsk[] {
  const rooms = dungeonRooms(d, d.party.min, M);
  const boss = rooms[rooms.length - 1]?.find(
    (e) => e.archetype === "chefe" || e.archetype === "regional",
  );
  return boss ? bossAsks(boss) : [];
}

export type Coverage = "tem" | "kit" | "falta";

export interface PartyReadiness {
  /** As três categorias de assinatura: acesa quando alguém a tem num slot. */
  signatures: Record<SignatureCategory, boolean>;
  /** As capacidades que o chefe pede, na ordem em que aparecem nas mecânicas. */
  asked: { cap: Capability; state: Coverage }[];
  /**
   * O maior risco, nesta ordem: a mecânica pesada sem nenhuma saída no grupo (sem `fallback`); a
   * pesada que ficou sem a saída principal e vai depender de outra; depois o mesmo nas menores
   * (Invocação, Investida, Drenar Mana, Carapaça).
   */
  risk?: { mechanic: AskingMechanic; missing: Capability; fallback?: Capability };
}

/**
 * O grupo diante do que o chefe pede. `null` quando nenhum membro traz as capacidades (servidor
 * anterior a isso) ou quando o chefe não pede nada.
 */
export function partyReadiness(
  members: readonly (BuildCaps | undefined)[],
  asks: readonly MechanicAsk[],
): PartyReadiness | null {
  const known = members.filter((m): m is BuildCaps => m !== undefined);
  if (known.length === 0 || asks.length === 0) return null;
  const have = new Set(known.flatMap((m) => m.have));
  const kit = new Set(known.flatMap((m) => m.kit));
  const signatures = {
    exposicao: known.some((m) => m.signature === "exposicao"),
    impeto: known.some((m) => m.signature === "impeto"),
    guarda: known.some((m) => m.signature === "guarda"),
  };
  const seen = new Set<Capability>();
  const asked: PartyReadiness["asked"] = [];
  for (const a of asks)
    for (const cap of a.answers) {
      if (seen.has(cap)) continue;
      seen.add(cap);
      asked.push({ cap, state: have.has(cap) ? "tem" : kit.has(cap) ? "kit" : "falta" });
    }
  const answered = (a: MechanicAsk) => a.answers.filter((c) => have.has(c));
  const byCategory = (a: MechanicAsk) => a.category !== undefined && signatures[a.category];
  let risk: PartyReadiness["risk"];
  for (const minor of [false, true]) {
    const pool = asks.filter((a) => (a.minor === true) === minor && !byCategory(a));
    const open = pool.find((a) => answered(a).length === 0);
    const weak = pool.find((a) => !have.has(a.answers[0]!));
    if (open) risk = { mechanic: open.mechanic, missing: open.answers[0]! };
    else if (weak)
      risk = {
        mechanic: weak.mechanic,
        missing: weak.answers[0]!,
        fallback: answered(weak)[0]!,
      };
    if (risk) break;
  }
  return { signatures, asked, ...(risk ? { risk } : {}) };
}
