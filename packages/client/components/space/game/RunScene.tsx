import {
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
  untrack,
} from "solid-js";

import { useLingui } from "@lingui/solid/macro";
import { type RunState, avatarGearOf } from "@muchat/space-client";
import type { DungeonRun, DungeonScene } from "@muchat/space-client/game";
import { defaultPalette } from "@muchat/space-core";
import { styled } from "styled-system/jsx";

import type { createHuntWindow } from "./huntWindow";
import { type VoiceLoad, calmUntil } from "./sceneYield";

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
  viewer?: ReturnType<typeof createHuntWindow>;
  myId: string | null;
  paletteOf?: (userId: string) => number;
  /** A carga da voz, lida pela página do Espaço (o jogo não importa a chamada). */
  voiceLoad?: () => VoiceLoad | null | undefined;
  onFailed?: () => void;
}) {
  const { t } = useLingui();
  let host: HTMLDivElement | undefined;
  const [scene, setScene] = createSignal<DungeonScene | null>(null);
  const [failed, setFailed] = createSignal(false);
  const [prefersReduced, setPrefersReduced] = createSignal(false);

  // A cena cede à voz: recebe da página a carga que a chamada já publica. Sem ela (fora de uma
  // chamada, e no laboratório) a cena anima sempre.
  const [calmEnd, setCalmEnd] = createSignal(0);
  const [calm, setCalm] = createSignal(false);
  createEffect(() => {
    const load = props.voiceLoad?.();
    setCalmEnd(calmUntil(untrack(calmEnd), load, Date.now()));
  });
  createEffect(() => {
    const left = calmEnd() - Date.now();
    if (left <= 0) {
      setCalm(false);
      return;
    }
    if (!untrack(calm))
      console.info(
        "[espaço] cena da corrida sem movimento: a chamada de voz está apertada",
      );
    setCalm(true);
    const id = setTimeout(() => setCalm(false), left);
    onCleanup(() => clearTimeout(id));
  });
  const still = () => prefersReduced() || calm();

  onMount(() => {
    const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const onMotion = () => setPrefersReduced(!!motion?.matches);
    onMotion();
    motion?.addEventListener?.("change", onMotion);
    onCleanup(() => motion?.removeEventListener?.("change", onMotion));
  });

  createEffect(() => {
    if (props.viewer?.active()) return;
    let alive = true;
    let mounted: DungeonScene | null = null;
    // Só a janela do jogo monta e desmonta a cena.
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
    const external = props.viewer?.active();
    if (!s && !external) return;
    const r = runM();
    const sceneRun: DungeonRun = {
      id: r.id,
      dungeon: r.dungeon,
      members: r.members.map((m) => ({
        userId: m.user_id,
        name: m.name,
        cls: m.cls,
        healthMax: m.hp_max,
        palette: props.paletteOf?.(m.user_id) ?? defaultPalette(m.user_id),
        gear: avatarGearOf(m.equipment),
      })),
    };
    // Os segundos que chegaram juntos com o quadro (a cena toca todos, em ordem).
    const fresh = untrack(() => props.state.fresh);
    if (external) {
      props.viewer?.send({
        run: sceneRun,
        frame: frameM(),
        fresh,
        end: endM(),
        me: props.myId,
        reducedMotion: still(),
      });
    } else {
      s?.show(sceneRun, frameM(), endM(), fresh);
    }
  });
  return (
    <Show when={!failed()}>
      <Stage ref={host} aria-hidden="true" />
      <Show when={props.viewer?.active()}>
        <ViewerNotice role="status">{t`Corrida aberta na janela do Idle Hunt`}</ViewerNotice>
      </Show>
    </Show>
  );
}

/** A cena ocupa a largura; a altura cabe na janela (a cena se enquadra se faltar). */
const ViewerNotice = styled("div", {
  base: {
    pointerEvents: "none",
    position: "absolute",
    left: 0,
    right: 0,
    top: "48%",
    color: "#e6bf7e",
    fontSize: "0.94rem",
    textAlign: "center",
  },
});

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
