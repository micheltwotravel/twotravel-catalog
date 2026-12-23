// Autenticación del panel. Los PINs solo se leen aquí, con la clave service_role del servidor.
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

const SUPER_ADMINS = ['michel@two.travel', 'caro@two.travel', 'ray@two.travel', 'giulia@two.travel'];
const SESSION_DAYS = 30;
const MAX_ATTEMPTS = 10;
const WINDOW_MINUTES = 60;

function serverKey() {
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!key) throw new Error('SUPABASE_SERVICE_KEY is not configured');
  return key;
}

function db() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  return createClient(url, serverKey(), { auth: { persistSession: false, autoRefreshToken: false } });
}

const normalEmail = email => String(email || '').trim().toLowerCase();
const isActive = user => String(user.active) !== 'false';

const sha = text => crypto.createHash('sha256').update(String(text)).digest();
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const sign = text => crypto.createHmac('sha256', serverKey()).update('panel-session:' + text).digest('base64url');
// Cambia cuando cambia el PIN: así las sesiones viejas dejan de servir
const pinStamp = pin => sign('pin:' + pin).slice(0, 16);

async function getUser(sb, email) {
  const { data, error } = await sb.from('panel_users').select('data').eq('email', email).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? data.data || {} : null;
}

// Correo + PIN, con límite de intentos por cuenta
async function checkPin(sb, email, pin) {
  const wrong = { ok: false, status: 401, error: 'Credenciales incorrectas' };
  const user = await getUser(sb, email);
  if (!user) return wrong;
  const { data: allowed, error } = await sb.rpc('panel_pin_attempt',
    { p_email: email, p_max: MAX_ATTEMPTS, p_minutes: WINDOW_MINUTES });
  if (error) throw new Error(error.message);
  if (!allowed) return { ok: false, status: 429,
    error: 'Demasiados intentos. Espera una hora o pide a un administrador que te cambie el PIN.' };
  if (!user.pin || !same(user.pin, pin)) return wrong;
  await clearAttempts(sb, email);
  return { ok: true, user };
}

const clearAttempts = (sb, email) => sb.from('panel_login_attempts').delete().eq('email', email);

function newToken(email, pin, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ e: email, x: now + SESSION_DAYS * 86400000, v: pinStamp(pin) }))
    .toString('base64url');
  return `${payload}.${sign(payload)}`;
}

// Usuario de la sesión (Authorization: Bearer ...), releído de la base en cada petición
async function sessionUser(sb, req) {
  const [payload, signature] = String(req.headers.authorization || '').replace(/^Bearer /, '').split('.');
  if (!payload || !signature || !same(signature, sign(payload))) return null;
  const session = JSON.parse(Buffer.from(payload, 'base64url').toString());
  if (Date.now() > session.x) return null;
  const user = await getUser(sb, session.e);
  if (!user || !isActive(user) || session.v !== pinStamp(user.pin)) return null;
  return { email: session.e, user };
}

module.exports = { SUPER_ADMINS, db, normalEmail, isActive, getUser, checkPin, clearAttempts, newToken, sessionUser };
