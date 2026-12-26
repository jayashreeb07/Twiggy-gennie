import { userFromRequest } from "@/lib/auth";
import { getProfileView } from "@/lib/commerce/service";
import { errorResponse, json, unauthorized } from "@/lib/http";
import { profileSchema } from "@/lib/schemas";
import { getStore } from "@/lib/store";
import { profileFor } from "@/lib/users";

export async function GET(req: Request) {
  try {
    const user = await userFromRequest(req);
    if (!user) return unauthorized();
    return json({ profile: await getProfileView(user) });
  } catch (err) { return errorResponse(err); }
}
export async function PUT(req: Request) {
  try {
    const user = await userFromRequest(req);
    if (!user) return unauthorized();
    const body = profileSchema.parse(await req.json());
    await getStore().upsertProfile(profileFor(user.id, body));
    return json({ profile: await getProfileView(user) });
  } catch (err) { return errorResponse(err); }
}

export const preferredRegion = "sin1"; // next to Neon (Singapore)
