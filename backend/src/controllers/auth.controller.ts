import { Request, Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import pool from '../config/database';
import { AuthRequest } from '../middleware/auth.middleware';
import { noterConnexion } from '../activite/journal';

// Application Entra : noms AZURE_* ou ceux d'akili-pilot (AZURE_AD_*), même appli.
const AZURE_TENANT_ID     = process.env.AZURE_TENANT_ID     || process.env.AZURE_AD_TENANT_ID     || '';
const AZURE_CLIENT_ID     = process.env.AZURE_CLIENT_ID     || process.env.AZURE_AD_CLIENT_ID     || '';
const AZURE_CLIENT_SECRET = process.env.AZURE_CLIENT_SECRET || process.env.AZURE_AD_CLIENT_SECRET || '';
// Annuaires autorisés (liste blanche) : sans elle, une appli multi-annuaires
// accepterait un compte d'un annuaire quelconque portant l'e-mail d'un de nos
// utilisateurs (usurpation par l'e-mail).
const AZURE_ALLOWED_TENANTS = (process.env.AZURE_AD_ALLOWED_TENANTS || AZURE_TENANT_ID)
  .split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
// Un seul annuaire : on le vise directement ; plusieurs : point d'entrée « organizations ».
const AZURE_AUTHORITY = AZURE_ALLOWED_TENANTS.length > 1 ? 'organizations' : AZURE_TENANT_ID;
const SSO_CONFIGURE = Boolean(AZURE_CLIENT_ID && AZURE_CLIENT_SECRET && AZURE_ALLOWED_TENANTS.length > 0);
const COOKIE_STATE = 'ms_sso_state';
const IS_PROD = process.env.NODE_ENV === 'production';
const REDIRECT_URI  = IS_PROD
  ? 'https://akiliproperty.fr/api/auth/callback/azure-ad'
  : 'http://localhost:3000/api/auth/callback/azure-ad';
const FRONTEND_URL  = IS_PROD ? 'https://akiliproperty.fr' : 'http://localhost:5173';

export const login = async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    // Rechercher l'utilisateur
    const result = await pool.query(
      'SELECT id, email, password_hash, first_name, last_name, role, is_active, tenant_id FROM users WHERE LOWER(email) = LOWER($1)',
      [email]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const user = result.rows[0];

    if (!user.is_active) {
      return res.status(401).json({ error: 'Account is disabled' });
    }

    // Vérifier le mot de passe
    const isValidPassword = await bcrypt.compare(password, user.password_hash);

    if (!isValidPassword) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Générer le token JWT
    const token = jwt.sign(
      { userId: user.id, email: user.email, role: user.role, tenantId: user.tenant_id },
      process.env.JWT_SECRET!,
      { expiresIn: '24h' }
    );

    // Log de l'activité
    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, ip_address) 
       VALUES ($1, $2, $3, $4)`,
      [user.id, 'login', 'user', req.ip]
    );
    await noterConnexion({ userId: user.id, moyen: 'mot_de_passe', ua: req.get('user-agent') });

    res.json({
      token,
      user: {
        id:       user.id,
        email:    user.email,
        firstName: user.first_name,
        lastName:  user.last_name,
        role:     user.role,
        tenantId: user.tenant_id ?? null,
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

export const getMe = async (req: AuthRequest, res: Response) => {
  try {
    const result = await pool.query(
      'SELECT id, email, first_name, last_name, role, tenant_id FROM users WHERE id = $1',
      [req.user!.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const user = result.rows[0];

    res.json({
      id:        user.id,
      email:     user.email,
      firstName: user.first_name,
      lastName:  user.last_name,
      role:      user.role,
      tenantId:  user.tenant_id ?? null,
    });
  } catch (error) {
    console.error('Get me error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

export const changePassword = async (req: AuthRequest, res: Response) => {
  try {
    const { current_password, new_password } = req.body;

    if (!current_password || !new_password) {
      return res.status(400).json({ error: 'Les deux champs sont obligatoires' });
    }
    if (new_password.length < 8) {
      return res.status(400).json({ error: 'Le nouveau mot de passe doit comporter au moins 8 caractères' });
    }

    // Récupérer le hash actuel
    const result = await pool.query(
      'SELECT password_hash FROM users WHERE id = $1',
      [req.user!.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Utilisateur introuvable' });
    }

    const isValid = await bcrypt.compare(current_password, result.rows[0].password_hash);
    if (!isValid) {
      return res.status(401).json({ error: 'Mot de passe actuel incorrect' });
    }

    const newHash = await bcrypt.hash(new_password, 12);
    await pool.query(
      'UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2',
      [newHash, req.user!.id]
    );

    res.json({ message: 'Mot de passe mis à jour avec succès' });
  } catch (error) {
    console.error('Change password error:', error);
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
};

const lireCookie = (req: Request, nom: string): string | null => {
  const brut = req.headers.cookie || '';
  for (const part of brut.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === nom) return decodeURIComponent(v.join('='));
  }
  return null;
};

export const microsoftAuth = (_req: Request, res: Response) => {
  if (!SSO_CONFIGURE) {
    return res.redirect(`${FRONTEND_URL}/auth-callback?error=sso_non_configure`);
  }
  // state : lie le retour de Microsoft à CE navigateur (pas de connexion forcée)
  const state = crypto.randomBytes(24).toString('base64url');
  res.cookie(COOKIE_STATE, state, {
    httpOnly: true, secure: IS_PROD, sameSite: 'lax', maxAge: 10 * 60 * 1000,
    path: '/api/auth',
  });
  const params = new URLSearchParams({
    client_id:     AZURE_CLIENT_ID,
    response_type: 'code',
    redirect_uri:  REDIRECT_URI,
    scope:         'openid email profile',
    response_mode: 'query',
    state,
  });
  res.redirect(`https://login.microsoftonline.com/${AZURE_AUTHORITY}/oauth2/v2.0/authorize?${params}`);
};

export const microsoftCallback = async (req: Request, res: Response) => {
  try {
    const { code, error, state } = req.query;
    const attendu = lireCookie(req, COOKIE_STATE);
    res.clearCookie(COOKIE_STATE, { path: '/api/auth' });
    if (!SSO_CONFIGURE) {
      return res.redirect(`${FRONTEND_URL}/auth-callback?error=sso_non_configure`);
    }
    if (error || !code) {
      return res.redirect(`${FRONTEND_URL}/auth-callback?error=microsoft_auth_failed`);
    }
    if (!attendu || typeof state !== 'string' || state.length !== attendu.length
        || !crypto.timingSafeEqual(Buffer.from(state), Buffer.from(attendu))) {
      return res.redirect(`${FRONTEND_URL}/auth-callback?error=microsoft_auth_failed`);
    }

    // Échange du code contre un token
    const tokenRes = await fetch(
      `https://login.microsoftonline.com/${AZURE_AUTHORITY}/oauth2/v2.0/token`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id:     AZURE_CLIENT_ID,
          client_secret: AZURE_CLIENT_SECRET,
          code:          code as string,
          redirect_uri:  REDIRECT_URI,
          grant_type:    'authorization_code',
        }),
      }
    );

    if (!tokenRes.ok) {
      console.error('Microsoft token exchange failed:', await tokenRes.text());
      return res.redirect(`${FRONTEND_URL}/auth-callback?error=token_exchange_failed`);
    }

    const tokenData = await tokenRes.json() as any;

    // id_token reçu directement de Microsoft (échange serveur à serveur, avec le
    // secret) : sa signature n'a pas à être revérifiée, mais on contrôle qu'il
    // est émis POUR notre appli et par un annuaire AUTORISÉ.
    const idPayload = JSON.parse(
      Buffer.from(tokenData.id_token.split('.')[1], 'base64url').toString()
    );
    const tid = String(idPayload.tid || '').toLowerCase();
    const oid = String(idPayload.oid || '').toLowerCase();
    const issAttendu = `https://login.microsoftonline.com/${tid}/v2.0`;
    if (idPayload.aud !== AZURE_CLIENT_ID || !AZURE_ALLOWED_TENANTS.includes(tid)
        || String(idPayload.iss || '').toLowerCase() !== issAttendu || !oid) {
      console.warn('SSO refusé : annuaire, émetteur ou audience non conforme', { tid });
      return res.redirect(`${FRONTEND_URL}/auth-callback?error=unauthorized`);
    }
    // UPN (preferred_username) : son domaine doit être vérifié dans l'annuaire,
    // contrairement à l'attribut « email », modifiable librement.
    const email = idPayload.preferred_username;

    if (!email) {
      return res.redirect(`${FRONTEND_URL}/auth-callback?error=no_email`);
    }

    // Chercher l'utilisateur en base
    const userRes = await pool.query(
      'SELECT id, email, first_name, last_name, role, is_active, tenant_id, ms_tid, ms_oid FROM users WHERE LOWER(email) = LOWER($1)',
      [email]
    );

    if (userRes.rows.length === 0 || !userRes.rows[0].is_active) {
      return res.redirect(`${FRONTEND_URL}/auth-callback?error=unauthorized`);
    }

    const user = userRes.rows[0];

    // Compte déjà lié à une identité Microsoft : elle doit être la même.
    if (user.ms_oid && (user.ms_oid !== oid || user.ms_tid !== tid)) {
      console.warn('SSO refusé : identité Microsoft différente de celle liée au compte', { userId: user.id });
      return res.redirect(`${FRONTEND_URL}/auth-callback?error=unauthorized`);
    }
    if (!user.ms_oid) {
      // Premier passage : on lie (refusé si cette identité est déjà liée à un autre compte).
      try {
        await pool.query('UPDATE users SET ms_tid = $1, ms_oid = $2 WHERE id = $3 AND ms_oid IS NULL', [tid, oid, user.id]);
      } catch (e: any) {
        if (e.code === '23505') return res.redirect(`${FRONTEND_URL}/auth-callback?error=unauthorized`);
        throw e;
      }
    }

    // Générer le JWT AKILI
    const token = jwt.sign(
      { userId: user.id, email: user.email, role: user.role, tenantId: user.tenant_id },
      process.env.JWT_SECRET!,
      { expiresIn: '24h' }
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, ip_address) VALUES ($1, $2, $3, $4)`,
      [user.id, 'login_microsoft', 'user', req.ip]
    );
    await noterConnexion({ userId: user.id, moyen: 'microsoft', ua: req.get('user-agent') });

    res.redirect(`${FRONTEND_URL}/auth-callback?token=${token}`);
  } catch (error) {
    console.error('Microsoft callback error:', error);
    res.redirect(`${FRONTEND_URL}/auth-callback?error=server_error`);
  }
};

export const logout = async (req: AuthRequest, res: Response) => {
  try {
    // Log de l'activité
    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, ip_address) 
       VALUES ($1, $2, $3, $4)`,
      [req.user!.id, 'logout', 'user', req.ip]
    );

    res.json({ message: 'Logged out successfully' });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};
