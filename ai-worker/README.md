# AI helper

A small Cloudflare Worker behind the "Ask AI" buttons. It uses Cloudflare Workers AI, so there is no API key to manage. Without it, the lab still has written hints and built-in error explanations.

## Deploy

You need a Cloudflare account and Node.js.

```bash
cd ai-worker
npx wrangler@latest login
npx wrangler@latest deploy
```

Copy the address it prints into `AI_HINT_URL` in `firebase/firebase-config.js`, then commit.

## Settings (`wrangler.toml`)

- `ALLOWED_ORIGINS`: sites that may call the worker, separated by commas.
- `MODEL`: any Workers AI text model. List them with `npx wrangler@latest ai models list`.
- `ratelimits`: questions allowed per minute for each student and each network.

The worker accepts only requests with a valid Firebase sign-in from your project. AI is off during contests on the site.
