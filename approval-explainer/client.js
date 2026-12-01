window.__ModuleLoader__.load({
  id: '@local/approval-explainer',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Split a shell line into human-sized steps. */
    function describeSteps(command) {
      const segments = String(command ?? '')
        .split(/&&|;|\n/)
        .map((part) => part.trim())
        .filter(Boolean)
      if (segments.length === 0) return []

      const steps = []
      for (const segment of segments) {
        const short = segment.length > 90 ? segment.slice(0, 90) + '…' : segment
        let match
        if ((match = /^cd\s+(.+)$/.exec(segment))) steps.push({ verb: 'cd', text: match[1].trim() })
        else if ((match = /^(?:touch|mkdir)\s+(.+)$/.exec(segment))) steps.push({ verb: 'create', text: match[1].trim() })
        else if ((match = /^(?:echo|printf|cat)\b[^>]*>\s*(.+)$/.exec(segment))) steps.push({ verb: 'write', text: match[1].trim() })
        else if ((match = /^mv\s+(\S+)\s+(\S+)$/.exec(segment))) steps.push({ verb: 'move', text: `${match[1]} → ${match[2]}` })
        else if ((match = /^cp\s+(\S+)\s+(\S+)$/.exec(segment))) steps.push({ verb: 'copy', text: `${match[1]} → ${match[2]}` })
        else if ((match = /^rm\s+(?:-[a-z]+\s+)*(.+)$/.exec(segment))) steps.push({ verb: 'remove', text: match[1].trim() })
        else if ((match = /^(?:curl|wget)\b/.exec(segment))) steps.push({ verb: 'download', text: short })
        else if ((match = /^git\s+(\w+)/.exec(segment))) steps.push({ verb: 'git', text: short })
        else steps.push({ verb: 'run', text: short })
      }
      return steps
    }

    /**
     * Classify one pending tool call into a kind, a risk level, a plain
     * recommendation, and the facts a person needs before approving.
     * Pure: no DOM, no services.
     */
    function explain(call) {
      const name = String(call?.name ?? '')
      let args = {}
      try {
        args = call?.argsRaw ? JSON.parse(call.argsRaw) : {}
      } catch {
        args = {}
      }
      const facts = []
      let steps = []
      const push = (key, value) => {
        if (value !== undefined && value !== null && String(value).length > 0) {
          facts.push({ key, value: String(value) })
        }
      }

      if (name === 'bash' || name === 'pwsh') {
        const command = String(args.command ?? '')
        steps = describeSteps(command)
        push('command', command)
        const lower = command.toLowerCase()
        // Missing arguments mean we cannot say what will run.
        if (!command) return { kind: 'run', risk: 'medium', verdict: 'review', why: 'unknown', facts, steps }
        if (/\brm\s+(-[a-z]*[rf][a-z]*\s+)+/.test(lower)) {
          return { kind: 'delete', risk: 'high', verdict: 'no', why: 'delete', facts, steps }
        }
        if (/\b(curl|wget)\b[^\n|]*\|\s*(sh|bash|zsh)\b/.test(lower)) {
          return { kind: 'download-exec', risk: 'high', verdict: 'no', why: 'remote-code', facts, steps }
        }
        if (/\bsudo\b/.test(lower)) {
          return { kind: 'admin', risk: 'high', verdict: 'no', why: 'admin', facts, steps }
        }
        if (/\b(npm|pnpm|yarn|pip3?|brew|gem|cargo)\s+(i|install|add)\b/.test(lower)) {
          return { kind: 'install', risk: 'medium', verdict: 'review', why: 'installs', facts, steps }
        }
        if (/\bgit\s+(push|reset\s+--hard|clean\s+-[a-z]*f)/.test(lower)) {
          return { kind: 'git-write', risk: 'medium', verdict: 'review', why: 'git', facts, steps }
        }
        if (/\b(curl|wget|nc|ssh|scp|rsync)\b/.test(lower)) {
          return { kind: 'network', risk: 'medium', verdict: 'review', why: 'network', facts, steps }
        }
        if (/\b(mv|cp|mkdir|touch|tee)\b|>{1,2}\s*\S/.test(lower)) {
          return { kind: 'file-write', risk: 'medium', verdict: 'review', why: 'writes', facts, steps }
        }
        if (/^\s*(cat|ls|grep|rg|head|tail|wc|git\s+(status|log|diff))\b/.test(lower)) {
          return { kind: 'read-only', risk: 'low', verdict: 'ok', why: 'read-only', facts, steps }
        }
        // Parsed but unrecognised: it may still write, so never call it safe.
        return { kind: 'run', risk: 'medium', verdict: 'review', why: 'unknown', facts, steps }
      }

      if (name === 'write') {
        push('path', args.file_path)
        push('bytes', typeof args.content === 'string' ? `${args.content.length} 字符` : undefined)
        return { kind: 'file-write', risk: 'medium', verdict: 'review', why: 'writes', facts, steps }
      }

      if (name === 'edit') {
        push('path', args.file_path)
        return { kind: 'file-edit', risk: 'medium', verdict: 'review', why: 'edit', facts, steps }
      }

      if (name === 'plugin_manager') {
        push('action', args.action)
        push('target', args.target)
        return { kind: 'plugin-manage', risk: 'high', verdict: 'review', why: 'plugin', facts, steps }
      }

      if (name === 'present') {
        return { kind: 'deliver', risk: 'low', verdict: 'ok', why: 'deliver', facts, steps }
      }

      if (name === 'read' || name === 'glob' || name === 'grep' || name === 'read_image') {
        push('path', args.file_path ?? args.path ?? args.pattern)
        return { kind: 'read-only', risk: 'low', verdict: 'ok', why: 'read-only', facts, steps }
      }

      const keys = Object.keys(args)
      if (keys.length > 0) push('args', keys.join(', '))
      return { kind: 'generic', risk: 'medium', verdict: 'review', why: 'unknown', facts, steps }
    }

    const EN = {
      'title': 'Approval check',
      'risk.low': 'Low risk',
      'risk.medium': 'Check it',
      'risk.high': 'Destructive',
      'verdict.ok': 'Safe to approve',
      'verdict.review': 'Review first',
      'verdict.no': 'Do not approve',
      'why.read-only': 'Reads only; nothing is changed.',
      'why.writes': 'Writes files; check the path is the one you expect.',
      'why.edit': 'Edits a file in place; check the change it will make.',
      'why.delete': 'Deletes files; this cannot be undone.',
      'why.remote-code': 'Runs code downloaded from the network.',
      'why.admin': 'Runs with administrator rights.',
      'why.installs': 'Installs or updates dependencies; check the source.',
      'why.git': 'Rewrites git state; check the branch and remote.',
      'why.network': 'Reaches the network; check the destination.',
      'why.plugin': 'Plugins run as Host code outside the sandbox; check where it came from.',
      'why.deliver': 'Only declares deliverables; changes nothing.',
      'why.unknown': 'The behaviour is unclear; read the arguments first.',
      'kind.run': 'Runs a shell command',
      'kind.delete': 'Deletes files',
      'kind.download-exec': 'Downloads and executes remote code',
      'kind.admin': 'Runs with administrator rights',
      'kind.install': 'Installs or updates dependencies',
      'kind.git-write': 'Rewrites git state',
      'kind.network': 'Reaches the network',
      'kind.file-write': 'Writes files',
      'kind.file-edit': 'Edits one file in place',
      'kind.read-only': 'Reads only',
      'kind.plugin-manage': 'Changes the plugin profile (affects every session)',
      'kind.deliver': 'Declares deliverables',
      'kind.generic': 'Calls a tool',
      'fact.command': 'Command',
      'step.cd': 'Enter folder',
      'step.create': 'Create',
      'step.write': 'Write to',
      'step.move': 'Move',
      'step.copy': 'Copy',
      'step.remove': 'Delete',
      'step.download': 'Download',
      'step.git': 'Git',
      'step.run': 'Run',

      'steps': 'What this does',
      'fact.path': 'Path',
      'fact.bytes': 'Size',
      'fact.action': 'Action',
      'fact.target': 'Target',
      'fact.args': 'Arguments',
      'raw': 'Show raw command',
      'hide': 'Hide',
    }
    const ZH = {
      'title': '审批提示',
      'risk.low': '低风险',
      'risk.medium': '留意',
      'risk.high': '有破坏性',
      'verdict.ok': '建议同意',
      'verdict.review': '建议先核对',
      'verdict.no': '不建议同意',
      'why.read-only': '只读操作，不会改动任何内容。',
      'why.writes': '会写入文件，先确认路径就是你想要的。',
      'why.edit': '会就地修改文件，先看一眼改了什么。',
      'why.delete': '删除不可恢复，先确认路径。',
      'why.remote-code': '会执行从网络下载的代码，风险很高。',
      'why.admin': '以管理员权限执行，影响范围大。',
      'why.installs': '会安装或更新依赖，留意来源。',
      'why.git': '会改写 git 状态，确认分支和远端。',
      'why.network': '会访问网络，确认目标地址。',
      'why.plugin': '插件以 Host 权限在沙箱外运行，先确认来源。',
      'why.deliver': '只是声明交付物，不改动任何东西。',
      'why.unknown': '行为不明确，先读一遍参数。',
      'kind.run': '执行一条命令',
      'kind.delete': '删除文件',
      'kind.download-exec': '下载并执行远程代码',
      'kind.admin': '以管理员权限执行',
      'kind.install': '安装或更新依赖',
      'kind.git-write': '改写 git 状态',
      'kind.network': '访问网络',
      'kind.file-write': '写入文件',
      'kind.file-edit': '原地修改一个文件',
      'kind.read-only': '只读操作',
      'kind.plugin-manage': '改动插件配置（影响所有会话）',
      'kind.deliver': '声明交付物',
      'kind.generic': '调用一个工具',
      'fact.command': '命令',
      'step.cd': '进入目录',
      'step.create': '新建',
      'step.write': '写入',
      'step.move': '移动',
      'step.copy': '复制',
      'step.remove': '删除',
      'step.download': '下载',
      'step.git': 'Git',
      'step.run': '执行',

      'steps': '这一步会依次',
      'fact.path': '路径',
      'fact.bytes': '大小',
      'fact.action': '动作',
      'fact.target': '目标',
      'fact.args': '参数',
      'raw': '显示原始命令',
      'hide': '收起',
    }

    const CSS = `
.dsh-ax{display:flex;flex-direction:column;gap:6px;margin:6px 0;padding:8px 10px;border-radius:8px;
  border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);
  font-size:11px;line-height:16px;color:var(--dsw-alias-label-primary)}
.dsh-ax-head{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.dsh-ax-chip{padding:0 6px;border-radius:999px;font-weight:600;font-size:10px;line-height:16px;
  border:1px solid currentColor}
.dsh-ax-low{color:var(--dsw-alias-state-success-primary)}
.dsh-ax-medium{color:var(--dsw-alias-state-warn-primary)}
.dsh-ax-high{color:var(--dsw-alias-state-error-primary)}
.dsh-ax-kind{color:var(--dsw-alias-label-primary)}
.dsh-ax-verdict{padding:0 6px;border-radius:4px;font-weight:600;font-size:10px;line-height:16px}
.dsh-ax-v-ok{color:var(--dsw-alias-state-success-primary)}
.dsh-ax-v-review{color:var(--dsw-alias-state-warn-primary)}
.dsh-ax-v-no{color:var(--dsw-alias-state-error-primary)}
.dsh-ax-title{color:var(--dsw-alias-label-secondary);font-size:10px;margin-left:auto}
.dsh-ax-why{margin:0;color:var(--dsw-alias-label-secondary);font-size:10px}
.dsh-ax-facts{display:grid;grid-template-columns:auto 1fr;gap:2px 8px;margin:0}
.dsh-ax-facts dt{color:var(--dsw-alias-label-secondary);white-space:nowrap}
.dsh-ax-facts dd{margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-family:var(--dsw-font-mono,ui-monospace);font-size:10px}
.dsh-ax-toggle{border:0;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;
  font:inherit;font-size:10px;padding:0;text-align:left;text-decoration:underline}
.dsh-ax-cmd{margin:0;padding:6px 8px;border-radius:6px;background:var(--dsw-alias-bg-base);
  border:1px solid var(--dsw-alias-border-l1);font-family:var(--dsw-font-mono,ui-monospace);
  font-size:10px;line-height:15px;white-space:pre-wrap;word-break:break-all;max-height:120px;overflow:auto}
.dsh-ax-steps{margin:0;padding-left:16px;font-size:10px;line-height:16px;color:var(--dsw-alias-label-primary)}
.dsh-ax-steps li{margin:0}
.dsh-ax-verb{color:var(--dsw-alias-label-secondary)}
.dsh-ax-raw{margin:0;padding:6px;border-radius:6px;background:var(--dsw-alias-bg-base);
  border:1px solid var(--dsw-alias-border-l1);font-family:var(--dsw-font-mono,ui-monospace);
  font-size:10px;white-space:pre-wrap;word-break:break-all;max-height:140px;overflow:auto}
`

    const bind = (ctx) => {
      const locale = ctx.get && ctx.get('locale')
      if (!locale || typeof locale.bind !== 'function') {
        return (key) => ZH[key] || EN[key] || key
      }
      try {
        if (typeof locale.register === 'function') {
          locale.register('approval-explainer', 'en', EN)
          locale.register('approval-explainer', 'zh', ZH)
        }
        return locale.bind('approval-explainer')
      } catch {
        return (key) => ZH[key] || EN[key] || key
      }
    }

    const createExplainer = (t) => {
      return function ApprovalExplainer(props) {
        const callId = props && props.callId
        const useChat = props && props.useChat
        const [open, setOpen] = React.useState(false)

        // A stable string keeps the selector cheap and avoids identity churn.
        const packed = useChat
          ? useChat((snapshot) => {
              for (const node of snapshot.nodes.values()) {
                if (node.kind !== 'tool-call') continue
                const root = node.data && node.data.root
                if (!root || root.callId !== callId) continue
                if ('kind' in root) continue
                if (root.phase !== 'start') continue
                return `${root.name || ''}\u0000${root.argsRaw || ''}`
              }
              return ''
            })
          : ''

        const parsed = React.useMemo(() => {
          if (!packed) return null
          const index = packed.indexOf('\u0000')
          return { name: packed.slice(0, index), argsRaw: packed.slice(index + 1) }
        }, [packed])

        if (!callId || !parsed) return null
        const info = explain(parsed)
        if (!info) return null

        // The shipped component rendered the command verbatim; keep that, unclipped.
        const commandFact = info.facts.find((fact) => fact.key === 'command')
        const command = commandFact === undefined ? undefined : commandFact.value
        const otherFacts = info.facts.filter((fact) => fact.key !== 'command')
        const steps = Array.isArray(info.steps) ? info.steps : []
        const styleEl = h('style', { key: 'dsh-ax-style' }, CSS)
        // This panel reports facts only. The verdict comes from the Host-side
        // advisor, which judges the exact arguments instead of a rule table.
        return h('div', { className: 'dsh-ax', key: callId },
          styleEl,
          h('div', { className: 'dsh-ax-head' },
            h('span', { className: 'dsh-ax-kind' }, t('kind.' + info.kind)),
            h('span', { className: 'dsh-ax-title' }, t('title')),
          ),
          steps.length > 1
            ? h('ol', { className: 'dsh-ax-steps' },
                steps.map((step, index) => h('li', { key: 'step-' + index },
                  h('span', { className: 'dsh-ax-verb' }, t('step.' + step.verb)),
                  ' ',
                  step.text)))
            : command !== undefined && h('pre', { className: 'dsh-ax-cmd' }, command),
          otherFacts.length > 0 && h('dl', { className: 'dsh-ax-facts' },
            otherFacts.map((fact) => [
              h('dt', { key: 'k-' + fact.key }, t('fact.' + fact.key)),
              h('dd', { key: 'v-' + fact.key, title: fact.value }, fact.value),
            ])),
          h('button', {
            type: 'button',
            className: 'dsh-ax-toggle',
            onClick: () => setOpen(!open),
          }, open ? t('hide') : t('raw')),
          open && h('pre', { className: 'dsh-ax-raw' }, parsed.argsRaw || '(empty)'),
        )
      }
    }

    const api = {
      inject: ['slots'],
      apply(ctx) {
        const t = bind(ctx)
        const Explainer = createExplainer(t)
        // The shipped ui-chat entry owns this single slot at priority 0 and only
        // prints the command; register lower so this richer card shadows it.
        ctx.slots.inject('conversation.approval.detail', () => ctx.slots.register({
          name: 'conversation.approval.detail',
          priority: -1,
        }, Explainer))
      },
      explain,
    }
    return api
  },
})
