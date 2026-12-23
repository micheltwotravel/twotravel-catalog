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

module.exports = { view, VIEWS: ['trips', 'bookings'], dateFromLabel, time24 };
