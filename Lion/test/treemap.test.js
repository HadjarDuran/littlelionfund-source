// The holdings heatmap's squarified treemap layout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './helpers/browser.js';

const A = loadApp();
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

test('areas are proportional, boxes fill the space exactly and never overlap', () => {
  const items = [6, 6, 4, 3, 2, 2, 1].map((v, i) => ({ v, id: i }));
  const W = 600, H = 400;
  const out = A.squarify(items, 0, 0, W, H);
  assert.equal(out.length, items.length);
  const total = items.reduce((s, x) => s + x.v, 0);
  for (const r of out) assert.ok(near(r.w * r.h, r.item.v / total * W * H, 1e-6), `area of ${r.item.id}`);
  assert.ok(near(out.reduce((s, r) => s + r.w * r.h, 0), W * H, 1e-6));
  for (const r of out) assert.ok(r.x >= -1e-9 && r.y >= -1e-9 && r.x + r.w <= W + 1e-9 && r.y + r.h <= H + 1e-9);
  for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
    const a = out[i], b = out[j];
    const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    assert.ok(ox <= 1e-6 || oy <= 1e-6, `boxes ${a.item.id} and ${b.item.id} overlap`);
  }
});

test('the classic example: boxes stay close to square', () => {
  // Bruls et al.'s example (6,6,4,3,2,2,1 in 6×4): no box worse than 3:1
  const out = A.squarify([6, 6, 4, 3, 2, 2, 1].map(v => ({ v })), 0, 0, 6, 4);
  for (const r of out) assert.ok(Math.max(r.w / r.h, r.h / r.w) <= 3.0001, `${r.w}×${r.h}`);
  // The two largest share the first column of a 6×4 box: 3 wide, 2 tall each
  assert.ok(near(out[0].w, 3) && near(out[0].h, 2) && near(out[1].y, 2));
});

test('largest first; zero, negative and empty input are ignored', () => {
  const out = A.squarify([{ v: 1, t: 'S' }, { v: 0, t: 'Z' }, { v: 5, t: 'L' }, { v: -2, t: 'N' }], 10, 20, 100, 50);
  assert.equal(JSON.stringify(out.map(r => r.item.t)), '["L","S"]');
  assert.equal(out[0].x, 10); assert.equal(out[0].y, 20);
  assert.equal(A.squarify([], 0, 0, 10, 10).length, 0);
  assert.equal(A.squarify([{ v: 1 }], 0, 0, 0, 10).length, 0);
  const one = A.squarify([{ v: 3 }], 0, 0, 80, 30)[0];
  assert.deepEqual([one.x, one.y, one.w, one.h], [0, 0, 80, 30]);
});

test('heatmap colours: grey at zero, deeper with size, capped at the scale', () => {
  assert.equal(A.hmColor(0, 3), 'rgb(60,66,80)');
  assert.equal(A.hmColor(3, 3), 'rgb(21,128,61)');
  assert.equal(A.hmColor(-9, 3), 'rgb(185,35,35)');
  assert.equal(A.hmColor(null, 3), 'rgb(52,57,68)');
  assert.notEqual(A.hmColor(1, 3), A.hmColor(2, 3));
});
