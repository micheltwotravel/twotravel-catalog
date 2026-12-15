// Compass Admin API — manage agent keys and view audit log
// Protected by COMPASS_ADMIN_SECRET env var
// POST /api/compass-admin?action=create_key  { agent_name, permissions }
// GET  /api/compass-admin?action=list_keys
// POST /api/compass-admin?action=revoke_key  { id }
// GET  /api/compass-admin?action=audit_log   &limit=50&resource=...

const { createClient } = require('@supabase/supabase-js');
const crypto = require('crypto');

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const ADMIN_SECRET = process.env.COMPASS_ADMIN_SECRET;

function randomKey() {
  return 'cpa_' + crypto.randomBytes(32).toString('hex');
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();

  // Admin auth
  const secret = (req.headers.authorization || '').replace('Bearer ', '').trim();
  if (!ADMIN_SECRET || secret !== ADMIN_SECRET)
    return res.status(401).json({ error: 'Invalid admin secret' });

  const sb = createClient(SUPABASE_URL, SUPABASE_KEY);
  const { action, limit = '50', resource } = req.query;

  if (action === 'create_key') {
    if (req.method !== 'POST') return res.status(405).end();
    const { agent_name, permissions } = req.body;
    if (!agent_name) return res.status(400).json({ error: 'agent_name required' });

    const key = randomKey();
    const key_hash = crypto.createHash('sha256').update(key).digest('hex');
    const perms = permissions || { read: ['*'], write: [] };

    const { data, error } = await sb.from('agent_keys').insert({
      agent_name,
      key_hash,
      permissions: perms,
    }).select('id, agent_name, permissions, active, created_at').single();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ ...data, key }); // key shown ONCE
  }

  if (action === 'list_keys') {
    const { data, error } = await sb.from('agent_keys')
      .select('id, agent_name, permissions, active, created_at, last_used')
      .order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ data });
  }

  if (action === 'revoke_key') {
    if (req.method !== 'POST') return res.status(405).end();
    const { id } = req.body;
    if (!id) return res.status(400).json({ error: 'id required' });
    const { error } = await sb.from('agent_keys').update({ active: false }).eq('id', id);
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ revoked: true });
  }

  if (action === 'audit_log') {
    let q = sb.from('agent_audit_log')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(Number(limit));
    if (resource) q = q.eq('resource', resource);
    const { data, error } = await q;
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ data });
  }

  return res.status(400).json({ error: 'Unknown action. Use: create_key, list_keys, revoke_key, audit_log' });
};
