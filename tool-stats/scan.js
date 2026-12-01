/**
 * Read stored sessions through the persistence service and collect their
 * tool-call events. Opening is sequential and every handle is closed, so a
 * scan never holds more than one session log at a time.
 */
export async function collectToolEvents(ctx, options = {}) {
  const persistence = ctx.get('sessionPersistence')
  if (!persistence) {
    throw new Error('sessionPersistence is not available in this composition')
  }

  const since = Number.isFinite(options.since) ? options.since : 0
  const maxSessions = Number.isFinite(options.maxSessions) ? options.maxSessions : 200

  const snapshots = await persistence.list()
  const eligible = snapshots
    .filter((snapshot) => (snapshot?.header?.createdAt ?? 0) >= since)
    .sort((left, right) => (right?.header?.createdAt ?? 0) - (left?.header?.createdAt ?? 0))
    .slice(0, maxSessions)

  const events = []
  const skipped = []
  let scanned = 0

  for (const snapshot of eligible) {
    let handle
    try {
      handle = await persistence.open(snapshot.header.id, 'read')
      const result = await handle.read()
      scanned += 1
      for (const event of result?.events ?? []) {
        if (event?.type === 'tool/call' || event?.type === 'tool/result') events.push(event)
      }
    } catch (error) {
      skipped.push({ id: snapshot?.header?.id ?? null, reason: String(error?.message ?? error) })
    } finally {
      try {
        await handle?.close?.()
      } catch {
        // A handle that failed to open has nothing to close.
      }
    }
  }

  return { events, scanned, skipped, considered: eligible.length, total: snapshots.length }
}
