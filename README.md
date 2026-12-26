# LendLoop

A neighborhood tool-lending board built with Next.js App Router, TypeScript, Clerk, Convex and n8n.

## Run the checks

Use Node.js 22 or newer. No service credentials are needed for these checks.

```sh
npm ci
npm run format:check
npm run typecheck
npm test
npm run build
```

`npm run dev` also runs without keys. In that case it shows the setup page. For a working board, follow [Local setup](#local-setup).

## Features

- Public view of available tool names and categories only.
- Signed-in users can create, edit and archive listings, browse by category, request dates, review incoming requests, approve or decline, and mark loans returned.
- Admins can archive listings, view loans and mark lenders trusted.
- Availability is enforced transactionally; pending requests do not reserve tools. Archiving preserves loan history and lets existing loans be returned.
- Request notifications and overdue reminders run through signed n8n workflows. Notifications are mocked using durable receipts rather than real messages.

## Local setup

Use Docker Compose and a development Clerk instance with test accounts. Keep both Convex and n8n on a private development machine. From a fresh checkout, create the following files once.

```sh
npm ci
cp -n .env.example .env.local
cp -n .env.example .env
```

1. Configure Clerk publishable and secret keys in `.env.local`. Enable the [Clerk–Convex integration](https://docs.convex.dev/auth/clerk) using the `convex` JWT template and note the issuer URL.
2. Generate two distinct random secrets using `openssl rand -hex 32`. Set `LENDLOOP_WEBHOOK_SECRET` and `N8N_ENCRYPTION_KEY` in `.env`. Never commit either environment file.
3. Initialize the local Convex backend and set its environment variables.

```sh
export CONVEX_AGENT_MODE=anonymous
npx convex init
npx convex env set CLERK_JWT_ISSUER_DOMAIN 'https://YOUR-DEVELOPMENT-CLERK-ISSUER'
set -a; . ./.env; set +a
npx convex env set LENDLOOP_WEBHOOK_SECRET "$LENDLOOP_WEBHOOK_SECRET"
npx convex env set LENDLOOP_N8N_REQUEST_WEBHOOK_URL 'http://127.0.0.1:5678/webhook/lendloop-request'
npx convex dev
```

Convex writes its API URL to `.env.local`; confirm `NEXT_PUBLIC_CONVEX_URL` is set. Its HTTP Actions URL differs from the API URL (typically port 3211). Ensure the local backend can reach the n8n webhook and n8n can reach the HTTP Actions endpoint via `CONVEX_SITE_URL`; Docker's host gateway may require adjustment depending on the platform. Use a private firewall and no public port forwarding.

To enable test admins, configure `LENDLOOP_ADMIN_TOKEN_IDENTIFIERS` with the comma-separated Clerk token identifiers (issuer + `|` + subject) in the Convex deployment. Never put the allowlist in a client-side environment variable.

4. In a second terminal, start n8n.

```sh
docker compose up -d n8n
```

Open [localhost:5678](http://localhost:5678), complete local setup and import the JSON workflows from `n8n/workflows/` in this order:

- `03-error-handler.json`
- `01-request-notification.json`
- `02-overdue-reminders.json`

Assign the error workflow to both operational workflows if import remaps its ID, then publish them. Use the production webhook path `/webhook/lendloop-request` in this local instance rather than `/webhook-test/`; workflows import inactive by default.

5. Start the frontend in a separate terminal.

```sh
npm run dev
```

Open [localhost:3000](http://localhost:3000). Without Clerk/Convex configuration, the public page displays a setup state instead of simulated authenticated records.

## Try a booking conflict

1. As a lender, list a drill. In two separate borrower sessions, request the drill for today (UTC).
2. Open **Incoming requests** (**Inbox** on mobile). Approve the first request. The second should explain the conflict and still offer **Decline**.
3. Mark the first loan returned. If the second request is still pending and its start date has not passed, **Approve** becomes available again.
4. Remove the listing. The remaining request can still be declined. Approved loans can still be returned.

Dates use UTC and include both endpoints. A loan ending on Friday blocks a second loan starting on Friday. If the tool remains out on Saturday, it blocks new bookings until someone records the return.

The board reads the reason a request is blocked from [convex/loans.ts](convex/loans.ts). The approval mutation checks it again in the same transaction as the status update. This handles two approvals arriving before either browser has refreshed.

The list queries return up to 200 rows. When updating an existing local checkout, run `npx convex dev` to sync the `by_tool_status_end` index before testing the new queries.

For reminders, use an overdue test loan and trigger the workflow manually. It also runs at 09:00 UTC and then hourly through 23:00 UTC.

## Architecture

```text
Next.js / Clerk -> Convex queries and mutations
                           |
                    Transactional outbox
                           |
                 Signed n8n webhook -> Signed receipt

n8n scheduler -> Signed overdue query -> Idempotent reminder receipt
```

### Security and reliability

- Convex derives identity and ownership from the authenticated Clerk token. Server-side checks enforce permissions, roles, reservation conflicts and state transitions.
- Public responses expose only `name` and `category`. Automation payloads carry minimal loan/event IDs, tool names, dates and recipient roles, not contact details or raw identity identifiers.
- Both directions sign the exact UTF-8 JSON bytes using HMAC-SHA256 of `timestamp + '.' + rawBody`; headers are `x-lendloop-signature` and `x-lendloop-timestamp`. Invalid bodies, expired signatures and oversize requests are rejected. Shared secrets stay server-side.
- The outbox uses stable event IDs, leases, bounded retries and durable acknowledgment reconciliation. Overdue reminders use a loan/day idempotency key and transactional eligibility rechecks. A bounded five-loan batch and catch-ups keep retries within the workflow timeout; failed runs remain visible.
- Local n8n Code nodes access the HMAC secret through the environment in a trusted isolated instance. This configuration is unsuitable for untrusted workflow authors.

## Editing workflows

Edit [n8n/generate-workflows.mjs](n8n/generate-workflows.mjs), then run `npm run workflows:build` and `npm run workflows:test`. Commit the regenerated exports in `n8n/workflows/` with the generator. The test command checks for stale exports before running the Code nodes in a mock n8n environment.

`npm test` includes the workflow checks, React rendering tests and the Convex test harness. Live Clerk sign-in, Convex deployment, n8n import and delivery between services need a separate local run.

## Production considerations

Separate keys by direction, adopt versioned signatures, TLS, rate limiting and key rotation. Use least-privilege workflow workers with credential isolation and a real notification provider with preference checks and delivery idempotency. Add audited role management, dead-letter alerts, paginated backlog processing, end-to-end integration tests, monitoring, backup/recovery and operational controls.
