import type { ClassId } from "./content.ts";

/**
 * A identidade visual das classes (peça 70, D150): uma cor por classe, a mesma em todo lugar em que a
 * classe aparece (o brasão, a barra do medidor, a peça de roupa e a assinatura na cena). São tons
 * claros para o fundo escuro do jogo: todas passam 4,5:1 nos fundos dos painéis e a menor distância
 * entre duas delas (CIEDE2000) é 18. A cor nunca é o único sinal: o nome e o brasão vão junto.
 *
 * Fica no núcleo, como o descritor do ícone do item (`itemVisual`), porque a cena (space-client) e os
 * painéis (client) leem a mesma tabela.
 */
export const CLASS_COLOR: Readonly<Record<ClassId, string>> = {
  /** Vermelho-ferro. */
  guerreiro: "#e0664f",
  /** Dourado. */
  paladino: "#f5cf52",
  /** Branco. */
  padre: "#eef0f3",
  /** Verde-folha. */
  druida: "#58b866",
  /** Azul. */
  mago: "#62b0f5",
  /** Castanho (couro). */
  cacador: "#c49a78",
  /** Roxo. */
  assassino: "#b085f5",
  /** Jade. */
  monge: "#3fd0c4",
  /** Verde-ácido. */
  alquimista: "#b4e24a",
};

/** Os quatro tons de uma cor de classe, como os materiais dos itens: luz, base, sombra e escuro. */
export type ClassTones = readonly [
  light: string,
  base: string,
  shadow: string,
  dark: string,
];

const channels = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];

/** `a` puxado para `b` na fração `k` (0 a 1), em #rrggbb. */
function mix(a: string, b: string, k: number): string {
  const x = channels(a);
  const y = channels(b);
  return (
    "#" +
    x
      .map((v, i) =>
        Math.round(v + (y[i]! - v) * k)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}

/** Os tons da classe para a arte em pixel (a luz vem de cima à esquerda, a sombra é quente). */
export function classTones(cls: ClassId): ClassTones {
  const base = CLASS_COLOR[cls];
  return [
    mix(base, "#fff4e6", 0.42),
    base,
    mix(base, "#1a0f0a", 0.38),
    mix(base, "#120a07", 0.64),
  ];
}

/** A cor da classe como número (o `tint` do Pixi). */
export function classTint(cls: ClassId): number {
  return parseInt(CLASS_COLOR[cls].slice(1), 16);
}
