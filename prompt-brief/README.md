# prompt-brief

Briefs a generative task before anything is generated.

## Tools

- `brief_task({ task, domain? })` — returns 2–4 genuinely different plans plus the decisions the user
  has to make. `domain: "music-video"` asks the dimensions that matter for a song or lyrics video.
- `compose_prompt({ token, planId, choices })` — writes the final prompt from the brief, the chosen
  plan and the options the user actually picked.

## Contract

- Nothing is generated until the user chooses; the tool only proposes.
- Options the user did not select must not be passed: they are omitted, not defaulted.
- Briefs live in memory (the last 20 per host process); a restart invalidates the token.
