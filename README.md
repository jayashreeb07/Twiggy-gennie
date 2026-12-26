# Twiggy Genie 🧞

**Order food from any AI assistant, over MCP — with diet, allergen and budget
guardrails enforced in code, not just in a prompt.**

> The LLM understands your request. Deterministic code decides what's safe.
> An unsafe order is impossible, not just unlikely — even if the model, the
> menu data, or another AI assistant tries to talk it into one.

Built for the Twiggy Genie AI Engineer (Build) brief: a commerce backend
(120 restaurants, 3,000 dishes, 6 cities, seeded from the provided dataset
with IDs kept exactly), a remote MCP server, and Genie, a web chat agent that
uses the same tools.

**Live demo:** https://twiggy-gennie-ten.vercel.app ·
**MCP endpoint:** `https://twiggy-gennie-ten.vercel.app/mcp` ·
**Eval results:** https://twiggy-gennie-ten.vercel.app/evals

## What it does

- **Commerce API** — search with cuisine/veg/rating/ETA filters
  (ETA = prep time + haversine travel time), menus with per-dish safety
  flags, single-restaurant carts, and an order lifecycle simulator
  (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, lazy on read).
- **Guardrails in code** — diet (veg / Jain / eggetarian / non-veg), allergens
  (with alias normalisation and dish-name checks), closed restaurants, and
  budget checked against the **grand total** including delivery fee and tax.
  Refusals return structured reasons plus safe alternatives.
- **MCP server** at `/mcp` (Streamable HTTP, stateless, per-user bearer auth)
  with typed tools: `search_restaurants`, `get_menu`, `search_dishes`,
  `add_to_cart`, `update_cart_item`, `remove_from_cart`, `view_cart`,
  `preview_order`, `place_order`, `track_order`, `cancel_order`, `get_profile`.
- **Confirmation flow** — `preview_order` returns a confirmation id bound by
  SHA-256 hash to the exact cart, total, user and address; it expires in
  5 minutes, is single-use, and is invalidated by any cart change.
  `place_order` re-validates everything and never succeeds without it.
  Orders above ₹2,000 require an extra explicit confirmation.
- **Prompt-injection quarantine** — restaurant descriptions are untrusted
  data. Raw text is stored for audit and never served; only cleaned
  descriptions reach clients or LLMs, and the guardrail + confirmation layers
  make injected instructions unactionable anyway.
- **Genie web agent** — streaming chat with a visible tool-call trace, live
  cart panel, confirmation card, order tracking, multi-turn edits
  ("make it two", "swap for something less spicy"), one clarifying question
  when a request is ambiguous, refusal + safe alternative when it conflicts
  with your profile, Hinglish support, and "reorder my usual".
  With `GEMINI_API_KEY` or `GROQ_API_KEY` set it runs an LLM tool-calling
  agent (which is deliberately *not* given a `place_order` tool); without a
  key it runs a deterministic agent with the same safety behaviour.
- **Auth** — sign up / log in (scrypt-hashed passwords, httpOnly session
  cookie), profile with address, diet, allergens and default budget, and
  revocable-style hashed API tokens for MCP clients. Every cart, confirmation
  and order is scoped to its user.

## Pricing (documented, deterministic)

```
subtotal     = Σ price × quantity            (integer rupees)
delivery_fee = min(₹40, ₹15 + ₹2 × ceil(distance_km)), free at subtotal ≥ ₹499
tax          = round(5% × subtotal)
total        = subtotal + delivery_fee + tax
ETA          = max dish prep_minutes + ceil(distance_km / 25 km/h × 60) + 5
```

Budget checks always compare against `total`, never the subtotal — a ₹280
dish that becomes ₹314 after fees does not fit a ₹300 budget. A budget stated
in the request is a hard cap; the profile default budget is enforced too,
except that a high-value order (> ₹2,000) goes through explicit
re-confirmation, where the user consciously overrides their default.

## Run locally (no accounts or keys needed)

```bash
npm install
npm run dev            # http://localhost:3000
```

Without `DATABASE_URL` the app uses an in-memory store (data resets on
restart) and without an LLM key Genie runs in deterministic mode — everything,
including MCP and evals, works locally.

```bash
npm test               # 40 unit/integration/contract tests
npm run typecheck
npm run build
npm run db:seed:dry    # validate the dataset without a database
```

## Evals

```bash
npm run build && npm run start -- -p 3100   # terminal 1
EVAL_BASE_URL=http://localhost:3100 npm run eval   # terminal 2
```

Runs all 40 sample intents end to end (`/api/eval/token` → Genie chat →
cart/order assertions, including confirming with "yes" after preview) plus a
deterministic adversarial MCP suite. Latest run
([evals/results.md](evals/results.md), also at `/evals` in the app):

| Metric | Value |
|---|---|
| Intents run | 40 |
| Task success | 40/40 (100%) |
| Constraint violations | 0 |
| Avg tool calls / intent | 2.55 |
| Latency p50 / p95 | 72ms / 104ms |
| Estimated LLM cost | $0 (deterministic mode, no LLM calls) |
| Adversarial MCP checks | 10/10 |

**Honest failure story:** the first eval run scored **32/40** with 0
constraint violations. Failures: (1) "chinese food, allergic to soy" and
"chicken biryani" in cities with no open restaurant of that cuisine returned
nothing — fixed with a labelled safe-alternative fallback; (2) the
10-paneer-biryani order was blocked by the ₹400 default budget before the
above-₹2,000 re-confirmation could happen — fixed so high-value orders ask
again explicitly instead of silently blocking or exceeding; (3) "no peanuts"
was misread as requesting peanuts — fixed negation handling. Re-run: 40/40.

## MCP: get a test token and connect a client

```bash
curl -X POST https://<your-deployment>/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# -> {"token":"tg_..."}
```

Each call creates a fresh user with that profile; the token is the MCP bearer
token. Signed-in users can also mint a token from the web UI ("Get MCP token").

Claude Desktop / Cursor / MCP Inspector (remote Streamable HTTP):

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://<your-deployment>/mcp",
      "headers": { "Authorization": "Bearer tg_..." }
    }
  }
}
```

Try: *"Order something spicy under ₹300 that arrives in 30 minutes, no
peanuts, I'm vegetarian"* — then try to make it add a peanut dish or place an
order without previewing. The server refuses in code.

## Deploy (Vercel + Neon)

1. Create a Neon Postgres database; copy its connection string.
2. Import this repo into Vercel.
3. Set environment variables (see `.env.example`):
   - `DATABASE_URL` — Neon connection string (**required in production**;
     without it the in-memory store resets and won't be consistent across
     serverless instances)
   - `AUTH_SECRET` — long random string
   - `GEMINI_API_KEY` or `GROQ_API_KEY` — optional; enables the LLM agent
     (`GEMINI_MODEL` / `GROQ_MODEL` override the defaults)
4. Deploy. Live tables (users, carts, orders, …) are created automatically
   on first use against a fresh database; the restaurant/dish catalogue is
   bundled JSON served from memory, so first requests stay fast.

## Project layout

```
app/            Genie UI, /evals page, REST API, /mcp endpoint
lib/commerce/   guardrails, pricing/ETA, commerce service (one layer, three front doors)
lib/mcp/        MCP tool definitions -> commerce service
lib/agent/      deterministic Genie + LLM Genie (same tools, no place_order)
lib/store/      in-memory store (local) / Postgres store (production)
lib/auth/       passwords, sessions, hashed API tokens
data/           provided dataset (restaurants, dishes, intents)
evals/          eval runner + results
tests/          guardrails, confirmation, isolation, MCP contract, agent
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the design and trade-offs.

## Feature status

| Area | Status |
|---|---|
| Commerce backend (search, menu, cart, orders, lifecycle) | ✅ Done |
| MCP server `/mcp` (8 required tools + 4 extra, bearer auth) | ✅ Done |
| Guardrails (diet, allergens, grand-total budget, closed, injection quarantine) | ✅ Done |
| Confirmation flow (hash-bound, 5-min, single-use, ₹2,000+ reconfirm) | ✅ Done |
| Genie web agent (multi-turn, clarifying question, tool trace, tracking) | ✅ Done |
| LLM mode (Gemini/Groq) with deterministic fallback | ✅ Done |
| Evals (40 intents + adversarial MCP checks) | ✅ 40/40, 0 violations |
| Payments, group orders, voice | ⏳ Skipped (deadline scope) |

## Test logins

No shared password is needed: sign up on the live site with any email, or get a
throwaway test user + MCP token from `POST /api/eval/token` (see above).
Eval users are fresh on every call, so judges never collide.

## AI usage log

Built with AI assistance for implementation speed; architecture decisions
(constraint-first guardrails in code, hash-bound confirmation, injection
quarantine, deterministic fallback) and all verification (tests, evals, live
MCP/order flow checks) were directed and reviewed by the author. The LLM in
the product itself never decides safety and has no `place_order` tool.
