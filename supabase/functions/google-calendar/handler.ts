import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { encryptToken, randomUrlValue, sha256, validateEncryptionKey } from './crypto.ts';
import { CalendarRequestError, syncOneAppointment } from './manualSync.ts';

export interface CalendarConfig {
  supabaseUrl: string;
  clientId: string;
  clientSecret: string;
  encryptionKey: string;
  frontendOrigin: string;
  extraOrigins?: string;
}

async function canManageAppointments(admin: SupabaseClient, tenant: string, userId: string): Promise<boolean> {
  const { data: profile, error: profileError } = await admin.from('profiles')
    .select('role').eq('id', userId).maybeSingle();
  if (profileError) throw new Error('Profile lookup failed');
  if (profile?.role === 'super_admin') return true;
  const { data: membership, error } = await admin.from('establishment_memberships')
    .select('permissions').eq('establishment_id', tenant).eq('user_id', userId).maybeSingle();
  if (error) throw new Error('Membership lookup failed');
  return Array.isArray(membership?.permissions) && membership.permissions.some((permission: unknown) =>
    permission === '*' || permission === 'agendamento' || permission === 'pdv-sales');
}

async function activeStaff(admin: SupabaseClient, tenant: string, userId: string): Promise<boolean> {
  const { data: membership, error: membershipError } = await admin.from('establishment_memberships')
    .select('user_id, permissions').eq('establishment_id', tenant).eq('user_id', userId).maybeSingle();
  if (membershipError) throw new Error('Membership lookup failed');
  if (!membership || !Array.isArray(membership.permissions)
    || !membership.permissions.some((permission: unknown) =>
      permission === '*' || permission === 'agendamento' || permission === 'pdv-sales')) return false;
  const { data: finances, error: financesError } = await admin.from('tenant_records')
    .select('value').eq('storage_key', `store-finances:${tenant}`).eq('tenant_id', tenant).maybeSingle();
  if (financesError) throw new Error('Staff lookup failed');
  const value: unknown = finances?.value;
  if (typeof value !== 'object' || value === null || !('employees' in value)) return false;
  const records = value.employees;
  if (typeof records !== 'object' || records === null || !('employees' in records) || !Array.isArray(records.employees)) return false;
  const matches = records.employees.filter((employee: unknown) =>
    typeof employee === 'object' && employee !== null && 'userId' in employee && employee.userId === userId
    && 'active' in employee && employee.active === true,
  );
  return matches.length === 1;
}

export function createCalendarHandler(
  config: CalendarConfig,
  admin: SupabaseClient,
  authenticate: (authorization: string) => Promise<string | null>,
  requestGoogle: typeof fetch = fetch,
) {
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('Origin');
    const cors: Record<string, string> = {
      'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      Vary: 'Origin',
    };
    const allowedOrigins = [config.frontendOrigin, ...(config.extraOrigins ?? '').split(',').map((value) => value.trim())];
    if (origin && allowedOrigins.includes(origin)) cors['Access-Control-Allow-Origin'] = origin;
    const respond = (body: unknown, status: number) => new Response(JSON.stringify(body), {
      status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (!config.supabaseUrl || !config.clientId || !config.clientSecret || !config.encryptionKey || !config.frontendOrigin) {
      return respond({ error: 'OAuth não configurado.' }, 503);
    }
    try {
      const appOrigin = new URL(config.frontendOrigin);
      if (appOrigin.origin !== config.frontendOrigin || !['https:', 'http:'].includes(appOrigin.protocol)
        || (appOrigin.protocol === 'http:' && appOrigin.hostname !== 'localhost')) {
        return respond({ error: 'GOOGLE_CALENDAR_FRONTEND_ORIGIN deve ser uma origem HTTPS exata, sem caminho ou barra final.' }, 503);
      }
    } catch {
      return respond({ error: 'GOOGLE_CALENDAR_FRONTEND_ORIGIN deve ser uma origem HTTPS exata, sem caminho ou barra final.' }, 503);
    }
    try {
      await validateEncryptionKey(config.encryptionKey);
    } catch {
      return respond({ error: 'GOOGLE_CALENDAR_TOKEN_KEY deve conter 32 bytes codificados em base64url sem padding.' }, 503);
    }
    const callback = `${config.supabaseUrl.replace(/\/$/, '')}/functions/v1/google-calendar/callback`;
    const requestUrl = new URL(request.url);

    try {
      if (request.method === 'GET' && requestUrl.pathname.endsWith('/google-calendar/callback')) {
        const state = requestUrl.searchParams.get('state');
        if (!state || !/^[A-Za-z0-9_-]{43}$/.test(state)) return respond({ error: 'Estado OAuth inválido.' }, 400);
        const { data: attempt, error: stateError } = await admin.from('google_calendar_oauth_states')
          .delete().eq('state_hash', await sha256(state)).gt('expires_at', new Date().toISOString())
          .select('tenant_id, staff_user_id, code_verifier').maybeSingle();
        if (stateError) throw new Error('State lookup failed');
        if (!attempt) return respond({ error: 'Estado OAuth expirado ou já utilizado.' }, 400);
        const redirect = new URL(config.frontendOrigin);
        const code = requestUrl.searchParams.get('code');
        if (requestUrl.searchParams.has('error') || !code) {
          redirect.searchParams.set('google_calendar', 'denied');
          return Response.redirect(redirect.toString(), 303);
        }
        if (!await activeStaff(admin, attempt.tenant_id, attempt.staff_user_id)) {
          return respond({ error: 'O funcionário não está mais ativo nesta loja.' }, 403);
        }
        const tokenResponse = await requestGoogle('https://oauth2.googleapis.com/token', {
          method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code, client_id: config.clientId, client_secret: config.clientSecret,
            redirect_uri: callback, code_verifier: attempt.code_verifier, grant_type: 'authorization_code',
          }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!tokenResponse.ok) return respond({ error: 'Não foi possível autorizar a conta Google. Tente conectar novamente.' }, 502);
        const tokens: unknown = await tokenResponse.json();
        if (typeof tokens !== 'object' || tokens === null || !('refresh_token' in tokens)
          || typeof tokens.refresh_token !== 'string' || !tokens.refresh_token
          || !('access_token' in tokens) || typeof tokens.access_token !== 'string' || !tokens.access_token) {
          return respond({ error: 'O Google não forneceu acesso contínuo. Tente conectar novamente.' }, 502);
        }
        const identityResponse = await requestGoogle('https://openidconnect.googleapis.com/v1/userinfo', {
          headers: { Authorization: `Bearer ${tokens.access_token}` }, signal: AbortSignal.timeout(15_000),
        });
        if (!identityResponse.ok) return respond({ error: 'Não foi possível verificar a conta Google.' }, 502);
        const identity: unknown = await identityResponse.json();
        if (typeof identity !== 'object' || identity === null || !('sub' in identity)
          || typeof identity.sub !== 'string' || !identity.sub) {
          return respond({ error: 'Não foi possível verificar a conta Google.' }, 502);
        }
        const encrypted = await encryptToken(tokens.refresh_token, config.encryptionKey, `${attempt.tenant_id}:${attempt.staff_user_id}`);
        const { data: saved, error: saveError } = await admin.rpc('save_google_calendar_connection', {
          target_tenant: attempt.tenant_id, target_staff: attempt.staff_user_id,
          target_subject: identity.sub, encrypted_token: encrypted,
        });
        if (saveError || typeof saved !== 'boolean') throw new Error('Connection storage failed');
        if (!saved) return respond({ error: 'Já existe outra conta Google vinculada a este funcionário. A troca exige revisão.' }, 409);
        redirect.searchParams.set('google_calendar', 'connected');
        return Response.redirect(redirect.toString(), 303);
      }

      if (request.method !== 'POST') return respond({ error: 'Método não permitido.' }, 405);
      const authorization = request.headers.get('Authorization');
      if (!authorization) return respond({ error: 'Autenticação necessária.' }, 401);
      const userId = await authenticate(authorization);
      if (!userId) return respond({ error: 'Sessão inválida.' }, 401);
      let payload: unknown;
      try {
        payload = await request.json();
      } catch {
        return respond({ error: 'Solicitação inválida.' }, 400);
      }
      if (typeof payload !== 'object' || payload === null || !('action' in payload)
        || !('tenantId' in payload) || typeof payload.tenantId !== 'string' || !payload.tenantId
        || (payload.action !== 'start' && payload.action !== 'sync_one')) {
        return respond({ error: 'Solicitação inválida.' }, 400);
      }
      if (payload.action === 'sync_one') {
        if (!('appointmentId' in payload) || typeof payload.appointmentId !== 'string' || !payload.appointmentId) {
          return respond({ error: 'Agendamento inválido.' }, 400);
        }
        if (!await canManageAppointments(admin, payload.tenantId, userId)) {
          return respond({ error: 'Você não tem acesso aos agendamentos desta loja.' }, 403);
        }
        const { data: link, error: linkError } = await admin.from('appointment_staff_links')
          .select('staff_user_id, staff_review_reason')
          .eq('tenant_id', payload.tenantId).eq('appointment_id', payload.appointmentId).maybeSingle();
        if (linkError) throw new Error('Appointment staff lookup failed');
        if (!link || link.staff_review_reason || !link.staff_user_id) {
          return respond({ outcome: 'review', reason: link?.staff_review_reason ?? 'staff_not_found' }, 200);
        }
        if (!await activeStaff(admin, payload.tenantId, link.staff_user_id)) {
          return respond({ outcome: 'review', reason: 'staff_not_found' }, 200);
        }
        const result = await syncOneAppointment(admin, payload.tenantId, link.staff_user_id, payload.appointmentId, {
          clientId: config.clientId, clientSecret: config.clientSecret, encryptionKey: config.encryptionKey,
        }, requestGoogle);
        return respond(result, 200);
      }
      if (!await activeStaff(admin, payload.tenantId, userId)) {
        return respond({ error: 'É necessário ser funcionário ativo e ter acesso aos agendamentos nesta loja.' }, 403);
      }
      const state = randomUrlValue();
      const verifier = randomUrlValue();
      const { error: insertError } = await admin.from('google_calendar_oauth_states').insert({
        state_hash: await sha256(state), tenant_id: payload.tenantId, staff_user_id: userId,
        code_verifier: verifier, expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      });
      if (insertError) throw new Error('State storage failed');
      const googleUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      googleUrl.search = new URLSearchParams({
        client_id: config.clientId, redirect_uri: callback, response_type: 'code',
        scope: 'openid https://www.googleapis.com/auth/calendar.events', access_type: 'offline',
        prompt: 'consent', state, code_challenge: await sha256(verifier), code_challenge_method: 'S256',
      }).toString();
      return respond({ url: googleUrl.toString() }, 200);
    } catch (error) {
      if (error instanceof CalendarRequestError) return respond({ error: error.message }, error.status);
      console.error('Google Calendar request failed:', error instanceof Error ? error.message : 'unknown error');
      return respond({ error: 'Não foi possível processar a solicitação do Google Agenda.' }, 500);
    }
  };
}
