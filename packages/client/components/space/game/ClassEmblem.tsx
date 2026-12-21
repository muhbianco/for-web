import { Show } from "solid-js";

import type { ClassId } from "@muchat/space-core/game/ot/balance";

import { Symbol } from "@revolt/ui/components/utils/Symbol";

import { EMBLEM, classEmblemPixels } from "./pixelArt";

/** O ícone genérico da classe: vale enquanto o brasão dela não foi desenhado. */
export const CLASS_ICON: Record<ClassId, string> = {
  guerreiro: "swords",
  paladino: "shield",
  padre: "church",
  druida: "eco",
  mago: "wand_stars",
  cacador: "my_location",
  assassino: "skull",
  monge: "sports_martial_arts",
  alquimista: "science",
};

const cache = new Map<ClassId, string | null>();

/** O brasão 16×16 num canvas, guardado como imagem (um por classe). */
function emblemUrl(cls: ClassId): string | null {
  const hit = cache.get(cls);
  if (hit !== undefined) return hit;
  const px = classEmblemPixels(cls);
  let url: string | null = null;
  if (px) {
    const canvas = document.createElement("canvas");
    canvas.width = EMBLEM;
    canvas.height = EMBLEM;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      for (let i = 0; i < px.length; i++) {
        const c = px[i];
        if (!c) continue;
        ctx.fillStyle = c;
        ctx.fillRect(i % EMBLEM, Math.floor(i / EMBLEM), 1, 1);
      }
      url = canvas.toDataURL();
    }
  }
  cache.set(cls, url);
  return url;
}

/**
 * O brasão da classe (peça 70, D150): o desenho em pixel art, na cor dela, em todo lugar em que a
 * classe aparece. Tamanhos em múltiplos de 16 (a arte não borra). Decorativo: o nome da classe ou do
 * herói vai sempre escrito ao lado. Classe sem brasão ainda mostra o ícone genérico de antes; com
 * `emblemOnly` não mostra nada (os lugares que nunca tiveram ícone não ganham o genérico).
 */
export function ClassEmblem(props: {
  cls: ClassId;
  size?: 16 | 32 | 48 | 64;
  emblemOnly?: boolean;
}) {
  const px = () => props.size ?? 16;
  return (
    <Show
      when={emblemUrl(props.cls)}
      fallback={
        <Show when={!props.emblemOnly}>
          <Symbol size={Math.round(px() * 0.875)}>
            {CLASS_ICON[props.cls]}
          </Symbol>
        </Show>
      }
    >
      {(url) => (
        // Um <img> simples: num componente estilizado, width e height virariam estilo.
        <img
          src={url()}
          width={px()}
          height={px()}
          alt=""
          draggable={false}
          style={{
            display: "inline-block",
            "flex-shrink": 0,
            "image-rendering": "pixelated",
            "vertical-align": px() > 16 ? "middle" : "-3px",
          }}
        />
      )}
    </Show>
  );
}
