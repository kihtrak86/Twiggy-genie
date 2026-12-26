# Twiggy Genie — Order Food from Any AI Assistant over MCP

**India AI Open — Round 2 (AI Engineer Build)**

Twiggy Genie is a full-stack food-ordering commerce backend, **Streamable HTTP MCP server** (`/mcp`), and **Gemini-powered ordering assistant** built in pure ES-module JavaScript (Node.js, Express, Mongoose/MongoDB Atlas, Official `@modelcontextprotocol/sdk`, `@google/genai`, React 18, Vite, Tailwind CSS).

Any MCP-compatible client (Claude Desktop, Cursor, MCP Inspector, or custom agents) and the built-in Genie web app execute the **exact same 8 MCP tools** backed by server-enforced dietary, allergen, budget, confirmation, and ownership guardrails.

## Architecture Overview

- **Commerce API (`/api/*`)**: Express + MongoDB/Mongoose serving 120 restaurants (`R001`–`R120`) and 3,000 dishes (`D0001`–`D3000`) across 6 Indian cities (Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai).
- **MCP Server (`/mcp`)**: Stateless Streamable HTTP transport (`StreamableHTTPServerTransport`) secured with Bearer JWT authentication, exposing 8 tools with Zod input schemas and MCP tool annotations.
- **Genie AI Agent (`/api/chat/*`)**: Calls Gemini (`gemini-3.8-flash` default with automatic fallback) with native function calling connected to the exact same MCP server over `InMemoryTransport`, streaming live tool traces, cart updates, order previews, and responses over SSE.
- **Web App (`client/`)**: React 18 + Vite + Tailwind CSS UI featuring an MCP Server homepage (`POST /mcp` config & 8-tool directory), dietary/allergen profile controls, streaming Genie chat with live tool-call traces, explicit order preview confirmation card, live cart, and 5-stage order tracker.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/API.md](docs/API.md), and [docs/SECURITY.md](docs/SECURITY.md) for details.

## Highlights (Mandatory M1–M6 + G1–G3 + Bonus)

- **G1 Streaming + Tool Traces**: Real-time SSE token streaming with expandable MCP tool-call traces (`args`, status, latency, JSON output).
- **G2 Preference Memory**: Aggregates non-cancelled order history into `[Live Backend State]` so Genie resolves *"order my usual"* or *"same as last time"* while re-enforcing all safety guardrails.
- **G3 Live Order Tracking in Chat**: Authenticated SSE stream (`GET /api/orders/:orderId/stream`) pushes live status transitions (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) directly into the chat thread and order panel.
- **Bonus — Voice Ordering, Hinglish & Time-of-Day Context**: Browser-native Web Speech API mic input (`en-IN`) + optional Speech Synthesis voice replies, native Hinglish understanding/responses, and IST meal-time recommendations (Breakfast / Lunch / Evening Snacks / Dinner / Late Night).

## Local Setup

### Prerequisites
- Node.js 18+ (tested on Node 18 and Node 20)
- MongoDB Atlas URI (or local MongoDB; tests also run offline via `mongodb-memory-server`)
- Google Gemini API key (`GEMINI_API_KEY`)

### 1. Install Dependencies
```bash
npm install
npm --prefix server install
npm --prefix client install
```

### 2. Configure Environment (`.env`)
Copy `.env.example` to `.env` in the repository root and set:
```env
PORT=3001
NODE_ENV=development
MONGODB_URI=mongodb+srv://<user>:<pass>@<cluster>/twiggy_genie
JWT_SECRET=replace-with-a-strong-32-char-secret
JWT_EXPIRES_IN=7d
GEMINI_API_KEY=your-gemini-api-key
GEMINI_MODEL=gemini-3.8-flash
CONFIRMATION_TTL_MINUTES=10
CLIENT_ORIGIN=http://localhost:5173
```

### 3. Seed Dataset & Start Dev Servers
The server auto-seeds the official dataset if MongoDB is empty, or you can import explicitly:
```bash
npm run import:dataset
npm run dev:server   # API + MCP server on http://localhost:3001
npm run dev:client   # Vite UI on http://localhost:5173
```

## Connecting External MCP Clients (`/mcp`)

1. Obtain a Bearer JWT via `POST /api/eval/token` (or `/api/auth/login`):
   ```bash
   curl -X POST http://localhost:3001/api/eval/token \
     -H "Content-Type: application/json" \
     -d '{"diet":"veg","allergens":["peanut"],"city":"Hyderabad","budget":500}'
   ```
2. Point any Streamable HTTP MCP client (MCP Inspector, Claude Desktop, Cursor) to:
   - **URL:** `http://localhost:3001/mcp` (or your hosted Render URL + `/mcp`)
   - **Header:** `Authorization: Bearer <token>`

## Deterministic ETA & Pricing Assumptions

- **Delivery ETA (`server/src/utils/eta.js`):**
  - Great-circle distance via Haversine between restaurant `(lat, lng)` and user default delivery address `(lat, lng)`.
  - Urban Indian road-distance factor: `1.3x` straight-line distance.
  - Average two-wheeler rider speed: `22 km/h`.
  - Pickup & handoff buffer: `4 minutes`.
  - Formula: `ETA = ceil(maxPrepMinutes) + ceil((roadKm / 22) * 60) + 4`.
- **Pricing (`server/src/services/cart.service.js`):**
  - Delivery fee: `₹25` when `subtotal < ₹500`, `FREE (₹0)` when `subtotal >= ₹500`.
  - GST: `5%` of `subtotal`.
  - High-value guardrail: orders with `total_amount > ₹2,000` require explicit second approval (`high_value_confirmed=true`).

## Tests & Evaluation

### Automated Unit, Integration, MCP & Security Tests
```bash
npm run test:server
```
Runs all **9 suites (55 tests)** against an isolated in-memory MongoDB instance:
- `audit-fixes.test.js` (4) — Evaluator contract normalization, MCP annotations, atomic cancel CAS
- `day1.test.js` (5) — Dataset seeding (120 restaurants / 3,000 dishes), auth, profile, search & ETA
- `day2.test.js` (5) — Cart pricing, guardrails, confirmation security, order lifecycle simulator
- `day3.test.js` (4) — Streamable HTTP `/mcp`, Bearer auth, 8 tools & per-user isolation
- `day4.test.js` (3) — Conversations CRUD, `InMemoryTransport` MCP parity, prompt defenses
- `day5-security.test.js` (5) — Prompt-injection resistance, replay races, profile tightening TOCTOU
- `genie-polish.test.js` (7) — Multi-turn pronoun refs, cart edits, clarification, truthfulness guard, MCP parity
- `hidden-evaluator.test.js` (15) — Adversarial hidden-evaluator simulation over live HTTP `/mcp`
- `security-audit-regression.test.js` (7) — Cart CAS concurrency, quantity caps, HS256 pinning, error sanitization

### Evaluation & Verification Results (M6)

| Suite / Benchmark | Result | Notes |
| :--- | :--- | :--- |
| Automated Backend, MCP, Agent & Security Suites (`npm run test:server`) | **55 / 55 (100%)** | 0 constraint violations across 9 suites |
| Adversarial Hidden-Evaluator Simulation (`hidden-evaluator.test.js`) | **15 / 15 (100%)** | Live HTTP `/mcp` with real MCP SDK client |
| Live Gemini 40-Intent Eval (`npm run eval`) | Run locally with `GEMINI_API_KEY` | Reports task pass rate, constraint violations, avg tool calls, latency (`avg`/`p50`/`p95`), and token cost in `eval/results.json` |

### End-to-End Evaluation Harness (`eval/run.js`)
```bash
# Dry-run pipeline check (no Gemini key required)
npm run eval -- --in-memory --dry-run --limit 25

# Live Gemini evaluation across all 40 official intents
npm run eval
```
Results are saved to `eval/results.json` with per-intent pass/fail checks, latency (`avg`/`p50`/`p95`), and token/cost totals.

## Deployment

- **Backend (Render):** Uses `render.yaml` (`npm --prefix server install`, start: `npm --prefix server start`, health check: `/health`). Set `MONGODB_URI`, `GEMINI_API_KEY`, `JWT_SECRET`, and `CLIENT_ORIGIN` in Render environment variables.
- **Frontend (Vercel):** Set root directory to `client`, uses `client/vercel.json`, and configure `VITE_API_URL` to your deployed Render backend URL.
