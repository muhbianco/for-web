/**
 * A prancha da identidade visual de uma classe (peças 70 e 71, D150 e D151), no laboratório: as nove
 * cores, as nove classes lado a lado como aparecem na cena, o brasão nos três tamanhos e, ampliados,
 * o boneco antes e depois da peça da classe e a assinatura dela. Tudo sai das funções que o jogo usa;
 * a prancha só monta os desenhos lado a lado, nas posições em que a cena os põe.
 * Estilo direto no elemento: o CSS do app não lê a pasta do laboratório.
 */
import { type JSX, For, onMount } from "solid-js";

import type { AvatarGear } from "@muchat/space-core";
import {
  type ClassId,
  CLASSES,
  CLASS_COLOR,
  CLASS_IDS,
  classTones,
} from "@muchat/space-core/game/ot/balance";

import { ClassEmblem } from "../../components/space/game/ClassEmblem";
import { gameFrame } from "../../components/space/game/gameTheme";

type Game = typeof import("@muchat/space-client/game");

const ZOOM = 6;
const STRIP_ZOOM = 4;
const RAGE = "#ff7a2e";
/** A cor da auréola do padre na cena (dourada, não a cor da classe). */
const HALO = "#ffd86b";
const TILE = 16;

const wear = (
  weight: "leve" | "media" | "pesada",
  weapon?: string,
  shield?: string,
): AvatarGear => ({
  ...(weapon ? { weapon } : {}),
  ...(shield ? { shield } : {}),
  head: weight,
  body: weight,
  legs: weight,
  feet: weight,
});

/** Dois jeitos de vestir cada classe: a peça tem de valer por cima de qualquer um. */
const GEARS: Record<ClassId, { label: string; gear: AvatarGear }[]> = {
  guerreiro: [
    {
      label: "Armadura pesada, espada e escudo",
      gear: wear("pesada", "espada", "escudo"),
    },
    { label: "Armadura média, machado", gear: wear("media", "machado") },
  ],
  paladino: [
    {
      label: "Armadura pesada, maça e escudo",
      gear: wear("pesada", "maca", "escudo"),
    },
    { label: "Armadura média, martelo", gear: wear("media", "martelo") },
  ],
  monge: [
    { label: "Roupa leve, punhos", gear: wear("leve") },
    { label: "Armadura média, bastão", gear: wear("media", "bastao") },
  ],
  padre: [
    { label: "Roupa leve, cajado", gear: wear("leve", "cajado") },
    {
      label: "Armadura média, maça e escudo",
      gear: wear("media", "maca", "escudo"),
    },
  ],
  druida: [
    { label: "Roupa leve, bastão", gear: wear("leve", "bastao") },
    { label: "Armadura média, cajado", gear: wear("media", "cajado") },
  ],
  alquimista: [
    { label: "Armadura média, adaga", gear: wear("media", "adaga") },
    { label: "Roupa leve, besta", gear: wear("leve", "besta") },
  ],
  mago: [
    { label: "Roupa leve, cajado", gear: wear("leve", "cajado") },
    { label: "Armadura média, cetro", gear: wear("media", "cetro") },
  ],
  cacador: [
    { label: "Armadura média, arco", gear: wear("media", "arco") },
    { label: "Roupa leve, besta", gear: wear("leve", "besta") },
  ],
  assassino: [
    { label: "Armadura média, adaga", gear: wear("media", "adaga") },
    { label: "Roupa leve, katar", gear: wear("leve", "katar") },
  ],
};

function zoomed(
  src: HTMLCanvasElement,
  caption: string,
  zoom = ZOOM,
  color?: string,
): HTMLElement {
  const fig = document.createElement("figure");
  fig.style.cssText =
    "margin:0;display:flex;flex-direction:column;align-items:center;gap:4px";
  const c = document.createElement("canvas");
  c.style.imageRendering = "pixelated";
  c.width = src.width * zoom;
  c.height = src.height * zoom;
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(src, 0, 0, c.width, c.height);
  const cap = document.createElement("figcaption");
  cap.textContent = caption;
  cap.style.cssText = `font-size:0.7rem;color:${color ?? "#e8e3d8"}`;
  fig.append(c, cap);
  return fig;
}

/** Um desenho em branco na cor que a cena dá a ele pelo `tint`. */
function tinted(src: HTMLCanvasElement, color: string): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = src.width;
  c.height = src.height;
  const ctx = c.getContext("2d")!;
  // Como a tinta da cena (Pixi): multiplica, e o que é escuro na arte continua escuro.
  ctx.drawImage(src, 0, 0);
  ctx.globalCompositeOperation = "multiply";
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.globalCompositeOperation = "destination-in";
  ctx.drawImage(src, 0, 0);
  return c;
}

/**
 * Um quadro em volta da célula do boneco, com folga para o que passa dela. `paint` recebe o canto da
 * célula (`ox`, `oy`): o pé do boneco, a referência da cena, fica em (`ox` + 8, `oy` + 16).
 */
function stage(
  pad: [left: number, top: number, right: number, bottom: number],
  paint: (ctx: CanvasRenderingContext2D, ox: number, oy: number) => void,
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = pad[0] + TILE + pad[2];
  c.height = pad[1] + TILE + pad[3];
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  paint(ctx, pad[0], pad[1]);
  return c;
}

/** O boneco com a chama atrás, como a cena compõe (a chama é branca e entra tingida). */
function withRage(
  hero: HTMLCanvasElement,
  flame: HTMLCanvasElement,
  pad: number,
  top: number,
): HTMLCanvasElement {
  const c = tinted(flame, RAGE);
  const ctx = c.getContext("2d")!;
  ctx.globalCompositeOperation = "source-over";
  ctx.drawImage(hero, pad, top);
  return c;
}

/** O título de um bloco da cena e a faixa de chão de pedra em que os desenhos ficam. */
function sceneRow(title: string): [HTMLElement, HTMLElement] {
  const h = document.createElement("h4");
  h.textContent = title;
  h.style.cssText = "font-size:0.8rem;font-weight:700;margin:0";
  const row = document.createElement("div");
  row.style.cssText =
    "display:flex;flex-wrap:wrap;align-items:flex-end;gap:10px;padding:10px;border-radius:10px;background:#3b3a44";
  return [h, row];
}

/** A assinatura de cada classe, montada sobre o boneco como a cena faz: [legenda, desenho]. */
function signViews(
  g: Game,
  cls: ClassId,
  hero: HTMLCanvasElement,
): [string, HTMLCanvasElement][] {
  const color = CLASS_COLOR[cls];
  switch (cls) {
    case "guerreiro": {
      const flames = g.rageCanvases(hero);
      return [
        ["Enfurecido", withRage(hero, flames[0]!, g.RAGE_PAD, g.RAGE_TOP)],
        ["Enfurecido (2)", withRage(hero, flames[1]!, g.RAGE_PAD, g.RAGE_TOP)],
      ];
    }
    case "paladino":
      return g.signCanvases("resplendor").map((rays, i) => [
        i ? "Convicção (2)" : "Convicção",
        stage([5, 3, 5, 3], (ctx, ox, oy) => {
          ctx.drawImage(tinted(rays, color), ox - 5, oy - 3);
          ctx.drawImage(hero, ox, oy);
        }),
      ]);
    case "monge": {
      const orb = g.signCanvases("esfera")[0]!;
      return [2, 5].map((n) => [
        `${n} de Chi`,
        stage([3, 0, 3, 0], (ctx, ox, oy) => {
          const at = [...Array(n).keys()].map(
            (i) => (i * Math.PI * 2) / n + 0.5,
          );
          const put = (a: number) =>
            ctx.drawImage(
              orb,
              Math.round(ox + 8 + Math.cos(a) * 9) - 2,
              Math.round(oy + 8 + Math.sin(a) * 3) - 2,
            );
          ctx.globalAlpha = 0.6;
          at.filter((a) => Math.sin(a) < 0).forEach(put);
          ctx.globalAlpha = 1;
          ctx.drawImage(hero, ox, oy);
          at.filter((a) => Math.sin(a) >= 0).forEach(put);
        }),
      ]);
    }
    case "padre":
      return [
        [
          "Graça cheia",
          stage([0, 2, 0, 0], (ctx, ox, oy) => {
            ctx.drawImage(
              tinted(g.signCanvases("aureola")[0]!, HALO),
              ox + 2,
              oy - 2,
            );
            ctx.drawImage(hero, ox, oy);
          }),
        ],
      ];
    case "druida": {
      const sprout = g.signCanvases("broto");
      const thorns = g.signCanvases("espinhos")[0]!;
      const planted = (what: HTMLCanvasElement[]) =>
        stage([5, 0, 1, 3], (ctx, ox, oy) => {
          ctx.drawImage(hero, ox, oy);
          for (const w of what)
            if (w === thorns) ctx.drawImage(w, ox + 3, oy + 13);
            else ctx.drawImage(w, ox - 5, oy + 10);
        });
      return [
        ["cura contínua", planted([sprout[0]!])],
        ["cura contínua (2)", planted([sprout[1]!])],
        ["Casca de Espinhos", planted([thorns])],
        ["as duas", planted([sprout[0]!, thorns])],
      ];
    }
    case "alquimista": {
      const flask = g.signCanvases("frasco")[0]!;
      return [
        ["o frasco", flask],
        [
          "no arremesso",
          stage([0, 8, 22, 0], (ctx, ox, oy) => {
            ctx.drawImage(hero, ox, oy);
            ctx.drawImage(flask, ox + 14, oy - 3);
            ctx.globalAlpha = 0.45;
            ctx.drawImage(flask, ox + 24, oy - 8);
            ctx.globalAlpha = 1;
          }),
        ],
      ];
    }
    case "mago": {
      const rings = g.signCanvases("circulo");
      const view = (n: 1 | 2, tint: string) =>
        stage([3, 0, 3, 4], (ctx, ox, oy) => {
          ctx.globalAlpha = n === 2 ? 0.95 : 0.6;
          ctx.drawImage(tinted(rings[n - 1]!, tint), ox - 3, oy + 11);
          ctx.globalAlpha = 1;
          ctx.drawImage(hero, ox, oy);
        });
      return [
        ["1 de Sintonia, fogo", view(1, "#ff9a3c")],
        ["2 de Sintonia, gelo", view(2, "#8fd8ff")],
        ["2 de Sintonia, arcano", view(2, "#c98cff")],
      ];
    }
    case "cacador":
      return [
        [
          "a mira (Marcado)",
          tinted(g.signCanvases("mira")[0]!, classTones(cls)[0]),
        ],
        ["a armadilha", g.signCanvases("armadilha")[0]!],
      ];
    case "assassino": {
      const fans = g.signCanvases("leque");
      return [2, 5].map((n) => [
        `${n} de Combo`,
        stage([g.FAN_LEFT, 0, 0, 0], (ctx, ox, oy) => {
          ctx.drawImage(tinted(fans[n - 1]!, color), ox - g.FAN_LEFT, oy);
          ctx.drawImage(hero, ox, oy);
        }),
      ]);
    }
  }
}

const H3: JSX.CSSProperties = {
  "font-size": "0.85rem",
  "font-weight": 700,
  margin: 0,
  color: "var(--md-sys-color-on-surface-variant)",
};
const CARD: JSX.CSSProperties = {
  padding: "8px",
  "border-radius": "10px",
  background: "var(--md-sys-color-surface-container)",
};

export function IdentityBoard(props: { cls: ClassId; palette?: number }) {
  let scene: HTMLDivElement | undefined;
  let strip: HTMLDivElement | undefined;
  onMount(() => {
    const cls = props.cls;
    const pal = props.palette ?? 1;
    void import("@muchat/space-client/game").then((g) => {
      if (!scene || !strip) return;
      // As nove lado a lado, cada uma num avatar diferente: a classe tem de se ler em qualquer um.
      CLASS_IDS.forEach((id, i) => {
        const fig = g.equippedFrames(pal + i, GEARS[id][0]!.gear, id);
        strip!.append(
          zoomed(fig[0]!, CLASSES[id].titles[1], STRIP_ZOOM, CLASS_COLOR[id]),
        );
      });
      for (const { label, gear } of GEARS[cls]) {
        const [title, row] = sceneRow(label);
        const before = g.equippedFrames(pal, gear);
        const after = g.equippedFrames(pal, gear, cls);
        row.append(
          zoomed(before[0]!, "antes"),
          zoomed(after[0]!, "depois"),
          zoomed(after[3]!, "de frente"),
          ...signViews(g, cls, after[0]!).map(([cap, c]) => zoomed(c, cap)),
        );
        scene.append(title, row);
      }
      if (cls === "guerreiro") {
        const [title, row] = sceneRow("Estandarte de Guerra fincado");
        const banners = g.bannerCanvases(cls);
        row.append(zoomed(banners[0]!, "pano"), zoomed(banners[1]!, "balança"));
        scene.append(title, row);
      }
    });
  });
  return (
    <div
      data-lab="identidade"
      style={{
        ...gameFrame,
        position: "relative",
        "z-index": 2,
        width: "100%",
        "max-width": "980px",
        "box-sizing": "border-box",
        margin: "12px auto",
        padding: "16px",
        "border-radius": "14px",
        display: "flex",
        "flex-direction": "column",
        gap: "10px",
      }}
    >
      <h2 style={{ "font-size": "1.1rem", "font-weight": 800, margin: 0 }}>
        Identidade visual · {CLASSES[props.cls].titles[1]} (peças 70 e 71)
      </h2>
      <h3 style={H3}>As nove cores e os nove brasões</h3>
      <ul
        style={{
          "list-style": "none",
          margin: 0,
          padding: 0,
          display: "grid",
          "grid-template-columns": "repeat(auto-fill, minmax(150px, 1fr))",
          gap: "8px",
        }}
      >
        <For each={CLASS_IDS}>
          {(cls) => (
            <li
              style={{
                ...CARD,
                display: "flex",
                "flex-direction": "column",
                gap: "4px",
              }}
            >
              <i
                style={{
                  height: "18px",
                  "border-radius": "6px",
                  background: CLASS_COLOR[cls],
                }}
              />
              {/* A barra do medidor: a cor a 28% com o nome por cima. */}
              <span
                style={{
                  padding: "3px 6px",
                  "border-radius": "6px",
                  "font-size": "0.8rem",
                  background: `color-mix(in srgb, ${CLASS_COLOR[cls]} 28%, transparent)`,
                }}
              >
                <ClassEmblem cls={cls} /> {CLASSES[cls].titles[1]}
              </span>
              <span
                style={{ display: "flex", "align-items": "center", gap: "8px" }}
              >
                <ClassEmblem cls={cls} size={32} />
                <strong
                  style={{ color: CLASS_COLOR[cls], "font-size": "0.9rem" }}
                >
                  {CLASSES[cls].titles[1]}
                </strong>
              </span>
              <code style={{ "font-size": "0.72rem", opacity: 0.8 }}>
                {CLASS_COLOR[cls]}
              </code>
            </li>
          )}
        </For>
      </ul>
      <h3 style={H3}>
        As nove classes na cena (a peça sobre o avatar, ampliado {STRIP_ZOOM}×)
      </h3>
      <div
        ref={strip}
        style={{
          display: "flex",
          "flex-wrap": "wrap",
          "align-items": "flex-end",
          gap: "14px",
          padding: "10px",
          "border-radius": "10px",
          background: "#3b3a44",
        }}
      />
      <h3 style={H3}>O brasão</h3>
      <div
        style={{
          ...CARD,
          display: "flex",
          "align-items": "flex-end",
          gap: "16px",
          padding: "10px",
        }}
      >
        <ClassEmblem cls={props.cls} size={16} />
        <ClassEmblem cls={props.cls} size={32} />
        <ClassEmblem cls={props.cls} size={64} />
      </div>
      <h3 style={H3}>Na cena da corrida (ampliado {ZOOM}×)</h3>
      <div
        ref={scene}
        style={{ display: "flex", "flex-direction": "column", gap: "6px" }}
      />
    </div>
  );
}
