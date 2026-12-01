window.__ModuleLoader__.load({
  id: '@local/reload-ui',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const EN = { 'reload': 'Reload interface', 'reloading': 'Reloading…' }
    const ZH = { 'reload': '重新加载界面', 'reloading': '正在重新加载…' }

    const CSS = `
.dsh-rl{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:28px;min-width:28px;padding:0 6px;
  border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;
  font:inherit;font-size:12px;line-height:16px}
.dsh-rl:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dsh-rl:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dsh-rl[data-busy="true"]{opacity:.5;pointer-events:none}
.dsh-rl-label{white-space:nowrap}
`

    const bind = (ctx) => {
      const locale = ctx.get && ctx.get('locale')
      if (!locale || typeof locale.bind !== 'function') return (key) => ZH[key] || EN[key] || key
      try {
        if (typeof locale.register === 'function') {
          locale.register('reload-ui', 'en', EN)
          locale.register('reload-ui', 'zh', ZH)
        }
        return locale.bind('reload-ui')
      } catch {
        return (key) => ZH[key] || EN[key] || key
      }
    }

    const createAction = (t) => {
      return function ReloadAction(props) {
        const [busy, setBusy] = React.useState(false)
        const wide = Boolean(props && props.wide)

        const onClick = () => {
          if (busy) return
          setBusy(true)
          // Reloads the renderer only; the Host process and any running turn survive.
          location.reload()
        }

        return h(React.Fragment, null,
          h('style', { key: 'dsh-rl-style' }, CSS),
          h('button', {
            type: 'button',
            className: 'dsh-rl',
            title: t('reload'),
            'aria-label': t('reload'),
            'data-busy': busy,
            onClick,
          },
            h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': true },
              h('path', {
                d: 'M13.5 8a5.5 5.5 0 1 1-1.6-3.9',
                fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round',
              }),
              h('path', {
                d: 'M12.4 1.8v3.2H9.2',
                fill: 'none', stroke: 'currentColor', strokeWidth: 1.6,
                strokeLinecap: 'round', strokeLinejoin: 'round',
              })),
            wide && h('span', { className: 'dsh-rl-label' }, t('reload'))),
        )
      }
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const t = bind(ctx)
        const Action = createAction(t)
        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'reload-ui',
          order: 10,
          label: () => t('reload'),
        }, Action))
      },
    }
  },
})
