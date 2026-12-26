import { userFromRequest } from "@/lib/auth";
import { listOrders, placeOrder } from "@/lib/commerce/service";
import { errorResponse, json, unauthorized } from "@/lib/http";
import { z } from "zod";

export async function GET(req: Request) {
  try {
    const user = await userFromRequest(req);
    if (!user) return unauthorized();
    return json(await listOrders(user));
  } catch (err) { return errorResponse(err); }
}
export async function POST(req: Request) {
  try {
    const user = await userFromRequest(req);
    if (!user) return unauthorized();
    const body = z.object({ confirmation_id: z.string(), confirm_high_value: z.boolean().optional() }).parse(await req.json());
    return json({ order: await placeOrder(user, body.confirmation_id, body.confirm_high_value ?? false) }, 201);
  } catch (err) { return errorResponse(err); }
}

export const preferredRegion = "sin1"; // next to Neon (Singapore)
