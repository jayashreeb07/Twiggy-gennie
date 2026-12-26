import { userFromRequest } from "@/lib/auth";
import { runDeterministicAgent, type AgentEvent, type ChatMessage } from "@/lib/agent/genie";
import { llmConfigured, runLlmAgent } from "@/lib/agent/llm";
import { errorResponse, unauthorized } from "@/lib/http";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  messages: z.array(z.object({
    role: z.enum(["user", "assistant"]), content: z.string().min(1),
  })).min(1),
});

/**
 * Genie chat: NDJSON event stream (text, tool trace, cart, preview, order,
 * question). Uses the LLM when GEMINI_API_KEY/GROQ_API_KEY is set, otherwise
 * the deterministic agent. Confirmation replies ("yes") always go through
 * the deterministic path so ordering never depends on the model.
 */
export async function POST(req: Request) {
  try {
    const user = await userFromRequest(req);
    if (!user) return unauthorized();
    const { messages } = bodySchema.parse(await req.json()) as { messages: ChatMessage[] };
    const last = [...messages].reverse().find((m) => m.role === "user")?.content.trim() ?? "";
    const isConfirmation = /^(yes|yeah|yep|ok|okay|sure|confirm|place|haan|theek hai|kar do|no|nope|cancel)\b/i.test(last);
    const mode = llmConfigured() && !isConfirmation ? "llm" : "deterministic";

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const emit = (e: AgentEvent) =>
          controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
        try {
          if (mode === "llm") {
            try { await runLlmAgent(user, messages, emit); }
            catch (err) {
              console.error("LLM agent failed, falling back to deterministic:", err);
              emit({ type: "text", text: "(LLM unavailable — using the built-in agent.) " });
              await runDeterministicAgent(user, messages, emit);
            }
          } else {
            await runDeterministicAgent(user, messages, emit);
          }
        } catch (err) {
          console.error(err);
          emit({ type: "text", text: "Something went wrong on my side — please try again." });
        }
        emit({ type: "done", mode });
        controller.close();
      },
    });
    return new Response(stream, {
      headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" },
    });
  } catch (err) { return errorResponse(err); }
}

export const preferredRegion = "sin1"; // next to Neon (Singapore)
