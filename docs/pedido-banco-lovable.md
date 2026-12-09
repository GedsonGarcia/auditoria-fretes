# Pedido de alteração no banco (para a Lovable executar)

O código desta entrega já está preparado para estas estruturas, mas não cria nem altera o banco.
Cole o texto abaixo no chat da Lovable.

---

Preciso de duas alterações no banco do projeto Auditoria de Ctes. Não altere RLS existente nem remova validações.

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
