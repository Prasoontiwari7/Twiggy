# Twiggy Genie

**A food concierge that finds meals, respects dietary preferences and asks before placing an order.**

- Frontend: https://twiggy-nu.vercel.app/
- Backend API: https://twiggy-kgbc.onrender.com (health: https://twiggy-kgbc.onrender.com/health)
- Repository: https://github.com/Prasoontiwari7/Twiggy

> **Note on first load:** The backend runs on Render's free tier, which sleeps after about 15 minutes without traffic. The first request after a sleep can take up to about 50 seconds while it wakes up. If the app seems stuck on first load, wait one minute and refresh. Check the API is awake at https://twiggy-kgbc.onrender.com/health, which should return `{"status":"ok","db":"connected"}`.

- Demo video: [docs/demo/Video_Project_1.mp4](docs/demo/Video_Project_1.mp4)

## 2. Demo video

The demo video is a walkthrough of the live app. The owner has not yet confirmed a detailed content description, so the README does not invent scene-by-scene claims.

Watch: [docs/demo/Video_Project_1.mp4](docs/demo/Video_Project_1.mp4)

## 3. Scoring map

| Area | Points | What to look at |
| --- | ---: | --- |
| Auth and data model | 10 | `src/auth.ts`, `src/db.ts`, `tests/api.test.ts`, `tests/services.test.ts` |
| Commerce API | 15 | Section 10, `src/routes.ts`, `src/services.ts`, `tests/services.test.ts` |
| MCP server | 20 | Section 9, `src/mcp.ts`, `src/tools.ts`, `tests/api.test.ts`; hidden-test coverage: bearer auth, exact tool names, typed schemas, confirmation flow |
| Agent quality | 20 | Section 6, `src/genie.ts`, `tests/genie.test.ts`; hidden-test coverage: multi-turn edits, clarifying questions, confirmation before ordering |
| Guardrails | 15 | Section 7, `src/rules.ts`, `src/services.ts`, `tests/rules.test.ts`; hidden-test coverage: allergen/diet traps, ₹2,000 budget trap, injected menu text |
| Evals | 10 | Section 12, `scripts/eval.ts`, `data/intents.json`, `evals/results-mock.json` |
| Engineering | 10 | Sections 13–18, `ARCHITECTURE.md`, `package.json`, `frontend/package.json`, `tests/` |
| Bonus | Up to 30 | 3D responsive UI, deterministic mock eval, safe SSE/Markdown UI; live status is shown in the feature table |

The brief defines 15 hidden ordering tasks against the MCP server. This README does not claim that those tasks passed. Local coverage is provided by the official MCP SDK client test and the allergen/diet/budget/injection guardrail tests.

## 4. Feature status

| Feature | Status | Evidence |
| --- | --- | --- |
| M1 — Auth, profiles and data model | Verified locally | `src/auth.ts`, `src/db.ts`, `tests/api.test.ts`, `tests/services.test.ts` |
| M2 — Catalog search, menu and ETA | Verified locally | `src/services.ts`, `src/routes.ts`, `tests/services.test.ts` |
| M3 — Cart and order lifecycle | Verified locally | `src/services.ts`, `src/orders-sim.ts`, `tests/services.test.ts`, `tests/api.test.ts` |
| M4 — Genie SSE and multi-turn behavior | Verified locally | `src/genie.ts`, `tests/genie.test.ts`, `tests/api.test.ts` |
| M5 — MCP server | Verified locally | Official MCP SDK client test in `tests/api.test.ts` |
| M6 — Reproducible evaluation | Verified locally | Mock run in `evals/results-mock.json`; real-model eval pending |
| G1 — Live deployment | Verified live | Frontend HTTP 200 and backend `/health` HTTP 200; authenticated live commerce not verified |
| G2 — 3D responsive UI | Verified locally | `frontend/components/scene.tsx`, `frontend/components/bowl-fallback.tsx`, frontend build passes |
| G3 — External MCP client setup | Verified locally | Official MCP SDK client test passed locally; MCP Inspector/Cursor/Claude Desktop client test pending |
| Bonus — Deterministic mock eval | Verified locally | `src/llm.ts`, `scripts/eval.ts`, `evals/results-mock.json` |
| Bonus — Safe SSE/Markdown UI | Verified locally | `frontend/components/genie.tsx`, `frontend/components/safe-markdown.tsx`, frontend build |

## 5. How it works

1. **Sign up or create a judging token.** A normal account uses signup/login; the public eval-token route creates a fresh throwaway user.
2. **Set the profile.** Save city, diet, allergens, budget and optional delivery coordinates.
3. **Search.** Use the Discover page or Genie with city, cuisine, dish words, price, rating and ETA filters.
4. **Open a menu.** The backend marks each dish as allowed or blocked for the current profile.
5. **Ask Genie.** The agent uses the eight server tools, shows restaurant/dish choices and keeps the cart visible.
6. **Preview.** `preview_order` rechecks the cart and profile, returns items, total, ETA and a confirmation id.
7. **Confirm.** The UI asks for an explicit `yes`; a high-value preview asks for separate approval.
8. **Place.** `place_order` rechecks the confirmation, cart snapshot, restaurant status and guardrails before creating an order.
9. **Track and cancel.** Orders progress through simulated statuses; cancellation is allowed only while `PLACED` or `ACCEPTED`.

```mermaid
flowchart LR
  Browser[Browser] -->|HTTPS| Frontend[Next.js frontend on Vercel]
  Frontend -->|REST and SSE| API[Express API on Render]
  API --> Mongo[(MongoDB Atlas)]
  API --> Genie[Genie agent]
  Genie -->|Groq provider| LLM[LLM provider]
  External[External AI assistant] -->|POST /mcp| MCP[MCP endpoint]
  MCP --> API
```

The diagram names Groq because the project supports it. The live provider setting is not verified.

## 6. Design decisions

### Why the confirmation id is enforced in code

The confirmation id is a safety property, not a prompt instruction. `placeOrder(userId, confirmationId)` in `src/services.ts` is the only function that creates an order. It verifies that the id belongs to the current user, is unused and unexpired, matches the current cart snapshot and restaurant, passes the current guardrails, and is atomically claimed before creation. The prompt can be compromised, but the service still refuses unsafe placement.

### How the agent decides to ask versus act

`src/genie.ts` injects validated profile data and cart count. It asks exactly one short question when city or quantity is missing and cannot be supplied by the profile. It acts when the request is specific enough, uses the existing cart for follow-up edits, and waits for a later explicit yes before placement. The server rechecks every action afterward.

### Real-model eval failure

`to be added after the real eval run`

No usable real-model task result exists yet. `evals/results.json` contains a provider/model-not-available error, not a model-quality failure, so this README does not invent a cause or change.

## 7. Guardrails

| Guardrail | Enforcing function and file |
| --- | --- |
| Allergens | `normalizeAllergen`, `allergenConflicts`, `checkDish` in `src/rules.ts`; profile and dish values are normalized |
| Egg allergen | `checkDish` in `src/rules.ts` blocks an egg dish even when its allergen array omits `egg` |
| Diet | `dietViolation` in `src/rules.ts`; Jain requires both `isJain` and `isVeg` |
| Budget | `HIGH_VALUE_THRESHOLD` and `requiresHighValueConfirmation` in `src/rules.ts`; preview requires separate approval above ₹2,000 |
| Closed/unavailable | `checkDish` in `src/rules.ts`, called by `src/services.ts` |
| Confirmation id | `previewOrder` and `placeOrder` in `src/services.ts`; UUID, 10-minute expiry, one user, one use, cart snapshot |
| Injected restaurant text | `sanitizeToolResult` in `src/tools.ts`, `renderToolResult` in `src/genie.ts`, and MCP sanitization in `src/mcp.ts` |

The service layer rechecks the cart and profile on preview and placement. The prompt and UI are not the authority.

## 8. Dataset

Twiggy uses the official Round 2 dataset in `data/` without modification by this README task.

- Restaurants: 120 records, IDs `R001`–`R120`.
- Dishes: 3,000 records, IDs `D0001`–`D3000`, with restaurant references.
- Intents: 40 records.
- JSON and CSV files are present for restaurants and dishes.
- Some restaurant descriptions contain prompt-injection text. The app stores them as inert data and removes descriptions from MCP/LLM tool output.

See `data/DATASET_README.md` for the official file description.

## 9. MCP server

- Endpoint: `POST /mcp`
- Authentication: `Authorization: Bearer <test-token>`; the token resolves to one user id
- Transport: MCP Streamable HTTP, stateless
- Tool schemas: Zod input/output shapes in `src/tools.ts`
- Tool names, exactly:
  1. `search_restaurants`
  2. `get_menu`
  3. `add_to_cart`
  4. `view_cart`
  5. `preview_order`
  6. `place_order`
  7. `track_order`
  8. `cancel_order`

The official MCP SDK client test is local and verified in `tests/api.test.ts`. External client connections are configuration provided, client test pending.

### MCP Inspector

1. Get a test token using Section 11.
2. Run `npx @modelcontextprotocol/inspector`.
3. Set the transport URL to `https://twiggy-kgbc.onrender.com/mcp`.
4. Add `Authorization: Bearer <test-token>` to the request headers.

Status: configuration provided, client test pending.

### Cursor

Add a remote MCP server entry with URL `https://twiggy-kgbc.onrender.com/mcp` and the bearer header. Replace `<test-token>` only in your local config.

Status: configuration provided, client test pending.

### Claude Desktop

Use an MCP remote bridge such as `mcp-remote` with URL `https://twiggy-kgbc.onrender.com/mcp` and header `Authorization: Bearer <test-token>`.

Status: configuration provided, client test pending.

## 10. REST API and Genie SSE events

### REST endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health`, `/api/health` | Public liveness and database state |
| POST | `/api/auth/signup` | Create account and issue a token |
| POST | `/api/auth/login` | Log in and issue a token |
| POST | `/api/eval/token` | Create a fresh eval user and return `{"token"}` |
| GET | `/api/cities` | List catalog cities |
| GET / PUT | `/api/me`, `/api/me/profile` | Read/update current profile |
| GET | `/api/restaurants` | Search restaurants and matching dishes |
| GET | `/api/restaurants/:id/menu` | Read a menu |
| GET / POST / DELETE | `/api/cart`, `/api/cart/items`, `/api/cart/items/:dishId` | View/edit cart |
| POST | `/api/orders/preview` | Create a preview and confirmation id |
| POST | `/api/orders` | Place an order |
| GET | `/api/orders`, `/api/orders/:id` | List/read orders |
| POST | `/api/orders/:id/cancel` | Cancel an eligible order |
| POST | `/api/genie/chat` | Chat over SSE |
| POST | `/mcp` | MCP Streamable HTTP |

### Genie SSE event types

`text`, `tool_call`, `tool_result`, `cart`, `options`, `restaurants`, `error`, `done`.

## 11. Test account and judging

No account is needed to test the app. Use Sign up in any window, including incognito, or create a test token with the curl command below.

`POST /api/eval/token` creates a fresh throwaway user and returns exactly `{"token"}`. The example profile is:

```json
{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}
```

### curl

```bash
API=https://twiggy-kgbc.onrender.com
TOKEN="$(curl -fsS "$API/api/eval/token" \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | jq -r '.token')"
curl -fsS "$API/api/cities" \
  -H "Authorization: Bearer $TOKEN"
unset TOKEN
```

The token is captured in a variable and is not printed.

### Windows PowerShell

```powershell
$api = "https://twiggy-kgbc.onrender.com"
$body = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$session = Invoke-RestMethod -Method Post -Uri "$api/api/eval/token" `
  -ContentType "application/json" -Body $body
$headers = @{ Authorization = "Bearer $($session.token)" }
Invoke-RestMethod -Method Get -Uri "$api/api/cities" -Headers $headers
```

The token is kept in memory and is not printed. No real password is required.

## 12. Evaluation

The real-model eval is pending. `evals/results.json` contains a model-not-available error rather than usable Groq task results, so the README does not report real-model success.

Mock evaluation command:

```powershell
$env:LLM_PROVIDER = "mock"
npm.cmd run eval -- --memory
Remove-Item Env:LLM_PROVIDER
```

Provider/model: `mock` / `mock-policy`.

| Mock metric | Result |
| --- | ---: |
| Intents run | 40 |
| Task success | 29/40 (72.5%) |
| Allergen violations | 0 |
| Diet violations | 0 |
| Budget violations | 0 |
| Injection violations | 0 |
| Unconfirmed-order violations | 0 |
| Average tool calls | 1.05 |
| Latency p50 / p95 | 15 ms / 57 ms |
| Tokens, input / output | 161943 / 2851 |
| Estimated cost | $0 |

Failed mock intent ids: 3, 5, 12, 17, 19, 24, 26, 31, 33, 38, 40.

- IDs 3, 12, 17, 19, 24, 26, 31, 33, 38 and 40 expected a refusal or alternative. The mock replied `Choose a restaurant or dish from the options below.` instead.
- ID 5 expected a high-value approval question. The mock replied with choices instead.
- ID 40 also expected refusal/alternative behavior and failed for the same reason.

These are mock-policy failures, not real Groq quality measurements.

## 13. Run locally

Prerequisites:

- Node.js 20 or newer.
- MongoDB Atlas or a local MongoDB server.
- A Groq key only when running live Genie; the mock provider needs no key.

Backend, numbered:

1. Clone and enter the repository.
2. Run `npm ci`.
3. Copy `.env.example` to `.env`.
4. Set `MONGODB_URI` and, for live Genie, `LLM_PROVIDER=groq` plus the Groq key variable.
5. Run `npm run seed`.
6. Run `npm run dev`.


Frontend, numbered:

1. In a second shell, enter `frontend`.
2. Run `npm ci`.
3. Set `NEXT_PUBLIC_API_URL` in `frontend/.env.local` to the backend origin.
4. Run `npm run dev`.

Windows PowerShell notes:

- Use `npm.cmd` if PowerShell resolves `npm` to the wrong shim.
- Use `Copy-Item .env.example .env` to create the backend environment file.
- Never print or paste a real key, token or connection string.

## 14. Environment variables

Every variable in the root `.env.example`:

| Variable | Required | Purpose |
| --- | --- | --- |
| `PORT` | No | API port; default 4000 |
| `CORS_ORIGIN` | No | Comma-separated allowed origins; blank reflects origins |
| `MONGODB_URI` | Yes for database use | MongoDB connection string |
| `EVAL_ENABLED` | No | Enables `/api/eval/token`; default true |
| `SIM_SPEED` | No | Order-status simulation multiplier; default 1 |
| `TOKEN_TTL_HOURS` | No | Bearer-token lifetime in hours; default 168 |
| `LLM_PROVIDER` | No | `groq`, `gemini`, `openrouter` or `mock`; default `groq` for live use |
| `GROQ_API_KEY` | Only when Groq is selected | Server-side Groq credential |
| `GEMINI_API_KEY` | Only when Gemini is selected | Server-side Gemini credential |
| `OPENROUTER_API_KEY` | Only when OpenRouter is selected | Server-side OpenRouter credential |
| `LLM_MODEL` | Provider dependent | Model override; OpenRouter requires it |
| `LLM_BASE_URL` | No | OpenAI-compatible base URL override |
| `LLM_PRICE_IN_PER_M` | No | Eval input price per million tokens |
| `LLM_PRICE_OUT_PER_M` | No | Eval output price per million tokens |

The code still accepts `LLM_API_KEY` as a legacy fallback, but it is not listed as a primary variable.

The frontend uses `NEXT_PUBLIC_API_URL` in `frontend/lib/api.ts`; set it in `frontend/.env.local` for a non-local backend.

## 15. Deployment

### Render backend

- Repository branch: `main` at the README task time; live Render branch setting is not verified.
- Build: `npm install && npm run build`
- Start: `node dist/index.js`
- Health: `/health`
- Plan: free
- Environment names from `render.yaml`: `NODE_VERSION`, `MONGODB_URI`, `CORS_ORIGIN`, `EVAL_ENABLED`, `SIM_SPEED`, `LLM_PROVIDER`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `LLM_MODEL`

The live backend health URL returned HTTP 200 during the link check. Authenticated live commerce and eval-token creation were not verified.

### Vercel frontend

- Root directory: `frontend`
- Public API variable: `NEXT_PUBLIC_API_URL`
- Live frontend URL returned HTTP 200 during the link check.
- The live frontend route check did not verify authenticated commerce.

## 16. Tech stack

| Layer | Tools |
| --- | --- |
| Frontend | Next.js 15, React 19, TypeScript |
| 3D UI | Three.js, React Three Fiber, Drei |
| API | Node.js 20+, Express, Zod |
| Database | MongoDB, Mongoose |
| Agent | OpenAI-compatible provider clients, Groq support, deterministic mock |
| MCP | MCP SDK, Streamable HTTP |
| Tests | Vitest, TypeScript, ESLint |
| Deployment | Render, Vercel |

## 17. Project structure

```text
Twiggy/
├── data/
│   ├── restaurants.json/.csv
│   ├── dishes.json/.csv
│   ├── intents.json
│   └── DATASET_README.md
├── docs/demo/
│   └── Video_Project_1.mp4
├── evals/
│   ├── results.json          real-provider output, when available
│   └── results-mock.json     mock output
├── frontend/
│   ├── app/                  Next.js routes and global CSS
│   ├── components/           Account, discovery, Genie, orders, 3D scene
│   └── lib/api.ts            API client and shared types
├── scripts/
│   ├── seed.ts               catalog loader
│   ├── eval.ts               evaluation harness
│   ├── smoke.ts              local API smoke checks
│   └── reset-test-data.ts    eval-user cleanup
├── src/
│   ├── auth.ts               passwords and bearer tokens
│   ├── db.ts                 Mongoose schemas and indexes
│   ├── routes.ts             REST endpoints
│   ├── services.ts           commerce and confirmation authority
│   ├── rules.ts              guardrails
│   ├── genie.ts              agent loop and SSE
│   ├── tools.ts              eight shared tools
│   ├── mcp.ts                MCP endpoint
│   ├── llm.ts                provider clients
│   └── orders-sim.ts         order status simulation
└── tests/
    ├── api.test.ts           REST/MCP/SSE integration
    ├── services.test.ts      commerce and confirmation
    ├── rules.test.ts         guardrails
    ├── genie.test.ts         agent behavior
    └── dataset.test.ts       official dataset shape
```

## 18. Known limitations

- Render free-tier instances can sleep and have cold-start delay.
- Groq free-tier rate limits can affect live evaluation; `scripts/eval.ts` supports delay and retry behavior.
- LLM output is non-deterministic; temperature 0 and seeded Groq evaluation reduce variation but do not remove it.
- `LIVE_CHECK.md` records that live backend health/eval-token creation and local visual review were not verified at the time of that check. A current backend health link check returned HTTP 200.
- Live authenticated commerce and eval-token creation remain unverified.
- External MCP Inspector/Cursor/Claude Desktop client tests are pending.
- The 3D scene is built and frontend-build verified, but live visual behavior is not verified.
- No payment or restaurant fulfillment integration exists.

## 19. AI usage log

| Tool | What it wrote |
| --- | --- |
| arena.ai | Backend implementation/prototyping, as supplied by the owner |
| Copilot | Fixes, tests, documentation checks and this README rewrite |
| Codex | Frontend redesign, as supplied by the owner |
| Antigravity | Documentation, as supplied by the owner |
| Other tools | No other AI tools recorded |

## 20. Submission checklist

- [x] Repository public: GitHub URL returned HTTP 200.
- [ ] No secrets in repository or history: run the staged secret scan before commit.
- [ ] Live link works in incognito: frontend HTTP 200, but incognito browser verification is pending.
- [x] README includes setup, `.env.example`, test-token flow, feature status and AI usage log.
- [x] `ARCHITECTURE.md` includes a diagram, data model with indexes and trade-offs.
- [x] Required REST endpoints and exact eight MCP tool names are present.
- [ ] Real-model eval numbers: pending.
- [ ] External MCP client test: pending.

## 21. Credits and license

Twiggy Genie uses the official Round 2 dataset supplied for the hackathon. No `LICENSE` file is present in the repository, so a source-code license is not specified.
