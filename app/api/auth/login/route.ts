import { sessionCookieHeader, signSession, verifyPassword } from "@/lib/auth";
import { errorResponse, json } from "@/lib/http";
import { loginSchema } from "@/lib/schemas";
import { getStore } from "@/lib/store";

export async function POST(req: Request) {
  try {
    const body = loginSchema.parse(await req.json());
    const user = await getStore().getUserByEmail(body.email.toLowerCase());
    if (!user || !verifyPassword(body.password, user.passwordHash)) {
      return json({ error: { code: "INVALID_CREDENTIALS", message: "Email or password is incorrect." } }, 401);
    }
    return json({ user: { id: user.id, email: user.email, name: user.name } }, 200,
      { "set-cookie": sessionCookieHeader(signSession(user.id)) });
  } catch (err) { return errorResponse(err); }
}

export const preferredRegion = "sin1"; // next to Neon (Singapore)
