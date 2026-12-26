import { sessionCookieHeader, signSession } from "@/lib/auth";
import { errorResponse, json } from "@/lib/http";
import { signupSchema } from "@/lib/schemas";
import { createUserWithProfile } from "@/lib/users";

export async function POST(req: Request) {
  try {
    const body = signupSchema.parse(await req.json());
    const user = await createUserWithProfile(body);
    if (!user) return json({ error: { code: "EMAIL_EXISTS", message: "An account with that email already exists." } }, 409);
    return json({ user: { id: user.id, email: user.email, name: user.name } }, 201,
      { "set-cookie": sessionCookieHeader(signSession(user.id)) });
  } catch (err) { return errorResponse(err); }
}

export const preferredRegion = "sin1"; // next to Neon (Singapore)
