# Hanab Live → BG Stats bridge

[Open the live page](https://hanab-bgstats.pimak.workers.dev/)

This Cloudflare Worker turns a public Hanab Live game ID into a BG Stats import
URL. It does not store games, require authentication, or use a database.
Individual game data is not retained; temporary bulk export files are stored in
Workers KV for the lifetime of their share link.

Bulk export files are stored temporarily in the `hanab-bgstats-shares` Workers KV namespace
so that the QR code can be scanned from another device without fetching the
Hanab Live games again.

## Development

```sh
bun install
bun run typecheck
bun run test
bun run dev
```

Open the local homepage and enter a saved game ID:

```text
http://localhost:8787/
```

The result page displays a QR code containing the BG Stats import URL, along
with a direct link in case the page is already open on the importing device.

## Alternate Hanab Live servers

Open **Configure server** on the home page to choose another Hanab Live-compatible
server. The setting is saved in a browser cookie and applies to individual imports,
history lookups, and bulk exports on that browser. The default remains
`https://hanab.live`.

## Deployment

```sh
bun run deploy
```

The production KV namespace is already configured in `wrangler.toml`. To create
an equivalent local/alternate namespace, use:

```sh
bunx wrangler kv namespace create hanab-bgstats-shares
```

## GitHub deployment

The `Deploy Worker` workflow runs on pushes to `main` and can also be started manually.

Add these repository secrets in GitHub:

- `CLOUDFLARE_API_TOKEN`: API token with permission to edit Workers.
- `CLOUDFLARE_ACCOUNT_ID`: Cloudflare account ID that owns the Worker.

The workflow installs the locked dependencies, runs the typecheck and tests, then deploys the Worker.
