# Hanab Live → BG Stats bridge

This Cloudflare Worker turns a public Hanab Live game ID into a BG Stats import
URL. It does not store games, require authentication, or use a database.

## Development

```sh
bun install
bun run typecheck
bun run test
bun run dev
```

Try the local endpoint with a saved game ID:

```text
http://localhost:8787/import/12345
```

## Deployment

```sh
bun run deploy
```

## GitHub deployment

The `Deploy Worker` workflow runs on pushes to `main` and can also be started manually.

Add these repository secrets in GitHub:

- `CLOUDFLARE_API_TOKEN`: API token with permission to edit Workers.
- `CLOUDFLARE_ACCOUNT_ID`: Cloudflare account ID that owns the Worker.

The workflow installs the locked dependencies, runs the typecheck and tests, then deploys the Worker.
