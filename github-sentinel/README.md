# github-sentinel

Reviews every `mcp__github__*` result before the model reads it.

## How it decides

1. Cheap signatures scan the text the model would see: content blocks, embedded resource text and
   the canonical `value`.
2. A signature hit pays for one narrow judge call, which only supplies the reason.
3. The whole result is **blocked**; the model gets a short notice instead of the payload.

Blocking rather than sanitising is deliberate. A post-execute decision can replace either the
content or the canonical value but not both, and for MCP tools the value is what programmatic
callers read, so an "untrusted envelope" would still hand over the raw text.

## Settings

`mode: "suspicious"` (default) scans only after a signature hits; `"always"` scans every result.
`judgeMaxChars` caps what the judge reads (default 8000).

## Cost

Benign documents that merely discuss prompt injection are blocked too. That is the accepted trade:
ask the user to paste the part you need.
