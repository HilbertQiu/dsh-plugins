/**
 * Briefing: turn a bare task into a few concrete plans plus the decisions the
 * user has to make, then compose the final prompt from what they picked.
 *
 * The split matters. Step one may propose freely — that is the point — but
 * nothing it proposes reaches the prompt unless the user selected it in step
 * two, which composes only from the chosen plan and the chosen options.
 */

const PLAN_LIMIT = 4
const DECISION_LIMIT = 6

const DOMAIN_HINTS = {
  'music-video': [
    'This is a music video. Also consider these dimensions when they matter:',
    'beat/卡点: cut on beat vs continuous motion; where the climax lands',
    'lyrics timing: existing LRC/SRT timeline vs generated alignment vs none',
    'length: full song vs a 15-60s excerpt',
    'visual source: AI-generated shots vs existing footage vs motion graphics',
    'lyric treatment: karaoke word-by-word, line-by-line, kinetic typography',
    'audio: which vocal/backing layers stay audible under the video',
  ].join('\n'),
}

export function buildBriefMessages(task, domain) {
  const hint = DOMAIN_HINTS[domain]
  return {
    system: [
      'You brief a user before a generative task, so they do not have to know what to specify.',
      '',
      'Output ONLY JSON:',
      '{"plans":[{"id":"a","title":"<=6 words","summary":"<=120 chars","tradeoff":"<=80 chars"}],',
      ' "decisions":[{"id":"style","question":"<=40 chars","options":[{"label":"<=4 words","description":"<=40 chars"}]}]}',
      '',
      'Rules:',
      '- 2-4 plans, genuinely different approaches — not adjectives on one approach.',
      '- Be compact: this must fit in one reply. Do not explain outside the JSON.',
      '- 2-6 decisions, each with 2-4 mutually exclusive options.',
      '- Ask only what materially changes the output. Skip anything inferable from the task.',
      '- Mark your recommendation by putting the option you would pick FIRST.',
      '- Write in the task\'s language.',
      ...(hint === undefined ? [] : ['', hint]),
    ].join('\n'),
    prompt: `Task:\n<<<BEGIN>>>\n${task}\n<<<END>>>`,
  }
}

export function buildComposeMessages(task, plan, choices) {
  const chosen = choices.map((entry) => `- ${entry.question}: ${entry.label}${entry.description ? ` (${entry.description})` : ''}`).join('\n')
  return {
    system: [
      'Write the final generation prompt from an approved plan and approved choices.',
      'Use every choice exactly as given; add nothing the plan and choices do not support.',
      'Specific, self-contained, no preamble, no explanation — output the prompt only.',
      'Write in the task\'s language.',
    ].join('\n'),
    prompt: [
      `Task: ${task}`,
      `Plan: ${plan.title} — ${plan.summary}`,
      chosen ? `Choices:\n${chosen}` : 'Choices: none',
    ].join('\n'),
  }
}

function firstJsonObject(input) {
  const start = String(input ?? '').indexOf('{')
  if (start < 0) return null
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < input.length; index++) {
    const char = input[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return input.slice(start, index + 1)
    }
  }
  return null
}

const str = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

export function parseBrief(raw) {
  const body = firstJsonObject(raw)
  if (body === null) return { ok: false, reason: 'reply contained no complete JSON object (likely truncated)' }
  let parsed
  try {
    parsed = JSON.parse(body)
  } catch {
    return { ok: false, reason: 'reply was not valid JSON' }
  }

  const plans = Array.isArray(parsed?.plans) ? parsed.plans.slice(0, PLAN_LIMIT) : []
  const decisions = Array.isArray(parsed?.decisions) ? parsed.decisions.slice(0, DECISION_LIMIT) : []
  if (plans.length === 0) return { ok: false, reason: 'no plans proposed' }

  const cleanPlans = plans.map((plan, index) => ({
    id: str(plan?.id, 24) || `plan-${index + 1}`,
    title: str(plan?.title, 60) || `方案 ${index + 1}`,
    summary: str(plan?.summary, 200),
    tradeoff: str(plan?.tradeoff, 160),
  }))

  const cleanDecisions = []
  for (const [index, decision] of decisions.entries()) {
    const options = Array.isArray(decision?.options) ? decision.options.slice(0, 4) : []
    const cleanOptions = options
      .map((option) => ({ label: str(option?.label, 40), description: str(option?.description, 80) }))
      .filter((option) => option.label.length > 0)
    if (cleanOptions.length < 2) continue
    cleanDecisions.push({
      id: str(decision?.id, 24) || `decision-${index + 1}`,
      question: str(decision?.question, 80) || `选项 ${index + 1}`,
      options: cleanOptions,
    })
  }

  return { ok: true, plans: cleanPlans, decisions: cleanDecisions }
}
