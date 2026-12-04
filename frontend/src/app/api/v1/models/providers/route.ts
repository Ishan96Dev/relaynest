import { ok, route } from "@backend/lib/http/api";
import { requireAuth } from "@backend/server/auth/context";
import { listProviderStatuses } from "@backend/server/services/ai-models";

export const GET = route(async (_req, _ctx, requestId) => {
  const ctx = await requireAuth();
  const providers = await listProviderStatuses(ctx);
  return ok(providers, { total: providers.length }, 200, requestId);
});
