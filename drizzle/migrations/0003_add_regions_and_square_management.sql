ALTER TABLE public.freight_table_versions
  ADD COLUMN IF NOT EXISTS regions jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE OR REPLACE FUNCTION public.audit_update_square(
  _id uuid, _name text, _state text, _carrier_id uuid, _localities text[] DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  old_carrier uuid;
BEGIN
  IF NOT public.audit_can_write() THEN
    RAISE EXCEPTION 'Sem permissão para alterar praças' USING ERRCODE = '42501';
  END IF;
  IF coalesce(trim(_name), '') = '' OR _state !~ '^[A-Z]{2}$' OR _carrier_id IS NULL THEN
    RAISE EXCEPTION 'Dados da praça incompletos' USING ERRCODE = '22023';
  END IF;
  SELECT carrier_id INTO old_carrier FROM public.freight_squares WHERE id = _id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Praça não encontrada' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.freight_squares
             WHERE id <> _id AND carrier_id = _carrier_id AND state = _state
               AND lower(name) = lower(trim(_name))) THEN
    RAISE EXCEPTION 'Já existe praça com este nome' USING ERRCODE = '23505';
  END IF;
  IF old_carrier IS DISTINCT FROM _carrier_id AND EXISTS (
       SELECT 1 FROM public.freight_table_versions v
        WHERE v.square_id = _id
           OR v.regions @> jsonb_build_array(jsonb_build_object('square_id', _id::text))) THEN
    RAISE EXCEPTION 'Praça usada em tabela de frete: a transportadora não pode mudar' USING ERRCODE = '23514';
  END IF;
  IF _localities IS NOT NULL AND
     (coalesce(array_length(_localities, 1), 0) = 0 OR array_length(_localities, 1) > 5000) THEN
    RAISE EXCEPTION 'Lista de localidades vazia ou acima de 5000' USING ERRCODE = '22023';
  END IF;

  UPDATE public.freight_squares
     SET name = trim(_name), state = _state, carrier_id = _carrier_id
   WHERE id = _id;

  IF _localities IS NOT NULL THEN
    DELETE FROM public.freight_square_localities WHERE square_id = _id;
    INSERT INTO public.freight_square_localities (square_id, name, position)
    SELECT _id, trim(l), min(o)::int
      FROM unnest(_localities) WITH ORDINALITY AS t(l, o)
     WHERE trim(l) <> ''
     GROUP BY trim(l);
  END IF;
  RETURN _id;
END $$;

CREATE OR REPLACE FUNCTION public.audit_delete_square(_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.audit_can_write() THEN
    RAISE EXCEPTION 'Sem permissão para excluir praças' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.freight_table_versions v
              WHERE v.square_id = _id
                 OR v.regions @> jsonb_build_array(jsonb_build_object('square_id', _id::text))) THEN
    RAISE EXCEPTION 'Praça usada em tabela de frete' USING ERRCODE = '23503';
  END IF;
  DELETE FROM public.freight_squares WHERE id = _id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Praça não encontrada' USING ERRCODE = 'P0002';
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.audit_update_square(uuid, text, text, uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_update_square(uuid, text, text, uuid, text[]) TO authenticated;
REVOKE ALL ON FUNCTION public.audit_delete_square(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_delete_square(uuid) TO authenticated;