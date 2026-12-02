import type { ClassId } from "../../content.ts";
import { GUERREIRO_KIT } from "./guerreiro.ts";
import type { ClassKit } from "./schema.ts";

/**
 * As classes que já têm kit na build nova (Fase 3 do rework). A virada é classe por classe: quem
 * ainda não está aqui segue na build antiga (`SKILLS_BY_CLASS`) até a ficha dela entrar.
 */
export const KITS_V2: Partial<Record<ClassId, ClassKit>> = {
  guerreiro: GUERREIRO_KIT,
};

/** A classe já virou? */
export function hasKitV2(cls: ClassId): boolean {
  return KITS_V2[cls] !== undefined;
}
