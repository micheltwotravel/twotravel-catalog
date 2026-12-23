// Compass REST API — authenticated access for AI agents
// Auth: X-Agent-Key header or Authorization: Bearer <key>
// Routes: GET/POST/PATCH/DELETE /api/compass?resource=...&id=...

const { createClient } = require('@supabase/supabase-js');
const crypto = require('crypto');
const { view, VIEWS } = require('./_compass-views');

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || process.env.VITE_SUPABASE_ANON_KEY;

const ALLOWED = ['kickoffs', 'tasks', 'bodas', 'compass_tickets', 'gastos_fijos', 'projects', 'panel_users', ...VIEWS];
const READ_ONLY = ['panel_users', ...VIEWS];

function hash(key) {
  return crypto.createHash('sha256').update(key).digest('hex');
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Agent-Key');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const rawKey = (req.headers['x-agent-key'] || (req.headers.authorization || '').replace('Bearer ', '')).trim();
  if (!rawKey) return res.status(401).json({ error: 'Missing agent key' });

  const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

  const { data: agent, error: authErr } = await sb
    .from('agent_keys')
    .select('*')
    .eq('key_hash', hash(rawKey))
    .eq('active', true)
    .maybeSingle();

  if (authErr || !agent) return res.status(401).json({ error: 'Invalid or inactive agent key' });

  const { resource, id, limit = '100', filter } = req.query;
  if (!resource || !ALLOWED.includes(resource))
    return res.status(400).json({ error: `Invalid resource. Allowed: ${ALLOWED.join(', ')}` });

  const perms = agent.permissions || { read: [], write: [] };
  // trips y bookings salen de kickoffs: usan el mismo permiso de lectura
  const canRead  = perms.read?.includes('*')  || perms.read?.includes(VIEWS.includes(resource) ? 'kickoffs' : resource);
  const canWrite = perms.write?.includes('*') || perms.write?.includes(resource);

  if (req.method === 'GET' && !canRead)
    return res.status(403).json({ error: 'Read permission denied for ' + resource });
  if (req.method !== 'GET' && req.method !== 'OPTIONS' && !canWrite)
    return res.status(403).json({ error: 'Write permission denied for ' + resource });
  if (READ_ONLY.includes(resource) && req.method !== 'GET')
    return res.status(403).json({ error: resource + ' is read-only' });

  // Diseño del equipo de agentes: ningún agente borra registros
  if (req.method === 'DELETE')
    return res.status(403).json({ error: 'Agents cannot delete records. Ask a person to cancel or archive it.' });

  // Modo sombra (permissions.mode = 'shadow'): la escritura se registra, pero no cambia datos
  if (perms.mode === 'shadow' && req.method !== 'GET') {
    const shadowAction = { POST: 'create', PATCH: 'update' }[req.method];
    if (!shadowAction) return res.status(405).json({ error: 'Method not allowed' });
    if (shadowAction === 'update' && !id)
      return res.status(400).json({ error: 'id required for ' + req.method });
    const logged = await audit(sb, agent, shadowAction, resource, id, req.body, { shadow: true }, req);
    if (logged.error) return res.status(500).json({ error: 'Shadow log failed: ' + logged.error.message });
    return res.status(200).json({
      shadow: true,
      message: 'Shadow mode: logged for review, nothing was changed',
      action: shadowAction, resource, id: id || null, would_write: req.body || null,
    });
  }

  let result, action;
  try {
    if (req.method === 'GET' && VIEWS.includes(resource)) {
      action = id ? 'get' : 'list';
      result = withoutSecrets(await view(sb, resource, req.query));

    } else if (req.method === 'GET') {
      action = id ? 'get' : 'list';
      let q = sb.from(resource).select('*');
      if (id) {
        q = q.eq('id', id).maybeSingle();
      } else {
        q = q.limit(Number(limit));
        if (filter) {
          try {
            const f = JSON.parse(filter);
            // No se filtra por campos sensibles (permitiría adivinarlos); en panel_users, solo por correo
            for (const [k, v] of Object.entries(f))
              if (resource === 'panel_users' ? k === 'email' : !SENSITIVE.test(k)) q = q.eq(k, v);
          } catch (_) {}
        }
      }
      const { data, error } = await q;
      if (error) throw error;
      result = { data: withoutSecrets(data) };

    } else if (req.method === 'POST') {
      action = 'create';
      const { data, error } = await sb.from(resource).insert(req.body).select();
      if (error) throw error;
      result = { data: withoutSecrets(data) };

    } else if (req.method === 'PATCH') {
      if (!id) return res.status(400).json({ error: 'id required for PATCH' });
      action = 'update';
      const { data, error } = await sb.from(resource).update(req.body).eq('id', id).select();
      if (error) throw error;
      result = { data: withoutSecrets(data) };

    } else {
      return res.status(405).json({ error: 'Method not allowed' });
    }
  } catch (err) {
    await audit(sb, agent, action || req.method, resource, id, req.body, { error: err.message }, req);
    return res.status(500).json({ error: err.message });
  }

  await audit(sb, agent, action, resource, id,
    req.method !== 'GET' ? req.body : null,
    { success: true, count: Array.isArray(result.data) ? result.data.length : 1 },
    req
  );

  return res.status(200).json(result);
};

// Los agentes nunca reciben PINs, contraseñas, tokens, pasaportes, tarjetas, cuentas ni salarios
const SENSITIVE = /pin$|password|secret|token|passport(?!ok)|pasaporte|cvv|cvc|card_?(number|details)|tarjeta|iban|bank_?account|salar|sueldo/i;

function withoutSecrets(value) {
  if (Array.isArray(value)) return value.map(withoutSecrets);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([k]) => !SENSITIVE.test(k))
    .map(([k, v]) => [k, withoutSecrets(v)]));
}

async function audit(sb, agent, action, resource, resource_id, payload, result, req) {
  return sb.from('agent_audit_log').insert({
    agent_id: agent.id,
    agent_name: agent.agent_name,
    action,
    resource,
    resource_id: resource_id || null,
    payload: payload || null,
    result,
    ip: req.headers['x-forwarded-for'] || null,
  });
}
