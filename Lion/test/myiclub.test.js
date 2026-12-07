// The myICLUB record in the browser: units, positions through splits and
// reinvested dividends, the rebuilt daily record and its live continuation,
// and the manager's "sync to myICLUB" plan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadApp } from './helpers/browser.js';

const ledger = (txns, extra = {}) => ({ generated: '2026-12-07', units: 3869.487092, positions: {}, securities: {}, txns: txns.map((x, i) => ({ id: i + 1, ...x })), ...extra });

// Arrays made inside the vm context have another Array prototype: compare as JSON.
const same = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b));

function app(state = {}) {
  const A = loadApp();
  Object.assign(A.S, state);
  A.invalidate();
  return A;
}

test('units: the myICLUB count wins unless the app saved a newer one', () => {
  const A = app({ units: 4111.03, ledger: ledger([]) });
  assert.equal(A.fundUnits(), 3869.487092);
  A.S.unitsAsOf = '2026-11-30'; // saved before the export: still stale
  assert.equal(A.fundUnits(), 3869.487092);
  A.S.unitsAsOf = '2026-12-10'; // a deposit recorded in the app after the export
  assert.equal(A.fundUnits(), 4111.03);
  A.S.ledger = null;
  assert.equal(A.fundUnits(), 4111.03);
});

test('positions: splits, reinvested dividends and a merger change the share count', () => {
  const A = app({ ledger: ledger([
    { d: '2020-01-02', t: 'NVDA', type: 'buy', sh: 10, px: 240, amt: 2400 },
    { d: '2021-07-20', t: 'NVDA', type: 'split', sh: 30, ratio: '4:1' },
    { d: '2021-09-01', t: 'NVDA', type: 'buy', drip: true, sh: 0.01, amt: 2 },
    { d: '2024-06-10', t: 'NVDA', type: 'split', sh: 360.1, ratio: '10:1' },
    { d: '2012-06-01', t: 'TSO', type: 'buy', sh: 21.8747, px: 25, amt: 547 },
    { d: '2017-08-01', t: 'TSO', type: 'merger', sh: -21.8747 },
    { d: '2017-08-01', t: 'ANDV', type: 'merger', sh: 21.8747 },
  ]) });
  const p = A.ledgerPositions();
  assert.ok(Math.abs(p.NVDA.open - 400.11) < 1e-9);
  assert.equal(p.NVDA.since, '2020-01-02'); // a split doesn't restart the position
  assert.equal(p.NVDA.buys, 1);             // nor does a reinvested dividend count as a buy
  assert.equal(p.TSO.open, 0);
  assert.ok(Math.abs(p.ANDV.open - 21.8747) < 1e-9);
  assert.equal(p.ANDV.since, '2017-08-01');
  // TSO was closed by the merger, so it isn't flagged as "bought, never sold"
  assert.equal(A.holdingChecks().filter(c => c.t === 'TSO').length, 0);
});

test('a position sold out and bought back starts again at the new buy', () => {
  const A = app({ ledger: ledger([
    { d: '2023-04-05', t: 'MCK', type: 'buy', sh: 3.3822, amt: 1200 },
    { d: '2026-02-06', t: 'MCK', type: 'sell', sh: 3.3822, amt: 2500 },
    { d: '2026-03-06', t: 'MCK', type: 'buy', sh: 3.4689, amt: 2600 },
  ]) });
  assert.equal(A.ledgerPositions().MCK.since, '2026-03-06');
});

test('split-adjusted trade text for chart markers', () => {
  const A = app({ ledger: ledger([
    { d: '2020-01-02', t: 'NVDA', type: 'buy', sh: 10, px: 240, amt: 2400 },
    { d: '2021-07-20', t: 'NVDA', type: 'split', sh: 30, ratio: '4:1' },
    { d: '2024-06-10', t: 'NVDA', type: 'split', sh: 360, ratio: '10:1' },
  ]) });
  assert.equal(A.splitFactorAfter('NVDA', '2020-01-02'), 40);
  assert.equal(A.splitFactorAfter('NVDA', '2022-01-01'), 10);
  assert.equal(A.splitFactorAfter('NVDA', '2025-01-01'), 1);
  const txt = A.tradeText({ t: 'NVDA', d: '2020-01-02', type: 'buy', sh: 10, px: 240 });
  assert.match(txt, /Bought 10 sh @ \$240\.00/);
  assert.match(txt, /= 400 sh @ \$6\.00 split-adjusted/);
});

test('rebuilt record lookup uses the latest trading day on or before a date', () => {
  const A = app({ fundDaily: { generated: '2026-12-07', rows: [['2026-11-26', 55.1, 213000, 9000, 3869.49], ['2026-11-28', 55.7, 215500, 9000, 3869.49], ['2026-12-04', 54.53, 211009, 10153.6, 3869.49]] } });
  assert.equal(A.rebuiltAt('2026-11-30'), 55.7); // Sunday month-end → Friday's close
  assert.equal(A.rebuiltAt('2026-11-26'), 55.1);
  assert.equal(A.rebuiltAt('2026-11-01'), null);  // before the record
  assert.equal(A.rebuiltAt('2026-12-31'), null);  // well after it
  assert.equal(A.fundAt('2026-12-07').nav, 211009);
});

test('after the record ends the line continues by the snapshots\' daily change', () => {
  const nav = (date, unitValue, totalEquity) => ({ date, unitValue, totalEquity });
  const A = app({ navDaily: [
    nav('2026-12-03', 51.0, 209664), nav('2026-12-04', 50.5, 207609),
    nav('2026-12-07', 51.505, 211741),              // +1.99%, same units
    nav('2026-12-08', 48.5, 211741 + 10000),        // a deposit with the units not updated: value ratio would lie
  ] });
  const out = A.chainNav({ d: '2026-12-04', v: 54.53 });
  same(out.map(p => p.d), ['2026-12-07', '2026-12-08']);
  assert.ok(Math.abs(out[0].v - 54.53 * 51.505 / 50.5) < 1e-3);
  // Units jumped by >2%, so the step uses total value instead: +4.72%
  assert.ok(Math.abs(out[1].v / out[0].v - (221741 / 211741)) < 1e-4);
  // Missing snapshot on the anchor day: starts from the one before it
  A.S.navDaily = A.S.navDaily.filter(r => r.date !== '2026-12-04');
  assert.equal(A.chainNav({ d: '2026-12-04', v: 54.53 })[0].d, '2026-12-07');
  same(A.chainNav({ d: '2026-12-20', v: 1 }), []);
});

test('sync plan: share updates, sold, new holding and units', () => {
  const A = app({
    units: 4111.03, loaded: { holdings: true, cash: true, weightings: true, unitvalue: true, units: true },
    hold: [{ t: 'AAPL', n: 'Apple', sh: 69.8807, ac: 18.74, s: 'Information Technology', d: '2012-05-29' },
      { t: 'NYT', n: 'New York Times', sh: 39.9473, ac: 50, s: 'Communication Services', d: '2026-06-01' }],
    ledger: ledger([
      { d: '2012-05-29', t: 'AAPL', type: 'buy', sh: 69.8807, amt: 1310 },
      { d: '2026-10-15', t: 'RKLB', type: 'buy', sh: 74.7453, amt: 4001 },
    ], { positions: { AAPL: 70.0789, RKLB: 74.7453 }, securities: { RKLB: { name: 'Rocket Lab USA Inc' } } }),
  });
  const plan = A.syncPlan();
  same(plan.changes.map(c => c.kind), ['shares', 'remove', 'add', 'units']);
  same(plan.next.map(h => [h.t, h.sh]), [['AAPL', 70.0789], ['RKLB', 74.7453]]);
  const r = plan.next[1];
  assert.equal(r.n, 'Rocket Lab');
  assert.equal(r.s, 'Industrials');
  assert.equal(r.d, '2026-10-15');
  assert.ok(Math.abs(r.ac - 4001 / 74.7453) < 1e-3);
  assert.equal(plan.next[0].ac, 18.74); // average cost and name kept
  assert.ok(plan.unitsOff);
  // Nothing to do once matched
  A.S.hold = plan.next; A.S.units = plan.units; A.invalidate();
  assert.equal(A.syncPlan().changes.length, 0);
});

test('shipped myICLUB files agree with each other', () => {
  const L = JSON.parse(readFileSync(new URL('../public/data/ledger.json', import.meta.url)));
  const F = JSON.parse(readFileSync(new URL('../public/data/fund.json', import.meta.url)));
  const A = app({ ledger: L, fundDaily: F });
  // Units: sum of member rows = ledger units = last row of the daily record
  const units = L.members.reduce((a, m) => a + m.units, 0);
  assert.ok(Math.abs(units - L.units) < 1e-5);
  assert.ok(Math.abs(F.rows.at(-1)[4] - L.units) < 1e-5);
  // Every open position in the ledger is what the browser's walk of the txns gives
  const p = A.ledgerPositions();
  for (const [t, sh] of Object.entries(L.positions)) assert.ok(Math.abs(p[t].open - sh) < 0.001, `${t}: ${p[t]?.open} vs ${sh}`);
  // Daily rows are in order, positive, and value = units × unit value
  for (let i = 1; i < F.rows.length; i++) assert.ok(F.rows[i][0] > F.rows[i - 1][0]);
  for (const r of F.rows) { assert.ok(r[1] > 0); assert.ok(Math.abs(r[1] * r[4] - r[2]) < Math.max(1, r[2] * 1e-4)); }
  assert.equal(F.rows[0][1], 10); // the fund started at $10 a unit
  // Static price files exist for every ticker marked static
  for (const [t, v] of Object.entries(L.priceSources)) if (v.static) assert.ok(readFileSync(new URL(`../public/data/prices/${t}.json`, import.meta.url)).length > 50, t);
});
