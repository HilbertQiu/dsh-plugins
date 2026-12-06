#!/usr/bin/env node
/**
 * cost-meter 四层测试：vm 编译 → 顶层执行 → factory() → 组件渲染。
 * 客户端 bundle 坏掉会让应用启动失败，所以这四层必须全绿。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const file = path.join(__dirname, 'client.js');
const code = fs.readFileSync(file, 'utf8');

let pass = 0, fail = 0;
const check = (name, ok, detail) => {
  ok ? pass++ : fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || detail === undefined ? '' : ' → ' + detail));
};

// ---------- 1. vm 编译 ----------
let script;
try { script = new vm.Script(code, { filename: file }); check('vm 编译', true) }
catch (e) { check('vm 编译', false, e.message); process.exit(1) }

// ---------- 假时钟 & 迷你 React ----------
let fakeNow = new Date(2026, 10, 19, 10, 0, 0).getTime(); // 2026-11-19 周四 10:00，高峰
const RealDate = Date;
class MockDate extends RealDate {
  constructor(...args) { super(...(args.length ? args : [fakeNow])) }
  static now() { return fakeNow }
}

const makeReact = () => {
  const states = [];
  const effects = [];
  const api = {
    __states: states,
    __idx: 0,
    __reset() { api.__idx = 0; return api },
    __set(i, v) { states[i] = v },
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
    Fragment: Symbol.for('Fragment'),
    useState(init) {
      const i = api.__idx++;
      if (!(i in states)) states[i] = init;
      return [states[i], (v) => { states[i] = typeof v === 'function' ? v(states[i]) : v }];
    },
    useRef(init) {
      const i = api.__idx++;
      if (!(i in states)) states[i] = { current: init };
      return states[i];
    },
    useEffect(fn) {
      const i = api.__idx++;
      if (!(i in effects)) effects[i] = fn;
    },
    __runEffects() {
      effects.forEach((fn, i) => {
        if (typeof fn === 'function') {
          const cleanup = fn();
          if (typeof cleanup === 'function') effects[i] = null;
        }
      });
    },
  };
  return api;
};

const walk = (node, visit) => {
  if (node == null || node === false) return;
  if (Array.isArray(node)) { node.forEach((n) => walk(n, visit)); return }
  if (typeof node !== 'object') return;
  visit(node);
  (node.children || []).forEach((n) => walk(n, visit));
};
const textOf = (node) => {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return textOf(node.children);
};
const byClass = (node, cls) => {
  let found = null;
  walk(node, (n) => { if (!found && n.props && typeof n.props.className === 'string' && n.props.className.split(' ').includes(cls)) found = n });
  return found;
};

// ---------- 2. 顶层执行 ----------
let captured = null;
const sandbox = {
  window: { __ModuleLoader__: { load: (def) => { captured = def } } },
  Date: MockDate,
  console,
  Symbol,
  Math,
  String,
  Number,
  Object,
  Array,
  JSON,
  Set,
  Map,
  WeakMap,
};
sandbox.globalThis = sandbox;
try { script.runInNewContext(sandbox); check('顶层执行', true) }
catch (e) { check('顶层执行', false, e.message); process.exit(1) }

check('捕获到模块定义', Boolean(captured && captured.id === '@local/cost-meter'), captured && captured.id);
check('模块导出 factory', Boolean(captured && typeof captured.factory === 'function'));

// ---------- 3. factory() ----------
const React = makeReact();
let component = null;
const registered = {};
const ctx = {
  get: () => null,
  slots: {
    inject: (_name, cb) => cb(),
    register: (options, Component) => {
      registered[options && options.name] = Component;
      if (options && options.name === 'conversation.composer.dock') component = Component;
    },
  },
};

let mod;
try {
  mod = captured.factory((name) => {
    if (name === 'react') return React;
    throw new Error('unexpected require: ' + name);
  });
  check('factory()', true);
} catch (e) { check('factory()', false, e.stack); process.exit(1) }

check('返回 apply', typeof mod.apply === 'function');
try { mod.apply(ctx); check('apply() 注册组件', typeof component === 'function') }
catch (e) { check('apply() 注册组件', false, e.message); process.exit(1) }
check('注册了消息操作行槽位', typeof registered['conversation.chat.assistant-actions'] === 'function');

// ---------- 4. 组件渲染 ----------
const usage = { uncachedInputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
const props = {
  useProjection: (key) => {
    if (key === 'tokenUsage') return usage;
    if (key === 'modelSelection') return { lastUsed: { model: 'deepseek-flash' } };
    return undefined;
  },
};
const render = () => { React.__reset(); return component(props) };
const pillAmount = (tree) => {
  const el = byClass(tree, 'dsh-cm-amount');
  return el ? textOf(el) : null;
};

// 4a 周四 10:00 首段 1M 输入 → 高峰 ¥2.00
let tree;
try { tree = render(); check('组件渲染（有 usage）', Boolean(tree)) }
catch (e) { check('组件渲染（有 usage）', false, e.stack); process.exit(1) }
check('药丸显示 ¥2.00（周四高峰）', pillAmount(tree) === '¥2.00', pillAmount(tree));

// 4b 时间推到周六 10:00，再增 1M → 这段按空闲 ¥1，合计 ¥3.00
fakeNow = new Date(2026, 10, 21, 10, 0, 0).getTime(); // 2026-11-21 周六
usage.uncachedInputTokens = 2_000_000;
tree = render();
check('药丸显示 ¥3.00（跨峰谷分段计费）', pillAmount(tree) === '¥3.00', pillAmount(tree));

// 4c 切到「全高峰」：整份 2M × ¥2 = ¥4.00
React.__set(1, 'peak');           // 第 1 个 useState 是 mode
tree = render();
check('全高峰 ¥4.00', pillAmount(tree) === '¥4.00', pillAmount(tree));

// 4d 切到「全空闲」：2M × ¥1 = ¥2.00
React.__set(1, 'offPeak');
tree = render();
check('全空闲 ¥2.00', pillAmount(tree) === '¥2.00', pillAmount(tree));

// 4e 打开面板，行数与合计存在
React.__set(1, 'actual');
React.__set(0, true);             // 第 0 个 useState 是 open
tree = render();
const panel = byClass(tree, 'dsh-cm-panel');
check('面板渲染', Boolean(panel));
check('合计行 ¥3.00', textOf(byClass(tree, 'dsh-cm-total')) === '合计¥3.00', textOf(byClass(tree, 'dsh-cm-total')));
const segButtons = [];
walk(tree, (n) => { if (n.type === 'button' && n.props && n.props['aria-pressed'] !== undefined) segButtons.push(textOf(n)) });
check('三个时段按钮', segButtons.join('/') === '实际/高峰/空闲', segButtons.join('/'));

// 4f 国庆当天（10/1 周四 10:00）首段 1M → 节假日按空闲 ¥1.00
const fresh = makeReact();
delete require.cache[require.resolve(__filename)];
let comp2 = null;
const mod2 = (() => {
  let cap = null;
  const sandbox2 = { window: { __ModuleLoader__: { load: (d) => { cap = d } } }, Date: MockDate, console, Symbol, Math, String, Number, Object, Array, JSON, Set, Map, WeakMap };
  sandbox2.globalThis = sandbox2;
  new vm.Script(code, { filename: file }).runInNewContext(sandbox2);
  return cap.factory((n) => { if (n === 'react') return fresh; throw new Error('unexpected require: ' + n) });
})();
mod2.apply({ get: () => null, slots: { inject: (_n, cb) => cb(), register: (_s, C) => { comp2 = C } } });

fakeNow = new Date(2026, 9, 1, 10, 0, 0).getTime(); // 2026-10-01 国庆
const u2 = { uncachedInputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
fresh.__reset();
const t2 = comp2({ useProjection: (k) => (k === 'tokenUsage' ? u2 : { lastUsed: { model: 'deepseek-flash' } }) });
check('国庆 10/1 按空闲 ¥1.00', pillAmount(t2) === '¥1.00', pillAmount(t2));

// 4g 调休补班日 10/10（周六）首段 1M → 按工作日高峰 ¥2.00
fakeNow = new Date(2026, 9, 10, 10, 0, 0).getTime(); // 2026-10-10 周六补班
const fresh2 = makeReact();
let comp3 = null;
const mod3 = (() => {
  let cap = null;
  const sandbox3 = { window: { __ModuleLoader__: { load: (d) => { cap = d } } }, Date: MockDate, console, Symbol, Math, String, Number, Object, Array, JSON, Set, Map, WeakMap };
  sandbox3.globalThis = sandbox3;
  new vm.Script(code, { filename: file }).runInNewContext(sandbox3);
  return cap.factory((n) => { if (n === 'react') return fresh2; throw new Error('unexpected require: ' + n) });
})();
let comp3b = null;
mod3.apply({ get: () => null, slots: { inject: (_n, cb) => cb(), register: (_s, C) => { comp3b = C } } });
const u3 = { uncachedInputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
fresh2.__reset();
const t3 = comp3b({ useProjection: (k) => (k === 'tokenUsage' ? u3 : { lastUsed: { model: 'deepseek-flash' } }) });
check('补班 10/10 按高峰 ¥2.00', pillAmount(t3) === '¥2.00', pillAmount(t3));

// ---------- 4h 消息操作行里的本轮费用 ----------
// 槽位只给 messageId，插件用 useChat 快照把 id 找回它那一轮的 turn-tail 条目。
const TurnCost = registered['conversation.chat.assistant-actions'];
const turnUsage = (over) => ({
  inputTokens: 1_000_000, outputTokens: 100_000, cacheReadTokens: 0, cacheWriteTokens: 0,
  totalTokens: 1_100_000, routes: [{ provider: 'deepseek', model: 'deepseek-flash' }], ...over,
});
const tailOf = (messageId, over) => ({
  time: new Date(2026, 10, 19, 10, 0, 0).getTime(), // 周四 10:00 高峰
  tokenUsage: turnUsage(over),
  closing: { finalNode: { messageId } },
});
const actionProps = (messageId, tail) => {
  const turns = new Map();
  turns.set(1, { data: new Map(tail === undefined || tail === null ? [] : [['turn-tail', tail]]) });
  const snapshot = { timeline: { turns } };
  return {
    messageId,
    useChat: (selector) => selector(snapshot),
    useProjection: (key) => (key === 'modelSelection' ? { lastUsed: { model: 'deepseek-flash' } } : undefined),
  };
};
const turnText = (tree) => (tree === null || tree === undefined ? null : textOf(tree));

// 1M×2 + 0.1M×8 = 2.00 + 0.80
const peakTurn = TurnCost(actionProps('m1', tailOf('m1')));
check('轮尾峰值 ¥2.80', turnText(peakTurn) === '本轮¥2.80', turnText(peakTurn));

const offTurn = TurnCost(actionProps('m1', { ...tailOf('m1'), time: new Date(2026, 10, 19, 22, 0, 0).getTime() }));
check('轮尾空闲 ¥1.40', turnText(offTurn) === '本轮¥1.40', turnText(offTurn));

const holidayTurn = TurnCost(actionProps('m1', { ...tailOf('m1'), time: new Date(2026, 9, 1, 10, 0, 0).getTime() }));
check('轮尾节假日按空闲 ¥1.40', turnText(holidayTurn) === '本轮¥1.40', turnText(holidayTurn));

const cacheTurn = TurnCost(actionProps('m1', tailOf('m1', {
  inputTokens: 0, outputTokens: 0, cacheReadTokens: 10_000_000, totalTokens: 10_000_000,
})));
// 10M×0.04 = 0.40
check('轮尾只算缓存读 ¥0.40', turnText(cacheTurn) === '本轮¥0.40', turnText(cacheTurn));

check('别的消息 id 不显示别人的钱', TurnCost(actionProps('m2', tailOf('m1'))) === null);
check('没有这一轮时留白', TurnCost(actionProps('m1', null)) === null);
check('usage 为空时不渲染', TurnCost(actionProps('m1', { time: Date.now(), closing: { finalNode: { messageId: 'm1' } } })) === null);
check('全零 usage 不渲染', TurnCost(actionProps('m1', tailOf('m1', {
  inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
}))) === null);

let boomOk = false;
try {
  boomOk = TurnCost({
    messageId: 'm1',
    useChat: (selector) => selector({ timeline: { turns: new Map([[1, { data: { get() { throw new Error('boom') } } }]]) } }),
  }) === null;
} catch { boomOk = false }
check('读取抛错时返回 null 而不是抛出', boomOk);

// ---------- 5. 账本命中（走 fetch）与回退 ----------
const makeInstance = (fetchImpl) => {
  const react = makeReact();
  let comp = null;
  let captured = null;
  const sandbox = { window: { __ModuleLoader__: { load: (d) => { captured = d } } }, Date: MockDate, console, Symbol, Math, String, Number, Object, Array, JSON, Set, Map, WeakMap };
  sandbox.globalThis = sandbox;
  if (fetchImpl) sandbox.fetch = fetchImpl;
  new vm.Script(code, { filename: file }).runInNewContext(sandbox);
  const mod = captured.factory((n) => { if (n === 'react') return react; throw new Error('unexpected require: ' + n) });
  mod.apply({ get: () => null, slots: { inject: (_n, cb) => cb(), register: (_s, C) => { comp = C } } });
  return {
    react,
    render: (u) => {
      react.__reset();
      return comp({ useProjection: (k) => (k === 'tokenUsage' ? u : { lastUsed: { model: 'deepseek-flash' } }) });
    },
  };
};

const LEDGER_USAGE = { uncachedInputTokens: 305083, outputTokens: 371575, cacheReadTokens: 163930488, cacheWriteTokens: 0 };
const LEDGER_DATA = {
  sessions: [{
    id: 'session-x', cache: 163930488, output: 371575, input: 305083, calls: 480,
    costMixed: 7.919501, costOff: 5.07, costPeak: 10.14,
    parts: { input: 0.454837, cacheRead: 5.110484, cacheWrite: 0, output: 2.35418, total: 7.919501 },
  }],
};

(async () => {
  fakeNow = new Date(2026, 10, 20, 22, 36).getTime(); // 空闲段
  const hit = makeInstance(() => Promise.resolve({ ok: true, json: () => Promise.resolve(LEDGER_DATA) }));
  let t = hit.render(LEDGER_USAGE);
  check('账本到达前退回估算（¥5.07）', pillAmount(t) === '¥5.07', pillAmount(t));
  hit.react.__runEffects();
  await new Promise((r) => setTimeout(r, 10));
  t = hit.render(LEDGER_USAGE);
  check('账本命中后显示真实 ¥7.92', pillAmount(t) === '¥7.92', pillAmount(t));
  hit.react.__set(1, 'peak');
  t = hit.render(LEDGER_USAGE);
  check('账本命中时切高峰仍按整份价 ¥10.14', pillAmount(t) === '¥10.14', pillAmount(t));

  const miss = makeInstance(() => Promise.reject(new Error('offline')));
  let tm = miss.render(LEDGER_USAGE);
  check('请求失败时不崩、继续用估算', pillAmount(tm) === '¥5.07', pillAmount(tm));
  miss.react.__runEffects();
  await new Promise((r) => setTimeout(r, 10));
  tm = miss.render(LEDGER_USAGE);
  check('失败后仍是估算值', pillAmount(tm) === '¥5.07', pillAmount(tm));

  const nofetch = makeInstance(null);
  const tn = nofetch.render(LEDGER_USAGE);
  check('环境没有 fetch 时不崩', pillAmount(tn) === '¥5.07', pillAmount(tn));

  console.log('\n' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
