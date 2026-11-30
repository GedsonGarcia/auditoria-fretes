CREATE TABLE IF NOT EXISTS public.imported_ctes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  access_key text NOT NULL UNIQUE CHECK (access_key ~ '^[0-9]{44}$'),
  number text NOT NULL,
  series text,
  cte_type text,
  issued_at timestamptz NOT NULL,
  cfop text,
  protocol_status text,
  carrier_name text,
  carrier_cnpj text,
  sender_name text,
  sender_cnpj text,
  sender_email text,
  sender_city text,
  sender_state text,
  recipient_name text,
  recipient_cnpj text,
  recipient_city text,
  recipient_state text,
  payer_name text,
  payer_cnpj text,
  start_city text,
  start_state text,
  end_city text,
  end_state text,
  cargo_value numeric,
  total_freight numeric,
  receivable numeric,
  quantities jsonb NOT NULL DEFAULT '[]'::jsonb,
  components jsonb NOT NULL DEFAULT '[]'::jsonb,
  invoice_keys text[] NOT NULL DEFAULT '{}',
  icms jsonb,
  imported_by uuid,
  imported_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.imported_ctes TO authenticated;
GRANT ALL ON public.imported_ctes TO service_role;
CREATE INDEX IF NOT EXISTS imported_ctes_issued_at_idx ON public.imported_ctes (issued_at DESC);
CREATE INDEX IF NOT EXISTS imported_ctes_carrier_idx ON public.imported_ctes (carrier_cnpj);
CREATE INDEX IF NOT EXISTS imported_ctes_payer_idx ON public.imported_ctes (payer_cnpj);

ALTER TABLE public.imported_ctes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS imported_ctes_read ON public.imported_ctes;
CREATE POLICY imported_ctes_read ON public.imported_ctes FOR SELECT TO authenticated USING (public.audit_can_read());
-- Sem políticas de INSERT/UPDATE/DELETE: gravação só pela função abaixo.

-- Importa um lote de CT-es (máx. 500), atualiza os já existentes pela chave e apaga os
-- emitidos há mais de 6 meses. CT-es mais antigos que 6 meses no lote são ignorados.
CREATE OR REPLACE FUNCTION public.audit_import_ctes(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _cutoff timestamptz := now() - interval '6 months';
  _rows jsonb := payload->'ctes';
  _inserted int := 0;
  _updated int := 0;
  _old int := 0;
  _purged int := 0;
BEGIN
  IF NOT public.audit_can_write() THEN
    RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
  END IF;
  IF _rows IS NULL OR jsonb_typeof(_rows) <> 'array' OR jsonb_array_length(_rows) = 0
     OR jsonb_array_length(_rows) > 500 THEN
    RAISE EXCEPTION 'lote inválido' USING ERRCODE = '22023';
  END IF;

  SELECT count(*) INTO _old FROM jsonb_array_elements(_rows) r
   WHERE (r->>'issued_at')::timestamptz < _cutoff;

  WITH src AS (
    SELECT r FROM jsonb_array_elements(_rows) r
     WHERE (r->>'issued_at')::timestamptz >= _cutoff
  ), up AS (
    INSERT INTO public.imported_ctes AS t (
      access_key, number, series, cte_type, issued_at, cfop, protocol_status,
      carrier_name, carrier_cnpj, sender_name, sender_cnpj, sender_email, sender_city, sender_state,
      recipient_name, recipient_cnpj, recipient_city, recipient_state, payer_name, payer_cnpj,
      start_city, start_state, end_city, end_state, cargo_value, total_freight, receivable,
      quantities, components, invoice_keys, icms, imported_by)
    SELECT r->>'access_key', r->>'number', r->>'series', r->>'cte_type', (r->>'issued_at')::timestamptz,
      r->>'cfop', r->>'protocol_status',
      r->>'carrier_name', r->>'carrier_cnpj', r->>'sender_name', r->>'sender_cnpj', r->>'sender_email',
      r->>'sender_city', r->>'sender_state', r->>'recipient_name', r->>'recipient_cnpj',
      r->>'recipient_city', r->>'recipient_state', r->>'payer_name', r->>'payer_cnpj',
      r->>'start_city', r->>'start_state', r->>'end_city', r->>'end_state',
      (r->>'cargo_value')::numeric, (r->>'total_freight')::numeric, (r->>'receivable')::numeric,
      coalesce(r->'quantities', '[]'::jsonb), coalesce(r->'components', '[]'::jsonb),
      coalesce(ARRAY(SELECT jsonb_array_elements_text(r->'invoice_keys')), '{}'),
      CASE WHEN jsonb_typeof(r->'icms') = 'object' THEN r->'icms' END,
      auth.uid()
    FROM src
    ON CONFLICT (access_key) DO UPDATE SET
      number = EXCLUDED.number, series = EXCLUDED.series, cte_type = EXCLUDED.cte_type,
      issued_at = EXCLUDED.issued_at, cfop = EXCLUDED.cfop, protocol_status = EXCLUDED.protocol_status,
      carrier_name = EXCLUDED.carrier_name, carrier_cnpj = EXCLUDED.carrier_cnpj,
      sender_name = EXCLUDED.sender_name, sender_cnpj = EXCLUDED.sender_cnpj,
      sender_email = EXCLUDED.sender_email, sender_city = EXCLUDED.sender_city,
      sender_state = EXCLUDED.sender_state, recipient_name = EXCLUDED.recipient_name,
      recipient_cnpj = EXCLUDED.recipient_cnpj, recipient_city = EXCLUDED.recipient_city,
      recipient_state = EXCLUDED.recipient_state, payer_name = EXCLUDED.payer_name,
      payer_cnpj = EXCLUDED.payer_cnpj, start_city = EXCLUDED.start_city,
      start_state = EXCLUDED.start_state, end_city = EXCLUDED.end_city, end_state = EXCLUDED.end_state,
      cargo_value = EXCLUDED.cargo_value, total_freight = EXCLUDED.total_freight,
      receivable = EXCLUDED.receivable, quantities = EXCLUDED.quantities,
      components = EXCLUDED.components, invoice_keys = EXCLUDED.invoice_keys, icms = EXCLUDED.icms,
      imported_by = EXCLUDED.imported_by, updated_at = now()
    RETURNING (xmax = 0) AS inserted
  )
  SELECT count(*) FILTER (WHERE inserted), count(*) FILTER (WHERE NOT inserted)
    INTO _inserted, _updated FROM up;

  DELETE FROM public.imported_ctes WHERE issued_at < _cutoff;
  GET DIAGNOSTICS _purged = ROW_COUNT;

  RETURN jsonb_build_object('inserted', _inserted, 'updated', _updated, 'skipped_old', _old, 'purged', _purged);
END;
$$;

REVOKE ALL ON FUNCTION public.audit_import_ctes(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_import_ctes(jsonb) TO authenticated;