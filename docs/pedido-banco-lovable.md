# Pedido de alteração no banco (para a Lovable executar)

O código desta entrega já está preparado para estas estruturas, mas não cria nem altera o banco.
Cole o texto abaixo no chat da Lovable.

---

Preciso destas alterações no banco do projeto Auditoria de Ctes. Não altere RLS existente nem remova validações.

## 1. CEP do destinatário nos CT-es importados (TDA por CEP)

> Opcional: enquanto a coluna não existe, o app grava o CEP dentro do JSON `icms` (chave
> `dest_cep`) e a auditoria já o usa. Com a coluna, ela passa a valer primeiro.

- Tabela `public.imported_ctes`: adicionar a coluna `recipient_cep text null`, com check `recipient_cep is null or recipient_cep ~ '^\d{8}$'`.
- Função `public.audit_import_ctes`: incluir `recipient_cep` no insert e no update (on conflict) lendo `item->>'recipient_cep'` do JSON de cada CT-e. O app já envia esse campo (8 dígitos ou null).
- Regenerar `src/integrations/supabase/types.ts`.

## 2. Ocorrências da Central de Alertas

Tabela `public.audit_occurrences`:

| coluna            | tipo                               | regra                                                   |
| ----------------- | ---------------------------------- | ------------------------------------------------------- |
| id                | text primary key                   | `<chave do CT-e>:<tipo>` (o app gera)                   |
| cte_key           | text not null                      | check `cte_key ~ '^\d{44}$'`                            |
| cte_number        | text not null                      |                                                         |
| type              | text not null                      | check `type in ('freight_difference','audit_pending')`  |
| carrier           | text not null default ''           |                                                         |
| branch            | text not null default ''           |                                                         |
| issued_on         | date null                          |                                                         |
| description       | text not null default ''           | máx. 1000 caracteres                                    |
| amount            | numeric(14,2) null                 | diferença cobrado − tabela                              |
| status            | text not null default 'PENDENTE'   | check `status in ('PENDENTE','EM ANÁLISE','RESOLVIDO')` |
| status_changed_by | uuid null references auth.users    |                                                         |
| status_changed_at | timestamptz null                   |                                                         |
| created_at        | timestamptz not null default now() |                                                         |
| updated_at        | timestamptz not null default now() |                                                         |

- Índice único em `(cte_key, type)` e índice em `(status)`.
- RLS ligado: select para quem passa em `audit_can_read()`; insert/update para quem passa em `audit_can_write()`; sem delete.
- Função `public.audit_upsert_occurrences(rows jsonb)` (security invoker, uma transação): para cada item, `insert … on conflict (id) do update` só de `cte_number, carrier, branch, issued_on, description, amount, updated_at`. **Nunca altera `status`** de uma linha existente (ocorrência RESOLVIDA não volta a PENDENTE ao reauditar). Linha nova entra com `status = 'PENDENTE'`. Recusa se `audit_can_write()` for falso.
- Função `public.audit_set_occurrence_status(p_id text, p_status text)` (security invoker): valida o status, exige `audit_can_write()`, grava `status`, `status_changed_by = auth.uid()`, `status_changed_at = now()`, `updated_at = now()`; erro se o id não existir.
- Regenerar `src/integrations/supabase/types.ts`.

## 3. Fatura com CT-e ainda não importado

A importação de faturas passa a aceitar CT-es que ainda não foram importados por XML. Esses
CT-es entram na fatura sem filial e sem chave (`branch_id` e `cte_key` nulos) e são ligados ao
XML automaticamente na leitura, quando ele chega. Hoje o item exige filial, então a importação
com CT-e faltante é recusada (o app avisa e não grava nada).

- Tabela `public.invoice_items`: `alter column branch_id drop not null`.
- Check novo: `cte_key is null or branch_id is not null` (CT-e ligado sempre tem filial).
- Índice único parcial `invoice_items_pending_unique on (invoice_id, cte_number) where cte_key is null`
  (o único atual `(invoice_id, branch_id, cte_number)` não impede repetição com filial nula).
- Função `public.audit_import_invoices`: sem mudança de lógica; só confirmar que aceita
  `branch_id` e `cte_key` nulos vindos do JSON (o cast `(line->>'branch_id')::uuid` já devolve null).
- Não alterar RLS, grants nem a coluna `invoices.status`.
- Regenerar `src/integrations/supabase/types.ts` (`branch_id: string | null` em `invoice_items`).

## 4. Excluir versões antigas da tabela de frete

- Criar a função `public.audit_delete_version(_id uuid) returns void`, `language plpgsql security definer set search_path = public`:
  - se `not public.audit_can_write()`, `raise exception ... using errcode = '42501'`;
  - ler `previous_version_id` da versão `_id` em `public.freight_table_versions`; se não existir, `raise exception ... using errcode = 'P0002'`;
  - religar a versão seguinte: `update public.freight_table_versions set previous_version_id = <previous_version_id lido> where previous_version_id = _id`;
  - `delete from public.freight_table_versions where id = _id`.
- `revoke all on function public.audit_delete_version(uuid) from public, anon;` e `grant execute on function public.audit_delete_version(uuid) to authenticated;`
- Não conceder DELETE direto na tabela: a exclusão só acontece por essa função.
- Regenerar `src/integrations/supabase/types.ts`.

## 5. Gravação do BID de frete

A aba BID calcula tudo na tela; hoje rodadas e decisão ficam só na memória e o botão
"Aprovar BID" fica desabilitado. Para gravar:

- Tabela `public.bids`: `id uuid pk default gen_random_uuid()`, `name text not null` (máx. 200),
  `branch_id uuid not null references branches`, `period_from date not null`, `period_to date not null`
  (check `period_from <= period_to`), `leg text not null` check `in ('todos','saida','entrada')`,
  `weights jsonb not null` (pesos dos critérios), `status text not null default 'ABERTO'`
  check `in ('ABERTO','APROVADO','CANCELADO')`, `decision jsonb null` (rota → participante),
  `approved_by uuid null references auth.users`, `approved_at timestamptz null`,
  `created_by uuid not null default auth.uid()`, `created_at`/`updated_at timestamptz not null default now()`.
- Tabela `public.bid_participants`: `id uuid pk`, `bid_id uuid not null references bids on delete cascade`,
  `slot smallint not null` check `between 1 and 6`, `kind text not null` check `in ('cadastrada','proposta')`,
  `carrier_id uuid null references carriers`, `version_id uuid null references freight_table_versions`,
  `name text not null`, `cnpj text null` check `cnpj ~ '^\d{14}$'`, `offer jsonb not null`
  (ajuste, tipo de reajuste linear/não linear e taxas reajustadas, valores alterados e faixas), `sla numeric null` check `sla between 0 and 100`
  (% de entregas no prazo, opcional); único `(bid_id, slot)`. O prazo médio não é gravado: vem da
  tabela de prazos (guia 8) da versão escolhida.
- Tabela `public.bid_rounds` (somente inserção): `id uuid pk`, `bid_id uuid not null references bids on delete cascade`,
  `round smallint not null`, `snapshot jsonb not null` (custo, cobertura e nota de cada participante),
  `created_by uuid not null default auth.uid()`, `created_at timestamptz not null default now()`; único `(bid_id, round)`.
- RLS ligado nas três: select para `audit_can_read()`; insert/update para `audit_can_write()`;
  `bid_rounds` sem update nem delete; `bids` não pode voltar de `APROVADO` para `ABERTO` (trigger).
- Função `public.audit_approve_bid(_id uuid, _decision jsonb)` (security invoker): exige `audit_can_write()`,
  status `ABERTO`; grava `decision`, `status = 'APROVADO'`, `approved_by = auth.uid()`, `approved_at = now()`.
  Não cria tabela de frete: o cadastro da vencedora continua em Tabelas de Frete.
- Regenerar `src/integrations/supabase/types.ts`.

## 6. Iniciativas de saving (aba Saving)

A aba Saving mede o saving da auditoria pelas ocorrências resolvidas (item 2) e calcula na tela
o simulador de reajuste. Para registrar troca de transportadora, BID e negociação de reajuste
(e medir o realizado mês a mês), o app precisa de:

- Tabela `public.saving_initiatives`:

| coluna          | tipo                                       | regra                                                                                                                         |
| --------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| id              | uuid primary key default gen_random_uuid() |                                                                                                                               |
| kind            | text not null                              | check `kind in ('troca','bid','reajuste')`                                                                                    |
| name            | text not null                              | 1 a 160 caracteres                                                                                                            |
| branch_id       | uuid null references branches              | obrigatório quando `kind <> 'reajuste'` (check)                                                                               |
| carrier_from_id | uuid not null references carriers          | transportadora anterior (no reajuste, a própria)                                                                              |
| carrier_to_id   | uuid not null references carriers          | check: no reajuste, igual a `carrier_from_id`                                                                                 |
| requested_pct   | numeric(7,3) null                          | check `between 0 and 100`; obrigatório no reajuste                                                                            |
| negotiated_pct  | numeric(7,3) null                          | check `between 0 and 100`; obrigatório no reajuste                                                                            |
| scope           | text null                                  | check `scope in ('linear','nao_linear')`; obrigatório no reajuste                                                             |
| fees            | text[] null                                | taxas do reajuste não linear (chaves do app, ex. `frete_peso`, `gris`); obrigatório e não vazio quando `scope = 'nao_linear'` |
| start_on        | date not null                              | início da vigência                                                                                                            |
| projected_12m   | numeric(14,2) not null                     | saving projetado em 12 meses (simulado pelo app)                                                                              |
| base_ctes       | integer not null default 0                 | CT-es usados na simulação                                                                                                     |
| base_cost       | numeric(14,2) not null default 0           | custo baseline da simulação (12 meses)                                                                                        |
| notes           | text not null default ''                   | máx. 1000 caracteres                                                                                                          |
| created_by      | uuid not null default auth.uid()           |                                                                                                                               |
| created_at      | timestamptz not null default now()         |                                                                                                                               |

- Índices em `(start_on)` e `(carrier_to_id)`.
- RLS ligado: select para `audit_can_read()`; insert para `audit_can_write()`; **sem update e sem
  delete** (o registro é histórico; para corrigir, registra-se outra iniciativa).
- Função `public.audit_save_saving_initiative(item jsonb)` (security invoker): exige
  `audit_can_write()`, valida os checks acima, insere a linha e devolve o `id`.
- Regenerar `src/integrations/supabase/types.ts`.

## 7. PPV — percentual de frete sobre o preço de venda (Configurações › Parametrizações)

A Auditoria de Faturas compara o frete de cada CT-e e da fatura com o PPV da filial e da UF de
destino, vigente na emissão do CT-e. O cadastro fica em Configurações e cada alteração cria uma
nova vigência (o histórico não muda). O app precisa de:

- Tabela `public.ppv_rules` (somente inserção):

| coluna     | tipo                                       | regra                                                         |
| ---------- | ------------------------------------------ | ------------------------------------------------------------- |
| id         | uuid primary key default gen_random_uuid() |                                                               |
| branch_id  | uuid not null references branches          | filial Rede ANCORA                                            |
| dest_uf    | text not null                              | check `dest_uf = '*' or dest_uf ~ '^[A-Z]{2}$'` (`*` = todas) |
| max_pct    | numeric(7,3) not null                      | check `max_pct > 0 and max_pct <= 100`                        |
| valid_from | date not null                              | início da vigência                                            |
| notes      | text not null default ''                   | máx. 500 caracteres                                           |
| created_by | uuid not null default auth.uid()           |                                                               |
| created_at | timestamptz not null default now()         |                                                               |

- Índice em `(branch_id, dest_uf, valid_from desc)`.
- RLS ligado: select para `audit_can_read()`; insert para `audit_can_write()`; **sem update e sem
  delete** (para alterar, cadastra-se nova vigência).
- Função `public.audit_save_ppv_rule(item jsonb)` (security invoker): exige `audit_can_write()`,
  valida os checks acima, insere a linha e devolve o `id`.
- Regenerar `src/integrations/supabase/types.ts`.

## 8. Ajuste manual da auditoria (Auditoria de Faturas › Ver CT-es › detalhe do CT-e)

Quando a tabela calcula **mais** do que o frete cobrado no CT-e e a diferença cabe no limite
cadastrado em Configurações, quem tem perfil de escrita pode reduzir o valor calculado de
componentes da decomposição, com justificativa obrigatória. Tudo é histórico (somente inserção):
desfazer grava outro registro. O app precisa de:

- Tabela `public.audit_adjustment_limits` (somente inserção):

| coluna     | tipo                                       | regra                                          |
| ---------- | ------------------------------------------ | ---------------------------------------------- |
| id         | uuid primary key default gen_random_uuid() |                                                |
| max_brl    | numeric(12,2) null                         | check `max_brl >= 0`; diferença máxima em R$   |
| max_pct    | numeric(7,3) null                          | check `max_pct between 0 and 100`; % calculado |
| valid_from | date not null                              | início da vigência                             |
| notes      | text not null default ''                   | máx. 500 caracteres                            |
| created_by | uuid not null default auth.uid()           |                                                |
| created_at | timestamptz not null default now()         |                                                |

Check `max_brl is not null or max_pct is not null`.

- Tabela `public.cte_manual_adjustments` (somente inserção):

| coluna           | tipo                                       | regra                                                 |
| ---------------- | ------------------------------------------ | ----------------------------------------------------- |
| id               | uuid primary key default gen_random_uuid() |                                                       |
| cte_key          | text not null                              | check `cte_key ~ '^\d{44}$'`                          |
| action           | text not null                              | check `action in ('ajuste','desfazer')`               |
| components       | jsonb not null default '[]'                | lista `{name, calculated, adjusted}`                  |
| audited_before   | numeric(14,2) not null                     | total calculado pela tabela                           |
| audited_after    | numeric(14,2) not null                     | total depois do ajuste                                |
| charged          | numeric(14,2) not null                     | frete cobrado no CT-e                                 |
| reason           | text not null                              | check `char_length(trim(reason)) between 10 and 1000` |
| created_by       | uuid not null default auth.uid()           |                                                       |
| created_by_email | text not null                              | preenchido pela função com o e-mail de `auth.users`   |
| created_at       | timestamptz not null default now()         |                                                       |

- Índices: `cte_manual_adjustments (cte_key, created_at)` e
  `audit_adjustment_limits (valid_from desc)`.
- RLS ligado nas duas: select para `audit_can_read()`; insert só pelas funções abaixo
  (`audit_can_write()`); **sem update e sem delete**.
- Função `public.audit_save_adjustment_limit(item jsonb)` (security invoker): exige
  `audit_can_write()`, valida os checks, insere e devolve o `id`.
- Função `public.audit_save_cte_adjustment(item jsonb)` (security definer, `search_path` fixo):
  exige `audit_can_write()` (senão erro `42501`); preenche `created_by = auth.uid()` e
  `created_by_email` a partir de `auth.users`; para `action = 'ajuste'` confere, com erro `22023`
  se falhar:
  - `components` não vazio, cada item com `0 <= adjusted <= calculated`;
  - `audited_after = audited_before − Σ(calculated − adjusted)` (tolerância R$ 0,01) e
    `audited_after >= charged − 0,01`;
  - `0 < audited_before − charged` e essa diferença dentro do limite vigente hoje em
    `audit_adjustment_limits` (o de `valid_from` mais recente ≤ hoje): `<= max_brl` quando
    houver e `<= audited_before × max_pct / 100` quando houver; sem limite vigente, recusa.

  Para `action = 'desfazer'`, exige que o último registro do CT-e seja um `ajuste`. Insere e
  devolve o `id`.

- Regenerar `src/integrations/supabase/types.ts`.

## 9. Novos tipos de ocorrência na Central de Alertas

A auditoria inteligente passou a apontar três erros além da diferença de frete. Para gravá-los
(com status, como os demais), ampliar o check de `public.audit_occurrences.type` (item 2):

- de `type in ('freight_difference','audit_pending')`
- para `type in ('freight_difference','audit_pending','min_goods','duplicate_nf','grouping')`

| tipo         | significado                                                                            |
| ------------ | -------------------------------------------------------------------------------------- |
| min_goods    | valor da mercadoria abaixo do mínimo de embarque da tabela                             |
| duplicate_nf | a mesma NF-e em mais de um CT-e da mesma transportadora (possível cobrança duplicada)  |
| grouping     | CT-es do mesmo remetente para o mesmo destinatário no mesmo dia (possível agrupamento) |

Nada mais muda na tabela nem nas funções `audit_upsert_occurrences` /
`audit_set_occurrence_status`. Até a alteração, o app grava só os tipos antigos e mostra os
novos calculados na hora, sem permitir mudar o status deles.

## 10. Excluir fatura lançada errada (Auditoria de Faturas › Excluir)

Para corrigir uma fatura importada errada: excluir e importar de novo (o número continua único
por transportadora, por isso a antiga precisa sair).

- Criar a função `public.audit_delete_invoice(_id uuid) returns void`, `language plpgsql security definer set search_path = public`:
  - se `not public.audit_can_write()`, `raise exception ... using errcode = '42501'`;
  - se a fatura `_id` não existir em `public.invoices`, `raise exception ... using errcode = 'P0002'`;
  - `delete from public.invoice_items where invoice_id = _id`;
  - `delete from public.invoices where id = _id`.
- Não apagar `public.invoice_imports` (histórico do arquivo importado), `public.imported_ctes`,
  `public.cte_manual_adjustments` nem `public.audit_occurrences`.
- `revoke all on function public.audit_delete_invoice(uuid) from public, anon;` e `grant execute on function public.audit_delete_invoice(uuid) to authenticated;`
- Não conceder DELETE direto nas tabelas: a exclusão só acontece por essa função.
- Regenerar `src/integrations/supabase/types.ts`.

## 11. Desconto/correção obtidos por fatura (Auditoria de Faturas › Ver CT-es)

Quando a auditoria aponta erro e a transportadora concede desconto ou corrige a cobrança, quem
tem perfil de escrita registra o valor obtido. Ele entra no Saving como realizado da auditoria,
no mês em que foi obtido. Tudo é histórico (somente inserção): o estorno grava outro registro.

- Tabela `public.invoice_discounts` (somente inserção):

| coluna           | tipo                                                        | regra                                                                                     |
| ---------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| id               | uuid primary key default gen_random_uuid()                  |                                                                                           |
| invoice_id       | uuid null references public.invoices(id) on delete set null | a fatura pode ser excluída depois; o registro e o saving continuam                        |
| invoice_number   | text not null                                               | cópia do número da fatura (preenchida pela função)                                        |
| carrier_id       | uuid not null references public.carriers(id)                | da fatura (preenchido pela função)                                                        |
| branch_id        | uuid null references public.branches(id)                    | filial do primeiro item da fatura com filial (preenchida pela função)                     |
| action           | text not null                                               | check `action in ('registrar','estornar')`                                                |
| reverses_id      | uuid null references public.invoice_discounts(id)           | obrigatório no estorno, nulo no registro                                                  |
| amount           | numeric(14,2) not null default 0                            | check `amount >= 0`; no registro `> 0`                                                    |
| obtained_on      | date null                                                   | obrigatório no registro; não pode ser futura (data de Brasília)                           |
| kind             | text null                                                   | check `kind in ('desconto_fatura','nota_debito','cte_substituto','cte_anulacao','outro')` |
| document_ref     | text not null default ''                                    | máx. 120 caracteres                                                                       |
| ctes             | jsonb not null default '[]'                                 | lista `{cte_key, amount}`; `cte_key ~ '^\d{44}$'`, `amount >= 0`                          |
| notes            | text not null                                               | check `char_length(trim(notes)) between 10 and 1000`                                      |
| created_by       | uuid not null default auth.uid()                            |                                                                                           |
| created_by_email | text not null                                               | preenchido pela função com o e-mail de `auth.users`                                       |
| created_at       | timestamptz not null default now()                          |                                                                                           |

- Índices: `invoice_discounts (invoice_id, created_at)` e `invoice_discounts (obtained_on)`.
- RLS ligado: select para `audit_can_read()`; insert só pela função abaixo; **sem update e
  sem delete** (revogar UPDATE/DELETE de anon e authenticated nesta tabela).
- Função `public.audit_save_invoice_discount(item jsonb) returns uuid` (security definer,
  `search_path = public`), `grant execute` só para `authenticated`:
  - exige `audit_can_write()` (senão `42501`);
  - `action = 'registrar'`: a fatura `item->>'invoice_id'` precisa existir (senão `P0002`);
    valida `amount > 0`, `obtained_on` não futura, `kind`, `notes` e `ctes` não vazio, com
    cada `cte_key` pertencente a um item da fatura (`invoice_items.cte_key`) (senão `22023`);
    a soma de `ctes[].amount` deve ser igual a `amount` (tolerância R$ 0,01);
    preenche `invoice_number`, `carrier_id` e `branch_id` a partir da fatura e dos itens;
    **marca como `RESOLVIDO`** (atualizando `updated_at`) as ocorrências
    `public.audit_occurrences` dos CT-es listados com `type in
('freight_difference','duplicate_nf','grouping')`;
  - `action = 'estornar'`: `reverses_id` precisa ser um registro `registrar` existente e
    ainda não estornado (senão `P0002` / `22023`); copia `invoice_id`, `invoice_number`,
    `carrier_id` e `branch_id` do registro estornado, `amount = 0`; não mexe nas ocorrências;
  - preenche `created_by` e `created_by_email`; insere e devolve o `id`.
- Regenerar `src/integrations/supabase/types.ts`.

## 12. Correção de dados do CT-e na auditoria (detalhe do CT-e › Corrigir dados da auditoria)

Quando o XML vem sem um dado ou com dado errado (ex.: sem cubagem, e a auditoria usou só o peso
real), quem tem perfil de escrita corrige o dado de entrada e a auditoria recalcula pela tabela.
O XML/CT-e importado **não muda**. Tudo é histórico (somente inserção): desfazer grava outro
registro.

- Tabela `public.cte_data_corrections` (somente inserção):

| coluna           | tipo                                       | regra                                                        |
| ---------------- | ------------------------------------------ | ------------------------------------------------------------ |
| id               | uuid primary key default gen_random_uuid() |                                                              |
| cte_key          | text not null                              | check `cte_key ~ '^\d{44}$'`                                 |
| action           | text not null                              | check `action in ('corrigir','desfazer')`                    |
| fields           | jsonb not null default '{}'                | dados corrigidos (chaves abaixo); vazio no desfazer          |
| original         | jsonb not null default '{}'                | valores do XML no momento da correção (para mostrar o antes) |
| reason           | text not null                              | check `char_length(trim(reason)) between 10 and 1000`        |
| created_by       | uuid not null default auth.uid()           |                                                              |
| created_by_email | text not null                              | preenchido pela função com o e-mail de `auth.users`          |
| created_at       | timestamptz not null default now()         |                                                              |

Chaves aceitas em `fields` (todas opcionais; recusar outras com `22023`):
`real_weight_kg` (número > 0), `cubic_meters` (número ≥ 0), `cubed_weight_kg` (número ≥ 0),
`merchandise_value` (número ≥ 0), `recipient_cep` (texto `^\d{8}$`), `destination_city`
(texto 1–120), `destination_state` (texto `^[A-Z]{2}$`), `tde` / `tda` / `trt`
(`'aplica'` ou `'nao_aplica'`).

- Índice: `cte_data_corrections (cte_key, created_at)`.
- RLS ligado: select para `audit_can_read()`; insert só pela função abaixo; **sem update e
  sem delete** (revogar UPDATE/DELETE de anon e authenticated nesta tabela).
- Função `public.audit_save_cte_correction(item jsonb) returns uuid` (security definer,
  `search_path = public`), `grant execute` só para `authenticated`:
  - exige `audit_can_write()` (senão `42501`);
  - o CT-e precisa existir em `public.imported_ctes` (coluna `access_key = item->>'cte_key'`; senão `P0002`);
  - `action = 'corrigir'`: `fields` não vazio e só com as chaves/tipos acima (senão `22023`);
  - `action = 'desfazer'`: exige que o último registro do CT-e seja um `corrigir`;
  - preenche `created_by` e `created_by_email`; insere e devolve o `id`.
- Regenerar `src/integrations/supabase/types.ts`.
