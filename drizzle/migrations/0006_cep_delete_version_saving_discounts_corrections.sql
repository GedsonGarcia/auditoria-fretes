-- ===================== Item 1: CEP do destinatário =====================
ALTER TABLE public.imported_ctes ADD COLUMN IF NOT EXISTS recipient_cep text NULL;
ALTER TABLE public.imported_ctes
  ADD CONSTRAINT imported_ctes_recipient_cep_check
  CHECK (recipient_cep IS NULL OR recipient_cep ~ '^\d{8}$');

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
      recipient_name, recipient_cnpj, recipient_city, recipient_state, recipient_cep, payer_name, payer_cnpj,
      start_city, start_state, end_city, end_state, cargo_value, total_freight, receivable,
      quantities, components, invoice_keys, icms, imported_by)
    SELECT r->>'access_key', r->>'number', r->>'series', r->>'cte_type', (r->>'issued_at')::timestamptz,
      r->>'cfop', r->>'protocol_status',
      r->>'carrier_name', r->>'carrier_cnpj', r->>'sender_name', r->>'sender_cnpj', r->>'sender_email',
      r->>'sender_city', r->>'sender_state', r->>'recipient_name', r->>'recipient_cnpj',
      r->>'recipient_city', r->>'recipient_state', r->>'recipient_cep', r->>'payer_name', r->>'payer_cnpj',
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
      recipient_state = EXCLUDED.recipient_state, recipient_cep = EXCLUDED.recipient_cep,
      payer_name = EXCLUDED.payer_name,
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

-- ===================== Item 4: excluir versão antiga =====================
CREATE OR REPLACE FUNCTION public.audit_delete_version(_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _prev uuid;
BEGIN
  IF NOT public.audit_can_write() THEN
    RAISE EXCEPTION 'Sem permissão para excluir versões de tabela de frete' USING ERRCODE = '42501';
  END IF;
  SELECT previous_version_id INTO _prev FROM public.freight_table_versions WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Versão não encontrada' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.freight_table_versions SET previous_version_id = _prev WHERE previous_version_id = _id;
  DELETE FROM public.freight_table_versions WHERE id = _id;
END $$;
REVOKE ALL ON FUNCTION public.audit_delete_version(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_delete_version(uuid) TO authenticated;

-- ===================== Item 6: iniciativas de saving =====================
CREATE TABLE public.saving_initiatives (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('troca','bid','reajuste')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  branch_id uuid NULL REFERENCES public.branches(id),
  carrier_from_id uuid NOT NULL REFERENCES public.carriers(id),
  carrier_to_id uuid NOT NULL REFERENCES public.carriers(id),
  requested_pct numeric(7,3) NULL CHECK (requested_pct BETWEEN 0 AND 100),
  negotiated_pct numeric(7,3) NULL CHECK (negotiated_pct BETWEEN 0 AND 100),
  scope text NULL CHECK (scope IN ('linear','nao_linear')),
  fees text[] NULL,
  start_on date NOT NULL,
  projected_12m numeric(14,2) NOT NULL,
  base_ctes integer NOT NULL DEFAULT 0,
  base_cost numeric(14,2) NOT NULL DEFAULT 0,
  notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 1000),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT saving_initiatives_branch_required CHECK (kind = 'reajuste' OR branch_id IS NOT NULL),
  CONSTRAINT saving_initiatives_reajuste_same_carrier CHECK (kind <> 'reajuste' OR carrier_to_id = carrier_from_id),
  CONSTRAINT saving_initiatives_reajuste_fields CHECK (
    kind <> 'reajuste' OR (requested_pct IS NOT NULL AND negotiated_pct IS NOT NULL AND scope IS NOT NULL)),
  CONSTRAINT saving_initiatives_fees_required CHECK (
    scope IS DISTINCT FROM 'nao_linear' OR coalesce(array_length(fees, 1), 0) > 0)
);
CREATE INDEX saving_initiatives_start_on_idx ON public.saving_initiatives (start_on);
CREATE INDEX saving_initiatives_carrier_to_idx ON public.saving_initiatives (carrier_to_id);
CREATE INDEX saving_initiatives_carrier_from_idx ON public.saving_initiatives (carrier_from_id);
CREATE INDEX saving_initiatives_branch_idx ON public.saving_initiatives (branch_id);

REVOKE ALL ON public.saving_initiatives FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.saving_initiatives TO authenticated;
GRANT ALL ON public.saving_initiatives TO service_role;
ALTER TABLE public.saving_initiatives ENABLE ROW LEVEL SECURITY;
CREATE POLICY saving_initiatives_read ON public.saving_initiatives
  FOR SELECT TO authenticated USING ((SELECT public.audit_can_read()));
CREATE POLICY saving_initiatives_insert ON public.saving_initiatives
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.audit_can_write()) AND created_by = (SELECT auth.uid()));

CREATE OR REPLACE FUNCTION public.audit_save_saving_initiative(item jsonb)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  _kind text := item->>'kind';
  _name text := trim(coalesce(item->>'name', ''));
  _branch uuid := (item->>'branch_id')::uuid;
  _from uuid := (item->>'carrier_from_id')::uuid;
  _to uuid := (item->>'carrier_to_id')::uuid;
  _req numeric := (item->>'requested_pct')::numeric;
  _neg numeric := (item->>'negotiated_pct')::numeric;
  _scope text := item->>'scope';
  _fees text[];
  _start date := (item->>'start_on')::date;
  _proj numeric := (item->>'projected_12m')::numeric;
  _ctes integer := coalesce((item->>'base_ctes')::integer, 0);
  _cost numeric := coalesce((item->>'base_cost')::numeric, 0);
  _notes text := coalesce(trim(item->>'notes'), '');
  _id uuid;
BEGIN
  IF NOT public.audit_can_write() THEN
    RAISE EXCEPTION 'Sem permissão para registrar iniciativas de saving' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(item->'fees') = 'array' THEN
    _fees := ARRAY(SELECT jsonb_array_elements_text(item->'fees'));
  ELSIF item->'fees' IS NOT NULL AND jsonb_typeof(item->'fees') <> 'null' THEN
    RAISE EXCEPTION 'Dados da iniciativa inválidos' USING ERRCODE = '22023';
  END IF;
  IF _kind IS NULL OR _kind NOT IN ('troca','bid','reajuste')
     OR char_length(_name) NOT BETWEEN 1 AND 160
     OR _from IS NULL OR _to IS NULL OR _start IS NULL OR _proj IS NULL
     OR (_kind <> 'reajuste' AND _branch IS NULL)
     OR (_kind = 'reajuste' AND (_to <> _from OR _req IS NULL OR _neg IS NULL OR _scope IS NULL))
     OR _req < 0 OR _req > 100 OR _neg < 0 OR _neg > 100
     OR (_scope IS NOT NULL AND _scope NOT IN ('linear','nao_linear'))
     OR (_scope = 'nao_linear' AND coalesce(array_length(_fees, 1), 0) = 0)
     OR char_length(_notes) > 1000 THEN
    RAISE EXCEPTION 'Dados da iniciativa inválidos' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.saving_initiatives
    (kind, name, branch_id, carrier_from_id, carrier_to_id, requested_pct, negotiated_pct, scope, fees,
     start_on, projected_12m, base_ctes, base_cost, notes)
  VALUES (_kind, _name, _branch, _from, _to, _req, _neg, _scope, _fees, _start, _proj, _ctes, _cost, _notes)
  RETURNING id INTO _id;
  RETURN _id;
END $$;
REVOKE ALL ON FUNCTION public.audit_save_saving_initiative(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_save_saving_initiative(jsonb) TO authenticated;

-- ===================== Item 11: desconto/correção por fatura =====================
CREATE TABLE public.invoice_discounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NULL REFERENCES public.invoices(id) ON DELETE SET NULL,
  invoice_number text NOT NULL,
  carrier_id uuid NOT NULL REFERENCES public.carriers(id),
  branch_id uuid NULL REFERENCES public.branches(id),
  action text NOT NULL CHECK (action IN ('registrar','estornar')),
  reverses_id uuid NULL REFERENCES public.invoice_discounts(id),
  amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  obtained_on date NULL,
  kind text NULL CHECK (kind IN ('desconto_fatura','nota_debito','cte_substituto','cte_anulacao','outro')),
  document_ref text NOT NULL DEFAULT '' CHECK (char_length(document_ref) <= 120),
  ctes jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(ctes) = 'array'),
  notes text NOT NULL CHECK (char_length(trim(notes)) BETWEEN 10 AND 1000),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_by_email text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invoice_discounts_action_fields CHECK (
    (action = 'registrar' AND reverses_id IS NULL AND amount > 0 AND obtained_on IS NOT NULL)
    OR (action = 'estornar' AND reverses_id IS NOT NULL))
);
CREATE INDEX invoice_discounts_invoice_idx ON public.invoice_discounts (invoice_id, created_at);
CREATE INDEX invoice_discounts_obtained_on_idx ON public.invoice_discounts (obtained_on);
CREATE INDEX invoice_discounts_carrier_idx ON public.invoice_discounts (carrier_id);
CREATE INDEX invoice_discounts_branch_idx ON public.invoice_discounts (branch_id);
CREATE UNIQUE INDEX invoice_discounts_reverses_unique ON public.invoice_discounts (reverses_id)
  WHERE reverses_id IS NOT NULL;

REVOKE ALL ON public.invoice_discounts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.invoice_discounts TO authenticated;
GRANT ALL ON public.invoice_discounts TO service_role;
ALTER TABLE public.invoice_discounts ENABLE ROW LEVEL SECURITY;
CREATE POLICY invoice_discounts_read ON public.invoice_discounts
  FOR SELECT TO authenticated USING ((SELECT public.audit_can_read()));

CREATE OR REPLACE FUNCTION public.audit_save_invoice_discount(item jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _email text;
  _action text := item->>'action';
  _notes text := trim(coalesce(item->>'notes', ''));
  _doc text := coalesce(trim(item->>'document_ref'), '');
  _invoice uuid;
  _number text;
  _carrier uuid;
  _branch uuid;
  _amount numeric;
  _on date;
  _kind text;
  _ctes jsonb := coalesce(item->'ctes', '[]'::jsonb);
  _sum numeric;
  _reverses uuid;
  _orig public.invoice_discounts%ROWTYPE;
  _id uuid;
BEGIN
  IF NOT public.audit_can_write() THEN
    RAISE EXCEPTION 'Sem permissão para registrar descontos de fatura' USING ERRCODE = '42501';
  END IF;
  SELECT email INTO _email FROM auth.users WHERE id = _uid;
  IF _email IS NULL THEN
    RAISE EXCEPTION 'Usuário não identificado' USING ERRCODE = '42501';
  END IF;
  IF _action IS NULL OR _action NOT IN ('registrar','estornar')
     OR char_length(_notes) NOT BETWEEN 10 AND 1000
     OR char_length(_doc) > 120 THEN
    RAISE EXCEPTION 'Dados do desconto inválidos' USING ERRCODE = '22023';
  END IF;

  IF _action = 'registrar' THEN
    _invoice := (item->>'invoice_id')::uuid;
    IF _invoice IS NULL THEN
      RAISE EXCEPTION 'Informe a fatura' USING ERRCODE = '22023';
    END IF;
    SELECT number, carrier_id INTO _number, _carrier FROM public.invoices WHERE id = _invoice FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Fatura não encontrada' USING ERRCODE = 'P0002';
    END IF;
    _amount := round((item->>'amount')::numeric, 2);
    _on := (item->>'obtained_on')::date;
    _kind := item->>'kind';
    IF _amount IS NULL OR _amount <= 0
       OR _on IS NULL OR _on > (now() AT TIME ZONE 'America/Sao_Paulo')::date
       OR (_kind IS NOT NULL AND _kind NOT IN ('desconto_fatura','nota_debito','cte_substituto','cte_anulacao','outro'))
       OR jsonb_typeof(_ctes) <> 'array' OR jsonb_array_length(_ctes) = 0 THEN
      RAISE EXCEPTION 'Dados do desconto inválidos' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(_ctes) c
       WHERE jsonb_typeof(c) <> 'object'
          OR (c->>'cte_key') IS NULL OR (c->>'cte_key') !~ '^\d{44}$'
          OR jsonb_typeof(c->'amount') IS DISTINCT FROM 'number'
          OR (c->>'amount')::numeric < 0) THEN
      RAISE EXCEPTION 'Lista de CT-es do desconto inválida' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(_ctes) c
       WHERE NOT EXISTS (SELECT 1 FROM public.invoice_items i
                          WHERE i.invoice_id = _invoice AND i.cte_key = c->>'cte_key')) THEN
      RAISE EXCEPTION 'Há CT-e que não pertence à fatura' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(sum((c->>'amount')::numeric), 0) INTO _sum FROM jsonb_array_elements(_ctes) c;
    IF abs(_sum - _amount) > 0.01 THEN
      RAISE EXCEPTION 'A soma dos CT-es não confere com o valor do desconto' USING ERRCODE = '22023';
    END IF;
    SELECT i.branch_id INTO _branch FROM public.invoice_items i
     WHERE i.invoice_id = _invoice AND i.branch_id IS NOT NULL
     ORDER BY i.cte_number, i.id LIMIT 1;

    INSERT INTO public.invoice_discounts
      (invoice_id, invoice_number, carrier_id, branch_id, action, amount, obtained_on, kind,
       document_ref, ctes, notes, created_by, created_by_email)
    VALUES (_invoice, _number, _carrier, _branch, 'registrar', _amount, _on, _kind,
            _doc, _ctes, _notes, _uid, _email)
    RETURNING id INTO _id;

    UPDATE public.audit_occurrences o
       SET status = 'RESOLVIDO', status_changed_by = _uid, status_changed_at = now(), updated_at = now()
     WHERE o.cte_key IN (SELECT c->>'cte_key' FROM jsonb_array_elements(_ctes) c)
       AND o.type IN ('freight_difference','duplicate_nf','grouping')
       AND o.status <> 'RESOLVIDO';
  ELSE
    _reverses := (item->>'reverses_id')::uuid;
    IF _reverses IS NULL THEN
      RAISE EXCEPTION 'Informe o registro a estornar' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO _orig FROM public.invoice_discounts
     WHERE id = _reverses AND action = 'registrar' FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Registro de desconto não encontrado' USING ERRCODE = 'P0002';
    END IF;
    IF EXISTS (SELECT 1 FROM public.invoice_discounts WHERE reverses_id = _reverses) THEN
      RAISE EXCEPTION 'Este desconto já foi estornado' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.invoice_discounts
      (invoice_id, invoice_number, carrier_id, branch_id, action, reverses_id, amount,
       document_ref, notes, created_by, created_by_email)
    VALUES (_orig.invoice_id, _orig.invoice_number, _orig.carrier_id, _orig.branch_id, 'estornar',
            _reverses, 0, _doc, _notes, _uid, _email)
    RETURNING id INTO _id;
  END IF;
  RETURN _id;
END $$;
REVOKE ALL ON FUNCTION public.audit_save_invoice_discount(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_save_invoice_discount(jsonb) TO authenticated;

-- ===================== Item 12: correção de dados do CT-e =====================
CREATE TABLE public.cte_data_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cte_key text NOT NULL CHECK (cte_key ~ '^\d{44}$'),
  action text NOT NULL CHECK (action IN ('corrigir','desfazer')),
  fields jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(fields) = 'object'),
  original jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(original) = 'object'),
  reason text NOT NULL CHECK (char_length(trim(reason)) BETWEEN 10 AND 1000),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_by_email text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cte_data_corrections_fields_required CHECK (action <> 'corrigir' OR fields <> '{}'::jsonb)
);
CREATE INDEX cte_data_corrections_key_idx ON public.cte_data_corrections (cte_key, created_at);

REVOKE ALL ON public.cte_data_corrections FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.cte_data_corrections TO authenticated;
GRANT ALL ON public.cte_data_corrections TO service_role;
ALTER TABLE public.cte_data_corrections ENABLE ROW LEVEL SECURITY;
CREATE POLICY cte_data_corrections_read ON public.cte_data_corrections
  FOR SELECT TO authenticated USING ((SELECT public.audit_can_read()));

CREATE OR REPLACE FUNCTION public.audit_save_cte_correction(item jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _email text;
  _key text := item->>'cte_key';
  _action text := item->>'action';
  _fields jsonb := coalesce(item->'fields', '{}'::jsonb);
  _original jsonb := coalesce(item->'original', '{}'::jsonb);
  _reason text := trim(coalesce(item->>'reason', ''));
  _last text;
  _id uuid;
BEGIN
  IF NOT public.audit_can_write() THEN
    RAISE EXCEPTION 'Sem permissão para corrigir dados do CT-e' USING ERRCODE = '42501';
  END IF;
  SELECT email INTO _email FROM auth.users WHERE id = _uid;
  IF _email IS NULL THEN
    RAISE EXCEPTION 'Usuário não identificado' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(_fields) = 'null' THEN _fields := '{}'::jsonb; END IF;
  IF jsonb_typeof(_original) = 'null' THEN _original := '{}'::jsonb; END IF;
  IF _key IS NULL OR _key !~ '^\d{44}$'
     OR _action IS NULL OR _action NOT IN ('corrigir','desfazer')
     OR jsonb_typeof(_fields) <> 'object' OR jsonb_typeof(_original) <> 'object'
     OR char_length(_reason) NOT BETWEEN 10 AND 1000 THEN
    RAISE EXCEPTION 'Dados da correção inválidos' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.imported_ctes WHERE access_key = _key) THEN
    RAISE EXCEPTION 'CT-e não encontrado' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(_key));

  IF _action = 'corrigir' THEN
    IF _fields = '{}'::jsonb THEN
      RAISE EXCEPTION 'Informe ao menos um dado corrigido' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_each(_fields) f(k, v)
       WHERE CASE
         WHEN f.k = 'real_weight_kg' THEN
           NOT (jsonb_typeof(f.v) = 'number' AND (f.v #>> '{}')::numeric > 0)
         WHEN f.k IN ('cubic_meters','cubed_weight_kg','merchandise_value') THEN
           NOT (jsonb_typeof(f.v) = 'number' AND (f.v #>> '{}')::numeric >= 0)
         WHEN f.k = 'recipient_cep' THEN
           NOT (jsonb_typeof(f.v) = 'string' AND (f.v #>> '{}') ~ '^\d{8}$')
         WHEN f.k = 'destination_city' THEN
           NOT (jsonb_typeof(f.v) = 'string' AND char_length(f.v #>> '{}') BETWEEN 1 AND 120)
         WHEN f.k = 'destination_state' THEN
           NOT (jsonb_typeof(f.v) = 'string' AND (f.v #>> '{}') ~ '^[A-Z]{2}$')
         WHEN f.k IN ('tde','tda','trt') THEN
           NOT (jsonb_typeof(f.v) = 'string' AND (f.v #>> '{}') IN ('aplica','nao_aplica'))
         ELSE true
       END) THEN
      RAISE EXCEPTION 'Dados corrigidos inválidos' USING ERRCODE = '22023';
    END IF;
  ELSE
    SELECT action INTO _last FROM public.cte_data_corrections
     WHERE cte_key = _key ORDER BY created_at DESC, id DESC LIMIT 1;
    IF _last IS DISTINCT FROM 'corrigir' THEN
      RAISE EXCEPTION 'Não há correção para desfazer neste CT-e' USING ERRCODE = '22023';
    END IF;
    _fields := '{}'::jsonb;
    _original := '{}'::jsonb;
  END IF;

  INSERT INTO public.cte_data_corrections (cte_key, action, fields, original, reason, created_by, created_by_email)
  VALUES (_key, _action, _fields, _original, _reason, _uid, _email)
  RETURNING id INTO _id;
  RETURN _id;
END $$;
REVOKE ALL ON FUNCTION public.audit_save_cte_correction(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_save_cte_correction(jsonb) TO authenticated;