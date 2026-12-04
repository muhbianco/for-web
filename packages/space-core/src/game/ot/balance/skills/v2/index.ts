import type { ClassId } from "../../content.ts";
import { skillOf } from "../index.ts";
import type { SkillContent } from "../schema.ts";
import { ALQUIMISTA_KIT } from "./alquimista.ts";
import { ASSASSINO_KIT } from "./assassino.ts";
import { CACADOR_KIT } from "./cacador.ts";
import { DRUIDA_KIT } from "./druida.ts";
import { GUERREIRO_KIT } from "./guerreiro.ts";
import { MAGO_KIT } from "./mago.ts";
import { MONGE_KIT } from "./monge.ts";
import { PADRE_KIT } from "./padre.ts";
import { PALADINO_KIT } from "./paladino.ts";
import type { ClassKit } from "./schema.ts";

/**
 * As classes que já têm kit na build nova (Fase 3 do rework). A virada é classe por classe: quem
 * ainda não está aqui segue na build antiga (`SKILLS_BY_CLASS`) até a ficha dela entrar.
 */
export const KITS_V2: Partial<Record<ClassId, ClassKit>> = {
  guerreiro: GUERREIRO_KIT,
  paladino: PALADINO_KIT,
  padre: PADRE_KIT,
  druida: DRUIDA_KIT,
  assassino: ASSASSINO_KIT,
  cacador: CACADOR_KIT,
  mago: MAGO_KIT,
  monge: MONGE_KIT,
  alquimista: ALQUIMISTA_KIT,
};

/** A classe já virou? */
export function hasKitV2(cls: ClassId): boolean {
  return KITS_V2[cls] !== undefined;
}

/** O que as telas leem de uma skill nas duas builds: nome, tier, alvo, efeitos de base e IA padrão. */
export type SkillInfo = Omit<SkillContent, "mechanics">;

/**
 * A skill pelo id, para mostrar (nome, ícone, cor do dano): a da build nova quando a classe já
 * virou, senão a da antiga. A calibragem segue lendo `skillOf`, que é só a build antiga.
 */
export function skillInfoOf(cls: ClassId, id: string): SkillInfo | undefined {
  return KITS_V2[cls]?.skills.find((s) => s.id === id) ?? skillOf(cls, id);
}
