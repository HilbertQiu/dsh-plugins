/**
 * Anchored rewriting: the model may only propose verbatim replacements of text
 * that already exists in the user's draft.
 *
 * That is the whole safety property. There is no "full rewritten text" field,
 * so an unanchored addition has nowhere to live: every character of the result
 * either came from the draft or belongs to one replacement the user can reject.
 */

const KINDS = new Set(['clarify', 'structure', 'imperative', 'ambiguity', 'typo', 'wording'])

/** Ask for changes only — never for a rewritten document. */
export function buildMessages(text) {
  return {
    system: [
      'You make a user\'s request to a coding agent explicit. You do not add requirements.',
      '',
      'Output ONLY a JSON array of replacements, no prose:',
      '[{"before":"...","after":"...","kind":"clarify|structure|imperative|ambiguity|typo|wording","rationale":"<=80 chars"}]',
      '',
      'Rules, in priority order:',
      '1. "before" MUST be an exact, verbatim substring of the draft. Copy it character for character.',
      '2. Each "before" must occur exactly once in the draft. Extend it with surrounding words if needed.',
      '3. "after" may only rephrase, reorder, or make explicit what "before" already says.',
      '   Never introduce a new requirement, file, tool, format, deadline, or constraint.',
      '4. If the draft is ambiguous, do NOT invent an answer. Leave it and let the user decide.',
      '5. If the draft only needs wording that is already clear, return [].',
      '6. Keep the draft\'s language. Do not translate.',
      '',
      'Good: "帮我看看这个" -> "检查下面这个文件并说明它做了什么" is NOT allowed (adds a file and an outcome).',
      'Good: "给我改一下那个函数" -> "修改那个函数" (removes vagueness, adds nothing).',
    ].join('\n'),
    prompt: `Draft:\n<<<BEGIN>>>\n${text}\n<<<END>>>`,
  }
}

/** First complete JSON array in the reply, matched by brackets and strings. */
function firstJsonArray(input) {
  const start = input.indexOf('[')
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
    else if (char === '[') depth += 1
    else if (char === ']') {
      depth -= 1
      if (depth === 0) return input.slice(start, index + 1)
    }
  }
  return null
}

/** Pull the first JSON array out of a reply that may carry fences or prose. */
export function parseChanges(raw) {
  const input = String(raw ?? '')
  const body = firstJsonArray(input)
  if (body === null) return { ok: false, reason: 'reply contained no complete JSON array' }
  let parsed
  try {
    parsed = JSON.parse(body)
  } catch {
    return { ok: false, reason: 'reply was not valid JSON' }
  }
  if (!Array.isArray(parsed)) return { ok: false, reason: 'reply was not a JSON array' }

  const changes = []
  const seen = new Set()
  for (const [index, entry] of parsed.entries()) {
    if (!entry || typeof entry !== 'object') {
      return { ok: false, reason: `change ${index} is not an object` }
    }
    const before = typeof entry.before === 'string' ? entry.before : ''
    const after = typeof entry.after === 'string' ? entry.after : null
    if (before.length === 0) return { ok: false, reason: `change ${index} has an empty "before"` }
    if (after === null) return { ok: false, reason: `change ${index} has no "after"` }
    const key = `${before}\u0000${after}`
    if (seen.has(key)) continue
    seen.add(key)
    changes.push({
      before,
      after,
      kind: KINDS.has(entry.kind) ? entry.kind : 'wording',
      rationale: String(entry.rationale ?? '').slice(0, 160),
    })
  }
  return { ok: true, changes }
}

/**
 * Apply the accepted changes in order and report anything that no longer
 * anchors. Unaccepted changes are ignored, never applied silently.
 *
 * @param text - the original draft.
 * @param changes - proposed changes, in proposal order.
 * @param accepted - indices to apply; `null` means all.
 */
export function applyChanges(text, changes, accepted = null) {
  const draft = String(text ?? '')
  const keep = accepted === null ? changes.map((_, index) => index) : accepted
  const chosen = new Set(keep.filter((index) => Number.isInteger(index) && index >= 0 && index < changes.length))

  let current = draft
  const applied = []
  const skipped = []

  for (const [index, change] of changes.entries()) {
    if (!chosen.has(index)) {
      skipped.push(index)
      continue
    }
    const first = current.indexOf(change.before)
    const second = first < 0 ? -1 : current.indexOf(change.before, first + change.before.length)
    if (first < 0) {
      skipped.push(index)
      continue
    }
    if (second >= 0) {
      // Ambiguous anchor: applying it would be a guess about which occurrence.
      skipped.push(index)
      continue
    }
    current = current.slice(0, first) + change.after + current.slice(first + change.before.length)
    applied.push(index)
  }

  return { result: current, applied, skipped, changed: current !== draft }
}

/** Every change must anchor exactly once against the untouched draft. */
export function validateChanges(text, changes) {
  const draft = String(text ?? '')
  const problems = []
  for (const [index, change] of changes.entries()) {
    const first = draft.indexOf(change.before)
    if (first < 0) {
      problems.push({ index, problem: 'not found in draft' })
      continue
    }
    if (draft.indexOf(change.before, first + change.before.length) >= 0) {
      problems.push({ index, problem: 'occurs more than once' })
    }
  }
  return problems
}
