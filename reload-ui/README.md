# reload-ui

A "reload UI" button pinned to the bottom of the sidebar, for when the conversation view gets stuck.

## What it does

Clicking it calls `location.reload()` in the renderer. Nothing on the host side restarts: the web
client boots again from the assets the host is already serving.

- Client-only bundle: `index.js` is an empty `apply()`, all of the code lives in `client.js`.
- The button registers on the sidebar slot, so it goes away with the rest of the sidebar.

## Limits

A reload is a full web boot. If the host has cached an older client bundle you reload *into* that
older bundle, which is why changing a plugin's files needs a full quit and reopen instead.
