# DSH Plugins

Plugins for the DeepSeek Harness (DSH) desktop app. Every one of them grew out of daily use rather
than being written as a sample project.

## Plugins

| Plugin | Kind | What it does | Docs |
| --- | --- | --- | --- |
| `cost-meter` | client | A `¥` pill under the composer: what the current session has cost, split into the three tariffs, plus each reply's actual per-turn spend in its action row | [README](cost-meter/README.md) |
| `reload-ui` | client | The "reload UI" button at the bottom of the sidebar; reboots the renderer only | [README](reload-ui/README.md) |
| `tool-stats` | host tool | `tool_stats` counts tool calls across sessions; `tool_stats_report` writes an HTML report | [README](tool-stats/README.md) |
| `prompt-refiner` | host tool | `refine_prompt` / `apply_refinements`: anchored rewrites of a draft, applied one approved change at a time | [README](prompt-refiner/README.md) |
| `prompt-brief` | host tool | `brief_task` / `compose_prompt`: propose 2–4 plans first, write the final prompt once the user has chosen | [README](prompt-brief/README.md) |
| `github-sentinel` | host | Inspects `mcp__github__*` results and withholds any response that matches a prompt-injection signature | [README](github-sentinel/README.md) |
| `github-mcp` | config bundle | Connection config for GitHub's hosted MCP server: read-only, lockdown, PAT supplied by the user | [README](github-mcp/README.md) |
| `approval-explainer` | client | Steps panel inside the approval dialog that spells out what a command actually does (not installed by default) | [README](approval-explainer/README.md) |

## Installing

A plugin is a local bundle. Install it with DSH's `plugin_manager`, passing the absolute path of the
directory:

```
plugin_manager { action: "install_bundle", target: "/abs/path/dsh-plugins/cost-meter" }
```

- Replacing an installed plugin needs `remove_bundle` first. A second `install_bundle` on an
  installed package fails with `already-installed`.
- **After installing or editing a client plugin, quit the app completely and reopen it.** The "reload
  UI" button only reboots the web side, and the host keeps serving the bundle it read at startup, so
  a reload can still load the previous code. A full quit always reads the files from disk.
- Trust the `application: applied` value in the `install_bundle` result rather than the log lines.

## Package layout

Every plugin has the same shape:

```
<name>/
  package.json        name @local/<name>, plus the dsh.bundle / dsh.client sections
  cordis.patch.yml    the rows this bundle inserts into the profile
  index.js            host half (tools, lifecycle)
  client.js           client half (UI plugins only)
  locale/{en,zh}.json strings
  icon.svg            icon
```

## Caveats

- A broken client bundle makes the whole app fail to boot, not just lose a panel. Run the four checks
  before installing: compile → top-level execution → `factory()` → component render.
- "Reload UI" is a full web boot of the renderer, but it does not reset the host: after reverting a
  file the host may still hold the cached bundle, which is why a full quit and reopen is the reliable
  path.
- Never hardcode secrets in a plugin. Tokens belong in the profile patch file, which stays outside
  this repository.

## License

MIT
