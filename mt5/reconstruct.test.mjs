import test from "node:test";
import assert from "node:assert/strict";
import { reconstructMt5Deals } from "./reconstruct.mjs";

const base = { connection_id: "c1", position_id: "900", symbol: "XAUUSD", occurred_at: "2026-12-07T10:00:00Z" };
const d = (ticket, type, entry, volume, price, extra = {}) => ({
  ...base, deal_ticket: String(ticket), deal_type: String(type), entry_type: String(entry),
  volume: String(volume), price: String(price), profit: "0", commission: "0", swap: "0", fee: "0",
  occurred_at_msc: ticket * 1000, ...extra
});

test("single entry and full close", () => {
  const r = reconstructMt5Deals([
    d(1, 0, 0, 1, 2000),
    d(2, 1, 1, 1, 2010, { profit: "10" })
  ]);
  assert.equal(r.trades.length, 1);
  assert.equal(r.trades[0].side, "buy");
  assert.equal(r.trades[0].entry_price, 2000);
  assert.equal(r.trades[0].exit_price, 2010);
  assert.equal(r.trades[0].status, "closed");
  assert.equal(r.trades[0].gross_pnl, 10);
});

test("multiple entry fills use volume weighted average", () => {
  const r = reconstructMt5Deals([d(1, 0, 0, 1, 2000), d(2, 0, 0, 2, 2010)]);
  assert.equal(r.trades[0].entry_price, 2006.6666666666667);
  assert.equal(r.trades[0].quantity, 3);
  assert.equal(r.trades[0].status, "open");
});

test("partial exit remains open then full exit closes", () => {
  const r = reconstructMt5Deals([
    d(1, 0, 0, 1, 2000),
    d(2, 1, 1, 0.4, 2010, { profit: "4" }),
    d(3, 1, 1, 0.6, 2020, { profit: "12" })
  ]);
  assert.equal(r.trades[0].status, "closed");
  assert.equal(r.trades[0].closed_volume, 1);
  assert.equal(r.trades[0].exit_price, 2016);
  assert.equal(r.trades[0].gross_pnl, 16);
});

test("INOUT reversal closes old lifecycle and opens opposite residual", () => {
  const r = reconstructMt5Deals([
    d(1, 0, 0, 1, 2000),
    d(2, 1, 2, 1.5, 1990, { profit: "10", commission: "-1" })
  ]);
  assert.equal(r.trades.length, 2);
  assert.equal(r.trades[0].status, "closed");
  assert.equal(r.trades[0].side, "buy");
  assert.equal(r.trades[1].side, "sell");
  assert.equal(r.trades[1].quantity, 0.5);
  assert.equal(r.trades[0].gross_pnl, 10);
  assert.equal(r.trades[1].gross_pnl, 0);
  assert.equal(r.trades[1].commission, 0);
});

test("history beginning with an exit is flagged incomplete", () => {
  const r = reconstructMt5Deals([d(2, 1, 1, 1, 2010, { profit: "10" })]);
  assert.equal(r.trades[0].status, "incomplete");
  assert.equal(r.trades[0].review_status, "needs_review");
});

test("non-execution balance records are ignored by reconstruction", () => {
  const r = reconstructMt5Deals([d(1, 2, 0, 0, 0)]);
  assert.equal(r.trades.length, 0);
  assert.equal(r.ignored.length, 1);
});
