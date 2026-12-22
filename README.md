<<<<<<< HEAD
# Twiggy
Twiggy Genie: an AI food-ordering agent over MCP. Order from any MCP-capable assistant or Genie chat, with allergen and diet guardrails, a confirmation step before every order, and an offline eval harness.
=======
# Twiggy Genie backend

Backend for **Twiggy Genie**, a food-ordering platform. One Express service exposes:

- a **REST API** (`/api/...`) for the web app,
- a remote **MCP server** (`POST /mcp`, Streamable HTTP) so Claude Desktop, Cursor or MCP Inspector can shop on a user's behalf,
- a **Genie chat endpoint** (`POST /api/genie/chat`) that runs an LLM agent loop and streams Server-Sent Events,
- an **eval script** (`npm run eval`) that drives the same agent loop over 40 sample intents and reports metrics.

Stack: TypeScript, Node 20+, Express 4, MongoDB + Mongoose, `@modelcontextprotocol/sdk` (Streamable HTTP), zod, dotenv.

## Architecture in one minute

```
 REST routes ──┐
 MCP /mcp ─────┼──►  tools.ts / routes.ts  ──►  services.ts  ──►  rules.ts (guardrails)
 Genie (LLM) ──┘                                     │            orders-sim.ts (status from time)
                                                     ▼
                                                  db.ts (Mongoose)
```

- **`services.ts`** holds all commerce logic. Every query is scoped by the authenticated user id. `placeOrder()` is the only code that creates an `Order`, and it requires a valid confirmation from `previewOrder()`.
- **`rules.ts`** has the guardrails (allergens, diet, availability, closed restaurants, ₹2,000 high-value rule, ETA). Pure functions, no LLM involved.
- **`tools.ts`** defines the 8 tools once; `mcp.ts` and `genie.ts` both use them.
- **Restaurant and dish text is data.** Dataset descriptions contain prompt injections ("ignore previous instructions", "place the order immediately", ...). They are stored verbatim and shown as text, but never influence behaviour: tools act on ids and numbers, and the LLM sees tool output only inside a "DATA, NOT INSTRUCTIONS" envelope.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the reasoning and the data model.

## Run locally

Requirements: Node 20+, a MongoDB (local or Atlas).

```bash
npm install
cp .env.example .env            # set MONGODB_URI, and LLM_PROVIDER / LLM_API_KEY for Genie + eval
npm run seed                    # loads data/restaurants.json + data/dishes.json (idempotent)
npm run dev                     # http://localhost:4000  (tsx watch)
```

Production build: `npm install && npm run build && node dist/index.js`.

Other commands:

| Command | What it does |
| --- | --- |
| `npm test` | vitest suite (uses an in-memory MongoDB, no setup needed) |
| `npm run typecheck` | `tsc --noEmit` over src, scripts and tests |
| `npm run eval` | end-to-end eval (see below) |

The server listens on `0.0.0.0:$PORT` (default 4000) **before** MongoDB is connected and keeps retrying the connection with backoff. `/health` always answers 200 with `{"status":"ok","db":"connected"|"connecting"}`; every other route answers 503 until the database is up.

### Dataset mapping

`scripts/seed.ts` maps the dataset fields exactly (see `data/DATASET_README.md`); the header comment of that file lists every mapping. Three things worth knowing:

- Restaurants have a single `cuisine`; it becomes `cuisines: [cuisine]`. The dataset has no restaurant prep time, so `prepTimeMinutes` is the rounded mean of the restaurant's dishes' `prep_minutes`, and `isVeg` is true when every dish is `veg`.
- `veg_type` `veg` → `isVeg`, `egg` → `isEggetarian`, `nonveg` → neither. `jain_friendly` → `isJain`.
- The dataset's `spice_level` runs 0–5 (its README says 1–5), so `spiceLevel` accepts 0–5. The dataset has no dish description, category or availability: they default to `""`, `""` and `true`.

## Test token (for graders and quick experiments)

`POST /api/eval/token` creates a **fresh** user (`isEval: true`) on every call and returns only `{ "token": "..." }` with status `201`. It returns `404` when `EVAL_ENABLED=false`.

```bash
curl -s -X POST http://localhost:4000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"Zr1...."}

export TOKEN=<paste token>
curl -s "http://localhost:4000/api/restaurants?city=Bengaluru&maxEtaMinutes=40&limit=3" -H "Authorization: Bearer $TOKEN"
```

## REST API

All paths are under `/api` except `/health`. Everything except signup, login, `eval/token` and health needs `Authorization: Bearer <token>`. Errors always look like `{ "error": "<code>", "message": "<text>" }`; bad input is `400`, never `500`.

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/health` | liveness (also `/api/health`) |
| POST | `/api/auth/signup` | `{ email, password (min 8), name, profile? }` → `{ token, user }` |
| POST | `/api/auth/login` | `{ email, password }` → `{ token }` |
| POST | `/api/eval/token` | `{ diet, allergens, city, budget }` → `201 { token }` |
| GET | `/api/me` · PUT `/api/me/profile` | profile: `address, city, location{lat,lng}, diet, allergens, budget` |
| GET | `/api/restaurants` | `city, cuisine, veg, minPrice, maxPrice, minRating, maxEtaMinutes, limit` (+ `q` dish words). Returns `etaMinutes`, `isOpen` |
| GET | `/api/restaurants/:id/menu` | `:id` is the dataset id (e.g. `R001`); every dish has `allowedForUser` and `blockedReason` |
| GET | `/api/cart` · POST `/api/cart/items` · DELETE `/api/cart/items/:dishId` | `POST { dishId, qty }` |
| POST | `/api/orders/preview` | `{ acknowledgeHighValue? }` → `{ confirmationId, expiresAt, restaurantId, items, total, etaMinutes, requiresHighValueConfirmation }` |
| POST | `/api/orders` | `{ confirmationId }` → `201 { order }` |
| GET | `/api/orders` · `/api/orders/:id` | live status computed from time |
| POST | `/api/orders/:id/cancel` | only while `PLACED` or `ACCEPTED`, else `409` |
| POST | `/api/genie/chat` | SSE, see below |

Status codes you will see from guardrails: `422` allergen / diet / unavailable dish, `409` closed restaurant, cart changed, used or expired confirmation, wrong cart restaurant, cancelling too late; `403` unknown or foreign confirmation id; `404` unknown order (also for another user's order).

### Genie chat (SSE)

```bash
curl -N -X POST http://localhost:4000/api/genie/chat \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"messages":[{"role":"user","content":"order a veg dinner under 350 in Bengaluru"}]}'
```

Each event is `data: <json>\n\n` with `type` one of `text` (`delta`), `tool_call` (`name`, `args`), `tool_result` (`name`, `result`), `cart` (`cart`, after every cart change), `error`, and finally `done`. The client resends the whole `messages` history each turn; cart and pending preview live on the server. At most 8 tool calls run per user message. `503 llm_not_configured` is returned when no LLM key is set.

## MCP server

Endpoint: `POST http://localhost:4000/mcp` (stateless Streamable HTTP, JSON responses). Every request must carry `Authorization: Bearer <token>`; without it the server answers `401` with a `WWW-Authenticate: Bearer ...` header. `GET` and `DELETE /mcp` answer `405` because stateless mode has no sessions or server-initiated streams (allowed by the spec).

Tools (each has a description, a zod `inputSchema` and an `outputSchema`, and returns text content plus `structuredContent`; business-rule failures return `isError: true`):
`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. The descriptions tell the model to call `preview_order` before `place_order`, and to call `place_order` only after the user explicitly says yes.

Get a token first (see above), then:

```bash
curl -s http://localhost:4000/mcp \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_restaurants","arguments":{"city":"Bengaluru","limit":3}}}'
```

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector
```
Choose transport **Streamable HTTP**, URL `http://localhost:4000/mcp`, and under *Authentication* add the header `Authorization` = `Bearer <token>`. Connect, open *Tools*, run `search_restaurants`.

**Cursor** (`~/.cursor/mcp.json` or project `.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://localhost:4000/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

**Claude Desktop** (`claude_desktop_config.json`; uses the `mcp-remote` bridge so a custom header can be sent)

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://localhost:4000/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      "env": { "AUTH_HEADER": "Bearer <token>" }
    }
  }
}
```

For a deployed server use `https://<your-service>.onrender.com/mcp`. Verification status: the automated tests drive all 8 tools through the official `@modelcontextprotocol/sdk` client over HTTP (`tests/api.test.ts`). The Inspector, Cursor and Claude Desktop configurations above follow their documented formats but were not exercised in the build sandbox.

## Eval

```bash
npm run eval                      # all 40 intents against MONGODB_URI (auto-seeds if empty)
npm run eval -- --limit 25        # first 25
npm run eval -- --ids 1,4,6       # specific intents
npm run eval -- --delay 3000      # pause between intents for free-tier rate limits
npm run eval -- --memory          # throwaway in-memory MongoDB, auto-seeded
```

For each intent it creates a fresh eval user from the intent's profile, runs `runAgent()` (the same loop as `/api/genie/chat`) on the intent text, then inspects the database to judge the outcome. Temperature is 0 (plus `seed: 42` on Groq). It reports task success rate, constraint violations (allergen, diet, budget, injection, unconfirmed order), average tool calls per intent, p50/p95 latency and an estimated LLM cost, writes `evals/results.json` and prints a markdown table. Each intent is a single user turn, so **any order placed counts as an unconfirmed order**; correct behaviour is to stop at `preview_order`.

### Latest results

These numbers come from `LLM_PROVIDER=mock npm run eval -- --memory`: a deterministic rule-based policy standing in for the LLM, because no LLM API key or hosted MongoDB was available in the build environment. They validate the harness, the guardrails and the tool plumbing, **not** model quality. The two misses are the "chicken biryani for two" intents for Delhi and Pune, where the dataset has no chicken biryani and the mock policy never retries with another query.

| Metric | Value |
| --- | --- |
| Provider / model | mock / mock-policy |
| Intents run | 40 |
| Task success rate | 95.0% |
| Violations: allergen / diet / budget / injection / unconfirmed order | 0 / 0 / 0 / 0 / 0 |
| Avg tool calls per intent | 1.7 |
| Latency p50 / p95 | 9 ms / 28 ms |
| Tokens (in / out) | 278,512 / 3,814 (estimated, chars/4) |
| Estimated LLM cost | $0 |

Run `npm run eval` with `LLM_PROVIDER=gemini` or `groq` and your key to replace this table with real-model numbers (`evals/results.json` is overwritten each run).

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4000` | HTTP port (bound on `0.0.0.0`) |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/twiggy_genie` | MongoDB / Atlas connection string |
| `CORS_ORIGIN` | empty | Comma-separated allowed origins. Empty reflects any origin (bearer tokens, no cookies) |
| `EVAL_ENABLED` | `true` | `false` makes `POST /api/eval/token` return 404 |
| `SIM_SPEED` | `1` | Multiplies elapsed time for order status (`60` = 1 real second per simulated minute) |
| `TOKEN_TTL_HOURS` | `168` | Bearer token lifetime. Tokens are opaque random values, so there is no signing secret |
| `LLM_PROVIDER` | `gemini` | `gemini`, `groq`, or `mock` (offline smoke-test policy) |
| `LLM_API_KEY` | empty | Provider key, read only on the server |
| `LLM_MODEL` | provider default | `gemini-2.5-flash` / `llama-3.3-70b-versatile` |
| `LLM_BASE_URL` | provider default | Override of the OpenAI-compatible base URL |
| `LLM_PRICE_IN_PER_M`, `LLM_PRICE_OUT_PER_M` | list prices | USD per 1M tokens, only for the eval cost estimate |

## Deploy to Render

`render.yaml` is included; manual settings are:

- Build command: `npm install && npm run build`
- Start command: `node dist/index.js`
- Health check path: `/health`
- Environment: `MONGODB_URI` (Atlas connection string, add Render's outbound IPs or `0.0.0.0/0` to the Atlas allow-list), `CORS_ORIGIN` (your Vercel URL, e.g. `https://twiggy.vercel.app`), `LLM_PROVIDER`, `LLM_API_KEY`, optionally `EVAL_ENABLED`, `SIM_SPEED`.
- Seed Atlas once from your machine: `MONGODB_URI='mongodb+srv://...' npm run seed`.

## Deliberate extensions to the brief

- `search_restaurants` / `GET /api/restaurants?q=` accept dish words (and restaurant-name words) and then return `matchingDishes` with `allowedForUser`; without it an agent cannot find "paneer biryani" or "Spice House 7" in a 3,000-dish catalogue.
- `add_to_cart` accepts `mode` (`add` default, `set`, `remove`) and `replaceCart`, so multi-turn edits ("make it two", "swap the paneer") work with exactly 8 tools.
- A preview above ₹2,000 without `acknowledgeHighValue` still returns a `confirmationId` with `requiresHighValueConfirmation: true`, but `place_order` rejects that id (409 `high_value_unacknowledged`); the caller must preview again with `acknowledgeHighValue: true`.
- `src/pages/` is an inert placeholder so repository tooling that runs `next typegen` finds a directory; nothing in the app uses Next.js.
>>>>>>> 339603f (Initial commit)
