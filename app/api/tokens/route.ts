import { userFromRequest } from "@/lib/auth";
import { errorResponse, json, unauthorized } from "@/lib/http";
import { issueApiToken } from "@/lib/users";

export async function POST(req: Request) {
  try {
    const user = await userFromRequest(req);
    if (!user) return unauthorized();
    const token = await issueApiToken(user);
    return json({ token, note: "Shown once. Use as Authorization: Bearer <token> at /mcp." }, 201);
  } catch (err) { return errorResponse(err); }
}

export const preferredRegion = "sin1"; // next to Neon (Singapore)
