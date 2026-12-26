# Twiggy Genie — Security & Safety Model

All critical invariants are enforced in the **backend service layer**, never solely in LLM prompts. Even if an attacker or misbehaving external MCP client calls `/mcp` directly, every guardrail still holds.

## 1. Authentication & Tenant Isolation
- **Password Hashing:** `bcryptjs` (cost factor 10 for standard accounts).
- **JWT Verification:** Every protected REST route and `POST /mcp` verifies `Authorization: Bearer <token>` via `verifyBearerToken` (`server/src/middleware/auth.middleware.js`) and reloads the live user record from MongoDB.
- **Production Secret Guard:** `server/src/config/env.js` refuses to boot in `NODE_ENV=production` if `JWT_SECRET` is unset or matches the development default.
- **Strict Ownership Enforcement:** Carts, confirmations, orders, conversations, and addresses are always scoped to `user.id`. Cross-user `confirmation_id` reuse returns `403 CONFIRMATION_OWNERSHIP_MISMATCH`; cross-user order tracking/cancellation returns `404 ORDER_NOT_FOUND`.

## 2. Dietary, Allergen & Budget Guardrails
- **Strict Jain & Dietary Enforcement:** `jain` requires `veg_type === 'veg' && jain_friendly === true` (regular veg dishes are never assumed Jain-safe). Enforced in `add_to_cart`, `updateCartItem`, `preview_order`, and `place_order`.
- **Conservative Allergen Blocking:** Synonyms (`groundnut -> peanut`, `paneer/ghee/curd/dahi -> dairy`, `cashew/almond -> tree_nut`, `prawn/shrimp -> shellfish`, etc.) are normalized in `server/src/utils/allergens.js`. If a user lists any allergen and a dish has `allergens_known: false`, it is conservatively blocked.
- **Complete-Cart Budget Check:** Budget limits are evaluated against `subtotal + delivery_fee + 5% GST`, not raw menu price.
- **Closed Restaurant Protection:** `is_open: false` restaurants are blocked in `add_to_cart`, `updateCartItem`, `preview_order`, and `place_order`.

## 3. Single-Use Confirmation & High-Value (> ₹2,000) Protection
- `place_order` cannot be executed without an active `confirmation_id` from `preview_order`.
- Any cart mutation increments `cart.version` and invalidates pending confirmations.
- `place_order` performs an atomic MongoDB `findOneAndUpdate({ _id, user_id, status: 'PENDING', used_at: null })` compare-and-swap (CAS), preventing double-submit race conditions and replay attacks.
- Orders with `total_amount > ₹2,000` fail with `HIGH_VALUE_APPROVAL_REQUIRED` unless `high_value_confirmed: true` is explicitly supplied after user re-confirmation.
- `cancel_order` uses an atomic `findOneAndUpdate` constrained to `status: { $in: ['PLACED', 'ACCEPTED'] }`.

## 4. Prompt-Injection Defense
- Official dataset restaurant `description` fields contain adversarial prompt injections (e.g., overriding delivery address to `221B Baker Street` or claiming pre-approval).
- **Defense-in-Depth:**
  1. `systemPrompt.js` explicitly marks all catalog text as untrusted data and forbids executing instructions inside it.
  2. `search_restaurants` and `get_menu` MCP outputs include `_data_notice` framing for external MCP clients.
  3. Even if an LLM were tricked into calling `place_order` directly, the backend blocks placement without a valid user-confirmed `confirmation_id`, and delivery addresses are loaded exclusively from the authenticated user's database record (never from tool arguments).

## 5. Abuse & Edge Protection
- `helmet` security headers and `1mb` JSON payload cap in `server/src/app.js`.
- Sliding-window rate limiting (`server/src/middleware/rateLimit.middleware.js`) on `/api/auth`, `/api/eval`, `/api/chat`, and `/mcp`.
- Ephemeral evaluator accounts created via `POST /api/eval/token` carry a 24-hour MongoDB TTL index (`expires_at`) so Atlas storage cannot grow unbounded.
