# Kito PDV

[![Open in Bolt](https://bolt.new/static/open-in-bolt.svg)](https://bolt.new/~/sb1-gshzyhmc)

No painel da loja, use a seta acima do conteúdo para recolher ou abrir o menu lateral de módulos, tanto no celular quanto no computador.
O botão **Ajuda** fica na mesma barra, acima do conteúdo, para não encobrir as ações da página.
O ícone de usuário no cabeçalho abre a troca de loja e de tema, mesmo com o menu lateral recolhido.

## Relatórios de lucro

Cadastre o custo unitário no Estoque ou no Cardápio. O PDV grava o custo na confirmação do pagamento, inclusive em comandas, delivery e retirada. Alterações posteriores no cadastro não recalculam vendas antigas. O custo do cardápio é informado por item, sem somar os ingredientes da ficha técnica. Serviços de agendamento têm CMV zero. Em lançamentos manuais, marque **Serviço ou item sem CMV** quando o custo não se aplica. Caso contrário, a linha sem custo deixa a estimativa parcial.

Registre cada pagamento uma única vez, no Caixa ou em Finanças. Marque **Compra de estoque** ao registrar mercadorias. O pagamento reduz o saldo, e o custo entra no resultado conforme os itens são vendidos. Uma compra de R$ 40 vendida por R$ 100, sem outras despesas, gera resultado de R$ 60. Lançamentos antigos sem classificação continuam como despesas operacionais. Revise as contas antigas antes de comparar períodos.

O relatório do Caixa e o Excel descontam o CMV conhecido e as despesas operacionais do caixa. Finanças inclui também as contas operacionais pagas da loja e as cobranças Kito pagas. O saldo considera todas as saídas pagas, sem descontar o CMV novamente. No Excel, vendas e despesas canceladas têm efeito financeiro zero e mantêm o valor original em coluna separada.

Em ambientes Supabase, aplique as migrations pendentes para ativar as permissões de registro de despesas.

## Abertura e fechamento de caixa

Em ambientes Supabase, aplique `20261215000000_cash_session_settlement.sql` após as migrations anteriores e publique o frontend na mesma janela de atualização. A assinatura de `close_cash_session` mudou. Recarregue os terminais antes de retomar os fechamentos.

O banco calcula o saldo esperado com o fundo inicial, os recebimentos em dinheiro, os suprimentos e as sangrias da sessão. Em pagamentos divididos, entra apenas a parte em dinheiro. Vendas e movimentações canceladas ficam fora. A diferença é o valor contado menos o esperado. O banco registra a sessão encerrada e o evento de auditoria na mesma transação.

Se a resposta se perder, o aplicativo consulta a sessão e o identificador da tentativa. Se a operação continuar sem confirmação, recarregue o caixa e confira o histórico antes de repetir a contagem.

Para testar, use um PostgreSQL descartável com um banco vazio chamado `cash_close_test`. Execute `psql -X -v ON_ERROR_STOP=1 -d cash_close_test -f supabase/tests/cash_close_open_orders.sql` e depois `bash supabase/tests/cash_close_concurrency.sh` na mesma instância. Esses testes criam dados fictícios e alteram os registros da loja de teste.

## Categorias de estoque

Ao cadastrar produtos, escolha uma categoria existente ou crie uma nova. Nomes novos são aparados e comparados sem diferenciar maiúsculas/minúsculas ou acentos para reutilizar categorias existentes; produtos sem categoria ficam em **Geral**.

## Ficha técnica e baixa de ingredientes

Em **Cardápio → Editar item**, cadastre os ingredientes selecionando produtos do Estoque e informando quanto cada item vendido consome. A quantidade usa a mesma unidade do produto no estoque (por exemplo, se o item está em kg, informe a receita em kg). A ficha técnica é aplicada às vendas registradas no caixa, comandas e delivery; pedidos de delivery só baixam ingredientes quando o pagamento é registrado no caixa. No Supabase, saldo, movimentação e venda são persistidos na mesma transação. Se faltar ingrediente, a venda é permitida com um aviso e o saldo pode ficar negativo. Ao cancelar/estornar a venda, o sistema devolve as quantidades registradas naquela venda, mesmo se a receita atual tiver sido alterada.

Para configurar ingredientes em uma instalação Supabase, aplique `supabase/migrations/20261203010000_menu_recipe_inventory_access.sql` depois das migrations existentes e recarregue os dispositivos. A permissão de Cardápio permite consultar o estoque para montar receitas; usuários com permissão de Delivery também precisam atualizar os saldos e movimentos ao finalizar vendas.

## Páginas públicas

O cardápio digital e o agendamento online usam layouts responsivos: no computador, o cardápio aproveita a largura com uma grade de produtos e o agendamento distribui os serviços em colunas; em telas menores, os conteúdos se reorganizam. Em **Links Públicos**, os links de agendamento e cardápio aparecem em cartões separados com ações de copiar e pré-visualizar.

Em **Configurações da loja → Loja**, é possível escolher ou remover o logo e salvar as alterações. A remoção retira a foto da loja, mas não exclui o arquivo enviado ao armazenamento. Em **Configurações da loja → Página pública**, quem tem permissão de configurações pode escolher o modelo padrão ou personalizado, enviar uma foto de capa e editar a frase de apresentação. Também pode ativar seções opcionais de sobre a empresa, redes sociais, localização e informações úteis, além de criar seções próprias. A mesma aparência e as mesmas seções são exibidas no cardápio/delivery e no agendamento; lojas sem configuração continuam usando o modelo padrão.

### Rotas e links públicos

Cada loja tem endereços próprios que abrem sem login:

| Rota | Página | Exige |
|---|---|---|
| `/agendar/:slug` | Agendamento online | loja ativa e módulo **Agendamento** |
| `/cardapio/:slug` | Cardápio e pedido para entrega | loja ativa e módulos **Cardápio** e **Delivery** |
| `/acompanhar/:token` | Acompanhamento do pedido | link recebido ao fazer o pedido |
| `/` | Painel da loja e Super Admin | login |

Links antigos no formato `/?acompanhar=<token>` redirecionam para `/acompanhar/<token>`. Qualquer outro endereço mostra "Página não encontrada". Loja inexistente, inativa ou sem o módulo contratado mostra uma tela explicando o motivo.

Os botões **Copiar link** do painel (Links Públicos, Agendamentos, Cardápio Digital e Super Admin) copiam a URL completa, por exemplo `https://seu-dominio/cardapio/burger-house`. Em produção, defina `VITE_PUBLIC_APP_URL` com o domínio principal para que os links copiados usem sempre esse endereço; sem a variável, eles usam o endereço aberto no navegador (útil nos previews da Vercel). **Pré-visualizar** abre a página pública em uma nova aba.

As páginas públicas leem e gravam dados somente pelas funções do banco `get_public_booking`, `get_public_menu`, `create_public_appointment` e `create_public_order` (migration `supabase/migrations/20261210000000_public_storefront_routes.sql`). Elas devolvem apenas dados públicos da loja: nunca nomes ou telefones de outros clientes, custos ou receitas. Preços e taxa de entrega são sempre calculados no servidor. Cada contato (WhatsApp ou telefone) pode fazer até 3 agendamentos e 5 pedidos por loja por dia; acima disso a página avisa o cliente e pede que fale com a loja pelo WhatsApp (os números ficam em `public_storefront_daily_limit`). O modo demonstração local não tem esse limite. Sem Supabase configurado (modo demonstração local), as páginas usam os dados salvos no navegador.

A hospedagem na Vercel usa `vercel.json` para entregar o `index.html` em qualquer caminho, o que permite abrir os links diretamente e atualizar a página com F5.

## Reservas de mesa

Em **Comandas → Reservas de mesa**, registre horário, cliente, telefone, quantidade de pessoas e, opcionalmente, mesa e observações. A equipe pode marcar a chegada ou cancelar a reserva. Reservas são armazenadas separadamente das comandas; a atribuição de mesa é informativa e não representa controle automático de ocupação.

## Impressão de pedidos

No módulo **Delivery**, cada pedido tem a opção **Imprimir pedido**, que abre a impressão do navegador com modalidade (entrega/retirada), dados do cliente, itens, pagamento e totais. A impressão usa a impressora selecionada no navegador/sistema operacional; pop-ups precisam estar liberados para o aplicativo.

Para criar um pedido de delivery, preencha os dados do cliente, escolha os produtos e depois informe as formas de pagamento. É possível voltar às etapas anteriores antes de criar o pedido; informar o pagamento nessa etapa não registra o recebimento no caixa.

Em **Comandas**, um clique mostra os itens; dois cliques ou o botão **Editar** abrem a edição do nome da comanda, dados opcionais do cliente e consumos. Salve para aplicar as alterações. Para fechar e receber, abra **Frente de Caixa → Vendas**, selecione a origem **Comanda** e confirme o pagamento.

O caixa não pode ser fechado enquanto houver comandas abertas ou pedidos de delivery/retirada não pagos ou ainda em produção/entrega. Finalize ou cancele os pedidos e feche as comandas antes de encerrar a sessão. No Supabase, aplique `supabase/migrations/20261204060000_prevent_cash_close_with_open_orders.sql` para garantir essa regra mesmo com dados desatualizados ou acesso simultâneo.

## Mensalidades e boletos

As finanças são divididas entre o controle interno da loja e as cobranças do Kito. A aba **Finanças** é organizada em **Resumo**, **Mensalidade Kito**, **Contas e boletos** e **Extrato**. O lojista pode registrar contas próprias, escolher Pix ou boleto, informar o vencimento e marcar cada lançamento para repetir mensalmente; as próximas cobranças são criadas automaticamente e podem ser editadas como as demais contas da loja. Para encerrar a repetição, desmarque a opção ao editar a cobrança; excluir uma cobrança recorrente também encerra a recorrência. As cobranças Kito mostram o status pendente, atrasado, expirado ou pago; somente o Super Admin pode confirmar ou reabrir um pagamento. Ao confirmar a mensalidade fixa, a próxima aparece com boleto e Pix indisponíveis até o Super Admin liberar os dados editando essa cobrança. Ícones verdes abrem uma janela com o código; ícones cinza indicam meios indisponíveis. O status é atualizado automaticamente em até 30 segundos, ao voltar para a aba ou ao usar **Atualizar status**. O **Extrato** filtra vendas, despesas e contas pagas por dia, semana, mês ou ano, mostra faturamento, saídas e saldo do período e lista os lançamentos que compõem os totais. Contas em aberto não entram como gasto pago. Subusuários precisam da permissão **Finanças · Boletos e mensalidades**.

Finanças é um módulo ativado por loja pelo Super Admin em **Editar loja → Módulos Contratados**. Quando desativado, a seção deixa de aparecer para os usuários daquela loja; permissões de subusuário continuam sendo respeitadas quando o módulo está ativo.

Nos extratos e históricos, use **Itens por página** para escolher 10, 25, 50 ou 100 registros. Alterar a quantidade ou os filtros retorna à primeira página; totais, gráficos e exportações continuam considerando todos os registros filtrados.

Somente o Super Admin tem a aba **Finanças do Kito** no Painel Super Admin. Ao criar uma loja, o Super Admin define o valor da mensalidade Kito; na lista de lojas, basta clicar no valor da mensalidade para alterá-lo em uma janela própria. As configurações de cobrança mensal e a criação de cobranças avulsas também ficam em janelas para deixar a tela de Finanças mais limpa. Para disponibilizar boleto e/ou Pix, edite a cobrança do mês e preencha os respectivos códigos; eles não são copiados para o mês seguinte. O lojista pode consultar as cobranças do Kito, mas não editá-las. Cobranças avulsas também aceitam tipo e código de pagamento, e podem ser editadas, marcadas como pagas ou excluídas pelo Super Admin. Os registros administrativos são armazenados separadamente dos boletos da loja; as políticas Supabase concedem leitura somente aos membros com permissão de Finanças e mantêm as alterações exclusivas do Super Admin. Em ambientes Supabase, aplique `supabase/migrations/20261109120000_kito_billing_read.sql` e `supabase/migrations/20261109130000_finance_report_read.sql` após `supabase/migrations/20261109000000_store_finances_permission.sql`. A última migration permite que usuários com permissão de Finanças leiam os dados do caixa para o extrato, sem conceder permissão para alterá-los.

Os campos de valor monetário usam o padrão brasileiro com duas casas decimais (`0,00`).

## Funcionários

O Super Admin pode ativar **Funcionários** para cada loja junto com **Finanças**. Subusuários precisam da permissão de Finanças para gerenciar funcionários; o vínculo com um subusuário exige também acesso à gestão de usuários. Profissionais cadastrados nas configurações de agendamento e novos subusuários criam funcionários com salário, comissão e desconto inicialmente zerados. Todos os funcionários ativos aparecem na agenda; para retirá-los da agenda e das opções de venda, edite o cadastro em Funcionários e desative-os. A lista de agendamento não expõe salário, comissão ou desconto.

A migration `supabase/migrations/20261112030000_employee_appointments_integration.sql` ativa Finanças e Funcionários nas lojas existentes e converte profissionais e subusuários já armazenados no Supabase. Contas com permissão total (`*`), usadas para os donos, não são convertidas automaticamente. Cadastros de mesmo nome são vinculados apenas quando a correspondência é única; nomes ambíguos ficam separados para revisão. Dados existentes de salário e comissões são preservados. Dados que existam apenas no armazenamento de outro navegador não podem ser migrados pelo servidor.

As abas separam cadastro, consumos, comissões e fechamento. Em **Consumos → Relatório de consumos → Exportar Excel**, a planilha inclui todos os consumos correspondentes aos filtros, inclusive os cancelados, independentemente da página e do funcionário selecionado para lançamento ou fechamento. No caixa e no pagamento de delivery, a escolha de funcionário é opcional, exceto nas vendas de agendamento/serviço, em que o funcionário escolhido também é registrado como profissional do serviço. A comissão usa o valor integral da venda e o percentual registrado no pagamento. Para preservar o histórico, vendas com funcionário podem ser canceladas, mas não excluídas definitivamente. Consumos lançados diretamente do estoque reduzem o saldo e registram movimentação; itens do cardápio com ficha técnica também baixam seus ingredientes ao registrar a venda. Cancelar consumo exige ajuste manual do estoque.

Em **Funcionários → Consumos**, o relatório e o lançamento ficam em subabas separadas. O relatório oferece tabela, gráfico e filtros de funcionário e mês; o gráfico e os totais excluem consumos cancelados, enquanto a tabela e a exportação os identificam. Em lojas com o módulo de Funcionários ativo, cada subusuário vinculado a um funcionário pode acessar **Meus consumos** e consultar apenas seus próprios lançamentos, sem acesso aos demais dados financeiros. Para habilitar essa consulta no Supabase, aplique `supabase/migrations/20261204050000_employee_own_consumptions.sql`; ela não é habilitada em modo demonstração.

Cadastre o custo unitário em Estoque e no Cardápio para calcular o CMV das vendas, inclusive delivery e retirada. O custo é registrado na venda e alterações posteriores do cadastro não alteram vendas já finalizadas; vendas antigas sem custo continuam incompletas. O extrato de Finanças mostra separadamente o saldo de caixa e o resultado estimado após o CMV; o relatório de caixa detalha também o CMV de delivery/retirada. Detalhes específicos de delivery e origens de venda são exibidos conforme os módulos ativos, mesmo sem movimentação; vendas históricas continuam nos totais gerais. O resultado é parcial quando faltam custos e não identifica automaticamente compras de mercadorias lançadas em despesas ou contas: nesses casos pode haver dupla contagem. O custo de ingredientes pode ser calculado a partir da ficha técnica no futuro; atualmente, o custo do cardápio continua informado por item.

Após o término do mês, o fechamento soma salário e comissões, desconta consumos e estornos e transfere saldo negativo ao mês seguinte. Vendas canceladas após o fechamento geram ajuste em fechamento posterior. Quando há valor a pagar, é criada uma conta pendente em Finanças, que pode ser marcada como paga, mas não editada ou excluída.

A migration `supabase/migrations/20261112020000_atomic_employee_records.sql` adiciona operações transacionais e detecção de conflito para funcionários, estoque, caixa, pedidos, comandas e agendamentos. A cobrança, o cancelamento e a exclusão de vendas vinculadas alteram o caixa e o registro de origem na mesma transação; o armazenamento local e o modo demonstração continuam sem garantias transacionais. O teste `supabase/tests/employee_transactions.sql` verifica gravação conjunta, conflito e rollback no banco, sem manter as alterações.

Essas migrations bloqueiam gravações diretas da versão anterior do aplicativo nesses registros e na lista de profissionais. Planeje uma janela de manutenção e backup, aplique as migrations pendentes em ordem no ambiente de testes e publique a versão correspondente do aplicativo antes de retomar o uso; todos os dispositivos devem recarregar a página. Não aplique a migration isoladamente em uma loja em funcionamento.

## Perfis de subusuários

Ao criar subusuários, o responsável pode aplicar os atalhos **Atendente**, **Caixa** ou **Gerente** e depois personalizar as permissões. Os atalhos respeitam as permissões que o responsável pode conceder e os módulos ativos da loja. O perfil Gerente não inclui finanças, configurações da loja nem gestão de subusuários.

Em **Configurações da loja → Agendamentos** ficam os horários, serviços e profissionais usados na agenda; a tela **Agendamentos** concentra os atendimentos. Quem tem permissão de agendamento mantém acesso a essas configurações, sem receber permissão para alterar a identidade da loja.

Em **Agendamentos → Novo agendamento**, a equipe pode registrar um atendimento informando cliente, serviço, profissional, data e horário; o WhatsApp é opcional. O serviço precisa ter duração válida e, no modo de um slot por profissional, intervalos sobrepostos são bloqueados. O pagamento é registrado separadamente no caixa. O PDV tenta sincronizar o atendimento com o Google Agenda do profissional vinculado e sinaliza pendências quando a sincronização não é concluída.

No Painel Super Admin, a aba **Usuários** reúne a lista e o cadastro de contas para lojas. A exclusão de uma conta exige confirmação; nas configurações de uma loja, a remoção de subusuário retira o acesso àquela loja e também exclui a conta se ela não tiver acesso a outras lojas.

## Auditoria e exportação

Cancelamentos/estornos e exclusões de vendas e despesas exigem motivo. Reduções manuais do estoque também exigem uma justificativa, registrada e exibida nas movimentações recentes. Vendas registradas, despesas, movimentações, sessões de caixa e alterações de pedidos ficam no Histórico com responsável e data/hora. O Dashboard mostra indicadores operacionais de vendas, pedidos, agendamentos, contas, estoque e comandas conforme os módulos e permissões da conta. No menu **Relatórios**, as abas separam vendas e despesas, movimentações do caixa e profissionais, conforme módulos e permissões. No relatório de caixa, outras abas organizam resumo e gráfico, vendas, despesas, pagamentos e origens, e entregas. O gráfico de vendas e despesas compara despesas registradas; o de movimentações mostra sangrias e suprimentos, que não são necessariamente despesas. Os períodos dos gráficos e do relatório por profissional são escolhidos separadamente. O acesso ao relatório de caixa continua exigindo a permissão de relatórios; cancelar ou excluir vendas exige também a permissão de vendas. Os gráficos permitem escolher entre colunas, linhas e pizza; a pizza resume os valores do período, enquanto colunas e linhas preservam a comparação temporal. O relatório compara vendas e despesas por hora (diário), dia (semanal/mensal) ou mês (anual), respeitando o período selecionado e excluindo registros cancelados. **Exportar Excel** baixa um `.xlsx` com abas de resumo, vendas, despesas, movimentações, entregadores e auditoria; **Backup JSON** guarda os dados do relatório selecionado em formato estruturado.

## Suporte no aplicativo

Usuários das lojas podem abrir **Ajuda** para conversar com o Kito AI. Além de orientar sobre Dashboard, caixa, vendas, pagamentos, despesas, relatórios, lucro, estoque, cardápio, comandas, delivery, agendamentos, configurações, permissões, login, senhas, usuários e links públicos, ele responde a cumprimentos, agradecimentos, despedidas, perguntas simples sobre si mesmo e pedidos de piada. As orientações sobre contas distinguem Super Admin, responsáveis de loja e subusuários; o Kito também informa quando o aplicativo não oferece uma ação, como recuperação de senha. O reconhecimento considera expressões coloquiais e palavras de contexto, sem tratar termos ambíguos isolados como uma intenção certa; quando não reconhece a dúvida, oferece encaminhamento humano. O Kito AI usa respostas locais predefinidas, não altera dados e não é um modelo generativo. Para respostas automáticas, o chat mostra o indicador de digitação por cerca de 1,75 segundo; mensagens do suporte humano são enviadas sem esse atraso. A opção **Falar com humano** encaminha a conversa para a aba **Suporte** do Super Admin. O indicador vermelho conta mensagens não lidas e também sinaliza solicitações sem mensagens; o alerta sonoro se repete enquanto houver notificações não lidas. Uma conversa é marcada como lida quando selecionada na aba Suporte. Para ambientes Supabase, aplique `supabase/migrations/20261108000000_support_chat.sql` antes de usar o atendimento entre dispositivos. O alerta de áudio pode depender de uma interação prévia do administrador com a página, conforme as permissões do navegador.

Quando um atendimento é finalizado, o chat ativo é limpo e a próxima mensagem inicia outra conversa. Em **Ajuda → Histórico de atendimentos**, o usuário consulta suas próprias conversas finalizadas e anexos em modo somente leitura; as mensagens permanecem armazenadas. O encerramento automático por inatividade é detectado na atualização do chat. O ambiente Supabase também requer `supabase/migrations/20261112000000_support_chat_lifecycle_attachments.sql` para encerramento e anexos.
