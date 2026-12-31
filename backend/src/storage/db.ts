import { createClient, SupabaseClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL ?? "";
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY ?? "";

let _db: SupabaseClient | null = null;

export async function getDb(): Promise<SupabaseClient | null> {
  if (_db) return _db;
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    console.error("[db] Missing SUPABASE_URL or SUPABASE_ANON_KEY");
    return null;
  }
  _db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  return _db;
}

export async function saveDb(): Promise<void> {
  // Supabase persists automatically
}