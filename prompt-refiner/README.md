# prompt-refiner

Turns a user's own draft into an explicit instruction without rewriting it.

## Tools

- `refine_prompt({ text })` — proposes verbatim replacements. Every proposal must quote a substring
  that already exists in the draft, so there is nowhere for an invented requirement to live.
- `apply_refinements({ token, accepted })` — applies exactly the change indices the user approved.
  Indices that no longer match the draft are skipped and reported, never forced.

## Contract

- The agent shows every proposal to the user and gets explicit approval before applying anything.
- An empty `accepted` means the user rejected everything: nothing is applied, nothing is kept.
- Tokens live in the host process only, so a restart drops them.
