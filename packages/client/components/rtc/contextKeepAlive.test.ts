import assert from "node:assert/strict";
import test from "node:test";

import {
  KEEP_ALIVE_LEVEL,
  isKeptOnDevice,
  keepContextOnDevice,
} from "./contextKeepAlive.ts";

function fakeContext() {
  const sources: {
    offset: { value: number };
    connected: unknown[];
    started: number;
  }[] = [];
  const context = {
    destination: { name: "destination" },
    createConstantSource() {
      const source = {
        offset: { value: 1 },
        connected: [] as unknown[],
        started: 0,
        connect(to: unknown) {
          this.connected.push(to);
          return to;
        },
        start() {
          this.started += 1;
        },
      };
      sources.push(source);
      return source;
    },
  };
  return { context, sources };
}

test("o destino do contexto recebe um sinal que não é silêncio", () => {
  const { context, sources } = fakeContext();
  assert.equal(keepContextOnDevice(context), true);
  assert.equal(sources.length, 1);
  assert.equal(sources[0].offset.value, KEEP_ALIVE_LEVEL);
  assert.deepEqual(sources[0].connected, [context.destination]);
  assert.equal(sources[0].started, 1);
  assert.equal(isKeptOnDevice(context), true);
});

test("o sinal fica a -100 dBFS: inaudível, e diferente de zero", () => {
  assert.ok(KEEP_ALIVE_LEVEL > 0);
  assert.equal(Math.round(20 * Math.log10(KEEP_ALIVE_LEVEL)), -100);
});

test("uma fonte por contexto, mesmo com várias cadeias no mesmo contexto", () => {
  const { context, sources } = fakeContext();
  keepContextOnDevice(context);
  keepContextOnDevice(context);
  keepContextOnDevice(context);
  assert.equal(sources.length, 1);
});

test("contexto que não aceita a fonte não derruba a cadeia", () => {
  const broken = {
    destination: {},
    createConstantSource(): never {
      throw new Error("InvalidStateError");
    },
  };
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(keepContextOnDevice(broken), false);
    assert.equal(isKeptOnDevice(broken), false);
  } finally {
    console.warn = warn;
  }
});
