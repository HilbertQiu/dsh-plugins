/**
 * Pure aggregation of `tool/call` and `tool/result` events into per-tool stats.
 *
 * A call counts when its `tool/call` is in the window; a result adds its
 * duration and error flag. A call whose result never appears stays counted but
 * uncompleted, which is what a crashed or cancelled session looks like.
 */

/** @typedef {{ callId: string, name: string, time: number }} OpenCall */

const blank = () => ({ calls: 0, completed: 0, errors: 0, totalMs: 0, maxMs: 0, durations: [] })

/** Nearest-rank percentile over an ascending copy; 0 for an empty set. */
function percentile(values, fraction) {
  if (values.length === 0) return 0
  const sorted = [...values].sort((left, right) => left - right)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))
  return sorted[index]
}

/**
 * Fold events into per-tool statistics.
 * @param events - session events, any order; non-tool events are ignored.
 * @param options - `since` epoch-ms lower bound, inclusive.
 */
export function aggregateToolEvents(events, options = {}) {
  const since = Number.isFinite(options.since) ? options.since : 0
  const open = new Map()
  const tools = new Map()

  for (const event of events) {
    if (!event || typeof event.time !== 'number' || event.time < since) continue

    if (event.type === 'tool/call') {
      const data = event.data ?? {}
      if (!data.callId || !data.name) continue
      open.set(String(data.callId), { name: String(data.name), time: event.time })
      const stat = tools.get(String(data.name)) ?? blank()
      stat.calls += 1
      tools.set(String(data.name), stat)
      continue
    }

    if (event.type !== 'tool/result') continue
    const data = event.data ?? {}
    const message = data.message ?? {}
    const callId = message.toolCallId
    if (!callId) continue
    const started = open.get(String(callId))
    if (!started) continue
    open.delete(String(callId))

    const stat = tools.get(started.name) ?? blank()
    stat.completed += 1
    const failed = Boolean(data.error) || Boolean(message.isError)
    if (failed) stat.errors += 1
    const duration = Math.max(0, event.time - started.time)
    stat.totalMs += duration
    stat.maxMs = Math.max(stat.maxMs, duration)
    stat.durations.push(duration)
    tools.set(started.name, stat)
  }

  const rows = [...tools.entries()].map(([name, stat]) => ({
    name,
    calls: stat.calls,
    completed: stat.completed,
    errors: stat.errors,
    errorRate: stat.completed === 0 ? 0 : stat.errors / stat.completed,
    totalMs: stat.totalMs,
    avgMs: stat.completed === 0 ? 0 : stat.totalMs / stat.completed,
    p95Ms: percentile(stat.durations, 0.95),
    maxMs: stat.maxMs,
  }))

  rows.sort((left, right) => right.calls - left.calls || left.name.localeCompare(right.name))

  const totals = rows.reduce((sum, row) => ({
    calls: sum.calls + row.calls,
    completed: sum.completed + row.completed,
    errors: sum.errors + row.errors,
  }), { calls: 0, completed: 0, errors: 0 })

  return { totals, tools: rows }
}
