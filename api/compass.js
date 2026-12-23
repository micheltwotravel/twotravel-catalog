// Compass REST API — authenticated access for AI agents
// Auth: X-Agent-Key header or Authorization: Bearer <key>
// Routes: GET/POST/PATCH/DELETE /api/compass?resource=...&id=...

const { createClient } = require('@supabase/supabase-js');
const crypto = require('crypto');
const { view, vendors, auditLog, approvals, checkWrite, VIEWS } = require('./_compass-views');
const { quickbooks } = require('./_compass-qb');

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || process.env.VITE_SUPABASE_ANON_KEY;

const ALLOWED = ['kickoffs', 'tasks', 'bodas', 'compass_tickets', 'gastos_fijos', 'projects', 'panel_users', ...VIEWS,
  'vendors', 'audit_log', 'approvals', 'vendor_messages', 'quickbooks'];
const READ_ONLY = ['panel_users', 'trips', 'vendors', 'audit_log', 'quickbooks'];
// Solo Hermes: estado de reconfirmación y mensajes con proveedores
const HERMES_ONLY = ['bookings', 'vendor_messages'];
// De qué permiso de lectura depende cada recurso nuevo
const READS_AS = { trips: 'kickoffs', bookings: 'kickoffs', vendors: 'kickoffs', approvals: 'tasks' };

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
  const is = name => new RegExp(name, 'i').test(agent.agent_name || '');
  // QuickBooks: solo Iris (finanzas)
  const canRead = resource === 'audit_log' ? is('argus')
    : resource === 'quickbooks' ? is('iris')
    : resource !== 'vendor_messages' && (perms.read?.includes('*') || perms.read?.includes(READS_AS[resource] || resource));
  const canWrite = HERMES_ONLY.includes(resource) ? is('hermes')
    : perms.write?.includes('*') || perms.write?.includes(resource === 'approvals' ? 'tasks' : resource);

  if (req.method === 'GET' && !canRead)
    return res.status(403).json({ error: 'Read permission denied for ' + resource });
  if (req.method !== 'GET' && req.method !== 'OPTIONS' && !canWrite)
    return res.status(403).json({ error: 'Write permission denied for ' + resource });
  if (READ_ONLY.includes(resource) && req.method !== 'GET')
    return res.status(403).json({ error: resource + ' is read-only' });

  // Diseño del equipo de agentes: ningún agente borra registros
  if (req.method === 'DELETE')
    return res.status(403).json({ error: 'Agents cannot delete records. Ask a person to cancel or archive it.' });

  // Funciones nuevas: aprobaciones, mensajes y estado de reservas
  const isAction = req.method !== 'GET' && ['bookings', 'vendor_messages', 'approvals'].includes(resource);
  let checked = {};
  if (isAction) {
    const method = resource === 'bookings' ? 'PATCH' : 'POST';
    if (req.method !== method) return res.status(405).json({ error: resource + ' only accepts ' + method });
    if (resource === 'bookings' && !id) return res.status(400).json({ error: 'id required for PATCH' });
    try { checked = await checkWrite(sb, agent, resource, id, req.body); }
    catch (err) { return res.status(500).json({ error: err.message }); }
    if (checked.error) return res.status(400).json({ error: checked.error });
  }

  // Un agente no puede aprobar ni editar una aprobación
  if (resource === 'tasks' && req.method === 'PATCH' && id) {
    const { data: task, error } = await sb.from('tasks').select('data').eq('id', id).maybeSingle();
    if (error) return res.status(500).json({ error: error.message });
    if (task?.data?.tipo === 'aprobacion')
      return res.status(403).json({ error: 'Only a person can approve or edit an approval' });
  }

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

    } else if (req.method === 'GET' && resource === 'vendors') {
      action = id ? 'get' : 'list';
      result = await vendors(sb, req.query, ['hermes', 'atlas', 'iris', 'argus'].some(is));

    } else if (req.method === 'GET' && resource === 'audit_log') {
      action = 'list';
      result = withoutSecrets(await auditLog(sb, req.query));

    } else if (req.method === 'GET' && resource === 'quickbooks') {
      action = 'list';
      result = await quickbooks(sb, req.query);
      if (result.error) return res.status(400).json(result);

    } else if (req.method === 'GET' && resource === 'approvals') {
      action = id ? 'get' : 'list';
      result = await approvals(sb, req.query);

    } else if (isAction && resource === 'approvals') {
      action = 'create';
      const { error } = await sb.from('tasks').insert(checked.task);
      if (error) throw error;
      result = { data: { id: checked.task.id, status: 'pendiente' } };

    } else if (isAction) {
      return res.status(501).json({ error: resource + ' only works in shadow mode for now' });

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
