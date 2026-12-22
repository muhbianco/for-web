/**
 * Laboratório das telas do Idle Hunt v5 (sem servidor): as telas de verdade do app
 * (components/space/game) com o CSS e as traduções do app, sobre um "mapa" de mentira, ligadas a um
 * servidor local (labServer.ts) que aplica cada comando `rpg.*` com as funções puras do núcleo.
 * Cenário pela URL: `#s=ficha`, `#s=corrida-chefe`… (lista à esquerda); `&speed=4` acelera a
 * corrida. As capturas de desktop e celular saem de `shots.mjs`.
 */
import "material-symbols";
import "../../src/index.css";

import {
  For,
  Match,
  Show,
  Suspense,
  Switch,
  createMemo,
  createSignal,
  lazy,
  onCleanup,
} from "solid-js";
import { render } from "solid-js/web";

import type { SpaceView } from "@muchat/space-client";
import type { NewsWire, NpcKind } from "@muchat/space-core";
import {
  CLASS_IDS,
  LEGENDARIES,
  createHero,
  generateItem,
  materialOf,
} from "@muchat/space-core/game/ot/balance";

import { I18nProvider } from "../../components/i18n";
import HeroSheet from "../../components/space/game/HeroSheet";
import HuntScreen, {
  type HuntPlace,
} from "../../components/space/game/HuntScreen";
import { createHuntWindow } from "../../components/space/game/huntWindow";
import LobbyChip from "../../components/space/game/LobbyChip";
import ChestDialog from "../../components/space/game/ChestDialog";
import ClassesDialog from "../../components/space/game/ClassesDialog";
import NpcDialog from "../../components/space/game/NpcDialog";
import PartyDock from "../../components/space/game/PartyDock";
import RunChip from "../../components/space/game/RunChip";
import RunMeter from "../../components/space/game/RunMeter";
import RunPanel, { RunStage } from "../../components/space/game/RunPanel";
import TrainingChip from "../../components/space/game/TrainingChip";
import TrainingDialog from "../../components/space/game/TrainingDialog";
import TvMenu from "../../components/space/game/TvMenu";
import { myLobby } from "../../components/space/game/partyUi";
import { IdentityBoard } from "./identity";
import { type LabWorld, LabServer, emptyChest } from "./labServer";
import {
  CLEARED_REGION1,
  CLEARED_SOME,
  PEOPLE,
  boardRuns,
  dress,
  grow,
  hunter52,
  lobbyOf,
  mage45,
  mage45Perks,
  newUid,
  seeded,
  stateOf,
  stuffBag,
  planHero,
  warrior,
  withClasses,
} from "./scenarios";

// Preguiçoso como no app. O markdown do app tem um ciclo de import que só fecha entrando pelo
// editor (prosemirror); importado direto pelo painel, cai em "unifiedPipeline before initialization".
const NewsPanel = lazy(() =>
  import("../../components/markdown/prosemirror/from-model").then(
    () => import("../../components/space/NewsPanel"),
  ),
);

type Screen =
  | "hero"
  | "npc"
  | "dojo"
  | "tv"
  | "run"
  | "stage"
  | "map"
  | "news"
  | "arsenal"
  | "bau"
  | "classes"
  | "identidade";

/** O quadro de avisos sem o space-server: só o que o painel lê da vista. */
const NEWS: NewsWire = {
  url: "https://outline.example/novidades",
  items: [
    {
      id: "n4",
      title: "Arsenal: todos os itens do jogo",
      publishedAt: "2026-11-27T13:30:00Z",
      markdown:
        "Todas as bases de item nas 5 raridades, os lendários e quem usa cada um.\n\n[Abrir o Arsenal](https://chat.muhbianco.com.br/#arsenal)",
    },
    {
      id: "n3",
      title: "Janelas do jogo arrastáveis",
      publishedAt: "2026-11-25T15:00:00Z",
      markdown:
        "Agora dá para **arrastar** a ficha, a corrida e os NPCs pela barra do título.\n\n- Duplo clique na barra volta ao lugar.\n- No celular a janela continua de tela cheia.",
    },
    {
      id: "n2",
      title: "Tela da corrida nova",
      publishedAt: "2026-11-24T18:00:00Z",
      markdown:
        "Vida e mana nos globos, cinto de poções e as habilidades com recarga.",
    },
    {
      id: "n1",
      title: "Idle Hunt: recomeço",
      publishedAt: "2026-11-20T12:00:00Z",
      markdown: "O jogo recomeçou com a engine nova.",
    },
  ],
};
const newsView = {
  news: async () => NEWS,
  setNewsUnread: () => {},
  // O laboratório abre as nove classes, como o servidor de desenvolvimento.
  gameClasses: () => CLASS_IDS,
} as unknown as SpaceView;
/** A estante do Arsenal não busca as novidades: se buscar, o cenário acusa. */
const shelfView = {
  news: () =>
    Promise.reject(new Error("a estante do Arsenal não busca as novidades")),
  setNewsUnread: () => {},
  gameClasses: () => CLASS_IDS,
} as unknown as SpaceView;

interface Scenario {
  id: string;
  label: string;
  screen: Screen;
  npc?: NpcKind;
  build: () => LabWorld;
  /** O baú compartilhado (`screen: "bau"`): o que já está nele e o histórico. */
  chest?: (srv: LabServer) => void;
  run?: { dungeon: string; seek?: number | "chefe" | "fim" };
}

const world = (
  hero: LabWorld["rpg"]["hero"],
  extra: Partial<LabWorld> = {},
): LabWorld => ({
  rpg: { hero, serverNow: Date.now(), at: Date.now(), rev: 1 },
  lobbies: {},
  runs: {},
  runOpen: null,
  notice: null,
  ...extra,
});

const party4 = () =>
  lobbyOf("masmorra-40", [
    { id: "u-ana", name: "Ana", cls: "mago", level: 45 },
    { id: "u-bia", name: "Bia", cls: "guerreiro", level: 44 },
    { id: "u-caio", name: "Caio", cls: "padre", level: 43 },
    { id: "u-duda", name: "Duda", cls: "cacador", level: 44 },
  ]);

/** Fase 3: eu de guerreiro na build nova (as skills e a Fúria no HUD). */
const partyWarrior = () =>
  lobbyOf("masmorra-40", [
    { id: "u-ana", name: "Ana", cls: "guerreiro", level: 45 },
    { id: "u-caio", name: "Caio", cls: "padre", level: 43 },
    { id: "u-duda", name: "Duda", cls: "cacador", level: 44 },
    { id: "u-bia", name: "Bia", cls: "mago", level: 44 },
  ]);

/** Fase 3: eu de paladino na build nova (a Fé no HUD e a marca Julgado nos monstros). */
const partyPaladin = () =>
  lobbyOf("masmorra-40", [
    { id: "u-ana", name: "Ana", cls: "paladino", level: 45 },
    { id: "u-caio", name: "Caio", cls: "druida", level: 43 },
    { id: "u-duda", name: "Duda", cls: "cacador", level: 44 },
    { id: "u-bia", name: "Bia", cls: "mago", level: 44 },
  ]);

/** Fase 3: eu de padre na build nova (a Graça no HUD, o Escudo e a Bênção no grupo). */
const partyPriest = () =>
  lobbyOf("masmorra-40", [
    { id: "u-ana", name: "Ana", cls: "padre", level: 45 },
    { id: "u-bia", name: "Bia", cls: "guerreiro", level: 44 },
    { id: "u-duda", name: "Duda", cls: "cacador", level: 44 },
    { id: "u-caio", name: "Caio", cls: "mago", level: 43 },
  ]);

/** Fase 3: eu de druida na build nova (a Seiva no HUD, a cura contínua e os Espinhos). */
const partyDruid = () =>
  lobbyOf("masmorra-40", [
    { id: "u-ana", name: "Ana", cls: "druida", level: 45 },
    { id: "u-bia", name: "Bia", cls: "guerreiro", level: 44 },
    { id: "u-duda", name: "Duda", cls: "cacador", level: 44 },
    { id: "u-caio", name: "Caio", cls: "mago", level: 43 },
  ]);

const partyAssassin = () =>
  lobbyOf("masmorra-40", [
    { id: "u-ana", name: "Ana", cls: "assassino", level: 45 },
    { id: "u-bia", name: "Bia", cls: "guerreiro", level: 44 },
    { id: "u-caio", name: "Caio", cls: "padre", level: 43 },
    { id: "u-duda", name: "Duda", cls: "druida", level: 44 },
  ]);
/**
 * D146: um colar Lendário com a Regra do guerreiro e um anel Lendário com a Regra do monge (a de
 * outra classe fica no item e não liga nada). D147: os mesmos dois itens com outros perks (o Elo).
 * D148: idem, com a Terceira via.
 */
const withRule = (
  h: ReturnType<typeof warrior>,
  necklace = "sangue-quente",
  ring = "setimo-portal",
) => {
  let seed = 23;
  const rng = {
    next: () => (seed = (seed * 16807) % 2147483647) / 2147483647,
  };
  const jewel = (slot: "colar" | "anel", skill: string) => ({
    ...generateItem({ slot }, h.level, "lendario", rng),
    perks: [{ skill, value: 1, v: 2 as const }],
    uid: `lab-regra-${slot}`,
  });
  return {
    ...h,
    equipment: {
      ...h.equipment,
      colar: jewel("colar", necklace),
      anel: jewel("anel", ring),
    } as typeof h.equipment,
  };
};
/**
 * D148: o Berserker do topo com um anel Lendário de Terceira via na mochila, igual ao que ele veste
 * no resto. O "escolher o melhor sozinho" não troca a opção de bifurcação que o jogador escolheu:
 * mostra a troca para confirmar.
 */
const viaInBag = () => {
  const h = warrior(300, 150, "berserker-solo");
  const worn =
    h.equipment.anel ??
    generateItem({ slot: "anel" }, h.level, "epico", seeded(31));
  const ring = {
    ...worn,
    rarity: "lendario" as const,
    perks: [{ skill: "avalanche", value: 1, v: 2 as const }],
    uid: newUid(),
  };
  return { ...h, bag: [...h.bag, ring] };
};
/**
 * D117: o tanque de espada e escudo de 10 níveis atrás, com um martelo de duas mãos do nível dele na
 * mochila. O "escolher o melhor sozinho" não tira o escudo: mostra a troca para confirmar.
 */
const shieldAndHammer = () => {
  const h = warrior(20, 12, "bastiao-de-masmorra");
  const old = warrior(10, 8, "bastiao-de-masmorra").equipment;
  const hammer = {
    ...generateItem(
      { slot: "arma", family: "martelo" },
      20,
      "raro",
      seeded(11),
    ),
    uid: newUid(),
    refine: 4,
  };
  return {
    ...h,
    equipment: {
      ...h.equipment,
      arma: { ...old.arma!, refine: 4 },
      secundaria: old.secundaria!,
    },
    bag: [...h.bag, hammer],
  };
};
/**
 * D119: o tanque de lança de duas mãos com a espada e o escudo dele na mochila. A espada sozinha
 * perde da lança; com o escudo ganha, e os dois entram juntos.
 */
const spearTank = () => {
  const h = warrior(60, 30, "bastiao-de-masmorra");
  const { arma, secundaria, ...rest } = h.equipment;
  const lance = {
    ...generateItem({ slot: "arma", family: "lanca" }, 60, "raro", seeded(12)),
    uid: newUid(),
    refine: 4,
  };
  return {
    ...h,
    equipment: { ...rest, arma: lance },
    bag: [
      ...h.bag,
      ...(arma ? [arma] : []),
      ...(secundaria ? [secundaria] : []),
    ],
  };
};
/**
 * D119: o caçador de arco e aljava bem atrás do nível dele, com adaga e escudo novos na mochila. A
 * troca tira a aljava, então espera o ok, e mostra as duas peças que entram.
 */
const oldBowHunter = () => {
  const h = planHunter(40, 20, "armadilheiro-solo");
  const old = planHunter(10, 5, "armadilheiro-solo").equipment;
  const dagger = {
    ...generateItem({ slot: "arma", family: "adaga" }, 40, "raro", seeded(13)),
    uid: newUid(),
    refine: 4,
  };
  const shield = {
    ...generateItem(
      { slot: "secundaria", offhand: "escudo" },
      40,
      "raro",
      seeded(14),
    ),
    uid: newUid(),
    refine: 4,
  };
  return {
    ...h,
    equipment: {
      ...h.equipment,
      arma: { ...old.arma!, refine: 0 },
      ...(old.secundaria ? { secundaria: old.secundaria } : {}),
    },
    bag: [...h.bag, dagger, shield],
  };
};
/**
 * O Duelista de espada e escudo (D118): a build é medida no katar e não pede escudo, mas quem veste
 * um segue sendo migrado para ela.
 */
const shieldDuelist = (level: number, job: number) => {
  const h = planHero("assassino", level, job, "duelista-solo");
  const sword = {
    ...generateItem(
      { slot: "arma", family: "espada" },
      level,
      "raro",
      seeded(7),
    ),
    uid: newUid(),
    refine: 7,
  };
  const shield = {
    ...generateItem(
      { slot: "secundaria", offhand: "escudo" },
      level,
      "raro",
      seeded(9),
    ),
    uid: newUid(),
    refine: 4,
  };
  return {
    ...h,
    equipment: { ...h.equipment, arma: sword, secundaria: shield },
  };
};
/** Fase 3: eu de mago na build nova (a Sintonia no HUD, o Gelado e o Queimando nos monstros). */
const partyMage = () =>
  lobbyOf("masmorra-40", [
    { id: "u-ana", name: "Ana", cls: "mago", level: 45 },
    { id: "u-bia", name: "Bia", cls: "guerreiro", level: 44 },
    { id: "u-duda", name: "Duda", cls: "cacador", level: 44 },
    { id: "u-caio", name: "Caio", cls: "padre", level: 43 },
  ]);

/** D75: eu de arco (a aljava no HUD) e outra caçadora no grupo (as flechas no cartão dela). */
const partyHunter = (extra: Parameters<typeof lobbyOf>[2] = {}) =>
  lobbyOf(
    "masmorra-40",
    [
      { id: "u-ana", name: "Ana", cls: "cacador", level: 52 },
      { id: "u-bia", name: "Bia", cls: "guerreiro", level: 44 },
      { id: "u-caio", name: "Caio", cls: "padre", level: 43 },
      { id: "u-duda", name: "Duda", cls: "cacador", level: 44 },
    ],
    extra,
  );
/** O caçador com as flechas contadas: acabam no meio da corrida (o tiro improvisado). */
const hunterLow = (arrows: number) => ({
  ...hunter52(),
  ammo: { comum: arrows },
});
/**
 * Fase 3: o caçador na build nova. A build vestida vem sem a mão secundária (só o escudo fica), e
 * a do caçador é a aljava: ela volta aqui, com flechas.
 */
const planHunter = (level: number, job: number, planId: string, keep = 0) => {
  const h = planHero("cacador", level, job, planId, keep);
  const quiver = dress(h).equipment.secundaria;
  return {
    ...h,
    equipment: quiver ? { ...h.equipment, secundaria: quiver } : h.equipment,
    ammo: { comum: 340, afiada: 100 },
  };
};

const SCENARIOS: Scenario[] = [
  {
    id: "novo",
    label: "Jogador novo (wipe)",
    screen: "hero",
    build: () => world(null),
  },
  {
    id: "nivel1",
    label: "Nível 1, kit inicial",
    screen: "hero",
    build: () => world(stateOf(createHero("guerreiro", newUid))),
  },
  {
    id: "ficha",
    label: "Ficha (mago 45)",
    screen: "hero",
    build: () => world(stateOf(mage45())),
  },
  {
    id: "ficha-perks",
    label: "Ficha com perks lendários",
    screen: "hero",
    build: () => world(stateOf(mage45Perks())),
  },
  {
    id: "ficha-cacador",
    label: "Ficha (caçador 52, munição)",
    screen: "hero",
    build: () => world(stateOf(hunter52())),
  },
  {
    id: "ficha-guerreiro",
    label: "Ficha (guerreiro 120 de escudo: build nova, 30 pontos livres)",
    screen: "hero",
    // Fase 3 do rework: ranks, bifurcações e trilhas. Sobram 30 pontos para marcar na tela.
    build: () => world(stateOf(warrior(120, 90, "bastiao-de-masmorra", 30))),
  },
  {
    id: "ficha-regra",
    label: "Ficha (guerreiro 120 com o Aspecto da classe vestido)",
    screen: "hero",
    // D146: o colar carrega a Regra do guerreiro (aparece no quadro da Fúria); o anel, a do monge
    // (fica no item e não liga nada).
    build: () =>
      world(stateOf(withRule(warrior(120, 90, "bastiao-de-masmorra", 30)))),
  },
  {
    id: "ferreiro-regra",
    label: "Ferreiro (perk de Aspecto: sem tamanho; o de outra classe)",
    screen: "npc",
    npc: "ferreiro",
    build: () =>
      world(
        stateOf({
          ...withRule(warrior(120, 90, "bastiao-de-masmorra", 30)),
          essence: 25,
        }),
      ),
  },
  {
    id: "ficha-elo",
    label: "Ficha (guerreiro 120 com o Aspecto e o Elo da classe vestidos)",
    screen: "hero",
    // D147: o anel carrega o Elo do guerreiro; a Muralha de Ferro está num slot, então ele vale.
    build: () =>
      world(
        stateOf(
          withRule(
            warrior(120, 90, "bastiao-de-masmorra", 30),
            "sangue-quente",
            "resposta-de-ferro",
          ),
        ),
      ),
  },
  {
    id: "ficha-elo-parado",
    label: "Ficha (guerreiro 300 de duas mãos: o Elo vestido sem a skill num slot)",
    screen: "hero",
    // D147: o Berserker não leva a Muralha de Ferro nos slots: o Elo aparece parado, com o motivo.
    build: () =>
      world(
        stateOf(
          withRule(
            warrior(300, 150, "berserker-solo"),
            "sangue-quente",
            "resposta-de-ferro",
          ),
        ),
      ),
  },
  {
    id: "ferreiro-elo",
    label: "Ferreiro (perk de Elo: sem tamanho; o de outra classe)",
    screen: "npc",
    npc: "ferreiro",
    build: () =>
      world(
        stateOf({
          ...withRule(
            warrior(120, 90, "bastiao-de-masmorra", 30),
            "resposta-de-ferro",
            "palma-serena",
          ),
          essence: 25,
        }),
      ),
  },
  {
    id: "ficha-via",
    label: "Ficha (guerreiro 300 de duas mãos com o Aspecto e a Terceira via vestidos)",
    screen: "hero",
    // D148: o anel carrega a Terceira via do guerreiro; o Golpe Esmagador está num slot, então a
    // opção C vale no lugar da 2ª bifurcação dele (abrir a skill para ver a caixa da bifurcação).
    build: () =>
      world(
        stateOf(
          withRule(
            warrior(300, 150, "berserker-solo"),
            "sangue-quente",
            "avalanche",
          ),
        ),
      ),
  },
  {
    id: "ficha-via-parada",
    label: "Ficha (guerreiro 120 de escudo: a Terceira via vestida sem a skill num slot)",
    screen: "hero",
    // D148: o Bastião não leva o Golpe Esmagador nos slots: a via aparece parada, com o motivo.
    build: () =>
      world(
        stateOf(
          withRule(
            warrior(120, 90, "bastiao-de-masmorra", 30),
            "sangue-quente",
            "avalanche",
          ),
        ),
      ),
  },
  {
    id: "ferreiro-via",
    label: "Ferreiro (perk de Terceira via: sem tamanho; o de outra classe)",
    screen: "npc",
    npc: "ferreiro",
    build: () =>
      world(
        stateOf({
          ...withRule(
            warrior(120, 90, "bastiao-de-masmorra", 30),
            "avalanche",
            "arco-de-luz",
          ),
          essence: 25,
        }),
      ),
  },
  {
    id: "ficha-berserker",
    label: "Ficha (guerreiro 300 de duas mãos: build nova cheia)",
    screen: "hero",
    build: () => world(stateOf(warrior(300, 150, "berserker-solo"))),
  },
  {
    id: "ficha-guerreiro-novo",
    label: "Ficha (guerreiro 20: build nova sem nenhum ponto gasto)",
    screen: "hero",
    build: () => world(stateOf(warrior(20, 12, "bastiao-de-masmorra", 9999))),
  },
  {
    id: "ficha-via-na-mochila",
    label:
      "Ficha (guerreiro 300 de duas mãos, anel de Terceira via na mochila: o equipar sozinho pede o ok)",
    screen: "hero",
    build: () => world(stateOf(viaInBag())),
  },
  {
    id: "ficha-escudo-martelo",
    label: "Ficha (guerreiro 20 de escudo, martelo de duas mãos na mochila)",
    screen: "hero",
    build: () => world(stateOf(shieldAndHammer())),
  },
  {
    id: "ficha-lanca-escudo",
    label:
      "Ficha (guerreiro 60 tanque de lança, espada e escudo na mochila: o par entra junto)",
    screen: "hero",
    build: () => world(stateOf(spearTank())),
  },
  {
    id: "ficha-arco-velho",
    label:
      "Ficha (caçador 40 de arco velho, adaga e escudo na mochila: troca as duas mãos)",
    screen: "hero",
    build: () => world(stateOf(oldBowHunter())),
  },
  {
    id: "ficha-paladino",
    label: "Ficha (paladino 120 de escudo: Juiz de escudo, 30 pontos livres)",
    screen: "hero",
    // Fase 3, peça 6: a Fé, o Julgamento de gasto variável e as três trilhas.
    build: () =>
      world(stateOf(planHero("paladino", 120, 90, "juiz-de-escudo", 30))),
  },
  {
    id: "ficha-egide",
    label: "Ficha (paladino 300 de escudo: Égide de Região cheia)",
    screen: "hero",
    build: () =>
      world(stateOf(planHero("paladino", 300, 150, "egide-de-regiao"))),
  },
  {
    id: "ficha-juiz",
    label: "Ficha (paladino 300 de duas mãos: Juiz solo cheio)",
    screen: "hero",
    build: () => world(stateOf(planHero("paladino", 300, 150, "juiz-solo"))),
  },
  {
    id: "ficha-padre",
    label: "Ficha (padre 120: Luz de Masmorra, 30 pontos livres)",
    screen: "hero",
    // Fase 3, peça 7: a Graça, as oito skills e as três trilhas.
    build: () =>
      world(stateOf(planHero("padre", 120, 90, "luz-de-masmorra", 30))),
  },
  {
    id: "ficha-padre-evoluiu",
    label: "Ficha (padre 45 que só evoluiu)",
    screen: "hero",
    // D120: o Purificar que o jogo pôs no slot livre no job 20 não leva ao Resguardo.
    build: () => world(stateOf(grow("padre", 45, 28, { keepSkill: 30 }))),
  },
  {
    id: "ficha-resguardo",
    label: "Ficha (padre 300: Resguardo cheio)",
    screen: "hero",
    build: () => world(stateOf(planHero("padre", 300, 150, "resguardo"))),
  },
  {
    id: "ficha-inquisidor",
    label: "Ficha (padre 300: Inquisidor solo cheio)",
    screen: "hero",
    build: () =>
      world(stateOf(planHero("padre", 300, 150, "inquisidor-solo"))),
  },
  {
    id: "ficha-druida",
    label: "Ficha (druida 120: Bosque, 30 pontos livres)",
    screen: "hero",
    // Fase 3, peça 8: a Seiva, as oito skills e as três trilhas.
    build: () => world(stateOf(planHero("druida", 120, 90, "bosque", 30))),
  },
  {
    id: "ficha-espinheiro",
    label: "Ficha (druida 300: Espinheiro solo cheio)",
    screen: "hero",
    build: () =>
      world(stateOf(planHero("druida", 300, 150, "espinheiro-solo"))),
  },
  {
    id: "ficha-guardiao",
    label: "Ficha (druida 300: Guardião de Região cheio)",
    screen: "hero",
    build: () =>
      world(stateOf(planHero("druida", 300, 150, "guardiao-de-regiao"))),
  },
  {
    id: "ficha-assassino",
    label: "Ficha (assassino 120: Envenenador, 30 pontos livres)",
    screen: "hero",
    // Fase 3, peça 11: o Combo, as oito skills e as três trilhas.
    build: () =>
      world(stateOf(planHero("assassino", 120, 90, "envenenador", 30))),
  },
  {
    id: "ficha-carrasco",
    label: "Ficha (assassino 300 de katar: Carrasco cheio)",
    screen: "hero",
    build: () => world(stateOf(planHero("assassino", 300, 150, "carrasco"))),
  },
  {
    id: "ficha-duelista",
    label: "Ficha (assassino 300 de katar: Duelista solo cheio)",
    screen: "hero",
    build: () =>
      world(stateOf(planHero("assassino", 300, 150, "duelista-solo"))),
  },
  {
    id: "ficha-duelista-escudo",
    label: "Ficha (assassino 300 de espada e escudo, na build do Duelista)",
    screen: "hero",
    // D118: a build é medida no katar; de escudo ela caça mais devagar.
    build: () => world(stateOf(shieldDuelist(300, 150))),
  },
  {
    id: "ficha-cacador-120",
    label: "Ficha (caçador 120: Batedor, 30 pontos livres)",
    screen: "hero",
    // Fase 3, peça 10: o Foco, as oito skills e as três trilhas.
    build: () => world(stateOf(planHunter(120, 90, "batedor", 30))),
  },
  {
    id: "ficha-batedor",
    label: "Ficha (caçador 300: Batedor cheio)",
    screen: "hero",
    build: () => world(stateOf(planHunter(300, 150, "batedor"))),
  },
  {
    id: "ficha-armadilheiro",
    label: "Ficha (caçador 300: Armadilheiro solo cheio)",
    screen: "hero",
    build: () => world(stateOf(planHunter(300, 150, "armadilheiro-solo"))),
  },
  {
    id: "ficha-atirador",
    label: "Ficha (caçador 300: Atirador de Elite cheio)",
    screen: "hero",
    build: () => world(stateOf(planHunter(300, 150, "atirador-de-elite"))),
  },
  {
    id: "ficha-mago",
    label: "Ficha (mago 120: Arcanista, 30 pontos livres)",
    screen: "hero",
    // Fase 3, peça 9: a Sintonia, as oito skills e as três trilhas.
    build: () => world(stateOf(planHero("mago", 120, 90, "arcanista", 30))),
  },
  {
    id: "ficha-arcanista",
    label: "Ficha (mago 300: Arcanista cheio)",
    screen: "hero",
    build: () => world(stateOf(planHero("mago", 300, 150, "arcanista"))),
  },
  {
    id: "ficha-piromante",
    label: "Ficha (mago 300: Piromante cheio)",
    screen: "hero",
    build: () => world(stateOf(planHero("mago", 300, 150, "piromante"))),
  },
  {
    id: "ficha-criomante",
    label: "Ficha (mago 300: Criomante solo cheio)",
    screen: "hero",
    build: () =>
      world(stateOf(planHero("mago", 300, 150, "criomante-solo"))),
  },
  {
    id: "ficha-monge",
    label: "Ficha (monge 120: Montanha, 30 pontos livres)",
    screen: "hero",
    // Fase 5: o Chi, o Dano Adiado, as oito skills e as três trilhas da primeira classe nova.
    build: () => world(stateOf(planHero("monge", 120, 90, "montanha", 30))),
  },
  {
    id: "ficha-vendaval",
    label: "Ficha (monge 300: Vendaval solo cheio)",
    screen: "hero",
    build: () => world(stateOf(planHero("monge", 300, 150, "vendaval-solo"))),
  },
  {
    id: "ficha-guarda-costas",
    label: "Ficha (monge 300: Guarda-Costas cheio)",
    screen: "hero",
    build: () => world(stateOf(planHero("monge", 300, 150, "guarda-costas"))),
  },
  {
    id: "ficha-alquimista",
    label: "Ficha (alquimista 120: Boticário, 30 pontos livres)",
    screen: "hero",
    // Fase 5: os Reagentes, a poção arremessada, as oito skills e as três trilhas da segunda classe nova.
    build: () =>
      world(stateOf(planHero("alquimista", 120, 90, "boticario", 30))),
  },
  {
    id: "ficha-corrosivo",
    label: "Ficha (alquimista 300: Corrosivo cheio)",
    screen: "hero",
    build: () => world(stateOf(planHero("alquimista", 300, 150, "corrosivo"))),
  },
  {
    id: "ficha-bombardeiro",
    label: "Ficha (alquimista 300: Bombardeiro solo cheio)",
    screen: "hero",
    build: () =>
      world(stateOf(planHero("alquimista", 300, 150, "bombardeiro-solo"))),
  },
  {
    id: "mercador",
    label: "Mercador",
    screen: "npc",
    npc: "mercador",
    build: () => world(stateOf(mage45())),
  },
  {
    id: "mercador-cacador",
    label: "Mercador (caçador)",
    screen: "npc",
    npc: "mercador",
    build: () => world(stateOf(hunter52())),
  },
  {
    id: "mercador-grupo",
    label: "Mercador (em grupo: quanto falta para a corrida)",
    screen: "npc",
    npc: "mercador",
    // D141: o padre da cena `tv-pocoes` vai ao Mercador com o grupo montado. A poção do cinto diz o
    // que a corrida pede e os atalhos põem a quantidade que falta.
    build: () =>
      world(stateOf(planHero("padre", 60, 48, "luz-de-masmorra")), {
        lobbies: {
          x: lobbyOf("masmorra-40", [
            { id: "u-ana", name: "Ana", cls: "padre", level: 60 },
            { id: "u-bia", name: "Bia", cls: "guerreiro", level: 60 },
            { id: "u-duda", name: "Duda", cls: "mago", level: 59 },
          ]),
        },
      }),
  },
  {
    id: "ferreiro",
    label: "Ferreiro",
    screen: "npc",
    npc: "ferreiro",
    build: () => world(stateOf(mage45())),
  },
  {
    id: "ferreiro-pedra",
    label: "Ferreiro (uma Pedra, ouro e minério de sobra)",
    screen: "npc",
    npc: "ferreiro",
    // A caixa da Pedra não passa de um item para outro nem fica presa quando a pedra acaba (26/11/2026).
    build: () => {
      const h = mage45();
      const ores = Object.fromEntries(
        [...h.bag, ...Object.values(h.equipment)]
          .filter((x) => !!x)
          .map((x) => [materialOf(x!.ilvl), 9999]),
      );
      return world(stateOf({ ...h, gold: 1e9, stones: 1, ores }));
    },
  },
  {
    id: "ferreiro-perk",
    label: "Ferreiro (perk lendário, 25 Essências)",
    screen: "npc",
    npc: "ferreiro",
    // 27/11/2026: o perk do lendário rola numa skill da classe de quem rola. O Cajado da Aurora (perk
    // do Padre) num mago: o perk dele não vale até rolar.
    build: () => {
      const h = mage45();
      let seed = 7;
      const rng = {
        next: () => (seed = (seed * 16807) % 2147483647) / 2147483647,
      };
      const mk = (id: string) => {
        const def = LEGENDARIES.find((l) => l.id === id)!;
        return {
          ...generateItem(def.base, 45, "lendario", rng),
          legendary: id,
          uid: `lab-${id}`,
        };
      };
      const bag = [...h.bag, mk("cajado-da-aurora"), mk("cetro-das-cinzas")];
      return world(stateOf({ ...h, essence: 25, bag }));
    },
  },
  {
    id: "ferreiro-suprema",
    label: "Ferreiro (Arma Suprema: espadas iguais e uma de antes)",
    screen: "npc",
    npc: "ferreiro",
    // D68 (27/11/2026): 5 espadas Lendárias do iL 200 (uma vestida, de +9, e uma de +7 na mochila) e
    // 2 do iL 190 (grupo incompleto), para a forja da Suprema. D111: a receita é de 3, então o grupo
    // do iL 200 sobra (dá para escolher quais somem) e o do 190 fica em "2 de 3"; a Suprema de antes
    // (sem `inputs`) está na mochila para a aba Desmontar mostrar que ela segue valendo 5.
    build: () => {
      const h = grow("guerreiro", 200, 30);
      let seed = 11;
      const rng = {
        next: () => (seed = (seed * 16807) % 2147483647) / 2147483647,
      };
      let k = 0;
      const sword = (ilvl: number, refine: number) => ({
        ...generateItem(
          { slot: "arma", family: "espada" },
          ilvl,
          "lendario",
          rng,
        ),
        perks: [{ skill: "grito-de-guerra", value: 0.5 }],
        refine,
        uid: `lab-espada-${k++}`,
      });
      const worn = sword(200, 9);
      const bag = [
        sword(200, 0),
        sword(200, 7),
        sword(200, 2),
        sword(200, 0),
        sword(190, 0),
        sword(190, 3),
        {
          ...sword(200, 4),
          supreme: { power: 0.12 },
          perks: [
            { skill: "grito-de-guerra", value: 0.5 },
            { skill: "golpe-provocador", value: 0.1 },
          ],
        },
        ...h.bag,
      ];
      return world(
        stateOf({
          ...h,
          essence: 6,
          bag,
          equipment: { ...h.equipment, arma: worn } as typeof h.equipment,
        }),
      );
    },
  },
  {
    id: "ferreiro-corrida",
    label: "Ferreiro (na corrida)",
    screen: "npc",
    npc: "ferreiro",
    // O herói numa dungeon: só o desmonte vale (26/11/2026).
    build: () =>
      world(
        stateOf(stuffBag(mage45(), 8), {
          run: {
            id: "lab-run",
            dungeon: "masmorra-40",
            ends_at: Date.now() + 10 * 60_000,
          },
        }),
      ),
  },
  {
    id: "bau",
    label: "Baú compartilhado (com itens)",
    screen: "bau",
    // O baú do servidor (28/11/2026): itens de outras classes, um +7 e um Lendário na mochila de Ana.
    build: () => {
      const h = mage45();
      const bag = h.bag.map((x, i) =>
        i === 0 ? { ...x, refine: 7 } : i === 1 ? { ...x, rarity: "lendario" as const } : x,
      );
      return world(stateOf({ ...h, bag }));
    },
    chest: (srv) => {
      const items = stuffBag(mage45(), 18, 31).bag.slice(-18);
      const t0 = Date.now() - 3 * 3600_000;
      // Idades variadas: o selo do canto mostra 4d, 1d, horas e minutos até sumir.
      const day = 24 * 3600_000;
      const ages = [10 * 60_000, 2 * 3600_000, 20 * 3600_000, 2 * day, 4 * day + 23 * 3600_000];
      srv.chest = {
        rev: 3,
        items,
        put_at: Object.fromEntries(
          items.map((x, i) => [x.uid, Date.now() - ages[i % ages.length]!]),
        ),
        gold: 12_500,
        log: [
          srv.chestLog("Caio", "pegou", items.slice(0, 1), t0 + 2 * 3600_000),
          srv.chestLog("Bia", "pos", items.slice(10, 18), t0 + 3600_000),
          srv.chestLog("Caio", "pos", items.slice(0, 10), t0),
        ],
      };
    },
  },
  {
    id: "bau-vazio",
    label: "Baú compartilhado (vazio)",
    screen: "bau",
    build: () => world(stateOf(mage45())),
    chest: (srv) => {
      srv.chest = emptyChest();
    },
  },
  {
    id: "bau-cheio",
    label: "Baú compartilhado (450 itens, sem limite)",
    screen: "bau",
    // Sem limite de itens desde 04/12/2026: a grade mostra 200 por vez, e "Escolher todos os
    // Lendários" pega os 12 do baú (um a cada 37), mesmo os de fora da primeira página.
    build: () => {
      const h = mage45();
      const bag = h.bag.map((x, i) =>
        i === 1 ? { ...x, rarity: "lendario" as const } : x,
      );
      return world(stateOf({ ...h, bag }));
    },
    chest: (srv) => {
      const items = stuffBag(mage45(), 450, 47)
        .bag.slice(-450)
        .map((x, i) =>
          i % 37 === 36 ? { ...x, rarity: "lendario" as const } : x,
        );
      srv.chest = {
        rev: 3,
        items,
        put_at: Object.fromEntries(
          items.map((x) => [x.uid, Date.now() - 3600_000]),
        ),
        gold: 0,
        log: [],
      };
    },
  },
  {
    id: "banqueiro",
    label: "Mula (transferência)",
    screen: "npc",
    npc: "banqueiro",
    build: () => world(stateOf(mage45())),
  },
  {
    id: "cofre",
    label: "Banqueiro (cofre da conta)",
    screen: "npc",
    npc: "cofre",
    // O cofre voltou (28/11/2026): da conta, só itens, sem limite.
    build: () => {
      const h = stuffBag(mage45(), 20, 41);
      return world(
        stateOf({ ...h, bag: h.bag.slice(0, -20), vault: { items: h.bag.slice(-20) } }),
      );
    },
  },
  {
    id: "classes",
    label: "Classes (3 heróis na conta)",
    screen: "classes",
    // Um herói por classe (28/11/2026): o mago em uso, guerreiro e padre guardados.
    build: () => world(stateOf(withClasses(mage45(), ["guerreiro", "padre"]))),
  },
  {
    id: "classes-monge",
    label: "Classes (o monge criado: 4 heróis na conta)",
    screen: "classes",
    // Fase 5: no laboratório a classe nova está aberta; no servidor, só depois da chave do operador.
    build: () =>
      world(stateOf(withClasses(mage45(), ["guerreiro", "padre", "monge"]))),
  },
  {
    id: "classes-alquimista",
    label: "Classes (o alquimista criado: 5 heróis na conta)",
    screen: "classes",
    build: () =>
      world(
        stateOf(
          withClasses(mage45(), ["guerreiro", "padre", "monge", "alquimista"]),
        ),
      ),
  },
  {
    id: "classes-corrida",
    label: "Classes na corrida",
    screen: "classes",
    build: () =>
      world(
        stateOf(withClasses(mage45(), ["guerreiro"]), {
          run: {
            id: "lab-run",
            dungeon: "masmorra-40",
            ends_at: Date.now() + 10 * 60_000,
          },
        }),
      ),
  },
  {
    id: "mochila-300",
    label: "Mochila com 300 itens (sem limite)",
    screen: "hero",
    // A mochila não tem limite (28/11/2026): busca e páginas de 60 na ficha.
    build: () => world(stateOf(stuffBag(mage45(), 300, 5))),
  },
  {
    id: "mestre",
    label: "Mestre da evolução",
    screen: "npc",
    npc: "mestre",
    build: () => world(stateOf(mage45())),
  },
  {
    id: "mestre-evoluir",
    label: "Mestre (pronto para T2)",
    screen: "npc",
    npc: "mestre",
    build: () => world(stateOf({ ...grow("padre", 22, 20), gold: 1200 })),
  },
  {
    id: "ficha-tres-builds",
    label: "Ficha (guerreiro 120 de escudo com a terceira vaga de build aberta)",
    screen: "hero",
    // D149: a classe que abriu a terceira vaga no Mestre troca entre três builds.
    build: () => {
      const h = warrior(120, 90, "bastiao-de-masmorra", 30);
      return world(
        stateOf({ ...h, skills: { ...h.skills, buildSlots: 3 } as typeof h.skills }),
      );
    },
  },
  {
    id: "mestre-terceira-build",
    label: "Mestre (guerreiro 120 com ouro para abrir a terceira vaga de build)",
    screen: "npc",
    npc: "mestre",
    // D149: a terceira vaga custa 1 milhão, uma vez por classe.
    build: () =>
      world(
        stateOf({
          ...warrior(120, 90, "bastiao-de-masmorra", 30),
          gold: 1_250_000,
        }),
      ),
  },
  {
    id: "mestre-terceira-build-sem-ouro",
    label: "Mestre (guerreiro 120 sem o ouro da terceira vaga de build)",
    screen: "npc",
    npc: "mestre",
    build: () =>
      world(
        stateOf({
          ...warrior(120, 90, "bastiao-de-masmorra", 30),
          gold: 250_000,
        }),
      ),
  },
  {
    id: "dojo",
    label: "Dojô (treinando)",
    screen: "dojo",
    build: () => {
      const h = mage45();
      return world(
        stateOf(
          { ...h, dojo: { since: Date.now() - 95_000 } },
          { dojo: { instance: "boneco-1", since: Date.now() - 95_000 } },
        ),
      );
    },
  },
  {
    id: "tv",
    label: "TV (catálogo)",
    screen: "tv",
    build: () => world(stateOf(mage45(), { cleared: CLEARED_SOME })),
  },
  {
    id: "tv-grupo",
    label: "TV (meu grupo)",
    screen: "tv",
    build: () =>
      world(stateOf(mage45(), { cleared: CLEARED_SOME }), {
        lobbies: {
          x: lobbyOf("masmorra-40", [
            { id: "u-ana", name: "Ana", cls: "mago", level: 45 },
            { id: "u-bia", name: "Bia", cls: "guerreiro", level: 44 },
            { id: "u-caio", name: "Caio", cls: "cacador", level: 33 },
          ]),
        },
      }),
  },
  {
    id: "tv-pocoes",
    label: "TV (as poções não dão para a corrida)",
    screen: "tv",
    // D140: eu de padre, o único que cura, com 30 poções de mana no cinto. O saguão avisa antes da
    // largada o que eu levo e o que a corrida costuma pedir (a previsão é feita para este grupo).
    build: () =>
      world(stateOf(planHero("padre", 60, 48, "luz-de-masmorra")), {
        lobbies: {
          x: lobbyOf("masmorra-40", [
            { id: "u-ana", name: "Ana", cls: "padre", level: 60 },
            { id: "u-bia", name: "Bia", cls: "guerreiro", level: 60 },
            { id: "u-duda", name: "Duda", cls: "mago", level: 59 },
          ]),
        },
      }),
  },
  {
    id: "tv-pocoes-piso",
    label: "TV (o grupo cai na previsão: as poções pedem pelo menos)",
    screen: "tv",
    // D140: o mesmo padre na Masmorra 70, onde este grupo cai na previsão mesmo sem limite de poção.
    // A conta vira piso: o que eu bebo até o grupo cair já passa do que eu levo.
    build: () =>
      world(stateOf(planHero("padre", 75, 60, "luz-de-masmorra")), {
        lobbies: {
          x: lobbyOf("masmorra-70", [
            { id: "u-ana", name: "Ana", cls: "padre", level: 75 },
            { id: "u-bia", name: "Bia", cls: "guerreiro", level: 75 },
            { id: "u-duda", name: "Duda", cls: "mago", level: 74 },
          ]),
        },
      }),
  },
  {
    id: "tv-pocoes-folga",
    label: "TV (as poções dão para poucas corridas)",
    screen: "tv",
    // D140: um grupo que vence a previsão, com 400 poções de mana no meu cinto. Ninguém em falta; o
    // saguão diz para quantas corridas o estoque dá e de quem acaba primeiro.
    build: () => {
      const h = planHero("padre", 60, 48, "luz-de-masmorra");
      return world(
        stateOf({
          ...h,
          potions: {
            ...h.potions,
            mp: { ...h.potions.mp, [h.belt.mp]: 400 },
          },
        }),
        {
          lobbies: {
            x: lobbyOf("masmorra-40", [
              { id: "u-ana", name: "Ana", cls: "padre", level: 60 },
              { id: "u-bia", name: "Bia", cls: "guerreiro", level: 60 },
              { id: "u-duda", name: "Duda", cls: "mago", level: 59 },
            ]),
          },
        },
      );
    },
  },
  {
    id: "tv-capacidades",
    label: "TV (o que o chefe pede e o que o grupo tem)",
    screen: "tv",
    // Fase 4 (D98): a Masmorra 210 pede resposta à Marca, à Conjuração, à Carapaça e à Peste; o
    // cartão do grupo mostra o que a build ativa de cada um cobre. Edu veio de um servidor antigo
    // (sem capacidades): o cartão conta com os outros.
    build: () =>
      world(stateOf(grow("mago", 300, 186)), {
        lobbies: {
          x: lobbyOf("masmorra-210", [
            { id: "u-ana", name: "Ana", cls: "mago", level: 300 },
            { id: "u-bia", name: "Bia", cls: "guerreiro", level: 300 },
            { id: "u-caio", name: "Caio", cls: "cacador", level: 300 },
            { id: "u-edu", name: "Edu", cls: "assassino", level: 300, caps: null },
          ]),
        },
      }),
  },
  {
    id: "tv-cacada-5",
    label: "TV (Caçada com 5)",
    screen: "tv",
    // 27/11/2026: a Caçada abriu para 5; o drop do grupo cresce e o Lendário aparece com 4 e 5.
    build: () =>
      world(stateOf(mage45(), { cleared: CLEARED_SOME }), {
        lobbies: {
          x: lobbyOf("cacada-40", [
            { id: "u-ana", name: "Ana", cls: "mago", level: 45 },
            { id: "u-bia", name: "Bia", cls: "guerreiro", level: 44 },
            { id: "u-caio", name: "Caio", cls: "cacador", level: 43 },
            { id: "u-duda", name: "Duda", cls: "padre", level: 42 },
            { id: "u-edu", name: "Edu", cls: "assassino", level: 41 },
          ]),
        },
      }),
  },
  {
    id: "tv-chefe",
    label: "TV (chefe, região concluída)",
    screen: "tv",
    // A região 1 inteira concluída: o Rei Javali abre; Bia ainda não concluiu (o aviso no grupo).
    build: () =>
      world(stateOf(mage45(), { cleared: CLEARED_REGION1 }), {
        lobbies: {
          x: lobbyOf("regiao-1", [
            { id: "u-ana", name: "Ana", cls: "mago", level: 45, regions: [1] },
            {
              id: "u-bia",
              name: "Bia",
              cls: "guerreiro",
              level: 47,
              regions: [],
            },
          ]),
        },
      }),
  },
  {
    id: "tv-desafio",
    label: "TV (o Chefe como desafio, grupo de 4)",
    screen: "tv",
    // D127: o Chefe de Região não leva o selo "Recomendada". No nível 52 ele aparece junto das
    // recomendadas com a etiqueta "Desafio" e o que pede; o saguão de 4 avisa que ele pede 5.
    build: () =>
      world(stateOf(hunter52(), { cleared: CLEARED_REGION1 }), {
        lobbies: {
          x: lobbyOf("regiao-1", [
            {
              id: "u-ana",
              name: "Ana",
              cls: "cacador",
              level: 52,
              regions: [1],
            },
            {
              id: "u-bia",
              name: "Bia",
              cls: "guerreiro",
              level: 53,
              regions: [1],
            },
            {
              id: "u-caio",
              name: "Caio",
              cls: "padre",
              level: 51,
              regions: [1],
            },
            {
              id: "u-duda",
              name: "Duda",
              cls: "mago",
              level: 52,
              regions: [1],
            },
          ]),
        },
      }),
  },
  {
    id: "tv-xp",
    label: "TV (o XP de cada DG no nível 65, sozinho)",
    screen: "tv",
    // D129: cada DG diz quanto XP uma vitória paga ao herói no nível dele. No 65, sozinho: a Caçada
    // 51 (a recomendada) paga 65% do cheio e o selo segura; a Masmorra 60 paga cheio; as da região 1
    // ficaram para trás (10%, em âmbar no detalhe); as de cima pagam o bônus.
    build: () =>
      world(stateOf(grow("guerreiro", 65, 40), { cleared: CLEARED_REGION1 })),
  },
  {
    id: "tv-dupla",
    label: "TV (dupla diante da Masmorra)",
    screen: "tv",
    // D130: a Masmorra pede três ou mais. Com dois no saguão o cartão do grupo avisa, e o XP "para
    // você" é o da dupla de verdade.
    build: () =>
      world(stateOf(grow("guerreiro", 65, 40), { cleared: CLEARED_REGION1 }), {
        lobbies: {
          x: lobbyOf("masmorra-60", [
            { id: "u-ana", name: "Ana", cls: "guerreiro", level: 65 },
            { id: "u-caio", name: "Caio", cls: "padre", level: 64 },
          ]),
        },
      }),
  },
  {
    id: "tv-dupla-acima",
    label: "TV (dupla bem acima da Masmorra)",
    screen: "tv",
    // D131: a dupla de tanque e cura vence a Masmorra 40 dezoito níveis acima dela, mas com menos de
    // três a Masmorra não segura o XP: o saguão mostra o corte da diferença de nível.
    build: () =>
      world(stateOf(grow("guerreiro", 58, 40), { cleared: CLEARED_SOME }), {
        lobbies: {
          x: lobbyOf("masmorra-40", [
            { id: "u-ana", name: "Ana", cls: "guerreiro", level: 58 },
            { id: "u-caio", name: "Caio", cls: "padre", level: 57 },
          ]),
        },
      }),
  },
  {
    id: "tv-grupos-abertos",
    label: "TV (grupos abertos, mago 58 sem grupo)",
    screen: "tv",
    // D132: cada grupo aberto diz o que entrar dá a mim e ao grupo. A dupla acima da Masmorra 40
    // fecha os três comigo e volta a segurar o XP; o tanque sozinho na Masmorra 60 segue sem cura; o
    // Chefe fecha os cinco; na Caçada, só o XP.
    build: () =>
      world(stateOf(grow("mago", 58, 40), { cleared: CLEARED_REGION1 }), {
        lobbies: {
          a: lobbyOf(
            "masmorra-40",
            [
              { id: "u-bia", name: "Bia", cls: "guerreiro", level: 58 },
              { id: "u-caio", name: "Caio", cls: "padre", level: 57 },
            ],
            { id: "lb-a" },
          ),
          b: lobbyOf(
            "masmorra-60",
            [{ id: "u-duda", name: "Duda", cls: "paladino", level: 62 }],
            { id: "lb-b" },
          ),
          c: lobbyOf(
            "regiao-1",
            [
              {
                id: "u-edu",
                name: "Edu",
                cls: "guerreiro",
                level: 55,
                regions: [1],
              },
              {
                id: "u-fabi",
                name: "Fabi",
                cls: "padre",
                level: 54,
                regions: [1],
              },
              {
                id: "u-gui",
                name: "Gui",
                cls: "cacador",
                level: 56,
                regions: [1],
              },
              {
                id: "u-hugo",
                name: "Hugo",
                cls: "assassino",
                level: 55,
                regions: [1],
              },
            ],
            { id: "lb-c" },
          ),
          d: lobbyOf(
            "cacada-51",
            [{ id: "u-iris", name: "Iris", cls: "cacador", level: 60 }],
            { id: "lb-d" },
          ),
        },
      }),
  },
  {
    id: "corrida",
    label: "Corrida (sala 1)",
    screen: "run",
    build: () => world(stateOf(mage45()), { lobbies: { x: party4() } }),
    run: { dungeon: "masmorra-40", seek: 4 },
  },
  {
    id: "corrida-perks",
    label: "Corrida com perks lendários",
    screen: "run",
    build: () => world(stateOf(mage45Perks()), { lobbies: { x: party4() } }),
    run: { dungeon: "masmorra-40", seek: 4 },
  },
  {
    id: "corrida-guerreiro",
    label: "Corrida de guerreiro (build nova, Fúria)",
    screen: "run",
    build: () =>
      world(stateOf(warrior(45, 40, "berserker-solo")), {
        lobbies: { x: partyWarrior() },
      }),
    run: { dungeon: "masmorra-40", seek: 12 },
  },
  {
    id: "corrida-guerreiro-estandarte",
    label: "Corrida de guerreiro (estandarte fincado e Enfurecido na cena)",
    screen: "run",
    // O Bastião hasteia o Estandarte de Guerra e passa quase a luta toda Enfurecido.
    build: () =>
      world(stateOf(warrior(45, 40, "bastiao-de-masmorra")), {
        lobbies: { x: partyWarrior() },
      }),
    run: { dungeon: "masmorra-40", seek: 12 },
  },
  {
    id: "identidade-guerreiro",
    label: "Identidade visual: Guerreiro (cores, brasão, cena)",
    screen: "identidade",
    build: () => world(stateOf(warrior(45, 40, "bastiao-de-masmorra"))),
  },
  // Peça 71 (D151): a prancha das outras oito classes.
  ...(
    [
      ["paladino", "Paladino", 45, 40, "egide-de-regiao"],
      ["monge", "Monge", 75, 60, "montanha"],
      ["padre", "Padre", 45, 40, "luz-de-masmorra"],
      ["druida", "Druida", 45, 40, "bosque"],
      ["alquimista", "Alquimista", 75, 60, "boticario"],
      ["mago", "Mago", 45, 40, "arcanista"],
      ["cacador", "Caçador", 45, 40, "batedor"],
      ["assassino", "Assassino", 45, 40, "envenenador"],
    ] as const
  ).map(
    ([cls, name, level, job, plan]): Scenario => ({
      id: `identidade-${cls}`,
      label: `Identidade visual: ${name} (brasão, peça e assinatura)`,
      screen: "identidade",
      build: () => world(stateOf(planHero(cls, level, job, plan))),
    }),
  ),
  {
    id: "corrida-identidade-a",
    label:
      "Corrida da identidade A (paladino em Convicção, monge, padre e mago)",
    screen: "run",
    // A Égide enche a Fé e fica em Convicção; o monge traz as esferas, o padre a auréola e o mago o
    // círculo no chão.
    build: () =>
      world(stateOf(planHero("paladino", 75, 60, "egide-de-regiao")), {
        lobbies: {
          x: lobbyOf("masmorra-70", [
            { id: "u-ana", name: "Ana", cls: "paladino", level: 75 },
            { id: "u-caio", name: "Caio", cls: "monge", level: 75 },
            { id: "u-duda", name: "Duda", cls: "padre", level: 74 },
            { id: "u-bia", name: "Bia", cls: "mago", level: 74 },
          ]),
        },
      }),
    run: { dungeon: "masmorra-70", seek: 14 },
  },
  {
    id: "corrida-identidade-b",
    label:
      "Corrida da identidade B (druida, alquimista, assassino e caçador, com o guerreiro)",
    screen: "run",
    // O druida planta o broto e os espinhos no tanque; o alquimista arremessa; o assassino abre o
    // leque; o caçador marca.
    build: () =>
      world(stateOf(planHero("druida", 75, 60, "bosque")), {
        lobbies: {
          x: lobbyOf("masmorra-70", [
            { id: "u-ana", name: "Ana", cls: "druida", level: 75 },
            { id: "u-edu", name: "Edu", cls: "guerreiro", level: 75 },
            { id: "u-caio", name: "Caio", cls: "alquimista", level: 75 },
            { id: "u-duda", name: "Duda", cls: "assassino", level: 74 },
            { id: "u-bia", name: "Bia", cls: "cacador", level: 74 },
          ]),
        },
      }),
    run: { dungeon: "masmorra-70", seek: 14 },
  },
  {
    id: "corrida-identidade-c",
    label:
      "Corrida da identidade C (caçador Armadilheiro: a armadilha aos pés do inimigo)",
    screen: "run",
    // O Armadilheiro arma a Armadilha Explosiva e a de Gelo: o sinal fica no inimigo, não nele. A
    // mira do Marcado aparece na corrida B (o caçador de lá marca).
    build: () =>
      world(stateOf(planHunter(75, 60, "armadilheiro-solo")), {
        lobbies: {
          x: lobbyOf("masmorra-70", [
            { id: "u-ana", name: "Ana", cls: "cacador", level: 75 },
            { id: "u-edu", name: "Edu", cls: "guerreiro", level: 75 },
            { id: "u-duda", name: "Duda", cls: "padre", level: 74 },
          ]),
        },
      }),
    run: { dungeon: "masmorra-70", seek: 14 },
  },
  {
    id: "corrida-paladino",
    label: "Corrida de paladino (build nova, Fé e Julgado)",
    screen: "run",
    build: () =>
      world(stateOf(planHero("paladino", 45, 40, "juiz-de-escudo")), {
        lobbies: { x: partyPaladin() },
      }),
    run: { dungeon: "masmorra-40", seek: 12 },
  },
  {
    id: "corrida-padre",
    label: "Corrida de padre (build nova, Graça)",
    screen: "run",
    build: () =>
      world(stateOf(planHero("padre", 45, 40, "luz-de-masmorra")), {
        lobbies: { x: partyPriest() },
      }),
    run: { dungeon: "masmorra-40", seek: 12 },
  },
  {
    id: "corrida-druida",
    label: "Corrida de druida (build nova, Seiva)",
    screen: "run",
    build: () =>
      world(stateOf(planHero("druida", 45, 40, "bosque")), {
        lobbies: { x: partyDruid() },
      }),
    run: { dungeon: "masmorra-40", seek: 12 },
  },
  {
    id: "corrida-assassino",
    label: "Corrida de assassino (build nova, Combo)",
    screen: "run",
    build: () =>
      world(stateOf(planHero("assassino", 45, 40, "carrasco")), {
        lobbies: { x: partyAssassin() },
      }),
    run: { dungeon: "masmorra-40", seek: 12 },
  },
  {
    id: "corrida-envenenador",
    label: "Corrida de assassino (Envenenador: os venenos que acumulam)",
    screen: "run",
    build: () =>
      world(stateOf(planHero("assassino", 45, 50, "envenenador")), {
        lobbies: { x: partyAssassin() },
      }),
    run: { dungeon: "masmorra-40", seek: 12 },
  },
  {
    id: "corrida-mago",
    label: "Corrida de mago (build nova, Sintonia)",
    screen: "run",
    build: () =>
      world(stateOf(planHero("mago", 45, 40, "criomante-solo")), {
        lobbies: { x: partyMage() },
      }),
    run: { dungeon: "masmorra-40", seek: 12 },
  },
  {
    id: "corrida-monge",
    label: "Corrida de monge (Chi e a dívida do Dano Adiado)",
    screen: "run",
    // Fase 5: eu de monge no lugar do tanque, no chefe (é nele que a dívida cresce e a purga sai).
    build: () =>
      world(stateOf(planHero("monge", 75, 60, "montanha")), {
        lobbies: {
          x: lobbyOf("masmorra-70", [
            { id: "u-ana", name: "Ana", cls: "monge", level: 75 },
            { id: "u-caio", name: "Caio", cls: "padre", level: 73 },
            { id: "u-duda", name: "Duda", cls: "cacador", level: 74 },
            { id: "u-bia", name: "Bia", cls: "mago", level: 74 },
          ]),
        },
      }),
    run: { dungeon: "masmorra-70", seek: "chefe" },
  },
  {
    id: "corrida-monge-grupo",
    label: "Corrida com monge no grupo (a dívida na barra do aliado)",
    screen: "run",
    // Eu de padre: a vida do monge mostra, riscada, a parte que a dívida ainda vai cobrar.
    build: () =>
      world(stateOf(planHero("padre", 75, 60, "luz-de-masmorra")), {
        lobbies: {
          x: lobbyOf("masmorra-70", [
            { id: "u-ana", name: "Ana", cls: "padre", level: 75 },
            { id: "u-caio", name: "Caio", cls: "monge", level: 75 },
            { id: "u-duda", name: "Duda", cls: "cacador", level: 74 },
            { id: "u-bia", name: "Bia", cls: "mago", level: 74 },
          ]),
        },
      }),
    run: { dungeon: "masmorra-70", seek: "chefe" },
  },
  {
    id: "corrida-alquimista",
    label: "Corrida de alquimista (Reagentes e o Tônico arremessado)",
    screen: "run",
    // Fase 5: eu de alquimista no lugar do curandeiro, no chefe (é nele que o Tônico sai mais).
    build: () =>
      world(stateOf(planHero("alquimista", 75, 60, "boticario")), {
        lobbies: {
          x: lobbyOf("masmorra-70", [
            { id: "u-ana", name: "Ana", cls: "alquimista", level: 75 },
            { id: "u-caio", name: "Caio", cls: "guerreiro", level: 75 },
            { id: "u-duda", name: "Duda", cls: "cacador", level: 74 },
            { id: "u-bia", name: "Bia", cls: "assassino", level: 74 },
          ]),
        },
      }),
    run: { dungeon: "masmorra-70", seek: "chefe" },
  },
  {
    id: "corrida-alquimista-grupo",
    label: "Corrida com alquimista no grupo (a poção chegando no aliado)",
    screen: "run",
    // Eu de guerreiro: a cura que chega em mim é o frasco do alquimista, sem magia.
    build: () =>
      world(stateOf(planHero("guerreiro", 75, 60, "bastiao-de-masmorra")), {
        lobbies: {
          x: lobbyOf("masmorra-70", [
            { id: "u-ana", name: "Ana", cls: "guerreiro", level: 75 },
            { id: "u-caio", name: "Caio", cls: "alquimista", level: 75 },
            { id: "u-duda", name: "Duda", cls: "cacador", level: 74 },
            { id: "u-bia", name: "Bia", cls: "assassino", level: 74 },
          ]),
        },
      }),
    run: { dungeon: "masmorra-70", seek: "chefe" },
  },
  {
    id: "corrida-cacador",
    label: "Corrida de caçador (build nova: Foco e aljava)",
    screen: "run",
    build: () => world(stateOf(hunter52()), { lobbies: { x: partyHunter() } }),
    run: { dungeon: "masmorra-40", seek: 4 },
  },
  {
    id: "corrida-sem-flecha",
    label: "Corrida de caçador (flecha acabou)",
    screen: "run",
    // 25 flechas: acabam antes do meio da 1ª sala, e daí em diante o tiro sai improvisado.
    build: () =>
      world(stateOf(hunterLow(25)), { lobbies: { x: partyHunter() } }),
    run: { dungeon: "masmorra-40", seek: 40 },
  },
  {
    id: "largada-cacador",
    label: "Largada (caçador com pouca flecha)",
    screen: "stage",
    // A largada esperando a Bia e o aviso de munição, no quadro da largada e no do grupo.
    build: () =>
      world(stateOf(hunterLow(60)), {
        lobbies: {
          x: partyHunter({
            state: "ready",
            pending: true,
            start_at: null,
            prep: [{ user_id: "u-bia", what: "ficha" }],
          }),
        },
      }),
  },
  {
    id: "efeitos",
    label: "Efeitos das skills (vitrine)",
    screen: "run",
    // Fase 1 dos efeitos (26/11/2026): Meteoro, Raio em Cadeia, Nevasca, Redemoinho, Consagração,
    // Nuvem Tóxica, Chuva de Flechas e os escudos, cada herói com o kit fixo e tudo saindo sempre.
    build: () =>
      world(stateOf(grow("mago", 75, 46)), {
        lobbies: {
          x: lobbyOf("masmorra-70", [
            { id: "u-ana", name: "Ana", cls: "mago", level: 75 },
            { id: "u-bia", name: "Bia", cls: "guerreiro", level: 75 },
            { id: "u-caio", name: "Caio", cls: "paladino", level: 75 },
            { id: "u-duda", name: "Duda", cls: "assassino", level: 75 },
            { id: "u-eva", name: "Eva", cls: "cacador", level: 75 },
          ]),
        },
        kits: {
          "u-ana": ["meteoro", "raio-em-cadeia", "nevasca", "escudo-de-mana"],
          "u-bia": [
            "redemoinho",
            "golpe-provocador",
            "grito-de-guerra",
            "muralha-de-ferro",
          ],
          "u-caio": [
            "consagracao",
            "golpe-sagrado",
            "escudo-da-fe",
            "bencao-da-egide",
          ],
          "u-duda": [
            "fumaca",
            "lamina-envenenada",
            "sequencia-letal",
            "esquiva-sombria",
          ],
          "u-eva": [
            "chuva-de-flechas",
            "rajada-dupla",
            "marca-do-cacador",
            "tiro-perfurante",
          ],
        },
      }),
    run: { dungeon: "masmorra-70", seek: 3 },
  },
  {
    id: "corrida-chefe",
    label: "Corrida (chefe, Cataclismo)",
    screen: "run",
    // Grupo sem dano: o chefe não cai a tempo e o Cataclismo cresce (D24).
    build: () =>
      world(
        stateOf({
          ...grow("padre", 52, 32),
          potions: {
            hp: { pequena: 100, media: 0, grande: 0 },
            mp: { pequena: 100, media: 0, grande: 0 },
          },
        }),
        {
          lobbies: {
            x: lobbyOf("masmorra-40", [
              { id: "u-ana", name: "Ana", cls: "padre", level: 52 },
              { id: "u-bia", name: "Bia", cls: "guerreiro", level: 52 },
              { id: "u-caio", name: "Caio", cls: "druida", level: 52 },
              { id: "u-duda", name: "Duda", cls: "paladino", level: 52 },
            ]),
          },
        },
      ),
    run: { dungeon: "masmorra-40", seek: "chefe" },
  },
  {
    id: "corrida-invocacao",
    label: "Corrida (chefe que invoca)",
    screen: "run",
    // A Invocação só entra no chefe do 70 (§12.3): o corrida-chefe, na 40, não a mostrava (28/11/2026).
    build: () =>
      world(stateOf(grow("mago", 85, 50)), {
        lobbies: {
          x: lobbyOf("masmorra-70", [
            { id: "u-ana", name: "Ana", cls: "mago", level: 85 },
            { id: "u-bia", name: "Bia", cls: "guerreiro", level: 85 },
            { id: "u-caio", name: "Caio", cls: "padre", level: 85 },
            { id: "u-duda", name: "Duda", cls: "cacador", level: 85 },
          ]),
        },
      }),
    run: { dungeon: "masmorra-70", seek: "chefe" },
  },
  {
    id: "corrida-postura",
    label: "Corrida (chefe: a Postura quebra)",
    screen: "run",
    // Fase 4 do rework: grupo bem acima da Masmorra, para a barra encher e quebrar na tela.
    build: () =>
      world(stateOf(grow("mago", 75, 45)), {
        lobbies: {
          x: lobbyOf("masmorra-40", [
            { id: "u-ana", name: "Ana", cls: "mago", level: 75 },
            { id: "u-bia", name: "Bia", cls: "guerreiro", level: 75 },
            { id: "u-caio", name: "Caio", cls: "padre", level: 75 },
            { id: "u-duda", name: "Duda", cls: "cacador", level: 75 },
          ]),
        },
      }),
    run: { dungeon: "masmorra-40", seek: "chefe" },
  },
  {
    id: "corrida-mecanicas",
    label: "Corrida (chefe: Marca, Conjuração, Carapaça e Peste)",
    screen: "run",
    // Fase 4 (D97): a Masmorra 210 tem as quatro mecânicas novas; o grupo do laboratório (itens e
    // build de fábrica) vai bem acima dela: 30 níveis acima ele cai antes da primeira Conjuração.
    build: () =>
      world(stateOf(grow("mago", 300, 186)), {
        lobbies: {
          x: lobbyOf("masmorra-210", [
            { id: "u-ana", name: "Ana", cls: "mago", level: 300 },
            { id: "u-bia", name: "Bia", cls: "guerreiro", level: 300 },
            { id: "u-caio", name: "Caio", cls: "padre", level: 300 },
            { id: "u-duda", name: "Duda", cls: "cacador", level: 300 },
          ]),
        },
      }),
    run: { dungeon: "masmorra-210", seek: "chefe" },
  },
  {
    id: "corrida-fim",
    label: "Corrida (fim)",
    screen: "run",
    build: () => world(stateOf(mage45()), { lobbies: { x: party4() } }),
    run: { dungeon: "masmorra-40", seek: "fim" },
  },
  {
    id: "corrida-vitoria-fim",
    label: "Corrida (fim: vitória de grupo)",
    screen: "run",
    // Fase 7 (D113): o resumo abre com o pior momento do grupo. Grupo acima da Masmorra: vence.
    build: () =>
      world(stateOf(grow("mago", 60, 45)), {
        lobbies: {
          x: lobbyOf("masmorra-40", [
            { id: "u-ana", name: "Ana", cls: "mago", level: 60 },
            { id: "u-bia", name: "Bia", cls: "guerreiro", level: 60 },
            { id: "u-caio", name: "Caio", cls: "padre", level: 60 },
            { id: "u-duda", name: "Duda", cls: "cacador", level: 60 },
          ]),
        },
      }),
    run: { dungeon: "masmorra-40", seek: "fim" },
  },
  {
    id: "corrida-aperto-fim",
    label: "Corrida (fim: vitória por um fio)",
    screen: "run",
    // Trio sem quem cure, bem acima da Masmorra: vence, mas passa aperto no chefe.
    build: () =>
      world(stateOf(grow("mago", 72, 45)), {
        lobbies: {
          x: lobbyOf("masmorra-40", [
            { id: "u-ana", name: "Ana", cls: "mago", level: 72 },
            { id: "u-bia", name: "Bia", cls: "guerreiro", level: 72 },
            { id: "u-duda", name: "Duda", cls: "cacador", level: 72 },
          ]),
        },
      }),
    run: { dungeon: "masmorra-40", seek: "fim" },
  },
  {
    id: "corrida-sem-pocao-fim",
    label: "Corrida (fim: as poções de mana acabaram)",
    screen: "run",
    // D137: eu de padre, o único que cura, com 30 poções de mana no cinto. Elas acabam no chefe, e
    // o resumo conta de quem e quando.
    build: () =>
      world(stateOf(planHero("padre", 75, 60, "luz-de-masmorra")), {
        lobbies: {
          x: lobbyOf("masmorra-70", [
            { id: "u-ana", name: "Ana", cls: "padre", level: 75 },
            { id: "u-bia", name: "Bia", cls: "guerreiro", level: 75 },
            { id: "u-duda", name: "Duda", cls: "mago", level: 74 },
          ]),
        },
      }),
    run: { dungeon: "masmorra-70", seek: "fim" },
  },
  {
    id: "corrida-janela-fim",
    label: "Corrida (fim: uma quebra e a janela)",
    screen: "run",
    // Fase 7 (D114): trio sem guerreiro. A Postura quebra uma vez só, e o resumo diz quando foi e
    // quanto da vida do chefe saiu na janela.
    build: () =>
      world(stateOf(grow("mago", 100, 45)), {
        lobbies: {
          x: lobbyOf("masmorra-40", [
            { id: "u-ana", name: "Ana", cls: "mago", level: 100 },
            { id: "u-caio", name: "Caio", cls: "padre", level: 100 },
            { id: "u-duda", name: "Duda", cls: "cacador", level: 100 },
          ]),
        },
      }),
    run: { dungeon: "masmorra-40", seek: "fim" },
  },
  {
    id: "corrida-solo-fim",
    label: "Corrida sozinho (fim)",
    screen: "run",
    // Fase 7: sozinho o resumo do fim não tem "quem segurou"; diz de onde vieram o dano e a cura.
    build: () =>
      world(stateOf(mage45()), {
        lobbies: {
          x: lobbyOf("cacada-40", [
            { id: "u-ana", name: "Ana", cls: "mago", level: 45 },
          ]),
        },
      }),
    run: { dungeon: "cacada-40", seek: "fim" },
  },
  {
    id: "corrida-derrota-fim",
    label: "Corrida em dupla (fim: derrota na Masmorra)",
    screen: "run",
    // D130: a dupla de tanque e cura passa das salas da Masmorra do nível e cai no chefe; o cartão
    // do fim diz o que fica (metade do XP e do ouro dos abates, e os itens).
    build: () =>
      world(stateOf(grow("guerreiro", 65, 40)), {
        lobbies: {
          x: lobbyOf("masmorra-60", [
            { id: "u-ana", name: "Ana", cls: "guerreiro", level: 65 },
            { id: "u-caio", name: "Caio", cls: "padre", level: 64 },
          ]),
        },
      }),
    run: { dungeon: "masmorra-60", seek: "fim" },
  },
  {
    id: "avisos",
    label: "Quadro de avisos",
    screen: "news",
    build: () => world(stateOf(mage45())),
  },
  {
    id: "estante",
    label: "Estante do Arsenal",
    screen: "arsenal",
    build: () => world(stateOf(mage45())),
  },
  {
    id: "mapa",
    label: "Faixas no mapa",
    screen: "map",
    build: () => {
      const h = mage45();
      return world(
        stateOf(
          { ...h, dojo: { since: Date.now() - 400_000 } },
          { dojo: { instance: "boneco-1", since: Date.now() - 400_000 } },
        ),
        {
          lobbies: {
            x: {
              ...party4(),
              loop: true,
              state: "ready",
              runs: 3,
              last: "vitoria",
            },
          },
        },
      );
    },
  },
];

function params() {
  const p = new URLSearchParams(location.hash.slice(1));
  const speed = Number(p.get("speed") ?? "1");
  // &peers=3: quantos treinam junto no Dojô (o bônus na faixa e no boneco).
  const peers = Number(p.get("peers") ?? "0");
  // &seek=22: troca o instante (s) em que a corrida do cenário começa, para parar numa cena que vem e vai.
  const seek = p.has("seek") ? Number(p.get("seek")) : NaN;
  return {
    s: p.get("s") ?? "ficha",
    speed: Number.isFinite(speed) ? speed : 1,
    peers: Number.isFinite(peers) ? peers : 0,
    seek: Number.isFinite(seek) ? seek : null,
  };
}

function Lab() {
  const [w, setW] = createSignal<LabWorld>(world(null));
  const [screen, setScreen] = createSignal<Screen>("hero");
  const [npc, setNpc] = createSignal<NpcKind>("mercador");
  const [open, setOpen] = createSignal(true);
  // A janela do NPC como no app (SpacePage): o pedido vem de um sinal e chega pela Match; fechar
  // zera o pedido (closeNpcRequest), e o `request()` da Match fica velho enquanto a janela é
  // descartada. Com o pedido fixo, o laboratório não via o travamento de 27/11/2026.
  const [npcReq, setNpcReq] = createSignal<{
    instance: string;
    title: string;
    npc: NpcKind;
  } | null>(null);
  // Um estado só, como o `ui()` do app: o pedido e o herói mudam juntos (fechar invalida os dois).
  const ui = createMemo(() => ({ ...w(), npcRequest: npcReq() }));
  const askNpc = (kind: NpcKind) =>
    setNpcReq({ instance: `npc-${kind}`, title: "", npc: kind });
  const [meter, setMeter] = createSignal(false);
  // Com o app de computador (ou o falso do hunt-check.mjs), as telas da conta vão para a janela do
  // jogo, como na página do Espaço.
  const hunt = createHuntWindow();
  const [here, setHere] = createSignal(false);
  const [said, setSaid] = createSignal("");
  const closeScreen = () => {
    setOpen(false);
    setNpcReq(null);
  };
  const huntPlace = createMemo<HuntPlace | null>(
    () => {
      if (!open() || here() || !hunt.screensOn()) return null;
      const place = (route: HuntPlace["route"], instance: string, title = "") => ({
        key: `${params().s}:${route}`,
        route,
        instance,
        title,
      });
      switch (screen()) {
        case "hero":
          return place("perfil", "heroi");
        case "classes":
          return place("classes", "classes");
        case "npc":
          return npcReq() ? place(npc(), `npc-${npc()}`) : null;
        case "bau":
          return place("bau", "bau-1", "Baú compartilhado");
        case "dojo":
          return place("treino", "boneco-1", "Boneco de treino");
        default:
          return null;
      }
    },
    null,
    { equals: (a, b) => a?.key === b?.key },
  );
  const server = new LabServer(w(), setW, params().speed);
  // Para os testes pelo navegador: `labServer.chestOther()` simula outra pessoa pegando do baú.
  (globalThis as { labServer?: LabServer }).labServer = server;
  const load = () => {
    const { s, speed } = params();
    const sc = SCENARIOS.find((x) => x.id === s) ?? SCENARIOS[2]!;
    server.speed = speed;
    server.load(sc.build());
    server.chest = emptyChest();
    sc.chest?.(server);
    server.chestFar = new URLSearchParams(location.hash.slice(1)).get("longe") === "1";
    setScreen(sc.screen);
    if (sc.npc) setNpc(sc.npc);
    setOpen(true);
    if (sc.screen === "npc" && sc.npc) askNpc(sc.npc);
    else setNpcReq(null);
    if (sc.run) {
      const l = Object.values(server.current.lobbies)[0]!;
      server.startRun(l, { seek: params().seek ?? sc.run.seek });
    }
    document.title = `Idle Hunt · ${sc.label}`;
  };
  load();
  const onHash = () => load();
  window.addEventListener("hashchange", onHash);
  onCleanup(() => window.removeEventListener("hashchange", onHash));
  const current = () => params().s;
  const run = () => (w().runOpen ? (w().runs[w().runOpen!] ?? null) : null);
  const mine = () => myLobby(w().lobbies, server.me);
  return (
    <Page>
      <nav aria-label="Cenários">
        <strong>Idle Hunt · laboratório</strong>
        <select
          aria-label="Cenário"
          value={current()}
          onChange={(e) => (location.hash = `s=${e.currentTarget.value}`)}
        >
          <For each={SCENARIOS}>
            {(s) => <option value={s.id}>{s.label}</option>}
          </For>
        </select>
        <ul>
          <For each={SCENARIOS}>
            {(s) => (
              <li>
                <a
                  href={`#s=${s.id}`}
                  aria-current={current() === s.id ? "page" : undefined}
                >
                  {s.label}
                </a>
              </li>
            )}
          </For>
        </ul>
      </nav>
      <main class="map" data-testid="map">
        <div class="chips">
          <Show when={w().rpg.hero?.dojo ? w().rpg : null}>
            {(rpg) => (
              <TrainingChip link={server} rpg={rpg()} peers={params().peers} />
            )}
          </Show>
          <Show when={Object.keys(w().lobbies).length > 0}>
            <LobbyChip link={server} lobbies={w().lobbies} myId={server.me} />
          </Show>
          <Show when={Object.keys(w().runs).length > 0}>
            <RunChip link={server} runs={w().runs} myId={server.me} />
          </Show>
          <button
            type="button"
            class="reopen"
            onClick={() => {
              setHere(false);
              setOpen(true);
              if (screen() === "npc") askNpc(npc());
            }}
          >
            Abrir a tela
          </button>
        </div>
        <Show when={w().notice}>
          <p class="notice">{w().notice}</p>
        </Show>
        <p data-testid="said">{said()}</p>
        <Show when={open()}>
          <Switch>
            <Match when={huntPlace()} keyed>
              {(place) => (
                <HuntScreen
                  session={hunt.screens!}
                  link={server}
                  rpg={w().rpg}
                  place={place}
                  name="Ana"
                  people={PEOPLE}
                  inGroup={!!mine()}
                  peers={params().peers}
                  calm={false}
                  onClose={closeScreen}
                  onLegacy={(name) => {
                    setSaid(`legado: ${name}`);
                    setHere(true);
                  }}
                  onHere={() => setHere(true)}
                  onFailed={() => {
                    setSaid("falhou");
                    hunt.markBroken();
                  }}
                  onNotice={setSaid}
                />
              )}
            </Match>
            <Match when={screen() === "hero"}>
              <HeroSheet
                link={server}
                rpg={w().rpg}
                name="Ana"
                onClose={() => setOpen(false)}
              />
            </Match>
            <Match when={screen() === "npc" ? ui().npcRequest : null}>
              {(request) => (
                <NpcDialog
                  link={server}
                  request={request()}
                  rpg={ui().rpg}
                  people={PEOPLE}
                  onClose={() => setNpcReq(null)}
                />
              )}
            </Match>
            <Match when={screen() === "classes" && open() ? w().rpg.hero : null}>
              {(state) => (
                <ClassesDialog
                  link={server}
                  state={state()}
                  onClose={() => setOpen(false)}
                />
              )}
            </Match>
            <Match when={screen() === "bau" && open()}>
              <ChestDialog
                link={server}
                request={{ instance: "bau-1", title: "Baú compartilhado" }}
                rpg={w().rpg}
                onClose={() => setOpen(false)}
              />
            </Match>
            <Match when={screen() === "dojo"}>
              <TrainingDialog
                link={server}
                request={{ instance: "boneco-1", title: "Boneco de treino" }}
                rpg={w().rpg}
                peers={params().peers}
                onClose={() => setOpen(false)}
              />
            </Match>
            <Match when={screen() === "tv"}>
              <TvMenu
                link={server}
                request={{ instance: "tv-1", title: "Smart TV" }}
                hero={w().rpg.hero}
                lobbies={Object.values(w().lobbies).filter(
                  (l) => l.tv === "tv-1",
                )}
                mine={mine()}
                board={{ lobbies: [], runs: boardRuns(), at: Date.now() }}
                roomTitle={(r) =>
                  r === "sala-2" ? "Sala da Diretoria" : "Sala do Lab"
                }
                myId={server.me}
                onClose={() => setOpen(false)}
              />
            </Match>
            <Match when={screen() === "news"}>
              <Suspense>
                <NewsPanel
                  view={newsView}
                  title="Quadro de avisos"
                  onClose={() => setOpen(false)}
                />
              </Suspense>
            </Match>
            <Match when={screen() === "arsenal"}>
              <Suspense>
                <NewsPanel
                  view={shelfView}
                  title="Arsenal"
                  mode="arsenal"
                  onClose={() => setOpen(false)}
                />
              </Suspense>
            </Match>
            <Match when={screen() === "identidade"}>
              <IdentityBoard cls={w().rpg.hero?.hero.cls ?? "guerreiro"} />
            </Match>
            <Match when={screen() === "stage" ? mine() : null}>
              {(l) => (
                <>
                  <RunStage
                    lobby={l()}
                    myId={server.me}
                    link={server}
                    serverNow={Date.now}
                    hero={w().rpg.hero?.hero ?? null}
                    onClose={() => setOpen(false)}
                  />
                  <PartyDock
                    link={server}
                    lobby={l()}
                    run={null}
                    myId={server.me}
                    hero={w().rpg.hero?.hero ?? null}
                    serverNow={Date.now}
                  />
                </>
              )}
            </Match>
            <Match when={screen() === "run" && run()}>
              <RunPanel
                state={run()!}
                myId={server.me}
                hero={w().rpg.hero}
                link={server}
                lobby={mine()}
                onClose={() => setOpen(false)}
                meterOpen={meter()}
                onMeter={() => setMeter(!meter())}
                viewer={hunt}
              />
              <Show when={meter()}>
                <RunMeter
                  state={run()!}
                  myId={server.me}
                  link={server}
                  onClose={() => setMeter(false)}
                />
              </Show>
            </Match>
          </Switch>
        </Show>
      </main>
    </Page>
  );
}

function Page(props: { children: unknown }) {
  return <div class="lab">{props.children as never}</div>;
}

const root = document.getElementById("root")!;
render(
  () => (
    <I18nProvider>
      <Lab />
    </I18nProvider>
  ),
  root,
);
