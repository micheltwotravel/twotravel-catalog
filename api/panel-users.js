// Login, registro, cambio de PIN y gestión de usuarios del panel.
// POST { action, ... }. Ninguna respuesta incluye PINs.
const auth = require('./_panel-auth');

const ROLES = ['admin', 'concierge', 'junior', 'finance', 'marketing', 'bodas', 'pending'];
const EDITABLE = ['name', 'lastName', 'fullName', 'role', 'active', 'pin'];

const fail = (status, error) => Object.assign(new Error(error), { status });
const text = value => String(value || '').trim().slice(0, 100);
const fullName = (name, lastName) => [name, lastName].filter(Boolean).join(' ');

function validPin(pin) {
  if (typeof pin !== 'string' || pin.length < 4 || pin.length > 8) throw fail(400, 'El PIN debe tener entre 4 y 8 dígitos');
  return pin;
}

function withoutPin(row) {
  const { pin, ...data } = row.data || {};
  return { ...data, email: row.email };
}

function check({ error }) {
  if (error) throw new Error(error.message);
}

const actions = {
  async login(sb, { email, pin }) {
    const address = auth.normalEmail(email);
    const result = await auth.checkPin(sb, address, String(pin || ''));
    if (!result.ok) throw fail(result.status, result.error);
    const { user } = result;
    if (!auth.isActive(user)) throw fail(403, 'Cuenta inactiva. Contacta a un administrador.');
    return { user: { email: address, name: user.name || '', role: user.role || 'concierge', token: auth.newToken(address, user.pin) } };
  },

  async register(sb, { email, name, lastName, pin }) {
    const address = auth.normalEmail(email);
    if (!/^[^@\s]+@two\.travel$/.test(address)) throw fail(400, 'Solo emails @two.travel');
    if (!text(name)) throw fail(400, 'Ingresa tu nombre');
    validPin(pin);
    const taken = 'Este email ya está registrado';
    if (await auth.getUser(sb, address)) throw fail(409, taken);
    const { error } = await sb.from('panel_users').insert({ email: address, data: {
      name: text(name), lastName: text(lastName), fullName: fullName(text(name), text(lastName)),
      pin, role: 'pending', active: 'false',
    } });
    if (error?.code === '23505') throw fail(409, taken);
    check({ error });
    return {};
  },

  async change_pin(sb, { email, current, next }) {
    const address = auth.normalEmail(email);
    validPin(next);
    const result = await auth.checkPin(sb, address, String(current || ''));
    if (!result.ok) throw fail(result.status, result.status === 401 ? 'PIN actual incorrecto' : result.error);
    if (!auth.isActive(result.user)) throw fail(403, 'Cuenta inactiva. Contacta a un administrador.');
    check(await sb.from('panel_users').update({ data: { ...result.user, pin: next } }).eq('email', address));
    return { token: auth.newToken(address, next) };
  },
};

// Solo super administradores con sesión válida
const adminActions = {
  async list(sb) {
    const { data, error } = await sb.from('panel_users').select('email, data').order('email');
    check({ error });
    return { users: data.map(withoutPin) };
  },

  async create(sb, { user = {} }) {
    const email = auth.normalEmail(user.email);
    const name = text(user.name);
    if (!email || !name) throw fail(400, 'Completa todos los campos');
    if (!ROLES.includes(user.role)) throw fail(400, 'Rol no válido');
    validPin(user.pin);
    check(await sb.from('panel_users').upsert({ email, data: {
      name, lastName: text(user.lastName), fullName: fullName(name, text(user.lastName)),
      pin: user.pin, role: user.role, active: 'true',
    } }));
    await auth.clearAttempts(sb, email);
    return {};
  },

  async update(sb, { email, changes = {} }, me) {
    const patch = {};
    for (const key of EDITABLE) if (key in changes) patch[key] = changes[key];
    if ('role' in patch && !ROLES.includes(patch.role)) throw fail(400, 'Rol no válido');
    if ('active' in patch) patch.active = String(patch.active) === 'false' ? 'false' : 'true';
    for (const key of ['name', 'lastName', 'fullName']) if (key in patch) patch[key] = text(patch[key]);
    if ('pin' in patch) validPin(patch.pin);

    const user = await auth.getUser(sb, email);
    if (!user) throw fail(404, 'Usuario no encontrado');
    check(await sb.from('panel_users').update({ data: { ...user, ...patch } }).eq('email', email));
    if (!('pin' in patch)) return {};
    await auth.clearAttempts(sb, email);
    // Si me cambio mi propio PIN, necesito una sesión nueva
    return email === me.email ? { token: auth.newToken(email, patch.pin) } : {};
  },

  async delete(sb, { email }) {
    if (!email) throw fail(400, 'Falta el email');
    check(await sb.from('panel_users').delete().eq('email', email));
    await auth.clearAttempts(sb, email);
    return {};
  },
};

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const { action, ...body } = req.body || {};
    const own = (map) => Object.prototype.hasOwnProperty.call(map, action);
    const sb = auth.db();

    if (own(actions)) return res.json(await actions[action](sb, body));
    if (!own(adminActions)) return res.status(400).json({ error: 'Acción no válida' });

    const me = await auth.sessionUser(sb, req);
    if (!me) return res.status(401).json({ error: 'Tu sesión venció. Vuelve a entrar.' });
    if (!auth.SUPER_ADMINS.includes(me.email)) return res.status(403).json({ error: 'Sin acceso' });
    return res.json(await adminActions[action](sb, body, me));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    console.error('[panel-users]', e.message);
    return res.status(500).json({ error: 'Error del servidor. Intenta otra vez.' });
  }
};
