/**
 * PIPBOOK MT5 deal -> position-lifecycle reconstruction.
 * Pure, deterministic and read-only. No database writes.
 *
 * MT5 enums: DEAL_TYPE_BUY=0, SELL=1;
 * DEAL_ENTRY_IN=0, OUT=1, INOUT=2, OUT_BY=3.
 */
const DEAL_BUY = "0";
const DEAL_SELL = "1";
const ENTRY_IN = "0";
const ENTRY_OUT = "1";
const ENTRY_INOUT = "2";
const ENTRY_OUT_BY = "3";

function n(value, fallback = 0) {
  if (value === null || value === undefined || value === "") return fallback;
  const valueN = Number(value);
  return Number.isFinite(valueN) ? valueN : fallback;
}
function text(value) { return value == null ? "" : String(value); }
function sideOf(type) {
  const t = text(type).toUpperCase();
  if (t === DEAL_BUY || t === "BUY") return "buy";
  if (t === DEAL_SELL || t === "SELL") return "sell";
  return null;
}
function entryOf(type) {
  const t = text(type).toUpperCase();
  if (t === ENTRY_IN || t === "IN") return "in";
  if (t === ENTRY_OUT || t === "OUT") return "out";
  if (t === ENTRY_INOUT || t === "INOUT") return "inout";
  if (t === ENTRY_OUT_BY || t === "OUT_BY" || t === "OUT BY") return "out_by";
  return null;
}
function weightedPrice(fills) {
  const volume = fills.reduce((s, f) => s + f.volume, 0);
  return volume > 0 ? fills.reduce((s, f) => s + f.volume * f.price, 0) / volume : null;
}
function makeCycle(deal, cycleNo, side, volume, connectionId) {
  const stamp = text(deal.occurred_at);
  return {
    lifecycle_key: connectionId + ":" + text(deal.position_id) + ":" + cycleNo,
    connection_id: connectionId,
    position_id: text(deal.position_id),
    lifecycle_no: cycleNo,
    symbol: text(deal.symbol),
    side,
    status: "open",
    review_status: "complete",
    quantity: volume,
    open_volume: volume,
    entry_fills: [{ ticket: text(deal.deal_ticket), volume, price: n(deal.price), occurred_at: stamp }],
    exit_fills: [],
    gross_pnl: 0,
    commission: n(deal.commission),
    swap: n(deal.swap),
    fees: n(deal.fee),
    source_deal_tickets: [text(deal.deal_ticket)],
    executed_at: stamp || null,
    closed_at: null,
    issues: []
  };
}
function addIssue(cycle, issue) {
  if (!cycle.issues.includes(issue)) cycle.issues.push(issue);
  cycle.review_status = "needs_review";
}
function addCosts(cycle, deal, fraction = 1) {
  cycle.gross_pnl += n(deal.profit) * fraction;
  cycle.commission += n(deal.commission) * fraction;
  cycle.swap += n(deal.swap) * fraction;
  cycle.fees += n(deal.fee) * fraction;
}
function closeVolume(cycle, deal, volume, fraction = 1) {
  cycle.exit_fills.push({
    ticket: text(deal.deal_ticket),
    volume,
    price: n(deal.price),
    occurred_at: text(deal.occurred_at)
  });
  addCosts(cycle, deal, fraction);
  cycle.source_deal_tickets.push(text(deal.deal_ticket));
  cycle.open_volume = Math.max(0, cycle.open_volume - volume);
  if (cycle.open_volume <= 1e-8) {
    cycle.open_volume = 0;
    cycle.status = "closed";
    cycle.closed_at = text(deal.occurred_at) || null;
  }
}
function finish(cycle) {
  const entryVolume = cycle.entry_fills.reduce((s, f) => s + f.volume, 0);
  const exitVolume = cycle.exit_fills.reduce((s, f) => s + f.volume, 0);
  return {
    ...cycle,
    entry_price: weightedPrice(cycle.entry_fills),
    exit_price: weightedPrice(cycle.exit_fills),
    quantity: entryVolume,
    closed_volume: exitVolume,
    net_pnl: cycle.gross_pnl + cycle.commission + cycle.swap + cycle.fees,
    source_deal_tickets: [...new Set(cycle.source_deal_tickets)],
    issues: [...cycle.issues]
  };
}

/**
 * @param {Array<object>} deals Raw mt5_deals rows or EA payload deal objects.
 * @param {{connectionId?: string, volumeTolerance?: number}} options
 * @returns {{trades: Array<object>, ignored: Array<object>}}
 */
export function reconstructMt5Deals(deals, options = {}) {
  const connectionId = text(options.connectionId || deals?.[0]?.connection_id || "connection");
  const tolerance = Math.max(1e-10, n(options.volumeTolerance, 1e-8));
  const sorted = [...(deals || [])].sort((a, b) => {
    const ta = n(a.occurred_at_msc, Date.parse(a.occurred_at || 0) || 0);
    const tb = n(b.occurred_at_msc, Date.parse(b.occurred_at || 0) || 0);
    return ta - tb || (BigInt(text(a.deal_ticket || "0")) < BigInt(text(b.deal_ticket || "0")) ? -1 :
      BigInt(text(a.deal_ticket || "0")) > BigInt(text(b.deal_ticket || "0")) ? 1 : 0);
  });
  const states = new Map();
  const cycles = [];
  const ignored = [];

  for (const deal of sorted) {
    const positionId = text(deal.position_id);
    const type = sideOf(deal.deal_type);
    const entry = entryOf(deal.entry_type);
    const volume = n(deal.volume);
    const price = n(deal.price);
    if (!positionId || !type || !entry || volume <= 0 || price <= 0) {
      ignored.push({ deal_ticket: text(deal.deal_ticket), reason: "non_execution_or_invalid_deal" });
      continue;
    }

    let state = states.get(positionId);
    if (entry === "in") {
      if (!state || !state.current || state.current.status === "closed") {
        const cycleNo = state ? state.nextCycle : 1;
        const cycle = makeCycle(deal, cycleNo, type, volume, connectionId);
        cycles.push(cycle);
        states.set(positionId, { current: cycle, nextCycle: cycleNo + 1 });
      } else {
        const current = state.current;
        if (current.side !== type) {
          addIssue(current, "entry_direction_conflicts_with_open_position");
          continue;
        }
        current.entry_fills.push({ ticket: text(deal.deal_ticket), volume, price, occurred_at: text(deal.occurred_at) });
        current.quantity += volume;
        current.open_volume += volume;
        addCosts(current, deal);
        current.source_deal_tickets.push(text(deal.deal_ticket));
      }
      continue;
    }

    if (!state || !state.current || state.current.status === "closed") {
      const cycleNo = state ? state.nextCycle : 1;
      const orphan = makeCycle(deal, cycleNo, type === "buy" ? "sell" : "buy", 0, connectionId);
      orphan.quantity = 0;
      orphan.open_volume = 0;
      orphan.entry_fills = [];
      orphan.status = "incomplete";
      orphan.executed_at = null;
      addIssue(orphan, "history_begins_with_exit_or_missing_entry");
      orphan.source_deal_tickets = [text(deal.deal_ticket)];
      orphan.exit_fills.push({ ticket: text(deal.deal_ticket), volume, price, occurred_at: text(deal.occurred_at) });
      addCosts(orphan, deal);
      cycles.push(orphan);
      states.set(positionId, { current: null, nextCycle: cycleNo + 1 });
      continue;
    }

    let current = state.current;
    if (current.side === type) {
      addIssue(current, "exit_direction_matches_open_position");
      continue;
    }
    const closed = Math.min(volume, current.open_volume);
    if (closed <= tolerance) {
      addIssue(current, "exit_volume_cannot_be_reconciled");
      continue;
    }
    const fraction = closed / volume;
    closeVolume(current, deal, closed, fraction);
    if (volume - closed > tolerance) {
      if (entry === "inout") {
        const residual = volume - closed;
        const next = makeCycle(deal, state.nextCycle, type, residual, connectionId);
        // Split reversal deal costs by the fraction already allocated to the close.
        next.commission = n(deal.commission) * (1 - fraction);
        next.swap = n(deal.swap) * (1 - fraction);
        next.fees = n(deal.fee) * (1 - fraction);
        next.gross_pnl = n(deal.profit) * (1 - fraction);
        next.source_deal_tickets = [text(deal.deal_ticket)];
        cycles.push(next);
        states.set(positionId, { current: next, nextCycle: state.nextCycle + 1 });
      } else {
        addIssue(current, "exit_volume_exceeds_open_volume");
      }
    } else if (entry === "inout") {
      addIssue(current, "inout_did_not_leave_reversal_volume");
    }
    if (entry === "out_by" && !deal.position_by_id && !deal.raw_payload?.position_by_id) {
      addIssue(current, "close_by_counterpart_not_supplied_for_review");
    }
    if (current.status === "closed" && entry !== "inout") {
      states.set(positionId, { current: null, nextCycle: state.nextCycle });
    }
  }

  return { trades: cycles.map(finish), ignored };
}
