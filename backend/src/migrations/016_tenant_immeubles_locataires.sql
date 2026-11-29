-- ─────────────────────────────────────────────────────────────────────────────
-- Migration 016 — Admin et éditeur peuvent créer immeubles et locataires
-- ─────────────────────────────────────────────────────────────────────────────
-- Avant : un immeuble n'était visible qu'à travers son lien sci_immeuble, un
-- locataire qu'à travers un bail. L'INSERT (fait AVANT le lien ou le bail)
-- était donc refusé par la RLS pour tout le monde sauf le superadmin.
-- Après : immeubles et locataires portent le tenant propriétaire. Un immeuble
-- encore sans SCI, et tout locataire du tenant, sont visibles de l'admin et de
-- l'éditeur de CE tenant ; un locataire du tenant est visible de l'admin, et
-- de l'éditeur seulement tant qu'il n'a aucun bail. Sinon, règle par SCI.

ALTER TABLE immeubles  ADD COLUMN IF NOT EXISTS tenant_id INTEGER REFERENCES tenants(id) ON DELETE SET NULL;
ALTER TABLE locataires ADD COLUMN IF NOT EXISTS tenant_id INTEGER REFERENCES tenants(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_immeubles_tenant_id  ON immeubles(tenant_id);
CREATE INDEX IF NOT EXISTS idx_locataires_tenant_id ON locataires(tenant_id);

-- Reprise de l'existant (sans contexte RLS : la migration voit tout)
UPDATE immeubles i SET tenant_id = s.tenant_id
FROM sci_immeuble si JOIN sci s ON s.id = si.sci_id
WHERE si.immeuble_id = i.id AND i.tenant_id IS NULL;

UPDATE locataires lo SET tenant_id = s.tenant_id
FROM baux b JOIN lots l ON l.id = b.lot_id
JOIN sci_immeuble si ON si.immeuble_id = l.immeuble_id
JOIN sci s ON s.id = si.sci_id
WHERE b.locataire_id = lo.id AND lo.tenant_id IS NULL;

-- ─── immeubles ───────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS rls_immeubles ON immeubles;
DROP POLICY IF EXISTS rls_immeubles_select ON immeubles;
DROP POLICY IF EXISTS rls_immeubles_update ON immeubles;
DROP POLICY IF EXISTS rls_immeubles_delete ON immeubles;
DROP POLICY IF EXISTS rls_immeubles_insert ON immeubles;

CREATE OR REPLACE FUNCTION rls_immeuble_visible(imm immeubles)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT
    current_setting('app.user_id', true) = ''
    OR current_setting('app.user_role', true) = 'superadmin'
    OR (
      EXISTS (
        SELECT 1 FROM sci_immeuble si JOIN sci s ON s.id = si.sci_id
        WHERE si.immeuble_id = imm.id
          AND s.tenant_id::text = current_setting('app.tenant_id', true)
      )
      AND (
        current_setting('app.user_role', true) = 'admin'
        OR imm.id IN (
          SELECT immeuble_id FROM sci_immeuble WHERE sci_id IN (
            SELECT sci_id FROM user_sci_permissions
            WHERE user_id = NULLIF(current_setting('app.user_id', true), '')::integer
          )
        )
      )
    )
    -- Immeuble pas encore rattaché à une SCI : visible de l'admin et de l'éditeur de son tenant
    OR (
      current_setting('app.user_role', true) IN ('admin', 'editor')
      AND imm.tenant_id IS NOT NULL
      AND imm.tenant_id::text = current_setting('app.tenant_id', true)
      AND NOT EXISTS (SELECT 1 FROM sci_immeuble si WHERE si.immeuble_id = imm.id)
    );
$$;

CREATE POLICY rls_immeubles_select ON immeubles FOR SELECT USING (rls_immeuble_visible(immeubles));
CREATE POLICY rls_immeubles_update ON immeubles FOR UPDATE USING (rls_immeuble_visible(immeubles));
CREATE POLICY rls_immeubles_delete ON immeubles FOR DELETE USING (rls_immeuble_visible(immeubles));
CREATE POLICY rls_immeubles_insert ON immeubles FOR INSERT WITH CHECK (
  current_setting('app.user_id', true) = ''
  OR current_setting('app.user_role', true) = 'superadmin'
  OR (
    current_setting('app.user_role', true) IN ('admin', 'editor')
    AND tenant_id IS NOT NULL
    AND tenant_id::text = current_setting('app.tenant_id', true)
  )
);

-- ─── locataires ──────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS rls_locataires ON locataires;
DROP POLICY IF EXISTS rls_locataires_select ON locataires;
DROP POLICY IF EXISTS rls_locataires_update ON locataires;
DROP POLICY IF EXISTS rls_locataires_delete ON locataires;
DROP POLICY IF EXISTS rls_locataires_insert ON locataires;

CREATE OR REPLACE FUNCTION rls_locataire_visible(loc locataires)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT
    current_setting('app.user_id', true) = ''
    OR current_setting('app.user_role', true) = 'superadmin'
    -- Admin : tous les locataires de son tenant
    OR (
      current_setting('app.user_role', true) = 'admin'
      AND loc.tenant_id IS NOT NULL
      AND loc.tenant_id::text = current_setting('app.tenant_id', true)
    )
    -- Éditeur : seulement les locataires de son tenant SANS bail (le temps de
    -- les créer puis de signer le bail) ; une fois liés, la règle par SCI
    -- ci-dessous s'applique (pas d'accès aux locataires des SCI non autorisées).
    OR (
      current_setting('app.user_role', true) = 'editor'
      AND loc.tenant_id IS NOT NULL
      AND loc.tenant_id::text = current_setting('app.tenant_id', true)
      AND NOT EXISTS (SELECT 1 FROM baux b WHERE b.locataire_id = loc.id)
    )
    -- Règle d'avant (viewer, et locataires sans tenant renseigné) : à travers un bail
    OR (
      EXISTS (
        SELECT 1 FROM baux b
        JOIN lots l ON b.lot_id = l.id
        JOIN sci_immeuble si ON si.immeuble_id = l.immeuble_id
        JOIN sci s ON s.id = si.sci_id
        WHERE b.locataire_id = loc.id
          AND s.tenant_id::text = current_setting('app.tenant_id', true)
      )
      AND (
        current_setting('app.user_role', true) = 'admin'
        OR loc.id IN (
          SELECT DISTINCT b.locataire_id FROM baux b
          JOIN lots l ON b.lot_id = l.id
          JOIN sci_immeuble si ON si.immeuble_id = l.immeuble_id
          WHERE si.sci_id IN (
            SELECT sci_id FROM user_sci_permissions
            WHERE user_id = NULLIF(current_setting('app.user_id', true), '')::integer
          )
        )
      )
    );
$$;

CREATE POLICY rls_locataires_select ON locataires FOR SELECT USING (rls_locataire_visible(locataires));
CREATE POLICY rls_locataires_update ON locataires FOR UPDATE USING (rls_locataire_visible(locataires));
CREATE POLICY rls_locataires_delete ON locataires FOR DELETE USING (rls_locataire_visible(locataires));
CREATE POLICY rls_locataires_insert ON locataires FOR INSERT WITH CHECK (
  current_setting('app.user_id', true) = ''
  OR current_setting('app.user_role', true) = 'superadmin'
  OR (
    current_setting('app.user_role', true) IN ('admin', 'editor')
    AND tenant_id IS NOT NULL
    AND tenant_id::text = current_setting('app.tenant_id', true)
  )
);
