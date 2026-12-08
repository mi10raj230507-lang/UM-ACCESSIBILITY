// Supabase client for Edge Function invocation.
//
// RESILIENT INITIALIZATION: the client is created lazily from env
// vars that are inlined at bundle time. On an EAS release build
// without the EXPO_PUBLIC_* variables (gitignored .env never reaches
// the build server), the previous eager createClient(undefined)
// threw at module import and crashed the whole app at startup.
// Now a missing configuration yields a null client — features that
// need it (scene description) report a friendly error instead.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

const missing: string[] = [];
if (!supabaseUrl) missing.push('EXPO_PUBLIC_SUPABASE_URL');
if (!supabaseKey) missing.push('EXPO_PUBLIC_SUPABASE_ANON_KEY');

/** Names of the missing env vars (empty when fully configured). */
export const missingSupabaseConfig: string[] = missing;

/** True when the app was built with a complete Supabase configuration. */
export const isSupabaseConfigured: boolean = missing.length === 0;

/** Null when configuration is absent — never throws at import time. */
export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl as string, supabaseKey as string)
  : null;
