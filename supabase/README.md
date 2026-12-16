# Supabase setup

## Frontend

1. Copy `.env.example` to `.env.local`.
2. Set `VITE_SUPABASE_URL` and the project's public anon/publishable key.
3. Never put the service-role key in a `VITE_*` variable or frontend file.

## Database and first administrator

1. Apply the SQL files in `supabase/migrations/` in filename order.
2. Create the initial account from Supabase Auth (email/password).
3. Promote only that account to Super Admin from the Supabase SQL editor:

```sql
update public.profiles
set role = 'super_admin'
where id = (select id from auth.users where email = 'admin@example.com');
```

The `admin` / `123` account is only available in local Vite development as a demo. It is not created in Supabase and is disabled in production builds.

## Public storefront routes

Apply `migrations/20261210000000_public_storefront_routes.sql` **before** deploying the frontend that uses `/agendar/:slug` and `/cardapio/:slug`. It adds four `security definer` functions that anonymous visitors may execute: `get_public_booking`, `get_public_menu`, `create_public_appointment` and `create_public_order`. No table policy is opened to `anon`; internal helpers (`public_storefront_*`) are revoked from `anon` and `authenticated`. The migration also creates `public_storefront_rate_limits`, a control table with RLS enabled and no grants: each contact (WhatsApp/phone, digits only, stored as a sha256 hash with the store id) may create 3 bookings and 5 orders per store per day (America/Sao_Paulo). Beyond that, `create_public_appointment` and `create_public_order` return `{"status": "rate_limited"}`; refused or invalid requests do not count. Change the limits in `public_storefront_daily_limit`. Counters from previous days are deleted on the next public write.

The functions refuse unknown slugs (`not_found`), inactive stores (`inactive`) and stores without the required modules (`module_disabled`). Writes recompute prices and the delivery fee on the server, check that the time slot is free under the same advisory lock used by `commit_employee_records`, and append to the tenant record, so a panel holding an older snapshot gets the usual conflict error and reloads instead of overwriting the new record.

Run `tests/public_storefront_routes.sql` in the SQL Editor of a non-production project to validate the installation; it creates its own test stores and rolls everything back.

## User management function

Deploy `supabase/functions/admin-manage-users/` as an Edge Function. Configure its `APP_ORIGIN` secret to the exact deployed frontend origin, or a comma-separated list of exact origins (for example `https://app.example.com,http://localhost:5173`). Additional origins can be configured in `APP_EXTRA_ORIGINS` without replacing `APP_ORIGIN`. Include the scheme and port where applicable, without paths or trailing slashes. The function returns only the matching origin in CORS responses; an unlisted origin is not allowed. Redeploy the function after changing its code, and verify CORS from each frontend origin. Supabase provides the project URL and keys to deployed functions; the `service_role` key must remain server-side. The function validates the caller's access token and either a Super Admin role or store-scoped user-management permission before using its admin client.

Apply the migrations in order before deploying frontend changes. Existing store memberships receive full access; store managers can create restricted subusers from **Configurações da loja** through the same Edge Function. The function also supports store-scoped list and removal actions, and checks the caller's `manage-users` permission.

The support-chat lifecycle migration adds inactivity-based closure and a private `support-attachments` bucket for PDF and JPEG files (up to 5 MB). Apply it before deploying the frontend so the chat can store and securely serve attachments.

Subuser permissions are checked in the frontend and by database row-level security. Store managers can only delegate permissions they themselves hold. Cash permissions separately control the matching interface areas and restrict writes to sales, movements/extracts, and cash sessions; delivery users may register delivery payments without changing other cash sales. Apply and test these policies in a non-production Supabase project before using real store data. Existing browser-local records are copied to `tenant_records` on first authorized access to each tenant-scoped key.

## Google Agenda

O arquivo `google_calendar_setup.sql` contém apenas o esquema da agenda e deve ser aplicado uma vez no SQL Editor, antes de usar a função; não execute `supabase db push` para este setup. A função `google-calendar` deve ser publicada com `--no-verify-jwt`: o callback valida um estado OAuth de uso único e todas as ações privadas verificam o JWT por conta própria.

Configure `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET`, `GOOGLE_CALENDAR_FRONTEND_ORIGIN` (origem exata, sem caminho ou barra final) e `GOOGLE_CALENDAR_TOKEN_KEY` (32 bytes codificados em base64url, sem padding). O callback é `<SUPABASE_URL>/functions/v1/google-calendar/callback`. O consentimento Google precisa permitir os escopos `openid` e `https://www.googleapis.com/auth/calendar.events`.

A função aceita POST autenticado com `{"action":"start","tenantId":"..."}` para iniciar o OAuth do próprio funcionário e `{"action":"sync_one","tenantId":"...","appointmentId":"..."}` para sincronizar um agendamento da loja autorizada. A conta Google deve estar conectada ao subusuário ativo do profissional. Contas Google diferentes não podem substituir uma conexão existente silenciosamente. As origens adicionais em `APP_EXTRA_ORIGINS` também são permitidas pelo CORS; o retorno OAuth continua usando `GOOGLE_CALENDAR_FRONTEND_ORIGIN`.

Para conectar, cada profissional deve entrar no PDV com seu próprio subusuário vinculado a um funcionário ativo, abrir **Agendamentos → Conectar Google Agenda** e autorizar sua conta Google. O retorno acontece na origem configurada em `GOOGLE_CALENDAR_FRONTEND_ORIGIN`, que pode ser diferente da origem onde a conexão foi iniciada. Se houver agendamentos pendentes, use o botão de reprocessamento em cada um após conectar.

No PDV, criar, editar ou cancelar um agendamento salva primeiro uma pendência persistente e tenta sincronizá-lo. A pendência só é removida depois da confirmação da função e de uma gravação otimista; falhas podem ser reprocessadas no próprio agendamento. Eventos pagos ou alterados no Google são protegidos e sinalizados para revisão, sem sobrescrita automática. Motivos de revisão persistentes não são apagados pelo botão de reprocessamento. A aplicação automática de alterações vindas do Google, a resolução desses conflitos e a sincronização periódica ainda não estão disponíveis; reservas feitas na página pública não disparam esta sincronização.

Novos agendamentos guardam a duração do serviço no momento da reserva. Horários antigos sem duração registrada são encaminhados para revisão.

Os testes em `supabase/tests/calendar_sync/` usam um banco PostgreSQL **vazio e descartável** chamado `calendar_sync_test`. Execute `bootstrap.sql`, `google_calendar_setup.sql` e, em seguida, `staff_links.sql`, `change_protection.sql`, `oauth_security.sql` e `event_links.sql`. Para testar concorrência, execute `concurrency_writer.sql` e, em paralelo, `concurrency_reader.sql` após os demais testes.