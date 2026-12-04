import { ApiError, Errors, ok, route } from "@backend/lib/http/api";
import { uuid } from "@backend/lib/validation/schemas";
import { requireAuth } from "@backend/server/auth/context";
import {
  getAgentReferenceImageUrl,
  removeAgentReferenceImage,
  uploadAgentReferenceImage,
} from "@backend/server/services/ai-agents";

type Ctx = { params: Promise<{ agentId: string }> };

export const GET = route<Ctx>(async (_req, { params }, requestId) => {
  const ctx = await requireAuth();
  const res = await getAgentReferenceImageUrl(ctx, uuid.parse((await params).agentId));
  return ok(res, {}, 200, requestId);
});

export const POST = route<Ctx>(async (req, { params }, requestId) => {
  const ctx = await requireAuth();
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > 6 * 1024 * 1024) throw new ApiError(413, "PAYLOAD_TOO_LARGE", "Reference photo must be under 5 MB.");
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) throw Errors.invalid("Choose a reference photo (PNG, JPG, or WebP).");
  const res = await uploadAgentReferenceImage(ctx, uuid.parse((await params).agentId), file);
  return ok(res, {}, 201, requestId);
});

export const DELETE = route<Ctx>(async (_req, { params }, requestId) => {
  const ctx = await requireAuth();
  await removeAgentReferenceImage(ctx, uuid.parse((await params).agentId));
  return ok({ removed: true }, {}, 200, requestId);
});
