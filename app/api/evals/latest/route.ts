import results from "@/evals/results.json";
import { json } from "@/lib/http";
export async function GET() { return json(results); }

export const preferredRegion = "sin1"; // next to Neon (Singapore)
