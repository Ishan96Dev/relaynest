import { z } from "zod";
import { ok, readJson, route } from "@backend/lib/http/api";
import { MODEL_CATALOG, supportsImageInput } from "@backend/server/ai/model-catalog";
import { withUsageScope } from "@backend/server/ai/usage";
import { requireAuth } from "@backend/server/auth/context";
import { resolveModelFromDb } from "@backend/server/services/ai-models";
import { generateAutoFillPrompt } from "@backend/server/services/command-autofill-server";

const imageDataUri = z
  .string()
  .regex(/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/)
  .max(3_200_000);

const autoFillInput = z.object({
  command: z.string().trim().min(1).max(40),
  kind: z.enum(["chat", "image", "describe", "search", "market", "brief"]).optional(),
  description: z.string().max(260).optional(),
  instruction: z.string().max(1000).optional(),
  image: imageDataUri.optional().nullable(),
  modelSlug: z.string().max(90).optional(),
});

export const POST = route(async (req, _ctx, requestId) => {
  const ctx = await requireAuth();
  const body = autoFillInput.parse(await readJson(req));

  let preferredModel = null;
  if (body.modelSlug) {
    const cat = MODEL_CATALOG.find((m) => m.slug === body.modelSlug);
    if (cat && supportsImageInput(cat)) {
      const resolved = await resolveModelFromDb({
        slug: cat.slug,
        source: cat.source,
        apiModelId: cat.apiModelId,
        isThinking: cat.isThinking,
        endpointPath: cat.endpointPath,
        maxOutputTokens: cat.maxOutputTokens,
        defaultMaxTokens: cat.defaultMaxTokens,
      }).catch(() => null);
      preferredModel = resolved?.model ?? null;
    }
  }

  const result = await withUsageScope(
    { workspaceId: ctx.workspaceId, userId: ctx.userId, origin: "playground" },
    () =>
      generateAutoFillPrompt({
        command: body.command,
        kind: body.kind,
        description: body.description,
        instruction: body.instruction,
        image: body.image ?? null,
        preferredModel,
      }),
  );

  return ok(result, {}, 200, requestId);
});
