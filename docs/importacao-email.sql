-- Importação automática por e-mail (rotina diária da pasta "Faturas" do Outlook).
-- Pedido ao Lovable: item 6 de docs/pedido-banco-lovable.md. Pode ser aplicada mais de uma vez.

-- 1. Registro das importações por e-mail: um registro por message_id (idempotência).
CREATE TABLE IF NOT EXISTS public.email_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id text NOT NULL UNIQUE CHECK (char_length(message_id) BETWEEN 1 AND 998),
  received_at timestamptz,
  subject text NOT NULL DEFAULT '' CHECK (char_length(subject) <= 1000),
  sender text NOT NULL DEFAULT '' CHECK (char_length(sender) <= 320),
  files jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(files) = 'array'),
  status text NOT NULL DEFAULT 'processando'
    CHECK (status IN ('processando', 'ok', 'parcial', 'erro')),
  result jsonb,
  messages text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS email_imports_created_at_idx ON public.email_imports (created_at DESC);
CREATE INDEX IF NOT EXISTS email_imports_status_idx ON public.email_imports (status);

ALTER TABLE public.email_imports ENABLE ROW LEVEL SECURITY;
-- Leitura só para administradores e Transportes; gravação só pelo servidor (service role).
DROP POLICY IF EXISTS email_imports_read ON public.email_imports;
CREATE POLICY email_imports_read ON public.email_imports
  FOR SELECT TO authenticated USING (public.audit_can_write());
REVOKE ALL ON public.email_imports FROM anon, authenticated;
GRANT SELECT ON public.email_imports TO authenticated;
GRANT ALL ON public.email_imports TO service_role;

-- 2. A rotina grava pelo servidor, sem usuário logado (service role). Mantém a regra atual
--    (administrador ou Transportes) e libera também o service role.
CREATE OR REPLACE FUNCTION public.audit_can_write() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.has_role(auth.uid(), 'admin')
      OR public.has_role(auth.uid(), 'transportes')
      OR coalesce(auth.role(), '') = 'service_role'
$$;
GRANT EXECUTE ON FUNCTION public.audit_can_write() TO service_role;
GRANT EXECUTE ON FUNCTION public.audit_import_ctes(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.audit_import_invoices(jsonb) TO service_role;

-- 3. Origem da importação ("Portal" ou "Rotina de e-mail") onde o app guarda quem importou.
ALTER TABLE public.invoice_imports ALTER COLUMN imported_by DROP NOT NULL;
ALTER TABLE public.invoice_imports ADD COLUMN IF NOT EXISTS imported_via text NOT NULL DEFAULT 'Portal';
ALTER TABLE public.imported_ctes ADD COLUMN IF NOT EXISTS imported_via text NOT NULL DEFAULT 'Portal';
ALTER TABLE public.invoice_imports DROP CONSTRAINT IF EXISTS invoice_imports_origin_check;
ALTER TABLE public.invoice_imports ADD CONSTRAINT invoice_imports_origin_check
  CHECK (imported_via IN ('Portal', 'Rotina de e-mail')
     AND (imported_by IS NOT NULL OR imported_via = 'Rotina de e-mail'));
ALTER TABLE public.imported_ctes DROP CONSTRAINT IF EXISTS imported_ctes_origin_check;
ALTER TABLE public.imported_ctes ADD CONSTRAINT imported_ctes_origin_check
  CHECK (imported_via IN ('Portal', 'Rotina de e-mail'));

CREATE OR REPLACE FUNCTION public.audit_set_import_origin() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.imported_via := CASE WHEN coalesce(auth.role(), '') = 'service_role'
                           THEN 'Rotina de e-mail' ELSE 'Portal' END;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS invoice_imports_origin ON public.invoice_imports;
CREATE TRIGGER invoice_imports_origin BEFORE INSERT ON public.invoice_imports
  FOR EACH ROW EXECUTE FUNCTION public.audit_set_import_origin();
DROP TRIGGER IF EXISTS imported_ctes_origin ON public.imported_ctes;
CREATE TRIGGER imported_ctes_origin BEFORE INSERT OR UPDATE ON public.imported_ctes
  FOR EACH ROW EXECUTE FUNCTION public.audit_set_import_origin();
