/**
 * A prancha da identidade visual de uma classe (peça 70, D150), no laboratório: as nove cores, o
 * brasão nos três tamanhos e, ampliados, o boneco da cena antes e depois da peça da classe, o
 * estandarte e a chama da Fúria. Tudo sai das funções que o jogo usa; nada é desenhado só para cá.
 * Estilo direto no elemento: o CSS do app não lê a pasta do laboratório.
 */
import { type JSX, For, onMount } from "solid-js";

import type { AvatarGear } from "@muchat/space-core";
import {
  type ClassId,
  CLASSES,
  CLASS_COLOR,
  CLASS_IDS,
} from "@muchat/space-core/game/ot/balance";

import { ClassEmblem } from "../../components/space/game/ClassEmblem";
import { gameFrame } from "../../components/space/game/gameTheme";

const ZOOM = 6;
const RAGE = "#ff7a2e";

/** Os dois jeitos de vestir o guerreiro: o tanque de escudo e o de machado. */
const GEARS: { label: string; gear: AvatarGear }[] = [
  {
    label: "Armadura pesada, espada e escudo",
    gear: {
      weapon: "espada",
      shield: "escudo",
      head: "pesada",
      body: "pesada",
      legs: "pesada",
      feet: "pesada",
    },
  },
  {
    label: "Armadura média, machado",
    gear: {
      weapon: "machado",
      head: "media",
      body: "media",
      legs: "media",
      feet: "media",
    },
  },
];

function zoomed(src: HTMLCanvasElement, caption: string): HTMLElement {
  const fig = document.createElement("figure");
  fig.style.cssText =
    "margin:0;display:flex;flex-direction:column;align-items:center;gap:4px";
  const c = document.createElement("canvas");
  c.style.imageRendering = "pixelated";
  c.width = src.width * ZOOM;
  c.height = src.height * ZOOM;
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(src, 0, 0, c.width, c.height);
  const cap = document.createElement("figcaption");
  cap.textContent = caption;
  cap.style.cssText = "font-size:0.7rem;color:#e8e3d8";
  fig.append(c, cap);
  return fig;
}

/** O boneco com a chama atrás, como a cena compõe (a chama é branca e entra tingida). */
function withRage(
  hero: HTMLCanvasElement,
  flame: HTMLCanvasElement,
  pad: number,
  top: number,
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = flame.width;
  c.height = flame.height;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(flame, 0, 0);
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = RAGE;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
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
  onMount(() => {
    const cls = props.cls;
    const pal = props.palette ?? 1;
    void import("@muchat/space-client/game").then((g) => {
      if (!scene) return;
      for (const { label, gear } of GEARS) {
        const [title, row] = sceneRow(label);
        const before = g.equippedFrames(pal, gear);
        const after = g.equippedFrames(pal, gear, cls);
        const flames = g.rageCanvases(after[0]!);
        row.append(
          zoomed(before[0]!, "antes"),
          zoomed(after[0]!, "depois"),
          zoomed(after[3]!, "de frente"),
          zoomed(
            withRage(after[0]!, flames[0]!, g.RAGE_PAD, g.RAGE_TOP),
            "Enfurecido",
          ),
          zoomed(
            withRage(after[0]!, flames[1]!, g.RAGE_PAD, g.RAGE_TOP),
            "Enfurecido (2)",
          ),
        );
        scene.append(title, row);
      }
      const [title, row] = sceneRow("Estandarte de Guerra fincado");
      const banners = g.bannerCanvases(cls);
      row.append(zoomed(banners[0]!, "pano"), zoomed(banners[1]!, "balança"));
      scene.append(title, row);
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
        Identidade visual · {CLASSES[props.cls].titles[1]} (peça 70, D150)
      </h2>
      <h3 style={H3}>As nove cores</h3>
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
                <ClassEmblem cls={cls} emblemOnly /> {CLASSES[cls].titles[1]}
              </span>
              <strong
                style={{ color: CLASS_COLOR[cls], "font-size": "0.9rem" }}
              >
                {CLASSES[cls].titles[1]}
              </strong>
              <code style={{ "font-size": "0.72rem", opacity: 0.8 }}>
                {CLASS_COLOR[cls]}
              </code>
            </li>
          )}
        </For>
      </ul>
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
