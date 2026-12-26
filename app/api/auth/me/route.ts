import { userFromRequest } from "@/lib/auth";
import { getProfileView } from "@/lib/commerce/service";
import { errorResponse, json, unauthorized } from "@/lib/http";
import { storeMode } from "@/lib/store";

export async function GET(req: Request) {
  try {
    const user = await userFromRequest(req);
    if (!user) return unauthorized();
    return json({ user: { id: user.id, email: user.email, name: user.name },
      profile: await getProfileView(user), store_mode: storeMode(),
      agent_mode: process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY ? "llm" : "deterministic" });
  } catch (err) { return errorResponse(err); }
}

export const preferredRegion = "sin1"; // next to Neon (Singapore)
