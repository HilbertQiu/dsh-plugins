# tool-stats

Per-tool usage folded out of DSH's stored session logs. Read-only: it never opens a session for
writing and makes no model calls.

## Tools

- `tool_stats` — call counts, error rates and durations per tool, ranked by call count.
  `days` 1–90 (default 7), `limit` 1–50 (default 20), `maxSessions` 1–500 (default 200, newest first).
- `tool_stats_report` — the same numbers as a self-contained HTML file. `fileName` is optional;
  the file lands in the session's working directory, else the process cwd.

## Notes

- Sessions come from the account's stored logs; deleted or rotated sessions are simply absent.
- Failures are read from the log's tool results, so a tool that dies before logging a result shows
  up as a call with no outcome.
