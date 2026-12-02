import type { ClassId } from "./content.ts";

/**
 * As classes que calibram os monstros e as poções (spec §11.2 e §17), num lugar só. Tudo o que o jogo
 * gera "a partir do herói de referência" lê daqui: o golpe e a vida de cada monstro
 * (monsters/table.generated.ts, pelo scripts/gen-monsters.ts) e a cura das poções.
 *
 * Quem NÃO está aqui não pesa na tabela de monstros: hoje o druida não ancora nada, e o padre só
 * entra pelo DPS do grupo. Uma classe nova de tanque, suporte ou dano nasce fora das âncoras; pô-la
 * numa lista muda a tabela inteira e pede `gen-monsters` e `gen-edge` (e o ok do dono). Trocar uma
 * classe de lugar aqui é mudança de balanceamento, não refatoração.
 */
export const CALIBRATION_ANCHORS = {
  /** Golpe do chefe e Golpe Pesado: a média da vida e da redução física destes tanques. */
  bossHitTanks: ["guerreiro", "paladino"],
  /**
   * O "alvo de pano": golpe do lacaio, do elite e do chefe menor (vida e redução física dele), Pulso
   * (redução mágica dele) e a cura da poção de vida (fração da vida dele).
   */
  softTarget: "cacador",
  /** Vida do chefe de Masmorra e de Região: o dano por segundo deste grupo no boneco, 80 s. */
  partyDps: ["guerreiro", "padre", "mago", "cacador"],
  /** Vida do lacaio, do elite e do chefe menor: a média do dano por segundo destas, sozinhas, 60 s. */
  soloDps: ["mago", "cacador", "assassino"],
  /** Cura da poção de mana: fração da mana-base desta classe. */
  manaPotion: "mago",
} as const satisfies {
  bossHitTanks: readonly ClassId[];
  softTarget: ClassId;
  partyDps: readonly ClassId[];
  soloDps: readonly ClassId[];
  manaPotion: ClassId;
};

/** Toda classe que aparece em alguma âncora, sem repetir. */
export function anchorClasses(): ClassId[] {
  const A = CALIBRATION_ANCHORS;
  return [
    ...new Set<ClassId>([
      ...A.bossHitTanks,
      A.softTarget,
      ...A.partyDps,
      ...A.soloDps,
      A.manaPotion,
    ]),
  ];
}
