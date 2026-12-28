-- ===== Item 5: BID de frete =====
CREATE TABLE public.bids (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  period_from date NOT NULL,
  period_to date NOT NULL,
  leg text NOT NULL CHECK (leg IN ('todos','saida','entrada')),
  weights jsonb NOT NULL,
  status text NOT NULL DEFAULT 'ABERTO' CHECK (status IN ('ABERTO','APROVADO','CANCELADO')),
  decision jsonb,
  approved_by uuid,
  approved_at timestamptz,
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bids_period_check CHECK (period_from <= period_to)
);
CREATE INDEX bids_branch_id_idx ON public.bids (branch_id);
GRANT SELECT, INSERT, UPDATE ON public.bids TO authenticated;
GRANT ALL ON public.bids TO service_role;
ALTER TABLE public.bids ENABLE ROW LEVEL SECURITY;
CREATE POLICY bids_read ON public.bids FOR SELECT TO authenticated USING ((SELECT public.audit_can_read()));
CREATE POLICY bids_insert ON public.bids FOR INSERT TO authenticated WITH CHECK ((SELECT public.audit_can_write()));
CREATE POLICY bids_update ON public.bids FOR UPDATE TO authenticated
  USING ((SELECT public.audit_can_write())) WITH CHECK ((SELECT public.audit_can_write()));

CREATE OR REPLACE FUNCTION public.audit_bids_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.status = 'APROVADO' AND NEW.status = 'ABERTO' THEN
    RAISE EXCEPTION 'BID aprovado não pode voltar para ABERTO' USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.audit_bids_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER bids_guard BEFORE UPDATE ON public.bids
  FOR EACH ROW EXECUTE FUNCTION public.audit_bids_guard();

CREATE TABLE public.bid_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bid_id uuid NOT NULL REFERENCES public.bids(id) ON DELETE CASCADE,
  slot smallint NOT NULL CHECK (slot BETWEEN 1 AND 6),
  kind text NOT NULL CHECK (kind IN ('cadastrada','proposta')),
  carrier_id uuid REFERENCES public.carriers(id),
  version_id uuid REFERENCES public.freight_table_versions(id),
  name text NOT NULL,
  cnpj text CHECK (cnpj ~ '^\d{14}$'),
  offer jsonb NOT NULL,
  sla numeric CHECK (sla BETWEEN 0 AND 100),
  UNIQUE (bid_id, slot)
);
CREATE INDEX bid_participants_carrier_id_idx ON public.bid_participants (carrier_id);
CREATE INDEX bid_participants_version_id_idx ON public.bid_participants (version_id);
GRANT SELECT, INSERT, UPDATE ON public.bid_participants TO authenticated;
GRANT ALL ON public.bid_participants TO service_role;
ALTER TABLE public.bid_participants ENABLE ROW LEVEL SECURITY;
CREATE POLICY bid_participants_read ON public.bid_participants FOR SELECT TO authenticated USING ((SELECT public.audit_can_read()));
CREATE POLICY bid_participants_insert ON public.bid_participants FOR INSERT TO authenticated WITH CHECK ((SELECT public.audit_can_write()));
CREATE POLICY bid_participants_update ON public.bid_participants FOR UPDATE TO authenticated
  USING ((SELECT public.audit_can_write())) WITH CHECK ((SELECT public.audit_can_write()));

CREATE TABLE public.bid_rounds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bid_id uuid NOT NULL REFERENCES public.bids(id) ON DELETE CASCADE,
  round smallint NOT NULL,
  snapshot jsonb NOT NULL,
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bid_id, round)
);
GRANT SELECT, INSERT ON public.bid_rounds TO authenticated;
GRANT ALL ON public.bid_rounds TO service_role;
ALTER TABLE public.bid_rounds ENABLE ROW LEVEL SECURITY;
CREATE POLICY bid_rounds_read ON public.bid_rounds FOR SELECT TO authenticated USING ((SELECT public.audit_can_read()));
CREATE POLICY bid_rounds_insert ON public.bid_rounds FOR INSERT TO authenticated WITH CHECK ((SELECT public.audit_can_write()));

CREATE OR REPLACE FUNCTION public.audit_approve_bid(_id uuid, _decision jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  _status text;
BEGIN
  IF NOT public.audit_can_write() THEN
    RAISE EXCEPTION 'Sem permissão para aprovar o BID' USING ERRCODE = '42501';
  END IF;
  IF _decision IS NULL OR jsonb_typeof(_decision) <> 'object' THEN
    RAISE EXCEPTION 'Decisão do BID inválida' USING ERRCODE = '22023';
  END IF;
  SELECT status INTO _status FROM public.bids WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'BID não encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF _status <> 'ABERTO' THEN
    RAISE EXCEPTION 'Somente BID em ABERTO pode ser aprovado' USING ERRCODE = '22023';
  END IF;
  UPDATE public.bids
     SET decision = _decision, status = 'APROVADO', approved_by = auth.uid(), approved_at = now()
   WHERE id = _id;
END $$;
REVOKE ALL ON FUNCTION public.audit_approve_bid(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_approve_bid(uuid, jsonb) TO authenticated;

-- ===== Item 7: PPV =====
CREATE TABLE public.ppv_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  dest_uf text NOT NULL CHECK (dest_uf = '*' OR dest_uf ~ '^[A-Z]{2}$'),
  max_pct numeric(7,3) NOT NULL CHECK (max_pct > 0 AND max_pct <= 100),
  valid_from date NOT NULL,
  notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 500),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ppv_rules_branch_uf_valid_idx ON public.ppv_rules (branch_id, dest_uf, valid_from DESC);
GRANT SELECT, INSERT ON public.ppv_rules TO authenticated;
GRANT ALL ON public.ppv_rules TO service_role;
ALTER TABLE public.ppv_rules ENABLE ROW LEVEL SECURITY;
CREATE POLICY ppv_rules_read ON public.ppv_rules FOR SELECT TO authenticated USING ((SELECT public.audit_can_read()));
CREATE POLICY ppv_rules_insert ON public.ppv_rules FOR INSERT TO authenticated WITH CHECK ((SELECT public.audit_can_write()));

CREATE OR REPLACE FUNCTION public.audit_save_ppv_rule(item jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  _uf text := item->>'dest_uf';
  _pct numeric := (item->>'max_pct')::numeric;
  _notes text := coalesce(trim(item->>'notes'), '');
  _id uuid;
BEGIN
  IF NOT public.audit_can_write() THEN
    RAISE EXCEPTION 'Sem permissão para cadastrar PPV' USING ERRCODE = '42501';
  END IF;
  IF item->>'branch_id' IS NULL OR item->>'valid_from' IS NULL
     OR _uf IS NULL OR NOT (_uf = '*' OR _uf ~ '^[A-Z]{2}$')
     OR _pct IS NULL OR _pct <= 0 OR _pct > 100
     OR char_length(_notes) > 500 THEN
    RAISE EXCEPTION 'Dados do PPV inválidos' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.ppv_rules (branch_id, dest_uf, max_pct, valid_from, notes)
  VALUES ((item->>'branch_id')::uuid, _uf, _pct, (item->>'valid_from')::date, _notes)
  RETURNING id INTO _id;
  RETURN _id;
END $$;
REVOKE ALL ON FUNCTION public.audit_save_ppv_rule(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_save_ppv_rule(jsonb) TO authenticated;

-- ===== Item 8: ajuste manual da auditoria =====
CREATE TABLE public.audit_adjustment_limits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  max_brl numeric(12,2) CHECK (max_brl >= 0),
  max_pct numeric(7,3) CHECK (max_pct BETWEEN 0 AND 100),
  valid_from date NOT NULL,
  notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 500),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT audit_adjustment_limits_some_limit CHECK (max_brl IS NOT NULL OR max_pct IS NOT NULL)
);
CREATE INDEX audit_adjustment_limits_valid_from_idx ON public.audit_adjustment_limits (valid_from DESC);
GRANT SELECT, INSERT ON public.audit_adjustment_limits TO authenticated;
GRANT ALL ON public.audit_adjustment_limits TO service_role;
ALTER TABLE public.audit_adjustment_limits ENABLE ROW LEVEL SECURITY;
CREATE POLICY adjustment_limits_read ON public.audit_adjustment_limits FOR SELECT TO authenticated USING ((SELECT public.audit_can_read()));
CREATE POLICY adjustment_limits_insert ON public.audit_adjustment_limits FOR INSERT TO authenticated WITH CHECK ((SELECT public.audit_can_write()));

CREATE TABLE public.cte_manual_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cte_key text NOT NULL CHECK (cte_key ~ '^\d{44}$'),
  action text NOT NULL CHECK (action IN ('ajuste','desfazer')),
  components jsonb NOT NULL DEFAULT '[]'::jsonb,
  audited_before numeric(14,2) NOT NULL,
  audited_after numeric(14,2) NOT NULL,
  charged numeric(14,2) NOT NULL,
  reason text NOT NULL CHECK (char_length(trim(reason)) BETWEEN 10 AND 1000),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_by_email text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cte_manual_adjustments_key_created_idx ON public.cte_manual_adjustments (cte_key, created_at);
GRANT SELECT ON public.cte_manual_adjustments TO authenticated;
GRANT ALL ON public.cte_manual_adjustments TO service_role;
ALTER TABLE public.cte_manual_adjustments ENABLE ROW LEVEL SECURITY;
CREATE POLICY cte_adjustments_read ON public.cte_manual_adjustments FOR SELECT TO authenticated USING ((SELECT public.audit_can_read()));

CREATE OR REPLACE FUNCTION public.audit_save_adjustment_limit(item jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  _brl numeric := (item->>'max_brl')::numeric;
  _pct numeric := (item->>'max_pct')::numeric;
  _notes text := coalesce(trim(item->>'notes'), '');
  _id uuid;
BEGIN
  IF NOT public.audit_can_write() THEN
    RAISE EXCEPTION 'Sem permissão para alterar o limite de ajuste' USING ERRCODE = '42501';
  END IF;
  IF item->>'valid_from' IS NULL
     OR (_brl IS NULL AND _pct IS NULL)
     OR _brl < 0 OR _pct < 0 OR _pct > 100
     OR char_length(_notes) > 500 THEN
    RAISE EXCEPTION 'Dados do limite inválidos' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.audit_adjustment_limits (max_brl, max_pct, valid_from, notes)
  VALUES (_brl, _pct, (item->>'valid_from')::date, _notes)
  RETURNING id INTO _id;
  RETURN _id;
END $$;
REVOKE ALL ON FUNCTION public.audit_save_adjustment_limit(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_save_adjustment_limit(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.audit_save_cte_adjustment(item jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _uid uuid := auth.uid();
  _email text;
  _key text := item->>'cte_key';
  _action text := item->>'action';
  _comps jsonb := coalesce(item->'components', '[]'::jsonb);
  _before numeric := (item->>'audited_before')::numeric;
  _after numeric := (item->>'audited_after')::numeric;
  _charged numeric := (item->>'charged')::numeric;
  _reason text := trim(coalesce(item->>'reason', ''));
  _reduction numeric;
  _diff numeric;
  _max_brl numeric;
  _max_pct numeric;
  _last text;
  _id uuid;
BEGIN
  IF NOT public.audit_can_write() THEN
    RAISE EXCEPTION 'Sem permissão para ajustar a auditoria' USING ERRCODE = '42501';
  END IF;
  SELECT email INTO _email FROM auth.users WHERE id = _uid;
  IF _email IS NULL THEN
    RAISE EXCEPTION 'Usuário não identificado' USING ERRCODE = '42501';
  END IF;
  IF _key IS NULL OR _key !~ '^\d{44}$'
     OR _action IS NULL OR _action NOT IN ('ajuste','desfazer')
     OR jsonb_typeof(_comps) <> 'array'
     OR _before IS NULL OR _after IS NULL OR _charged IS NULL
     OR char_length(_reason) NOT BETWEEN 10 AND 1000 THEN
    RAISE EXCEPTION 'Dados do ajuste inválidos' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(_key));

  IF _action = 'ajuste' THEN
    IF jsonb_array_length(_comps) = 0 THEN
      RAISE EXCEPTION 'Altere ao menos um componente' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(_comps) c
       WHERE jsonb_typeof(c) <> 'object'
          OR (c->>'calculated') IS NULL OR (c->>'adjusted') IS NULL
          OR (c->>'adjusted')::numeric < 0
          OR (c->>'adjusted')::numeric > (c->>'calculated')::numeric) THEN
      RAISE EXCEPTION 'Componentes do ajuste inválidos' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(sum((c->>'calculated')::numeric - (c->>'adjusted')::numeric), 0)
      INTO _reduction FROM jsonb_array_elements(_comps) c;
    IF abs(_after - (_before - _reduction)) > 0.01 THEN
      RAISE EXCEPTION 'O total ajustado não confere com os componentes' USING ERRCODE = '22023';
    END IF;
    IF _after < _charged - 0.01 THEN
      RAISE EXCEPTION 'O total ajustado não pode ficar abaixo do frete cobrado' USING ERRCODE = '22023';
    END IF;
    _diff := _before - _charged;
    IF _diff <= 0 THEN
      RAISE EXCEPTION 'O ajuste só vale quando a tabela calcula mais que o cobrado' USING ERRCODE = '22023';
    END IF;
    SELECT max_brl, max_pct INTO _max_brl, _max_pct
      FROM public.audit_adjustment_limits
     WHERE valid_from <= (now() AT TIME ZONE 'America/Sao_Paulo')::date
     ORDER BY valid_from DESC, created_at DESC
     LIMIT 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Não há limite de ajuste vigente' USING ERRCODE = '22023';
    END IF;
    IF (_max_brl IS NOT NULL AND _diff > _max_brl)
       OR (_max_pct IS NOT NULL AND _diff > _before * _max_pct / 100) THEN
      RAISE EXCEPTION 'Diferença acima do limite de ajuste vigente' USING ERRCODE = '22023';
    END IF;
  ELSE
    SELECT action INTO _last FROM public.cte_manual_adjustments
     WHERE cte_key = _key ORDER BY created_at DESC, id DESC LIMIT 1;
    IF _last IS DISTINCT FROM 'ajuste' THEN
      RAISE EXCEPTION 'Não há ajuste para desfazer neste CT-e' USING ERRCODE = '22023';
    END IF;
  END IF;

  INSERT INTO public.cte_manual_adjustments
    (cte_key, action, components, audited_before, audited_after, charged, reason, created_by, created_by_email)
  VALUES (_key, _action, _comps, _before, _after, _charged, _reason, _uid, _email)
  RETURNING id INTO _id;
  RETURN _id;
END $$;
REVOKE ALL ON FUNCTION public.audit_save_cte_adjustment(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_save_cte_adjustment(jsonb) TO authenticated;