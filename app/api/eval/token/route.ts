import { errorResponse, json } from "@/lib/http";
import { evalTokenSchema } from "@/lib/schemas";
import { createEvalUser } from "@/lib/users";

/** Required contract: fresh user with the given profile -> MCP bearer token. */
export async function POST(req: Request) {
  try {
    const body = evalTokenSchema.parse(await req.json());
    const { token } = await createEvalUser(body);
    return json({ token });
  } catch (err) { return errorResponse(err); }
}

export const preferredRegion = "sin1"; // next to Neon (Singapore)
