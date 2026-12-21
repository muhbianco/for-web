import assert from "node:assert/strict";
import test from "node:test";

import { CLASS_COLOR, classTint, classTones } from "./classLook.ts";
import { CLASS_IDS } from "./content.ts";

const rgb = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const linear = (c: number) =>
  c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;

/** CIELAB (D65), para medir a distância entre duas cores como o olho vê. */
function lab(hex: string): [number, number, number] {
  const [r, g, b] = rgb(hex).map(linear) as [number, number, number];
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

const distance = (a: string, b: string) => {
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};

test("identidade visual (D150): cada classe tem a sua cor, em #rrggbb", () => {
  assert.deepEqual(Object.keys(CLASS_COLOR).sort(), [...CLASS_IDS].sort());
  for (const cls of CLASS_IDS)
    assert.match(CLASS_COLOR[cls], /^#[0-9a-f]{6}$/, cls);
});

test("identidade visual (D150): duas classes nunca têm cores parecidas", () => {
  for (const a of CLASS_IDS)
    for (const b of CLASS_IDS) {
      if (a >= b) continue;
      const d = distance(CLASS_COLOR[a], CLASS_COLOR[b]);
      // 25 em CIELAB (ΔE76): bem acima do "dá para notar a diferença" (uns 5), com folga para a
      // barra do medidor, que mostra a cor a 28% por cima do fundo.
      assert.ok(d >= 25, `${a} e ${b}: ${d.toFixed(1)}`);
    }
});

test("identidade visual (D150): os quatro tons vão do claro ao escuro e o número é a mesma cor", () => {
  const light = (hex: string) => lab(hex)[0];
  for (const cls of CLASS_IDS) {
    const tones = classTones(cls);
    assert.equal(tones[1], CLASS_COLOR[cls]);
    for (const t of tones) assert.match(t, /^#[0-9a-f]{6}$/, cls);
    assert.ok(light(tones[0]) > light(tones[1]), `${cls}: luz`);
    assert.ok(light(tones[1]) > light(tones[2]), `${cls}: sombra`);
    assert.ok(light(tones[2]) > light(tones[3]), `${cls}: escuro`);
    assert.equal(
      "#" + classTint(cls).toString(16).padStart(6, "0"),
      CLASS_COLOR[cls],
    );
  }
});
