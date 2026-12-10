/**
 * Browser-visible & Edge-middleware configuration. Never put secrets here.
 * Kept zero-dependency (no Zod) so Next.js Edge Middleware stays lightweight and fast at Cloudflare Worker startup.
 */
export interface PublicEnv {
  NEXT_PUBLIC_APP_URL: string;
  NEXT_PUBLIC_SUPABASE_URL: string | undefined;
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: string | undefined;
}

function parseOptionalUrl(raw: string | undefined, name: string): string | undefined {
  const val = raw?.trim();
  if (!val) return undefined;
  try {
    new URL(val);
    return val;
  } catch {
    throw new Error(`Invalid ${name}: expected a valid URL.`);
  }
}

export function publicEnv(): PublicEnv {
  const rawAppUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const appUrl = rawAppUrl ? (parseOptionalUrl(rawAppUrl, "NEXT_PUBLIC_APP_URL") ?? "http://localhost:3000") : "http://localhost:3000";
  const supabaseUrl = parseOptionalUrl(process.env.NEXT_PUBLIC_SUPABASE_URL, "NEXT_PUBLIC_SUPABASE_URL");
  const rawKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();

  return {
    NEXT_PUBLIC_APP_URL: appUrl,
    NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: rawKey ? rawKey : undefined,
  };
}

export function isSupabaseConfigured(): boolean {
  const e = publicEnv();
  return Boolean(e.NEXT_PUBLIC_SUPABASE_URL && e.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
}
