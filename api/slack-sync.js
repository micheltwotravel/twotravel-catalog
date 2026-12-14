// GET /api/slack-sync
// Reads full history of #reservaciones-tt (or SLACK_RESERVATIONS_CHANNEL_ID),
// parses every reservation message, and upserts to Supabase.
// Unlike slack-events (realtime webhook), this backfills past messages.
//
// Required env vars:
//   SLACK_RESERVATIONS_BOT_TOKEN  — bot token with channels:history + channels:read
//   SLACK_RESERVATIONS_CHANNEL_ID — channel to read (C04Q93NR4T0 = #reservaciones-tt)
//   VITE_SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY (or VITE_SUPABASE_ANON_KEY)

import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.VITE_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY
);
const SUPABASE_ID = "finance_reservations_v1";
const SLACK_TOKEN = process.env.SLACK_RESERVATIONS_BOT_TOKEN;
const CHANNEL_ID  = process.env.SLACK_RESERVATIONS_CHANNEL_ID;

// ── Field map (mirrors slack-events.js) ───────────────────────────────────
const FIELD_MAP = {
  name:        ["contact name","contact","client name","client","guest name","nombre"],
  dealName:    ["deal name","deal"],
  fecha:       ["arrival date","arrival","fecha llegada","fecha","check-in","check in","reservation date","fecha reserva"],
  checkOut:    ["departure date","departure","fecha salida","checkout","check-out","check out"],
  city:        ["city","city_tt","ciudad","destino","destination"],
  pax:         ["# of guests","guests","pax","personas","number of guests","number of people","# guests","num guests"],
  clientTotalUSD:  ["client price","client price per person","client total","client_price","amount","precio cliente","total","price"],
  precioProveedor: ["our price","our cost","provider price","precio proveedor","costo proveedor","cost","net price","net rate"],
  serviceDescription: ["property","item","item___airbnb_vrbo","propiedad","casa","villa","service","servicio","descripción","description"],
  provider:    ["provider","proveedores","proveedor","property name","nombre propiedad"],
  conciergeRep:["concierge","head concierge","assigned to","asignado","concierge rep","concierge assigned"],
  salesRep:    ["sales rep","sales representative","salesrep","rep","sales person","vendedor","account owner"],
  currency:    ["currency","moneda"],
  guestEmail:  ["email","correo","guest email","email cliente"],
  guestPhone:  ["client phone","phone","celular","telefono","teléfono","whatsapp","guest phone","mobile","client mobile","cel"],
  areaCustomerType:["type","booking type","area","customer type","area customer type","tipo","categoria","category","service type","booking channel"],
  dealSource:  ["source","deal source","source___deal","fuente","canal","channel"],
  resCode:     ["reservation code","res code","reservation #","booking #","código","codigo","confirmation #","confirmation number","ref #"],
  notes:       ["notes","notas","special requests","special notes","comentarios","comments","payment method notes","payment method","forma de pago"],
};

function normalizeKey(raw) {
  return raw.toLowerCase().replace(/[^a-z0-9 #_]/g, "").trim();
}

function parseDate(str) {
  if (!str) return "";
  str = str.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const m1 = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (m1) {
    const yr = m1[3].length === 2 ? "20" + m1[3] : m1[3];
    return `${yr}-${m1[1].padStart(2,"0")}-${m1[2].padStart(2,"0")}`;
  }
  const m2 = str.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{2}|\d{4})$/);
  if (m2) {
    const months = {jan:"01",feb:"02",mar:"03",apr:"04",may:"05",jun:"06",
                   jul:"07",aug:"08",sep:"09",oct:"10",nov:"11",dec:"12"};
    const mo = months[m2[1].slice(0,3).toLowerCase()];
    const yr = m2[3].length === 2 ? "20" + m2[3] : m2[3];
    if (mo) return `${yr}-${mo}-${m2[2].padStart(2,"0")}`;
  }
  return str;
}

function parseDateRange(str) {
  if (!str) return { start:"", end:"" };
  const parts = str.split(/\s*[-–]\s*/);
  if (parts.length >= 2) {
    let s = parseDate(parts[0].trim());
    let e = parseDate(parts[parts.length-1].trim());
    // Handle "Sept 12 - 14, 2025": start has month but no year, end has day+year but no month
    if (!/^\d{4}-/.test(s) && /^\d{4}-/.test(e)) {
      const monthMatch = parts[0].trim().match(/^([A-Za-z]+)\s+(\d{1,2})$/);
      const yearMatch  = parts[parts.length-1].trim().match(/^(\d{1,2}),?\s+(\d{4})$/);
      if (monthMatch && yearMatch) {
        const months = {jan:"01",feb:"02",mar:"03",apr:"04",may:"05",jun:"06",
                       jul:"07",aug:"08",sep:"09",oct:"10",nov:"11",dec:"12"};
        const mo = months[monthMatch[1].slice(0,3).toLowerCase()];
        if (mo) {
          const yr = yearMatch[2];
          s = `${yr}-${mo}-${monthMatch[2].padStart(2,"0")}`;
          e = `${yr}-${mo}-${yearMatch[1].padStart(2,"0")}`;
        }
      }
    }
    return { start: s, end: e };
  }
  return { start: parseDate(str), end: "" };
}

function parseMoney(str) {
  if (!str) return "";
  return str.replace(/[$,\s]/g,"").trim();
}

function hsBaseName(name) {
  return (name||"").replace(/\s*-\s*[A-Za-z ]+\s*-\s*(January|February|March|April|May|June|July|August|September|October|November|December)\s*\d{4}\s*$/i,"").toLowerCase().trim();
}

function extractText(payload) {
  let text = payload.text || "";
  if (payload.attachments?.length) {
    for (const att of payload.attachments) {
      if (att.text)     text += "\n" + att.text;
      if (att.fallback) text += "\n" + att.fallback;
      if (att.fields?.length) {
        for (const f of att.fields) text += `\n${f.title}: ${f.value}`;
      }
    }
  }
  if (payload.blocks?.length) {
    for (const block of payload.blocks) {
      if (block.text?.text) text += "\n" + block.text.text;
      if (block.fields?.length) {
        for (const f of block.fields) if (f.text) text += "\n" + f.text;
      }
      if (block.elements?.length) {
        for (const el of block.elements) {
          if (el.text?.text) text += "\n" + el.text.text;
          if (el.elements?.length) {
            for (const sub of el.elements) if (sub.text) text += "\n" + sub.text;
          }
        }
      }
    }
  }
  return text.replace(/<[^>]+\|([^>]+)>/g,"$1").replace(/<[^>]+>/g,"").replace(/[*_~`]/g,"");
}

function parseMessage(text) {
  const fields = {};
  for (const line of text.split(/\n|\r/)) {
    const idx = line.indexOf(":");
    if (idx < 1) continue;
    const rawKey = normalizeKey(line.slice(0, idx));
    const val    = line.slice(idx + 1).trim();
    if (!val) continue;
    for (const [field, aliases] of Object.entries(FIELD_MAP)) {
      if (aliases.includes(rawKey) && !fields[field]) { fields[field] = val; break; }
    }
  }

  // Capture sales rep from HubSpot Breeze header line: "New Reservation of Raymond Kanevsky"
  if (!fields.salesRep) {
    const repMatch = text.match(/(?:new reservation|new deal|reservation|deal)\s+of\s+([A-Z][a-zA-ZÀ-ÿ]+(?: [A-Z][a-zA-ZÀ-ÿ]+)+)/i);
    if (repMatch) fields.salesRep = repMatch[1].trim();
  }

  if (!fields.name && fields.dealName) {
    const parts = fields.dealName.split(/\s*-\s*/);
    fields.name = parts[0].trim();
    if (!fields.city && parts[1]) fields.city = parts[1].trim();
  }
  if (fields.name) {
    // Strip "Name / Date Range / Property" format
    fields.name = fields.name.replace(/\s*\/.*$/, "").trim();
    // Strip "Name-City-Month YYYY" or "Name - City - Month YYYY" (HubSpot deal name format)
    fields.name = fields.name.replace(
      /\s*[-–]\s*[A-Za-z][A-Za-z ]*\s*[-–]\s*(January|February|March|April|May|June|July|August|September|October|November|December)\s*\d{4}\s*$/i,
      ""
    ).trim();
    // Strip trailing "- City" where hyphen is followed by a space + capital word
    fields.name = fields.name.replace(/[-–]\s+[A-Z][a-z].*$/, "").trim();
    // Strip remaining " - anything" suffix
    if (fields.name.includes(" - ")) fields.name = fields.name.split(/\s+-\s+/)[0].trim();
  }
  if (fields.fecha && /[-–]/.test(fields.fecha) && !fields.checkOut) {
    const { start, end } = parseDateRange(fields.fecha);
    fields.fecha = start;
    if (end && end !== start) fields.checkOut = end;
  } else {
    if (fields.fecha) fields.fecha = parseDate(fields.fecha);
  }
  if (fields.checkOut)       fields.checkOut       = parseDate(fields.checkOut);
  if (fields.clientTotalUSD) fields.clientTotalUSD = parseMoney(fields.clientTotalUSD);
  if (fields.precioProveedor)fields.precioProveedor= parseMoney(fields.precioProveedor);

  // Detect cancellation from message text — catches "CANCELLED AND REFUNDED", "CANCELED", etc.
  const isCancelled = /\b(cancell?ed|refunded|cancelada|anulad[ao])\b/i.test(text);
  const status = isCancelled ? "Cancelled" : "Confirmed";
  if (isCancelled && !fields.areaCustomerType) fields.areaCustomerType = "Cancelled";

  // Require name + a properly parsed YYYY-MM-DD date (rejects chat noise with partial/unparseable dates)
  if (!fields.name || !/^\d{4}-\d{2}-\d{2}$/.test(fields.fecha)) return null;
  return {
    name:              fields.name || "",
    fecha:             fields.fecha || "",
    checkOut:          fields.checkOut || "",
    city:              fields.city || "",
    pax:               fields.pax || "",
    clientTotalUSD:    fields.clientTotalUSD || "",
    precioProveedor:   fields.precioProveedor || "",
    serviceDescription:fields.serviceDescription || "",
    provider:          fields.provider || "",
    conciergeRep:      fields.conciergeRep || "",
    salesRep:          fields.salesRep || "",
    areaCustomerType:  fields.areaCustomerType || "",
    currency:          fields.currency || "USD",
    guestEmail:        fields.guestEmail || "",
    guestPhone:        fields.guestPhone || "",
    dealSource:        fields.dealSource || "",
    resCode:           fields.resCode || "",
    notes:             fields.notes || "",
    servicesStatus:    status,
  };
}

// ── Slack API ──────────────────────────────────────────────────────────────
async function fetchHistory() {
  const all = [];
  let cursor;
  // Only fetch last 180 days — the channel has years of history we don't want
  const oldest = String((Date.now() - 180 * 24 * 60 * 60 * 1000) / 1000);
  while (true) {
    const url = new URL("https://slack.com/api/conversations.history");
    url.searchParams.set("channel", CHANNEL_ID);
    url.searchParams.set("limit", "200");
    url.searchParams.set("oldest", oldest);
    if (cursor) url.searchParams.set("cursor", cursor);

    const r = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${SLACK_TOKEN}` },
    });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || "Slack API error");
    all.push(...(d.messages || []));
    if (d.response_metadata?.next_cursor) cursor = d.response_metadata.next_cursor;
    else break;
  }
  return all;
}

// ── Handler ────────────────────────────────────────────────────────────────
export default async function handler(req, res) {
  if (!SLACK_TOKEN) return res.status(500).json({ error: "Missing SLACK_RESERVATIONS_BOT_TOKEN" });
  if (!CHANNEL_ID)  return res.status(500).json({ error: "Missing SLACK_RESERVATIONS_CHANNEL_ID" });

  try {
    const messages = await fetchHistory();

    // Load existing Supabase data
    const { data: existing } = await supabase
      .from("kickoffs").select("data").eq("id", SUPABASE_ID).maybeSingle();
    const d     = existing?.data || {};
    const notes = typeof d.internalNotes === "string" ? JSON.parse(d.internalNotes) : (d.internalNotes || {});
    const allRows = notes.reservations || [];

    // Keep only manual rows — drop all previous slack_sync rows so each sync is a clean replace
    const manualRows = allRows.filter(r => !r._source || r._source === "manual");

    // Index manual rows for dedup
    const manualKeys = new Set(manualRows.map(r => `${hsBaseName(r.name)}|${r.fecha||""}`));

    let added = 0, skipped = 0, unparsed = 0;
    const slackRows = new Map(); // keyed by name|fecha to dedup within Slack history

    for (const msg of messages) {
      // Skip edits and thread replies
      if (msg.subtype === "message_changed" || msg.thread_ts && msg.thread_ts !== msg.ts) continue;

      const text = extractText(msg);
      const row  = parseMessage(text);
      if (!row) { unparsed++; continue; }

      const key = `${hsBaseName(row.name)}|${row.fecha||""}`;
      const newCreatedAt = msg.ts ? new Date(parseFloat(msg.ts) * 1000).toISOString() : new Date().toISOString();
      if (manualKeys.has(key)) { skipped++; continue; }
      if (slackRows.has(key)) {
        // History comes oldest-first; if this message is newer, update createdAt to reflect last Slack post
        const existing = slackRows.get(key);
        if (newCreatedAt > (existing.createdAt || "")) existing.createdAt = newCreatedAt;
        skipped++;
        continue;
      }

      slackRows.set(key, { ...row, _source: "slack_sync", createdAt: newCreatedAt });
      added++;
    }

    // Merge: slack rows + manual rows; sort by fecha desc
    const merged = [...slackRows.values(), ...manualRows]
      .sort((a,b) => (b.fecha||"").localeCompare(a.fecha||""));

    const newData = { ...d, internalNotes: JSON.stringify({ ...notes, reservations: merged }) };
    await supabase.from("kickoffs").upsert({ id: SUPABASE_ID, data: newData }, { onConflict: "id" });

    res.json({
      ok: true,
      count:    merged.length,
      added,
      skipped,
      unparsed,
      total_messages: messages.length,
    });
  } catch (err) {
    console.error("slack-sync error:", err);
    res.status(500).json({ error: err.message });
  }
}
