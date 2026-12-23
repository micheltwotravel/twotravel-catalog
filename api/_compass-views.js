// Vistas de solo lectura para los agentes: viajes y reservas, armadas desde kickoffs.
// (El guion bajo evita que Vercel lo publique como ruta.)

const MONTHS = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6,
  julio: 7, agosto: 8, septiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
};
const ZONES = {
  'Mexico City': { zone: 'America/Mexico_City', offset: '-06:00' },
  'Cartagena':   { zone: 'America/Bogota', offset: '-05:00' },
  'Medellín':    { zone: 'America/Bogota', offset: '-05:00' },
};

function citiesOf(raw) {
  const s = String(raw || '').toLowerCase();
  const out = [];
  if (/cdmx|mexico|méxico/.test(s)) out.push('Mexico City');
  if (/ctg|cartagena/.test(s)) out.push('Cartagena');
  if (/mde|medell/.test(s)) out.push('Medellín');
  if (!out.length && s.trim()) out.push(String(raw).trim());
  return out;
}

function parseList(v) {
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return []; } }
  return Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : [];
}

// "Friday, January 15" no trae año: se toma el más cercano a la llegada del viaje
function dateFromLabel(label, arrival) {
  const s = String(label || '').toLowerCase();
  const base = Date.parse(arrival);
  if (Number.isNaN(base)) return null;
  const m = s.match(/([a-z]+)\.?\s+(\d{1,2})(?!\d)/g) || [];
  for (const part of m) {
    const [, word, day] = part.match(/([a-z]+)\.?\s+(\d{1,2})/);
    const month = MONTHS[word] || MONTHS[Object.keys(MONTHS).find(k => word.length >= 3 && k.startsWith(word))];
    if (!month) continue;
    const year = new Date(base).getUTCFullYear();
    const best = [year - 1, year, year + 1]
      .map(y => Date.UTC(y, month - 1, Number(day)))
      .sort((a, b) => Math.abs(a - base) - Math.abs(b - base))[0];
    return new Date(best).toISOString().slice(0, 10);
  }
  return null;
}

function time24(raw) {
  const m = String(raw || '').trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(a\.?\s?m\.?|p\.?\s?m\.?)?/);
  if (!m || (!m[2] && !m[3])) return null;
  let h = Number(m[1]);
  if (m[3]) h = (h % 12) + (m[3].startsWith('p') ? 12 : 0);
  if (h > 23) return null;
  return `${String(h).padStart(2, '0')}:${m[2] || '00'}`;
}

function tripOf(row) {
  const d = row.data || {};
  const cities = citiesOf(d.city || d.destination);
  return {
    id: row.id,
    client: d.guestName || null,
    trip_name: d.tripName || null,
    city: cities.join(', ') || null,
    cities,
    time_zone: cities.length === 1 ? ZONES[cities[0]]?.zone || null : null,
    status: d.status || null,
    arrival_date: d.arrivalDate || null,
    departure_date: d.departureDate || null,
    group_size: d.guestCount || d.groupSize || null,
    accommodation: d.accommodationName || null,
    accommodation_address: d.accommodationAddr || null,
    boat: d.boatName || null,
    senior_concierge: d.assignedConciergeName || d.assignedConcierge || null,
    junior_concierge: d.juniorConcierge || null,
    language: d.lang || null,
    dietary: d.foodRestrictions || d.dietInfo || null,
    allergies: d.allergies || null,
    services_count: parseList(d.cart).length,
    updated_at: row.updated_at,
  };
}

function bookingsOf(row) {
  const trip = tripOf(row);
  return parseList((row.data || {}).cart).map((item, i) => {
    const date = dateFromLabel(item.dayLabel, trip.arrival_date);
    const time = time24(item.timeLabel || item.schedule);
    const zone = trip.cities.length === 1 ? ZONES[trip.cities[0]] : null;
    return {
      id: `${row.id}:${item._uid || item.id || i}`,
      trip_id: row.id,
      client: trip.client,
      city: trip.city,
      cities: trip.cities,
      service: item.displayName || item.name || item.name_en || null,
      category: item.category || null,
      date,
      time,
      starts_at: date && time && zone ? `${date}T${time}:00${zone.offset}` : null,
      time_zone: zone?.zone || null,
      day_label: item.dayLabel || null,
      confirmation_status: item.confirmed === true ? 'confirmed' : item.tbc === true ? 'tbc' : 'pending',
      confirmed_by: item.confirmation || null,
      party_size: item.pax || item.passengers || trip.group_size,
      price_cop: item.priceOverride_cop || item.price_cop || null,
      cancellation_policy: item.cancellation || null,
      location: item.location || null,
      notes: item.notes || null,
      senior_concierge: trip.senior_concierge,
      updated_at: row.updated_at,
    };
  });
}

async function allKickoffs(sb) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('kickoffs').select('id,updated_at,data').order('id').range(from, from + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

async function view(sb, resource, query) {
  const { id, city, status, trip_id, date_from, date_to, updated_since, limit = '100', offset = '0' } = query;
  const rows = (await allKickoffs(sb)).filter(r => r.data && r.data.status !== 'catalog');
  let items = resource === 'trips' ? rows.map(tripOf) : rows.flatMap(bookingsOf);

  if (id) return { data: items.find(x => String(x.id) === String(id)) || null };

  const wanted = city ? citiesOf(city)[0] : null;
  if (wanted) items = items.filter(x => x.cities.includes(wanted));
  if (status) items = items.filter(x => (x.confirmation_status || x.status) === status);
  if (trip_id) items = items.filter(x => String(x.trip_id || x.id) === String(trip_id));
  if (updated_since) items = items.filter(x => Date.parse(x.updated_at) >= Date.parse(updated_since));

  const start = x => (resource === 'trips' ? x.arrival_date : x.date);
  const end = x => (resource === 'trips' ? x.departure_date || x.arrival_date : x.date);
  let undated = 0;
  if (date_from || date_to) {
    undated = items.filter(x => !start(x)).length;
    items = items.filter(x => start(x) && (!date_from || end(x) >= date_from) && (!date_to || start(x) <= date_to));
  }
  items.sort((a, b) => String(start(a) || '9999').localeCompare(String(start(b) || '9999'))
    || String(a.time || '').localeCompare(String(b.time || '')));

  const from = Math.max(0, Number(offset) || 0);
  const size = Math.min(1000, Math.max(1, Number(limit) || 100));
  return { data: items.slice(from, from + size), total: items.length, offset: from, undated_excluded: undated };
}

// Proveedores de viajes (supplier_tracking_2027) y de bodas (directorio). Sin NIT, y sin las notas
// de viajes porque algunas tienen cuentas bancarias.
async function vendors(sb, query, withContacts) {
  const [trip, dir] = await Promise.all([
    sb.from('supplier_tracking_2027').select('id,name,wa,city,type').limit(1000),
    sb.from('directorio_bodas').select('data').eq('id', 'proveedores').maybeSingle(),
  ]);
  if (trip.error) throw trip.error;
  if (dir.error) throw dir.error;
  let items = [
    ...trip.data.map(v => ({ id: v.id, name: v.name, city: v.city || null, category: v.type || null,
      contact: null, phone: null, email: null, whatsapp: v.wa || null, notes: null, source: 'viajes' })),
    ...((dir.data && dir.data.data) || []).map(v => ({ id: 'boda:' + v.id, name: v.company || v.name || null,
      city: v.city || null, category: v.category || null, contact: v.contact || null, phone: v.phone || null,
      email: v.email || null, whatsapp: null, notes: v.notes || null, source: 'bodas' })),
  ];
  if (!withContacts) items = items.map(({ contact, phone, email, whatsapp, ...rest }) => rest);
  const { id, q, city, source, limit = '100', offset = '0' } = query;
  if (id) return { data: items.find(x => x.id === id) || null };
  const wanted = city ? citiesOf(city)[0] : null;
  if (wanted) items = items.filter(x => citiesOf(x.city).includes(wanted));
  if (source) items = items.filter(x => x.source === source);
  if (q) items = items.filter(x => `${x.name} ${x.category}`.toLowerCase().includes(String(q).toLowerCase()));
  const from = Math.max(0, Number(offset) || 0);
  const size = Math.min(1000, Math.max(1, Number(limit) || 100));
  return { data: items.slice(from, from + size), total: items.length, offset: from };
}

// Lo que hizo cada agente (incluye los borradores escritos en modo sombra)
async function auditLog(sb, query) {
  const { agent, date_from, date_to, limit = '100' } = query;
  let q = sb.from('agent_audit_log').select('created_at,agent_name,action,resource,resource_id,payload,result')
    .order('created_at', { ascending: false }).limit(Math.min(1000, Number(limit) || 100));
  if (agent) q = q.ilike('agent_name', `%${agent}%`);
  if (date_from) q = q.gte('created_at', date_from);
  if (date_to) q = q.lte('created_at', date_to + 'T23:59:59Z');
  const { data, error } = await q;
  if (error) throw error;
  return { data };
}

const approvalOf = row => ({
  id: row.id,
  status: row.data.status,
  decided: row.data.status !== 'pendiente',
  approver: row.data.assignedTo || null,
  title: row.data.taskName,
  text: row.data.notes || null,
  channel: row.data.channel || null,
  booking_id: row.data.bookingId || null,
});

async function approvals(sb, query) {
  const { data, error } = await sb.from('tasks').select('id,data').eq('data->>tipo', 'aprobacion').limit(1000);
  if (error) throw error;
  const items = data.map(approvalOf);
  if (query.id) return { data: items.find(x => x.id === query.id) || null };
  return { data: items.filter(x => !query.status || x.status === query.status) };
}

const CONFIRMATION = ['pending', 'reconfirmed_48h', 'reconfirmed_24h', 'confirmed_day_of', 'needs_attention'];
const missing = (body, keys) => keys.filter(k => !body || !String(body[k] || '').trim());

// Valida una escritura de agente. Devuelve { error } o { task } (lo único que se guarda de verdad)
async function checkWrite(sb, agent, resource, id, body) {
  if (resource === 'bookings') {
    if (!CONFIRMATION.includes(body && body.status)) return { error: 'status must be one of: ' + CONFIRMATION.join(', ') };
    const found = await view(sb, 'bookings', { id });
    return found.data ? {} : { error: `booking ${id} does not exist` };
  }
  const need = resource === 'approvals' ? ['title', 'draft', 'approver'] : ['vendor_id', 'channel', 'direction', 'text'];
  const gaps = missing(body, need);
  if (gaps.length) return { error: 'missing fields: ' + gaps.join(', ') };
  if (resource !== 'approvals') return {};
  return { task: {
    id: `apr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    data: { taskName: `Aprobar: ${body.title}`, status: 'pendiente', tipo: 'aprobacion', priority: 'alta',
      assignedTo: body.approver, notes: body.draft, channel: body.channel || null,
      bookingId: body.booking_id || null, kickoffId: body.booking_id ? String(body.booking_id).split(':')[0] : '',
      source: 'Agente ' + agent.agent_name, createdAt: new Date().toISOString() },
  } };
}

module.exports = { view, vendors, auditLog, approvals, checkWrite, VIEWS: ['trips', 'bookings'], dateFromLabel, time24 };
