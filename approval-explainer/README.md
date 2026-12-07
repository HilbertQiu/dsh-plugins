# approval-explainer

A steps panel inside the approval dialog that spells out what a command is about to do.

- Client-only bundle; the host half is an empty `apply()`.
- Renders on `conversation.approval.detail`. That slot is **single**, so this entry replaces the
  shipped `ApprovalCommand` row (the raw command is still shown inside the panel it adds).

## Not installed by default

It was removed from the profile after an unexplained client crash and the root cause was never
found, so the source stays here as the only copy.

If you reinstall it: a broken client bundle stops the app from booting. Run the four checks first
(compile → top-level execution → `factory()` → render), and remember that "reload UI" reboots into
the bundle the host cached, so quit and reopen after any change.
