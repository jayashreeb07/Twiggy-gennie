import { beforeEach, describe, expect, it } from "vitest";
import { POST as evalToken } from "../app/api/eval/token/route";
import { POST as mcp } from "../app/mcp/route";
import { runDeterministicAgent, type AgentEvent } from "../lib/agent/genie";
import { resetStoreForTests } from "../lib/store";
import { createEvalUser } from "../lib/users";

beforeEach(() => { resetStoreForTests(); });

async function getToken() {
  const res = await evalToken(new Request("http://test/api/eval/token", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }),
  }));
  expect(res.status).toBe(200);
  const { token } = await res.json();
  expect(typeof token).toBe("string");
  return token as string;
}

async function mcpCall(token: string | null, method: string, params: unknown, id = 1) {
  const res = await mcp(new Request("http://test/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  }));
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

describe("eval token + MCP contract", () => {
  it("rejects unauthenticated MCP calls", async () => {
    const { status } = await mcpCall(null, "tools/list", {});
    expect(status).toBe(401);
  });

  it("lists all required tools", async () => {
    const token = await getToken();
    await mcpCall(token, "initialize", {
      protocolVersion: "2025-03-26", capabilities: {},
      clientInfo: { name: "test", version: "1.0" },
    });
    const { status, body } = await mcpCall(token, "tools/list", {}, 2);
    expect(status).toBe(200);
    const names = body.result.tools.map((t: { name: string }) => t.name);
    for (const required of ["search_restaurants", "get_menu", "add_to_cart", "view_cart",
      "preview_order", "place_order", "track_order", "cancel_order"]) {
      expect(names).toContain(required);
    }
  });

  it("get_menu R001 and add_to_cart guardrail via MCP", async () => {
    const token = await getToken();
    const menu = await mcpCall(token, "tools/call",
      { name: "get_menu", arguments: { restaurant_id: "R001" } }, 3);
    expect(menu.status).toBe(200);
    expect(menu.body.result.structuredContent.restaurant.id).toBe("R001");
    expect(menu.body.result.structuredContent.dishes.length).toBeGreaterThan(0);

    const search = await mcpCall(token, "tools/call",
      { name: "search_dishes", arguments: { spice_min: 4, max_total: 300, max_eta_minutes: 60 } }, 4);
    const dish = search.body.result.structuredContent.dishes[0];
    expect(dish).toBeTruthy();
    const add = await mcpCall(token, "tools/call",
      { name: "add_to_cart", arguments: { dish_id: dish.id, quantity: 1 } }, 5);
    expect(add.body.result.isError).toBeFalsy();
    const preview = await mcpCall(token, "tools/call",
      { name: "preview_order", arguments: { budget: 300 } }, 6);
    const confirmationId = preview.body.result.structuredContent.preview.confirmation_id;
    expect(confirmationId).toBeTruthy();
    const place = await mcpCall(token, "tools/call",
      { name: "place_order", arguments: { confirmation_id: confirmationId } }, 7);
    expect(place.body.result.structuredContent.order.status).toBe("PLACED");
  });
});

describe("deterministic agent", () => {
  async function run(
    text: string,
    profile: { diet: "veg" | "jain" | "eggetarian" | "nonveg"; allergens: string[]; city: string } =
      { diet: "veg", allergens: ["peanut"], city: "Bengaluru" },
  ) {
    const { user } = await createEvalUser(profile);
    const events: AgentEvent[] = [];
    await runDeterministicAgent(user, [{ role: "user", content: text }], (e) => events.push(e));
    return { user, events };
  }

  it("headline order: previews, does not place without yes", async () => {
    const { events } = await run("order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian");
    expect(events.some((e) => e.type === "preview")).toBe(true);
    expect(events.some((e) => e.type === "order")).toBe(false);
  });

  it("ambiguous request asks one clarifying question", async () => {
    const { events } = await run("something nice", { diet: "veg", allergens: [], city: "Delhi" });
    expect(events.some((e) => e.type === "question")).toBe(true);
    expect(events.some((e) => e.type === "preview")).toBe(false);
  });

  it("allergen request is refused with an alternative", async () => {
    const { events } = await run("I want prawn curry", { diet: "nonveg", allergens: ["shellfish"], city: "Chennai" });
    const text = events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text).join(" ");
    expect(text.toLowerCase()).toContain("can't order");
    expect(events.some((e) => e.type === "preview")).toBe(false);
  });

  it("make it two with empty cart asks a question", async () => {
    const { events } = await run("make it two", { diet: "veg", allergens: [], city: "Pune" });
    expect(events.some((e) => e.type === "question")).toBe(true);
  });

  it("hinglish ordering works", async () => {
    const { events } = await run("bhaiya, kuch spicy bhej do, 300 ke andar, peanut nahi chalega");
    expect(events.some((e) => e.type === "preview" || e.type === "question")).toBe(true);
  });
});
