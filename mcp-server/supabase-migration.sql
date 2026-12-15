-- Run this in Supabase SQL editor
-- Creates tables for Compass API agent auth + audit log

CREATE TABLE IF NOT EXISTS agent_keys (
  id          uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  agent_name  text NOT NULL,
  key_hash    text NOT NULL UNIQUE,       -- SHA-256 of the actual key
  permissions jsonb NOT NULL DEFAULT '{"read":["*"],"write":[]}',
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_used   timestamptz
);

CREATE TABLE IF NOT EXISTS agent_audit_log (
  id          uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  agent_id    uuid REFERENCES agent_keys(id),
  agent_name  text,
  action      text NOT NULL,          -- get | list | create | update | delete
  resource    text NOT NULL,          -- kickoffs | tasks | bodas | ...
  resource_id text,
  payload     jsonb,
  result      jsonb,
  ip          text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Index for fast audit log queries
CREATE INDEX IF NOT EXISTS agent_audit_log_agent_id_idx ON agent_audit_log(agent_id);
CREATE INDEX IF NOT EXISTS agent_audit_log_created_at_idx ON agent_audit_log(created_at DESC);
CREATE INDEX IF NOT EXISTS agent_audit_log_resource_idx ON agent_audit_log(resource);

-- RLS: only service role can read/write (API uses service key)
ALTER TABLE agent_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_audit_log ENABLE ROW LEVEL SECURITY;

-- Allow service role full access (Vercel API uses service key)
CREATE POLICY "service_all" ON agent_keys FOR ALL USING (true);
CREATE POLICY "service_all" ON agent_audit_log FOR ALL USING (true);

-- Webhook subscriptions: agents register endpoints for key events
CREATE TABLE IF NOT EXISTS webhook_subscriptions (
  id          uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  agent_id    uuid NOT NULL REFERENCES agent_keys(id) ON DELETE CASCADE,
  agent_name  text NOT NULL,
  url         text NOT NULL,
  events      text[] NOT NULL,           -- deposit_paid | booking_created | booking_changed | trip_dates_set
  secret      text,                      -- optional HMAC secret for signature verification
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS webhook_subs_agent_idx ON webhook_subscriptions(agent_id);
CREATE INDEX IF NOT EXISTS webhook_subs_events_idx ON webhook_subscriptions USING GIN(events);

ALTER TABLE webhook_subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "service_all" ON webhook_subscriptions FOR ALL USING (true);
