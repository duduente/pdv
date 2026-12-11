# Tarefa #01 — Rotas públicas de agendamento e delivery

- **Card:** https://trello.com/c/BB7sI3g8 (MVP · DEV · Sprint 01, entrega 11/12/2026)
- **Branch:** `feat/rotas-publicas` → PR para `main`
- **Hospedagem do front:** Vercel

## 1. Contexto técnico

| Ponto | Como o código funciona | Impacto na tarefa |
|---|---|---|
| Roteamento | Não existe. `src/App.tsx` escolhe a tela pelo estado `screen` do `AppProvider` (`admin`, `merchant`, `public-booking`, `public-menu`). A única leitura de URL é `?acompanhar=<token>`. | Nenhum link abre a página pública, e o F5 volta para o painel. |
| Autenticação | `AuthenticatedApp` mostra `LoginPage` sem usuário; as páginas públicas só são montadas dentro do `AppProvider`. | O consumidor anônimo não chega ao cardápio nem à agenda. |
| Dados das páginas públicas | `PublicBookingPage` e `PublicMenuPage` leem `selectedEstablishment` com `useApp()` e os dados com `usePersistentState` (`services:`, `professionals:`, `appointments:`, `working-hours:`, `appointment-duration:`, `menu-items:`, `menu-categories:`, `menu-orders:`, `delivery-settings:`). | Os dados só chegam com sessão; para o anônimo cairiam no `localStorage` do navegador dele, que está vazio. |
| Escrita pública | Agendamento e pedido gravam o array inteiro com `commitEmployeeRecords` (usuário logado) ou com estado local. | O anônimo não grava nada. Além disso, a agenda pública lê **todos** os agendamentos, com nome e WhatsApp de outros clientes, para calcular os horários livres. |
| Supabase (RLS) | `establishments` e `tenant_records` só têm políticas `to authenticated`. O padrão de função pública já existe: `get_public_order_tracking` (`security definer` + `grant execute ... to anon`). | Abrir as tabelas para `anon` vazaria dados. O caminho é usar funções que devolvem só campos permitidos. |
| Links de compartilhamento | `MerchantPanel.tsx`, `MenuModule.tsx`, `AppointmentModule.tsx` e `SuperAdminPanel.tsx` copiam `agendar/slug` ou `cardapio/slug`, sem o endereço do site. | O link colado não abre a página. |
| Vercel | Não há `vercel.json` no repositório. | Sem rewrite para o `index.html`, o acesso direto e o F5 em `/agendar/...` dão 404. |

## 2. Decisões de arquitetura

1. **React Router DOM v6** (`react-router-dom@6.28.x`, compatível com React 18), com `createBrowserRouter`.
2. **Árvore de rotas**

   ```
   /agendar/:slug        → PublicBookingRoute       (não exige login)
   /cardapio/:slug       → PublicMenuRoute          (não exige login)
   /acompanhar/:token    → PublicOrderTrackingPage  (?acompanhar= redireciona para cá)
   /*                    → AuthenticatedApp         (painel, sem mudanças internas)
   ```

   As rotas públicas ficam **fora** do `AuthenticatedApp` e do `AppProvider`, dentro do `LanguageProvider` e do `ThemeProvider` com `forcedTheme="light"`. O painel privado mantém a navegação por estado; levar o painel para rotas fica fora do escopo.
3. **Camada de dados pública** (`src/lib/publicStore.ts`): `loadPublicBooking(slug)`, `loadPublicMenu(slug)`, `createPublicAppointment(slug, input)` e `createPublicOrder(slug, input)`, todas chamando funções do banco. Sem Supabase configurado (modo demo), usa o `localStorage` como hoje.
4. **Páginas públicas desacopladas do painel:** `PublicBookingPage` e `PublicMenuPage` recebem a loja e os dados por props (ou por um `PublicEstablishmentContext`), sem `useApp`, `usePersistentState` ou `goBack`. O botão "Visualizar" do painel abre a rota pública em nova aba. `viewPublicPage`, `goBack` e as telas `public-*` saem do `store.tsx`.
5. **Links** (`src/lib/publicLinks.ts`): `buildPublicUrl('agendar' | 'cardapio', slug)` monta `${origin}/${tipo}/${encodeURIComponent(slug)}`. O `origin` vem de `VITE_PUBLIC_APP_URL` quando definida (domínio de produção na Vercel) e de `window.location.origin` nos demais casos (previews da Vercel e dev). Um único `CopyPublicLinkButton` atende os quatro pontos de compartilhamento, com alternativa quando `navigator.clipboard` não existe e aviso de erro.
6. **Vercel:** `vercel.json` com rewrite de qualquer caminho para `/index.html`. A Vercel serve primeiro os arquivos estáticos, então os assets de `/assets/*` não são afetados.

   ```json
   { "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }
   ```

## 3. Backend (Supabase): nova migration

Arquivo: `supabase/migrations/20261210000000_public_storefront_routes.sql`

| Função (`security definer`, `search_path` fixo, `execute` para `anon` e `authenticated`) | Regras |
|---|---|
| `get_public_booking(p_slug text)` | Recusa com `not_found`, `inactive` ou `module_disabled` quando o slug não existe, quando `status <> 'active'` ou quando o módulo `agendamento` está desligado. Devolve só `id, slug, name, theme, whatsapp`, os serviços, os profissionais (`id, name, role`), o horário de funcionamento, a duração padrão e os **horários ocupados** (`date, time, duration, professional`). Nunca devolve nome ou WhatsApp de clientes. |
| `get_public_menu(p_slug text)` | Mesmo controle de status e exige `cardapio` (e `delivery` para pedidos de entrega). Devolve os itens disponíveis, as categorias e as configurações de entrega. Nada de custos, receitas ou estoque. |
| `create_public_appointment(p_slug text, p_input jsonb)` | Valida loja, módulo, serviço e profissional; exige data futura e horário dentro do expediente e **livre**, travando a linha `appointments:<id>` com `for update`. Monta o registro no servidor (`status: 'confirmed'`, `paymentStatus: 'unpaid'`, `source: 'public'`) e o acrescenta ao array. Limita o tamanho de nome e WhatsApp. |
| `create_public_order(p_slug text, p_input jsonb)` | Valida loja e módulos, confere se os itens existem e estão disponíveis, **recalcula preços e taxa de entrega no servidor** (ignorando os valores enviados pelo cliente), gera `id` e `trackingToken` e acrescenta o pedido a `menu-orders:<id>` com `for update`. Devolve o token para `/acompanhar/:token`. |

Regras gerais:
- Nenhuma política `to anon` em `establishments` ou `tenant_records`.
- `revoke all ... from public` antes de cada `grant`, no mesmo padrão de `get_public_order_tracking`.
- As escritas atualizam `updated_at` e a versão do registro da mesma forma que `commit_employee_records`, para que o painel do lojista detecte a mudança e recarregue em vez de sobrescrever o pedido ou o agendamento novo.
- Limite de tamanho do payload e da quantidade de itens por pedido.
- Testes SQL em `supabase/tests/public_storefront_routes.sql`, no padrão dos existentes.

## 4. Etapas de implementação

| # | Etapa | Arquivos principais | Pronto quando |
|---|---|---|---|
| 1 | Migration e testes SQL das 4 funções | `supabase/migrations/…_public_storefront_routes.sql`, `supabase/tests/public_storefront_routes.sql` | Testes passam num projeto Supabase de desenvolvimento: anon não lê as tabelas; loja inativa e módulo desligado são recusados; preço adulterado é ignorado; horário ocupado é recusado. |
| 2 | Camadas `publicStore` e `publicLinks` | `src/lib/publicStore.ts`, `src/lib/publicLinks.ts` (+ testes) | Funções tipadas; erros mapeados para `not_found`, `inactive`, `module_disabled` e `network`; modo demo funcionando. |
| 3 | Router e rotas | `package.json`, `src/main.tsx`, `src/App.tsx`, `src/routes/*` | Rotas públicas renderizam sem sessão; `/*` mantém o painel; `?acompanhar=` redireciona. |
| 4 | Páginas públicas | `PublicBookingPage.tsx`, `PublicMenuPage.tsx`, `PublicStorefront.tsx` | Sem `useApp` e `usePersistentState`; dados por props; envio pelas funções do banco; ocupação calculada só com horários. |
| 5 | Estados de erro e carregamento | `src/components/public/PublicStatusPage.tsx` | Telas para loja inexistente, loja inativa, módulo não contratado, erro de rede (com "tentar de novo") e rota desconhecida. `<title>` com o nome da loja. |
| 6 | Painel: links e limpeza do estado | `store.tsx`, `MerchantPanel.tsx`, `MenuModule.tsx`, `AppointmentModule.tsx`, `SuperAdminPanel.tsx` | Sem telas `public-*`; os quatro pontos usam `CopyPublicLinkButton` e mostram a URL completa; "Visualizar" abre a rota. |
| 7 | Vercel | `vercel.json`, variável `VITE_PUBLIC_APP_URL` no projeto da Vercel | Acesso direto e F5 em `/agendar/x` e `/cardapio/x` funcionam no preview da Vercel. |
| 8 | Testes e QA | `src/App.routes.test.tsx`, testes das páginas e dos botões; navegador em 375 px e desktop | Todos os itens da seção 5 validados. |
| 9 | Documentação e registro | `supabase/README.md`, descrição do PR | Ordem de deploy, como usar os links e autoria (pessoa e agente/modelo) registradas. |

Dependências: 1 → 2 → 4 → 5. As etapas 3, 6 e 7 podem andar em paralelo com a 1. A etapa 8 fecha.

## 5. Plano de testes (critérios de aceite do card)

| Critério | Como validar |
|---|---|
| Rotas `/agendar/:slug` e `/cardapio/:slug` | `App.routes.test.tsx` com `createMemoryRouter`; acesso direto no preview da Vercel. |
| Pedido e agendamento sem login | Teste de rota sem sessão; QA em aba anônima até a confirmação. |
| Só dados públicos da loja certa | Teste SQL: chamada anon não devolve clientes, custos, estoque nem dados de outra loja; teste de componente com as funções mockadas. |
| Módulos contratados e status | Testes SQL e de interface: loja inativa mostra "indisponível"; módulo desligado mostra "não disponível". |
| Links completos e funcionais | `publicLinks.test.ts` e testes dos botões nos quatro componentes (clipboard mockado); link copiado aberto em outra aba. |
| Loja inexistente ou indisponível | Teste SQL (`not_found`, `inactive`) e teste de interface das telas de status. |
| Acesso direto e F5 | Preview da Vercel com `vercel.json`; `npm run build && npm run preview` local. |
| Segurança das rotas privadas e do Supabase | `/` sem sessão continua no login; nenhuma política `to anon` nova em tabelas; testes SQL de acesso. |
| Mobile e desktop | Fluxo completo de agendamento e de pedido em 375×812 e em desktop. |

Suíte local antes do PR: `npm run typecheck`, `npm run lint`, `npm test` e `npm run build`.

## 6. Riscos

1. **Concorrência no array JSON:** agendamentos e pedidos ficam num único `jsonb` por loja. Sem o `for update` e sem seguir o versionamento de `commit_employee_records`, o painel pode sobrescrever um registro feito pela página pública.
2. **Efeitos do pedido:** baixa de estoque e lançamentos financeiros precisam continuar acontecendo no painel (`DeliveryModule`), e não na criação do pedido. Se algum efeito ocorrer na criação, ele passa para a função do banco.
3. **Slug mutável:** se o nome da loja mudar e o slug acompanhar, os links já compartilhados param de funcionar (fora do escopo; registrar como melhoria).
4. **Prazo (11/12):** as etapas 1 a 7 formam o mínimo entregável; um limite de requisições por loja pode virar melhoria posterior.

## 7. Fluxo de entrega

- PR `feat/rotas-publicas → main`, com a suíte local verde registrada na descrição e o QA em mobile e desktop feito no preview da Vercel antes do merge.
- Antes de abrir o PR e a cada atualização: `git fetch && git merge origin/main` e conferir `mergeable` com `gh pr view`.
- Ordem de deploy: aplicar a migration no Supabase **antes** de publicar o front na Vercel, e configurar `VITE_PUBLIC_APP_URL` no ambiente de produção.
