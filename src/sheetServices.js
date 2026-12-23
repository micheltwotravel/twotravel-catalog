// src/sheetServices.js
import Papa from "papaparse";
import { supabase } from "./supabaseClient.js";



/* ============================================================
   1) CATÁLOGO – CSV (SIGUE IGUAL)
   ============================================================ */

const SHEET_CSV_URL = "/api/catalog-csv";

function parseNum(v) {
  const n = Number((v || "").toString().replace(/[^0-9.-]/g, ""));
  return isNaN(n) ? 0 : n;
}
function toDirectImageUrl(url) {
  if (!url) return "";

  const str = String(url).trim();

  // caso file/d/
  if (str.includes("drive.google.com/file/d/")) {
    const match = str.match(/\/file\/d\/([^/]+)/);
    if (match?.[1]) {
      return `https://drive.google.com/thumbnail?id=${match[1]}&sz=w800`;
    }
  }

  // caso open?id=
  if (str.includes("id=")) {
    const match = str.match(/[?&]id=([^&]+)/);
    if (match?.[1]) {
      return `https://drive.google.com/thumbnail?id=${match[1]}&sz=w800`;
    }
  }

  return str;
}
function normalizeDriveImage(url) {
  const raw = String(url || "").trim();
  if (!raw) return "";

  // Already a thumbnail/uc URL → return as-is
  if (raw.includes("drive.google.com/thumbnail") || raw.includes("drive.google.com/uc")) return raw;

  // si no es drive → úsala normal (cualquier https:// funciona)
  if (!raw.includes("drive.google.com")) return raw;

  // ❌ carpetas no sirven
  if (raw.includes("/folders/")) return "";

  // sacar ID del archivo
  const match =
    raw.match(/\/file\/d\/([^/?]+)/) ||
    raw.match(/[?&]id=([^&]+)/);

  const id = match?.[1];
  if (!id) return "";

  // thumbnail format — renders directly in <img> without Google's redirect warning
  return `https://drive.google.com/thumbnail?id=${id}&sz=w800`;
}

function splitHighlights(value) {
  // Split on newlines or semicolons ONLY — commas are preserved inside each item
  // Sheet format: "Private tour; Includes: transport, entrance fees, and guide"
  //   → ["Private tour", "Includes: transport, entrance fees, and guide"]
  return String(value || "")
    .split(/\n|;|\|/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalizeCat(raw) {
  const v = (raw || "").toString().trim().toLowerCase();
  if (!v) return "services";
  if (/chef|private.?chef|chef.?privado/.test(v)) return "chef";
  if (/restauran|comida|food|dining/.test(v)) return "restaurants";
  if (/beach.?club|playa|clubes?.de.?playa/.test(v)) return "beach-clubs";
  if (/\btours?\b|activid|activit|excursion/.test(v)) return "tours";
  if (/transport|transfer|traslado|van\b|suv\b|vehiculo/.test(v)) return "transportation";
  // nightlife: bars/bares/bars (word boundary), rooftops, lounges, vida nocturna, cocktails
  // Note: \bbars?\b matches "bar" and "bars"; bares catches Spanish plural
  if (/night|nocturna|nocturn|noche|discoteca|\bclub\b|\bbars?\b|bares|cocteleria|rooftop|lounge|cocktail/.test(v)) return "nightlife";
  if (/serv/.test(v)) return "services";
  return "services"; // safe fallback
}

function mapRowToService(row, index) {
  // Sheet headers (after PapaParse lowercasing):
  // Primary: "image_source"  (col AF in screenshot)
  // Extra:   "image 5", "image 6", "image 7", "image 8", "image 9"
  // Legacy fallbacks: "5","6","7","8","9" or "image2"..."image6"
  // Extra images — sheet headers are "image 5".."image 9" (with space, lowercased by PapaParse)
  // Also try underscore variant in case the sheet uses that, plus legacy numeric names.
  const extraImages = [
    row["image 5"] || row["image_5"] || row["image5"] || row["5"],
    row["image 6"] || row["image_6"] || row["image6"] || row["6"],
    row["image 7"] || row["image_7"] || row["image7"] || row["7"],
    row["image 8"] || row["image_8"] || row["image8"] || row["8"],
    row["image 9"] || row["image_9"] || row["image9"] || row["9"],
  ]
    .map((x) => normalizeDriveImage(x || ""))
    .filter(Boolean);

const rawVideo = row.video1 || row["video 1"] || row.video || row.video_url || row["video_1"] || "";
  // Convert Google Drive share URLs to direct/embed-friendly URLs
  const video1 = (() => {
    const v = String(rawVideo).trim();
    if (!v) return "";
    const m = v.match(/\/file\/d\/([^/]+)/) || v.match(/[?&]id=([^&]+)/);
    if (m?.[1]) return `https://drive.google.com/uc?export=download&id=${m[1]}`;
    return v;
  })();
  return {
    
    id: parseNum(row.id || index + 1),
    sku: row.sku || "",
    name: row.name || "",
    name_en: row.name_en || row.nombre_en || "",
    subcategory: row.subcategory || "",
    subcategory_en: row.subcategory_en || "",
    // Prefer category_es (already the normalized English key the sheet has),
    // then fall back to the Spanish display name and normalize it.
    // Override: if name contains "chef" but category resolved to services → reclassify to chef
    category: (() => {
      const cat = normalizeCat(
        row.category_es || row.category_en ||
        row.category    || row.Category    || row.categoria || ""
      );
      const nameText = (row.name_en || row.name || "").toLowerCase();
      if (cat === "services" && /chef/.test(nameText)) return "chef";
      return cat;
    })(),
    city: (row.city || row.ciudad || row.destination || row.destino || "").trim().toLowerCase(),
    images: extraImages,
video1: video1,

    priceLevel: (row["$$$"] || row.price_level || row.nivel_precio || "").trim(),
    // price_cop no existe en el sheet — usar price_tier_1 como base
    price_cop: parseNum(row.price_cop || row.price_tier_1),
    price_tier_1: parseNum(row.price_tier_1),
    price_tier_2: parseNum(row.price_tier_2),

    priceUnit: (() => {
      const raw = (row.priceUnit || "").toLowerCase();
      // Food/chef services are never priced per vehicle — override bad sheet data
      const cat = (row.category_es || row.category_en || row.category || row.Category || row.categoria || "").toLowerCase();
      if (raw === "per vehicle" && (cat.includes("food") || cat.includes("chef") || cat.includes("comida"))) return "per person";
      return row.priceUnit || "per person";
    })(),
    // Each source is normalized independently so a folder URL in image_source
    // doesn't block the fallback to row.image (which restaurants use).
    image: normalizeDriveImage(row["image_source"] || row["image source"] || "") ||
           normalizeDriveImage(row.image || row.img || "") ||
           "",

    description: {
      es: row.description_es || "",
      en: row.description_en || "",
    },
    
    travefy: {
      // Sheet usa underscores: travefy_library_id, travefy_enabled, etc.
      libraryId: String(
        row["travefy_library_id"] || row["travefy library id"] || ""
      ).trim(),
      libraryName: String(
        row["travefy_library_name"] || row["travefy library name"] || ""
      ).trim(),
      enabled: ["true", "1", "yes"].includes(
        String(
          row["travefy_enabled"] ?? row["travefy enabled"] ?? ""
        ).trim().toLowerCase()
      ),
      notesTemplate: String(
        row["travefy_notes_template"] || row["travefy notes template"] || ""
      ).trim(),
      categoryOverride: String(
        row["travefy_category_override"] || row["travefy category override"] || ""
      ).trim(),
    },

    capacity: {
      min: parseNum(row.capacity_min || 1),
      max: parseNum(row.capacity_max || 10),
    },

    capacity_notes: row.capacity_notes || "",
    vehicle_type: row.vehicle_type || "",
    route: row.route || row.route_detail || "",

    schedule:    row.schedule    || "",
    schedule_es: row.schedule_es || row.horarios_es || row.horario_es || row.horario || "",
    duration:    row.duration    || "",
    duration_es: row.duration_es || row.duracion_es || row.duracion   || "",
    location:    row.location    || "",           // English
    location_es: row.location_es || row.location  || "", // Spanish

    // Bilingual highlights:
    // Sheet columns: "highlights" (Spanish/default), "highlights_en" (English)
    // "highlights_es" also accepted as alias for "highlights"
    highlights: splitHighlights(row.highlights_es || row.highlights),
    highlights_en: splitHighlights(row.highlights_en || ""),
    // Helper: call getHighlights(service, lang) to get the right one with fallback


    quickbooksCode: row.quickbooks_code || row.quickbooks || row.billing_code || row.qb_code || "",

    deposit:    row.deposit_en || row.deposit || "",    // English
    deposit_es: row.deposit_es || row.deposit || "",    // Spanish
    cancellation:    row.cancellation || "",            // English
    cancellation_es: row.cancellation_es || "",         // Spanish
    priceTiers:    row.pricetiers    || row.price_tiers    || "",
    priceTiers_en: row.pricetiers_en || row.price_tiers_en || "",
    menuUrl:   row.menuurl   || row.menu_url   || row["menu url"]   || row.menuUrl   ||
      // price_tier_1/price_tier_2 may contain menu PDF URLs for chef services
      (typeof row.price_tier_1 === "string" && /^https?:\/\//i.test(row.price_tier_1.trim()) ? row.price_tier_1.trim() : "") ||
      (typeof row.price_tier_2 === "string" && /^https?:\/\//i.test(row.price_tier_2.trim()) ? row.price_tier_2.trim() : "") ||
      "",
    mapsUrl:   row.mapsurl   || row.maps_url   || row["maps url"]   || row.mapsUrl   || "",
    // Dress code — dress_code = español · dress_code_en = inglés
    dressCode:    row.dress_code    || row["dress code"]    || row.dresscode || "",
    dressCode_en: row.dress_code_en || row["dress code en"] || "",
    clientType: row.clientType || "",
    family_friendly:
      ["true", "1", "yes", "si", "sí"].includes(
        String(row.family_friendly || row["family friendly"] || "")
          .trim()
          .toLowerCase()
      ),
    vegetarian:
      ["true", "1", "yes", "si", "sí"].includes(
        String(row.vegetarian || row.vegetariano || row["veggie"] || "")
          .trim()
          .toLowerCase()
      ),
    accessibility:
      ["true", "1", "yes", "si", "sí"].includes(
        String(row.accessibility || row.accesible || row.accesibilidad || row["wheelchair"] || "")
          .trim()
          .toLowerCase()
      ),
  };
}

const CATALOG_CACHE_KEY = "tt_catalog_v2";
const CATALOG_CACHE_TTL = 10 * 60 * 1000;
let _catalogPromise = null;

const PARSE_OPTS = {
  header: true,
  skipEmptyLines: true,
  transformHeader: (h) => String(h || "").trim().toLowerCase().replace(/\ufeff/g, ""),
};

function mapNonCatalogRow(row, index) {
  const nameEn = (row["item name"] || "").trim();
  const nameEs = (row["item nombre$"] || row["item nombre"] || nameEn).trim();
  if (!nameEn) return null;
  return {
    id: 10000 + index,
    sku: "",
    name: nameEn,
    name_en: nameEn,
    nameEs,
    category: "services",
    city: "",
    images: [
      normalizeDriveImage(row["image 2"] || row["image2"] || row["foto 2"] || ""),
      normalizeDriveImage(row["image 3"] || row["image3"] || row["foto 3"] || ""),
      normalizeDriveImage(row["image 4"] || row["image4"] || row["foto 4"] || ""),
    ].filter(Boolean),
    video1: "",
    priceLevel: "",
    price_cop: 0,
    price_tier_1: 0,
    price_tier_2: 0,
    priceUnit: "",
    image: normalizeDriveImage(
      row["image_source"] || row["image source"] || row.image ||
      row.foto || row.photo || row.imagen || row.img || ""
    ),
    description: { es: row["descripcion esp"] || "", en: row.description || "" },
    travefy: { libraryId: "", libraryName: "", enabled: false, notesTemplate: "", categoryOverride: "" },
    capacity: { min: 1, max: 10 },
    capacity_notes: "", vehicle_type: "", route: "",
    schedule: "", schedule_es: "", duration: "", duration_es: "",
    location: "", location_es: "",
    highlights: [], highlights_en: [],
    quickbooksCode: "",
    deposit: "", deposit_es: "", cancellation: "", cancellation_es: "",
    priceTiers: "", priceTiers_en: "",
    menuUrl: "", mapsUrl: "",
    dressCode: "", dressCode_en: "",
    clientType: "", family_friendly: false, vegetarian: false, accessibility: false,
    subcategory: "", subcategory_en: "",
    isNonCatalog: true,
  };
}

async function fetchCatalogFromSheet() {
  if (_catalogPromise) return _catalogPromise;
  try {
    const cached = sessionStorage.getItem(CATALOG_CACHE_KEY);
    if (cached) {
      const { ts, data } = JSON.parse(cached);
      if (Date.now() - ts < CATALOG_CACHE_TTL) return data;
    }
  } catch {}

  _catalogPromise = (async () => {
    const sep = SHEET_CSV_URL.includes("?") ? "&" : "?";
    const ts = Date.now();
    const [mainRes, ncRes] = await Promise.all([
      fetch(`${SHEET_CSV_URL}${sep}t=${ts}`),
      fetch(`/api/itinerary-csv?t=${ts}`).catch(() => null),
    ]);
    if (!mainRes.ok) throw new Error(`No se pudo cargar el cat\u00e1logo: ${mainRes.status}`);
    const csvText = await mainRes.text();
    // Row 2 is a Spanish display header row \u2014 strip it before parsing
    const lines = csvText.split("\n");
    const cleaned = lines.length > 1 ? [lines[0], ...lines.slice(2)].join("\n") : csvText;
    const mainItems = Papa.parse(cleaned, PARSE_OPTS).data.map(mapRowToService);

    let nonCatalogItems = [];
    if (ncRes && ncRes.ok) {
      const ncText = await ncRes.text();
      nonCatalogItems = Papa.parse(ncText, PARSE_OPTS).data
        .map(mapNonCatalogRow)
        .filter(Boolean);
    }

    const result = [...mainItems, ...nonCatalogItems];
    try { sessionStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify({ ts: Date.now(), data: result })); } catch {}
    _catalogPromise = null;
    return result;
  })().catch(e => { _catalogPromise = null; throw e; });

  return _catalogPromise;
}

export { fetchCatalogFromSheet as fetchServicesFromSheet };

/**
 * getHighlights(service, lang)
 * Returns the correct highlights array for the given language.
 * Falls back to Spanish highlights if English not available.
 * Usage: getHighlights(service, "en") or getHighlights(service, "es")
 *
 * Sheet columns needed:
 *   highlights    — Spanish highlights (required, current column)
 *   highlights_en — English highlights (optional, add when ready)
 */
export function getHighlights(service, lang = "en") {
  if (!service) return [];
  if (lang === "en") {
    const en = service.highlights_en || [];
    if (en.length > 0) return en;
    // Fallback: use Spanish highlights (better than nothing)
    return service.highlights || [];
  }
  return service.highlights || [];
}

// fetchConciergesFromSheet: pendiente hasta que exista pestaña "Concierges" con GID conocido.
// Por ahora concierges se asignan manualmente con campos de texto libre.

/* ============================================================
   2) KICKOFFS – SUPABASE
   ============================================================ */

const KICKOFFS_CACHE_KEY = "tt_kickoffs_cache";
const KICKOFFS_CACHE_TTL = 5 * 60 * 1000; // 5 min — persists across tabs

export function invalidateKickoffsCache() {
  try { localStorage.removeItem(KICKOFFS_CACHE_KEY); } catch {}
  try { sessionStorage.removeItem(KICKOFFS_CACHE_KEY); } catch {} // clear old key too
}

function _readKickoffsCache() {
  try {
    const raw = localStorage.getItem(KICKOFFS_CACHE_KEY);
    if (!raw) return null;
    const { ts, data } = JSON.parse(raw);
    return { ts, data, fresh: Date.now() - ts < KICKOFFS_CACHE_TTL };
  } catch { return null; }
}

function _writeKickoffsCache(data) {
  try { localStorage.setItem(KICKOFFS_CACHE_KEY, JSON.stringify({ ts: Date.now(), data })); } catch {}
}

function normalizeKickoff(row) {
  const k = { id: row.id, created_at: row.created_at, ...row.data };
  const parseJsonArr = (v) => {
    if (Array.isArray(v)) return v;
    if (typeof v === "string" && v.trim()) { try { return JSON.parse(v); } catch {} }
    return [];
  };
  const sheetsTimeToLabel = (v) => {
    if (!v || typeof v !== "string") return v;
    if (!v.includes("T") || !v.startsWith("1899")) return v;
    try { return new Date(v).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true }); } catch { return v; }
  };
  return {
    ...k,
    city: String(k.city || k.Ciudad || k.ciudad || k.destination || k.destino || k.Destination || "").trim(),
    cart:    parseJsonArr(k.cart),
    dayMeta: parseJsonArr(k.dayMeta ?? k.day_meta),
    checkIn:  sheetsTimeToLabel(k.checkIn),
    checkOut: sheetsTimeToLabel(k.checkOut),
    guestContact: String(k?.guestContact ?? k?.GuestContact ?? k?.guest_contact ?? k?.contact ?? k?.Contact ?? k?.contacto ?? k?.Contacto ?? "").trim(),
    mainContact: String(k?.mainContact ?? k?.main_contact ?? k?.MainContact ?? k?.whatsapp ?? k?.Whatsapp ?? k?.conciergePhone ?? "").trim(),
    accommodationMapsUrl: String(k?.accommodationMapsUrl ?? k?.accommodation_maps_url ?? k?.accommodationMap ?? k?.villaMap ?? k?.house_map ?? "").trim(),
    clientType: Number(k?.clientType || 1),
  };
}

export async function fetchKickoffById(kickoffId) {
  const cached = _readKickoffsCache();
  if (cached?.fresh) {
    const found = cached.data.find(k => String(k.id).trim() === String(kickoffId).trim());
    if (found) return found;
  }
  const { data, error } = await supabase.from("kickoffs").select("*").eq("id", kickoffId).single();
  if (error) throw new Error(error.message);
  return normalizeKickoff(data);
}

export async function fetchKickoffsFromSheet({ forceRefresh = false, onStale } = {}) {
  const cached = _readKickoffsCache();

  // Stale-while-revalidate: return cached data immediately, refresh in background
  if (!forceRefresh && cached?.data?.length) {
    if (cached.fresh) return cached.data;
    // Stale cache: return immediately, refresh in background
    if (onStale) {
      _fetchKickoffsFromSupabase().then(onStale).catch(() => {});
    }
    return cached.data;
  }

  return _fetchKickoffsFromSupabase();
}

async function _fetchKickoffsFromSupabase() {
  // La tabla también guarda datos de Finanzas (finance_*, >3 MB) que la lista de clientes nunca usa:
  // bajarlos hacía la carga lenta y, con ellos, la lista (>5 MB) no cabía en el caché de localStorage.
  const { data, error } = await supabase.from("kickoffs").select("*").not("id", "like", "finance_%").not("id", "like", "hr_%").order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  const result = (data || []).map(normalizeKickoff);
  _writeKickoffsCache(result);
  return result;
}

export async function saveKickoffToSheet(payload) {
  invalidateKickoffsCache();
  const id = payload.id || `k_${Date.now()}`;
  const { error } = await supabase.from("kickoffs").insert({ id, data: { ...payload, id } });
  if (error) throw new Error(error.message);
  return { ok: true, id };
}

// Per-kickoff write queue: serializes concurrent updateKickoffInSheet calls for the same
// kickoff so a silent update (e.g. lang change) can't overwrite a concurrent main save.
const _writeQueues = {};
async function _doKickoffUpdate(id, updates) {
  const { data: existing, error: fetchErr } = await supabase.from("kickoffs").select("data").eq("id", id).single();
  if (fetchErr) throw new Error(fetchErr.message);
  const merged = { ...(existing?.data || {}), ...updates, _updatedAt: new Date().toISOString() };
  const { data: updated, error } = await supabase.from("kickoffs").update({ data: merged }).eq("id", id).select("id");
  if (error) throw new Error(error.message);
  if (!updated || updated.length === 0) throw new Error(`No se encontró el kick-off (id=${id}) para guardar. Intenta recargar la página.`);
  return true;
}
export async function updateKickoffInSheet(id, updates) {
  invalidateKickoffsCache();
  const prev = _writeQueues[id] || Promise.resolve();
  const next = prev.then(
    () => _doKickoffUpdate(id, updates),
    () => _doKickoffUpdate(id, updates), // run even if previous call failed
  );
  _writeQueues[id] = next.catch(() => {}); // keep chain alive; caller gets the real error
  return next;
}

const ERROR_LOG_ID = "__kpi_error_log__";

export async function fetchErrorLog() {
  const { data } = await supabase.from("kickoffs").select("data").eq("id", ERROR_LOG_ID).single();
  if (!data) return [];
  try { return JSON.parse(data.data?.entries || "[]"); } catch { return []; }
}

export async function appendErrorLogEntry(entry) {
  const existing = await fetchErrorLog();
  const newEntries = [...existing, { ...entry, _id: Date.now().toString(36), createdAt: new Date().toISOString() }];
  const payload = { id: ERROR_LOG_ID, data: { entries: JSON.stringify(newEntries) } };
  const { error } = await supabase.from("kickoffs").upsert(payload, { onConflict: "id" });
  if (error) throw new Error(error.message);
  return newEntries;
}

export async function deleteErrorLogEntry(entryId) {
  const existing = await fetchErrorLog();
  const newEntries = existing.filter(e => e._id !== entryId);
  const payload = { id: ERROR_LOG_ID, data: { entries: JSON.stringify(newEntries) } };
  const { error } = await supabase.from("kickoffs").upsert(payload, { onConflict: "id" });
  if (error) throw new Error(error.message);
  return newEntries;
}

// "Itinerary (no catalog)" sheet — same catalog spreadsheet, gid 1985577388
const ITINERARY_ITEMS_CSV_URL =
  "https://docs.google.com/spreadsheets/d/1r_QvYqNLBybjL1iZYuW4mp3D3vde5rqSDBqTnEbDePk/export?format=csv&gid=1985577388";

const ITINERARY_ITEMS_CACHE_KEY = "tt_itinerary_items_v2";
let _itineraryItemsPromise = null;

export async function fetchItineraryItems() {
  if (_itineraryItemsPromise) return _itineraryItemsPromise;
  try {
    const cached = sessionStorage.getItem(ITINERARY_ITEMS_CACHE_KEY);
    if (cached) {
      const { ts, data } = JSON.parse(cached);
      if (Date.now() - ts < CATALOG_CACHE_TTL) return data;
    }
  } catch {}

  _itineraryItemsPromise = (async () => {
    const response = await fetch(`${ITINERARY_ITEMS_CSV_URL}&t=${Date.now()}`);
    if (!response.ok) throw new Error(`Itinerary items HTTP ${response.status}`);
    const csvText = await response.text();
    // No display-label row in this sheet — parse directly
    const parsed = Papa.parse(csvText, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => String(h || "").trim().toLowerCase().replace(/﻿/g, ""),
    });
    const result = parsed.data
      .map(row => ({
        sku: row.sku || "",
        name_en: row["item name"] || "",
        name_es: row["item nombre$"] || "",
        description: row.description || "",
        description_es: row["descripcion esp"] || "",
        image: normalizeDriveImage(
          row["image_source"] || row["image source"] || row.image ||
          row.foto || row.photo || row.imagen || row.img || ""
        ),
      }))
      .filter(row => row.name_en || row.name_es);
    try { sessionStorage.setItem(ITINERARY_ITEMS_CACHE_KEY, JSON.stringify({ ts: Date.now(), data: result })); } catch {}
    _itineraryItemsPromise = null;
    return result;
  })().catch(e => { _itineraryItemsPromise = null; throw e; });

  return _itineraryItemsPromise;
}

export async function fetchCheckinResponses(kickoffId) {
  const res = await fetch(KICKOFF_API_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ action: "getCheckinResponses", payload: { kickoffId } }),
  });
  const json = await res.json();
  return json.ok ? (json.data || []) : [];
}

export async function uploadImageToDrive(file) {
  const res = await fetch("/api/upload-image", {
    method: "POST",
    headers: { "Content-Type": file.type },
    body: file,
  });
  const json = await res.json();
  if (json.ok) return json.url;
  throw new Error(json.error || "Upload failed");
}

/**
 * Soft-delete: sets deletedAt timestamp inside data (preserves row for papelera).
 * Falls back to upsert for old kickoffs that may not exist in Supabase yet.
 */
export async function deleteKickoff(id) {
  invalidateKickoffsCache();
  const { data: existing, error: fetchErr } = await supabase.from("kickoffs").select("data").eq("id", id).single();
  if (fetchErr) {
    // Row doesn't exist — create it with deletedAt so it appears in papelera
    const { error: upsertErr } = await supabase.from("kickoffs").upsert(
      { id, data: { deletedAt: new Date().toISOString() } },
      { onConflict: "id" }
    );
    if (upsertErr) throw new Error(upsertErr.message);
  } else {
    const merged = { ...(existing?.data || {}), deletedAt: new Date().toISOString() };
    const { error } = await supabase.from("kickoffs").update({ data: merged }).eq("id", id);
    if (error) throw new Error(error.message);
  }
  return true;
}

/**
 * Restore a soft-deleted kickoff (clears deletedAt).
 */
export async function restoreKickoff(id) {
  invalidateKickoffsCache();
  const { data: row, error: fetchErr } = await supabase.from("kickoffs").select("*").eq("id", id).single();
  if (fetchErr) throw new Error(fetchErr.message);
  const merged = { ...(row.data || {}), deletedAt: null };
  const { error } = await supabase.from("kickoffs").update({ data: merged }).eq("id", id);
  if (error) throw new Error(error.message);
  return true;
}

/**
 * Permanent hard-delete (from papelera only).
 */
export async function permanentDeleteKickoff(id) {
  invalidateKickoffsCache();
  const { error } = await supabase.from("kickoffs").delete().eq("id", id);
  if (error) throw new Error(error.message);
  return true;
}
