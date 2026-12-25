/**
 * Konfigurasi Cloud 24 Jam (Supabase).
 * Isi SUPABASE_URL dan SUPABASE_ANON_KEY dari Dashboard Supabase:
 * Project Settings -> API -> Project URL & anon/public key.
 *
 * Aman ditaruh di frontend karena keamanan data dijaga oleh
 * login (Auth) dan Row Level Security (RLS) di supabase-setup.sql.
 * Jangan pernah taruh service_role key di file ini!
 */
window.APP_CONFIG = {
  SUPABASE_URL: 'https://jujsjnvzwlwavdzyiudg.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_3lBEXr19qzW68BIqkqupxQ_dTnNT4SJ'
};
