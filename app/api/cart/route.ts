import { userFromRequest } from "@/lib/auth";
import { addToCart, cartView, clearCart, removeFromCart, updateCartItem } from "@/lib/commerce/service";
import { errorResponse, json, unauthorized } from "@/lib/http";
import { z } from "zod";

export async function GET(req: Request) {
  try {
    const user = await userFromRequest(req);
    if (!user) return unauthorized();
    return json({ cart: await cartView(user) });
  } catch (err) { return errorResponse(err); }
}
export async function POST(req: Request) {
  try {
    const user = await userFromRequest(req);
    if (!user) return unauthorized();
    const body = z.object({ dish_id: z.string(), quantity: z.number().int().min(1).max(20).default(1) }).parse(await req.json());
    return json({ cart: await addToCart(user, body.dish_id, body.quantity) });
  } catch (err) { return errorResponse(err); }
}
export async function PATCH(req: Request) {
  try {
    const user = await userFromRequest(req);
    if (!user) return unauthorized();
    const body = z.object({ dish_id: z.string(), quantity: z.number().int().min(0).max(20) }).parse(await req.json());
    return json({ cart: await updateCartItem(user, body.dish_id, body.quantity) });
  } catch (err) { return errorResponse(err); }
}
export async function DELETE(req: Request) {
  try {
    const user = await userFromRequest(req);
    if (!user) return unauthorized();
    const dishId = new URL(req.url).searchParams.get("dish_id");
    return json({ cart: dishId ? await removeFromCart(user, dishId) : await clearCart(user) });
  } catch (err) { return errorResponse(err); }
}

export const preferredRegion = "sin1"; // next to Neon (Singapore)
