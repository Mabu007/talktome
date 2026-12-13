import { createClient } from "@supabase/supabase-js";

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || "").trim();
const publishableKey = (
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  ""
).trim();

export const supabaseConfigured = Boolean(supabaseUrl && publishableKey);

/**
 * This client is deliberately initialised with a Supabase publishable/anon key.
 * Workspace isolation is enforced by the signed-in user's JWT and database RLS.
 * Never put a Supabase service-role key in a VITE_ variable or browser bundle.
 */
export const supabase = supabaseConfigured
  ? createClient(supabaseUrl, publishableKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
        flowType: "pkce"
      },
      global: {
        headers: { "X-Client-Info": "esirvibe-process-computing" }
      }
    })
  : null;
