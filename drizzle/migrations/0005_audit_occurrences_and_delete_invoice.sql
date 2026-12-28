CREATE TABLE public.audit_occurrences (
  id                text PRIMARY KEY,
  cte_key           text NOT NULL CHECK (cte_key ~ '^\d{44}$'),
  cte_number        text NOT NULL,
  type              text NOT NULL CHECK (type IN (
                      'freight_difference', 'audit_pending', 'min_goods', 'duplicate_nf', 'grouping')),
  carrier           text NOT NULL DEFAULT '',
  branch            text NOT NULL DEFAULT '',
  issued_on         date,
  description       text NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
  amount            numeric(14,2),
  status            text NOT NULL DEFAULT 'PENDENTE'
                      CHECK (status IN ('PENDENTE', 'EM ANÁLISE', 'RESOLVIDO')),
  status_changed_by uuid,
  status_changed_at timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX audit_occurrences_cte_type_idx ON public.audit_occurrences (cte_key, type);
CREATE INDEX audit_occurrences_status_idx ON public.audit_occurrences (status);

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
    updated_at  = now();

  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END $$;
REVOKE ALL ON FUNCTION public.audit_upsert_occurrences(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_upsert_occurrences(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.audit_set_occurrence_status(p_id text, p_status text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF NOT public.audit_can_write() THEN
    RAISE EXCEPTION 'Sem permissão para alterar o status' USING ERRCODE = '42501';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('PENDENTE', 'EM ANÁLISE', 'RESOLVIDO') THEN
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

CREATE OR REPLACE FUNCTION public.audit_delete_invoice(_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.audit_can_write() THEN
    RAISE EXCEPTION 'Sem permissão para excluir faturas' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.invoices WHERE id = _id) THEN
    RAISE EXCEPTION 'Fatura não encontrada' USING ERRCODE = 'P0002';
  END IF;
  DELETE FROM public.invoice_items WHERE invoice_id = _id;
  DELETE FROM public.invoices WHERE id = _id;
END $$;
REVOKE ALL ON FUNCTION public.audit_delete_invoice(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_delete_invoice(uuid) TO authenticated;