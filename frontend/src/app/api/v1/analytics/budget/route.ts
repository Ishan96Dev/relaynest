import { ok, readJson, route } from "@backend/lib/http/api";
import { requireAuth, withApiAccess } from "@backend/server/auth/context";
import {
  getWorkspaceAiBudget,
  saveWorkspaceAiBudget,
  updateAiBudgetInput,
} from "@backend/server/services/ai-budget";

export const GET = route(async (req, _ctx, requestId) =>
  withApiAccess(req, "analytics:read", async (ctx) => {
    const budget = await getWorkspaceAiBudget(ctx.workspaceId);
    return ok({ budget }, {}, 200, requestId);
  }),
);

export const PUT = route(async (req, _ctx, requestId) => {
  const ctx = await requireAuth();
  const body = updateAiBudgetInput.parse(await readJson(req));
  const budget = await saveWorkspaceAiBudget(ctx, body);
  return ok({ budget }, {}, 200, requestId);
});
