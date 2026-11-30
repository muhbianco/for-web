import assert from "node:assert/strict";
import test from "node:test";

import {
  CHAIN_HEAL_INTERVAL_MS,
  CHAIN_MAX_HEALS,
  RecentPeak,
  VoiceChainHealth,
} from "./voiceChainHealth.ts";

const dbToRms = (db: number) => 10 ** (db / 20);

/**
 * Feeds `ms` of chain activity starting at `from`: a gate report every 21 ms,
 * a pre-suppressor poll every 200 ms.
 */
function feed(
  health: VoiceChainHealth,
  from: number,
  ms: number,
  s: {
    inputDb: number;
    gateDb: number;
    prob?: number;
    open?: boolean;
    nonFinite?: number;
  },
) {
  let t = from;
  for (; t < from + ms; t += 21) {
    health.observeGate(t, {
      open: s.open ?? false,
      rms: dbToRms(s.gateDb),
      threshold: 0.018,
      prob: s.prob,
      nonFinite: s.nonFinite,
    });
    if (Math.floor(t / 200) !== Math.floor((t - 21) / 200)) {
      health.observeInput(t, s.inputDb);
    }
  }
  return t;
}

test("30/11: loud voice at the mic, VAD sure, gate shut and 30 dB lost → rebuild", () => {
  const h = new VoiceChainHealth();
  const t = feed(h, 0, 3500, { inputDb: -25, gateDb: -55, prob: 1 });
  const v = h.check(t);
  assert.equal(v?.reason, "closed-on-speech");
  assert.equal(v?.heal, true);
  assert.match(v!.detail, /loss=30\.0dB/);
});

test("healthy chain: the gate opens on the same voice → nothing to do", () => {
  const h = new VoiceChainHealth();
  let t = feed(h, 0, 2000, { inputDb: -25, gateDb: -27, prob: 1 });
  t = feed(h, t, 1500, { inputDb: -25, gateDb: -27, prob: 1, open: true });
  assert.equal(h.check(t), undefined);
});

test("one opening in the window is enough to call it healthy", () => {
  const h = new VoiceChainHealth();
  let t = feed(h, 0, 2900, { inputDb: -25, gateDb: -55, prob: 1 });
  t = feed(h, t, 21, { inputDb: -25, gateDb: -27, prob: 1, open: true });
  assert.equal(h.check(t), undefined);
});

test("TV or a far voice in the room (quiet at the mic) never triggers", () => {
  const h = new VoiceChainHealth();
  const t = feed(h, 0, 5000, { inputDb: -50, gateDb: -60, prob: 0.9 });
  assert.equal(h.check(t), undefined);
});

test("muted (zeros everywhere) never triggers", () => {
  const h = new VoiceChainHealth();
  const t = feed(h, 0, 5000, { inputDb: -120, gateDb: -120, prob: 0 });
  assert.equal(h.check(t), undefined);
});

test("loud non-speech the VAD rejects (bark, door) never triggers", () => {
  const h = new VoiceChainHealth();
  const t = feed(h, 0, 5000, { inputDb: -20, gateDb: -60, prob: 0.05 });
  assert.equal(h.check(t), undefined);
});

test("a closed gate that still gets the voice at full level is not this failure", () => {
  const h = new VoiceChainHealth();
  const t = feed(h, 0, 5000, { inputDb: -25, gateDb: -30, prob: 1 });
  assert.equal(h.check(t), undefined);
});

test("not enough history yet (first seconds of a chain) → wait", () => {
  const h = new VoiceChainHealth();
  const t = feed(h, 0, 2000, { inputDb: -25, gateDb: -55, prob: 1 });
  assert.equal(h.check(t), undefined);
});

test("rebuilds are spaced and capped; the cap is reported once", () => {
  const h = new VoiceChainHealth();
  let t = 0;
  for (let i = 0; i < CHAIN_MAX_HEALS; i++) {
    t = feed(h, t, 3500, { inputDb: -25, gateDb: -55, prob: 1 });
    const v = h.check(t);
    assert.equal(v?.heal, true, `heal ${i + 1}`);
    h.healed(t);
    if (i === CHAIN_MAX_HEALS - 1) break;
    // Still stuck right after: too soon to rebuild again.
    t = feed(h, t, 3500, { inputDb: -25, gateDb: -55, prob: 1 });
    assert.equal(h.check(t), undefined, `spaced after heal ${i + 1}`);
    t += CHAIN_HEAL_INTERVAL_MS;
  }
  // Budget spent: the next stuck window is reported once, without a rebuild.
  t = feed(h, t, 3500, { inputDb: -25, gateDb: -55, prob: 1 });
  const last = h.check(t);
  assert.equal(last?.heal, false);
  assert.equal(last?.reason, "closed-on-speech");
  t = feed(h, t, 3500, { inputDb: -25, gateDb: -55, prob: 1 });
  assert.equal(h.check(t), undefined);
  assert.equal(h.heals(), CHAIN_MAX_HEALS);
});

test("a gate that keeps receiving NaN (poisoned suppressor) is rebuilt", () => {
  const h = new VoiceChainHealth();
  const t = feed(h, 0, 500, {
    inputDb: -25,
    gateDb: -120,
    prob: 0,
    nonFinite: 128,
  });
  const v = h.check(t);
  assert.equal(v?.reason, "non-finite");
  assert.equal(v?.heal, true);
});

test("a single stray NaN is only silenced, not a rebuild", () => {
  const h = new VoiceChainHealth();
  let t = feed(h, 0, 21, { inputDb: -60, gateDb: -60, nonFinite: 1 });
  t = feed(h, t, 3000, { inputDb: -60, gateDb: -60 });
  assert.equal(h.check(t), undefined);
});

test("a non-finite threshold is stuck by definition", () => {
  const h = new VoiceChainHealth();
  h.observeGate(0, { open: false, rms: 0.1, threshold: Number.NaN, prob: 1 });
  assert.equal(h.check(0)?.reason, "threshold");
});

test("RecentPeak keeps the loudest value of the window", () => {
  const p = new RecentPeak(2000);
  p.push(0, -40);
  p.push(500, -20);
  assert.equal(p.peak(1000), -20);
  p.push(2600, -35);
  assert.equal(p.peak(2600), -35, "-20 left the window");
  p.push(2700, Number.NaN);
  assert.equal(p.peak(2700), -35);
});
