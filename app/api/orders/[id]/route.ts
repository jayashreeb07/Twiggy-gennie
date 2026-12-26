import { userFromRequest } from "@/lib/auth";
import { trackOrder } from "@/lib/commerce/service";
import { errorResponse, json, unauthorized } from "@/lib/http";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await userFromRequest(req);
    if (!user) return unauthorized();
    const { id } = await ctx.params;
    return json({ order: await trackOrder(user, id) });
  } catch (err) { return errorResponse(err); }
}

export const preferredRegion = "sin1"; // next to Neon (Singapore)
