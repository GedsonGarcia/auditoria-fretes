-- =====================================================================
-- MODELO (referência) — Item 2 + Item 9 do docs/pedido-banco-lovable.md
-- Tabela de ocorrências da Central de Alertas.
--
-- NÃO é uma migração: quem aplica no banco é a Lovable (regra do
-- projeto). Este arquivo serve para entender e revisar o que será pedido.
-- Segue o mesmo padrão das tabelas que a Lovable já criou (bids,
-- ppv_rules, cte_manual_adjustments): RLS com audit_can_read() /
-- audit_can_write() e gravação por funções.
-- =====================================================================

-- 1) A TABELA: uma linha por alerta de cada CT-e -----------------------
CREATE TABLE public.audit_occurrences (
  -- O app monta o id como "<chave do CT-e>:<tipo>", ex.: "3526...0001:grouping"
  id                text PRIMARY KEY,
  cte_key           text NOT NULL CHECK (cte_key ~ '^\d{44}$'),
  cte_number        text NOT NULL,
  -- Tipos de alerta. Os três últimos são o item 9.
  type              text NOT NULL CHECK (type IN (
                      'freight_difference',  -- frete cobrado diferente da tabela
                      'audit_pending',       -- auditoria não calculada
                      'min_goods',           -- mercadoria abaixo do mínimo de embarque
                      'duplicate_nf',        -- mesma NF-e em 2+ CT-es (cobrança duplicada)
                      'grouping'             -- CT-es que poderiam ter sido agrupados
                    )),
  carrier           text NOT NULL DEFAULT '',
  branch            text NOT NULL DEFAULT '',
  issued_on         date,
  description       text NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
  amount            numeric(14,2),           -- diferença de frete: cobrado − tabela; nos achados, frete do CT-e (null no mínimo de embarque)
  -- Andamento do alerta, controlado pelo seletor da Central de Alertas
  status            text NOT NULL DEFAULT 'PENDENTE'
                      CHECK (status IN ('PENDENTE', 'EM ANÁLISE', 'RESOLVIDO')),
  status_changed_by uuid,                    -- quem mudou o status (sem FK para auth.users, regra da Lovable)
  status_changed_at timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX audit_occurrences_cte_type_idx ON public.audit_occurrences (cte_key, type);
CREATE INDEX audit_occurrences_status_idx ON public.audit_occurrences (status);

-- 2) QUEM PODE VER E GRAVAR -------------------------------------------
-- Ver: quem tem acesso ao portal. Gravar: admin e Transportes. Ninguém apaga.
GRANT SELECT, INSERT, UPDATE ON public.audit_occurrences TO authenticated;
GRANT ALL ON public.audit_occurrences TO service_role;
ALTER TABLE public.audit_occurrences ENABLE ROW LEVEL SECURITY;
CREATE POLICY audit_occurrences_read ON public.audit_occurrences
  FOR SELECT TO authenticated USING ((SELECT public.audit_can_read()));
CREATE POLICY audit_occurrences_insert ON public.audit_occurrences
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.audit_can_write()));
CREATE POLICY audit_occurrences_update ON public.audit_occurrences
  FOR UPDATE TO authenticated
  USING ((SELECT public.audit_can_write())) WITH CHECK ((SELECT public.audit_can_write()));

-- 3) GRAVAR/ATUALIZAR OS ALERTAS (o app chama ao abrir a Central) -----
-- Insere alertas novos como PENDENTE e atualiza os dados dos existentes,
-- mas NUNCA mexe no status: um alerta RESOLVIDO continua resolvido.
CREATE OR REPLACE FUNCTION public.audit_upsert_occurrences(rows jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  _n integer;
BEGIN
  IF NOT public.audit_can_write() THEN
    RAISE EXCEPTION 'Sem permissão para gravar ocorrências' USING ERRCODE = '42501';
  END IF;
  IF rows IS NULL OR jsonb_typeof(rows) <> 'array' THEN
    RAISE EXCEPTION 'Lista de ocorrências inválida' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.audit_occurrences
    (id, cte_key, cte_number, type, carrier, branch, issued_on, description, amount)
  SELECT r->>'id', r->>'cte_key', r->>'cte_number', r->>'type',
         coalesce(r->>'carrier', ''), coalesce(r->>'branch', ''),
         (r->>'issued_on')::date, coalesce(r->>'description', ''),
         (r->>'amount')::numeric
    FROM jsonb_array_elements(rows) r
  ON CONFLICT (id) DO UPDATE SET
    cte_number  = EXCLUDED.cte_number,
    carrier     = EXCLUDED.carrier,
    branch      = EXCLUDED.branch,
    issued_on   = EXCLUDED.issued_on,
    description = EXCLUDED.description,
    amount      = EXCLUDED.amount,
    updated_at  = now();            -- status fica como está

  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END $$;
REVOKE ALL ON FUNCTION public.audit_upsert_occurrences(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_upsert_occurrences(jsonb) TO authenticated;

-- 4) MUDAR O STATUS (seletor Pendente / Em análise / Resolvido) -------
CREATE OR REPLACE FUNCTION public.audit_set_occurrence_status(p_id text, p_status text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF NOT public.audit_can_write() THEN
    RAISE EXCEPTION 'Sem permissão para alterar o status' USING ERRCODE = '42501';
  END IF;
  IF p_status NOT IN ('PENDENTE', 'EM ANÁLISE', 'RESOLVIDO') THEN
    RAISE EXCEPTION 'Status inválido' USING ERRCODE = '22023';
  END IF;
  UPDATE public.audit_occurrences
     SET status = p_status,
         status_changed_by = auth.uid(),
         status_changed_at = now(),
         updated_at = now()
   WHERE id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ocorrência não encontrada' USING ERRCODE = 'P0002';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.audit_set_occurrence_status(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_set_occurrence_status(text, text) TO authenticated;

-- =====================================================================
-- Exemplo do que fica gravado (alerta de agrupamento do CT-e 813):
--   id          = '<chave do CT-e 813>:grouping'
--   type        = 'grouping'
--   carrier     = 'VELOSTER ...'   branch = '<filial>'   issued_on = 2026-12-02
--   description = '2 CT-es no mesmo dia ... diferença: R$ 140,92 pagos a mais ...'
--   amount      = <frete cobrado no CT-e 813>
--   status      = 'PENDENTE'  → depois 'EM ANÁLISE' → 'RESOLVIDO'
-- =====================================================================
