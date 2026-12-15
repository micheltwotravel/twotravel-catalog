// Compass Webhooks — register endpoints and emit events for key actions
// Events: deposit_paid, booking_created, booking_changed, trip_dates_set
// Auth: X-Agent-Key for registration; COMPASS_WEBHOOK_SECRET for inbound triggers

const { createClient } = require('@supabase/supabase-js');
const crypto = require('crypto');

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const ADMIN_SECRET = process.env.COMPASS_ADMIN_SECRET;

const EVENTS = ['deposit_paid', 'booking_created', 'booking_changed', 'trip_dates_set'];

function hash(key) {
  return crypto.createHash('sha256').update(key).digest('hex');
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Agent-Key, X-Admin-Secret');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const { action } = req.query;
  const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

  // Admin-only: emit an event (trigger from internal processes)
  if (action === 'emit') {
    if (req.headers['x-admin-secret'] !== ADMIN_SECRET)
      return res.status(401).json({ error: 'Admin secret required' });

    const { event, data } = req.body || {};
    if (!event || !EVENTS.includes(event))
      return res.status(400).json({ error: `Invalid event. Valid: ${EVENTS.join(', ')}` });

    return await emitEvent(sb, event, data, res);
  }

  // Agent auth for register/list/delete
  const rawKey = (req.headers['x-agent-key'] || (req.headers.authorization || '').replace('Bearer ', '')).trim();
  if (!rawKey) return res.status(401).json({ error: 'Missing agent key' });

  const { data: agent, error: authErr } = await sb
    .from('agent_keys')
    .select('*')
    .eq('key_hash', hash(rawKey))
    .eq('active', true)
    .maybeSingle();

  if (authErr || !agent) return res.status(401).json({ error: 'Invalid or inactive agent key' });

  // GET /api/compass-webhooks — list this agent's registered webhooks
  if (req.method === 'GET') {
    const { data, error } = await sb
      .from('webhook_subscriptions')
      .select('*')
      .eq('agent_id', agent.id)
      .order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ webhooks: data });
  }

  // POST /api/compass-webhooks — register a webhook
  if (req.method === 'POST' && action !== 'emit') {
    const { url, events: evList, secret } = req.body || {};
    if (!url || !evList?.length)
      return res.status(400).json({ error: 'url and events[] required' });

    const invalid = evList.filter(e => !EVENTS.includes(e));
    if (invalid.length)
      return res.status(400).json({ error: `Unknown events: ${invalid.join(', ')}. Valid: ${EVENTS.join(', ')}` });

    const { data, error } = await sb
      .from('webhook_subscriptions')
      .insert({
        agent_id: agent.id,
        agent_name: agent.agent_name,
        url,
        events: evList,
        secret: secret || null,
      })
      .select()
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json({ webhook: data });
  }

  // DELETE /api/compass-webhooks?id=... — remove a webhook
  if (req.method === 'DELETE') {
    const { id } = req.query;
    if (!id) return res.status(400).json({ error: 'id required' });

    const { error } = await sb
      .from('webhook_subscriptions')
      .delete()
      .eq('id', id)
      .eq('agent_id', agent.id); // agents can only delete their own

    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ deleted: true });
  }

  return res.status(405).json({ error: 'Method not allowed' });
};

async function emitEvent(sb, event, data, res) {
  // Load all subscriptions for this event
  const { data: subs, error } = await sb
    .from('webhook_subscriptions')
    .select('*')
    .contains('events', [event])
    .eq('active', true);

  if (error) return res.status(500).json({ error: error.message });
  if (!subs?.length) return res.status(200).json({ dispatched: 0, event });

  const payload = JSON.stringify({ event, data, timestamp: new Date().toISOString() });
  const results = [];

  await Promise.allSettled(
    subs.map(async (sub) => {
      const headers = { 'Content-Type': 'application/json' };
      if (sub.secret) {
        const sig = crypto.createHmac('sha256', sub.secret).update(payload).digest('hex');
        headers['X-Compass-Signature'] = `sha256=${sig}`;
      }

      try {
        const r = await fetch(sub.url, { method: 'POST', headers, body: payload });
        results.push({ id: sub.id, url: sub.url, status: r.status, ok: r.ok });

        // log delivery
        await sb.from('agent_audit_log').insert({
          agent_id: sub.agent_id,
          agent_name: sub.agent_name,
          action: 'webhook_delivery',
          resource: event,
          payload: data,
          result: { status: r.status, ok: r.ok },
        });
      } catch (err) {
        results.push({ id: sub.id, url: sub.url, error: err.message });
      }
    })
  );

  return res.status(200).json({ dispatched: subs.length, event, results });
}
