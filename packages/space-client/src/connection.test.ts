import assert from "node:assert/strict";
import test from "node:test";

import { SpaceConnection } from "./connection.ts";

const open = () =>
  new SpaceConnection({} as ConstructorParameters<typeof SpaceConnection>[0]);

test("cada carga da página numera os comandos sem repetir os da anterior (22/12/2026)", () => {
  // O servidor guarda os últimos ids aplicados por pessoa: um id repetido volta "ok" sem agir.
  const [before, after] = [open(), open()];
  const ids = [before, after].flatMap((c) =>
    Array.from({ length: 40 }, () => c.nextId()),
  );
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(
    ids.every((id) => id.length >= 1 && id.length <= 40),
    "limite do protocolo",
  );
});
