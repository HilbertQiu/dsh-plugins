/**
 * `tool_stats`: per-tool call counts, failure rates, and durations folded from
 * stored session logs. Read-only; it never opens a session for writing.
 */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { aggregateToolEvents } from './aggregate.js'
import { collectToolEvents } from './scan.js'

export const inject = ['tools']

const DAY = 24 * 60 * 60 * 1000

const secs = (ms) => `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)}s`

function renderText(result) {
  if (result.totals.calls === 0) {
    return `No tool calls in the last ${result.windowDays} day(s) across ${result.sessionsScanned} scanned session(s).`
  }
  const lines = [
    `Tools, last ${result.windowDays} day(s) — ${result.sessionsScanned} session(s) scanned, ${result.totals.calls} calls, ${result.totals.errors} error(s).`,
    '',
    'tool | calls | errors | avg | p95 | max',
  ]
  for (const row of result.tools) {
    lines.push([
      row.name,
      String(row.calls),
      row.completed === 0 ? '-' : `${row.errors} (${Math.round(row.errorRate * 100)}%)`,
      row.completed === 0 ? '-' : secs(row.avgMs),
      row.completed === 0 ? '-' : secs(row.p95Ms),
      row.completed === 0 ? '-' : secs(row.maxMs),
    ].join(' | '))
  }
  if (result.skipped > 0) lines.push('', `${result.skipped} session(s) could not be read and were skipped.`)
  return lines.join('\n')
}


/** Self-contained HTML report; no external assets, opens offline. */
function renderHtml(result) {
  const rows = result.tools.map((row) => `
      <tr>
        <td class="name">${escapeHtml(row.name)}</td>
        <td>${row.calls}</td>
        <td>${row.completed === 0 ? '—' : `${row.errors} (${Math.round(row.errorRate * 100)}%)`}</td>
        <td>${row.completed === 0 ? '—' : secs(row.avgMs)}</td>
        <td>${row.completed === 0 ? '—' : secs(row.p95Ms)}</td>
        <td>${row.completed === 0 ? '—' : secs(row.maxMs)}</td>
      </tr>`).join('')
  return `<!doctype html>
<meta charset="utf-8">
<title>工具用量 · 最近 ${result.windowDays} 天</title>
<style>
  :root { color-scheme: light dark }
  body { font: 14px/1.5 -apple-system, "PingFang SC", system-ui, sans-serif; margin: 32px; color: #1a1a1a; background: #fff }
  @media (prefers-color-scheme: dark) { body { color: #e8e8e8; background: #1b1b1b } th { border-color: #333 !important } td { border-color: #2a2a2a !important } }
  h1 { font-size: 18px; margin: 0 0 4px }
  .meta { color: #888; font-size: 12px; margin-bottom: 20px }
  table { border-collapse: collapse; width: 100%; max-width: 760px }
  th, td { text-align: right; padding: 6px 10px; border-bottom: 1px solid #eee }
  th:first-child, td:first-child { text-align: left }
  th { font-weight: 600; font-size: 12px; color: #666 }
  td.name { font-family: ui-monospace, SFMono-Regular, Menlo, monospace }
</style>
<h1>工具用量 · 最近 ${result.windowDays} 天</h1>
<div class="meta">扫描 ${result.sessionsScanned} 个会话 · 共 ${result.totals.calls} 次调用 · ${result.totals.errors} 次失败 · 生成于 ${new Date(result.generatedAt).toLocaleString('zh-CN')}</div>
<table>
  <thead><tr><th>工具</th><th>调用</th><th>失败</th><th>平均</th><th>p95</th><th>最长</th></tr></thead>
  <tbody>${rows}</tbody>
</table>
${result.skipped > 0 ? `<p class="meta">${result.skipped} 个会话无法读取，已跳过。</p>` : ''}
`
}

const escapeHtml = (value) => String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

/** Where to write: the session's working directory, else the process cwd. */
function reportDirectory(ctx, agent) {
  try {
    const sessions = ctx.get('sessions')
    const workingDirectory = ctx.get('workingDirectory')
    const session = sessions?.get(agent?.id)
    if (session && workingDirectory) return workingDirectory.get(session)
  } catch {
    // fall through to the process directory
  }
  return process.cwd()
}

export function apply(ctx) {
  ctx.effect(() => ctx.tools.register({
    name: 'tool_stats',
    description: [
      'Report per-tool usage from stored sessions: call counts, error rates, and durations, ranked by call count.',
      'Use it to see which tools dominate a workload, which ones fail, and whether a tool is being overused.',
      'Read-only and derived from the session logs; it makes no model calls.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        days: {
          type: 'integer',
          minimum: 1,
          maximum: 90,
          description: 'Look-back window in days. Defaults to 7.',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 50,
          description: 'Maximum tools to return, highest call count first. Defaults to 20.',
        },
        maxSessions: {
          type: 'integer',
          minimum: 1,
          maximum: 500,
          description: 'Cap on sessions read, newest first. Defaults to 200.',
        },
      },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: renderText(value) }],
    },
    async execute(args) {
      const days = Number.isFinite(args?.days) ? Math.min(90, Math.max(1, args.days)) : 7
      const limit = Number.isFinite(args?.limit) ? Math.min(50, Math.max(1, args.limit)) : 20
      const maxSessions = Number.isFinite(args?.maxSessions) ? Math.min(500, Math.max(1, args.maxSessions)) : 200
      const since = Date.now() - days * DAY

      const collected = await collectToolEvents(ctx, { since, maxSessions })
      const aggregated = aggregateToolEvents(collected.events, { since })

      return {
        windowDays: days,
        since: new Date(since).toISOString(),
        sessionsScanned: collected.scanned,
        sessionsConsidered: collected.considered,
        sessionsTotal: collected.total,
        skipped: collected.skipped.length,
        totals: aggregated.totals,
        tools: aggregated.tools.slice(0, limit),
      }
    },
  }), 'tool-stats:tool_stats')

  ctx.effect(() => ctx.tools.register({
    name: 'tool_stats_report',
    description: [
      'Write a self-contained HTML report of per-tool usage into the session working directory and return its path.',
      'Use it when the user wants to read the numbers themselves or keep them; the tool result only carries the path.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        days: { type: 'integer', minimum: 1, maximum: 90, description: 'Look-back window in days. Defaults to 7.' },
        fileName: { type: 'string', description: 'Optional file name; defaults to tool-stats-<date>.html.' },
      },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: `report written: ${value.path}\n${value.totals.calls} calls, ${value.totals.errors} errors, ${value.tools.length} tools` }],
    },
    async execute(args, exec) {
      const days = Number.isFinite(args?.days) ? Math.min(90, Math.max(1, args.days)) : 7
      const since = Date.now() - days * DAY
      const collected = await collectToolEvents(ctx, { since, maxSessions: 200 })
      const aggregated = aggregateToolEvents(collected.events, { since })
      const result = {
        windowDays: days,
        generatedAt: Date.now(),
        sessionsScanned: collected.scanned,
        skipped: collected.skipped.length,
        totals: aggregated.totals,
        tools: aggregated.tools,
      }
      const dir = reportDirectory(ctx, exec?.agent)
      const stamp = new Date().toISOString().slice(0, 10)
      const name = typeof args?.fileName === 'string' && args.fileName.trim()
        ? args.fileName.trim().replace(/[^\w.-]/g, '_')
        : `tool-stats-${stamp}.html`
      const path = join(dir, name.endsWith('.html') ? name : name + '.html')
      await writeFile(path, renderHtml(result), 'utf8')
      return { path, totals: result.totals, tools: result.tools.slice(0, 5) }
    },
  }), 'tool-stats:report')
}
