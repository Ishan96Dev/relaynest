import { Box } from "lucide-react";
import { ModelCatalog } from "@/components/ai/model-catalog";
import { PageHeader } from "@/components/ui/page-header";
import { isSupabaseConfigured } from "@backend/lib/env/public";
import { requireAuth } from "@backend/server/auth/context";
import { demoModels, demoProviderStatuses, listModels, listProviderStatuses } from "@backend/server/services/ai-models";

export const metadata = { title: "AI Model Catalog" };

export default async function ModelCatalogPage() {
  const demo = !isSupabaseConfigured();
  const ctx = demo ? null : await requireAuth();
  const [models, providers] = await Promise.all([
    ctx ? listModels(ctx) : Promise.resolve(demoModels()),
    ctx ? listProviderStatuses(ctx).catch(() => demoProviderStatuses()) : Promise.resolve(demoProviderStatuses()),
  ]);
  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader
        icon={<Box />}
        title="AI Model Catalog"
        description="Discover AI models for reasoning, coding, chat, embeddings, reference-photo thumbnails and paid BYOK providers."
      />
      <ModelCatalog models={models} providers={providers} demo={demo} />
    </div>
  );
}
