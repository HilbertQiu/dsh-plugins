# cost-meter — session spend

A `¥` pill under the composer shows **what the current session has cost so far**; click it for the
three-tariff breakdown. Each assistant reply also carries its own per-turn price inside the action
row.

## Tariffs

Per 1M tokens, from the official pricing page for `deepseek-flash` (DeepSeek-V4.1-Flash-1017):

| | cache hit | uncached input | output |
|---|---|---|---|
| peak | 0.04 | 2 | 8 |
| off-peak | 0.02 | 1 | 4 |

- Peak = Beijing time, weekdays 09:00–12:00 and 14:00–18:00
- **Public holidays** are billed off-peak all day; **make-up workdays** (调休补班) on a weekend are
  billed as weekdays. The 2026 State Council calendar is built in: 33 days off, 6 make-up days.
- Cache writes are not billed (0 by the official tariff).

## How "actual" is computed

Two paths, the accurate one first.

**1. Revisiting an old session — the local ledger (exact)**

The `cost-report` service has already billed every session per message at the window that message
actually happened in. When the panel opens it reads `http://127.0.0.1:8788/api/sessions.json` and
matches the session by its exact (cache read + output) token pair, then quotes the recorded totals
and parts.

The match is exact on purpose: if the tokens do not line up (session still growing, report not
refreshed) it refuses the row and falls back to the estimate below. Request failure, service down
and CSP blocks all degrade silently.

**2. New session / no match — local segmentation**

The runtime's `tokenUsage` is cumulative and carries no per-message time. On every render the plugin
records the **delta** of the counters together with the instant it was seen:

- every batch of tokens is billed at the peak/off-peak rate of **that instant**
- the total is the sum of the priced deltas, not "volume × current rate"

For a session that started from zero this path is exact. For an already-running session without the
ledger, history can only be priced at the tariff in force when the panel opened — the panel footer
says which path produced the number.

Requires the local `cost-report` service (LaunchAgent, port 8788). Without it the panel just
degrades to the estimate.

The "peak" / "off-peak" tabs apply one rate to the whole session; they are comparison figures and do
not feed the accumulated total.

## Per-turn price on every reply

The action row under each assistant reply gains one more item, **between the branch icon and the
usage pill**:

```
copy  like  dislike  branch   this turn ¥0.0234   usage 6.3M tok   18:43
```

Hovering it shows that turn's input / cache read / output counts and whether it was billed at peak or
off-peak.

- **Slot**: registered on `conversation.chat.assistant-actions`. The host passes entries as
  `extraActions` of the shipped icon row, so the chip appears and fades with that row. In the DOM it
  lands after the copy button; the visual position comes from two flex `order` rules — icons stay
  0, the chip takes 1, the shipped usage+clock wrapper takes 2 — both scoped with
  `:has(> .dsh-cm-turn)` so no other row is affected.
- **Data**: the runtime already folds each turn's `tokenUsage` (uncached input, cache read, cache
  write, output) onto the turn's `turn-tail` entry. The slot only hands over a `messageId`, so the
  plugin resolves it back to its turn through the `useChat` snapshot — the same path the shipped
  `forkAt` uses to find a message id. No request to 8788 and no wait for a report.
- **Pricing**: the whole turn is billed at the tariff in force at `turn-tail.time` (the instant the
  turn settled). A turn that straddles 12:00 or 18:00 bills the requests before the boundary at the
  end-of-turn tariff; the error is confined to those few requests.
- **Model**: the last model in that turn's `routes`, falling back to the session's current selection.
- **Degradation**: a missing `turn-tail`, zero usage, or a host build whose fields no longer line up
  renders **nothing** instead of throwing. The component body is wrapped in try/catch — an exception
  thrown from a slot takes the whole conversation view down.

## Verifying a change

A broken client bundle stops the app from booting, so the four-layer suite must be green:

```bash
node selftest.cjs
```

It covers vm compile → top-level execution → `factory()` → component render, plus cross-tariff
segmentation (¥3.00), all-peak (¥4.00), all-off-peak (¥2.00), National Day billed off-peak (¥1.00)
and a make-up workday billed at peak (¥2.00).

The action-row chip adds 9 more: peak ¥2.80, off-peak ¥1.40, holiday ¥1.40, cache-read only ¥0.40,
another message id never borrows a neighbour's cost, a missing turn renders nothing, empty usage,
all-zero usage, and a throwing `data.get` returning null instead of raising. 33 checks in total.

## Applying it

The profile links this directory
(`~/.dsh/profiles/desktop/node_modules/@local/cost-meter` → here), so editing the files is the new
version. The host however caches the bundle it read at startup:

- fully quit and reopen the app after a change — that always works
- "reload UI" only reboots the web side; the host may still hold the old bundle in memory
