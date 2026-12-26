import { json } from "@/lib/http";
export async function POST() {
  return json({ ok: true }, 200, { "set-cookie": "tg_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" });
}

export const preferredRegion = "sin1"; // next to Neon (Singapore)
