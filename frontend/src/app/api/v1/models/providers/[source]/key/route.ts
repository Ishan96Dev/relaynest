import { z } from "zod";
import { ok, readJson, route } from "@backend/lib/http/api";
import { requireAuth } from "@backend/server/auth/context";
import type { ModelSource } from "@backend/server/ai/model-catalog";
import { listModels, removeProviderApiKey, saveProviderApiKey } from "@backend/server/services/ai-models";

const sourceSchema = z.enum(["nvidia", "vercel", "google", "openai"]);
const putBodySchema = z.object({ apiKey: z.string().trim().min(10, "Enter a valid API key.").max(512) });

type Ctx = { params: Promise<{ source: string }> };

export const PUT = route<Ctx>(async (req, { params }, requestId) => {
  const ctx = await requireAuth();
  const source = sourceSchema.parse((await params).source) as ModelSource;
  const { apiKey } = putBodySchema.parse(await readJson(req));
  const { provider, validation } = await saveProviderApiKey(ctx, source, apiKey);
  const models = await listModels(ctx);
  return ok({ provider, validation, models }, {}, 200, requestId);
});

export const DELETE = route<Ctx>(async (_req, { params }, requestId) => {
  const ctx = await requireAuth();
  const source = sourceSchema.parse((await params).source) as ModelSource;
  const provider = await removeProviderApiKey(ctx, source);
  const models = await listModels(ctx);
  return ok({ provider, models }, {}, 200, requestId);
});
