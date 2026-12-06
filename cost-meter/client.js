/**
 * Prices, in `currency` per 1,000,000 tokens, split by DeepSeek's peak/off-peak
 * schedule.
 *
 * Source: https://api-docs.deepseek.com/zh-cn/quick_start/pricing/ — model
 * `deepseek-flash` (version DeepSeek-V4.1-Flash-1017), checked 2026-11-11.
 * Cache writes are not billed, so they stay 0.
 *
 * Keys are matched against the session's model id, case-insensitively and
 * ignoring non-alphanumerics. The official model name is `deepseek-flash`;
 * `deepseek-v4.1-flash-1017` is only its version, and the legacy
 * `deepseek-v4-flash` is billed as Flash too, so all of them share one entry.
 *
 * Peak: Beijing time, Monday–Friday 09:00–12:00 and 14:00–18:00, EXCLUDING
 * Chinese public holidays. Everything else — weekends and holidays all day —
 * is off-peak at half the peak price. 调休补班的周末（`WORKDAYS`）按工作日算。
 * Holiday dates come from 国务院办公厅《关于 2026 年部分节假日安排的通知》
 * (2025-11-04); 33 天放假 + 6 天补班。
 */
const FLASH = {
  peak: { input: 2.0, cacheRead: 0.04, cacheWrite: 0, output: 8.0 },
  offPeak: { input: 1.0, cacheRead: 0.02, cacheWrite: 0, output: 4.0 },
}

/** 2026 年法定节假日（全天按空闲价）。 */
const HOLIDAYS = new Set([
  '2026-01-01', '2026-01-02', '2026-01-03',
  '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19',
  '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
  '2026-04-04', '2026-04-05', '2026-04-06',
  '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
  '2026-06-19', '2026-06-20', '2026-06-21',
  '2026-09-25', '2026-09-26', '2026-09-27',
  '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05',
  '2026-10-06', '2026-10-07',
])

/** 2026 年调休补班日（周末，但按工作日算高峰）。 */
const WORKDAYS = new Set([
  '2026-01-04', '2026-02-14', '2026-02-28',
  '2026-05-09', '2026-09-20', '2026-10-10',
])

const PRICING = {
  currency: '¥',
  default: null,
  /** Used when the session reports no model at all; the panel marks it as assumed. */
  fallbackModel: 'deepseek-flash',
  models: {
    'deepseek-flash': FLASH,
    'deepseek-v4.1-flash': FLASH,
    'deepseek-v4-flash': FLASH,
  },
}

window.__ModuleLoader__.load({
  id: '@local/cost-meter',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const normalize = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '')

    const PRICE_TABLE = (() => {
      const table = new Map()
      for (const [model, price] of Object.entries(PRICING.models || {})) {
        table.set(normalize(model), price)
      }
      return table
    })()

    const priceFor = (model) => {
      if (!model) return null
      const id = normalize(model)
      if (PRICE_TABLE.has(id)) return PRICE_TABLE.get(id)
      // Versioned route ids such as `deepseek-v4.1-flash-1017` still belong to
      // the configured model: prefer the longest key that is a prefix of, or
      // contained in, the reported id.
      let best = null
      let bestLength = 0
      for (const [key, price] of PRICE_TABLE) {
        if (key.length <= bestLength) continue
        if (id.startsWith(key) || id.includes(key) || key.includes(id)) {
          best = price
          bestLength = key.length
        }
      }
      return best || PRICING.default || null
    }

    const dateKeyOf = (value) => {
      const pad = (value2) => String(value2).padStart(2, '0')
      return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`
    }

    /**
     * DeepSeek peak window at a given instant: Beijing-time weekdays
     * 09:00–12:00 and 14:00–18:00, excluding public holidays and counting
     * 调休补班的周末 as workdays. Everything else is off-peak.
     */
    const isPeakAt = (time) => {
      const when = new Date(time)
      const key = dateKeyOf(when)
      if (HOLIDAYS.has(key)) return false
      const day = when.getDay()
      if ((day === 0 || day === 6) && !WORKDAYS.has(key)) return false
      const minutes = when.getHours() * 60 + when.getMinutes()
      return (minutes >= 9 * 60 && minutes < 12 * 60) || (minutes >= 14 * 60 && minutes < 18 * 60)
    }

    const ZERO = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }

    /** Absolute usage counters reported by the runtime. */
    const totalsOf = (usage) => ({
      input: usage.uncachedInputTokens || 0,
      cacheRead: usage.cacheReadTokens || 0,
      cacheWrite: usage.cacheWriteTokens || 0,
      output: usage.outputTokens || 0,
    })

    /** Token deltas observed since the previous render, with the instant they were billed. */
    const segmentsOf = (usage, store) => {
      const now = totalsOf(usage)
      const previous = store.seen
      if (!previous) {
        store.seen = now
        store.list.push({ ...now, at: Date.now() })
        return store.list
      }
      const delta = {
        input: now.input - previous.input,
        cacheRead: now.cacheRead - previous.cacheRead,
        cacheWrite: now.cacheWrite - previous.cacheWrite,
        output: now.output - previous.output,
      }
      store.seen = now
      const grew = delta.input + delta.cacheRead + delta.cacheWrite + delta.output
      if (grew > 0) store.list.push({ ...delta, at: Date.now() })
      else if (grew < 0) {
        // The counters went backwards: the session was reset under us.
        store.list = [{ ...now, at: Date.now() }]
      }
      return store.list
    }

    /**
     * `actual` bills every observed delta at the window it happened in, which is
     * the closest a client-only plugin can get to the real invoice: the bundle
     * has no session history, so the first snapshot of an already-running
     * session is still priced at the current window.
     * `peak` / `offPeak` price the whole session at one rate, for comparison.
     */
    const billOf = (segments, totals, price, mode) => {
      const rateOf = (at) => {
        if (mode === 'peak') return price.peak
        if (mode === 'offPeak') return price.offPeak
        return isPeakAt(at) ? price.peak : price.offPeak
      }
      const sum = { ...ZERO, total: 0 }
      if (mode === 'actual') {
        for (const segment of segments) {
          const rate = rateOf(segment.at)
          const add = (key, unit) => {
            const amount = (segment[key] * (unit || 0)) / 1e6
            sum[key] += amount
            sum.total += amount
          }
          add('input', rate.input)
          add('cacheRead', rate.cacheRead)
          add('cacheWrite', rate.cacheWrite)
          add('output', rate.output)
        }
        return sum
      }
      const rate = rateOf(0)
      const add = (key, unit) => {
        const amount = (totals[key] * (unit || 0)) / 1e6
        sum[key] += amount
        sum.total += amount
      }
      add('input', rate.input)
      add('cacheRead', rate.cacheRead)
      add('cacheWrite', rate.cacheWrite)
      add('output', rate.output)
      return sum
    }

    const money = (value) => {
      const symbol = PRICING.currency || ''
      if (value > 0 && value < 0.01) return symbol + value.toFixed(4)
      return symbol + value.toFixed(2)
    }

    const exact = (n) => Math.round(n).toLocaleString('en-US')

    const EN = {
      'title': 'Session cost',
      'cost': 'Cost',
      'peak': 'Peak',
      'offPeak': 'Off-peak',
      'actual': 'Actual',
      'input': 'Input',
      'cacheRead': 'Cache read',
      'cacheWrite': 'Cache write',
      'output': 'Output',
      'total': 'Total',
      'assumed': 'assumed',
      'unknownModel': 'no price for this model',
      'estimateNote': 'Each request is billed at the window it happened in. History from before the panel opened is priced at the current window.',
      'ledgerNote': 'Taken from the local cost report, billed per real window.',
      'closeHint': 'click anywhere to close',
      'turnCost': 'this turn',
    }
    const ZH = {
      'title': '本次会话费用',
      'cost': '费用',
      'peak': '高峰',
      'offPeak': '空闲',
      'actual': '实际',
      'input': '输入',
      'cacheRead': '缓存读',
      'cacheWrite': '缓存写',
      'output': '输出',
      'total': '合计',
      'assumed': '推定',
      'unknownModel': '该模型未配单价',
      'estimateNote': '按每次请求发生时刻计价；面板打开前的历史按当前时段折算。',
      'ledgerNote': '数字取自本机花费报告（按真实时段计费）。',
      'closeHint': '点击任意处收起',
      'turnCost': '本轮',
    }

    const CSS = `
.dsh-cm{display:inline-flex;flex-direction:column;align-items:flex-end;gap:6px;font:inherit;pointer-events:auto}
.dsh-cm-pill{display:inline-flex;align-items:center;gap:5px;padding:2px 9px;border-radius:999px;
  border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);
  cursor:pointer;font:inherit;font-size:11px;line-height:16px;font-variant-numeric:tabular-nums}
.dsh-cm-pill:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2)}
.dsh-cm-pill[aria-expanded="true"]{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2)}
.dsh-cm-amount{font-weight:600;color:inherit}
.dsh-cm-panel{width:264px;display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:10px;
  border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-overlay);
  box-shadow:0 8px 24px rgba(0,0,0,.14);color:var(--dsw-alias-label-primary);font-size:11px;line-height:16px;
  text-align:left;font-variant-numeric:tabular-nums}
.dsh-cm-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
.dsh-cm-head strong{font-weight:600}
.dsh-cm-head span{color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-cm-seg{display:inline-flex;gap:2px;padding:2px;border-radius:7px;background:var(--dsw-alias-bg-layer-2)}
.dsh-cm-seg button{border:0;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;
  font:inherit;font-size:11px;line-height:16px;padding:1px 8px;border-radius:5px}
.dsh-cm-seg button[aria-pressed="true"]{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-weight:600}
.dsh-cm-rows{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;margin:0}
.dsh-cm-rows dt{color:var(--dsw-alias-label-secondary);font-weight:400}
.dsh-cm-rows dd{margin:0;text-align:right}
.dsh-cm-rule{height:1px;background:var(--dsw-alias-border-l1)}
.dsh-cm-total dt,.dsh-cm-total dd{font-weight:600;color:var(--dsw-alias-label-primary)}
.dsh-cm-note{color:var(--dsw-alias-label-secondary);opacity:.85}
.dsh-cm-panel{cursor:pointer}
.dsh-cm-missing{cursor:default;opacity:.65;color:var(--dsw-alias-state-warn-primary);
  border-color:var(--dsw-alias-state-warn-primary)}
.dsh-cm-turn{display:inline-flex;align-items:center;gap:4px;padding:0 3px;border:0;background:transparent;
  color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;font-variant-numeric:tabular-nums;
  cursor:default;user-select:none;white-space:nowrap;order:1}
.dsh-cm-turn:hover{color:var(--dsw-alias-label-primary)}
.dsh-cm-turn-label{opacity:.72}
/* Slot entries land just after the copy button, but the row is a flex container, so
   flex order decides the visual position: the icon cluster keeps 0, the chip takes 1,
   and the shipped usage+clock group takes 2 — reading 分支 | 本轮 | 用量 | 时间.
   Scoped with :has to the row holding this chip, so no other row is touched, and if
   that group ever stops matching the chip simply sits back among the icons. */
div:has(> .dsh-cm-turn) > span[class*="endInfo"]{order:2}
`

    /**
     * 本机花费报告服务（cost-report）。它按每条消息的真实发生时段算账，
     * 正好补上面板拿不到历史时间线的缺口。拿不到就静默退回本地估算。
     */
    const LEDGER_URL = 'http://127.0.0.1:8788/api/sessions.json'
    let ledgerPromise = null
    let ledgerFailedAt = 0

    const loadLedger = () => {
      if (ledgerPromise) return ledgerPromise
      if (ledgerFailedAt && Date.now() - ledgerFailedAt < 60000) return Promise.resolve(null)
      if (typeof fetch !== 'function') return Promise.resolve(null)
      ledgerPromise = fetch(LEDGER_URL, { cache: 'no-store' })
        .then((response) => (response && response.ok ? response.json() : null))
        .then((data) => (data && Array.isArray(data.sessions) ? data.sessions : null))
        .catch(() => null)
        .then((list) => {
          if (!list) {
            ledgerPromise = null
            ledgerFailedAt = Date.now()
          }
          return list
        })
      return ledgerPromise
    }

    /**
     * 缓存读和输出量都足够大、足够独特，用它们精确匹配同一个会话：
     * 模型没变、会话没被截断时基本不会撞车。匹配不上就是会话还在增长
     * 或者报告还没刷新，这时宁可退回估算也不要用错账。
     */
    const matchSession = (sessions, totals) => {
      if (!sessions || !sessions.length) return null
      for (const session of sessions) {
        if (session.cache === totals.cacheRead && session.output === totals.output) return session
      }
      return null
    }

    const bind = (ctx) => {
      const locale = ctx.get && ctx.get('locale')
      if (!locale || typeof locale.bind !== 'function') {
        return (key) => ZH[key] || EN[key] || key
      }
      try {
        if (typeof locale.register === 'function') {
          locale.register('cost-meter', 'en', EN)
          locale.register('cost-meter', 'zh', ZH)
        }
        return locale.bind('cost-meter')
      } catch {
        return (key) => ZH[key] || EN[key] || key
      }
    }

    const createMeter = (t) => {
      return function CostMeter(props) {
        const useProjection = props && props.useProjection
        const usage = useProjection ? useProjection('tokenUsage') : undefined
        const selection = useProjection ? useProjection('modelSelection') : undefined
        const [open, setOpen] = React.useState(false)
        const [mode, setMode] = React.useState('actual')
        const [ledger, setLedger] = React.useState(null)
        const rootRef = React.useRef(null)
        // Usage counters are cumulative; keeping the per-render deltas lets every
        // request be billed at the window it actually happened in.
        const segRef = React.useRef({ seen: null, list: [] })

        React.useEffect(() => {
          let alive = true
          loadLedger().then((list) => {
            if (alive && list) setLedger(list)
          })
          return () => { alive = false }
        }, [])

        React.useEffect(() => {
          if (!open) return undefined
          const onPointerDown = (event) => {
            const root = rootRef.current
            if (root && !root.contains(event.target)) setOpen(false)
          }
          const onKeyDown = (event) => {
            if (event.key === 'Escape') setOpen(false)
          }
          document.addEventListener('pointerdown', onPointerDown)
          document.addEventListener('keydown', onKeyDown)
          return () => {
            document.removeEventListener('pointerdown', onPointerDown)
            document.removeEventListener('keydown', onKeyDown)
          }
        }, [open])

        const styleEl = h('style', { key: 'dsh-cm-style' }, CSS)

        // Nothing is spent before the first request.
        if (!usage) return styleEl

        const selected = selection && (selection.lastUsed || selection.next)
        const reported = selected ? selected.model : null
        const assumed = !reported && Boolean(PRICING.fallbackModel)
        const model = reported || (assumed ? PRICING.fallbackModel : null)
        const price = priceFor(model)

        // Fail visible: a silent disappearance is indistinguishable from a bug,
        // so an unpriced model shows a muted marker carrying the reason.
        if (!price) {
          const why = t('unknownModel') + ': ' + (reported || model || '—')
          return h(React.Fragment, null, styleEl, h('span', { className: 'dsh-cm', ref: rootRef },
            h('span', {
              className: 'dsh-cm-pill dsh-cm-missing',
              role: 'status',
              title: why,
              'aria-label': why,
            }, '¥?')))
        }

        const totals = totalsOf(usage)
        const segments = segmentsOf(usage, segRef.current)
        const recorded = ledger ? matchSession(ledger, totals) : null
        const recordedParts = recorded && recorded.parts ? recorded.parts : null
        // 「实际」优先用报告里的真账（含历史时段）；没有就用本地分段估算
        const spend = recordedParts && mode === 'actual' ? recordedParts : billOf(segments, totals, price, mode)
        const total = spend.total
        const source = recordedParts ? t('ledgerNote') : t('estimateNote')
        const aria = `${t('cost')} ${money(total)} · ${t(mode)} · ${model || ''}`

        const pill = h('button', {
          type: 'button',
          className: 'dsh-cm-pill',
          'aria-haspopup': 'dialog',
          'aria-expanded': open,
          'aria-label': aria,
          title: aria,
          onClick: (event) => {
            event.stopPropagation()
            setOpen(!open)
          },
        }, h('span', { className: 'dsh-cm-amount' }, money(total)))

        if (!open) return h(React.Fragment, null, styleEl, h('span', { className: 'dsh-cm', ref: rootRef }, pill))

        const row = (label, value, key) => [
          h('dt', { key: 'dt-' + key }, label),
          h('dd', { key: 'dd-' + key }, value),
        ]

        const rows = [
          row(t('input'), exact(totals.input) + ' · ' + money(spend.input), 'input'),
          row(t('cacheRead'), exact(totals.cacheRead) + ' · ' + money(spend.cacheRead), 'cacheRead'),
        ]
        if (totals.cacheWrite > 0) {
          rows.push(row(t('cacheWrite'), exact(totals.cacheWrite) + ' · ' + money(spend.cacheWrite), 'cacheWrite'))
        }
        rows.push(row(t('output'), exact(totals.output) + ' · ' + money(spend.output), 'output'))

        const segment = h('div', { className: 'dsh-cm-seg', role: 'group' },
          ['actual', 'peak', 'offPeak'].map((key) => h('button', {
            key,
            type: 'button',
            'aria-pressed': mode === key,
            onClick: (event) => {
              event.stopPropagation()
              setMode(key)
            },
          }, t(key))))

        const panel = h('div', {
          className: 'dsh-cm-panel',
          role: 'dialog',
          'aria-label': t('cost'),
          // Any click on the panel closes it, so the pill is not the only way out.
          onClick: () => setOpen(false),
        },
          h('div', { className: 'dsh-cm-head' },
            h('strong', null, t('cost')),
            h('span', { title: model || '' },
              (model || '—') + (assumed ? ' · ' + t('assumed') : ''))),
          segment,
          h('dl', { className: 'dsh-cm-rows' }, rows),
          h('div', { className: 'dsh-cm-rule', 'aria-hidden': true }),
          h('dl', { className: 'dsh-cm-rows dsh-cm-total' }, row(t('total'), money(total), 'total')),
          h('div', { className: 'dsh-cm-note' }, source + ' · ' + t('closeHint')),
        )

        return h(React.Fragment, null, styleEl, h('span', { className: 'dsh-cm', ref: rootRef }, pill, panel))
      }
    }

    /**
     * Per-turn price rendered inside the shipped action row (copy / like / branch /
     * usage / time), so it reads as one of the turn's own facts.
     *
     * That row is served by `conversation.chat.assistant-actions`, which hands each
     * entry only the durable message id. The usage the runtime already derived for
     * the turn — uncached input / cache read / cache write / output plus the instant
     * it settled — hangs on the turn's shipped `turn-tail` entry, so the id is
     * resolved back to its turn through the chat snapshot.
     *
     * Everything is defensive: unknown message, missing entry, a host build without
     * that key, or a turn with no usage renders nothing instead of throwing, because
     * a throw inside a slot takes the whole conversation view down.
     */
    /** message id → turn-tail entry; rebuilt whenever the snapshot's turn map changes. */
    const tailIndexes = new WeakMap()
    const tailIndexFor = (turns) => {
      if (!turns || typeof turns.values !== 'function') return null
      const cached = tailIndexes.get(turns)
      if (cached) return cached
      const index = new Map()
      for (const turn of turns.values()) {
        const box = turn && turn.data
        const entry = box && typeof box.get === 'function' ? box.get('turn-tail') : null
        const finalNode = entry && entry.closing && entry.closing.finalNode
        const id = finalNode && finalNode.messageId
        if (id) index.set(id, entry)
      }
      tailIndexes.set(turns, index)
      return index
    }

    const createTurnCost = (t) => {
      // The render body never runs outside this guard: an exception thrown from a
      // slot component unmounts the conversation view, so any surprise degrades to
      // "no chip" instead of "no chat".
      return function TurnCost(props) {
        try {
          return renderTurnCost(h, t, props)
        } catch {
          return null
        }
      }
    }

    const renderTurnCost = (h, t, props) => {
      const messageId = props && props.messageId
      const useChat = props && props.useChat
      if (!messageId || typeof useChat !== 'function') return null
      const data = useChat((snapshot) => {
        const timeline = snapshot && snapshot.timeline
        const index = tailIndexFor(timeline && timeline.turns)
        return index ? index.get(messageId) || null : null
      })
      if (!data) return null
      const usage = data.tokenUsage
      if (!usage) return null

      const totals = {
        input: usage.inputTokens || 0,
        cacheRead: usage.cacheReadTokens || 0,
        cacheWrite: usage.cacheWriteTokens || 0,
        output: usage.outputTokens || 0,
      }
      if (totals.input + totals.cacheRead + totals.cacheWrite + totals.output === 0) return null

      // The route that actually served the turn wins; the session's selection is
      // only a fallback for hosts that omit it.
      let model = null
      try {
        const routes = usage.routes
        if (Array.isArray(routes) && routes.length) model = routes[routes.length - 1].model || null
      } catch {
        model = null
      }
      if (!model) {
        const useProjection = props && props.useProjection
        const selection = useProjection ? useProjection('modelSelection') : undefined
        const selected = selection && (selection.lastUsed || selection.next)
        model = (selected && selected.model) || PRICING.fallbackModel
      }
      const price = priceFor(model)
      if (!price) return null

      const at = typeof data.time === 'number' ? data.time : Date.now()
      const peak = isPeakAt(at)
      const rate = peak ? price.peak : price.offPeak
      const part = (count, unit) => (count * (unit || 0)) / 1e6
      const total = part(totals.input, rate.input) + part(totals.cacheRead, rate.cacheRead)
        + part(totals.cacheWrite, rate.cacheWrite) + part(totals.output, rate.output)

      const aria = t('turnCost') + ' ' + money(total) + ' · ' + model + ' · '
        + (peak ? t('peak') : t('offPeak')) + ' · '
        + t('input') + ' ' + exact(totals.input) + ' · '
        + t('cacheRead') + ' ' + exact(totals.cacheRead) + ' · '
        + t('output') + ' ' + exact(totals.output)

      return h('span', {
        className: 'dsh-cm-turn',
        title: aria,
        'aria-label': aria,
      },
        h('span', { className: 'dsh-cm-turn-label' }, t('turnCost')),
        money(total))
    }


    return {
      inject: ['slots'],
      apply(ctx) {
        const t = bind(ctx)
        const Meter = createMeter(t)
        const TurnCost = createTurnCost(t)
        ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
          name: 'conversation.chat.assistant-actions',
          id: 'cost-meter',
          order: 20,
          label: () => t('turnCost'),
        }, TurnCost))
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'cost',
          order: 3,
          label: () => t('title'),
        }, Meter))
      },
    }
  },
})
