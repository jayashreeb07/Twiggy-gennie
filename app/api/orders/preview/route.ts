import { userFromRequest } from "@/lib/auth";
import { previewOrder } from "@/lib/commerce/service";
import { errorResponse, json, unauthorized } from "@/lib/http";
import { z } from "zod";

export async function POST(req: Request) {
  try {
    const user = await userFromRequest(req);
    if (!user) return unauthorized();
    const text = await req.text();
    const body = text ? z.object({ budget: z.number().int().positive().optional() }).parse(JSON.parse(text)) : {};
    return json({ preview: await previewOrder(user, body.budget) });
  } catch (err) { return errorResponse(err); }
}

export const preferredRegion = "sin1"; // next to Neon (Singapore)
