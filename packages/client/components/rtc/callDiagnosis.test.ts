import assert from "node:assert/strict";
import test from "node:test";

import {
  ACCELERATED_MS_PER_SEC_BAD,
  DSP_SLOW_RATIO_BAD,
  JITTER_MS_BAD,
  LOSS_PCT_BAD,
  MIN_PACKETS_FOR_VERDICT,
  diagnoseCall,
} from "./callDiagnosis.ts";
import type { CallStatsSnapshot, ParticipantCallStats } from "./callStats.ts";
import { DF_SLOW_RATIO } from "./deepFilterHealth.ts";

const QUALITY = "excellent" as ParticipantCallStats["quality"];

function peer(
  name: string,
  audio: ParticipantCallStats["audio"],
): ParticipantCallStats {
  return { identity: name, name, quality: QUALITY, audio };
}

function snapshot(
  participants: ParticipantCallStats[],
  self: Partial<CallStatsSnapshot["self"]> = {},
): CallStatsSnapshot {
  return {
    inCall: true,
    updatedAt: 1,
    self: { quality: QUALITY, video: [], ...self },
    participants,
  };
}

const TALKING = MIN_PACKETS_FOR_VERDICT * 4;
const HEALTHY = {
  jitterMs: 4,
  lossPct: 0,
  acceleratedMsPerSec: 0,
  packetsInWindow: TALKING,
};
const ACCELERATED = {
  jitterMs: 60,
  lossPct: 6,
  acceleratedMsPerSec: ACCELERATED_MS_PER_SEC_BAD + 30,
  packetsInWindow: TALKING,
};

test("no sample yet is not a verdict", () => {
  assert.equal(
    diagnoseCall({ ...snapshot([]), updatedAt: undefined }).kind,
    "waiting",
  );
  assert.equal(
    diagnoseCall({ ...snapshot([]), inCall: false }).kind,
    "waiting",
  );
});

test("a healthy call says so", () => {
  assert.equal(diagnoseCall(snapshot([peer("gabriel", HEALTHY)])).kind, "ok");
});

test("one bad peer out of several is their connection", () => {
  const verdict = diagnoseCall(
    snapshot([peer("gabriel", ACCELERATED), peer("ana", HEALTHY)]),
  );
  assert.equal(verdict.kind, "remote-network");
  assert.equal(verdict.who, "gabriel");
  assert.match(verdict.detail ?? "", /acelerado/);
});

test("everyone bad at once is our own download", () => {
  const verdict = diagnoseCall(
    snapshot([peer("gabriel", ACCELERATED), peer("ana", ACCELERATED)]),
  );
  assert.equal(verdict.kind, "local-downlink");
});

test("a single peer in the call is still blamed on them, not on us", () => {
  // With one peer there is nothing to compare against, so "everyone is bad"
  // must not fire on a sample size of one.
  const verdict = diagnoseCall(snapshot([peer("gabriel", ACCELERATED)]));
  assert.equal(verdict.kind, "remote-network");
});

test("CPU beats network: a saturated encoder is diagnosed first", () => {
  const verdict = diagnoseCall(
    snapshot([peer("gabriel", ACCELERATED)], {
      video: [{ source: "screenshare", limitedBy: "cpu" }],
    }),
  );
  assert.equal(verdict.kind, "local-cpu");
});

test("a slow noise filter is a CPU verdict even with a clean network", () => {
  const verdict = diagnoseCall(snapshot([peer("gabriel", HEALTHY)]), {
    deepFilterOverloaded: true,
  });
  assert.equal(verdict.kind, "local-cpu");
});

test("our own upload loss is ours, not the peer's", () => {
  const verdict = diagnoseCall(
    snapshot([peer("gabriel", ACCELERATED)], {
      audio: { lossPct: LOSS_PCT_BAD + 2 },
    }),
  );
  assert.equal(verdict.kind, "local-uplink");
});

test("with two peers suffering and one fine, the worst is the one named", () => {
  const mild = {
    jitterMs: JITTER_MS_BAD + 1,
    lossPct: 0,
    packetsInWindow: TALKING,
  };
  const verdict = diagnoseCall(
    snapshot([
      peer("ana", mild),
      peer("gabriel", ACCELERATED),
      peer("bia", HEALTHY),
    ]),
  );
  assert.equal(verdict.kind, "remote-network");
  assert.equal(verdict.who, "gabriel");
});

test("the duplicated DSP threshold stays in sync with deepFilterHealth", () => {
  // callDiagnosis cannot import it at runtime and stay testable, so this is
  // the guard against the two drifting apart.
  assert.equal(DSP_SLOW_RATIO_BAD, DF_SLOW_RATIO);
});

test("uma janela em silêncio não vira veredito de saúde", () => {
  // O caso real que enganou: DTX manda uns poucos pacotes de ruído de conforto
  // enquanto ninguém fala, toda taxa lê zero, e o painel dizia "saudável".
  const quiet = diagnoseCall(
    snapshot([
      peer("gabriel", {
        jitterMs: 0,
        acceleratedMsPerSec: 0,
        concealedMsPerSec: 0,
        packetsInWindow: 4,
      }),
    ]),
  );
  assert.equal(quiet.kind, "no-data");
});

test("stats de áudio sem contagem de pacotes não sustentam veredito", () => {
  const verdict = diagnoseCall(snapshot([peer("gabriel", { jitterMs: 0 })]));
  assert.equal(verdict.kind, "no-data");
});

test("CPU ainda é diagnosticada mesmo sem ninguém falando", () => {
  // O encoder estar preso em CPU é verdade independente de haver fala.
  const verdict = diagnoseCall(
    snapshot([peer("gabriel", { packetsInWindow: 2 })], {
      video: [{ source: "screenshare", limitedBy: "cpu" }],
    }),
  );
  assert.equal(verdict.kind, "local-cpu");
});

// --- Relógio de áudio (30/11/2026): números da chamada real ---------------

test("cadeia do microfone a 65% do tempo real é problema local de relógio", () => {
  const verdict = diagnoseCall(snapshot([peer("gabriel", HEALTHY)]), {
    renderClockRatio: 0.648,
  });
  assert.equal(verdict.kind, "local-clock");
  assert.match(verdict.detail ?? "", /65%/);
});

test("relógio dentro da tolerância não acusa nada", () => {
  const verdict = diagnoseCall(snapshot([peer("gabriel", HEALTHY)]), {
    renderClockRatio: 0.999,
  });
  assert.equal(verdict.kind, "ok");
});

test("relógio lento vale mesmo sem ninguém falando", () => {
  // É o caso medido: o relógio atrasava justamente com a sala em silêncio.
  const verdict = diagnoseCall(
    snapshot([peer("gabriel", { packetsInWindow: 2 })]),
    { renderClockRatio: 0.65 },
  );
  assert.equal(verdict.kind, "local-clock");
});

test("um par só, sem perda, com a voz esticada: o atraso vem da origem dele", () => {
  // Erudhir às 13:56:20 UTC: 49,6 pkt/s, perda 0, jitter 1 ms, 114 ms/s
  // esticados e 825 ms de buffer; o stalo, na mesma rede, a 36 ms.
  const verdict = diagnoseCall(
    snapshot([
      peer("Erudhir", {
        jitterMs: 1,
        lossPct: 0,
        acceleratedMsPerSec: 0,
        concealedMsPerSec: 0,
        deceleratedMsPerSec: 114,
        jitterBufferMs: 825,
        packetsInWindow: TALKING,
      }),
      peer("stalo", { ...HEALTHY, jitterBufferMs: 36 }),
    ]),
  );
  assert.equal(verdict.kind, "remote-source");
  assert.equal(verdict.who, "Erudhir");
  assert.match(verdict.detail ?? "", /esticado/);
});

test("buffer de 1 s sozinho, com rede limpa, já é atraso da origem", () => {
  const verdict = diagnoseCall(
    snapshot([
      peer("Erudhir", {
        jitterMs: 1,
        lossPct: 0,
        acceleratedMsPerSec: 0,
        concealedMsPerSec: 0,
        deceleratedMsPerSec: 0,
        jitterBufferMs: 1043,
        packetsInWindow: TALKING,
      }),
    ]),
  );
  assert.equal(verdict.kind, "remote-source");
});

test("buffer fundo com perda continua sendo a rede do par", () => {
  // Acais em 22/11: 270 ms de buffer com 4 % de perda.
  const verdict = diagnoseCall(
    snapshot([
      peer("Acais", {
        jitterMs: 14,
        lossPct: LOSS_PCT_BAD + 1,
        acceleratedMsPerSec: 0,
        concealedMsPerSec: 30,
        jitterBufferMs: 270,
        packetsInWindow: TALKING,
      }),
      peer("stalo", HEALTHY),
    ]),
  );
  assert.equal(verdict.kind, "remote-network");
});

test("todos esticados ao mesmo tempo ainda é deste computador", () => {
  const late = {
    jitterMs: 1,
    lossPct: 0,
    acceleratedMsPerSec: ACCELERATED_MS_PER_SEC_BAD + 5,
    concealedMsPerSec: 0,
    deceleratedMsPerSec: 60,
    jitterBufferMs: 400,
    packetsInWindow: TALKING,
  };
  const verdict = diagnoseCall(
    snapshot([peer("Erudhir", late), peer("stalo", late)]),
  );
  assert.equal(verdict.kind, "local-playout");
});
