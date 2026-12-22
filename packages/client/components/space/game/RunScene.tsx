import {
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  untrack,
} from "solid-js";

import type { RunState } from "@muchat/space-client";
import type { DungeonScene } from "@muchat/space-client/game";
import { styled } from "styled-system/jsx";

import { sceneRunOf, useStill } from "./sceneRun";
import type { VoiceLoad } from "./sceneYield";

/** Uma tarefa nova (o import, o init do Pixi e a 1ª corrida não cabem numa tarefa só). */
const nextTask = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * A dungeon vista de cima (Pixi próprio, sob demanda; space-client/game): golpes, tiros, números e
 * quedas na ordem em que a luta foi, ocupando a tela da corrida (a cena se enquadra sozinha no
 * espaço que tem). Sem WebGL (ou se o módulo não carregar) avisa por `onFailed` e some: a tela
 * mostra as barras no lugar. "Reduzir movimento" vale, e a cena entra nesse modo sozinha enquanto a
 * chamada de voz estiver apertada (sceneYield.ts).
 */
export function RunScene(props: {
  state: RunState;
  myId: string | null;
  paletteOf?: (userId: string) => number;
  /** A carga da voz, lida pela página do Espaço (o jogo não importa a chamada). */
  voiceLoad?: () => VoiceLoad | null | undefined;
  onFailed?: () => void;
}) {
  let host: HTMLDivElement | undefined;
  const [scene, setScene] = createSignal<DungeonScene | null>(null);
  const [failed, setFailed] = createSignal(false);
  const still = useStill(() => props.voiceLoad?.());

  createEffect(() => {
    let alive = true;
    let mounted: DungeonScene | null = null;
    const me = untrack(() => props.myId);
    nextTask()
      .then(() => import("@muchat/space-client/game"))
      .then(async ({ DungeonScene }) => {
        if (!alive || !host) return null;
        const s = await DungeonScene.mount(host, {
          reducedMotion: untrack(still),
          me,
        });
        await nextTask();
        return s;
      })
      .then(
        (s) => {
          if (!s) return;
          if (!alive) return s.destroy();
          mounted = s;
          setScene(s);
        },
        (err: unknown) => {
          console.warn("[espaço] cena da dungeon indisponível", err);
          if (!alive) return;
          setFailed(true);
          props.onFailed?.();
        },
      );
    onCleanup(() => {
      alive = false;
      mounted?.destroy();
      setScene(null);
    });
  });
  createEffect(() => {
    const s = scene();
    if (s) s.reducedMotion = still();
  });
  // Memos antes do efeito: o estado muda a cada atualização, o quadro só por segundo.
  const runM = createMemo(() => props.state.run);
  const frameM = createMemo(() => props.state.frame);
  const endM = createMemo(() => props.state.end?.outcome ?? null);
  createEffect(() => {
    const s = scene();
    if (!s) return;
    const r = runM();
    const sceneRun = sceneRunOf(r, props.paletteOf);
    // Os segundos que chegaram juntos com o quadro (a cena toca todos, em ordem).
    const fresh = untrack(() => props.state.fresh);
    s.show(sceneRun, frameM(), endM(), fresh);
  });
  return (
    <Show when={!failed()}>
      <Stage ref={host} aria-hidden="true" />
    </Show>
  );
}

/** A cena ocupa a largura; a altura cabe na janela (a cena se enquadra se faltar). */
const Stage = styled("div", {
  base: {
    width: "100%",
    aspectRatio: "15 / 9",
    maxHeight: "calc(100dvh - 330px)",
    minHeight: "220px",
    transition: "filter 0.6s ease",
    "[data-dead] > &": { filter: "grayscale(0.85) brightness(0.7)" },
    "@media (prefers-reduced-motion: reduce)": { transition: "none" },
  },
});
