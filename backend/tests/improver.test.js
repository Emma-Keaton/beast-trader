import test from "node:test";
import assert from "node:assert/strict";
import { dice } from "../src/ml/lab/inventor.js";
import { improve, neighbours, surer } from "../src/ml/lab/improver.js";
import { againstBitcoin } from "../src/ml/lab/record.js";
import { BAR_MS, STRATEGIES, WARMUP, marketState, series, strategyOf, wants } from "../src/ml/lab/strategies.js";

const RULE = { when: [{ is: "rose", value: 3 }, { is: "busy", value: 2 }], stop: 2, target: 3, maxBars: 12, market: false };

test("every proposal changes one thing, and the original is left alone", () => {
  for (const [id, params] of [["ai_0123456789", RULE], ["dip", STRATEGIES.dip.variants[0]]]) {
    const before = structuredClone(params);
    const all = neighbours(id, params);
    assert.ok(all.length > 20);
    assert.deepEqual(params, before);
    for (const n of all) {
      const different = [...new Set([...Object.keys(n.params), ...Object.keys(params)])].filter((k) => JSON.stringify(n.params[k]) !== JSON.stringify(params[k]));
      assert.equal(different.length, 1, JSON.stringify(n));
      assert.match(n.change, /^[A-Z].*\.$/);
    }
  }
});

test("being sure needs a difference that holds week after week", () => {
  const rand = dice(3);
  const noise = Array.from({ length: 200 }, (_, d) => [d, (rand() - 0.5) * 0.02]);
  assert.ok(surer(noise.map(([d, x]) => [d, x + 0.01]), noise) > 0.99);
  const other = Array.from({ length: 200 }, (_, d) => [d, (rand() - 0.5) * 0.02]);
  const p = surer(noise, other);
  assert.ok(p > 0.02 && p < 0.98);
});

test("nothing is improved where prices are pure chance", () => {
  const coins = Array.from({ length: 4 }, (_, k) => {
    const rand = dice(50 + k);
    let c = 100;
    const bars = Array.from({ length: 3000 }, (_, i) => {
      const o = c;
      c *= 1 + (rand() + rand() + rand() - 1.5) * 0.02;
      return { t: Date.UTC(2024, 0, 1) + i * BAR_MS, o, h: Math.max(o, c) * 1.003, l: Math.min(o, c) * 0.997, c, v: 1000 + rand() * 500 };
    });
    return { c: series(bars), ctx: {} };
  });
  const at = (x) => Date.UTC(2024, 0, 1) + x * 3000 * BAR_MS;
  const r = improve(coins, { cutA: at(0.5), cutB: at(0.75) }, { ai_0123456789: { ...RULE, when: [{ is: "rose", value: 3 }] } });
  assert.ok(r.tried > 20);
  assert.deepEqual(r.better, {});
});

test("a change that really helps is found", () => {
  // Busy falls bounce, quiet falls go on. The rule buys both, so it should learn to wait for busy ones.
  const coins = Array.from({ length: 4 }, (_, k) => {
    const rand = dice(70 + k);
    let c = 100;
    let after = 0;
    let drift = 0;
    const bars = Array.from({ length: 4000 }, (_, i) => {
      const o = c;
      let v = 1000 + rand() * 200;
      let move = (rand() + rand() + rand() - 1.5) * 0.008;
      if (after > 0) { move += drift; after--; } else if (rand() > 0.96) {
        const busy = rand() > 0.5;
        move -= 0.06;
        v *= busy ? 5 : 1;
        [after, drift] = [6, busy ? 0.012 : -0.012];
      }
      c *= 1 + move;
      return { t: Date.UTC(2024, 0, 1) + i * BAR_MS, o, h: Math.max(o, c) * 1.002, l: Math.min(o, c) * 0.998, c, v };
    });
    return { c: series(bars), ctx: {} };
  });
  const at = (x) => Date.UTC(2024, 0, 1) + x * 4000 * BAR_MS;
  const rule = { ...RULE, when: [{ is: "fell", value: 3 }], maxBars: 6 };
  const found = improve(coins, { cutA: at(0.5), cutB: at(0.75) }, { ai_0123456789: rule }).better.ai_0123456789;
  assert.ok(found, "an improvement was found");
  assert.ok(["early", "middle", "last"].every((k) => found.record[k][1] > found.record[k][0]));
  assert.deepEqual(found.params.changes, [found.change]);
  assert.equal(found.params.when.length, 2);
});

test("extra signals and a kind of market narrow a strategy, never widen it", () => {
  const n = WARMUP + 400;
  const rand = dice(9);
  const make = (drift) => {
    let c = 100;
    return series(Array.from({ length: n }, (_, i) => {
      const o = c;
      c *= 1 + drift + (rand() - 0.5) * 0.03;
      return { t: i * BAR_MS, o, h: Math.max(o, c) * 1.004, l: Math.min(o, c) * 0.996, c, v: 1000 + rand() * 3000 };
    }));
  };
  const [coin, btc] = [make(0), make(0.002)];
  const rule = { ...RULE, when: [{ is: "rose", value: 1 }] };
  const buys = (p) => Array.from({ length: n - WARMUP }, (_, k) => k + WARMUP).filter((i) => wants("ai_0123456789", p, coin, i, btc, i));
  const all = buys(rule);
  assert.ok(all.length > 5);
  for (const state of ["rising", "flat", "falling"]) {
    const some = buys({ ...rule, state });
    assert.ok(some.every((i) => all.includes(i) && marketState(btc, i) === state));
  }
  const more = buys({ ...rule, and: [{ is: "busy", value: 2 }] });
  assert.ok(more.length < all.length && more.every((i) => all.includes(i)));
  assert.ok(strategyOf("dip"));
});

test("the Bitcoin comparison covers the same hours, and is left out when prices don't reach back", () => {
  const bars = Array.from({ length: 10 }, (_, i) => ({ t: i * BAR_MS, o: 100 + i * 10, c: 110 + i * 10 }));
  const r = againstBitcoin([{ from: 0, to: BAR_MS, ret: 0.05 }, { from: 2 * BAR_MS, to: 3 * BAR_MS, ret: -0.02 }], bars, 10 * BAR_MS);
  assert.ok(Math.abs(r.average - (0.1 + 130 / 120 - 1) / 2) < 1e-9);
  assert.ok(Math.abs(r.strategy - 0.003) < 1e-9);
  assert.ok(Math.abs(r.bitcoin - 1) < 1e-9);
  assert.equal(againstBitcoin([{ from: -1, to: 5, ret: 0 }], bars), null);
  assert.equal(againstBitcoin([], bars), null);
  assert.equal(againstBitcoin([{ from: 1, to: 2, ret: 0 }], null), null);
});
