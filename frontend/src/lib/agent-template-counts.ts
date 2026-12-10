/**
 * Lightweight template counts for marketing SSR pages (landing & changelog),
 * keeping the 73 KB prompt strings and Zod schema imports in `agent-templates.ts`
 * out of the Cloudflare Worker server bundle. Verified in `backend/tests/changelog.test.ts`.
 */
export const AGENT_TEMPLATE_COUNTS = {
  total: 28,
  agentic: 12,
} as const;
