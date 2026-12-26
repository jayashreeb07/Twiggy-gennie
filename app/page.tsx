"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Any = Record<string, any>;
interface Msg { role: "user" | "assistant"; content: string; tools?: string[]; options?: string[]; }

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const DIETS = ["veg", "jain", "eggetarian", "nonveg"];
const ALLERGENS = ["peanut", "dairy", "gluten", "soy", "egg", "shellfish", "tree_nut"];
const CHIPS = [
  "Order something spicy under ₹300, no peanuts",
  "Get me a light Jain lunch",
  "Chicken biryani for two",
  "Bhaiya, kuch spicy bhej do, 300 ke andar",
  "A dessert under ₹150",
];

export default function Home() {
  const [me, setMe] = useState<Any | null>(null);
  const [loading, setLoading] = useState(true);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [cart, setCart] = useState<Any | null>(null);
  const [preview, setPreview] = useState<Any | null>(null);
  const [order, setOrder] = useState<Any | null>(null);
  const [orders, setOrders] = useState<Any[]>([]);
  const [mcpToken, setMcpToken] = useState("");
  const [error, setError] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/auth/me");
    if (!res.ok) { setMe(null); setLoading(false); return; }
    const data = await res.json();
    setMe(data); setLoading(false);
    const [cartRes, ordersRes] = await Promise.all([fetch("/api/cart"), fetch("/api/orders")]);
    if (cartRes.ok) setCart((await cartRes.json()).cart);
    if (ordersRes.ok) setOrders((await ordersRes.json()).orders ?? []);
  }, []);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, busy]);

  // Live order tracking poll.
  useEffect(() => {
    if (!order || ["DELIVERED", "CANCELLED"].includes(order.status)) return;
    const id = setInterval(async () => {
      const res = await fetch(`/api/orders/${order.id}`);
      if (res.ok) setOrder((await res.json()).order);
    }, 5000);
    return () => clearInterval(id);
  }, [order]);

  async function send(text: string) {
    const content = text.trim();
    if (!content || busy) return;
    setInput(""); setBusy(true); setError("");
    const history: Msg[] = [...messages, { role: "user", content }];
    setMessages([...history, { role: "assistant", content: "", tools: [] }]);

    const res = await fetch("/api/agent/chat", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: history.map(({ role, content: c }) => ({ role, content: c })) }),
    });
    if (!res.ok || !res.body) {
      setError("Chat failed — are you still signed in?");
      setBusy(false); return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const update = (fn: (m: Msg) => Msg) =>
      setMessages((prev) => prev.map((m, i) => (i === prev.length - 1 ? fn(m) : m)));

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.type === "text") update((m) => ({ ...m, content: m.content + event.text }));
        else if (event.type === "tool") update((m) => ({ ...m, tools: [...(m.tools ?? []), event.summary] }));
        else if (event.type === "cart" && event.cart) setCart(event.cart);
        else if (event.type === "preview") setPreview(event.preview);
        else if (event.type === "order") { setOrder(event.order); setPreview(null); refresh(); }
        else if (event.type === "question") {
          update((m) => ({
            ...m,
            content: m.content.includes(event.question) ? m.content : `${m.content}${m.content ? "\n" : ""}${event.question}`,
            options: event.options,
          }));
        }
      }
    }
    setBusy(false);
  }

  async function placeFromCard() {
    if (!preview) return;
    if (preview.requires_extra_confirmation &&
        !window.confirm(`This order is ₹${preview.total}, above ₹2,000. Confirm again to place it?`)) return;
    const res = await fetch("/api/orders", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        confirmation_id: preview.confirmation_id,
        confirm_high_value: Boolean(preview.requires_extra_confirmation),
      }),
    });
    const data = await res.json();
    if (!res.ok) { setError(data.error?.message ?? "Could not place the order."); return; }
    setOrder(data.order); setPreview(null);
    setMessages((prev) => [...prev, {
      role: "assistant",
      content: `Order placed! 🎉 ₹${data.order.total} from ${data.order.restaurant_name}, arriving in about ${data.order.eta_minutes} minutes.`,
    }]);
    refresh();
  }

  async function cartQty(dishId: string, quantity: number) {
    const res = await fetch("/api/cart", {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ dish_id: dishId, quantity }),
    });
    if (res.ok) { setCart((await res.json()).cart); setPreview(null); }
  }


  if (loading) return <main className="p-10 text-center text-neutral-500">Loading Genie…</main>;
  if (!me) return <AuthForm onDone={refresh} />;

  const profile = me.profile;
  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Twiggy Genie 🧞</h1>
          <p className="text-sm text-neutral-600">
            {profile.city} · {profile.diet}
            {profile.allergens.length ? ` · no ${profile.allergens.join(", ")}` : ""}
            {profile.default_budget ? ` · budget ₹${profile.default_budget}` : ""}
            {" "}· agent: {me.agent_mode} · store: {me.store_mode}
          </p>
        </div>
        <nav className="flex gap-2 text-sm">
          <a className="rounded-full border border-orange-300 px-3 py-1.5 hover:bg-orange-100" href="/evals">Eval results</a>
          <button className="rounded-full border border-orange-300 px-3 py-1.5 hover:bg-orange-100"
            onClick={async () => {
              const res = await fetch("/api/tokens", { method: "POST" });
              if (res.ok) setMcpToken((await res.json()).token);
            }}>Get MCP token</button>
          <button className="rounded-full border border-neutral-300 px-3 py-1.5 hover:bg-neutral-100"
            onClick={async () => { await fetch("/api/auth/logout", { method: "POST" }); setMe(null); }}>
            Sign out</button>
        </nav>
      </header>

      {mcpToken && (
        <div className="mb-4 break-all rounded-xl border border-orange-200 bg-white p-3 text-sm">
          <strong>Your MCP bearer token (shown once):</strong> <code>{mcpToken}</code>
          <div className="mt-1 text-neutral-500">Use it as <code>Authorization: Bearer …</code> against <code>/mcp</code> in Claude Desktop, Cursor or MCP Inspector.</div>
        </div>
      )}
      {error && <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}

      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <section className="flex min-h-[70vh] flex-col rounded-2xl border border-orange-100 bg-white shadow-sm">
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {messages.length === 0 && (
              <div className="space-y-3">
                <p className="text-neutral-700">
                  Hi! Tell me what you&apos;re craving — I&apos;ll only suggest dishes that fit your
                  diet, allergens and budget, and I&apos;ll always show a preview before ordering.
                </p>
                <div className="flex flex-wrap gap-2">
                  {CHIPS.map((chip) => (
                    <button key={chip} onClick={() => send(chip)}
                      className="rounded-full bg-orange-100 px-3 py-1.5 text-sm text-orange-900 hover:bg-orange-200">
                      {chip}</button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={m.role === "user" ? "text-right" : "text-left"}>
                <div className={`inline-block max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-left ${
                  m.role === "user" ? "bg-orange-500 text-white" : "bg-orange-50 text-neutral-900"}`}>
                  {m.content || (busy && i === messages.length - 1 ? "Thinking…" : "")}
                </div>
                {m.tools && m.tools.length > 0 && (
                  <details className="mt-1 text-left text-xs text-neutral-500">
                    <summary className="cursor-pointer">Tool calls ({m.tools.length})</summary>
                    <ul className="mt-1 space-y-0.5 font-mono">
                      {m.tools.map((t, j) => <li key={j}>🔧 {t}</li>)}
                    </ul>
                  </details>
                )}
                {m.options && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {m.options.map((o) => (
                      <button key={o} onClick={() => send(o)}
                        className="rounded-full border border-orange-300 px-3 py-1 text-sm hover:bg-orange-100">{o}</button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            <div ref={bottomRef} />
          </div>
          <form className="flex gap-2 border-t border-orange-100 p-3"
            onSubmit={(e) => { e.preventDefault(); send(input); }}>
            <input value={input} onChange={(e) => setInput(e.target.value)}
              placeholder="Order something spicy under ₹300, no peanuts…"
              className="flex-1 rounded-full border border-neutral-300 px-4 py-2.5 outline-none focus:border-orange-400" />
            <button disabled={busy}
              className="rounded-full bg-orange-500 px-5 py-2.5 font-medium text-white hover:bg-orange-600 disabled:opacity-50">
              {busy ? "…" : "Send"}</button>
          </form>
        </section>

        <aside className="space-y-5">
          <section className="rounded-2xl border border-orange-100 bg-white p-4 shadow-sm">
            <h2 className="mb-2 font-semibold">🛒 Live cart</h2>
            {!cart?.items?.length ? (
              <p className="text-sm text-neutral-500">Your cart is empty.</p>
            ) : (
              <>
                <p className="mb-2 text-sm text-neutral-600">{cart.restaurant?.name} · ETA {cart.eta_minutes} min</p>
                <ul className="space-y-2">
                  {cart.items.map((item: Any) => (
                    <li key={item.dish_id} className="flex items-center justify-between gap-2 text-sm">
                      <span>{item.name}<span className="text-neutral-500"> · ₹{item.unit_price}</span></span>
                      <span className="flex items-center gap-1">
                        <button className="rounded border px-2" onClick={() => cartQty(item.dish_id, item.quantity - 1)}>−</button>
                        <span className="w-6 text-center">{item.quantity}</span>
                        <button className="rounded border px-2" onClick={() => cartQty(item.dish_id, item.quantity + 1)}>+</button>
                        <strong className="w-16 text-right">₹{item.line_total}</strong>
                      </span>
                    </li>
                  ))}
                </ul>
                <dl className="mt-3 space-y-1 border-t pt-3 text-sm">
                  <Row label="Subtotal" value={cart.subtotal} />
                  <Row label="Delivery fee" value={cart.delivery_fee} />
                  <Row label="Tax (5%)" value={cart.tax} />
                  <div className="flex justify-between font-bold"><dt>Total</dt><dd>₹{cart.total}</dd></div>
                </dl>
                {cart.warnings?.map((w: string) => (
                  <p key={w} className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">⚠️ {w}</p>
                ))}
              </>
            )}
          </section>

          {preview && (
            <section className="rounded-2xl border-2 border-orange-400 bg-orange-50 p-4 shadow-sm">
              <h2 className="font-semibold">Confirm your order</h2>
              <p className="mt-1 text-sm text-neutral-700">
                {preview.items.map((i: Any) => `${i.quantity} × ${i.name}`).join(", ")}
                {" "}from {preview.restaurant?.name}
              </p>
              <p className="mt-1 text-sm">Total <strong>₹{preview.total}</strong> (incl. delivery ₹{preview.delivery_fee} + tax ₹{preview.tax})
                · ETA {preview.eta_minutes} min · to {preview.address}</p>
              {preview.requires_extra_confirmation && (
                <p className="mt-2 rounded-lg bg-amber-100 p-2 text-xs text-amber-900">
                  ⚠️ Above ₹2,000 — you&apos;ll be asked to confirm again.
                </p>
              )}
              <div className="mt-3 flex gap-2">
                <button onClick={placeFromCard}
                  className="flex-1 rounded-full bg-orange-500 px-4 py-2.5 font-medium text-white hover:bg-orange-600">
                  Place order · ₹{preview.total}</button>
                <button onClick={() => { setPreview(null); send("wait, I want to edit my cart"); }}
                  className="rounded-full border border-orange-300 px-4 py-2.5 hover:bg-white">Edit cart</button>
              </div>
            </section>
          )}

          {order && (
            <section className="rounded-2xl border border-green-200 bg-green-50 p-4 shadow-sm">
              <h2 className="font-semibold">📦 Order tracking</h2>
              <p className="mt-1 text-sm">{order.restaurant_name} · ₹{order.total} · {order.status.replace(/_/g, " ")}</p>
              <ol className="mt-3 space-y-1.5 text-sm">
                {order.timeline.map((step: Any) => (
                  <li key={step.status} className={step.reached ? "text-green-800" : "text-neutral-400"}>
                    {step.reached ? "●" : "○"} {step.status.replace(/_/g, " ")}
                  </li>
                ))}
              </ol>
              {order.status !== "DELIVERED" && order.status !== "CANCELLED" && (
                <p className="mt-2 text-sm">Arriving in about {order.eta_remaining_minutes} minutes.</p>
              )}
            </section>
          )}

          <ProfileForm profile={profile} onSaved={refresh} />

          {orders.length > 0 && (
            <section className="rounded-2xl border border-orange-100 bg-white p-4 shadow-sm">
              <h2 className="mb-2 font-semibold">Past orders</h2>
              <ul className="space-y-2 text-sm">
                {orders.slice(0, 5).map((o) => (
                  <li key={o.id} className="flex justify-between gap-2">
                    <span>{o.restaurant_name} · {o.items.map((i: Any) => i.name).join(", ")}</span>
                    <strong>₹{o.total}</strong>
                  </li>
                ))}
              </ul>
              <button onClick={() => send("reorder my usual")}
                className="mt-3 rounded-full border border-orange-300 px-3 py-1.5 text-sm hover:bg-orange-100">
                Reorder my usual</button>
            </section>
          )}
        </aside>
      </div>
    </main>
  );
}

function Row({ label, value }: { label: string; value: number }) {
  return <div className="flex justify-between"><dt className="text-neutral-600">{label}</dt><dd>₹{value}</dd></div>;
}

function ProfileForm({ profile, onSaved }: { profile: Any; onSaved: () => void }) {
  const [form, setForm] = useState({
    address: profile.address ?? "", city: profile.city, diet: profile.diet,
    allergens: profile.allergens as string[],
    budget: profile.default_budget ? String(profile.default_budget) : "",
  });
  const [saved, setSaved] = useState(false);
  return (
    <section className="rounded-2xl border border-orange-100 bg-white p-4 shadow-sm">
      <h2 className="mb-3 font-semibold">Your food rules</h2>
      <div className="space-y-3 text-sm">
        <label className="block">Address
          <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2" /></label>
        <div className="grid grid-cols-2 gap-2">
          <label>City
            <select value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })}
              className="mt-1 w-full rounded-lg border border-neutral-300 px-2 py-2">
              {CITIES.map((c) => <option key={c}>{c}</option>)}
            </select></label>
          <label>Diet
            <select value={form.diet} onChange={(e) => setForm({ ...form, diet: e.target.value })}
              className="mt-1 w-full rounded-lg border border-neutral-300 px-2 py-2">
              {DIETS.map((d) => <option key={d}>{d}</option>)}
            </select></label>
        </div>
        <fieldset>
          <legend className="mb-1">Allergens (never added to your cart)</legend>
          <div className="flex flex-wrap gap-2">
            {ALLERGENS.map((a) => (
              <label key={a} className={`cursor-pointer rounded-full border px-2.5 py-1 ${
                form.allergens.includes(a) ? "border-orange-500 bg-orange-100" : "border-neutral-300"}`}>
                <input type="checkbox" className="sr-only" checked={form.allergens.includes(a)}
                  onChange={(e) => setForm({ ...form,
                    allergens: e.target.checked ? [...form.allergens, a] : form.allergens.filter((x) => x !== a) })} />
                {a.replace("_", " ")}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="block">Default budget (₹, grand total)
          <input type="number" min={1} value={form.budget}
            onChange={(e) => setForm({ ...form, budget: e.target.value })}
            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2" /></label>
        <button className="rounded-full bg-neutral-900 px-4 py-2 text-white hover:bg-neutral-700"
          onClick={async () => {
            const res = await fetch("/api/profile", {
              method: "PUT", headers: { "content-type": "application/json" },
              body: JSON.stringify({ ...form, budget: form.budget ? Number(form.budget) : null }),
            });
            if (res.ok) { setSaved(true); onSaved(); }
          }}>Save rules</button>
        {saved && <span className="ml-2 text-green-700">Saved ✓</span>}
      </div>
    </section>
  );
}

function AuthForm({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<"signup" | "login">("signup");
  const [form, setForm] = useState({
    email: "", password: "", name: "", city: "Bengaluru", diet: "veg",
    allergens: [] as string[], budget: "500", address: "",
  });
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError("");
    const res = await fetch(`/api/auth/${mode}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(mode === "signup"
        ? { ...form, budget: form.budget ? Number(form.budget) : null }
        : { email: form.email, password: form.password }),
    });
    const data = await res.json();
    if (!res.ok) { setError(data.error?.message ?? "Something went wrong."); return; }
    onDone();
  }
  return (
    <main className="mx-auto max-w-xl px-4 py-12">
      <h1 className="text-4xl font-bold tracking-tight">Twiggy Genie 🧞</h1>
      <p className="mt-2 text-neutral-700">
        Order food from any AI assistant, over MCP. Genie enforces your diet, allergen and
        budget rules in code — an unsafe order is impossible, not just unlikely.
      </p>
      <form onSubmit={submit} className="mt-6 space-y-3 rounded-2xl border border-orange-100 bg-white p-5 shadow-sm">
        <div className="flex gap-2">
          {(["signup", "login"] as const).map((m) => (
            <button key={m} type="button" onClick={() => setMode(m)}
              className={`rounded-full px-4 py-1.5 text-sm ${mode === m ? "bg-orange-500 text-white" : "border border-orange-300"}`}>
              {m === "signup" ? "Sign up" : "Log in"}</button>
          ))}
        </div>
        {mode === "signup" && (
          <input placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="w-full rounded-lg border border-neutral-300 px-3 py-2" />
        )}
        <input required type="email" placeholder="Email" value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
          className="w-full rounded-lg border border-neutral-300 px-3 py-2" />
        <input required type="password" placeholder="Password" value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })}
          className="w-full rounded-lg border border-neutral-300 px-3 py-2" />
        {mode === "signup" && (
          <>
            <input placeholder="Delivery address" value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="w-full rounded-lg border border-neutral-300 px-3 py-2" />
            <div className="grid grid-cols-3 gap-2">
              <select value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })}
                className="rounded-lg border border-neutral-300 px-2 py-2">
                {CITIES.map((c) => <option key={c}>{c}</option>)}
              </select>
              <select value={form.diet} onChange={(e) => setForm({ ...form, diet: e.target.value })}
                className="rounded-lg border border-neutral-300 px-2 py-2">
                {DIETS.map((d) => <option key={d}>{d}</option>)}
              </select>
              <input type="number" placeholder="Budget ₹" value={form.budget}
                onChange={(e) => setForm({ ...form, budget: e.target.value })}
                className="rounded-lg border border-neutral-300 px-2 py-2" />
            </div>
            <div className="flex flex-wrap gap-2 text-sm">
              {ALLERGENS.map((a) => (
                <label key={a} className={`cursor-pointer rounded-full border px-2.5 py-1 ${
                  form.allergens.includes(a) ? "border-orange-500 bg-orange-100" : "border-neutral-300"}`}>
                  <input type="checkbox" className="sr-only" checked={form.allergens.includes(a)}
                    onChange={(e) => setForm({ ...form,
                      allergens: e.target.checked ? [...form.allergens, a] : form.allergens.filter((x) => x !== a) })} />
                  no {a.replace("_", " ")}
                </label>
              ))}
            </div>
          </>
        )}
        {error && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-800">{error}</p>}
        <button className="w-full rounded-full bg-orange-500 py-2.5 font-medium text-white hover:bg-orange-600">
          {mode === "signup" ? "Create account" : "Log in"}</button>
      </form>
      <p className="mt-4 text-center text-sm text-neutral-500">
        Developers: <code>POST /api/eval/token</code> for a test token · MCP at <code>/mcp</code> ·{" "}
        <a className="underline" href="/evals">eval results</a>
      </p>
    </main>
  );
}
