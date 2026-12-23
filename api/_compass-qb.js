// QuickBooks en solo lectura para Iris. Nunca escribe en QuickBooks ni devuelve tokens.
const QB_BASE = 'https://quickbooks.api.intuit.com/v3/company';
const TOKEN_URL = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// Solo estos campos salen: sin números de cuenta, notas privadas ni datos de pago
const money = r => ({
  id: r.Id, date: r.TxnDate, number: r.DocNumber || null,
  total: r.TotalAmt, balance: r.Balance ?? null, currency: r.CurrencyRef?.value || null,
});
const REPORTS = {
  bills: { entity: 'Bill', map: r => ({ ...money(r), vendor: r.VendorRef?.name || null, due_date: r.DueDate || null }) },
  expenses: { entity: 'Purchase', map: r => ({ ...money(r), payee: r.EntityRef?.name || null, account: r.AccountRef?.name || null, type: r.PaymentType || null }) },
  invoices: { entity: 'Invoice', map: r => ({ ...money(r), customer: r.CustomerRef?.name || null, due_date: r.DueDate || null }) },
  payments: { entity: 'Payment', map: r => ({ ...money(r), customer: r.CustomerRef?.name || null }) },
  accounts: { entity: 'Account', map: r => ({ id: r.Id, name: r.Name, type: r.AccountType, balance: r.CurrentBalance, currency: r.CurrencyRef?.value || null }) },
};

function buildQuery({ report, date_from, date_to, limit, offset }) {
  const spec = REPORTS[report];
  if (!spec) return null;
  const where = [];
  if (spec.entity !== 'Account') {
    if (DAY.test(date_from || '')) where.push(`TxnDate >= '${date_from}'`);
    if (DAY.test(date_to || '')) where.push(`TxnDate <= '${date_to}'`);
  }
  const max = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 500);
  const start = Math.max(parseInt(offset, 10) || 0, 0) + 1;
  const order = spec.entity === 'Account' ? '' : ' ORDERBY TxnDate DESC';
  const sql = `SELECT * FROM ${spec.entity}${where.length ? ' WHERE ' + where.join(' AND ') : ''}${order} STARTPOSITION ${start} MAXRESULTS ${max}`;
  return { spec, sql, max };
}

async function accessToken(sb) {
  const { data: row } = await sb.from('kickoffs').select('data').eq('id', 'qb_tokens_v1').maybeSingle();
  const stored = row?.data;
  if (!stored) throw new Error('QuickBooks is not connected');
  if (Date.now() < (stored.expires_at || 0) - 60000) return stored;

  const basic = Buffer.from(`${process.env.QB_CLIENT_ID}:${process.env.QB_CLIENT_SECRET}`).toString('base64');
  const r = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: stored.refresh_token }),
  });
  const tokens = await r.json();
  if (!r.ok) throw new Error('QuickBooks session expired: reconnect it in the finance panel');
  // Intuit rota el refresh token: hay que guardar el nuevo
  const updated = {
    ...stored,
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token || stored.refresh_token,
    expires_at: Date.now() + tokens.expires_in * 1000,
  };
  const { error } = await sb.from('kickoffs').update({ data: updated }).eq('id', 'qb_tokens_v1');
  if (error) throw new Error('Could not save the QuickBooks session');
  return updated;
}

async function quickbooks(sb, query) {
  const built = buildQuery(query);
  if (!built) return { error: 'report must be one of: ' + Object.keys(REPORTS).join(', ') };
  const stored = await accessToken(sb);
  const r = await fetch(`${QB_BASE}/${stored.realm_id}/query?minorversion=65&query=${encodeURIComponent(built.sql)}`, {
    headers: { Authorization: `Bearer ${stored.access_token}`, Accept: 'application/json' },
  });
  if (!r.ok) throw new Error('QuickBooks query failed with status ' + r.status);
  const rows = (await r.json()).QueryResponse?.[built.spec.entity] || [];
  return { data: rows.map(built.spec.map), has_more: rows.length === built.max };
}

module.exports = { quickbooks, buildQuery, REPORTS };
