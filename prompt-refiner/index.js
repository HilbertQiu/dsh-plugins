/**
 * Explicit-instruction rewriting, reachable two ways:
 *
 *   refine_prompt      — a tool, called by the agent on the user's behalf
 *   apply_refinements  — applies exactly the indices the user approved
 *
 * The model may only propose verbatim replacements of text already present, so
 * an unapproved addition has nowhere to live.
 */
import { applyChanges, buildMessages, parseChanges, validateChanges } from './refine.js'

export const inject = ['tools']

const MAX_PROPOSALS = 20
const proposals = new Map()

function remember(entry) {
  const token = `rp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  proposals.set(token, entry)
  while (proposals.size > MAX_PROPOSALS) {
    const oldest = proposals.keys().next().value
    proposals.delete(oldest)
  }
  return token
}

const text = (value) => [{ type: 'text', text: value }]
const json = (value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }]

/** One model call, shared by the command and the tool. */
async function runDraft(ctx, agent, draft, signal) {
  const body = String(draft ?? '')
  if (!body.trim()) return { ok: false, reason: '草稿是空的' }

  const llm = ctx.get('llm')
  if (!llm) return { ok: false, reason: '这个组合里没有模型服务' }

  // A fresh session has no request envelope yet; fall back to the agent default
  // so the command works before the first turn.
  const sessions = ctx.get('sessions')
  const session = sessions?.get(agent?.id)
  const envelope = session?.requestContext?.()
  const fallback = ctx.get('agentDefaultModel')?.currentSelection?.()
  const route = envelope?.provider && envelope?.model
    ? { provider: envelope.provider, model: envelope.model }
    : fallback?.provider && fallback?.model
      ? { provider: fallback.provider, model: fallback.model }
      : null
  if (!route) return { ok: false, reason: '拿不到模型路由（会话和默认模型都没给）' }

  const { system, prompt } = buildMessages(body)
  let reply = ''
  let finish = null
  try {
    const stream = llm.stream({
      provider: route.provider,
      model: route.model,
      system,
      messages: [{ role: 'user', content: text(prompt) }],
      temperature: 0,
      maxTokens: 1200,
      signal,
    })
    for await (const chunk of stream) {
      if (chunk?.type === 'text-delta') reply += chunk.text
      else if (chunk?.type === 'block-end' && chunk.block?.type === 'text') reply += chunk.block.text
      else if (chunk?.type === 'finish') finish = chunk.reason
    }
  } catch (error) {
    return { ok: false, reason: `模型调用失败：${String(error?.message ?? error).slice(0, 200)}` }
  }

  if (finish && finish.kind === 'error') {
    const failure = finish.failure ?? {}
    const parts = [failure.code, failure.message].filter((part) => part !== undefined && part !== '')
    return { ok: false, reason: `模型调用失败：${parts.join(' / ') || 'unknown'}` }
  }
  if (!reply.trim()) return { ok: false, reason: '模型没有返回文本' }

  const parsed = parseChanges(reply)
  if (!parsed.ok) return { ok: false, reason: parsed.reason, raw: reply.slice(0, 600) }
  if (parsed.changes.length === 0) return { ok: true, changes: [], draft: body }

  const unanchored = validateChanges(body, parsed.changes).map((entry) => ({ index: entry.index, problem: entry.problem }))
  const token = remember({ draft: body, changes: parsed.changes, created: Date.now() })

  return {
    ok: true,
    token,
    draft: body,
    changes: parsed.changes.map((change, index) => ({ index, ...change })),
    unanchored,
  }
}

export function apply(ctx) {

  ctx.effect(() => ctx.tools.register({
    name: 'refine_prompt',
    description: [
      'Turn the user\'s own wording into an explicit instruction by proposing verbatim replacements.',
      'It never rewrites the whole text and never adds requirements: every proposal must quote a substring that already exists in the draft.',
      'ALWAYS show the returned changes to the user (before -> after plus rationale) and get explicit approval with ask_user_question (multi_select) before calling apply_refinements.',
      'Do not apply anything the user did not select, and do not use this to expand the task.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['text'],
      properties: {
        text: { type: 'string', description: 'The user\'s draft, verbatim. Do not pre-clean or translate it.' },
      },
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => json(v) },
    async execute(args, exec) {
      const result = await runDraft(ctx, exec?.agent, args?.text, exec.signal)
      if (!result.ok) return { ok: false, reason: result.reason, raw: result.raw }
      if (result.changes.length === 0) return { ok: true, changes: [], note: 'the draft is already explicit; nothing to change' }
      return {
        ok: true,
        token: result.token,
        draft: result.draft,
        changes: result.changes,
        unanchored: result.unanchored,
        note: result.unanchored.length > 0
          ? 'Changes listed in unanchored do not match the draft exactly; present them separately and never apply them.'
          : 'Ask the user which indices to apply.',
      }
    },
  }), 'prompt-refiner:refine')

  ctx.effect(() => ctx.tools.register({
    name: 'apply_refinements',
    description: [
      'Apply the refinements the user approved, by index, from a previous refine_prompt token.',
      'Call it only after the user selected specific indices. It applies exactly those and reports which anchored successfully.',
      'Indices that no longer match the draft are skipped and reported, never forced.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['token', 'accepted'],
      properties: {
        token: { type: 'string', description: 'Token returned by refine_prompt.' },
        accepted: {
          type: 'array',
          items: { type: 'integer' },
          description: 'Exact change indices the user approved. Use [] when they rejected everything.',
        },
      },
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => json(v) },
    async execute(args) {
      const entry = proposals.get(String(args?.token ?? ''))
      if (!entry) throw new Error('unknown or expired token; call refine_prompt again')
      const accepted = Array.isArray(args?.accepted) ? args.accepted : []
      const outcome = applyChanges(entry.draft, entry.changes, accepted)
      return { text: outcome.result, applied: outcome.applied, skipped: outcome.skipped, changed: outcome.changed }
    },
  }), 'prompt-refiner:apply')
}
