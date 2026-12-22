import { z } from "zod";

import {
  MAX_FRAME_BYTES,
  PROTOCOL_VERSION,
} from "../../../protocol/messages.ts";
import type { BuildCaps } from "./capabilities.ts";
import type { HeroCarry } from "./combat/types.ts";
import {
  type ClassId,
  type RarityId,
  ARMOR_SLOTS,
  ARMOR_WEIGHTS,
  CLASS_IDS,
  FAMILY_IDS,
  GEAR_SLOTS,
  OFFHAND_IDS,
  STATS,
} from "./content.ts";
import {
  type HeroV5,
  type OwnedItem,
  BATCH_MAX,
  BUILD_BATCH_MAX,
} from "./hero.ts";
import type { Material } from "./items/generate.ts";
import type { GearLook } from "./items/view.ts";
import { BUILD_SLOTS } from "./skills/v2/build.ts";
import type { RunMeter } from "./run/meter.ts";
import type { RunFrame, RunOutcome } from "./run/simulate.ts";
import { BUILD_GOALS } from "./skills/v2/schema.ts";

/**
 * O protocolo do jogo idle na engine nova (Fase 8): os comandos `rpg.*` que o app manda e os eventos
 * que o servidor devolve. É o contrato entre o servidor (space-server) e as telas (client): o app
 * recebe o herói v5 inteiro e calcula derivados, preços e barras com as mesmas funções puras do núcleo
 * (balance/), sem o servidor mandar nada pré-calculado. Na virada substitui o `ot/protocol.ts`.
 */

const env = { v: z.literal(PROTOCOL_VERSION), id: z.string().min(1).max(40) };
const empty = z.object({}).strict().optional();
const ref = z.string().min(1).max(64);
const npc = z.string().min(1).max(40);
const cmd = <T extends string, D extends z.ZodType>(t: T, d: D) =>
  z.object({ ...env, t: z.literal(t), d });

// ------------------------------------------------------------ herói

/** Abre o jogo: devolve o estado (e fecha um treino no Dojô que ficou para trás). */
export const RpgOpenCmd = cmd("rpg.open", empty);
/** Jogador novo escolhe a classe (só quando ainda não tem herói; D34). */
export const RpgClassCmd = cmd(
  "rpg.class",
  z.object({ cls: z.enum(CLASS_IDS) }).strict(),
);
/** Começa a treinar Proficiência no boneco `instance` (ao lado dele); para credita o tempo. */
export const RpgDojoStartCmd = cmd(
  "rpg.dojo.start",
  z.object({ instance: ref }).strict(),
);
export const RpgDojoStopCmd = cmd("rpg.dojo.stop", empty);

/**
 * Atributos: quanto subir em cada um (os pontos livres e a escada de custo valem). Um atributo com 0
 * passa (o painel deixa a chave ao voltar com o "−"; o núcleo pula): recusar a mensagem inteira
 * travava o "Confirmar" com "Não deu certo agora" (26/11/2026). Tudo em 0 continua recusado.
 */
export const RpgAttrsCmd = cmd(
  "rpg.attrs",
  z
    .object({
      add: z
        .partialRecord(z.enum(STATS), z.number().int().min(0).max(5000))
        .refine((a) => Object.values(a).some((n) => (n ?? 0) > 0)),
    })
    .strict(),
);

const spendTarget = z.union([
  z.literal("potencia"),
  z.literal("eficiencia"),
  z.object({ mechanic: z.string().min(1).max(40) }).strict(),
]);
/** Gasta um ponto de habilidade numa skill: Potência, Eficiência ou uma Mecânica. */
export const RpgSkillSpendCmd = cmd(
  "rpg.skill.spend",
  z.object({ skill: ref, target: spendTarget }).strict(),
);
const trackNode = z.number().int().min(0).max(3);
const buildTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("rank"), skill: ref }).strict(),
  z
    .object({
      kind: z.literal("bifurcacao"),
      skill: ref,
      fork: z.union([z.literal(0), z.literal(1)]),
      pick: z.enum(["a", "b"]),
    })
    .strict(),
  z
    .object({ kind: z.literal("fundamental"), track: ref, index: trackNode })
    .strict(),
  z
    .object({ kind: z.literal("notavel"), track: ref, index: trackNode })
    .strict(),
  z.object({ kind: z.literal("especial"), track: ref }).strict(),
  z.object({ kind: z.literal("final"), track: ref }).strict(),
]);
/**
 * A build nova (Fase 3 do rework), nas classes que já viraram: gasta num rank da skill, numa
 * bifurcação (A ou B) ou num nó de trilha. O custo e as portas são do núcleo (`spendV2`). Vai em
 * lista, na ordem, tudo ou nada: quem confirma 40 pontos marcados manda dois comandos, não 40 (o
 * limite de comandos por pessoa não deixaria).
 */
export const RpgBuildSpendCmd = cmd(
  "rpg.build.spend",
  z
    .object({ targets: z.array(buildTarget).min(1).max(BUILD_BATCH_MAX) })
    .strict(),
);
/**
 * Troca de build salva (GDD §8): a vaga que passa a ser a ativa. Fora da corrida, sem custo. A
 * terceira vaga só vale na classe que a abriu no Mestre (o núcleo recusa com `vaga-fechada`).
 */
export const RpgBuildSwapCmd = cmd(
  "rpg.build.swap",
  z
    .object({
      to: z
        .number()
        .int()
        .min(0)
        .max(BUILD_SLOTS - 1),
    })
    .strict(),
);
/**
 * A regra de papel das explosões (D94): com `hold` a skill de dano grande segura quando a ameaça do
 * herói chega perto da do tanque (o padrão); sem, sai sempre. Vale para a build em uso.
 */
export const RpgBuildHoldCmd = cmd(
  "rpg.build.hold",
  z.object({ hold: z.boolean() }).strict(),
);
/**
 * O objetivo da build em uso (D112): o que o "escolher o melhor sozinho" procura no equipamento.
 * `null` volta ao automático, o da trilha principal.
 */
export const RpgBuildGoalCmd = cmd(
  "rpg.build.goal",
  z.object({ goal: z.enum(BUILD_GOALS).nullable() }).strict(),
);
/** Os 4 slots, em ordem de prioridade. */
export const RpgSkillSlotsCmd = cmd(
  "rpg.skill.slots",
  z.object({ slots: z.array(ref).max(4) }).strict(),
);

const pct = z.number().min(0).max(1);
/** As condições da IA (spec §5), no formato do motor. */
export const conditionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("sempre") }),
  z.object({ kind: z.literal("soEmChefe") }),
  z.object({
    kind: z.literal("inimigos"),
    min: z.number().int().min(1).max(20),
  }),
  z.object({ kind: z.literal("aliadoAbaixo"), pct }),
  z.object({
    kind: z.literal("aliadosAbaixo"),
    pct,
    min: z.number().int().min(1).max(4),
  }),
  z.object({ kind: z.literal("aliadoComMpAbaixo"), pct }),
  z.object({
    kind: z.literal("precisaCura"),
    anyone: z.boolean().optional(),
  }),
  z.object({ kind: z.literal("aliadoAmaldicoado") }),
  z.object({ kind: z.literal("aliadoCaido") }),
  z.object({ kind: z.literal("meuHpAbaixo"), pct }),
  z.object({ kind: z.literal("chefePreparando") }),
  z.object({ kind: z.literal("perdiAggro") }),
  z.object({ kind: z.literal("sendoAlvo") }),
  z.object({ kind: z.literal("recurso"), min: z.number().min(0).max(1000) }),
  // Fase 4 do rework: o chefe Vulnerável, o aliado na mira do golpe anunciado e os invocados.
  z.object({
    kind: z.literal("chefeVulneravel"),
    strict: z.boolean().optional(),
  }),
  z.object({ kind: z.literal("aliadoAlvoAnunciado") }),
  z.object({
    kind: z.literal("invocados"),
    min: z.number().int().min(1).max(10).optional(),
  }),
  // Fase 5 do rework: a dívida do Dano Adiado do Monge.
  z.object({ kind: z.literal("divida"), pct, full: pct.optional() }),
]);
/** A IA de uma skill: até 3 condições (vale se qualquer uma valer), ou null para a padrão. */
export const RpgSkillAiCmd = cmd(
  "rpg.skill.ai",
  z
    .object({
      skill: ref,
      conditions: z.array(conditionSchema).min(1).max(3).nullable(),
    })
    .strict(),
);

/**
 * Mestre da evolução (ao lado do NPC): evoluir de tier, as redistribuições (a 1ª de cada é grátis)
 * e abrir a terceira vaga de build da classe em uso, paga em ouro (D149).
 */
export const RpgMasterCmd = cmd(
  "rpg.master",
  z
    .object({
      npc,
      action: z.enum([
        "evoluir",
        "redistribuir-atributos",
        "redistribuir-skills",
        "abrir-build",
      ]),
    })
    .strict(),
);

/**
 * Trocar de herói (28/11/2026, a tela Classes): um herói por classe na mesma conta; nível, job, atributos,
 * habilidades e o kit vestido são de cada um, a Proficiência é da conta (`switchClass`, D160). A classe
 * que a conta ainda não tem nasce aqui. Fica para depois da corrida, como equipar. Substitui a troca de
 * classe no Mestre (`rpg.master.class`, 26/11/2026), que zerava o job.
 */
export const RpgHeroSwitchCmd = cmd(
  "rpg.hero.switch",
  z.object({ cls: z.enum(CLASS_IDS) }).strict(),
);

// ------------------------------------------------------------ equipamento

export const RpgEquipCmd = cmd("rpg.equip", z.object({ uid: ref }).strict());
export const RpgUnequipCmd = cmd(
  "rpg.unequip",
  z.object({ slot: z.enum(GEAR_SLOTS) }).strict(),
);
/** "Escolher o melhor sozinho": liga/desliga e, com `apply`, aplica agora. */
export const RpgAutoEquipCmd = cmd(
  "rpg.autoequip",
  z
    .object({ on: z.boolean().optional(), apply: z.boolean().optional() })
    .strict(),
);
export const RpgDiscardCmd = cmd(
  "rpg.discard",
  z.object({ uid: ref }).strict(),
);
/** Quando beber na corrida: vida e mana abaixo destas frações. */
export const RpgSuppliesCmd = cmd(
  "rpg.supplies",
  z.object({ hp: pct, mp: pct }).strict(),
);
/** O tamanho de poção que vai no cinto (D35). */
export const RpgBeltCmd = cmd(
  "rpg.belt",
  z
    .object({
      kind: z.enum(["hp", "mp"]),
      size: z.enum(["pequena", "media", "grande"]),
    })
    .strict(),
);
/** A munição que o arco e a besta usam primeiro (D75). */
export const RpgAmmoCmd = cmd(
  "rpg.ammo",
  z.object({ grade: z.enum(["comum", "afiada", "runica"]) }).strict(),
);

// ------------------------------------------------------------ NPCs

export const itemBaseSchema = z.union([
  z.object({ slot: z.literal("arma"), family: z.enum(FAMILY_IDS) }).strict(),
  z
    .object({ slot: z.literal("secundaria"), offhand: z.enum(OFFHAND_IDS) })
    .strict(),
  z
    .object({ slot: z.enum(ARMOR_SLOTS), weight: z.enum(ARMOR_WEIGHTS) })
    .strict(),
  z.object({ slot: z.enum(["colar", "anel"]) }).strict(),
]);
const count = z.number().int().min(1).max(10_000);
/** Mercador (ao lado do NPC): poção por tipo e tamanho, munição em pacotes, Comum do tier. */
export const RpgShopBuyCmd = cmd(
  "rpg.shop.buy",
  z
    .object({
      npc,
      buy: z.discriminatedUnion("kind", [
        z
          .object({
            kind: z.literal("pocao"),
            type: z.enum(["hp", "mp"]),
            size: z.enum(["pequena", "media", "grande"]),
            count,
          })
          .strict(),
        z
          .object({
            kind: z.literal("municao"),
            grade: z.enum(["comum", "afiada", "runica"]),
            packs: count,
          })
          .strict(),
        z.object({ kind: z.literal("item"), base: itemBaseSchema }).strict(),
      ]),
    })
    .strict(),
);
/** Vende um item da mochila (10% do preço base); do +14, só com `confirm`. */
export const RpgShopSellCmd = cmd(
  "rpg.shop.sell",
  z.object({ npc, uid: ref, confirm: z.boolean().optional() }).strict(),
);
/** Vende vários itens da mochila numa gravação só (tudo ou nada); com +14, só com `confirm`. */
export const RpgShopSellManyCmd = cmd(
  "rpg.shop.sell.many",
  z
    .object({
      npc,
      uids: z.array(ref).min(1).max(BATCH_MAX),
      confirm: z.boolean().optional(),
    })
    .strict(),
);
/**
 * Ferreiro: refinar (com a Pedra de Proteção opcional), reforjar (os afixos de `locks`, pela posição na
 * peça, ficam; D159) ou desmontar.
 */
export const RpgSmithCmd = cmd(
  "rpg.smith",
  z
    .object({
      npc,
      action: z.enum(["refinar", "reforjar", "desmontar"]),
      uid: ref,
      protect: z.boolean().optional(),
      locks: z.array(z.number().int().min(0).max(5)).max(5).optional(),
    })
    .strict(),
);
/** Ferreiro: desmonta vários itens da mochila numa gravação só (tudo ou nada). */
export const RpgSmithDismantleManyCmd = cmd(
  "rpg.smith.dismantle.many",
  z.object({ npc, uids: z.array(ref).min(1).max(BATCH_MAX) }).strict(),
);
/**
 * Ferreiro: o perk do lendário (27/11/2026): rolar o perk `slot` (1 Essência; o `slot` 1 só na Arma
 * Suprema, D68). Vale vestido ou na mochila; não na corrida.
 */
export const RpgSmithPerkCmd = cmd(
  "rpg.smith.perk",
  z
    .object({
      npc,
      uid: ref,
      action: z.literal("rolar"),
      slot: z.number().int().min(0).max(1).optional(),
    })
    .strict(),
);
/**
 * Ferreiro: forjar a Arma Suprema (D68): a `base` (vestida ou na mochila) e as outras lendárias da
 * mesma família e iL, na mochila. Quantas, quem diz é a receita (`supreme.inputs − 1`, D111: 2): o fio
 * só põe o teto, e o cliente antigo que manda 4 leva o erro da receita, não um comando recusado.
 * Não na corrida.
 */
export const RpgSmithSupremeCmd = cmd(
  "rpg.smith.supreme",
  z
    .object({ npc, base: ref, uids: z.array(ref).min(1).max(8) })
    .strict(),
);
/**
 * Banqueiro: guardar itens da mochila no cofre da conta ou retirar (tudo ou nada). O cofre saiu e voltou
 * no mesmo dia (28/11/2026), da conta e só de itens: o ouro é da conta (o `rpg.bank` de antes não volta).
 */
export const RpgVaultManyCmd = cmd(
  "rpg.vault.many",
  z
    .object({
      npc,
      action: z.enum(["guardar", "retirar"]),
      uids: z.array(ref).min(1).max(BATCH_MAX),
    })
    .strict(),
);
/**
 * Mula. Transferência para outro jogador (taxa de 2% no ouro, 5 × ouro do lacaio por item; item do +14 pede
 * `confirmations: 2`). `to` é o id da pessoa.
 */
export const RpgTransferCmd = cmd(
  "rpg.bank.transfer",
  z
    .object({
      npc,
      to: ref,
      gold: z.number().int().min(0).max(1e12),
      uids: z.array(ref).max(20),
      confirmations: z.number().int().min(1).max(2),
    })
    .strict(),
);

// ------------------------------------------------------------ grupo e corrida (mesmo desenho de antes)

export const RpgLobbyCreateCmd = cmd(
  "rpg.lobby.create",
  z.object({ tv: npc, dungeon: npc }).strict(),
);
export const RpgLobbyJoinCmd = cmd(
  "rpg.lobby.join",
  z.object({ tv: npc, id: ref.optional() }).strict(),
);
export const RpgLobbyLeaveCmd = cmd(
  "rpg.lobby.leave",
  z.object({ disband: z.boolean().optional() }).strict().optional(),
);
/**
 * O líder pede a largada (26/11/2026): a corrida sai depois da contagem de 3 s, e espera enquanto
 * alguém do grupo está na ficha ou num NPC (`rpg.lobby.prep`). `cancel`: desiste da largada.
 */
export const RpgLobbyStartCmd = cmd(
  "rpg.lobby.start",
  z.object({ cancel: z.boolean().optional() }).strict().optional(),
);
/** O que segura a largada do grupo: a ficha do herói ou um NPC aberto (o Mercador não segura). */
export const PREP_KINDS = [
  "heroi",
  "ferreiro",
  "banqueiro",
  "mestre",
  // A tela Classes (28/11/2026): trocar de herói muda o grupo.
  "classes",
] as const;
export type RpgPrepKind = (typeof PREP_KINDS)[number];
/** A pessoa abriu (ou fechou, `what: null`) uma janela que segura a largada do grupo. */
export const RpgLobbyPrepCmd = cmd(
  "rpg.lobby.prep",
  z.object({ what: z.enum(PREP_KINDS).nullable() }).strict(),
);
export const RpgLobbyDungeonCmd = cmd(
  "rpg.lobby.dungeon",
  z.object({ dungeon: npc }).strict(),
);
export const RpgLobbyLoopCmd = cmd(
  "rpg.lobby.loop",
  z.object({ on: z.boolean() }).strict(),
);
/**
 * As poções que a próxima corrida pede de cada herói do grupo de quem pergunta (D140): o servidor
 * faz a previsão para o grupo e a DG de agora e responde com `rpg.supply`.
 */
export const RpgLobbySupplyCmd = cmd("rpg.lobby.supply", empty);
/** Sai da corrida: livre na hora, sem a recompensa dela (o que gastou até ali fica gasto). */
export const RpgRunLeaveCmd = cmd("rpg.run.leave", empty);
/** Assistir uma corrida de outra sala (o quadro do menu). */
export const RpgRunWatchCmd = cmd(
  "rpg.run.watch",
  z.object({ id: ref }).strict(),
);
export const RpgBoardCmd = cmd("rpg.board", empty);
/**
 * O ganho por hora do herói em cada DG (a aba "Ganho" do medidor, 27/11/2026): as corridas fechadas
 * das últimas 24 h ou dos últimos 7 dias.
 */
export const RpgStatsCmd = cmd(
  "rpg.stats",
  z.object({ days: z.union([z.literal(1), z.literal(7)]) }).strict(),
);
/** O ranking de todo o Muchat (28/11/2026): o top 10 sozinho e em grupo, pela DG mais difícil vencida. */
export const RpgRankCmd = cmd("rpg.rank", empty);

/**
 * O baú compartilhado (28/11/2026, o dono: "um baú compartilhado; todos podem pôr/pegar item de lá"):
 * um por servidor do Muchat, aberto em qualquer baú do mapa (apagar ou mudar o baú de lugar não perde
 * nada). `chest` é o baú ao lado do qual a pessoa está: o servidor confere a distância. Pôr sai da
 * mochila; pegar vai para a mochila e o que não couber, para o cofre. +14 e Lendário pedem `confirm`.
 *
 * Sem limite de itens desde 04/12/2026 (o dono: "retira o limite do baú compartilhado"; eram 100). O
 * teto que fica é físico: o documento do baú (no Mongo, e inteiro para quem abre a janela) não passa
 * de 1 MB. Um item ocupa ~270 bytes (medido no baú de produção), então cabem ~3.800.
 */
export const CHEST_DOC_MAX_BYTES = 1024 * 1024;
/** Quantas linhas do histórico do baú o servidor guarda (e manda). */
export const CHEST_LOG_KEEP = 40;
/** Item que passa 5 dias no baú some (28/11/2026, o dono). O ouro não some. */
export const CHEST_ITEM_TTL_MS = 5 * 24 * 60 * 60_000;
export const RpgChestCmd = cmd("rpg.chest", z.object({ chest: ref }).strict());
export const RpgChestPutCmd = cmd(
  "rpg.chest.put",
  z
    .object({
      chest: ref,
      uids: z.array(ref).min(1).max(BATCH_MAX),
      confirm: z.boolean().optional(),
    })
    .strict(),
);
export const RpgChestTakeCmd = cmd(
  "rpg.chest.take",
  z.object({ chest: ref, uids: z.array(ref).min(1).max(BATCH_MAX) }).strict(),
);
/** O ouro do baú (28/11/2026): positivo põe da mão, negativo pega para a mão. */
export const RpgChestGoldCmd = cmd(
  "rpg.chest.gold",
  z
    .object({
      chest: ref,
      gold: z
        .number()
        .int()
        .min(-1e12)
        .max(1e12)
        .refine((x) => x !== 0),
    })
    .strict(),
);

export const RpgCommand = z.discriminatedUnion("t", [
  RpgOpenCmd,
  RpgClassCmd,
  RpgDojoStartCmd,
  RpgDojoStopCmd,
  RpgAttrsCmd,
  RpgSkillSpendCmd,
  RpgBuildSpendCmd,
  RpgBuildSwapCmd,
  RpgBuildHoldCmd,
  RpgBuildGoalCmd,
  RpgSkillSlotsCmd,
  RpgRankCmd,
  RpgSkillAiCmd,
  RpgMasterCmd,
  RpgHeroSwitchCmd,
  RpgEquipCmd,
  RpgUnequipCmd,
  RpgAutoEquipCmd,
  RpgDiscardCmd,
  RpgSuppliesCmd,
  RpgBeltCmd,
  RpgAmmoCmd,
  RpgShopBuyCmd,
  RpgShopSellCmd,
  RpgShopSellManyCmd,
  RpgSmithCmd,
  RpgSmithDismantleManyCmd,
  RpgSmithPerkCmd,
  RpgSmithSupremeCmd,
  RpgTransferCmd,
  RpgVaultManyCmd,
  RpgLobbyCreateCmd,
  RpgLobbyJoinCmd,
  RpgLobbyLeaveCmd,
  RpgLobbyStartCmd,
  RpgLobbyDungeonCmd,
  RpgLobbyLoopCmd,
  RpgLobbySupplyCmd,
  RpgLobbyPrepCmd,
  RpgRunLeaveCmd,
  RpgRunWatchCmd,
  RpgBoardCmd,
  RpgStatsCmd,
  RpgChestCmd,
  RpgChestPutCmd,
  RpgChestTakeCmd,
  RpgChestGoldCmd,
]);
export type RpgCommand = z.infer<typeof RpgCommand>;

/** `null` = não é comando do jogo idle (o gateway segue para os outros parsers). */
/**
 * Lê um comando `rpg.*`. Recusado pelo esquema, devolve o `id` da mensagem (quando há um válido)
 * para o gateway responder com `re`: sem ele o app esperava 10 s e mostrava um erro genérico.
 */
export function parseRpgCommand(
  raw: string,
):
  | { ok: true; cmd: RpgCommand }
  | { ok: false; error: string; id?: string }
  | null {
  if (raw.length > MAX_FRAME_BYTES) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof json !== "object" || json === null) return null;
  const t = (json as { t?: unknown }).t;
  if (typeof t !== "string" || !t.startsWith("rpg.")) return null;
  const res = RpgCommand.safeParse(json);
  if (res.success) return { ok: true, cmd: res.data };
  const id = env.id.safeParse((json as { id?: unknown }).id);
  return {
    ok: false,
    error: "invalid_message",
    ...(id.success ? { id: id.data } : {}),
  };
}

// ------------------------------------------------------------ eventos do servidor

/**
 * O estado do herói: o documento v5 inteiro (o app calcula o resto com o núcleo) e o que só o
 * servidor sabe — o treino no Dojô e a corrida em andamento (a stamina saiu do jogo em 27/11/2026).
 */
export interface RpgHeroState {
  hero: HeroV5;
  /** Treino no Dojô: o boneco e desde quando (o app projeta o XP pelo relógio). */
  dojo: { instance: string; since: number } | null;
  /** Na dungeon agora: até quando, e com que classe (28/11/2026; ausente na marca de antes). */
  run: { id: string; dungeon: string; ends_at: number; cls?: ClassId } | null;
  /** Taxa de XP do servidor em vigor. */
  rates: { exp: number };
  /**
   * As DGs que o herói já concluiu (o grupo venceu com ele; 26/11/2026), ids canônicos na ordem do
   * catálogo. Ausente: servidor anterior a isso (o app trata como nenhuma).
   */
  cleared?: string[];
}

export interface RpgStateEvent {
  v: 1;
  t: "rpg.state";
  re?: string;
  /**
   * `hero` null: a pessoa ainda não escolheu a classe (jogador novo). `classes`: as classes que este
   * servidor deixa criar (Fase 5: as novas só entram quando o operador abre); ausente em servidor
   * anterior a isso, que só conhece as do lançamento.
   */
  d: {
    server_now: number;
    rev: number;
    hero: RpgHeroState | null;
    classes?: ClassId[];
  };
}

/** Um membro do grupo como a sala vê. */
export interface RpgLobbyMember {
  user_id: string;
  name: string;
  cls: ClassId;
  level: number;
  /**
   * As regiões cujo Chefe o herói já pode enfrentar (concluiu as Caçadas e Masmorras dela; 26/11/2026).
   * Ausente: servidor anterior a isso.
   */
  regions?: number[];
  /**
   * O que a build ativa do herói entrega e o que o kit ainda tem (Fase 4, D98): a TV mostra o grupo
   * diante do que o chefe da DG pede. Ausente: servidor anterior a isso.
   */
  caps?: BuildCaps;
  /** O que o herói tem nas mãos, para a TV desenhar o grupo (22/12/2026). Ausente: servidor de antes. */
  look?: GearLook;
}

/** Como a corrida acabou para o grupo: o resultado da luta, ou "retirada" (todos saíram antes). */
export type RpgRunEnd = RunOutcome | "retirada";

export type RpgLoopStop =
  | "derrota"
  | "start_failed"
  | "offline"
  | "leader_left"
  | "retreat"
  /** A largada esperou demais por alguém na ficha ou num NPC (`stopped_detail`: os nomes). */
  | "prep";

/** O grupo de uma TV (fica montado entre as corridas). */
export interface RpgLobbyView {
  id: string;
  tv: string;
  room: string;
  /** Id da DG do catálogo (balance/dungeons/catalog.ts). */
  dungeon: string;
  leader: string;
  members: RpgLobbyMember[];
  /** Tamanho máximo do grupo para esta DG. */
  max: number;
  expires_at: number;
  state: "forming" | "running" | "ready";
  run_id: string | null;
  runs: number;
  loop: boolean;
  next_at: number | null;
  last: RpgRunEnd | null;
  stopped: RpgLoopStop | null;
  stopped_detail: string | null;
  /**
   * A largada pedida (pelo líder ou pelo loop) que ainda não saiu: espera quem está se preparando e
   * depois conta 3 s. Servidor antigo não manda (o app trata como false).
   */
  pending?: boolean;
  /** A largada pendente veio do loop (só quem deixou a tela aberta acompanha). */
  pending_auto?: boolean;
  /** Quando a corrida sai (a contagem); null enquanto alguém se prepara. */
  start_at?: number | null;
  /** Quem está na ficha ou num NPC agora (segura a largada). */
  prep?: { user_id: string; what: RpgPrepKind }[];
}

export interface RpgLobbyEvent {
  v: 1;
  t: "rpg.lobby";
  d: {
    tv: string;
    id?: string;
    lobby: RpgLobbyView | null;
    ended?: "started" | "cancelled" | "expired";
    started?: { dungeon: string; members: RpgLobbyMember[] };
  };
}

/** Um herói na corrida, como a tela vê (o necessário para as barras e a barra de skills). */
export interface RpgRunMemberView {
  user_id: string;
  name: string;
  cls: ClassId;
  level: number;
  /** Job e Proficiência guardada (os retratos da tela da corrida; corridas antigas não trazem). */
  job?: number;
  proficiency?: number;
  hp_max: number;
  mp_max: number;
  /** O que veste (o app desenha o herói e os ícones). */
  equipment: HeroV5["equipment"];
  /**
   * As skills dos slots nesta corrida: a mana e a recarga final, como o motor usa (Eficiência,
   * recarga global da DES e dos afixos, nunca abaixo de 50% da base). `res`: o recurso de classe que
   * a skill pede para sair (a Fúria; só vem quando pede). O valor de cada segundo vem no quadro (`r`).
   */
  skills: { id: string; mana: number; cd_ms: number; res?: number }[];
  supplies: HeroV5["supplies"];
  belt: HeroV5["belt"];
  /** Poções no cinto no começo (vida e mana do tamanho equipado). */
  potions: { hp: number; mp: number };
  /**
   * Munição no começo, de todos os tipos (D75; só quem largou de arco ou besta). O que resta a cada
   * segundo vem no quadro (`am`).
   */
  ammo?: number;
}

/**
 * Uma corrida (os monstros de cada sala o app tira de `dungeonRooms(dungeon, members.length)`, que é
 * determinístico): quem, onde e quando acaba.
 */
export interface RpgRunView {
  id: string;
  tv: string;
  room: string;
  dungeon: string;
  started_at: number;
  ends_at: number;
  members: RpgRunMemberView[];
  auto: boolean;
}

/**
 * O que cada um levou no fim (D4: quem caiu leva o que rendeu até cair, sem o bônus de fim; D130: na
 * derrota do grupo, só uma parte do XP e do ouro dos abates).
 */
export interface RpgRunMemberEnd {
  user_id: string;
  dead: boolean;
  /** Saiu antes do fim: não leva nada desta corrida. */
  retreated: boolean;
  reward: {
    xp: number;
    job_xp: number;
    gold: number;
    /** D142: a parte de `gold` que veio do rateio das poções do grupo (negativa: pagou). */
    potion_share?: number;
    items: OwnedItem[];
    ores: Partial<Record<Material, number>>;
    stones: number;
  } | null;
  /**
   * Itens que ficaram para trás: só quando o herói já guarda tantos itens que o documento dele não
   * comporta mais (a mochila não tem limite desde 28/11/2026; XP e ouro entram assim mesmo).
   */
  left: OwnedItem[];
  potions_used: { hp: number; mp: number };
  ammo_used: number;
  levels_gained: number;
  jobs_gained: number;
}

export interface RpgRunEndView {
  outcome: RpgRunEnd;
  members: RpgRunMemberEnd[];
}

/** Um evento do registro com o segundo e a sala em que aconteceu. */
export type RpgRunFeedItem = RunFrame["e"][number] & { at: number; st: number };

/** A corrida até agora, para quem chega: o último quadro, o registro recente e o fim, se acabou. */
export interface RpgRunEvent {
  v: 1;
  t: "rpg.run";
  d: {
    run: RpgRunView;
    frame: RunFrame | null;
    feed: RpgRunFeedItem[];
    /** Estado de cada herói no fim de `frame` (poções e recargas que faltam). */
    carry?: HeroCarry[];
    end?: RpgRunEndView;
    /** O medidor até `frame` (dano, dano recebido e cura de cada herói; 26/11/2026). */
    meter?: RunMeter;
  };
}

/** Os segundos que passaram desde o último envio (normalmente um). */
export interface RpgRunTickEvent {
  v: 1;
  t: "rpg.run.tick";
  d: { id: string; frames: RunFrame[] };
}

export interface RpgBoardRun {
  id: string;
  dungeon: string;
  room: string;
  tv: string;
  started_at: number;
  ends_at: number;
  members: RpgLobbyMember[];
}

export interface RpgBoardEvent {
  v: 1;
  t: "rpg.board";
  re?: string;
  d: { lobbies: RpgLobbyView[]; runs: RpgBoardRun[] };
}

/** O ganho de uma DG na janela pedida (os totais; o app divide pelo tempo). */
export interface RpgGainDungeonView {
  dungeon: string;
  runs: number;
  wins: number;
  /** Corridas em que o herói caiu. */
  deaths: number;
  /** Segundos das corridas (os quadros). */
  run_s: number;
  /** Segundos com a largada entre uma corrida e a próxima: o divisor do "por hora". */
  cycle_s: number;
  /**
   * O XP (e o de job) que essas corridas dão hoje: sem a stamina, que valia até 27/11/2026 e saiu do
   * jogo, e com a taxa do servidor de agora. É o que compara as DGs.
   */
  xp: number;
  job_xp: number;
  gold: number;
}

export interface RpgStatsEvent {
  v: 1;
  t: "rpg.stats";
  re?: string;
  d: {
    days: 1 | 7;
    /** Desde quando (ms) as corridas contam. */
    since: number;
    /** Corridas lidas; `capped`: bateu no teto e as mais antigas da janela ficaram fora. */
    runs: number;
    capped: boolean;
    /** A largada medida entre as corridas (mediana, segundos). */
    lead_s: number;
    /** Da que mais rende XP por hora para a que menos rende. */
    dungeons: RpgGainDungeonView[];
  };
}

/** Uma linha do ranking: a DG mais difícil que o herói (ou o grupo) venceu, quando, e quem estava. */
export interface RpgRankRow {
  dungeon: string;
  /** Quando começou a corrida que deu o recorde (ms). */
  at: number;
  members: { user_id: string; name: string; cls: ClassId; level: number }[];
  /** O servidor do Muchat onde a corrida aconteceu (null: o servidor não existe mais). */
  server: { id: string; name: string | null };
}

export interface RpgRankEvent {
  v: 1;
  t: "rpg.rank";
  re?: string;
  d: { solo: RpgRankRow[]; grupo: RpgRankRow[] };
}

/** As poções de um herói do grupo diante do que a próxima corrida pede (D140). */
export interface RpgSupplyMember {
  user_id: string;
  /** O que ele tem agora do tamanho que leva no cinto. */
  hp: number;
  mp: number;
  /**
   * O que a previsão diz que ele bebe na corrida (`run/supply.ts`). `null`: sem previsão desta vez
   * (o servidor ainda não tinha o herói de alguém do grupo à mão).
   */
  need: { hp: number; mp: number } | null;
}

export interface RpgSupplyEvent {
  v: 1;
  t: "rpg.supply";
  re?: string;
  /**
   * `dungeon` null e `members` vazio: quem perguntou não está em grupo. `won` falso: o grupo cai na
   * previsão mesmo sem limite de poção, e `need` é só o que cada um bebe até cair (um piso). `you`:
   * quem perguntou (o Mercador acha a própria linha por ele, D141).
   */
  d: {
    dungeon: string | null;
    won: boolean;
    you: string;
    members: RpgSupplyMember[];
  };
}

/**
 * Uma linha do histórico do baú: quem pôs ou pegou o quê (os 3 primeiros itens e o total, ou o ouro).
 * `sumiu`: itens que passaram de 5 dias no baú (sem pessoa: `user_id` e `name` vazios).
 */
export interface RpgChestLogRow {
  at: number;
  user_id: string;
  name: string;
  action: "pos" | "pegou" | "sumiu";
  items: { name: string; rarity: RarityId; refine: number }[];
  count: number;
  /** Ouro posto ou pego (sem itens). */
  gold?: number;
}

/**
 * O baú do servidor: os itens (o mais antigo primeiro), quando cada um entrou (`put_at`, pelo uid; some
 * em `put_at + ttl_ms`), o ouro e o histórico (o mais novo primeiro).
 */
export interface RpgChestEvent {
  v: 1;
  t: "rpg.chest";
  re?: string;
  d: {
    rev: number;
    items: OwnedItem[];
    put_at: Record<string, number>;
    ttl_ms: number;
    gold: number;
    log: RpgChestLogRow[];
  };
}

/** Alguém mexeu no baú: quem está com ele aberto pede de novo (`rpg.chest`). Vai para o Espaço todo. */
export interface RpgChestChangedEvent {
  v: 1;
  t: "rpg.chest.changed";
  d: { rev: number };
}

/** Os erros que o servidor devolve em `error.d.code` (mais os das ações do herói, em `reason`). */
export type RpgErrorCode =
  | "rate_limited"
  | "game_disabled"
  | "not_allowed"
  | "internal"
  | "no_hero"
  | "has_hero"
  | "in_run"
  | "training"
  | "not_near"
  | "changed"
  | "refused";
