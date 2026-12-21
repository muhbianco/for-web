import { Show } from "solid-js";

import type { ClassId } from "@muchat/space-core/game/ot/balance";

import { EMBLEM, classEmblemPixels } from "./pixelArt";

const cache = new Map<ClassId, string | null>();

/** O brasão 16×16 num canvas, guardado como imagem (um por classe); null sem canvas 2D. */
function emblemUrl(cls: ClassId): string | null {
  const hit = cache.get(cls);
  if (hit !== undefined) return hit;
  const px = classEmblemPixels(cls);
  let url: string | null = null;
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
  cache.set(cls, url);
  return url;
}

/**
 * O brasão da classe (peças 70 e 71, D150 e D151): o desenho em pixel art, na cor dela, em todo
 * lugar em que a classe aparece. Tamanhos em múltiplos de 16 (a arte não borra). Decorativo: o nome
 * da classe ou do herói vai sempre escrito ao lado. As nove classes têm o seu.
 */
export function ClassEmblem(props: { cls: ClassId; size?: 16 | 32 | 48 | 64 }) {
  const px = () => props.size ?? 16;
  return (
    <Show when={emblemUrl(props.cls)}>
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
