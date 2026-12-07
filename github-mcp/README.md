# github-mcp

Connection config for GitHub's hosted MCP server. Nothing runs locally: the client opens an HTTPS
stream to `https://api.githubcopilot.com/mcp/`.

## Config

- `Authorization: 'Bearer <PASTE_PAT_IN_PROFILE_PATCH>'` is a placeholder on purpose. The real PAT is
  supplied by an override row in the profile patch (`~/.dsh/profiles/desktop/cordis.patch.yml`,
  mode 600), which lives outside this repository.
- `X-MCP-Readonly: 'true'` and `X-MCP-Lockdown: 'true'` keep the server on its read-only toolset.
- `failOnStartupError: true`: a missing or expired PAT fails visibly instead of quietly dropping the
  GitHub tools.

## Token

A fine-grained PAT is enough: public repositories, read-only, no scopes. Nothing in this bundle can
write to GitHub.
