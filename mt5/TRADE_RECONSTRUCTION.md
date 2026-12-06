# PIPBOOK MT5 Trade Reconstruction

## Purpose

Convert the immutable MT5 execution-deal ledger in `public.mt5_deals` into normal PIPBOOK journal trades. Do not write reconstructed rows until a demo-account import has been inspected and the mapping has been validated.

This document defines the first safe implementation contract. It does not change the database or existing journal records.

## Core rule: deal != trade

MT5 can emit multiple deals for one position: multiple entry fills, partial exits, and a final close. PIPBOOK should normally show one journal trade for one position lifecycle, not one row per deal.

Keep every raw deal. Never discard, rewrite, or merge source executions.

## Eligible execution records

Process deals in chronological order using `occurred_at_msc` when present, then `deal_ticket` as a stable tie-breaker. Scope every operation to one `connection_id` and its linked PIPBOOK `account_id`.

- Entry direction: MT5 `BUY` or `SELL` execution deals.
- Entry/exit semantics: `IN`, `OUT`, `INOUT`, and `OUT_BY`.
- Ignore non-trading balance/credit/commission-only records for position volume reconstruction. Preserve them in the raw deal ledger; handle account-level cash movements separately if needed.
- Never group by symbol alone. Use connection + MT5 `position_id`; order tickets are not position identifiers.

## Position lifecycle algorithm

Maintain an in-memory position state for each `position_id`:

- current signed open volume (buy positive, sell negative)
- entry fills and their prices
- exit fills and their prices
- realized profit, commission, swap, and fee totals
- first entry timestamp and latest exit timestamp
- source deal tickets
- lifecycle/cycle number

For an `IN` deal, add volume in the deal direction. For an `OUT` deal, reduce the existing position. Allocate the closing volume against the open position and accumulate its realized P&L and costs. A partially closed position remains open and must not be marked closed.

For an `INOUT` reversal, close the existing signed volume first, finalize that trade cycle, then open a new cycle for the residual volume in the opposite direction. Do not treat the whole reversal deal as a simple close or a simple entry.

For `OUT_BY`, treat the deal as a close against the position it references; retain the raw ticket and flag the pair for review if the counterpart cannot be resolved.

A position is closed only when its remaining signed volume is zero within a volume tolerance derived from the broker's symbol volume step. If a history import starts mid-position, mark the reconstruction as incomplete and do not invent the missing entry.

## PIPBOOK field mapping

For a complete lifecycle:

| PIPBOOK field | Mapping |
| --- | --- |
| `account_id` | `mt5_connections.account_id` |
| `instrument_symbol` | MT5 symbol |
| `side` | `buy` for long, `sell` for short |
| `entry_price` | Volume-weighted average of entry fills |
| `exit_price` | Volume-weighted average of matched closing volume |
| `quantity` | Original opened volume for the lifecycle |
| `gross_pnl` | Sum of realized MT5 deal profit assigned to the lifecycle |
| `commission` | Sum of assigned deal commissions |
| `swap` | Sum of assigned deal swap |
| `fees` | Sum of assigned deal fees |
| `net_pnl` | Gross P&L + commission + swap + fees |
| `executed_at` | First entry timestamp |
| `trade_date`, `trade_time` | Derived from first entry timestamp in the user's selected journal timezone |
| `status` | `closed` only when all opened volume is closed; otherwise `open` |
| `source` | `mt5` |
| `notes` | JSON metadata with connection, position, lifecycle, and source deal tickets |

MT5 commission, swap, and fee values are usually signed amounts. Sum the stored values as-is; do not subtract them a second time. Confirm the broker's accounting convention against a demo statement before enabling write-through.

Do not infer stop loss, take profit, risk amount, risk percentage, R-multiple, setup, emotion, rule-following, or screenshots from deal history. Leave those fields null/default for the user to complete.

## Idempotency and corrections

- A source deal must map to no more than one reconstructed lifecycle.
- Use a durable link keyed by `connection_id + deal_ticket`, with a reference to the resulting PIPBOOK trade and lifecycle.
- A lifecycle key must support multiple cycles for a position ID because netting reversals can close and reopen exposure under the same position identifier.
- Re-running the same history must not create duplicate PIPBOOK trades.
- If a newly imported deal changes a previously open lifecycle, update only the MT5-generated trade fields.
- Never overwrite user-authored journal fields such as playbook, notes, emotion, mistakes, lesson, screenshots, SL/TP, or risk data.
- If a user edits a field that was originally populated by MT5, preserve the manual override. Track field provenance before implementing automatic refreshes.

## Import states and review

Use explicit states such as `pending`, `complete`, `incomplete_history`, and `needs_review`. A lifecycle needs review when:

- the first observed deal is an exit;
- the position direction/volume cannot be reconciled;
- a reversal cannot be split confidently;
- an `OUT_BY` counterpart is missing;
- broker time conversion is uncertain;
- costs or realized P&L do not reconcile to the MT5 account history.

The first release should show a preview: source deals, reconstructed lifecycle, volume, weighted prices, and P&L breakdown. Only after the user confirms the demo import should we enable writing reconstructed trades.

## Rollout sequence

1. Build a pure reconstruction function and fixture tests for single fill, multiple entry fills, partial close, full close, reversal, and incomplete history.
2. Compare the output against a real MT5 demo account history and statement.
3. Add durable deal-to-trade linkage and safe upsert behavior.
4. Add a preview/review screen in PIPBOOK.
5. Enable automatic updates for MT5-generated fields only.
6. Build balance/equity snapshots and prop-firm rule calculations as a separate stage.
