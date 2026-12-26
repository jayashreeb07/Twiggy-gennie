import { CommerceError } from "./commerce/service";

export function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status, headers: { "content-type": "application/json", ...headers },
  });
}
export function errorResponse(err: unknown) {
  if (err instanceof CommerceError) return json(err.toJSON(), 400);
  console.error(err);
  return json({ error: { code: "INTERNAL", message: "Something went wrong." } }, 500);
}
export const unauthorized = () =>
  json({ error: { code: "UNAUTHORIZED", message: "Sign in or provide a bearer token." } }, 401);
