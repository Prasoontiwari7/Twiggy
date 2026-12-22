# Twiggy frontend

## Setup

From the repository root, run the backend using its documented database and LLM configuration. Start it on port 4000 or set the frontend API URL to its deployed address.

In `frontend`, run `npm ci`, copy `.env.example` to `.env.local`, and run `npm run dev`. Open http://localhost:3000. Set `NEXT_PUBLIC_API_URL` to the backend origin without a trailing slash. Configure the backend to allow the frontend origin. Never put provider keys in a public environment variable.

For Vercel, set the project root to `frontend` and configure the same public API URL in the project environment.

## Genie stream

The client sends the complete conversation with each turn. A streaming TextDecoder buffers partial lines, parses each `data:` JSON event and ignores keep-alive lines. Text deltas update the assistant bubble, tool events populate expandable trace rows and cart events update the cart immediately. A preview event shows the order summary. Confirmation sends a new chat message and the backend handles placement.

## Design

A warm paper canvas, plum typography and terracotta accents frame the interactive ceramic food bowl. See DESIGN.md for the visual direction.

## Verification

Run `npm run typecheck`, `npm run lint` and `npm run build` in frontend. Live ordering requires a reachable backend, connected database and configured language model. Record live test results separately from local build checks.

### Results from this session

- `npm run typecheck`, `npm run lint` and `npm run build`: passed on Next.js 15.5.12. Next.js reports a non-blocking multiple-lockfile workspace-root warning.
- Root `npm run typecheck`, `npm test` and `npm run smoke`: passed; 48 tests and 7 smoke checks passed.
- Local backend health returned `db: connected`; the frontend returned HTTP 200 on port 3000. The local database was an ephemeral MongoMemoryServer.
- Browser checks passed for signup, profile preferences, Bengaluru restaurant/menu search, adding an allowed dish and cart updates. The peanut guardrail rejected a blocked dish.
- CORS preflight and an authorized request from `http://localhost:3000` succeeded.
- Genie streaming and the confirmation/place/cancel flow were not run because no LLM API key was configured; the Genie endpoint returned `llm_not_configured`.
