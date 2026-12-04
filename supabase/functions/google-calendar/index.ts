import { createClient } from 'npm:@supabase/supabase-js@2';
import { createCalendarHandler } from './handler.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
if (!supabaseUrl || !anonKey || !serviceKey) throw new Error('Supabase function credentials are not configured');

const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
const handler = createCalendarHandler({
  supabaseUrl,
  clientId: Deno.env.get('GOOGLE_CALENDAR_CLIENT_ID') ?? '',
  clientSecret: Deno.env.get('GOOGLE_CALENDAR_CLIENT_SECRET') ?? '',
  encryptionKey: Deno.env.get('GOOGLE_CALENDAR_TOKEN_KEY') ?? '',
  frontendOrigin: Deno.env.get('GOOGLE_CALENDAR_FRONTEND_ORIGIN') ?? '',
  extraOrigins: Deno.env.get('APP_EXTRA_ORIGINS'),
}, admin, async (authorization) => {
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const { data, error } = await userClient.auth.getUser();
  return error ? null : data.user?.id ?? null;
});

Deno.serve(handler);
