import { z } from "zod";
import { ok, readJson, route } from "@backend/lib/http/api";
import { requireAuth } from "@backend/server/auth/context";
import type { ModelSource } from "@backend/server/ai/model-catalog";
import { verifyProviderApiKey } from "@backend/server/services/ai-models";

const sourceSchema = z.enum(["nvidia", "vercel", "google", "openai"]);
const verifyBodySchema = z.object({ apiKey: z.string().trim().max(512).optional() }).optional();

type Ctx = { params: Promise<{ source: string }> };

/**
 * Live-tests a candidate API key (if `apiKey` is provided) OR re-verifies the workspace's currently saved key
 * against the upstream provider API and persists the result in Supabase.
 */
export const POST = route<Ctx>(async (req, { params }, requestId) => {
  const ctx = await requireAuth();
  const source = sourceSchema.parse((await params).source) as ModelSource;
  const body = verifyBodySchema.parse(await readJson(req).catch(() => ({})));
  const res = await verifyProviderApiKey(ctx, source, body?.apiKey);
  return ok(res, {}, 200, requestId);
});
