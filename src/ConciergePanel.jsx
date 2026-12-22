import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { t } from "./i18n";
import ttLogoPng from "./assets/logo.png";
import { AvailabilityManager } from "./BookingPage";
import { DRINK_CATEGORIES as DRINK_CATEGORIES_DEFAULT, GROCERY_CATEGORIES as GROCERY_CATEGORIES_DEFAULT, applyMenuOverrides } from "./menuData";
import {
  DndContext, closestCenter, PointerSensor, useSensor, useSensors,
  DragOverlay,
} from "@dnd-kit/core";
import {
  SortableContext, useSortable, verticalListSortingStrategy, arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { supabase } from "./supabaseClient.js";

const TASK_API_URL = import.meta.env.VITE_GAS_URL;

import {
  fetchKickoffsFromSheet,
  fetchItineraryItems,
  fetchServicesFromSheet,
  updateKickoffInSheet,
  deleteKickoff,
  restoreKickoff,
  permanentDeleteKickoff,
  saveKickoffToSheet,
  uploadImageToDrive,
} from "./sheetServices";

import {
  Search,
  RefreshCcw,
  Eye,
  Pencil,
  Trash2,
  Copy,
  Clock,
  X,
} from "lucide-react";



/* =========================================
   Slack billing — PDF upload
   ========================================= */
const SLACK_BOT_TOKEN = import.meta.env.VITE_SLACK_BOT_TOKEN || "";
// Billing/invoice channel — uses dedicated billing channel only (not the shared orders channel)
const SLACK_CHANNEL_ID = import.meta.env.VITE_SLACK_BILLING_CHANNEL_ID || "C094NE421NV";
const BILLING_GAS_URL = import.meta.env.VITE_GAS_URL;

// ── Yachts & Speedboats PDF ──────────────────────────────────────────────────
// TODO: upload YATCH & SPEEDBOATS.pdf to Google Drive → share "Anyone with link"
//       then paste the share link here
const YACHTS_PDF_URL = "https://drive.google.com/file/d/REPLACE_WITH_YOUR_DRIVE_FILE_ID/view?usp=sharing";

// Categories that NEVER get a QB code (restaurants, bars, nightlife, beach clubs)
const NO_QB = new Set(["restaurants","bars","nightlife","beach-clubs","beach clubs","beachclubs"]);
// Categories where price × pax (tours, services, chef)
const PAX_MULTIPLIES = new Set(["tours","tour","services","service","chef","private chef","chef privado"]);
// Transportation is priced per vehicle — never multiply by pax
// City code → full name for PDF and QuickBooks
const CITY_NAMES = { CTG:"Cartagena", MDE:"Medellín", CDMX:"Mexico City", TUL:"Tulum", CAB:"Los Cabos", BOG:"Bogotá" };
// Reverse: normalize any city name/alias → canonical code (CTG, CDMX, etc.)
const CITY_CODE_FROM_NAME = Object.fromEntries(
  Object.entries(CITY_NAMES).map(([code, name]) => [name.toUpperCase(), code])
);
const normCityCode = (s) => {
  const up = s.trim().toUpperCase();
  // Already a code?
  if (CITY_NAMES[up]) return up;
  // Full name → code
  if (CITY_CODE_FROM_NAME[up]) return CITY_CODE_FROM_NAME[up];
  return up;
};

/* Branded cover photos (city photos with TW logo overlay) */
const PRESET_COVER_PHOTOS = [
  "1T0uABit7rH0pBGhBZ467_eyK4zAiQf7a",
  "14X24TXHn3YHVAJ70M1hYqGxVt4wAtob5",
  "1zvEZfCzYds90gOYIgE_4kVqe-3VnFqhH",
  "1ybdGh98iAjgJZ1HtL294FHTxxDSpRe0u",
  "1n8vXILH-ZC1yINNm2qljKo6ETjLcBwH-",
  "1f_ZzS4o5SUxq2_pPANYP9ZH8zi3pfGMT",
  "1mL1d6fzikltPfOOCqhiet9hlBkFMpoO8",
  "1JGgIP1esNThcK0jtOcdTvYz0ZMa0ZSwX",
  "10hRQFZVwZzPNAgOTS2pOSvI-XmLA43q9",
  "1bbS9G-7VbaAgdJ89rCu-L9m-AKyS-0CA",
  "1vKiUCKJagyJwK_V1HQA6X_sKeYpBmRrD",
  "1Hal7GObs16znYePvNrE8nVmwOoU0128w",
];
const cityFullName = (code) =>
  String(code||"").split(",").map(c => CITY_NAMES[c.trim().toUpperCase()] || c.trim()).filter(Boolean).join(", ");

/* ─────────────────────────────────────────────────────────────
   buildItineraryPdf / sendItineraryPdfToSlack
   mode = "slack"   → uploads PDF to Slack via GAS (default)
   mode = "preview" → opens PDF in a new browser tab
───────────────────────────────────────────────────────────── */
async function sendItineraryPdfToSlack(kickoff, lang = "en", currency = "USD", mode = "slack", fxRate = 3013) {
  const { jsPDF } = await import("jspdf");

  // ── helpers ─────────────────────────────────────────────────
  const cl = (v) => String(v ?? "").trim();
  // jsPDF Helvetica only supports Latin-1 — strip anything outside that range
  const se = (s) => String(s||"").replace(/[^\x20-\x7E\xA0-\xFF]/g, "").replace(/\s+/g," ").trim();
  // Safe wrappers — every doc.text / doc.splitTextToSize must go through these
  const dt  = (txt, x, y2, opts) => opts ? doc.text(se(String(txt||"")), x, y2, opts) : doc.text(se(String(txt||"")), x, y2);
  const sts = (txt, w) => doc.splitTextToSize(se(String(txt||"")), w);
  // Safe link: render text via dt() then add clickable area without textWithLink()
  const dtLink = (txt, x2, y2, url) => {
    const safe = se(String(txt||""));
    if (!safe) return;
    dt(safe, x2, y2);
    try {
      const w = doc.getStringUnitWidth(safe) * doc.getFontSize() / doc.internal.scaleFactor;
      const h = doc.getFontSize() / doc.internal.scaleFactor;
      doc.link(x2, y2 - h, w, h * 1.3, { url });
    } catch(e) { /* link annotation optional */ }
  };
  // Fetch image URL → base64 data URL (for jsPDF addImage); returns null on failure
  const fetchImgB64 = async (url) => {
    if (!url) return null;
    try {
      const res = await fetch(url);
      const blob = await res.blob();
      return await new Promise((res2) => {
        const r = new FileReader();
        r.onload = () => res2(r.result);
        r.onerror = () => res2(null);
        r.readAsDataURL(blob);
      });
    } catch { return null; }
  };

  const parseJ = (v) => {
    if (Array.isArray(v)) return v;
    if (typeof v === "string" && v.trim().startsWith("[")) {
      try { return JSON.parse(v); } catch { return []; }
    }
    return [];
  };
  const fmtDate = (v) => {
    if (!v) return "—";
    try { return new Date(String(v).length === 10 ? v + "T12:00:00" : v).toLocaleDateString(lang === "es" ? "es-CO" : "en-US", { weekday:"long", month:"long", day:"numeric", year:"numeric" }); }
    catch { return String(v); }
  };
  const fmtIso = (v) => {
    const s = cl(v);
    if (!s) return "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    try { return new Date(s).toISOString().slice(0, 10); } catch { return s; }
  };
  const cleanTag = (v) => cl(v).replace(/[\[\]]/g, "");
  const fmtAmt = (n) => currency === "COP"
    ? `$${Number(n).toLocaleString("es-CO", { maximumFractionDigits:0 })} COP`
    : currency === "MXN"
    ? `$${Number(n).toLocaleString("es-MX", { maximumFractionDigits:0 })} MXN`
    : `$${Number(n).toLocaleString("en-US", { maximumFractionDigits:0 })} USD`;

  // ── parse cart + dayMeta ────────────────────────────────────
  const cart    = parseJ(kickoff.cart);
  const dayMeta = parseJ(kickoff.dayMeta || kickoff.day_meta || []);

  // ── fetch catalog & match each cart item ────────────────────
  let catalog = [];
  try { catalog = await fetchServicesFromSheet(); } catch { /* offline – show names only */ }

  const matchSvc = (item) => {
    const sku = cl(item.sku);
    const id  = cl(String(item.id ?? ""));
    const nl  = cl(item.name || item.displayName || "").toLowerCase();
    return (
      (sku && catalog.find(s => s.sku === sku)) ||
      (id  && catalog.find(s => String(s.id) === id)) ||
      (nl  && catalog.find(s => s.name.toLowerCase() === nl)) ||
      null
    );
  };

  // ── build ordered day map ───────────────────────────────────
  const rawMap = new Map();
  cart.forEach((item, idx) => {
    const key = cl(item.dayLabel || item.day || t("itinerary", lang));
    if (!rawMap.has(key)) rawMap.set(key, []);
    const svc = matchSvc(item);
    rawMap.get(key).push({
      sort       : Number(item.sortOrder ?? idx),
      time       : cl(item.timeLabel || item.time || svc?.schedule || ""),
      name       : cl(lang === "en"
        ? (svc?.name_en || item.name_en || item.displayName || svc?.name || item.name || "")
        : (item.displayName || item.name || svc?.name || "")),
      location   : lang === "es"
        ? cl(svc?.location_es || svc?.location || "")
        : cl(svc?.location    || ""),
      description: lang === "es"
        ? (svc?.description?.es || item.description_es || svc?.description?.en || item.description_en || item.notes || "")
        : (svc?.description?.en || item.description_en || svc?.description?.es || item.description_es || item.notes || ""),
      highlights : svc
        ? (lang === "es" ? (svc.highlights || []) : (svc.highlights_en || []))
        : [],
      category   : cl(item.category || svc?.category || ""),
      pax        : Number(item.pax   || 0),
      priceUsd   : Number(item.priceUsd ?? 0),
      price_cop  : Number(item.priceOverride_cop ?? item.price_cop ?? 0),
      qbCode     : cl(item.quickbooksCode || svc?.quickbooksCode || ""),
    });
  });

  // Respect dayMeta order
  const metaLabels  = dayMeta.map(dm => cl(dm.label)).filter(Boolean);
  const extraLabels = [...rawMap.keys()].filter(k => !metaLabels.includes(k));
  const orderedDays = [
    ...metaLabels.filter(l => rawMap.has(l)).map(l => ({
      label: l,
      title: dayMeta.find(dm => cl(dm.label) === l)?.title || "",
    })),
    ...extraLabels.map(l => ({ label: l, title: "" })),
  ];

  // ── PDF setup ───────────────────────────────────────────────
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const PW = 612, PH = 792, ML = 50, MR = 562, TW = 512;
  let y = 0;
  let pageNum = 1;

  const addMiniHeader = () => {
    doc.setDrawColor(230, 230, 230);
    doc.setLineWidth(0.5);
    doc.line(ML, 30, MR, 30);
    doc.setFontSize(8); doc.setFont("helvetica","normal"); doc.setTextColor(180,180,180);
    dt(cl(kickoff.guestName), PW / 2, 22, { align:"center" });
    dt(`${pageNum}`, MR, 22, { align:"right" });
    if (logoB64) {
      try { doc.addImage(logoB64, "PNG", ML, 8, 40, 16, undefined, "FAST"); } catch(e) {}
    } else {
      dt("TWO TRAVEL", ML, 22);
    }
  };
  const newPage = () => {
    doc.addPage(); pageNum++; y = 52; addMiniHeader();
  };
  const checkY = (need = 30) => { if (y + need > PH - 48) newPage(); };

  const checkInUrl = cl(kickoff.checkInFormUrl || "");

  // Pre-fetch photos (async, before rendering)
  const [coverPhotoB64, accomPhotoB64, accomPhotoB64_2, logoB64] = await Promise.all([
    kickoff.coverPhotoId
      ? fetchImgB64(`https://lh3.googleusercontent.com/d/${kickoff.coverPhotoId}`).catch(() => null)
      : Promise.resolve(null),
    fetchImgB64(driveImgUrl(cl(kickoff.accommodationPhoto  || ""))).catch(() => null),
    fetchImgB64(driveImgUrl(cl(kickoff.accommodationPhoto2 || ""))).catch(() => null),
    fetchImgB64(ttLogoPng).catch(() => null),
  ]);

  // ── COVER ───────────────────────────────────────────────────
  // Header band
  doc.setFillColor(10, 10, 10);
  doc.rect(0, 0, PW, 76, "F");
  doc.setFontSize(20); doc.setFont("helvetica","bold"); doc.setTextColor(255,255,255);
  dt("TWO TRAVEL", ML, 36);
  doc.setFontSize(9); doc.setFont("helvetica","normal"); doc.setTextColor(160,160,160);
  dt("PRIVATE CONCIERGE", ML, 54);
  dt(new Date().toLocaleDateString("en-US",{month:"long",day:"numeric",year:"numeric"}), MR, 54, { align:"right" });

  // Cover photo hero (full-width, below header band)
  if (coverPhotoB64) {
    try {
      const imgH = 220;
      doc.addImage(coverPhotoB64, "JPEG", 0, 76, PW, imgH);
      y = 76 + imgH + 20;
    } catch(e) { y = 112; }
  } else {
    y = 112;
  }

  // Eyebrow
  doc.setFontSize(7.5); doc.setFont("helvetica","normal"); doc.setTextColor(120,120,120);
  dt("YOUR ITINERARY", ML, y); y += 18;

  // Guest name
  doc.setFontSize(28); doc.setFont("helvetica","bold"); doc.setTextColor(12,12,12);
  dt(cl(kickoff.guestName) || "Guest", ML, y); y += 12;

  // Subtitle: City Concierge Itinerary (replaces raw tripName to avoid date duplication)
  {
    const subtitleCity = cityFullName(kickoff.city || "").split(",")[0].trim();
    const subtitleLabel = subtitleCity
      ? `${se(subtitleCity)} \xB0 Concierge Itinerary`
      : t("itinerary_title", lang);
    doc.setFontSize(13); doc.setFont("helvetica","normal"); doc.setTextColor(80,80,80);
    dt(subtitleLabel, ML, y + 10); y += 28;
  }
  y += 6;

  // Thin rule
  doc.setDrawColor(12,12,12); doc.setLineWidth(1.5);
  doc.line(ML, y, ML + 60, y); doc.setLineWidth(0.5); y += 22;

  // Lookup concierge phone from CONCIERGE_LIST
  const conciergePhone = (() => {
    const name = cl(kickoff.assignedConciergeName || kickoff.assignedConcierge || "");
    if (!name) return "";
    const found = CONCIERGE_LIST.find(c => c.name === name);
    return found?.phone || cl(kickoff.mainContact || "");
  })();

  // Build WhatsApp URL from concierge phone
  const waDigits = conciergePhone.replace(/[^0-9]/g, "");
  const waUrl    = waDigits ? `https://wa.me/${waDigits}` : null;

  // Build accommodation URL (Airbnb / Booking link if concierge set one)
  const accomUrl = cl(kickoff.accommodationUrl || "");

  // Detect multi-city trip
  const cityRaw   = cl(kickoff.city || "");
  const cityParts3 = cityRaw.split(",").map(s => s.trim()).filter(Boolean);
  const is2Cities = cityParts3.length >= 2;
  const is3Cities = cityParts3.length >= 3;
  const city1Code = normCityCode(cityParts3[0] || "");
  const city2Code = normCityCode(cityParts3[1] || "");
  const city3Code = normCityCode(cityParts3[2] || "");
  const city1Name = cityFullName(city1Code);
  const city2Name = cityFullName(city2Code);
  const city3Name = cityFullName(city3Code);

  // Info rows — each: { label, val, url?, sub? }
  const guestsVal = (() => { const raw = cl(kickoff.groupSize||""); if (!raw) return ""; if (/[a-zA-Z\(\)]/.test(raw)) return raw; const n = parseInt(raw)||0; if (!n) return raw; return `${n} ${n===1 ? t("person_singular",lang) : t("person_plural",lang)}`; })();
  const infoRows = [
    // Destination
    { label: t("field_destination", lang), val: cityFullName(kickoff.city) || "" },
    { label: t("field_guests", lang),      val: guestsVal },
    // City 1 dates
    ...(is2Cities ? [{ label: t("field_arrival",lang) + ` — ${city1Name}`,   val: fmtDate(kickoff.arrivalDate) }] :
                   [{ label: t("field_arrival",lang),                          val: fmtDate(kickoff.arrivalDate) }]),
    ...(is2Cities ? [{ label: t("field_departure",lang) + ` — ${city1Name}`, val: fmtDate(kickoff.arrivalDate2 || kickoff.departureDate) }] :
                   [{ label: t("field_departure",lang),                        val: fmtDate(kickoff.departureDate) }]),
    // City 1 accommodation
    { label: is2Cities ? `${t("field_accommodation",lang)} — ${city1Name}` : t("field_accommodation",lang),
      val: cl(kickoff.accommodationName || ""), sub: cl(kickoff.barrio || "") },
    { label: t("field_address",lang), val: cl(kickoff.accommodationAddr || ""), url: accomUrl || null },
    // City 2 dates & accommodation (only for multi-city trips)
    ...(is2Cities && kickoff.arrivalDate2 ? [
      { label: t("field_arrival",lang)   + ` — ${city2Name}`, val: fmtDate(kickoff.arrivalDate2) },
      { label: t("field_departure",lang) + ` — ${city2Name}`, val: fmtDate(kickoff.departureDate2 || kickoff.arrivalDate3) },
      { label: `${t("field_accommodation",lang)} — ${city2Name}`,
        val: cl(kickoff.accommodationName2 || ""), sub: cl(kickoff.barrio2 || "") },
      ...(kickoff.accommodationAddr2 ? [{ label: `${t("field_address",lang)} — ${city2Name}`,
        val: cl(kickoff.accommodationAddr2 || ""), url: cl(kickoff.accommodationUrl2 || "") || null }] : []),
    ] : []),
    // City 3 dates & accommodation (only for 3-city trips)
    ...(is3Cities && kickoff.arrivalDate3 ? [
      { label: t("field_arrival",lang)   + ` — ${city3Name}`, val: fmtDate(kickoff.arrivalDate3) },
      { label: t("field_departure",lang) + ` — ${city3Name}`, val: fmtDate(kickoff.departureDate3 || kickoff.departureDate2) },
      { label: `${t("field_accommodation",lang)} — ${city3Name}`,
        val: cl(kickoff.accommodationName3 || ""), sub: cl(kickoff.barrio3 || "") },
      ...(kickoff.accommodationAddr3 ? [{ label: `${t("field_address",lang)} — ${city3Name}`,
        val: cl(kickoff.accommodationAddr3 || ""), url: cl(kickoff.accommodationUrl3 || "") || null }] : []),
    ] : []),
    // Concierge
    { label: "Concierge",                       val: cl(kickoff.assignedConciergeName || kickoff.assignedConcierge || ""), sub: cl(kickoff.conciergeTitle || "") },
    { label: "WhatsApp Concierge",              val: conciergePhone, url: waUrl },
    { label: t("field_whatsapp",lang),          val: cl(kickoff.guestContact || "") },
  ].filter(r => r.val);

  infoRows.forEach(({ label, val, url, sub }) => {
    doc.setFontSize(8.5); doc.setFont("helvetica","normal"); doc.setTextColor(80,80,80);
    dt(se(label).toUpperCase(), ML, y);
    doc.setFontSize(12); doc.setFont("helvetica","normal");
    if (url) {
      doc.setTextColor(30, 100, 200);
      dtLink(val, ML + 100, y, url);
    } else {
      doc.setTextColor(15, 15, 15);
      dt(se(val), ML + 100, y);
    }
    if (sub) {
      doc.setFontSize(8.5); doc.setFont("helvetica","normal"); doc.setTextColor(100,100,100);
      dt(se(sub), ML + 100, y + 9);
      y += 9;
    }
    y += 20;
  });

  // Property photo (city 1)
  if (accomPhotoB64) {
    try {
      checkY(150);
      const imgW = TW, imgH = 140;
      doc.addImage(accomPhotoB64, "JPEG", ML, y, imgW, imgH);
      y += imgH + 10;
    } catch(e) {}
  }
  // Property photo (city 2)
  if (accomPhotoB64_2) {
    try {
      checkY(150);
      const imgW = TW, imgH = 140;
      doc.addImage(accomPhotoB64_2, "JPEG", ML, y, imgW, imgH);
      y += imgH + 10;
    } catch(e) {}
  }

  // Concierge summary / free-text block (supports TITLE, - bullet, paragraph)
  if (kickoff.conciergeSummary) {
    y += 12;
    doc.setDrawColor(230,230,230); doc.line(ML, y, MR, y); y += 16;
    doc.setFontSize(7.5); doc.setFont("helvetica","bold"); doc.setTextColor(90,90,90);
    dt(t("concierge_notes", lang), ML, y); y += 14;

    const rawLines = cl(kickoff.conciergeSummary).split("\n");
    rawLines.forEach(raw => {
      const line = raw.trim();
      if (!line) { y += 5; return; } // blank line = spacing

      const isTitle  = line === line.toUpperCase() && line.length > 2 && !/^-/.test(line);
      const isBullet = /^[-*•]/.test(line);

      if (isTitle) {
        y += 4;
        doc.setFontSize(8); doc.setFont("helvetica","bold"); doc.setTextColor(40,40,40);
        dt(se(line), ML, y); y += 12;
      } else if (isBullet) {
        const text = line.replace(/^[-*•]\s*/, "");
        const wrapped = sts(se(text), TW - 8);
        doc.setFontSize(9); doc.setFont("helvetica","normal"); doc.setTextColor(50,50,50);
        dt(se("-"), ML, y);
        wrapped.forEach((wl, i) => { dt(wl, ML + 8, y); y += 12; });
      } else {
        const wrapped = sts(se(line), TW);
        doc.setFontSize(9); doc.setFont("helvetica","normal"); doc.setTextColor(50,50,50);
        wrapped.forEach(wl => { dt(wl, ML, y); y += 12; });
      }
    });
  }

  // ── Order links section on cover ────────────────────────────
  y += 14;
  doc.setDrawColor(220,220,220); doc.setLineWidth(0.5); doc.line(ML, y, MR, y); y += 14;

  const BASE = "https://twotravelvip.com";
  const kid  = cl(kickoff.id);
  const gn   = encodeURIComponent(cl(kickoff.guestName));
  const ad   = encodeURIComponent(cl(kickoff.arrivalDate));
  const dd   = encodeURIComponent(cl(kickoff.departureDate));

  // Check-in Form — shown first if set
  if (checkInUrl) {
    doc.setFontSize(10); doc.setFont("helvetica","bold"); doc.setTextColor(30,30,30);
    dt(t("pre_checkin_form", lang), ML, y); y += 13;
    doc.setFontSize(9); doc.setFont("helvetica","normal"); doc.setTextColor(70,70,70);
    dt(lang === "es"
      ? "Completa tu formulario de pre-llegada antes de tu viaje."
      : "Complete your pre-arrival check-in form before your trip.", ML, y); y += 12;
    doc.setTextColor(30,100,200);
    const shortCheckIn = checkInUrl.replace(/^https?:\/\//, "").slice(0, 60);
    dtLink(shortCheckIn, ML, y, checkInUrl); y += 16;
  }

  // City flags (computed once for this trip)
  const isCdmxTrip = (kickoff.city || kickoff.destination || "").split(",").map(c => normCityCode(c)).some(c => c === "CDMX" || c === "MEX");

  // Drinks (not shown for Mexico City itineraries)
  if (!isCdmxTrip) {
  const drinksUrl     = `${BASE}/d/${kid}`;
  const drinksDisplay = `twotravelvip.com/d/${kid}`;
  doc.setFontSize(8); doc.setFont("helvetica","bold"); doc.setTextColor(40,40,40);
  dt(t("drink_order", lang), ML, y); y += 11;
  doc.setFontSize(7.5); doc.setFont("helvetica","normal"); doc.setTextColor(80,80,80);
  dt(lang === "es"
    ? "Selecciona y presupuesta tus bebidas para la casa y el bote."
    : "Select and budget your drinks for both the house and the boat.", ML, y); y += 10;
  doc.setTextColor(30,100,200);
  dtLink(drinksDisplay, ML, y, drinksUrl); y += 14;
  }

  // Groceries
  const grocUrl     = `${BASE}/g/${kid}`;
  const grocDisplay = `twotravelvip.com/g/${kid}`;
  doc.setFontSize(8); doc.setFont("helvetica","bold"); doc.setTextColor(40,40,40);
  dt(t("groceries_order", lang), ML, y); y += 11;
  doc.setFontSize(7.5); doc.setFont("helvetica","normal"); doc.setTextColor(80,80,80);
  dt(lang === "es"
    ? "Personaliza tu lista de mercado con snacks y esenciales."
    : "Customize your grocery list with snacks and breakfast essentials.", ML, y); y += 10;
  doc.setTextColor(30,100,200);
  dtLink(grocDisplay, ML, y, grocUrl); y += 14;

  // Breakfast (CTG only — shown when any selected city is CTG, never for CDMX-only trips)
  const cityCode = normCityCode((kickoff.city || kickoff.destination || "").split(",")[0]);
  const allCityCodes = (kickoff.city || kickoff.destination || "").split(",").map(c => normCityCode(c));
  const isCtg = allCityCodes.some(c => c === "CTG");
  if (isCtg) {
    const gs   = parseInt(cl(kickoff.groupSize)) || 1;
    const tier = gs <= 5 ? "1-5" : gs <= 10 ? "6-10" : "11-20";
    const bfUrl     = `${BASE}/b/${kid}`;
    const bfDisplay = `twotravelvip.com/b/${kid}`;
    doc.setFontSize(8); doc.setFont("helvetica","bold"); doc.setTextColor(40,40,40);
    dt(t("breakfast_order", lang), ML, y); y += 11;
    doc.setFontSize(7.5); doc.setFont("helvetica","normal"); doc.setTextColor(80,80,80);
    dt(lang === "es"
      ? "Elige tu menú de desayuno para toda la estadía."
      : "Choose your breakfast menu for your entire stay.", ML, y); y += 10;
    doc.setTextColor(30,100,200);
    dtLink(bfDisplay, ML, y, bfUrl); y += 14;
  }

  // Welcome guide
  y += 4;
  doc.setFontSize(8); doc.setFont("helvetica","bold"); doc.setTextColor(40,40,40);
  dt(t("welcome_guide", lang), ML, y); y += 11;
  doc.setFont("helvetica","normal"); doc.setTextColor(30,100,200);
  dtLink("Two Travel Welcome Guide", ML, y, "https://drive.google.com/file/d/1-FMeJcmJUVz-9ULTXt6-7eIi_lGa0Y2X/view?usp=sharing");
  y += 18;

  // Cover footer
  doc.setFontSize(8); doc.setFont("helvetica","normal"); doc.setTextColor(150,150,150);
  dt("Two Travel · twotravelvip.com", PW/2, PH - 22, { align:"center" });

  // ── PRE-TRIP CONTENT PAGE ───────────────────────────────────
  // City guide links — keyed by city code (uppercase, trimmed)
  const CITY_GUIDE_LINKS = {
    CTG: {
      es: [{ label: "Guía de Cartagena (PDF)", url: "https://two.travel/ctg-guide.pdf" }],
      en: [{ label: "Cartagena City Guide (PDF)", url: "https://two.travel/ctg-guide.pdf" }],
    },
    MDE: {
      es: [
        { label: "Medellín — ATM", url: "https://maps.app.goo.gl/e1zPvaZC59aCKqnG8" },
        { label: "Medellín — Desayunos, Brunch y Panaderías", url: "https://maps.app.goo.gl/FqbNbEmvraEn3E5b8" },
        { label: "Medellín — Restaurantes tranquilos", url: "https://maps.app.goo.gl/DSZC742DyFKXZawx7" },
        { label: "Medellín — Bares de cócteles", url: "https://maps.app.goo.gl/UTt4xCv6yfBoksj58" },
        { label: "Medellín — Clubs nocturnos locales", url: "https://maps.app.goo.gl/WhpQrEt5qpvji4mN9" },
        { label: "Medellín — Clubs nocturnos", url: "https://maps.app.goo.gl/FTpmnaKcKb7GtJxT6" },
        { label: "Medellín — Clubs Bachelor Only", url: "https://maps.app.goo.gl/XKynyUERJpUVdKWz6" },
        { label: "Medellín — Rooftops", url: "https://maps.app.goo.gl/ENkrm9fNNVUnWNWL8" },
        { label: "Medellín — Restaurantes elegantes", url: "https://maps.app.goo.gl/6nUNVL9iyUvVHJ4z9" },
        { label: "Medellín — Restaurantes vegetarianos", url: "https://maps.app.goo.gl/BE1g6j9Wve3uJBdb8" },
        { label: "Medellín — Bares LGBT", url: "https://maps.app.goo.gl/197Zx5gHHDNMuNmd7" },
        { label: "Medellín — Centros comerciales", url: "https://maps.app.goo.gl/py9zWU1eQoFXgBCy6" },
        { label: "Medellín — Farmacias 24/7", url: "https://maps.app.goo.gl/Q45XVrX5YUs5GrX7A" },
        { label: "Medellín — Emergencias", url: "https://maps.app.goo.gl/p3ra3bxP3NjXK5kr7" },
      ],
      en: [
        { label: "Medellín — ATM", url: "https://maps.app.goo.gl/e1zPvaZC59aCKqnG8" },
        { label: "Medellín — Breakfast, Brunch & Bakeries", url: "https://maps.app.goo.gl/FqbNbEmvraEn3E5b8" },
        { label: "Medellín — Chill Restaurants", url: "https://maps.app.goo.gl/DSZC742DyFKXZawx7" },
        { label: "Medellín — Cocktail Bars", url: "https://maps.app.goo.gl/UTt4xCv6yfBoksj58" },
        { label: "Medellín — Local Night Clubs", url: "https://maps.app.goo.gl/WhpQrEt5qpvji4mN9" },
        { label: "Medellín — Night Clubs", url: "https://maps.app.goo.gl/FTpmnaKcKb7GtJxT6" },
        { label: "Medellín — Bachelor Only Clubs", url: "https://maps.app.goo.gl/XKynyUERJpUVdKWz6" },
        { label: "Medellín — Rooftops", url: "https://maps.app.goo.gl/ENkrm9fNNVUnWNWL8" },
        { label: "Medellín — Stylish Dinner Spots", url: "https://maps.app.goo.gl/6nUNVL9iyUvVHJ4z9" },
        { label: "Medellín — Vegetarian Restaurants", url: "https://maps.app.goo.gl/BE1g6j9Wve3uJBdb8" },
        { label: "Medellín — Gay Bars & LGBT", url: "https://maps.app.goo.gl/197Zx5gHHDNMuNmd7" },
        { label: "Medellín — Malls", url: "https://maps.app.goo.gl/py9zWU1eQoFXgBCy6" },
        { label: "Medellín — Pharmacies 24/7", url: "https://maps.app.goo.gl/Q45XVrX5YUs5GrX7A" },
        { label: "Medellín — Emergencies", url: "https://maps.app.goo.gl/p3ra3bxP3NjXK5kr7" },
      ],
    },
    CDMX: {
      es: [
        { label: "Ciudad de México — Cafés y Brunch", url: "https://maps.app.goo.gl/QE7KjgsbQs465gGD6" },
        { label: "Ciudad de México — Clubs y Vida Nocturna", url: "https://maps.app.goo.gl/3vEz61eXSasskU5U8" },
        { label: "Ciudad de México — Taquerías", url: "https://maps.app.goo.gl/z7a3PiwWMKCugSy56" },
        { label: "Ciudad de México — Restaurantes", url: "https://maps.app.goo.gl/c2zcnoTwm5PuVY2MA" },
        { label: "Ciudad de México — Bares", url: "https://maps.app.goo.gl/PcWvp1N5LqdZSrfa9" },
        { label: "Ciudad de México — Qué hacer", url: "https://maps.app.goo.gl/seaarwDu1TgMRFvD8" },
      ],
      en: [
        { label: "Mexico City — Cafes and Brunch", url: "https://maps.app.goo.gl/QE7KjgsbQs465gGD6" },
        { label: "Mexico City — Clubs & Nightlife", url: "https://maps.app.goo.gl/3vEz61eXSasskU5U8" },
        { label: "Mexico City — Taquerías", url: "https://maps.app.goo.gl/z7a3PiwWMKCugSy56" },
        { label: "Mexico City — Restaurants", url: "https://maps.app.goo.gl/c2zcnoTwm5PuVY2MA" },
        { label: "Mexico City — Bars", url: "https://maps.app.goo.gl/PcWvp1N5LqdZSrfa9" },
        { label: "Mexico City — Things to do", url: "https://maps.app.goo.gl/seaarwDu1TgMRFvD8" },
      ],
    },
  };
  // Build dynamic city guide lines for all selected cities
  const selectedCityCodes = (kickoff.city || "").split(",").map(c => normCityCode(c)).filter(Boolean);
  const cityGuideLines = selectedCityCodes.flatMap(code => {
    const entry = CITY_GUIDE_LINKS[code];
    if (!entry) return [];
    const links = lang === "es" ? entry.es : entry.en;
    return links.map(l => `${l.label}: ${l.url}`);
  });

  const autoPreTrip = lang === "es"
    ? [
        `ANTES DE TU LLEGADA`,
        "",
        `Por favor revisa esto antes de tu llegada. Tiene informacion util para tu viaje.`,
        "",
        ...(checkInUrl ? [`Formulario de Pre Check-in: ${checkInUrl}`] : []),
        ...(isCdmxTrip ? [] : [`Calculadora de bebidas: https://two.travel/drinks`]),
        ...cityGuideLines,
        `WhatsApp Concierge: https://wa.me/573001234567`,
        "",
        `PROMO`,
        "",
        `Comparte como es viajar con Two Travel y obtén descuentos en tus experiencias. Síguenos @twotravelconcierge en Instagram y @twotravelvip en TikTok.`,
        "",
        `Nota: La publicación debe hacerse durante la estadía. Se requiere un tag por persona. Para servicios grupales todos los miembros deben participar.`,
      ]
    : [
        `BEFORE YOUR ARRIVAL`,
        "",
        `Please take a look at this before your arrival. It has some helpful info for your trip.`,
        "",
        ...(checkInUrl ? [`Pre Check-in Form: ${checkInUrl}`] : []),
        ...(isCdmxTrip ? [] : [`Drink Calculator: https://two.travel/drinks`]),
        ...cityGuideLines,
        `WhatsApp Concierge: https://wa.me/573001234567`,
        "",
        `PROMO`,
        "",
        `Show everyone how amazing it is to travel with Two Travel's concierge service and get discounts on your experiences. Follow us @twotravelconcierge on Instagram and @twotravelvip on TikTok.`,
        "",
        `Note: The post must be made during your stay. One tag per person required to redeem. For group services all members must participate for the discount to apply.`,
      ];

  newPage();
  doc.setFontSize(11); doc.setFont("helvetica","bold"); doc.setTextColor(12,12,12);
  doc.setDrawColor(12,12,12); doc.setLineWidth(1.2);
  doc.line(ML, y, ML + 50, y); doc.setLineWidth(0.5); y += 16;

  autoPreTrip.forEach(line => {
    const l = cl(line);
    if (!l) { checkY(8); y += 6; return; }
    checkY(14);
    const isLink = l.includes(": http") || l.startsWith("http");
    if (isLink) {
      doc.setFontSize(9); doc.setFont("helvetica","normal"); doc.setTextColor(30,100,200);
    } else if (l.toUpperCase() === l && l.length < 60) {
      doc.setFontSize(10); doc.setFont("helvetica","bold"); doc.setTextColor(12,12,12);
      y += 4;
    } else {
      doc.setFontSize(9); doc.setFont("helvetica","normal"); doc.setTextColor(40,40,40);
    }
    const wrapped = sts(se(l), TW);
    wrapped.forEach(wl => { checkY(13); dt(wl, ML, y); y += 13; });
  });

  // ── DAY PAGES ───────────────────────────────────────────────
  orderedDays.forEach(({ label, title }) => {
    const parseTime = (t) => {
      if (!t) return 9999;
      // "HH:MM" (24h from time input) or "H:MM AM/PM"
      const m24 = t.match(/^(\d{1,2}):(\d{2})$/);
      if (m24) return parseInt(m24[1]) * 60 + parseInt(m24[2]);
      const m12 = t.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)/i);
      if (m12) {
        let h = parseInt(m12[1]);
        if (m12[3].toUpperCase() === "PM" && h !== 12) h += 12;
        if (m12[3].toUpperCase() === "AM" && h === 12) h = 0;
        return h * 60 + parseInt(m12[2]);
      }
      return 9999;
    };
    const catPri = (cat) => {
      const c = String(cat || "").toLowerCase();
      if (c.includes("transport")) return 0;
      if (c.includes("service"))   return 2;
      return 1;
    };
    const items = (rawMap.get(label) || []).sort((a, b) => {
      if (a.sort !== b.sort) return a.sort - b.sort;
      const ta = parseTime(a.time), tb = parseTime(b.time);
      const pa = catPri(a.category), pb = catPri(b.category);
      if (ta < 9999 && tb < 9999) return ta - tb;
      if (pa !== pb) return pa - pb;
      if (ta < 9999) return -1;
      if (tb < 9999) return 1;
      return 0;
    });
    if (!items.length) return;

    newPage();

    // Day header band
    const bandH = title ? 36 : 26;
    doc.setFillColor(30,30,30);
    doc.rect(ML - 12, y - 14, TW + 24, bandH, "F");
    doc.setFontSize(13); doc.setFont("helvetica","bold"); doc.setTextColor(255,255,255);
    dt(label, ML, y);
    if (title) {
      doc.setFontSize(10); doc.setFont("helvetica","normal"); doc.setTextColor(200,200,200);
      const titleLines = sts(cl(title), TW);
      dt(titleLines[0], ML, y + 14);
      y += 14;
    }
    y += 24;

    items.forEach((item, itemIdx) => {
      // Estimate height needed
      const descLines = item.description
        ? sts(item.description.replace(/\n+/g," "), TW - 12).slice(0,3)
        : [];
      const hlCount = Math.min((item.highlights || []).length, 4);
      const need = 18 + (item.location ? 14 : 0) + descLines.length * 12 + hlCount * 12 + 16;
      checkY(need);

      // Time badge (amber pill) + Name
      if (item.time) {
        const timeLabel = lang === "es" ? "Hora de Colombia" : "Colombia Standard Time";
        const tStr = se(`${item.time}  ·  ${timeLabel}`);
        const scaleFactor = doc.internal.scaleFactor;
        const tw = doc.getStringUnitWidth(tStr) * 8 / scaleFactor;
        doc.setFillColor(254, 243, 199);
        doc.roundedRect(ML - 3, y - 7, tw + 6, 10, 2, 2, "F");
        doc.setFontSize(8); doc.setFont("helvetica","bold"); doc.setTextColor(146, 64, 14);
        dt(tStr, ML, y);
        y += 13;
      }
      doc.setFontSize(12.5); doc.setFont("helvetica","bold"); doc.setTextColor(10,10,10);
      dt(se(item.name), ML, y); y += 17;

      // Price (deposit amount) — show COP price when set, tier-aware
      const itemPriceCop = Number(item.priceOverride_cop || getItemPrice(item, kickoff.clientType) || 0);
      if (itemPriceCop > 0) {
        const paxCount = Number(item.pax || 1);
        const isPerPerson = String(item.priceUnit || "").toLowerCase().includes("person");
        const priceStr = isPerPerson && paxCount > 1
          ? `${new Intl.NumberFormat("es-CO").format(itemPriceCop)} × ${paxCount} pers = ${new Intl.NumberFormat("es-CO").format(itemPriceCop * paxCount)} COP`
          : `${new Intl.NumberFormat("es-CO").format(itemPriceCop)} COP`;
        doc.setFontSize(8); doc.setFont("helvetica","normal"); doc.setTextColor(100,100,100);
        dt(priceStr, ML, y); y += 12;
      }

      // Confirmation status — show badge only when explicitly confirmed (true), skip when recommendation (false/undefined)
      if (item.confirmed === true) {
        const confBy = item.confirmation ? ` · ${cl(item.confirmation)}` : "";
        const badge = (lang === "es" ? "CONFIRMADO" : "CONFIRMED") + se(confBy);
        doc.setFillColor(230, 245, 235);
        doc.setDrawColor(60, 150, 90);
        doc.setLineWidth(0.5);
        const bw = doc.getStringUnitWidth(badge) * 7.5 / doc.internal.scaleFactor + 10;
        doc.roundedRect(ML, y - 7, bw, 10, 2, 2, "FD");
        doc.setFontSize(7.5); doc.setFont("helvetica","bold"); doc.setTextColor(40, 130, 70);
        dt(badge, ML + 5, y); y += 14;
      }

      // Location
      if (item.location) {
        doc.setFontSize(10); doc.setFont("helvetica","normal"); doc.setTextColor(90,90,90);
        dt(se(item.location), ML + 2, y); y += 14;
      }

      // Description (max 3 lines)
      descLines.forEach(line => {
        checkY(14);
        doc.setFontSize(10.5); doc.setFont("helvetica","normal"); doc.setTextColor(40,40,40);
        dt(line, ML + 4, y); y += 14;
      });


      y += 10;
      // Divider between services (not after last)
      if (itemIdx < items.length - 1 && y < PH - 60) {
        doc.setDrawColor(235,235,235); doc.setLineWidth(0.4);
        doc.line(ML, y, MR, y); y += 9;
      }
    });
  });

  // ── FREE NOTES BLOCK (pdfNotes) ────────────────────────────
  const pdfNotesText = cl(kickoff.pdfNotes || "");
  if (pdfNotesText) {
    newPage();
    pdfNotesText.split("\n").forEach(line => {
      const l = se(cl(line));
      if (!l) { checkY(8); y += 6; return; }
      checkY(14);
      if (l.toUpperCase() === l && l.length < 80) {
        doc.setFontSize(8); doc.setFont("helvetica","bold"); doc.setTextColor(40,40,40);
        y += 4;
        dt(l, ML, y); y += 14;
      } else if (l.startsWith("- ") || l.startsWith("• ")) {
        const content = l.replace(/^[-•]\s+/, "");
        const wrapped = sts("· " + se(content), TW - 8);
        doc.setFontSize(9); doc.setFont("helvetica","normal"); doc.setTextColor(50,50,50);
        wrapped.forEach(wl => { checkY(13); dt(wl, ML + 4, y); y += 13; });
      } else {
        const wrapped = sts(l, TW);
        doc.setFontSize(9); doc.setFont("helvetica","normal"); doc.setTextColor(40,40,40);
        wrapped.forEach(wl => { checkY(13); dt(wl, ML, y); y += 13; });
      }
    });
  }

  // ── STATIC PAGE: REVIEWS & SOCIAL MEDIA ────────────────────────
  newPage();
  // Dark header band
  doc.setFillColor(10,10,10);
  doc.rect(0, 36, PW, 3, "F");
  y = 100;
  doc.setFontSize(7.5); doc.setFont("helvetica","normal"); doc.setTextColor(154,125,82);
  dt("THANK YOU", ML, y); y += 20;
  doc.setFontSize(28); doc.setFont("helvetica","bold"); doc.setTextColor(12,12,12);
  dt("Share your", ML, y); y += 36;
  dt("experience.", ML, y); y += 50;
  doc.setDrawColor(12,12,12); doc.setLineWidth(1.5);
  doc.line(ML, y, ML + 60, y); doc.setLineWidth(0.5); y += 28;
  doc.setFontSize(11); doc.setFont("helvetica","normal"); doc.setTextColor(60,60,60);
  const thankLines = sts(
    se(lang === "es"
      ? "Fue un placer acompa\xF1arte en este viaje. Si disfrutaste la experiencia, nos encantaria que la compartieras con el mundo."
      : "It was our pleasure to accompany you on this trip. If you enjoyed the experience, we would love for you to share it with the world."),
    TW
  );
  thankLines.forEach(l => { dt(l, ML, y); y += 16; });
  y += 24;
  // Social
  doc.setFontSize(8); doc.setFont("helvetica","bold"); doc.setTextColor(120,120,120);
  dt("INSTAGRAM", ML, y); y += 14;
  doc.setFontSize(14); doc.setFont("helvetica","bold"); doc.setTextColor(12,12,12);
  dt("@twotravelvip", ML, y); y += 32;
  doc.setFontSize(8); doc.setFont("helvetica","bold"); doc.setTextColor(120,120,120);
  dt("WEBSITE", ML, y); y += 14;
  doc.setFontSize(14); doc.setFont("helvetica","bold"); doc.setTextColor(12,12,12);
  dtLink("twotravelvip.com", ML, y, "https://twotravelvip.com"); y += 32;
  // Review CTA
  doc.setFillColor(247,244,239);
  const boxY = y; y += 8;
  doc.setFontSize(8.5); doc.setFont("helvetica","bold"); doc.setTextColor(80,80,80);
  dt(lang === "es" ? "DEJANOS UNA RESENA" : "LEAVE US A REVIEW", ML + 16, y); y += 14;
  doc.setFontSize(9); doc.setFont("helvetica","normal"); doc.setTextColor(60,60,60);
  const ctaLines = sts(
    se(lang === "es"
      ? "Tu opini\xF3n nos ayuda a seguir mejorando y a llegar a m\xE1s viajeros. \xA1Gracias por confiar en nosotros!"
      : "Your feedback helps us improve and reach more travelers. Thank you for trusting us!"),
    TW - 32
  );
  ctaLines.forEach(l => { dt(l, ML + 16, y); y += 14; });
  y += 16;
  doc.setFillColor(247,244,239);
  doc.roundedRect(ML, boxY, TW, y - boxY, 4, 4, "F");
  // Re-draw text on top of fill (jsPDF fills cover text; redraw needed)
  doc.setFontSize(8.5); doc.setFont("helvetica","bold"); doc.setTextColor(80,80,80);
  dt(lang === "es" ? "DEJANOS UNA RESENA" : "LEAVE US A REVIEW", ML + 16, boxY + 8);
  doc.setFontSize(9); doc.setFont("helvetica","normal"); doc.setTextColor(60,60,60);
  let ry2 = boxY + 22;
  ctaLines.forEach(l => { dt(l, ML + 16, ry2); ry2 += 14; });

  // ── STATIC PAGE: CITY GUIDE ──────────────────────────────────
  newPage();
  const guideCityCode = normCityCode((kickoff.city || "").split(",")[0]);
  const guideCity = cityFullName(guideCityCode) || (kickoff.city || "").split(",")[0].trim();
  y = 100;
  doc.setFontSize(7.5); doc.setFont("helvetica","normal"); doc.setTextColor(154,125,82);
  dt(lang === "es" ? "GUIA DE VIAJE" : "CITY GUIDE", ML, y); y += 20;
  doc.setFontSize(26); doc.setFont("helvetica","bold"); doc.setTextColor(12,12,12);
  dt(se(guideCity || guideCityCode), ML, y); y += 40;
  doc.setDrawColor(12,12,12); doc.setLineWidth(1.5);
  doc.line(ML, y, ML + 60, y); doc.setLineWidth(0.5); y += 28;

  const cityGuideData = {
    CTG: {
      sections: [
        { title: lang === "es" ? "Barrios a explorar" : "Neighborhoods to explore",
          body: lang === "es"
            ? "El Centro Hist\xF3rico es el coraz\xF3n de la ciudad, con plazas coloniales y calles empedradas. Getseman\xED es el barrio bohemio lleno de arte urbano, caf\xE9s y vida nocturna. Bocagrande ofrece playas y restaurantes frente al mar."
            : "The Historic Center is the heart of the city with colonial squares and cobblestone streets. Getsemani is the bohemian neighborhood full of street art, cafes and nightlife. Bocagrande offers beaches and seaside restaurants." },
        { title: lang === "es" ? "Clima y qu\xE9 llevar" : "Weather & what to pack",
          body: lang === "es"
            ? "Cartagena es tropical con temperatura promedio de 30\xB0C. Lleva ropa ligera, protector solar, repelente de insectos y c\xF3modo calzado para caminar."
            : "Cartagena is tropical with an average temperature of 30\xB0C. Pack light clothing, sunscreen, insect repellent and comfortable walking shoes." },
        { title: lang === "es" ? "Transporte local" : "Local transport",
          body: lang === "es"
            ? "Los tuk-tuks y taxis son la forma m\xE1s c\xF3moda de moverse. Para las islas, los botes salen del muelle de La Bodeguita o Muelle de Los Pegasos."
            : "Tuk-tuks and taxis are the most convenient way to get around. For the islands, boats depart from La Bodeguita or Muelle de Los Pegasos docks." },
      ],
    },
    MDE: {
      sections: [
        { title: lang === "es" ? "Barrios a explorar" : "Neighborhoods to explore",
          body: lang === "es"
            ? "El Poblado es el centro de la vida nocturna y restaurantes. Laureles tiene un ambiente m\xE1s local y tranquilo. Envigado ofrece excelente gastronom\xEDa a precios accesibles."
            : "El Poblado is the hub of nightlife and restaurants. Laureles has a more local, laid-back feel. Envigado offers excellent cuisine at accessible prices." },
        { title: lang === "es" ? "Clima y qu\xE9 llevar" : "Weather & what to pack",
          body: lang === "es"
            ? "Medell\xEDn tiene clima primaveral todo el a\xF1o (~22\xB0C). Lleva una chaqueta ligera para las noches y en caso de lluvia."
            : "Medellin enjoys spring-like weather year-round (~22\xB0C). Bring a light jacket for evenings and occasional rain." },
        { title: lang === "es" ? "Transporte local" : "Local transport",
          body: lang === "es"
            ? "El Metro y el Metrocable son seguros y eficientes. InDriver y Uber funcionan bien en toda la ciudad."
            : "The Metro and Metrocable are safe and efficient. InDriver and Uber work well throughout the city." },
      ],
    },
    CDMX: {
      sections: [
        { title: lang === "es" ? "Colonias a explorar" : "Neighborhoods to explore",
          body: lang === "es"
            ? "Polanco es el barrio de lujo con restaurantes gourmet y boutiques. Roma y Condesa tienen una vibe bohemia con cafés, galerías y parques. El Centro Histórico alberga la historia y cultura de la ciudad."
            : "Polanco is the upscale district with gourmet restaurants and boutiques. Roma and Condesa have a bohemian vibe with cafes, galleries and parks. The Historic Center holds the city's rich history and culture." },
        { title: lang === "es" ? "Clima y qué llevar" : "Weather & what to pack",
          body: lang === "es"
            ? "La Ciudad de México tiene un clima templado (~18-22°C). Las tardes pueden ser frescas y en temporada de lluvias (jun–sep) es común que llueva por las tardes. Lleva una chaqueta ligera y paraguas compacto."
            : "Mexico City has a mild climate (~18-22°C). Evenings can be cool and afternoon showers are common during rainy season (Jun–Sep). Bring a light jacket and a compact umbrella." },
        { title: lang === "es" ? "Transporte local" : "Local transport",
          body: lang === "es"
            ? "Uber funciona muy bien en toda la ciudad. El Metro es eficiente y económico. Evita taxis de la calle — siempre usa apps para mayor seguridad."
            : "Uber works great throughout the city. The Metro is efficient and affordable. Avoid street taxis — always use apps for safety." },
      ],
    },
    TUL: {
      sections: [
        { title: lang === "es" ? "Zonas a explorar" : "Areas to explore",
          body: lang === "es"
            ? "La zona hotelera de Tulum tiene las playas más exclusivas. El pueblo tiene restaurantes y vida nocturna más auténtica. Las cenotes cercanas (Gran Cenote, Dos Ojos) son imperdibles."
            : "Tulum's hotel zone has the most exclusive beaches. The town has more authentic restaurants and nightlife. Nearby cenotes (Gran Cenote, Dos Ojos) are a must-see." },
        { title: lang === "es" ? "Clima y qué llevar" : "Weather & what to pack",
          body: lang === "es"
            ? "Tulum es tropical con calor y humedad (~30°C). Lleva ropa ligera, protector solar biodegradable (obligatorio en cenotes), repelente de insectos y sandalias cómodas."
            : "Tulum is tropical with heat and humidity (~30°C). Pack light clothing, biodegradable sunscreen (required in cenotes), insect repellent and comfortable sandals." },
        { title: lang === "es" ? "Transporte local" : "Local transport",
          body: lang === "es"
            ? "Las bicicletas son el transporte más usado entre el pueblo y la zona hotelera. También hay colectivos (taxis compartidos) muy económicos y Uber funciona en la zona."
            : "Bicycles are the most popular transport between town and the hotel zone. Collectivos (shared taxis) are very affordable and Uber operates in the area." },
      ],
    },
    CAB: {
      sections: [
        { title: lang === "es" ? "Zonas a explorar" : "Areas to explore",
          body: lang === "es"
            ? "San José del Cabo tiene el centro histórico con galerías de arte. Cabo San Lucas es el polo de entretenimiento y playa. El Corredor conecta ambas zonas con hoteles y restaurantes de lujo."
            : "San José del Cabo has a historic art district. Cabo San Lucas is the entertainment and beach hub. The Corridor connects both with luxury hotels and restaurants." },
        { title: lang === "es" ? "Clima y qué llevar" : "Weather & what to pack",
          body: lang === "es"
            ? "Los Cabos tiene clima árido y soleado casi todo el año (~27-32°C). Lleva protector solar, ropa ligera y algo para protegerte del viento en el mar."
            : "Los Cabos has a dry, sunny climate almost year-round (~27-32°C). Pack sunscreen, light clothing and something for the ocean breeze." },
        { title: lang === "es" ? "Transporte local" : "Local transport",
          body: lang === "es"
            ? "Uber está disponible en Los Cabos. También hay taxis autorizados del hotel y servicios privados de traslado. Alquilar un auto es una buena opción para moverse entre San José y Cabo."
            : "Uber is available in Los Cabos. There are also authorized hotel taxis and private transfer services. Renting a car is a good option to move between San José and Cabo." },
      ],
    },
    BOG: {
      sections: [
        { title: lang === "es" ? "Barrios a explorar" : "Neighborhoods to explore",
          body: lang === "es"
            ? "La Candelaria es el corazón histórico con museos y arquitectura colonial. Usaquén tiene mercados artesanales y restaurantes. El Parque 93 y la Zona Rosa son el centro gastronómico y de entretenimiento."
            : "La Candelaria is the historic heart with museums and colonial architecture. Usaquén has craft markets and restaurants. Parque 93 and Zona Rosa are the culinary and entertainment center." },
        { title: lang === "es" ? "Clima y qué llevar" : "Weather & what to pack",
          body: lang === "es"
            ? "Bogotá está a 2.600 metros de altitud con clima fresco (~14-18°C). Lleva capas, una chaqueta abrigada y paraguas — puede llover a cualquier hora. El sol pega fuerte al mediodía."
            : "Bogotá sits at 2,600m altitude with cool weather (~14-18°C). Layer up, bring a warm jacket and an umbrella — it can rain at any time. The midday sun is strong." },
        { title: lang === "es" ? "Transporte local" : "Local transport",
          body: lang === "es"
            ? "Uber e InDriver son las mejores opciones. El TransMilenio (bus rápido) es económico pero puede ser muy concurrido. Evita taxis de la calle en zonas turísticas."
            : "Uber and InDriver are the best options. TransMilenio (rapid bus) is affordable but can be very crowded. Avoid street taxis in tourist areas." },
      ],
    },
  };
  const guideSections = (cityGuideData[guideCityCode] || {}).sections || [
    { title: lang === "es" ? "Explora la ciudad" : "Explore the city",
      body: lang === "es"
        ? "Tu concierge est\xE1 disponible para recomendarte los mejores lugares, restaurantes y actividades adaptados a tus intereses."
        : "Your concierge is available to recommend the best places, restaurants and activities tailored to your interests." },
    { title: lang === "es" ? "Consejos generales" : "General tips",
      body: lang === "es"
        ? "Lleva siempre efectivo local para mercados y lugares peque\xF1os. Mant\xE9n tu pasaporte y documentos en un lugar seguro."
        : "Always carry local cash for markets and small venues. Keep your passport and documents in a safe place." },
  ];
  guideSections.forEach(({ title, body }) => {
    checkY(80);
    doc.setFontSize(10); doc.setFont("helvetica","bold"); doc.setTextColor(30,30,30);
    dt(se(title), ML, y); y += 16;
    const bodyLines = sts(se(body), TW);
    doc.setFontSize(10); doc.setFont("helvetica","normal"); doc.setTextColor(60,60,60);
    bodyLines.forEach(l => { checkY(14); dt(l, ML, y); y += 14; });
    y += 20;
  });
  // Footer contact
  checkY(40);
  doc.setFontSize(8.5); doc.setFont("helvetica","normal"); doc.setTextColor(140,100,50);
  dt(lang === "es" ? "Cualquier consulta, escr\xEDbenos:" : "For any questions, reach out to us:", ML, y); y += 14;
  doc.setFontSize(9); doc.setFont("helvetica","bold"); doc.setTextColor(12,12,12);
  dt("twotravelvip.com  ·  @twotravelvip", ML, y);

  // Page footers
  const totalPages = doc.getNumberOfPages();
  for (let p = 2; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFontSize(8); doc.setFont("helvetica","normal"); doc.setTextColor(200,200,200);
    dt("Two Travel · twotravelvip.com", PW/2, PH - 22, { align:"center" });
  }

  // ── MACHINE-READABLE BILLING PAGE (last, hidden from client) ─
  doc.addPage();
  let dy = 40;
  const dln = (n = 16) => { dy += n; };
  doc.setFontSize(7); doc.setFont("helvetica","bold"); doc.setTextColor(210,210,210);
  dt("BILLING DATA — DO NOT EDIT", ML, dy); dln();
  doc.setFont("helvetica","normal"); doc.setTextColor(80,80,80);

  [
    `[1A][${cleanTag(kickoff.guestName)}]`,
    `[2A][${cleanTag(kickoff.email || kickoff.guestEmail || kickoff.guestContact || "")}]`,
    `[3A][${fmtIso(kickoff.arrivalDate)}]`,
    `[4A][${fmtIso(kickoff.departureDate)}]`,
    `[CIUDAD][${cleanTag(cityFullName(kickoff.city))}]`,
  ].forEach(line => { doc.setFontSize(7.5); dt(line, ML, dy); dln(); });
  dln(4);

  cart.forEach(it => {
    const c2   = cl(it.category || "").toLowerCase();
    const isNQ = NO_QB.has(c2);
    const qb2  = isNQ ? "" : cl(it.quickbooksCode || matchSvc(it)?.quickbooksCode || "");
    if (!qb2) return;
    const pax2  = PAX_MULTIPLIES.has(c2) ? Math.max(1, Number(it.pax || 1)) : 1;
    const unit2 = currency === "COP"
      ? Number(it.priceOverride_cop || getItemPrice(it, kickoff.clientType) || 0)
      : currency === "MXN"
      ? (() => {
          // MXN: use price_mxn if available, otherwise convert from USD (approx 17 MXN/USD)
          const mxn = Number(it.price_mxn ?? 0);
          if (mxn > 0) return mxn;
          const usd = Number(it.priceUsd ?? 0);
          if (usd > 0) return Math.round(usd * (fxRate > 0 ? fxRate / 200 : 17));
          const cop = Number(it.priceOverride_cop || getItemPrice(it, kickoff.clientType) || 0);
          return cop > 0 ? Math.round(cop / fxRate * 17) : 0;
        })()
      : (() => {
          const manual = Number(it.priceUsd ?? 0);
          if (manual > 0) return manual;
          const cop = Number(it.priceOverride_cop || getItemPrice(it, kickoff.clientType) || 0);
          return cop > 0 ? Math.round(cop / fxRate) : 0;
        })();
    const tot2  = unit2 * pax2;
    const nm2   = cl(it.name_en || it.displayName || it.name || "").replace(/[\[\]]/g,"");
    doc.setFontSize(7.5);
    dt(`[${qb2}][${nm2}][${Math.round(tot2)}]`, ML, dy); dln();
  });

  const filename = `Itinerary_${cl(kickoff.guestName||"client").replace(/\s+/g,"-")}_${new Date().toISOString().slice(0,10)}.pdf`;

  // ── preview: return bloburl so caller can show in modal ────────────────
  if (mode === "preview") {
    return doc.output("bloburl");
  }

  // ── download: save file directly to user's machine ────────────────────
  if (mode === "download") {
    const name = se(`TT_${kickoff.tripName || kickoff.id || "itinerary"}.pdf`).replace(/\s+/g,"_");
    doc.save(name);
    return;
  }

  // ── slack + supabase: upload via GAS and get public URL ────────────────────
  const pdfBlob   = doc.output("blob");
  const pdfSize   = pdfBlob.size;
  const pdfBase64 = await new Promise(res => {
    const r = new FileReader();
    r.onload = () => res(r.result.split(",")[1]);
    r.readAsDataURL(pdfBlob);
  });

  // Upload to Supabase storage for a shareable public link
  let publicUrl = null;
  try {
    const storagePath = `facturas/${kickoff.id || Date.now()}-${Date.now()}.pdf`;
    const { data: upData, error: upErr } = await supabase.storage
      .from("billing-pdfs")
      .upload(storagePath, pdfBlob, { upsert: true, contentType: "application/pdf" });
    if (!upErr) {
      const { data: urlData } = supabase.storage.from("billing-pdfs").getPublicUrl(storagePath);
      publicUrl = urlData?.publicUrl || null;
    }
  } catch(_) {}

  const resp = await fetch(BILLING_GAS_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({
      action: "sendBillingToSlack",
      payload: { pdfBase64, pdfSize, filename,
        comment: lang === "es"
          ? `📋 Guía de Bienvenida Two Travel: https://drive.google.com/file/d/1-FMeJcmJUVz-9ULTXt6-7eIi_lGa0Y2X/view?usp=sharing`
          : `📋 Two Travel Welcome Guide: https://drive.google.com/file/d/1-FMeJcmJUVz-9ULTXt6-7eIi_lGa0Y2X/view?usp=sharing`,
        slackToken: SLACK_BOT_TOKEN, channelId: SLACK_CHANNEL_ID },
    }),
  });
  let data;
  try {
    const text = await resp.text();
    data = JSON.parse(text);
  } catch {
    throw new Error("GAS devolvió respuesta inválida (posible error de cuota o deployment)");
  }
  if (!data.ok) throw new Error(data.error || "Error enviando a Slack");
  return publicUrl;
}

/* =========================================
   Lista fija de concierges
   ========================================= */
const CONCIERGE_LIST = [
  { name: "Carolina Lopez",       email: "caro@two.travel",     phone: "+57 300 8192062",   city: "CTG", title: "Senior Concierge Cartagena", calendarUrl: "https://meetings.hubspot.com/carotwotravel/caro-calendar?uuid=4ba96711-f96d-4fe3-b9eb-12a836826a81" },
  { name: "Daniela Becerra",      email: "daniela@two.travel",  phone: "+57 304 4445285",   city: "MDE", title: "Senior Concierge Medellín",  calendarUrl: "" },
  { name: "Nataly Cruz",          email: "nataly@two.travel",   phone: "+52 1 55 2337 7241",city: "CDMX", title: "Senior Concierge Mexico City", calendarUrl: "" },
  { name: "Giulia Lorini Serrato",email: "giulia@two.travel",   phone: "+52 1 55 4344 1382",city: "CDMX", title: "Senior Concierge Mexico City", calendarUrl: "" },
  { name: "Natalia Peniche",       email: "natalia@two.travel",  phone: "",                  city: "CDMX", title: "Senior Concierge Mexico City", calendarUrl: "" },
  { name: "Maria",                email: "maria@two.travel",    phone: "",                   city: "",    title: "Concierge", calendarUrl: "" },
  { name: "Michel Sanchez",       email: "michel@two.travel",   phone: "+57 300 0000000",    city: "CTG", title: "Admin", calendarUrl: "", hidden: true },
];

/* =========================================
   Helpers de formato
   ========================================= */

const formatDateTime = (value) => {
  if (!value) return "—";
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString("es-CO", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
};


const formatPriceCOP = (value) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(value || 0);

/* =========================================
   Pre-Trip default template
   Edit this to change the default content
   that appears in every new kickoff's
   Pre-Trip Information block.
   ========================================= */

const DEFAULT_PRE_TRIP_ES = `Échale un vistazo — Cartagena
Por favor revisa esto antes de tu llegada. Tiene información útil para tu viaje.

Pre Check-in Form: https://forms.gle/REPLACE_WITH_FORM_LINK
Calculadora de Bebidas: https://two.travel/drinks
Guía de Cartagena (PDF): https://two.travel/ctg-guide.pdf
WhatsApp Concierge: https://wa.me/573001234567

──────────────────────────────

¡Promo!
Muéstrale a todos lo increíble que es viajar con el servicio de concierge de Two Travel y obtén descuentos en tus experiencias. Síguenos en @twotravelconcierge en Instagram y @twotravelvip en TikTok.

Nota: La publicación debe hacerse durante tu estadía. Se requiere un tag por persona para aplicar el descuento. Para servicios grupales (transporte, chef, etc.), todos los integrantes deben participar para que aplique el descuento.

──────────────────────────────

Recomendaciones en Cartagena

☕ Cafés y Panaderías
Cafe San Alberto — Café de especialidad, tostador premiado de Bogotá. Calle del Arzobispado #36-57.
Libertario — Café artesanal en un patio relajado. Calle de Badillo.
Epoca Cafe Bar — Café de día, bar de noche. Excelente para brunch (sin reservas, por orden de llegada). Calle de la Mantilla.
La Manchuria — Café tranquilo con buen café de filtro. Centro Histórico.
Ely — Querida panadería local famosa por pan de bono, pasteles y desayunos ligeros. Varias ubicaciones.

🍫 Chocolate
Evok — Tienda de chocolate artesanal colombiano, hermosos regalos y degustaciones.

🏛️ Museos
Museo del Oro Zenú — Museo de oro gratuito que exhibe la cultura Zenú. Plaza de Bolívar.
Museo Histórico de Cartagena — Dentro del histórico Palacio de la Inquisición. Visita obligada.
Museo de Arte Moderno de Cartagena (MAMCA) — Exposiciones de arte moderno itinerantes. Plaza de San Pedro.

🌅 Rooftops
Townhouse Cartagena — Rooftop elegante con vistas a la ciudad y cócteles excelentes. Se recomienda reservar.
Apogeo — Elegante bar en terraza con vistas de 360°. Centro Histórico.
Buena Vida — Rooftop casual con buen ambiente y tragos accesibles.
Mirador — Rooftop tranquilo. Ideal para ver el atardecer.

──────────────────────────────

🛍️ Compras
Centro Comercial La Serrezuela: Malva (diseñadores locales), Artesanías de Colombia, Loto del Sur (esmeraldas colombianas).
Boutiques en la Ciudad Amurallada: Soloio, Agua de León, St Dom, Casa Chiqui, Territorio.

──────────────────────────────

🥞 Brunch
Al Alma — Impresionante restaurante en patio de una mansión colonial. Ambiente hermoso, excelentes eggs benedict y bowls de açaí. Se recomienda mucho reservar. Calle del Santísimo #8-19.
Ely Centro Histórico — Institución cartagenera. Querida por su pan de bono, jugos frescos y empanadas. Casual y local. Calle Segunda de Badillo.
Epoca Cafe Bar — Spot de brunch moderno con excelente café y comida. Sin reservas, llega temprano. Calle de la Mantilla.

──────────────────────────────

🍽️ Almuerzo
Pezetarian — Menú mediterráneo con enfoque vegetal en un hermoso rincón de la Ciudad Amurallada. Fresco, ligero y delicioso. Se recomienda reservar.
Kona — Poke bowls al estilo hawaiano y mariscos frescos. Ideal para un almuerzo más ligero. Plaza de San Diego.
Buena Vida Marisquería — Especializado en mariscos con excelente ceviche y pescado a la parrilla. Popular entre locales.
Tacos del Gordo — Tacos callejeros mexicanos auténticos, sorprendentemente buenos. Muy accesibles. Getsemaní.

──────────────────────────────

🌿 Almuerzo en Getsemaní
El Beso — Joya del barrio con platos de fusión colombiana y decoración colorida.
Cocina de Pepina — Cocina casera colombiana tradicional, recetas de abuela. Reconfortante y deliciosa.
Casa del Túnel — Restaurante relajado en patio de casa colonial. Buenos mojitos.
Carta Ajena / OSH — Bar y restaurante de cócteles creativos. Uno de los spots más cool de Getsemaní.

──────────────────────────────

📍 Lugares para Visitar (gratis / caminando)
Plaza de San Diego — Encantadora plaza rodeada de restaurantes y boutiques.
Plaza Fernández de Madrid — Plaza tranquila y auténticamente local. Ideal para observar a la gente.
Plaza de la Merced — Hermosa iglesia colonial y plaza abierta.
Plaza Santo Domingo — Icónica plaza con la famosa escultura de Botero. Muy animada en la noche.
Plaza de Bolívar — Plaza central con el museo de oro y el Palacio de la Inquisición.
Iglesia de San Pedro Claver — Hermosa iglesia colonial con claustro. Vale la pena visitar.
Plaza de la Aduana — Gran plaza colonial cerca de la Torre del Reloj.
Plaza de los Coches — Portal de los Dulces con vendedores de golosinas locales.
Torre del Reloj — La entrada principal a la Ciudad Amurallada. Ideal para fotos.`;

const DEFAULT_PRE_TRIP = `Take a look - Cartagena
Please take a look at this before your arrival. It has some helpful info for your trip.

Pre Check-in Form: https://forms.gle/REPLACE_WITH_FORM_LINK
Drink Calculator: https://two.travel/drinks
Cartagena City Guide (PDF): https://two.travel/ctg-guide.pdf
WhatsApp Concierge: https://wa.me/573001234567

──────────────────────────────

Promo!
Show everyone how amazing it is to travel with Two Travel's concierge service and get discounts on your experiences. Follow us @twotravelconcierge on Instagram and @twotravelvip on TikTok.

Note: The post must be made during your stay. One tag per person required to redeem. For group services (transport, chef, etc.) all members must participate for the discount to apply.

──────────────────────────────

Recommendations in Cartagena

☕ Coffee & Bakeries
Cafe San Alberto — Specialty coffee, award-winning roaster from Bogotá. Calle del Arzobispado #36-57.
Libertario — Artisan coffee in a relaxed courtyard. Calle de Badillo.
Epoca Cafe Bar — Coffee bar by day, bar by night. Great brunch spot (no reservations, first come first served). Calle de la Mantilla.
La Manchuria — Chill corner café with good filter coffee. Centro Histórico.
Ely — Beloved local bakery famous for pan de bono, pastries, and light breakfasts. Multiple locations.

🍫 Chocolate
Evok — Artisan Colombian chocolate store, beautiful gifts and tastings.

🏛️ Museums
Museo del Oro Zenú — Free gold museum showcasing Zenú culture. Plaza de Bolívar.
Museo Histórico de Cartagena — Inside the historic Palacio de la Inquisición. Must-visit.
Museo de Arte Moderno de Cartagena (MAMCA) — Rotating modern art exhibitions. Plaza de San Pedro.

🌅 Rooftops
Townhouse Cartagena — Stylish rooftop with city views, great cocktails. Reservations recommended.
Apogeo — Elegant penthouse rooftop bar with 360° views. Centro Histórico.
Buena Vida — Casual rooftop with great vibes and affordable drinks.
Mirador — Laid-back viewpoint rooftop. Great for sunsets.

──────────────────────────────

🛍️ Shopping
La Serrezuela Mall: Malva (local designers), Artesanias de Colombia, Loto del Sur (Colombian emeralds).
Walled City boutiques: Soloio, Agua de Leon, St Dom, Casa Chiqui, Territorio.

──────────────────────────────

🥞 Brunch
Al Alma — Stunning courtyard restaurant in a colonial mansion. Beautiful setting, great eggs benedicts and açaí bowls. Reservations strongly recommended. Calle del Santísimo #8-19.
Ely Centro Histórico — Cartagena institution. Beloved for their pan de bono, fresh juices, and empanadas. Casual and local. Calle Segunda de Badillo.
Epoca Cafe Bar — Trendy brunch spot with excellent coffee and food. No reservations, arrive early. Calle de la Mantilla.

──────────────────────────────

🍽️ Lunch
Pezetarian — Plant-forward Mediterranean menu in a beautiful Walled City spot. Fresh, light and delicious. Reservations recommended.
Kona — Casual Hawaiian-inspired poke bowls and fresh seafood. Great for a lighter lunch. Plaza de San Diego.
Buena Vida Marisquería — Seafood-focused spot with great ceviche and grilled fish. Popular with locals.
Tacos del Gordo — Authentic Mexican street tacos, surprisingly great. Very affordable. Getsemaní.

──────────────────────────────

🌿 Getsemaní Lunch
El Beso — Vibrant neighborhood gem with Colombian fusion dishes and colorful decor.
Cocina de Pepina — Traditional Colombian home cooking, grandmother recipes. Soulful and delicious.
Casa del Túnel — Relaxed courtyard restaurant inside a colonial house. Good mojitos.
Carta Ajena / OSH — Creative cocktail bar and restaurant. One of Getsemaní's coolest spots.

──────────────────────────────

📍 Places to Visit (free / walking)
Plaza de San Diego — Charming square surrounded by restaurants and boutiques.
Plaza Fernández de Madrid — Quiet, authentic local square. Great for people-watching.
Plaza de la Merced — Beautiful colonial church and open square.
Plaza Santo Domingo — Iconic square with the famous Botero sculpture. Lively at night.
Plaza de Bolívar — Central plaza with the gold museum and Palacio de la Inquisición.
San Pedro Claver Church — Beautiful colonial church and cloister. Worth a visit.
Plaza de la Aduana — Large colonial square near the Clock Tower.
Plaza de los Coches — Portal de los Dulces with local sweets vendors.
Clock Tower (Torre del Reloj) — The main entrance to the Walled City. Great photos.`;

/* =========================================
   Estados
   ========================================= */

const STATUS_LABELS = {
  new:                { es: "Nuevo",                    en: "New" },
  active:             { es: "Activo",                   en: "Active" },
  client_submitted:   { es: "Cliente llenó selección",  en: "Client submitted" },
  concierge_editing:  { es: "Concierge editando",       en: "Concierge editing" },
  sent_to_preview:    { es: "Enviado a preview",        en: "Sent to preview" },
  sent_to_travify:    { es: "Enviado a contabilidad",   en: "Sent to accounting" },
  feedback_submitted: { es: "Cliente llenó feedback",   en: "Feedback submitted" },
  done:               { es: "Cerrado",                  en: "Closed" },
};
function statusLabel(status, lang = "es") {
  return STATUS_LABELS[status]?.[lang] ?? status;
}

// Convert Google Drive share/folder links → thumbnail URL (works cross-origin for public files)
function driveImgUrl(url) {
  if (!url) return url;
  // Non-Drive URL or already a good direct URL — return as-is
  if (!url.includes("drive.google.com")) return url;
  if (url.includes("thumbnail?") || url.includes("lh3.google") || url.includes("/uc?")) return url;
  // Folder links can't be used as images
  if (url.includes("/folders/")) return url;
  const fileMatch = url.match(/\/file\/d\/([^/?]+)/);
  if (fileMatch) return `https://drive.google.com/thumbnail?id=${fileMatch[1]}&sz=w800`;
  const openMatch = url.match(/[?&]id=([^&]+)/);
  if (openMatch) return `https://drive.google.com/thumbnail?id=${openMatch[1]}&sz=w800`;
  return url;
}

const STATUS_CLASSES = {
  new: "bg-blue-100 text-blue-700 border-blue-300",
  client_submitted: "bg-indigo-100 text-indigo-800 border-indigo-300",
  concierge_editing: "bg-amber-100 text-amber-800 border-amber-300",
  sent_to_preview: "bg-orange-100 text-orange-800 border-orange-300",
  sent_to_travify: "bg-purple-100 text-purple-800 border-purple-300",
  feedback_submitted: "bg-teal-100 text-teal-800 border-teal-300",
  done: "bg-emerald-100 text-emerald-700 border-emerald-300",
};
const CLIENT_TYPE_LABELS = {
  1: "Tipo 1",
  2: "Tipo 2",
};

const CLIENT_TYPE_CLASSES = {
  1: "bg-sky-100 text-sky-800 border-sky-300",
  2: "bg-purple-100 text-purple-800 border-purple-300",
};

function ClientTypeBadge({ value }) {
  const n = String(value).includes("2") ? 2 : 1;
  const label = CLIENT_TYPE_LABELS[n] || `Tipo ${n}`;
  const cls =
    CLIENT_TYPE_CLASSES[n] ||
    "bg-neutral-100 text-neutral-700 border-neutral-300";

  return (
    <span className={"inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium border " + cls}>
      {label}
    </span>
  );
}


function StatusBadge({ status, lang = "es" }) {
  const s = String(status || "").trim().toLowerCase();

  const normalized =
  s === "nuevo" ? "new" :
  s === "cliente llenó selección" ? "client_submitted" :
  s === "concierge editando" ? "concierge_editing" :
  s === "enviado" ? "sent_to_travify" :
  s === "cerrado" ? "done" :
  s === "in-progress" ? "concierge_editing" :
  s === "sent" ? "sent_to_travify" :
  status;

  const label = STATUS_LABELS[normalized]?.[lang] ?? STATUS_LABELS[normalized]?.es ?? normalized ?? "—";
  const cls =
    STATUS_CLASSES[normalized] ||
    "bg-neutral-100 text-neutral-700 border-neutral-300";

  return (
    <span className={"inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium border " + cls}>
      {label}
    </span>
  );
}
// Always use the production domain so shared links never show Vercel/GitHub URLs
const CLIENT_BASE_URL = "https://twotravelvip.com";

function buildCatalogLink(kickoff, clientType = 1, lang = "en") {
  const url = new URL("/", CLIENT_BASE_URL);
  url.searchParams.set("mode", "catalog");
  url.searchParams.set("kickoffId", kickoff?.id || "");
  url.searchParams.set("clientType", String(clientType));
  url.searchParams.set("lang", lang);
  return url.toString();
}
// Maps city codes / raw values → feedback form dropdown option labels
const CITY_TO_DESTINATION = {
  CTG:              "Cartagena",
  MDE:              "Medellín",
  CDMX:             "CDMX",
  TUL:              "Tulum",
  BOG:              "Bogotá",
  cartagena:        "Cartagena",
  medellin:         "Medellín",
  medellín:         "Medellín",
  tulum:            "Tulum",
  bogota:           "Bogotá",
  bogotá:           "Bogotá",
  "Ciudad de México": "CDMX",
  "ciudad de méxico": "CDMX",
  "Mexico":         "CDMX",
  "mexico":         "CDMX",
};

// Maps full concierge names → dropdown short names
const CONCIERGE_TO_SHORT = {
  "Carolina Lopez":        "Caro",
  "Daniela Becerra":       "Dani",
  "Nataly Cruz":           "Nataly",
  "Giulia Lorini Serrato": "Giulia",
  "Natalia Peniche":       "Natalia",
  "Maria":                 "Maria",
};

function buildFeedbackLink(kickoff, clientType = 1, lang = "en") {
  const url = new URL("/", CLIENT_BASE_URL);

  url.searchParams.set("mode", "feedback");
  url.searchParams.set("kickoffId", kickoff?.id || "");
  url.searchParams.set("clientType", String(clientType));
  url.searchParams.set("lang", lang);

  url.searchParams.set("guestName", kickoff?.guestName || "");
  url.searchParams.set("tripName", kickoff?.tripName || "");
  url.searchParams.set("guestContact", kickoff?.guestContact || "");

  // Helper: map city code / name → dropdown label
  const resolveCity = (raw) => {
    if (!raw) return "";
    const key = String(raw).trim();
    return CITY_TO_DESTINATION[key] || CITY_TO_DESTINATION[key.toLowerCase()] || key;
  };

  // City 1 — supports comma-separated "CTG,MDE" in the city field
  const rawCity = String(kickoff?.city || "").trim();
  const cityParts = rawCity.includes(",")
    ? rawCity.split(",").map(s => s.trim())
    : [rawCity];

  const dest1 = resolveCity(cityParts[0]);
  if (dest1) url.searchParams.set("destination", dest1);

  // City 2 — explicit city2 field OR second part of comma-separated city
  const rawCity2 = String(kickoff?.city2 || cityParts[1] || "").trim();
  const dest2 = resolveCity(rawCity2);
  if (dest2) url.searchParams.set("destination2", dest2);

  // Map full concierge name → dropdown short name (e.g. "Alia Jadad" → "Alia")
  // Supports comma-separated "Carolina Lopez, Daniela B" in assignedConcierge
  // Filter out numeric-only tokens (phone numbers that may be stored before the name)
  const rawConciergeField = kickoff?.assignedConcierge || "";
  const conciergeParts = rawConciergeField.split(",").map(s => s.trim()).filter(s => s && !/^\d+$/.test(s));
  const rawConcierge = conciergeParts[0] || "";
  const concierge = CONCIERGE_TO_SHORT[rawConcierge] || rawConcierge.split(" ")[0] || "";
  if (concierge) url.searchParams.set("concierge", concierge);

  // Concierge 2 — explicit assignedConcierge2 field OR second part of comma-separated assignedConcierge
  const rawConcierge2 = (kickoff?.assignedConcierge2 || conciergeParts[1] || "").trim();
  const concierge2 = CONCIERGE_TO_SHORT[rawConcierge2] || rawConcierge2.split(" ")[0] || "";
  if (concierge2) url.searchParams.set("concierge2", concierge2);

  return url.toString();
}

function buildQuestionnaireLink(kickoff, clientType = 1, lang = "en") {
  const url = new URL("/", CLIENT_BASE_URL);
  url.searchParams.set("mode", "questionnaire");
  url.searchParams.set("kickoffId", kickoff?.id || "");
  url.searchParams.set("clientType", String(clientType));
  url.searchParams.set("lang", lang); // explicit override — portalLang toggle wins
  url.searchParams.set("guestName", kickoff?.guestName || "");
  url.searchParams.set("tripName", kickoff?.tripName || "");
  if (kickoff?.guestContact) url.searchParams.set("guestContact", kickoff.guestContact);
  return url.toString();
}

// ── ONE link that flows: Welcome → Questionnaire → Catalog ──────────────────
// Uses mode=questionnaire (which already sequences quiz → catalog).
// If kickoff has a welcomePdfUrl we embed it as a param so the welcome screen
// can surface a "Ver tu bienvenida" button before the quiz starts.
function buildOnboardLink(kickoff, clientType = 1, lang = "en") {
  const url = new URL(buildQuestionnaireLink(kickoff, clientType, lang));
  const wUrl = (kickoff?.welcomePdfUrl || "").trim();
  if (wUrl) url.searchParams.set("welcome", wUrl);
  return url.toString();
}

/* Resolve variable price for tiered/ranges models (mirrors TwoTravelCatalog) */
function resolveVariablePrice(service, groupSizeNum) {
  const model = String(service?.pricing_model || "").trim().toLowerCase();
  const raw   = String(service?.pricing_tiers  || "").trim();
  if (!model || !raw) return null;
  const tiers = raw.split(",").map(part => {
    const sep = part.lastIndexOf(":");
    if (sep < 0) return null;
    const label = part.substring(0, sep).trim();
    const price = parseInt(part.substring(sep + 1).replace(/\D/g, "")) || 0;
    if (model === "tiered") return { pax: parseInt(label) || 1, pricePerPerson: price };
    if (model === "ranges") {
      const d = label.indexOf("-");
      return d >= 0
        ? { min: parseInt(label) || 1, max: parseInt(label.substring(d + 1)) || 999, totalPrice: price }
        : { min: parseInt(label.replace("+","")) || 1, max: 999, totalPrice: price };
    }
    return null;
  }).filter(Boolean);
  if (!tiers.length) return null;
  const n = Math.max(1, parseInt(groupSizeNum) || 1);
  if (model === "tiered") {
    const sorted = [...tiers].sort((a, b) => b.pax - a.pax);
    const match  = sorted.find(t => t.pax <= n) || sorted[sorted.length - 1];
    return { price: match.pricePerPerson, unit: "per person" };
  }
  if (model === "ranges") {
    const match = tiers.find(t => n >= t.min && n <= t.max);
    return match ? { price: match.totalPrice, unit: "per group" } : null;
  }
  return null;
}

function getItemPrice(item, clientType = 1) {
  const ct = String(clientType).includes("2") ? 2 : 1;
  const t1 = Number(item?.price_tier_1 || 0);
  const t2 = Number(item?.price_tier_2 || 0);
  const base = Number(item?.base_price_cop || item?.price_cop || 0);
  if (!t1 && !t2) return Number(item?.priceOverride_cop || item?.price_cop || 0);
  return ct === 2 ? (t2 || base) : (t1 || base);
}

function mapServiceToCartItem(service, clientType = 1, groupSizeNum = 1) {
  const base = Number(service?.price_cop || 0);
  const t1 = Number(service?.price_tier_1 || 0);
  const t2 = Number(service?.price_tier_2 || 0);

  const ct = String(clientType).includes("2") ? 2 : 1;
  let chosen = ct === 2 ? (t2 || base) : (t1 || base);
  let resolvedUnit = service?.priceUnit || "";

  // Variable pricing override (tiered / ranges)
  const vModel = String(service?.pricing_model || "").trim().toLowerCase();
  const vRaw   = String(service?.pricing_tiers  || "").trim();
  if (vModel && vRaw) {
    const resolved = resolveVariablePrice(service, groupSizeNum);
    if (resolved) {
      chosen       = resolved.price;
      resolvedUnit = resolved.unit;
    }
  }

  return {
  id: service?.id ?? service?.sku ?? `svc_${Date.now()}`,
  sku: service?.sku || "",
  name: service?.name || "Servicio",
  name_en: service?.name_en || service?.name || "Service",
  description_es: service?.description?.es || "",
  description_en: service?.description?.en || "",
  category: service?.category || "",
  subcategory: service?.subcategory || "",
  price_cop: chosen,
  price_tier_1: t1,
  price_tier_2: t2,
  base_price_cop: base,
  priceUnit: resolvedUnit,
  displayName: service?.name || "",
  priceOverride_cop: null,
  quickbooksCode: service?.quickbooksCode || "",
  priceUsd: service?.priceUsd ?? null,
  image: service?.image || "",
  images: Array.isArray(service?.images) ? service.images : (service?.image ? [service.image] : []),
  dayLabel: "",
  timeLabel: "",
  notes: "",
  confirmed: null,
  confirmation: "",
  dressCode: "",
  passengers: "",
};
}

function mapManualToCartItem() {
  const uid = `manual_${Date.now()}_${Math.random()}`;
  return {
    id: uid,
    _uid: uid,
    sku: "",
    name: "Ítem manual",
    category: "services",
    subcategory: "",
    price_cop: 0,
    price_tier_1: 0,
    price_tier_2: 0,
    priceUnit: "",
    displayName: "",
    priceOverride_cop: null,
    quickbooksCode: "",
    priceUsd: null,
    dayLabel: "",
    timeLabel: "",
    notes: "",
    confirmed: null,
    confirmation: "",
    dressCode: "",
    passengers: "",
  };
}

/* ═══════════════════════════════════════════════════════════════
   ACTIVITY ROW — inline-editable row inside a day section
═══════════════════════════════════════════════════════════════ */
function ImagesField({ item, onUpdate }) {
  const [uploading, setUploading] = React.useState(false);
  const [dragOver, setDragOver] = React.useState(false);
  const [urlInput, setUrlInput] = React.useState("");
  const fileRef = React.useRef();

  // Normalize: support legacy single `image` string + new `images` array
  const getImages = () => {
    const arr = Array.isArray(item.images) ? item.images : [];
    const single = item.image || "";
    const all = [...arr];
    if (single && !all.includes(single)) all.unshift(single);
    return all.filter(Boolean);
  };

  const setImages = (imgs) => {
    onUpdate(item._uid, { images: imgs, image: imgs[0] || "" });
  };

  const addImage = (url) => {
    if (!url) return;
    const current = getImages();
    if (!current.includes(url)) setImages([...current, url]);
  };

  const removeImage = (url) => setImages(getImages().filter(u => u !== url));

  async function handleFile(file) {
    if (!file || !file.type.startsWith("image/")) return;
    setUploading(true);
    try {
      const url = await uploadImageToDrive(file);
      addImage(url);
    } catch {
      alert("No se pudo subir la imagen. Intenta de nuevo.");
    } finally { setUploading(false); }
  }

  function onPaste(e) {
    const f = Array.from(e.clipboardData?.items || []).find(i => i.type.startsWith("image/"))?.getAsFile();
    if (f) { e.preventDefault(); handleFile(f); }
  }

  const images = getImages();

  return (
    <div className="flex items-start gap-2">
      <span className="text-[9px] text-neutral-400 uppercase tracking-wider w-20 shrink-0 pt-1">Fotos</span>
      <div className="flex-1 flex flex-col gap-1.5">
        {/* Existing images */}
        {images.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {images.map((url, i) => (
              <div key={i} className="relative" style={{width:72,height:56}}>
                <img src={url} alt="" className="w-full h-full object-cover rounded border border-neutral-200"/>
                <button type="button" onClick={() => removeImage(url)}
                  className="absolute top-0.5 right-0.5 bg-white/90 rounded text-[9px] text-red-500 px-1 leading-4">✕</button>
              </div>
            ))}
          </div>
        )}
        {/* Drop zone */}
        <div
          onPaste={onPaste}
          onDrop={e => { e.preventDefault(); setDragOver(false); handleFile(e.dataTransfer?.files?.[0]); }}
          onDragOver={e => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onClick={() => fileRef.current?.click()}
          className={`flex items-center justify-center gap-1.5 border border-dashed rounded-lg py-2 cursor-pointer transition-colors text-center
            ${dragOver ? "border-blue-400 bg-blue-50" : "border-neutral-200 hover:border-violet-400"}`}
        >
          <input ref={fileRef} type="file" accept="image/*" multiple className="hidden"
            onChange={e => Array.from(e.target.files || []).forEach(handleFile)} />
          {uploading
            ? <span className="text-[10px] text-neutral-400">Subiendo…</span>
            : <span className="text-[10px] text-neutral-400">🖼️ Subir foto · arrastrar · pegar</span>
          }
        </div>
        {/* URL input */}
        <div className="flex gap-1">
          <input
            value={urlInput}
            onChange={e => setUrlInput(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") { addImage(urlInput.trim()); setUrlInput(""); } }}
            placeholder="o pega un link de imagen… (Enter)"
            className="flex-1 text-[10px] text-neutral-400 border-b border-dashed border-neutral-100 focus:outline-none py-0.5 bg-transparent placeholder-neutral-300"
          />
          {urlInput && (
            <button type="button" onClick={() => { addImage(urlInput.trim()); setUrlInput(""); }}
              className="text-[10px] text-violet-600 hover:text-violet-800">+ Añadir</button>
          )}
        </div>
      </div>
    </div>
  );
}

function VideosField({ item, onUpdate }) {
  const [urlInput, setUrlInput] = React.useState("");
  const getVideos = () => Array.isArray(item.videos) ? item.videos.filter(Boolean) : [];
  const addVideo = (url) => {
    if (!url) return;
    const current = getVideos();
    if (!current.includes(url)) onUpdate(item._uid, { videos: [...current, url] });
  };
  const removeVideo = (url) => onUpdate(item._uid, { videos: getVideos().filter(u => u !== url) });

  const videoIcon = (url) => {
    if (/youtube\.com|youtu\.be/.test(url)) return "▶ YouTube";
    if (/vimeo\.com/.test(url)) return "▶ Vimeo";
    if (/drive\.google\.com|lh3\.google/.test(url)) return "▶ Drive";
    return "▶ Video";
  };

  const videos = getVideos();
  return (
    <div className="flex items-start gap-2">
      <span className="text-[9px] text-neutral-400 uppercase tracking-wider w-20 shrink-0 pt-1">Videos</span>
      <div className="flex-1 flex flex-col gap-1.5">
        {videos.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {videos.map((url, i) => (
              <div key={i} className="relative flex items-center gap-1 bg-neutral-100 rounded px-2 py-1 text-[10px] text-neutral-600 border border-neutral-200">
                <span>{videoIcon(url)}</span>
                <a href={url} target="_blank" rel="noopener noreferrer" className="text-blue-600 max-w-[120px] overflow-hidden text-ellipsis whitespace-nowrap">{url.replace(/^https?:\/\//, "").slice(0, 30)}…</a>
                <button type="button" onClick={() => removeVideo(url)} className="text-red-400 hover:text-red-600 ml-0.5 leading-none">✕</button>
              </div>
            ))}
          </div>
        )}
        <div className="flex gap-1">
          <input
            value={urlInput}
            onChange={e => setUrlInput(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") { addVideo(urlInput.trim()); setUrlInput(""); } }}
            placeholder="YouTube, Vimeo, Drive… (Enter)"
            className="flex-1 text-[10px] text-neutral-400 border-b border-dashed border-neutral-100 focus:outline-none py-0.5 bg-transparent placeholder-neutral-300"
          />
          {urlInput && (
            <button type="button" onClick={() => { addVideo(urlInput.trim()); setUrlInput(""); }}
              className="text-[10px] text-violet-600 hover:text-violet-800">+ Añadir</button>
          )}
        </div>
      </div>
    </div>
  );
}

function ActivityRow({ item, onUpdate, onRemove, onDuplicate, onResync, availableDays = [], groupSize = 1, lang = "en" }) {
  const [showNotes, setShowNotes] = useState(!!(item.notes || item.confirmation || item.confirmed || item.passengers || !item.sku));
  const notesRef = useRef(null);
  const applyFormat = (marker) => {
    const el = notesRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end   = el.selectionEnd;
    const sel   = el.value.slice(start, end) || "texto";
    if (marker === "link") {
      const url = (window.prompt("URL del hipervínculo:", "https://") || "").trim();
      if (!url) return;
      const wrapped = `[${sel}](${url})`;
      const newVal = el.value.slice(0, start) + wrapped + el.value.slice(end);
      el.value = newVal;
      onUpdate(item._uid, { notes: newVal });
      setTimeout(() => { el.focus(); el.setSelectionRange(start + wrapped.length, start + wrapped.length); }, 0);
      return;
    }
    if (marker === "bullet") {
      // Prefix each selected line with "- ", or insert on current line
      const before = el.value.slice(0, start);
      const selText = el.value.slice(start, end) || "";
      const after   = el.value.slice(end);
      const lineStart = before.lastIndexOf("\n") + 1;
      if (selText.includes("\n")) {
        // Multi-line: prefix each line
        const prefixed = selText.split("\n").map(l => /^[-•*]\s/.test(l) ? l : `- ${l}`).join("\n");
        const newVal = el.value.slice(0, start) + prefixed + after;
        el.value = newVal;
        onUpdate(item._uid, { notes: newVal });
      } else {
        // Single line: prefix at line start
        const prefix = "- ";
        const newVal = el.value.slice(0, lineStart) + prefix + el.value.slice(lineStart);
        el.value = newVal;
        onUpdate(item._uid, { notes: newVal });
        setTimeout(() => { el.focus(); el.setSelectionRange(lineStart + prefix.length + (start - lineStart), lineStart + prefix.length + (end - lineStart)); }, 0);
      }
      return;
    }
    if (marker === "box") {
      // Prefix each selected line with "> ", or current line
      const before = el.value.slice(0, start);
      const selText = el.value.slice(start, end) || "";
      const after   = el.value.slice(end);
      const lineStart = before.lastIndexOf("\n") + 1;
      if (selText.includes("\n")) {
        const prefixed = selText.split("\n").map(l => /^>\s/.test(l) ? l : `> ${l}`).join("\n");
        const newVal = el.value.slice(0, start) + prefixed + after;
        el.value = newVal;
        onUpdate(item._uid, { notes: newVal });
      } else {
        const prefix = "> ";
        const newVal = el.value.slice(0, lineStart) + prefix + el.value.slice(lineStart);
        el.value = newVal;
        onUpdate(item._uid, { notes: newVal });
        setTimeout(() => { el.focus(); el.setSelectionRange(lineStart + prefix.length + (start - lineStart), lineStart + prefix.length + (end - lineStart)); }, 0);
      }
      return;
    }
    const wrap  = { b: `**${sel}**`, i: `_${sel}_`, u: `__${sel}__`, c: `~~${sel}~~`, c2: `^^${sel}^^`, c3: `==${sel}==`, c4: `%%${sel}%%` };
    const newVal = el.value.slice(0, start) + wrap[marker] + el.value.slice(end);
    el.value = newVal;
    onUpdate(item._uid, { notes: newVal });
    setTimeout(() => { el.focus(); el.setSelectionRange(start + wrap[marker].length, start + wrap[marker].length); }, 0);
  };
  return (
    <div className={`px-4 py-2.5 hover:bg-neutral-50 transition-colors${item.ghost ? " opacity-40 bg-neutral-50" : ""}`}
         title={item.ghost ? "👻 Fantasma — no visible al cliente" : undefined}>
      <div className="grid grid-cols-12 gap-x-2 gap-y-1 items-center">
        {/* Time picker */}
        <div className="col-span-2">
          <input
            type="text"
            value={item.timeLabel || ""}
            onChange={e => onUpdate(item._uid, { timeLabel: e.target.value })}
            placeholder="8:00 AM"
            className="w-full text-xs text-neutral-500 border-b border-transparent hover:border-neutral-200 focus:border-neutral-400 focus:outline-none py-0.5 bg-transparent placeholder-neutral-300"
          />
        </div>
        {/* Name */}
        <div className="col-span-7">
          <input
            value={item.displayName || (lang === "en" ? (item.name_en || item.name) : item.name) || ""}
            onChange={e => onUpdate(item._uid, { displayName: e.target.value })}
            placeholder="Nombre del servicio"
            className="w-full text-sm font-medium text-neutral-900 border-b border-transparent hover:border-neutral-200 focus:border-neutral-400 focus:outline-none py-0.5 bg-transparent"
          />
          {item.category && (
            <span className="text-[9px] text-neutral-400 uppercase tracking-wide leading-none">
              {item.category}
            </span>
          )}
          {item.pdf_url && (
            <a href={item.pdf_url} target="_blank" rel="noreferrer"
              className="text-[9px] text-blue-500 hover:text-blue-700 underline leading-none">
              📄 PDF
            </a>
          )}
        </div>
        {/* Price */}
        <div className="col-span-3">
          {(() => {
            const currency = item.priceInputCurrency || (item.priceUsd > 0 && !item.priceOverride_cop && !(Number(item.price_cop) > 0) ? "USD" : "COP");
            const isUsd = currency === "USD";
            return (
              <>
                <div className="flex items-center gap-0.5">
                  <input
                    type="number"
                    value={isUsd ? (item.priceUsd ?? "") : (item.priceOverride_cop ?? "")}
                    onChange={e => {
                      const v = e.target.value === "" ? null : Number(e.target.value);
                      onUpdate(item._uid, isUsd
                        ? { priceUsd: v }
                        : { priceOverride_cop: v });
                    }}
                    placeholder={isUsd ? String(item.price_usd || "Precio USD") : String(item.price_cop || "Precio COP")}
                    className="w-full text-xs text-right text-neutral-500 border-b border-transparent hover:border-neutral-200 focus:border-neutral-400 focus:outline-none py-0.5 bg-transparent placeholder-neutral-300"
                  />
                  <button
                    type="button"
                    title="Cambiar moneda COP/USD"
                    onClick={() => onUpdate(item._uid, { priceInputCurrency: isUsd ? "COP" : "USD" })}
                    className={`text-[8px] px-1 py-0 rounded border leading-4 transition flex-shrink-0 ${isUsd ? "text-emerald-600 border-emerald-300 bg-emerald-50" : "text-neutral-400 border-neutral-200 bg-transparent hover:border-neutral-400"}`}
                  >
                    {isUsd ? "USD" : "COP"}
                  </button>
                </div>
              </>
            );
          })()}
          {(() => {
            const isTransport = String(item.category || "").toLowerCase().includes("transport");
            const isPerVehicle = isTransport || String(item.priceUnit || "").toLowerCase().includes("vehicle");
            const isPerPerson = !isPerVehicle && String(item.priceUnit || "").toLowerCase().includes("person");
            const pax = parseInt(item.pax || groupSize, 10);
            const unitPrice = Number(item.priceOverride_cop ?? item.price_cop ?? 0);
            const showTotal = isPerPerson && pax >= 2 && unitPrice > 0;
            const total = showTotal ? new Intl.NumberFormat("es-CO").format(unitPrice * pax) : null;
            return (
              <div className="flex items-center justify-end gap-1.5 mt-0.5">
                {/* Per-person / per-group toggle */}
                <button type="button"
                  title={isPerVehicle ? "Por vehículo" : isPerPerson ? "Por persona — click para cambiar a por grupo" : "Por grupo — click para cambiar a por persona"}
                  onClick={() => !isPerVehicle && onUpdate(item._uid, { priceUnit: isPerPerson ? "per group" : "per person" })}
                  className={`text-[8px] px-1.5 py-0 rounded border leading-4 transition ${isPerVehicle ? "text-emerald-600 border-emerald-300 bg-emerald-50 cursor-default" : isPerPerson ? "text-indigo-600 border-indigo-300 bg-indigo-50" : "text-neutral-400 border-neutral-200 bg-transparent hover:border-neutral-400"}`}>
                  {isPerVehicle ? "×veh" : isPerPerson ? "×pers" : "grupo"}
                </button>
                {isPerPerson && (
                  <input
                    type="text" inputMode="numeric" pattern="[0-9]*"
                    value={item.pax || ""}
                    onChange={e => {
                      const v = e.target.value.replace(/\D/g, "");
                      onUpdate(item._uid, { pax: v === "" ? null : Number(v) });
                    }}
                    placeholder={String(pax)}
                    title="N° personas para este servicio"
                    className="w-10 text-[10px] text-center text-indigo-600 border border-indigo-200 rounded px-1 py-0.5 focus:outline-none bg-white"
                  />
                )}
                {showTotal && (
                  <span className="text-[9px] text-indigo-500 leading-tight">
                    = {total}
                  </span>
                )}
              </div>
            );
          })()}
        </div>
        {/* Actions row */}
        <div className="col-span-12 flex items-center justify-end gap-3 pt-0.5">
          <button
            type="button"
            onClick={() => {
              if (item.confirmed === true) {
                // confirmed → TBC
                onUpdate(item._uid, { confirmed: false, tbc: true });
              } else if (item.tbc) {
                // TBC → recommendation
                onUpdate(item._uid, { confirmed: false, tbc: false });
              } else if (item.confirmed === false) {
                // recommendation → draft (neutral)
                onUpdate(item._uid, { confirmed: null, tbc: false });
              } else {
                // draft → confirmed
                onUpdate(item._uid, { confirmed: true, tbc: false });
                setShowNotes(true);
              }
            }}
            title={item.confirmed === true ? "Click: → Por confirmar" : item.tbc ? "Click: → Recomendación" : item.confirmed === false ? "Click: → Neutro" : ""}
            className="text-xl leading-none opacity-70 hover:opacity-100 transition-opacity"
          >
            {item.confirmed === true ? "✅" : item.tbc ? "⏳" : item.confirmed === false ? "📌" : "⬜"}
          </button>
          <button
            type="button"
            onClick={() => onUpdate(item._uid, { ghost: !item.ghost })}
            title={item.ghost ? "Visible al cliente (click para ocultar)" : "Ocultar al cliente (fantasma)"}
            className={`text-xl leading-none transition-opacity ${item.ghost ? "opacity-100" : "opacity-25 hover:opacity-70"}`}
          >
            👻
          </button>
          <button type="button" onClick={() => setShowNotes(v => !v)}
            title="Editar detalles"
            className={`text-[11px] px-2 py-0.5 rounded border leading-none transition-colors ${showNotes ? "bg-violet-100 text-violet-700 border-violet-300" : "text-neutral-400 border-neutral-200 hover:text-violet-600 hover:border-violet-300"}`}>
            ✏️ Editar
          </button>
          {onDuplicate && (
            <button type="button" onClick={() => onDuplicate(item._uid)}
              title="Duplicar"
              className="text-[11px] px-2 py-0.5 rounded border text-neutral-400 border-neutral-200 hover:text-blue-600 hover:border-blue-300 leading-none transition-colors">
              ⎘
            </button>
          )}
          <button type="button" onClick={() => onRemove(item._uid)}
            title="Quitar"
            className="text-sm text-neutral-300 hover:text-red-500 leading-none">
            ✕
          </button>
        </div>
      </div>
      {/* QB billing row + day selector */}
      <div className="flex gap-3 mt-1 items-center flex-wrap">
        {/* Move to another day — dropdown */}
        {availableDays.length > 1 && (
          <select
            value={item.dayLabel || availableDays[0]}
            onChange={e => onUpdate(item._uid, { dayLabel: e.target.value })}
            title="Mover a otro día"
            className="text-[10px] text-violet-600 font-medium border border-violet-200 rounded px-1 py-0.5 bg-white hover:border-violet-400 focus:outline-none focus:border-violet-500 max-w-[120px] cursor-pointer"
          >
            {availableDays.map(d => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
        )}
        <input
          value={item.quickbooksCode || ""}
          onChange={e => onUpdate(item._uid, { quickbooksCode: e.target.value.toUpperCase() })}
          placeholder="QB code"
          className="w-20 text-[10px] font-mono text-indigo-500 border-b border-dashed border-indigo-200 focus:border-indigo-400 focus:outline-none py-0.5 bg-transparent placeholder-neutral-300 uppercase"
          title="Código QuickBooks (ej: CS010, SE022)"
        />
        <div className="flex items-center gap-0.5">
          <span className="text-[9px] text-neutral-300">$</span>
          <input
            type="number"
            value={item.priceUsd ?? ""}
            onChange={e => onUpdate(item._uid, { priceUsd: e.target.value === "" ? null : Number(e.target.value) })}
            placeholder="USD"
            className="w-16 text-[10px] text-right text-emerald-600 border-b border-dashed border-emerald-200 focus:border-emerald-400 focus:outline-none py-0.5 bg-transparent placeholder-neutral-300"
            title="Precio en USD para QuickBooks"
          />
        </div>
      </div>
      {showNotes && (
        <div className="mt-1.5 flex flex-col gap-1 pl-0.5">
          <div className="flex items-center gap-2">
            <span className="text-[9px] text-neutral-400 uppercase tracking-wider w-20 shrink-0">Confirmado por</span>
            <input
              value={item.confirmation || ""}
              onChange={e => onUpdate(item._uid, { confirmation: e.target.value })}
              placeholder="Nombre de quien confirmó…"
              className="flex-1 text-xs text-neutral-500 border-b border-dashed border-neutral-200 focus:outline-none py-0.5 bg-transparent placeholder-neutral-300"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[9px] text-neutral-400 uppercase tracking-wider w-20 shrink-0">Pasajeros</span>
            <input
              value={item.passengers || ""}
              onChange={e => onUpdate(item._uid, { passengers: e.target.value })}
              placeholder="Juan, María, Sam…"
              className="flex-1 text-xs text-neutral-500 border-b border-dashed border-neutral-200 focus:outline-none py-0.5 bg-transparent placeholder-neutral-300"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[9px] text-neutral-400 uppercase tracking-wider w-20 shrink-0">PDF</span>
            <input
              value={item.pdf_url || ""}
              onChange={e => onUpdate(item._uid, { pdf_url: e.target.value })}
              placeholder="https://… (link al PDF)"
              className="flex-1 text-xs text-neutral-500 border-b border-dashed border-neutral-200 focus:outline-none py-0.5 bg-transparent placeholder-neutral-300"
            />
            {item.pdf_url && (
              <a href={item.pdf_url} target="_blank" rel="noreferrer"
                className="text-[9px] text-blue-500 hover:text-blue-700 shrink-0">↗</a>
            )}
          </div>
          {/* Boating — modalidad + tipo de bote + add-ons (beach-clubs excluded: they are always Day Pass) */}
          {String(item.category||"").toLowerCase().includes("boating") && (
            <>
              <div className="flex items-center gap-2">
                <span className="text-[9px] text-neutral-400 uppercase tracking-wider w-20 shrink-0">Modalidad</span>
                <div className="flex gap-1.5">
                  {["Day Pass","Bote privado"].map(m => (
                    <button key={m} type="button"
                      onClick={() => onUpdate(item._uid, { boatModalidad: m })}
                      className={`text-[10px] px-2 py-0.5 rounded-full border transition ${item.boatModalidad === m ? "bg-cyan-700 text-white border-cyan-700" : "border-neutral-300 text-neutral-500 hover:border-cyan-400"}`}>
                      {m}
                    </button>
                  ))}
                </div>
              </div>
              {item.boatModalidad === "Bote privado" && (
                <>
                  <div className="flex items-center gap-2">
                    <span className="text-[9px] text-neutral-400 uppercase tracking-wider w-20 shrink-0">Tipo de bote</span>
                    <div className="flex gap-1.5 flex-wrap">
                      {["Speed boat","Yacht","Catamarán"].map(t => (
                        <button key={t} type="button"
                          onClick={() => onUpdate(item._uid, { boatType: item.boatType === t ? "" : t })}
                          className={`text-[10px] px-2 py-0.5 rounded-full border transition ${item.boatType === t ? "bg-neutral-800 text-white border-neutral-800" : "border-neutral-300 text-neutral-500 hover:border-neutral-500"}`}>
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[9px] text-neutral-400 uppercase tracking-wider w-20 shrink-0">Add-ons</span>
                    <div className="flex gap-1.5 flex-wrap">
                      {["DJ","Bartender","Comida en bote"].map(addon => {
                        const current = item.boatAddons || [];
                        const active = current.includes(addon);
                        return (
                          <button key={addon} type="button"
                            onClick={() => onUpdate(item._uid, { boatAddons: active ? current.filter(a => a !== addon) : [...current, addon] })}
                            className={`text-[10px] px-2 py-0.5 rounded-full border transition ${active ? "bg-violet-600 text-white border-violet-600" : "border-neutral-300 text-neutral-500 hover:border-violet-400"}`}>
                            {addon}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </>
          )}
          <div className="flex items-start gap-2">
            <span className="text-[9px] text-neutral-400 uppercase tracking-wider w-20 shrink-0 pt-1">Nota</span>
            <div className="flex-1 flex flex-col gap-1">
              <div className="flex gap-1">
                {[
                  ["b","B","font-bold","Negrita"],
                  ["i","I","italic","Cursiva"],
                  ["u","U","underline","Subrayado"],
                  ["link","🔗","text-blue-600 bg-blue-50","Hipervínculo"],
                  ["bullet","•","text-neutral-700 bg-neutral-50","Viñeta (- línea)"],
                  ["box","□","text-violet-700 bg-violet-50","Cuadro destacado (> línea)"],
                  ["c","◈","text-amber-600 bg-amber-50","Amarillo"],
                  ["c2","◈","text-green-700 bg-green-50","Verde"],
                  ["c3","◈","text-blue-600 bg-blue-50","Azul"],
                  ["c4","◈","text-red-500 bg-red-50","Rojo"],
                ].map(([m,lbl,cls,title]) => (
                  <button key={m} type="button"
                    onMouseDown={e => { e.preventDefault(); applyFormat(m); }}
                    className={`text-[10px] px-1.5 py-0.5 rounded border border-neutral-200 hover:opacity-80 leading-none ${cls}`}
                    title={title}>
                    {lbl}
                  </button>
                ))}
              </div>
              <textarea
                ref={notesRef}
                key={item._uid}
                defaultValue={item.notes || ""}
                onBlur={e => { if (e.target.value !== (item.notes || "")) onUpdate(item._uid, { notes: e.target.value }); }}
                placeholder="Nota para el cliente…"
                rows={5}
                className="text-xs text-neutral-500 border border-dashed border-neutral-200 rounded focus:outline-none p-1 bg-transparent placeholder-neutral-300 resize-y"
              />
            </div>
          </div>
          <ImagesField item={item} onUpdate={onUpdate} />
          {/* Image orientation toggle — only show when item has images */}
          {(item.image || (Array.isArray(item.images) && item.images.length > 0)) && (
            <div className="flex items-center gap-2 px-0">
              <span className="text-[9px] text-neutral-400 uppercase tracking-wider w-20 shrink-0">Layout</span>
              <div className="flex gap-1">
                {[
                  { val: "horizontal", icon: "▬", label: "Horizontal (izq)" },
                  { val: "vertical",   icon: "▮", label: "Vertical (arriba)" },
                ].map(({ val, icon, label }) => {
                  const active = (item.imageOrientation || "horizontal") === val;
                  return (
                    <button key={val} type="button" title={label}
                      onClick={() => onUpdate(item._uid, { imageOrientation: val })}
                      className={`text-xs px-2 py-0.5 rounded border transition-colors ${active ? "bg-violet-100 border-violet-400 text-violet-700 font-semibold" : "border-neutral-200 text-neutral-400 hover:border-neutral-400"}`}>
                      {icon} {val === "horizontal" ? "Izq" : "Arriba"}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <VideosField item={item} onUpdate={onUpdate} />
        </div>
      )}
    </div>
  );
}

function SortableActivityRow({ item, onUpdate, onRemove, onDuplicate, onResync, availableDays, groupSize, lang = "en", onMoveUp, onMoveDown, isFirst, isLast }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: item._uid });
  return (
    <div ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.4 : 1 }}
      className="flex items-stretch border-b border-neutral-100 last:border-0">
      {/* Up/down arrow buttons */}
      <div className="flex flex-col justify-center px-1 gap-0.5 flex-shrink-0">
        <button type="button" onClick={onMoveUp} disabled={isFirst}
          className="text-[10px] leading-none text-neutral-300 hover:text-neutral-600 disabled:opacity-20 disabled:cursor-default w-4 h-4 flex items-center justify-center rounded hover:bg-neutral-100"
          title="Subir">▲</button>
        <button type="button" onClick={onMoveDown} disabled={isLast}
          className="text-[10px] leading-none text-neutral-300 hover:text-neutral-600 disabled:opacity-20 disabled:cursor-default w-4 h-4 flex items-center justify-center rounded hover:bg-neutral-100"
          title="Bajar">▼</button>
      </div>
      <button
        type="button" {...attributes} {...listeners}
        className="px-1.5 text-neutral-300 hover:text-neutral-500 cursor-grab active:cursor-grabbing touch-none flex-shrink-0 flex items-center select-none"
        title="Arrastrar para reordenar"
        onMouseDown={e => e.stopPropagation()}
      >
        ⠿
      </button>
      <div className="flex-1 min-w-0">
        <ActivityRow item={item} onUpdate={onUpdate} onRemove={onRemove} onDuplicate={onDuplicate} onResync={onResync}
          availableDays={availableDays} groupSize={groupSize} lang={lang} />
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   DAY SECTION — one per day, collapsible, with editable header
═══════════════════════════════════════════════════════════════ */
const COLORS = ["#111827","#6b7280","#ef4444","#f97316","#eab308","#22c55e","#3b82f6","#8b5cf6","#ec4899","#ffffff"];
const HIGHLIGHTS = ["transparent","#fef08a","#bbf7d0","#bfdbfe","#fecaca","#f5d0fe","#fed7aa"];

function RichTextBlock({ item, onUpdate, onRemove }) {
  const ref = React.useRef();
  const [showToolbar, setShowToolbar] = React.useState(false);
  const [colorOpen, setColorOpen] = React.useState(false);
  const [hlOpen, setHlOpen] = React.useState(false);

  const exec = (cmd, val) => { document.execCommand(cmd, false, val); ref.current?.focus(); };

  const saveHtml = () => {
    if (ref.current) onUpdate(item._uid, { html: ref.current.innerHTML });
  };

  React.useEffect(() => {
    if (ref.current && ref.current.innerHTML !== (item.html || ""))
      ref.current.innerHTML = item.html || "";
  }, []);

  return (
    <div className="bg-violet-50/70 mx-3 my-2 rounded-xl overflow-hidden border border-violet-200 shadow-sm">
      {/* Toolbar */}
      <div className={`flex flex-wrap items-center gap-0.5 px-2 py-1.5 bg-white border-b border-violet-100 transition-all ${showToolbar ? "" : "hidden"}`}>
        {[["bold","B","font-bold"],["italic","I","italic"],["underline","U","underline"],["strikeThrough","S","line-through"]].map(([cmd,lbl,cls])=>(
          <button key={cmd} type="button" onMouseDown={e=>{e.preventDefault();exec(cmd);}}
            className={`text-[11px] px-1.5 py-0.5 rounded hover:bg-neutral-100 text-neutral-700 ${cls}`}>{lbl}</button>
        ))}
        <div className="w-px h-4 bg-neutral-200 mx-0.5"/>
        {[["1","H1","text-base font-bold"],["2","H2","text-sm font-semibold"],["3","body","text-xs"],["4","sm","text-[10px]"]].map(([sz,lbl])=>(
          <button key={sz} type="button" onMouseDown={e=>{e.preventDefault();exec("fontSize",sz);}}
            className="text-[11px] px-1.5 py-0.5 rounded hover:bg-neutral-100 text-neutral-600">{lbl}</button>
        ))}
        <div className="w-px h-4 bg-neutral-200 mx-0.5"/>
        {[["justifyLeft","⬅"],["justifyCenter","↔"],["justifyRight","➡"]].map(([cmd,lbl])=>(
          <button key={cmd} type="button" onMouseDown={e=>{e.preventDefault();exec(cmd);}}
            className="text-[11px] px-1.5 py-0.5 rounded hover:bg-neutral-100 text-neutral-600">{lbl}</button>
        ))}
        <div className="w-px h-4 bg-neutral-200 mx-0.5"/>
        <button type="button" onMouseDown={e=>{e.preventDefault();exec("insertUnorderedList");}}
          className="text-[11px] px-1.5 py-0.5 rounded hover:bg-neutral-100 text-neutral-600">• Lista</button>
        <div className="w-px h-4 bg-neutral-200 mx-0.5"/>
        <button type="button" onMouseDown={e=>{e.preventDefault();const url=(window.prompt("URL del hipervínculo:","https://")||"").trim();if(url){exec("createLink",url);}}}
          className="text-[11px] px-1.5 py-0.5 rounded hover:bg-neutral-100 text-blue-600" title="Hipervínculo">🔗</button>
        <div className="w-px h-4 bg-neutral-200 mx-0.5"/>
        {/* Text color */}
        <div className="relative">
          <button type="button" onMouseDown={e=>{e.preventDefault();setColorOpen(v=>!v);setHlOpen(false);}}
            className="text-[11px] px-1.5 py-0.5 rounded hover:bg-neutral-100 text-neutral-600">A🎨</button>
          {colorOpen && (
            <div className="absolute top-full left-0 z-50 flex flex-wrap gap-1 bg-white border border-neutral-200 rounded-lg p-1.5 shadow-lg w-28">
              {COLORS.map(c=>(
                <button key={c} type="button" onMouseDown={e=>{e.preventDefault();exec("foreColor",c);setColorOpen(false);}}
                  style={{background:c,border:"1px solid #e5e7eb",width:20,height:20,borderRadius:4,flexShrink:0,display:"block"}}/>
              ))}
            </div>
          )}
        </div>
        {/* Highlight */}
        <div className="relative">
          <button type="button" onMouseDown={e=>{e.preventDefault();setHlOpen(v=>!v);setColorOpen(false);}}
            className="text-[11px] px-1.5 py-0.5 rounded hover:bg-neutral-100 text-neutral-600">✏️</button>
          {hlOpen && (
            <div className="absolute top-full left-0 z-50 flex flex-wrap gap-1 bg-white border border-neutral-200 rounded-lg p-1.5 shadow-lg" style={{width:132}}>
              {HIGHLIGHTS.map(c=>(
                <button key={c} type="button" onMouseDown={e=>{e.preventDefault();exec("hiliteColor",c);setHlOpen(false);}}
                  style={{background:c==="transparent"?"#f9fafb":c,border:"1px solid #ccc",width:20,height:20,borderRadius:4,flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center"}}>
                  {c==="transparent"&&<span style={{fontSize:8,color:"#9ca3af"}}>✕</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {/* Editable area */}
      <div className="relative group">
        <div
          ref={ref}
          contentEditable
          suppressContentEditableWarning
          onFocus={() => setShowToolbar(true)}
          onBlur={() => { setShowToolbar(false); setColorOpen(false); setHlOpen(false); saveHtml(); }}
          onInput={saveHtml}
          data-placeholder="Escribe una nota, instrucción, mensaje especial…"
          className="min-h-[48px] px-4 py-3 text-sm text-neutral-800 focus:outline-none [&_a]:text-blue-600 [&_a]:underline [&_a]:cursor-pointer"
          style={{wordBreak:"break-word",overflowWrap:"anywhere"}}
        />
        {!item.html && (
          <div className="absolute top-3 left-4 right-0 text-sm text-neutral-400 pointer-events-none select-none">
            Escribe una nota, instrucción, mensaje especial…
          </div>
        )}
        <button type="button" onClick={() => onRemove(item._uid)}
          className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 text-[10px] text-neutral-400 hover:text-red-500 transition-opacity">✕</button>
      </div>
    </div>
  );
}

function SortableRichTextBlock({ item, onUpdate, onRemove }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: item._uid });
  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 };
  return (
    <div ref={setNodeRef} style={style}>
      <div className="flex items-start">
        <button type="button" {...attributes} {...listeners}
          className="text-neutral-300 hover:text-neutral-500 cursor-grab active:cursor-grabbing touch-none px-1 pt-3 select-none text-xs">⠿</button>
        <div className="flex-1">
          <RichTextBlock item={item} onUpdate={onUpdate} onRemove={onRemove} />
        </div>
      </div>
    </div>
  );
}

function DaySection({ label, meta, items, loadingServices, availableDays,
  onUpdateMeta, onRenameLabel, onRemoveDay,
  onUpdateItem, onRemoveItem, onDuplicateItem, onResyncItem, onAddManual, onAddPreset, onAddFromCatalog,
  onAddBlock, onReorderItems, dragHandleProps,
  groupSize = 1, lang = "en", onToggleBreakfast }) {

  const [editingLabel, setEditingLabel] = useState(false);
  const [localLabel,   setLocalLabel]   = useState(label);
  const [collapsed,    setCollapsed]    = useState(false);

  const itemSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  useEffect(() => setLocalLabel(label), [label]);

  const commitLabel = () => {
    setEditingLabel(false);
    if (localLabel.trim() && localLabel !== label) onRenameLabel(localLabel.trim());
  };

  const isSection = meta?.isSection;
  const headerBg = isSection ? "bg-neutral-200" : "bg-neutral-900";
  const labelColor = isSection ? "text-neutral-700" : "text-white";
  const handleColor = isSection ? "text-neutral-400 hover:text-neutral-600" : "text-neutral-600 hover:text-neutral-400";
  const closeColor = isSection ? "text-neutral-400 hover:text-red-500" : "text-neutral-600 hover:text-red-400";
  const toggleColor = isSection ? "text-neutral-500 hover:text-neutral-700" : "text-neutral-500 hover:text-white";
  const countColor = isSection ? "text-neutral-500" : "text-neutral-500";
  const inputColor = isSection ? "text-neutral-500 placeholder-neutral-400 focus:text-neutral-700" : "text-neutral-400 placeholder-neutral-700 focus:text-white";

  return (
    <div className="border border-neutral-200 rounded-2xl overflow-hidden shadow-sm">
      {/* ── Day / Section header band ── */}
      <div className={`${headerBg} px-4 py-3`}>
        <div className="flex items-center justify-between gap-2">
          {/* Drag handle for day reordering */}
          {dragHandleProps && (
            <button type="button" {...dragHandleProps}
              className={`${handleColor} cursor-grab active:cursor-grabbing touch-none flex-shrink-0 select-none mr-1`}
              title="Arrastrar para reordenar"
            >⠿</button>
          )}
          {/* Editable date / day label */}
          {editingLabel ? (
            <input autoFocus value={localLabel}
              onChange={e => setLocalLabel(e.target.value)}
              onBlur={commitLabel}
              onKeyDown={e => { if (e.key === "Enter") commitLabel(); }}
              className={`${isSection ? "bg-neutral-100 text-neutral-800 border-neutral-300" : "bg-neutral-800 text-white border-neutral-600"} text-sm font-bold rounded px-2 py-0.5 w-52 focus:outline-none border`}
            />
          ) : (
            <button type="button" onClick={() => setEditingLabel(true)}
              title="Click para editar nombre"
              className={`text-sm font-bold ${labelColor} hover:opacity-70 text-left truncate max-w-[200px]`}>
              {isSection && <span className="text-[10px] font-normal mr-1.5 opacity-60">§</span>}
              {label}
            </button>
          )}
          <div className="flex items-center gap-2 flex-shrink-0">
            <span className={`text-[10px] ${countColor}`}>{items.length} act.</span>
            <button type="button" onClick={() => setCollapsed(v => !v)}
              className={`${toggleColor} text-xs w-5 text-center`}>
              {collapsed ? "▼" : "▲"}
            </button>
            <button type="button" onClick={onRemoveDay}
              className={`${closeColor} text-xs w-4 text-center`}>
              ✕
            </button>
          </div>
        </div>
        {/* Editable description */}
        <input
          value={meta.title || ""}
          onChange={e => onUpdateMeta({ title: e.target.value })}
          placeholder={isSection ? "Notas o descripción de esta sección…" : "Descripción del día: ARRIVALS + CHECK IN + DINNER AT LA VITROLA…"}
          className={`mt-1.5 w-full bg-transparent text-[11px] ${inputColor} transition-colors focus:outline-none`}
        />
      </div>

      {/* ── Activities list ── */}
      {!collapsed && (
        <>
          {items.length === 0 ? (
            <div className="px-4 py-3 text-xs text-neutral-400 italic bg-white">
              Sin actividades — agrega una abajo.
            </div>
          ) : (
            <DndContext sensors={itemSensors} collisionDetection={closestCenter}
              onDragEnd={({ active, over }) => {
                if (!over || active.id === over.id) return;
                const oldIdx = items.findIndex(i => i._uid === active.id);
                const newIdx = items.findIndex(i => i._uid === over.id);
                if (oldIdx !== -1 && newIdx !== -1) onReorderItems?.(oldIdx, newIdx);
              }}>
              <SortableContext items={items.map(i => i._uid)} strategy={verticalListSortingStrategy}>
                <div className="bg-white">
                  {items.map((item, idx) => item.type === "block"
                    ? <SortableRichTextBlock key={item._uid} item={item} onUpdate={onUpdateItem} onRemove={onRemoveItem} />
                    : <SortableActivityRow key={item._uid || item.id} item={item}
                        availableDays={availableDays}
                        groupSize={groupSize} lang={lang}
                        onUpdate={onUpdateItem} onRemove={onRemoveItem} onDuplicate={onDuplicateItem} onResync={onResyncItem}
                        isFirst={idx === 0} isLast={idx === items.length - 1}
                        onMoveUp={() => onReorderItems?.(idx, idx - 1)}
                        onMoveDown={() => onReorderItems?.(idx, idx + 1)} />
                  )}
                </div>
              </SortableContext>
            </DndContext>
          )}
          {/* Add buttons — grouped by category */}
          <div className="px-4 py-2.5 bg-neutral-50 border-t border-neutral-100 space-y-2">
            {/* LLEGADA */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[9px] font-semibold text-neutral-400 uppercase tracking-wider w-14 shrink-0">Llegada</span>
              {[
                { key: "pickup",  label: "✈️ Traslado llegada" },
                { key: "checkin", label: "🏨 Check-in" },
              ].map(({ key, label: pl }) => (
                <button key={key} type="button" onClick={() => onAddPreset?.(key)}
                  className="text-xs text-teal-700 hover:text-teal-900 border border-teal-200 hover:border-teal-400 rounded-lg px-2.5 py-1 bg-teal-50 transition-colors">
                  {pl}
                </button>
              ))}
            </div>
            {/* SALIDA */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[9px] font-semibold text-neutral-400 uppercase tracking-wider w-14 shrink-0">Salida</span>
              {[
                { key: "checkout",  label: "🧳 Check-out" },
                { key: "departure", label: "✈️ Traslado salida" },
              ].map(({ key, label: pl }) => (
                <button key={key} type="button" onClick={() => onAddPreset?.(key)}
                  className="text-xs text-teal-700 hover:text-teal-900 border border-teal-200 hover:border-teal-400 rounded-lg px-2.5 py-1 bg-teal-50 transition-colors">
                  {pl}
                </button>
              ))}
            </div>
            {/* COMIDA */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[9px] font-semibold text-neutral-400 uppercase tracking-wider w-14 shrink-0">Comida</span>
              {[
                { key: "breakfast",   label: "☕ Desayuno" },
                { key: "foodonboard", label: "🍽 Food on Board" },
                { key: "chefdinner",  label: "👨‍🍳 Chef Dinner" },
              ].map(({ key, label: pl }) => (
                <button key={key} type="button" onClick={() => onAddPreset?.(key)}
                  className="text-xs text-amber-700 hover:text-amber-900 border border-amber-200 hover:border-amber-400 rounded-lg px-2.5 py-1 bg-amber-50 transition-colors">
                  {pl}
                </button>
              ))}
            </div>
            {/* BOTE */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[9px] font-semibold text-neutral-400 uppercase tracking-wider w-14 shrink-0">Bote</span>
              {[
                { key: "boatday",        label: "🛥 Boat Day" },
                { key: "beachclub",      label: "🏖 Beach Club" },
                { key: "wateractivities", label: "🌊 Water Activities" },
              ].map(({ key, label: pl }) => (
                <button key={key} type="button" onClick={() => onAddPreset?.(key)}
                  className="text-xs text-blue-700 hover:text-blue-900 border border-blue-200 hover:border-blue-400 rounded-lg px-2.5 py-1 bg-blue-50 transition-colors">
                  {pl}
                </button>
              ))}
            </div>
            {/* NOTA */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[9px] font-semibold text-neutral-400 uppercase tracking-wider w-14 shrink-0">Nota</span>
              <button type="button" onClick={() => onAddPreset?.("recommendations")}
                className="text-xs text-emerald-700 hover:text-emerald-900 border border-emerald-200 hover:border-emerald-400 rounded-lg px-2.5 py-1 bg-emerald-50 transition-colors">
                📍 Nota
              </button>
              {[
                { key: "rec_desayuno",    label: "☕ Desayuno" },
                { key: "rec_brunch",      label: "🥞 Brunch" },
                { key: "rec_almuerzo",    label: "🍽 Almuerzo" },
                { key: "rec_cena",        label: "🌙 Cena" },
                { key: "rec_bares",       label: "🍷 Bares" },
                { key: "rec_rooftops",    label: "🌅 Rooftops" },
                { key: "rec_clubs",       label: "🎵 Clubs" },
                { key: "rec_actividades", label: "🏄 Actividades" },
              ].map(({ key, label: pl }) => (
                <button key={key} type="button" onClick={() => onAddPreset?.(key)}
                  className="text-xs text-violet-700 hover:text-violet-900 border border-violet-200 hover:border-violet-400 rounded-lg px-2.5 py-1 bg-violet-50 transition-colors">
                  {pl}
                </button>
              ))}
            </div>
            {/* AGREGAR */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[9px] font-semibold text-neutral-400 uppercase tracking-wider w-14 shrink-0">Agregar</span>
              <button type="button" onClick={onAddManual}
                className="text-xs text-neutral-500 hover:text-neutral-900 border border-neutral-200 hover:border-neutral-400 rounded-lg px-2.5 py-1 bg-white transition-colors">
                + Manual
              </button>
              <button type="button" onClick={onAddFromCatalog} disabled={loadingServices}
                className="text-xs text-neutral-500 hover:text-neutral-900 border border-neutral-200 hover:border-neutral-400 rounded-lg px-2.5 py-1 bg-white disabled:opacity-40 transition-colors">
                {loadingServices ? "Cargando…" : "+ Catálogo"}
              </button>
              <button type="button" onClick={onAddBlock}
                className="text-xs text-violet-600 hover:text-violet-900 border border-violet-200 hover:border-violet-400 rounded-lg px-2.5 py-1 bg-violet-50 transition-colors">
                ✍️ Nota
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   ITINERARY CANVAS — replaces ItineraryEditor
   Day-grouped view with true inline editing.
   Source of truth: cart (flat items) + dayMeta (day-level titles)
   Both are persisted on save and drive PDF + Travefy output.
═══════════════════════════════════════════════════════════════ */
function SortableDaySection({ label, ...props }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: label });
  return (
    <div ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 }}>
      <DaySection label={label} dragHandleProps={{ ...attributes, ...listeners }} {...props} />
    </div>
  );
}

function ItineraryCanvas({ kickoff, onSave, onCartChange, onLangChange, clientTypeOverride, exportTriggerRef }) {
  // Parse cart/dayMeta whether they arrive as arrays or JSON strings from the Sheet
  const parseArr = (v) => {
    if (Array.isArray(v)) return v;
    if (typeof v === "string" && v.trim()) {
      try { return JSON.parse(v); } catch {}
    }
    return [];
  };
  const withUid = (arr) => {
    const seen = new Set();
    return arr.filter(item => item != null && typeof item === "object").map((item, i) => {
      const uid = item._uid || `${item.id ?? "m"}_${i}_${Date.now()}`;
      if (seen.has(uid)) return { ...item, _uid: `${uid}_dup_${i}` };
      seen.add(uid);
      return { ...item, _uid: uid };
    });
  };
  const resolvedClientType = String(clientTypeOverride ?? kickoff?.clientType ?? 1).includes("2") ? 2 : 1;
  const normalizeTierPrices = (items) => items.map(item => {
    const t1 = Number(item.price_tier_1 || 0);
    const t2 = Number(item.price_tier_2 || 0);
    if (!t1 && !t2) return item;
    const base = Number(item.base_price_cop || item.price_cop || 0);
    return { ...item, price_cop: resolvedClientType === 2 ? (t2 || base) : (t1 || base) };
  });

  const [cart,     setCart]     = useState(normalizeTierPrices(withUid(parseArr(kickoff?.cart))));
  const [dayMeta,  setDayMeta]  = useState(parseArr(kickoff?.dayMeta));

  // Re-normalize prices when clientType changes (Tier 1 ↔ Tier 2)
  useEffect(() => {
    setCart(prev => normalizeTierPrices(prev));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedClientType]);
  const [lang,     setLang]     = useState(kickoff?.lang || "en");
  const [services, setServices] = useState([]);
  const [loadingServices, setLoadingServices] = useState(false);
  const [saving,   setSaving]   = useState(false);
  const [catalogTargetDay, setCatalogTargetDay] = useState(null);
  const [itineraryItems, setItineraryItems] = useState([]);
  const allItineraryItemsRef = useRef([]); // unfiltered — used for preset description lookups

  useEffect(() => {
    fetchItineraryItems().then(items => {
      allItineraryItemsRef.current = items;
      const filtered = items.filter(i => {
        const n = (i.name_en || i.name_es || "").toLowerCase();
        return !n.includes("check-in") && !n.includes("check-out") && !n.includes("checkin") && !n.includes("checkout");
      });
      setItineraryItems(filtered);
    }).catch(() => {});
  }, []);

  const daySensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const reorderDays = ({ active, over }) => {
    if (!over || active.id === over.id) return;
    setDayMeta(prev => {
      const oldIdx = prev.findIndex(dm => dm.label === active.id);
      const newIdx = prev.findIndex(dm => dm.label === over.id);
      if (oldIdx === -1 || newIdx === -1) return prev;
      return arrayMove(prev, oldIdx, newIdx);
    });
  };

  const reorderItemsInDay = (dayLabel, oldIdx, newIdx) => {
    setCart(prev => {
      const parseTm = (t) => {
        if (!t) return 9999;
        const m24 = t.match(/^(\d{1,2}):(\d{2})$/);
        if (m24) return parseInt(m24[1]) * 60 + parseInt(m24[2]);
        const m12 = t.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)/i);
        if (m12) { let h = parseInt(m12[1]); if (m12[3].toUpperCase()==="PM"&&h!==12) h+=12; if (m12[3].toUpperCase()==="AM"&&h===12) h=0; return h*60+parseInt(m12[2]); }
        return 9999;
      };
      const dayItems = prev
        .filter(i => (i.dayLabel || "Sin día") === dayLabel)
        .sort((a, b) => {
          const sa = a.sortOrder ?? 999, sb = b.sortOrder ?? 999;
          if (sa !== sb) return sa - sb;
          return parseTm(a.timeLabel) - parseTm(b.timeLabel);
        });
      const otherItems = prev.filter(i => (i.dayLabel || "Sin día") !== dayLabel);
      const reordered = arrayMove(dayItems, oldIdx, newIdx).map((item, i) => ({ ...item, sortOrder: i }));
      return [...otherItems, ...reordered];
    });
  };

  // Sync when kickoff changes (e.g. switching between kickoffs)
  useEffect(() => {
    const newCart = withUid(parseArr(kickoff?.cart));
    const newMeta = parseArr(kickoff?.dayMeta);
    setCart(newCart);
    // Auto-generate days from arrival/departure if dayMeta is empty and dates exist
    if (newMeta.length === 0 && kickoff?.arrivalDate && kickoff?.departureDate) {
      const arrDate = kickoff.arrivalDate;
      const depDate = kickoff.departureDate;
      const loc = lang === "es" ? "es-CO" : "en-US";
      const totalDays = Math.max(
        Math.round((new Date(depDate + "T12:00:00") - new Date(arrDate + "T12:00:00")) / 86400000) + 1,
        1
      );
      const autoMeta = Array.from({ length: totalDays }, (_, idx) => {
        const d = new Date(arrDate + "T12:00:00");
        d.setDate(d.getDate() + idx);
        return { label: d.toLocaleDateString(loc, { weekday: "long", month: "long", day: "numeric" }), title: "", sortOrder: idx };
      });
      setDayMeta(autoMeta);
    } else {
      setDayMeta(newMeta);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kickoff?.id]);

  // Notify parent of every cart/dayMeta change so EditDrawer can include it in the main save.
  // useLayoutEffect (not useEffect) so the ref is updated BEFORE the browser paints — this
  // prevents a race where the user clicks Save before the async useEffect fires.
  useLayoutEffect(() => {
    onCartChange?.(cart, dayMeta);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart, dayMeta]);

  // Load catalog once
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        setLoadingServices(true);
        const { fetchServicesFromSheet } = await import("./sheetServices");
        const data = await fetchServicesFromSheet();
        if (alive) setServices(data || []);
      } catch (e) { console.error(e); }
      finally { if (alive) setLoadingServices(false); }
    })();
    return () => { alive = false; };
  }, []);

  // Build ordered day list: dayMeta order first, then any orphan cart items
  const days = useMemo(() => {
    const metaLabels = dayMeta.map(dm => dm.label);
    const extraLabels = [...new Set(
      cart.map(i => i.dayLabel || "Sin día").filter(l => !metaLabels.includes(l))
    )];
    const orderedLabels = [...metaLabels, ...extraLabels];
    if (orderedLabels.length === 0) return [];

    return orderedLabels.map(label => {
      const meta  = dayMeta.find(dm => dm.label === label) || { label, title: "", sortOrder: 99 };
      const parseTimeMin = (t) => {
        if (!t) return 9999;
        const m24 = t.match(/^(\d{1,2}):(\d{2})$/);
        if (m24) return parseInt(m24[1]) * 60 + parseInt(m24[2]);
        const m12 = t.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)/i);
        if (m12) { let h = parseInt(m12[1]); if (m12[3].toUpperCase()==="PM"&&h!==12) h+=12; if (m12[3].toUpperCase()==="AM"&&h===12) h=0; return h*60+parseInt(m12[2]); }
        return 9999;
      };
      const catPriMin = (item) => {
        const c = String(item.category || "").toLowerCase();
        if (c.includes("transport")) return 0;
        if (c.includes("service"))   return 2;
        return 1;
      };
      const items = cart
        .filter(i => (i.dayLabel || "Sin día") === label)
        .sort((a, b) => {
          const sa = a.sortOrder ?? 999, sb = b.sortOrder ?? 999;
          if (sa !== sb) return sa - sb;
          const ta = parseTimeMin(a.timeLabel), tb = parseTimeMin(b.timeLabel);
          const pa = catPriMin(a), pb = catPriMin(b);
          if (ta < 9999 && tb < 9999) return ta - tb;
          if (pa !== pb) return pa - pb;
          if (ta < 9999) return -1;
          if (tb < 9999) return 1;
          return 0;
        });
      return { label, meta, items };
    });
  }, [cart, dayMeta]);

  /* ── Day helpers ── */
  const upsertDayMeta = (label, patch) =>
    setDayMeta(prev => {
      const exists = prev.find(dm => dm.label === label);
      if (exists) return prev.map(dm => dm.label === label ? { ...dm, ...patch } : dm);
      return [...prev, { label, title: "", sortOrder: prev.length, ...patch }];
    });

  const renameDayLabel = (oldLabel, newLabel) => {
    // Move all items from oldLabel to newLabel
    setCart(prev => prev.map(i =>
      (i.dayLabel || "Sin día") === oldLabel ? { ...i, dayLabel: newLabel } : i
    ));
    setDayMeta(prev => {
      // If newLabel already exists, merge: remove the old entry (items already moved above)
      const collision = prev.some(dm => dm.label === newLabel && dm.label !== oldLabel);
      if (collision) return prev.filter(dm => dm.label !== oldLabel);
      return prev.map(dm => dm.label === oldLabel ? { ...dm, label: newLabel } : dm);
    });
  };

  const addDay = () => {
    const nextNum = dayMeta.length + 1;
    const arrDate = kickoff?.arrivalDate;
    let label;
    if (arrDate) {
      const d = new Date(arrDate + "T12:00:00");
      d.setDate(d.getDate() + (nextNum - 1));
      label = d.toLocaleDateString(lang === "es" ? "es-CO" : "en-US", { weekday: "long", month: "long", day: "numeric" });
    } else {
      label = `Día ${nextNum}`;
    }
    setDayMeta(prev => [...prev, { label, title: "", sortOrder: prev.length }]);
  };

  const addSection = () => {
    const count = dayMeta.filter(dm => dm.isSection).length;
    const label = count === 0 ? "Otros" : `Otros ${count + 1}`;
    setDayMeta(prev => [...prev, { label, title: "", sortOrder: prev.length, isSection: true }]);
  };

  const autoFillDayTitles = () => {
    const arrDate = kickoff?.arrivalDate;
    if (!arrDate) { alert("Necesitas configurar la fecha de llegada primero."); return; }
    const loc = lang === "es" ? "es-CO" : "en-US";

    const is2Cities = kickoff?.city2 && kickoff?.arrivalDate2;
    let dateLabels = [];

    if (is2Cities) {
      // City 1: arrivalDate up to (not including) arrivalDate2
      const arr1 = new Date(arrDate + "T12:00:00");
      const arr2 = new Date(kickoff.arrivalDate2 + "T12:00:00");
      const days1 = Math.max(1, Math.round((arr2 - arr1) / 86400000));
      for (let i = 0; i < days1; i++) {
        const d = new Date(arrDate + "T12:00:00");
        d.setDate(d.getDate() + i);
        dateLabels.push(d.toLocaleDateString(loc, { weekday: "long", month: "long", day: "numeric" }));
      }
      // City 2: arrivalDate2 through departureDate2
      const depDate2 = kickoff?.departureDate2;
      const days2 = (() => {
        if (!depDate2) return 1;
        const diff = Math.round((new Date(depDate2 + "T12:00:00") - arr2) / 86400000);
        return Math.max(diff + 1, 1);
      })();
      for (let i = 0; i < days2; i++) {
        const d = new Date(kickoff.arrivalDate2 + "T12:00:00");
        d.setDate(d.getDate() + i);
        dateLabels.push(d.toLocaleDateString(loc, { weekday: "long", month: "long", day: "numeric" }));
      }
    } else {
      // Single city: arrivalDate through departureDate
      const depDate = kickoff?.departureDate;
      const totalDays = (() => {
        if (!depDate) return Math.max(days.length, 1);
        const diff = Math.round(
          (new Date(depDate + "T12:00:00") - new Date(arrDate + "T12:00:00")) / 86400000
        );
        return Math.max(diff + 1, 1);
      })();
      dateLabels = Array.from({ length: totalDays }, (_, idx) => {
        const d = new Date(arrDate + "T12:00:00");
        d.setDate(d.getDate() + idx);
        return d.toLocaleDateString(loc, { weekday: "long", month: "long", day: "numeric" });
      });
    }

    // Build rename map from existing day labels → new date labels
    const labelMap = {};
    days.forEach((day, idx) => {
      if (idx < dateLabels.length) labelMap[day.label] = dateLabels[idx];
    });

    // Update dayMeta: rename existing + add missing days
    setDayMeta(() => {
      const result = dateLabels.map((label, idx) => {
        const existing = days[idx];
        const oldMeta  = existing ? dayMeta.find(dm => dm.label === existing.label) : null;
        return { label, title: oldMeta?.title || "", sortOrder: idx };
      });
      return result;
    });

    // Rename cart items to new labels
    setCart(prev => prev.map(item => {
      const old = item.dayLabel || "Sin día";
      return labelMap[old] ? { ...item, dayLabel: labelMap[old] } : item;
    }));
  };

  const autoFillWithDefaults = () => {
    const arrDate = kickoff?.arrivalDate;
    if (!arrDate) { alert("Necesitas configurar la fecha de llegada primero."); return; }
    autoFillDayTitles();
    // Ensure the "no-catalog" itinerary items are loaded before applying presets so
    // check-in/check-out descriptions from that sheet are used instead of the fallback.
    const _applyPresets = (loadedItems) => {
      if (loadedItems?.length) allItineraryItemsRef.current = loadedItems;
      setTimeout(() => {
      setDayMeta(currentMeta => {
        const firstLabel = currentMeta[0]?.label;
        const lastLabel  = currentMeta[currentMeta.length - 1]?.label;
        const accom = kickoff?.accommodationName || "";
        const checkinTime  = kickoff?.checkIn  || "3:00 PM";
        const checkoutTime = kickoff?.checkOut || "11:00 AM";
        // Use allItineraryItemsRef (unfiltered) so check-in/check-out descriptions from the sheet are applied
        const _allItems = allItineraryItemsRef.current;
        const bfService = _allItems.find(i => /breakfast/i.test(i.name_en) || /desayuno/i.test(i.name_es));
        const ciService = _allItems.find(i => /^check.?in$/i.test((i.name_en||"").trim()) || /^check.?in$/i.test((i.name_es||"").trim()));
        const coService = _allItems.find(i => /^check.?out$/i.test((i.name_en||"").trim()) || /^check.?out$/i.test((i.name_es||"").trim()));
        if (firstLabel) {
          setCart(prev => {
            const hasCheckin  = prev.some(i => i.dayLabel === firstLabel && (i.name === "Check-in" || i.name_en === "Check-in"));
            const hasCheckout = prev.some(i => i.dayLabel === lastLabel  && (i.name === "Check-out" || i.name_en === "Check-out"));
            const toAdd = [];
            // Check-in on day 1
            if (!hasCheckin && firstLabel) {
              toAdd.push({ ...mapManualToCartItem(), confirmed: null, _uid: `preset_checkin_${Date.now()}`, id: `preset_checkin_${Date.now()}`,
                name: "Check-in", name_en: "Check-in", category: "services", timeLabel: checkinTime,
                description_es: ciService?.description_es || `Su villa estará disponible a partir de las ${checkinTime}.${accom ? ` Nos encontraremos en ${accom} para acompañarlos durante el proceso de check-in.` : " Estaremos con ustedes para acompañarlos durante el proceso."} Por favor avísennos su hora estimada de llegada.`,
                description_en: ciService?.description  || `Your villa will be available from ${checkinTime}.${accom ? ` We will meet you at ${accom} to accompany you through the check-in process.` : " We will be there to accompany you through the process."} Please let us know your estimated arrival time.`,
                ...(accom ? { location: accom } : {}), dayLabel: firstLabel, sortOrder: 0 });
            }
            // Check-out on last day
            if (!hasCheckout && lastLabel && lastLabel !== firstLabel) {
              toAdd.push({ ...mapManualToCartItem(), confirmed: null, _uid: `preset_checkout_${Date.now()}`, id: `preset_checkout_${Date.now()}`,
                name: "Check-out", name_en: "Check-out", category: "services", timeLabel: checkoutTime,
                description_es: coService?.description_es || `El check-out es a las ${checkoutTime}.${accom ? ` Si necesitan guardar equipaje en ${accom} o coordinar un late check-out, por favor avísennos con anticipación.` : " Si necesitan guardar equipaje o coordinar un late check-out, avísennos con anticipación."}`,
                description_en: coService?.description  || `Check-out is at ${checkoutTime}.${accom ? ` If you need to store luggage at ${accom} or arrange a late check-out, please let us know in advance.` : " If you need to store luggage or arrange a late check-out, please let us know in advance."}`,
                ...(accom ? { location: accom } : {}), dayLabel: lastLabel, sortOrder: 0 });
            }
            // Breakfasts: day 2 through last day (not on arrival day)
            // Remove auto-filled breakfasts and any breakfast on day 1 before re-adding
            const isBfItem = i => /breakfast/i.test(i.name_en) || /desayuno/i.test(i.name);
            const prevNoBf = prev.filter(i =>
              !(i._uid?.startsWith("preset_bf_")) &&
              !(i.dayLabel === firstLabel && isBfItem(i))
            );
            const bfDays = currentMeta.slice(1);
            bfDays.forEach((dm, idx) => {
              // Skip if a manually-added breakfast already exists on this day
              if (prevNoBf.some(i => i.dayLabel === dm.label && isBfItem(i))) return;
              toAdd.push({ ...mapManualToCartItem(), confirmed: null,
                _uid: `preset_bf_${dm.label}_${Date.now() + idx}`, id: `preset_bf_${dm.label}_${Date.now() + idx}`,
                name:    bfService?.name_es || "Desayuno en la Villa",
                name_en: bfService?.name_en || "Breakfast at the Villa",
                category: "services", timeLabel: "9:00 AM",
                ...(bfService?.image ? { image: bfService.image } : {}),
                description_es: bfService?.description?.es || bfService?.description_es || "Una mezcla de desayunos locales e internacionales será servida en su comedor.",
                description_en: bfService?.description?.en || bfService?.description_en || "A mix of local and international breakfast dishes will be served in your dining room.",
                dayLabel: dm.label, sortOrder: 1,
              });
            });
            return [...prevNoBf, ...toAdd];
          });
        }
        return currentMeta;
      });
      }, 50);
    };
    // If items are already loaded, run immediately; otherwise fetch then run.
    if (allItineraryItemsRef.current.length) {
      _applyPresets(null);
    } else {
      fetchItineraryItems().then(_applyPresets).catch(() => _applyPresets(null));
    }
  };

  const removeDay = (label) => {
    if (!window.confirm(`¿Eliminar "${label}" y todas sus actividades?`)) return;
    setCart(prev => prev.filter(i => (i.dayLabel || "Sin día") !== label));
    setDayMeta(prev => prev.filter(dm => dm.label !== label));
  };

  /* ── Item helpers ── */
  const updateItem = (uid, patch) =>
    setCart(prev => prev.map(i => i._uid === uid ? { ...i, ...patch } : i));

  const removeItem = (uid) =>
    setCart(prev => prev.filter(i => i._uid !== uid));

  const duplicateItem = (uid) =>
    setCart(prev => {
      const idx = prev.findIndex(i => i._uid === uid);
      if (idx === -1) return prev;
      const copy = { ...prev[idx], _uid: `${prev[idx]._uid}_dup_${Date.now()}` };
      return [...prev.slice(0, idx + 1), copy, ...prev.slice(idx + 1)];
    });

  const resyncItem = (uid) => {
    const item = cart.find(i => i._uid === uid);
    if (!item || !item.sku) return;
    const svc = services.find(s => s.sku === item.sku);
    if (!svc) { alert("No se encontró el servicio en el catálogo. Puede que el SKU haya cambiado."); return; }
    const groupSizeN = parseInt(kickoff?.groupSize, 10) || 1;
    const updated = mapSvcToCartItem(svc, groupSizeN);
    // Keep concierge-specific fields, update catalog-sourced fields
    setCart(prev => prev.map(i => i._uid !== uid ? i : {
      ...i,
      name: updated.name,
      name_en: updated.name_en,
      description_es: updated.description_es,
      description_en: updated.description_en,
      price_cop: updated.price_cop,
      price_tier_1: updated.price_tier_1,
      price_tier_2: updated.price_tier_2,
      base_price_cop: updated.base_price_cop,
      priceUnit: updated.priceUnit,
      priceUsd: updated.priceUsd,
      quickbooksCode: updated.quickbooksCode,
      category: updated.category,
      subcategory: updated.subcategory,
    }));
  };

  const addBlockToDay = (dayLabel) => {
    const count = cart.filter(i => (i.dayLabel || "Sin día") === dayLabel).length;
    setCart(prev => [...prev, {
      _uid: `block_${Date.now()}_${Math.random()}`,
      type: "block", html: "", dayLabel, sortOrder: count,
    }]);
  };

  const addManualToDay = (dayLabel) => {
    const count = cart.filter(i => (i.dayLabel || "Sin día") === dayLabel).length;
    setCart(prev => [...prev, { ...mapManualToCartItem(), dayLabel, sortOrder: count }]);
  };

  const addPresetToDay = (dayLabel, preset) => {
    const accom = kickoff?.accommodationName || "";
    const checkinTime  = kickoff?.checkIn  || "3:00 PM";
    const checkoutTime = kickoff?.checkOut || "11:00 AM";
    const presets = {
      checkin: (() => {
        const ci = allItineraryItemsRef.current.find(i => /^check.?in$/i.test((i.name_en||"").trim()) || /^check.?in$/i.test((i.name_es||"").trim()));
        return {
          name: "Check-in", name_en: "Check-in", category: "services",
          timeLabel: checkinTime,
          ...(accom ? { location: accom } : {}),
          description_es: ci?.description_es || `Su villa estará disponible a partir de las ${checkinTime}.${accom ? ` Nos encontraremos en ${accom} para acompañarlos durante el proceso de check-in.` : " Estaremos con ustedes para acompañarlos durante el proceso."} Por favor avísennos su hora estimada de llegada.`,
          description_en: ci?.description   || `Your villa will be available from ${checkinTime}.${accom ? ` We will meet you at ${accom} to accompany you through the check-in process.` : " We will be there to accompany you through the process."} Please let us know your estimated arrival time.`,
        };
      })(),
      breakfast: (() => {
        const s = allItineraryItemsRef.current.find(i => /breakfast/i.test(i.name_en) || /desayuno/i.test(i.name_es));
        return {
          name:    s?.name_es || "Desayuno en la Villa",
          name_en: s?.name_en || "Breakfast at the Villa",
          category: "services",
          timeLabel: "9:00 AM",
          ...(s?.image ? { image: s.image } : {}),
          description_es: s?.description?.es || s?.description_es || "Una mezcla de desayunos locales e internacionales será servida en su comedor. El servicio de cocinero está incluido con el alquiler de la villa.",
          description_en: s?.description?.en || s?.description_en || "A mix of local and international breakfast dishes will be served in your dining room. Cook service is included with the villa rental.",
        };
      })(),
      boatday: (() => {
        const isBd = x => /\bboat\s*(day|trip|tour)\b/i.test(x?.name_en) || /\b(día de bote|paseo en bote|bote)\b/i.test(x?.name_es);
        // services sheet (no-catalog) takes priority over catalog
        const s = allItineraryItemsRef.current.find(isBd) || itineraryItems.find(isBd);
        const svc = !s ? services.find(isBd) : null;
        const boatNameVal = kickoff?.boatName || s?.name_es || svc?.name_es || "";
        const dockName    = kickoff?.dock || "";
        const boatImg     = s?.image || svc?.image || "";
        const boatPrefix_es = boatNameVal ? `**Bote:** ${boatNameVal}${dockName ? `\n**Muelle:** ${dockName}` : ""}\n\n` : (dockName ? `**Muelle:** ${dockName}\n\n` : "");
        const boatPrefix_en = boatNameVal ? `**Boat:** ${boatNameVal}${dockName ? `\n**Dock:** ${dockName}` : ""}\n\n` : (dockName ? `**Dock:** ${dockName}\n\n` : "");
        // Single consolidated card — boat info + activity description in one
        const cityNormBd = (kickoff?.city || "").toLowerCase();
        const isCtgBd = /ctg|cartagena/.test(cityNormBd);
        const boatDayTitle = isCtgBd ? "Boat Trip to the Rosario Islands" : "Boat Day";
        const boatDayTitle_es = isCtgBd ? "Paseo en Bote — Islas del Rosario" : "Día de Bote";
        return {
          name:    boatDayTitle,
          name_en: boatDayTitle,
          name_es: boatDayTitle_es,
          category: "actividades",
          timeLabel: "10:00 AM",
          ...(boatNameVal ? { location: boatNameVal } : {}),
          ...(boatImg ? { image: boatImg } : {}),
          description_es: boatPrefix_es + (s?.description_es || svc?.description?.es || `¡Día de bote! Salida a las 10:00 AM. Recuerden traer protector solar y traje de baño. Su concierge estará presente para coordinar todo el día.`),
          description_en: boatPrefix_en + (s?.description || s?.description_en || svc?.description?.en || `Boat day! Departure at 10:00 AM. Please bring sunscreen and swimwear. Your concierge will be there to coordinate the full day.`),
        };
      })(),
      pickup: (() => {
        const guestName = kickoff?.guestName || "";
        const accom = kickoff?.accommodationName || "the accommodation";
        const accomEs = kickoff?.accommodationName || "el alojamiento";
        // Sheet template for airport pickup — use if available
        const sheetPickup = allItineraryItemsRef.current.find(i =>
          /pick.?up.*airport|airport.*pick.?up|recogida.*aero/i.test(i.name_en) ||
          /pick.?up.*airport|airport.*pick.?up|recogida.*aero/i.test(i.name_es)
        );
        // Always show all vehicle options — group may arrive on separate flights
        const vehicleOptions = {
          en: `**SUV** (1–3 pax) · $130,000 COP per vehicle\n**Mini Van** (3–6 pax) · $195,000 COP per vehicle\n**Master Van** (6–8 pax) · $255,000 COP per vehicle\n**Sprinter** (9–10 pax) · $370,000 COP per vehicle`,
          es: `**SUV** (1–3 pax) · $130,000 COP por vehículo\n**Mini Van** (3–6 pax) · $195,000 COP por vehículo\n**Master Van** (6–8 pax) · $255,000 COP por vehículo\n**Sprinter** (9–10 pax) · $370,000 COP por vehículo`,
          note: "Ver opciones de transporte",
        };
        // Airport name by city — parse first city code for arrival (multi-city support)
        const AIRPORTS = {
          ctg: { en: "Rafael Núñez International Airport", es: "Aeropuerto Internacional Rafael Núñez", code: "CTG" },
          cartagena: { en: "Rafael Núñez International Airport", es: "Aeropuerto Internacional Rafael Núñez", code: "CTG" },
          mde: { en: "José María Córdova International Airport", es: "Aeropuerto Internacional José María Córdova", code: "MDE" },
          medellin: { en: "José María Córdova International Airport", es: "Aeropuerto Internacional José María Córdova", code: "MDE" },
          medellín: { en: "José María Córdova International Airport", es: "Aeropuerto Internacional José María Córdova", code: "MDE" },
          bog: { en: "El Dorado International Airport", es: "Aeropuerto Internacional El Dorado", code: "BOG" },
          bogota: { en: "El Dorado International Airport", es: "Aeropuerto Internacional El Dorado", code: "BOG" },
          bogotá: { en: "El Dorado International Airport", es: "Aeropuerto Internacional El Dorado", code: "BOG" },
          cdmx: { en: "Benito Juárez International Airport", es: "Aeropuerto Internacional Benito Juárez", code: "MEX" },
          mexico: { en: "Benito Juárez International Airport", es: "Aeropuerto Internacional Benito Juárez", code: "MEX" },
        };
        const cityRawFull = (kickoff?._rowCity || kickoff?.city || "").toLowerCase();
        const cityRaw = cityRawFull.split(",")[0].trim(); // first city = arrival city
        const airport = AIRPORTS[cityRaw] || { en: "the airport", es: "el aeropuerto", code: "" };
        // Try to get arrival flight info
        let arrFlight = null;
        try { const arr = JSON.parse(kickoff?.arrivals || "[]"); arrFlight = arr.find(a => a.flightNumber) || null; } catch {}
        const flightNum = arrFlight?.flightNumber || "";
        const arrTime = arrFlight?.time || "";
        const items = [];
        // 1. Flight info (if available)
        if (flightNum) {
          items.push({
            name: `Flight ${flightNum}`, name_en: `Flight ${flightNum}`,
            name_es: `Vuelo ${flightNum}`,
            category: "transportation",
            timeLabel: arrTime,
            description_en: `Flight: **${flightNum}**${arrTime ? `\nArrival: ${arrTime}` : ""}`,
            description_es: `Vuelo: **${flightNum}**${arrTime ? `\nLlegada: ${arrTime}` : ""}`,
          });
        }
        // 2. Arrive at airport — title only, no description (#49)
        items.push({
          name: `Arrive at ${airport.en}`, name_en: `Arrive at ${airport.en}`,
          name_es: `Llegada al ${airport.es}`,
          category: "transportation",
          timeLabel: arrTime,
          description_en: "",
          description_es: "",
        });
        // 3. Pickup message — use Sheet template if available (#51)
        const pickupBaseEn = sheetPickup?.description || sheetPickup?.description_en ||
          `When you come out, make sure you turn to the **right** where you will find our representative waiting to direct you to the vehicle. Even if you arrive in separate groups, your reservation will always be under the group leader's name: **${guestName || "group leader"}**`;
        const pickupBaseEs = sheetPickup?.description_es ||
          `Al salir, gira a la **derecha** donde encontrarás a nuestro representante esperando para dirigirte al vehículo. Aunque lleguen en grupos separados, su reserva siempre estará a nombre de: **${guestName || "líder del grupo"}**`;
        items.push({
          name: "Airport Transfer to the Villa", name_en: "Airport Transfer to the Villa",
          name_es: "Traslado del aeropuerto a la villa",
          category: "transportation",
          timeLabel: arrTime,
          description_en: `${pickupBaseEn}\n\n**Transport options:**\n${vehicleOptions.en}\n\n_All vehicles include A/C and luggage. Services between 19:00–6:00 generate a 10% night fee._`,
          description_es: `${pickupBaseEs}\n\n**Opciones de transporte:**\n${vehicleOptions.es}\n\n_Todos los vehículos incluyen A/C y equipaje. Servicios entre 19:00–6:00 generan un recargo nocturno del 10%._`,
          cancellation: "Cancellations made less than 24 hours before the scheduled pickup are non-refundable.",
        });
        return items;
      })(),
      checkout: (() => {
        const co = allItineraryItemsRef.current.find(i => /^check.?out$/i.test((i.name_en||"").trim()) || /^check.?out$/i.test((i.name_es||"").trim()));
        return {
          name: "Check-out", name_en: "Check-out", category: "services",
          timeLabel: checkoutTime,
          ...(accom ? { location: accom } : {}),
          description_es: co?.description_es || `El check-out es a las ${checkoutTime}.${accom ? ` Si necesitan guardar equipaje en ${accom} o coordinar un late check-out, por favor avísennos con anticipación.` : " Si necesitan guardar equipaje o coordinar un late check-out, avísennos con anticipación."}`,
          description_en: co?.description   || `Check-out is at ${checkoutTime}.${accom ? ` If you need to store luggage at ${accom} or arrange a late check-out, please let us know in advance.` : " If you need to store luggage or arrange a late check-out, please let us know in advance."}`,
        };
      })(),
      departure: (() => {
        const guestName = kickoff?.guestName || "";
        const accomEs = kickoff?.accommodationName || "el alojamiento";
        const AIRPORTS_DEP = {
          ctg: { en: "Rafael Núñez International Airport", es: "Aeropuerto Internacional Rafael Núñez", code: "CTG" },
          cartagena: { en: "Rafael Núñez International Airport", es: "Aeropuerto Internacional Rafael Núñez", code: "CTG" },
          mde: { en: "José María Córdova International Airport", es: "Aeropuerto Internacional José María Córdova", code: "MDE" },
          medellin: { en: "José María Córdova International Airport", es: "Aeropuerto Internacional José María Córdova", code: "MDE" },
          medellín: { en: "José María Córdova International Airport", es: "Aeropuerto Internacional José María Córdova", code: "MDE" },
          bog: { en: "El Dorado International Airport", es: "Aeropuerto Internacional El Dorado", code: "BOG" },
          bogota: { en: "El Dorado International Airport", es: "Aeropuerto Internacional El Dorado", code: "BOG" },
          bogotá: { en: "El Dorado International Airport", es: "Aeropuerto Internacional El Dorado", code: "BOG" },
          cdmx: { en: "Benito Juárez International Airport", es: "Aeropuerto Internacional Benito Juárez", code: "MEX" },
          mexico: { en: "Benito Juárez International Airport", es: "Aeropuerto Internacional Benito Juárez", code: "MEX" },
        };
        const cityRawFull = (kickoff?._rowCity || kickoff?.city || "").toLowerCase();
        const cityCodes = cityRawFull.split(",").map(s=>s.trim()).filter(Boolean);
        const cityRaw = cityCodes[cityCodes.length - 1] || cityRawFull; // last city = departure city
        const airport = AIRPORTS_DEP[cityRaw] || { en: "the airport", es: "el aeropuerto", code: "" };
        // Try departure flight info
        let depFlight = null;
        try { const dep = JSON.parse(kickoff?.departures || "[]"); depFlight = dep.find(a => a.flightNumber) || null; } catch {}
        const flightNum = depFlight?.flightNumber || "";
        const depTime = depFlight?.time || "";
        const vehicleOptions = {
          en: `**SUV** (1–3 pax) · $130,000 COP per vehicle\n**Mini Van** (3–6 pax) · $195,000 COP per vehicle\n**Master Van** (6–8 pax) · $255,000 COP per vehicle\n**Sprinter** (9–10 pax) · $370,000 COP per vehicle`,
          es: `**SUV** (1–3 pax) · $130,000 COP por vehículo\n**Mini Van** (3–6 pax) · $195,000 COP por vehículo\n**Master Van** (6–8 pax) · $255,000 COP por vehículo\n**Sprinter** (9–10 pax) · $370,000 COP por vehículo`,
        };
        const items = [];
        if (flightNum) {
          items.push({
            name: `Flight ${flightNum}`, name_en: `Flight ${flightNum}`, name_es: `Vuelo ${flightNum}`,
            category: "transportation", timeLabel: depTime,
            description_en: `Flight: **${flightNum}**${depTime ? `\nDeparture: ${depTime}` : ""}`,
            description_es: `Vuelo: **${flightNum}**${depTime ? `\nSalida: ${depTime}` : ""}`,
          });
        }
        // Always: airport transfer item
        items.push({
          name: "Airport Transfer to the Villa",
          name_en: "Airport Transfer to the Villa",
          name_es: "Traslado al aeropuerto",
          category: "transportation", timeLabel: depTime,
          description_en: `Your transfer from the villa to **${airport.en}**${airport.code ? ` (${airport.code})` : ""} will be coordinated. Please confirm your flight time so we can schedule the pickup and ensure you arrive with enough time.\n\n**Transport options:**\n${vehicleOptions.en}\n\n_All vehicles include A/C and luggage. Services between 19:00–6:00 generate a 10% night fee._`,
          description_es: `Se coordinará el traslado desde la villa hasta el **${airport.es}**${airport.code ? ` (${airport.code})` : ""}. Avísanos la hora de tu vuelo para organizar la salida con suficiente tiempo.\n\n**Opciones de transporte:**\n${vehicleOptions.es}\n\n_Todos los vehículos incluyen A/C y equipaje. Servicios entre 19:00–6:00 generan un recargo nocturno del 10%._`,
        });
        // Always: departure marker item
        items.push({
          name: `Departure from ${airport.en}`,
          name_en: `Departure from ${airport.en}`,
          name_es: `Salida desde ${airport.es}`,
          category: "transportation", timeLabel: depTime,
          description_en: "",
          description_es: "",
        });
        return items;
      })(),
      foodonboard: (() => {
        // Single grouped item listing all food-on-board options (#52)
        const isFob = s => {
          const n = (s.name_en || s.name || "").toLowerCase();
          return (n.includes("food") && n.includes("board")) ||
            (n.includes("chef") && n.includes("board")) ||
            (n.includes("self") && n.includes("catering")) ||
            (n.includes("boat") && n.includes("lunch")) ||
            (n.includes("catering")) ||
            ((s.name||"").toLowerCase().includes("comida") && (s.name||"").toLowerCase().includes("bord"));
        };
        const catalogItems = services.filter(isFob);
        const fmt = n => new Intl.NumberFormat("es-CO").format(n);
        if (catalogItems.length > 0) {
          const optEn = catalogItems.map(s => `• ${s.name_en || s.name}${s.price_cop ? ` — ${fmt(s.price_cop)} COP per person` : ""}`).join("\n");
          const optEs = catalogItems.map(s => `• ${s.name || s.name_en}${s.price_cop ? ` — ${fmt(s.price_cop)} COP por persona` : ""}`).join("\n");
          return {
            name: "Food on Board", name_en: "Food on Board", name_es: "Comida a bordo",
            category: "chef", timeLabel: "",
            description_en: `Food service for your boat day. Please choose one option:\n\n${optEn}`,
            description_es: `Servicio de comida para tu día de bote. Por favor elige una opción:\n\n${optEs}`,
            cancellation: "Once a food option is confirmed, cancellations made less than 24 hours before the boat day are non-refundable.",
            subItems: catalogItems.map(s => ({ name: s.name_en || s.name, nameEs: s.name || s.name_en, menuUrl: s.menuUrl || "", image: s.image || "" })),
          };
        }
        return {
          name: "Food on Board", name_en: "Food on Board", name_es: "Comida a bordo", category: "chef",
          timeLabel: "",
          description_es: "Servicio de comida a bordo del bote. Menú a definir — avísanos si tienen restricciones alimentarias o preferencias.",
          description_en: "Food service on board the boat. Menu to be defined — let us know if you have any dietary restrictions or preferences.",
          cancellation: "Once a food option is confirmed, cancellations made less than 24 hours before the boat day are non-refundable.",
        };
      })(),
      chefdinner: (() => {
        // Single grouped item listing all chef dinner options (#52)
        const isChefDinner = s => {
          if (s.category !== "chef") return false;
          const n = (s.name_en || s.name || "").toLowerCase();
          const nEs = (s.name || "").toLowerCase();
          return n.includes("dinner") || nEs.includes("cena") || nEs.includes("chef dinner");
        };
        const catalogItems = services.filter(isChefDinner);
        const fmt = n => new Intl.NumberFormat("es-CO").format(n);
        if (catalogItems.length > 0) {
          const optEn = catalogItems.map(s => `• ${s.name_en || s.name}${s.price_cop ? ` — ${fmt(s.price_cop)} COP per person` : ""}`).join("\n");
          const optEs = catalogItems.map(s => `• ${s.name || s.name_en}${s.price_cop ? ` — ${fmt(s.price_cop)} COP por persona` : ""}`).join("\n");
          return {
            name: "Chef Dinner", name_en: "Chef Dinner", name_es: "Cena con Chef",
            category: "chef", timeLabel: "7:00 PM",
            description_en: `Private dinner prepared by a chef at the villa. Please choose one menu:\n\n${optEn}`,
            description_es: `Cena privada preparada por chef en la villa. Por favor elige un menú:\n\n${optEs}`,
            cancellation: "Once the menu is confirmed, cancellations made less than 48 hours in advance are non-refundable.",
            subItems: catalogItems.map(s => ({ name: s.name_en || s.name, nameEs: s.name || s.name_en, menuUrl: s.menuUrl || "", image: s.image || "" })),
          };
        }
        return {
          name: "Chef Dinner", name_en: "Chef Dinner", name_es: "Cena con Chef", category: "chef",
          timeLabel: "7:00 PM",
          description_es: "Cena privada preparada por chef en la villa. El menú y los horarios se coordinan con anticipación.",
          description_en: "Private dinner prepared by a chef at the villa. Menu and timing are coordinated in advance.",
          cancellation: "Once the menu is confirmed, cancellations made less than 48 hours in advance are non-refundable.",
        };
      })(),
      beachclub: (() => {
        // Single grouped item listing all beach club options (#53)
        const isBeachClub = s => s.category === "beach-clubs";
        const cityNorm = (kickoff?.city || "").toLowerCase();
        let catalogItems = services.filter(isBeachClub);
        if (cityNorm.includes("cartagena")) {
          const islas = catalogItems.filter(s =>
            (s.name || "").toLowerCase().includes("rosario") ||
            (s.name_en || "").toLowerCase().includes("rosario") ||
            (s.location || "").toLowerCase().includes("rosario") ||
            (s.location_es || "").toLowerCase().includes("rosario")
          );
          if (islas.length > 0) catalogItems = islas;
        }
        if (cityNorm && catalogItems.length > 1) {
          const byCty = catalogItems.filter(s => !s.city || s.city.includes(cityNorm) || cityNorm.includes(s.city));
          if (byCty.length > 0) catalogItems = byCty;
        }
        const fmt = n => new Intl.NumberFormat("es-CO").format(n);
        if (catalogItems.length > 0) {
          const optEn = catalogItems.map(s => `• ${s.name_en || s.name}${s.price_cop ? ` — ${fmt(s.price_cop)} COP per person` : ""}`).join("\n");
          const optEs = catalogItems.map(s => `• ${s.name || s.name_en}${s.price_cop ? ` — ${fmt(s.price_cop)} COP por persona` : ""}`).join("\n");
          const BEACH_CANCEL = "Day passes are non-refundable once confirmed. Changes or cancellations must be requested at least 48 hours in advance.";
          return {
            name: "Beach Club", name_en: "Beach Club", name_es: "Beach Club",
            category: "beach-clubs", timeLabel: "11:00 AM",
            description_en: `Beach club day. Please choose one option:\n\n${optEn}`,
            description_es: `Día de beach club. Por favor elige una opción:\n\n${optEs}`,
            cancellation: BEACH_CANCEL,
          };
        }
        return {
          name: "Beach Club", name_en: "Beach Club", category: "beach-clubs",
          timeLabel: "11:00 AM",
          description_es: "Día de beach club. Les daremos todos los detalles de acceso, horarios y servicios disponibles.",
          description_en: "Beach club day. We will provide all the details on access, hours, and available services.",
          cancellation: "Day passes are non-refundable once confirmed. Changes or cancellations must be requested at least 48 hours in advance.",
        };
      })(),
      wateractivities: (() => {
        const isWa = s => {
          const n = (s.name_en || s.name || s.name_es || "").toLowerCase();
          return n.includes("water activ") || n.includes("flite") || n.includes("jet ski") ||
                 n.includes("jet-ski") || n.includes("jetski") || n.includes("kayak") ||
                 n.includes("snorkel") || n.includes("paddleboard") || n.includes("paddle board") ||
                 n.includes("wakeboard") || n.includes("kitesurf") || n.includes("flyboard") ||
                 n.includes("kite surf") || n.includes("actividad acuá") || n.includes("actividades acuá");
        };
        const cityNormWa = (kickoff?.city || "").toLowerCase().split(",")[0].trim();
        let catalogItems = services.filter(isWa);
        if (cityNormWa && catalogItems.length > 1) {
          const byCty = catalogItems.filter(s => !s.city || s.city.includes(cityNormWa) || cityNormWa.includes(s.city));
          if (byCty.length > 0) catalogItems = byCty;
        }
        const fmt = n => new Intl.NumberFormat("es-CO").format(n);
        if (catalogItems.length > 0) {
          const optEn = catalogItems.map(s => `• ${s.name_en || s.name}${s.price_cop ? ` — ${fmt(s.price_cop)} COP per person` : ""}`).join("\n");
          const optEs = catalogItems.map(s => `• ${s.name || s.name_en}${s.price_cop ? ` — ${fmt(s.price_cop)} COP por persona` : ""}`).join("\n");
          const firstImg = catalogItems.find(s => s.image)?.image || "";
          return {
            name: "Water Activities", name_en: "Water Activities", name_es: "Actividades Acuáticas",
            category: "actividades", timeLabel: "10:00 AM",
            ...(firstImg ? { image: firstImg } : {}),
            description_en: `Water activities available during your stay. Please let us know which ones interest you:\n\n${optEn}\n\n_We will coordinate availability, times and logistics in advance._`,
            description_es: `Actividades acuáticas disponibles durante tu estadía. Dinos cuáles te interesan:\n\n${optEs}\n\n_Coordinamos disponibilidad, horarios y logística con anticipación._`,
            cancellation: "Water activities require coordination in advance. Cancellations with less than 24 hours notice may not be refundable.",
          };
        }
        return {
          name: "Water Activities", name_en: "Water Activities", name_es: "Actividades Acuáticas",
          category: "actividades",
          timeLabel: "10:00 AM",
          description_es: "Actividades acuáticas a coordinar. Confirmamos disponibilidad y detalles con anticipación.",
          description_en: "Water activities to be coordinated. We will confirm availability and details in advance.",
        };
      })(),
      recommendations: (() => {
        const cityRaw = (kickoff?.city || "").toLowerCase();
        const isCtg  = cityRaw.includes("ctg") || cityRaw.includes("cartagena");
        const isMde  = cityRaw.includes("mde") || cityRaw.includes("medell");
        const isCdmx = cityRaw.includes("cdmx") || cityRaw.includes("mexico") || cityRaw.includes("méx");
        const cityNameEn = isCtg ? "Cartagena" : isMde ? "Medellín" : isCdmx ? "Mexico City" : (kickoff?.city || "your destination");
        const cityNameEs = isCtg ? "Cartagena" : isMde ? "Medellín" : isCdmx ? "Ciudad de México" : (kickoff?.city || "tu destino");
        const descEn = isCtg
          ? `☕ **Coffee & Bakeries**\nCafe San Alberto, Libertario, Epoca Cafe Bar, La Manchuria, Ely\n\n🥞 **Brunch**\nAl Alma, Ely Centro Histórico, Epoca Cafe Bar\n\n🍽️ **Lunch**\nPezetarian, Kona, Buena Vida Marisquería\n\n🌅 **Rooftops**\nTownhouse Cartagena, Apogeo, Buena Vida, Mirador\n\n🛍️ **Shopping**\nLa Serrezuela Mall · Walled City boutiques: Soloio, Agua de Leon, St Dom\n\n📍 **Places to Visit**\nPlaza Santo Domingo, Plaza de Bolívar, Museo del Oro Zenú, San Pedro Claver Church`
          : isMde
          ? `☕ **Coffee**\nCafé Velvet, Pergamino, Azahar\n\n🍽️ **Lunch**\nEl Cielo, Carmen, Santō\n\n🌅 **Rooftops & Bars**\nBarrio Colombia, Botánica\n\n📍 **Places to Visit**\nEl Poblado, Laureles, Jardín Botánico, Plaza Botero`
          : `☕ **Coffee**\nCafé Nin, Quentin Bakery\n\n🍽️ **Lunch**\nLimosneros, Contramar, Quintonil\n\n🌅 **Bars & Nightlife**\nParlamento, Bar Oriente, Roma Norte\n\n📍 **Places to Visit**\nCondesa, Roma Norte, Coyoacán, Zócalo`;
        const descEs = isCtg
          ? `☕ **Cafés y Panaderías**\nCafe San Alberto, Libertario, Epoca Cafe Bar, La Manchuria, Ely\n\n🥞 **Brunch**\nAl Alma, Ely Centro Histórico, Epoca Cafe Bar\n\n🍽️ **Almuerzo**\nPezetarian, Kona, Buena Vida Marisquería\n\n🌅 **Rooftops**\nTownhouse Cartagena, Apogeo, Buena Vida, Mirador\n\n🛍️ **Compras**\nCentro Comercial La Serrezuela · Boutiques Ciudad Amurallada: Soloio, Agua de León, St Dom\n\n📍 **Lugares para Visitar**\nPlaza Santo Domingo, Plaza de Bolívar, Museo del Oro Zenú, Iglesia de San Pedro Claver`
          : isMde
          ? `☕ **Café**\nCafé Velvet, Pergamino, Azahar\n\n🍽️ **Almuerzo**\nEl Cielo, Carmen, Santō\n\n🌅 **Rooftops y Bares**\nBarrio Colombia, Botánica\n\n📍 **Lugares para Visitar**\nEl Poblado, Laureles, Jardín Botánico, Plaza Botero`
          : `☕ **Café**\nCafé Nin, Quentin Bakery\n\n🍽️ **Almuerzo**\nLimosneros, Contramar, Quintonil\n\n🌅 **Bares y Vida Nocturna**\nParlamento, Bar Oriente, Roma Norte\n\n📍 **Lugares para Visitar**\nCondesa, Roma Norte, Coyoacán, Zócalo`;
        return {
          name: "Nota",
          name_en: "Note",
          name_es: "Nota",
          category: "recommendations",
          timeLabel: "",
          description_es: descEs,
          description_en: descEn,
        };
      })(),
      rec_desayuno: (() => {
        const c = (kickoff?.city || "").toLowerCase();
        const isCtg = /ctg|cartagena/.test(c), isMde = /mde|medell/.test(c);
        const en = isCtg ? `☕ **Coffee & Breakfast**\nCafe San Alberto · Libertario · Epoca Cafe Bar · La Manchuria · Ely`
          : isMde ? `☕ **Coffee & Breakfast**\nCafé Velvet · Pergamino · Azahar · Urbania`
          : `☕ **Coffee & Breakfast**\nCafé Nin · Quentin Bakery · Lalo · Cardinal`;
        const es = isCtg ? `☕ **Cafés y Desayunos**\nCafe San Alberto · Libertario · Epoca Cafe Bar · La Manchuria · Ely`
          : isMde ? `☕ **Cafés y Desayunos**\nCafé Velvet · Pergamino · Azahar · Urbania`
          : `☕ **Cafés y Desayunos**\nCafé Nin · Quentin Bakery · Lalo · Cardinal`;
        return { name: "Nota", name_en: "Note", name_es: "Nota", category: "recommendations", timeLabel: "", description_en: en, description_es: es };
      })(),
      rec_brunch: (() => {
        const c = (kickoff?.city || "").toLowerCase();
        const isCtg = /ctg|cartagena/.test(c), isMde = /mde|medell/.test(c);
        const en = isCtg ? `🥞 **Brunch**\nAl Alma · Ely Centro Histórico · Epoca Cafe Bar · Townhouse Cartagena`
          : isMde ? `🥞 **Brunch**\nCafé Velvet · Pergamino · El Social · Urbania`
          : `🥞 **Brunch**\nLalo · El Parnita · Rosetta · Fonda Fina`;
        const es = isCtg ? `🥞 **Brunch**\nAl Alma · Ely Centro Histórico · Epoca Cafe Bar · Townhouse Cartagena`
          : isMde ? `🥞 **Brunch**\nCafé Velvet · Pergamino · El Social · Urbania`
          : `🥞 **Brunch**\nLalo · El Parnita · Rosetta · Fonda Fina`;
        return { name: "Nota", name_en: "Note", name_es: "Nota", category: "recommendations", timeLabel: "", description_en: en, description_es: es };
      })(),
      rec_almuerzo: (() => {
        const c = (kickoff?.city || "").toLowerCase();
        const isCtg = /ctg|cartagena/.test(c), isMde = /mde|medell/.test(c);
        const en = isCtg ? `🍽️ **Lunch**\nPezetarian · Kona · Buena Vida Marisquería · Cande · La Cevichería`
          : isMde ? `🍽️ **Lunch**\nEl Cielo · Carmen · Santō · Alambique · Parce`
          : `🍽️ **Lunch**\nLimosneros · Contramar · Quintonil · Pujol · Baltra`;
        const es = isCtg ? `🍽️ **Almuerzo**\nPezetarian · Kona · Buena Vida Marisquería · Cande · La Cevichería`
          : isMde ? `🍽️ **Almuerzo**\nEl Cielo · Carmen · Santō · Alambique · Parce`
          : `🍽️ **Almuerzo**\nLimosneros · Contramar · Quintonil · Pujol · Baltra`;
        return { name: "Nota", name_en: "Note", name_es: "Nota", category: "recommendations", timeLabel: "", description_en: en, description_es: es };
      })(),
      rec_cena: (() => {
        const c = (kickoff?.city || "").toLowerCase();
        const isCtg = /ctg|cartagena/.test(c), isMde = /mde|medell/.test(c);
        const en = isCtg ? `🌙 **Dinner**\nLa Vitrola · Cande · Getsemaní Steak House · El Santísimo · Cúrate`
          : isMde ? `🌙 **Dinner**\nEl Cielo · Carmen · Oci.mde · La Provincia · Bonuar`
          : `🌙 **Dinner**\nPujol · Quintonil · Sartoria · Máximo Bistrot · Rosetta`;
        const es = isCtg ? `🌙 **Cena**\nLa Vitrola · Cande · Getsemaní Steak House · El Santísimo · Cúrate`
          : isMde ? `🌙 **Cena**\nEl Cielo · Carmen · Oci.mde · La Provincia · Bonuar`
          : `🌙 **Cena**\nPujol · Quintonil · Sartoria · Máximo Bistrot · Rosetta`;
        return { name: "Nota", name_en: "Note", name_es: "Nota", category: "recommendations", timeLabel: "", description_en: en, description_es: es };
      })(),
      rec_bares: (() => {
        const c = (kickoff?.city || "").toLowerCase();
        const isCtg = /ctg|cartagena/.test(c), isMde = /mde|medell/.test(c);
        const en = isCtg ? `🍷 **Bars**\nEl Barón · Abaco · Demente · Mirador del Castillo · La Boquilla`
          : isMde ? `🍷 **Bars**\nBotánica · Barrio Colombia · El Almacén · Salon Amador`
          : `🍷 **Bars**\nParlamento · Bar Oriente · Hanky Panky · Baltra · Bósforo`;
        const es = isCtg ? `🍷 **Bares**\nEl Barón · Abaco · Demente · Mirador del Castillo · La Boquilla`
          : isMde ? `🍷 **Bares**\nBotánica · Barrio Colombia · El Almacén · Salon Amador`
          : `🍷 **Bares**\nParlamento · Bar Oriente · Hanky Panky · Baltra · Bósforo`;
        return { name: "Nota", name_en: "Note", name_es: "Nota", category: "recommendations", timeLabel: "", description_en: en, description_es: es };
      })(),
      rec_rooftops: (() => {
        const c = (kickoff?.city || "").toLowerCase();
        const isCtg = /ctg|cartagena/.test(c), isMde = /mde|medell/.test(c);
        const en = isCtg ? `🌅 **Rooftops**\nTownhouse Cartagena · Apogeo · Buena Vida · Mirador del Castillo`
          : isMde ? `🌅 **Rooftops**\nBarrio Colombia · Botánica · El Social`
          : `🌅 **Rooftops**\nMansalva · Nômade · Terraza Cha Cha Chá · Bar Oriente`;
        const es = isCtg ? `🌅 **Rooftops**\nTownhouse Cartagena · Apogeo · Buena Vida · Mirador del Castillo`
          : isMde ? `🌅 **Rooftops**\nBarrio Colombia · Botánica · El Social`
          : `🌅 **Rooftops**\nMansalva · Nômade · Terraza Cha Cha Chá · Bar Oriente`;
        return { name: "Nota", name_en: "Note", name_es: "Nota", category: "recommendations", timeLabel: "", description_en: en, description_es: es };
      })(),
      rec_clubs: (() => {
        const c = (kickoff?.city || "").toLowerCase();
        const isCtg = /ctg|cartagena/.test(c), isMde = /mde|medell/.test(c);
        const en = isCtg ? `🎵 **Night Clubs**\nEXO · Mister Babilla · Noches de Diciembre · La Carbonera`
          : isMde ? `🎵 **Night Clubs**\nEl Eslabon Prendido · Danzón · El Social · Bonuar`
          : `🎵 **Night Clubs**\nPatrica · La Purísima · El Imperial · Congo Bar`;
        const es = isCtg ? `🎵 **Night Clubs**\nEXO · Mister Babilla · Noches de Diciembre · La Carbonera`
          : isMde ? `🎵 **Night Clubs**\nEl Eslabon Prendido · Danzón · El Social · Bonuar`
          : `🎵 **Night Clubs**\nPatrica · La Purísima · El Imperial · Congo Bar`;
        return { name: "Nota", name_en: "Note", name_es: "Nota", category: "recommendations", timeLabel: "", description_en: en, description_es: es };
      })(),
      rec_actividades: (() => {
        const c = (kickoff?.city || "").toLowerCase();
        const isCtg = /ctg|cartagena/.test(c), isMde = /mde|medell/.test(c);
        const en = isCtg ? `🏄 **Activities & Places to Visit**\nPlaza Santo Domingo · Castillo de San Felipe · Museo del Oro Zenú · San Pedro Claver Church · Walled City walking tour · Getsemaní neighborhood · La Boquilla`
          : isMde ? `🏄 **Activities & Places to Visit**\nEl Poblado · Laureles · Jardín Botánico · Plaza Botero · Museo de Antioquia · Comunas cable car`
          : `🏄 **Activities & Places to Visit**\nCondesa · Roma Norte · Coyoacán · Zócalo · Palacio de Bellas Artes · Museo Frida Kahlo · Xochimilco`;
        const es = isCtg ? `🏄 **Actividades y Lugares para Visitar**\nPlaza Santo Domingo · Castillo de San Felipe · Museo del Oro Zenú · Iglesia San Pedro Claver · Tour Ciudad Amurallada · Getsemaní · La Boquilla`
          : isMde ? `🏄 **Actividades y Lugares para Visitar**\nEl Poblado · Laureles · Jardín Botánico · Plaza Botero · Museo de Antioquia · Teleférico Comunas`
          : `🏄 **Actividades y Lugares para Visitar**\nCondesa · Roma Norte · Coyoacán · Zócalo · Palacio de Bellas Artes · Museo Frida Kahlo · Xochimilco`;
        return { name: "Nota", name_en: "Note", name_es: "Nota", category: "recommendations", timeLabel: "", description_en: en, description_es: es };
      })(),
    };
    const p = presets[preset];
    if (!p) return;
    const count = cart.filter(i => (i.dayLabel || "Sin día") === dayLabel).length;
    if (Array.isArray(p)) {
      const now = Date.now();
      // "pickup" (arrival) items must appear before any existing items in the day (#9/#32)
      if (preset === "pickup") {
        setCart(prev => {
          const dayItems = prev.filter(i => (i.dayLabel || "Sin día") === dayLabel);
          const otherItems = prev.filter(i => (i.dayLabel || "Sin día") !== dayLabel);
          const bump = dayItems.map(i => ({ ...i, sortOrder: (i.sortOrder ?? 0) + p.length }));
          const newItems = p.map((item, i) => {
            const uid = `preset_pickup_${now}_${i}`;
            return { ...mapManualToCartItem(), ...item, confirmed: null, _uid: uid, id: uid, dayLabel, sortOrder: i };
          });
          return [...otherItems, ...bump, ...newItems];
        });
        return;
      }
      setCart(prev => [...prev, ...p.map((item, i) => {
        const uid = `preset_${preset}_${now}_${i}`;
        return { ...mapManualToCartItem(), ...item, confirmed: null, _uid: uid, id: uid, dayLabel, sortOrder: count + i };
      })]);
    } else {
      const uid = `preset_${preset}_${Date.now()}`;
      setCart(prev => [...prev, { ...mapManualToCartItem(), ...p, confirmed: null, _uid: uid, id: uid, dayLabel, sortOrder: count }]);
    }
  };

  /* ── Export reservations — item picker ── */
  const [exportModal, setExportModal] = useState(false);
  const [exportSelected, setExportSelected] = useState(new Set());
  const [exportingItems, setExportingItems] = useState(false);

  const handleGenerateReservation = useCallback(() => {
    const allUids = days
      .flatMap(d => d.items.filter(it => it.type !== "block" && it._uid).map(it => it._uid));
    setExportSelected(new Set(allUids));
    setExportModal(true);
  }, [days]);

  useEffect(() => { if (exportTriggerRef) exportTriggerRef.current = handleGenerateReservation; }, [exportTriggerRef, handleGenerateReservation]);

  const handleExportConfirm = async () => {
    const guestName = kickoff?.guestName || kickoff?.tripName || "";
    const concierge = kickoff?.assignedConciergeName || kickoff?.assignedConcierge || "";
    const city      = kickoff?.city || "";
    const kickoffId = kickoff?.id  || "";

    if (!guestName) { alert("El kickoff no tiene nombre del cliente."); return; }

    const selectedItems = days
      .flatMap((d, dayIdx) => d.items
        .filter(it => it.type !== "block" && it._uid && exportSelected.has(it._uid))
        .map(it => ({ ...it, _dayIdx: dayIdx }))
      );

    if (selectedItems.length === 0) { alert("Selecciona al menos un item."); return; }

    // Convert "10:00 AM" / "2:30 PM" → "10:00" / "14:30" for ISO date
    const to24h = (tl) => {
      if (!tl) return "";
      const m12 = String(tl).match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
      if (m12) {
        let h = parseInt(m12[1], 10);
        const mn = m12[2];
        if (m12[3].toUpperCase() === "PM" && h !== 12) h += 12;
        if (m12[3].toUpperCase() === "AM" && h === 12) h = 0;
        return `${String(h).padStart(2,"0")}:${mn}`;
      }
      const m24 = String(tl).match(/^(\d{1,2}):(\d{2})$/);
      if (m24) return `${m24[1].padStart(2,"0")}:${m24[2]}`;
      return "";
    };

    const arrDateStr = kickoff?.arrivalDate || kickoff?.checkIn || "";
    const arrDateObj = arrDateStr ? new Date(arrDateStr + "T12:00:00") : null;

    setExportingItems(true);
    try {
      const { data: existing, error: readErr } = await supabase
        .from("kickoffs").select("data").eq("id", "handoffs_v1").maybeSingle();
      if (readErr) throw new Error(readErr.message);
      const d = existing?.data || {};
      const notes = typeof d.internalNotes === "string"
        ? JSON.parse(d.internalNotes) : (d.internalNotes || {});
      const rows = notes.handoffs || [];

      const newRows = [];
      for (const item of selectedItems) {
        const itemName = item.name || item.name_es || item.name_en || "";
        const alreadyExported = rows.some(r =>
          r._kickoffId === kickoffId &&
          (r._itemUid ? r._itemUid === item._uid : r.activity === itemName && r.client === guestName)
        );
        if (alreadyExported) continue;
        const dayDate = arrDateObj
          ? new Date(arrDateObj.getTime() + item._dayIdx * 86400000).toISOString().slice(0, 10)
          : arrDateStr;
        const timeStr = to24h(item.timeLabel);
        const dateVal = dayDate ? (timeStr ? `${dayDate}T${timeStr}` : `${dayDate}T10:00`) : "";
        newRows.push({
          id:              `core_${kickoffId}_${item._uid || Date.now()}`,
          _kickoffId:      kickoffId,
          _itemUid:        item._uid,
          client:          guestName,
          date:            dateVal,
          activity:        itemName,
          operator:        itemName,
          serviceCategory: item.category || "",
          bookingWhere:    city,
          pax:             String(kickoff?.groupSize || ""),
          person:          concierge,
          personLive:      "",
          travefy:         "",
          confirmation:    false,
          confirmPhoto:    "",
          notes:           "",
          status:          "todo",
          precioCliente:   Number(item.priceOverride_cop || item.price_cop || 0),
          precioProveedor: 0,
          gananciaBruta:   0,
          margen:          0,
          currency:        "COP",
          hasCommission:   false,
          commissionPct:   0,
          totalCommission: 0,
        });
      }

      if (newRows.length === 0) {
        setExportingItems(false);
        setExportModal(false);
        alert("Todos los items seleccionados ya están en el Tablero de Reservas.");
        return;
      }

      const merged = {
        ...d,
        internalNotes: JSON.stringify({ ...notes, handoffs: [...newRows, ...rows] }),
      };
      const { error } = await supabase
        .from("kickoffs").upsert({ id: "handoffs_v1", data: merged }, { onConflict: "id" });
      if (error) throw new Error(error.message);

      // Also save to finance_reservations_v1 so they appear in the Pagos reservations board
      try {
        const { data: finEx } = await supabase.from("kickoffs").select("data").eq("id","finance_reservations_v1").maybeSingle();
        const finD = finEx?.data || {};
        const finN = typeof finD.internalNotes === "string" ? JSON.parse(finD.internalNotes) : (finD.internalNotes || {});
        const finRows = finN.reservations || [];
        const fecha = kickoff?.arrivalDate || kickoff?.checkIn || "";
        const checkOut = kickoff?.departureDate || kickoff?.checkOut || "";
        const finNew = newRows.map(r => ({
          name: guestName, fecha, checkOut, city,
          pax: String(kickoff?.groupSize || ""),
          serviceDescription: r.activity,
          conciergeRep: concierge,
          serviceCategory: r.serviceCategory || "",
          precioCOP: r.precioCliente ? String(r.precioCliente) : "", clientTotalUSD: "", precioProveedor: "", currency: "COP",
          servicesStatus: "Confirmed", _source: "itinerary",
          _kickoffId: kickoffId, _itemUid: r._itemUid,
          createdAt: new Date().toISOString(),
        })).filter(r => !finRows.some(x =>
          x._kickoffId === kickoffId && x._itemUid === r._itemUid
        ));
        if (finNew.length > 0) {
          const finMerged = { ...finD, internalNotes: JSON.stringify({ ...finN, reservations: [...finNew, ...finRows] }) };
          await supabase.from("kickoffs").upsert({ id: "finance_reservations_v1", data: finMerged }, { onConflict:"id" });
        }
      } catch {}

      setExportModal(false);
      const n = newRows.length;
      const tripMonth = (kickoff?.arrivalDate || kickoff?.checkIn || "").slice(0, 7);
      const boardUrl = `/?mode=f-reservaciones${tripMonth ? `&month=${tripMonth}` : ""}`;
      const goToBoard = confirm(`✅ ${n} item${n !== 1 ? "s" : ""} de ${guestName} exportado${n !== 1 ? "s" : ""} al Tablero de Reservas.\n\n¿Abrir tablero?`);
      if (goToBoard) window.open(boardUrl, "_blank");
    } catch (e) {
      console.error("exportReservation error:", e);
      alert("Error exportando: " + e.message);
    }
    setExportingItems(false);
  };

  /* ── Save ── */
  const handleSave = async () => {
    try {
      setSaving(true);
      // Rebuild flat cart with clean sortOrders per day, deduplicating by _uid
      const newCart = [];
      const seenUids = new Set();
      days.forEach(({ label, items }) =>
        items.forEach((item, i) => {
          if (item._uid && seenUids.has(item._uid)) return;
          if (item._uid) seenUids.add(item._uid);
          newCart.push({ ...item, dayLabel: label, sortOrder: i });
        })
      );
      await onSave(newCart, dayMeta);
    } catch (e) {
      console.error(e);
      alert("No se pudo guardar el itinerario.");
    } finally {
      setSaving(false);
    }
  };

  if (!kickoff) return null;

  const totalActivities = days.reduce((n, d) => n + d.items.length, 0);

  return (
    <div className="space-y-3">
      {/* ── Top bar ── */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-neutral-400">
          {days.length} {days.length === 1 ? "día" : "días"} · {totalActivities} actividades
          {loadingServices && " · Cargando catálogo…"}
        </p>
        <div className="flex gap-2 flex-wrap">
          <button type="button" onClick={addDay}
            className="px-3 py-1.5 rounded-lg border border-neutral-200 text-xs hover:bg-neutral-50 text-neutral-600">
            + Agregar día
          </button>
          <button type="button" onClick={addSection}
            title="Agregar una sección libre (no cuenta como día)"
            className="px-3 py-1.5 rounded-lg border border-neutral-200 text-xs hover:bg-neutral-50 text-neutral-500">
            + Sección
          </button>
          <button type="button" onClick={autoFillWithDefaults}
            title="Generar días desde fechas de llegada/salida + agrega check-in, check-out y desayunos"
            className="px-3 py-1.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-700 text-xs hover:bg-amber-100">
            🗓️ Fechas + defaults
          </button>
          <button type="button" onClick={handleGenerateReservation} disabled={exportingItems}
            title="Selecciona items del itinerario para enviar al Tablero de Reservas"
            className="px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 text-xs hover:bg-blue-100 disabled:opacity-40 transition">
            📤 Exportar reservas
          </button>
          {/* Save handled by main EditDrawer "Guardar" button above — canvas state syncs via onCartChange */}
        </div>
      </div>

      {/* ── Empty state ── */}
      {days.length === 0 && (
        <div className="text-center py-10 border-2 border-dashed border-neutral-200 rounded-2xl">
          <p className="text-sm text-neutral-400 mb-3">No hay días aún.</p>
          <div className="flex gap-2 justify-center">
            {kickoff?.arrivalDate && kickoff?.departureDate && (
              <button type="button" onClick={autoFillWithDefaults}
                className="px-4 py-2 rounded-lg border border-amber-200 bg-amber-50 text-amber-700 text-xs hover:bg-amber-100">
                🗓️ Generar días desde fechas
              </button>
            )}
            <button type="button" onClick={addDay}
              className="px-4 py-2 rounded-lg bg-neutral-900 text-white text-xs">
              + Crear primer día
            </button>
          </div>
        </div>
      )}

      {/* ── Day sections (drag to reorder) ── */}
      <DndContext sensors={daySensors} collisionDetection={closestCenter} onDragEnd={reorderDays}>
        <SortableContext items={days.map(d => d.label)} strategy={verticalListSortingStrategy}>
          <div className="space-y-3">
            {days.map(({ label, meta, items }) => (
              <SortableDaySection
                key={label}
                label={label}
                meta={meta}
                items={items}
                loadingServices={loadingServices}
                availableDays={days.map(d => d.label)}
                groupSize={parseInt(kickoff?.groupSize || "1", 10) || 1}
                lang={lang}
                onUpdateMeta={patch => upsertDayMeta(label, patch)}
                onRenameLabel={newLabel => renameDayLabel(label, newLabel)}
                onRemoveDay={() => removeDay(label)}
                onUpdateItem={updateItem}
                onRemoveItem={removeItem}
                onDuplicateItem={duplicateItem}
                onResyncItem={resyncItem}
                onReorderItems={(oldIdx, newIdx) => reorderItemsInDay(label, oldIdx, newIdx)}
                onAddManual={() => addBlockToDay(label)}
                onAddPreset={(preset) => addPresetToDay(label, preset)}
                onAddBlock={() => addBlockToDay(label)}
                onAddFromCatalog={() => setCatalogTargetDay(label)}
                onToggleBreakfast={() => {
                  const hasBf = items.some(i => /breakfast/i.test(i.name_en) || /desayuno/i.test(i.name) || /desayuno/i.test(i.name_en));
                  if (hasBf) {
                    setCart(prev => prev.filter(i => !(i.dayLabel === label && (/breakfast/i.test(i.name_en) || /desayuno/i.test(i.name) || /desayuno/i.test(i.name_en)))));
                  } else {
                    addPresetToDay(label, "breakfast");
                  }
                }}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>

      {/* Bottom "+ Add day" button */}
      {days.length > 0 && (
        <button type="button" onClick={addDay}
          className="w-full py-2 rounded-xl border-2 border-dashed border-neutral-200 text-xs text-neutral-400 hover:border-neutral-400 hover:text-neutral-600 transition">
          + Agregar día
        </button>
      )}

      {/* Export reservations picker modal */}
      {exportModal && (() => {
        const exportableItems = days.flatMap(d =>
          d.items.filter(it => it.type !== "block" && it._uid).map(it => ({ ...it, _dayLabel: d.label }))
        );
        const allSelected = exportableItems.length > 0 && exportableItems.every(it => exportSelected.has(it._uid));
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[80vh] flex flex-col">
              <div className="px-5 py-4 border-b flex items-center justify-between">
                <div>
                  <p className="font-semibold text-sm text-neutral-900">Exportar reservas</p>
                  <p className="text-xs text-neutral-400">Selecciona los items a enviar al Tablero de Reservas</p>
                </div>
                <button onClick={() => setExportModal(false)} className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-neutral-100 text-neutral-500 text-sm">✕</button>
              </div>
              <div className="flex-1 overflow-auto p-4 space-y-4">
                {exportableItems.length === 0 ? (
                  <p className="text-xs text-neutral-400 text-center py-6">No hay items exportables en este itinerario.</p>
                ) : days.map(({ label, items }) => {
                  const dayItems = items.filter(it => it.type !== "block" && it._uid);
                  if (dayItems.length === 0) return null;
                  return (
                    <div key={label}>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400 mb-2">{label}</p>
                      <div className="space-y-1">
                        {dayItems.map(item => {
                          const itemName = item.name || item.name_es || item.name_en || "(sin nombre)";
                          const sel = exportSelected.has(item._uid);
                          return (
                            <label key={item._uid} className="flex items-center gap-2.5 p-2 rounded-lg hover:bg-neutral-50 cursor-pointer">
                              <input type="checkbox" checked={sel}
                                onChange={() => setExportSelected(prev => {
                                  const next = new Set(prev);
                                  if (next.has(item._uid)) next.delete(item._uid); else next.add(item._uid);
                                  return next;
                                })}
                                className="w-4 h-4 accent-blue-600 shrink-0" />
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-medium text-neutral-800 truncate">{itemName}</p>
                                {(item.timeLabel || item.category) && (
                                  <p className="text-[10px] text-neutral-400">{[item.timeLabel, item.category].filter(Boolean).join(" · ")}</p>
                                )}
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="px-5 py-3 border-t flex items-center justify-between gap-2">
                <button onClick={() => {
                  const uids = exportableItems.map(it => it._uid);
                  setExportSelected(allSelected ? new Set() : new Set(uids));
                }} className="text-xs text-neutral-500 hover:text-neutral-700 underline">
                  {allSelected ? "Deseleccionar todo" : "Seleccionar todo"}
                </button>
                <div className="flex gap-2">
                  <button onClick={() => setExportModal(false)} className="px-3 py-1.5 rounded-lg border border-neutral-200 text-xs text-neutral-600 hover:bg-neutral-50">
                    Cancelar
                  </button>
                  <button onClick={handleExportConfirm} disabled={exportingItems || exportSelected.size === 0}
                    className="px-4 py-1.5 rounded-lg bg-blue-600 text-white text-xs hover:bg-blue-700 disabled:opacity-40 transition">
                    {exportingItems ? "Exportando…" : `Exportar${exportSelected.size > 0 ? ` (${exportSelected.size})` : ""}`}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Catalog picker modal (per-day) */}
      {catalogTargetDay && (
        <CatalogPickerModal
          services={services}
          clientType={clientTypeOverride ?? kickoff?.clientType ?? 1}
          lang={lang}
          city={kickoff?.city || kickoff?.destination || ""}
          onClose={() => setCatalogTargetDay(null)}
          onPick={svc => {
            const count = cart.filter(i => (i.dayLabel || "Sin día") === catalogTargetDay).length;
            const newItem = mapServiceToCartItem(svc, clientTypeOverride ?? kickoff?.clientType ?? 1, parseInt(kickoff?.groupSize || "1") || 1);
            setCart(prev => [...prev, {
              ...newItem,
              _uid: `${newItem.id}_${Date.now()}_${Math.random()}`,
              dayLabel: catalogTargetDay,
              sortOrder: count,
              displayName: lang === "en" ? (svc.name_en || svc.name || "") : (svc.name || ""),
            }]);
            setCatalogTargetDay(null);
          }}
          onPickMany={(svcs) => {
            const ctType = clientTypeOverride ?? kickoff?.clientType ?? 1;
            const grpSize = parseInt(kickoff?.groupSize || "1") || 1;
            const baseCount = cart.filter(i => (i.dayLabel || "Sin día") === catalogTargetDay).length;
            setCart(prev => [
              ...prev,
              ...svcs.map((svc, idx) => {
                const newItem = mapServiceToCartItem(svc, ctType, grpSize);
                return {
                  ...newItem,
                  _uid: `${newItem.id}_${Date.now()}_${Math.random()}_${idx}`,
                  dayLabel: catalogTargetDay,
                  sortOrder: baseCount + idx,
                  displayName: lang === "en" ? (svc.name_en || svc.name || "") : (svc.name || ""),
                };
              }),
            ]);
            setCatalogTargetDay(null);
          }}
        />
      )}
    </div>
  );
}

function TierPickerModal({ title, kickoff, kind, onClose }) {
  if (!kickoff) return null;

  const getLink = (tier) => {
    if (kind === "catalog") return buildCatalogLink(kickoff, tier);
    return buildQuestionnaireLink(kickoff, tier);
  };

  const ActionRow = ({ tier, label }) => {
    const link = getLink(tier);

    return (
      <div className="border rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-neutral-900">{label}</div>
          <div className="text-[11px] font-mono text-neutral-600 break-all">{link}</div>
        </div>

        <div className="flex gap-2 shrink-0">
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(link);
              } catch {
                prompt("Copia este link:", link);
              }
            }}
            className="px-3 py-2 rounded-lg border border-neutral-300 text-xs hover:bg-neutral-100"
          >
            Copiar
          </button>

          <button
            type="button"
            onClick={() => window.open(link, "_blank", "noopener,noreferrer")}
            className="px-3 py-2 rounded-lg bg-neutral-900 text-white text-xs hover:bg-neutral-950"
          >
            Abrir
          </button>
        </div>
      </div>
    );
  };

  return (
    <Modal
      title={title}
      onClose={onClose}
      maxWidth="max-w-3xl"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2 rounded-lg border border-neutral-300 text-sm text-neutral-700 hover:bg-neutral-100"
        >
          Cerrar
        </button>
      }
    >
      <div className="space-y-3">
        <div className="text-xs text-neutral-600">
          {kickoff.guestName ? (
            <>Cliente: <span className="font-semibold">{kickoff.guestName}</span></>
          ) : (
            <span className="italic">Sin nombre</span>
          )}
          {" · "}
          {kickoff.tripName ? (
            <>Viaje: <span className="font-semibold">{kickoff.tripName}</span></>
          ) : (
            <span className="italic">Sin título</span>
          )}
        </div>

        <ActionRow tier={1} label="Cliente Tipo 1" />
<ActionRow tier={2} label="Cliente Tipo 2" />
      </div>
    </Modal>
  );
}







/* =========================================
   Modal base
   ========================================= */



/* Small reusable "copy link" button with ✓ feedback */
function CopyIconButton({ url, borderClass = "border-gray-300 text-blue-600 bg-white hover:bg-blue-50" }) {
  const [cp, setCp] = React.useState(false);
  return (
    <button type="button" title={url}
      onClick={() => { navigator.clipboard.writeText(url).catch(()=>{}); setCp(true); setTimeout(()=>setCp(false),2000); }}
      className={`px-2 py-2 rounded-r-lg border border-l-0 text-xs ${borderClass}`}
    >{cp ? "✓" : "📋"}</button>
  );
}

function CopyLinkButton({ url, label = "🔗 Link" }) {
  const [copied, setCopied] = React.useState(false);
  const handle = async () => {
    try { await navigator.clipboard.writeText(url); }
    catch { prompt("Copia este link:", url); }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <button
      type="button"
      onClick={handle}
      className="px-3 py-2 rounded-r-lg border border-l-0 border-gray-300 text-sm text-blue-600 hover:bg-blue-50 flex items-center gap-1 transition-colors"
      title="Copiar link para compartir con el cliente — siempre muestra el itinerario actualizado"
    >
      {copied ? "✓ Copiado" : label}
    </button>
  );
}

function Modal({ title, children, footer, onClose, maxWidth = "max-w-3xl" }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        className={`w-full ${maxWidth} bg-white rounded-2xl shadow-xl flex flex-col max-h-[90vh]`}
      >
        <div className="flex items-center justify-between px-5 py-3 border-b">
          <h2 className="text-sm sm:text-base font-semibold text-neutral-900">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-neutral-100 text-neutral-500 hover:text-neutral-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="px-5 py-3 border-t bg-neutral-50 flex justify-end gap-2">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

/* =========================================
   Modal: Ver Resumen
   ========================================= */

function SummaryModal({ kickoff, onClose }) {
  if (!kickoff) return null;

  const lang = kickoff.lang || "en";
  const ct   = kickoff.clientType || 1;

  return (
    <Modal
      title={`Resumen – ${
        kickoff.tripName || kickoff.guestName || kickoff.id
      }`}
      onClose={onClose}
      maxWidth="max-w-4xl"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-neutral-300 text-sm text-neutral-700 hover:bg-neutral-100"
          >
            Cerrar
          </button>
          
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] text-neutral-500">ID</p>
            <p className="font-mono text-neutral-900 text-xs sm:text-sm">
              {kickoff.id}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-neutral-500">Huésped</p>
            <p className="text-neutral-900">
              {kickoff.guestName || (
                <span className="italic text-neutral-400">Sin nombre</span>
              )}
            </p>
          </div>
          <div>
  <p className="text-[11px] text-neutral-500">Contacto</p>
  <p className="text-neutral-900">
    {kickoff.guestContact ? (
      kickoff.guestContact
    ) : (
      <span className="italic text-neutral-400">Sin contacto</span>
    )}
  </p>
</div>
          <div>
            <p className="text-[11px] text-neutral-500">Viaje</p>
            <p className="text-neutral-900">
              {kickoff.tripName || (
                <span className="italic text-neutral-400">Sin título</span>
              )}
            </p>
          </div>
          <div className="text-right text-[11px] text-neutral-500 space-y-0.5">
            <p>📅 Creado: <span className="text-neutral-700">{formatDateTime(kickoff.createdAt)}</span></p>
            {kickoff.clientSubmittedAt && <p>✅ Cliente envió: <span className="text-neutral-700">{formatDateTime(kickoff.clientSubmittedAt)}</span></p>}
            {kickoff.conciergeEditingAt && <p>✏️ Concierge editó: <span className="text-neutral-700">{formatDateTime(kickoff.conciergeEditingAt)}</span></p>}
            {kickoff.feedbackAt && <p>💬 Feedback: <span className="text-neutral-700">{formatDateTime(kickoff.feedbackAt)}</span></p>}
            {kickoff.conciergeRating > 0 && (
              <p>⭐ Rating interno: <span className="text-amber-600 font-semibold">{(() => { const r = Math.min(5, Math.max(0, Number(kickoff.conciergeRating)||0)); return "★".repeat(r) + "☆".repeat(5-r); })()}</span></p>
            )}
          </div>
          <div className="ml-auto">
            <StatusBadge status={kickoff.status} />
          </div>
        </div>

        <div className="space-y-2">
  <div className="flex items-center justify-between gap-2">
    <h3 className="text-sm font-semibold text-neutral-900">Itinerario</h3>

    
  </div>

  
  
</div>


        {/* ── Briefing de Ventas ── */}
        {(kickoff.briefHasHouse || kickoff.briefHasBoat || kickoff.briefBudget || kickoff.briefDietary || kickoff.briefPurpose || kickoff.briefNotes) && (() => {
          const budgetLabel = { economy:"$ Economy", standard:"$$ Standard", premium:"$$$ Premium", luxury:"$$$$ Luxury", ultra:"$$$$$ Ultra-Luxury" };
          const purposeLabel = { cumpleanos:"🎂 Cumpleaños", aniversario:"💑 Aniversario", despedida_soltero:"🥂 Despedida de soltero/a", vacaciones:"🏖️ Vacaciones", corporativo:"💼 Corporativo", boda:"💍 Boda", otro:"✨ Otro" };
          const yesno = v => v === "si" ? "✅ Sí" : v === "no" ? "❌ No" : v === "por_confirmar" ? "⏳ Por confirmar" : v;
          const rows = [
            kickoff.briefPurpose   && { label:"🎯 Motivo",       val: purposeLabel[kickoff.briefPurpose] || kickoff.briefPurpose },
            kickoff.briefBudget    && { label:"💰 Tier/Budget",  val: budgetLabel[kickoff.briefBudget] || kickoff.briefBudget },
            kickoff.briefHasHouse  && { label:"🏠 Casa",         val: yesno(kickoff.briefHasHouse) },
            kickoff.briefHasBoat   && { label:"⛵ Bote",         val: yesno(kickoff.briefHasBoat) },
            kickoff.briefDietary   && { label:"🥗 Restricciones",val: kickoff.briefDietary },
          ].filter(Boolean);
          return (
            <div className="bg-violet-50 border border-violet-200 rounded-xl p-3 space-y-1.5">
              <p className="text-xs font-semibold text-violet-800">📋 Briefing de Ventas</p>
              {rows.map(({label, val}) => (
                <div key={label} className="flex gap-2 text-xs">
                  <span className="text-neutral-500 w-28 shrink-0">{label}</span>
                  <span className="text-neutral-900 font-medium">{val}</span>
                </div>
              ))}
              {kickoff.briefNotes && (
                <div className="flex gap-2 text-xs mt-1 pt-1 border-t border-violet-200">
                  <span className="text-neutral-500 w-28 shrink-0">📝 Nota</span>
                  <span className="text-neutral-900">{kickoff.briefNotes}</span>
                </div>
              )}
            </div>
          );
        })()}


        {/* ── Quiz answers ── */}
        {(() => {
          let q = null;
          try { q = JSON.parse(kickoff.quizAnswers || "null"); } catch {}
          if (!q) return null;
          const vibeMap = { relax:"🏖 Relax", party:"🎉 Nightlife", romantic:"🌹 Romántico", family:"👨‍👩‍👧 Familia", adventure:"🏄 Aventura" };
          const budgetMap = { low:"$ Económico", mid:"$$ Medio", high:"$$$ Alto" };
          const rows = [
            q.groupSize  && { label:"👥 Personas",   val: q.groupSize },
            q.vibes?.length  && { label:"🎭 Vibe",       val: (q.vibes||[]).map(v=>vibeMap[v]||v).join(", ") },
            q.budget     && { label:"💰 Presupuesto", val: budgetMap[q.budget] || q.budget },
            q.kids==="yes"   && { label:"👶 Niños",      val: "Sí" },
            q.cuisines?.length && { label:"🍽 Cocinas",    val: (q.cuisines||[]).join(", ") },
            q.interests?.length && { label:"🎯 Intereses",  val: (q.interests||[]).join(", ") },
          ].filter(Boolean);
          if (!rows.length) return null;
          return (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-1.5">
              <p className="text-xs font-semibold text-amber-800">📋 Respuestas del cuestionario</p>
              {rows.map(({label, val}) => (
                <div key={label} className="flex gap-2 text-xs">
                  <span className="text-neutral-500 w-28 shrink-0">{label}</span>
                  <span className="text-neutral-900 font-medium">{val}</span>
                </div>
              ))}
              {kickoff.additionalNotes && (
                <div className="flex gap-2 text-xs mt-1 pt-1 border-t border-amber-200">
                  <span className="text-neutral-500 w-28 shrink-0">📝 Notas extra</span>
                  <span className="text-neutral-900">{kickoff.additionalNotes}</span>
                </div>
              )}
            </div>
          );
        })()}

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-neutral-900">
              Ítems seleccionados por el cliente
            </h3>
            <span className="inline-flex items-center gap-1 text-[11px] text-neutral-500">
              <Clock className="w-3 h-3" />
              {(kickoff.cart || []).length} ítems
            </span>
          </div>

          {(!kickoff.cart || kickoff.cart.length === 0) && (
            <p className="text-xs text-neutral-500">
              No hay ítems guardados para este kick-off.
            </p>
          )}

          {kickoff.cart && kickoff.cart.length > 0 && (
            <ul className="border border-neutral-100 rounded-lg divide-y divide-neutral-100 bg-white">
              {kickoff.cart.map((item, idx) => (
                <li key={`${item.id || item.name}-${idx}`} className="p-3">
                  <div className="flex justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-medium text-neutral-900 truncate">
                        {idx + 1}. {item.displayName || item.name}
                      </p>
                      <p className="text-[11px] text-neutral-500">
                        {item.category || "—"}
                        {item.priceUnit ? ` · ${item.priceUnit}` : ""}
                      </p>
                    </div>
                    {/* Only show COP price for categories that have exact pricing (tours, services, transportation) */}
                    {(() => {
                      const cat = String(item.category || "").toLowerCase();
                      const usesLevels = ["restaurants","bars","beach-clubs","nightlife"].includes(cat);
                      const price = item.priceOverride_cop || getItemPrice(item, ct);
                      if (usesLevels) {
                        // Show price-level indicator instead of COP
                        const lvl = item.priceLevel || (price >= 300000 ? "$$$" : price >= 150000 ? "$$" : price ? "$" : null);
                        return lvl ? (
                          <span className="text-xs text-neutral-500 whitespace-nowrap">{lvl}</span>
                        ) : null;
                      }
                      return price ? (
                        <p className="text-xs text-neutral-800 text-right whitespace-nowrap">
                          {formatPriceCOP(price)}
                        </p>
                      ) : null;
                    })()}
                  </div>
                  {item.notes && (
                    <p className="mt-1 text-[11px] text-neutral-700">
                      <span className="font-semibold">Notas: </span>
                      {item.notes}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}


/* =========================================
   Modal confirmar eliminación
   ========================================= */

/* =========================================
   Concierge Rating Modal
   Shown before sharing the feedback link.
   Saves a 1-5 star internal rating to the kickoff.
   ========================================= */
function ConciergeRatingModal({ kickoff, onSave, onClose }) {
  const [route,         setRoute]         = useState("no_review"); // "did_review" | "no_review"
  const [rating,        setRating]        = useState(kickoff?.conciergeRating || 0);
  const [hover,         setHover]         = useState(0);
  const [saving,        setSaving]        = useState(false);
  const [msgLang,       setMsgLang]       = useState("en");
  const [copied,        setCopied]        = useState("");

  const feedbackLink = kickoff
    ? buildFeedbackLink(kickoff, Number(kickoff.clientType ?? 1), msgLang)
    : "";

  const copyText = async (text, key) => {
    try { await navigator.clipboard.writeText(text); }
    catch { prompt("Copia:", text); }
    setCopied(key);
    setTimeout(() => setCopied(""), 2000);
  };

  const handleSave = async () => {
    setSaving(true);
    await onSave(route === "did_review" ? 0 : rating);
    setSaving(false);
  };

  // ── Route: DID review (skip star ask, just send form) ──
  const MSG_DID_REVIEW = {
    en: `Thank you so much for sharing your experience! ✨\n\nIf you have 2 minutes, we'd love a bit more detail to keep improving:\n\n${feedbackLink}`,
    es: `¡Muchas gracias por compartir tu experiencia! ✨\n\nSi tienes 2 minutos, nos encantaría conocer un poco más para seguir mejorando:\n\n${feedbackLink}`,
  };

  // ── Route: NO review (ask stars first, then form) ──
  const MSG_ASK_STARS = {
    en: `Your trip may be coming to an end, but our commitment to your experience never does.\n\nHow would you rate our overall concierge assistance (1–5 ⭐)?\n\n⭐⭐⭐⭐⭐ — Exceptional\n⭐⭐⭐⭐ — Great\n⭐⭐⭐ — Good\n⭐⭐ — Could be better\n⭐ — Poor\n\n(Simply reply with a number 1–5 or use emojis!)`,
    es: `Puede que tu viaje esté llegando a su fin, pero nuestro compromiso con tu experiencia continúa.\n\n¿Cómo calificarías nuestra asistencia de conserjería en general (1–5 ⭐)?\n\n⭐⭐⭐⭐⭐ — Excepcional\n⭐⭐⭐⭐ — Muy bueno\n⭐⭐⭐ — Bueno\n⭐⭐ — Puede mejorar\n⭐ — Deficiente\n\n(¡Responde con un número del 1 al 5 o con emojis!)`,
  };
  const isPositive = rating >= 4;
  const MSG_FOLLOWUP_HIGH = {
    en: `Thank you so much for your feedback! ✨\n\nIf you have a moment, we'd truly appreciate a bit more insight to help us keep improving — it'll take under 2 minutes:\n\n${feedbackLink}`,
    es: `¡Muchísimas gracias por tu feedback! ✨\n\nSi tienes un momento, nos encantaría conocer un poco más para seguir mejorando la experiencia — te prometemos que tomará menos de 2 minutos:\n\n${feedbackLink}`,
  };
  const MSG_FOLLOWUP_LOW = {
    en: `Thank you so much for the feedback, and we truly apologize for not meeting your expectations.\n\nIf you have time, we'd really appreciate a bit more detail to understand what could have gone better — it'll take under 2 minutes:\n\n${feedbackLink}`,
    es: `Muchas gracias por tus comentarios y realmente te pedimos disculpas por no haber cumplido con tus expectativas.\n\nSi tienes unos minutos, agradeceríamos que pudieras compartir un poco más de detalle — tomará menos de 2 minutos:\n\n${feedbackLink}`,
  };
  const MSG_NO_REPLY = {
    en: `We noticed you haven't had a chance to share your thoughts — totally understandable! ✨\n\nIf you have a moment, we'd love to hear how everything went. It'll take under 2 minutes:\n\n${feedbackLink}`,
    es: `Notamos que aún no has tenido la oportunidad de compartir tus comentarios — ¡lo entendemos perfectamente! ✨\n\nSi en algún momento tienes un minuto, nos encantaría saber cómo salió todo. No se demora más de 2 minutos:\n\n${feedbackLink}`,
  };

  const MsgBlock = ({ label, text, copyKey, color = "#3730a3", bg = "#f8faff", border = "#e0e7ff" }) => (
    <div style={{ background: bg, borderRadius: 10, padding: "10px 12px", marginBottom: 10, border: `1px solid ${border}` }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
        <p style={{ fontSize: 11, fontWeight: 700, color, margin: 0 }}>{label}</p>
        <button type="button" onClick={() => copyText(text, copyKey)} style={{
          padding: "3px 10px", borderRadius: 6, fontSize: 11, cursor: "pointer",
          background: copied === copyKey ? "#16a34a" : "#111",
          color: "#fff", border: "none", fontWeight: 600, flexShrink: 0, transition: "background .15s",
        }}>
          {copied === copyKey ? "✓ Copiado" : "Copiar"}
        </button>
      </div>
      <pre style={{ fontSize: 11, color: "#4b5563", whiteSpace: "pre-wrap", margin: 0, fontFamily: "system-ui, sans-serif", lineHeight: 1.6, maxHeight: 120, overflowY: "auto" }}>
        {text}
      </pre>
    </div>
  );

  return (
    <div
      style={{ position: "fixed", inset: 0, zIndex: 500, background: "rgba(0,0,0,.5)", backdropFilter: "blur(4px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div style={{ background: "#fff", borderRadius: 16, width: "100%", maxWidth: 520, maxHeight: "92vh", overflowY: "auto", boxShadow: "0 8px 40px rgba(0,0,0,.2)", fontFamily: "system-ui, sans-serif" }}>

        {/* Header */}
        <div style={{ padding: "20px 24px 0" }}>
          <h3 style={{ fontSize: 16, fontWeight: 700, color: "#111", margin: "0 0 2px" }}>Feedback — {kickoff?.guestName}</h3>
          {kickoff?.tripName && <p style={{ fontSize: 12, color: "#aaa", margin: "0 0 16px" }}>{kickoff.tripName}</p>}

          {/* Route tabs */}
          <div style={{ display: "flex", gap: 0, border: "1px solid #e5e7eb", borderRadius: 8, overflow: "hidden", marginBottom: 16 }}>
            {[
              { key: "no_review", label: "No hizo review — pedir estrellas" },
              { key: "did_review", label: "Ya hizo review" },
            ].map(({ key, label }) => (
              <button key={key} type="button" onClick={() => setRoute(key)} style={{
                flex: 1, padding: "8px 4px", fontSize: 11.5, fontWeight: 600, cursor: "pointer", border: "none",
                background: route === key ? "#111" : "#f9fafb",
                color: route === key ? "#fff" : "#6b7280",
                transition: "background .12s",
              }}>
                {label}
              </button>
            ))}
          </div>

          {/* Lang toggle */}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 4, marginBottom: 12 }}>
            {["en","es"].map(l => (
              <button key={l} type="button" onClick={() => setMsgLang(l)} style={{
                padding: "3px 10px", borderRadius: 99, fontSize: 11, fontWeight: 600, cursor: "pointer", border: "1px solid",
                background: msgLang === l ? "#111" : "#fff", color: msgLang === l ? "#fff" : "#666", borderColor: msgLang === l ? "#111" : "#ddd",
              }}>{l.toUpperCase()}</button>
            ))}
          </div>
        </div>

        <div style={{ padding: "0 24px 8px" }}>

          {/* ── RUTA: YA HIZO REVIEW ── */}
          {route === "did_review" && (
            <MsgBlock
              label="Mensaje directo — link al form"
              text={MSG_DID_REVIEW[msgLang]}
              copyKey="did_review_main"
              color="#059669" bg="#f0fdf4" border="#bbf7d0"
            />
          )}

          {/* ── RUTA: NO HIZO REVIEW ── */}
          {route === "no_review" && (<>
            {/* Stars (internal) */}
            <div style={{ textAlign: "center", marginBottom: 12 }}>
              <p style={{ fontSize: 11, color: "#9ca3af", marginBottom: 6 }}>Calificación interna (guardar en sistema)</p>
              <div style={{ display: "flex", gap: 4, justifyContent: "center" }}>
                {[1,2,3,4,5].map(star => (
                  <button key={star} type="button"
                    onClick={() => setRating(star)}
                    onMouseEnter={() => setHover(star)}
                    onMouseLeave={() => setHover(0)}
                    style={{ fontSize: 30, cursor: "pointer", background: "none", border: "none", padding: "2px", color: star <= (hover || rating) ? "#f59e0b" : "#e5e7eb", transition: "color .1s" }}>
                    ★
                  </button>
                ))}
              </div>
              {rating > 0 && <p style={{ fontSize: 11, color: "#888", marginTop: 4 }}>{["","😕 Hubo problemas","😐 Por mejorar","🙂 Bien","😊 Muy bien","🌟 Perfecto"][rating]}</p>}
            </div>

            <MsgBlock label="Paso 1 — Pedir calificación" text={MSG_ASK_STARS[msgLang]} copyKey="ask_stars" />

            {rating > 0 ? (
              <MsgBlock
                label={isPositive ? "Follow-up — respuesta alta (4–5)" : "Follow-up — respuesta baja (1–3)"}
                text={isPositive ? MSG_FOLLOWUP_HIGH[msgLang] : MSG_FOLLOWUP_LOW[msgLang]}
                copyKey="followup"
                color={isPositive ? "#15803d" : "#c2410c"}
                bg={isPositive ? "#f0fdf4" : "#fff7ed"}
                border={isPositive ? "#bbf7d0" : "#fed7aa"}
              />
            ) : (
              <div style={{ textAlign: "center", padding: "10px", background: "#f9fafb", borderRadius: 10, border: "1px dashed #e5e7eb", marginBottom: 10 }}>
                <p style={{ fontSize: 11, color: "#d1d5db", margin: 0 }}>Selecciona las estrellas para ver el follow-up</p>
              </div>
            )}

            <MsgBlock label="Sin respuesta — follow-up" text={MSG_NO_REPLY[msgLang]} copyKey="no_reply" color="#6b7280" bg="#f8f8f8" border="#e5e7eb" />
          </>)}
        </div>

        {/* Footer */}
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", padding: "12px 24px 20px" }}>
          <button type="button" onClick={onClose} style={{ padding: "8px 16px", borderRadius: 8, border: "1px solid #e0e0e0", fontSize: 13, cursor: "pointer", background: "#fff", color: "#666" }}>
            Cancelar
          </button>
          <button type="button" onClick={handleSave} disabled={saving} style={{
            padding: "8px 20px", borderRadius: 8, border: "none", fontSize: 13, fontWeight: 700, cursor: "pointer",
            background: "#111", color: "#fff", transition: "opacity .15s", opacity: saving ? .6 : 1,
          }}>
            {saving ? "Guardando…" : "Guardar"}
          </button>
        </div>

      </div>
    </div>
  );
}


async function copyAndOpen(link) {
  if (!link) return alert("No se pudo generar el link.");

  const win = window.open(link, "_blank", "noopener,noreferrer");

  try {
    await navigator.clipboard.writeText(link);
  } catch {
    prompt("Copia este link:", link);
  }

  if (!win) alert("Popup bloqueado. Link copiado ✅");
}

async function ensureKickoffReady(
  selectedKickoffForLink,
  setKickoffs,
  setSelectedKickoffForLink
) {
  if (!selectedKickoffForLink) {
    const guestName = (prompt("Nombre del cliente:") || "").trim();
    if (!guestName) return null;

    const tripName = (prompt("Nombre del viaje:") || "").trim();
    const guestContact = (prompt("Contacto (WhatsApp o email):") || "").trim();

    const cityRaw = (prompt("Ciudad destino:\n1 = Cartagena\n2 = Medellín\n3 = CDMX\n4 = Tulum\n5 = Otra") || "1").trim();
    const cityMap = { "1": "cartagena", "2": "medellín", "3": "cdmx", "4": "tulum" };
    const city = cityMap[cityRaw] || cityRaw.toLowerCase() || "cartagena";

    const clientType = window.confirm("¿Cliente Tipo 2? (OK = Sí, Cancel = Tipo 1)") ? 2 : 1;

const kickoffId = `ko_${Date.now()}_${Math.floor(Math.random() * 10000)}`;

    const created = await saveKickoffToSheet({
      id: kickoffId,
      guestName,
      tripName,
      guestContact,
      clientType,
      city,
      createdAt: new Date().toISOString(),
      status: "new",
      conciergeSummary: "",

      internalNotes: "",
      cart: [],
    });

    const kickoff = {
      ...created,
      id: created?.id || kickoffId,
      guestName,
      tripName,
      guestContact,
      clientType: Number(created?.clientType || 1),
    };

    setKickoffs((prev) => [kickoff, ...(prev || [])]);
    setSelectedKickoffForLink(kickoff);
    return kickoff;
  }

  let updates = {};
  let changed = false;

  if (!String(selectedKickoffForLink.guestName || "").trim()) {
    const guestName = (prompt("Nombre del cliente:") || "").trim();
    if (!guestName) return null;
    updates.guestName = guestName;
    changed = true;
  }

  if (!String(selectedKickoffForLink.tripName || "").trim()) {
    const tripName = (prompt("Nombre del viaje:") || "").trim();
    updates.tripName = tripName;
    changed = true;
  }

  if (!String(selectedKickoffForLink.guestContact || "").trim()) {
    const guestContact = (prompt("Contacto (WhatsApp o email):") || "").trim();
    updates.guestContact = guestContact;
    changed = true;
  }

  if (changed) {
    await updateKickoffInSheet(selectedKickoffForLink.id, updates);

    const updated = { ...selectedKickoffForLink, ...updates };

    setKickoffs((prev) =>
      (prev || []).map((k) => (k.id === updated.id ? updated : k))
    );
    setSelectedKickoffForLink(updated);

    return updated;
  }

  return selectedKickoffForLink;
}

// Small normalizer so ConciergePanel picks match any sheet category value
function normCatPanel(raw) {
  const v = (raw || "").toString().trim().toLowerCase();
  if (/chef|private.?chef|chef.?privado/.test(v)) return "chef";
  if (/restauran|comida|food/.test(v)) return "restaurants";
  if (/beach.?club|playa/.test(v)) return "beach-clubs";
  if (/\btour\b|activid|excursion/.test(v)) return "tours";
  if (/transport|transfer|traslado/.test(v)) return "transportation";
  // bars/rooftop/lounge/cocktail → nightlife (bars is a sub-type)
  if (/night|discoteca|club\b|\bbar\b|bares|coctel|rooftop|lounge|cocktail/.test(v)) return "nightlife";
  return v;
}

// Nightlife covers bars, rooftops, lounges — all under one section
const SUGGESTION_CATS = [
  { id: "restaurants",    ids: ["restaurants"],              label: "🍽 Restaurantes" },
  { id: "nightlife",      ids: ["nightlife"],                label: "🍹 Bares & Nightlife" },
  { id: "beach-clubs",    ids: ["beach-clubs","boating"],    label: "⛵ Boating & Beach" },
  { id: "tours",          ids: ["tours"],                    label: "🗺 Tours" },
  { id: "transportation", ids: ["transportation"],           label: "🚗 Transporte" },
  { id: "chef",           ids: ["chef"],                     label: "👨‍🍳 Chef Privado" },
  { id: "services",       ids: ["services"],                 label: "✨ Servicios" },
  { id: "paquetes",       ids: ["paquetes","packages"],      label: "📦 Paquetes" },
];

// ── Listas Fijas helpers ─────────────────────────────────────────────────────
const LISTAS_KEY = "listas_fijas_v1";

async function loadListasFijas() {
  try {
    const { data } = await supabase.from("kickoffs").select("data").eq("id", LISTAS_KEY).maybeSingle();
    return data?.data?.listas || [];
  } catch { return []; }
}

async function saveListasFijas(listas) {
  try {
    await supabase.from("kickoffs").upsert({ id: LISTAS_KEY, data: { listas } }, { onConflict: "id" });
  } catch {}
}

function ListasFijasTab({ services, cityCode, lang, onApplyList }) {
  const [listas, setListas] = useState(null); // null = loading
  const [editingId, setEditingId] = useState(null);
  const [newName, setNewName] = useState("");
  const [newCity, setNewCity] = useState(cityCode || "CTG");
  const [newDesc, setNewDesc] = useState("");
  const [newSkus, setNewSkus] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [applyingId, setApplyingId] = useState(null);

  useEffect(() => {
    loadListasFijas().then(setListas);
  }, []);

  const cityListas = useMemo(() => {
    if (!listas) return [];
    if (!cityCode) return listas;
    return listas.filter(l => !l.city || l.city === cityCode);
  }, [listas, cityCode]);

  const resolveSkus = (skuList) => {
    const names = skuList.map(s => s.trim().toLowerCase()).filter(Boolean);
    return (services || []).filter(svc =>
      names.some(n =>
        (svc.sku || "").toLowerCase() === n ||
        (svc.name || "").toLowerCase().includes(n)
      )
    );
  };

  const handleApply = async (lista) => {
    setApplyingId(lista.id);
    const resolved = resolveSkus(lista.skus || []);
    onApplyList(resolved, lista.name);
    setTimeout(() => setApplyingId(null), 400);
  };

  const handleSave = async () => {
    if (!newName.trim()) return;
    const skuArr = newSkus.split(/[\n,]+/).map(s => s.trim()).filter(Boolean);
    const updated = listas ? [...listas] : [];
    if (editingId) {
      const idx = updated.findIndex(l => l.id === editingId);
      if (idx >= 0) updated[idx] = { ...updated[idx], name: newName.trim(), city: newCity, desc: newDesc.trim(), skus: skuArr };
    } else {
      updated.push({ id: `lista_${Date.now()}`, name: newName.trim(), city: newCity, desc: newDesc.trim(), skus: skuArr });
    }
    setListas(updated);
    await saveListasFijas(updated);
    setShowForm(false);
    setEditingId(null);
    setNewName(""); setNewDesc(""); setNewSkus("");
  };

  const handleEdit = (lista) => {
    setEditingId(lista.id);
    setNewName(lista.name);
    setNewCity(lista.city || "CTG");
    setNewDesc(lista.desc || "");
    setNewSkus((lista.skus || []).join("\n"));
    setShowForm(true);
  };

  const handleDelete = async (id) => {
    const updated = (listas || []).filter(l => l.id !== id);
    setListas(updated);
    await saveListasFijas(updated);
  };

  const CITY_LABELS_L = { CTG:"Cartagena", MDE:"Medellín", CDMX:"Mexico City", TUL:"Tulum", BOG:"Bogotá", CAB:"Los Cabos" };

  if (listas === null) return <div className="text-sm text-neutral-500 py-6 text-center">Cargando listas…</div>;

  return (
    <div className="space-y-3">
      {/* New list form */}
      {showForm ? (
        <div className="border rounded-xl p-3 bg-neutral-50 space-y-2">
          <div className="text-xs font-semibold text-neutral-700">{editingId ? "Editar Lista" : "Nueva Lista"}</div>
          <input
            className="w-full border rounded px-2 py-1.5 text-sm"
            placeholder="Nombre de la lista"
            value={newName}
            onChange={e => setNewName(e.target.value)}
          />
          <div className="flex gap-2">
            <select className="flex-1 border rounded px-2 py-1.5 text-sm" value={newCity} onChange={e => setNewCity(e.target.value)}>
              {Object.entries(CITY_LABELS_L).map(([code, label]) => (
                <option key={code} value={code}>{label}</option>
              ))}
            </select>
          </div>
          <input
            className="w-full border rounded px-2 py-1.5 text-sm"
            placeholder="Descripción (opcional)"
            value={newDesc}
            onChange={e => setNewDesc(e.target.value)}
          />
          <textarea
            className="w-full border rounded px-2 py-1.5 text-xs font-mono"
            rows={4}
            placeholder={"SKUs o nombres, uno por línea:\nDuster Privado\nSkyBar_CTG\nTour Chiva"}
            value={newSkus}
            onChange={e => setNewSkus(e.target.value)}
          />
          <div className="flex gap-2">
            <button type="button" onClick={handleSave}
              className="px-3 py-1.5 bg-neutral-900 text-white text-xs rounded-lg hover:bg-neutral-700">
              Guardar
            </button>
            <button type="button" onClick={() => { setShowForm(false); setEditingId(null); setNewName(""); setNewDesc(""); setNewSkus(""); }}
              className="px-3 py-1.5 border text-xs rounded-lg text-neutral-600 hover:bg-neutral-100">
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => { setNewCity(cityCode || "CTG"); setShowForm(true); }}
          className="text-xs px-3 py-1.5 border border-dashed border-neutral-300 rounded-lg text-neutral-500 hover:border-neutral-500 hover:text-neutral-700 w-full">
          + Nueva lista fija
        </button>
      )}

      {cityListas.length === 0 && !showForm && (
        <div className="text-sm text-neutral-500 py-4 text-center">
          No hay listas para esta ciudad. Crea la primera.
        </div>
      )}

      {cityListas.map(lista => {
        const resolved = resolveSkus(lista.skus || []);
        return (
          <div key={lista.id} className="border rounded-xl p-3 bg-white space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-neutral-900">{lista.name}</div>
                {lista.desc && <div className="text-[11px] text-neutral-500">{lista.desc}</div>}
                <div className="text-[10px] text-neutral-400 mt-0.5">{CITY_LABELS_L[lista.city] || lista.city} · {lista.skus?.length || 0} items ({resolved.length} resueltos)</div>
              </div>
              <div className="flex gap-1 shrink-0">
                <button type="button" onClick={() => handleEdit(lista)} className="text-[11px] px-2 py-1 border rounded text-neutral-500 hover:bg-neutral-50">✏️</button>
                <button type="button" onClick={() => handleDelete(lista.id)} className="text-[11px] px-2 py-1 border rounded text-red-400 hover:bg-red-50">🗑</button>
              </div>
            </div>
            {resolved.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {resolved.slice(0, 6).map(svc => (
                  <span key={svc.id || svc.sku} className="text-[10px] bg-neutral-100 px-1.5 py-0.5 rounded">
                    {lang === "en" ? (svc.name_en || svc.name) : svc.name}
                  </span>
                ))}
                {resolved.length > 6 && <span className="text-[10px] text-neutral-400">+{resolved.length - 6} más</span>}
              </div>
            )}
            <button
              type="button"
              disabled={resolved.length === 0 || applyingId === lista.id}
              onClick={() => handleApply(lista)}
              className="w-full py-1.5 text-xs font-medium bg-neutral-900 text-white rounded-lg hover:bg-neutral-700 disabled:opacity-40 disabled:cursor-not-allowed transition"
            >
              {applyingId === lista.id ? "✓ Aplicada" : `Aplicar lista (${resolved.length} items)`}
            </button>
          </div>
        );
      })}
    </div>
  );
}

function CatalogPickerModal({ services, clientType = 1, lang = "en", city = "", onClose, onPick, onPickMany }) {
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("all");
  const [catalogTab, setCatalogTab] = useState("catalog"); // "catalog" | "listas"

  // Resolve city code (CTG, MDE, CDMX, TUL, BOG) from any format
  const CITY_ALIASES = {
    CTG:  ["ctg","cartagena","cartagena de indias"],
    MDE:  ["mde","medellin","medellín"],
    CDMX: ["cdmx","mexico","mexico city","ciudad de mexico","ciudad de méxico"],
    TUL:  ["tul","tulum"],
    BOG:  ["bog","bogota","bogotá"],
    CAB:  ["cab","los cabos","cabos"],
  };
  const toCityCode = (raw) => {
    const s = String(raw || "").split(",")[0].trim().toLowerCase();
    if (!s) return "";
    for (const [code, aliases] of Object.entries(CITY_ALIASES)) {
      if (aliases.includes(s) || s === code.toLowerCase()) return code;
    }
    return s.toUpperCase();
  };
  const CITY_LABELS = { CTG:"Cartagena", MDE:"Medellín", CDMX:"Mexico City", TUL:"Tulum", BOG:"Bogotá", CAB:"Los Cabos" };

  // All city codes in this kickoff (multi-city trips have comma-separated values)
  const kickoffCityCodes = useMemo(() => {
    return [...new Set(String(city || "").split(",").map(c => toCityCode(c.trim())).filter(Boolean))];
  }, [city]);
  const kickoffCityCode = kickoffCityCodes[0] || ""; // primary city

  const [catalogCityFilter, setCatalogCityFilter] = useState(kickoffCityCode);

  // Base list: filter by currently selected city tab
  const cityServices = useMemo(() => {
    const filterCode = catalogCityFilter || kickoffCityCode;
    if (!filterCode) return services || [];
    return (services || []).filter((s) => {
      const sCity = String(s.city || "").trim();
      if (!sCity) return filterCode === "CTG";
      return toCityCode(sCity) === filterCode;
    });
  }, [services, catalogCityFilter, kickoffCityCode]);

  // Suggested: 2 per category, in SUGGESTION_CATS order
  const suggested = useMemo(() => {
    return SUGGESTION_CATS.map(({ id, ids, label }) => {
      const items = cityServices
        .filter((s) => ids.includes(normCatPanel(s.category)))
        .sort((a, b) => {
          // Pin "Duster" first for transportation picks
          if (id === "transportation") {
            const aD = /duster/i.test(a.name) ? 0 : 1;
            const bD = /duster/i.test(b.name) ? 0 : 1;
            return aD - bD;
          }
          return 0;
        })
        .slice(0, 2);
      return { id, label, items };
    }).filter((g) => g.items.length > 0);
  }, [cityServices]);

  const categories = useMemo(() => {
    const set = new Set(
      cityServices
        .map((s) => String(s.category || "").trim())
        .filter(Boolean)
    );
    return ["all", ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [cityServices]);

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    const catEntry = SUGGESTION_CATS.find(c => c.id === category);
    return cityServices
      .filter((s) => {
        const cat = normCatPanel(s.category);
        if (category !== "all") {
          const match = catEntry ? catEntry.ids.includes(cat) : cat === category;
          if (!match) return false;
        }

        if (!query) return true;
        const haystack = [
          s.name,
          s.name_en,
          s.sku,
          s.category,
          s.subcategory,
          s.priceUnit,
          s.description?.es,
          s.description?.en,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();

        return haystack.includes(query);
      })
      .slice(0, 200);
  }, [cityServices, q, category]);

  return (
    <Modal
      title={kickoffCityCodes.length > 0 ? `Agregar desde Catálogo · ${kickoffCityCodes.map(c => CITY_LABELS[c] || c).join(" + ")}` : "Agregar desde Catálogo"}
      onClose={onClose}
      maxWidth="max-w-4xl"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2 rounded-lg border border-neutral-300 text-sm text-neutral-700 hover:bg-neutral-100"
        >
          Cerrar
        </button>
      }
    >
      <div className="space-y-3">
        {/* Tab switcher */}
        <div className="flex gap-1 border-b pb-2">
          {[
            { id: "catalog", label: "📋 Catálogo" },
            { id: "listas",  label: "📌 Listas Fijas" },
          ].map(({ id, label }) => (
            <button key={id} type="button" onClick={() => setCatalogTab(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition ${catalogTab === id ? "bg-neutral-900 text-white" : "text-neutral-500 hover:text-neutral-800 hover:bg-neutral-100"}`}>
              {label}
            </button>
          ))}
        </div>

        {catalogTab === "listas" ? (
          <ListasFijasTab
            services={services}
            cityCode={kickoffCityCode}
            lang={lang}
            onApplyList={(svcs, listName) => {
              if (onPickMany) { onPickMany(svcs, listName); onClose(); }
              else svcs.forEach(s => onPick(s));
            }}
          />
        ) : (<>

        {!kickoffCityCode && (
          <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            ⚠️ Este cliente no tiene ciudad asignada — se muestran todos los servicios. Asigna la ciudad al kickoff para filtrar correctamente.
          </div>
        )}
        {kickoffCityCodes.length > 1 && (
          <div className="flex gap-2">
            {kickoffCityCodes.map(code => (
              <button key={code} type="button"
                onClick={() => setCatalogCityFilter(code)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition ${catalogCityFilter === code ? "bg-neutral-900 text-white border-neutral-900" : "bg-white text-neutral-600 border-neutral-200 hover:bg-neutral-50"}`}>
                {CITY_LABELS[code] || code}
              </button>
            ))}
          </div>
        )}
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="w-full border rounded-lg px-3 py-2 text-sm"
          placeholder="Buscar: nombre, SKU, categoría…"
          autoFocus
        />
        {/* Category pill filters */}
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: "all",            label: "Todos" },
            { id: "restaurants",    label: "🍽 Restaurantes" },
            { id: "nightlife",      label: "🍸 Bares & Nightlife" },
            { id: "beach-clubs",    label: "⛵ Boating & Beach" },
            { id: "tours",          label: "🗺 Tours" },
            { id: "transportation", label: "🚗 Transporte" },
            { id: "chef",           label: "👨‍🍳 Chef" },
            { id: "services",       label: "✨ Servicios" },
            { id: "paquetes",       label: "📦 Paquetes" },
          ].map(({ id, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => setCategory(id)}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                category === id
                  ? "bg-neutral-900 text-white border-neutral-900"
                  : "bg-white text-neutral-600 border-neutral-200 hover:border-neutral-400"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* ── Sugeridos por categoría (solo cuando no hay búsqueda activa) ── */}
        {!q.trim() && category === "all" && suggested.length > 0 && (
          <div className="space-y-3">
            <p className="text-[11px] font-semibold text-neutral-500 uppercase tracking-wide">
              ⚡ Picks rápidos — 2 por categoría
            </p>
            {suggested.map(({ id, label, items }) => (
              <div key={id}>
                <p className="text-xs font-semibold text-neutral-700 mb-1">{label}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {items.map((s) => {
                    const ct = String(clientType).includes("2") ? 2 : 1;
                    const price = ct === 2 ? (s.price_tier_2 || s.price_cop) : (s.price_tier_1 || s.price_cop);
                    const usesLevels = ["restaurants","bars","beach-clubs","nightlife"].includes(id);
                    const priceDisplay = usesLevels
                      ? (s.priceLevel || "—")
                      : price ? new Intl.NumberFormat("es-CO").format(price) + " COP" : "—";
                    return (
                      <button
                        key={s.id || s.sku}
                        type="button"
                        onClick={() => onPick(s)}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-neutral-200 bg-neutral-50 hover:bg-neutral-100 hover:border-neutral-400 text-left transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-neutral-900 truncate">{lang === "en" ? (s.name_en || s.name) : s.name}</div>
                          {s.subcategory && <div className="text-[10px] text-neutral-500 truncate">{s.subcategory}</div>}
                        </div>
                        <div className="shrink-0 flex flex-col items-end gap-0.5">
                          <span className="text-[10px] text-neutral-500">{priceDisplay}</span>
                          <span className="text-[10px] bg-neutral-900 text-white px-2 py-0.5 rounded-md">+ Agregar</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <div className="border-t pt-2">
              <p className="text-[11px] text-neutral-400">O busca cualquier servicio abajo ↓</p>
            </div>
          </div>
        )}

        <div className="text-[11px] text-neutral-500">
          Mostrando {filtered.length} de {cityServices.length} servicios{kickoffCityCode ? ` en ${CITY_LABELS[kickoffCityCode] || kickoffCityCode}` : ""}
        </div>

        {filtered.length === 0 ? (
          <div className="text-xs text-neutral-500 border rounded-xl p-3 bg-neutral-50">
            No hay resultados con ese filtro.
          </div>
        ) : (
          <div className="border rounded-2xl overflow-hidden bg-white">
            <div className="max-h-[55vh] overflow-auto divide-y">
              {filtered.map((s) => {
                const name = String((lang === "en" ? (s.name_en || s.name) : s.name) || "Servicio").trim();
                const cat = String(s.category || "").trim();
                const sub = String(s.subcategory || "").trim();
                const sku = String(s.sku || "").trim();
                const unit = String(s.priceUnit || "").trim();
                const tier1 = Number(s.price_tier_1 || 0);
const tier2 = Number(s.price_tier_2 || 0);
const base = Number(s.price_cop || 0);
const ct = String(clientType).includes("2") ? 2 : 1;
const price = ct === 2 ? (tier2 || base) : (tier1 || base);
const usesLevels = ["restaurants","bars","beach-clubs","nightlife"].includes(cat);
const priceDisplay = usesLevels
  ? (s.priceLevel || (price >= 300000 ? "$$$" : price >= 150000 ? "$$" : price ? "$" : "—"))
  : price
  ? new Intl.NumberFormat("es-CO").format(price) + " COP"
  : "—";
                return (
                  <button
                    key={s.id || s.sku || name}
                    type="button"
                    onClick={() => onPick(s)}
                    className="w-full text-left px-4 py-3 hover:bg-neutral-50 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-neutral-900 truncate">
                        {name}
                      </div>
                      <div className="text-[11px] text-neutral-500 truncate">
                        {[cat, sub].filter(Boolean).join(" · ")}
                        {sku ? ` · SKU: ${sku}` : ""}
                        {unit ? ` · ${unit}` : ""}
                      </div>
                    </div>

                    <div className="shrink-0 text-xs text-neutral-800 whitespace-nowrap">
                      {priceDisplay}
                      <span className="ml-2 inline-flex items-center px-2 py-1 rounded-lg bg-neutral-900 text-white text-[11px]">
                        Agregar
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
            
          </div>
        )}

        </>)}

      </div>

    </Modal>
  );
}



function ConfirmDeleteModal({ kickoff, onCancel, onConfirm, loading }) {
  if (!kickoff) return null;
  return (
    <Modal
      title="Eliminar kick-off"
      onClose={onCancel}
      maxWidth="max-w-md"
      footer={
        <>
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-lg border border-neutral-300 text-sm text-neutral-700 hover:bg-neutral-100"
            disabled={loading}
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="px-4 py-2 rounded-lg bg-red-600 text-sm text-white hover:bg-red-700 disabled:opacity-60"
            disabled={loading}
          >
            {loading ? "Eliminando..." : "Eliminar"}
          </button>
        </>
      }
    >
      <p className="text-sm text-neutral-800">
        ¿Seguro que quieres eliminar este kick-off?
      </p>
      <p className="mt-2 text-xs text-neutral-600">
        Huésped:{" "}
        <span className="font-medium">
          {kickoff.guestName || "Sin nombre"}
        </span>
        <br />
        Viaje:{" "}
        <span className="font-medium">
          {kickoff.tripName || "Sin título"}
        </span>
      </p>
      <p className="mt-3 text-xs text-neutral-500">
        El kick-off se moverá a la papelera. Puedes restaurarlo desde ahí.
      </p>
    </Modal>
  );
}

/* =========================================
   FeedbackResponseCard — shows what the
   client answered in the feedback form,
   fetched from the TwoTravel Feedback sheet
   matched by kickoffId.
   ========================================= */
const FEEDBACK_SHEET_ID = "1Tyv5cPTN0MjxezyWRjo-XuIRqOgaPwP-z1heZfgGiuQ";

function FeedbackResponseCard({ kickoffId }) {
  const [data,    setData]    = useState(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch(
          `https://opensheet.elk.sh/${FEEDBACK_SHEET_ID}/feedback`
        );
        if (!res.ok) throw new Error("No se pudo cargar el sheet");
        const rows = await res.json();
        const match = Array.isArray(rows)
          ? rows.find(r => String(r.kickoffId || r.kickofId || "").trim() === String(kickoffId).trim())
          : null;
        if (alive) setData(match || null);
      } catch (e) {
        if (alive) setError(e.message);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [kickoffId]);

  if (loading) return (
    <p className="text-xs text-teal-500 animate-pulse py-1">Cargando respuestas…</p>
  );
  if (error) return (
    <p className="text-xs text-red-500 py-1">Error: {error}</p>
  );
  if (!data) return (
    <p className="text-xs text-teal-400 italic py-1">No se encontraron respuestas para este cliente.</p>
  );

  const score     = Number(data.overallExperience) || 0;
  const scoreColor = score >= 8 ? "#16a34a" : score >= 6 ? "#d97706" : "#dc2626";

  const SubScoreRow = ({ label, val }) => {
    const n = Number(val);
    if (!val || val === "N/A" || isNaN(n)) return null;
    return (
      <div className="flex items-center gap-2">
        <span className="text-[11px] text-teal-600 w-28 shrink-0">{label}</span>
        <span className="text-[11px] font-bold text-teal-900">{n}/5</span>
        <div className="flex gap-0.5">
          {[1,2,3,4,5].map(i => (
            <div key={i} className={`w-2.5 h-1.5 rounded-sm ${i <= n ? "bg-teal-600" : "bg-teal-100"}`} />
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-3">
      {/* Overall score */}
      {score > 0 && (
        <div className="flex items-center gap-3">
          <div className="text-4xl font-bold leading-none" style={{ color: scoreColor }}>
            {score}
          </div>
          <div>
            <div className="text-[11px] text-teal-600">Score general / 10</div>
            <div className="flex gap-0.5 mt-1">
              {Array.from({ length: 10 }, (_, i) => (
                <div key={i} className="w-3 h-1.5 rounded-sm"
                  style={{ background: i < score ? scoreColor : "#d1fae5" }} />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* What stood out */}
      {data.overallReason && (
        <div>
          <p className="text-[10px] font-semibold text-teal-600 uppercase tracking-wide">¿Qué destacó?</p>
          <p className="text-xs text-teal-900 mt-0.5 leading-relaxed">"{data.overallReason}"</p>
        </div>
      )}

      {/* One thing to improve */}
      {data.oneThing && (
        <div>
          <p className="text-[10px] font-semibold text-teal-600 uppercase tracking-wide">Una cosa a mejorar</p>
          <p className="text-xs text-teal-900 mt-0.5 leading-relaxed">"{data.oneThing}"</p>
        </div>
      )}

      {/* Extra notes */}
      {data.stayNotes && (
        <div>
          <p className="text-[10px] font-semibold text-teal-600 uppercase tracking-wide">Notas extra</p>
          <p className="text-xs text-teal-900 mt-0.5 leading-relaxed">"{data.stayNotes}"</p>
        </div>
      )}

      {/* Sub-scores */}
      <div className="space-y-1 pt-1 border-t border-teal-100">
        <SubScoreRow label="Itinerario"        val={data.itinerary} />
        <SubScoreRow label="Comunicación"      val={data.communication} />
        <SubScoreRow label="Preparación"       val={data.readiness} />
        <SubScoreRow label="Capacidad respuesta" val={data.responsiveness} />
        <SubScoreRow label="Toque personal"    val={data.personalTouch} />
        <SubScoreRow label="Propiedad"         val={data.propertyRating} />
      </div>

      {/* Would book again / recommend */}
      {(data.bookAgain || data.recommend) && (
        <div className="flex gap-4 pt-1">
          {data.bookAgain && (
            <div className="text-center">
              <div className="text-base">
                {["Yes","Sí","yes","si","sí"].includes(data.bookAgain) ? "✅" : "❌"}
              </div>
              <div className="text-[10px] text-teal-600 mt-0.5">Volvería a reservar</div>
            </div>
          )}
          {data.recommend && (
            <div className="text-center">
              <div className="text-base">
                {["Yes","Sí","yes","si","sí"].includes(data.recommend) ? "✅" : "❌"}
              </div>
              <div className="text-[10px] text-teal-600 mt-0.5">Nos recomienda</div>
            </div>
          )}
        </div>
      )}

      <p className="text-[10px] text-teal-400">
        Enviado: {data.submittedAt
          ? new Date(data.submittedAt).toLocaleString("es-CO", { dateStyle: "short", timeStyle: "short" })
          : "—"}
      </p>
    </div>
  );
}

function GroupSubmissionsPanel({ subs }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="border border-indigo-200 rounded-xl overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className="w-full flex items-center justify-between px-4 py-3 text-left bg-indigo-50/50 border-indigo-200 text-indigo-700 hover:brightness-95 transition-colors"
      >
        <span className="text-[11px] font-semibold uppercase tracking-wide">
          🛍️ Selecciones del grupo ({subs.length} {subs.length === 1 ? "persona" : "personas"})
        </span>
        <span className="text-[10px] ml-2">{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="px-4 py-3 space-y-3 bg-indigo-50/50">
          {subs.map((s, i) => (
            <div key={i} className="bg-white rounded-lg px-3 py-2.5 border border-indigo-100 space-y-1.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-indigo-800">👤 {s.name}</p>
                {s.submittedAt && (
                  <p className="text-[10px] text-indigo-400">
                    {new Date(s.submittedAt).toLocaleString("es-CO", { dateStyle: "short", timeStyle: "short" })}
                  </p>
                )}
              </div>
              {Array.isArray(s.cart) && s.cart.length > 0 && (
                <ul className="space-y-0.5">
                  {s.cart.map((item, j) => (
                    <li key={j} className="text-xs text-indigo-900 flex gap-1.5">
                      <span className="text-indigo-400">•</span>
                      <span>{item.name}{item.notes ? <span className="text-indigo-400"> — {item.notes}</span> : null}</span>
                    </li>
                  ))}
                </ul>
              )}
              {s.additionalNotes && (
                <p className="text-[11px] text-indigo-500 italic">📝 {s.additionalNotes}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function DrawerSection({ title, children, defaultOpen = false, accent = "neutral" }) {
  const [open, setOpen] = useState(defaultOpen);
  const colors = {
    neutral: { border: "border-neutral-200", header: "bg-neutral-50 text-neutral-700",   body: "bg-white" },
    violet:  { border: "border-violet-200",  header: "bg-violet-50 text-violet-700",      body: "bg-white" },
    orange:  { border: "border-orange-200",  header: "bg-orange-50 text-orange-700",      body: "bg-white" },
    amber:   { border: "border-amber-200",   header: "bg-amber-50 text-amber-800",        body: "bg-white" },
    blue:    { border: "border-blue-200",    header: "bg-blue-50 text-blue-700",          body: "bg-white" },
    indigo:  { border: "border-indigo-500",  header: "bg-indigo-600 text-white font-bold", body: "bg-indigo-50/60" },
  };
  const c = colors[accent] || colors.neutral;
  return (
    <div className={`border rounded-2xl overflow-hidden ${c.border}`}>
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className={`w-full flex items-center justify-between px-4 py-3 text-left ${c.header} transition-colors hover:brightness-95`}
      >
        <span className="text-[11px] font-semibold uppercase tracking-wide">{title}</span>
        <span className="text-[10px] ml-2">{open ? "▲" : "▼"}</span>
      </button>
      {open && <div className={`px-4 py-3 space-y-3 ${c.body}`}>{children}</div>}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   JUNIOR DRAWER — Operaciones-only view for junior concierges
═══════════════════════════════════════════════════════════════ */
function JuniorDrawer({ kickoff, onClose, onSave }) {
  const [preBillSent,            setPreBillSent]            = useState(!!(kickoff?.preBillSent));
  const [preBillPaid,            setPreBillPaid]            = useState(!!(kickoff?.preBillPaid));
  const [earlyCheckin,           setEarlyCheckin]           = useState(!!(kickoff?.earlyCheckin));
  const [houseDrinkListSent,     setHouseDrinkListSent]     = useState(!!(kickoff?.houseDrinkListSent));
  const [boatDrinkListSent,      setBoatDrinkListSent]      = useState(!!(kickoff?.boatDrinkListSent));
  const [boatFoodReady,          setBoatFoodReady]          = useState(!!(kickoff?.boatFoodReady));
  const [listSentToBoatOwner,    setListSentToBoatOwner]    = useState(!!(kickoff?.listSentToBoatOwner));
  const [foodRestrictionsShared, setFoodRestrictionsShared] = useState(!!(kickoff?.foodRestrictionsShared));
  const [passportOk,             setPassportOk]             = useState(!!(kickoff?.passportOk));
  const [boatName,      setBoatName]      = useState(kickoff?.boatName      || "");
  const [boatDay,       setBoatDay]       = useState(kickoff?.boatDay       || "");
  const [boatDayType,   setBoatDayType]   = useState(kickoff?.boatDayType   || "");
  const [dock,          setDock]          = useState(kickoff?.dock          || "");
  const [beachClub,     setBeachClub]     = useState(kickoff?.beachClub     || "");
  const [beachClubDay,  setBeachClubDay]  = useState(kickoff?.beachClubDay  || "");
  const [juniorConcierge,  setJuniorConcierge]  = useState(kickoff?.juniorConcierge  || "");
  const [juniorBoat,       setJuniorBoat]       = useState(kickoff?.juniorBoat       || "");
  const [juniorBeachClub,  setJuniorBeachClub]  = useState(kickoff?.juniorBeachClub  || "");
  const [juniorPrice,      setJuniorPrice]      = useState(kickoff?.juniorPrice      || "");
  const [juniorCurrency,   setJuniorCurrency]   = useState(kickoff?.juniorCurrency   || "COP");
  const [saving, setSaving] = useState(false);
  const [boatList, setBoatList] = useState([]);
  useEffect(() => {
    const GAS = import.meta.env.VITE_GAS_URL;
    fetch(GAS, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "property_get", data: { id: "all", limit: 600 } }) })
      .then(r => r.json()).then(d => {
        const raw = kickoff?.city || "";
        const codeToCity = { CTG:"CARTAGENA", MDE:"MEDELLÍN", MEDELLIN:"MEDELLÍN", CDMX:"MEXICO CITY", TUL:"TULUM", BOG:"BOGOTÁ" };
        const cityFull = (codeToCity[raw.toUpperCase()] || raw).toUpperCase();
        const boats = (d.data || d.properties || []).filter(p => {
          const pType = (p["Item Type"] || p["item type"] || p.Type || p.type || "").toUpperCase();
          const pCity = (p.City || p.city || "").toUpperCase();
          const isBoat = pType.includes("BOAT") || pType.includes("YACHT") || pType.includes("CATAMARAN");
          const cityMatch = !cityFull || pCity.includes(cityFull) || cityFull.includes(pCity);
          return isBoat && cityMatch;
        });
        setBoatList(boats);
      }).catch(() => {});
  }, []);

  const handleSave = async () => {
    setSaving(true);
    await onSave(kickoff.id, {
      preBillSent, preBillPaid, earlyCheckin,
      houseDrinkListSent, boatDrinkListSent, boatFoodReady,
      listSentToBoatOwner, foodRestrictionsShared, passportOk,
      boatName, boatDay, boatDayType, dock, beachClub, beachClubDay,
      juniorConcierge, juniorBoat, juniorBeachClub, juniorPrice, juniorCurrency,
    });
    setSaving(false);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
      <div className="w-full max-w-md h-full bg-white shadow-xl flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b flex items-center justify-between">
          <div>
            <p className="text-[11px] text-neutral-500">Logística</p>
            <p className="text-sm font-semibold text-neutral-900">{kickoff.tripName || kickoff.guestName}</p>
            <p className="text-[11px] text-neutral-500">{kickoff.city} · {kickoff.groupSize && `${kickoff.groupSize} pers.`}</p>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-lg hover:bg-neutral-100 text-neutral-600">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><line x1="3" y1="3" x2="13" y2="13"/><line x1="13" y1="3" x2="3" y2="13"/></svg>
          </button>
        </div>

        {/* Client summary (read-only) */}
        <div className="px-5 py-3 bg-neutral-50 border-b text-[11px] text-neutral-600 space-y-1">
          {kickoff.arrivalDate && <div>✈️ Llegada: <strong>{kickoff.arrivalDate?.slice(0,10)}</strong></div>}
          {kickoff.departureDate && <div>🛫 Salida: <strong>{kickoff.departureDate?.slice(0,10)}</strong></div>}
          {kickoff.accommodationName && <div>🏠 Villa: <strong>{kickoff.accommodationName}</strong></div>}
          {kickoff.boatName && <div>⛵ Bote: <strong>{kickoff.boatName}</strong></div>}
          {kickoff.briefDietary && <div>🥗 Dieta: <strong>{kickoff.briefDietary}</strong></div>}
        </div>

        {/* Operaciones */}
        <div className="flex-1 overflow-auto p-5 space-y-5">
          <div>
            <p className="text-[10px] font-semibold text-orange-600 uppercase tracking-wider mb-3">Checklist</p>
            <div className="grid grid-cols-1 gap-2">
              {[
                ["preBillSent",            preBillSent,            setPreBillSent,            "Pre-bill enviado"],
                ["preBillPaid",            preBillPaid,            setPreBillPaid,            "Pre-bill pagado"],
                ["earlyCheckin",           earlyCheckin,           setEarlyCheckin,           "Early check-in/late check-out"],
                ["houseDrinkListSent",     houseDrinkListSent,     setHouseDrinkListSent,     "Lista bebidas casa ✓"],
                ["boatDrinkListSent",      boatDrinkListSent,      setBoatDrinkListSent,      "Lista bebidas bote ✓"],
                ["boatFoodReady",          boatFoodReady,          setBoatFoodReady,          "Comida bote lista"],
                ["listSentToBoatOwner",    listSentToBoatOwner,    setListSentToBoatOwner,    "Lista enviada a dueño bote"],
                ["foodRestrictionsShared", foodRestrictionsShared, setFoodRestrictionsShared, "Restricciones alimentarias informadas"],
                ["passportOk",             passportOk,             setPassportOk,             "Pasaportes recolectados ✓"],
              ].map(([key, val, setter, label]) => (
                <label key={key} className="flex items-center gap-2.5 cursor-pointer">
                  <input type="checkbox" checked={val} onChange={e => setter(e.target.checked)} className="w-4 h-4 accent-orange-500" />
                  <span className={`text-sm ${val ? "line-through text-neutral-400" : "text-neutral-700"}`}>{label}</span>
                </label>
              ))}
            </div>
          </div>

          <div>
            <p className="text-[10px] font-semibold text-orange-600 uppercase tracking-wider mb-3">Logística</p>
            <div className="col-span-2 mb-2">
              <label className="text-[10px] text-neutral-500 block mb-1">Tipo</label>
              <div className="flex gap-1.5 flex-wrap">
                {[{ v:"private",label:"🛥 Bote Privado"},{v:"beach",label:"☀️ Beach Club"},{v:"both",label:"🏖️ Ambos"}].map(({v,label})=>(
                  <button key={v} type="button" onClick={()=>setBoatDayType(boatDayType===v?"":v)}
                    className={`text-xs px-2.5 py-1 rounded-full border transition-colors ${boatDayType===v?"bg-sky-600 text-white border-sky-600":"bg-white text-neutral-600 border-neutral-300 hover:border-sky-400"}`}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[10px] text-neutral-500">Bote</label>
                <input value={boatName} onChange={e => {
                  const val = e.target.value;
                  setBoatName(val);
                  const match = boatList.find(p => p.Name === val);
                  if (match) {
                    const dockVal = match["Dock Location"] || match.dockLocation || match.Location || match.location || "";
                    if (dockVal) setDock(dockVal);
                  }
                }} placeholder="Nombre…" list="boat-datalist"
                  className="mt-0.5 w-full border rounded-lg px-2 py-1.5 text-xs" />
                <datalist id="boat-datalist">
                  {boatList.map(p => <option key={p.id || p.Name} value={p.Name}>{p.Name}{p["Dock Location"] ? ` — ${p["Dock Location"]}` : ""}</option>)}
                </datalist>
              </div>
              <div>
                <label className="text-[10px] text-neutral-500">Día bote</label>
                <input type="date" value={boatDay} onChange={e => setBoatDay(e.target.value)}
                  min={kickoff?.arrivalDate || ""} max={kickoff?.departureDate || ""}
                  className="mt-0.5 w-full border rounded-lg px-2 py-1.5 text-xs" />
              </div>
              <div className="col-span-2">
                <label className="text-[10px] text-neutral-500">Muelle / Dock</label>
                <input value={dock} onChange={e => setDock(e.target.value)} placeholder="Club Náutico…"
                  className="mt-0.5 w-full border rounded-lg px-2 py-1.5 text-xs" />
              </div>
              <div>
                <label className="text-[10px] text-neutral-500">Beach Club</label>
                <input value={beachClub} onChange={e => setBeachClub(e.target.value)} placeholder="Mio…"
                  className="mt-0.5 w-full border rounded-lg px-2 py-1.5 text-xs" />
              </div>
              <div>
                <label className="text-[10px] text-neutral-500">Día beach club</label>
                <input type="date" value={beachClubDay} onChange={e => setBeachClubDay(e.target.value)}
                  min={kickoff?.arrivalDate || ""} max={kickoff?.departureDate || ""}
                  className="mt-0.5 w-full border rounded-lg px-2 py-1.5 text-xs" />
              </div>
            </div>
          </div>

          <div>
            <p className="text-[10px] font-semibold text-orange-600 uppercase tracking-wider mb-3">Jr. Concierge</p>
            <div className="grid grid-cols-1 gap-3">
              <div>
                <label className="text-[10px] text-neutral-500">Jr. Grupo</label>
                <input value={juniorConcierge} onChange={e => setJuniorConcierge(e.target.value)} placeholder="Nombre del junior…"
                  className="mt-0.5 w-full border rounded-lg px-2 py-1.5 text-xs" />
              </div>
              <div>
                <label className="text-[10px] text-neutral-500">Jr. Bote</label>
                <input value={juniorBoat} onChange={e => setJuniorBoat(e.target.value)} placeholder="Nombre del junior…"
                  className="mt-0.5 w-full border rounded-lg px-2 py-1.5 text-xs" />
              </div>
              <div>
                <label className="text-[10px] text-neutral-500">Jr. Beach Club</label>
                <input value={juniorBeachClub} onChange={e => setJuniorBeachClub(e.target.value)} placeholder="Nombre del junior…"
                  className="mt-0.5 w-full border rounded-lg px-2 py-1.5 text-xs" />
              </div>
              <div className="col-span-2">
                <label className="text-[10px] text-neutral-500">Precio Jr.</label>
                <div className="mt-0.5 flex gap-1.5 items-center">
                  <input type="text" inputMode="numeric" value={juniorPrice} onChange={e => setJuniorPrice(e.target.value)} placeholder="0"
                    className="flex-1 border rounded-lg px-2 py-1.5 text-xs" />
                  {["COP","USD","MXN"].map(c => (
                    <button key={c} type="button" onClick={() => setJuniorCurrency(c)}
                      className={`text-[10px] px-2 py-1 rounded border transition ${juniorCurrency===c?"bg-orange-500 text-white border-orange-500":"border-neutral-300 text-neutral-500"}`}>
                      {c}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-4 border-t bg-neutral-50 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-neutral-300 text-sm text-neutral-700 hover:bg-neutral-100">
            Cancelar
          </button>
          <button type="button" onClick={handleSave} disabled={saving} className="px-4 py-2 rounded-lg bg-orange-500 text-sm text-white hover:bg-orange-600 disabled:opacity-50">
            {saving ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </div>
    </div>
  );
}

const CITY_CODE_MAP = { cartagena:"CTG", medellin:"MDE", "ciudad de mexico":"CDMX", cdmx:"CDMX", tulum:"TUL", bogota:"BOG", "mexico city":"CDMX", "los cabos":"CAB", cabos:"CAB", cab:"CAB" };
function detectCityCode(str) {
  const s = (str || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"");
  for (const [k, v] of Object.entries(CITY_CODE_MAP)) { if (s.includes(k)) return v; }
  return "";
}
// HubSpot joins multi-select cities with ";" and the editor only understands codes split by ","
function normalizeCityList(str) {
  return String(str || "").split(/[;,]/).map(c => c.trim()).filter(Boolean).map(c => detectCityCode(c) || c).join(", ");
}
function parseCSVLine(line) {
  const result = [];
  let cur = "", inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { if (inQ && line[i+1] === '"') { cur += '"'; i++; } else inQ = !inQ; }
    else if (ch === ',' && !inQ) { result.push(cur); cur = ''; }
    else cur += ch;
  }
  result.push(cur);
  return result;
}
function parseHSDate(str) {
  // "6/27/26" → "2026-06-27"
  if (!str) return "";
  const m = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return "";
  const yr = m[3].length === 2 ? "20" + m[3] : m[3];
  return yr + "-" + String(m[1]).padStart(2,"0") + "-" + String(m[2]).padStart(2,"0");
}
function normalizeFlightNum(s) {
  // Only digits — client sometimes types "AA 2173", we only want "2173"
  const digits = (s || "").replace(/\D/g,"");
  return digits || (s || "").replace(/\s+/g,"").toUpperCase();
}

function HubSpotImport({ onImport }) {
  const [preview, setPreview] = React.useState(null);
  const [error, setError] = React.useState("");
  const fileRef = React.useRef();

  function handleFile(file) {
    setError("");
    setPreview(null);
    const reader = new FileReader();
    reader.onload = e => {
      try {
        const text = e.target.result;
        // Support both TSV (Google Sheets export) and CSV
        const lines = text.trim().split(/\r?\n/);
        const sep = lines[0].includes("\t") ? "\t" : ",";
        const splitLine = sep === "\t" ? l => l.split("\t") : parseCSVLine;
        const headers = splitLine(lines[0]).map(h => h.replace(/^"|"$/g,"").trim());
        const rows = lines.slice(1).filter(l => l.trim()).map(line => {
          const vals = splitLine(line);
          const obj = {};
          headers.forEach((h, i) => { obj[h] = (vals[i] || "").replace(/^"|"$/g,"").trim(); });
          return obj;
        });
        if (!rows.length) { setError("El archivo no tiene datos"); return; }

        const g = h => rows[0][h] || "";

        // City from first row
        const city = detectCityCode(g("Where are you traveling to?"));

        // Group size
        const groupSize = rows.length;

        // Contact (first row = lead contact)
        const contactName = [g("Contact first name") || g("First Name"), g("Contact last name") || g("Last Name")].filter(Boolean).join(" ");
        const contactEmail = g("Contact email") || g("Email");
        const contactPhone = g("Mobile Phone Number");

        // Arrivals: group passengers by flight number+date
        const arrMap = {};
        rows.forEach(r => {
          const fn = normalizeFlightNum(r["Arrival Flight Number"]);
          const dt = parseHSDate(r["Arrival Date"]);
          if (!fn && !dt) return;
          const key = fn + "|" + dt;
          if (!arrMap[key]) arrMap[key] = { flightNumber: fn, date: dt, time: "", names: [] };
          const nm = [r["First Name"], r["Last Name"]].filter(Boolean).join(" ");
          if (nm) arrMap[key].names.push(nm);
        });
        const arrivals = Object.values(arrMap).map(a => ({
          flightNumber: a.flightNumber, date: a.date, time: "", name: a.names.join(", ")
        }));

        // Departures: same grouping
        const depMap = {};
        rows.forEach(r => {
          const fn = normalizeFlightNum(r["Departure Flight Number"]);
          const dt = parseHSDate(r["Departure Date"]);
          if (!fn && !dt) return;
          const key = fn + "|" + dt;
          if (!depMap[key]) depMap[key] = { flightNumber: fn, date: dt, time: "", names: [] };
          const nm = [r["First Name"], r["Last Name"]].filter(Boolean).join(" ");
          if (nm) depMap[key].names.push(nm);
        });
        const departures = Object.values(depMap).map(d => ({
          flightNumber: d.flightNumber, date: d.date, time: "", name: d.names.join(", ")
        }));

        // Passport info block (for internal use, NOT shown in PDF)
        const passportLines = rows.map(r => {
          const name = [r["First Name"], r["Last Name"]].filter(Boolean).join(" ");
          const id = [r["ID Type"], r["ID Number"]].filter(Boolean).join(": ");
          const dob = r["Date of Birth"] ? "DOB " + r["Date of Birth"] : "";
          const nat = r["Nationality"] || "";
          return [name, id, dob, nat].filter(Boolean).join(" · ");
        });
        const passportInfo = passportLines.join("\n");

        // Dietary / medical
        const dietLines = rows.map(r => {
          const name = [r["First Name"], r["Last Name"]].filter(Boolean).join(" ");
          const food = r["Food Restrictions"] || "";
          const allergy = r["Allergies and/or Medical Conditions"] || "";
          if (!food && !allergy) return null;
          return name + ": " + [food, allergy].filter(Boolean).join(" / ");
        }).filter(Boolean);
        const dietInfo = dietLines.join("\n");

        // Photos permission
        const photoPerms = rows.map(r => {
          const name = [r["First Name"], r["Last Name"]].filter(Boolean).join(" ");
          const perm = (r["I give permission to Two Travel to use my photos and videos for social media and marketing purposes."] || "").toLowerCase();
          return name + ": " + (perm === "yes" ? "SI" : "NO");
        }).join(", ");

        setPreview({ city, groupSize, contactName, contactEmail, contactPhone, arrivals, departures, passportInfo, dietInfo, photoPerms, rows });
      } catch(err) {
        setError("Error leyendo el archivo: " + err.message);
      }
    };
    reader.readAsText(file);
  }

  function confirmImport() {
    if (!preview) return;
    onImport(preview);
    setPreview(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  return (
    <div className="rounded-xl border border-orange-200 bg-orange-50 p-3 space-y-2">
      <div className="flex items-center gap-2">
        <span className="text-xs font-semibold text-orange-700">📋 Sheet de HubSpot</span>
        <span className="text-[10px] text-orange-400">Sube el CSV/TSV exportado del form de pre-check-in</span>
      </div>
      <label className="flex items-center gap-2 cursor-pointer w-full py-2 px-3 rounded-lg border border-dashed border-orange-300 bg-white hover:bg-orange-50 transition-colors">
        <span className="text-orange-500 text-sm">⬆</span>
        <span className="text-xs text-orange-600 font-medium">Seleccionar archivo (.csv o .tsv)</span>
        <input ref={fileRef} type="file" accept=".csv,.tsv,.txt" className="hidden"
          onChange={e => e.target.files[0] && handleFile(e.target.files[0])} />
      </label>
      {error && <p className="text-[11px] text-red-500">{error}</p>}
      {preview && (
        <div className="bg-white rounded-lg border border-orange-200 p-3 space-y-2 text-[11px]">
          <div className="font-semibold text-neutral-700 mb-1">Vista previa — {preview.rows.length} pasajero{preview.rows.length !== 1 ? "s" : ""}</div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-neutral-600">
            {preview.city && <div><span className="text-neutral-400">Ciudad:</span> {preview.city}</div>}
            {preview.contactName && <div><span className="text-neutral-400">Contacto:</span> {preview.contactName}</div>}
            {preview.contactEmail && <div><span className="text-neutral-400">Email:</span> {preview.contactEmail}</div>}
            {preview.contactPhone && <div><span className="text-neutral-400">Tel:</span> {preview.contactPhone}</div>}
          </div>
          {preview.arrivals.length > 0 && (
            <div className="text-neutral-600">
              <span className="text-neutral-400">Llegadas:</span>{" "}
              {preview.arrivals.map((a,i) => <span key={i}>{a.flightNumber} {a.date}{i < preview.arrivals.length-1 ? " / " : ""}</span>)}
            </div>
          )}
          {preview.departures.length > 0 && (
            <div className="text-neutral-600">
              <span className="text-neutral-400">Salidas:</span>{" "}
              {preview.departures.map((d,i) => <span key={i}>{d.flightNumber} {d.date}{i < preview.departures.length-1 ? " / " : ""}</span>)}
            </div>
          )}
          {preview.passportInfo && (
            <div className="text-neutral-500 bg-neutral-50 rounded p-1.5 whitespace-pre-wrap font-mono text-[10px]">{preview.passportInfo}</div>
          )}
          {preview.dietInfo && (
            <div className="text-neutral-600"><span className="text-neutral-400">Dieta:</span> {preview.dietInfo}</div>
          )}
          <div className="flex gap-2 pt-1">
            <button type="button" onClick={confirmImport}
              className="flex-1 py-1.5 rounded-lg bg-orange-600 text-white text-xs font-semibold hover:bg-orange-700">
              Importar al kickoff
            </button>
            <button type="button" onClick={() => { setPreview(null); if (fileRef.current) fileRef.current.value = ""; }}
              className="px-3 py-1.5 rounded-lg border border-neutral-200 text-xs text-neutral-500 hover:bg-neutral-50">
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function FlightRouteHint({ flightNumber, date }) {
  const [info, setInfo] = React.useState(null);
  const [loading, setLoading] = React.useState(false);
  const [apiErr, setApiErr] = React.useState(null);
  const timerRef = React.useRef();

  React.useEffect(() => {
    if (!flightNumber || flightNumber.length < 2) { setInfo(null); setApiErr(null); return; }
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setLoading(true); setApiErr(null);
      const params = new URLSearchParams({ flight: flightNumber });
      if (date) params.set("date", date);
      fetch(`/api/flight-status?${params}`)
        .then(r => r.json())
        .then(d => {
          if (d.limitReached) { setApiErr("⚠️ API limit"); setInfo(null); }
          else if (!d.ok) { setApiErr(null); setInfo(null); }
          else setInfo(d.data || null);
          setLoading(false);
        })
        .catch(() => { setInfo(null); setApiErr(null); setLoading(false); });
    }, 900);
    return () => clearTimeout(timerRef.current);
  }, [flightNumber, date]);

  if (!flightNumber) return null;
  if (loading) return <span className="text-[9px] text-neutral-300 ml-1">buscando…</span>;
  if (apiErr) return <span className="text-[9px] text-amber-400 ml-1">{apiErr} — renovar key AviationStack</span>;
  if (!info) return null;

  const STATUS_LABEL = { scheduled:"En horario", active:"En vuelo ✈", landed:"Aterrizó ✅", cancelled:"Cancelado ❌", diverted:"Desviado ⚠️" };
  const statusLabel = STATUS_LABEL[info.status] || info.status || "";
  const statusColor = info.status === "landed" ? "text-green-500" : info.status === "cancelled" ? "text-red-500" : info.status === "active" ? "text-blue-400" : "text-neutral-400";
  const delay = info.arrDelay || info.depDelay || 0;
  const arrTime = info.arrActual || info.arrEstimated || info.arrScheduled || "";
  const arrFmt = arrTime ? new Date(arrTime).toLocaleTimeString("es-CO", { hour:"2-digit", minute:"2-digit", timeZone:"America/Bogota" }) : "";

  return (
    <span className="text-[9px] ml-1 inline-flex items-center gap-1 flex-wrap">
      <span className="text-blue-400">{info.depIata || "?"} → {info.arrIata || "?"} · {info.airline || ""}</span>
      {statusLabel && <span className={`font-semibold ${statusColor}`}>{statusLabel}</span>}
      {delay > 5 && <span className="text-amber-400">+{delay}min</span>}
      {arrFmt && <span className="text-neutral-400">arr {arrFmt}</span>}
    </span>
  );
}

// ── Bot Assistant Section ──────────────────────────────────────────────────
const WA_READER_BASE  = import.meta.env.VITE_WA_READER_URL  || import.meta.env.VITE_BOT_API_URL  || "";
const WA_READER_TOKEN = import.meta.env.VITE_WA_READER_TOKEN || import.meta.env.VITE_BOT_API_TOKEN || "";

function useWaReader() {
  const [status, setStatus]   = useState("disconnected"); // disconnected|connecting|qr|connected
  const [qr, setQr]           = useState(null);
  const [chats, setChats]     = useState([]);
  const [loading, setLoading] = useState(false);
  const esRef = useRef(null);

  const headers = { "Content-Type": "application/json", "x-api-token": WA_READER_TOKEN };

  const fetchChats = useCallback(async () => {
    if (!WA_READER_BASE) return;
    try {
      const r = await fetch(`${WA_READER_BASE}/chats?token=${WA_READER_TOKEN}`);
      if (r.ok) setChats(await r.json());
    } catch {}
  }, []);

  useEffect(() => {
    if (!WA_READER_BASE) return;
    // Initial status
    fetch(`${WA_READER_BASE}/status?token=${WA_READER_TOKEN}`)
      .then(r => r.json()).then(d => { setStatus(d.status); if (d.qr) setQr(d.qr); })
      .catch(() => {});

    // SSE for real-time updates
    const es = new EventSource(`${WA_READER_BASE}/events?token=${WA_READER_TOKEN}`);
    esRef.current = es;
    es.onmessage = (e) => {
      const { event, data } = JSON.parse(e.data);
      if (event === "status") { setStatus(data.status); if (data.qr) setQr(data.qr); if (data.status === "connected") { setQr(null); setTimeout(fetchChats, 2000); } }
      if (event === "qr")     { setQr(data.qr); setStatus("qr"); }
      if (event === "message") { fetchChats(); }
      if (event === "chats_ready") { setChats(data.chats || []); }
    };
    es.onerror = () => {};
    fetchChats();
    return () => es.close();
  }, [fetchChats]);

  const logout = async () => {
    await fetch(`${WA_READER_BASE}/logout`, { method: "POST", headers });
    setStatus("disconnected"); setQr(null); setChats([]);
  };

  return { status, qr, chats, loading, fetchChats, logout, headers };
}

function ChatView({ jid, name, headers, onBack }) {
  const [msgs, setMsgs]           = useState([]);
  const [replyText, setReplyText] = useState("");
  const [suggestion, setSuggestion] = useState("");
  const [suggesting, setSuggesting] = useState(false);
  const [sending, setSending]     = useState(false);
  const bottomRef = useRef(null);

  useEffect(() => {
    if (!WA_READER_BASE || !jid) return;
    fetch(`${WA_READER_BASE}/chat/${encodeURIComponent(jid)}/messages?token=${WA_READER_TOKEN}`)
      .then(r => r.json()).then(setMsgs).catch(() => {});
  }, [jid]);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [msgs]);

  const suggest = async () => {
    setSuggesting(true); setSuggestion("");
    try {
      const r = await fetch(`${WA_READER_BASE}/chat/${encodeURIComponent(jid)}/suggest`, {
        method: "POST", headers, body: JSON.stringify({ messages: msgs.slice(-10) }),
      });
      const d = await r.json();
      setSuggestion(d.suggestion || "");
      setReplyText(d.suggestion || "");
    } catch {}
    setSuggesting(false);
  };

  const send = async () => {
    if (!replyText.trim()) return;
    setSending(true);
    try {
      await fetch(`${WA_READER_BASE}/chat/${encodeURIComponent(jid)}/send`, {
        method: "POST", headers, body: JSON.stringify({ text: replyText }),
      });
      setMsgs(prev => [...prev, { id: Date.now().toString(), ts: Math.floor(Date.now()/1000), fromMe: true, sender: "yo", text: replyText }]);
      setReplyText(""); setSuggestion("");
    } catch {}
    setSending(false);
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-2 mb-3">
        <button onClick={onBack} className="text-blue-600 text-xs underline">← Volver</button>
        <span className="font-semibold text-sm truncate">{name}</span>
      </div>
      {/* Messages */}
      <div className="flex-1 overflow-y-auto space-y-1.5 max-h-64 pr-1">
        {msgs.length === 0 && <p className="text-xs text-neutral-400 text-center pt-6">Sin mensajes recientes</p>}
        {msgs.map((m, i) => (
          <div key={i} className={`flex ${m.fromMe ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[80%] rounded-xl px-3 py-1.5 text-xs ${m.fromMe ? "bg-green-100 text-green-900" : "bg-neutral-100 text-neutral-800"}`}>
              {!m.fromMe && <span className="block font-semibold text-neutral-500 text-[10px] mb-0.5">{m.sender}</span>}
              {m.text}
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>
      {/* Suggest + Reply */}
      <div className="mt-3 space-y-2">
        <button
          onClick={suggest} disabled={suggesting || msgs.length === 0}
          className="w-full text-xs py-1.5 rounded-lg border border-violet-300 text-violet-700 hover:bg-violet-50 disabled:opacity-40 transition-colors"
        >
          {suggesting ? "Pensando…" : "✨ Sugerir respuesta con IA"}
        </button>
        <div className="flex gap-2">
          <textarea
            value={replyText}
            onChange={e => setReplyText(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
            placeholder="Escribe o edita la respuesta…"
            rows={2}
            className="flex-1 border rounded-lg px-3 py-1.5 text-xs resize-none"
          />
          <button
            onClick={send} disabled={sending || !replyText.trim()}
            className="px-3 rounded-lg bg-green-600 text-white text-sm disabled:opacity-40"
          >
            {sending ? "…" : "→"}
          </button>
        </div>
      </div>
    </div>
  );
}

function BotAssistantSection({ kickoff }) {
  const { status, qr, chats, fetchChats, logout, headers } = useWaReader();
  const [selectedChat, setSelectedChat] = useState(null);

  if (!WA_READER_BASE) {
    return (
      <div className="text-xs text-neutral-400 space-y-1">
        <p>Configura <code className="bg-neutral-100 px-1 rounded">VITE_WA_READER_URL</code> en <code>.env.local</code> para activar el asistente.</p>
        <p className="text-neutral-300">URL del servicio bot-wa-reader desplegado en Render.</p>
      </div>
    );
  }

  if (selectedChat) {
    return <ChatView jid={selectedChat.jid} name={selectedChat.name} headers={headers} onBack={() => { setSelectedChat(null); fetchChats(); }} />;
  }

  return (
    <div className="space-y-3 text-sm">
      {/* Status bar */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className={`w-2 h-2 rounded-full ${status === "connected" ? "bg-green-500" : status === "qr" ? "bg-amber-400" : "bg-neutral-300"}`} />
          <span className="text-xs text-neutral-600">
            {status === "connected" ? "Conectado" : status === "qr" ? "Escanea el QR" : status === "connecting" ? "Conectando…" : "Desconectado"}
          </span>
        </div>
        {status === "connected" && (
          <button onClick={logout} className="text-xs text-red-500 underline">Desconectar</button>
        )}
      </div>

      {/* QR code */}
      {status === "qr" && qr && (
        <div className="flex flex-col items-center gap-2 py-2">
          <img src={qr} alt="WhatsApp QR" className="w-48 h-48 rounded-lg border shadow-sm" />
          <p className="text-xs text-neutral-500 text-center">Abre WhatsApp → Dispositivos vinculados → Vincular dispositivo → escanea este QR</p>
        </div>
      )}

      {/* Waiting for connection */}
      {(status === "disconnected" || status === "connecting") && !qr && (
        <div className="text-xs text-neutral-400 text-center py-4">
          {status === "connecting" ? "Iniciando conexión…" : "Esperando conexión…"}
        </div>
      )}

      {/* Chat list */}
      {status === "connected" && (
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-neutral-600">Chats recientes</span>
            <button onClick={fetchChats} className="text-xs text-blue-500 underline">Actualizar</button>
          </div>
          {chats.length === 0 && <p className="text-xs text-neutral-400 text-center py-3">Sin chats aún — espera que llegue un mensaje</p>}
          <ul className="space-y-1 max-h-72 overflow-y-auto">
            {chats.map(c => (
              <li key={c.jid}>
                <button
                  onClick={() => setSelectedChat(c)}
                  className="w-full flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-neutral-50 border border-transparent hover:border-neutral-200 text-left transition-colors"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-xs truncate">{c.name}</span>
                      {c.unread > 0 && <span className="bg-green-500 text-white text-[10px] rounded-full px-1.5 py-0.5">{c.unread}</span>}
                    </div>
                    {c.lastMsg && <p className="text-[11px] text-neutral-400 truncate">{c.lastMsg.fromMe ? "Tú: " : ""}{c.lastMsg.text}</p>}
                  </div>
                  <span className="text-neutral-300 text-xs">›</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function EditDrawer({ kickoff, onClose, onSave, onSilentUpdate }) {
  const [guestName, setGuestName] = useState(kickoff?.guestName || "");
  const [tripName, setTripName] = useState(kickoff?.tripName || "");
  const [lang, setLang] = useState(kickoff?.lang || "en");
  const [clientType, setClientType] = useState(kickoff?.clientType == null ? null : (Number(kickoff?.clientType) === 2 ? 2 : 1));
  const [guestContact, setGuestContact] = useState(kickoff?.guestContact || "");
  const [kickoffCallUrl, setKickoffCallUrl] = useState(kickoff?.kickoffCallUrl || "");
  const [checkInCity,    setCheckInCity]    = useState(() => {
    if (kickoff?.checkInCity) return kickoff.checkInCity;
    // default to first city of kickoff
    return (kickoff?.city || "").split(",")[0].trim().toUpperCase() || "";
  });
  // Multi-concierge: stored as comma-separated names; edit as array of names
  // Filter out purely numeric entries (e.g. phone numbers accidentally stored in the field)
  const parseMultiConcierge = (raw) => {
    if (!raw) return [];
    return String(raw).split(",").map(s => s.trim()).filter(s => s && !/^\d+$/.test(s));
  };
  const [assignedConcierges, setAssignedConcierges] = useState(
    parseMultiConcierge(kickoff?.assignedConcierge || kickoff?.assignedConciergeName || "")
  );
  // { "Carolina Lopez": "CTG", "Daniela Becerra": "MDE" }
  const [conciergesCities, setConciergesCities] = useState(() => {
    try { return JSON.parse(kickoff?.conciergesCities || "{}"); } catch { return {}; }
  });
  // Derived single values for backward compat
  const assignedConcierge      = assignedConcierges[0] || "";
  const assignedConciergeEmail = assignedConcierges
    .map(n => CONCIERGE_LIST.find(c => c.name === n)?.email || "")
    .filter(Boolean).join(",");
  const [status, setStatus] = useState(kickoff?.status || "new");
  // conciergeSummary intentionally read-only here (no UI field); excluded from saves to avoid overwriting
  // const [conciergeSummary] = useState(kickoff?.conciergeSummary || "");
  const [internalNotes, setInternalNotes] = useState(kickoff?.internalNotes || "");
  // Briefing de Ventas
  const [briefHasHouse,      setBriefHasHouse]      = useState(kickoff?.briefHasHouse      || "");
  const [briefHasBoat,       setBriefHasBoat]        = useState(kickoff?.briefHasBoat       || "");
  const [briefBudget,        setBriefBudget]         = useState(kickoff?.briefBudget        || "");
  const [briefDietary,       setBriefDietary]        = useState(kickoff?.briefDietary       || "");
  const [briefPurpose,       setBriefPurpose]        = useState(kickoff?.briefPurpose       || "");
  const [briefNotes,         setBriefNotes]          = useState(kickoff?.briefNotes         || "");
  const [passportInfo,       setPassportInfo]        = useState(kickoff?.passportInfo        || "");
  // Operaciones
  const [boatName,               setBoatName]               = useState(kickoff?.boatName               || "");
  const [boatDay,                setBoatDay]                 = useState(kickoff?.boatDay                || "");
  const [boatDayType,            setBoatDayType]             = useState(kickoff?.boatDayType            || "");
  const [dock,                   setDock]                    = useState(kickoff?.dock                   || "");
  const [boatTitle,              setBoatTitle]               = useState(kickoff?.boatTitle              || "");
  const [boatDepartureTime,      setBoatDepartureTime]       = useState(kickoff?.boatDepartureTime      || "");
  const [boatDescription,        setBoatDescription]         = useState(kickoff?.boatDescription        || "");
  const [boatBulletsRaw,         setBoatBulletsRaw]          = useState(() => {
    const raw = kickoff?.boatBullets || "";
    if (!raw) return "";
    try { return JSON.parse(raw).join('\n'); } catch { return raw; }
  });
  const [boatNote,               setBoatNote]               = useState(kickoff?.boatNote               || "");
  const [boatPhotosRaw,          setBoatPhotosRaw]           = useState(() => {
    const raw = kickoff?.boatPhotos || "";
    if (!raw) return "";
    try { return JSON.parse(raw).join('\n'); } catch { return raw; }
  });
  const [boatAddons,             setBoatAddons]              = useState(() => { try { return JSON.parse(kickoff?.boatAddons || "[]"); } catch { return []; } });
  const [beachClub,              setBeachClub]               = useState(kickoff?.beachClub              || "");
  const [beachClubDay,           setBeachClubDay]            = useState(kickoff?.beachClubDay           || "");
  const [juniorConcierge,        setJuniorConcierge]         = useState(kickoff?.juniorConcierge        || "");
  const [juniorBoat,             setJuniorBoat]              = useState(kickoff?.juniorBoat             || "");
  const [juniorBeachClub,        setJuniorBeachClub]         = useState(kickoff?.juniorBeachClub        || "");
  const [juniorPrice,            setJuniorPrice]             = useState(kickoff?.juniorPrice            || "");
  const [juniorCurrency,         setJuniorCurrency]          = useState(kickoff?.juniorCurrency         || "COP");
  const [earlyCheckin,           setEarlyCheckin]            = useState(!!(kickoff?.earlyCheckin));
  const [preBillSent,            setPreBillSent]             = useState(!!(kickoff?.preBillSent));
  const [preBillPaid,            setPreBillPaid]             = useState(!!(kickoff?.preBillPaid));
  const [houseDrinkListSent,     setHouseDrinkListSent]      = useState(!!(kickoff?.houseDrinkListSent));
  const [boatDrinkListSent,      setBoatDrinkListSent]       = useState(!!(kickoff?.boatDrinkListSent));
  const [boatFoodReady,          setBoatFoodReady]           = useState(!!(kickoff?.boatFoodReady));
  const [listSentToBoatOwner,    setListSentToBoatOwner]     = useState(!!(kickoff?.listSentToBoatOwner));
  const [foodRestrictionsShared, setFoodRestrictionsShared]  = useState(!!(kickoff?.foodRestrictionsShared));
  const [passportOk,             setPassportOk]              = useState(!!(kickoff?.passportOk));
  const [googleReviewStars,      setGoogleReviewStars]       = useState(Number(kickoff?.googleReviewStars) || 0);
  const [tripAdvisorReviewStars, setTripAdvisorReviewStars]  = useState(Number(kickoff?.tripAdvisorReviewStars) || 0);
  const [preBillSentAt,          setPreBillSentAt]           = useState(kickoff?.preBillSentAt || "");
  const [lynaInvoiceSentAt,      setLynaInvoiceSentAt]       = useState(kickoff?.lynaInvoiceSentAt || "");
  const [qbEstimateNum,          setQbEstimateNum]           = useState(kickoff?.qbEstimateNum || "");
  const [qbInvoiceNum,           setQbInvoiceNum]            = useState(kickoff?.qbInvoiceNum || "");
  const [qbCustomerId,           setQbCustomerId]            = useState(kickoff?.qbCustomerId || "");
  const drinkOrder = kickoff?.drinkOrder || "";
  const [billingCurrency, setBillingCurrency] = useState("USD");
  const [billingSending, setBillingSending] = useState(false);
  const [billingPdfUrl, setBillingPdfUrl] = useState(kickoff?.billingPdfUrl || null);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState(null);
  const [preInvoiceSnapshot, setPreInvoiceSnapshot] = useState(() => {
    const v = kickoff?.preInvoiceSnapshot;
    if (!v) return null;
    try { return typeof v === "string" ? JSON.parse(v) : v; } catch { return null; }
  });
  const [showBillingModal, setShowBillingModal] = useState(false);
  const [billingModalType, setBillingModalType] = useState("prefactura");
  const [billingModalItems, setBillingModalItems] = useState(null);
  const [saving, setSaving] = useState(false);
  const [savedOk, setSavedOk] = useState(false);
  const [qbEstimating, setQbEstimating] = useState(false);
  const [qbEstimateUrl, setQbEstimateUrl] = useState(null);
  // Track latest ItineraryCanvas state so main "Guardar" always includes it
  // Pre-seeded from kickoff so they're never null even if onCartChange hasn't fired yet
  const canvasCartRef    = useRef(Array.isArray(kickoff?.cart)    ? kickoff.cart    : []);
  const canvasDayMetaRef = useRef(Array.isArray(kickoff?.dayMeta) ? kickoff.dayMeta : []);
  const canvasExportRef  = useRef(null);
  const openBillingModal = (type) => {
    const rawCart = canvasCartRef.current?.length
      ? canvasCartRef.current
      : (Array.isArray(kickoff?.cart) ? kickoff.cart
        : (() => { try { return JSON.parse(kickoff?.cart || "[]"); } catch { return []; } })());
    const fxRate = liveFxRate || 3900;
    const items = rawCart.map((item, i) => {
      // Name: skip displayName if it's the same as the QB code (accidentally saved as name)
      const qbCode = String(item.quickbooksCode || item.qbCode || "").toUpperCase().trim();
      const rawDisplayName = String(item.displayName || "").trim();
      const name = (rawDisplayName && rawDisplayName.toUpperCase() !== qbCode)
        ? rawDisplayName
        : String(item.name_en || item.name || "Servicio").trim() || "Servicio";
      // Price: use priceUsd if set, else convert COP → USD
      let priceUsd = Number(item.priceUsd ?? 0);
      if (!priceUsd) {
        const cop = Number(item.priceOverride_cop ?? item.price_cop ?? 0);
        if (cop > 0) priceUsd = Math.round((cop / fxRate) * 100) / 100;
      }
      return {
        key: `${String(item.dayLabel||item.day||"").trim()}__${i}`,
        dayLabel: String(item.dayLabel || item.day || t("itinerary", kickoff?.lang || "en")).trim() || t("itinerary", kickoff?.lang || "en"),
        name,
        priceUsd,
        pax: Number(item.pax || 1),
        // Pre-select confirmed + neutral items; deselect only explicitly rejected (confirmed: false)
        selected: item.confirmed !== false,
        overridePrice: "",
        _orig: item,
      };
    });
    setBillingModalItems(items);
    setBillingModalType(type);
    setShowBillingModal(true);
  };
  const createQbEstimate = async () => {
    const rawCart = canvasCartRef.current?.length
      ? canvasCartRef.current
      : (Array.isArray(kickoff?.cart) ? kickoff.cart
        : (() => { try { return JSON.parse(kickoff?.cart || "[]"); } catch { return []; } })());
    const fxRate = liveFxRate || 3900;
    const qbItems = rawCart
      .filter(it => {
        const cat = (it.category || "").toLowerCase().replace(/\s+/g, "-");
        const qbCode = it.quickbooksCode || it.qbCode || "";
        return qbCode && !NO_QB.has(cat);
      })
      .map(it => {
        const pax = Number(it.pax || 1);
        // Use priceUsd if set; otherwise convert COP to USD
        let unitPrice = Number(it.priceUsd ?? 0);
        if (!unitPrice) {
          const cop = Number(it.priceOverride_cop ?? it.price_cop ?? 0);
          if (cop > 0) unitPrice = Math.round((cop / fxRate) * 100) / 100;
        }
        return {
          description: String(it.displayName || it.name || "Servicio").trim(),
          qty: pax,
          unitPrice,
          qbCode: String(it.quickbooksCode || it.qbCode || "").toUpperCase(),
        };
      });
    if (!qbItems.length) {
      alert("No hay ítems con código QB para estimar. Agrega códigos QB en la sección Facturación de cada ítem.");
      return;
    }
    setQbEstimating(true);
    setQbEstimateUrl(null);
    try {
      const res = await fetch("/api/quickbooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_estimate",
          customerName: kickoff?.guestName || kickoff?.tripName || "Cliente",
          items: qbItems,
          currency: "USD",
          memo: kickoff?.tripName || "",
        }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || "Error creando estimado QB");
      setQbEstimateUrl(data.qbUrl);
      window.open(data.qbUrl, "_blank");
    } catch (e) {
      alert("Error QB: " + e.message);
    } finally {
      setQbEstimating(false);
    }
  };

  // Incremented after saves that merged iframe inline-edits, forcing canvas to re-init
  // from the updated kickoff so subsequent canvas edits start from the correct cart.
  const [canvasKey, setCanvasKey] = useState(0);
  const [liveFxRate, setLiveFxRate] = useState(3013); // TRM agosto 2026 - 2%
  useEffect(() => {
    fetch("https://open.er-api.com/v6/latest/USD")
      .then(r => r.json())
      .then(d => { const cop = d?.rates?.COP; if (cop > 500) setLiveFxRate(Math.round(cop)); })
      .catch(() => {});
  }, []);

  const [boatList, setBoatList] = useState([]);
  useEffect(() => {
    const GAS = import.meta.env.VITE_GAS_URL;
    fetch(GAS, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "property_get", data: { id: "all", limit: 600 } }) })
      .then(r => r.json()).then(d => {
        const raw = kickoff?.city || "";
        const codeToCity = { CTG:"CARTAGENA", MDE:"MEDELLÍN", MEDELLIN:"MEDELLÍN", CDMX:"MEXICO CITY", TUL:"TULUM", BOG:"BOGOTÁ" };
        const cityFull = (codeToCity[raw.toUpperCase()] || raw).toUpperCase();
        const boats = (d.data || d.properties || []).filter(p => {
          const pType = (p["Item Type"] || p["item type"] || p.Type || p.type || "").toUpperCase();
          const pCity = (p.City || p.city || "").toUpperCase();
          const isBoat = pType.includes("BOAT") || pType.includes("YACHT") || pType.includes("CATAMARAN");
          const cityMatch = !cityFull || pCity.includes(cityFull) || cityFull.includes(pCity);
          return isBoat && cityMatch;
        });
        setBoatList(boats);
      }).catch(() => {});
  }, []);

  // Auto-open client web itinerary in side panel when drawer mounts
  const iframeRef = useRef(null);
  useEffect(() => {
    try {
      // Pre-mark boat items so ItineraryPrintView renders BoatDetailCard even on old deployments
      let rawCart = kickoff.cart;
      if (typeof rawCart === "string") { try { rawCart = JSON.parse(rawCart); } catch { rawCart = []; } }
      const _boatFoodEx = /lunch|box|food|catering|snack|chef|comida|almuerzo|photographer|photo|massage|masaje|spa|drink|bebida/i;
      const _boatTripKw = /\b(trip|tour|excursion|excursi[oó]n|charter|rosario|bar[uú]|transfer|isla|island|day\s*trip|viaje)\b/i;
      const patchedCart = (Array.isArray(rawCart) ? rawCart : []).map(item => {
        const nameRaw = item.name || "";
        const nameEn  = item.name_en || "";
        const hasBoatWord = /bote|\bboat\b/i.test(nameRaw) || /bote|\bboat\b/i.test(nameEn);
        const hasFoodWord = _boatFoodEx.test(nameRaw) || _boatFoodEx.test(nameEn);
        const hasTripKw   = _boatTripKw.test(nameRaw) || _boatTripKw.test(nameEn);
        const descText = item.description_en || item.description_es || "";
        const hasBoatDesc = /\*\*(?:Boat|Bote):\*\*/i.test(descText);
        if ((hasBoatWord && !hasFoodWord && hasTripKw) || hasBoatDesc || item._boatBadge) {
          const parsedBoat = /\*\*(?:Boat|Bote):\*\*\s*([^\n*]{1,60})/i.exec(descText);
          const parsedDock = /\*\*(?:Dock|Muelle):\*\*\s*([^\n*]{1,60})/i.exec(descText);
          const finalBn = kickoff.boatName || (parsedBoat ? parsedBoat[1].trim() : "");
          const finalDk = kickoff.dock || (parsedDock ? parsedDock[1].trim() : "");
          return { ...item, location: finalBn || item.location, _boatBadge: true, description: finalDk || item.description };
        }
        return item;
      });
      const patchedKickoff = { ...kickoff, cart: patchedCart };
      localStorage.setItem(`tt_kp_${kickoff.id}`, JSON.stringify({ ts: Date.now(), data: patchedKickoff }));
    } catch {}
    setPdfPreviewUrl(`${window.location.origin}/?mode=itinerary&kickoffId=${kickoff.id}&lang=${kickoff?.lang || "en"}&edit=1&embed=1`);
  }, [kickoff.id]); // re-run when kickoff changes so localStorage is always pre-marked

  // Editable arrival/departure dates (concierge sets these)
  const [arrivalDate,   setArrivalDate]   = useState(kickoff?.arrivalDate   || "");
  const [departureDate, setDepartureDate] = useState(kickoff?.departureDate || "");
  const clientNights    = (() => {
    if (!arrivalDate || !departureDate) return null;
    const n = Math.round((new Date(departureDate) - new Date(arrivalDate)) / 86400000);
    return n > 0 ? n : null;
  })();

  // Cover / trip-level fields for Travefy document
  // Parse quiz answers saved by client
  const quizAnswers = (() => {
    try { return JSON.parse(kickoff?.quizAnswers || "{}"); } catch { return {}; }
  })();

  // Auto-format tripDates from arrivalDate/departureDate (always recompute to avoid timezone artifacts)
  const autoTripDates = (() => {
    const a = kickoff?.arrivalDate, d = kickoff?.departureDate;
    if (a && d) {
      try {
        const fmt = (s) => new Date(s + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric" });
        const yr  = new Date(d + "T12:00:00").getFullYear();
        return `${fmt(a)} – ${fmt(d)}, ${yr}`;
      } catch {}
    }
    return kickoff?.tripDates || "";
  })();

  // Auto-fill groupSize from quiz if concierge hasn't set it yet
  const autoGroupSize = kickoff?.groupSize || String(quizAnswers?.groupSize || quizAnswers?.pax || "");

  const [tripDates,          setTripDates]          = useState(autoTripDates);
  const [city,               setCity]               = useState(kickoff?.city               || "");
  // Multiple arrivals: [{name, date, time, flight, notes}]
  const _arrUid = () => Math.random().toString(36).slice(2,8);
  const [arrivals, setArrivals] = useState(() => {
    try { return [...JSON.parse(kickoff?.arrivals || "[]")].sort((a,b) => (a.date||"").localeCompare(b.date||"")).map(r => ({...r, _id: r._id||_arrUid()})); } catch { return []; }
  });
  const addArrival  = () => setArrivals(a => [...a, { _id:_arrUid(), name:"", date:"", time:"", flight:"", flightNumber:"", origin:"", destination:"", city:"" }]);
  const removeArrival = (i) => setArrivals(a => a.filter((_,idx) => idx !== i));
  const patchArrival = (i, patch) => setArrivals(a => a.map((row,idx) => idx === i ? {...row,...patch} : row));
  const [departures, setDepartures] = useState(() => {
    try { return [...JSON.parse(kickoff?.departures || "[]")].sort((a,b) => (a.date||"").localeCompare(b.date||"")).map(r => ({...r, _id: r._id||_arrUid()})); } catch { return []; }
  });
  const addDeparture  = () => setDepartures(d => [...d, { _id:_arrUid(), name:"", date:"", time:"", flightNumber:"", origin:"", destination:"", notes:"", city:"" }]);
  const removeDeparture = (i) => setDepartures(d => d.filter((_,idx) => idx !== i));
  const patchDeparture = (i, patch) => setDepartures(d => d.map((row,idx) => idx === i ? {...row,...patch} : row));
  const [guestEmailState,    setGuestEmailState]    = useState(kickoff?.email || kickoff?.guestEmail || "");
  const [groupSize,          setGroupSize]          = useState(autoGroupSize);
  const [conciergeTitle,     setConciergeTitle]     = useState(kickoff?.conciergeTitle     || "");
  const [accommodationName,  setAccommodationName]  = useState(kickoff?.accommodationName  || "");
  const [accommodationAddr,  setAccommodationAddr]  = useState(kickoff?.accommodationAddr  || "");
  const [accommodationUrl,   setAccommodationUrl]   = useState(kickoff?.accommodationUrl   || "");
  const [barrio,             setBarrio]             = useState(kickoff?.barrio             || "");
  const [coverPhotoId,       setCoverPhotoId]       = useState(kickoff?.coverPhotoId       || "");
  const [accommodationPhoto, setAccommodationPhoto] = useState(kickoff?.accommodationPhoto || "");
  // Extra accommodation within city 1 (e.g. group splits between hotel + house)
  const [accommodationNameB,  setAccommodationNameB]  = useState(kickoff?.accommodationNameB  || "");
  const [accommodationAddrB,  setAccommodationAddrB]  = useState(kickoff?.accommodationAddrB  || "");
  const [accommodationUrlB,   setAccommodationUrlB]   = useState(kickoff?.accommodationUrlB   || "");
  const [barrioB,             setBarrioB]             = useState(kickoff?.barrioB             || "");
  const [arrivalDateB,        setArrivalDateB]        = useState(kickoff?.arrivalDateB        || "");
  const [departureDateB,      setDepartureDateB]      = useState(kickoff?.departureDateB      || "");
  const [showExtraAccom,      setShowExtraAccom]      = useState(!!(kickoff?.accommodationNameB));
  // City 2 accommodation
  const [accommodationName2, setAccommodationName2] = useState(kickoff?.accommodationName2 || "");
  const [accommodationAddr2, setAccommodationAddr2] = useState(kickoff?.accommodationAddr2 || "");
  const [accommodationUrl2,  setAccommodationUrl2]  = useState(kickoff?.accommodationUrl2  || "");
  const [barrio2,            setBarrio2]            = useState(kickoff?.barrio2            || "");
  const [accommodationPhoto2,setAccommodationPhoto2]= useState(kickoff?.accommodationPhoto2|| "");
  // City 3 accommodation
  const [accommodationName3, setAccommodationName3] = useState(kickoff?.accommodationName3 || "");
  const [accommodationAddr3, setAccommodationAddr3] = useState(kickoff?.accommodationAddr3 || "");
  const [accommodationUrl3,  setAccommodationUrl3]  = useState(kickoff?.accommodationUrl3  || "");
  const [barrio3,            setBarrio3]            = useState(kickoff?.barrio3            || "");
  const [accommodationPhoto3,setAccommodationPhoto3]= useState(kickoff?.accommodationPhoto3|| "");
  // City 2 stay dates
  const [arrivalDate2,   setArrivalDate2]   = useState(kickoff?.arrivalDate2   || "");
  const [departureDate2, setDepartureDate2] = useState(kickoff?.departureDate2 || "");
  const [tripDates2,     setTripDates2]     = useState(() => {
    const a = kickoff?.arrivalDate2, d = kickoff?.departureDate2;
    if (a && d) {
      try {
        const fmt = (s) => new Date(s + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric" });
        const yr  = new Date(d + "T12:00:00").getFullYear();
        return `${fmt(a)} – ${fmt(d)}, ${yr}`;
      } catch {}
    }
    return kickoff?.tripDates2 || "";
  });

  // Auto-compute conciergeTitle when assigned concierges change
  useEffect(() => {
    if (assignedConcierges.length === 0) return;
    const concierges = assignedConcierges.map(n => CONCIERGE_LIST.find(c => c.name === n)).filter(Boolean);
    if (concierges.length === 0) return;
    const unique = [...new Set(concierges.map(c => c.title).filter(Boolean))];
    // Merge "Senior Concierge X" + "Senior Concierge Y" → "Senior Concierge X & Y" (#7)
    const SC_PREFIX = /^Senior Concierge\s*/i;
    const allSC = unique.length > 0 && unique.every(t => SC_PREFIX.test(t));
    if (allSC && unique.length > 1) {
      const cities = unique.map(t => t.replace(SC_PREFIX, "").trim()).filter(Boolean);
      setConciergeTitle("Senior Concierge " + cities.join(" & "));
    } else {
      setConciergeTitle(unique.join(" & "));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignedConcierges]);

  // Auto-set city from first assigned concierge when city is empty
  useEffect(() => {
    if (city || assignedConcierges.length === 0) return;
    const first = CONCIERGE_LIST.find(c => c.name === assignedConcierges[0]);
    if (first?.city) setCity(first.city);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignedConcierges]);

  // Auto-sync tripDates when arrival/departure change
  useEffect(() => {
    if (!arrivalDate || !departureDate) return;
    try {
      const fmt = (s) => new Date(s + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric" });
      const yr  = new Date(departureDate + "T12:00:00").getFullYear();
      setTripDates(`${fmt(arrivalDate)} – ${fmt(departureDate)}, ${yr}`);
    } catch {}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrivalDate, departureDate]);

  // Auto-sync tripDates2 when city 2 dates change
  useEffect(() => {
    if (!arrivalDate2 || !departureDate2) return;
    try {
      const fmt = (s) => new Date(s + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric" });
      const yr  = new Date(departureDate2 + "T12:00:00").getFullYear();
      setTripDates2(`${fmt(arrivalDate2)} – ${fmt(departureDate2)}, ${yr}`);
    } catch {}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrivalDate2, departureDate2]);

  // City 3 stay dates
  const [arrivalDate3,   setArrivalDate3]   = useState(kickoff?.arrivalDate3   || "");
  const [departureDate3, setDepartureDate3] = useState(kickoff?.departureDate3 || "");
  const [tripDates3,     setTripDates3]     = useState(() => {
    const a = kickoff?.arrivalDate3, d = kickoff?.departureDate3;
    if (a && d) {
      try {
        const fmt = (s) => new Date(s + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric" });
        const yr  = new Date(d + "T12:00:00").getFullYear();
        return `${fmt(a)} – ${fmt(d)}, ${yr}`;
      } catch {}
    }
    return kickoff?.tripDates3 || "";
  });

  // Auto-sync tripDates3 when city 3 dates change
  useEffect(() => {
    if (!arrivalDate3 || !departureDate3) return;
    try {
      const fmt = (s) => new Date(s + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric" });
      const yr  = new Date(departureDate3 + "T12:00:00").getFullYear();
      setTripDates3(`${fmt(arrivalDate3)} – ${fmt(departureDate3)}, ${yr}`);
    } catch {}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrivalDate3, departureDate3]);

  const [checkIn,            setCheckIn]            = useState(kickoff?.checkIn            || "3:00 PM");
  const [checkOut,           setCheckOut]           = useState(kickoff?.checkOut           || "11:00 AM");
  const [welcomePdfUrl,      setWelcomePdfUrl]      = useState(kickoff?.welcomePdfUrl      || "https://drive.google.com/file/d/1-FMeJcmJUVz-9ULTXt6-7eIi_lGa0Y2X/view?usp=sharing");
  const [hidePreCheckin,    setHidePreCheckin]    = useState(kickoff?.hidePreCheckin    || false);
  const [hideDrinks,        setHideDrinks]        = useState(kickoff?.hideDrinks        || false);
  const [hideGroceries,     setHideGroceries]     = useState(kickoff?.hideGroceries     || false);
  const [hideBreakfast,     setHideBreakfast]     = useState(kickoff?.hideBreakfast     || false);
  const [hideOtros,         setHideOtros]         = useState(kickoff?.hideOtros         || false);
  const [otrosContent,      setOtrosContent]      = useState(kickoff?.otrosContent      || "");
  const [documents, setDocuments] = useState(() => { try { return JSON.parse(kickoff?.documents || "[]"); } catch { return []; } });
  const [preTripContent,     setPreTripContent]     = useState(kickoff?.preTripContent     || (kickoff?.lang === "es" ? DEFAULT_PRE_TRIP_ES : DEFAULT_PRE_TRIP));

  // When language changes, swap pre-trip template if the user hasn't customized it (#28)
  useEffect(() => {
    setPreTripContent(prev => {
      if (prev === DEFAULT_PRE_TRIP || prev === DEFAULT_PRE_TRIP_ES) {
        return lang === "es" ? DEFAULT_PRE_TRIP_ES : DEFAULT_PRE_TRIP;
      }
      return prev;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang]);
  const [meetings, setMeetings] = useState(() => {
    try {
      const parsed = JSON.parse(kickoff?.meetingNotes || "[]");
      if (Array.isArray(parsed)) return parsed;
    } catch {}
    // legacy plain text → single entry
    const legacy = kickoff?.meetingNotes || "";
    return legacy ? [{ date: "", notes: legacy }] : [];
  });
  const [pdfNotes,           setPdfNotes]           = useState(kickoff?.pdfNotes           || "");

  // ── Per-city ratings (concierge logs after each city leg) ────────
  const [cityRatings, setCityRatings] = useState(() => {
    try { return JSON.parse(kickoff?.cityRatings || "[]"); } catch { return []; }
  });
  // Property list for accommodation autocomplete
  const [propertyList, setPropertyList] = useState([]);
  useEffect(() => {
    const GAS = import.meta.env.VITE_GAS_URL;
    fetch(`${GAS}?action=listProperties`)
      .then(r => r.json()).then(d => {
        const list = (d.data || d.properties || []).filter(p => p.Name);
        setPropertyList(list);
      }).catch(() => {});
  }, []);
  const addCityRating    = () => setCityRatings(prev => [...prev, { city: "", rating: 0, notes: "" }]);
  const removeCityRating = (i) => setCityRatings(prev => prev.filter((_, idx) => idx !== i));
  const patchCityRating  = (i, patch) =>
    setCityRatings(prev => prev.map((r, idx) => idx === i ? { ...r, ...patch } : r));

  if (!kickoff) return null;

  const handleSave = async () => {
  setSaving(true);
  setSavedOk(false);
  try {
  // Auto-advance status when concierge saves from "new", "active", or "client_submitted"
  const autoStatus =
    status === "new" || status === "active" || status === "client_submitted"
      ? "concierge_editing"
      : status;

  const now = new Date().toISOString();
  const updates = {
    guestName: guestName.trim(),
    tripName: tripName.trim(),
    status: autoStatus,
    internalNotes,
    assignedConcierge:      assignedConcierges.join(", "),
    assignedConciergeName:  assignedConcierges.join(", "),
    assignedConciergeEmail: assignedConciergeEmail,
    conciergesCities:       JSON.stringify(conciergesCities),
    // Cover fields
    tripDates:         tripDates.trim(),
    city:              city.trim(),
    groupSize:         groupSize.trim(),
    conciergeTitle:    conciergeTitle.trim(),
    accommodationName:  accommodationName.trim(),
    accommodationAddr:  accommodationAddr.trim(),
    accommodationUrl:   accommodationUrl.trim(),
    barrio:             barrio.trim(),
    coverPhotoId: coverPhotoId.trim(),
    accommodationPhoto: accommodationPhoto.trim(),
    checkIn:           checkIn.trim(),
    checkOut:          checkOut.trim(),
    welcomePdfUrl:     welcomePdfUrl.trim(),
    documents:         JSON.stringify(documents),
    hidePreCheckin,
    hideDrinks,
    hideGroceries,
    hideBreakfast,
    hideOtros,
    otrosContent:    otrosContent.trim(),
    // Timestamps — only set first time each status is reached
    ...(autoStatus === "concierge_editing" && !kickoff.conciergeEditingAt ? { conciergeEditingAt: now } : {}),
    ...(autoStatus === "sent_to_travify"   && !kickoff.sentToTravifyAt    ? { sentToTravifyAt: now }    : {}),
    ...(autoStatus === "done"              && !kickoff.doneAt              ? { doneAt: now }              : {}),
    // Pre-trip info block (rendered as a page before itinerary days in PDF)
    preTripContent:    preTripContent.trim(),
    meetingNotes:      JSON.stringify(meetings),
    pdfNotes:          pdfNotes.trim(),
    // Multiple arrivals
    arrivals: JSON.stringify([...arrivals.filter(a => a.name || a.date || a.flight || a.flightNumber)].sort((a,b) => (a.date||"").localeCompare(b.date||""))),
    departures: JSON.stringify([...departures.filter(d => d.name || d.date || d.flightNumber)].sort((a,b) => (a.date||"").localeCompare(b.date||""))),
    // Per-city ratings
    cityRatings: JSON.stringify(cityRatings.filter(r => r.city || r.rating > 0)),
    // Stay dates (set by concierge)
    arrivalDate:    arrivalDate.trim(),
    departureDate:  departureDate.trim(),
    // Extra accommodation within city 1
    accommodationNameB:  accommodationNameB.trim(),
    accommodationAddrB:  accommodationAddrB.trim(),
    accommodationUrlB:   accommodationUrlB.trim(),
    barrioB:             barrioB.trim(),
    arrivalDateB:        arrivalDateB.trim(),
    departureDateB:      departureDateB.trim(),
    // City 2 dates & accommodation
    arrivalDate2:      arrivalDate2.trim(),
    departureDate2:    departureDate2.trim(),
    tripDates2:        tripDates2.trim(),
    // City 3 dates
    arrivalDate3:      arrivalDate3.trim(),
    departureDate3:    departureDate3.trim(),
    tripDates3:        tripDates3.trim(),
    // City 3 accommodation
    accommodationName3:  accommodationName3.trim(),
    accommodationAddr3:  accommodationAddr3.trim(),
    accommodationUrl3:   accommodationUrl3.trim(),
    barrio3:             barrio3.trim(),
    accommodationPhoto3: accommodationPhoto3.trim(),
    accommodationName2:  accommodationName2.trim(),
    accommodationAddr2:  accommodationAddr2.trim(),
    accommodationUrl2:   accommodationUrl2.trim(),
    barrio2:             barrio2.trim(),
    accommodationPhoto2: accommodationPhoto2.trim(),
    // Always include latest canvas state so itinerary edits aren't lost.
    // Guard: if client just submitted (status=client_submitted) and the canvas is still
    // empty/uninitialized while the kickoff already has items, preserve the kickoff's cart
    // rather than overwriting with a stale empty canvas from before the client submitted.
    cart: JSON.stringify(
      status === "client_submitted" && canvasCartRef.current.length === 0 && kickoff.cart?.length > 0
        ? kickoff.cart
        : canvasCartRef.current
    ),
    dayMeta: JSON.stringify(canvasDayMetaRef.current),
    // Clear itinerarySnapshot so client link rebuilds from fresh cart data
    itinerarySnapshot: "",
  };

  updates.lang = lang;
  updates.clientType = clientType;
  updates.guestContact = guestContact.trim();
  updates.kickoffCallUrl = kickoffCallUrl.trim();
  updates.checkInCity    = checkInCity;
  // Briefing de Ventas
  updates.briefHasHouse = briefHasHouse;
  updates.briefHasBoat  = briefHasBoat;
  updates.briefBudget   = briefBudget;
  updates.briefDietary  = briefDietary.trim();
  updates.briefPurpose  = briefPurpose;
  updates.briefNotes    = briefNotes.trim();
  updates.passportInfo  = passportInfo.trim();
  const em = guestEmailState.trim();
  updates.email = em;
  updates.guestEmail = em;
  // Operaciones
  updates.boatName               = boatName.trim();
  updates.boatDay                = boatDay.trim();
  updates.boatDayType            = boatDayType;
  updates.dock                   = dock.trim();
  updates.boatTitle              = boatTitle.trim();
  updates.boatDepartureTime      = boatDepartureTime.trim();
  updates.boatDescription        = boatDescription.trim();
  updates.boatBullets            = JSON.stringify(boatBulletsRaw.split('\n').map(s => s.trim()).filter(Boolean));
  updates.boatNote               = boatNote.trim();
  updates.boatPhotos             = JSON.stringify(boatPhotosRaw.split('\n').map(s => s.trim()).filter(Boolean));
  updates.boatAddons             = JSON.stringify(boatAddons);
  updates.beachClub              = beachClub.trim();
  updates.beachClubDay           = beachClubDay.trim();
  updates.juniorConcierge        = juniorConcierge.trim();
  updates.juniorBoat             = juniorBoat.trim();
  updates.juniorBeachClub        = juniorBeachClub.trim();
  updates.juniorPrice            = juniorPrice;
  updates.juniorCurrency         = juniorCurrency;
  updates.earlyCheckin           = earlyCheckin;
  updates.preBillSent            = preBillSent;
  updates.preBillPaid            = preBillPaid;
  updates.houseDrinkListSent     = houseDrinkListSent;
  updates.boatDrinkListSent      = boatDrinkListSent;
  updates.boatFoodReady          = boatFoodReady;
  updates.listSentToBoatOwner    = listSentToBoatOwner;
  updates.foodRestrictionsShared = foodRestrictionsShared;
  updates.passportOk             = passportOk;
  updates.googleReviewStars      = googleReviewStars;
  updates.tripAdvisorReviewStars = tripAdvisorReviewStars;
  updates.preBillSentAt          = preBillSentAt;
  updates.lynaInvoiceSentAt      = lynaInvoiceSentAt;
  updates.qbEstimateNum          = qbEstimateNum;
  updates.qbInvoiceNum           = qbInvoiceNum;
  updates.qbCustomerId           = qbCustomerId;
  updates.preInvoiceSnapshot     = preInvoiceSnapshot ? JSON.stringify(preInvoiceSnapshot) : "";

  // Trip-level / itinerary fields
  updates.arrivalDate            = arrivalDate;
  updates.departureDate          = departureDate;
  updates.arrivalDate2           = arrivalDate2;
  updates.departureDate2         = departureDate2;
  updates.arrivalDate3           = arrivalDate3;
  updates.departureDate3         = departureDate3;
  updates.tripDates3             = tripDates3;
  updates.arrivalDateB           = arrivalDateB;
  updates.departureDateB         = departureDateB;
  updates.tripDates              = tripDates;
  updates.tripDates2             = tripDates2;
  updates.groupSize              = groupSize;
  // Normalize and deduplicate city codes on every save (fixes corrupted multi-city data)
  const _n2c = Object.fromEntries(Object.entries(CITY_NAMES).map(([k,v]) => [v.toLowerCase(), k]));
  const _normCityCode = s => { const t = s.trim(); return (CITY_NAMES[t.toUpperCase()] ? t.toUpperCase() : (_n2c[t.toLowerCase()] || t.toUpperCase())); };
  const _dedupedCodes = [...new Set(city.split(",").map(_normCityCode).filter(Boolean))];
  updates.city = _dedupedCodes.map(code => cityFullName(code) || code).join(", ");
  updates.conciergeTitle         = conciergeTitle.trim();
  updates.checkIn                = checkIn;
  updates.checkOut               = checkOut;
  updates.tripName               = tripName.trim();
  updates.accommodationName      = accommodationName.trim();
  updates.accommodationAddr      = accommodationAddr.trim();
  updates.accommodationUrl       = accommodationUrl.trim();
  updates.accommodationName2     = accommodationName2.trim();
  updates.accommodationAddr2     = accommodationAddr2.trim();
  updates.accommodationUrl2      = accommodationUrl2.trim();
  updates.accommodationName3     = accommodationName3.trim();
  updates.accommodationAddr3     = accommodationAddr3.trim();
  updates.accommodationUrl3      = accommodationUrl3.trim();
  updates.barrio3                = barrio3.trim();
  updates.accommodationPhoto3    = accommodationPhoto3.trim();
  updates.accommodationNameB     = accommodationNameB.trim();
  updates.accommodationAddrB     = accommodationAddrB.trim();
  updates.accommodationUrlB      = accommodationUrlB.trim();

  // Ask the embedded itinerary iframe to save its inline edits FIRST, then save panel data.
  // The iframe signals cartModified=true if the user actually edited the itinerary inline.
  // Only then do we read the iframe's saved cart from localStorage — otherwise we keep
  // canvasCartRef.current (which has any canvas changes like new activities).
  let iframeCartModified = false;
  await new Promise((resolve) => {
    if (!iframeRef.current?.contentWindow) { resolve(); return; }
    const done = (e) => {
      if (e.data?.type === "tt-save-done") {
        iframeCartModified = e.data.cartModified === true;
        window.removeEventListener("message", done);
        resolve();
      }
    };
    window.addEventListener("message", done);
    iframeRef.current.contentWindow.postMessage({ type: "tt-save" }, "*");
    setTimeout(resolve, 3000); // safety timeout
  });
  if (iframeCartModified) {
    // Iframe had inline edits — merge them into the canvas cart.
    // Inline edits only change fields on existing items (title, description, time, duration, etc.).
    // The canvas cart may have NEW items not present in the iframe's cart, so we keep all canvas
    // items and apply the inline-edited fields from the iframe cart onto matching items by _uid.
    try {
      const raw = localStorage.getItem(`tt_kp_${kickoff.id}`);
      if (raw) {
        const { data } = JSON.parse(raw);
        if (data?.cart) {
          const iframeCart = typeof data.cart === "string" ? JSON.parse(data.cart) : data.cart;
          const iframeByUid = Object.fromEntries(iframeCart.map(i => [i._uid || i.id, i]));
          // Inline-editable fields that the iframe can change
          const INLINE_FIELDS = ["displayName","title","name","name_en","name_es","description","description_en","description_es","timeLabel","time","duration","notes","confirmation","cancellation","deposit","schedule","passengers","highlights","highlights_en","location","dressCode","dressCode_en","priceOverride_cop","priceUsd","priceTiers"];
          const canvasCart = typeof updates.cart === "string" ? JSON.parse(updates.cart) : canvasCartRef.current;
          const merged = canvasCart.map(ci => {
            const key = ci._uid || ci.id;
            const ic = iframeByUid[key];
            if (!ic) return ci;
            const patch = {};
            for (const f of INLINE_FIELDS) { if (ic[f] !== undefined) patch[f] = ic[f]; }
            return { ...ci, ...patch };
          });
          updates.cart = JSON.stringify(merged);
        }
        if (data?.dayMeta) updates.dayMeta = typeof data.dayMeta === "string" ? data.dayMeta : JSON.stringify(data.dayMeta);
      }
    } catch {}
  }
  await onSave(kickoff.id, updates);
  setStatus(autoStatus);
  // Sync canvasCartRef/canvasDayMetaRef with the saved cart so future saves
  // don't overwrite inline edits that were merged from the iframe (iframeCartModified).
  try {
    const savedCart = typeof updates.cart === "string" ? JSON.parse(updates.cart) : updates.cart;
    if (Array.isArray(savedCart)) canvasCartRef.current = savedCart;
    const savedMeta = typeof updates.dayMeta === "string" ? JSON.parse(updates.dayMeta) : updates.dayMeta;
    if (Array.isArray(savedMeta)) canvasDayMetaRef.current = savedMeta;
  } catch {}
  // If the iframe contributed inline edits, bump canvasKey to force ItineraryCanvas to
  // re-init from the merged kickoff so the user sees the correct descriptions/fields.
  if (iframeCartModified) setCanvasKey(k => k + 1);
  try {
    // Merge with current cache (not stale `kickoff`) so iframe's cart/dayMeta edits are preserved.
    const prevRaw = localStorage.getItem(`tt_kp_${kickoff.id}`);
    const prevData = prevRaw ? (JSON.parse(prevRaw).data || kickoff) : kickoff;
    localStorage.setItem(`tt_kp_${kickoff.id}`, JSON.stringify({ ts: Date.now(), data: { ...prevData, ...updates } }));
  } catch {}
  setSavedOk(true);
  setTimeout(() => setSavedOk(false), 3000);
  // Refresh client itinerary view after save
  setPdfPreviewUrl(`${window.location.origin}/?mode=itinerary&kickoffId=${kickoff.id}&lang=${lang || kickoff?.lang || "en"}&edit=1&embed=1&_t=${Date.now()}`);
  } catch(e) {
    alert("Error al guardar: " + (e?.message || String(e)));
  } finally {
    setSaving(false);
  }
};


  return (
    <>
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
      <div className={`h-full bg-white shadow-xl flex ${pdfPreviewUrl ? "w-full flex-row" : "w-full max-w-5xl flex-col"}`}>

        {/* PDF split panel — shown on the left when preview is open */}
        {pdfPreviewUrl && (
          <div className="flex-1 h-full flex flex-col border-r border-neutral-200 bg-neutral-50">
            <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200 shrink-0 bg-white">
              <span className="text-sm font-semibold text-neutral-800">👁 {t("client_view", lang)}</span>
              <button type="button" onClick={() => { if (pdfPreviewUrl?.startsWith("blob:")) URL.revokeObjectURL(pdfPreviewUrl); setPdfPreviewUrl(null); }}
                className="text-neutral-400 hover:text-neutral-700 text-lg leading-none px-2">✕</button>
            </div>
            <iframe ref={iframeRef} src={pdfPreviewUrl} className="flex-1 w-full" title="PDF preview" />
          </div>
        )}

        {/* Editor column */}
        <div className={`flex flex-col min-h-0 ${pdfPreviewUrl ? "w-[600px] shrink-0 h-full" : "flex-1"}`}>
        <div className="px-5 py-4 border-b flex items-center justify-between">
          <div>
            <p className="text-[11px] text-neutral-500">{t("edit_itinerary", lang)}</p>
            <p className="text-sm font-semibold text-neutral-900">
              {kickoff.tripName || kickoff.guestName || kickoff.id}
            </p>
            <p className="text-[11px] font-mono text-neutral-500">{kickoff.id}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-neutral-100 text-neutral-600"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-auto p-5 space-y-4">

          <DrawerSection title={t("section_client", lang)} defaultOpen={true}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] text-neutral-500">{t("field_guest", lang)}</label>
              <input
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                className="mt-1 w-full border rounded-lg px-3 py-2 text-sm"
                placeholder={t("ph_guest", lang)}
              />
            </div>

            <div>
              <label className="text-[11px] text-neutral-500">{t("field_trip", lang)}</label>
              <input
                value={tripName}
                onChange={(e) => setTripName(e.target.value)}
                className="mt-1 w-full border rounded-lg px-3 py-2 text-sm"
                placeholder={t("ph_trip", lang)}
              />
            </div>
            <div>
              <label className="text-[11px] text-neutral-500">{t("field_client_lang", lang)}</label>
              <div className="mt-1 flex gap-2">
                <button type="button"
                  onClick={() => setLang("es")}
                  className={`flex-1 py-2 rounded-lg text-sm font-semibold border transition-colors ${lang === "es" ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-neutral-500 border-neutral-200 hover:border-indigo-400"}`}>
                  🇨🇴 Español
                </button>
                <button type="button"
                  onClick={() => setLang("en")}
                  className={`flex-1 py-2 rounded-lg text-sm font-semibold border transition-colors ${lang === "en" ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-neutral-500 border-neutral-200 hover:border-indigo-400"}`}>
                  🇺🇸 English
                </button>
              </div>
            </div>
            <div>
              <label className="text-[11px] text-neutral-500">{t("field_price_tier", lang)}</label>
              <div className="mt-1 flex gap-2">
                <button type="button"
                  onClick={() => setClientType(1)}
                  className={`flex-1 py-2 rounded-lg text-sm font-semibold border transition-colors ${clientType === 1 ? "bg-emerald-600 text-white border-emerald-600" : "bg-white text-neutral-500 border-neutral-200 hover:border-emerald-400"}`}>
                  Tier 1
                </button>
                <button type="button"
                  onClick={() => setClientType(2)}
                  className={`flex-1 py-2 rounded-lg text-sm font-semibold border transition-colors ${clientType === 2 ? "bg-emerald-600 text-white border-emerald-600" : "bg-white text-neutral-500 border-neutral-200 hover:border-emerald-400"}`}>
                  Tier 2
                </button>
                <button type="button"
                  onClick={() => { setClientType(null); setHidePreCheckin(true); setHideDrinks(true); setHideGroceries(true); setHideBreakfast(true); }}
                  className={`flex-1 py-2 rounded-lg text-sm font-semibold border transition-colors ${clientType === null ? "bg-neutral-700 text-white border-neutral-700" : "bg-white text-neutral-500 border-neutral-200 hover:border-neutral-400"}`}
                  title="Solo servicio individual — oculta Pre Check-in Form, Bebidas, Mercado y Desayuno">
                  Solo serv.
                </button>
              </div>
            </div>
            <div>
  <label className="text-[11px] text-neutral-500">{t("field_contact", lang)}</label>
  <input
    value={guestContact}
    onChange={(e) => setGuestContact(e.target.value)}
    className="mt-1 w-full border rounded-lg px-3 py-2 text-sm"
    placeholder={t("ph_contact", lang)}
  />
</div>
            <div>
              <label className="text-[11px] text-neutral-500">{t("field_email", lang)}</label>
              <input
                type="email"
                value={guestEmailState}
                onChange={(e) => setGuestEmailState(e.target.value)}
                className="mt-1 w-full border rounded-lg px-3 py-2 text-sm"
                placeholder={t("ph_email", lang)}
              />
            </div>

            <div className="sm:col-span-2">
              <label className="text-[11px] text-neutral-500 mb-1 block">
                Concierge(s) asignado(s)
                {assignedConcierges.length > 0 && (
                  <span className="ml-1 text-neutral-400">({assignedConcierges.join(", ")})</span>
                )}
              </label>
              {(() => {
                const _n2cChips = Object.fromEntries(Object.entries(CITY_NAMES).map(([k,v]) => [v.toLowerCase(), k]));
                const _normChip = s => { const t = s.trim(); return (CITY_NAMES[t.toUpperCase()] ? t.toUpperCase() : (_n2cChips[t.toLowerCase()] || t.toUpperCase())); };
                const kickoffCityList = [...new Set(city.split(",").map(_normChip).filter(Boolean))];
                const multiCity = kickoffCityList.length > 1;
                return (
                  <div className="border rounded-lg divide-y bg-white">
                    {CONCIERGE_LIST.filter(c=>!c.hidden).map(c => {
                      const checked = assignedConcierges.includes(c.name);
                      return (
                        <div key={c.email} className="px-3 py-2 hover:bg-neutral-50">
                          <label className="flex items-center gap-2 cursor-pointer text-sm">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                setAssignedConcierges(prev =>
                                  checked ? prev.filter(n => n !== c.name) : [...prev, c.name]
                                );
                                if (!checked) {
                                  const defaultCity = kickoffCityList.find(code => code === c.city) || c.city;
                                  setConciergesCities(prev => ({ ...prev, [c.name]: defaultCity }));
                                  if (!city) setCity(c.city);
                                } else {
                                  setConciergesCities(prev => { const { [c.name]: _, ...rest } = prev; return rest; });
                                }
                              }}
                              className="rounded"
                            />
                            <span className="flex-1">{c.name}</span>
                            {!checked && <span className="text-[10px] text-neutral-400">{c.city}</span>}
                          </label>
                          {checked && multiCity && (
                            <div className="flex gap-1.5 mt-1.5 ml-6">
                              {kickoffCityList.map(code => (
                                <button
                                  key={code}
                                  type="button"
                                  onClick={() => setConciergesCities(prev => ({ ...prev, [c.name]: code }))}
                                  className={`text-[10px] px-2 py-0.5 rounded-full border font-medium transition-colors ${
                                    conciergesCities[c.name] === code
                                      ? "bg-indigo-600 text-white border-indigo-600"
                                      : "bg-white text-neutral-500 border-neutral-300 hover:border-indigo-400"
                                  }`}
                                >
                                  {cityFullName(code) || code}
                                </button>
                              ))}
                            </div>
                          )}
                          {checked && !multiCity && (
                            <div className="ml-6 mt-0.5">
                              <span className="text-[10px] text-indigo-600 font-medium">{cityFullName(c.city) || c.city}</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>

            <div className="sm:col-span-2">
              <label className="text-[11px] text-neutral-500">Título del concierge</label>
              <input
                value={conciergeTitle}
                onChange={e => setConciergeTitle(e.target.value)}
                className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                placeholder="Senior Concierge Cartagena"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="text-[11px] text-neutral-500">Estado</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
              >
                <option value="new">{STATUS_LABELS.new.es}</option>
                <option value="active">{STATUS_LABELS.active.es}</option>
                <option value="client_submitted">{STATUS_LABELS.client_submitted.es}</option>
                <option value="concierge_editing">{STATUS_LABELS.concierge_editing.es}</option>
                <option value="sent_to_preview">{STATUS_LABELS.sent_to_preview.es}</option>
                <option value="sent_to_travify">{STATUS_LABELS.sent_to_travify.es}</option>
                <option value="feedback_submitted">{STATUS_LABELS.feedback_submitted.es}</option>
                <option value="done">{STATUS_LABELS.done.es}</option>
              </select>
            </div>



          </div>
          </DrawerSection>

          {/* ── Feedback del cliente (respuestas del formulario) ── */}
          {(kickoff.status === "feedback_submitted" || kickoff.feedbackAt) && (
            <div className="border border-teal-300 rounded-xl bg-teal-50 p-3">
              <p className="text-[11px] font-semibold text-teal-700 uppercase tracking-wide mb-2">
                💬 Respuestas del formulario de feedback
              </p>
              <FeedbackResponseCard kickoffId={kickoff.id} />
            </div>
          )}


          {/* ── Group Submissions (catalog selections per person) ── */}
          {(() => {
            let subs = [];
            try { subs = JSON.parse(kickoff?.groupSubmissions || "[]"); } catch {}
            if (!subs.length) return null;
            return (
              <DrawerSection title={t("section_selections", lang)} accent="violet">
                <GroupSubmissionsPanel subs={subs} />
              </DrawerSection>
            );
          })()}

          {/* ── Cover Info ─────────────────────────────── */}
          <DrawerSection title={t("section_cover", lang)} accent="neutral">
            <div className="grid grid-cols-2 gap-3">
              {/* ── FECHAS DE ESTADÍA ── */}
              <div className="col-span-2 border border-blue-200 rounded-xl px-3 py-3 space-y-2 bg-blue-50">
                <p className="text-[11px] font-semibold text-blue-700 uppercase tracking-wide">📅 Fechas de estadía — {cityFullName(city.split(",")[0]?.trim()) || city.split(",")[0]?.trim() || "Ciudad 1"}</p>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-neutral-500 mb-1">Llegada</label>
                    <input type="date" value={arrivalDate} onChange={e => setArrivalDate(e.target.value)}
                      className="w-full border border-neutral-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-400/30 bg-white" />
                  </div>
                  <div>
                    <label className="block text-[10px] text-neutral-500 mb-1">Salida</label>
                    <input type="date" value={departureDate} min={arrivalDate || undefined} onChange={e => setDepartureDate(e.target.value)}
                      className="w-full border border-neutral-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-400/30 bg-white" />
                  </div>
                </div>
                {clientNights && (
                  <p className="text-[10px] text-blue-600">🌙 {clientNights} noche{clientNights !== 1 ? "s" : ""}</p>
                )}
                <div>
                  <label className="text-[10px] text-neutral-400">{city.includes(",") ? `Texto portada (${cityFullName(city.split(",")[0]?.trim())})` : "Texto portada (como se ve)"}</label>
                  <input value={tripDates} onChange={(e) => setTripDates(e.target.value)}
                    className="mt-0.5 w-full border border-neutral-200 rounded-lg px-2 py-1.5 text-xs bg-white focus:outline-none"
                    placeholder="May 22-28, 2026" />
                </div>
              </div>
              {city.includes(",") && (
                <div className="col-span-2 border border-blue-200 rounded-xl px-3 py-3 space-y-2 bg-blue-50">
                  <p className="text-[11px] font-semibold text-blue-700 uppercase tracking-wide">📅 Fechas de estadía — Ciudad 2 — {cityFullName(city.split(",")[1]?.trim())}</p>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-neutral-500 mb-1">Llegada</label>
                      <input type="date" value={arrivalDate2} min={departureDate || undefined} onChange={e => setArrivalDate2(e.target.value)}
                        className="w-full border border-neutral-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-400/30 bg-white" />
                    </div>
                    <div>
                      <label className="block text-[10px] text-neutral-500 mb-1">Salida</label>
                      <input type="date" value={departureDate2} min={arrivalDate2 || undefined} onChange={e => setDepartureDate2(e.target.value)}
                        className="w-full border border-neutral-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-400/30 bg-white" />
                    </div>
                  </div>
                  {arrivalDate2 && departureDate2 && (() => {
                    const n = Math.round((new Date(departureDate2) - new Date(arrivalDate2)) / 86400000);
                    return n > 0 ? <p className="text-[10px] text-blue-600">🌙 {n} noche{n !== 1 ? "s" : ""}</p> : null;
                  })()}
                  <div>
                    <label className="text-[10px] text-neutral-400">Texto portada ({cityFullName(city.split(",")[1]?.trim())})</label>
                    <input value={tripDates2} onChange={(e) => setTripDates2(e.target.value)}
                      className="mt-0.5 w-full border border-neutral-200 rounded-lg px-2 py-1.5 text-xs bg-white focus:outline-none"
                      placeholder="Jun 1-5, 2026" />
                  </div>
                </div>
              )}
              {city.split(",").length >= 3 && (
                <div className="col-span-2 border border-blue-200 rounded-xl px-3 py-3 space-y-2 bg-blue-50">
                  <p className="text-[11px] font-semibold text-blue-700 uppercase tracking-wide">📅 Fechas de estadía — Ciudad 3 — {cityFullName(city.split(",")[2]?.trim())}</p>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-neutral-500 mb-1">Llegada</label>
                      <input type="date" value={arrivalDate3} min={departureDate2 || undefined} onChange={e => setArrivalDate3(e.target.value)}
                        className="w-full border border-neutral-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-400/30 bg-white" />
                    </div>
                    <div>
                      <label className="block text-[10px] text-neutral-500 mb-1">Salida</label>
                      <input type="date" value={departureDate3} min={arrivalDate3 || undefined} onChange={e => setDepartureDate3(e.target.value)}
                        className="w-full border border-neutral-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-400/30 bg-white" />
                    </div>
                  </div>
                  {arrivalDate3 && departureDate3 && (() => {
                    const n = Math.round((new Date(departureDate3) - new Date(arrivalDate3)) / 86400000);
                    return n > 0 ? <p className="text-[10px] text-blue-600">🌙 {n} noche{n !== 1 ? "s" : ""}</p> : null;
                  })()}
                  <div>
                    <label className="text-[10px] text-neutral-400">Texto portada ({cityFullName(city.split(",")[2]?.trim())})</label>
                    <input value={tripDates3} onChange={(e) => setTripDates3(e.target.value)}
                      className="mt-0.5 w-full border border-neutral-200 rounded-lg px-2 py-1.5 text-xs bg-white focus:outline-none"
                      placeholder="Jun 8-12, 2026" />
                  </div>
                </div>
              )}
              {/* City 3 accommodation — only shown when 3 cities */}
              {city.split(",").length >= 3 && (<>
                <div className="col-span-2 border-t border-blue-100 pt-2">
                  <p className="text-[11px] font-semibold text-blue-700 mb-2">🏠 Alojamiento {cityFullName(city.split(",")[2]?.trim())}</p>
                </div>
                <div className="col-span-2">
                  <label className="text-[11px] text-neutral-500">Nombre del alojamiento 3</label>
                  <input value={accommodationName3}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAccommodationName3(val);
                      const match = (propertyList || []).find(p => p.Name === val);
                      if (match) {
                        const addr  = match.Address || match.address || match.Addr || match.addr || match.Location || "";
                        const url   = match.MapsUrl || match.mapsUrl || match.maps_url || match.GoogleMaps || match.Maps || match.maps || "";
                        const nbhd  = match.barrio || match.Barrio || match.neighborhood || match.Neighborhood || "";
                        if (addr)  setAccommodationAddr3(addr);
                        if (url)   setAccommodationUrl3(url);
                        if (nbhd)  setBarrio3(nbhd);
                        const photo = match.photoUrl || match.PhotoUrl || match.photo || match.Photo || match.coverPhoto || match.CoverPhoto || match["Photo URL"] || match.photo_url || match.image || match.Image || match.imageUrl || match.ImageUrl || match["Cover Photo"] || match["Image URL"] || "";
                        if (photo) setAccommodationPhoto3(photo);
                      }
                    }}
                    list="prop-list-3"
                    className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                    placeholder="Casa México" />
                  <datalist id="prop-list-3">
                    {(propertyList || []).filter(p => {
                      const c3 = city.split(",")[2]?.trim()?.toUpperCase();
                      if (!c3) return true;
                      const pCity = String(p.City || p.city || "").trim().toUpperCase();
                      const code3 = { CARTAGENA:"CTG", MEDELLÍN:"MDE", MEDELLIN:"MDE", "CIUDAD DE MÉXICO":"CDMX", TULUM:"TUL", BOGOTÁ:"BOG" }[c3] || c3;
                      const pCode = { CARTAGENA:"CTG", MEDELLÍN:"MDE", MEDELLIN:"MDE", "CIUDAD DE MÉXICO":"CDMX", TULUM:"TUL", BOGOTÁ:"BOG" }[pCity] || pCity;
                      return pCode === code3 || pCity.includes(c3) || c3.includes(pCity);
                    }).map(p => <option key={p.id} value={p.Name}>{p.Name} — {p.City}</option>)}
                  </datalist>
                </div>
                <div className="col-span-2">
                  <label className="text-[11px] text-neutral-500">Barrio / Zona 3</label>
                  <input value={barrio3} onChange={(e) => setBarrio3(e.target.value)}
                    className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                    placeholder="Roma Norte, Condesa..." />
                </div>
                <div className="col-span-2">
                  <label className="text-[11px] text-neutral-500">Dirección alojamiento 3</label>
                  <input value={accommodationAddr3} onChange={(e) => setAccommodationAddr3(e.target.value)}
                    className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                    placeholder="Colonia Roma Norte, CDMX" />
                </div>
                <div className="col-span-2">
                  <label className="text-[11px] text-neutral-500">Google Maps alojamiento 3</label>
                  <input value={accommodationUrl3} onChange={(e) => setAccommodationUrl3(e.target.value)}
                    className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                    placeholder="https://maps.app.goo.gl/..." />
                </div>
                <div className="col-span-2">
                  <label className="text-[11px] text-neutral-500">Foto alojamiento 3 (URL)</label>
                  <input value={accommodationPhoto3} onChange={(e) => setAccommodationPhoto3(e.target.value)}
                    className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                    placeholder="https://..." />
                  {accommodationPhoto3 && <img src={driveImgUrl(accommodationPhoto3)} alt="preview" className="mt-1 w-full rounded-lg object-cover" style={{maxHeight:80}} onError={e=>e.target.style.display='none'} />}
                </div>
              </>)}
              <div>
                <label className="text-[11px] text-neutral-500">Ciudad / Destino</label>
                <div className="mt-1 flex flex-wrap gap-1">
                  {[{code:"CTG",label:"Cartagena"},{code:"MDE",label:"Medellín"},{code:"CDMX",label:"Mexico City"},{code:"TUL",label:"Tulum"},{code:"CAB",label:"Los Cabos"}].map(({code,label}) => {
                    const cities = city ? city.split(",").map(s=>s.trim().toUpperCase()) : [];
                    const active = cities.includes(code) || cities.includes(label.toUpperCase()) || city.toUpperCase()===code || city.toUpperCase()===label.toUpperCase();
                    return (
                      <button key={code} type="button"
                        onClick={() => {
                          const current = city ? city.split(",").map(s => s.trim()).filter(Boolean) : [];
                          const isActive = current.some(c => c.toUpperCase() === code || c.toUpperCase() === label.toUpperCase());
                          if (isActive) {
                            setCity(current.filter(c => c.toUpperCase() !== code && c.toUpperCase() !== label.toUpperCase()).join(", "));
                          } else {
                            setCity([...current, code].join(", "));
                          }
                        }}
                        className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${active?"bg-neutral-900 text-white border-neutral-900":"bg-white text-neutral-600 border-neutral-300 hover:border-neutral-500"}`}>
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="text-[11px] text-neutral-500">Personas en el grupo</label>
                <input value={groupSize} onChange={(e) => setGroupSize(e.target.value)}
                  className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                  placeholder="15 pax (11 adults, 4 kids ages 13, 10, 6, 3)" />
              </div>
              <div className="col-span-2">
                <label className="text-[11px] text-neutral-500">Nombre del alojamiento {city.includes(",") ? `— ${cityFullName(city.split(",")[0]?.trim())}` : ""}</label>
                <input value={accommodationName}
                  onChange={(e) => {
                    const val = e.target.value;
                    setAccommodationName(val);
                    const match = (propertyList || []).find(p => p.Name === val);
                    if (match) {
                      const addr  = match.address || match.Address || match.addr || match.Addr || "";
                      const url   = match.location || match.Location || match.MapsUrl || match.mapsUrl || match.maps_url || match.GoogleMaps || "";
                      const nbhd  = match.barrio || match.Barrio || match.neighborhood || match.Neighborhood || match.Barrio || "";
                      if (addr)  setAccommodationAddr(addr);
                      if (url)   setAccommodationUrl(url);
                      if (nbhd)  setBarrio(nbhd);
                      const photo = match.photoUrl || match.PhotoUrl || match.photo || match.Photo || match.coverPhoto || match.CoverPhoto || match["Photo URL"] || match.photo_url || match.image || match.Image || match.imageUrl || match.ImageUrl || match["Cover Photo"] || match["Image URL"] || "";
                      if (photo) setAccommodationPhoto(photo);
                    }
                  }}
                  list="prop-list-1"
                  className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                  placeholder="Edificio Los Eucaliptos" />
                <datalist id="prop-list-1">
                  {(propertyList || []).filter(p => {
                    if (!city) return true;
                    const c1 = city.split(",")[0]?.trim()?.toUpperCase();
                    const pCity = String(p.City || p.city || "").trim().toUpperCase();
                    const code1 = { CARTAGENA:"CTG", MEDELLÍN:"MDE", MEDELLIN:"MDE", "CIUDAD DE MÉXICO":"CDMX", TULUM:"TUL", BOGOTÁ:"BOG" }[c1] || c1;
                    const pCode = { CARTAGENA:"CTG", MEDELLÍN:"MDE", MEDELLIN:"MDE", "CIUDAD DE MÉXICO":"CDMX", TULUM:"TUL", BOGOTÁ:"BOG" }[pCity] || pCity;
                    return !c1 || pCode === code1 || pCity.includes(c1) || c1.includes(pCity);
                  }).map(p => <option key={p.id} value={p.Name}>{p.Name} — {p.City}</option>)}
                </datalist>
              </div>
              <div className="col-span-2">
                <label className="text-[11px] text-neutral-500">Barrio / Zona {city.includes(",") ? `— ${cityFullName(city.split(",")[0]?.trim())}` : ""}</label>
                <input value={barrio} onChange={(e) => setBarrio(e.target.value)}
                  className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                  placeholder="Getsemaní, Centro Histórico..." />
              </div>
              <div className="col-span-2">
                <label className="text-[11px] text-neutral-500">Dirección del alojamiento {city.includes(",") ? `— ${cityFullName(city.split(",")[0]?.trim())}` : ""}</label>
                <input value={accommodationAddr} onChange={(e) => setAccommodationAddr(e.target.value)}
                  className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                  placeholder="Calle 10 # 29-34, Medellín, Antioquia" />
              </div>
              <div className="col-span-2">
                <label className="text-[11px] text-neutral-500">Google Maps del alojamiento {city.includes(",") ? `— ${cityFullName(city.split(",")[0]?.trim())}` : ""}</label>
                <input value={accommodationUrl} onChange={(e) => setAccommodationUrl(e.target.value)}
                  className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                  placeholder="https://maps.app.goo.gl/..." />
              </div>
              {/* ── Cover photo picker ── */}
              <div className="col-span-2">
                <label className="text-[11px] font-semibold text-neutral-700 mb-2 block">🖼️ Foto de portada del itinerario</label>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6, marginBottom: 8 }}>
                  {PRESET_COVER_PHOTOS.map(id => {
                    const selected = coverPhotoId === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setCoverPhotoId(selected ? "" : id)}
                        style={{
                          padding: 0, border: selected ? "3px solid #1d4ed8" : "2px solid #e5e7eb",
                          borderRadius: 8, overflow: "hidden", cursor: "pointer", position: "relative",
                          boxShadow: selected ? "0 0 0 2px #1d4ed8" : "0 1px 3px rgba(0,0,0,.1)",
                        }}
                      >
                        <img
                          src={`https://lh3.googleusercontent.com/d/${id}`}
                          alt=""
                          style={{ width: "100%", aspectRatio: "1", objectFit: "cover", display: "block" }}
                          onError={e => { e.target.src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='80'%3E%3Crect fill='%23e5e7eb' width='80' height='80'/%3E%3C/svg%3E"; }}
                        />
                        {selected && (
                          <div style={{ position: "absolute", inset: 0, background: "rgba(29,78,216,.15)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                            <div style={{ background: "#1d4ed8", borderRadius: "50%", width: 22, height: 22, display: "flex", alignItems: "center", justifyContent: "center" }}>
                              <span style={{ color: "#fff", fontSize: 12 }}>✓</span>
                            </div>
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
                {coverPhotoId && (
                  <button type="button" onClick={() => setCoverPhotoId("")}
                    className="text-[10px] text-red-500 underline">
                    Quitar foto de portada
                  </button>
                )}
              </div>

              <div className="col-span-2">
                <label className="text-[11px] text-neutral-500">Foto del alojamiento (URL) {city.includes(",") ? `— ${cityFullName(city.split(",")[0]?.trim())}` : ""}</label>
                <input value={accommodationPhoto} onChange={(e) => setAccommodationPhoto(e.target.value)}
                  className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                  placeholder="https://..." />
                <p className="text-[10px] text-amber-600 mt-1">
                  ⚠️ Drive: abre la <strong>foto</strong> (no la carpeta) → clic derecho → "Obtener enlace" → pega ese link aquí.
                </p>
                {accommodationPhoto && <img src={driveImgUrl(accommodationPhoto)} alt="preview" className="mt-1 w-full rounded-lg object-cover" style={{maxHeight:80}} onError={e=>{ e.target.style.display='none'; }} />}
                {accommodationPhoto && accommodationPhoto.includes("/folders/") && (
                  <p className="text-[10px] text-red-600 mt-1">❌ Este es un link de carpeta — no funciona. Abre la carpeta, entra a la foto específica y comparte ese link.</p>
                )}
              </div>
              {/* Extra accommodation within city 1 — optional second property (e.g. hotel + house) */}
              <div className="col-span-2">
                {!showExtraAccom ? (
                  <button type="button"
                    onClick={() => setShowExtraAccom(true)}
                    className="text-[11px] text-violet-600 border border-dashed border-violet-300 rounded-lg px-3 py-1.5 hover:bg-violet-50 transition-colors flex items-center gap-1.5">
                    <span style={{fontSize:14,lineHeight:1}}>+</span>
                    Agregar otro alojamiento en la misma ciudad
                  </button>
                ) : (
                  <div className="border border-violet-200 rounded-xl p-4 bg-violet-50/40">
                    <div className="flex items-center justify-between mb-3">
                      <p className="text-[11px] font-semibold text-violet-700">🏠 Alojamiento adicional (misma ciudad)</p>
                      <button type="button" onClick={() => { setShowExtraAccom(false); setAccommodationNameB(""); setAccommodationAddrB(""); setAccommodationUrlB(""); setBarrioB(""); setArrivalDateB(""); setDepartureDateB(""); }}
                        className="text-[10px] text-red-400 hover:text-red-600">Quitar</button>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="col-span-2">
                        <label className="text-[11px] text-neutral-500">Nombre del alojamiento extra</label>
                        <input value={accommodationNameB} onChange={e => setAccommodationNameB(e.target.value)}
                          className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                          placeholder="Hotel Santa Clara" />
                      </div>
                      <div className="col-span-2">
                        <label className="text-[11px] text-neutral-500">Barrio / Zona</label>
                        <input value={barrioB} onChange={e => setBarrioB(e.target.value)}
                          className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                          placeholder="Centro Histórico..." />
                      </div>
                      <div className="col-span-2">
                        <label className="text-[11px] text-neutral-500">Dirección</label>
                        <input value={accommodationAddrB} onChange={e => setAccommodationAddrB(e.target.value)}
                          className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                          placeholder="Calle 29-01, Cartagena" />
                      </div>
                      <div className="col-span-2">
                        <label className="text-[11px] text-neutral-500">Google Maps</label>
                        <input value={accommodationUrlB} onChange={e => setAccommodationUrlB(e.target.value)}
                          className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                          placeholder="https://maps.app.goo.gl/..." />
                      </div>
                      <div>
                        <label className="text-[11px] text-neutral-500">Check-in</label>
                        <input type="date" value={arrivalDateB} onChange={e => setArrivalDateB(e.target.value)}
                          className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white" />
                      </div>
                      <div>
                        <label className="text-[11px] text-neutral-500">Check-out</label>
                        <input type="date" value={departureDateB} onChange={e => setDepartureDateB(e.target.value)}
                          className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white" />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* City 2 accommodation — only shown when 2 cities */}
              {city.includes(",") && (<>
                <div className="col-span-2 border-t border-blue-100 pt-2">
                  <p className="text-[11px] font-semibold text-blue-700 mb-2">🏠 Alojamiento {cityFullName(city.split(",")[1]?.trim())}</p>
                </div>
                <div className="col-span-2">
                  <label className="text-[11px] text-neutral-500">Nombre del alojamiento 2</label>
                  <input value={accommodationName2}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAccommodationName2(val);
                      const match = (propertyList || []).find(p => p.Name === val);
                      if (match) {
                        const addr  = match.Address || match.address || match.Addr || match.addr || match.Location || "";
                        const url   = match.MapsUrl || match.mapsUrl || match.maps_url || match.GoogleMaps || match.Maps || match.maps || "";
                        const nbhd  = match.barrio || match.Barrio || match.neighborhood || match.Neighborhood || "";
                        if (addr)  setAccommodationAddr2(addr);
                        if (url)   setAccommodationUrl2(url);
                        if (nbhd)  setBarrio2(nbhd);
                        const photo = match.photoUrl || match.PhotoUrl || match.photo || match.Photo || match.coverPhoto || match.CoverPhoto || match["Photo URL"] || match.photo_url || match.image || match.Image || match.imageUrl || match.ImageUrl || match["Cover Photo"] || match["Image URL"] || "";
                        if (photo) setAccommodationPhoto2(photo);
                      }
                    }}
                    list="prop-list-2"
                    className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                    placeholder="Casa Medellín" />
                  <datalist id="prop-list-2">
                    {(propertyList || []).filter(p => {
                      const c2 = city.split(",")[1]?.trim()?.toUpperCase();
                      if (!c2) return true;
                      const pCity = String(p.City || p.city || "").trim().toUpperCase();
                      const code2 = { CARTAGENA:"CTG", MEDELLÍN:"MDE", MEDELLIN:"MDE", "CIUDAD DE MÉXICO":"CDMX", TULUM:"TUL", BOGOTÁ:"BOG" }[c2] || c2;
                      const pCode = { CARTAGENA:"CTG", MEDELLÍN:"MDE", MEDELLIN:"MDE", "CIUDAD DE MÉXICO":"CDMX", TULUM:"TUL", BOGOTÁ:"BOG" }[pCity] || pCity;
                      return pCode === code2 || pCity.includes(c2) || c2.includes(pCity);
                    }).map(p => <option key={p.id} value={p.Name}>{p.Name} — {p.City}</option>)}
                  </datalist>
                </div>
                <div className="col-span-2">
                  <label className="text-[11px] text-neutral-500">Barrio / Zona 2</label>
                  <input value={barrio2} onChange={(e) => setBarrio2(e.target.value)}
                    className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                    placeholder="El Poblado, Laureles..." />
                </div>
                <div className="col-span-2">
                  <label className="text-[11px] text-neutral-500">Dirección alojamiento 2</label>
                  <input value={accommodationAddr2} onChange={(e) => setAccommodationAddr2(e.target.value)}
                    className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                    placeholder="El Poblado, Medellín" />
                </div>
                <div className="col-span-2">
                  <label className="text-[11px] text-neutral-500">Google Maps alojamiento 2</label>
                  <input value={accommodationUrl2} onChange={(e) => setAccommodationUrl2(e.target.value)}
                    className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                    placeholder="https://maps.app.goo.gl/..." />
                </div>
                <div className="col-span-2">
                  <label className="text-[11px] text-neutral-500">Foto alojamiento 2 (URL)</label>
                  <input value={accommodationPhoto2} onChange={(e) => setAccommodationPhoto2(e.target.value)}
                    className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                    placeholder="https://..." />
                  {accommodationPhoto2 && <img src={driveImgUrl(accommodationPhoto2)} alt="preview" className="mt-1 w-full rounded-lg object-cover" style={{maxHeight:80}} onError={e=>e.target.style.display='none'} />}
                </div>
              </>)}
              <div>
                <label className="text-[11px] text-neutral-500">Check-in</label>
                <input value={checkIn} onChange={(e) => setCheckIn(e.target.value)}
                  className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                  placeholder="3:00 PM" />
              </div>
              <div>
                <label className="text-[11px] text-neutral-500">Check-out</label>
                <input value={checkOut} onChange={(e) => setCheckOut(e.target.value)}
                  className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                  placeholder="11:00 AM" />
              </div>
              <div className="col-span-2">
                <label className="text-[11px] text-neutral-500">Welcome Guide URL (link que aparece en el itinerario)</label>
                <input value={welcomePdfUrl} onChange={(e) => setWelcomePdfUrl(e.target.value)}
                  className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-white"
                  placeholder="https://drive.google.com/file/d/.../view" />
              </div>

              <div className="col-span-2">
                <label className="text-[11px] text-neutral-500 mb-2 block">Secciones del itinerario — ocultar para clientes de hotel</label>
                <div className="flex flex-wrap gap-3">
                  {[
                    [hidePreCheckin, setHidePreCheckin, "📋 Pre Check-in Form"],
                    [hideDrinks,     setHideDrinks,     "🍹 Bebidas"],
                    [hideGroceries,  setHideGroceries,  "🛒 Mercado"],
                    [hideBreakfast,  setHideBreakfast,  "🍳 Desayuno"],
                    [hideOtros,      setHideOtros,      "📌 Otros"],
                  ].map(([val, setter, label]) => (
                    <label key={label} className="flex items-center gap-2 cursor-pointer select-none text-sm">
                      <input type="checkbox" checked={!!val} onChange={e => setter(e.target.checked)}
                        className="w-4 h-4 rounded accent-red-500" />
                      <span className={val ? "line-through text-neutral-400" : "text-neutral-700"}>{label}</span>
                    </label>
                  ))}
                </div>
                {(hidePreCheckin || hideDrinks || hideGroceries || hideBreakfast || hideOtros) && (
                  <p className="mt-1 text-[11px] text-amber-600">⚠️ Las secciones tachadas no aparecerán en el itinerario del cliente.</p>
                )}
              </div>

              <div className="col-span-2">
                <label className="text-[11px] text-neutral-500 mb-1 block">📌 Otras recomendaciones (aparece en el itinerario si tiene contenido)</label>
                <div className="flex gap-1 mb-1">
                  {[
                    { label: "• Viñeta", insert: "- " },
                    { label: "☐ Check", insert: "[ ] " },
                    { label: "☑ Hecho", insert: "[x] " },
                  ].map(({ label, insert }) => (
                    <button key={insert} type="button"
                      onClick={() => {
                        const ta = document.getElementById("otros-textarea");
                        if (!ta) { setOtrosContent(prev => prev + (prev && !prev.endsWith("\n") ? "\n" : "") + insert); return; }
                        const start = ta.selectionStart, end = ta.selectionEnd;
                        const before = otrosContent.slice(0, start), after = otrosContent.slice(end);
                        const lineStart = before.lastIndexOf("\n") + 1;
                        const newVal = before.slice(0, lineStart) + insert + before.slice(lineStart) + after;
                        setOtrosContent(newVal);
                        setTimeout(() => { ta.focus(); ta.setSelectionRange(lineStart + insert.length + (before.length - lineStart), lineStart + insert.length + (before.length - lineStart)); }, 0);
                      }}
                      className="px-2 py-0.5 text-[10px] rounded border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-600">
                      {label}
                    </button>
                  ))}
                </div>
                <textarea
                  id="otros-textarea"
                  value={otrosContent}
                  onChange={e => setOtrosContent(e.target.value)}
                  rows={3}
                  className="w-full border rounded-lg px-3 py-2 text-sm bg-white font-mono"
                  placeholder={"- E-bike\n- Bike tour (rail)\n[ ] Confirmar reserva cena\n[ ] Pedir transfer"}
                />
                <p className="text-[9px] text-neutral-400 mt-0.5">Formato: <code>- texto</code> → viñeta &nbsp;|&nbsp; <code>[ ] texto</code> → checkbox &nbsp;|&nbsp; <code>[x] texto</code> → marcado</p>
              </div>

              <div className="col-span-2">
                <label className="text-[11px] text-neutral-500 mb-1 block">Documentos para el cliente (aparecen en el itinerario)</label>
                {documents.map((doc, i) => (
                  <div key={i} className="mt-2 flex gap-2 items-center">
                    <input value={doc.title} onChange={e => { const nd=[...documents]; nd[i]={...nd[i],title:e.target.value}; setDocuments(nd); }}
                      placeholder="Título (ej: Guía Welcome Package)" className="flex-1 border rounded-lg px-3 py-2 text-sm bg-white" />
                    <input value={doc.url} onChange={e => { const nd=[...documents]; nd[i]={...nd[i],url:e.target.value}; setDocuments(nd); }}
                      placeholder="https://drive.google.com/…" className="flex-1 border rounded-lg px-3 py-2 text-sm bg-white" />
                    <button type="button" onClick={() => setDocuments(documents.filter((_,j)=>j!==i))}
                      className="text-red-400 hover:text-red-600 text-lg leading-none flex-shrink-0">✕</button>
                  </div>
                ))}
                <button type="button" onClick={() => setDocuments([...documents, { title: "", url: "", addedAt: new Date().toISOString() }])}
                  className="mt-2 text-xs text-violet-600 hover:text-violet-800 border border-violet-200 rounded px-2 py-1">
                  + Agregar documento
                </button>
              </div>

            </div>
          </DrawerSection>

          <DrawerSection title={t("section_itinerary", lang)} accent="indigo" defaultOpen={true}>
            <div className="-mt-1 mb-1" />
            <ItineraryCanvas
              key={canvasKey}
              kickoff={kickoff}
              clientTypeOverride={clientType}
              exportTriggerRef={canvasExportRef}
              onCartChange={(newCart, newDayMeta) => {
                canvasCartRef.current    = newCart;
                canvasDayMetaRef.current = newDayMeta;
              }}
              onLangChange={async (newLang) => {
                setLang(newLang);
                await onSilentUpdate(kickoff.id, { lang: newLang });
              }}
              onSave={async (newCart, newDayMeta) => {
                await onSilentUpdate(kickoff.id, {
                  cart:    JSON.stringify(newCart),
                  dayMeta: JSON.stringify(newDayMeta),
                  status: "concierge_editing",
                });
                // Small delay so GAS sheet write propagates before iframe re-fetches
                await new Promise(r => setTimeout(r, 1500));
                if (iframeRef.current) {
                  const base = `${window.location.origin}/?mode=itinerary&kickoffId=${kickoff.id}&lang=${kickoff?.lang || "en"}&edit=1&embed=1`;
                  iframeRef.current.src = `${base}&_t=${Date.now()}`;
                }
              }}
            />
          </DrawerSection>

          <DrawerSection title={t("section_flights", lang)} accent="neutral">
            {/* Import from check-in responses */}
            {(() => {
              let ciResps = [];
              try { ciResps = JSON.parse(kickoff.checkInResponses || "[]"); } catch {}
              const hasFlightData = ciResps.some(r => r.arrivalFlight || r.arrivalDate || r.departureFlight || r.departureDate);
              if (!hasFlightData) return null;
              const normFlight = f => (f||"").toUpperCase().replace(/\s/g,"");
              const nameInList = (list, name) => list.some(e =>
                (e.name||"").toLowerCase().split(/\s*[+,&]\s*/).some(n => n.trim().toLowerCase() === name.toLowerCase())
              );
              const importFromCheckin = () => {
                const newArr = [];
                const newDep = [];
                ciResps.forEach(r => {
                  const name = [r.firstName, r.lastName].filter(Boolean).join(" ");
                  if (r.arrivalFlight || r.arrivalDate) {
                    newArr.push({ _id:_arrUid(), flightNumber: normFlight(r.arrivalFlight), date: r.arrivalDate||"", time: r.arrivalTime||"", name, city: "" });
                  }
                  if (r.departureFlight || r.departureDate) {
                    newDep.push({ _id:_arrUid(), flightNumber: normFlight(r.departureFlight), date: r.departureDate||"", time: r.departureTime||"", name, city: "" });
                  }
                });
                if (newArr.length) setArrivals(prev => {
                  const merged = [...prev];
                  newArr.forEach(na => { if (na.name && !nameInList(merged, na.name)) merged.push(na); });
                  return merged.sort((a,b) => (a.date||"").localeCompare(b.date||""));
                });
                if (newDep.length) setDepartures(prev => {
                  const merged = [...prev];
                  newDep.forEach(nd => { if (nd.name && !nameInList(merged, nd.name)) merged.push(nd); });
                  return merged.sort((a,b) => (a.date||"").localeCompare(b.date||""));
                });
              };
              return (
                <div className="flex items-center justify-between bg-teal-50 border border-teal-200 rounded-lg px-3 py-2 mb-1">
                  <p className="text-[10px] text-teal-700 font-medium">
                    📋 {ciResps.filter(r => r.arrivalFlight || r.departureFlight).length} personas con vuelos en el form de check-in
                  </p>
                  <button type="button" onClick={importFromCheckin}
                    className="text-[11px] px-2.5 py-1 rounded-lg bg-teal-700 text-white hover:bg-teal-600 whitespace-nowrap">
                    ⬇ Importar
                  </button>
                </div>
              );
            })()}

            {/* Llegadas */}
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-semibold text-neutral-500 uppercase tracking-wider">🛬 Llegadas</p>
              <button type="button" onClick={addArrival}
                className="text-[11px] px-2.5 py-1 rounded-lg bg-neutral-900 text-white hover:bg-neutral-700">
                + Agregar llegada
              </button>
            </div>
            {arrivals.length === 0 && (
              <p className="text-[11px] text-neutral-400">Sin llegadas. Úsalo cuando el grupo llega en vuelos distintos.</p>
            )}
            {arrivals.map((a, i) => (
              <div key={a._id||i} className="bg-white border border-neutral-200 rounded-xl px-3 py-2">
                <div className="grid grid-cols-12 gap-1.5 items-center">
                  <div className="col-span-3">
                    <p className="text-[9px] text-neutral-400 mb-0.5">
                      N° vuelo <span className="text-blue-400">✈</span>
                      <FlightRouteHint flightNumber={a.flightNumber} date={a.date} />
                    </p>
                    <input value={a.flightNumber||""} onChange={e => {
                        const raw = e.target.value.replace(/[^A-Z0-9 ]/gi,"").toUpperCase();
                        patchArrival(i,{flightNumber: raw});
                      }}
                      onBlur={e => {
                        const raw = e.target.value.replace(/\s/g,"");
                        const m = raw.match(/^([A-Z]{2,3})(\d{1,4}[A-Z]?)$/);
                        if (m) patchArrival(i,{flightNumber: m[1]+m[2]});
                      }}
                      placeholder="AA2173"
                      className="w-full text-xs border-b border-dashed border-neutral-200 focus:outline-none py-0.5 bg-transparent placeholder-neutral-300 font-mono font-bold" />
                  </div>
                  <div className="col-span-3">
                    <p className="text-[9px] text-neutral-400 mb-0.5">Fecha</p>
                    <input type="date" value={a.date} onChange={e => patchArrival(i,{date:e.target.value})}
                      className="w-full text-xs border-b border-dashed border-neutral-200 focus:outline-none py-0.5 bg-transparent" />
                  </div>
                  <div className="col-span-2">
                    <p className="text-[9px] text-neutral-400 mb-0.5">ARR</p>
                    <input type="time" value={a.time} onChange={e => patchArrival(i,{time:e.target.value})}
                      className="w-full text-xs border-b border-dashed border-neutral-200 focus:outline-none py-0.5 bg-transparent" />
                  </div>
                  <div className="col-span-3">
                    <p className="text-[9px] text-neutral-400 mb-0.5">Quién</p>
                    <input value={a.name} onChange={e => patchArrival(i,{name:e.target.value})}
                      placeholder="Juan + María"
                      className="w-full text-xs border-b border-dashed border-neutral-200 focus:outline-none py-0.5 bg-transparent placeholder-neutral-300" />
                  </div>
                  <div className="col-span-1 flex justify-end items-end pb-0.5">
                    <button type="button" onClick={() => removeArrival(i)}
                      className="text-neutral-300 hover:text-red-500 text-xs">✕</button>
                  </div>
                </div>
                {(() => { const cl = city.split(",").map(c=>c.trim().toUpperCase()).filter(Boolean); return cl.length > 0 ? (
                  <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                    <p className="text-[9px] text-neutral-400">Ciudad:</p>
                    {cl.map(code => (
                      <button key={code} type="button"
                        onClick={() => patchArrival(i, {city: a.city === code ? "" : code})}
                        className={`text-[10px] px-2 py-0.5 rounded-full border transition-colors ${a.city === code ? "bg-neutral-900 text-white border-neutral-900" : "border-neutral-300 text-neutral-500 hover:border-neutral-500"}`}>
                        {CITY_NAMES[code] || code}
                      </button>
                    ))}
                  </div>
                ) : null; })()}
              </div>
            ))}

            {/* Salidas */}
            <div className="flex items-center justify-between mt-3 pt-3 border-t border-neutral-100">
              <p className="text-[10px] font-semibold text-neutral-500 uppercase tracking-wider">🛫 Salidas</p>
              <button type="button" onClick={addDeparture}
                className="text-[11px] px-2.5 py-1 rounded-lg bg-neutral-900 text-white hover:bg-neutral-700">
                + Agregar salida
              </button>
            </div>
            {departures.length === 0 && (
              <p className="text-[11px] text-neutral-400">Sin salidas registradas.</p>
            )}
            {departures.map((d, i) => (
              <div key={d._id||i} className="bg-white border border-neutral-200 rounded-xl px-3 py-2">
                <div className="grid grid-cols-12 gap-1.5 items-center">
                  <div className="col-span-3">
                    <p className="text-[9px] text-neutral-400 mb-0.5">
                      N° vuelo <span className="text-blue-400">✈</span>
                      <FlightRouteHint flightNumber={d.flightNumber} date={d.date} />
                    </p>
                    <input value={d.flightNumber||""} onChange={e => {
                        const raw = e.target.value.replace(/[^A-Z0-9 ]/gi,"").toUpperCase();
                        patchDeparture(i,{flightNumber: raw});
                      }}
                      onBlur={e => {
                        const raw = e.target.value.replace(/\s/g,"");
                        const m = raw.match(/^([A-Z]{2,3})(\d{1,4}[A-Z]?)$/);
                        if (m) patchDeparture(i,{flightNumber: m[1]+m[2]});
                      }}
                      placeholder="AA1144"
                      className="w-full text-xs border-b border-dashed border-neutral-200 focus:outline-none py-0.5 bg-transparent placeholder-neutral-300 font-mono font-bold" />
                  </div>
                  <div className="col-span-3">
                    <p className="text-[9px] text-neutral-400 mb-0.5">Fecha</p>
                    <input type="date" value={d.date} onChange={e => patchDeparture(i,{date:e.target.value})}
                      className="w-full text-xs border-b border-dashed border-neutral-200 focus:outline-none py-0.5 bg-transparent" />
                  </div>
                  <div className="col-span-2">
                    <p className="text-[9px] text-neutral-400 mb-0.5">DEP</p>
                    <input type="time" value={d.time} onChange={e => patchDeparture(i,{time:e.target.value})}
                      className="w-full text-xs border-b border-dashed border-neutral-200 focus:outline-none py-0.5 bg-transparent" />
                  </div>
                  <div className="col-span-3">
                    <p className="text-[9px] text-neutral-400 mb-0.5">Quién</p>
                    <input value={d.name} onChange={e => patchDeparture(i,{name:e.target.value})}
                      placeholder="Juan + María"
                      className="w-full text-xs border-b border-dashed border-neutral-200 focus:outline-none py-0.5 bg-transparent placeholder-neutral-300" />
                  </div>
                  <div className="col-span-1 flex justify-end items-end pb-0.5">
                    <button type="button" onClick={() => removeDeparture(i)}
                      className="text-neutral-300 hover:text-red-500 text-xs">✕</button>
                  </div>
                </div>
                {(() => { const cl = city.split(",").map(c=>c.trim().toUpperCase()).filter(Boolean); return cl.length > 0 ? (
                  <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                    <p className="text-[9px] text-neutral-400">Ciudad:</p>
                    {cl.map(code => (
                      <button key={code} type="button"
                        onClick={() => patchDeparture(i, {city: d.city === code ? "" : code})}
                        className={`text-[10px] px-2 py-0.5 rounded-full border transition-colors ${d.city === code ? "bg-neutral-900 text-white border-neutral-900" : "border-neutral-300 text-neutral-500 hover:border-neutral-500"}`}>
                        {CITY_NAMES[code] || code}
                      </button>
                    ))}
                  </div>
                ) : null; })()}
              </div>
            ))}
          </DrawerSection>

          {/* ── OPERACIÓN — BOTE & MUELLE ─────────────────────────────── */}
          <DrawerSection title={t("section_operations", lang)} accent="neutral">
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="text-[11px] text-neutral-500 block mb-1">Nombre del bote <span className="text-neutral-400">(del portafolio)</span></label>
                <input value={boatName} onChange={e => {
                  const val = e.target.value;
                  setBoatName(val);
                  const match = boatList.find(p => p.Name === val);
                  if (match) {
                    const dockVal = match["Dock Location"] || match.dockLocation || match.Location || match.location || "";
                    if (dockVal) setDock(dockVal);
                  }
                }} placeholder="Nombre del bote…" list="edit-drawer-boat-datalist"
                  className="w-full border border-neutral-200 rounded-lg px-3 py-2 text-sm bg-white outline-none" />
                <datalist id="edit-drawer-boat-datalist">
                  {boatList.map(p => <option key={p.id || p.Name} value={p.Name}>{p.Name}{p["Dock Location"] ? ` — ${p["Dock Location"]}` : ""}</option>)}
                </datalist>
              </div>
              <div>
                <label className="text-[11px] text-neutral-500 block mb-1">Muelle / Dock</label>
                <input value={dock} onChange={e => setDock(e.target.value)} placeholder="Club Náutico, La Bodeguita…"
                  className="w-full border border-neutral-200 rounded-lg px-3 py-2 text-sm bg-white outline-none" />
              </div>
              <div>
                <label className="text-[11px] text-neutral-500 block mb-1">Fecha del bote</label>
                <input type="date" value={boatDay} onChange={e => setBoatDay(e.target.value)}
                  min={kickoff?.arrivalDate || ""} max={kickoff?.departureDate || ""}
                  className="w-full border border-neutral-200 rounded-lg px-3 py-2 text-sm bg-white outline-none" />
              </div>
              <div>
                <label className="text-[11px] text-neutral-500 block mb-1">Hora de salida</label>
                <input value={boatDepartureTime} onChange={e => setBoatDepartureTime(e.target.value)} placeholder="10:00 AM"
                  className="w-full border border-neutral-200 rounded-lg px-3 py-2 text-sm bg-white outline-none" />
              </div>
              <div>
                <label className="text-[11px] text-neutral-500 block mb-1">Modalidad</label>
                <div className="flex gap-1 flex-wrap mt-0.5">
                  {["Privado","Day Pass"].map(v => (
                    <button key={v} type="button" onClick={() => setBoatDayType(boatDayType === v ? "" : v)}
                      className={`text-xs px-2.5 py-1 rounded-full border transition-colors ${boatDayType === v ? "bg-sky-600 text-white border-sky-600" : "bg-white text-neutral-600 border-neutral-300 hover:border-sky-400"}`}>
                      {v}
                    </button>
                  ))}
                </div>
              </div>
              <div className="col-span-2">
                <label className="text-[11px] text-neutral-500 block mb-1">Precio junior concierge</label>
                <div className="flex gap-0">
                  <button type="button" onClick={() => setJuniorCurrency(c => c === "COP" ? "USD" : c === "USD" ? "MXN" : "COP")}
                    className="px-2.5 py-2 rounded-l-lg border border-r-0 border-neutral-300 text-[11px] font-mono text-neutral-600 bg-neutral-50 hover:bg-neutral-100 shrink-0">
                    {juniorCurrency}
                  </button>
                  <input value={juniorPrice} onChange={e => setJuniorPrice(e.target.value)} placeholder="0" inputMode="numeric"
                    className="flex-1 border border-neutral-200 rounded-r-lg px-3 py-2 text-sm bg-white outline-none" />
                </div>
              </div>
            </div>
          </DrawerSection>

          {/* ITINERARIO — canvas con edición inline por día */}
          <DrawerSection title={t("section_kpis", lang)} accent="neutral">
            <p className="text-[10px] font-semibold text-emerald-700 uppercase tracking-wider mb-2">Reseñas externas · KPI 3</p>
            <div className="space-y-3 mb-4">
              {[
                { label: "Google Review", val: googleReviewStars, set: setGoogleReviewStars },
                { label: "TripAdvisor Review", val: tripAdvisorReviewStars, set: setTripAdvisorReviewStars },
              ].map(({ label, val, set }) => (
                <div key={label}>
                  <span className="text-[11px] text-neutral-500 block mb-1">{label}</span>
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => set(0)}
                      className={`text-[10px] px-2 py-0.5 rounded border transition ${val === 0 ? "bg-neutral-900 text-white border-neutral-900" : "border-neutral-300 text-neutral-400 hover:border-neutral-500"}`}>
                      Sin reseña
                    </button>
                    {[1,2,3,4,5].map(n => (
                      <button key={n} type="button" onClick={() => set(val === n ? 0 : n)}
                        className={`w-7 h-7 rounded-full text-sm font-semibold transition border ${val >= n ? "bg-amber-400 border-amber-400 text-white" : "bg-white border-neutral-200 text-neutral-300 hover:border-amber-300"}`}>
                        ★
                      </button>
                    ))}
                    {val > 0 && <span className="ml-1 text-[11px] text-amber-700 font-medium">{val}/5</span>}
                  </div>
                </div>
              ))}
            </div>
            <p className="text-[10px] font-semibold text-emerald-700 uppercase tracking-wider mb-2">Facturación · KPI 5</p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] text-neutral-500 block mb-1">Pre-Bill enviado a Lyna</label>
                <input type="date" value={preBillSentAt} onChange={e => setPreBillSentAt(e.target.value)}
                  className="w-full border border-neutral-200 rounded-lg px-3 py-2 text-sm bg-white outline-none" />
              </div>
              <div>
                <label className="text-[11px] text-neutral-500 block mb-1">Lyna envió factura</label>
                <input type="date" value={lynaInvoiceSentAt} onChange={e => setLynaInvoiceSentAt(e.target.value)}
                  className="w-full border border-neutral-200 rounded-lg px-3 py-2 text-sm bg-white outline-none" />
              </div>
              <div>
                <label className="text-[11px] text-neutral-500 block mb-1">QB Estimate #</label>
                <input type="text" value={qbEstimateNum} onChange={e => setQbEstimateNum(e.target.value)}
                  placeholder="ej. 1042"
                  className="w-full border border-neutral-200 rounded-lg px-3 py-2 text-sm bg-white outline-none" />
              </div>
              <div>
                <label className="text-[11px] text-neutral-500 block mb-1">QB Invoice #</label>
                <input type="text" value={qbInvoiceNum} onChange={e => setQbInvoiceNum(e.target.value)}
                  placeholder="ej. INV-0387"
                  className="w-full border border-neutral-200 rounded-lg px-3 py-2 text-sm bg-white outline-none" />
              </div>
              <div className="col-span-2">
                <label className="text-[11px] text-neutral-500 block mb-1">QB Customer ID</label>
                <input type="text" value={qbCustomerId} onChange={e => setQbCustomerId(e.target.value)}
                  placeholder="ej. 215"
                  className="w-full border border-neutral-200 rounded-lg px-3 py-2 text-sm bg-white outline-none" />
              </div>
            </div>
          </DrawerSection>

          <DrawerSection title={t("section_notes", lang)} accent="neutral">
            <textarea
              value={internalNotes}
              onChange={(e) => setInternalNotes(e.target.value)}
              className="w-full border rounded-lg px-3 py-2 text-sm min-h-[90px]"
              placeholder="Notas extra para el equipo…"
            />
          </DrawerSection>

          <DrawerSection title={t("section_bot", lang)} accent="neutral">
            <BotAssistantSection kickoff={kickoff} />
          </DrawerSection>



          {/* ── Calificaciones por ciudad — removed per #14: reviews covered in KPI 3 ── */}
          {false && <DrawerSection title="⭐ Calificaciones por ciudad" accent="amber">
            <div className="flex items-center justify-between">
              <span />
              <button
                type="button"
                onClick={addCityRating}
                className="text-[11px] px-2.5 py-1 rounded-full bg-amber-800 text-white hover:bg-amber-900 transition"
              >
                + Agregar ciudad
              </button>
            </div>

            {cityRatings.length === 0 && (
              <p className="text-[11px] text-amber-700 italic">
                Agrega una calificación después de cada leg del viaje.
              </p>
            )}

            {cityRatings.map((cr, i) => (
              <div key={i} className="bg-white border border-amber-200 rounded-xl p-3 space-y-2">
                <div className="flex items-center gap-2">
                  {/* City dropdown */}
                  <select
                    value={cr.city}
                    onChange={e => patchCityRating(i, { city: e.target.value })}
                    className="flex-1 border border-neutral-200 rounded-lg px-2 py-1.5 text-sm bg-white outline-none"
                  >
                    <option value="">— Ciudad —</option>
                    {["Cartagena","Medellín","CDMX","Tulum","Los Cabos"].map(d => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                  {/* Remove */}
                  <button
                    type="button"
                    onClick={() => removeCityRating(i)}
                    className="text-neutral-400 hover:text-red-500 text-lg leading-none px-1"
                    title="Eliminar"
                  >×</button>
                </div>

                {/* Star rating 1-5 */}
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-neutral-500 mr-1">Rating:</span>
                  {[1,2,3,4,5].map(n => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => patchCityRating(i, { rating: cr.rating === n ? 0 : n })}
                      className={`w-8 h-8 rounded-full text-sm font-semibold transition border ${
                        cr.rating >= n
                          ? "bg-amber-400 border-amber-400 text-white"
                          : "bg-white border-neutral-200 text-neutral-400 hover:border-amber-300"
                      }`}
                    >
                      ★
                    </button>
                  ))}
                  {cr.rating > 0 && (
                    <span className="ml-1 text-[11px] text-amber-700 font-medium">{cr.rating}/5</span>
                  )}
                </div>

                {/* Notes */}
                <textarea
                  value={cr.notes}
                  onChange={e => patchCityRating(i, { notes: e.target.value })}
                  rows={2}
                  placeholder="Notas internas sobre este leg del viaje..."
                  className="w-full border border-neutral-200 rounded-lg px-3 py-2 text-xs bg-neutral-50 outline-none resize-none"
                />
              </div>
            ))}
          </DrawerSection>}

          {/* ── City Guide links + Recomendaciones por ciudad ──────────── */}
          {(() => {
            const selectedCodes = (city || kickoff?.city || "").split(",").map(c => normCityCode(c)).filter(Boolean);
            const MDE_MAPS = [
              { cat: "ATM", url: "https://maps.app.goo.gl/e1zPvaZC59aCKqnG8" },
              { cat: "Desayunos, Brunch y Panaderías", url: "https://maps.app.goo.gl/FqbNbEmvraEn3E5b8" },
              { cat: "Restaurantes tranquilos", url: "https://maps.app.goo.gl/DSZC742DyFKXZawx7" },
              { cat: "Bares de cócteles", url: "https://maps.app.goo.gl/UTt4xCv6yfBoksj58" },
              { cat: "Clubs locales", url: "https://maps.app.goo.gl/WhpQrEt5qpvji4mN9" },
              { cat: "Clubs nocturnos", url: "https://maps.app.goo.gl/FTpmnaKcKb7GtJxT6" },
              { cat: "Bachelor Only Clubs", url: "https://maps.app.goo.gl/XKynyUERJpUVdKWz6" },
              { cat: "Rooftops", url: "https://maps.app.goo.gl/ENkrm9fNNVUnWNWL8" },
              { cat: "Restaurantes elegantes", url: "https://maps.app.goo.gl/6nUNVL9iyUvVHJ4z9" },
              { cat: "Vegetarianos", url: "https://maps.app.goo.gl/BE1g6j9Wve3uJBdb8" },
              { cat: "Bares LGBT", url: "https://maps.app.goo.gl/197Zx5gHHDNMuNmd7" },
              { cat: "Centros comerciales", url: "https://maps.app.goo.gl/py9zWU1eQoFXgBCy6" },
              { cat: "Farmacias 24/7", url: "https://maps.app.goo.gl/Q45XVrX5YUs5GrX7A" },
              { cat: "Emergencias", url: "https://maps.app.goo.gl/p3ra3bxP3NjXK5kr7" },
            ];
            const CTG_RECS = [
              { cat: "☕ Café & Brunch",      items: ["Cafe San Alberto", "Libertario", "Epoca Cafe Bar", "La Manchuria", "Ely", "Al Alma"] },
              { cat: "🍽️ Almuerzo",          items: ["Pezetarian", "Kona", "Buena Vida Marisquería"] },
              { cat: "🌅 Rooftops & Bars",   items: ["Townhouse Cartagena", "Apogeo", "Buena Vida Rooftop", "Mirador"] },
              { cat: "🛍️ Compras",           items: ["La Serrezuela Mall", "Soloio", "Agua de León", "St Dom"] },
              { cat: "📍 Lugares",           items: ["Plaza Santo Domingo", "Plaza de Bolívar", "Museo del Oro Zenú", "San Pedro Claver"] },
            ];
            const CDMX_MAPS = [
              { cat: "Cafés y Brunch", url: "https://maps.app.goo.gl/QE7KjgsbQs465gGD6" },
              { cat: "Clubs y Vida Nocturna", url: "https://maps.app.goo.gl/3vEz61eXSasskU5U8" },
              { cat: "Taquerías", url: "https://maps.app.goo.gl/z7a3PiwWMKCugSy56" },
              { cat: "Restaurantes", url: "https://maps.app.goo.gl/c2zcnoTwm5PuVY2MA" },
              { cat: "Bares", url: "https://maps.app.goo.gl/PcWvp1N5LqdZSrfa9" },
              { cat: "Qué hacer", url: "https://maps.app.goo.gl/seaarwDu1TgMRFvD8" },
            ];
            const sections = selectedCodes.flatMap(code => {
              const isCtg  = code === "CTG";
              const isMde  = code === "MDE";
              const isCdmx = code === "CDMX";
              if (!isCtg && !isMde && !isCdmx) return [];
              if (isMde) return [{ key: "MDE", label: "Medellín", type: "links", data: MDE_MAPS }];
              if (isCtg) return [{ key: "CTG", label: "Cartagena", type: "recs", data: CTG_RECS }];
              if (isCdmx) return [{ key: "CDMX", label: "Ciudad de México", type: "links", data: CDMX_MAPS }];
              return [];
            });
            if (!sections.length) return null;
            return sections.map(sec => (
              <DrawerSection key={sec.key} title={`📍 ${sec.label} — Guías y Recomendaciones`} accent="neutral">
                {sec.type === "links" ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {sec.data.map(({ cat, url }) => (
                      <a key={cat} href={url} target="_blank" rel="noopener noreferrer"
                        className="flex items-center gap-2 bg-blue-50 border border-blue-200 rounded-xl px-3 py-2 text-xs text-blue-700 hover:bg-blue-100 hover:text-blue-900 transition group">
                        <span className="text-base">🗺️</span>
                        <span className="flex-1 font-medium">{cat}</span>
                        <span className="text-blue-400 group-hover:text-blue-600 text-[10px]">↗</span>
                      </a>
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {sec.data.map(({ cat, items }) => (
                      <div key={cat} className="bg-neutral-50 border border-neutral-200 rounded-xl p-3">
                        <div className="text-[11px] font-semibold text-neutral-700 mb-1.5">{cat}</div>
                        <ul className="space-y-0.5">
                          {items.map(name => (
                            <li key={name} className="text-[12px] text-neutral-600 flex items-center gap-1">
                              <span className="text-neutral-300">·</span> {name}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
              </DrawerSection>
            ));
          })()}
        </div>


        <div className="px-5 py-4 border-t bg-neutral-50 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-neutral-300 text-sm text-neutral-700 hover:bg-neutral-100"
          >
            {t("cancel", lang)}
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className={`px-4 py-2 rounded-lg text-sm text-white transition-colors ${savedOk ? "bg-green-600 hover:bg-green-700" : "bg-neutral-900 hover:bg-neutral-950"} disabled:opacity-60`}
          >
            {saving ? t("saving", lang) : savedOk ? t("saved", lang) : t("save", lang)}
          </button>
          {/* Itinerary: shareable link (PDF button removed — use the visual panel) */}
          {kickoff?.cart?.length > 0 && (() => {
            const clientUrl = `${CLIENT_BASE_URL}/?mode=itinerary&kickoffId=${kickoff.id}&lang=${lang || kickoff.lang || "en"}`;
            const first = (kickoff.guestName || "").split(" ")[0] || "";
            const msgEs = `Hola${first ? ` ${first}` : ""}! 🌟\n\nAquí tienes el link de tu itinerario digital — puedes verlo desde tu teléfono y siempre estará actualizado:\n\n${clientUrl}\n\n¡Nos vemos pronto! ✨\n— Two Travel`;
            const msgEn = `Hi${first ? ` ${first}` : ""}! 🌟\n\nHere's your digital itinerary link — you can view it from your phone and it's always up to date:\n\n${clientUrl}\n\nSee you soon! ✨\n— Two Travel`;
            const svgWa = <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/><path d="M12 0C5.373 0 0 5.373 0 12c0 2.123.554 4.116 1.523 5.845L0 24l6.335-1.493A11.954 11.954 0 0012 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 21.818a9.818 9.818 0 01-5.002-1.368l-.36-.214-3.726.878.936-3.617-.235-.374A9.818 9.818 0 1112 21.818z"/></svg>;
            return (
              <div className="flex items-center gap-1.5">
                <CopyLinkButton url={clientUrl} />
                <a href={`https://wa.me/?text=${encodeURIComponent(msgEs)}`} target="_blank" rel="noreferrer" title="Enviar itinerario por WA (ES)"
                  className="px-3 py-2 rounded-lg border border-green-300 text-sm text-green-700 bg-green-50 hover:bg-green-100 flex items-center gap-1.5">
                  {svgWa} ES
                </a>
                <a href={`https://wa.me/?text=${encodeURIComponent(msgEn)}`} target="_blank" rel="noreferrer" title="Send itinerary via WA (EN)"
                  className="px-3 py-2 rounded-lg border border-green-300 text-sm text-green-700 bg-green-50 hover:bg-green-100 flex items-center gap-1.5">
                  {svgWa} EN
                </a>
              </div>
            );
          })()}
          {/* WhatsApp — enviar PDF al cliente */}
          {(() => {
            const isEs   = (lang || kickoff.lang || "en") === "es";
            const first  = (kickoff.guestName || "").split(" ")[0] || "";
            const pdfUrl = kickoff.welcomePdfUrl || "";
            if (!pdfUrl) return null;
            const msgEs = `Hola${first ? ` ${first}` : ""}! 🌟\n\nAquí tienes tu itinerario personalizado — incluye todos tus links, actividades y detalles del viaje:\n\n${pdfUrl}\n\n¡Nos vemos pronto! ✨\n— Two Travel`;
            const msgEn = `Hi${first ? ` ${first}` : ""}! 🌟\n\nHere's your personalized itinerary — it includes all your links, activities and trip details:\n\n${pdfUrl}\n\nSee you soon! ✨\n— Two Travel`;
            const waEs = `https://wa.me/?text=${encodeURIComponent(msgEs)}`;
            const waEn = `https://wa.me/?text=${encodeURIComponent(msgEn)}`;
            const svgWa = <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/><path d="M12 0C5.373 0 0 5.373 0 12c0 2.123.554 4.116 1.523 5.845L0 24l6.335-1.493A11.954 11.954 0 0012 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 21.818a9.818 9.818 0 01-5.002-1.368l-.36-.214-3.726.878.936-3.617-.235-.374A9.818 9.818 0 1112 21.818z"/></svg>;
            return (
              <div className="flex gap-1.5">
                <a href={waEs} target="_blank" rel="noreferrer"
                  className="px-3 py-2 rounded-lg border border-green-300 text-sm text-green-700 bg-green-50 hover:bg-green-100 flex items-center gap-1.5">
                  {svgWa} ES
                </a>
                <a href={waEn} target="_blank" rel="noreferrer"
                  className="px-3 py-2 rounded-lg border border-green-300 text-sm text-green-700 bg-green-50 hover:bg-green-100 flex items-center gap-1.5">
                  {svgWa} EN
                </a>
              </div>
            );
          })()}
          {/* Pre-set WhatsApp messages */}
          <PresetMessages kickoff={kickoff} lang={lang} />
          <button
            type="button"
            onClick={() => canvasExportRef.current?.()}
            className="px-3 py-2 rounded-lg border border-blue-300 text-sm text-blue-700 bg-blue-50 hover:bg-blue-100"
            title="Enviar actividades del itinerario al Tablero de Reservas"
          >
            📤 Exportar reservas
          </button>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={createQbEstimate}
              disabled={qbEstimating}
              className="px-3 py-2 rounded-lg border border-emerald-300 text-sm text-emerald-700 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50"
              title="Crear estimado en QuickBooks con los ítems del itinerario que tienen código QB"
            >
              {qbEstimating ? "⏳ QB…" : "🧾 Estimar en QB"}
            </button>
            {qbEstimateUrl && (
              <a href={qbEstimateUrl} target="_blank" rel="noreferrer"
                className="text-[11px] text-emerald-700 underline px-1">
                Ver en QB →
              </a>
            )}
          </div>
        </div>
      </div>

    </div>

    {/* Billing selection modal */}
    {showBillingModal && billingModalItems && (() => {
      const parsePrice = (item) => {
        const v = String(item.overridePrice ?? "").trim();
        if (v === "") return item.priceUsd;
        const n = parseFloat(v.replace(/[^0-9.]/g, ""));
        return isNaN(n) ? item.priceUsd : n;
      };
      const selectedItems = billingModalItems.filter(it => it.selected);
      const currentTotal  = selectedItems.reduce((s, it) => s + parsePrice(it), 0);
      const preTotal = Array.isArray(preInvoiceSnapshot)
        ? preInvoiceSnapshot.reduce((s, it) => s + Number(it.priceUsd || 0), 0) : 0;
      const delta = billingModalType === "factura_final" ? currentTotal - preTotal : 0;

      const days   = [];
      const dayMap = new Map();
      billingModalItems.forEach(item => {
        if (!dayMap.has(item.dayLabel)) { dayMap.set(item.dayLabel, []); days.push(item.dayLabel); }
        dayMap.get(item.dayLabel).push(item);
      });

      const fmtModalAmt = (n) => billingCurrency === "COP"
        ? `$${Math.round(n * liveFxRate).toLocaleString("es-CO")} COP`
        : billingCurrency === "MXN"
        ? `$${Number(n).toLocaleString("es-MX", { maximumFractionDigits: 0 })} MXN`
        : `$${Number(n).toLocaleString("en-US", { maximumFractionDigits: 0 })} USD`;

      const buildLiveKickoff = (items) => ({
        ...kickoff,
        cart: items.map(it => ({ ...it._orig, priceUsd: parsePrice(it) })),
        dayMeta: canvasDayMetaRef.current ?? kickoff.dayMeta,
        email: guestEmailState || kickoff.email || kickoff.guestEmail || "",
        city: cityFullName(city) || city || kickoff.city || "",
        tripDates, tripDates2, groupSize, arrivalDate, departureDate,
        arrivalDate2, departureDate2,
        accommodationName, accommodationAddr, accommodationUrl,
        accommodationName2, accommodationAddr2, accommodationUrl2,
        tripName: tripName || kickoff.tripName || "",
        checkIn, checkOut, conciergeTitle,
        billingType: billingModalType,
        preInvoiceSnapshot: preInvoiceSnapshot ? JSON.stringify(preInvoiceSnapshot) : null,
      });

      const runPdf = async (mode) => {
        setBillingSending(true);
        try {
          const liveKo = buildLiveKickoff(selectedItems);
          const url = await sendItineraryPdfToSlack(liveKo, kickoff.lang || "en", billingCurrency, mode, liveFxRate);
          if (mode === "preview") {
            if (!url) throw new Error("No se generó URL del PDF");
            setPdfPreviewUrl(url);
            setShowBillingModal(false);
          } else if (mode === "slack") {
            if (url) setBillingPdfUrl(url);
            if (billingModalType === "prefactura") {
              const snap = selectedItems.map(it => ({
                key: it.key, name: it.name, dayLabel: it.dayLabel,
                priceUsd: parsePrice(it), pax: it.pax,
              }));
              setPreInvoiceSnapshot(snap);
              try { await updateKickoffInSheet(kickoff.id, { preInvoiceSnapshot: JSON.stringify(snap) }); } catch {}
            }
            alert("✅ PDF enviado a Slack");
            setShowBillingModal(false);
          } else {
            setShowBillingModal(false);
          }
        } catch(e) {
          alert("❌ " + e.message);
        } finally {
          setBillingSending(false);
        }
      };

      return (
        <div key="billing-modal"
          className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm"
          onClick={e => { if (e.target === e.currentTarget) setShowBillingModal(false); }}>
          <div className="bg-white rounded-t-2xl sm:rounded-2xl w-full sm:max-w-lg max-h-[90vh] flex flex-col shadow-2xl">
            <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-neutral-100">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-widest text-indigo-400 mb-0.5">Factura</div>
                <div className="font-semibold text-neutral-900 text-base">{kickoff.guestName || "Cliente"}</div>
              </div>
              <button type="button" onClick={() => setShowBillingModal(false)}
                className="text-neutral-400 hover:text-neutral-700 text-lg px-2 leading-none">✕</button>
            </div>
            <div className="flex gap-2 px-5 py-3 border-b border-neutral-100">
              {[["prefactura","📋 Pre-factura"],["factura_final","💰 Factura Final"]].map(([t, lbl]) => (
                <button key={t} type="button" onClick={() => setBillingModalType(t)}
                  className={`flex-1 py-2 rounded-xl text-sm font-medium transition-colors ${billingModalType === t ? "bg-indigo-600 text-white" : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200"}`}>
                  {lbl}
                </button>
              ))}
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-3 space-y-4 min-h-0">
              {days.map(dayLabel => (
                <div key={dayLabel}>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-neutral-400 mb-2">{dayLabel}</div>
                  <div className="space-y-1.5">
                    {dayMap.get(dayLabel).map(item => (
                      <div key={item.key}
                        className={`flex items-center gap-3 p-2.5 rounded-xl border transition-colors ${item.selected ? "border-indigo-200 bg-indigo-50" : "border-neutral-200 bg-neutral-50"}`}>
                        <input type="checkbox" checked={item.selected}
                          onChange={e => setBillingModalItems(prev => prev.map(it => it.key === item.key ? { ...it, selected: e.target.checked } : it))}
                          className="w-4 h-4 rounded accent-indigo-600 shrink-0" />
                        <span className={`flex-1 text-sm leading-tight ${item.selected ? "text-neutral-900" : "text-neutral-400"}`}>
                          {item.name}
                          {item.pax > 1 && <span className="text-xs text-neutral-400 ml-1">×{item.pax}</span>}
                        </span>
                        <input
                          type="number"
                          value={item.overridePrice !== "" ? item.overridePrice : item.priceUsd}
                          onChange={e => setBillingModalItems(prev => prev.map(it => it.key === item.key ? { ...it, overridePrice: e.target.value } : it))}
                          onFocus={e => { if (item.overridePrice === "") setBillingModalItems(prev => prev.map(it => it.key === item.key ? { ...it, overridePrice: String(it.priceUsd) } : it)); e.target.select(); }}
                          disabled={!item.selected}
                          className="w-24 text-right text-sm border border-neutral-300 rounded-lg px-2 py-1 bg-white disabled:bg-transparent disabled:border-transparent disabled:text-neutral-400 focus:border-indigo-400 focus:outline-none"
                        />
                        <span className="text-[10px] text-neutral-400 w-7 shrink-0">USD</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="px-5 py-3 border-t border-neutral-100 space-y-1.5 text-sm">
              {billingModalType === "factura_final" && Array.isArray(preInvoiceSnapshot) && (
                <>
                  <div className="flex justify-between text-neutral-500">
                    <span>Pre-factura</span><span>{fmtModalAmt(preTotal)}</span>
                  </div>
                  <div className={`flex justify-between font-medium ${delta >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                    <span>Ajuste</span><span>{delta >= 0 ? "+" : ""}{fmtModalAmt(delta)}</span>
                  </div>
                </>
              )}
              {billingModalType === "factura_final" && !preInvoiceSnapshot && (
                <div className="text-xs text-amber-600 bg-amber-50 rounded-lg px-3 py-2">
                  Sin pre-factura guardada. Se enviará como factura completa.
                </div>
              )}
              <div className="flex justify-between font-semibold text-neutral-900">
                <span>Total</span><span>{fmtModalAmt(currentTotal)}</span>
              </div>
            </div>
            <div className="flex gap-2 px-5 pb-5 pt-2">
              <button type="button" disabled={billingSending || selectedItems.length === 0}
                onClick={() => runPdf("preview")}
                className="flex-1 py-2.5 rounded-xl border border-indigo-300 text-sm text-indigo-700 bg-white hover:bg-indigo-50 disabled:opacity-40 font-medium">
                {billingSending ? "…" : "👁 Preview"}
              </button>
              <button type="button" disabled={billingSending || selectedItems.length === 0}
                onClick={() => runPdf("slack")}
                className="flex-[2] py-2.5 px-5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-40">
                {billingSending ? "Enviando…" : "💰 Enviar a Slack"}
              </button>
              <button type="button" disabled={billingSending || selectedItems.length === 0}
                onClick={() => runPdf("download")}
                className="py-2.5 px-3 rounded-xl border border-neutral-300 text-sm text-neutral-700 bg-white hover:bg-neutral-50 disabled:opacity-40"
                title="Descargar PDF">
                ⬇
              </button>
            </div>
          </div>
        </div>
      );
    })()}
    </div>{/* end overlay */}
    </>
  );
}
function ConciergePickerModal({ concierges, onClose, onSelect }) {
  return (
    <Modal
      title="Asignar concierge"
      onClose={onClose}
      maxWidth="max-w-md"
      footer={
        <button type="button" onClick={() => onSelect(null)}
          className="px-4 py-2 rounded-lg border border-neutral-300 text-sm text-neutral-700 hover:bg-neutral-100">
          Sin asignar
        </button>
      }
    >
      <div className="space-y-2">
        {concierges.length === 0 ? (
          <p className="text-sm text-neutral-500 text-center py-4">
            No hay concierges en la pestaña "Concierges" del Sheet.
          </p>
        ) : (
          <div className="divide-y border rounded-xl overflow-hidden bg-white">
            {concierges.map((c) => (
              <button
                key={c.id || c.email || c.name}
                type="button"
                onClick={() => onSelect(c)}
                className="w-full text-left px-4 py-3 hover:bg-neutral-50 flex items-center justify-between gap-3"
              >
                <div>
                  <p className="text-sm font-semibold text-neutral-900">{c.name}</p>
                  {c.email && <p className="text-xs text-neutral-500">{c.email}</p>}
                </div>
                <span className="text-xs text-neutral-400">Seleccionar →</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}

function KickoffPickerModal({ kickoffs, title, onClose, onSelect }) {
  const [q, setQ] = useState("");

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    return (kickoffs || []).filter((k) => {
      if (!query) return true;
      return [k.guestName, k.tripName, k.id, k.guestContact]
        .filter(Boolean).join(" ").toLowerCase().includes(query);
    });
  }, [kickoffs, q]);

  return (
    <Modal title={title || "Seleccionar cliente"} onClose={onClose} maxWidth="max-w-2xl"
      footer={
        <button type="button" onClick={onClose}
          className="px-4 py-2 rounded-lg border border-neutral-300 text-sm text-neutral-700 hover:bg-neutral-100">
          Cancelar
        </button>
      }
    >
      <div className="space-y-3">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="w-full border rounded-lg px-3 py-2 text-sm"
          placeholder="Buscar por nombre, viaje o ID..."
          autoFocus
        />
        {filtered.length === 0 ? (
          <p className="text-xs text-neutral-500 text-center py-4">No hay clientes que coincidan.</p>
        ) : (
          <div className="border rounded-2xl overflow-hidden bg-white">
            <div className="max-h-[50vh] overflow-auto divide-y">
              {filtered.map((k) => (
                <button key={k.id} type="button" onClick={() => onSelect(k)}
                  className="w-full text-left px-4 py-3 hover:bg-neutral-50 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-neutral-900 truncate">
                      {k.guestName || "Sin nombre"}
                    </div>
                    <div className="text-[11px] text-neutral-500 truncate">
                      {k.tripName || "Sin viaje"} · {k.id}
                      {k.assignedConcierge ? ` · 👤 ${k.assignedConcierge}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <ClientTypeBadge value={k.clientType} />
                    <StatusBadge status={k.status} />
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

/* =========================================
   NewClientLinksModal — UN solo link
   El link de cuestionario ya lleva al cliente por:
   Welcome → Cuestionario → Catálogo (todo en uno)
   ========================================= */
function NewClientLinksModal({ kickoff, lang = "en", onClose }) {
  const [copiedMsg,  setCopiedMsg]  = React.useState(false);
  const [copiedLink, setCopiedLink] = React.useState(false);

  if (!kickoff) return null;

  const ct   = kickoff.clientType || 1;
  const isEs = lang === "es";
  const name = (kickoff.guestName || "").split(" ")[0] || t("traveler", lang);

  // ONE link — questionnaire flow = Welcome → Quiz → Catalog
  // If kickoff has a welcomePdfUrl we embed it so the welcome screen shows a button
  const link = buildOnboardLink(kickoff, ct, lang);

  const msgEs = `Hola ${name} 👋 Bienvenido/a a Two Travel. Aquí tienes tu acceso personalizado — en este link vas a encontrar la bienvenida a tu viaje, un cuestionario rápido y luego el catálogo con todas las experiencias disponibles para ti:\n\n${link}`;
  const msgEn = `Hi ${name} 👋 Welcome to Two Travel! Here's your personalized access — this link takes you through your trip welcome, a quick questionnaire, and then the full catalog of experiences available for you:\n\n${link}`;
  const msg   = isEs ? msgEs : msgEn;

  const handleCopyMsg = async () => {
    try { await navigator.clipboard.writeText(msg); } catch { prompt("Copia este mensaje:", msg); }
    setCopiedMsg(true); setTimeout(() => setCopiedMsg(false), 2000);
  };
  const handleCopyLink = async () => {
    try { await navigator.clipboard.writeText(link); } catch { prompt("Copia el link:", link); }
    setCopiedLink(true); setTimeout(() => setCopiedLink(false), 2000);
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white max-w-md w-full rounded-2xl shadow-xl overflow-hidden">

        {/* Header */}
        <div className="px-5 py-4 bg-neutral-900 flex items-center justify-between">
          <div>
            <p className="text-[11px] text-neutral-400">✓ {t("msg_client_created", lang)}</p>
            <p className="text-sm font-semibold text-white">{kickoff.guestName}</p>
          </div>
          <button type="button" onClick={onClose} className="text-neutral-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Flow explanation */}
        <div className="px-5 pt-4 pb-3 flex items-center gap-2 text-[11px] text-neutral-500">
          <span className="font-medium text-neutral-700">👋 Bienvenida</span>
          <span>→</span>
          <span className="font-medium text-neutral-700">📋 Cuestionario</span>
          <span>→</span>
          <span className="font-medium text-neutral-700">🛒 Catálogo</span>
        </div>

        {/* Message card */}
        <div className="px-5 pb-4">
          <div className="border border-emerald-200 bg-emerald-50 rounded-2xl p-4">
            <p className="text-[10px] font-semibold text-emerald-700 uppercase tracking-wide mb-2">
              {t("msg_ready_to_send", lang)}
            </p>
            <div className="bg-white rounded-xl px-3 py-3 text-[11px] text-neutral-700 whitespace-pre-wrap leading-relaxed mb-3" style={{wordBreak:"break-all"}}>
              {msg}
            </div>
            <div className="flex gap-2">
              <a href={`https://wa.me/${(kickoff.guestContact||"").replace(/\D/g,"")}?text=${encodeURIComponent(msg)}`}
                target="_blank" rel="noreferrer"
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#25D366] text-white text-xs font-semibold hover:bg-[#1ebe5d] transition-colors">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/><path d="M12 0C5.373 0 0 5.373 0 12c0 2.117.553 4.103 1.522 5.83L.057 23.998l6.304-1.65A11.936 11.936 0 0012 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 21.818a9.792 9.792 0 01-5.006-1.374l-.36-.214-3.733.977.998-3.641-.234-.374A9.787 9.787 0 012.182 12C2.182 6.57 6.57 2.182 12 2.182S21.818 6.57 21.818 12 17.43 21.818 12 21.818z"/></svg>
                WhatsApp
              </a>
              <button type="button" onClick={handleCopyMsg}
                className="px-3 py-2 rounded-lg border border-neutral-300 bg-white text-xs hover:bg-neutral-50 transition-colors"
                title={t("copy_msg", lang)}>
                {copiedMsg ? "✓" : "📋"}
              </button>
              <button type="button" onClick={handleCopyLink}
                className="px-3 py-2 rounded-lg border border-neutral-300 bg-white text-xs hover:bg-neutral-50 transition-colors"
                title={t("copy_link", lang)}>
                {copiedLink ? "✓" : "🔗"}
              </button>
              <button type="button"
                onClick={() => window.open(link, "_blank", "noopener,noreferrer")}
                className="px-3 py-2 rounded-lg border border-neutral-300 bg-white text-xs hover:bg-neutral-50 transition-colors"
                title={t("open_link", lang)}>
                ↗
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 pb-5">
          <button type="button" onClick={onClose}
            className="w-full px-4 py-2.5 rounded-xl border border-neutral-200 text-sm text-neutral-600 hover:bg-neutral-50 transition-colors">
            ✓ {t("done", lang)}
          </button>
        </div>

      </div>
    </div>
  );
}

/* =========================================
   CreateClientModal — reemplaza el prompt() chain
   ========================================= */

function CreateClientModal({ open, onClose, onSubmit, kickoffs, panelMode }) {
  const [form, setForm] = React.useState({
    guestName: "",
    email: "",
    tripName: "",
    guestContact: "",
    city: "",
    clientType: 1,
  });
  const [selectedConcierges, setSelectedConcierges] = React.useState([]);
  const [submitting,         setSubmitting]         = React.useState(false);
  const [customCityInput,    setCustomCityInput]    = React.useState("");
  const submittingRef = React.useRef(false);

  // HubSpot name autocomplete (checkin mode only)
  const [hsDropResults, setHsDropResults] = React.useState([]);
  const [hsDropLoading, setHsDropLoading] = React.useState(false);
  const [hsDropOpen,    setHsDropOpen]    = React.useState(false);
  const hsTimer = React.useRef(null);

  const onNameChange = (e) => {
    const val = e.target.value;
    setForm(f => ({ ...f, guestName: val }));
    if (panelMode !== "clientes-checkin") return;
    setHsDropOpen(false);
    clearTimeout(hsTimer.current);
    if (!val.trim() || val.length < 2) { setHsDropResults([]); return; }
    hsTimer.current = setTimeout(async () => {
      setHsDropLoading(true);
      try {
        const r = await fetch("/api/hubspot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "search_contacts", data: { query: val.trim() } }),
        });
        const json = await r.json();
        setHsDropResults(json.results || []);
        setHsDropOpen((json.results || []).length > 0);
      } catch { setHsDropResults([]); }
      finally { setHsDropLoading(false); }
    }, 350);
  };

  const pickHsContact = (c) => {
    setForm(f => ({
      ...f,
      guestName:    c.name  || f.guestName,
      email:        c.email || f.email,
      guestContact: c.phone || f.guestContact,
    }));
    setHsDropOpen(false);
    setHsDropResults([]);
  };

  const toggleConcierge = (name) => {
    setSelectedConcierges(prev => {
      const next = prev.includes(name) ? prev.filter(n => n !== name) : [...prev, name];
      // Auto-fill city from first concierge if not set
      if (!prev.includes(name) && !form.city) {
        const match = CONCIERGE_LIST.find(c => c.name === name);
        if (match?.city) setForm(f => ({ ...f, city: f.city || match.city }));
      }
      return next;
    });
  };

  const handleField = (field) => (e) =>
    setForm((prev) => ({ ...prev, [field]: e.target.value }));

  const handleSubmit = async () => {
    if (submittingRef.current) return;
    if (!form.guestName.trim() || !form.email.trim() || !form.city) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const conciergeEmail = selectedConcierges
        .map(n => CONCIERGE_LIST.find(c => c.name === n)?.email || "")
        .filter(Boolean).join(",");
      await onSubmit({
        ...form,
        concierge: selectedConcierges.join(", "),
        conciergeEmail,
      });
      setForm({ guestName: "", email: "", tripName: "", guestContact: "", city: "", clientType: 1 });
      setSelectedConcierges([]);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white max-w-md w-full rounded-2xl shadow-xl flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-6 pt-6 pb-4 border-b flex-shrink-0">
          <h2 className="text-base font-semibold text-neutral-900">Nuevo cliente</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-neutral-400 hover:text-neutral-600"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto flex-1 px-5 py-4 space-y-3">

          {/* Nombre */}
          <div>
            <label className="block text-[11px] font-medium text-neutral-500 mb-1">
              Nombre <span className="text-red-400">*</span>
              {panelMode === "clientes-checkin" && <span style={{color:"var(--text-3)",fontWeight:400,marginLeft:4}}>· escribe para buscar en HubSpot</span>}
            </label>
            <input
              type="text"
              value={form.guestName}
              onChange={onNameChange}
              placeholder="María García"
              className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900/10"
              autoComplete="off"
            />
            {hsDropLoading && (
              <div style={{fontSize:11,color:"#aaa",padding:"4px 2px"}}>Buscando en HubSpot…</div>
            )}
            {hsDropOpen && hsDropResults.length > 0 && (
              <div style={{border:"1px solid #e5e5e5",borderRadius:8,marginTop:4,background:"#fff",boxShadow:"0 2px 8px rgba(0,0,0,.08)",overflow:"hidden"}}>
                {hsDropResults.slice(0,6).map(c => (
                  <button key={c.id} type="button"
                    onClick={() => pickHsContact(c)}
                    style={{width:"100%",textAlign:"left",padding:"7px 12px",background:"transparent",border:"none",borderBottom:"1px solid #f5f5f5",cursor:"pointer",display:"flex",flexDirection:"column",gap:1}}
                    onMouseEnter={e=>e.currentTarget.style.background="#f8f7f5"}
                    onMouseLeave={e=>e.currentTarget.style.background="transparent"}
                  >
                    <span style={{fontSize:12,fontWeight:600,color:"#111"}}>{c.name||"(sin nombre)"}</span>
                    <span style={{fontSize:10,color:"#888"}}>{[c.email,c.phone].filter(Boolean).join(" · ")}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Email */}
          <div>
            <label className="block text-[11px] font-medium text-neutral-500 mb-1">
              Email <span className="text-red-400">*</span>
            </label>
            <input
              type="email"
              value={form.email}
              onChange={handleField("email")}
              placeholder="maria@email.com"
              className={`w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900/10 ${!form.email.trim() ? "border-red-300 bg-red-50" : "border-neutral-300"}`}
            />
          </div>

          {/* Ciudad — pills compactos */}
          <div>
            <label className="block text-[11px] font-medium text-neutral-500 mb-1.5">
              Ciudad(es) <span className="text-red-400">*</span>
            </label>
            <div className="flex flex-wrap gap-1.5 items-center">
              {[
                { code: "CTG",  label: "Cartagena" },
                { code: "MDE",  label: "Medellín" },
                { code: "CDMX", label: "CDMX" },
                { code: "TUL",  label: "Tulum" },
              ].map(({ code, label }) => {
                const cities = form.city ? form.city.split(",").map(s=>s.trim()) : [];
                const active = cities.includes(code);
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => {
                      const next = active ? cities.filter(c => c !== code) : [...cities, code];
                      setForm(p => ({ ...p, city: next.join(",") }));
                    }}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${
                      active
                        ? "bg-neutral-900 text-white border-neutral-900"
                        : "bg-white text-neutral-600 border-neutral-300 hover:border-neutral-500"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
              {/* Custom cities already in form.city that are NOT preset codes */}
              {(form.city ? form.city.split(",").map(s=>s.trim()).filter(Boolean) : [])
                .filter(c => !["CTG","MDE","CDMX","TUL"].includes(c))
                .map(c => (
                  <button key={c} type="button"
                    onClick={() => {
                      const next = form.city.split(",").map(s=>s.trim()).filter(x => x !== c);
                      setForm(p => ({ ...p, city: next.join(",") }));
                    }}
                    className="px-3 py-1.5 rounded-full text-xs font-medium border bg-neutral-900 text-white border-neutral-900 flex items-center gap-1">
                    {c} <span className="opacity-60">✕</span>
                  </button>
                ))
              }
              {/* Otra ciudad — inline input */}
              <input
                value={customCityInput}
                onChange={e => setCustomCityInput(e.target.value.toUpperCase())}
                onKeyDown={e => {
                  if ((e.key === "Enter" || e.key === ",") && customCityInput.trim()) {
                    e.preventDefault();
                    const code = customCityInput.trim();
                    const existing = form.city ? form.city.split(",").map(s=>s.trim()).filter(Boolean) : [];
                    if (!existing.includes(code)) setForm(p => ({ ...p, city: [...existing, code].join(",") }));
                    setCustomCityInput("");
                  }
                }}
                onBlur={() => {
                  if (customCityInput.trim()) {
                    const code = customCityInput.trim();
                    const existing = form.city ? form.city.split(",").map(s=>s.trim()).filter(Boolean) : [];
                    if (!existing.includes(code)) setForm(p => ({ ...p, city: [...existing, code].join(",") }));
                    setCustomCityInput("");
                  }
                }}
                placeholder="Otra… (Enter)"
                className="px-3 py-1.5 rounded-full text-xs border border-dashed border-neutral-300 bg-white text-neutral-500 w-28 focus:outline-none focus:border-neutral-500 placeholder:text-neutral-300"
              />
            </div>
            {form.city && form.city.split(",").filter(Boolean).length >= 2 && (
              <p className="text-[10.5px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5 mt-1.5">
                Presiona primero la ciudad a la que llegan primero — eso determina cuál es <strong>Ciudad 1</strong> (Fechas de Estadía) y cuál es <strong>Ciudad 2</strong> en el kickoff.
              </p>
            )}
          </div>

          {/* Nombre del viaje + WhatsApp en fila */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-medium text-neutral-500 mb-1">Viaje</label>
              <input
                type="text"
                value={form.tripName}
                onChange={handleField("tripName")}
                placeholder="Cartagena Jun 2025"
                className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900/10"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-neutral-500 mb-1">WhatsApp</label>
              <input
                type="text"
                value={form.guestContact}
                onChange={handleField("guestContact")}
                placeholder="+57 300 1234567"
                className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-neutral-900/10"
              />
            </div>
          </div>

          {/* Tipo + Concierge en fila */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-medium text-neutral-500 mb-1.5">Tipo</label>
              <div className="flex gap-2">
                {[1, 2].map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setForm(p => ({ ...p, clientType: t }))}
                    className={`flex-1 py-1.5 rounded-lg text-xs font-medium border transition-all ${
                      form.clientType === t
                        ? "bg-neutral-900 text-white border-neutral-900"
                        : "bg-white text-neutral-600 border-neutral-300 hover:border-neutral-500"
                    }`}
                  >
                    Tipo {t}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-neutral-500 mb-1.5">
                Concierge
              </label>
              <div className="border border-neutral-200 rounded-lg bg-white max-h-28 overflow-y-auto divide-y divide-neutral-100">
                {CONCIERGE_LIST.filter(c=>!c.hidden).map(c => {
                  const checked = selectedConcierges.includes(c.name);
                  return (
                    <label key={c.name}
                      className={`flex items-center gap-1.5 px-2 py-1.5 cursor-pointer text-xs transition ${checked ? "bg-neutral-50 font-medium" : "hover:bg-neutral-50"}`}>
                      <input type="checkbox" checked={checked}
                        onChange={() => toggleConcierge(c.name)}
                        className="accent-neutral-900 w-3 h-3"/>
                      <span className="flex-1 truncate">{c.name}</span>
                      {c.city && <span className="text-[10px] text-neutral-400">{c.city}</span>}
                    </label>
                  );
                })}
              </div>
            </div>
          </div>

        </div>

        {/* Footer fijo siempre visible */}
        <div className="flex items-center justify-end gap-2 px-6 py-4 border-t bg-neutral-50 flex-shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-neutral-300 text-sm text-neutral-700 hover:bg-neutral-100"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={submitting || !form.guestName.trim() || !form.email.trim() || !form.city}
            className="px-4 py-2 rounded-lg bg-neutral-900 text-sm text-white hover:bg-neutral-950 disabled:opacity-50"
          >
            {submitting ? "Creando..." : "Crear y abrir link"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ClientTypePickerModal({ onClose, onSelect }) {
  const [value, setValue] = useState(1);

  return (
    <Modal
      title="Seleccionar tipo de cliente"
      onClose={onClose}
      maxWidth="max-w-md"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-neutral-300 text-sm text-neutral-700 hover:bg-neutral-100"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => onSelect(value)}
            className="px-4 py-2 rounded-lg bg-neutral-900 text-sm text-white hover:bg-neutral-950"
          >
            Continuar
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <label className="text-[11px] text-neutral-500">Tipo de cliente</label>
        <select
          value={value}
          onChange={(e) => setValue(Number(e.target.value))}
          className="w-full border rounded-lg px-3 py-2 text-sm bg-white"
        >
          <option value={1}>Tipo 1</option>
          <option value={2}>Tipo 2</option>
        </select>
      </div>
    </Modal>
  );
}

const _CITY_ALIASES = {
  CTG:  ["ctg","cartagena","cartagena de indias"],
  MDE:  ["mde","medellin","medellín"],
  CDMX: ["cdmx","mexico","ciudad de mexico","ciudad de méxico"],
  TUL:  ["tul","tulum"],
  BOG:  ["bog","bogota","bogotá"],
};
const toCityCodeModule = (raw) => {
  const first = String(raw || "").split(",")[0].trim().toLowerCase();
  if (!first) return "";
  for (const [code, aliases] of Object.entries(_CITY_ALIASES)) {
    if (aliases.includes(first) || first === code.toLowerCase()) return code;
  }
  return first.toUpperCase();
};

const WA_SVG = <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/><path d="M12 0C5.373 0 0 5.373 0 12c0 2.123.554 4.116 1.523 5.845L0 24l6.335-1.493A11.954 11.954 0 0012 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 21.818a9.818 9.818 0 01-5.002-1.368l-.36-.214-3.726.878.936-3.617-.235-.374A9.818 9.818 0 1112 21.818z"/></svg>;

function PresetMessages({ kickoff, lang }) {
  const [open, setOpen] = React.useState(false);
  const [copied, setCopied] = React.useState(null);
  const first = (kickoff.guestName || "").split(" ")[0] || "";
  const isEs = (lang || kickoff.lang || "en") === "es";
  const phone = (kickoff.guestContact || "").replace(/\D/g, "");
  const waBase = phone ? `https://wa.me/${phone}?text=` : `https://wa.me/?text=`;
  const base = "https://www.twotravelvip.com";
  const id = kickoff.id || "";
  const ct = kickoff.clientType || 1;
  const activeLang = lang || kickoff.lang || "en";
  // City name for templates that reference the destination
  const cityRaw = (kickoff.destination || kickoff.city || "").toLowerCase().trim();
  const cityDisplay = (() => {
    if (cityRaw.includes("ctg") || cityRaw.includes("cartagena")) return isEs ? "Cartagena" : "Cartagena";
    if (cityRaw.includes("mde") || cityRaw.includes("medell")) return isEs ? "Medellín" : "Medellin";
    if (cityRaw.includes("bog")) return isEs ? "Bogotá" : "Bogota";
    if (cityRaw.includes("cdmx") || cityRaw.includes("mexico") || cityRaw.includes("méx")) return isEs ? "Ciudad de México" : "Mexico City";
    if (cityRaw.includes("cabo") || cityRaw.includes("los cabos")) return "Los Cabos";
    return isEs ? "tu destino" : "your destination";
  })();
  const currency = (cityRaw.includes("cdmx") || cityRaw.includes("mexico") || cityRaw.includes("cabo")) ? "MXN" : "COP";
  const currencyLabel = currency === "MXN" ? "Mexican Pesos (MXN)" : "Colombian Pesos (COP)";
  const currencyLabelEs = currency === "MXN" ? "Pesos Mexicanos (MXN)" : "Pesos Colombianos (COP)";
  const currencyLink = `https://www.xe.com/currencyconverter/convert/?Amount=1&From=${currency}&To=USD`;
  const itineraryUrl = `${base}/?mode=itinerary&kickoffId=${id}&lang=${activeLang}`;
  // Build booking slug: assigned concierge → current user fallback → first non-hidden concierge
  const bookingSlug = (() => {
    const names = String(kickoff.assignedConcierge || "").split(",").map(s => s.trim()).filter(Boolean);
    const found = names.map(n => {
      const nl = n.toLowerCase();
      return CONCIERGE_LIST.find(c =>
        c.name.toLowerCase() === nl ||
        c.email.toLowerCase().startsWith(nl + "@") ||
        c.email.split("@")[0].toLowerCase() === nl
      );
    }).find(Boolean);
    if (found) return found.email.split("@")[0].toLowerCase();
    return "";
  })();
  const copy = (key, text) => {
    navigator.clipboard.writeText(text).catch(()=>{});
    setCopied(key); setTimeout(() => setCopied(null), 1500);
  };
  const meetingUrl = `${base}/book.html?c=${bookingSlug}&kickoffId=${id}&lang=${lang || kickoff.lang || "en"}`;
  const msgs = [
    ...(bookingSlug ? [{
      key: "reunion", icon: "📅", label: t("preset_kickoff", lang),
      url: meetingUrl,
      text: isEs
        ? `Hola ${first}!\n\nSoy Carolina, pero todos me llaman Caro, Senior Concierge en Two Travel. Estoy muy emocionada de empezar a planear un viaje memorable para ti y tu grupo.\n\nA continuación te comparto el link de mi calendario para que puedas elegir el día y la hora que mejor te funcione. En esta llamada vamos a revisar el itinerario de tu viaje: reservas, día de bote, actividades en la ciudad y lo que quieras discutir.\n\n¡Espero conocerte pronto!\n\n${meetingUrl}`
        : `Hi ${first}!\n\nI'm Carolina, but everyone calls me Caro, Senior Concierge at Two Travel. I'm excited to start planning a memorable trip for you and your group.\n\nBelow is a link to my calendar so you can pick a day and time that works best for you. On this call, we'll go over your trip's itinerary: reservations, boat day, activities around the city, and anything else you'd like to discuss.\n\nLooking forward to meeting you.\n\n${meetingUrl}`,
    }, {
      key: "reunion_seguimiento", icon: "📅", label: t("preset_followup", lang),
      url: meetingUrl,
      text: isEs
        ? `Hola ${first}!\n\nAquí tienes mi calendario para que puedas elegir el día y la hora que mejor te funcione:\n\n${meetingUrl}\n\n¡Hablamos pronto!`
        : `Hi ${first}!\n\nHere's my calendar so you can pick the day and time that works best for you:\n\n${meetingUrl}\n\nLooking forward to chatting soon!`,
    }] : []),
    {
      key: "pre", icon: "📋", label: "Pre Check-in",
      url: kickoff.checkInFormUrl || `${base}/ci/${id}`,
      text: (() => {
        const formUrl = kickoff.checkInFormUrl || `${base}/ci/${id}`;
        return isEs
          ? `Hola ${first}!\n\nPor favor comparte este formulario con todo tu grupo para que podamos preparar cada detalle de tu estadía. Esta información nos ayuda con:\n• Datos del pasaporte: Requeridos por la mayoría de villas como parte del proceso oficial de check-in, y a veces para el acceso al muelle o seguros de actividades.\n• Alergias e intolerancias alimentarias: Esto nos permite elegir restaurantes adecuados, notificar a los establecimientos con anticipación e informar al staff de la villa para los desayunos y comidas en la casa.\n• Información de vuelos: Esto nos permite coordinar el transporte al aeropuerto y organizar el número correcto de vehículos para la llegada y salida de tu grupo.\n\nPor favor asegúrate de que todos en el grupo lo completen antes de llegar. Nos ayuda a evitar retrasos y tener todo listo para ustedes.\n\n${formUrl}`
          : `Hi ${first}!\n\nPlease share this form with your entire group so we can prepare every detail of your stay in advance. This information helps us with:\n• Passport details: Required by most villas as part of their official check-in process, and sometimes for dock access or activity insurance.\n• Dietary needs & allergies: This allows us to select suitable restaurants, notify venues in advance, and brief the villa staff for breakfasts and any meals at the house.\n• Flight information: This allows us to coordinate airport transportation and arrange the right number of vehicles for your group's arrival and departure.\n\nPlease make sure everyone in your group completes this before arrival. It helps us avoid delays and have everything ready for you.\n\n${formUrl}`;
      })(),
    },
    {
      key: "catalogo", icon: "📖", label: t("preset_catalog", lang),
      url: `${base}/c/${id}`,
      text: isEs
        ? `Hola ${first}!\n\nPrepare un catálogo con todo lo disponible para tu viaje: restaurantes, tours, beach clubs, bares, todo en un solo lugar.\n\nDate un momento para explorarlo y marca con ❤️ lo que te llame la atención. Es como ir de shopping, solo navega y escoge lo que te interesa.\n\nEn nuestra llamada lo revisamos todo en detalle y construyo el itinerario completo y personalizado desde ahí.\n\n${base}/c/${id}`
        : `Hi ${first}!\n\nI put together a catalog with everything available for your trip: restaurants, tours, beach clubs, bars, all in one place.\n\nTake a look whenever you have a minute and heart ❤️ anything that catches your eye. Think of it as window shopping, just browse and pick what interests you.\n\nOn our call, we'll go through it all together in detail and I'll build out your full, personalized itinerary from there.\n\n${base}/c/${id}`,
    },
    {
      key: "cuestionario", icon: "📝", label: t("preset_questionnaire", lang),
      url: buildOnboardLink(kickoff, ct, activeLang),
      text: isEs
        ? `Hola ${first}!\n\nPara empezar a planear tu viaje, te comparto este cuestionario rápido que nos ayuda a entender tus preferencias y estilo para el viaje. Al finalizarlo, podrás explorar el catálogo de opciones disponibles para tu estadía.\n\n${buildOnboardLink(kickoff, ct, activeLang)}\n\n¡Gracias!`
        : `Hi ${first}!\n\nTo start planning your trip, here's a quick questionnaire that helps us understand your preferences and travel style. Once you complete it, you'll be able to explore the catalog of options available for your stay.\n\n${buildOnboardLink(kickoff, ct, activeLang)}\n\nThank you!`,
    },
    {
      key: "bebidas", icon: "🍹", label: t("preset_drinks", lang),
      url: `${base}/d/${id}`,
      text: isEs
        ? `Hola ${first}!\n\nAquí está nuestra lista de pedido de bebidas. La mayoría de lo que encuentras aquí está disponible en la ciudad, con precios aproximados para que tengas una idea del presupuesto.\n\nSelecciona lo que quieres para la villa y para el bote, elige tus licores y cantidad, y al final te aparece un total aproximado.\n\nTen en cuenta que este link es editable. Puedes hacer tu pedido en cualquier momento y volver para hacer cambios. Confirmamos la lista final contigo unos días antes de tu viaje.\n\n${base}/d/${id}`
        : `Hi ${first}!\n\nHere's our drink order list. Most of what you'll find here in the city, with approximate prices so you have an idea for your budget.\n\nSelect what you'd like for the villa and for the boat, choose your liquor and quantity, and you'll get an approximate total at the end.\n\nPlease note that this link is editable. You can send an order anytime and come back to make changes. We'll confirm the final list with you a few days before your trip.\n\n${base}/d/${id}`,
    },
    {
      key: "desayuno", icon: "☕", label: t("preset_breakfast", lang),
      url: `${base}/b/${id}`,
      text: isEs
        ? `Hola ${first}!\n\nElige el menú de desayuno para cada día de tu estadía. Puedes escoger un menú completo (Americano, Típico o Saludable) o armar el tuyo propio con platos individuales. Puedes mantener el mismo menú cada día o cambiarlo.\n\nUna vez que decidas, márcalo como "confirmado" o "aún decidiendo", o selecciona "sin desayuno" si no aplica. Los precios son aproximados, por grupo, por día.\n\nEste link es editable. Puedes enviar tu pedido en cualquier momento y volver para hacer cambios. Confirmamos la lista final contigo unos días antes del viaje.\n\n${base}/b/${id}`
        : `Hi ${first}!\n\nChoose your breakfast menu for each day of your stay. You can pick a full menu (American, Traditional, or Healthy) or build your own from individual items. You can keep the same menu every day or switch it up.\n\nOnce you've decided, mark it as "confirmed" or "still deciding," or select "no breakfast" if it doesn't apply. Prices shown are approximate, per group, per day.\n\nPlease note that this link is editable. You can send an order anytime and come back to make changes. We'll confirm the final list with you a few days before your trip.\n\n${base}/b/${id}`,
    },
    {
      key: "mercado", icon: "🛒", label: t("preset_groceries", lang),
      url: `${base}/g/${id}`,
      text: isEs
        ? `Hola ${first}!\n\nAquí está nuestra lista de mercado. Puedes seleccionar los artículos específicos que quieres tener en la villa, como snacks, etc. También hay un cuadro de notas donde puedes agregar más detalle o pedir algo que no está en la lista. Agrega lo que quieras y nosotros nos encargamos de tenerlo listo.\n\nEste link es editable. Puedes enviar tu pedido en cualquier momento y volver para hacer cambios. Confirmamos la lista final contigo unos días antes del viaje.\n\n${base}/g/${id}`
        : `Hi ${first}!\n\nHere's our groceries order list. Here you can select specific items you'd like to have at the villa, like snacks and so on. There's also a notes box where you can add more detail or request anything that's not on the list. Just add what you want, and we'll take care of having it ready for you.\n\nPlease note that this link is editable. You can send an order anytime and come back to make changes. We'll confirm the final list with you a few days before your trip.\n\n${base}/g/${id}`,
    },
    {
      key: "itinerario", icon: "🗺️", label: isEs ? "Itinerario Concierge" : "Concierge Itinerary",
      url: itineraryUrl,
      text: isEs
        ? `Hola ${first}!\n\nAquí está el primer borrador de tu itinerario. Lo construí basándome en todo lo que hablamos y tus favoritos del catálogo.\n\nTen en cuenta que los precios están en ${currencyLabelEs}. Si necesitas convertirlos a dólares, aquí tienes un convertidor:\n${currencyLink}\n\nDame tus comentarios: lo que te gusta, lo que cambiarías, lo que falta. Entre más feedback me des, más personalizado queda el itinerario.\n\n${itineraryUrl}`
        : `Hi ${first}!\n\nHere's the first draft of your itinerary! I built it based on everything we discussed and your favorites from the catalog.\n\nPlease note that prices are listed in ${currencyLabel}. If you need to convert them to USD, here's a currency converter:\n${currencyLink}\n\nLet me know your thoughts: what you like, what you'd change, what's missing. The more feedback you give me, the more personalized the final itinerary will be.\n\n${itineraryUrl}`,
    },
    {
      key: "feedback", icon: "⭐", label: "Feedback",
      url: `${base}/f/${id}`,
      text: isEs
        ? `Hola ${first}!\n\nFue un placer recibirlos, gracias por ser unos huéspedes increíbles. Esperamos haber cumplido y superado sus expectativas, y que hayan disfrutado mucho su estadía en ${cityDisplay}.\n\nSi tienen un momento, nos encantaría que nos dejaran una reseña en Google y tal vez algunas fotos. Estas reseñas ayudan a que futuros clientes entiendan nuestro servicio y sepan que nos esforzamos al máximo por cada grupo.\n\nCualquier palabra amable es muy apreciada 💛\n\n${base}/f/${id}`
        : `Hi ${first}!\n\nIt was a pleasure hosting such a nice group, thank you for being amazing guests. We really hope we were able to meet and exceed expectations. And that you enjoyed ${cityDisplay} and Two Travel!\n\nIf you have time we would appreciate it if you leave us a nice review on Google and maybe add some cool photos. These reviews allow our future clients to understand our service and know we try very hard to make things as easy as possible for our clients.\n\nAny and all nice words are greatly appreciated 💛\n\n${base}/f/${id}`,
    },
  ];
  return (
    <div>
      <button type="button" onClick={() => setOpen(v => !v)}
        className="text-xs text-neutral-500 hover:text-neutral-800 border border-neutral-200 rounded-lg px-2.5 py-1.5 bg-white flex items-center gap-1">
        🔗 Links plataforma {open ? "▲" : "▼"}
      </button>
      {open && (
        <div className="mt-2 flex flex-col gap-2">
          {msgs.map(m => (
            <div key={m.key} className="border border-neutral-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-neutral-700 shrink-0">{m.icon} {m.label}</span>
              <div className="flex gap-1 shrink-0">
                <a href={m.url} target="_blank" rel="noreferrer"
                  className="text-[10px] px-2 py-0.5 rounded border border-blue-200 bg-blue-50 text-blue-700">🔗 Ver</a>
                <button type="button" onClick={() => copy(m.key + "_url", m.url)}
                  className="text-[10px] px-2 py-0.5 rounded border border-neutral-200 bg-white text-neutral-500 hover:text-neutral-800">
                  {copied === m.key + "_url" ? "✓" : "📋 URL"}
                </button>
                <button type="button" onClick={() => copy(m.key + "_msg", m.text)}
                  className="text-[10px] px-2 py-0.5 rounded border border-neutral-200 bg-white text-neutral-500 hover:text-neutral-800">
                  {copied === m.key + "_msg" ? "✓" : "💬 Msg"}
                </button>
                <a href={waBase + encodeURIComponent(m.text)} target="_blank" rel="noreferrer"
                  className="text-[10px] px-2 py-0.5 rounded border border-green-200 bg-green-50 text-green-700 flex items-center gap-0.5">{WA_SVG} WA</a>
              </div>
            </div>
          ))}
          {(() => {
            const calConcierges = CONCIERGE_LIST.filter(c => !c.hidden && c.calendarUrl);
            if (!calConcierges.length) return null;
            return (
              <div className="mt-1">
                <p className="text-[10px] font-semibold text-neutral-400 uppercase tracking-wide mb-1.5 px-1">Links de calendarios de las concierges</p>
                {calConcierges.map(c => (
                  <div key={c.email} className="border border-neutral-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-neutral-700 shrink-0">📅 {c.name.split(" ")[0]}</span>
                    <div className="flex gap-1 shrink-0">
                      <a href={c.calendarUrl} target="_blank" rel="noreferrer"
                        className="text-[10px] px-2 py-0.5 rounded border border-blue-200 bg-blue-50 text-blue-700">🔗 Ver</a>
                      <button type="button" onClick={() => copy("cal_" + c.email, c.calendarUrl)}
                        className="text-[10px] px-2 py-0.5 rounded border border-neutral-200 bg-white text-neutral-500 hover:text-neutral-800">
                        {copied === "cal_" + c.email ? "✓" : "📋 URL"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}

function BreakfastLink({ kickoff }) {
  const [bfCurr, setBfCurr] = React.useState("USD");
  const shortBfUrl = `https://www.twotravelvip.com/b/${kickoff.id}`;
  return (
    <div className="flex items-center gap-0">
      <a href={shortBfUrl} target="_blank" rel="noreferrer"
        className="px-3 py-2 rounded-l-lg border border-amber-300 text-sm text-amber-700 bg-amber-50 hover:bg-amber-100 flex items-center gap-1.5">
        ☕ Desayuno
      </a>
      <CopyIconButton url={shortBfUrl} borderClass="border-amber-300 text-amber-600 bg-amber-50 hover:bg-amber-100" />
    </div>
  );
}

/* =========================================
   Componente principal
   ========================================= */

/* =========================================================
   REUNIONES PAGE — CRM de llamadas Two Travel
   ========================================================= */
const MEETING_TYPES = ["Kickoff Call", "Meeting or Call", "Pre-check in", "Follow-up", "Otro"];
const MEETING_STATUSES = [
  { value: "done",      label: "Hecho",     color: "#16a34a", bg: "#dcfce7", dot: "🟢" },
  { value: "pending",   label: "Pendiente", color: "#2563eb", bg: "#dbeafe", dot: "🔵" },
  { value: "missed",    label: "No asistió",color: "#dc2626", bg: "#fee2e2", dot: "🔴" },
  { value: "scheduled", label: "Agendado",  color: "#d97706", bg: "#fef3c7", dot: "🟡" },
];

function getMeetingStatus(v) {
  return MEETING_STATUSES.find(s => s.value === v) || MEETING_STATUSES[1];
}

function newMeetingId() {
  return "mtg_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
}

function parseMeetings(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string" && raw.trim().startsWith("[")) {
    try { const p = JSON.parse(raw); if (Array.isArray(p)) return p; } catch {}
  }
  if (typeof raw === "string" && raw.trim()) return [{ id: newMeetingId(), date: "", time: "", type: "Kickoff Call", status: "done", notes: raw, tasks: [] }];
  return [];
}

/* ── Inline meeting form (no modal, embedded in panel) ── */
function MeetingFormInline({ kickoffId, initial, defaultEmail, onSave, onCancel }) {
  const [date,   setDate]   = useState(initial?.date   || new Date().toISOString().slice(0,10));
  const [time,   setTime]   = useState(initial?.time   || "10:00");
  const [type,   setType]   = useState(initial?.type   || "Kickoff Call");
  const [status, setStatus] = useState(initial?.status || "scheduled");
  const [notes,  setNotes]  = useState(initial?.notes  || "");
  const [email,  setEmail]  = useState(initial?.email  || defaultEmail || "");
  const [tasks,  setTasks]  = useState(initial?.tasks  || []);
  const [newTask,  setNewTask]  = useState("");
  const [saving,   setSaving]  = useState(false);
  const [aiFixing, setAiFixing] = useState(false);

  const addTask = () => { if (!newTask.trim()) return; setTasks(t=>[...t,{text:newTask.trim(),done:false}]); setNewTask(""); };

  const fixWithAI = async () => {
    if (!notes.trim() || aiFixing) return;
    setAiFixing(true);
    try {
      const r = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemOverride: "Eres un asistente de redacción para concierges de viaje de lujo. El usuario te dará notas escritas rápido con errores tipográficos, palabras pegadas o sin estructura. Tu tarea: corregir ortografía, separar ideas en frases claras, organizar en puntos si hay más de una idea, y mantener un tono profesional conciso en el idioma original (español o inglés). Devuelve SOLO las notas corregidas y organizadas, sin introducción ni explicación.",
          messages: [{ role: "user", content: notes.trim() }],
        }),
      });
      const data = await r.json();
      if (data.text) setNotes(data.text);
    } catch {}
    setAiFixing(false);
  };

  const handle = async () => {
    setSaving(true);
    onSave({ id: initial?.id || newMeetingId(), date, time, type, status, notes, email: email.trim(), tasks })
      .catch(()=>{}).finally(()=>setSaving(false));
  };

  const inp = { border:"1px solid #e5ddd3", borderRadius:7, padding:"7px 10px", fontSize:12, fontFamily:"'Jost',sans-serif", outline:"none", width:"100%", boxSizing:"border-box", background:"#fff" };

  return (
    <div style={{ background:"#fffdf9", border:"1px solid #e5ddd3", borderRadius:10, padding:14, marginBottom:12 }}>
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8, marginBottom:8 }}>
        <input type="date" value={date} onChange={e=>setDate(e.target.value)} style={inp} />
        <input type="time" value={time} onChange={e=>setTime(e.target.value)} style={inp} />
      </div>
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8, marginBottom:8 }}>
        <select value={type} onChange={e=>setType(e.target.value)} style={{ ...inp, cursor:"pointer" }}>
          {MEETING_TYPES.map(t=><option key={t} value={t}>{t}</option>)}
        </select>
        <select value={status} onChange={e=>setStatus(e.target.value)} style={{ ...inp, cursor:"pointer" }}>
          {MEETING_STATUSES.map(s=><option key={s.value} value={s.value}>{s.dot} {s.label}</option>)}
        </select>
      </div>
      <input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="Correo del cliente" style={{ ...inp, marginBottom:8 }} />
      <div style={{ position:"relative", marginBottom:4 }}>
        <textarea value={notes} onChange={e=>setNotes(e.target.value)} rows={4} placeholder="Notas de la llamada…" style={{ ...inp, resize:"vertical", paddingRight:110 }} />
        <button type="button" onClick={fixWithAI} disabled={aiFixing || !notes.trim()}
          style={{ position:"absolute", top:7, right:7, background: aiFixing ? "#e5ddd3" : "#f0ebff", color: aiFixing ? "#aaa" : "#7c3aed", border:"1px solid #d8b4fe", borderRadius:6, padding:"3px 9px", fontSize:11, fontWeight:600, cursor: aiFixing || !notes.trim() ? "default" : "pointer", fontFamily:"'Jost',sans-serif", whiteSpace:"nowrap" }}>
          {aiFixing ? "…" : "✨ Corregir"}
        </button>
      </div>
      {!notes.trim() && (
        <div style={{ display:"flex", gap:4, marginBottom:8, flexWrap:"wrap" }}>
          {[
            { label:"Kickoff", tpl:`Resumen:\n\nPendientes:\n- \n\nPróximo paso:` },
            { label:"Pre check-in", tpl:`Confirmado:\n- Llegada:\n- Alojamiento:\n\nPendientes:\n- \n\nNotas:` },
            { label:"Follow-up", tpl:`Estado general:\n\nActualizaciones:\n- \n\nSiguiente reunión:` },
          ].map(({ label, tpl }) => (
            <button key={label} type="button" onClick={() => setNotes(tpl)}
              style={{ fontSize:10, padding:"2px 8px", borderRadius:5, border:"1px solid #e5ddd3", background:"#f5f0e8", color:"#9a7d52", cursor:"pointer", fontFamily:"'Jost',sans-serif" }}>
              {label}
            </button>
          ))}
        </div>
      )}
      {tasks.map((t,i)=>(
        <div key={i} style={{ display:"flex", alignItems:"center", gap:6, marginBottom:4 }}>
          <input type="checkbox" checked={t.done} onChange={()=>setTasks(ts=>ts.map((x,j)=>j===i?{...x,done:!x.done}:x))} />
          <span style={{ flex:1, fontSize:12 }}>{t.text}</span>
          <button onClick={()=>setTasks(ts=>ts.filter((_,j)=>j!==i))} style={{ background:"none",border:"none",color:"#dc2626",cursor:"pointer",fontSize:12 }}>✕</button>
        </div>
      ))}
      <div style={{ display:"flex", gap:6, marginBottom:10 }}>
        <input value={newTask} onChange={e=>setNewTask(e.target.value)} onKeyDown={e=>e.key==="Enter"&&addTask()} placeholder="+ Tarea" style={{ ...inp, flex:1 }} />
        <button onClick={addTask} style={{ background:"#f5f0e8",border:"1px solid #e5ddd3",borderRadius:7,padding:"6px 10px",fontSize:12,cursor:"pointer",color:"#9a7d52" }}>Agregar</button>
      </div>
      <div style={{ display:"flex", gap:8 }}>
        <button onClick={handle} disabled={saving} style={{ flex:1, background:"#1a1814",color:"#fff",border:"none",borderRadius:8,padding:"8px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif" }}>
          {saving ? "Guardando…" : initial?.id ? "Guardar cambios" : "Crear reunión"}
        </button>
        <button onClick={onCancel} style={{ background:"#f5f0e8",border:"1px solid #e5ddd3",borderRadius:8,padding:"8px 12px",fontSize:12,cursor:"pointer",color:"#9a7d52" }}>Cancelar</button>
      </div>
    </div>
  );
}

/* ── Meeting row ── */
function MeetingRow({ meeting, onEdit, onDelete, onToggleTask }) {
  const st = getMeetingStatus(meeting.status);
  const [open, setOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const PREVIEW = 200;
  const longNotes = (meeting.notes||"").length > PREVIEW;
  const shownNotes = (!notesOpen && longNotes) ? (meeting.notes||"").slice(0,PREVIEW)+"…" : (meeting.notes||"");
  const pending = (meeting.tasks||[]).filter(t=>!t.done).length;
  const done    = (meeting.tasks||[]).filter(t=>t.done).length;

  return (
    <div style={{ borderLeft:`3px solid ${st.color}`, paddingLeft:12, marginBottom:12 }}>
      <div style={{ display:"flex", alignItems:"center", gap:8, cursor:"pointer" }} onClick={()=>setOpen(o=>!o)}>
        <span style={{ fontSize:15 }}>{st.dot}</span>
        <div style={{ flex:1 }}>
          <div style={{ display:"flex", alignItems:"center", gap:6, flexWrap:"wrap", marginBottom:2 }}>
            <span style={{ fontSize:15, fontWeight:700, color:"#1a1814" }}>{meeting.type||"Llamada"}</span>
            <span style={{ fontSize:11, background:st.bg, color:st.color, borderRadius:5, padding:"1px 7px", fontWeight:600 }}>{st.label}</span>
            {(meeting.tasks||[]).length>0 && <span style={{ fontSize:11, color: pending>0?"#d97706":"#16a34a", fontWeight:600 }}>{done}/{(meeting.tasks||[]).length} tareas</span>}
          </div>
          <div style={{ display:"flex", alignItems:"center", gap:6 }}>
            {meeting.date && <span style={{ fontSize:12, color:"#9a7d52", fontWeight:600 }}>{meeting.date}</span>}
            {meeting.time && <span style={{ fontSize:12, color:"#b0a090" }}>{meeting.time}</span>}
          </div>
          {!open && meeting.notes && <div style={{ fontSize:12, color:"#6b6055", marginTop:2, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", maxWidth:340 }}>{meeting.notes.slice(0,80)}{meeting.notes.length>80?"…":""}</div>}
        </div>
        <span style={{ color:"#b0a090", fontSize:11 }}>{open?"▲":"▼"}</span>
      </div>
      {open && (
        <div style={{ marginTop:8 }}>
          {meeting.notes && (
            <div style={{ marginBottom:8 }}>
              <p style={{ fontSize:12, color:"#3a3530", lineHeight:1.7, margin:0, whiteSpace:"pre-wrap", wordBreak:"break-word" }}>{shownNotes}</p>
              {longNotes && <button onClick={e=>{e.stopPropagation();setNotesOpen(v=>!v);}} style={{ background:"none",border:"none",color:"#9a7d52",fontSize:11,cursor:"pointer",padding:"2px 0",textDecoration:"underline" }}>{notesOpen?"Ver menos ▲":"Ver más ▼"}</button>}
            </div>
          )}
          {(meeting.tasks||[]).length>0 && (
            <div style={{ marginBottom:8 }}>
              {meeting.tasks.map((t,i)=>(
                <div key={i} onClick={()=>onToggleTask(i)} style={{ display:"flex",alignItems:"center",gap:6,padding:"2px 0",cursor:"pointer" }}>
                  <span>{t.done?"✅":"⬜"}</span>
                  <span style={{ fontSize:12, color:t.done?"#9a9a9a":"#1a1814", textDecoration:t.done?"line-through":"none" }}>{t.text}</span>
                </div>
              ))}
            </div>
          )}
          <div style={{ display:"flex", gap:6 }}>
            <button onClick={()=>{setOpen(false);onEdit();}} style={{ background:"#f5f0e8",border:"1px solid #e5ddd3",borderRadius:6,padding:"4px 10px",fontSize:11,cursor:"pointer" }}>✏️ Editar</button>
            <button onClick={onDelete} style={{ background:"#fee2e2",border:"1px solid #fca5a5",borderRadius:6,padding:"4px 10px",fontSize:11,cursor:"pointer",color:"#dc2626" }}>🗑 Eliminar</button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Nueva reunión / edit modal ── */
function MeetingFormModal({ kickoffs, initial, onSave, onClose }) {
  const [kickoffId, setKickoffId] = useState(initial?.kickoffId || "");
  const [date,      setDate]      = useState(initial?.date      || new Date().toISOString().slice(0,10));
  const [time,      setTime]      = useState(initial?.time      || "10:00");
  const [type,      setType]      = useState(initial?.type      || "Kickoff Call");
  const [status,    setStatus]    = useState(initial?.status    || "scheduled");
  const [notes,     setNotes]     = useState(initial?.notes     || "");
  const [tasks,     setTasks]     = useState(initial?.tasks     || []);
  const [newTask,   setNewTask]   = useState("");
  const [saving,    setSaving]    = useState(false);

  const addTask = () => {
    if (!newTask.trim()) return;
    setTasks(t => [...t, { text: newTask.trim(), done: false }]);
    setNewTask("");
  };

  const handle = async () => {
    if (!kickoffId) { alert("Selecciona un cliente"); return; }
    setSaving(true);
    const kickoff = kickoffs.find(k => k.id === kickoffId);
    const existing = parseMeetings(kickoff?.meetingNotes);
    const entry = {
      id: initial?.id || newMeetingId(),
      date, time, type, status,
      notes, tasks,
    };
    let updated;
    if (initial?.id) {
      updated = existing.map(m => m.id === initial.id ? entry : m);
    } else {
      updated = [...existing, entry];
    }
    try {
      await updateKickoffInSheet(kickoffId, { meetingNotes: JSON.stringify(updated) });
      onSave({ kickoffId, entry, allMeetings: updated });
    } catch (e) {
      alert("Error al guardar: " + e.message);
    } finally {
      setSaving(false);
    }
  };

  const inp = { border: "1px solid #e5ddd3", borderRadius: 8, padding: "8px 12px", fontSize: 13, fontFamily: "'Jost',sans-serif", outline: "none", width: "100%", boxSizing: "border-box", background: "#fff" };
  const sel = { ...inp, cursor: "pointer" };

  return (
    <div style={{ position:"fixed", inset:0, background:"rgba(0,0,0,.45)", zIndex:1000, display:"flex", alignItems:"center", justifyContent:"center" }} onClick={onClose}>
      <div style={{ background:"#fff", borderRadius:16, padding:28, width:480, maxWidth:"94vw", maxHeight:"90vh", overflowY:"auto", boxShadow:"0 8px 40px rgba(0,0,0,.18)" }} onClick={e=>e.stopPropagation()}>
        <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:20 }}>
          <p style={{ fontFamily:"'Cormorant Garamond',serif", fontSize:20, fontWeight:600, color:"#1a1814", margin:0 }}>
            {initial?.id ? "Editar reunión" : "Nueva reunión"}
          </p>
          <button onClick={onClose} style={{ background:"none", border:"none", fontSize:18, cursor:"pointer", color:"#9a7d52" }}>✕</button>
        </div>

        <label style={{ fontSize:11, color:"#9a7d52", letterSpacing:".08em", textTransform:"uppercase", display:"block", marginBottom:4 }}>Cliente</label>
        <select value={kickoffId} onChange={e=>setKickoffId(e.target.value)} style={{ ...sel, marginBottom:14 }} disabled={!!initial?.id}>
          <option value="">— Seleccionar cliente —</option>
          {kickoffs.map(k => <option key={k.id} value={k.id}>{k.guestName || k.id}</option>)}
        </select>

        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10, marginBottom:14 }}>
          <div>
            <label style={{ fontSize:11, color:"#9a7d52", letterSpacing:".08em", textTransform:"uppercase", display:"block", marginBottom:4 }}>Fecha</label>
            <input type="date" value={date} onChange={e=>setDate(e.target.value)} style={inp} />
          </div>
          <div>
            <label style={{ fontSize:11, color:"#9a7d52", letterSpacing:".08em", textTransform:"uppercase", display:"block", marginBottom:4 }}>Hora</label>
            <input type="time" value={time} onChange={e=>setTime(e.target.value)} style={inp} />
          </div>
        </div>

        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10, marginBottom:14 }}>
          <div>
            <label style={{ fontSize:11, color:"#9a7d52", letterSpacing:".08em", textTransform:"uppercase", display:"block", marginBottom:4 }}>Tipo</label>
            <select value={type} onChange={e=>setType(e.target.value)} style={sel}>
              {MEETING_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div>
            <label style={{ fontSize:11, color:"#9a7d52", letterSpacing:".08em", textTransform:"uppercase", display:"block", marginBottom:4 }}>Estado</label>
            <select value={status} onChange={e=>setStatus(e.target.value)} style={sel}>
              {MEETING_STATUSES.map(s => <option key={s.value} value={s.value}>{s.dot} {s.label}</option>)}
            </select>
          </div>
        </div>

        <label style={{ fontSize:11, color:"#9a7d52", letterSpacing:".08em", textTransform:"uppercase", display:"block", marginBottom:4 }}>Notas</label>
        <textarea value={notes} onChange={e=>setNotes(e.target.value)} rows={3} placeholder="Qué se habló, acuerdos, observaciones..." style={{ ...inp, resize:"vertical", marginBottom:14 }} />

        <label style={{ fontSize:11, color:"#9a7d52", letterSpacing:".08em", textTransform:"uppercase", display:"block", marginBottom:6 }}>Tareas</label>
        {tasks.map((t, i) => (
          <div key={i} style={{ display:"flex", alignItems:"center", gap:8, marginBottom:6 }}>
            <input type="checkbox" checked={t.done} onChange={() => setTasks(ts => ts.map((x,j) => j===i ? {...x,done:!x.done} : x))} style={{ accentColor:"#9a7d52" }} />
            <span style={{ flex:1, fontSize:13, color: t.done ? "#9a9a9a" : "#1a1814", textDecoration: t.done ? "line-through" : "none" }}>{t.text}</span>
            <button onClick={() => setTasks(ts => ts.filter((_,j)=>j!==i))} style={{ background:"none", border:"none", color:"#dc2626", cursor:"pointer", fontSize:13 }}>✕</button>
          </div>
        ))}
        <div style={{ display:"flex", gap:8, marginBottom:20 }}>
          <input value={newTask} onChange={e=>setNewTask(e.target.value)} onKeyDown={e=>e.key==="Enter"&&addTask()} placeholder="Nueva tarea..." style={{ ...inp, flex:1 }} />
          <button onClick={addTask} style={{ background:"#f5f0e8", border:"1px solid #e5ddd3", borderRadius:8, padding:"8px 14px", fontSize:13, cursor:"pointer", color:"#9a7d52", whiteSpace:"nowrap" }}>+ Agregar</button>
        </div>

        <button onClick={handle} disabled={saving} style={{ width:"100%", background:"#1a1814", color:"#fff", border:"none", borderRadius:10, padding:"12px", fontSize:13, letterSpacing:".06em", cursor:"pointer", fontFamily:"'Jost',sans-serif" }}>
          {saving ? "Guardando…" : initial?.id ? "Guardar cambios" : "Crear reunión"}
        </button>
      </div>
    </div>
  );
}

/* ── Meeting card ── */
export function ReunionesPage({ currentUser, initialKickoffId }) {
  const [pageTab, setPageTab] = useState(() => {
    try { return new URLSearchParams(window.location.search).get("tab") || "meetings"; } catch { return "meetings"; }
  }); // "meetings" | "availability"
  const [kickoffs,      setKickoffs]      = useState([]);
  const [loading,       setLoading]       = useState(true);
  const [error,         setError]         = useState("");
  const [selectedId,    setSelectedId]    = useState(initialKickoffId || null); // kickoff id in right panel
  const [filterConcierge, setFilterConcierge] = useState("all");
  const [filterCity,    setFilterCity]    = useState("all");
  const [search,        setSearch]        = useState("");
  const [addingFor,     setAddingFor]     = useState(null); // kickoffId when inline form open
  const [editingMeeting,setEditingMeeting]= useState(null); // {kickoffId, meeting}

  useEffect(() => {
    const applyData = (data) => {
      const arr = (data || []).map((k, idx) => ({
        ...k,
        id: k?.id || k?.kickoffId || k?.ID || `row-${idx}`,
        guestName: String(k?.guestName || k?.GuestName || "").trim(),
        assignedConcierge: String(k?.assignedConcierge || k?.AssignedConcierge || "").trim(),
      }));
      setKickoffs(arr);
      if (arr.length > 0 && !initialKickoffId) setSelectedId(arr[0].id);
    };
    fetchKickoffsFromSheet({
      onStale: (freshData) => applyData(freshData), // silent background refresh
    })
      .then(data => { applyData(data); })
      .catch(e => setError(String(e?.message || e)))
      .finally(() => setLoading(false));
  }, []);

  // helper: get meetings array for a kickoff
  const getMeetings = (k) => parseMeetings(k?.meetingNotes);

  // persist meetings for a kickoff
  const saveMeetings = async (kickoffId, updatedList) => {
    await updateKickoffInSheet(kickoffId, { meetingNotes: JSON.stringify(updatedList) });
    setKickoffs(prev => prev.map(k =>
      k.id === kickoffId ? { ...k, meetingNotes: JSON.stringify(updatedList) } : k
    ));
  };

  const handleAddMeeting = async (kickoffId, entry) => {
    const k = kickoffs.find(x => x.id === kickoffId);
    const existing = getMeetings(k);
    // Auto-tag first meeting as Kickoff Call, rest as Follow-up
    const autoType = existing.length === 0 ? "Kickoff Call" : (entry.type === "Kickoff Call" ? "Meeting or Call" : entry.type);
    await saveMeetings(kickoffId, [...existing, { ...entry, type: autoType }]);
    setAddingFor(null);
  };

  const handleEditMeeting = async (kickoffId, entry) => {
    const k = kickoffs.find(x => x.id === kickoffId);
    const updated = getMeetings(k).map(m => m.id === entry.id ? entry : m);
    await saveMeetings(kickoffId, updated);
    setEditingMeeting(null);
  };

  const handleDeleteMeeting = async (kickoffId, meetingId) => {
    if (!window.confirm("¿Eliminar esta reunión?")) return;
    const k = kickoffs.find(x => x.id === kickoffId);
    await saveMeetings(kickoffId, getMeetings(k).filter(m => m.id !== meetingId));
  };

  const handleToggleTask = async (kickoffId, meetingId, taskIdx) => {
    const k = kickoffs.find(x => x.id === kickoffId);
    const updated = getMeetings(k).map(m => {
      if (m.id !== meetingId && !(m.id === undefined && meetingId === undefined)) return m;
      if (m.id !== meetingId) return m;
      return { ...m, tasks: (m.tasks||[]).map((t,i) => i===taskIdx ? {...t,done:!t.done} : t) };
    });
    await saveMeetings(kickoffId, updated);
  };

  // KPIs across all kickoffs
  const kpis = useMemo(() => {
    let total=0, done=0, missed=0, pending=0, openTasks=0;
    kickoffs.forEach(k => {
      getMeetings(k).forEach(m => {
        total++;
        if (m.status==="done") done++;
        else if (m.status==="missed") missed++;
        else pending++;
        openTasks += (m.tasks||[]).filter(t=>!t.done).length;
      });
    });
    return { total, done, missed, pending, openTasks };
  }, [kickoffs]);

  // left panel: filter + sort
  const leftList = useMemo(() => {
    return kickoffs
      .filter(k => {
        if (filterConcierge !== "all" && k.assignedConcierge !== filterConcierge) return false;
        if (search && !k.guestName.toLowerCase().includes(search.toLowerCase())) return false;
        return true;
      })
      .sort((a,b) => {
        // 1) Recent platform activity first (edited this week bubbles up)
        const ta = a._updatedAt || a.created_at || a.createdAt || "";
        const tb = b._updatedAt || b.created_at || b.createdAt || "";
        const RECENT_DAYS = 7;
        const cutoff = new Date(Date.now() - RECENT_DAYS * 86400000).toISOString();
        const aRecent = ta > cutoff;
        const bRecent = tb > cutoff;
        if (aRecent !== bRecent) return aRecent ? -1 : 1; // recent activity beats no activity
        if (aRecent && bRecent) return tb.localeCompare(ta); // both recent → newest edit first

        // 2) Among non-recently-edited, sort by arrivalDate: upcoming first, past last, unknown last
        const today = new Date().toISOString().slice(0, 10);
        const da = a.arrivalDate || "";
        const db = b.arrivalDate || "";
        const aFuture = da >= today;
        const bFuture = db >= today;
        if (aFuture !== bFuture) return aFuture ? -1 : 1; // upcoming beats past/unknown
        if (!da && !db) return 0;
        if (!da) return 1;
        if (!db) return -1;
        // both future → closest arrival first; both past → most recent past first
        return aFuture ? da.localeCompare(db) : db.localeCompare(da);
      });
  }, [kickoffs, filterConcierge, search]);

  const selectedKickoff = kickoffs.find(k => k.id === selectedId);
  const selectedMeetings = selectedKickoff ? getMeetings(selectedKickoff).slice().sort((a,b) => {
    if (!a.date && !b.date) return 0;
    if (!a.date) return 1;
    if (!b.date) return -1;
    return b.date.localeCompare(a.date);
  }) : [];

  if (loading) return (
    <div style={{ minHeight:"100vh", background:"#f7f4ef", display:"flex", alignItems:"center", justifyContent:"center", fontFamily:"'Jost',sans-serif" }}>
      <div style={{ textAlign:"center" }}>
        <div style={{ fontSize:28, marginBottom:12 }}>📅</div>
        <p style={{ color:"#9a7d52", fontSize:14 }}>Cargando clientes…</p>
      </div>
    </div>
  );

  if (error) return (
    <div style={{ minHeight:"100vh", background:"#fff1f1", display:"flex", alignItems:"center", justifyContent:"center", fontFamily:"'Jost',sans-serif", padding:32 }}>
      <div style={{ textAlign:"center" }}>
        <p style={{ color:"#dc2626", fontWeight:600, marginBottom:8 }}>Error al cargar datos</p>
        <pre style={{ fontSize:12, color:"#6b0000", whiteSpace:"pre-wrap" }}>{error}</pre>
        <a href="/?mode=concierge" style={{ color:"#9a7d52", fontSize:13 }}>← Volver al panel</a>
      </div>
    </div>
  );

  return (
    <div style={{ minHeight:"100vh", background:"#f7f4ef", fontFamily:"'Jost',sans-serif", display:"flex", flexDirection:"column" }}>

      {/* ── Top bar ── */}
      <div style={{ background:"#1a1814", padding:"14px 20px", display:"flex", alignItems:"center", justifyContent:"space-between", flexShrink:0 }}>
        <div style={{ display:"flex", alignItems:"center", gap:16 }}>
          <a href="/?mode=concierge" style={{ fontSize:12, color:"#9a7d52", textDecoration:"none" }}>← Panel</a>
          <span style={{ fontFamily:"'Cormorant Garamond',serif", fontSize:20, fontWeight:600, color:"#f5f0e8" }}>Reuniones</span>
          <div style={{ display:"flex", gap:4, marginLeft:24 }}>
            <button type="button" onClick={() => setPageTab("meetings")}
              style={{ padding:"4px 12px", borderRadius:20, border:"none", cursor:"pointer", fontSize:12, fontWeight:500,
                background: pageTab === "meetings" ? "#9a7d52" : "transparent",
                color: pageTab === "meetings" ? "#fff" : "#9a7d52" }}>
              Agenda
            </button>
            <button type="button" onClick={() => setPageTab("availability")}
              style={{ padding:"4px 12px", borderRadius:20, border:"none", cursor:"pointer", fontSize:12, fontWeight:500,
                background: pageTab === "availability" ? "#9a7d52" : "transparent",
                color: pageTab === "availability" ? "#fff" : "#9a7d52" }}>
              Mi disponibilidad
            </button>
          </div>
        </div>
        {/* KPIs inline */}
        <div style={{ display:"flex", gap:20 }}>
          {[
            { label:"Total", val:kpis.total, color:"#f5f0e8" },
            { label:"Hechas", val:kpis.done, color:"#4ade80" },
            { label:"Pendientes", val:kpis.pending, color:"#60a5fa" },
            { label:"No asistió", val:kpis.missed, color:"#f87171" },
            { label:"Tareas abiertas", val:kpis.openTasks, color:"#fbbf24" },
          ].map(k => (
            <div key={k.label} style={{ textAlign:"center" }}>
              <div style={{ fontSize:18, fontWeight:700, color:k.color, lineHeight:1 }}>{k.val}</div>
              <div style={{ fontSize:9, color:"#9a7d52", letterSpacing:".06em", textTransform:"uppercase" }}>{k.label}</div>
            </div>
          ))}
        </div>
      </div>

      {/* ── Availability panel ── */}
      {pageTab === "availability" && (
        <div style={{ flex:1, overflow:"auto", padding:"32px", display:"flex", justifyContent:"center" }}>
          <div style={{ width:"100%", maxWidth:600 }}>
            <AvailabilityManager
              conciergeEmail={currentUser?.email || ""}
              conciergeName={currentUser?.name || currentUser?.email || ""}
            />
          </div>
        </div>
      )}

      {/* ── 2-panel body ── */}
      {pageTab === "meetings" && (
      <div style={{ display:"flex", flex:1, overflow:"hidden", minHeight:0 }}>

        {/* LEFT: client list */}
        <div style={{ width:260, flexShrink:0, borderRight:"1px solid #e5ddd3", background:"#fff", display:"flex", flexDirection:"column", overflow:"hidden" }}>
          {/* search + filter */}
          <div style={{ padding:"10px 12px", borderBottom:"1px solid #eee8df" }}>
            <input
              value={search} onChange={e=>setSearch(e.target.value)}
              placeholder="Buscar cliente…"
              style={{ width:"100%", border:"1px solid #e5ddd3", borderRadius:7, padding:"6px 10px", fontSize:12, fontFamily:"'Jost',sans-serif", outline:"none", boxSizing:"border-box", marginBottom:6 }}
            />
            <select value={filterConcierge} onChange={e=>setFilterConcierge(e.target.value)}
              style={{ width:"100%", border:"1px solid #e5ddd3", borderRadius:7, padding:"6px 8px", fontSize:11, fontFamily:"'Jost',sans-serif", outline:"none", background:"#fff", cursor:"pointer" }}>
              <option value="all">Todos los concierges</option>
              {CONCIERGE_LIST.filter(c=>!c.hidden).map(c=><option key={c.name} value={c.name}>{c.name.split(" ")[0]}</option>)}
            </select>
          </div>
          {/* list */}
          <div style={{ overflowY:"auto", flex:1 }}>
            {leftList.length === 0 && <div style={{ padding:20, textAlign:"center", color:"#b0a090", fontSize:12 }}>Sin resultados</div>}
            {leftList.map(k => {
              const ms = getMeetings(k);
              const pendingCount = ms.filter(m=>m.status==="pending"||m.status==="scheduled").length;
              const lastDate = ms.map(m=>m.date).filter(Boolean).sort().slice(-1)[0];
              const isSelected = k.id === selectedId;
              return (
                <div key={k.id} onClick={()=>{ setSelectedId(k.id); setAddingFor(null); setEditingMeeting(null); }}
                  style={{ padding:"10px 14px", borderBottom:"1px solid #f0ebe2", cursor:"pointer", background: isSelected ? "#f5f0e8" : "transparent", borderLeft: isSelected ? "3px solid #9a7d52" : "3px solid transparent", transition:"background .1s" }}>
                  <div style={{ fontWeight:600, fontSize:13, color:"#1a1814", marginBottom:2 }}>{k.guestName || "—"}</div>
                  <div style={{ fontSize:10, color:"#9a7d52", marginBottom:3 }}>{k.assignedConcierge || "Sin concierge"}</div>
                  <div style={{ display:"flex", gap:6, alignItems:"center" }}>
                    <span style={{ fontSize:10, color:"#b0a090" }}>{ms.length} reunión{ms.length!==1?"es":""}</span>
                    {pendingCount>0 && <span style={{ fontSize:10, background:"#dbeafe", color:"#2563eb", borderRadius:4, padding:"1px 5px", fontWeight:600 }}>{pendingCount} pend.</span>}
                    {lastDate && <span style={{ fontSize:10, color:"#b0a090", marginLeft:"auto" }}>{lastDate.slice(5)}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* RIGHT: meeting timeline */}
        <div style={{ flex:1, display:"flex", flexDirection:"column", overflow:"hidden" }}>
          {!selectedKickoff ? (
            <div style={{ flex:1, display:"flex", alignItems:"center", justifyContent:"center", color:"#b0a090", fontSize:14 }}>
              Selecciona un cliente
            </div>
          ) : (
            <>
              {/* client header */}
              <div style={{ padding:"14px 20px", borderBottom:"1px solid #eee8df", background:"#fff", flexShrink:0 }}>
                <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between" }}>
                  <div>
                    <div style={{ fontFamily:"'Cormorant Garamond',serif", fontSize:20, fontWeight:600, color:"#1a1814" }}>{selectedKickoff.guestName}</div>
                    <div style={{ fontSize:11, color:"#9a7d52" }}>
                      {selectedKickoff.assignedConcierge || "Sin concierge asignado"}
                      {selectedKickoff.city ? ` · ${selectedKickoff.city}` : ""}
                      {selectedKickoff.arrivalDate ? ` · Llegada: ${selectedKickoff.arrivalDate}` : ""}
                    </div>
                  </div>
                  <button onClick={()=>{ setAddingFor(selectedId); setEditingMeeting(null); }}
                    style={{ background:"#1a1814", color:"#fff", border:"none", borderRadius:8, padding:"8px 16px", fontSize:12, cursor:"pointer", fontFamily:"'Jost',sans-serif" }}>
                    + Nueva llamada
                  </button>
                </div>
              </div>


              {/* timeline */}
              <div style={{ flex:1, overflowY:"auto", padding:"16px 20px" }}>
                {/* inline add form */}
                {addingFor === selectedId && (
                  <MeetingFormInline
                    kickoffId={selectedId}
                    initial={null}
                    defaultEmail={selectedKickoff?.email || selectedKickoff?.guestEmail || ""}
                    onSave={(entry) => handleAddMeeting(selectedId, entry)}
                    onCancel={()=>setAddingFor(null)}
                  />
                )}

                {selectedMeetings.length === 0 && !addingFor && (
                  <div style={{ textAlign:"center", padding:"40px 0", color:"#b0a090" }}>
                    <div style={{ fontSize:28, marginBottom:10 }}>📞</div>
                    <p style={{ fontSize:13 }}>No hay llamadas registradas.</p>
                    <button onClick={()=>setAddingFor(selectedId)}
                      style={{ marginTop:8, background:"#9a7d52", color:"#fff", border:"none", borderRadius:7, padding:"7px 16px", fontSize:12, cursor:"pointer", fontFamily:"'Jost',sans-serif" }}>
                      Registrar primera llamada
                    </button>
                  </div>
                )}

                {selectedMeetings.map(m => {
                  const isEditing = editingMeeting?.kickoffId === selectedId && editingMeeting?.meeting?.id === m.id;
                  return (
                    <div key={m.id || m.date + m.time}>
                      {isEditing ? (
                        <MeetingFormInline
                          kickoffId={selectedId}
                          initial={{ ...m }}
                          defaultEmail={selectedKickoff?.email || selectedKickoff?.guestEmail || ""}
                          onSave={(entry) => handleEditMeeting(selectedId, entry)}
                          onCancel={()=>setEditingMeeting(null)}
                        />
                      ) : (
                        <MeetingRow
                          meeting={m}
                          onEdit={()=>{ setEditingMeeting({ kickoffId:selectedId, meeting:m }); setAddingFor(null); }}
                          onDelete={()=>handleDeleteMeeting(selectedId, m.id)}
                          onToggleTask={(i)=>handleToggleTask(selectedId, m.id, i)}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
      )}
    </div>
  );
}

function CheckinResponsesSection({ kickoffId }) {
  const GAS_URL = import.meta.env.VITE_GAS_URL;
  const [responses, setResponses] = useState([]);
  const [loading,   setLoading]   = useState(false);
  const [open,      setOpen]      = useState(false);

  useEffect(() => {
    if (!open || !kickoffId) return;
    setLoading(true);
    fetch(GAS_URL, {
      method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "getCheckinResponses", kickoffId }),
    }).then(r => r.json()).then(d => {
      if (d.ok) setResponses(d.data || []);
    }).catch(() => {}).finally(() => setLoading(false));
  }, [open, kickoffId]);

  const dietary = responses.filter(r => r.foodRestrictions || r.allergies);
  const arrivals = responses.filter(r => r.arrivalFlight || r.arrivalDate);
  const departures = responses.filter(r => r.departureFlight || r.departureDate);

  const fmtDate = (s) => {
    if (!s) return "";
    try {
      const str = String(s);
      // If already has time component, slice just the date part to avoid TZ shifts
      const dateOnly = str.includes("T") ? str.slice(0, 10) : str;
      return new Date(dateOnly + "T12:00:00").toLocaleDateString("es", { day: "numeric", month: "short", year: "numeric" });
    } catch { return String(s).slice(0, 10); }
  };

  return (
    <div className="border border-teal-200 rounded-xl bg-teal-50/40 overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3">
        <button type="button" onClick={() => setOpen(v => !v)}
          className="flex items-center gap-2 flex-1 text-left hover:opacity-80 transition-opacity">
          <span className="text-[11px] font-semibold text-teal-700 uppercase tracking-wide">👥 Check-in Responses</span>
          {responses.length > 0 && (
            <span className="text-[10px] bg-teal-100 text-teal-700 rounded-full px-2 py-0.5 font-semibold">
              {responses.length} {responses.length === 1 ? "persona" : "personas"}
            </span>
          )}
          <span className="text-teal-500 text-xs">{open ? "▲" : "▼"}</span>
        </button>
        {responses.length > 0 && (
          <button type="button" onClick={() => {
            const headers = ["First Name", "Last Name", "Email", "Phone", "Food Restrictions", "Allergies"];
            const rows = responses.map(r => [
              r.firstName || "", r.lastName || "", r.email || "", r.phone || "",
              r.foodRestrictions || "", r.allergies || "",
            ]);
            const csv = [headers, ...rows]
              .map(row => row.map(c => `"${String(c).replace(/"/g,'""')}"`).join(","))
              .join("\n");
            const a = document.createElement("a");
            a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
            a.download = `checkin_${kickoffId}.csv`;
            a.click();
          }}
            className="text-[10px] px-2.5 py-1 rounded-lg border border-teal-300 bg-white text-teal-700 hover:bg-teal-50 whitespace-nowrap ml-2">
            ⬇ CSV
          </button>
        )}
      </div>

      {open && (
        <div className="px-4 pb-4 space-y-4">
          {loading && <p className="text-xs text-neutral-400 text-center py-3">Cargando…</p>}

          {!loading && responses.length === 0 && (
            <p className="text-xs text-neutral-400 text-center py-3">
              Aún no hay respuestas del grupo.
            </p>
          )}

          {!loading && responses.length > 0 && (
            <div className="space-y-1.5">
              {responses.map((r, i) => (
                <div key={i} className="bg-white rounded-lg px-3 py-2 text-xs border border-teal-100 flex items-center gap-2">
                  <span className="text-teal-500">✓</span>
                  <span className="font-semibold text-neutral-800">{r.firstName} {r.lastName}</span>
                  {r.isGroupContact === "yes" && <span className="text-teal-600 text-[9px]">★</span>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ================================================================
   MENU ADMIN PANEL — edit photos & prices for drinks/groceries/breakfast
================================================================ */
const MENU_GAS = import.meta.env.VITE_GAS_URL;

const BREAKFAST_ADMIN = [
  { id:"traditional", label:"Menú Típico", fullPrice:[197000,316000,422000], sections:[
    { label:"Platos Principales", items:[
      { name:"Arepa de Huevo",    name_es:"Arepa de Huevo",             prices:[24000,60000,72000] },
      { name:"Arepa de Queso",    name_es:"Arepa de Queso",             prices:[40000,52000,80000] },
      { name:"Pericos Eggs",      name_es:"Huevos Pericos",             prices:[24000,40000,40000] },
      { name:"Empanadas",         name_es:"Empanadas",                  prices:[40000,40000,40000] },
      { name:"Cheese Fingers",    name_es:"Deditos de queso",           prices:[40000,40000,40000] },
      { name:"Fried Plantain",    name_es:"Patacones",                  prices:[12000,12000,20000] },
    ]},
    { label:"Acompañamientos", items:[
      { name:"Costeño Sour Cream",     name_es:"Suero Costeño",                 prices:[12000,12000,24000] },
      { name:"Hogao",                  name_es:"Hogao",                         prices:[28000,28000,36000] },
      { name:"Seasonal Exotic Fruits", name_es:"Frutas Exóticas de Temporada",  prices:[80000,80000,140000] },
      { name:"Sausage and Chorizo",    name_es:"Salchicha y Chorizo",           prices:[36000,52000,104000] },
      { name:"Costeño Cheese",         name_es:"Queso Costeño",                 prices:[16000,16000,28000] },
      { name:"Pan de Bono",            name_es:"Pan de Bono",                   prices:[5000,5000,5000] },
    ]},
    { label:"Bebidas", items:[
      { name:"Coffee",                       name_es:"Café",                           prices:[44000,44000,44000] },
      { name:"Natural Juice (local fruits)", name_es:"Jugo Natural de Frutas Locales", prices:[40000,40000,40000] },
    ]},
  ]},
  { id:"american", label:"Menú Americano", fullPrice:[215000,337500,445000], sections:[
    { label:"Platos Principales", items:[
      { name:"Scrambled Eggs",               name_es:"Huevos Revueltos",          prices:[14000,28000,28000] },
      { name:"Classic Pancakes",             name_es:"Hotcakes Clásicos",         prices:[24000,48000,72000] },
      { name:"Fruit Bowl with Greek Yogurt", name_es:"Bowl de Frutas con Yogurt", prices:[100000,140000,200000] },
    ]},
    { label:"Proteínas", items:[
      { name:"Bacon",              name_es:"Tocino",                prices:[24000,44000,88000] },
      { name:"Sausages",           name_es:"Salchichas",            prices:[12000,32000,64000] },
      { name:"Chorizo",            name_es:"Chorizo",               prices:[24000,28000,56000] },
      { name:"Pork or Turkey Ham", name_es:"Jamón de Cerdo o Pavo", prices:[16000,32000,64000] },
    ]},
    { label:"Acompañamientos", items:[
      { name:"Greek Yogurt",          name_es:"Yogur Griego",                prices:[28000,56000,96000] },
      { name:"Granola & Nuts",        name_es:"Granola",                     prices:[32000,32000,64000] },
      { name:"Bread",                 name_es:"Pan",                         prices:[12000,12000,24000] },
      { name:"Spread Station",        name_es:"Estación de Untables",        prices:[40000,40000,68000] },
      { name:"Fresh Seasonal Fruits", name_es:"Frutas Frescas de Temporada", prices:[52000,52000,100000] },
    ]},
    { label:"Bebidas", items:[
      { name:"American Coffee",    name_es:"Café Americano",     prices:[44000,44000,44000] },
      { name:"Fresh Orange Juice", name_es:"Jugo de Naranja",    prices:[32000,32000,40000] },
      { name:"Milk",               name_es:"Leche",              prices:[24000,24000,80000] },
      { name:"Almond Milk",        name_es:"Leche de Almendras", prices:[40000,40000,80000] },
    ]},
  ]},
  { id:"healthy", label:"Saludable / Vegano", fullPrice:[400000,550000,870000], sections:[
    { label:"Platos", items:[
      { name:"Whole Wheat Toast with Avocado",       name_es:"Tostadas Integrales con Aguacate",           prices:[34000,50000,76000] },
      { name:"Grilled Arepa with Guacamole",         name_es:"Arepa Asada con Guacamole",                  prices:[50000,61000,94000] },
      { name:"Egg White Omelette with Vegetables",   name_es:"Omelette de Claras con Vegetales",           prices:[36000,50000,80000] },
      { name:"Falafel with Tortilla",                name_es:"Falafel con Tortilla",                       prices:[65000,120000,180000] },
      { name:"Oat & Banana Pancakes",                name_es:"Pancakes de Avena y Banana",                 prices:[42000,50000,59000] },
      { name:"Fruit Smoothie Bowl",                  name_es:"Smoothie Bowl de Fruta",                     prices:[89000,108500,240000] },
      { name:"Granola with Nuts & Almond Milk",      name_es:"Granola con Frutos Secos y Leche de Almendra", prices:[61000,122000,160000] },
      { name:"Chickpea Salad with Cucumber & Herbs", name_es:"Ensalada de Garbanzos con Pepino y Hierbas", prices:[25000,35000,50000] },
      { name:"Protein Bars",  name_es:"Barras de Proteína", prices:[12000,12000,12000] },
      { name:"Granola Bars",  name_es:"Barras de Granola",  prices:[15000,15000,15000] },
    ]},
  ]},
];

function SortableMenuDefaultItem({ id, item, isHidden, isDrink, currentImg, currentPrice, currentName, onPatch, onHide, onRestore, driveImgUrl }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div ref={setNodeRef} style={{ display: "flex", gap: 14, alignItems: "flex-start", background: isHidden ? "#fef2f2" : "#fafafa", borderRadius: 10, padding: "12px 14px", border: `1px solid ${isHidden ? "#fecaca" : "#f0f0f0"}`, opacity: isHidden ? 0.65 : isDragging ? 0.5 : 1, transform: CSS.Transform.toString(transform), transition }}>
      <button {...attributes} {...listeners} title="Arrastrar para reordenar" style={{ flexShrink: 0, cursor: "grab", background: "none", border: "none", fontSize: 16, color: "#d1d5db", padding: "4px 0", marginTop: 2 }}>⠿</button>
      <div style={{ width: 64, height: 64, flexShrink: 0, borderRadius: 8, overflow: "hidden", background: "#f3f4f6", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 28 }}>
        {currentImg && !isHidden ? <img src={driveImgUrl(currentImg)} alt={currentName} style={{ width: "100%", height: "100%", objectFit: "cover" }} onError={e => { e.target.style.display = "none"; e.target.nextSibling && (e.target.nextSibling.style.display = "inline"); }} /> : null}
        <span style={{ display: (!currentImg || isHidden) ? "inline" : "none" }}>{item.emoji || "🍽️"}</span>
      </div>
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
        {!isHidden ? (
          <input value={currentName} onChange={e => onPatch(item.name, "nameOverride", e.target.value)}
            style={{ fontSize: 13, fontWeight: 600, color: "#111", border: "1px solid #e5e7eb", borderRadius: 6, padding: "4px 7px", background: "#fff", width: "100%", boxSizing: "border-box" }} />
        ) : (
          <div style={{ fontSize: 13, fontWeight: 600, color: "#111", textDecoration: "line-through" }}>{currentName}</div>
        )}
        {item.name_en && item.name_en !== item.name && <div style={{ fontSize: 11, color: "#9ca3af" }}>{item.name_en}</div>}
        {item.name_es && <div style={{ fontSize: 11, color: "#9ca3af" }}>{item.name_es}</div>}
        {!isHidden && (<>
          <label style={{ fontSize: 10, color: "#6b7280", fontWeight: 500 }}>URL de foto</label>
          <input value={currentImg} onChange={e => onPatch(item.name, "img", e.target.value)} placeholder="https://…" style={{ width: "100%", border: "1px solid #e5e7eb", borderRadius: 6, padding: "5px 8px", fontSize: 12, boxSizing: "border-box", background: "#fff" }} />
          {isDrink && (<>
            <label style={{ fontSize: 10, color: "#6b7280", fontWeight: 500 }}>Precio (COP)</label>
            <input type="text" inputMode="numeric" value={currentPrice || ""} onChange={e => onPatch(item.name, "priceCOP", parseInt(e.target.value) || 0)} placeholder="0" style={{ width: 160, border: "1px solid #e5e7eb", borderRadius: 6, padding: "5px 8px", fontSize: 12, background: "#fff" }} />
          </>)}
        </>)}
        {isHidden && <div style={{ fontSize: 11, color: "#dc2626", fontWeight: 500 }}>Eliminado del menú</div>}
      </div>
      <button
        onClick={() => isHidden ? onRestore() : onHide()}
        title={isHidden ? "Restaurar item" : "Eliminar del menú"}
        style={{ flexShrink: 0, padding: "4px 8px", borderRadius: 6, border: `1px solid ${isHidden ? "#86efac" : "#fca5a5"}`, background: isHidden ? "#f0fdf4" : "#fff5f5", color: isHidden ? "#16a34a" : "#dc2626", fontSize: 12, cursor: "pointer", fontWeight: 600, marginTop: 2 }}>
        {isHidden ? "↩ Restaurar" : "✕ Eliminar"}
      </button>
    </div>
  );
}

function SortableMenuExtraItem({ id, item, catId, idx, isDrink, onUpdate, onRemove, driveImgUrl }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div ref={setNodeRef} style={{ display: "flex", gap: 14, alignItems: "flex-start", background: "#f0fdf4", borderRadius: 10, padding: "12px 14px", border: "1px solid #bbf7d0", opacity: isDragging ? 0.5 : 1, transform: CSS.Transform.toString(transform), transition }}>
      <button {...attributes} {...listeners} title="Arrastrar para reordenar" style={{ flexShrink: 0, cursor: "grab", background: "none", border: "none", fontSize: 16, color: "#9ca3af", padding: "4px 0", marginTop: 2 }}>⠿</button>
      {item.img ? (
        <img src={driveImgUrl(item.img)} alt="" style={{ width: 48, height: 48, objectFit: "cover", borderRadius: 6, flexShrink: 0, marginTop: 2 }} onError={e => { e.target.style.display = "none"; e.target.nextSibling.style.display = "inline"; }} />
      ) : null}
      <span style={{ fontSize: 24, marginTop: 4, display: item.img ? "none" : "inline" }}>{item.emoji || "🍽️"}</span>
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
        <label style={{ fontSize: 10, color: "#6b7280", fontWeight: 500 }}>Nombre</label>
        <input value={item.name || ""} onChange={e => onUpdate(catId, idx, "name", e.target.value)} style={{ width: "100%", border: "1px solid #bbf7d0", borderRadius: 6, padding: "5px 8px", fontSize: 12, boxSizing: "border-box", background: "#fff" }} />
        <label style={{ fontSize: 10, color: "#6b7280", fontWeight: 500 }}>URL foto</label>
        <input value={item.img || ""} onChange={e => onUpdate(catId, idx, "img", e.target.value)} placeholder="https://…" style={{ width: "100%", border: "1px solid #bbf7d0", borderRadius: 6, padding: "5px 8px", fontSize: 12, boxSizing: "border-box", background: "#fff" }} />
        {isDrink && (<>
          <label style={{ fontSize: 10, color: "#6b7280", fontWeight: 500 }}>Precio (COP)</label>
          <input type="text" inputMode="numeric" value={item.priceCOP || ""} onChange={e => onUpdate(catId, idx, "priceCOP", parseInt(e.target.value) || 0)} placeholder="0" style={{ width: 160, border: "1px solid #bbf7d0", borderRadius: 6, padding: "5px 8px", fontSize: 12, background: "#fff" }} />
        </>)}
      </div>
      <button onClick={() => onRemove(catId, idx)} title="Eliminar item" style={{ color: "#dc2626", background: "none", border: "none", cursor: "pointer", fontSize: 16, flexShrink: 0, marginTop: 4 }}>✕</button>
    </div>
  );
}

export function MenuAdminPanel() {
  const [overrides, setOverrides] = useState({});
  const [loading, setLoading]     = useState(true);
  const [saving, setSaving]       = useState(false);
  const [saved, setSaved]         = useState(false);
  const [activeCat, setActiveCat] = useState(DRINK_CATEGORIES_DEFAULT[0]?.id || "");
  const [newItemForm, setNewItemForm] = useState(null); // { catId, type, fields: {} }
  const [newCatForm, setNewCatForm]   = useState(null); // { type: "drink"|"grocery" }
  const menuExtraSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  useEffect(() => {
    fetch(`${MENU_GAS}?action=getMenuConfig`)
      .then(r => r.json())
      .then(d => { if (d?.ok) setOverrides(d.data || {}); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const patch = (name, field, value) => {
    setOverrides(prev => ({
      ...prev,
      [name]: { ...(prev[name] || {}), [field]: value },
    }));
    setSaved(false);
  };

  const addItemToCategory = (catId, type, fields) => {
    const key = `_extra__${catId}`;
    const newItem = {
      name: fields.name.trim(),
      ...(type === "drink" ? { name_en: fields.name_en || fields.name, priceCOP: parseInt(fields.priceCOP) || 0 } : { name_es: fields.name_es || fields.name }),
      img: fields.img || "",
      emoji: fields.emoji || "🍽️",
      qty: "", note: "",
    };
    setOverrides(prev => ({
      ...prev,
      [key]: [...(prev[key] || []), newItem],
    }));
    setSaved(false);
    setNewItemForm(null);
  };

  const removeExtraItem = (catId, idx) => {
    const key = `_extra__${catId}`;
    setOverrides(prev => {
      const arr = [...(prev[key] || [])];
      arr.splice(idx, 1);
      return { ...prev, [key]: arr };
    });
    setSaved(false);
  };

  const reorderExtraItems = (catId, oldIdx, newIdx) => {
    const key = `_extra__${catId}`;
    setOverrides(prev => ({
      ...prev,
      [key]: arrayMove(prev[key] || [], oldIdx, newIdx),
    }));
    setSaved(false);
  };

  const reorderDefaultItems = (catId, items, oldIdx, newIdx) => {
    const currentOrder = overrides[`_order__${catId}`] || items.map(i => i.name);
    setOverrides(prev => ({
      ...prev,
      [`_order__${catId}`]: arrayMove(currentOrder, oldIdx, newIdx),
    }));
    setSaved(false);
  };

  const updateExtraItem = (catId, idx, field, value) => {
    const key = `_extra__${catId}`;
    setOverrides(prev => {
      const arr = [...(prev[key] || [])];
      arr[idx] = { ...arr[idx], [field]: value };
      return { ...prev, [key]: arr };
    });
    setSaved(false);
  };

  const addCategory = (type, fields) => {
    const key = `_newcats__${type}`;
    const id = fields.label.trim().toLowerCase().replace(/[^a-z0-9]/g, "_");
    const newCat = { id, label: fields.emoji + " " + fields.label, ...(type === "drink" ? { label_en: fields.label_en || fields.label } : { label_es: fields.label_es || fields.label }), items: [] };
    setOverrides(prev => ({
      ...prev,
      [key]: [...(prev[key] || []), newCat],
    }));
    setSaved(false);
    setNewCatForm(null);
    setActiveCat(id);
  };

  const removeCustomCategory = (type, catId) => {
    const key = `_newcats__${type}`;
    setOverrides(prev => ({
      ...prev,
      [key]: (prev[key] || []).filter(c => c.id !== catId),
    }));
    setSaved(false);
    setActiveCat(type === "drink" ? DRINK_CATEGORIES_DEFAULT[0]?.id : GROCERY_CATEGORIES_DEFAULT[0]?.id);
  };

  const hideDefaultItem = (catId, itemName) => {
    const key = `_hidden__${catId}`;
    setOverrides(prev => ({
      ...prev,
      [key]: [...new Set([...(prev[key] || []), itemName])],
    }));
    setSaved(false);
  };

  const restoreDefaultItem = (catId, itemName) => {
    const key = `_hidden__${catId}`;
    setOverrides(prev => ({
      ...prev,
      [key]: (prev[key] || []).filter(n => n !== itemName),
    }));
    setSaved(false);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const r = await fetch(MENU_GAS, {
        method: "POST",
        body: JSON.stringify({ action: "saveMenuConfig", payload: { overrides } }),
      });
      const d = await r.json();
      if (d.ok) setSaved(true);
    } catch {}
    setSaving(false);
  };

  const isBf    = activeCat.startsWith("bf:");
  const bfMenu  = isBf ? BREAKFAST_ADMIN.find(m => `bf:${m.id}` === activeCat) : null;
  const cat     = isBf ? null : (
    DRINK_CATEGORIES_DEFAULT.find(c => c.id === activeCat) ||
    GROCERY_CATEGORIES_DEFAULT.find(c => c.id === activeCat) ||
    (overrides._newcats__drink    || []).find(c => c.id === activeCat) ||
    (overrides._newcats__grocery  || []).find(c => c.id === activeCat) ||
    DRINK_CATEGORIES_DEFAULT[0]
  );
  const isDrink = !isBf && (
    DRINK_CATEGORIES_DEFAULT.some(c => c.id === activeCat) ||
    (overrides._newcats__drink || []).some(c => c.id === activeCat)
  );

  const TIER_LABELS = ["1-5 pax", "6-10 pax", "11+ pax"];

  if (loading) return (
    <div style={{ padding: 40, textAlign: "center", color: "#9ca3af", fontSize: 13 }}>Cargando menú…</div>
  );

  const sideBtn = (id, label) => (
    <button key={id} onClick={() => setActiveCat(id)}
      style={{ width: "100%", textAlign: "left", padding: "6px 14px", fontSize: 12,
        background: activeCat === id ? "#fef3c7" : "none",
        color: activeCat === id ? "#92400e" : "#374151",
        border: "none", cursor: "pointer", fontWeight: activeCat === id ? 600 : 400 }}>
      {label}
    </button>
  );

  return (
    <div style={{ display: "flex", gap: 0, height: "calc(100vh - 130px)", overflow: "hidden", background: "#fff", borderRadius: 12, border: "1px solid #e5e7eb" }}>

      {/* Left sidebar */}
      <div style={{ width: 200, flexShrink: 0, borderRight: "1px solid #f3f4f6", overflowY: "auto", padding: "8px 0" }}>
        <div style={{ padding: "10px 14px 4px", fontSize: 10, fontWeight: 700, color: "#9ca3af", textTransform: "uppercase", letterSpacing: "0.08em" }}>🍹 Bebidas</div>
        {DRINK_CATEGORIES_DEFAULT.map(c => sideBtn(c.id, c.label))}
        {(overrides._newcats__drink || []).map(c => (
          <div key={c.id} style={{ display:"flex", alignItems:"center" }}>
            {sideBtn(c.id, c.label)}
            <button onClick={() => removeCustomCategory("drink", c.id)} style={{ flexShrink:0, fontSize:11, color:"#dc2626", background:"none", border:"none", cursor:"pointer", paddingRight:8 }}>✕</button>
          </div>
        ))}
        <button onClick={() => setNewCatForm({ type:"drink" })} style={{ margin:"4px 14px", fontSize:11, color:"#6366f1", background:"none", border:"1px dashed #a5b4fc", borderRadius:6, padding:"3px 10px", cursor:"pointer", width:"calc(100% - 28px)", textAlign:"left" }}>＋ Nueva categoría</button>
        <div style={{ padding: "10px 14px 4px", fontSize: 10, fontWeight: 700, color: "#9ca3af", textTransform: "uppercase", letterSpacing: "0.08em" }}>🛒 Despensa</div>
        {GROCERY_CATEGORIES_DEFAULT.map(c => sideBtn(c.id, c.label))}
        {(overrides._newcats__grocery || []).map(c => (
          <div key={c.id} style={{ display:"flex", alignItems:"center" }}>
            {sideBtn(c.id, c.label)}
            <button onClick={() => removeCustomCategory("grocery", c.id)} style={{ flexShrink:0, fontSize:11, color:"#dc2626", background:"none", border:"none", cursor:"pointer", paddingRight:8 }}>✕</button>
          </div>
        ))}
        <button onClick={() => setNewCatForm({ type:"grocery" })} style={{ margin:"4px 14px", fontSize:11, color:"#6366f1", background:"none", border:"1px dashed #a5b4fc", borderRadius:6, padding:"3px 10px", cursor:"pointer", width:"calc(100% - 28px)", textAlign:"left" }}>＋ Nueva categoría</button>
        <div style={{ padding: "10px 14px 6px", fontSize: 10, fontWeight: 700, color: "#9ca3af", textTransform: "uppercase", letterSpacing: "0.08em" }}>☕ Desayunos</div>
        {BREAKFAST_ADMIN.map(m => sideBtn(`bf:${m.id}`, m.label))}
      </div>

      {/* Main area */}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <div style={{ padding: "12px 20px", borderBottom: "1px solid #f3f4f6", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div>
            <span style={{ fontSize: 15, fontWeight: 700, color: "#111" }}>
              {isBf && bfMenu ? bfMenu.label : cat?.label}
            </span>
            <span style={{ fontSize: 11, color: "#9ca3af", marginLeft: 8 }}>
              {isBf && bfMenu
                ? `${bfMenu.sections.flatMap(s => s.items).length} items`
                : `${cat?.items?.length} items`}
            </span>
          </div>
          <button onClick={handleSave} disabled={saving}
            style={{ background: saved ? "#dcfce7" : "#111827", color: saved ? "#15803d" : "#fff", border: "none", borderRadius: 8, padding: "8px 18px", fontSize: 12, fontWeight: 600, cursor: "pointer", transition: "all 0.2s" }}>
            {saving ? "Guardando…" : saved ? "✓ Guardado" : "Guardar cambios"}
          </button>
        </div>

        {/* Breakfast editor */}
        {isBf && bfMenu ? (
          <div style={{ flex: 1, overflowY: "auto", padding: "12px 20px", display: "flex", flexDirection: "column", gap: 10 }}>

            {/* Full-menu price row */}
            <div style={{ background: "#fafafa", borderRadius: 10, padding: "12px 14px", border: "1px solid #f0f0f0" }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#374151", marginBottom: 8 }}>💰 Precio Menú Completo</div>
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                {TIER_LABELS.map((label, pi) => {
                  const key = `bf:${bfMenu.id}:_full`;
                  const ov  = overrides[key] || {};
                  const field = `p${pi}`;
                  const val = ov[field] !== undefined ? ov[field] : bfMenu.fullPrice[pi];
                  return (
                    <label key={pi} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                      <span style={{ fontSize: 10, color: "#6b7280", fontWeight: 500 }}>{label}</span>
                      <input type="text" inputMode="numeric" value={val || ""}
                        onChange={e => patch(key, field, parseInt(e.target.value) || 0)}
                        style={{ width: 120, border: "1px solid #e5e7eb", borderRadius: 6, padding: "5px 8px", fontSize: 12, background: "#fff" }}
                      />
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Items by section */}
            {bfMenu.sections.map((sec, si) => (
              <div key={si}>
                <div style={{ fontSize: 10, fontWeight: 700, color: "#9ca3af", textTransform: "uppercase", letterSpacing: "0.08em", padding: "6px 0 4px" }}>
                  {sec.label}
                </div>
                {sec.items.map(item => {
                  const key = `bf:${bfMenu.id}:${item.name}`;
                  const ov  = overrides[key] || {};
                  return (
                    <div key={item.name} style={{ display: "flex", gap: 14, alignItems: "flex-start", background: "#fafafa", borderRadius: 10, padding: "10px 14px", border: "1px solid #f0f0f0", marginBottom: 6 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: "#111" }}>{item.name}</div>
                        {item.name_es && item.name_es !== item.name && (
                          <div style={{ fontSize: 11, color: "#9ca3af", marginBottom: 6 }}>{item.name_es}</div>
                        )}
                        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 6 }}>
                          {TIER_LABELS.map((label, pi) => {
                            const field = `p${pi}`;
                            const val   = ov[field] !== undefined ? ov[field] : item.prices[pi];
                            return (
                              <label key={pi} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                                <span style={{ fontSize: 10, color: "#6b7280", fontWeight: 500 }}>{label}</span>
                                <input type="text" inputMode="numeric" value={val || ""}
                                  onChange={e => patch(key, field, parseInt(e.target.value) || 0)}
                                  style={{ width: 110, border: "1px solid #e5e7eb", borderRadius: 6, padding: "5px 8px", fontSize: 12, background: "#fff" }}
                                />
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        ) : (
          /* Drinks / Grocery editor */
          <div style={{ flex: 1, overflowY: "auto", padding: "12px 20px", display: "flex", flexDirection: "column", gap: 10 }}>
            {/* Built-in items */}
            {(() => {
              const defaultItems = cat?.items || [];
              const customOrder = overrides[`_order__${cat?.id}`];
              const sortedItems = customOrder
                ? [...defaultItems].sort((a, b) => {
                    const ai = customOrder.indexOf(a.name);
                    const bi = customOrder.indexOf(b.name);
                    if (ai === -1 && bi === -1) return 0;
                    if (ai === -1) return 1;
                    if (bi === -1) return -1;
                    return ai - bi;
                  })
                : defaultItems;
              const defaultIds = sortedItems.map(i => `def-${cat?.id}-${i.name}`);
              return (
                <DndContext
                  sensors={menuExtraSensors}
                  collisionDetection={closestCenter}
                  onDragEnd={({ active, over }) => {
                    if (!over || active.id === over.id) return;
                    const oldIdx = defaultIds.indexOf(active.id);
                    const newIdx = defaultIds.indexOf(over.id);
                    if (oldIdx !== -1 && newIdx !== -1) reorderDefaultItems(cat.id, sortedItems, oldIdx, newIdx);
                  }}
                >
                  <SortableContext items={defaultIds} strategy={verticalListSortingStrategy}>
                    {sortedItems.map((item, idx) => {
                      const hiddenList = overrides[`_hidden__${cat.id}`] || [];
                      const isHidden = hiddenList.includes(item.name);
                      const ov = overrides[item.name] || {};
                      const currentImg   = ov.img          !== undefined ? ov.img          : item.img;
                      const currentPrice = ov.priceCOP     !== undefined ? ov.priceCOP     : item.priceCOP;
                      const currentName  = ov.nameOverride !== undefined ? ov.nameOverride  : item.name;
                      return (
                        <SortableMenuDefaultItem
                          key={defaultIds[idx]}
                          id={defaultIds[idx]}
                          item={item}
                          isHidden={isHidden}
                          isDrink={isDrink}
                          currentImg={currentImg}
                          currentPrice={currentPrice}
                          currentName={currentName}
                          onPatch={patch}
                          onHide={() => hideDefaultItem(cat.id, item.name)}
                          onRestore={() => restoreDefaultItem(cat.id, item.name)}
                          driveImgUrl={driveImgUrl}
                        />
                      );
                    })}
                  </SortableContext>
                </DndContext>
              );
            })()}

            {/* Custom (added) items — editable inline, draggable to reorder */}
            {(overrides[`_extra__${cat?.id}`] || []).length > 0 && (() => {
              const extraItems = overrides[`_extra__${cat?.id}`];
              const extraIds = extraItems.map((_, i) => `extra-${cat?.id}-${i}`);
              return (
                <DndContext
                  sensors={menuExtraSensors}
                  collisionDetection={closestCenter}
                  onDragEnd={({ active, over }) => {
                    if (!over || active.id === over.id) return;
                    const oldIdx = extraIds.indexOf(active.id);
                    const newIdx = extraIds.indexOf(over.id);
                    if (oldIdx !== -1 && newIdx !== -1) reorderExtraItems(cat.id, oldIdx, newIdx);
                  }}
                >
                  <SortableContext items={extraIds} strategy={verticalListSortingStrategy}>
                    {extraItems.map((item, idx) => (
                      <SortableMenuExtraItem
                        key={extraIds[idx]}
                        id={extraIds[idx]}
                        item={item}
                        catId={cat.id}
                        idx={idx}
                        isDrink={isDrink}
                        onUpdate={updateExtraItem}
                        onRemove={removeExtraItem}
                        driveImgUrl={driveImgUrl}
                      />
                    ))}
                  </SortableContext>
                </DndContext>
              );
            })()}

            {/* Add item button */}
            <button
              onClick={() => setNewItemForm({ catId: cat?.id, type: isDrink ? "drink" : "grocery", fields: {} })}
              style={{ alignSelf: "flex-start", fontSize: 12, color: "#6366f1", background: "none", border: "1px dashed #a5b4fc", borderRadius: 8, padding: "8px 16px", cursor: "pointer", marginTop: 4 }}>
              ＋ Agregar item a esta categoría
            </button>
          </div>
        )}
      </div>

      {/* ── New item modal ── */}
      {newItemForm && (
        <div style={{ position: "fixed", inset: 0, zIndex: 9999, background: "rgba(0,0,0,.5)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
          onClick={() => setNewItemForm(null)}>
          <div onClick={e => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, boxShadow: "0 16px 48px rgba(0,0,0,.25)", width: "min(480px,96vw)", padding: 24 }}>
            <h3 style={{ fontSize: 15, fontWeight: 700, color: "#111", marginBottom: 16 }}>＋ Nuevo item</h3>
            {newItemForm.fields.img && (
              <div style={{ marginBottom: 12, display: "flex", alignItems: "center", gap: 10 }}>
                <img
                  src={driveImgUrl(newItemForm.fields.img)}
                  alt="preview"
                  style={{ width: 56, height: 56, objectFit: "cover", borderRadius: 8, border: "1px solid #e5e7eb", flexShrink: 0 }}
                  onError={e => { e.target.style.display = "none"; e.target.nextSibling.style.display = "flex"; }}
                />
                <div style={{ display: "none", width: 56, height: 56, borderRadius: 8, background: "#f3f4f6", border: "1px solid #e5e7eb", alignItems: "center", justifyContent: "center", fontSize: 11, color: "#9ca3af", textAlign: "center", flexShrink: 0, padding: 4 }}>
                  Sin imagen
                </div>
                <span style={{ fontSize: 11, color: "#6b7280" }}>Vista previa</span>
              </div>
            )}
            {[
              { key: "name", label: "Nombre (ES)", required: true },
              { key: newItemForm.type === "drink" ? "name_en" : "name_es", label: newItemForm.type === "drink" ? "Nombre (EN)" : "Nombre alternativo" },
              { key: "emoji", label: "Emoji (ej: 🥃)" },
              { key: "img", label: "URL foto (Google Drive o directa)" },
              ...(newItemForm.type === "drink" ? [{ key: "priceCOP", label: "Precio COP", type: "number" }] : []),
            ].map(f => (
              <div key={f.key} style={{ marginBottom: 12 }}>
                <label style={{ display: "block", fontSize: 11, color: "#6b7280", fontWeight: 500, marginBottom: 4 }}>{f.label}{f.required ? " *" : ""}</label>
                <input
                  type={f.type || "text"}
                  value={newItemForm.fields[f.key] || ""}
                  onChange={e => setNewItemForm(prev => ({ ...prev, fields: { ...prev.fields, [f.key]: e.target.value } }))}
                  style={{ width: "100%", border: "1px solid #e5e7eb", borderRadius: 8, padding: "8px 12px", fontSize: 13, boxSizing: "border-box", background: "#fff" }}
                />
              </div>
            ))}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16 }}>
              <button onClick={() => setNewItemForm(null)} style={{ padding: "8px 16px", borderRadius: 8, border: "1px solid #e5e7eb", background: "#fff", fontSize: 13, cursor: "pointer" }}>Cancelar</button>
              <button
                onClick={() => { if (!newItemForm.fields.name?.trim()) return alert("Nombre requerido"); addItemToCategory(newItemForm.catId, newItemForm.type, newItemForm.fields); }}
                style={{ padding: "8px 16px", borderRadius: 8, border: "none", background: "#111827", color: "#fff", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
                Agregar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── New category modal ── */}
      {newCatForm && (
        <div style={{ position: "fixed", inset: 0, zIndex: 9999, background: "rgba(0,0,0,.5)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
          onClick={() => setNewCatForm(null)}>
          <div onClick={e => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, boxShadow: "0 16px 48px rgba(0,0,0,.25)", width: "min(420px,96vw)", padding: 24 }}>
            <h3 style={{ fontSize: 15, fontWeight: 700, color: "#111", marginBottom: 4 }}>＋ Nueva categoría</h3>
            <p style={{ fontSize: 12, color: "#9ca3af", marginBottom: 16 }}>Sección: {newCatForm.type === "drink" ? "🍹 Bebidas" : "🛒 Despensa"}</p>
            {[
              { key: "emoji", label: "Emoji (ej: 🥃)" },
              { key: "label", label: "Nombre (ES) *" },
              { key: newCatForm.type === "drink" ? "label_en" : "label_es", label: newCatForm.type === "drink" ? "Nombre (EN)" : "Nombre alternativo" },
            ].map(f => (
              <div key={f.key} style={{ marginBottom: 12 }}>
                <label style={{ display: "block", fontSize: 11, color: "#6b7280", fontWeight: 500, marginBottom: 4 }}>{f.label}</label>
                <input
                  value={newCatForm[f.key] || ""}
                  onChange={e => setNewCatForm(prev => ({ ...prev, [f.key]: e.target.value }))}
                  style={{ width: "100%", border: "1px solid #e5e7eb", borderRadius: 8, padding: "8px 12px", fontSize: 13, boxSizing: "border-box", background: "#fff" }}
                />
              </div>
            ))}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16 }}>
              <button onClick={() => setNewCatForm(null)} style={{ padding: "8px 16px", borderRadius: 8, border: "1px solid #e5e7eb", background: "#fff", fontSize: 13, cursor: "pointer" }}>Cancelar</button>
              <button
                onClick={() => { if (!newCatForm.label?.trim()) return alert("Nombre requerido"); addCategory(newCatForm.type, newCatForm); }}
                style={{ padding: "8px 16px", borderRadius: 8, border: "none", background: "#111827", color: "#fff", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
                Crear categoría
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ConciergePanel({ onLogout, currentUser, panelMode }) {

  const [kickoffs, setKickoffs] = useState([]);
  const [selectedKickoffForLink, setSelectedKickoffForLink] = useState(null);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [bulkLoading, setBulkLoading] = useState(false);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [conciergeFilter, setConciergeFilter] = useState("all");
  const [filterCity, setFilterCity] = useState("all");
  const [filterProps, setFilterProps] = useState(new Set()); // multi-select property filter

  const [selectedForSummary, setSelectedForSummary] = useState(null);
  const [infoPopup, setInfoPopup] = useState(null); // { title, text } for diet/passport popups
  const [selectedForEdit, setSelectedForEdit] = useState(null);
  const [selectedForDelete, setSelectedForDelete] = useState(null);
  const [rowLoadingId, setRowLoadingId] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [showPapelera, setShowPapelera] = useState(false);
const [clientTypePickerOpen, setClientTypePickerOpen] = useState(false);
const [pendingLinkKind, setPendingLinkKind] = useState(null); // "catalog" | "questionnaire" | "feedback"
const [feedbackPickerOpen, setFeedbackPickerOpen] = useState(false);
const [ratingModalKickoff, setRatingModalKickoff] = useState(null); // kickoff pending rating before link is shared
const [portalLang, setPortalLang] = useState(() => {
  try { return localStorage.getItem("compass_portal_lang") || "en"; } catch { return "en"; }
}); // language for client-facing links
const [createModalOpen, setCreateModalOpen] = useState(false);
const [openMenuId, setOpenMenuId] = useState(null); // row actions dropdown
const [showRatings, setShowRatings] = useState(false); // ratings summary panel
const [qbRowLoading, setQbRowLoading] = useState(null); // kickoff id while QB estimate is creating
  const normalizeId = (obj) =>
  obj?.id || obj?.kickoffId || obj?.ID || obj?._id || "";

const loadKickoffs = async (forceRefresh = false) => {
  setLoading(true);
  setLoadError("");

  try {
    const data = await fetchKickoffsFromSheet({ forceRefresh });

    const arr = (data || []).map((k, idx) => {
      const id = normalizeId(k);
      const safeId = String(id || `row-${idx}`);

      const parseJsonArr = (v) => {
        if (Array.isArray(v)) return v;
        if (typeof v === "string" && v.trim().startsWith("[")) {
          try { return JSON.parse(v) || []; } catch { return []; }
        }
        return [];
      };

      const cart    = parseJsonArr(k?.cart    ?? k?.Cart    ?? k?.itinerary ?? []);
      const dayMeta = parseJsonArr(k?.dayMeta ?? k?.day_meta ?? []);

      return {
        ...k,
        id: safeId,
        createdAt: k?.createdAt || k?.CreatedAt || k?.timestamp || new Date().toISOString(),
        city: normalizeCityList(k?.city),
        checkInCity: normalizeCityList(k?.checkInCity),
        clientType: String(k?.clientType || "").toLowerCase().includes("2") ? 2 : 1,
        guestContact: String(
          k?.guestContact || k?.GuestContact || k?.guest_contact ||
          k?.contact || k?.Contact || k?.contacto || k?.Contacto || ""
        ).trim(),
        assignedConcierge: String(k?.assignedConcierge || k?.AssignedConcierge || k?.concierge || "").trim(),
        cart,
        dayMeta,
      };
    });

    const SPECIAL_IDS = /^(marketing_v\d|handoffs_v\d|finance_reservations_v\d|handoff_|slack_|__kpi|qb_tok|__sys|_internal)/;
    const filtered = arr.filter(k => {
      if (SPECIAL_IDS.test(k.id)) return false;
      if (!k.guestName?.trim() && !k.tripName?.trim()) return false;
      return panelMode === "clientes-checkin"
        ? k.panelContext === "checkin"
        : panelMode === "clientes-bodas"
          ? k.panelContext === "bodas"
          : (k.panelContext !== "checkin" && k.panelContext !== "bodas");
    });
    setKickoffs(filtered);

    setSelectedKickoffForLink((prev) => {
  if (!prev) return null;
  const stillExists = filtered.find((x) => x.id === prev.id);
  return stillExists || null;
});
  } catch (err) {
    console.error("LOAD KICKOFFS ERROR:", err);
    setLoadError(err?.message || String(err) || "Error cargando kick-offs");
  } finally {
    setLoading(false);
  }
};


  useEffect(() => {
    loadKickoffs();
  }, []);

  // Auto-open kickoff from URL param (e.g. coming from handoffs.html link)
  useEffect(() => {
    const kid = new URLSearchParams(window.location.search).get("kickoffId");
    if (!kid || !kickoffs.length) return;
    const found = kickoffs.find(k => k.id === kid);
    if (found) setSelectedForSummary(found);
  }, [kickoffs]);

  // After creating a new client, store the kickoff here so we can show both links
  const [newClientKickoff, setNewClientKickoff] = useState(null);
  const _creatingRef = React.useRef(false);

  // ── Check-in price catalog (clientes-checkin only) ──────────────────────
  const [showCheckinCatalog, setShowCheckinCatalog] = useState(false);

  // ── HubSpot catalog search (clientes-checkin only) ───────────────────────
  const [showHSSearch, setShowHSSearch] = useState(false);
  const [hsQuery, setHsQuery] = useState("");
  const [hsResults, setHsResults] = useState([]);
  const [hsLoading, setHsLoading] = useState(false);
  const [hsSelected, setHsSelected] = useState(null);
  const [hsCatalogLink, setHsCatalogLink] = useState("");
  const [hsCreating, setHsCreating] = useState(false);
  const [hsTier, setHsTier] = useState(1);
  const hsSearchTimer = React.useRef(null);

  const hsSearch = (q) => {
    setHsQuery(q);
    setHsSelected(null);
    setHsCatalogLink("");
    clearTimeout(hsSearchTimer.current);
    if (!q.trim()) { setHsResults([]); return; }
    hsSearchTimer.current = setTimeout(async () => {
      setHsLoading(true);
      try {
        const r = await fetch("/api/hubspot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "search_contacts", data: { query: q.trim() } }),
        });
        const json = await r.json();
        setHsResults(json.results || []);
      } catch { setHsResults([]); }
      finally { setHsLoading(false); }
    }, 350);
  };

  const hsCreateLink = async (contact) => {
    setHsSelected(contact);
    setHsCreating(true);
    setHsCatalogLink("");
    try {
      const id = `ko_hs_${contact.id}_${Date.now()}`;
      const nameParts = (contact.name || "").split(" ");
      await saveKickoffToSheet({
        id,
        guestName: contact.name,
        email: contact.email,
        guestEmail: contact.email,
        guestContact: contact.phone,
        city: contact.city ? detectCityCode(contact.city) : "",
        tripName: contact.name,
        clientType: hsTier,
        assignedConcierge: "",
        assignedConciergeName: "",
        createdAt: new Date().toISOString(),
        status: "new",
        conciergeSummary: "",
        internalNotes: "",
        cart: [],
        panelContext: "checkin",
        welcomePdfUrl: "https://drive.google.com/file/d/1-FMeJcmJUVz-9ULTXt6-7eIi_lGa0Y2X/view?usp=sharing",
        preTripContent: portalLang === "es" ? DEFAULT_PRE_TRIP_ES : DEFAULT_PRE_TRIP,
      });
      const link = buildCatalogLink({ id }, hsTier, portalLang);
      setHsCatalogLink(link);
      loadKickoffs(true);
    } catch (e) {
      alert("Error creando kickoff: " + (e?.message || e));
    } finally {
      setHsCreating(false);
    }
  };

  const handleCreateAndOpenLink = async (form) => {
    if (_creatingRef.current) return;

    // Duplicate guard: block if same guestName was created in the last 5 min
    const fiveMinAgo = Date.now() - 5 * 60 * 1000;
    const duplicate = kickoffs.find(k =>
      k.guestName?.trim().toLowerCase() === form.guestName?.trim().toLowerCase() &&
      new Date(k.createdAt).getTime() > fiveMinAgo
    );
    if (duplicate) {
      if (!window.confirm(`Ya existe "${form.guestName}" creado hace menos de 5 minutos (ID: ${duplicate.id}).\n\n¿Crear de todas formas?`)) return;
    }

    _creatingRef.current = true;
    try {
    const {
      guestName,
      email,
      tripName,
      guestContact,
      city,
      concierge: assignedConciergeName,
      conciergeEmail: assignedConciergeEmail,
      clientType,
    } = form;

    const kickoffId = `ko_${Date.now()}_${Math.floor(Math.random() * 10000)}`;

    const created = await saveKickoffToSheet({
      id: kickoffId,
      guestName,
      email,
      guestEmail: email,
      tripName,
      guestContact,
      city,
      clientType,
      assignedConcierge: assignedConciergeName,
      assignedConciergeName,
      assignedConciergeEmail,
      createdAt: new Date().toISOString(),
      status: "new",
      conciergeSummary: "",
      internalNotes: "",
      cart: [],
      welcomePdfUrl: "https://drive.google.com/file/d/1-FMeJcmJUVz-9ULTXt6-7eIi_lGa0Y2X/view?usp=sharing",
      preTripContent: portalLang === "es" ? DEFAULT_PRE_TRIP_ES : DEFAULT_PRE_TRIP,
      ...(panelMode === "clientes-checkin" ? { panelContext: "checkin" } : panelMode === "clientes-bodas" ? { panelContext: "bodas" } : {}),
    });

    const kickoff = {
      ...created,
      id: created?.id || kickoffId,
      guestName, email, tripName, guestContact, city, clientType,
      assignedConcierge: assignedConciergeName,
      assignedConciergeName, assignedConciergeEmail,
    };

    setKickoffs((prev) => [kickoff, ...(prev || [])]);
    setSelectedKickoffForLink(kickoff);

    // Fire-and-forget: create contact + deal in HubSpot for the new kickoff
    (async () => {
      try {
        const nameParts = (guestName || "").trim().split(/\s+/);
        const hsEmail = email || `${kickoffId}@no-email.two.travel`;
        const contactRes = await fetch("/api/hubspot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "upsert_contact",
            data: {
              email: hsEmail,
              firstName: nameParts[0] || guestName,
              lastName: nameParts.slice(1).join(" ") || "",
              phone: guestContact || "",
              status: "NEW",
              destination: city || "",
              agent: assignedConciergeName || "",
            },
          }),
        });
        const contactData = await contactRes.json().catch(() => ({}));
        await fetch("/api/hubspot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "upsert_deal",
            data: {
              dealName: tripName || guestName,
              stage: "warm",
              destination: city || "",
              agentName: assignedConciergeName || "",
              contactId: contactData.contactId,
            },
          }),
        });
      } catch {}
    })();

    // ⚠ Capture BEFORE clearing state — React batches don't apply mid-function
    const linkKind = pendingLinkKind;
    setCreateModalOpen(false);
    setPendingLinkKind(null);

    // If triggered from a specific link button, open just that link
    if (linkKind && linkKind !== "both") {
      const link =
        linkKind === "questionnaire"
          ? buildQuestionnaireLink(kickoff, clientType, portalLang)
          : linkKind === "feedback"
          ? buildFeedbackLink(kickoff, clientType, portalLang)
          : buildCatalogLink(kickoff, clientType, portalLang);
      try { await navigator.clipboard.writeText(link); } catch {}
      window.open(link, "_blank", "noopener,noreferrer");
    } else {
      // Default: show both links modal
      setNewClientKickoff(kickoff);
    }
    } finally {
      _creatingRef.current = false;
    }
  };

  // Use fixed concierge list for the filter dropdown
  const conciergeOptions = useMemo(() => {
    return ["all", ...CONCIERGE_LIST.filter(c=>!c.hidden).map((c) => c.name)];
  }, []);

  const propertyOptions = useMemo(() => {
    const seen = new Set();
    kickoffs.forEach(k => {
      const n = String(k.accommodationName || "").trim();
      if (n) seen.add(n);
    });
    return [...seen].sort();
  }, [kickoffs]);

  const togglePropFilter = (name) => {
    setFilterProps(prev => {
      const next = new Set(prev);
      next.has(name) ? next.delete(name) : next.add(name);
      return next;
    });
  };

  const cityOptions = useMemo(() => {
    const FULL_TO_CODE = { CARTAGENA:"CTG", MEDELLÍN:"MDE", MEDELLIN:"MDE", "CIUDAD DE MÉXICO":"CDMX", "CIUDAD DE MEXICO":"CDMX", "MEXICO CITY":"CDMX", CDMX:"CDMX", TULUM:"TUL", "LOS CABOS":"CAB", CABOS:"CAB", CAB:"CAB", BOGOTÁ:"BOG", BOGOTA:"BOG", CALI:"CLO" };
    const LATAM = ["CTG","MDE","CDMX","TUL","CAB","BOG","CLO"];
    const LATAM_SET = new Set(LATAM);
    const seen = new Map(); // code → count
    kickoffs.forEach(k => {
      String(k.city || "").split(",").map(c => c.trim().toUpperCase()).filter(Boolean).forEach(raw => {
        const code = FULL_TO_CODE[raw] || raw;
        if (code) seen.set(code, (seen.get(code) || 0) + 1);
      });
    });
    const latam = LATAM.filter(c => seen.has(c));
    return ["all", ...latam];
  }, [kickoffs]);

  const toggleSelect = (id) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const toggleSelectAll = (filtered) => {
    if (selectedIds.size === filtered.length && filtered.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filtered.map(k => k.id)));
    }
  };

  const bulkArchive = async () => {
    if (!selectedIds.size) return;
    setBulkLoading(true);
    try {
      await Promise.all([...selectedIds].map(id => updateKickoffInSheet(id, { status: "done" })));
      setKickoffs(prev => prev.map(k => selectedIds.has(k.id) ? { ...k, status: "done" } : k));
      setSelectedIds(new Set());
    } catch {}
    setBulkLoading(false);
  };

  const bulkDelete = async () => {
    if (!selectedIds.size) return;
    if (!window.confirm(`¿Mover ${selectedIds.size} cliente(s) a la papelera?`)) return;
    setBulkLoading(true);
    try {
      await Promise.all([...selectedIds].map(id => deleteKickoff(id)));
      const ts = new Date().toISOString();
      setKickoffs(prev => prev.map(k => selectedIds.has(k.id) ? { ...k, deletedAt: ts } : k));
      setSelectedIds(new Set());
    } catch {}
    setBulkLoading(false);
  };

  const deletedKickoffs = useMemo(() =>
    (kickoffs || []).filter(k => k.deletedAt && !String(k.id || "").toLowerCase().startsWith("financ"))
      .sort((a, b) => new Date(b.deletedAt).getTime() - new Date(a.deletedAt).getTime()),
  [kickoffs]);

  const filteredKickoffs = useMemo(() => {
    const q = search.trim().toLowerCase();

    return (kickoffs || [])
      .filter((k) => {
        if (String(k.id || "").toLowerCase().startsWith("financ")) return false;
        if (/^(__kpi|qb_tok|__sys|_internal)/i.test(k.id || "")) return false;
        if (!k.guestName?.trim() && !k.tripName?.trim()) return false;
        if (k.deletedAt) return false;
        if (statusFilter !== "all" && k.status !== statusFilter) return false;
        if (conciergeFilter !== "all" && !String(k.assignedConcierge || "").split(",").map(s => s.trim()).includes(conciergeFilter)) return false;
        if (filterCity !== "all") {
          const FULL_TO_CODE = { CARTAGENA:"CTG", MEDELLÍN:"MDE", MEDELLIN:"MDE", "CIUDAD DE MÉXICO":"CDMX", "CIUDAD DE MEXICO":"CDMX", "MEXICO CITY":"CDMX", CDMX:"CDMX", TULUM:"TUL", "LOS CABOS":"CAB", CABOS:"CAB", CAB:"CAB", BOGOTÁ:"BOG", BOGOTA:"BOG", CALI:"CLO" };
          const codes = String(k.city || "").split(",").map(c => { const u = c.trim().toUpperCase(); return FULL_TO_CODE[u] || u; }).filter(Boolean);
          if (!codes.includes(filterCity)) return false;
        }

        if (filterProps.size > 0) {
          const name = String(k.accommodationName || "").trim();
          if (!filterProps.has(name)) return false;
        }

        if (!q) return true;
        const text = [
          k.id,
          k.guestName,
          k.tripName,
          k.assignedConcierge,
          k.conciergeSummary,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();

        return text.includes(q);
      })
      .sort((a, b) => {
        const tA = a.lastModified || a.createdAt || "";
        const tB = b.lastModified || b.createdAt || "";
        if (!tA && !tB) return 0;
        if (!tA) return 1;
        if (!tB) return -1;
        return tB.localeCompare(tA);
      });
  }, [kickoffs, search, statusFilter, conciergeFilter, filterCity, filterProps]);

  // Updates kickoff locally + in sheet but does NOT close the drawer
  const broadcastKickoffUpdate = (id, updates) => {
    try {
      const bc = new BroadcastChannel("tt_kickoffs");
      bc.postMessage({ type: "updated", id, updates });
      bc.close();
    } catch {}
  };

  const handleSilentUpdate = async (id, updates) => {
    const stamped = { ...updates, lastModified: new Date().toISOString() };
    // Update local state immediately (optimistic); bubble to front so it sorts first
    setKickoffs((prev) => {
      let updated = null;
      const rest = prev.filter((k) => {
        if (k.id !== id) return true;
        const next = { ...k, ...stamped };
        if ("guestContact" in updates && String(updates.guestContact || "").trim() === "") {
          next.guestContact = k.guestContact || "";
        }
        updated = next;
        return false;
      });
      return updated ? [updated, ...rest] : prev;
    });
    broadcastKickoffUpdate(id, stamped);
    try {
      await updateKickoffInSheet(id, stamped);
    } catch (err) {
      console.error("Silent update failed:", err);
    }
  };

  const generateHandoffsFromItinerary = async (id, updates, prevKickoff) => {
    const GAS = TASK_API_URL;
    const k = { ...(prevKickoff || {}), ...updates };
    // Parse cart: itinerary canvas items
    let cart = [];
    try {
      const raw = updates.cart ?? prevKickoff?.cart ?? [];
      cart = JSON.parse(typeof raw === "string" ? raw : JSON.stringify(raw));
    } catch {}
    if (!Array.isArray(cart)) cart = [];
    const items = cart.filter(item => item && (item.displayName || item.name || item.title));

    if (!items.length) return;

    const clientName = k.guestName || k.tripName || "";
    const dateStr    = k.arrivalDate ? k.arrivalDate.slice(0, 10) : (k._rowArrival ? k._rowArrival.slice(0, 10) : "");

    // Fetch existing handoffs and replace this client's entries (upsert = no duplicates on re-saves)
    const existingRes = await fetch(GAS, { method: "POST", body: JSON.stringify({ action: "getHandoffs", payload: {} }) });
    const existingJson = await existingRes.json().catch(() => ({ data: [] }));
    const existing = (existingJson.data || []).filter(h => h.client !== clientName);

    const now = new Date().toISOString();
    const newHandoffs = items.map(item => ({
      id: "hf_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
      client: clientName,
      date: dateStr,
      activity: item.displayName || item.name || item.title || "Servicio",
      pax: k.groupSize || k.pax || "",
      operator: "",
      bookingWhere: "",
      travefy: "",
      confirmation: "",
      person: k.assignedConciergeName || k.assignedConcierge || "",
      personLive: "",
      notes: [item.timeLabel || item.time || "", item.location || ""].filter(Boolean).join(" · "),
      status: "pending",
      createdAt: now,
      updatedAt: now,
    }));

    await fetch(GAS, { method: "POST", body: JSON.stringify({ action: "saveHandoffs", payload: { handoffs: [...existing, ...newHandoffs] } }) });
    // Monday push is manual (button in Handoffs panel after client leaves)
  };

  const handleSaveEdit = async (id, updates) => {
  try {
    setRowLoadingId(id);
    updates.lastModified = new Date().toISOString();
    await updateKickoffInSheet(id, updates);

    // Sync Handoffs when itinerary is in preview or later (create on first, update on re-saves)
    if (["sent_to_preview", "sent_to_travify", "feedback_submitted"].includes(updates.status)) {
      const prevKickoff = kickoffs.find(k => k.id === id);
      generateHandoffsFromItinerary(id, updates, prevKickoff).catch(e => console.warn("Handoff sync error:", e));
    }

    setKickoffs((prev) =>
      prev.map((k) => {
        if (k.id !== id) return k;
        const next = { ...k, ...updates };
        // Parse back stringified cart/dayMeta so local state stays as arrays
        if (typeof next.cart    === "string") { try { next.cart    = JSON.parse(next.cart);    } catch {} }
        if (typeof next.dayMeta === "string") { try { next.dayMeta = JSON.parse(next.dayMeta); } catch {} }
        return next;
      })
    );
    // Keep drawer in sync so re-opening fields shows saved values
    setSelectedForEdit(prev => {
      if (!prev || prev.id !== id) return prev;
      const next = { ...prev, ...updates };
      if (typeof next.cart    === "string") { try { next.cart    = JSON.parse(next.cart);    } catch {} }
      if (typeof next.dayMeta === "string") { try { next.dayMeta = JSON.parse(next.dayMeta); } catch {} }
      return next;
    });
    broadcastKickoffUpdate(id, updates);

  } catch (err) {
    console.error("handleSaveEdit error:", err);
    setRowLoadingId(null);
    throw err; // re-throw so handleSave can surface the error and not show false "✓ Guardado"
  }
  setRowLoadingId(null);
};

  const handleConfirmDelete = async () => {
  if (!selectedForDelete) return;
  const id = selectedForDelete.id;

  try {
    setDeleting(true);
    await deleteKickoff(id);

    const ts = new Date().toISOString();
    setKickoffs((prev) => prev.map(k => k.id === id ? { ...k, deletedAt: ts } : k));
    setSelectedKickoffForLink((curr) => (curr?.id === id ? null : curr));
    setSelectedForDelete(null);
  } catch (err) {
    console.error(err);
    alert("No se pudo mover el kick-off a la papelera.\n" + (err?.message || String(err)));
  } finally {
    setDeleting(false);
  }
};

  const cp = {
    es: {
      subtitle: "Kickoffs, itinerarios, PDFs y catálogo de servicios",
      refresh: "Refrescar", refreshing: "Actualizando...",
      search: "Buscar por huésped, viaje, ID...",
      filterStatus: "Estado:", filterConcierge: "Concierge:",
      all: "Todos",
      colGuest: "Huésped", colTrip: "Viaje", colType: "Tier",
      colContact: "Contacto", colCreated: "Creado",
      colConcierge: "Concierge", colCity: "Ciudad", colStatus: "Estado", colMeetings: "Reuniones", colFlights: "Vuelos", colNotes: "Notas", colActions: "Acciones",
      loading: "Cargando kick-offs...",
      empty: "No hay kick-offs que coincidan con el filtro.",
      linkCatalog: "Link catálogo", linkFeedback: "Link feedback",
    },
    en: {
      subtitle: "Kickoffs, itineraries, PDFs and service catalog",
      refresh: "Refresh", refreshing: "Refreshing...",
      search: "Search by guest, trip, ID...",
      filterStatus: "Status:", filterConcierge: "Concierge:",
      all: "All",
      colGuest: "Guest", colTrip: "Trip", colType: "Tier",
      colContact: "Contact", colCreated: "Created",
      colConcierge: "Concierge", colCity: "City", colStatus: "Status", colMeetings: "Meetings", colFlights: "Flights", colNotes: "Notes", colActions: "Actions",
      loading: "Loading kick-offs...",
      empty: "No kick-offs match the current filter.",
      linkCatalog: "Catalog link", linkFeedback: "Feedback link",
    },
  }[portalLang];

  return (
    <div style={{minHeight:"100vh",background:"var(--bg)",display:"flex",flexDirection:"column"}}>
      <header className="tt-topbar">
        <div style={{display:"flex",alignItems:"center",gap:12}}>
          <span style={{fontSize:13,fontWeight:600,color:"var(--text-1)"}}>{panelMode === "clientes-checkin" ? "Clientes Check-In" : panelMode === "clientes-bodas" ? "Clientes Bodas" : "Compass"}</span>
          <span style={{fontSize:11,color:"var(--text-3)",fontWeight:400}}>{panelMode === "clientes-checkin" ? (portalLang === "es" ? "Pre check-in y seguimiento de huéspedes" : "Pre check-in and guest follow-up") : panelMode === "clientes-bodas" ? (portalLang === "es" ? "Pre check-in y seguimiento para bodas" : "Pre check-in and wedding follow-up") : cp.subtitle}</span>
        </div>
        <div style={{display:"flex",alignItems:"center",gap:10}}>

  {panelMode === "clientes-checkin" && (
    <button
      className="tt-btn-ghost"
      style={{gap:5,display:"flex",alignItems:"center"}}
      onClick={() => { setShowHSSearch(true); setHsQuery(""); setHsResults([]); setHsSelected(null); setHsCatalogLink(""); setHsTier(1); }}
      title="Buscar cliente en HubSpot y generar link de catálogo"
    >
      🔍 Buscar en HubSpot
    </button>
  )}

  <a
    href="/?mode=reuniones"
    className="tt-btn-ghost"
    title="CRM de llamadas y reuniones"
  >
    📅 Reuniones
  </a>

  <a
    href="/book-admin.html"
    className="tt-btn-ghost"
    title="Gestionar calendarios de booking"
  >
    🗓 Calendarios
  </a>

  {currentUser?.email && (() => {
    const slug = currentUser.email.split("@")[0].toLowerCase();
    return (
      <a href={`/book-admin.html?c=${slug}`} className="tt-btn-ghost" title="Mi perfil">
        👤 Mi perfil
      </a>
    );
  })()}

  <button
    type="button"
    onClick={() => setPortalLang(l => { const next = l === "en" ? "es" : "en"; try { localStorage.setItem("compass_portal_lang", next); } catch {} return next; })}
    className="tt-btn-ghost"
    title="Idioma del catálogo que verá el cliente"
  >
    {portalLang === "en" ? "EN" : "ES"}
  </button>

  <button
    onClick={() => loadKickoffs(true)}
    disabled={loading}
    className="tt-btn-ghost"
    style={{display:"flex",alignItems:"center",gap:6,opacity:loading?.6:1}}
  >
    <RefreshCcw className="w-3.5 h-3.5" />
    {loading ? "Actualizando…" : "Refrescar"}
  </button>

  {(panelMode === "clientes-checkin" || panelMode === "clientes-bodas") && currentUser?.role !== "junior" && (<>
  <button
    type="button"
    onClick={() => window.open('/handoffs.html', '_blank')}
    className="tt-btn-ghost"
    title="Abrir tablero de reservaciones y servicios"
  >
    📊 Reservaciones
  </button>
  <button
    type="button"
    onClick={() => setShowCheckinCatalog(true)}
    className="tt-btn-ghost"
    title="Editar precios del catálogo para clientes check-in individuales"
  >
    📋 Catálogo Check-In
  </button>
  </>)}

  {currentUser?.role !== "junior" && (
  <button
    type="button"
    onClick={() => { setPendingLinkKind("both"); setCreateModalOpen(true); }}
    className="tt-btn-primary"
  >
    + Nuevo cliente
  </button>
  )}

  <a
    href="/menu.html"
    className="tt-btn-ghost"
    title="Menú principal"
  >
    Menu
  </a>

  {currentUser && (
    <div style={{display:"flex",alignItems:"center",gap:8,paddingLeft:8,borderLeft:"1px solid var(--border)"}}>
      <span style={{fontSize:11,color:"var(--text-3)"}}>{currentUser.name}</span>
      <button onClick={onLogout} style={{fontSize:11,color:"var(--text-3)",background:"none",border:"none",cursor:"pointer"}} title="Cerrar sesión">
        Salir
      </button>
    </div>
  )}

</div>
      </header>

      <main style={{flex:1,maxWidth:1680,width:"100%",margin:"0 auto",padding:"16px 24px",display:"flex",flexDirection:"column",gap:12}}>
        <div style={{display:"flex",flexWrap:"wrap",gap:10,alignItems:"center",justifyContent:"space-between"}}>
          <div style={{position:"relative",width:260}}>
            <Search style={{width:14,height:14,color:"var(--text-3)",position:"absolute",left:9,top:"50%",transform:"translateY(-50%)"}} />
            <input
              style={{width:"100%",paddingLeft:30,paddingRight:10,paddingTop:7,paddingBottom:7,border:"1px solid var(--border)",borderRadius:"var(--radius-sm)",fontSize:12.5,background:"var(--surface)",boxSizing:"border-box"}}
              placeholder={cp.search}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div style={{display:"flex",flexWrap:"wrap",alignItems:"center",gap:8}}>
            <select
              style={{border:"1px solid var(--border)",borderRadius:"var(--radius-sm)",padding:"5px 9px",fontSize:12,background:"var(--surface)"}}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">Todos los estados</option>
              <option value="new">{statusLabel("new", portalLang)}</option>
              <option value="active">{statusLabel("active", portalLang)}</option>
              <option value="client_submitted">{statusLabel("client_submitted", portalLang)}</option>
              <option value="concierge_editing">{statusLabel("concierge_editing", portalLang)}</option>
              <option value="sent_to_preview">{statusLabel("sent_to_preview", portalLang)}</option>
              <option value="sent_to_travify">{statusLabel("sent_to_travify", portalLang)}</option>
              <option value="feedback_submitted">{statusLabel("feedback_submitted", portalLang)}</option>
              <option value="done">{statusLabel("done", portalLang)}</option>
            </select>

            {conciergeOptions.length > 1 && (
              <div style={{display:"flex",alignItems:"center",gap:4,flexWrap:"wrap"}}>
                {conciergeOptions.map((c) => {
                  const found = CONCIERGE_LIST.find(x => x.name === c);
                  const label = c === "all" ? "Todos" : (found?.name.split(" ")[0] || c);
                  const active = conciergeFilter === c;
                  return (
                    <button
                      key={c}
                      onClick={() => setConciergeFilter(c)}
                      className={`tt-pill${active ? " active" : ""}`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}

            {cityOptions.length > 2 && (
              <div style={{display:"flex",alignItems:"center",gap:4,flexWrap:"wrap"}}>
                {cityOptions.map((code) => {
                  const toTitle = s => s.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
                  const label = code === "all" ? "Todas las ciudades" : (CITY_NAMES[code] || toTitle(code));
                  const active = filterCity === code;
                  const CITY_COLORS = { CTG:"#dbeafe", MDE:"#dcfce7", CDMX:"#ffedd5", TUL:"#ccfbf1", CAB:"#fce7f3", BOG:"#f3e8ff", CLO:"#fef9c3" };
                  const CITY_TEXT   = { CTG:"#1d4ed8", MDE:"#16a34a", CDMX:"#ea580c", TUL:"#0f766e", CAB:"#9d174d", BOG:"#7c3aed", CLO:"#854d0e" };
                  return (
                    <button
                      key={code}
                      onClick={() => setFilterCity(code)}
                      className={`tt-pill${active ? " active" : ""}`}
                      style={active && code !== "all" ? { background: CITY_COLORS[code] || undefined, color: CITY_TEXT[code] || undefined, borderColor: CITY_TEXT[code] || undefined } : {}}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}

          </div>
        </div>

        {/* ── Papelera toggle ── */}
        {deletedKickoffs.length > 0 && (
          <button
            onClick={() => setShowPapelera(v => !v)}
            style={{fontSize:11.5,fontWeight:500,color:"#6B7280",background:"none",border:"none",cursor:"pointer",padding:"2px 0",alignSelf:"flex-start"}}
          >
            🗑 {showPapelera ? "Ocultar papelera" : `Papelera (${deletedKickoffs.length})`}
          </button>
        )}

        {/* ── Papelera view ── */}
        {showPapelera && deletedKickoffs.length > 0 && (
          <div className="tt-card" style={{padding:"12px 16px",background:"#FEF2F2",border:"1px solid #FECACA"}}>
            <p style={{fontSize:11.5,fontWeight:600,color:"#9CA3AF",marginBottom:10,letterSpacing:"0.05em",textTransform:"uppercase"}}>Papelera</p>
            <div style={{display:"flex",flexDirection:"column",gap:6}}>
              {deletedKickoffs.map(k => (
                <div key={k.id} style={{display:"flex",alignItems:"center",gap:10,padding:"8px 10px",background:"#fff",borderRadius:"var(--radius-sm)",border:"1px solid #FECACA"}}>
                  <div style={{flex:1,minWidth:0}}>
                    <span style={{fontSize:12.5,fontWeight:500,color:"#374151"}}>{k.guestName || "Sin nombre"}</span>
                    {k.tripName && <span style={{fontSize:11.5,color:"#9CA3AF",marginLeft:8}}>{k.tripName}</span>}
                    <span style={{fontSize:10.5,color:"#D1D5DB",marginLeft:8}}>
                      {new Date(k.deletedAt).toLocaleDateString("es-CO", {day:"2-digit",month:"short"})}
                    </span>
                  </div>
                  <button
                    onClick={async () => {
                      try {
                        await restoreKickoff(k.id);
                        setKickoffs(prev => prev.map(x => x.id === k.id ? { ...x, deletedAt: null } : x));
                      } catch { alert("No se pudo restaurar."); }
                    }}
                    style={{fontSize:11,padding:"3px 9px",borderRadius:"var(--radius-sm)",border:"1px solid #D1D5DB",background:"#fff",color:"#374151",cursor:"pointer",whiteSpace:"nowrap"}}
                  >
                    Restaurar
                  </button>
                  <button
                    onClick={async () => {
                      if (!window.confirm(`¿Eliminar definitivamente a "${k.guestName || k.id}"? Esta acción no se puede deshacer.`)) return;
                      try {
                        await permanentDeleteKickoff(k.id);
                        setKickoffs(prev => prev.filter(x => x.id !== k.id));
                      } catch { alert("No se pudo eliminar."); }
                    }}
                    style={{fontSize:11,padding:"3px 9px",borderRadius:"var(--radius-sm)",border:"1px solid #FECACA",background:"#FEF2F2",color:"#DC2626",cursor:"pointer",whiteSpace:"nowrap"}}
                  >
                    Eliminar
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── Ratings summary toggle ── */}
        <div>
          <button
            onClick={() => setShowRatings(v => !v)}
            style={{fontSize:11.5,fontWeight:500,color:"#D97706",background:"none",border:"none",cursor:"pointer",padding:"2px 0"}}
          >
            {showRatings ? "Ocultar ratings" : "Ver ratings"}
          </button>

          {showRatings && (() => {
            // Get best available rating per kickoff: avg of cityRatings, or conciergeRating
            const getRating = (k) => {
              try {
                const cr = (()=>{ try { return JSON.parse(k.cityRatings||"[]"); } catch { return []; } })().filter(r => Number(r.rating) > 0);
                if (cr.length) return cr.reduce((s, r) => s + Math.min(5, Math.max(0, Number(r.rating)||0)), 0) / cr.length;
              } catch {}
              return Math.min(5, Math.max(0, Number(k.conciergeRating) || 0));
            };
            const rated = kickoffs.filter(k => getRating(k) > 0);
            const total = rated.length;
            const avg   = total ? (rated.reduce((s, k) => s + getRating(k), 0) / total).toFixed(1) : "—";

            // Group by concierge, splitting multi-city ratings by position
            // Supports both city codes (CTG) and full names (Cartagena) in cityRatings
            const CITY_CODE_TO_NAME = { CTG:"cartagena", MDE:"medellín", CDMX:"ciudad de méxico", TUL:"tulum", BOG:"bogotá" };
            const normCity = (v) => {
              const u = String(v || "").trim().toUpperCase();
              return (CITY_CODE_TO_NAME[u] || u.toLowerCase()); // normalise to lowercase full name
            };
            const byC = {};
            const addToByC = (name, rating) => {
              const key = (name || "Sin asignar").trim();
              if (!byC[key]) byC[key] = [];
              byC[key].push(Math.min(5, Math.max(0, Number(rating) || 0)));
            };
            rated.forEach(k => {
              const concierges = String(k.assignedConcierge || k.assignedConciergeName || "")
                .split(",").map(s => s.trim()).filter(Boolean);
              // cities normalised to lowercase full names for matching
              const cities = String(k.city || "").split(",").map(s => normCity(s)).filter(Boolean);
              let cityRatingsArr = [];
              try { cityRatingsArr = JSON.parse(k.cityRatings || "[]").filter(r => Number(r.rating) > 0); } catch {}

              if (cityRatingsArr.length > 0 && concierges.length > 1) {
                cityRatingsArr.forEach(cr => {
                  const crNorm = normCity(cr.city);
                  const cityIdx = cities.indexOf(crNorm);
                  const concierge = concierges[cityIdx >= 0 ? cityIdx : 0] || concierges[0];
                  addToByC(concierge, cr.rating);
                });
              } else if (cityRatingsArr.length > 0) {
                const name = concierges[0] || "Sin asignar";
                cityRatingsArr.forEach(cr => addToByC(name, cr.rating));
              } else {
                addToByC(concierges[0] || "Sin asignar", k.conciergeRating);
              }
            });
            const conciergeRows = Object.entries(byC)
              .map(([name, ratings]) => ({
                name,
                count: ratings.length,
                avg: (ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(1),
                dist: [1,2,3,4,5].map(n => ratings.filter(r => Math.round(r) === n).length),
              }))
              .sort((a, b) => b.avg - a.avg);

            return (
              <div className="tt-card" style={{marginTop:8,padding:16}}>
                <div className="flex items-center gap-4 mb-4 flex-wrap">
                  <div className="text-center">
                    <div className="text-3xl font-bold text-amber-500">{avg}</div>
                    <div className="text-[10px] text-neutral-500 mt-0.5">Promedio global</div>
                  </div>
                  <div className="text-center">
                    <div className="text-2xl font-bold text-neutral-700">{total}</div>
                    <div className="text-[10px] text-neutral-500 mt-0.5">Trips calificados</div>
                  </div>
                  <div className="flex-1 min-w-[180px]">
                    {[5,4,3,2,1].map(n => {
                      const cnt = rated.filter(k => Math.round(getRating(k)) === n).length;
                      const pct = total ? Math.round((cnt / total) * 100) : 0;
                      return (
                        <div key={n} className="flex items-center gap-2 mb-0.5">
                          <span className="text-[10px] w-3 text-right text-neutral-500">{n}</span>
                          <div className="flex-1 h-1.5 bg-neutral-100 rounded-full overflow-hidden">
                            <div className="h-full bg-amber-400 rounded-full" style={{ width: `${pct}%` }} />
                          </div>
                          <span className="text-[10px] text-neutral-400 w-6">{cnt}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {conciergeRows.length > 0 && (
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-[10px] text-neutral-400 uppercase border-b border-neutral-100">
                        <th className="text-left pb-1 font-medium">Concierge</th>
                        <th className="text-center pb-1 font-medium">Trips</th>
                        <th className="text-center pb-1 font-medium">Promedio</th>
                        <th className="text-left pb-1 font-medium pl-3">Distribución</th>
                      </tr>
                    </thead>
                    <tbody>
                      {conciergeRows.map(row => (
                        <tr key={row.name} className="border-b border-neutral-50 last:border-0">
                          <td className="py-1.5 text-neutral-700 font-medium">{row.name.split(" ").slice(0,2).join(" ")}</td>
                          <td className="py-1.5 text-center text-neutral-500">{row.count}</td>
                          <td className="py-1.5 text-center font-bold text-amber-500">{row.avg} ⭐</td>
                          <td className="py-1.5 pl-3 flex gap-0.5 items-end h-6">
                            {row.dist.map((cnt, i) => {
                              const h = row.count ? Math.round((cnt / row.count) * 20) + 2 : 2;
                              return <div key={i} style={{ height: h }} className="w-2.5 bg-amber-300 rounded-sm" title={`${i+1}★: ${cnt}`} />;
                            })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            );
          })()}
        </div>

        {loadError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {loadError}
          </div>
        )}

        {/* Bulk action bar */}
        {selectedIds.size > 0 && (
          <div style={{display:"flex",alignItems:"center",gap:10,background:"#111",color:"#fff",borderRadius:"var(--radius-md)",padding:"8px 16px"}}>
            <span style={{fontSize:12,fontWeight:500,flex:1}}>{selectedIds.size} cliente{selectedIds.size !== 1 ? "s" : ""} seleccionado{selectedIds.size !== 1 ? "s" : ""}</span>
            <button onClick={bulkArchive} disabled={bulkLoading}
              style={{fontSize:11.5,padding:"4px 10px",borderRadius:"var(--radius-sm)",border:"none",background:"rgba(255,255,255,.12)",color:"#fff",cursor:"pointer",opacity:bulkLoading?.5:1}}>
              {bulkLoading ? "…" : "Marcar cerrados"}
            </button>
            <button onClick={bulkDelete} disabled={bulkLoading}
              style={{fontSize:11.5,padding:"4px 10px",borderRadius:"var(--radius-sm)",border:"none",background:"#DC2626",color:"#fff",cursor:"pointer",opacity:bulkLoading?.5:1}}>
              {bulkLoading ? "…" : "Eliminar"}
            </button>
            <button onClick={() => setSelectedIds(new Set())}
              style={{fontSize:11.5,color:"rgba(255,255,255,.5)",background:"none",border:"none",cursor:"pointer",marginLeft:4}}>
              Cancelar
            </button>
          </div>
        )}

        <div className="tt-card" style={{overflow:"hidden"}}>
          <div style={{overflowX:"auto"}}>
            <table className="tt-table" style={{minWidth:"100%"}}>
              <thead>
                <tr>
                  <th style={{width:36,padding:"8px 12px"}}>
                    <input type="checkbox"
                      checked={selectedIds.size > 0 && selectedIds.size === filteredKickoffs.length}
                      ref={el => { if (el) el.indeterminate = selectedIds.size > 0 && selectedIds.size < filteredKickoffs.length; }}
                      onChange={() => toggleSelectAll(filteredKickoffs)}
                      style={{width:13,height:13,cursor:"pointer"}}
                    />
                  </th>
                  {["ID", cp.colGuest, cp.colTrip, cp.colType, cp.colContact, cp.colCreated, cp.colConcierge, cp.colCity, cp.colStatus, cp.colMeetings, cp.colFlights, cp.colNotes].map(h => (
                    <th key={h} style={{textAlign:"left"}}>{h}</th>
                  ))}
                  <th style={{textAlign:"right"}}>{cp.colActions}</th>
                </tr>
              </thead>
              <tbody>
                {loading && filteredKickoffs.length === 0 && (
                  <tr>
                    <td colSpan={13} style={{textAlign:"center",padding:"32px 16px",color:"var(--text-3)"}}>
                      {cp.loading}
                    </td>
                  </tr>
                )}

                {!loading && filteredKickoffs.length === 0 && (
                  <tr>
                    <td colSpan={12} style={{textAlign:"center",padding:"32px 16px",color:"var(--text-3)"}}>
                      {cp.empty}
                    </td>
                  </tr>
                )}

                {filteredKickoffs.map((k) => (
                  <tr
                    key={k.id}
                    onClick={() => setSelectedKickoffForLink(k)}
                    style={{
                      cursor:"pointer",
                      background: selectedKickoffForLink?.id === k.id ? "var(--border-soft)" : selectedIds.has(k.id) ? "#F5F5F4" : undefined,
                    }}
                  >
                    <td style={{padding:"8px 12px",width:36}} onClick={e => e.stopPropagation()}>
                      <input type="checkbox"
                        checked={selectedIds.has(k.id)}
                        onChange={() => toggleSelect(k.id)}
                        style={{width:13,height:13,cursor:"pointer"}}
                      />
                    </td>

                    <td style={{fontFamily:"monospace",fontSize:10.5,color:"var(--text-3)",maxWidth:80,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                      {k.id}
                    </td>

                    <td style={{fontWeight:500,color:"var(--text-1)"}}>
                      <div style={{display:"flex",alignItems:"center",gap:6}}>
                        {k.guestName || "Sin nombre"}
                        {(() => {
                          const created = k.created_at || k.createdAt || "";
                          if (!created) return null;
                          const hrs = (Date.now() - new Date(created).getTime()) / 3600000;
                          if (hrs > 48) return null;
                          return <span style={{fontSize:9,fontWeight:700,background:"#dcfce7",color:"#15803d",border:"1px solid #86efac",borderRadius:4,padding:"1px 5px",letterSpacing:".04em",flexShrink:0}}>NUEVO</span>;
                        })()}
                      </div>
                      <div style={{display:"flex",gap:4,marginTop:2,flexWrap:"wrap"}}>
                        {(() => {
                          let ciResps = [];
                          try { ciResps = JSON.parse(k.checkInResponses || "[]"); } catch {}
                          if (!ciResps.length) return null;
                          const groupSize = k.groupSize || k.pax || "?";
                          return (
                            <span onClick={e => { e.stopPropagation(); setInfoPopup({ title:"📋 Pre Check-in", text: ciResps.map(r => ([r.firstName, r.lastName].filter(Boolean).join(" ") || r.name || "")).filter(Boolean).join("\n") }); }}
                              style={{fontSize:9,background:"#F5F3FF",color:"#5B21B6",border:"1px solid #DDD6FE",borderRadius:3,padding:"0px 5px",cursor:"pointer",fontWeight:600}}>
                              📋 {ciResps.length}/{groupSize}
                            </span>
                          );
                        })()}
                      </div>
                    </td>
                    <td style={{color:"var(--text-2)"}}>
                      {k.tripName || <span style={{color:"var(--text-3)",fontStyle:"italic"}}>—</span>}
                    </td>

                    <td onClick={e => e.stopPropagation()}>
                      <select
                        value={String(k.clientType).includes("2") ? 2 : 1}
                        onClick={(e) => e.stopPropagation()}
                        onChange={async (e) => {
                          const newType = Number(e.target.value);
                          const rawCart = typeof k.cart === "string" ? (() => { try { return JSON.parse(k.cart); } catch { return []; } })() : (k.cart || []);
                          const updatedCart = rawCart.map((item) => {
                            const base = Number(item.base_price_cop || item.price_cop || 0);
                            const t1 = Number(item.price_tier_1 || 0);
                            const t2 = Number(item.price_tier_2 || 0);
                            if (!t1 && !t2) return item;
                            return { ...item, price_cop: newType === 2 ? (t2 || base) : (t1 || base) };
                          });
                          await updateKickoffInSheet(k.id, { clientType: newType, cart: JSON.stringify(updatedCart) });
                          setKickoffs((prev) => prev.map((item) => item.id === k.id ? { ...item, clientType: newType, cart: updatedCart } : item));
                        }}
                        style={{border:"1px solid var(--border)",borderRadius:"var(--radius-xs)",padding:"3px 7px",fontSize:11.5,background:"var(--surface)"}}
                      >
                        <option value={1}>Tier 1</option>
                        <option value={2}>Tier 2</option>
                      </select>
                    </td>
                    <td style={{color:"var(--text-2)"}}>
                      {k.guestContact || <span style={{color:"var(--text-3)",fontStyle:"italic"}}>—</span>}
                    </td>

                    <td style={{color:"var(--text-3)",whiteSpace:"nowrap"}}>
                      {formatDateTime(k.createdAt)}
                    </td>

                    <td style={{color:"var(--text-2)"}}>
                      {(() => {
                        const v = String(k.assignedConcierge || "").trim();
                        if (!v) return <span style={{color:"var(--text-3)",fontStyle:"italic"}}>—</span>;
                        const names = v.split(",").map(p => {
                          const part = p.trim();
                          if (!part) return null;
                          // Resolve phone number → name
                          const byPhone = CONCIERGE_LIST.find(c => c.phone.replace(/\D/g,"") === part.replace(/\D/g,"") && part.replace(/\D/g,"").length > 5);
                          if (byPhone) return byPhone.name;
                          // Drop pure numeric HubSpot owner IDs
                          if (/^\d+$/.test(part)) return null;
                          return part;
                        }).filter(Boolean);
                        if (!names.length) return <span style={{color:"var(--text-3)",fontStyle:"italic"}}>—</span>;
                        return (
                          <div>
                            <span>{names.join(", ")}</span>
                            {k.juniorConcierge && (
                              <div style={{marginTop:2,fontSize:9.5,color:"#6d28d9",fontWeight:500}}>Jr. grupo: {k.juniorConcierge}</div>
                            )}
                            {k.juniorBoat && (
                              <div style={{marginTop:1,fontSize:9.5,color:"#0369a1",fontWeight:500}}>Jr. bote: {k.juniorBoat}</div>
                            )}
                            {k.boatDay && (
                              <div style={{marginTop:2,fontSize:9.5,color:"#0c7c84",fontWeight:500}}>🛥 {new Date(k.boatDay+"T12:00:00").toLocaleDateString("es-CO",{day:"2-digit",month:"short"})}</div>
                            )}
                          </div>
                        );
                      })()}
                    </td>

                    <td>
                      {k.city ? (() => {
                        // Normalize: full names → code, then deduplicate, then display full name
                        const FULL_TO_CODE = { CARTAGENA:"CTG", MEDELLÍN:"MDE", MEDELLIN:"MDE", "CIUDAD DE MÉXICO":"CDMX", "CIUDAD DE MEXICO":"CDMX", "MEXICO CITY":"CDMX", CDMX:"CDMX", TULUM:"TUL", "LOS CABOS":"CAB", CABOS:"CAB", CAB:"CAB", BOGOTÁ:"BOG", BOGOTA:"BOG", CALI:"CLO" };
                        const raw = String(k.city).split(",").map(c => c.trim()).filter(Boolean);
                        const seen = new Set();
                        const codes = raw.map(c => {
                          const up = c.toUpperCase();
                          return FULL_TO_CODE[up] || (CITY_NAMES[up] ? up : up);
                        }).filter(code => { if (seen.has(code)) return false; seen.add(code); return true; });
                        const CITY_BG   = { CTG:"#dbeafe", MDE:"#dcfce7", CDMX:"#ffedd5", TUL:"#ccfbf1", BOG:"#f3e8ff", CLO:"#fef9c3" };
                        const CITY_TEXT_C = { CTG:"#1d4ed8", MDE:"#16a34a", CDMX:"#ea580c", TUL:"#0f766e", BOG:"#7c3aed", CLO:"#854d0e" };
                        return (
                          <div style={{display:"flex",flexWrap:"wrap",gap:3}}>
                            {codes.map(code => (
                              <span key={code} style={{padding:"2px 7px",borderRadius:3,background:CITY_BG[code]||"var(--border-soft)",color:CITY_TEXT_C[code]||"var(--text-2)",fontSize:10.5,fontWeight:600}}>
                                {CITY_NAMES[code] || code.toLowerCase().replace(/\b\w/g, c => c.toUpperCase())}
                              </span>
                            ))}
                          </div>
                        );
                      })() : (
                        <span style={{color:"var(--text-3)",fontStyle:"italic"}}>—</span>
                      )}
                    </td>

                    <td>
                      <StatusBadge status={k.status} lang={portalLang} />
  {(() => {
    // cityRatings takes priority; fall back to single conciergeRating
    let ratings = [];
    try { ratings = JSON.parse(k.cityRatings || "[]"); } catch {}
    ratings = ratings.filter(r => r.rating > 0);
    if (ratings.length > 0) {
      const avg = (ratings.reduce((s, r) => s + Math.min(5, Math.max(0, Number(r.rating)||0)), 0) / ratings.length).toFixed(1);
      return (
        <div className="mt-0.5 space-y-0.5">
          {ratings.map((r, i) => (
            <div key={i} className="text-[10px] text-neutral-500 leading-none">
              <span className="font-medium text-neutral-700">{r.city}</span>
              {" "}<span className="text-amber-500">{(() => { const rv = Math.min(5, Math.max(0, Number(r.rating)||0)); return "★".repeat(rv) + "☆".repeat(5-rv); })()}</span>
            </div>
          ))}
          {ratings.length > 1 && (
            <div className="text-[10px] text-amber-600 font-semibold">Prom. {avg} ★</div>
          )}
        </div>
      );
    }
    if (k.conciergeRating > 0) return (
      <div className="mt-0.5 text-[11px] text-amber-500 font-medium leading-none">
        {(() => { const r = Math.min(5, Math.max(0, Number(k.conciergeRating)||0)); return "★".repeat(r) + "☆".repeat(5-r); })()}
      </div>
    );
    return null;
  })()}
</td>

                    {/* Meetings metric */}
                    <td>
                      {(() => {
                        const mtgs = parseMeetings(k.meetingNotes);
                        if (!mtgs.length) {
                          const created = k.createdAt ? new Date(k.createdAt) : null;
                          const daysSince = created ? Math.floor((Date.now() - created) / 86400000) : null;
                          const color = daysSince === null ? "#9a9a9a" : daysSince > 10 ? "#dc2626" : daysSince > 5 ? "#d97706" : "#9a9a9a";
                          return <span style={{fontSize:11,color,cursor:"pointer"}} onClick={e => { e.stopPropagation(); window.location.href = `/?mode=reuniones&kickoffId=${k.id}`; }}>{daysSince !== null ? `${daysSince}d sin reunión` : "—"}</span>;
                        }
                        const doneMtgs = mtgs.filter(m => m.status === "done" && m.date);
                        const lastDone = doneMtgs.sort((a,b) => b.date.localeCompare(a.date))[0];
                        const nextSched = mtgs.filter(m => m.status === "scheduled" && m.date).sort((a,b) => a.date.localeCompare(b.date))[0];
                        const daysSinceLast = lastDone ? Math.floor((Date.now() - new Date(lastDone.date)) / 86400000) : null;
                        const color = daysSinceLast === null ? "#9a9a9a" : daysSinceLast > 14 ? "#dc2626" : daysSinceLast > 7 ? "#d97706" : "#16a34a";
                        return (
                          <div style={{fontSize:11,lineHeight:1.4,cursor:"pointer"}}
                            onClick={e => { e.stopPropagation(); window.location.href = `/?mode=reuniones&kickoffId=${k.id}`; }}>
                            <span style={{color:"#7c3aed",fontWeight:600,textDecoration:"underline dotted"}}>{mtgs.length} mtg{mtgs.length!==1?"s":""}</span>
                            {lastDone && <div style={{color}}>{daysSinceLast === 0 ? "hoy" : `hace ${daysSinceLast}d`}</div>}
                            {nextSched && <div style={{color:"#9a7d52"}}>📅 {nextSched.date}</div>}
                          </div>
                        );
                      })()}
                    </td>

                    {/* ── Vuelos (pre check-in) ── */}
                    <td style={{verticalAlign:"top"}}>
                      {(() => {
                        let ciResps = [];
                        try { ciResps = JSON.parse(k.checkInResponses || "[]"); } catch {}
                        const withFlights = ciResps.filter(r => r.arrivalFlight || r.departureFlight || r.arrivalDate || r.departureDate);
                        if (!withFlights.length) return <span style={{color:"var(--text-3)",fontStyle:"italic",fontSize:11}}>—</span>;
                        const text = withFlights.map(r => {
                          const name = [r.firstName, r.lastName].filter(Boolean).join(" ") || r.name || "?";
                          const arr = [r.arrivalFlight, r.arrivalDate, r.arrivalTime].filter(Boolean).join(" ");
                          const dep = [r.departureFlight, r.departureDate, r.departureTime].filter(Boolean).join(" ");
                          return `${name}\n  ✈️↓ ${arr || "—"}\n  ✈️↑ ${dep || "—"}`;
                        }).join("\n\n");
                        return (
                          <span
                            onClick={e => { e.stopPropagation(); setInfoPopup({ title:"✈️ Vuelos", text }); }}
                            style={{fontSize:9,background:"#ECFDF5",color:"#065F46",border:"1px solid #A7F3D0",borderRadius:3,padding:"0px 5px",cursor:"pointer",fontWeight:600,whiteSpace:"nowrap"}}>
                            ✈️ {withFlights.length}/{k.groupSize || k.pax || ciResps.length}
                          </span>
                        );
                      })()}
                    </td>

                    <td style={{maxWidth:180,overflow:"hidden",cursor:k.internalNotes?"pointer":"default"}}
                      onClick={k.internalNotes ? (e => { e.stopPropagation(); setInfoPopup({ title:"📝 Notas internas", text: k.internalNotes }); }) : undefined}>
                      {k.internalNotes ? (
                        <span style={{display:"-webkit-box",WebkitLineClamp:2,WebkitBoxOrient:"vertical",overflow:"hidden",fontSize:11,color:"var(--text-2)",whiteSpace:"pre-wrap",lineHeight:1.4}}>
                          {k.internalNotes}
                        </span>
                      ) : <span style={{color:"var(--text-3)",fontStyle:"italic",fontSize:11}}>—</span>}
                    </td>

                    <td style={{textAlign:"right"}} onClick={e => e.stopPropagation()}>
                      <div style={{display:"inline-flex",alignItems:"center",gap:3}}>
                        <button
                          onClick={() => setSelectedForEdit(k)}
                          title="Editar itinerario"
                          style={{display:"inline-flex",alignItems:"center",justifyContent:"center",width:30,height:30,borderRadius:8,border:"none",background:"transparent",color:"var(--text-3)",cursor:"pointer",fontSize:14,transition:"all .15s"}}
                          onMouseEnter={e=>{e.currentTarget.style.background="#F3F4F6";e.currentTarget.style.color="var(--text-1)";}}
                          onMouseLeave={e=>{e.currentTarget.style.background="transparent";e.currentTarget.style.color="var(--text-3)";}}
                        >
                          ✏️
                        </button>

                        <div style={{position:"relative"}}>
                          <button
                            onClick={() => setOpenMenuId(openMenuId === k.id ? null : k.id)}
                            title="Más acciones"
                            style={{display:"inline-flex",alignItems:"center",justifyContent:"center",width:30,height:30,borderRadius:8,border:"none",background:"transparent",color:"var(--text-3)",cursor:"pointer",fontSize:16,transition:"all .15s",fontWeight:700,letterSpacing:1}}
                            onMouseEnter={e=>{e.currentTarget.style.background="#F3F4F6";e.currentTarget.style.color="var(--text-1)";}}
                            onMouseLeave={e=>{e.currentTarget.style.background="transparent";e.currentTarget.style.color="var(--text-3)";}}
                          >
                            ···
                          </button>
                          {openMenuId === k.id && (
                            <div
                              style={{position:"absolute",right:0,top:"100%",marginTop:4,zIndex:50,background:"var(--surface)",border:"1px solid var(--border)",borderRadius:"var(--radius-md)",boxShadow:"var(--shadow-pop)",padding:"4px 0",minWidth:160}}
                              onMouseLeave={() => setOpenMenuId(null)}
                            >
                              <button onClick={() => { setOpenMenuId(null); setSelectedForSummary(k); }}
                                style={{width:"100%",textAlign:"left",padding:"8px 14px",fontSize:12,color:"var(--text-1)",background:"none",border:"none",cursor:"pointer"}}>
                                Ver resumen
                              </button>
                              <button onClick={() => { setOpenMenuId(null); setRatingModalKickoff(k); }}
                                style={{width:"100%",textAlign:"left",padding:"8px 14px",fontSize:12,color:"#92400E",background:"none",border:"none",cursor:"pointer"}}>
                                ⭐ Feedback
                              </button>
                              <button onClick={() => { setOpenMenuId(null); window.location.href = `/?mode=reuniones&kickoffId=${k.id}`; }}
                                style={{width:"100%",textAlign:"left",padding:"8px 14px",fontSize:12,color:"#7c3aed",background:"none",border:"none",cursor:"pointer"}}>
                                📅 Ir a reuniones
                              </button>
                              {(Array.isArray(k.cart) ? k.cart : (() => { try { return JSON.parse(k.cart||"[]"); } catch { return []; } })()).length > 0 && (
                                <button
                                  disabled={qbRowLoading === k.id}
                                  onClick={async () => {
                                    setOpenMenuId(null);
                                    const rawCart = Array.isArray(k.cart) ? k.cart : (() => { try { return JSON.parse(k.cart||"[]"); } catch { return []; } })();
                                    const qbItems = rawCart
                                      .filter(it => { const cat=(it.category||"").toLowerCase().replace(/\s+/g,"-"); return (it.quickbooksCode||it.qbCode) && !NO_QB.has(cat); })
                                      .map(it => ({ description:String(it.displayName||it.name||"Servicio").trim(), qty:Number(it.pax||1), unitPrice:Number(it.priceUsd??0), qbCode:String(it.quickbooksCode||it.qbCode||"").toUpperCase() }));
                                    if (!qbItems.length) { alert("No hay ítems con código QB."); return; }
                                    setQbRowLoading(k.id);
                                    try {
                                      const res = await fetch("/api/quickbooks", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({ action:"create_estimate", customerName:k.guestName||k.tripName||"Cliente", items:qbItems, currency:"USD", memo:k.tripName||"" }) });
                                      const data = await res.json();
                                      if (!data.ok) throw new Error(data.error||"Error QB");
                                      window.open(data.qbUrl, "_blank");
                                    } catch(e) { alert("Error QB: "+e.message); }
                                    finally { setQbRowLoading(null); }
                                  }}
                                  style={{width:"100%",textAlign:"left",padding:"8px 14px",fontSize:12,color:"#059669",background:"none",border:"none",cursor:"pointer",opacity:qbRowLoading===k.id?0.5:1}}>
                                  {qbRowLoading===k.id ? "⏳ Creando…" : "🧾 Estimar en QB"}
                                </button>
                              )}
                              <button onClick={() => {
                                setOpenMenuId(null);
                                window.open(`/handoffs.html?client=${encodeURIComponent(k.guestName || k.id)}&new=1`, '_blank');
                              }} style={{width:"100%",textAlign:"left",padding:"8px 14px",fontSize:12,color:"#2563eb",background:"none",border:"none",cursor:"pointer"}}>
                                🗓 Crear reserva
                              </button>
                              {(() => {
                                const conciergeNames = String(k.assignedConcierge || "").split(",").map(s => s.trim()).filter(Boolean);
                                const concierge = conciergeNames.map(n => CONCIERGE_LIST.find(c => c.name === n)).find(Boolean);
                                // Fallback: current user's slug if they're a known concierge, else first non-hidden concierge
                                const slug = concierge
                                  ? concierge.email.split("@")[0].toLowerCase()
                                  : (() => {
                                      const userSlug = (currentUser?.email || "").split("@")[0].toLowerCase();
                                      const isKnown = CONCIERGE_LIST.some(c => c.email.split("@")[0].toLowerCase() === userSlug);
                                      return isKnown ? userSlug : (CONCIERGE_LIST.find(c => !c.hidden)?.email.split("@")[0].toLowerCase() || "");
                                    })();
                                if (!slug) return null;
                                const bookLink = `https://www.twotravelvip.com/book.html?c=${slug}&kickoffId=${k.id}&lang=${k.lang || "en"}`;
                                return (<>
                                  <button onClick={async () => {
                                    setOpenMenuId(null);
                                    try { await navigator.clipboard.writeText(bookLink); alert("Link copiado — pásaselo al cliente por WhatsApp"); }
                                    catch { prompt("Copia este link:", bookLink); }
                                  }} style={{width:"100%",textAlign:"left",padding:"8px 14px",fontSize:12,color:"var(--text-2)",background:"none",border:"none",cursor:"pointer"}}>
                                    📋 Copiar link de reunión
                                  </button>
                                </>);
                              })()}
                              <button onClick={async () => {
                                setOpenMenuId(null);
                                const link = buildCatalogLink(k, Number(k.clientType ?? 1));
                                try { await navigator.clipboard.writeText(link); alert("Link de catálogo copiado"); }
                                catch { prompt("Copia este link:", link); }
                              }} style={{width:"100%",textAlign:"left",padding:"8px 14px",fontSize:12,color:"var(--text-1)",background:"none",border:"none",cursor:"pointer"}}>
                                Copiar catálogo
                              </button>
                              <button onClick={async () => {
                                setOpenMenuId(null);
                                const link = buildQuestionnaireLink(k, Number(k.clientType ?? 1));
                                try { await navigator.clipboard.writeText(link); alert("Link de cuestionario copiado"); }
                                catch { prompt("Copia este link:", link); }
                              }} style={{width:"100%",textAlign:"left",padding:"8px 14px",fontSize:12,color:"var(--text-1)",background:"none",border:"none",cursor:"pointer"}}>
                                Copiar cuestionario
                              </button>
                              {currentUser?.role !== "junior" && (<>
                              <div style={{height:1,background:"var(--border)",margin:"4px 0"}}/>
                              <button onClick={() => { setOpenMenuId(null); setSelectedForDelete(k); }}
                                style={{width:"100%",textAlign:"left",padding:"8px 14px",fontSize:12,color:"#DC2626",background:"none",border:"none",cursor:"pointer"}}>
                                Eliminar
                              </button>
                              </>)}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>

                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </main>

      {selectedForSummary && (
        <SummaryModal
          kickoff={selectedForSummary}
          onClose={() => setSelectedForSummary(null)}
        />
      )}

      {selectedForEdit && (
        currentUser?.role === "junior"
          ? <JuniorDrawer
              key={selectedForEdit.id}
              kickoff={selectedForEdit}
              onClose={() => setSelectedForEdit(null)}
              onSave={handleSilentUpdate}
            />
          : <EditDrawer
              key={selectedForEdit.id}
              kickoff={selectedForEdit}
              onClose={() => setSelectedForEdit(null)}
              onSave={handleSaveEdit}
              onSilentUpdate={handleSilentUpdate}
            />
      )}

      {selectedForDelete && (
        <ConfirmDeleteModal
          kickoff={selectedForDelete}
          onCancel={() => setSelectedForDelete(null)}
          onConfirm={handleConfirmDelete}
          loading={deleting}
        />
      )}
      {clientTypePickerOpen && (
        <ClientTypePickerModal
          onClose={() => { setClientTypePickerOpen(false); setPendingLinkKind(null); }}
          onSelect={async (type) => {
            setClientTypePickerOpen(false);
            setPendingLinkKind(null);
          }}
        />
      )}

      <CreateClientModal
        open={createModalOpen}
        onClose={() => { setCreateModalOpen(false); setPendingLinkKind(null); }}
        onSubmit={handleCreateAndOpenLink}
        kickoffs={kickoffs}
        panelMode={panelMode}
      />

      {newClientKickoff && (
        <NewClientLinksModal
          kickoff={newClientKickoff}
          lang={portalLang}
          onClose={() => setNewClientKickoff(null)}
        />
      )}

      {feedbackPickerOpen && (
        <KickoffPickerModal
          kickoffs={kickoffs}
          title="Seleccionar cliente para link de feedback"
          onClose={() => setFeedbackPickerOpen(false)}
          onSelect={(k) => {
            setFeedbackPickerOpen(false);
            setRatingModalKickoff(k);
          }}
        />
      )}

      {/* ── Concierge rating modal — appears before sharing feedback link ── */}
      {ratingModalKickoff && (
        <ConciergeRatingModal
          kickoff={ratingModalKickoff}
          onClose={() => setRatingModalKickoff(null)}
          onSave={async (rating) => {
            const k = ratingModalKickoff;
            setRatingModalKickoff(null);

            // Save rating to sheet
            try {
              await updateKickoffInSheet(k.id, { conciergeRating: rating });
              setKickoffs(prev =>
                prev.map(item => item.id === k.id ? { ...item, conciergeRating: rating } : item)
              );
            } catch (err) {
              console.warn("Could not save concierge rating:", err);
            }

            // Copy + open the feedback link
            const link = buildFeedbackLink(k, Number(k.clientType ?? 1), portalLang);
            try {
              await navigator.clipboard.writeText(link);
            } catch {
              prompt("Copia este link:", link);
            }
            window.open(link, "_blank", "noopener,noreferrer");
          }}
        />
      )}

      {/* ── Info popup (diet / passport) ── */}
      {infoPopup && (
        <div style={{position:"fixed",inset:0,background:"rgba(10,8,6,.6)",zIndex:9999,display:"flex",alignItems:"center",justifyContent:"center",padding:"16px",backdropFilter:"blur(3px)",WebkitBackdropFilter:"blur(3px)"}}
          onClick={() => setInfoPopup(null)}>
          <div style={{background:"#fff",borderRadius:16,padding:0,width:"min(720px,96vw)",boxShadow:"0 24px 64px rgba(0,0,0,.28)",overflow:"hidden",maxHeight:"88vh",display:"flex",flexDirection:"column"}}
            onClick={e => e.stopPropagation()}>
            {/* Header */}
            <div style={{background:"#1a1814",padding:"20px 24px 16px",display:"flex",alignItems:"center",justifyContent:"space-between",flexShrink:0}}>
              <span style={{fontFamily:"'Cormorant Garamond',serif",fontSize:20,fontWeight:500,color:"#f7f4ef",letterSpacing:".02em"}}>{infoPopup.title}</span>
              <button onClick={() => setInfoPopup(null)}
                style={{background:"rgba(255,255,255,.12)",border:"none",borderRadius:"50%",width:28,height:28,cursor:"pointer",color:"#f7f4ef",fontSize:15,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
                ✕
              </button>
            </div>
            {/* Gold divider */}
            <div style={{height:2,background:"linear-gradient(90deg,#9a7d52,#c9a96e,#9a7d52)",flexShrink:0}} />
            {/* Body */}
            <div style={{padding:"20px 24px 32px",overflowY:"auto"}}>
              <pre style={{fontSize:14,color:"#2d2926",whiteSpace:"pre-wrap",fontFamily:"'Jost',sans-serif",lineHeight:1.8,margin:0,wordBreak:"break-word"}}>
                {infoPopup.title?.includes("🍹") || infoPopup.title?.includes("Drink")
                  ? infoPopup.text.split("\n").map((line, i) => {
                      const m = line.match(/^(\d+(?:\s*x\s*|\s+x\s*)?)(.*)$/i);
                      if (m && /^\d/.test(line)) return <span key={i}><strong>{m[1]}</strong>{m[2]}{"\n"}</span>;
                      return <span key={i}>{line}{"\n"}</span>;
                    })
                  : infoPopup.text}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* ── HubSpot catalog search modal (clientes-checkin only) ── */}
      {showHSSearch && (
      <div style={{position:"fixed",inset:0,zIndex:200,background:"rgba(0,0,0,.45)",display:"flex",alignItems:"center",justifyContent:"center"}}
           onClick={e => { if (e.target === e.currentTarget) setShowHSSearch(false); }}>
        <div className="tt-card" style={{width:"100%",maxWidth:520,maxHeight:"80vh",display:"flex",flexDirection:"column",padding:24,gap:16,overflowY:"auto"}}>
          <div style={{display:"flex",alignItems:"center",justifyContent:"space-between"}}>
            <span style={{fontSize:14,fontWeight:600,color:"var(--text-1)"}}>Buscar cliente en HubSpot</span>
            <button className="tt-btn-ghost" style={{padding:"4px 10px",fontSize:12}} onClick={() => setShowHSSearch(false)}>✕</button>
          </div>

          <div style={{position:"relative"}}>
            <input
              className="tt-input"
              style={{width:"100%",boxSizing:"border-box",paddingRight:36}}
              placeholder="Nombre del cliente..."
              value={hsQuery}
              autoFocus
              onChange={e => hsSearch(e.target.value)}
            />
            {hsLoading && (
              <span style={{position:"absolute",right:10,top:"50%",transform:"translateY(-50%)",fontSize:12,color:"var(--text-3)"}}>⟳</span>
            )}
          </div>

          {/* Tier picker */}
          <div style={{display:"flex",alignItems:"center",gap:8}}>
            <span style={{fontSize:12,color:"var(--text-2)",flexShrink:0}}>Tier de precios:</span>
            <div style={{display:"flex",gap:6}}>
              {[1,2].map(t => (
                <button key={t} onClick={() => setHsTier(t)}
                  style={{padding:"4px 14px",fontSize:12,borderRadius:"var(--radius-sm)",border:"1px solid var(--border)",
                    background: hsTier===t ? "#111" : "var(--surface)",
                    color: hsTier===t ? "#fff" : "var(--text-1)",
                    cursor:"pointer",fontWeight: hsTier===t ? 600 : 400}}>
                  Tier {t}
                </button>
              ))}
            </div>
          </div>

          {/* Results list */}
          {hsResults.length > 0 && !hsSelected && (
            <div style={{border:"1px solid var(--border)",borderRadius:"var(--radius)",overflow:"hidden"}}>
              {hsResults.map((c, i) => (
                <button key={c.id} onClick={() => hsCreateLink(c)}
                  style={{width:"100%",textAlign:"left",padding:"10px 14px",background:i%2===0?"var(--bg)":"var(--surface)",border:"none",borderBottom: i<hsResults.length-1?"1px solid var(--border-soft)":"none",cursor:"pointer",display:"flex",flexDirection:"column",gap:2}}
                  onMouseEnter={e => e.currentTarget.style.background="#f0ede8"}
                  onMouseLeave={e => e.currentTarget.style.background=i%2===0?"var(--bg)":"var(--surface)"}
                >
                  <span style={{fontSize:13,fontWeight:600,color:"var(--text-1)"}}>{c.name || "(sin nombre)"}</span>
                  <span style={{fontSize:11,color:"var(--text-3)"}}>{[c.email, c.phone, c.city].filter(Boolean).join(" · ")}</span>
                </button>
              ))}
            </div>
          )}

          {hsResults.length === 0 && hsQuery.trim() && !hsLoading && (
            <p style={{fontSize:12,color:"var(--text-3)",textAlign:"center",margin:0}}>Sin resultados para "{hsQuery}"</p>
          )}

          {/* Creating spinner */}
          {hsCreating && (
            <p style={{fontSize:12,color:"var(--text-3)",textAlign:"center",margin:0}}>Creando kickoff...</p>
          )}

          {/* Catalog link result */}
          {hsCatalogLink && hsSelected && (
            <div style={{display:"flex",flexDirection:"column",gap:10}}>
              <p style={{fontSize:13,color:"var(--text-1)",margin:0}}>
                Link de catálogo para <strong>{hsSelected.name}</strong>:
              </p>
              <div style={{display:"flex",gap:8,alignItems:"center"}}>
                <input
                  readOnly
                  value={hsCatalogLink}
                  style={{flex:1,fontSize:11,padding:"6px 10px",border:"1px solid var(--border)",borderRadius:"var(--radius-sm)",background:"var(--bg)",color:"var(--text-2)",fontFamily:"monospace"}}
                  onFocus={e => e.target.select()}
                />
                <button className="tt-btn-primary" style={{flexShrink:0,fontSize:12,padding:"6px 14px"}}
                  onClick={() => { navigator.clipboard?.writeText(hsCatalogLink).catch(()=>{}); }}>
                  Copiar
                </button>
              </div>
              <button className="tt-btn-ghost" style={{fontSize:11,alignSelf:"flex-start"}}
                onClick={() => { setHsSelected(null); setHsCatalogLink(""); setHsResults([]); setHsQuery(""); }}>
                ← Buscar otro
              </button>
            </div>
          )}
        </div>
      </div>
    )}

      {/* ── Catálogo Check-In prices modal ── */}
      {showCheckinCatalog && (
        <CheckinCatalogModal onClose={() => setShowCheckinCatalog(false)} />
      )}

    </div>
  );


}

/* ─────────────────────────────────────────────────────────────
   CheckinCatalogModal
   Lets staff set per-service prices for check-in-only clients.
   Prices stored in Supabase kickoffs row id="checkin_prices_v1".
───────────────────────────────────────────────────────────── */
function CheckinCatalogModal({ onClose }) {
  const SB_URL = import.meta.env.VITE_SUPABASE_URL;
  const SB_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

  const [services, setServices] = useState([]);
  // { [sku]: { tier1: number, tier2: number, checkin: number } }
  const [prices, setPrices]   = useState({});
  const [loading, setLoading] = useState(true);
  const [saving,  setSaving]  = useState(false);
  const [saved,   setSaved]   = useState(false);
  const [search,  setSearch]  = useState("");

  const SKIP_CATS = new Set(["restaurants","bars","nightlife","beach-clubs","beach clubs","beachclubs"]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { fetchServicesFromSheet } = await import("./sheetServices");
        const svcs = (await fetchServicesFromSheet()) || [];

        const { createClient } = await import("@supabase/supabase-js");
        const sb = createClient(SB_URL, SB_KEY);
        const { data } = await sb.from("kickoffs").select("data").eq("id", "checkin_prices_v1").single();
        const stored = data?.data || {};

        if (!alive) return;
        setServices(svcs);
        const map = {};
        svcs.forEach(s => {
          if (!s.sku) return;
          const prev = stored[s.sku] || {};
          map[s.sku] = {
            tier1:   prev.tier1   ?? s.price_tier_1 ?? s.price_cop ?? 0,
            tier2:   prev.tier2   ?? s.price_tier_2 ?? s.price_cop ?? 0,
            checkin: prev.checkin ?? s.price_tier_1 ?? s.price_cop ?? 0,
          };
        });
        setPrices(map);
      } catch (e) { console.error("CheckinCatalog load error:", e); }
      finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, []);

  const setField = (sku, field, val) =>
    setPrices(p => ({ ...p, [sku]: { ...p[sku], [field]: val === "" ? 0 : Number(val) } }));

  const handleSave = async () => {
    setSaving(true);
    setSaved(false);
    try {
      const { createClient } = await import("@supabase/supabase-js");
      const sb = createClient(SB_URL, SB_KEY);
      await sb.from("kickoffs").upsert({ id: "checkin_prices_v1", data: prices });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) { alert("Error guardando: " + e.message); }
    finally { setSaving(false); }
  };

  const filtered = services.filter(s => {
    if (!s.sku) return false;
    const cat = (s.category || "").toLowerCase().replace(/\s+/g, "-");
    if (SKIP_CATS.has(cat)) return false;
    if (!search) return true;
    return (s.name || s.name_en || "").toLowerCase().includes(search.toLowerCase());
  });

  const grouped = {};
  filtered.forEach(s => {
    const cat = s.category || "otros";
    if (!grouped[cat]) grouped[cat] = [];
    grouped[cat].push(s);
  });

  const colStyle = { width: 100, border: "1px solid var(--border)", borderRadius: 5, padding: "3px 7px", fontSize: 12, textAlign: "right", background: "var(--surface)" };

  return (
    <div style={{position:"fixed",inset:0,zIndex:300,background:"rgba(0,0,0,.5)",display:"flex",alignItems:"center",justifyContent:"center"}}
         onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="tt-card" style={{width:"100%",maxWidth:800,maxHeight:"88vh",display:"flex",flexDirection:"column",overflow:"hidden"}}>
        {/* Header */}
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"16px 20px",borderBottom:"1px solid var(--border)"}}>
          <div>
            <div style={{fontSize:15,fontWeight:700,color:"var(--text-1)"}}>📋 Catálogo Check-In</div>
            <div style={{fontSize:11,color:"var(--text-3)",marginTop:2}}>Precios en COP por servicio — Tier 1, Tier 2 y precio especial Check-In</div>
          </div>
          <button onClick={onClose} style={{background:"none",border:"none",fontSize:18,cursor:"pointer",color:"var(--text-3)"}}>✕</button>
        </div>

        {/* Search */}
        <div style={{padding:"10px 20px",borderBottom:"1px solid var(--border-soft)"}}>
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Buscar servicio..."
            style={{width:"100%",boxSizing:"border-box",border:"1px solid var(--border)",borderRadius:6,padding:"6px 10px",fontSize:13,background:"var(--surface)"}}
          />
        </div>

        {/* Column headers */}
        <div style={{display:"flex",alignItems:"center",gap:10,padding:"6px 20px",borderBottom:"1px solid var(--border)",background:"var(--bg)"}}>
          <div style={{flex:1,fontSize:10,fontWeight:600,color:"var(--text-3)",textTransform:"uppercase",letterSpacing:".05em"}}>Servicio</div>
          <div style={{width:100,fontSize:10,fontWeight:600,color:"#059669",textTransform:"uppercase",textAlign:"right"}}>Tier 1 COP</div>
          <div style={{width:100,fontSize:10,fontWeight:600,color:"#2563eb",textTransform:"uppercase",textAlign:"right"}}>Tier 2 COP</div>
          <div style={{width:100,fontSize:10,fontWeight:600,color:"#7c3aed",textTransform:"uppercase",textAlign:"right"}}>Check-In COP</div>
        </div>

        {/* Body */}
        <div style={{flex:1,overflowY:"auto",padding:"4px 20px 16px"}}>
          {loading ? (
            <div style={{textAlign:"center",padding:40,color:"var(--text-3)",fontSize:13}}>Cargando catálogo…</div>
          ) : (
            Object.entries(grouped).map(([cat, items]) => (
              <div key={cat}>
                <div style={{fontSize:10,fontWeight:700,color:"var(--text-3)",textTransform:"uppercase",letterSpacing:".06em",padding:"10px 0 4px"}}>
                  {cat}
                </div>
                {items.map(s => {
                  const p = prices[s.sku] || {};
                  return (
                    <div key={s.sku} style={{display:"flex",alignItems:"center",gap:10,padding:"4px 0",borderBottom:"1px solid var(--border-soft)"}}>
                      <div style={{flex:1,fontSize:12.5,color:"var(--text-1)"}}>{s.name || s.name_en}</div>
                      <input type="number" value={p.tier1 ?? ""} onChange={e => setField(s.sku, "tier1", e.target.value)}
                        style={{...colStyle, borderColor:"#bbf7d0"}} placeholder="0" />
                      <input type="number" value={p.tier2 ?? ""} onChange={e => setField(s.sku, "tier2", e.target.value)}
                        style={{...colStyle, borderColor:"#bfdbfe"}} placeholder="0" />
                      <input type="number" value={p.checkin ?? ""} onChange={e => setField(s.sku, "checkin", e.target.value)}
                        style={{...colStyle, borderColor:"#ddd6fe"}} placeholder="0" />
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"12px 20px",borderTop:"1px solid var(--border)",gap:10}}>
          <span style={{fontSize:11,color:saved?"#059669":"var(--text-3)"}}>
            {saved ? "✓ Guardado" : "Cambios se aplican a todos los clientes check-in"}
          </span>
          <div style={{display:"flex",gap:8}}>
            <button onClick={onClose} className="tt-btn-ghost" style={{fontSize:12}}>Cancelar</button>
            <button onClick={handleSave} disabled={saving || loading} className="tt-btn-primary" style={{fontSize:12,opacity:saving?0.6:1}}>
              {saving ? "Guardando…" : "💾 Guardar precios"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────
   CheckinReservationsView
   Tablero de servicios/reservaciones para clientes check-in.
   Data: Supabase kickoffs row id="checkin_reservations_v1"
   { items: [{ id, kickoffId, clientName, fecha, proveedor,
     categoria, ciudad, descripcion, numPersonas, hora,
     precioClienteCOP, precioProveedorCOP, status,
     conciergeRep, notas, createdAt }] }
───────────────────────────────────────────────────────────── */
function CheckinReservationsView({ kickoffs = [], currentUser }) {
  const SB_URL = import.meta.env.VITE_SUPABASE_URL;
  const SB_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

  const [items, setItems]           = useState([]);
  const [loading, setLoading]       = useState(true);
  const [filterClient, setFilterClient] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterCat, setFilterCat]   = useState("");
  const [filterSearch, setFilterSearch] = useState("");
  const [showForm, setShowForm]     = useState(false);
  const [editItem, setEditItem]     = useState(null);

  const STATUSES = ["Pendiente", "Complete", "Complete and Commission", "Detenido"];
  const SERVICE_CATS = [
    "Activity","Bakery","Bar","Bartender","Beach Club","Bodyguard","Cake",
    "Chef","Chef Two Travel","Cleaning","Cook Service","Dance Class","Decoración",
    "DJ","Hair and Make Up","Hookah","IV Service","Massage","Party","Photographer",
    "Restaurant","Snorkel","Tours","Transport","Otro",
  ];

  const load = async () => {
    setLoading(true);
    try {
      const { createClient } = await import("@supabase/supabase-js");
      const sb = createClient(SB_URL, SB_KEY);
      const { data } = await sb.from("kickoffs").select("data").eq("id", "checkin_reservations_v1").single();
      setItems(data?.data?.items || []);
    } catch (e) { console.error("CheckinReservations load:", e); }
    finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const persist = async (newItems) => {
    const { createClient } = await import("@supabase/supabase-js");
    const sb = createClient(SB_URL, SB_KEY);
    await sb.from("kickoffs").upsert({ id: "checkin_reservations_v1", data: { items: newItems } });
    setItems(newItems);
  };

  const handleDelete = async (id) => {
    if (!window.confirm("¿Eliminar este servicio?")) return;
    await persist(items.filter(i => i.id !== id));
  };

  const handleSaveItem = async (item) => {
    const clientName = kickoffs.find(k => k.id === item.kickoffId)?.guestName || item.clientName || "";
    const enriched = { ...item, clientName };
    let updated;
    if (enriched.id && items.find(i => i.id === enriched.id)) {
      updated = items.map(i => i.id === enriched.id ? enriched : i);
    } else {
      updated = [...items, { ...enriched, id: crypto.randomUUID(), createdAt: new Date().toISOString() }];
    }
    await persist(updated);
    setShowForm(false);
    setEditItem(null);
  };

  const filtered = items.filter(i => {
    if (filterClient && i.kickoffId !== filterClient) return false;
    if (filterStatus && i.status !== filterStatus) return false;
    if (filterCat && i.categoria !== filterCat) return false;
    if (filterSearch) {
      const q = filterSearch.toLowerCase();
      const hay = [i.clientName,i.descripcion,i.proveedor,i.ciudad,i.categoria].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }).sort((a, b) => (b.fecha || "").localeCompare(a.fecha || ""));

  const fmtCOP = n => n != null && n !== "" ? new Intl.NumberFormat("es-CO", { style:"currency", currency:"COP", maximumFractionDigits:0 }).format(n) : "—";
  const ganancia = (item) => ((item.precioClienteCOP || 0) - (item.precioProveedorCOP || 0));
  const margen   = (item) => item.precioClienteCOP ? Math.round(ganancia(item) / item.precioClienteCOP * 100) : null;

  const statusBg = { "Complete":"#dcfce7", "Complete and Commission":"#bbf7d0", "Detenido":"#fee2e2", "Pendiente":"#f3f4f6" };
  const statusFg = { "Complete":"#15803d", "Complete and Commission":"#166534", "Detenido":"#b91c1c", "Pendiente":"#6b7280" };

  const canEdit = currentUser?.role !== "junior";

  return (
    <div style={{display:"flex",flexDirection:"column",gap:12}}>
      {/* Toolbar */}
      <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
        <input
          value={filterSearch}
          onChange={e => setFilterSearch(e.target.value)}
          placeholder="Buscar..."
          style={{border:"1px solid var(--border)",borderRadius:5,padding:"6px 10px",fontSize:12,background:"var(--surface)",width:180}}
        />
        <select value={filterClient} onChange={e => setFilterClient(e.target.value)}
          style={{border:"1px solid var(--border)",borderRadius:5,padding:"6px 10px",fontSize:12,background:"var(--surface)"}}>
          <option value="">Todos los clientes</option>
          {kickoffs.filter(k => !k.deletedAt).map(k => (
            <option key={k.id} value={k.id}>{k.guestName || k.id}</option>
          ))}
        </select>
        <select value={filterCat} onChange={e => setFilterCat(e.target.value)}
          style={{border:"1px solid var(--border)",borderRadius:5,padding:"6px 10px",fontSize:12,background:"var(--surface)"}}>
          <option value="">Todas las categorías</option>
          {SERVICE_CATS.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)}
          style={{border:"1px solid var(--border)",borderRadius:5,padding:"6px 10px",fontSize:12,background:"var(--surface)"}}>
          <option value="">Todos los estados</option>
          {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <div style={{flex:1}}/>
        <span style={{fontSize:11,color:"var(--text-3)"}}>{filtered.length} servicio{filtered.length!==1?"s":""}</span>
        {canEdit && (
          <button className="tt-btn-primary" onClick={() => { setEditItem(null); setShowForm(true); }}>
            + Agregar servicio
          </button>
        )}
      </div>

      {/* Totals row */}
      {filtered.length > 0 && (() => {
        const totalCli = filtered.reduce((s, i) => s + (i.precioClienteCOP || 0), 0);
        const totalProv = filtered.reduce((s, i) => s + (i.precioProveedorCOP || 0), 0);
        const totalGan = totalCli - totalProv;
        const totalMar = totalCli ? Math.round(totalGan / totalCli * 100) : 0;
        return (
          <div style={{display:"flex",gap:16,background:"var(--bg)",border:"1px solid var(--border)",borderRadius:7,padding:"8px 16px",flexWrap:"wrap"}}>
            <span style={{fontSize:12,color:"var(--text-2)"}}>Total cliente: <strong>{fmtCOP(totalCli)}</strong></span>
            <span style={{fontSize:12,color:"var(--text-2)"}}>Total proveedor: <strong>{fmtCOP(totalProv)}</strong></span>
            <span style={{fontSize:12,color:"var(--text-2)"}}>Ganancia: <strong style={{color:"#15803d"}}>{fmtCOP(totalGan)}</strong></span>
            <span style={{fontSize:12,color:"var(--text-2)"}}>Margen: <strong style={{color:"#15803d"}}>{totalMar}%</strong></span>
          </div>
        );
      })()}

      {/* Table */}
      <div className="tt-card" style={{overflowX:"auto"}}>
        <table className="tt-table" style={{width:"100%",borderCollapse:"collapse"}}>
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Cliente</th>
              <th>Categoría</th>
              <th>Descripción</th>
              <th>Proveedor</th>
              <th>Ciudad</th>
              <th style={{textAlign:"right"}}>#</th>
              <th>Hora</th>
              <th style={{textAlign:"right"}}>Precio Cliente</th>
              <th style={{textAlign:"right"}}>Precio Prov.</th>
              <th style={{textAlign:"right"}}>Ganancia</th>
              <th style={{textAlign:"right"}}>Margen</th>
              <th>Status</th>
              {canEdit && <th></th>}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={canEdit?14:13} style={{textAlign:"center",color:"var(--text-3)",padding:40}}>Cargando...</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={canEdit?14:13} style={{textAlign:"center",color:"var(--text-3)",padding:40}}>
                {items.length === 0 ? "Sin servicios registrados. Haz clic en \"+ Agregar servicio\" para comenzar." : "Sin resultados para los filtros actuales."}
              </td></tr>
            ) : filtered.map(item => {
              const gan = ganancia(item);
              const mar = margen(item);
              const clientName = kickoffs.find(k => k.id === item.kickoffId)?.guestName || item.clientName || "—";
              const st = item.status || "Pendiente";
              return (
                <tr key={item.id}>
                  <td style={{whiteSpace:"nowrap",color:"var(--text-2)",fontSize:12}}>{item.fecha || "—"}</td>
                  <td style={{fontWeight:500,maxWidth:120,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{clientName}</td>
                  <td><span style={{background:"#f0f0ee",borderRadius:4,padding:"1px 7px",fontSize:11,fontWeight:500,whiteSpace:"nowrap"}}>{item.categoria||"—"}</span></td>
                  <td style={{maxWidth:220,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",color:"var(--text-1)"}}>{item.descripcion||"—"}</td>
                  <td style={{color:"var(--text-2)",maxWidth:120,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{item.proveedor||"—"}</td>
                  <td style={{color:"var(--text-2)",whiteSpace:"nowrap"}}>{item.ciudad||"—"}</td>
                  <td style={{textAlign:"right",color:"var(--text-2)"}}>{item.numPersonas||"—"}</td>
                  <td style={{whiteSpace:"nowrap",color:"var(--text-2)"}}>{item.hora||"—"}</td>
                  <td style={{textAlign:"right",fontWeight:600}}>{fmtCOP(item.precioClienteCOP)}</td>
                  <td style={{textAlign:"right",color:"var(--text-2)"}}>{fmtCOP(item.precioProveedorCOP)}</td>
                  <td style={{textAlign:"right",fontWeight:600,color:gan>0?"#15803d":gan<0?"#b91c1c":"var(--text-2)"}}>{fmtCOP(gan)}</td>
                  <td style={{textAlign:"right",color:mar!=null&&mar>0?"#15803d":mar<0?"#b91c1c":"var(--text-2)"}}>{mar!=null?`${mar}%`:"—"}</td>
                  <td><span style={{background:statusBg[st]||"#f3f4f6",color:statusFg[st]||"#6b7280",borderRadius:4,padding:"2px 8px",fontSize:11,fontWeight:500,whiteSpace:"nowrap"}}>{st}</span></td>
                  {canEdit && (
                    <td style={{whiteSpace:"nowrap",textAlign:"right"}}>
                      <button onClick={() => { setEditItem(item); setShowForm(true); }}
                        style={{background:"none",border:"none",cursor:"pointer",color:"var(--text-3)",fontSize:11,padding:"2px 6px"}}>Editar</button>
                      <button onClick={() => handleDelete(item.id)}
                        style={{background:"none",border:"none",cursor:"pointer",color:"#b91c1c",fontSize:11,padding:"2px 6px"}}>✕</button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {showForm && (
        <ReservationFormModal
          item={editItem}
          kickoffs={kickoffs}
          onSave={handleSaveItem}
          onClose={() => { setShowForm(false); setEditItem(null); }}
          STATUSES={STATUSES}
          SERVICE_CATS={SERVICE_CATS}
        />
      )}
    </div>
  );
}

/* ── Formulario de reservación (agregar / editar) ───────────── */
function ReservationFormModal({ item, kickoffs, onSave, onClose, STATUSES, SERVICE_CATS }) {
  const isEdit = !!item?.id;
  const [form, setForm] = useState({
    id:               item?.id || "",
    kickoffId:        item?.kickoffId || "",
    fecha:            item?.fecha || new Date().toISOString().slice(0,10),
    proveedor:        item?.proveedor || "",
    categoria:        item?.categoria || "",
    ciudad:           item?.ciudad || "",
    descripcion:      item?.descripcion || "",
    numPersonas:      item?.numPersonas != null ? String(item.numPersonas) : "",
    hora:             item?.hora || "",
    precioClienteCOP: item?.precioClienteCOP != null ? String(item.precioClienteCOP) : "",
    precioProveedorCOP: item?.precioProveedorCOP != null ? String(item.precioProveedorCOP) : "",
    status:           item?.status || "Pendiente",
    conciergeRep:     item?.conciergeRep || "",
    notas:            item?.notas || "",
  });

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const previewGan = (Number(form.precioClienteCOP)||0) - (Number(form.precioProveedorCOP)||0);
  const previewMar = form.precioClienteCOP ? Math.round(previewGan / Number(form.precioClienteCOP) * 100) : null;
  const fmtCOP = n => new Intl.NumberFormat("es-CO",{style:"currency",currency:"COP",maximumFractionDigits:0}).format(n);

  const handleSubmit = (e) => {
    e.preventDefault();
    onSave({
      ...form,
      numPersonas:      form.numPersonas ? Number(form.numPersonas) : null,
      precioClienteCOP: form.precioClienteCOP ? Number(form.precioClienteCOP) : null,
      precioProveedorCOP: form.precioProveedorCOP ? Number(form.precioProveedorCOP) : null,
    });
  };

  const inp = { border:"1px solid var(--border)",borderRadius:5,padding:"6px 9px",fontSize:13,background:"var(--surface)",width:"100%",boxSizing:"border-box" };
  const lbl = { fontSize:11,fontWeight:600,color:"var(--text-2)",display:"block",marginBottom:3 };

  return (
    <div style={{position:"fixed",inset:0,zIndex:400,background:"rgba(0,0,0,.5)",display:"flex",alignItems:"center",justifyContent:"center",padding:16}}
         onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="tt-card" style={{width:"100%",maxWidth:680,maxHeight:"92vh",display:"flex",flexDirection:"column",overflow:"hidden"}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"14px 20px",borderBottom:"1px solid var(--border)"}}>
          <div style={{fontSize:14,fontWeight:700,color:"var(--text-1)"}}>{isEdit ? "Editar servicio" : "Agregar servicio"}</div>
          <button onClick={onClose} style={{background:"none",border:"none",fontSize:18,cursor:"pointer",color:"var(--text-3)"}}>✕</button>
        </div>
        <form onSubmit={handleSubmit} style={{overflowY:"auto",flex:1,padding:20,display:"grid",gridTemplateColumns:"1fr 1fr",gap:12}}>
          <div>
            <label style={lbl}>Cliente *</label>
            <select required value={form.kickoffId} onChange={e => set("kickoffId",e.target.value)} style={inp}>
              <option value="">Seleccionar cliente...</option>
              {kickoffs.filter(k => !k.deletedAt).map(k => (
                <option key={k.id} value={k.id}>{k.guestName || k.id}</option>
              ))}
            </select>
          </div>
          <div>
            <label style={lbl}>Fecha *</label>
            <input type="date" required value={form.fecha} onChange={e => set("fecha",e.target.value)} style={inp}/>
          </div>
          <div>
            <label style={lbl}>Categoría</label>
            <select value={form.categoria} onChange={e => set("categoria",e.target.value)} style={inp}>
              <option value="">Seleccionar...</option>
              {SERVICE_CATS.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label style={lbl}>Ciudad</label>
            <input value={form.ciudad} onChange={e => set("ciudad",e.target.value)} placeholder="Cartagena" style={inp}/>
          </div>
          <div style={{gridColumn:"1/-1"}}>
            <label style={lbl}>Descripción del servicio</label>
            <input value={form.descripcion} onChange={e => set("descripcion",e.target.value)}
              placeholder="Ej. Transfer aeropuerto - villa, Tour islas del Rosario..." style={inp}/>
          </div>
          <div>
            <label style={lbl}>Proveedor</label>
            <input value={form.proveedor} onChange={e => set("proveedor",e.target.value)} placeholder="Nombre del proveedor" style={inp}/>
          </div>
          <div>
            <label style={lbl}>Concierge Rep</label>
            <input value={form.conciergeRep} onChange={e => set("conciergeRep",e.target.value)} placeholder="Nombre" style={inp}/>
          </div>
          <div>
            <label style={lbl}># Personas</label>
            <input type="number" min="1" value={form.numPersonas} onChange={e => set("numPersonas",e.target.value)} placeholder="2" style={inp}/>
          </div>
          <div>
            <label style={lbl}>Hora</label>
            <input type="time" value={form.hora} onChange={e => set("hora",e.target.value)} style={inp}/>
          </div>
          <div>
            <label style={lbl}>Precio Cliente (COP)</label>
            <input type="number" min="0" value={form.precioClienteCOP} onChange={e => set("precioClienteCOP",e.target.value)} placeholder="0" style={inp}/>
          </div>
          <div>
            <label style={lbl}>Precio Proveedor (COP)</label>
            <input type="number" min="0" value={form.precioProveedorCOP} onChange={e => set("precioProveedorCOP",e.target.value)} placeholder="0" style={inp}/>
          </div>
          {(form.precioClienteCOP || form.precioProveedorCOP) ? (
            <div style={{gridColumn:"1/-1",background:"var(--bg)",borderRadius:6,padding:"8px 12px",display:"flex",gap:24}}>
              <span style={{fontSize:12,color:"var(--text-2)"}}>Ganancia: <strong style={{color:previewGan>=0?"#15803d":"#b91c1c"}}>{fmtCOP(previewGan)}</strong></span>
              {previewMar!=null && <span style={{fontSize:12,color:"var(--text-2)"}}>Margen: <strong style={{color:previewMar>=0?"#15803d":"#b91c1c"}}>{previewMar}%</strong></span>}
            </div>
          ) : null}
          <div>
            <label style={lbl}>Status</label>
            <select value={form.status} onChange={e => set("status",e.target.value)} style={inp}>
              {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div>
            <label style={lbl}>Notas</label>
            <input value={form.notas} onChange={e => set("notas",e.target.value)} placeholder="..." style={inp}/>
          </div>
          <div style={{gridColumn:"1/-1",display:"flex",gap:8,justifyContent:"flex-end",paddingTop:4,borderTop:"1px solid var(--border-soft)"}}>
            <button type="button" onClick={onClose} className="tt-btn-ghost">Cancelar</button>
            <button type="submit" className="tt-btn-primary">{isEdit ? "Guardar cambios" : "Agregar servicio"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
