# Twiggy Genie — System Architecture

## High-Level Design

Twiggy Genie separates **commerce state and safety invariants** (enforced deterministically in backend services) from **conversational orchestration** (handled by Gemini or any external MCP client).

```text
External MCP Clients (Claude / Cursor / Evaluator)
        │  Streamable HTTP + Bearer JWT (POST /mcp)
        ▼
┌──────────────────────────────────────────────────────────┐
│  Twiggy Genie Node/Express Server (server/src/)          │
│                                                          │
│  ┌────────────────────┐      ┌────────────────────────┐  │
│  │ MCP Server (/mcp)  │◄────►│ Genie Agent (Gemini)   │  │
│  │ 8 Tools + Zod      │ InMem│ /api/chat/* (SSE)      │  │
│  └─────────┬──────────┘      └────────────────────────┘  │
│            │                                             │
│            ▼                                             │
│  ┌────────────────────────────────────────────────────┐  │
│  │ Domain Services & Guardrails                       │  │
│  │ - restaurant.service.js (search, menu, safety tags)│  │
│  │ - cart.service.js (diet, allergen, budget, pricing)│  │
│  │ - order.service.js (single-use CAS, ETA, lifecycle)│  │
│  └─────────────────────────┬──────────────────────────┘  │
└────────────────────────────┼─────────────────────────────┘
                             ▼
                  MongoDB Atlas (Mongoose)
```

## Key Architectural Decisions

1. **Single Source of Truth via MCP:** The Genie web agent never bypasses MCP to mutate carts or place orders. It connects to `createTwiggyMcpServer(user)` over `InMemoryTransport`, calling the exact same 8 tool handlers exposed on `POST /mcp`.
2. **Stateless Streamable HTTP MCP (`/mcp`):** Each `POST /mcp` request authenticates the Bearer JWT, instantiates a user-scoped `McpServer` bound to `StreamableHTTPServerTransport({ sessionIdGenerator: undefined })`, and cleans up on response close. This scales cleanly on stateless hosts (e.g., Render) without sticky sessions.
3. **Database-Backed Confirmation State Machine:** `preview_order` snapshots the cart version, items, pricing, and delivery address into `OrderConfirmationModel` with a configurable TTL (`CONFIRMATION_TTL_MINUTES`, default 10 min). Any cart mutation increments `cart.version` and invalidates pending confirmations. `place_order` atomically claims the confirmation using `findOneAndUpdate({ _id, user_id, status: 'PENDING', used_at: null })`.
4. **Deterministic Order Lifecycle Simulator (`server/src/simulator/orderLifecycle.js`):** Order status advances deterministically from `placed_at` and `eta_minutes` through `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` without background cron jobs. Cancellation is permitted atomically only while `PLACED` or `ACCEPTED`.
5. **Streaming UX (`/api/chat/conversations/:id/messages`):** Tool start (`tool_start`), tool results (`tool_result`), live cart updates (`cart_update`), order previews (`preview`), and order events (`order`) stream over SSE in real time as each MCP round executes. Final assistant text is emitted over `token` SSE events after the final Gemini response completes.
6. **Dataset Seeding:** `server/src/scripts/importDataset.js` validates and idempotently upserts `R001`–`R120` and `D0001`–`D3000` preserving exact dataset IDs and normalizing allergens. On cold startup with an empty database, `server/src/index.js` auto-seeds automatically.
