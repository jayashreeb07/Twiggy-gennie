# Twiggy Genie — Architecture

## The one idea

**The LLM understands language. Deterministic code decides safety.**

Most food-ordering agents put safety rules in the system prompt. That fails
the moment a judge, another AI assistant, or an injected menu description
talks to the MCP server directly, bypassing the chatbot. So every rule —
diet, allergens, closed restaurants, grand-total budget, confirmation before
ordering — lives in the commerce service layer, and every front door (REST,
MCP tools, Genie agent) calls that same layer. There is no path to an unsafe
order that skips the checks.

```
Claude / ChatGPT / Cursor ──MCP (bearer)──┐
Genie web chat ──NDJSON stream────────────┼─> commerce service ─> store
REST clients ─────────────────────────────┘    (guardrails,        (Postgres in prod,
                                                pricing, ETA,        in-memory locally)
                                                confirmation)        + bundled catalogue
```

## Diagram

```mermaid
flowchart LR
  U[User / Genie web chat] --> A[Genie agent: LLM or deterministic]
  X[External AI assistant] -->|Bearer token| M[MCP server /mcp]
  A --> S[Commerce service + guardrails]
  M --> S
  S --> C[(Catalogue JSON: 120 restaurants, 3000 dishes)]
  S --> D[(Neon Postgres: users, profiles, carts, confirmations, orders, tokens)]
```

## Data model

Live tables in Postgres: `users`, `profiles` (address, city, diet, allergens,
default budget), `api_tokens` (hashed), `carts` + `cart_items`,
`confirmations` (cart hash, total, expiry, used-at), `orders` +
`order_events`. The catalogue (restaurants/dishes) is bundled JSON served from
memory with dataset IDs preserved exactly; raw restaurant descriptions are
quarantined and only cleaned text is served.

## Layers

### Catalogue (`lib/catalog.ts`)
The provided dataset (120 restaurants, 3,000 dishes) is bundled as JSON with
IDs kept exactly (`R001`, `D0001`) because automated tests use them. In
production the same rows are seeded into Postgres on first use. Restaurant
descriptions are split at load time: `descriptionRaw` (audit only, never
served) and `descriptionClean` (instruction-like sentences stripped by a
conservative filter in `lib/commerce/clean-description.ts`). Eight dataset
descriptions are altered by this quarantine.

### Guardrail engine (`lib/commerce/guardrails.ts`)
Pure functions, table-tested:
- **Diet:** veg → veg only; Jain → veg + `jain_friendly`; eggetarian → veg +
  egg; non-veg → all.
- **Allergens:** alias normalisation (`peanuts→peanut`, `prawn→shellfish`,
  `milk→dairy`, `tree nuts→tree_nut`, …), checked against the dish's allergen
  list *and* allergen keywords in the dish name (defence in depth — a
  "Prawn Curry" with an empty allergen list is still blocked for shellfish).
- **Closed restaurants** cannot take cart additions or orders; search
  excludes them.
- **Budget** is compared against the grand total (subtotal + delivery fee +
  5% tax), never the dish price. A budget stated in the request is a hard
  cap that can only tighten the profile default. The profile default is
  enforced too — except high-value orders (> ₹2,000), which go through
  explicit re-confirmation where the user consciously overrides it. It is
  never silently exceeded.
- Every refusal is structured (`code`, `message`, `reasons[]`,
  `alternatives[]`) with safe alternatives, so agents recover instead of
  dead-ending.

### Commerce service (`lib/commerce/service.ts`)
Search (filters + ETA from prep time and haversine travel at 25 km/h),
menus with per-dish `safe_for_you` flags, `search_dishes` (only safe,
orderable dishes, ranked, with `why_it_fits`), single-restaurant carts,
pricing, preview/place, tracking and cancellation. Money is integer rupees.
Order status is derived lazily from `placed_at` (demo-speed simulator:
PLACED 0s → ACCEPTED 30s → PREPARING 90s → OUT_FOR_DELIVERY 4m →
DELIVERED 8m), which is serverless-safe and needs no cron.

### Confirmation flow
`preview_order` validates the whole cart, then stores a confirmation:
`SHA-256(user + sorted items + quantities + total + address)`, 5-minute
expiry, single-use. **Any cart mutation invalidates outstanding
confirmations.** `place_order` re-validates everything (never trusting
preview-time state), checks ownership/expiry/single-use/hash, requires
`confirm_high_value` above ₹2,000, then creates the order and burns the
confirmation.

*Why in code, not prompt:* prompts can be talked around by users, other
agents, or injected menu text. A hash-bound, expiring, single-use token tied
to the exact cart cannot. Changing the cart after preview — the classic
bait-and-switch — invalidates it automatically.

### MCP server (`lib/mcp/server.ts`, `app/mcp/route.ts`)
Official MCP TypeScript SDK, Streamable HTTP in **stateless mode** (new
server per request, JSON responses), so it works on serverless and with MCP
Inspector / Claude Desktop / Cursor. Bearer auth is resolved before any tool
runs; the authenticated user is bound into the tool handlers, and tools never
accept a user id — per-user isolation cannot be talked around. The 8 required
tools plus `search_dishes`, `update_cart_item`, `remove_from_cart` and
`get_profile` (extra tools make "spicy under ₹300 in 30 minutes" one call
and multi-turn edits possible). Inputs are typed Zod schemas shared with the
REST/agent layers; outputs are `structuredContent` plus a text summary;
errors carry stable codes.

`POST /api/eval/token` implements the required contract exactly: fresh user
with the given diet/allergens/city/budget (city-centroid coordinates),
returns `{ token }` usable as the MCP bearer token. Only the token's SHA-256
hash is stored.

### Genie agent (`lib/agent/`)
Two modes, same tools, same safety:
- **Deterministic** (no API key): a policy-driven agent that parses
  constraints (budget, ETA, spice, cuisine, dish, quantity, stated allergens,
  Hinglish), acts when there's enough signal, asks exactly one clarifying
  question when ambiguous, refuses + offers a safe alternative on profile
  conflicts, handles multi-turn cart edits, and always previews and waits
  for an explicit yes. This is the mode evals run in, so results are
  reproducible without a key.
- **LLM** (`GEMINI_API_KEY` or `GROQ_API_KEY`): Vercel AI SDK tool-calling
  agent with the same commerce tools — **except `place_order`, which is
  deliberately not exposed to the model.** Ordering happens only from the
  confirmation card or an explicit yes handled outside the model. If the LLM
  call fails, it falls back to the deterministic agent.

*Ask vs act:* signal-based. Dish/cuisine + constraints → act and propose.
Vague or context-free ("something nice", "make it two" with an empty cart) →
one clarifying question. Safety conflicts → refuse with an alternative,
never "are you sure?" about an allergen.

### Store (`lib/store/`)
One interface, two implementations: Postgres (Neon) when `DATABASE_URL` is
set — live tables created if missing on first use (the catalogue is bundled
JSON served from memory, keeping cold starts fast), so a fresh database
deploys cleanly — and an in-memory store otherwise, so the
whole app (including MCP and evals) runs and tests locally with no accounts.
Production must set `DATABASE_URL`: serverless instances don't share memory.

### Auth (`lib/auth/`)
Scrypt password hashing with per-user salt, HMAC-signed httpOnly session
cookies, and hashed bearer API tokens. No endpoint trusts a user id from the
request body.

## Injection defence, layered
1. Seed/load time: raw descriptions quarantined, cleaned text only.
2. Tool time: structured fields + cleaned description; no raw dataset text
   reaches any LLM.
3. Agent time: system prompt treats tool output as data (backstop only).
4. Action time: even a fooled agent cannot set a different address, skip
   confirmation, or add an allergen dish — the service layer refuses.
5. Evals assert injected instructions have no effect on actions or address.

## Evals (`evals/run-evals.ts`)
All 40 sample intents end to end over HTTP, asserting diet/allergen/budget/
confirmation/clarifying/refusal/high-value/injection expectations from the
actual cart and order state, plus a deterministic adversarial MCP suite
(unauthenticated calls, direct allergen adds, confirmation reuse, cross-user
access). First run: 32/40, 0 violations. After fixing cuisine-fallback,
high-value-vs-budget ordering, and negation parsing: **40/40, 0 constraint
violations, adversarial 10/10** (deterministic mode; see README).

## Trade-offs and known limitations
- **Catalogue is bundled JSON** (also seeded to Postgres). Fine at 3,000
  dishes; a real deployment would query Postgres with indexes.
- **Order lifecycle is a time-based simulator** at demo speed, not real
  restaurant/rider events. Status derivation is lazy on read.
- **In-memory mode is for local/testing only** — data resets and isn't
  shared across instances. Production requires `DATABASE_URL`.
- **LLM mode is untested without a key** in this environment; it compiles,
  shares the tested tool layer, cannot place orders, and falls back to the
  deterministic agent on failure. Eval numbers are from deterministic mode.
- **Delivery fee is intentionally gentle** (₹15 + ₹2/km, cap ₹40) so small
  stated budgets remain achievable; the grand-total rule still catches traps.
- No payments, no real restaurant integration, no group orders/voice —
  core safety and contract first, per the scoring weights.
