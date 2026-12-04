import { ok, readJson, route } from "@backend/lib/http/api";
import { requireAuth } from "@backend/server/auth/context";
import { draftAgentWithAi, draftWithAiInput } from "@backend/server/services/ai-agent-draft";

export const POST = route(async (req, _ctx, requestId) => {
  const ctx = await requireAuth();
  const { prompt } = draftWithAiInput.parse(await readJson(req));
  const draft = await draftAgentWithAi(ctx, prompt);
  return ok(draft, {}, 200, requestId);
});
