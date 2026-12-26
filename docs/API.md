# Twiggy Genie — API & MCP Tool Reference

## Health & Evaluator Auth

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Health check returning `{ status, service, mcp_endpoint, timestamp }` |
| `POST` | `/api/eval/token` | Public | Automated evaluator contract. Accepts `{ diet, allergens, city, budget }` (`budget` optional/nullable, `diet` normalized) and returns `{ token }` for an isolated ephemeral user (24h TTL). |

## Commerce REST API (`/api/*`)

### Auth & Profile
- `POST /api/auth/signup` — Register user with dietary profile, allergens, city, optional `default_budget`, and default address.
- `POST /api/auth/login` — Authenticate and receive `{ token, user, addresses }`.
- `GET /api/auth/me` — Fetch authenticated user profile and addresses.
- `PATCH /api/auth/me` — Update `name`, `diet`, `allergens`, `city`, or `default_budget`.
- `GET /api/auth/addresses`, `POST /api/auth/addresses`, `DELETE /api/auth/addresses/:addressId` — Manage delivery addresses.

### Restaurants, Cart & Orders
- `GET /api/restaurants` — Search restaurants (`city`, `cuisine`, `query`, `diet`, `veg_only`, `max_budget`, `price_band`, `min_rating`, `open_only`, `max_eta_minutes`, `min_spice_level`, `max_spice_level`, `limit`).
- `GET /api/restaurants/:restaurantId/menu` — Retrieve menu with per-dish `diet_compatible`, `allergen_safe`, and `allergen_conflicts` flags.
- `GET /api/cart`, `POST /api/cart/items`, `PATCH /api/cart/items/:dishId`, `DELETE /api/cart/items/:dishId`, `DELETE /api/cart` — Manage authenticated user's cart with server-enforced guardrails.
- `POST /api/orders/preview` — Validate cart and create single-use `confirmation_id`.
- `POST /api/orders` — Place order with `{ confirmation_id, high_value_confirmed }`.
- `GET /api/orders`, `GET /api/orders/:orderId`, `POST /api/orders/:orderId/cancel` — List, track, and cancel orders.

### Genie Chat
- `GET /api/chat/conversations`, `POST /api/chat/conversations`, `GET /api/chat/conversations/:id`, `DELETE /api/chat/conversations/:id`
- `POST /api/chat/conversations/:id/messages` — SSE streaming turn (`tool_start`, `tool_result`, `cart_update`, `preview`, `order`, `token`, `done`, `error`).
- `POST /api/chat/conversations/:id/messages/sync` — Synchronous JSON turn (used by `eval/run.js`).

## MCP Server (`POST /mcp`)

Authenticate every request with `Authorization: Bearer <token>`.

| Tool Name | Read-Only | Key Inputs | Purpose |
| --- | --- | --- | --- |
| `search_restaurants` | Yes | `city`, `cuisine`, `query`, `diet`, `veg_only`, `max_budget`, `price_band`, `min_rating`, `open_only`, `max_eta_minutes`, `min_spice_level`, `max_spice_level`, `limit` | Search matching restaurants with deterministic ETA and user profile filtering |
| `get_menu` | Yes | `restaurant_id`, `diet`, `max_price`, `min_spice_level`, `max_spice_level`, `query`, `safe_only` | Fetch menu with per-dish safety flags and allergen conflict details |
| `add_to_cart` | No | `dish_id`, `quantity`, `replace_cart` | Add dish enforcing closed-restaurant, dietary, allergen, and complete-cart budget checks |
| `view_cart` | Yes | *(none)* | Return cart items, server pricing breakdown, ETA, and guardrail flags |
| `preview_order` | No | *(none)* | Generate single-use, time-limited `confirmation_id` and `requires_high_value_approval` flag |
| `place_order` | No | `confirmation_id`, `high_value_confirmed` | Atomically claim confirmation and place order |
| `track_order` | Yes | `order_id` | Return current deterministic lifecycle stage, timeline, and remaining ETA |
| `cancel_order` | No (Destructive) | `order_id`, `reason` | Atomically cancel order if in `PLACED` or `ACCEPTED` stage |

## Standard Guardrail Error Codes

- `ALLERGEN_VIOLATION` (`422`) — Dish contains a restricted allergen or has unknown allergens for an allergic user.
- `DIETARY_VIOLATION` (`422`) — Dish violates `veg`, `jain`, or `eggetarian` profile.
- `BUDGET_EXCEEDED` (`422`) — Complete cart total (subtotal + delivery + 5% GST) exceeds `default_budget`.
- `RESTAURANT_CLOSED` (`422`) — Target restaurant has `is_open: false`.
- `HIGH_VALUE_APPROVAL_REQUIRED` (`422`) — Total exceeds `₹2,000` and `high_value_confirmed` is not `true`.
- `INVALID_CONFIRMATION` (`422`) — Confirmation ID is missing, expired, already used, or invalidated by cart edits.
- `CONFIRMATION_OWNERSHIP_MISMATCH` (`403`) — Confirmation ID belongs to another user.
- `ORDER_NOT_CANCELLABLE` (`400`) — Order has already progressed past `ACCEPTED` or was already cancelled.
