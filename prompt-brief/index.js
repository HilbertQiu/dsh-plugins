/**
 * Briefing a generative task: propose plans, let the user choose, compose.
 *
 *   brief_task         — the agent proposes plans and open decisions
 *   compose_prompt     — writes the final prompt from the chosen plan and options
 */
import { buildBriefMessages, buildComposeMessages, parseBrief } from './brief.js'

export const inject = ['tools']

const MAX_BRIEFS = 20
const briefs = new Map()
const text = (value) => [{ type: 'text', text: value }]
const json = (value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }]

function remember(entry) {
  const token = `bp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  briefs.set(token, entry)
  while (briefs.size > MAX_BRIEFS) briefs.delete(briefs.keys().next().value)
  return token
}

/** One model call: either the brief JSON or the composed prompt. */
async function runModel(ctx, agent, system, prompt, signal, maxTokens) {
  const llm = ctx.get('llm')
  if (!llm) return { ok: false, reason: '这个组合里没有模型服务' }
  // A fresh session has no request envelope yet; use the agent default instead.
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

  let reply = ''
  let finish = null
  try {
    const stream = llm.stream({
      provider: route.provider,
      model: route.model,
      system,
      messages: [{ role: 'user', content: text(prompt) }],
      temperature: 0.4,
      maxTokens: maxTokens ?? 1200,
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
  return { ok: true, reply }
}

async function makeBrief(ctx, agent, task, signal, domain) {
  const body = String(task ?? '').trim()
  if (!body) return { ok: false, reason: '任务描述是空的' }
  const { system, prompt } = buildBriefMessages(body, domain)
  const model = await runModel(ctx, agent, system, prompt, signal, 2600)
  if (!model.ok) return model
  const parsed = parseBrief(model.reply)
  if (!parsed.ok) return { ok: false, reason: parsed.reason, raw: model.reply.slice(0, 600) }
  return { ok: true, task: body, plans: parsed.plans, decisions: parsed.decisions, token: remember({ task: body, ...parsed }) }
}

export function apply(ctx) {

  ctx.effect(() => ctx.tools.register({
    name: 'brief_task',
    description: [
      'Before a generative or underspecified task, propose 2-4 genuinely different plans plus the decisions the user must make.',
      'Call it when the user asks for something whose output shape is undecided, then present the plans and options to the user with ask_user_question.',
      'It only proposes; nothing is generated until the user chooses and compose_prompt runs.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['task'],
      properties: {
        task: { type: 'string', description: 'What the user asked for, in their own words.' },
        domain: {
          type: 'string',
          enum: ['generic', 'music-video'],
          description: 'Pass music-video when the task is a song/lyrics video, to ask the dimensions that matter there.',
        },
      },
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => json(v) },
    async execute(args, exec) {
      return makeBrief(ctx, exec?.agent, args?.task, exec.signal, args?.domain)
    },
  }), 'prompt-brief:brief')

  ctx.effect(() => ctx.tools.register({
    name: 'compose_prompt',
    description: [
      'Write the final generation prompt from a brief token, the chosen plan id, and the user\'s choices.',
      'Pass only the options the user actually selected; anything not passed is omitted from the prompt.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['token', 'planId', 'choices'],
      properties: {
        token: { type: 'string', description: 'Token returned by brief_task.' },
        planId: { type: 'string', description: 'id of the plan the user chose.' },
        choices: {
          type: 'array',
          description: 'One entry per decision the user answered. Omit unanswered decisions.',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['decisionId', 'label'],
            properties: {
              decisionId: { type: 'string' },
              label: { type: 'string', description: 'Exact option label the user picked.' },
            },
          },
        },
      },
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => json(v) },
    async execute(args, exec) {
      const entry = briefs.get(String(args?.token ?? ''))
      if (!entry) throw new Error('unknown or expired brief token; call brief_task again')
      const plan = entry.plans.find((candidate) => candidate.id === String(args?.planId ?? ''))
      if (!plan) throw new Error(`no plan with id "${args?.planId}"`)

      const chosen = []
      for (const choice of Array.isArray(args?.choices) ? args.choices : []) {
        const decision = entry.decisions.find((candidate) => candidate.id === String(choice?.decisionId ?? ''))
        if (!decision) continue
        const option = decision.options.find((candidate) => candidate.label === String(choice?.label ?? ''))
        if (!option) continue
        chosen.push({ question: decision.question, label: option.label, description: option.description })
      }

      const { system, prompt } = buildComposeMessages(entry.task, plan, chosen)
      const model = await runModel(ctx, exec?.agent, system, prompt, exec.signal, 1600)
      if (!model.ok) return { ok: false, reason: model.reason }
      return {
        ok: true,
        prompt: model.reply.trim(),
        plan: plan.id,
        usedChoices: chosen.map((choice) => `${choice.question}=${choice.label}`),
        omittedDecisions: entry.decisions
          .filter((decision) => !chosen.some((choice) => choice.question === decision.question))
          .map((decision) => decision.id),
      }
    },
  }), 'prompt-brief:compose')
}
