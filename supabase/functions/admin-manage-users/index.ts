import { createClient } from 'npm:@supabase/supabase-js@2';
import { createAdminUsersHandler } from './handler.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL');
const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

Deno.serve(async (request) => {
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return new Response(JSON.stringify({ error: 'Function is not configured' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  const adminClient = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
  const handler = createAdminUsersHandler(
    { appOrigin: Deno.env.get('APP_ORIGIN'), extraOrigins: Deno.env.get('APP_EXTRA_ORIGINS') },
    adminClient,
    (authorization) => createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false },
    }),
  );
  return handler(request);
});
