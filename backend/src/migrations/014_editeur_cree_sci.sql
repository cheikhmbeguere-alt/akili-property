-- ─────────────────────────────────────────────────────────────────────────────
-- Migration 014 — Un éditeur peut créer une SCI dans son tenant
-- ─────────────────────────────────────────────────────────────────────────────
-- Avant : une seule politique rls_sci (FOR ALL, USING rls_user_has_sci(id)).
-- Sans WITH CHECK, l'INSERT d'un éditeur était refusé : il n'a pas encore de
-- permission sur une SCI qui n'existe pas.
-- Après : la lecture/modif/suppression restent sur rls_user_has_sci ; l'insertion
-- est permise à l'admin et à l'éditeur, dans LEUR tenant uniquement. Le
-- contrôleur ajoute ensuite la permission du créateur (user_sci_permissions).

DROP POLICY IF EXISTS rls_sci ON sci;
DROP POLICY IF EXISTS rls_sci_select ON sci;
DROP POLICY IF EXISTS rls_sci_update ON sci;
DROP POLICY IF EXISTS rls_sci_delete ON sci;
DROP POLICY IF EXISTS rls_sci_insert ON sci;

CREATE POLICY rls_sci_select ON sci FOR SELECT USING (rls_user_has_sci(id));
CREATE POLICY rls_sci_update ON sci FOR UPDATE USING (rls_user_has_sci(id)) WITH CHECK (rls_user_has_sci(id));
CREATE POLICY rls_sci_delete ON sci FOR DELETE USING (rls_user_has_sci(id));
CREATE POLICY rls_sci_insert ON sci FOR INSERT WITH CHECK (
  current_setting('app.user_id', true) = ''
  OR current_setting('app.user_role', true) = 'superadmin'
  OR (
    current_setting('app.user_role', true) IN ('admin', 'editor')
    AND tenant_id IS NOT NULL
    AND tenant_id::text = current_setting('app.tenant_id', true)
  )
);
