// src/ItineraryPrintView.jsx
// Premium Two Travel Concierge Itinerary — browser print → PDF
// Visual direction: luxury editorial, horizontal images, clean hierarchy
import { useState, useEffect, useMemo, useRef } from "react";
import { fetchServicesFromSheet, updateKickoffInSheet, fetchCheckinResponses, fetchKickoffById } from "./sheetServices";
import ttLogo from "./assets/logo.png";

/* ─── contentEditable helper ─────────────────────────────────
   Renders a span that is click-to-edit when editMode is on.
   Falls back to plain text in print / when editMode is off.
──────────────────────────────────────────────────────────── */
function driveImgUrl(url) {
  if (!url) return url;
  if (!url.includes("drive.google.com")) return url;
  const fileMatch = url.match(/\/file\/d\/([^/?]+)/);
  if (fileMatch) return `https://lh3.googleusercontent.com/d/${fileMatch[1]}`;
  const openMatch = url.match(/[?&]id=([^&]+)/);
  if (openMatch) return `https://lh3.googleusercontent.com/d/${openMatch[1]}`;
  if (url.includes("lh3.google") || url.includes("thumbnail?")) return url;
  return url;
}

function driveViewUrl(url) {
  if (!url) return url;
  if (!url.includes("drive.google.com")) return url;
  const fileMatch = url.match(/\/file\/d\/([^/?]+)/);
  if (fileMatch) return `https://drive.google.com/file/d/${fileMatch[1]}/view?usp=sharing`;
  const openMatch = url.match(/[?&]id=([^&]+)/);
  if (openMatch) return `https://drive.google.com/file/d/${openMatch[1]}/view?usp=sharing`;
  return url;
}

// renders [text](url) links, **bold**, and _italic_ as JSX elements
function renderMd(text) {
  if (!text) return null;
  const parts = [];
  const re = /\[([^\]]*)\]\(\s*(https?:\/\/[^)]+?)\s*\)|\*\*(.+?)\*\*|_(.+?)_/g;
  let i = 0, m, key = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > i) parts.push(text.slice(i, m.index));
    if (m[1] !== undefined) parts.push(<a key={key++} href={driveViewUrl(m[2].trim())} target="_blank" rel="noreferrer" style={{color:"#0c7c84",fontWeight:600,textDecoration:"none"}}>{m[1]}</a>);
    else if (m[3] !== undefined) parts.push(<strong key={key++}>{m[3]}</strong>);
    else parts.push(<em key={key++}>{m[4]}</em>);
    i = m.index + m[0].length;
  }
  if (i < text.length) parts.push(text.slice(i));
  return parts;
}

function Editable({ value, tag: Tag = "span", className = "", editMode, style, onChange, multiline, placeholder }) {
  const ref = useRef();
  const taRef = useRef();
  if (!editMode) {
    return multiline
      ? <Tag className={className} style={{ ...style, whiteSpace: "pre-line" }}>{renderMd(value)}</Tag>
      : <Tag className={className} style={style}>{value}</Tag>;
  }
  if (multiline) {
    const insertLink = (e) => {
      e.preventDefault();
      const ta = taRef.current;
      if (!ta) return;
      const start = ta.selectionStart, end = ta.selectionEnd;
      const sel = ta.value.slice(start, end) || "texto";
      const url = (window.prompt("URL del hipervínculo:", "https://") || "").trim();
      if (!url) return;
      const wrapped = `[${sel}](${url})`;
      const newVal = ta.value.slice(0, start) + wrapped + ta.value.slice(end);
      ta.value = newVal;
      ta.style.height = "auto"; ta.style.height = (ta.scrollHeight + 4) + "px";
      onChange?.(newVal);
      setTimeout(() => { ta.focus(); ta.setSelectionRange(start + wrapped.length, start + wrapped.length); }, 0);
    };
    return (
      <div style={{ position: "relative" }}>
        <button
          type="button"
          onMouseDown={insertLink}
          style={{ position:"absolute", top:4, right:4, zIndex:2, fontSize:11, padding:"1px 6px", background:"#eff6ff", border:"1px solid #bfdbfe", borderRadius:4, cursor:"pointer", color:"#2563eb" }}
          title="Insertar hipervínculo"
        >🔗 link</button>
        <textarea
          key={value}
          defaultValue={value}
          placeholder={placeholder}
          className={className}
          ref={r => { taRef.current = r; if (r) { r.style.height = "auto"; r.style.height = (r.scrollHeight + 4) + "px"; } }}
          style={{
            ...style,
            width: "100%",
            border: "1px dashed #aaa",
            borderRadius: 4,
            padding: "4px 6px",
            resize: "vertical",
            fontFamily: "inherit",
            fontSize: "inherit",
            lineHeight: "inherit",
            background: "rgba(255,255,255,0.6)",
            outline: "none",
            minHeight: 90,
            boxSizing: "border-box",
            display: "block",
            overflow: "hidden",
          }}
          onInput={e => { e.target.style.height = "auto"; e.target.style.height = (e.target.scrollHeight + 4) + "px"; }}
          onBlur={e => onChange?.(e.target.value)}
        />
      </div>
    );
  }
  return (
    <Tag
      ref={ref}
      className={className}
      style={{
        ...style,
        outline: "none",
        borderBottom: "1px dashed #aaa",
        minWidth: 20,
        cursor: "text",
      }}
      contentEditable
      suppressContentEditableWarning
      spellCheck={false}
      onBlur={() => onChange?.(ref.current?.innerText ?? "")}
    >
      {value}
    </Tag>
  );
}

/* ═══════════════════════════════════════════════════════════
   HELPERS
═══════════════════════════════════════════════════════════ */
const cl  = (v) => String(v ?? "").trim();
const num = (v) => { const n = Number(cl(v).replace(/[^0-9.-]/g, "")); return isNaN(n) ? 0 : n; };


/* Default pre-trip content shown when concierge hasn't filled the block yet */
const DEFAULT_PRETRIP_PDF = `Promo!
Share your experience with Two Travel on Instagram @twotravelconcierge or TikTok @twotravelvip and receive a discount on select services. Tag must be posted during your stay. One tag per person required.`;

/** Ensures a date string is YYYY-MM-DD for QB billing fields */
function formatIsoDate(v) {
  const s = cl(v);
  if (!s) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (isNaN(d.getTime())) return s;
  return d.toISOString().slice(0, 10);
}

/** Strips [ ] from text so they don't break the QB bracket parser */
function cleanBrackets(v) {
  return cl(v).replace(/[\[\]]/g, "");
}

// ─── FLIGHT TRACKER (web view only, no-print) ────────────────
const FLIGHT_STATUS_LABELS = {
  scheduled: { es: "Programado", en: "Scheduled", color: "#2563eb", bg: "#eff6ff" },
  active:    { es: "En vuelo",   en: "In Flight",  color: "#059669", bg: "#ecfdf5" },
  landed:    { es: "Aterrizó",   en: "Landed",     color: "#374151", bg: "#f3f4f6" },
  cancelled: { es: "Cancelado",  en: "Cancelled",  color: "#dc2626", bg: "#fef2f2" },
  diverted:  { es: "Desviado",   en: "Diverted",   color: "#d97706", bg: "#fffbeb" },
  unknown:   { es: "Sin datos",  en: "No data",    color: "#9ca3af", bg: "#f9fafb" },
};

function useFlightData(flightNumber, date) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!flightNumber) return;
    setLoading(true);
    const params = new URLSearchParams({ flight: flightNumber });
    if (date) params.set("date", date);
    fetch(`/api/flight-status?${params}`)
      .then(r => r.json())
      .then(d => { setData(d.data || null); setLoading(false); })
      .catch(() => setLoading(false));
  }, [flightNumber, date]);
  return { data, loading };
}

const STATUS_STYLE = {
  scheduled: { bg: "#f0fdf4", color: "#15803d", label_es: "En horario", label_en: "On time" },
  active:    { bg: "#eff6ff", color: "#1d4ed8", label_es: "En vuelo",   label_en: "In flight" },
  landed:    { bg: "#f9fafb", color: "#374151", label_es: "Aterrizó",   label_en: "Landed" },
  cancelled: { bg: "#fef2f2", color: "#dc2626", label_es: "Cancelado",  label_en: "Cancelled" },
  diverted:  { bg: "#fffbeb", color: "#d97706", label_es: "Desviado",   label_en: "Diverted" },
  unknown:   { bg: "#f9fafb", color: "#9ca3af", label_es: "Sin datos",  label_en: "Unknown" },
};

function FlightRow({ flight, lang, type, editMode, onPatchTime }) {
  const { data, loading } = useFlightData(flight.flightNumber, flight.date);
  const isEs = lang === "es";
  const fmtTime = iso => iso ? new Date(iso).toLocaleTimeString("es-CO", { hour:"2-digit", minute:"2-digit", timeZone:"America/Bogota" }) : "—";
  const fmtDate = iso => {
    if (!iso) return flight.date || "";
    return new Date(iso).toLocaleDateString("es-CO", { day:"numeric", month:"short", timeZone:"America/Bogota" });
  };
  const st = data?.status ? (STATUS_STYLE[data.status] || STATUS_STYLE.unknown) : null;
  const depTime = (data ? fmtTime(data.depActual || data.depScheduled) : null) || flight.time || "—";
  const arrTime = (data ? fmtTime(data.arrActual || data.arrEstimated || data.arrScheduled) : null) || flight.time || "—";
  const timeValue = type === "arrival" ? arrTime : depTime;
  const hasLiveTime = data && (type === "arrival"
    ? !!(data.arrActual || data.arrEstimated || data.arrScheduled)
    : !!(data.depActual || data.depScheduled));
  const canEditTime = editMode && onPatchTime && !hasLiveTime;

  return (
    <div className="flight-row-grid" style={{ display:"grid", gridTemplateColumns:"minmax(70px,90px) 1fr minmax(60px,90px) minmax(60px,90px)", alignItems:"center", gap:"8px 12px",
      padding:"12px 0", borderBottom:"1px solid #f3f4f6" }}>
      {/* Flight # */}
      <div>
        <div style={{ fontFamily:"monospace", fontWeight:700, fontSize:14, color:"#111", letterSpacing:".04em" }}>
          {flight.flightNumber || "—"}
        </div>
        {data?.airline && <div style={{ fontSize:9, color:"#9ca3af", marginTop:1 }}>{data.airline}</div>}
      </div>
      {/* Passenger */}
      <div>
        {(() => {
          const names = flight.name ? flight.name.split(/\s*\+\s*/).map(n=>n.trim()).filter(Boolean) : [];
          const typeLabel = type === "arrival" ? (isEs ? "llegada" : "arrival") : (isEs ? "salida" : "departure");
          const subtitle = names.length > 1
            ? `x${names.length} ${isEs ? "pax" : "people"}`
            : names.length === 1 ? `x1 ${isEs ? "pax" : "person"}` : null;
          return (<>
            {subtitle && <div style={{ fontSize:9, color:"#6b7280", marginBottom:2 }}>{subtitle}</div>}
            <div style={{ fontSize:12, color:"#374151", fontWeight:500 }}>
              {names.length ? names.join(" · ") : <span style={{ color:"#d1d5db" }}>—</span>}
            </div>
          </>);
        })()}
        {data?.depIata && data?.arrIata && (
          <div style={{ fontSize:9, color:"#9ca3af", marginTop:2 }}>{data.depIata} → {data.arrIata}</div>
        )}
      </div>
      {/* Date */}
      <div style={{ textAlign:"center" }}>
        <div style={{ fontSize:11, color:"#374151" }}>{fmtDate(data?.depScheduled)}</div>
        {data?.depDelay > 0 && <div style={{ fontSize:9, color:"#dc2626" }}>+{data.depDelay}m</div>}
      </div>
      {/* ARR for arrivals, DEP for departures */}
      <div style={{ textAlign:"center" }}>
        <div style={{ fontSize:10, color:"#9ca3af", textTransform:"uppercase", letterSpacing:".06em", marginBottom:2 }}>
          {type === "arrival" ? (isEs ? "Llega" : "Arr") : (isEs ? "Sale" : "Dep")}
        </div>
        {canEditTime ? (
          <input
            type="time"
            defaultValue={flight.time || ""}
            onBlur={e => { if (e.target.value !== flight.time) onPatchTime(e.target.value); }}
            className="no-print"
            style={{ width:"80px", fontSize:12, fontWeight:600, color:"#111", border:"1px solid #d1d5db", borderRadius:4, padding:"2px 4px", textAlign:"center", background:"#fffde7" }}
          />
        ) : (
          <div style={{ fontSize:13, fontWeight:600, color:"#111" }}>{loading ? "…" : timeValue}</div>
        )}
        {data?.gate && type === "departure" && <div style={{ fontSize:9, color:"#9ca3af" }}>Gate {data.gate}</div>}
        {st && (
          <span style={{ fontSize:8, fontWeight:700, padding:"1px 6px", borderRadius:99,
            background:st.bg, color:st.color, letterSpacing:".06em", textTransform:"uppercase" }}>
            {isEs ? st.label_es : st.label_en}
          </span>
        )}
      </div>
    </div>
  );
}

function FlightBlock({ kickoff, lang, type, editMode, onPatchFlight }) {
  let raw = [];
  const key = type === "arrival" ? "arrivals" : "departures";
  try { raw = JSON.parse(kickoff[key] || "[]").filter(f => f.flightNumber); } catch {}
  if (!raw.length) return null;

  // Group pax on the same flight + date into one entry (items 23 + 24)
  const normFn = s => (s || "").toUpperCase().replace(/\s/g, "");
  const grouped = {};
  raw.forEach(f => {
    const k = `${normFn(f.flightNumber)}_${f.date || ""}`;
    if (!grouped[k]) grouped[k] = { ...f, flightNumber: normFn(f.flightNumber), names: [], _groupKey: k };
    if (f.name) f.name.split(/\s*\+\s*/).forEach(n => { const t = n.trim(); if (t && !grouped[k].names.includes(t)) grouped[k].names.push(t); });
  });
  const flights = Object.values(grouped)
    .map(g => ({ ...g, name: g.names.join(" + ") }))
    .sort((a, b) => (a.date || "").localeCompare(b.date || "") || (a.time || "").localeCompare(b.time || ""));

  const isEs = lang === "es";
  const label = type === "arrival"
    ? (isEs ? "Vuelos de llegada" : "Arrival Flights")
    : (isEs ? "Vuelos de salida" : "Departure Flights");

  return (
    <div style={{ maxWidth:780, margin:"0 auto 24px", padding:"0 16px" }}>
      <div style={{ overflowX:"auto", borderRadius:16 }}>
        <div style={{ background:"#fff", border:"1px solid #e5e7eb", borderRadius:16, overflow:"hidden", minWidth:360 }}>
          {/* Header */}
          <div style={{ background:"#1a1814", padding:"14px 20px", display:"flex", alignItems:"center", gap:10 }}>
            <span style={{ fontSize:16 }}>{type === "arrival" ? "🛬" : "🛫"}</span>
            <span style={{ color:"#fff", fontWeight:700, fontSize:12, textTransform:"uppercase", letterSpacing:".1em" }}>{label}</span>
          </div>
          {/* Column headers */}
          <div style={{ display:"grid", gridTemplateColumns:"90px 1fr 90px 90px", gap:12,
            padding:"8px 20px", background:"#f9fafb", borderBottom:"1px solid #e5e7eb" }}>
            {[isEs?"Vuelo":"Flight", isEs?"Pasajero":"Passenger", isEs?"Fecha":"Date", type==="arrival"?(isEs?"Llega":"Arr"):(isEs?"Sale":"Dep")].map(h => (
              <div key={h} style={{ fontSize:9, fontWeight:600, color:"#9ca3af", textTransform:"uppercase", letterSpacing:".08em",
                textAlign: h === "Vuelo" || h === (isEs?"Pasajero":"Passenger") ? "left" : "center" }}>{h}</div>
            ))}
          </div>
          {/* Rows */}
          <div style={{ padding:"0 20px" }}>
            {flights.map((f, i) => (
              <FlightRow
                key={i}
                flight={f}
                lang={lang}
                type={type}
                editMode={editMode}
                onPatchTime={onPatchFlight ? (val) => onPatchFlight(f._groupKey, val) : undefined}
              />
            ))}
          </div>
          <div style={{ padding:"8px 20px 12px", textAlign:"right" }}>
            <span style={{ fontSize:9, color:"#d1d5db" }}>
              {isEs ? "Actualiza la página para refrescar datos en tiempo real" : "Refresh page for live data"}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

// Keep old name for arrival block placed at top
function FlightTracker({ kickoff, lang, editMode, onPatchFlight }) {
  return <FlightBlock kickoff={kickoff} lang={lang} type="arrival" editMode={editMode} onPatchFlight={onPatchFlight} />;
}
// Departure block placed at end
function DepartureTracker({ kickoff, lang, editMode, onPatchFlight }) {
  return <FlightBlock kickoff={kickoff} lang={lang} type="departure" editMode={editMode} onPatchFlight={onPatchFlight} />;
}

// Compact flight entry rendered inline within a day's item list
const normFlightNum = s => (s || "").toUpperCase().replace(/\s+/g, "");

function NotesField({ notes, onSave }) {
  const taRef = useRef();
  const insertLink = (e) => {
    e.preventDefault();
    const ta = taRef.current;
    if (!ta) return;
    const start = ta.selectionStart, end = ta.selectionEnd;
    const sel = ta.value.slice(start, end) || "texto";
    const url = (window.prompt("URL del hipervínculo:", "https://") || "").trim();
    if (!url) return;
    const wrapped = `[${sel}](${url})`;
    const newVal = ta.value.slice(0, start) + wrapped + ta.value.slice(end);
    ta.value = newVal;
    ta.style.height = "auto"; ta.style.height = ta.scrollHeight + "px";
    onSave(newVal);
    setTimeout(() => { ta.focus(); ta.setSelectionRange(start + wrapped.length, start + wrapped.length); }, 0);
  };
  return (
    <div style={{ position: "relative" }}>
      <button type="button" onMouseDown={insertLink}
        style={{ position:"absolute", top:2, right:0, fontSize:10, padding:"1px 5px", background:"#eff6ff", border:"1px solid #bfdbfe", borderRadius:4, cursor:"pointer", color:"#2563eb", zIndex:1 }}
        title="Insertar link">🔗</button>
      <textarea
        key={notes || ""}
        ref={taRef}
        defaultValue={notes || ""}
        placeholder="✍️ Nota interna..."
        rows={1}
        style={{
          display:"block", width:"100%", border:"none",
          borderBottom:"1px dashed #d1d5db", background:"transparent",
          resize:"none", fontFamily:"inherit", fontSize:11,
          lineHeight:1.7, color:"#6b7280", outline:"none",
          padding:"2px 0", marginBottom:6, overflow:"hidden",
        }}
        onInput={e => { e.target.style.height = "auto"; e.target.style.height = e.target.scrollHeight + "px"; }}
        onBlur={e => onSave(e.target.value)}
      />
    </div>
  );
}

// Convert simple markdown markers to HTML for note display
function noteToHtml(text) {
  if (!text) return "";
  const linkStyle = 'color:#2563eb;text-decoration:underline;';

  // Process line by line to handle bullets (- / • prefix) and boxes (> prefix)
  const lines = text
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .split("\n");

  const htmlLines = [];
  let inBulletList = false;
  let inBox = false;
  const boxLines = [];

  const inlineFormat = (s) => s
    .replace(/\[([^\]]+)\]\(\s*(https?:\/\/[^)]+?)\s*\)/g,
      (_, t, u) => `<a href="${driveViewUrl(u.trim())}" target="_blank" rel="noopener noreferrer" style="${linkStyle}">${t}</a>`)
    .replace(/(?<!href=")https?:\/\/[^\s<>"']+/g,
      url => `<a href="${url}" target="_blank" rel="noopener noreferrer" style="${linkStyle}">${url}</a>`)
    .replace(/\*\*(.+?)\*\*/gs, "<strong>$1</strong>")
    .replace(/__(.+?)__/gs, "<u>$1</u>")
    .replace(/_(.+?)_/gs, "<em>$1</em>")
    .replace(/~~(.+?)~~/gs, '<mark style="background:#fef08a;padding:0 2px;">$1</mark>')
    .replace(/\^\^(.+?)\^\^/gs, '<mark style="background:#bbf7d0;padding:0 2px;">$1</mark>')
    .replace(/==(.+?)==/gs, '<mark style="background:#bfdbfe;padding:0 2px;">$1</mark>')
    .replace(/%%(.+?)%%/gs, '<mark style="background:#fecaca;padding:0 2px;">$1</mark>');

  const flushBullets = () => { if (inBulletList) { htmlLines.push("</ul>"); inBulletList = false; } };
  const flushBox    = () => {
    if (inBox) {
      const inner = boxLines.map(inlineFormat).join("<br>");
      htmlLines.push(`<div style="border-left:3px solid #a5b4fc;background:#f5f3ff;padding:6px 10px;margin:4px 0;border-radius:0 6px 6px 0;font-size:inherit;">${inner}</div>`);
      boxLines.length = 0;
      inBox = false;
    }
  };

  for (const raw of lines) {
    const isBullet = /^[-•*]\s+/.test(raw);
    const isBox    = /^>\s*/.test(raw);

    if (isBullet) {
      flushBox();
      if (!inBulletList) { htmlLines.push('<ul style="margin:4px 0 4px 1.2em;padding:0;list-style:disc;">'); inBulletList = true; }
      htmlLines.push(`<li style="margin-bottom:2px;">${inlineFormat(raw.replace(/^[-•*]\s+/, ""))}</li>`);
    } else if (isBox) {
      flushBullets();
      inBox = true;
      boxLines.push(raw.replace(/^>\s*/, ""));
    } else {
      flushBullets();
      flushBox();
      htmlLines.push(raw === "" ? "<br>" : inlineFormat(raw));
    }
  }
  flushBullets();
  flushBox();

  return htmlLines.join("\n");
}
const NoteText = ({ text, style }) => (
  <span dangerouslySetInnerHTML={{ __html: noteToHtml(text) }} style={style} />
);

function InlineFlightRow({ flight, lang, type, editMode, onMoveUp, onMoveDown }) {
  const flightNum = normFlightNum(flight.flightNumber);
  const { data, loading } = useFlightData(flightNum, flight.date);
  const isEs = lang === "es";
  const fmtTime = iso => iso
    ? new Date(iso).toLocaleTimeString("es-CO", { hour:"2-digit", minute:"2-digit", timeZone:"America/Bogota" })
    : "";
  const displayTime = type === "arrival"
    ? (data ? fmtTime(data.arrActual || data.arrEstimated || data.arrScheduled) : (flight.time || ""))
    : (data ? fmtTime(data.depActual || data.depScheduled) : (flight.time || ""));
  const label = type === "arrival" ? (isEs ? "Llegada" : "Arrival") : (isEs ? "Salida" : "Departure");
  const btnStyle = (disabled) => ({
    border:"1px solid #d1d5db", borderRadius:3, background:"#fff",
    color: disabled ? "#d1d5db" : "#374151", cursor: disabled ? "default" : "pointer",
    fontSize:10, padding:"1px 5px", lineHeight:1.2,
  });

  return (
    <div style={{ display:"flex", alignItems:"center", gap:14, padding:"12px 40px", borderBottom:"1px solid #f3f4f6", background:"#fafafa", position:"relative" }}>
      {editMode && (
        <div className="no-print" style={{ position:"absolute", left:6, top:"50%", transform:"translateY(-50%)", display:"flex", flexDirection:"column", gap:2 }}>
          <button onClick={onMoveUp} disabled={!onMoveUp} style={btnStyle(!onMoveUp)}>↑</button>
          <button onClick={onMoveDown} disabled={!onMoveDown} style={btnStyle(!onMoveDown)}>↓</button>
        </div>
      )}
      <span style={{ fontSize:18, flexShrink:0 }}>{type === "arrival" ? "🛬" : "🛫"}</span>
      <div style={{ minWidth:52, fontFamily:"monospace", fontWeight:700, fontSize:13, color:"#111" }}>
        {loading ? "…" : (displayTime || "—")}
      </div>
      <div style={{ flex:1 }}>
        <div style={{ fontSize:12, fontWeight:600, color:"#374151" }}>
          {flightNum} — {label}
          {data?.depIata && data?.arrIata ? ` · ${data.depIata}→${data.arrIata}` : ""}
        </div>
        {flight.name && <div style={{ fontSize:11, color:"#9ca3af", marginTop:1 }}>{flight.name}</div>}
      </div>
    </div>
  );
}

function fmtPrice(v, currency) {
  const n = num(v);
  if (!n) return "";
  const isCop = currency === "COP" || (currency !== "USD" && n >= 10000);
  return isCop
    ? `$${n.toLocaleString("es-CO")} COP`
    : `$${n.toLocaleString("en-US")} USD`;
}

function parseJsonField(v) {
  if (Array.isArray(v)) return v;
  if (typeof v === "string" && v.trim().startsWith("[")) {
    try { return JSON.parse(v); } catch { return []; }
  }
  if (typeof v === "object" && v !== null) return Object.values(v);
  return [];
}

function matchCart(cartRaw, catalog, kickoff) {
  const cart = parseJsonField(cartRaw);
  const out = [];
  for (let item of cart) {
    // Keep boat details in sync with kickoff fields — build rich _boatData
    const _descForBoat = item.description_en || item.description_es || item.description || "";
    // Only flag as boat-trip if name has "boat/bote" + a trip-specific keyword, OR explicit badge/marker
    const _boatFoodEx = /lunch|box|food|catering|snack|chef|comida|almuerzo|photographer|photo|massage|masaje|spa|drink|bebida/i;
    const _boatTripKw = /\b(trip|tour|excursion|excursión|charter|rosario|barú|baru|transfer|isla|island|day trip|viaje)\b/i;
    const _nameMatchesBoat = (/bote|\bboat\b/i.test(item.name) || /bote|\bboat\b/i.test(item.name_en)) &&
                             !_boatFoodEx.test(item.name) && !_boatFoodEx.test(item.name_en) &&
                             (_boatTripKw.test(item.name) || _boatTripKw.test(item.name_en) || _boatTripKw.test(item.description_en || "") || _boatTripKw.test(item.description_es || ""));
    const _isBoatCandidate = _nameMatchesBoat || item._boatBadge || /\*\*(?:Boat|Bote):\*\*/i.test(_descForBoat);
    if (_isBoatCandidate && !_boatFoodEx.test(item.name) && !_boatFoodEx.test(item.name_en) && !/^(chef|food|catering)$/i.test(item.category || "")) {
      const bn = kickoff?.boatName || "";
      const dk = kickoff?.dock || "";
      const city = String(kickoff?.city || kickoff?._rowCity || "").toUpperCase();
      const isCtg = /CTG|CARTAGENA/.test(city);
      const isEs  = (kickoff?.lang || "en") === "es";
      const parseArr = (v) => {
        if (!v) return [];
        try { return JSON.parse(v); } catch {}
        return String(v).split('\n').map(s => s.trim()).filter(Boolean);
      };
      const parsePhotos = (v) => {
        if (!v) return [];
        try { return JSON.parse(v); } catch {}
        return String(v).split(/[\n,]+/).map(s => s.trim()).filter(Boolean);
      };

      // Default templates for Cartagena (Islas del Rosario) when fields are empty
      const CTG_TITLE_EN = "Boat trip to the Rosario Islands";
      const CTG_TITLE_ES = "Paseo en Bote — Islas del Rosario";
      const CTG_DESC_EN  = "The Rosario Islands is an archipelago located off the coast of Colombia, approximately 100 kilometres (62 miles) from Cartagena. It is one of the 46 Natural National Parks of Colombia.";
      const CTG_DESC_ES  = "Las Islas del Rosario es un archipiélago ubicado frente a las costas de Colombia, a aproximadamente 100 km de Cartagena. Es uno de los 46 Parques Nacionales Naturales de Colombia.";
      const CTG_BULLETS_EN = [
        "It takes about an hour to get there.",
        "Please note there's very little regulation at the islands — locals tend to overcharge tourists, that's why we try to stock the boat with everything you may need.",
        "We can stock the boat with essentials like ice, water, sunscreen, cups and napkins. Let us know at least 24 hours before the trip if you'd like extras like beer, snacks, etc.",
        "Boats return around 3:30 PM because the water gets choppy in the afternoon. All boats must be at the dock by 5:00 PM.",
      ];
      const CTG_BULLETS_ES = [
        "El viaje en bote dura aproximadamente una hora.",
        "En las islas hay poca regulación — los locales suelen cobrar de más a turistas, por eso intentamos surtir el bote con todo lo que puedan necesitar.",
        "Podemos surtir el bote con hielo, agua, protector solar, vasos y servilletas. Avísanos con al menos 24 horas de anticipación si quieren adicionales como cervezas, snacks, etc.",
        "Los botes regresan alrededor de las 3:30 PM porque el mar se agita en la tarde. Todos los botes deben estar en el muelle a las 5:00 PM.",
      ];
      const CTG_NOTE_EN = "Below you'll find all the options for your boat day — food, beach clubs, water activities and places to visit. Once you've chosen, we'll coordinate the full itinerary. Keep in mind that some water activities (fliteboard, flitescooter) can only be done in Barú, not in the Rosario Islands, so we'll coordinate times accordingly.";
      const CTG_NOTE_ES = "A continuación encontrarás todas las opciones para el día de bote: comida, clubes de playa, actividades acuáticas y lugares para visitar. Cuando elijas, coordinamos el itinerario completo. Ten en cuenta que algunas actividades acuáticas (fliteboard, flitescooter) solo se pueden hacer en Barú, no en las Islas del Rosario.";

      // Parse boat name / dock from item's description when kickoff fields are empty
      const descText = item.description_en || item.description_es || "";
      const parsedBoat = /\*\*(?:Boat|Bote):\*\*\s*([^\n*]{1,60})/i.exec(descText);
      const parsedDock = /\*\*(?:Dock|Muelle):\*\*\s*([^\n*]{1,60})/i.exec(descText);
      const finalBn = bn || (parsedBoat ? parsedBoat[1].trim() : "");
      const finalDk = dk || (parsedDock ? parsedDock[1].trim() : "");

      const userBullets = parseArr(kickoff?.boatBullets);
      item = {
        ...item,
        description:    finalDk,  // BoatDetailCard reads it.description for dock
        description_es: finalDk,
        description_en: finalDk,
        location: finalBn,
        _boatBadge: true,
        _boatData: {
          title:         kickoff?.boatTitle || (isCtg ? (isEs ? CTG_TITLE_ES : CTG_TITLE_EN) : ""),
          departureTime: kickoff?.boatDepartureTime || "",
          description:   kickoff?.boatDescription   || (isCtg ? (isEs ? CTG_DESC_ES  : CTG_DESC_EN)  : ""),
          bullets:       userBullets.length ? userBullets : (isCtg ? (isEs ? CTG_BULLETS_ES : CTG_BULLETS_EN) : []),
          note:          kickoff?.boatNote           || (isCtg ? (isEs ? CTG_NOTE_ES  : CTG_NOTE_EN)  : ""),
          photos:        parsePhotos(kickoff?.boatPhotos).map(driveImgUrl).filter(Boolean),
          addons:        [...new Set([...parseArr(kickoff?.boatAddons), ...parseArr(item.boatAddons)])],
        },
      };
    }
    if (item.ghost) continue;
    if (item.type === "block") {
      if (item.html) out.push({ cartItem: item, service: null, isBlock: true });
      continue;
    }
    const itemName = cl(item.displayName || item.name || "");
    if (!itemName) continue;
    const sku = cl(item.sku);
    const id  = cl(item.id);
    const nl  = itemName.toLowerCase();
    // Only match catalog for items that came from catalog (have a sku or non-preset id)
    const isCheckinOut = /check.?in|check.?out/i.test(itemName);
    const isPreset = isCheckinOut || (!sku && (!id || id.startsWith("preset_") || id.startsWith("manual_")));
    const s = isPreset ? null : (
      catalog.find(s => sku && s.sku === sku) ||
      catalog.find(s => id  && String(s.id) === id) ||
      catalog.find(s => nl  && s.name.toLowerCase() === nl)
    );
    // Always include the item; use catalog data when matched, cart item's own data otherwise
    const svc = s || {
      name: item.name || item.displayName || "",
      name_en: item.name_en || item.name || "",
      description: { es: item.description_es || item.description || "", en: item.description_en || item.description || "" },
      descriptionEs: item.description_es || item.description || "",
      descriptionEn: item.description_en || item.description || "",
      image: driveImgUrl(item.image || ""),
      images: (Array.isArray(item.images) ? item.images : []).map(driveImgUrl).filter(Boolean),
      category: item.category || "",
      location: item.location || "",
      city: item.city || "",
      schedule: "",
      cancellation: item.cancellation || "",
      dressCode: "",
      dressCode_en: "",
      deposit: item.deposit || "",
      menuUrl: item.menuUrl || "",
      mapsUrl: item.mapsUrl || "",
      pdf_url: item.pdf_url || "",
      quickbooksCode: item.quickbooksCode || "",
      family_friendly: false,
      highlights: [],
      highlights_en: [],
      includes: "",
      priceUnit: item.priceUnit || "",
      priceTiers: "",
    };
    out.push({ cartItem: item, service: svc });
  }
  return out;
}

const CITY_FULL = { CTG:"cartagena", MDE:"medellín", CDMX:"ciudad de méxico", TUL:"tulum", BOG:"bogotá" };
function normCity(c) {
  const u = String(c || "").trim().toUpperCase();
  return CITY_FULL[u] || String(c || "").trim().toLowerCase();
}

function buildDays(matched, lang, dayMeta, tripCityRaw, clientType = 1) {
  const ct = String(clientType).includes("2") ? 2 : 1;
  const tripCities = String(tripCityRaw || "").split(",").map(normCity).filter(Boolean);
  const svcMatchesTrip = (svcCity) => {
    if (!svcCity || !tripCities.length) return true;
    const n = normCity(svcCity);
    return tripCities.some(tc => tc === n || tc.includes(n) || n.includes(tc));
  };

  const map = new Map();
  matched.forEach(({ cartItem, service, isBlock }, idx) => {
    const key = cl(cartItem?.dayLabel || cartItem?.day || "Itinerary");
    if (!map.has(key)) map.set(key, []);
    if (isBlock) {
      map.get(key).push({ isBlock: true, cartItem, sort: Number(cartItem.sortOrder ?? idx), _rawCartItem: cartItem });
      return;
    }
    const _cartDescEs = (cartItem.description_es || cartItem.description || "").trim();
    const _cartDescEn = (cartItem.description_en || cartItem.description || "").trim();
    const _isTbcEs = /^tbc$/i.test(_cartDescEs);
    const _isTbcEn = /^tbc$/i.test(_cartDescEn);
    const desc = lang === "es"
      ? ((!_isTbcEs && _cartDescEs) || service.description?.es || service.descriptionEs || service.description?.en || service.descriptionEn || "")
      : ((!_isTbcEn && _cartDescEn) || service.description?.en || service.descriptionEn || service.description?.es || service.descriptionEs || "");
    const rawLoc = lang === "es" ? (service.location_es || service.location || "") : (service.location || "");
    const locLower = rawLoc.toLowerCase();
    const locMentionsOtherCity = Object.values(CITY_FULL).some(cn => locLower.includes(cn) && !tripCities.includes(cn));
    const cityMatches = svcMatchesTrip(service.city) && !locMentionsOtherCity;
    map.get(key).push({
      sort         : Number(cartItem.sortOrder ?? idx),
      time         : cl(cartItem.timeLabel || cartItem.time || cartItem.startTime || ""),
      schedule     : cl(cartItem.schedule !== undefined ? cartItem.schedule : (service.schedule || "")),
      duration     : cl(cartItem.duration || service.duration || ""),
      title        : cl(lang === "en"
        ? (cartItem.displayName || cartItem.name_en || service.name_en || service.name || cartItem.name || "")
        : (cartItem.displayName || cartItem.name    || service.name    || "")),
      description  : desc,
      highlights   : cartItem.highlights !== undefined
        ? cartItem.highlights
        : (lang === "es" ? (service.highlights || []) : (service.highlights_en || service.highlights || [])),
      includes     : service.includes   || "",
      location     : cityMatches ? rawLoc : "",
      address      : service.address    || "",
      city         : service.city       || "",
      price        : cartItem.priceOverride_cop || cartItem.price_cop || (cityMatches ? (ct === 2 ? (service.price_tier_2 || service.price_cop || service.priceCop || "") : (service.price_tier_1 || service.price_cop || service.priceCop || "")) : ""),
      priceIsOverride: !!cartItem.priceOverride_cop,
      priceInputCurrency: cartItem.priceInputCurrency || null,
      priceUsd     : cartItem.priceUsd != null ? num(cartItem.priceUsd) : (cityMatches ? num(service.price_tier_1 || service.priceTier1 || 0) : 0),
      priceUnit    : cartItem.priceUnit || service.priceUnit || "",
      pax          : Number(cartItem.pax || 0),
      deposit      : cartItem.deposit      !== undefined ? cartItem.deposit      : (service.deposit      || ""),
      cancellation : cartItem.cancellation !== undefined ? cartItem.cancellation : (service.cancellation || ""),
      menuUrl      : service.menuUrl    || "",
      mapsUrl      : service.mapsUrl    || "",
      pdf_url      : cartItem.pdf_url   || service.pdf_url || "",
      image        : service.image || driveImgUrl(cartItem.image || "") || "",
      serviceImages: (() => {
        const imgs = Array.isArray(service.images) ? service.images : (service.image ? [service.image] : []);
        return imgs.filter(Boolean);
      })(),
      cartImages   : (() => {
        const arr = Array.isArray(cartItem.images) ? cartItem.images : [];
        const s = cartItem.image || "";
        const all = [...arr]; if (s && !all.includes(s)) all.unshift(s);
        return all.map(driveImgUrl).filter(Boolean);
      })(),
      qbCode       : service.quickbooksCode || service.quickbooks_code || "",
      category     : service.category   || cartItem.category || "",
      familyFriendly: !!(service.family_friendly),
      dressCode    : cl(lang === "en"
        ? (cartItem.dressCode_en !== undefined ? cartItem.dressCode_en : (service.dressCode_en || service.dress_code_en || ""))
        : (cartItem.dressCode    !== undefined ? cartItem.dressCode    : (service.dressCode    || service.dress_code    || ""))),
      confirmed    : cartItem.confirmed === true ? true : cartItem.confirmed === false ? false : null,
      tbc          : cartItem.tbc === true,
      confirmation : cartItem.confirmation || "",
      priceTiers      : cartItem.priceTiers || (lang === "en" ? (service.priceTiers_en || service.priceTiers) : (service.priceTiers || service.priceTiers_en)) || service.price_tiers || "",
      tierQuantities  : cartItem.tierQuantities || [],
      tierTotal       : cartItem.tierTotal || 0,
      _boatBadge      : !!cartItem._boatBadge,
      _boatData       : cartItem._boatData || null,
      _noImgBlock     : !!cartItem.noImgBlock,
      notes           : cartItem.notes || "",
      passengers      : cartItem.passengers || "",
      _subItems       : Array.isArray(cartItem.subItems) ? cartItem.subItems : null,
      _rawCartItem    : cartItem,
    });
  });
  // Respect dayMeta order if provided
  const metaList   = Array.isArray(dayMeta) ? dayMeta : [];
  const metaLabels = metaList.map(dm => cl(dm.label)).filter(Boolean);
  const extraLabels = [...map.keys()].filter(k => !metaLabels.includes(k));
  const orderedLabels = [...metaLabels.filter(l => map.has(l)), ...extraLabels];

  const parseTime = t => {
    const s = String(t || "").trim();
    const m24 = s.match(/^(\d{1,2}):(\d{2})(?:\s*(?:AM|PM))?/i);
    if (!m24) return Infinity;
    let h = +m24[1], min = +m24[2];
    const ampm = s.match(/(\d{1,2}:\d{2})\s*(AM|PM)/i);
    if (ampm) {
      const pm = ampm[2].toUpperCase() === "PM";
      if (pm && h !== 12) h += 12;
      if (!pm && h === 12) h = 0;
    }
    return h * 60 + min;
  };
  return orderedLabels.map(label => {
    const dm = metaList.find(d => cl(d.label) === label);
    // sortOrder is the primary key (manual order set in the canvas / edit mode).
    // Time is a tiebreaker when two items share the same sortOrder.
    // Category is a final tiebreaker: transportation (arrive/depart) before services (check-in/out).
    const catPriority = item => {
      const cat = String((item.isBlock ? item.cartItem?.category : item.category) || "").toLowerCase();
      if (cat.includes("transport")) return 0;
      if (cat.includes("service"))   return 2;
      return 1;
    };
    const items = (map.get(label) || []).sort((a, b) => {
      if (a.sort !== b.sort) return a.sort - b.sort;
      const rawA = a.time || (a.isBlock ? cl(a.cartItem?.timeLabel || a.cartItem?.time || "") : "");
      const rawB = b.time || (b.isBlock ? cl(b.cartItem?.timeLabel || b.cartItem?.time || "") : "");
      const tA = parseTime(rawA);
      const tB = parseTime(rawB);
      const pA = catPriority(a), pB = catPriority(b);
      if (tA < 9999 && tB < 9999) return tA - tB;
      if (pA !== pB) return pA - pB;
      if (tA < 9999) return -1;
      if (tB < 9999) return 1;
      return 0;
    });
    // Day band shows label; subtitle shows the descriptive title if set
    return { label, title: dm?.title || "", date: dm?.date || "", items, isSection: dm?.isSection || false };
  });
}

function splitList(v) {
  if (Array.isArray(v)) return v.filter(Boolean);
  return cl(v)
    .split(/[\n•·;|\/]+/)
    .map(s => s.replace(/^[-–—*]\s*/, "").trim())
    .filter(Boolean);
}

/* ═══════════════════════════════════════════════════════════
   CSS  — Premium editorial style, print-safe
═══════════════════════════════════════════════════════════ */
const CSS = `
  @import url('https://fonts.googleapis.com/css2?family=Inter:ital,opsz,wght@0,14..32,300;0,14..32,400;0,14..32,500;0,14..32,600;0,14..32,700;1,14..32,400&family=Playfair+Display:wght@400;600;700&display=swap');

  *{box-sizing:border-box;margin:0;padding:0;}
  html,body,.root{
    font-family:'Inter',system-ui,-apple-system,sans-serif;
    background:#e8e8e8;
    color:#111;
    -webkit-font-smoothing:antialiased;
  }

  /* ── Print rules ── */
  @media print{
    html,body,.root{background:#fff;}
    .no-print{display:none!important;}
    .page{
      page-break-after:always;
      break-after:page;
      box-shadow:none!important;
      margin:0!important;
      border-radius:0!important;
    }
    .page:last-child{page-break-after:avoid;break-after:avoid;}
    @page{margin:0;size:A4 portrait;}
    body{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}
    a{color:inherit!important;text-decoration:none!important;}
  }

  /* ── Page shell ── */
  .page{
    width:794px;
    min-height:1122px;
    margin:0 auto 28px;
    background:#fff;
    display:flex;
    flex-direction:column;
    box-shadow:0 4px 24px rgba(0,0,0,.12);
    border-radius:3px;
    overflow:hidden;
    position:relative;
  }

  /* ── Page header strip ── */
  .ph{
    display:flex;
    justify-content:space-between;
    align-items:center;
    padding:10px 40px;
    border-bottom:1px solid #e8e8e8;
    flex-shrink:0;
  }
  .ph-left{font-size:9.5px;color:#999;line-height:1.6;}
  .ph-left b{display:block;font-size:10px;color:#222;font-weight:600;letter-spacing:.2px;}
  .ph-left span{display:block;}
  .ph-right{
    font-size:10px;font-weight:700;letter-spacing:1.5px;
    text-transform:uppercase;color:#111;
  }

  /* ── Page footer ── */
  .pf{
    display:flex;justify-content:space-between;align-items:center;
    padding:8px 40px;border-top:1px solid #e8e8e8;
    margin-top:auto;flex-shrink:0;
    font-size:9px;color:#ccc;letter-spacing:.4px;
  }

  /* ══════════════════════════════════════
     COVER PAGE
  ══════════════════════════════════════ */
  .cover-hero{
    width:100%;height:320px;
    object-fit:cover;object-position:center 30%;
    display:block;flex-shrink:0;
  }
  .cover-hero-placeholder{
    width:100%;height:320px;flex-shrink:0;
    background:linear-gradient(150deg,#0a0a0a 0%,#1a1a1a 50%,#222 100%);
    display:flex;align-items:flex-end;padding:32px 40px;
  }

  .cover-body{padding:32px 40px 24px;flex:1;display:flex;flex-direction:column;}
  .cover-eyebrow{
    font-size:12px;letter-spacing:3px;text-transform:uppercase;
    color:#888;margin-bottom:14px;font-weight:600;
  }
  .cover-title{
    font-family:'Playfair Display','Georgia',serif;
    font-size:34px;font-weight:700;line-height:1.1;
    letter-spacing:-.5px;color:#111;margin-bottom:8px;
  }
  .cover-subtitle{
    font-size:14px;color:#666;margin-bottom:4px;font-weight:400;letter-spacing:.1px;
  }
  .cover-dates{font-size:16px;color:#555;margin-bottom:28px;font-weight:500;}

  .cover-rule{height:1px;background:linear-gradient(90deg,#111 0,#e0e0e0 100%);margin:0 0 24px;width:80px;}

  /* Accommodation info grid */
  .cover-info-grid{display:flex;gap:12px;margin-bottom:24px;flex-wrap:wrap;}
  .cover-info-card{
    flex:1;min-width:160px;
    border:1px solid #e8e8e8;border-radius:10px;
    padding:14px 16px;background:#fafafa;
  }
  .cover-info-label{
    font-size:8px;letter-spacing:2.5px;text-transform:uppercase;
    color:#ccc;margin-bottom:7px;font-weight:500;
  }
  .cover-info-value{font-size:13.5px;font-weight:600;color:#111;line-height:1.3;}
  .cover-info-sub{font-size:11px;color:#888;margin-top:4px;line-height:1.55;}

  .cover-note{
    font-size:12.5px;color:#555;line-height:1.85;
    max-width:540px;margin-bottom:24px;font-style:italic;
  }
  .cover-footer-note{
    font-size:11px;color:#777;line-height:1.8;
    border-top:1px solid #ebebeb;padding-top:16px;
    margin-top:auto;
  }

  /* ══════════════════════════════════════
     TRIP SUMMARY PAGE
  ══════════════════════════════════════ */
  .section-eyebrow{
    padding:18px 40px 10px;
    font-size:8.5px;letter-spacing:3.5px;text-transform:uppercase;color:#ccc;
    border-bottom:1px solid #ebebeb;flex-shrink:0;font-weight:500;
  }
  .section-title{
    padding:14px 40px 18px;
    font-family:'Playfair Display','Georgia',serif;
    font-size:22px;font-weight:700;letter-spacing:-.2px;color:#111;
  }

  .sum-body{padding:4px 40px 24px;flex:1;}
  .sum-day-block{margin-bottom:22px;}
  .sum-day-header{
    display:flex;align-items:center;gap:10px;
    margin-bottom:9px;padding-bottom:6px;
    border-bottom:1px solid #f0f0f0;
  }
  .sum-day-num{
    font-size:8px;letter-spacing:2px;text-transform:uppercase;
    color:#bbb;font-weight:600;flex-shrink:0;
  }
  .sum-day-label{font-size:13px;font-weight:700;color:#111;background:#f5f5f4;border-radius:4px;padding:1px 7px;}
  .sum-day-sub{font-size:10px;color:#888;margin-left:6px;font-weight:500;text-transform:uppercase;letter-spacing:.8px;}
  .sum-svc-row{
    display:flex;gap:12px;
    font-size:11px;color:#666;
    padding:3px 0 3px 0;
    align-items:baseline;
  }
  .sum-svc-time{
    min-width:48px;color:#888;flex-shrink:0;
    font-variant-numeric:tabular-nums;font-size:10px;font-weight:500;
  }
  .sum-svc-name{flex:1;color:#444;font-weight:400;}
  .sum-svc-loc{color:#ccc;font-size:10px;flex-shrink:0;}

  /* ══════════════════════════════════════
     PRE-TRIP PAGE
  ══════════════════════════════════════ */
  .pretrip-body{padding:4px 40px 24px;flex:1;}
  .pretrip-block{margin-bottom:20px;}
  .pretrip-h3{
    font-size:9px;font-weight:700;letter-spacing:2.5px;
    text-transform:uppercase;color:#bbb;margin-bottom:10px;
    padding-bottom:6px;border-bottom:1px solid #f0f0f0;
  }
  .pretrip-line{
    font-size:12px;color:#444;line-height:1.9;
    padding:2px 0;
  }
  .pretrip-link{
    font-size:12px;color:#1d4ed8;text-decoration:underline;
    display:block;padding:3px 0;line-height:1.7;
  }
  .pretrip-note{
    font-size:11.5px;color:#666;line-height:1.85;
    background:#fafafa;border-left:3px solid #e0e0e0;
    padding:10px 14px;border-radius:0 6px 6px 0;
    margin-top:8px;
  }

  /* ══════════════════════════════════════
     INFO PAGE
  ══════════════════════════════════════ */
  .info-body{padding:4px 40px 24px;flex:1;}
  .info-block{margin-bottom:20px;}
  .info-h3{
    font-size:9px;font-weight:700;letter-spacing:2.5px;
    text-transform:uppercase;color:#bbb;margin-bottom:10px;
    padding-bottom:6px;border-bottom:1px solid #f0f0f0;
  }
  .info-p{font-size:12px;color:#555;line-height:1.85;margin-bottom:6px;}

  /* ══════════════════════════════════════
     DAY BAND
  ══════════════════════════════════════ */
  .day-band{
    background:#111;
    padding:14px 40px;
    display:flex;align-items:center;gap:0;
    flex-shrink:0;
  }
  .day-band-inner{flex:1;min-width:0;}
  .day-band-row{display:flex;align-items:baseline;gap:10px;}
  .day-band-sup{
    font-size:8px;letter-spacing:3.5px;text-transform:uppercase;
    color:#555;flex-shrink:0;font-weight:500;
  }
  .day-band-label{
    font-size:12px;font-weight:400;color:#aaa;line-height:1.2;letter-spacing:.2px;
  }
  .day-band-title{
    font-size:16px;color:#fff;margin-top:4px;
    font-weight:700;letter-spacing:-.1px;text-transform:none;
  }
  .day-band--section{
    background:#f4f4f4;border-top:1px solid #e5e7eb;
  }
  .day-band--section .day-band-label{
    font-size:14px;font-weight:600;color:#374151;letter-spacing:.2px;
  }
  .day-band--section .day-band-title{
    color:#6b7280;
  }

  /* ══════════════════════════════════════
     EVENT CARD — horizontal layout
     Image LEFT (40%) · Content RIGHT (60%)
  ══════════════════════════════════════ */
  .ev{
    display:flex;
    border-bottom:1px solid #f0f0f0;
    break-inside:avoid;
    page-break-inside:avoid;
    min-height:200px;
  }
  .ev:last-child{border-bottom:none;}

  /* Image column */
  .ev-img-col{
    width:40%;flex-shrink:0;
    background:#f0f0f0;
    overflow:hidden;
  }
  .ev-img-col img{
    width:100%;height:100%;
    object-fit:cover;object-position:center top;
    display:block;
  }
  .ev-img-none{
    width:40%;flex-shrink:0;min-height:200px;
    background:linear-gradient(145deg,#f5f5f5 0%,#ebebeb 100%);
    display:flex;align-items:center;justify-content:center;
  }
  .ev-img-none-icon{font-size:24px;opacity:.15;}

  /* Content column */
  .ev-content{
    flex:1;min-width:0;padding:22px 28px 20px;
    display:flex;flex-direction:column;
    overflow-wrap:break-word;word-break:break-word;
  }

  /* Meta: time · duration */
  .ev-meta{
    font-size:9px;letter-spacing:2px;text-transform:uppercase;
    color:#888;margin-bottom:10px;font-weight:700;
  }
  .ev-time-badge{
    display:inline-flex;align-items:center;gap:5px;
    font-size:10px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;
    color:#92400e;background:#fff7ed;border:1px solid #fed7aa;border-radius:20px;
    padding:3px 10px;margin-bottom:10px;
  }
  .ev-time-dur{font-weight:400;color:#b45309;letter-spacing:.5px;}

  /* Title + price row */
  .ev-title-row{
    display:flex;justify-content:space-between;align-items:flex-start;
    gap:14px;margin-bottom:4px;
  }
  .ev-title{
    font-size:16px;font-weight:700;line-height:1.2;color:#111;
    letter-spacing:-.2px;
  }
  .ev-price-col{text-align:right;flex-shrink:0;}
  .ev-price-label{
    font-size:7.5px;letter-spacing:2px;text-transform:uppercase;
    color:#ccc;display:block;margin-bottom:3px;font-weight:500;
  }
  .ev-price-val{font-size:13px;font-weight:700;color:#111;}
  .ev-price-tiers{font-size:10px;color:#6b7280;margin-top:2px;white-space:pre-line;}

  .ev-location{font-size:11px;color:#aaa;margin-bottom:11px;letter-spacing:.1px;}

  /* Links */
  .ev-links{display:flex;gap:14px;margin-bottom:11px;flex-wrap:wrap;}
  .ev-link{font-size:10.5px;color:#1d4ed8;text-decoration:underline;font-weight:500;}

  /* Description */
  .ev-desc{
    font-size:11.5px;color:#444;line-height:1.8;
    margin-bottom:11px;
  }

  /* Lists */
  .ev-list-block{margin-bottom:10px;}
  .ev-list-label{
    font-size:8px;font-weight:600;letter-spacing:2px;
    text-transform:uppercase;color:#ccc;margin-bottom:6px;
  }
  .ev-list-item{
    font-size:11px;color:#555;
    padding:2px 0 2px 14px;
    position:relative;line-height:1.6;
  }
  .ev-list-item::before{
    content:"–";position:absolute;left:0;color:#ccc;
  }

  /* Terms */
  .ev-terms{
    font-size:10px;color:#aaa;line-height:1.7;
    margin-bottom:8px;padding-top:8px;
    border-top:1px solid #f5f5f5;
  }
  .ev-terms b{color:#888;font-weight:600;}

  /* Footer */
  .ev-footer{
    margin-top:auto;padding-top:10px;
    font-size:9.5px;color:#ccc;line-height:1.6;
  }
  .ev-footer-link{color:#1d4ed8;text-decoration:underline;}
  /* QuickBooks machine-readable service lines — small gray, always in PDF text layer */
  .ev-qb{
    color:#c8c8c8;
    font-size:7.5px;
    font-family:'Courier New',Courier,monospace;
    line-height:1.4;
    margin-top:3px;
    letter-spacing:.2px;
  }

  /* ── QB Billing block — last page ── */
  .qb-billing-block{
    margin:0 40px 0;
    padding:10px 14px 8px;
    border:1px solid #f0f0f0;
    border-radius:6px;
    background:#fafafa;
  }
  .qb-billing-label{
    font-size:7px;letter-spacing:2.5px;text-transform:uppercase;
    color:#ccc;font-weight:600;margin-bottom:6px;
  }
  .qb-billing-line{
    font-size:8px;
    font-family:'Courier New',Courier,monospace;
    color:#bbb;
    line-height:1.7;
    letter-spacing:.2px;
  }

  /* Family Friendly badge */
  .ev-ff{
    display:inline-flex;align-items:center;gap:4px;
    background:#ecfdf5;border:1px solid #a7f3d0;color:#059669;
    border-radius:99px;padding:2px 9px;font-size:9px;font-weight:600;
    margin-bottom:9px;letter-spacing:.3px;
  }

  /* Recommendation badge — shown when item is NOT confirmed */
  .ev-rec-badge{
    display:inline-flex;align-items:center;gap:5px;
    background:#fefce8;border:1px solid #fde68a;color:#92400e;
    border-radius:6px;padding:4px 10px;font-size:9.5px;font-weight:600;
    margin-bottom:10px;letter-spacing:.3px;
  }
  /* Recommendation card gets a subtle amber left border */
  .ev-recommendation{
    border-left:3px solid #fbbf24;
  }

  /* ── Edit mode ── */
  .edit-mode-bar{
    position:fixed;top:0;left:0;right:0;z-index:200;
    background:#1d4ed8;color:#fff;
    padding:9px 24px;
    display:flex;align-items:center;justify-content:space-between;gap:12px;
    font-size:12px;font-family:'Inter',sans-serif;
    box-shadow:0 2px 16px rgba(0,0,0,.3);
  }
  .edit-mode-bar b{font-weight:700;}
  @media print{
    .edit-mode-bar{display:none!important;}
    [contenteditable]{border-bottom:none!important;outline:none!important;}
  }
`;

/* ═══════════════════════════════════════════════════════════
   SHARED PAGE HEADER
═══════════════════════════════════════════════════════════ */
const CONCIERGE_TITLE_MAP = {
  "Carolina Lopez":         "Senior Concierge Cartagena",
  "Daniela Becerra":        "Senior Concierge Medellín",
  "Nataly Cruz":            "Senior Concierge Mexico City",
  "Giulia Lorini Serrato":  "Senior Concierge Mexico City",
  "Natalia Peniche":        "Senior Concierge Mexico City",
};

function PH({ kickoff }) {
  const rawName = kickoff.assignedConciergeName || kickoff.assignedConcierge || "";
  // Strip purely numeric tokens (e.g. phone numbers stored before the name)
  const name  = rawName.split(",").map(s => s.trim()).filter(s => s && !/^\d+$/.test(s)).join(", ");
  const email = kickoff.assignedConciergeEmail || "";
  const _ctitles = [...new Set(name.split(",").map(n => CONCIERGE_TITLE_MAP[n.trim()]).filter(Boolean))];
  const _hasColombia = _ctitles.some(t => /Cartagena|Medellín/i.test(t));
  const _hasMexico   = _ctitles.some(t => /Mexico City/i.test(t));
  const _autoTitle   = (_hasColombia && _hasMexico)
    ? "Senior Concierge Colombia & Mexico"
    : _ctitles.join(" & ");
  const title = kickoff.conciergeTitle || _autoTitle || "";
  return (
    <div className="ph">
      <div className="ph-left">
        {name  && <b>{name}</b>}
        {title && <span style={{ color:"#9a7d52", fontSize:"0.85em" }}>{title}</span>}
        {email && <span>{email}</span>}
        {!name && <span>Two Travel Concierge</span>}
      </div>
      <img src={ttLogo} alt="Two Travel" style={{ height:26, objectFit:"contain", opacity:0.8, flexShrink:0 }} />
    </div>
  );
}

function PF({ n, total }) {
  return (
    <div className="pf">
      <span>two.travel · Concierge Services</span>
      {total > 0 && <span>{n} / {total}</span>}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   PAGE 1: COVER
═══════════════════════════════════════════════════════════ */
function CoverPage({ kickoff, total, lang, editMode, checkinResponses = [] }) {
  const a   = kickoff;
  const isEs = lang === "es";

  const cityLabel = String(a.city||"").split(",").map(c=>({CTG:"Cartagena",MDE:"Medellín",CDMX:"Ciudad de México",TUL:"Tulum",BOG:"Bogotá"})[c.trim().toUpperCase()]||c.trim()).filter(Boolean).join(" & ");
  const titleLine = a.tripName || cityLabel || "Two Travel Concierge";

  // Always use full month names; re-derive from ISO dates if available
  const fmtFullDate = (iso) => {
    try { return new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric" }); } catch { return iso; }
  };
  const displayTripDates = (() => {
    if (a.arrivalDate) {
      const endDate = (a.departureDate2 && a.departureDate2 > (a.departureDate || "")) ? a.departureDate2 : a.departureDate;
      if (endDate) {
        const yr = new Date(endDate + "T12:00:00").getFullYear();
        return `${fmtFullDate(a.arrivalDate)} – ${fmtFullDate(endDate)}, ${yr}`;
      }
    }
    return a.tripDates || "";
  })();

  const coverImgUrl = a.coverPhotoId
    ? `https://lh3.googleusercontent.com/d/${a.coverPhotoId}`
    : null;

  return (
    <div className="page">
      {/* Hero — branded city photo if selected, else dark + logo */}
      {coverImgUrl ? (
        <img src={coverImgUrl} alt="Cover"
          style={{ width:"100%", height:320, objectFit:"cover", objectPosition:"center 30%", display:"block", flexShrink:0 }}
          onError={e => { e.target.style.display="none"; }}
        />
      ) : (
        <div style={{ width:"100%", height:320, flexShrink:0, background:"linear-gradient(150deg,#0a0a0a 0%,#1a1a1a 50%,#222 100%)", display:"flex", alignItems:"center", justifyContent:"center" }}>
          <img src={ttLogo} alt="Two Travel"
            style={{ maxHeight:160, maxWidth:380, objectFit:"contain", filter:"brightness(0) invert(1)" }}
          />
        </div>
      )}

      <PH kickoff={a}/>

      <div className="cover-body">
        {a.city && (
          <Editable
            tag="div" className="cover-eyebrow" editMode={editMode}
            value={`${cityLabel} ${isEs ? "Itinerario Concierge" : "Concierge Itinerary"}`}
          />
        )}
        <Editable tag="div" className="cover-title" editMode={editMode} value={titleLine}/>
        {/* Show tripDates once — clearly below the guest name */}
        {displayTripDates && (
          <Editable tag="div" className="cover-dates" editMode={editMode} value={displayTripDates}/>
        )}

        <div className="cover-rule"/>

        {/* Accommodation / stay block — single unified card */}
        {(a.accommodationName || a.groupSize || a.checkIn || a.checkOut) && (
          <div style={{ marginBottom: 24 }}>
            <div className="cover-info-card" style={{ padding: 0, overflow: "hidden", display: "flex", flexDirection: "row" }}>
              {/* Photo — contained box on the left, shows full image without cropping */}
              {a.accommodationPhoto && (
                <div style={{ flexShrink: 0, width: 130, background: "#f3f4f6", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
                  <img src={driveImgUrl(a.accommodationPhoto)} alt={a.accommodationName}
                    style={{ width: "100%", height: "100%", objectFit: "contain", display: "block" }}
                    onError={e => { e.target.parentElement.style.display = "none"; }}
                  />
                </div>
              )}
              {/* Info to the right of photo */}
              <div style={{ padding: "12px 16px", flex: 1 }}>
                <div className="cover-info-label">{isEs ? "Alojamiento" : "Accommodation"}</div>
                {a.accommodationUrl ? (
                  <a href={a.accommodationUrl} target="_blank" rel="noreferrer"
                    className="cover-info-value"
                    style={{ color: "#1d4ed8", textDecoration: "underline", display: "block" }}>
                    {a.accommodationName}
                  </a>
                ) : (
                  <Editable tag="div" className="cover-info-value" editMode={editMode} value={a.accommodationName}/>
                )}
                {(a.accommodationAddr || a.accommodationMapsUrl) && (
                  a.accommodationMapsUrl ? (
                    <a href={a.accommodationMapsUrl} target="_blank" rel="noreferrer"
                      className="cover-info-sub"
                      style={{ color: "#1d4ed8", textDecoration: "underline", display: "block", fontSize: 11, marginTop: 3 }}>
                      📍 {a.accommodationAddr || (isEs ? "Ver dirección →" : "View address →")}
                    </a>
                  ) : (
                    <Editable tag="div" className="cover-info-sub" editMode={editMode} value={a.accommodationAddr}/>
                  )
                )}
                {a.barrio && (
                  <div className="cover-info-sub" style={{ color: "#6b7280", fontStyle: "italic" }}>
                    {isEs ? "Barrio" : "Neighborhood"}: {a.barrio}
                  </div>
                )}
                {/* Stay details inline below address */}
                {(a.groupSize || a.checkIn || a.checkOut || a.arrivalDate) && (
                  <div style={{ display: "flex", gap: 16, marginTop: 10, paddingTop: 10, borderTop: "1px solid #f0f0f0", flexWrap: "wrap" }}>
                    {/* City-specific date range for 2-city trips */}
                    {a.arrivalDate && String(a.city||"").includes(",") && (
                      <div style={{ fontSize: 11, color: "#374151" }}>
                        <span style={{ color: "#aaa", fontSize: 9, textTransform: "uppercase", letterSpacing: 1 }}>📅 </span>
                        {(() => {
                          const city1End = a.arrivalDate2 || a.departureDate;
                          if (!city1End) return fmtFullDate(a.arrivalDate);
                          return `${fmtFullDate(a.arrivalDate)} – ${fmtFullDate(city1End)}`;
                        })()}
                      </div>
                    )}
                    {a.groupSize && (
                      <div style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, color: "#374151" }}>
                        <span>👥</span>
                        <span>{(() => { const gs = String(a.groupSize||"").trim(); const n = parseInt(gs) || 0; if (!n) return gs; const hasExtra = /[\(\)adults kids niños adultos]/i.test(gs) || gs.replace(/^\d+/,"").trim().length > 0; if (hasExtra) return gs; return isEs ? `${n} ${n===1?"persona":"personas"}` : `${n} ${n===1?"person":"people"}`; })()}</span>
                      </div>
                    )}
                    {a.checkIn && (
                      <div style={{ fontSize: 11, color: "#374151" }}>
                        <span style={{ color: "#aaa", fontSize: 9, textTransform: "uppercase", letterSpacing: 1 }}>Check-in </span>
                        {a.checkIn}
                      </div>
                    )}
                    {a.checkOut && (
                      <div style={{ fontSize: 11, color: "#374151" }}>
                        <span style={{ color: "#aaa", fontSize: 9, textTransform: "uppercase", letterSpacing: 1 }}>Check-out </span>
                        {a.checkOut}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* City 2 accommodation + dates block */}
        {(a.accommodationName2 || a.tripDates2 || a.arrivalDate2 || a.departureDate2) && String(a.city||"").split(",").filter(Boolean).length > 1 && (
          <div style={{ marginTop: 8 }}>
            <div className="cover-info-card" style={{ padding: 0, overflow: "hidden", display: "flex", flexDirection: "row" }}>
              {a.accommodationPhoto2 && (
                <div style={{ flexShrink: 0, width: 130, background: "#f3f4f6", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
                  <img src={driveImgUrl(a.accommodationPhoto2)} alt={a.accommodationName2}
                    style={{ width: "100%", height: "100%", objectFit: "contain", display: "block" }}
                    onError={e => { e.target.parentElement.style.display = "none"; }}
                  />
                </div>
              )}
              <div style={{ padding: "12px 16px", flex: 1 }}>
                <div className="cover-info-label">
                  {(() => {
                    const hasAccom2 = a.accommodationName2 || a.accommodationUrl2;
                    const label = hasAccom2 ? (isEs ? "Alojamiento" : "Accommodation") : (isEs ? "Fechas" : "Dates");
                    const cityLabel = a.city && String(a.city).split(",").length > 1
                      ? ` — ${String(a.city).split(",").map(c => ({ CTG:"Cartagena", MDE:"Medellín", CDMX:"Ciudad de México", TUL:"Tulum", BOG:"Bogotá" })[c.trim().toUpperCase()] || c.trim())[1]}`
                      : " 2";
                    return label + cityLabel;
                  })()}
                </div>
                {a.accommodationName2 && (a.accommodationUrl2 ? (
                  <a href={a.accommodationUrl2} target="_blank" rel="noreferrer"
                    className="cover-info-value"
                    style={{ color: "#1d4ed8", textDecoration: "underline", display: "block" }}>
                    {a.accommodationName2}
                  </a>
                ) : (
                  <Editable tag="div" className="cover-info-value" editMode={editMode} value={a.accommodationName2}/>
                ))}
                {a.accommodationAddr2 && (
                  <Editable tag="div" className="cover-info-sub" editMode={editMode} value={a.accommodationAddr2}/>
                )}
                {a.barrio2 && (
                  <div className="cover-info-sub" style={{ color: "#6b7280", fontStyle: "italic" }}>
                    {isEs ? "Barrio" : "Neighborhood"}: {a.barrio2}
                  </div>
                )}
                {/* City 2 dates inline in the card */}
                {(a.arrivalDate2 || a.tripDates2) && (
                  <div style={{ display: "flex", gap: 16, marginTop: 10, paddingTop: 10, borderTop: "1px solid #f0f0f0", flexWrap: "wrap" }}>
                    <div style={{ fontSize: 11, color: "#374151" }}>
                      <span style={{ color: "#aaa", fontSize: 9, textTransform: "uppercase", letterSpacing: 1 }}>📅 </span>
                      {(() => {
                        if (a.arrivalDate2 && (a.departureDate2 || a.arrivalDate3 || a.departureDate)) {
                          const end = a.departureDate2 || a.arrivalDate3 || a.departureDate;
                          return `${fmtFullDate(a.arrivalDate2)} – ${fmtFullDate(end)}`;
                        }
                        return a.tripDates2 || "";
                      })()}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}


        {/* City 3 dates block (no accommodation fields yet — just dates) */}
        {(a.tripDates3 || a.arrivalDate3 || a.departureDate3) && String(a.city||"").split(",").filter(Boolean).length > 2 && (() => {
          const cityCodes3 = String(a.city||"").split(",").map(c=>c.trim()).filter(Boolean);
          const city3Code = cityCodes3[2]?.toUpperCase();
          const CITY_NAMES3 = { CTG:"Cartagena", MDE:"Medellín", CDMX:"Ciudad de México", TUL:"Tulum", BOG:"Bogotá" };
          const city3Name = city3Code ? (CITY_NAMES3[city3Code] || city3Code) : (isEs ? "Ciudad 3" : "City 3");
          const dateStr = (() => {
            if (a.arrivalDate3 && (a.departureDate3 || a.departureDate)) {
              return `${fmtFullDate(a.arrivalDate3)} – ${fmtFullDate(a.departureDate3 || a.departureDate)}`;
            }
            return a.tripDates3 || "";
          })();
          return (
            <div style={{ marginTop: 8 }}>
              <div className="cover-info-card" style={{ padding: "12px 16px" }}>
                <div className="cover-info-label">
                  {isEs ? "Fechas" : "Dates"}{` — ${city3Name}`}
                </div>
                {dateStr && (
                  <div style={{ display: "flex", gap: 16, marginTop: 6, flexWrap: "wrap" }}>
                    <div style={{ fontSize: 11, color: "#374151" }}>
                      <span style={{ color: "#aaa", fontSize: 9, textTransform: "uppercase", letterSpacing: 1 }}>📅 </span>
                      {dateStr}
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* Schedule kickoff call link */}
        {a.kickoffCallUrl && (
          <a href={a.kickoffCallUrl} target="_blank" rel="noreferrer" style={{
            display: "flex", alignItems: "center", justifyContent: "space-between",
            textDecoration: "none", background: "#eff6ff", border: "1px solid #93c5fd",
            borderRadius: 10, padding: "11px 16px", marginBottom: 10,
          }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: "#1d4ed8" }}>
              📅 {isEs ? "Agendar reunión" : "Schedule a meeting"}
            </div>
            <span style={{ fontSize: 16, color: "#1d4ed8" }}>→</span>
          </a>
        )}

        {/* PRE Check-in form — always show CTA card; badge shows response count when filled */}
        {!a.hidePreCheckin && (a.checkInFormUrl || a.id) ? (
          <a href={a.checkInFormUrl || `https://twotravelvip.com/ci/${a.id}`} target="_blank" rel="noreferrer" style={{
            display: "block", textDecoration: "none", background: "#faf5ff",
            border: "1px solid #d8b4fe", borderRadius: 10, padding: "12px 16px", marginBottom: 10,
          }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#7c3aed" }}>
                📋 {isEs ? "Formulario Pre Check-in" : "Pre Check-in Form"}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {checkinResponses.length > 0 ? (
                  <span style={{ fontSize: 10, background: "#16a34a", color: "#fff", borderRadius: 99, padding: "2px 8px", fontWeight: 600 }}>
                    ✓ {checkinResponses.length} {isEs ? "respuesta(s)" : "response(s)"}
                  </span>
                ) : (
                  <span style={{ fontSize: 10, background: "#f3e8ff", color: "#7c3aed", borderRadius: 99, padding: "2px 8px", fontWeight: 600, border: "1px solid #d8b4fe" }}>
                    {isEs ? "Pendiente" : "Pending"}
                  </span>
                )}
                {checkinResponses.length > 0 && (
                  <span style={{ fontSize: 9, color: "#166534" }}>
                    {checkinResponses.map(r => [r.firstName, r.lastName].filter(Boolean).join(" ")).filter(Boolean).join(" · ")}
                  </span>
                )}
                <span style={{ fontSize: 16, color: "#7c3aed" }}>→</span>
              </div>
            </div>
            <p style={{ fontSize: 11, color: "#7c3aed", opacity: 0.75, margin: 0, lineHeight: 1.5 }}>
              {isEs
                ? "Comparte este formulario con todo tu grupo para que podamos preparar cada detalle de tu estadía con anticipación."
                : "Share this form with your entire group so we can prepare every detail of your stay in advance."}
            </p>
          </a>
        ) : null}

        {/* Action cards — Drinks, Groceries, Breakfast (per city for multi-city trips) */}
        {a.id && (() => {
          const cardImg = { borderRadius: "8px 8px 0 0", width: "100%", height: 70, objectFit: "cover", display: "block" };
          const cardBody = { padding: "8px 10px 10px" };
          const card = (href, border, img, titleColor, title, desc) => (
            <a key={href} href={href} target="_blank" rel="noreferrer"
              style={{ textDecoration: "none", display: "block", border: `1px solid ${border}`, borderRadius: 10, overflow: "hidden" }}>
              <img src={img} alt="" style={cardImg} onError={e=>e.target.style.display='none'} />
              <div style={cardBody}>
                <div style={{ fontSize: 10.5, fontWeight: 700, color: titleColor, marginBottom: 2 }}>{title}</div>
                <div style={{ fontSize: 9, color: "#6b7280", lineHeight: 1.4 }}>{desc}</div>
              </div>
            </a>
          );
          const CITY_NAMES = { CTG:"Cartagena", MDE:"Medellín", CDMX:"Ciudad de México", TUL:"Tulum", BOG:"Bogotá" };
          const cityCodes = String(a.city||"").split(",").map(c=>c.trim()).filter(Boolean);
          const isMultiCity = cityCodes.length > 1;
          const makeCards = (cityCode) => {
            const sfx = cityCode ? `&city=${cityCode}` : "";
            const isCdmxCity = /CDMX|MEXICO.?CITY|CIUDAD.?MEX|TULUM|TUL|CABO|CAB/i.test(cityCode || "");
            return [
              !a.hideDrinks    && !isCdmxCity && card(`https://twotravelvip.com/d/${a.id}?lang=${lang}${sfx}`,"#e9d5ff","https://images.unsplash.com/photo-1514362545857-3bc16c4c7d1b?w=400&h=140&fit=crop&auto=format","#7c3aed",isEs?"Calculadora de Bebidas":"Drink Calculator",isEs?"Personaliza tus bebidas para la casa y el bote.":"Select your drinks for the house and boat."),
              !a.hideGroceries && card(`https://twotravelvip.com/g/${a.id}?lang=${lang}${sfx}`,"#bbf7d0","https://images.unsplash.com/photo-1542838132-92c53300491e?w=400&h=140&fit=crop&auto=format","#15803d",isEs?"Mercado":"Groceries",isEs?"Personaliza tu lista de mercado para la estadía.":"Customize your grocery list for the stay."),
              !a.hideBreakfast && !isCdmxCity && card(`https://twotravelvip.com/b/${a.id}?lang=${lang}${sfx}`,"#fde68a","https://images.unsplash.com/photo-1533089860892-a7c6f0a88666?w=400&h=140&fit=crop&auto=format","#b45309",isEs?"Desayuno":"Breakfast",isEs?"Elige tu desayuno para cada mañana de tu estadía.":"Choose your breakfast for each morning."),
            ].filter(Boolean);
          };
          if (!isMultiCity) {
            const cards = makeCards(cityCodes[0] || null);
            if (!cards.length) return null;
            return (
              <div style={{ marginBottom: 16, display: "grid", gridTemplateColumns: `repeat(${cards.length}, 1fr)`, gap: 8 }}>
                {cards}
              </div>
            );
          }
          return cityCodes.map((code, i) => {
            const cards = makeCards(code);
            if (!cards.length) return null;
            const cityLabel = CITY_NAMES[code.toUpperCase()] || code;
            const cityDates = (() => {
              if (i === 0) {
                const start = a.arrivalDate;
                const end = a.arrivalDate2 || a.departureDate;
                if (start && end) return `${fmtFullDate(start)} – ${fmtFullDate(end)}`;
                if (start) return fmtFullDate(start);
              } else if (i === 1) {
                const start = a.arrivalDate2;
                const end = a.arrivalDate3 || a.departureDate2 || a.departureDate;
                if (start && end) return `${fmtFullDate(start)} – ${fmtFullDate(end)}`;
                if (start) return fmtFullDate(start);
              } else if (i === 2) {
                const start = a.arrivalDate3;
                const end = a.departureDate3 || a.departureDate;
                if (start && end) return `${fmtFullDate(start)} – ${fmtFullDate(end)}`;
                if (start) return fmtFullDate(start);
              }
              return "";
            })();
            return (
              <div key={code} style={{ marginBottom: 16 }}>
                <div style={{ fontSize: 9.5, fontWeight: 600, color: "#6b7280", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 6 }}>
                  {isEs ? `Tu estadía en ${cityLabel}` : `Your stay in ${cityLabel}`}
                  {cityDates && <span style={{ fontWeight: 400, textTransform: "none", letterSpacing: 0, marginLeft: 6, opacity: 0.75 }}>· {cityDates}</span>}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: `repeat(${cards.length}, 1fr)`, gap: 8 }}>
                  {cards}
                </div>
              </div>
            );
          });
        })()}

        {/* Otros / More recommendations */}
        {a.otrosContent && !a.hideOtros && (
          <div style={{ background: "#f8f9fa", border: "1px solid #e5e7eb", borderRadius: 10, padding: "11px 16px", marginBottom: 10 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: "#374151", marginBottom: 6 }}>
              📌 {isEs ? "Otras recomendaciones" : "More recommendations"}
            </div>
            <div style={{ fontSize: 10.5, color: "#6b7280", lineHeight: 1.7 }}>
              {a.otrosContent.split("\n").map((line, i) => {
                const isBullet   = /^[-*•]\s+/.test(line);
                const isUnchecked = /^\[\s*\]\s+/.test(line);
                const isChecked  = /^\[x\]\s+/i.test(line);
                if (!line.trim()) return <div key={i} style={{ height: 6 }} />;
                if (isUnchecked) {
                  const text = line.replace(/^\[\s*\]\s+/, "");
                  return (
                    <div key={i} style={{ display: "flex", alignItems: "flex-start", gap: 7, marginBottom: 3 }}>
                      <span style={{ fontSize: 13, lineHeight: 1.4, flexShrink: 0, color: "#9ca3af" }}>☐</span>
                      <span>{text}</span>
                    </div>
                  );
                }
                if (isChecked) {
                  const text = line.replace(/^\[x\]\s+/i, "");
                  return (
                    <div key={i} style={{ display: "flex", alignItems: "flex-start", gap: 7, marginBottom: 3 }}>
                      <span style={{ fontSize: 13, lineHeight: 1.4, flexShrink: 0, color: "#16a34a" }}>☑</span>
                      <span style={{ textDecoration: "line-through", color: "#9ca3af" }}>{text}</span>
                    </div>
                  );
                }
                if (isBullet) {
                  const text = line.replace(/^[-*•]\s+/, "");
                  return (
                    <div key={i} style={{ display: "flex", alignItems: "flex-start", gap: 7, marginBottom: 3 }}>
                      <span style={{ flexShrink: 0, color: "#9a7d52", lineHeight: 1.7 }}>•</span>
                      <span>{text}</span>
                    </div>
                  );
                }
                return <div key={i} style={{ marginBottom: 3 }}>{line}</div>;
              })}
            </div>
          </div>
        )}

        {/* Welcome Guide link — shown if configured */}
        {a.welcomePdfUrl && (
          <a href={driveViewUrl(a.welcomePdfUrl)} target="_blank" rel="noreferrer" style={{
            display: "flex", alignItems: "center", justifyContent: "space-between",
            textDecoration: "none", background: "#f0f9ff", border: "1px solid #bae6fd",
            borderRadius: 10, padding: "11px 16px", marginBottom: 10,
          }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#0369a1" }}>
                📖 {isEs ? "Ver Guía de Bienvenida" : "View Welcome Guide"}
              </div>
              <div style={{ fontSize: 9.5, color: "#6b7280", marginTop: 2 }}>
                {isEs ? "Información importante que debes tener en cuenta durante tu estadía." : "Important information to keep in mind during your stay."}
              </div>
            </div>
            <span style={{ fontSize: 14, color: "#0369a1" }}>→</span>
          </a>
        )}

        {/* Schedule a meeting */}
        {(() => {
          const rawCN = a.assignedConciergeName || a.assignedConcierge || "";
          const conciergeNames = rawCN.split(",").map(s => s.trim()).filter(s => s && !/^\d+$/.test(s));
          if (!conciergeNames.length) return null;
          const SLUG_MAP = {
            "carolina": { slug:"caro",    city:"Cartagena" },
            "caro":     { slug:"caro",    city:"Cartagena" },
            "daniela":  { slug:"daniela", city:"Medellín"  },
            "nataly":   { slug:"nataly",  city:"CDMX"      },
            "giulia":   { slug:"giulia",  city:"CDMX"      },
            "natalia":  { slug:"natalia", city:"CDMX"      },
            "michel":   { slug:"michel",  city:"Cartagena" },
          };
          const entries = conciergeNames.map(name => {
            const key = name.toLowerCase().split(" ")[0];
            const info = SLUG_MAP[key] || { slug: key, city: "" };
            return { name, ...info };
          });
          const multiCity = entries.length > 1 && new Set(entries.map(e => e.city)).size > 1;
          return entries.map((e, idx) => (
            <a key={idx} href={`https://www.twotravelvip.com/book.html?c=${e.slug}`} style={{
              display:"flex", alignItems:"center", justifyContent:"space-between",
              textDecoration:"none", background:"#f0fdf4", border:"1px solid #bbf7d0",
              borderRadius:10, padding:"11px 16px", marginBottom:6,
            }}>
              <div>
                <div style={{ fontSize:11, fontWeight:700, color:"#15803d" }}>
                  📅 {isEs ? `Agendar con ${e.name}` : `Schedule a meeting with ${e.name}`}
                  {multiCity && e.city ? <span style={{ fontWeight:400, color:"#16a34a" }}> · {e.city}</span> : null}
                </div>
                <div style={{ fontSize:9.5, color:"#6b7280", marginTop:2 }}>
                  {isEs ? "Elige el día y hora que mejor te convenga." : "Pick the day and time that works best for you."}
                </div>
              </div>
              <span style={{ fontSize:14, color:"#15803d" }}>→</span>
            </a>
          ));
        })()}

        {/* Cancellation / reservation note */}
        <div style={{
          fontSize: 10, color: "#6b7280", lineHeight: 1.6,
          background: "#fafafa", border: "1px solid #e8e8e8",
          borderRadius: 8, padding: "10px 14px", marginBottom: 16,
        }}>
          <span style={{ fontWeight: 600, color: "#374151" }}>
            {isEs ? "Reservas y cancelaciones: " : "Reservations & cancellations: "}
          </span>
          {isEs
            ? `Todas las reservas están a nombre de Two Travel — ${a.guestName || ""}. Una vez confirmada una reserva, puede aplicar un cargo por cancelación.`
            : `All reservations are under Two Travel — ${a.guestName || ""}. Once a reservation has been confirmed, a cancellation fee may apply.`}
        </div>

        {/* Social Media Promo */}
        <div style={{
          background: "linear-gradient(135deg,#fdf6ec 0%,#fef9f2 100%)",
          border: "1.5px solid #e8c97a", borderRadius: 12, padding: "14px 16px", marginBottom: 8,
        }}>
          {/* Header row */}
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
            <img src={ttLogo} alt="Two Travel"
              style={{ height: 22, objectFit: "contain", flexShrink: 0 }}
              onError={e => { e.target.style.display = "none"; }}
            />
            <div>
              <div style={{ fontSize: 11, fontWeight: 800, color: "#1a1410", letterSpacing: "-.2px" }}>
                {isEs ? "¡Promo en Redes Sociales! ✨" : "Social Media Promo! ✨"}
              </div>
              <div style={{ fontSize: 9.5, color: "#6b5c3e", marginTop: 1 }}>
                {isEs
                  ? "¡Muéstrale al mundo cómo es viajar con Two Travel y obtén descuentos!"
                  : "Show everyone how amazing it is to travel with Two Travel and get discounts!"}
              </div>
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            {/* How to */}
            <div>
              <div style={{ fontSize: 8.5, fontWeight: 700, color: "#92400e", letterSpacing: "1.5px", textTransform: "uppercase", marginBottom: 5 }}>
                {isEs ? "Cómo participar" : "Here's how"}
              </div>
              <div style={{ fontSize: 9.5, color: "#44301a", lineHeight: 1.6 }}>
                {"1. "}{isEs ? "Síguenos en Instagram o TikTok" : "Follow us on Instagram or TikTok"}<br/>
                <span style={{ fontWeight: 700 }}>
                  {"   "}
                  <a href="https://www.instagram.com/twotravelconcierge" target="_blank" rel="noreferrer" style={{ color: "#1d4ed8", textDecoration: "none" }}>@twotravelconcierge</a>
                  {" / "}
                  <a href="https://www.tiktok.com/@twotravelvip" target="_blank" rel="noreferrer" style={{ color: "#1d4ed8", textDecoration: "none" }}>@twotravelvip</a>
                </span><br/>
                {"2. "}{isEs ? "Etiquétanos en tu Story o TikTok" : "Tag us in your Story or TikTok"}<br/>
                {"3. "}{isEs ? "Avísale a tu concierge en el chat" : "Let us know in the Concierge chat"}
              </div>
            </div>

            {/* Discounts */}
            <div>
              <div style={{ fontSize: 8.5, fontWeight: 700, color: "#92400e", letterSpacing: "1.5px", textTransform: "uppercase", marginBottom: 5 }}>
                {isEs ? "Tus descuentos" : "Your discounts"}
              </div>
              {[
                { en: "Massage session", es: "Sesión de masajes", pct: "20%" },
                { en: "IV Treatment", es: "Tratamiento IV", pct: "10%" },
                { en: "City Tour", es: "City Tour", pct: "15%*" },
                { en: "Transportation", es: "Transporte", pct: "10%" },
                { en: "Chef service", es: "Chef privado", pct: "20%" },
              ].map(d => (
                <div key={d.en} style={{ display: "flex", justifyContent: "space-between", fontSize: 9.5, color: "#44301a", lineHeight: 1.65 }}>
                  <span>{isEs ? d.es : d.en}</span>
                  <span style={{ fontWeight: 700, color: "#b45309" }}>{d.pct} off</span>
                </div>
              ))}
            </div>
          </div>

          {/* Fine print */}
          <div style={{ marginTop: 8, paddingTop: 6, borderTop: "1px solid #e8c97a", fontSize: 8.5, color: "#92713a", lineHeight: 1.5 }}>
            {isEs
              ? "* City Tour sujeto a disponibilidad · Chef: mínimo 4 personas · Un tag por persona · El post debe hacerse durante tu estadía"
              : "* City Tour subject to availability · Chef: minimum 4 guests · One tag per person · Post must be made during your stay"}
          </div>
        </div>
      </div>

      <PF n={1} total={total}/>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   PAGE 2: TRIP SUMMARY
═══════════════════════════════════════════════════════════ */
function SummaryPage({ kickoff, days, page, total, lang, editMode }) {
  const isEs = lang === "es";
  return (
    <div className="page">
      <PH kickoff={kickoff}/>
      <div className="section-eyebrow">{isEs ? "Resumen" : "Overview"}</div>
      <div className="section-title">{isEs ? "Resumen del Viaje" : "Trip Summary"}</div>

      <div className="sum-body">
        {(() => { let dayNum = 0; return days.map((day) => {
          if (!day.isSection) dayNum++;
          return (
          <div key={day.label} className={day.isSection ? "sum-day-block sum-day-block--section" : "sum-day-block"}>
            <div className="sum-day-header">
              {day.isSection ? (
                <span className="sum-day-num" style={{ background: "#f3f4f6", color: "#6b7280" }}>§</span>
              ) : (
                <span className="sum-day-num">{isEs ? "Día" : "Day"} {dayNum}</span>
              )}
              <Editable value={day.label} tag="span" className="sum-day-label" editMode={editMode}/>
              {day.title && (
                <Editable value={day.title} tag="span" className="sum-day-sub" editMode={editMode}/>
              )}
            </div>
            {day.items.map((it, i) => (
              <div key={i} className="sum-svc-row" style={it.confirmed === false ? { opacity: 0.55 } : {}}>
                <span className="sum-svc-time">{it.time || "—"}</span>
                <Editable
                  value={it.confirmed === false ? `○ ${it.title}` : it.title}
                  tag="span" className="sum-svc-name" editMode={editMode}
                />
                {it.location && (
                  <span className="sum-svc-loc">· {it.location}</span>
                )}
              </div>
            ))}
          </div>
          );
        }); })()}
      </div>

      <PF n={page} total={total}/>
    </div>
  );
}

/* ─── Per-city social media handles ────────────────────────
   Update these when the accounts change.
   ig = Instagram, tt = TikTok
──────────────────────────────────────────────────────────── */
const CITY_SOCIAL = {
  DEFAULT: {
    ig:    "@twotravelconcierge",
    igUrl: "https://www.instagram.com/twotravelconcierge/",
    tt:    "@twotravelvip",
    ttUrl: "https://www.tiktok.com/@twotravelvip",
  },
};
const getCitySocial = (city) => {
  const code = String(city || "").trim().toUpperCase();
  return CITY_SOCIAL[code] || CITY_SOCIAL.DEFAULT;
};

/* ═══════════════════════════════════════════════════════════
   PAGE 3: BEFORE YOUR ARRIVAL  +  PRE-TRIP CONTENT
   Merged into one page. Concierge edits pre-trip inline.
═══════════════════════════════════════════════════════════ */
function parsePretripSections(raw) {
  const rawLines = raw.split("\n");
  const sections = [];
  let sec = { heading: "", items: [] };
  const isUrl      = (s) => /^https?:\/\//i.test(s.trim());
  const isLabelUrl = (s) => /^.{1,60}?:\s*https?:\/\//i.test(s.trim());
  const isHeading  = (s) =>
    /^[A-ZÀ-ɏ!].{0,80}$/.test(s.trim()) &&
    !isUrl(s) && !isLabelUrl(s) &&
    s.trim().length <= 80 && !s.trim().includes(".");
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i].trim();
    if (!line) {
      if (sec.items.length || sec.heading) { sections.push({ ...sec }); sec = { heading: "", items: [] }; }
      continue;
    }
    if (isUrl(line)) sec.items.push({ kind: "link", url: line });
    else if (isLabelUrl(line)) { const m = line.match(/^(.+?):\s*(https?:\/\/.+)$/i); sec.items.push({ kind: "labelLink", label: m[1].trim(), url: m[2].trim() }); }
    else if (!sec.heading && !sec.items.length && isHeading(line)) sec.heading = line;
    else sec.items.push({ kind: "text", text: line });
  }
  if (sec.heading || sec.items.length) sections.push(sec);
  return sections;
}

function WelcomePage({ kickoff, lang, page, total, editMode, localPreTrip, setLocalPreTrip }) {
  const city = kickoff.city || (lang === "es" ? "tu destino" : "your destination");
  const isEs = lang === "es";
  const rawPreTrip = (localPreTrip !== null && localPreTrip !== undefined)
    ? localPreTrip
    : (cl(kickoff.preTripContent || "") || DEFAULT_PRETRIP_PDF);
  const sections = parsePretripSections(rawPreTrip);
  const social = getCitySocial(kickoff.city);

  return (
    <div className="page">
      <PH kickoff={kickoff}/>
      <div className="section-eyebrow">{isEs ? "Antes de tu llegada" : "Before Your Arrival"}</div>
      <div className="section-title">
        {isEs ? "Bienvenida" : "Welcome"}
      </div>

      <div className="info-body">
        <div className="info-block">
          <div className="info-h3">{isEs ? "¡Bienvenido!" : "Welcome!"}</div>
          <Editable
            tag="p" className="info-p" editMode={editMode}
            style={{ fontWeight: 600 }}
            value={isEs ? `Bienvenido a ${city} — Two Travel.` : `Welcome to ${city} — Two Travel.`}
          />
          <Editable
            tag="p" className="info-p" editMode={editMode}
            value={isEs
              ? "Por favor revisa esta información antes de tu llegada. Tu concierge está disponible en todo momento para cualquier ajuste, adición o pregunta que tengas."
              : "Please review this information before your arrival. Your concierge is available at any time for any adjustments, additions, or questions you may have."}
          />
        </div>

        <div className="info-block">
          <div className="info-h3">Promo</div>
          <Editable
            tag="p" className="info-p" editMode={editMode}
            value={isEs
              ? "Comparte tu experiencia con Two Travel en Instagram y TikTok y obtén descuento en servicios seleccionados."
              : "Share your experience with Two Travel on Instagram and TikTok and receive a discount on select services."}
          />
          <p className="info-p" style={{ marginBottom: 4, display: "flex", flexWrap: "wrap", gap: "6px 16px", alignItems: "center" }}>
            <span>
              <span style={{ fontSize: 10, color: "#9ca3af", letterSpacing: "1.5px", textTransform: "uppercase", marginRight: 4 }}>Instagram</span>
              <a href={social.igUrl} target="_blank" rel="noreferrer"
                style={{ color: "#1d4ed8", fontWeight: 600, textDecoration: "underline", fontSize: 12 }}>
                {social.ig}
              </a>
            </span>
            <span>
              <span style={{ fontSize: 10, color: "#9ca3af", letterSpacing: "1.5px", textTransform: "uppercase", marginRight: 4 }}>TikTok</span>
              <a href={social.ttUrl} target="_blank" rel="noreferrer"
                style={{ color: "#1d4ed8", fontWeight: 600, textDecoration: "underline", fontSize: 12 }}>
                {social.tt}
              </a>
            </span>
          </p>
          <p className="info-p" style={{ color: "#bbb", fontSize: 10.5 }}>
            {isEs
              ? "La publicación debe realizarse durante tu estadía · Un tag por persona requerido · Para servicios grupales, todos los miembros deben participar."
              : "Tag must be posted during your stay · One tag per person required · For group services, all members must participate."}
          </p>
        </div>

        {kickoff.internalNotes && (
          <div className="info-block">
            <div className="info-h3">{isEs ? "Notas adicionales" : "Additional Notes"}</div>
            <Editable tag="p" className="info-p" editMode={editMode} value={kickoff.internalNotes}/>
          </div>
        )}

        {kickoff.welcomePdfUrl && (
          <div className="info-block">
            <div className="info-h3">{isEs ? "Guía de Bienvenida" : "Welcome Guide"}</div>
            <p className="info-p" style={{ marginBottom: 4 }}>
              {isEs
                ? "Consulta tu guía de bienvenida personalizada con toda la información de tu estadía:"
                : "Access your personalized welcome guide with all the details for your stay:"}
            </p>
            <a
              href={driveViewUrl(kickoff.welcomePdfUrl)}
              target="_blank"
              rel="noreferrer"
              style={{ color: "#1d4ed8", fontWeight: 600, fontSize: 12, textDecoration: "underline", wordBreak: "break-all" }}
            >
              {isEs ? "Ver Guía de Bienvenida →" : "View Welcome Guide →"}
            </a>
          </div>
        )}
        {(() => {
          let docs = [];
          try { docs = JSON.parse(kickoff.documents || "[]"); } catch {}
          const validDocs = docs.filter(d => d.url && d.title);
          if (!validDocs.length) return null;
          return (
            <div className="info-block">
              <div className="info-h3">{isEs ? "Documentos" : "Documents"}</div>
              {validDocs.map((doc, i) => (
                <a key={i} href={driveViewUrl(doc.url)} target="_blank" rel="noreferrer"
                  style={{ display: "block", color: "#1d4ed8", fontWeight: 600, fontSize: 12, textDecoration: "underline", wordBreak: "break-all", marginBottom: 4 }}>
                  📄 {doc.title} →
                </a>
              ))}
            </div>
          );
        })()}
      </div>

      <PF n={page} total={total}/>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   BOAT DETAIL CARD — rich full-width layout for boat day
═══════════════════════════════════════════════════════════ */
function BoatDetailCard({ it, lang, editMode, onRemove, patchItem }) {
  const isEs = lang === "es";
  const bd = it._boatData || {};
  const { title: boatTitle, departureTime, description, bullets, note, photos: bdPhotos, addons } = bd;
  // Fall back to catalog/cart service images when no explicit boatPhotos are set
  const photos = bdPhotos?.length ? bdPhotos : [...new Set([
    ...(Array.isArray(it.serviceImages) ? it.serviceImages : []),
    ...(Array.isArray(it.cartImages)    ? it.cartImages    : []),
  ].filter(Boolean))];
  const displayNote = it.notes || note;
  const boatName = it.location || "";
  const dock = it.description || "";
  const displayTitle = isEs ? "TOUR EN BOTE — ISLAS DEL ROSARIO" : "BOAT TRIP TO THE ROSARIO ISLANDS";

  const amber = {
    display: "inline-flex", alignItems: "center", gap: 5,
    fontSize: 11, fontWeight: 700, color: "#92400e",
    background: "#fef3c7", border: "1.5px solid #fcd34d",
    borderRadius: 20, padding: "4px 12px", letterSpacing: ".1px", flexShrink: 0,
  };

  return (
    <div className="ev" style={{ flexDirection: "column", position: "relative" }}>
      {editMode && onRemove && (
        <button onClick={onRemove} className="no-print" style={{
          position:"absolute", top:8, right:8, zIndex:10,
          background:"#ef4444", color:"#fff", border:"none",
          borderRadius:"50%", width:22, height:22, fontSize:13, fontWeight:700,
          cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center",
        }}>×</button>
      )}

      {/* ── Hero photo gallery ── */}
      {photos?.length > 0 ? (
        <div style={{
          display:"grid",
          gridTemplateColumns: photos.length === 1 ? "1fr" : "2fr 1fr",
          gridTemplateRows: photos.length >= 3 ? "1fr 1fr" : "1fr",
          gap:3, aspectRatio:"16/7", overflow:"hidden", background:"#e8e8e8", flexShrink:0,
        }}>
          <img src={photos[0]} alt="" style={{ width:"100%", height:"100%", objectFit:"cover", objectPosition:"center", display:"block",
            gridRow: photos.length >= 3 ? "1 / 3" : "1", gridColumn:"1" }}
            onError={e => e.target.style.display="none"} />
          {photos.slice(1, 3).map((url, i) => (
            <img key={i} src={url} alt="" style={{ width:"100%", height:"100%", objectFit:"cover", objectPosition:"center", display:"block" }}
              onError={e => e.target.style.display="none"} />
          ))}
        </div>
      ) : (
        /* Ocean-teal gradient header when no photos available */
        <div style={{
          height:12, flexShrink:0,
          background:"linear-gradient(90deg,#0c7c84 0%,#1a9ba8 50%,#4db8c4 100%)",
        }} />
      )}

      {/* ── Content ── */}
      <div style={{ padding:"24px 32px 24px" }}>

        {/* Title */}
        <div style={{ fontSize:20, fontWeight:700, color:"#111", letterSpacing:"-.3px", lineHeight:1.2, marginBottom:18 }}>
          {displayTitle}
        </div>

        {/* Info cards: Boat · Dock · Time */}
        {(boatName || dock || departureTime) && (
          <div style={{ display:"flex", gap:10, flexWrap:"wrap", marginBottom:20 }}>
            {boatName && (
              <div style={{ border:"1.5px solid #fcd34d", borderRadius:8, padding:"8px 14px", background:"#fef9ec", minWidth:90 }}>
                <div style={{ fontSize:8, letterSpacing:"2px", textTransform:"uppercase", color:"#92400e", fontWeight:700, marginBottom:3 }}>🛥 Boat</div>
                <div style={{ fontSize:12.5, fontWeight:600, color:"#111" }}>{boatName}</div>
              </div>
            )}
            {dock && (
              <div style={{ border:"1.5px solid #fcd34d", borderRadius:8, padding:"8px 14px", background:"#fef9ec", minWidth:90 }}>
                <div style={{ fontSize:8, letterSpacing:"2px", textTransform:"uppercase", color:"#92400e", fontWeight:700, marginBottom:3 }}>⚓ Dock</div>
                <div style={{ fontSize:12.5, fontWeight:600, color:"#111" }}>{dock}</div>
              </div>
            )}
            {departureTime && (
              <div style={{ border:"1.5px solid #fcd34d", borderRadius:8, padding:"8px 14px", background:"#fef9ec", minWidth:90 }}>
                <div style={{ fontSize:8, letterSpacing:"2px", textTransform:"uppercase", color:"#92400e", fontWeight:700, marginBottom:3 }}>🕐 Departure</div>
                <div style={{ fontSize:12.5, fontWeight:600, color:"#111" }}>{departureTime}</div>
              </div>
            )}
          </div>
        )}

        {/* Add-ons chips */}
        {addons?.length > 0 && (
          <div style={{ display:"flex", gap:8, flexWrap:"wrap", marginBottom:20 }}>
            {addons.map((a, i) => (
              <span key={i} style={{
                fontSize:10, fontWeight:600, color:"#5b21b6",
                background:"#f5f3ff", border:"1.5px solid #ddd6fe",
                borderRadius:20, padding:"3px 12px", letterSpacing:".3px",
              }}>✦ {a}</span>
            ))}
          </div>
        )}

        {/* Description */}
        {description && (
          <p style={{ fontSize:12.5, color:"#444", lineHeight:1.8, marginBottom:20, whiteSpace:"pre-line" }}>
            {renderMd(description)}
          </p>
        )}

        {/* Important Information */}
        {bullets?.length > 0 && (
          <div style={{ marginBottom:20 }}>
            <div style={{
              fontSize:8.5, letterSpacing:"2.5px", textTransform:"uppercase",
              color:"#999", fontWeight:700, marginBottom:10,
              paddingBottom:6, borderBottom:"1px solid #e8e8e8",
            }}>
              {isEs ? "Información Importante" : "Important Information"}
            </div>
            {bullets.map((b, i) => (
              <div key={i} style={{ display:"flex", gap:10, alignItems:"flex-start", marginBottom:8 }}>
                <span style={{ color:"#0c7c84", flexShrink:0, fontSize:14, lineHeight:1.4, fontWeight:700 }}>›</span>
                <span style={{ fontSize:12, color:"#333", lineHeight:1.6 }}>{b}</span>
              </div>
            ))}
          </div>
        )}

        {/* Note callout */}
        {displayNote && (
          <div style={{
            background:"#fffbeb", border:"1.5px solid #fcd34d",
            borderRadius:10, padding:"14px 18px",
          }}>
            <div style={{ fontSize:8, letterSpacing:"2.5px", textTransform:"uppercase", color:"#b45309", fontWeight:700, marginBottom:7 }}>
              {isEs ? "💬 Nota" : "💬 Note"}
            </div>
            <Editable
              value={displayNote}
              tag="p"
              editMode={editMode}
              style={{ fontSize:12, color:"#78350f", lineHeight:1.7, margin:0 }}
              onChange={v => patchItem?.("notes", v)}
              multiline
            />
          </div>
        )}

        {/* QB footer */}
        {it.qbCode && (
          <div className="ev-qb" style={{ marginTop:14 }}>
            [{it.qbCode}][{cleanBrackets(it.title)}][{it.priceUsd || num(it.price) || "0"}]
          </div>
        )}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   EVENT BLOCK — horizontal card
   Left: landscape image  |  Right: all content
═══════════════════════════════════════════════════════════ */
// Categories where price is NEVER shown in the PDF (quoted separately)
const HIDE_PRICE_CATS = new Set(["restaurants","bars","nightlife","beach-clubs","beach clubs","beachclubs"]);

// ── Chef Menu Group Card ─────────────────────────────────────────
// Renders multiple "Chef Dinner - X Menu" items as one grouped block
// with the service description + a 2-col grid of menu download cards.
function ChefMenuGroupCard({ it, lang, editMode, onRemove, patchItem }) {
  const isEs = lang === "es";
  const isConfirmed = it.confirmed !== false;
  const time = it.time || it.schedule || "";
  return (
    <div style={{ borderBottom: "1px solid #e5e7eb", padding: "20px 40px", position: "relative", boxSizing: "border-box", overflow: "hidden" }}>
      {/* Time */}
      {time && (
        <div style={{ fontSize: 10, fontWeight: 700, color: "#6b7280", letterSpacing: "0.8px", textTransform: "uppercase", marginBottom: 4 }}>
          {time}
        </div>
      )}
      {/* Title */}
      <div style={{ fontSize: 15, fontWeight: 700, color: "#111827", marginBottom: it.location ? 2 : 8 }}>
        {it.title}
        {!isConfirmed && it.tbc && (
          <span style={{ marginLeft: 8, fontSize: 10, fontWeight: 700, color: "#92400e", background: "#fef3c7", border: "1px solid #fcd34d", borderRadius: 4, padding: "2px 6px" }}>TBC</span>
        )}
      </div>
      {/* Location */}
      {it.location && (
        <div style={{ fontSize: 11, color: "#6b7280", marginBottom: 8 }}>{it.location}</div>
      )}
      {/* Description */}
      {(it.description || editMode) && (
        <Editable value={it.description || ""} tag="p"
          style={{ fontSize: 12, color: "#374151", lineHeight: 1.65, margin: "0 0 14px 0" }}
          editMode={editMode}
          onChange={v => patchItem?.("description", v)}
          multiline />
      )}
      {/* Menu cards grid */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
        {(it._chefMenuGroup || []).map((menu, i) => (
          <div key={i} style={{ display: "flex", flexDirection: "column", gap: 6, background: "#f9fafb", border: "1px solid #e5e7eb", borderRadius: 8, padding: "10px 12px", overflow: "hidden", minWidth: 0 }}>
            {menu.image && (
              <img src={menu.image} alt={menu.label}
                style={{ width: "100%", height: 80, objectFit: "cover", borderRadius: 6, display: "block" }} />
            )}
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: "#111827", marginBottom: 4, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{menu.label}</div>
              {menu.menuUrl && (() => {
                const isDownload = /export=download|\.pdf|\.docx?|\.xlsx?/i.test(menu.menuUrl);
                return (
                  <a href={menu.menuUrl} target="_blank" rel="noreferrer"
                    style={{ fontSize: 11, color: "#2563eb", textDecoration: "none", fontWeight: 500 }}>
                    {isDownload ? (isEs ? "Descargar ↓" : "Download ↓") : (isEs ? "Ver menú ↗" : "View menu ↗")}
                  </a>
                );
              })()}
            </div>
          </div>
        ))}
      </div>
      {/* Notes */}
      {it.notes && (
        <div style={{ marginTop: 10, fontSize: 11, color: "#374151", fontStyle: "italic" }}>💬 <NoteText text={it.notes} /></div>
      )}
      {/* Remove button (edit mode) */}
      {editMode && onRemove && (
        <button onClick={onRemove} style={{ position:"absolute", top:8, right:0, border:"none", background:"none", cursor:"pointer", color:"#9ca3af", fontSize:11 }}>✕</button>
      )}
    </div>
  );
}

// Groups items that share the same base name (before last " - ") and have a menuUrl
// into one grouped card with a download/view grid.
// Works for chef menus, boat food options, water activities menus, etc.
// Only applied in view/print mode — edit mode shows them individually.
function groupChefMenuItems(items) {
  // Items are groupable if they share a "Base - Variant" title pattern AND are chef
  // category (even without menuUrl) OR have a menuUrl. This covers catalog chef menus
  // that don't yet have a menu_url column filled in.
  const isMenuGroup = it =>
    (it.title || "").includes(" - ") &&
    (it.category === "chef" || !!it.menuUrl);
  const baseName = title => {
    const d = (title || "").lastIndexOf(" - ");
    return d > 0 ? title.slice(0, d).trim() : title;
  };
  const menuLabel = title => {
    const d = (title || "").lastIndexOf(" - ");
    return d > 0 ? title.slice(d + 3).trim() : title;
  };

  const grouped = new Map(); // baseName → [items]
  items.forEach((it, idx) => {
    if (!isMenuGroup(it)) return;
    const key = baseName(it.title || "");
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push({ it, idx });
  });

  const consumed = new Set();
  const result = [];
  items.forEach((it, idx) => {
    if (consumed.has(idx)) return;
    const key = baseName(it.title || "");
    if (isMenuGroup(it) && grouped.has(key) && grouped.get(key).length > 1) {
      const group = grouped.get(key);
      group.forEach(({ idx: j }) => consumed.add(j));
      result.push({
        ...it,
        title: key,
        _origIdx: idx,
        _chefGroupOrigIdxs: group.map(({ idx: j }) => j),
        _chefMenuGroup: group.map(({ it: m }) => ({
          label: menuLabel(m.title || ""),
          menuUrl: m.menuUrl,
          image: m.cartImages?.[0] || m.serviceImages?.[0] || m.image || "",
        })),
      });
    } else {
      result.push({ ...it, _origIdx: idx });
    }
  });
  return result;
}

function EventBlock({ it, lang, editMode, onRemove, onDuplicate, hasFamilies, patchItem }) {
  // Boat Details gets its own rich card layout.
  // Also check description/title for old snapshots saved before _boatBadge existed.
  const _descText = it.description || "";
  const _titleLower = (it.title || "").toLowerCase();
  const _catLower   = (it.category || "").toLowerCase();
  const _rawName    = (it._rawCartItem?.name || it._rawCartItem?.name_en || it._rawCartItem?.name_es || "").toLowerCase();
  const _lunchExclude = /lunch|box|food|catering|snack|chef|comida|almuerzo|massage|masaje|spa|drink|bebida/i.test(_titleLower) ||
                        /lunch|box|food|catering|snack|chef|comida|almuerzo|massage|masaje|spa/i.test(_rawName) ||
                        /^(chef|food|catering)$/.test(_catLower);
  // "Arrive at airport" items: title-only, no description, no passengers field (#33, #49)
  const _isArriveItem = /^(?:arrive at\b|llegada al?\b)/i.test((it.title || "").trim());
  const _boatTripKw = /\b(trip|tour|excursion|excursión|charter|rosario|barú|baru|transfer|isla|island|day\s*trip|viaje)\b/i;
  const _isBoat = !_lunchExclude && (
    it._boatBadge ||
    /\*\*(?:Boat|Bote):\*\*/i.test(_descText) ||
    ((/\bboat\b|\bbote\b/i.test(it.title || "")) &&
      !(/chef|food|catering|breakfast|comida/i.test(_catLower)) &&
      _boatTripKw.test(_titleLower))
  );
  if (_isBoat) {
    let boatIt = it;
    if (!it._boatBadge) {
      const parsedBoat = /\*\*(?:Boat|Bote):\*\*\s*([^\n*]{1,60})/i.exec(_descText);
      const parsedDock = /\*\*(?:Dock|Muelle):\*\*\s*([^\n*]{1,60})/i.exec(_descText);
      boatIt = {
        ...it,
        _boatBadge: true,
        location: it.location || (parsedBoat ? parsedBoat[1].trim() : ""),
        description: parsedDock ? parsedDock[1].trim() : it.description,
      };
    }
    return <BoatDetailCard it={boatIt} lang={lang} editMode={editMode} onRemove={onRemove} patchItem={patchItem} />;
  }

  const isConfirmed = it.confirmed !== false; // null (draft) and true both count as "not rejected"
  const isDraft     = it.confirmed === null || it.confirmed === undefined;
  const isTBC       = it.confirmed === false && it.tbc === true;
  const showPrice = (
    it.priceIsOverride ||
    !HIDE_PRICE_CATS.has(String(it.category || "").trim().toLowerCase()) ||
    String(it.priceUnit || "").toLowerCase().includes("day pass")
  );
  const price    = showPrice ? fmtPrice(it.price, it.priceInputCurrency) : "";
  const hiList   = splitList(it.highlights);
  const incList  = splitList(it.includes);
  const isEs     = lang === "es";

  // Build meta string: "7:00 PM · 2 hrs · Colombia Standard Time"
  const timePart = it.time || "";
  const durPart  = it.duration || "";
  const tzPart   = isEs ? "Hora de Colombia" : "Colombia Standard Time";
  const metaParts = [timePart, durPart, tzPart].filter(Boolean);

  const isVerticalImg = (it._rawCartItem?.imageOrientation || it.imageOrientation) === "vertical";

  return (
    <div className={`ev${isConfirmed ? "" : " ev-recommendation"}`}
      style={{ position: "relative", flexDirection: isVerticalImg ? "column" : "row" }}>
      {/* ── Edit mode controls ── */}
      {editMode && (onRemove || onDuplicate) && (
        <div className="no-print" style={{ position: "absolute", top: 8, right: 8, zIndex: 10, display: "flex", gap: 4 }}>
          {onDuplicate && (
            <button
              onClick={onDuplicate}
              title="Duplicate this service"
              style={{
                background: "#2563eb", color: "#fff", border: "none",
                borderRadius: "50%", width: 22, height: 22,
                fontSize: 11, fontWeight: 700, cursor: "pointer",
                display: "flex", alignItems: "center", justifyContent: "center",
                lineHeight: 1, boxShadow: "0 1px 4px rgba(0,0,0,.25)",
              }}
            >⎘</button>
          )}
          {onRemove && (
            <button
              onClick={onRemove}
              title="Remove this service"
              style={{
                background: "#ef4444", color: "#fff", border: "none",
                borderRadius: "50%", width: 22, height: 22,
                fontSize: 13, fontWeight: 700, cursor: "pointer",
                display: "flex", alignItems: "center", justifyContent: "center",
                lineHeight: 1, boxShadow: "0 1px 4px rgba(0,0,0,.25)",
              }}
            >×</button>
          )}
        </div>
      )}
      {/* ── Image: left (horizontal) or top (vertical) ── */}
      {(() => {
        const catalogImages = Array.isArray(it.serviceImages) ? it.serviceImages : (it.image ? [it.image] : []);
        const cartImages = Array.isArray(it.cartImages) ? it.cartImages : [];
        const allImgs = [...new Set([...catalogImages, ...cartImages])].filter(Boolean);
        if (!allImgs.length) {
          if (isVerticalImg) return null;
          if (it._noImgBlock) return null; // concierge chose "sin bloque"
          if (editMode) return (
            <div className="ev-img-none" style={{flexDirection:"column",gap:10}}>
              <span className="ev-img-none-icon">✦</span>
              <div style={{display:"flex",flexDirection:"column",gap:6,marginTop:4}}>
                <button
                  onClick={()=>{ const url=window.prompt("URL de la foto:"); if(url) patchItem?.("cartImages",[url]); }}
                  style={{fontSize:10,padding:"4px 10px",background:"#1e293b",color:"#fff",border:"none",borderRadius:4,cursor:"pointer"}}>
                  1 · Agregar foto
                </button>
                <button
                  onClick={()=>patchItem?.("_noImgBlock",true)}
                  style={{fontSize:10,padding:"4px 10px",background:"#f1f5f9",color:"#374151",border:"1px solid #cbd5e1",borderRadius:4,cursor:"pointer"}}>
                  2 · Sin bloque imagen
                </button>
              </div>
            </div>
          );
          return <div className="ev-img-none"><span className="ev-img-none-icon">✦</span></div>;
        }
        // VERTICAL: image spans full width on top — natural proportions for single, fixed height for grid
        if (isVerticalImg) {
          const [first, ...rest] = allImgs;
          if (allImgs.length === 1) return (
            <div style={{width:"100%",flexShrink:0,background:"#f0f0f0"}}>
              <img src={first} alt={it.title} style={{width:"100%",height:"auto",display:"block"}}
                onError={e=>e.target.style.display="none"}/>
            </div>
          );
          return (
            <div style={{width:"100%",height:280,display:"grid",gridTemplateColumns:`2fr ${rest.slice(0,3).map(()=>"1fr").join(" ")}`,gap:2,overflow:"hidden",background:"#f0f0f0",flexShrink:0}}>
              <img src={first} alt="" style={{width:"100%",height:"100%",objectFit:"cover",objectPosition:"center",display:"block",gridRow:"1"}}
                onError={e=>e.target.style.display="none"}/>
              <div style={{display:"grid",gridTemplateRows:`repeat(${Math.min(rest.length,3)},1fr)`,gap:2,gridColumn:"2 / -1"}}>
                {rest.slice(0,3).map((img,i) => (
                  <img key={i} src={img} alt="" style={{width:"100%",height:"100%",objectFit:"cover",objectPosition:"center",display:"block"}}
                    onError={e=>e.target.style.display="none"}/>
                ))}
              </div>
            </div>
          );
        }
        // HORIZONTAL (default): image on the left, 40% wide — fills full block height
        if (allImgs.length === 1) return (
          <div className="ev-img-col">
            <img src={allImgs[0]} alt={it.title} style={{width:"100%",height:"100%",objectFit:"cover",objectPosition:"center top",display:"block"}}
              onError={e => { e.target.parentNode.className = "ev-img-none"; e.target.remove(); }}/>
          </div>
        );
        const [first, ...rest] = allImgs;
        return (
          <div style={{width:"40%",flexShrink:0,display:"grid",gridTemplateColumns:"60% 40%",gap:2,overflow:"hidden",background:"#f0f0f0",minHeight:200}}>
            <img src={first} alt="" style={{width:"100%",height:"100%",objectFit:"cover",objectPosition:"center",display:"block"}}
              onError={e=>e.target.style.display="none"}/>
            <div style={{display:"grid",gridTemplateRows:`repeat(${Math.min(rest.length,4)},1fr)`,gap:2}}>
              {rest.slice(0,4).map((img,i) => (
                <img key={i} src={img} alt="" style={{width:"100%",height:"100%",objectFit:"cover",objectPosition:"center",display:"block"}}
                  onError={e=>e.target.style.display="none"}/>
              ))}
            </div>
          </div>
        );
      })()}

      {/* ── Right: content ── */}
      <div className="ev-content">

        {/* Time badge — always visible when set */}
        {(timePart || durPart || editMode) && (
          <div className="ev-time-badge">
            {editMode
              ? <Editable value={timePart} editMode={editMode} placeholder="Hora…" onChange={v => patchItem?.("time", v)} />
              : timePart}
            {(durPart || editMode) && (
              <span className="ev-time-dur">
                {timePart || !editMode ? " · " : ""}
                {editMode
                  ? <Editable value={durPart} editMode={editMode} placeholder="Duración…" onChange={v => patchItem?.("duration", v)} />
                  : durPart}
              </span>
            )}
            <span style={{ fontWeight:400, color:"#b45309", fontSize:8, letterSpacing:".5px", marginLeft:4 }}>Colombia Standard Time</span>
          </div>
        )}

        {/* State badges — draft (neutral) shows nothing */}
        {it.confirmed === true && (
          <div style={{display:"inline-flex",alignItems:"center",gap:5,fontSize:9,fontWeight:700,color:"#15803d",background:"#dcfce7",border:"1px solid #86efac",borderRadius:4,padding:"2px 8px",letterSpacing:"0.3px",marginBottom:6}}>
            ✓ {isEs ? "Confirmado" : "Confirmed"}
          </div>
        )}
        {isTBC && (
          <div style={{display:"inline-flex",alignItems:"center",gap:5,fontSize:9,fontWeight:700,color:"#92400e",background:"#fef3c7",border:"1px solid #fcd34d",borderRadius:4,padding:"2px 8px",letterSpacing:"0.3px",marginBottom:6}}>
            ⏳ {isEs ? "Por confirmar" : "To Be Confirmed"}
          </div>
        )}
        {it.confirmed === false && !it.tbc && (
          <div className="ev-rec-badge">
            🔖 {isEs ? "Recomendación" : "Recommendation"}
          </div>
        )}

        {/* Informative badge for logistical items */}
        {isConfirmed && (() => {
          const n = (it.title || "").toLowerCase();
          const cat = (it.category || "").toLowerCase();
          if (/check.?in/.test(n) || /check.?in/.test(cat)) return <div style={{fontSize:9,color:"#9a7d52",fontWeight:600,letterSpacing:".06em",textTransform:"uppercase",marginBottom:4}}>ℹ️ {isEs?"Información de Llegada":"Arrival Information"}</div>;
          if (/check.?out/.test(n) || /check.?out/.test(cat)) return <div style={{fontSize:9,color:"#9a7d52",fontWeight:600,letterSpacing:".06em",textTransform:"uppercase",marginBottom:4}}>ℹ️ {isEs?"Información de Salida":"Departure Information"}</div>;
          if (/breakfast|desayuno/.test(n)) return null;
          return null;
        })()}

        {/* Day Pass badge for beach-club items */}
        {isConfirmed && /beach.?club|beachclub/.test((it.category||"").toLowerCase()) && (
          <div style={{display:"inline-flex",alignItems:"center",gap:5,fontSize:9,fontWeight:700,color:"#0c7c84",background:"#ecfeff",border:"1px solid #a5f3fc",borderRadius:4,padding:"2px 8px",letterSpacing:"0.3px",marginBottom:6}}>
            ☀️ Day Pass
          </div>
        )}

        {/* Title + price */}
        <div className="ev-title-row">
          <Editable value={it.title} tag="div" className="ev-title" editMode={editMode} onChange={v => patchItem?.("title", v)} />
          {(price || it.priceTiers) && (
            <div className="ev-price-col">
              <span className="ev-price-label">{isEs ? "Precio" : "Price"}</span>
              {price && <Editable value={price} tag="div" className="ev-price-val" editMode={editMode} onChange={v => patchItem?.("price", v)} />}
              {(() => {
                const unit = String(it.priceUnit || "").toLowerCase();
                const isPerPerson  = unit.includes("person");
                const isPerVehicle = it.category === "transportation" || unit.includes("vehicle") || unit.includes("vehículo") || unit.includes("vehiculo");
                if (!price) return null;
                if (isPerVehicle) {
                  return (
                    <div style={{fontSize:8,color:"#9ca3af",letterSpacing:"0.4px",textTransform:"uppercase",marginTop:2}}>
                      {isEs ? "por vehículo" : "per vehicle"}
                    </div>
                  );
                }
                if (isPerPerson) {
                  const pax = it.pax || 0;
                  const unitNum = Number(String(it.price || "").replace(/\D/g, ""));
                  const paxNum = pax || 1;
                  if (!unitNum || paxNum <= 1) return (
                    <div style={{fontSize:8,color:"#9ca3af",letterSpacing:"0.4px",textTransform:"uppercase",marginTop:2}}>
                      {isEs ? "por persona" : "per person"}
                    </div>
                  );
                  const total = new Intl.NumberFormat("es-CO").format(unitNum * paxNum);
                  return (
                    <div style={{fontSize:8,color:"#9ca3af",letterSpacing:"0.4px",textTransform:"uppercase",marginTop:2}}>
                      {isEs ? "por persona" : "per person"} · ×{paxNum} = <span style={{color:"#6b7280",fontWeight:600}}>${total}</span>
                    </div>
                  );
                }
                return null;
              })()}
              {it.tierQuantities?.length > 0 && it.tierQuantities.some(t => t.qty > 0) ? (
                <div className="ev-price-tiers">
                  {it.tierQuantities.filter(t => t.qty > 0).map((t, i) => (
                    <div key={i}>{t.qty}× {t.label}{t.price ? ` — $${(t.price * t.qty).toLocaleString("es-CO")}` : ""}</div>
                  ))}
                  {it.tierTotal > 0 && <div style={{fontWeight:600, marginTop:2}}>Total: ${it.tierTotal.toLocaleString("es-CO")} COP</div>}
                </div>
              ) : it.priceTiers ? (
                <Editable value={it.priceTiers} tag="div" className="ev-price-tiers" editMode={editMode} onChange={v => patchItem?.("priceTiers", v)} />
              ) : null}
              {it.confirmation && !String(it.category||"").toLowerCase().includes("transport") && (
                <div style={{marginTop:6}}>
                  <span style={{display:"inline-flex",alignItems:"center",gap:4,fontSize:10,fontWeight:600,color:"#1d4ed8",background:"#dbeafe",border:"1px solid #93c5fd",borderRadius:4,padding:"2px 7px",letterSpacing:"0.2px"}}>
                    ✉ {isEs ? "Confirmado por" : "Confirmed by"} {it.confirmation}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Confirmation (when no price shown, and not transport — transport shows it in its own block) */}
        {it.confirmation && !price && !it.priceTiers && !String(it.category||"").toLowerCase().includes("transport") && (
          <div style={{marginBottom:6}}>
            <span style={{display:"inline-flex",alignItems:"center",gap:4,fontSize:10,fontWeight:600,color:"#1d4ed8",background:"#dbeafe",border:"1px solid #93c5fd",borderRadius:4,padding:"2px 7px",letterSpacing:"0.2px"}}>
              ✉ {isEs ? "Confirmado por" : "Confirmed by"} {it.confirmation}
            </span>
          </div>
        )}

        {/* Transport details grid — like TripIt style */}
        {String(it.category||"").toLowerCase().includes("transport") && (it.confirmation || it.notes || it.passengers || editMode) && (
          <div style={{display:"flex",gap:16,marginBottom:10,marginTop:4,flexWrap:"wrap"}}>
            {it.confirmation && (
              <div>
                <div style={{fontSize:8,color:"#aaa",textTransform:"uppercase",letterSpacing:"1px",marginBottom:1}}>{isEs?"Confirmado por":"Confirmed by"}</div>
                <div style={{fontSize:11,fontWeight:600,color:"#374151"}}>{it.confirmation}</div>
              </div>
            )}
            {!_isArriveItem && (it.passengers || editMode) && (
              <div>
                <div style={{fontSize:8,color:"#aaa",textTransform:"uppercase",letterSpacing:"1px",marginBottom:1}}>{isEs?"Pasajeros":"Passengers"}</div>
                <Editable value={it.passengers || ""} tag="div" editMode={editMode}
                  style={{fontSize:11,fontWeight:600,color:"#374151",minWidth:editMode?40:undefined}}
                  placeholder={editMode?"Pax…":undefined}
                  onChange={v => patchItem?.("passengers", v)} />
              </div>
            )}
            {it.notes && (
              <div>
                <div style={{fontSize:8,color:"#aaa",textTransform:"uppercase",letterSpacing:"1px",marginBottom:1}}>{isEs?"Notas":"Notes"}</div>
                <div style={{fontSize:11,fontWeight:600,color:"#374151"}}><NoteText text={it.notes} /></div>
              </div>
            )}
          </div>
        )}

        {/* Location subtitle */}
        {it.location && (
          <Editable value={it.location} tag="div" className="ev-location" editMode={editMode} onChange={v => patchItem?.("location", v)} />
        )}

        {/* Family Friendly badge — only when the group actually has families/kids */}
        {it.familyFriendly && hasFamilies && (
          <span className="ev-ff">
            <span>👨‍👩‍👧</span>
            {isEs ? "Apto para familias" : "Family Friendly"}
          </span>
        )}

        {/* Links: menu + map + PDF */}
        {(it.menuUrl || it.mapsUrl || it.pdf_url) && (
          <div className="ev-links">
            {it.menuUrl && (
              <a href={it.menuUrl} className="ev-link" target="_blank" rel="noreferrer">
                {isEs ? "Ver menú →" : "View Menu →"}
              </a>
            )}
            {it.mapsUrl && (
              <a href={it.mapsUrl} className="ev-link" target="_blank" rel="noreferrer">
                {isEs ? "Ver mapa →" : "View on Map →"}
              </a>
            )}
            {it.pdf_url && (
              <a href={it.pdf_url} className="ev-link" target="_blank" rel="noreferrer">
                {isEs ? "Ver PDF →" : "View PDF →"}
              </a>
            )}
          </div>
        )}

        {/* Description — hidden for arrive-at-airport items (#49) */}
        {it.category !== "recommendations" && !_isArriveItem && (it.description || editMode) && (
          <Editable value={it.description || ""} tag="p" className="ev-desc" editMode={editMode} onChange={v => patchItem?.("description", v)} multiline placeholder="Agregar descripción…" />
        )}

        {/* Recommendations: rendered as section cards */}
        {it.category === "recommendations" && it.description && (() => {
          const sections = it.description.replace(/\*\*([^*]*)\*\*/g, "$1").split(/\n\n+/).map(block => {
            const lines = block.trim().split("\n").filter(Boolean);
            return { title: lines[0] || "", venues: lines.slice(1).join(", ").split(",").map(v => v.trim()).filter(Boolean) };
          }).filter(s => s.title);
          return (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 10, marginBottom: 16 }}>
              {sections.map((sec, i) => (
                <div key={i} style={{ background: "#f9fafb", border: "1px solid #e5e7eb", borderRadius: 10, padding: "10px 12px" }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: "#374151", marginBottom: 6, lineHeight: 1.35 }}>{sec.title}</div>
                  {sec.venues.map((v, j) => (
                    <div key={j} style={{ fontSize: 10, color: "#6b7280", lineHeight: 1.7 }}>• {v}</div>
                  ))}
                </div>
              ))}
            </div>
          );
        })()}

        {/* Sub-item cards (Chef Dinner menus, Food on Board options) */}
        {it._subItems?.length > 0 && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 10, marginBottom: 16 }}>
            {it._subItems.map((sub, i) => {
              const label = (isEs ? sub.nameEs : sub.name) || sub.name || "";
              const hasLink = !!sub.menuUrl;
              const catEmoji = it.name?.toLowerCase().includes("food") || it.name?.toLowerCase().includes("comida") ? "🍽️" : "👨‍🍳";
              const inner = (
                <>
                  <div style={{ width: "100%", height: 90, background: "linear-gradient(135deg, #f0fdf4, #dcfce7)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 28, flexShrink: 0, position: "relative" }}>
                    <span>{catEmoji}</span>
                    {sub.image && <img src={sub.image} alt={label} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} onError={e => e.target.style.display="none"} />}
                  </div>
                  <div style={{ padding: "8px 10px", flex: 1 }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: "#111827", lineHeight: 1.35, marginBottom: hasLink ? 4 : 0 }}>{label}</div>
                    {hasLink && (
                      <div style={{ fontSize: 10, color: "#2563eb", fontWeight: 500 }}>{isEs ? "Ver menú ↗" : "View menu ↗"}</div>
                    )}
                  </div>
                </>
              );
              const cardStyle = { display: "flex", flexDirection: "column", background: "#f9fafb", border: "1px solid #e5e7eb", borderRadius: 10, overflow: "hidden", boxShadow: "0 1px 3px rgba(0,0,0,.06)", textDecoration: "none" };
              return hasLink
                ? <a key={i} href={sub.menuUrl} target="_blank" rel="noreferrer" style={cardStyle}>{inner}</a>
                : <div key={i} style={cardStyle}>{inner}</div>;
            })}
          </div>
        )}

        {/* Highlights */}
        {hiList.length > 0 && (
          <div className="ev-list-block">
            <div className="ev-list-label">
              {isEs ? "Destacados" : "Highlights"}
            </div>
            {hiList.map((h, i) => (
              <Editable key={i} value={h} tag="div" className="ev-list-item" editMode={editMode}
                onChange={v => { const u=[...hiList]; u[i]=v; patchItem?.("highlights", u); }} />
            ))}
          </div>
        )}

        {/* Includes */}
        {incList.length > 0 && (
          <div className="ev-list-block">
            <div className="ev-list-label">
              {isEs ? "Incluye" : "Includes"}
            </div>
            {incList.map((h, i) => (
              <Editable key={i} value={h} tag="div" className="ev-list-item" editMode={editMode} />
            ))}
          </div>
        )}

        {/* Concierge notes — skip for transport (already shown in transport block above) */}
        {!String(it.category||"").toLowerCase().includes("transport") && (
          editMode && patchItem ? (
            <NotesField notes={it.notes} onSave={v => patchItem("notes", v)} />
          ) : it.notes ? (
            <div style={{ fontSize:11, color:"#6b7280", marginBottom:8, background:"#f9fafb", borderLeft:"3px solid #d1d5db", paddingLeft:8, paddingTop:4, paddingBottom:4, borderRadius:"0 4px 4px 0" }}>
              ✍️{" "}<NoteText text={it.notes} />
            </div>
          ) : null
        )}
        {/* Passengers — non-transport items only (transport items show it in the grid block above) */}
        {it.passengers && !String(it.category||"").toLowerCase().includes("transport") && (
          <div style={{ fontSize:11, color:"#6b7280", marginBottom:6 }}>
            <span style={{fontWeight:600,color:"#374151"}}>{isEs?"Pasajeros":"Passengers"}:</span> {it.passengers}
          </div>
        )}

        {/* Schedule / Opening hours */}
        {it.schedule && (
          <div className="ev-terms">
            <b>{isEs ? "Horario: " : "Opening Hours: "}</b>
            <Editable value={it.schedule} editMode={editMode} onChange={v => patchItem?.("schedule", v)} />
          </div>
        )}

        {/* Deposit */}
        {it.deposit && (
          <div className="ev-terms">
            <b>{isEs ? "Depósito: " : "Deposit: "}</b>
            <Editable value={it.deposit} editMode={editMode} onChange={v => patchItem?.("deposit", v)} />
          </div>
        )}

        {/* Cancellation */}
        {(it.cancellation || /airport.transfer|traslado.*aeropuerto|traslado.*villa/i.test(it.name_en||it.name||"")) && (
          <div className="ev-terms">
            <b>{isEs ? "Cancelación: " : "Cancellation: "}</b>
            <Editable value={it.cancellation || "Cancellations made less than 24 hours before the scheduled pickup are non-refundable."} editMode={editMode} onChange={v => patchItem?.("cancellation", v)} />
          </div>
        )}

        {/* Dress code */}
        {it.dressCode && (
          <div className="ev-terms">
            <b>{isEs ? "Vestimenta: " : "Dress code: "}</b>
            <Editable value={it.dressCode} editMode={editMode} onChange={v => patchItem?.("dressCode", v)} />
          </div>
        )}

        {/* Footer: address + QB (map link removed — already shown above as "View on Map →") */}
        <div className="ev-footer">
          {it.address && (
            <span>{it.address}</span>
          )}
          {it.qbCode && isConfirmed && !HIDE_PRICE_CATS.has(it.category) && (
            <div className="ev-qb">
              [{it.qbCode}][{cleanBrackets(it.title)}][{it.priceUsd || num(it.price) || "0"}]
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   CATALOG PICKER MODAL — shown when "+ Add service block" is clicked in edit mode
   Lets the concierge search and pick a service from the loaded catalog.
═══════════════════════════════════════════════════════════ */
function CatalogPicker({ catalog, lang, onSelect, onClose }) {
  const [q, setQ] = useState("");
  const isEs = lang === "es";

  const filtered = catalog
    .filter((s) => {
      if (!q.trim()) return true;
      const lq = q.toLowerCase();
      return (
        (s.name || "").toLowerCase().includes(lq) ||
        (s.category || "").toLowerCase().includes(lq) ||
        (s.location || "").toLowerCase().includes(lq)
      );
    })
    .slice(0, 80); // cap at 80 results

  return (
    <div
      className="no-print"
      style={{
        position: "fixed", inset: 0, zIndex: 300,
        background: "rgba(0,0,0,.55)", backdropFilter: "blur(3px)",
        display: "flex", alignItems: "center", justifyContent: "center",
      }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div style={{
        background: "#fff", borderRadius: 12, width: 520, maxHeight: "80vh",
        display: "flex", flexDirection: "column",
        boxShadow: "0 8px 40px rgba(0,0,0,.25)", overflow: "hidden",
        fontFamily: "system-ui, sans-serif",
      }}>
        {/* Header */}
        <div style={{ padding: "16px 20px 12px", borderBottom: "1px solid #f0f0f0" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <span style={{ fontWeight: 700, fontSize: 15 }}>
              {isEs ? "Agregar servicio" : "Add service"}
            </span>
            <button onClick={onClose} style={{ border: "none", background: "none", fontSize: 18, cursor: "pointer", color: "#999" }}>×</button>
          </div>
          <input
            autoFocus
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder={isEs ? "Buscar servicio, categoría, lugar…" : "Search service, category, location…"}
            style={{
              width: "100%", padding: "8px 12px", fontSize: 13,
              border: "1px solid #e0e0e0", borderRadius: 8, outline: "none",
              boxSizing: "border-box",
            }}
          />
        </div>

        {/* List */}
        <div style={{ overflowY: "auto", flex: 1 }}>
          {filtered.length === 0 && (
            <div style={{ padding: 24, color: "#aaa", textAlign: "center", fontSize: 13 }}>
              {isEs ? "Sin resultados" : "No results"}
            </div>
          )}
          {filtered.map((s) => (
            <div
              key={s.id}
              onClick={() => { onSelect(s); onClose(); }}
              style={{
                display: "flex", gap: 12, alignItems: "center",
                padding: "10px 20px", cursor: "pointer", borderBottom: "1px solid #f8f8f8",
              }}
              onMouseEnter={e => e.currentTarget.style.background = "#f9f9f9"}
              onMouseLeave={e => e.currentTarget.style.background = ""}
            >
              {s.image ? (
                <img
                  src={s.image} alt={s.name}
                  style={{ width: 48, height: 36, objectFit: "cover", borderRadius: 6, flexShrink: 0, background: "#eee" }}
                  onError={e => { e.target.style.display = "none"; }}
                />
              ) : (
                <div style={{ width: 48, height: 36, borderRadius: 6, background: "#f0f0f0", flexShrink: 0 }}/>
              )}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 13, color: "#111", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {s.name}
                </div>
                <div style={{ fontSize: 11, color: "#aaa", marginTop: 2 }}>
                  {s.category}{s.location ? ` · ${s.location}` : ""}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   QB BILLING BLOCK
   Rendered at the bottom of the LAST day page.
   Small gray monospace text — readable by Slack/PDF bot,
   subtle enough not to distract the client.
═══════════════════════════════════════════════════════════ */
function BillingBlock({ kickoff }) {
  const k = kickoff;
  if (!k.guestName && !k.guestContact && !k.email) return null;

  return (
    <div className="qb-billing-block" style={{ marginBottom: 12 }}>
      <div className="qb-billing-label">billing data</div>
      <div className="qb-billing-line">
        {`[1A][${cleanBrackets(k.guestName || "")}]`}
      </div>
      <div className="qb-billing-line">
        {`[2A][${cleanBrackets(k.email || k.guestEmail || k.guestContact || "")}]`}
      </div>
      <div className="qb-billing-line">
        {`[3A][${formatIsoDate(k.arrivalDate || "")}]`}
      </div>
      <div className="qb-billing-line">
        {`[4A][${formatIsoDate(k.departureDate || "")}]`}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   CITY GUIDE DATA
═══════════════════════════════════════════════════════════ */
const CITY_GUIDE_SECTIONS = {
  CTG: [
    {
      id: "dining",
      icon: "🍽️",
      title_en: "Dining & Food",
      title_es: "Gastronomía",
      items: [
        { id: "brunch", icon: "☀️", label_en: "Brunch Spots", label_es: "Brunch", desc_en: "Perfect for a relaxed late morning or early afternoon.", desc_es: "Perfecto para una mañana tranquila o inicio de tarde.", url: "https://maps.app.goo.gl/XqbGsW5f3Gb6Bw8GA" },
        { id: "coffee", icon: "☕", label_en: "Coffee Shops", label_es: "Cafés", desc_en: "Great for a quick pick-me-up or a casual meet-up.", desc_es: "Ideales para un café rápido o un encuentro casual.", url: "https://maps.app.goo.gl/8Sk2eyN5PyKCNAcw5" },
        { id: "dinner_walled", icon: "🍷", label_en: "Dinner – Walled City", label_es: "Cenas – Ciudad Amurallada", desc_en: "Our top picks for dinner in Cartagena's historic center.", desc_es: "Los mejores lugares para cenar en el centro histórico de Cartagena.", url: "https://maps.app.goo.gl/RpoHDyNRMcyXjyPC6" },
        { id: "casual_walled", icon: "🥗", label_en: "Casual Dining – Walled City", label_es: "Casual – Ciudad Amurallada", desc_en: "More laid-back options for an easy meal.", desc_es: "Opciones más relajadas para una comida sin complicaciones.", url: "https://maps.app.goo.gl/8D1oCLWroj5mXCvx7" },
        { id: "getsemani", icon: "🌮", label_en: "Restaurants in Getsemani", label_es: "Restaurantes en Getsemaní", desc_en: "Trendy, local, and vibrant dining options.", desc_es: "Opciones de comida locales, modernas y llenas de ambiente.", url: "https://maps.app.goo.gl/pXCVbUS64qXw7DMs5" },
        { id: "latenight", icon: "🌙", label_en: "Late-Night Eats", label_es: "Comida de Madrugada", desc_en: "Ideal for post-party bites or late cravings.", desc_es: "Perfecto para comer después de salir o para antojos nocturnos.", url: "https://maps.app.goo.gl/4eycD4YFt4nGEqn58" },
      ],
    },
    {
      id: "nightlife",
      icon: "🎭",
      title_en: "Nightlife & Entertainment",
      title_es: "Vida Nocturna",
      items: [
        { id: "rooftops", icon: "🌅", label_en: "Rooftops", label_es: "Rooftops", desc_en: "Best spots for sunset views and cocktails.", desc_es: "Los mejores lugares para ver el atardecer con cócteles.", url: "https://maps.app.goo.gl/ke3S9xDyKqfAsUky6" },
        { id: "bars", icon: "🍸", label_en: "Bars & Bar Hopping", label_es: "Bares", desc_en: "From chill drinks to lively atmospheres — perfect for a bar crawl.", desc_es: "Desde tragos tranquilos hasta ambientes animados — perfectos para una noche de bares.", url: "https://maps.app.goo.gl/KAGw1LQBvhWb65XP8" },
        { id: "nightclubs", icon: "🎉", label_en: "Nightclubs", label_es: "Discotecas", desc_en: "Where to go for a proper night out.", desc_es: "Los mejores lugares para salir de noche.", url: "https://maps.app.goo.gl/QDZTGL5sH2tWaxzb6" },
        { id: "gentlemens", icon: "🎩", label_en: "Gentleman's Clubs", label_es: "Gentleman's Clubs", desc_en: "Curated options for adult nightlife experiences.", desc_es: "Opciones seleccionadas para la vida nocturna adulta.", url: "https://maps.app.goo.gl/34CwoubwzfiyMr9G8" },
      ],
    },
    {
      id: "beach",
      icon: "🏖️",
      title_en: "Beach & Day Experiences",
      title_es: "Playa y Experiencias de Día",
      items: [
        { id: "beach_clubs", icon: "🏖️", label_en: "Beach Clubs", label_es: "Beach Clubs", desc_en: "The best spots for a day by the water.", desc_es: "Los mejores lugares para un día junto al agua.", url: "https://maps.app.goo.gl/n5Vqe4547qqJUBGSA" },
      ],
    },
    {
      id: "shopping",
      icon: "🛍️",
      title_en: "Shopping & Lifestyle",
      title_es: "Compras y Estilo de Vida",
      items: [
        { id: "shopping", icon: "🛍️", label_en: "Shopping & Souvenirs", label_es: "Compras y Souvenirs", desc_en: "Local boutiques, gifts, and artisan finds.", desc_es: "Boutiques locales, regalos y artesanías.", url: "https://maps.app.goo.gl/HJ3iWCeDoAinNv2L8" },
        { id: "cigars", icon: "🚬", label_en: "Cigar Shops & Lounges", label_es: "Tiendas de Puros", desc_en: "Premium cigars and relaxed atmospheres.", desc_es: "Puros premium y ambientes relajados.", url: "https://maps.app.goo.gl/SCAChpWjLppZYfd76" },
        { id: "hair", icon: "✂️", label_en: "Hair & Barber Shops", label_es: "Peluquerías y Barberías", desc_en: "Trusted spots for grooming and quick touch-ups.", desc_es: "Lugares de confianza para arreglarse antes de salir.", url: "https://maps.app.goo.gl/EBF2W9acSgh4aaxaA" },
      ],
    },
    {
      id: "essentials",
      icon: "⚙️",
      title_en: "Essentials & Services",
      title_es: "Servicios Esenciales",
      items: [
        { id: "atms", icon: "💳", label_en: "ATMs", label_es: "Cajeros Automáticos", desc_en: "Convenient locations to withdraw cash.", desc_es: "Ubicaciones convenientes para retirar efectivo.", url: "https://maps.app.goo.gl/H2f4SgGZki4zLhh38" },
        { id: "pharmacies", icon: "💊", label_en: "24/7 Pharmacies", label_es: "Farmacias 24/7", desc_en: "For any last-minute needs.", desc_es: "Para cualquier necesidad de último momento.", url: "https://maps.app.goo.gl/2snjVdKhHcnpEhJA6" },
        { id: "emergency", icon: "🏥", label_en: "Hospitals & Police Stations", label_es: "Hospitales y Policía", desc_en: "Nearby emergency services for peace of mind.", desc_es: "Servicios de emergencia cercanos para mayor tranquilidad.", url: "https://maps.app.goo.gl/8yomj1ZFQWF7JuoT6" },
      ],
    },
  ],
  MDE: [
    {
      id: "dining",
      icon: "🍽️",
      title_en: "Dining & Food",
      title_es: "Gastronomía",
      items: [
        { id: "brunch", icon: "☀️", label_en: "Breakfast, Brunch & Bakeries", label_es: "Desayuno, Brunch y Panaderías", desc_en: "Artisan coffee, fresh pastries, healthy bowls — Medellín's growing café scene.", desc_es: "Café de especialidad, pasteles frescos, bowls saludables — la escena de cafés en Medellín.", url: "https://maps.app.goo.gl/FqbNbEmvraEn3E5b8" },
        { id: "coffee", icon: "☕", label_en: "Specialty Coffee", label_es: "Café de Especialidad", desc_en: "World-class Colombian coffee at its source — roasters, micro-cafés and specialty pourover spots.", desc_es: "Café colombiano de clase mundial en su origen — tostadores, micro-cafés y preparaciones especiales.", url: "https://www.google.com/maps/search/specialty+coffee+El+Poblado+Medellin/@6.2088,-75.5700,14z" },
        { id: "chill", icon: "🌿", label_en: "Chill Restaurants", label_es: "Restaurantes Relajados", desc_en: "Cozy atmospheres, greenery, and easygoing vibes — walk-in friendly.", desc_es: "Ambientes acogedores, vegetación y buena energía — sin reservas.", url: "https://maps.app.goo.gl/DSZC742DyFKXZawx7" },
        { id: "dinner", icon: "🕯️", label_en: "Stylish Dinner Spots", label_es: "Cenas con Ambiente", desc_en: "Beautiful design and elevated dining — perfect for dates and special nights.", desc_es: "Diseño cuidado y experiencias gastronómicas elevadas — ideal para fechas especiales.", url: "https://maps.app.goo.gl/6nUNVL9iyUvVHJ4z9" },
        { id: "vegetarian", icon: "🥗", label_en: "Vegetarian Restaurants", label_es: "Restaurantes Vegetarianos", desc_en: "100% plant-based menus and spots with strong vegetarian options.", desc_es: "Menús 100% vegetarianos y lugares con excelentes opciones veggie.", url: "https://maps.app.goo.gl/BE1g6j9Wve3uJBdb8" },
        { id: "latenight", icon: "🌙", label_en: "Late-Night Eats", label_es: "Comida de Madrugada", desc_en: "Post-party bites and late-night cravings sorted — open after midnight.", desc_es: "Para comer después de salir de noche — abiertos después de la medianoche.", url: "https://www.google.com/maps/search/restaurantes+abiertos+madrugada+El+Poblado+Medellin/@6.2088,-75.5700,14z" },
      ],
    },
    {
      id: "nightlife",
      icon: "🎭",
      title_en: "Nightlife & Entertainment",
      title_es: "Vida Nocturna",
      items: [
        { id: "rooftops", icon: "🌅", label_en: "Rooftops", label_es: "Rooftops", desc_en: "Best terraces for sunset views and drinks. We can help with reservations.", desc_es: "Las mejores terrazas para el atardecer y cócteles. Podemos ayudar con reservas.", url: "https://maps.app.goo.gl/ENkrm9fNNVUnWNWL8" },
        { id: "cocktails", icon: "🍸", label_en: "Cocktail Bars", label_es: "Bares de Cócteles", desc_en: "Stylish bars and terraces — perfect for starting the night.", desc_es: "Bares elegantes y terrazas — perfectos para empezar la noche.", url: "https://maps.app.goo.gl/UTt4xCv6yfBoksj58" },
        { id: "nightclubs", icon: "🎉", label_en: "Night Clubs", label_es: "Discotecas", desc_en: "Upscale venues — elegant interiors, high energy, dress to impress.", desc_es: "Lugares exclusivos — interiores elegantes, alta energía, dress code.", url: "https://maps.app.goo.gl/FTpmnaKcKb7GtJxT6" },
        { id: "local_clubs", icon: "💃", label_en: "Local Night Clubs", label_es: "Discotecas Locales", desc_en: "Authentic Medellín — reggaeton, salsa, Latin hits, packed dance floors.", desc_es: "El Medellín auténtico — reggaeton, salsa, éxitos latinos y pistas llenas.", url: "https://maps.app.goo.gl/WhpQrEt5qpvji4mN9" },
        { id: "bachelor", icon: "🎭", label_en: "Bachelor / VIP Clubs", label_es: "Clubs Bachelor / VIP", desc_en: "Table service, shows, personalized experience.", desc_es: "Servicio en mesa, shows y experiencia personalizada.", url: "https://maps.app.goo.gl/XKynyUERJpUVdKWz6" },
        { id: "lgbt", icon: "🏳️‍🌈", label_en: "Gay Bars & LGBT Venues", label_es: "Bares Gay y LGBT", desc_en: "Great places to dance and socialize in a welcoming environment.", desc_es: "Lugares para bailar y socializar en un ambiente inclusivo.", url: "https://maps.app.goo.gl/197Zx5gHHDNMuNmd7" },
      ],
    },
    {
      id: "day_experiences",
      icon: "🌄",
      title_en: "Day Experiences & Nature",
      title_es: "Experiencias de Día y Naturaleza",
      items: [
        { id: "guatape", icon: "🪨", label_en: "Guatapé Day Trip", label_es: "Excursión a Guatapé", desc_en: "The famous 'El Peñol' rock with panoramic views — 1.5 hrs from Medellín.", desc_es: "El famoso Peñol de Guatapé con vistas panorámicas — a 1.5 hrs de Medellín.", url: "https://www.google.com/maps/place/Guatap%C3%A9,+Antioquia/@6.2317,-75.1544,13z" },
        { id: "parque_arvi", icon: "🌲", label_en: "Parque Arví – Nature Reserve", label_es: "Parque Arví – Reserva Natural", desc_en: "Metrocable + nature trails above the city. Fresh air, birdwatching, local market.", desc_es: "Metrocable + senderos naturales sobre la ciudad. Aire puro, observación de aves, mercado local.", url: "https://www.google.com/maps/place/Parque+Arvi/@6.2851,-75.5278,14z" },
        { id: "jardín", icon: "☕", label_en: "Jardín Coffee Town", label_es: "Jardín – Pueblo Cafetero", desc_en: "Charming colonial coffee town 2.5 hrs away — worth the trip.", desc_es: "Encantador pueblo colonial cafetero a 2.5 hrs — vale mucho la pena.", url: "https://www.google.com/maps/place/Jard%C3%ADn,+Antioquia/@5.5986,-75.8187,14z" },
        { id: "pueblito_paisa", icon: "🏘️", label_en: "Pueblito Paisa & Cerro Nutibara", label_es: "Pueblito Paisa y Cerro Nutibara", desc_en: "Hilltop replica of a traditional Antioqueño village with panoramic city views.", desc_es: "Réplica de pueblo antioqueño en lo alto de un cerro con vistas panorámicas.", url: "https://www.google.com/maps/place/Pueblito+Paisa/@6.2256,-75.5826,16z" },
      ],
    },
    {
      id: "shopping",
      icon: "🛍️",
      title_en: "Shopping & Lifestyle",
      title_es: "Compras y Estilo de Vida",
      items: [
        { id: "malls", icon: "🏬", label_en: "Malls & Shopping Centers", label_es: "Centros Comerciales", desc_en: "El Tesoro, Santafé, Oviedo — the main shopping centers near El Poblado.", desc_es: "El Tesoro, Santafé, Oviedo — los principales centros comerciales cerca de El Poblado.", url: "https://maps.app.goo.gl/py9zWU1eQoFXgBCy6" },
        { id: "boutiques", icon: "👗", label_en: "Boutiques & Local Brands", label_es: "Boutiques y Marcas Locales", desc_en: "Colombian fashion, handcrafted goods, and artisan shops in El Poblado and Laureles.", desc_es: "Moda colombiana, productos artesanales y tiendas locales en El Poblado y Laureles.", url: "https://www.google.com/maps/search/boutiques+tiendas+El+Poblado+Medellin/@6.2088,-75.5700,14z" },
        { id: "spa", icon: "🧖", label_en: "Spas & Wellness", label_es: "Spas y Bienestar", desc_en: "Massages, facials, and relaxation treatments — Medellín's beauty scene is excellent.", desc_es: "Masajes, faciales y tratamientos de relajación — la industria de la belleza en Medellín es excelente.", url: "https://www.google.com/maps/search/spa+bienestar+El+Poblado+Medellin/@6.2088,-75.5700,14z" },
        { id: "hair", icon: "✂️", label_en: "Hair & Barber Shops", label_es: "Peluquerías y Barberías", desc_en: "Top-rated spots for haircuts, styling, and grooming.", desc_es: "Los mejores lugares para corte de cabello, estilismo y arreglo personal.", url: "https://www.google.com/maps/search/barberia+peluqueria+El+Poblado+Medellin/@6.2088,-75.5700,14z" },
      ],
    },
    {
      id: "essentials",
      icon: "⚙️",
      title_en: "Essentials & Services",
      title_es: "Servicios Esenciales",
      items: [
        { id: "atms", icon: "💳", label_en: "ATMs", label_es: "Cajeros Automáticos", desc_en: "Cash machines throughout El Poblado and the city.", desc_es: "Cajeros automáticos en El Poblado y toda la ciudad.", url: "https://maps.app.goo.gl/e1zPvaZC59aCKqnG8" },
        { id: "pharmacies", icon: "💊", label_en: "Pharmacies 24/7", label_es: "Farmacias 24/7", desc_en: "Round-the-clock pharmacies in El Poblado.", desc_es: "Farmacias disponibles las 24 horas en El Poblado.", url: "https://maps.app.goo.gl/Q45XVrX5YUs5GrX7A" },
        { id: "supermarkets", icon: "🛒", label_en: "Supermarkets", label_es: "Supermercados", desc_en: "Carulla, Éxito and local tiendas for everyday needs.", desc_es: "Carulla, Éxito y tiendas locales para las necesidades del día a día.", url: "https://www.google.com/maps/search/supermarket+Carulla+El+Poblado+Medellin/@6.2088,-75.5700,14z" },
        { id: "emergency", icon: "🏥", label_en: "Hospitals & Police Stations", label_es: "Hospitales y Policía", desc_en: "Nearby emergency services. Police: 123 · Ambulance: 125 · Fire: 119.", desc_es: "Servicios de emergencia cercanos. Policía: 123 · Ambulancia: 125 · Bomberos: 119.", url: "https://maps.app.goo.gl/p3ra3bxP3NjXK5kr7" },
      ],
    },
  ],
  CDMX: [
    {
      id: "dining",
      icon: "🍽️",
      title_en: "Dining & Food",
      title_es: "Gastronomía",
      items: [
        { id: "brunch", icon: "☀️", label_en: "Cafes & Brunch", label_es: "Cafés y Brunch", desc_en: "Artisan coffee, pastries and relaxed brunch spots.", desc_es: "Café de especialidad, pasteles y brunch relajado.", url: "https://maps.app.goo.gl/QE7KjgsbQs465gGD6" },
        { id: "taquerias", icon: "🌮", label_en: "Taquerías", label_es: "Taquerías", desc_en: "The best tacos in the city — local and authentic.", desc_es: "Los mejores tacos de la ciudad — locales y auténticos.", url: "https://maps.app.goo.gl/z7a3PiwWMKCugSy56" },
        { id: "restaurants", icon: "🍴", label_en: "Restaurants", label_es: "Restaurantes", desc_en: "Our top picks for every taste and occasion.", desc_es: "Nuestros favoritos para cada gusto y ocasión.", url: "https://maps.app.goo.gl/c2zcnoTwm5PuVY2MA" },
      ],
    },
    {
      id: "nightlife",
      icon: "🎭",
      title_en: "Nightlife & Bars",
      title_es: "Vida Nocturna y Bares",
      items: [
        { id: "bars", icon: "🍸", label_en: "Bars", label_es: "Bares", desc_en: "Craft cocktails, mezcal bars, and lively terraces.", desc_es: "Cócteles artesanales, bares de mezcal y terrazas con ambiente.", url: "https://maps.app.goo.gl/PcWvp1N5LqdZSrfa9" },
        { id: "clubs", icon: "🎉", label_en: "Clubs & Nightlife", label_es: "Clubs y Vida Nocturna", desc_en: "The best venues for a night out in CDMX.", desc_es: "Los mejores lugares para salir de noche en CDMX.", url: "https://maps.app.goo.gl/3vEz61eXSasskU5U8" },
      ],
    },
    {
      id: "experiences",
      icon: "🌆",
      title_en: "Things to Do",
      title_es: "Qué Hacer",
      items: [
        { id: "todo", icon: "📍", label_en: "Things to Do", label_es: "Qué Hacer", desc_en: "Museums, markets, neighborhoods and must-see spots.", desc_es: "Museos, mercados, colonias y lugares imperdibles.", url: "https://maps.app.goo.gl/seaarwDu1TgMRFvD8" },
      ],
    },
  ],
};

const DEFAULT_CITY_GUIDE_INTRO = {
  CTG: {
    en: "A curated collection of additional spots across the city — from hidden culinary gems and vibrant nightlife to essential services. Use these recommendations as your personal guide to explore Cartagena beyond your itinerary.",
    es: "Una selección curada de lugares adicionales en la ciudad — desde joyas gastronómicas escondidas y vida nocturna vibrante hasta servicios esenciales. Usa estas recomendaciones como tu guía personal para explorar Cartagena más allá de tu itinerario.",
  },
  MDE: {
    en: "A curated collection of additional spots across the city — from artisan cafés and rooftop bars to essential services. Use these recommendations as your personal guide to explore Medellín beyond your itinerary.",
    es: "Una selección curada de lugares adicionales en la ciudad — desde cafés artesanales y rooftops hasta servicios esenciales. Usa estas recomendaciones como tu guía personal para explorar Medellín más allá de tu itinerario.",
  },
  CDMX: {
    en: "A curated collection of spots across the city — from neighborhood taquerías and mezcal bars to art galleries and must-see colonias. Use these recommendations as your personal guide to explore Mexico City beyond your itinerary.",
    es: "Una selección curada de lugares en la ciudad — desde taquerías de barrio y bares de mezcal hasta galerías de arte y colonias imperdibles. Usa estas recomendaciones como tu guía personal para explorar Ciudad de México más allá de tu itinerario.",
  },
};

function CityGuidePage({ kickoff, cityGuideHidden, cityGuideIntro, onIntroChange, page, total, lang, editMode, onToggleHidden }) {
  const isEs = lang === "es";
  const hidden = (cityGuideHidden || "").split(",").map(s => s.trim()).filter(Boolean);
  const _rawCity = (kickoff?.city || "CTG").split(",")[0].trim().toUpperCase();
  const _CITY_REVERSE = { "CARTAGENA":"CTG","MEDELLIN":"MDE","MEDELLÍN":"MDE","MEXICO CITY":"CDMX","CIUDAD DE MEXICO":"CDMX","CIUDAD DE MÉXICO":"CDMX","TULUM":"TUL","LOS CABOS":"CAB","BOGOTA":"BOG","BOGOTÁ":"BOG" };
  const _KNOWN_CODES = { CTG:1,MDE:1,CDMX:1,TUL:1,CAB:1,BOG:1 };
  const cityCode = _KNOWN_CODES[_rawCity] ? _rawCity : (_CITY_REVERSE[_rawCity] || _rawCity);
  const introDefaults = DEFAULT_CITY_GUIDE_INTRO[cityCode] || DEFAULT_CITY_GUIDE_INTRO.CTG;
  const defaultIntro = isEs ? introDefaults.es : introDefaults.en;
  const intro = cityGuideIntro || defaultIntro;
  const _CITY_DISPLAY = { CTG:"Cartagena", MDE:"Medellín", CDMX:"Mexico City", TUL:"Tulum", CAB:"Los Cabos", BOG:"Bogotá" };
  const cityName = kickoff.cityName || _CITY_DISPLAY[cityCode] || "Cartagena";
  const sections = CITY_GUIDE_SECTIONS[cityCode] || CITY_GUIDE_SECTIONS.CTG;

  return (
    <div className="page" style={{ position: "relative", background: "#fefcf8", fontFamily: "Georgia, 'Times New Roman', serif" }}>

      {/* ── Top rule ── */}
      <div style={{ height: 4, background: "#1c1917" }} />

      {/* ── Header block ── */}
      <div style={{ padding: "24px 44px 18px", borderBottom: "1px solid #e5e0d8", display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 24 }}>
        <div>
          <div style={{ fontSize: 8, letterSpacing: "0.3em", textTransform: "uppercase", color: "#9a7a4a", fontFamily: "system-ui,sans-serif", marginBottom: 5, fontWeight: 600 }}>
            {lang === "en" ? "Curated City Guide" : "Guía de Ciudad"}
          </div>
          <div style={{ fontSize: 34, fontWeight: 400, color: "#1c1917", letterSpacing: "-.01em", lineHeight: 1, fontStyle: "italic" }}>
            {cityName}
          </div>
        </div>
        <div style={{ fontSize: 10.5, color: "#7a6a55", lineHeight: 1.7, maxWidth: 300, textAlign: "right", fontFamily: "system-ui,sans-serif" }}>
          <Editable tag="span" editMode={editMode} value={intro} onChange={onIntroChange} />
        </div>
      </div>

      {/* ── Two columns ── */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 0, padding: "0 44px" }}>
        {sections.map((section, si) => {
          const visibleItems = section.items.filter(item => !hidden.includes(item.id));
          if (visibleItems.length === 0 && !editMode) return null;
          return (
            <div key={section.id} style={{
              padding: "16px 0",
              paddingRight: si % 2 === 0 ? 28 : 0,
              paddingLeft: si % 2 === 1 ? 28 : 0,
              borderBottom: "1px solid #e5e0d8",
              borderRight: si % 2 === 0 ? "1px solid #e5e0d8" : "none",
            }}>
              {/* Category label */}
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                <span style={{ fontSize: 13 }}>{section.icon}</span>
                <span style={{
                  fontSize: 8.5, fontWeight: 700, textTransform: "uppercase",
                  letterSpacing: ".18em", color: "#1c1917",
                  fontFamily: "system-ui,sans-serif",
                }}>
                  {isEs ? section.title_es : section.title_en}
                </span>
                <div style={{ flex: 1, height: 1, background: "#d6cfc4" }} />
              </div>

              {/* Items */}
              {section.items.map(item => {
                const isHidden = hidden.includes(item.id);
                if (isHidden && !editMode) return null;
                return (
                  <div key={item.id} style={{
                    display: "flex", alignItems: "baseline", justifyContent: "space-between",
                    gap: 6, marginBottom: 8, opacity: isHidden ? 0.25 : 1,
                  }}>
                    <div style={{ display: "flex", alignItems: "baseline", gap: 7, flex: 1, minWidth: 0 }}>
                      <span style={{ fontSize: 11, flexShrink: 0 }}>{item.icon || "→"}</span>
                      <div style={{ flex: 1 }}>
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          style={{
                            fontSize: 12, fontWeight: 600, color: "#1c1917",
                            textDecoration: "none", fontFamily: "system-ui,sans-serif",
                            borderBottom: "1px solid #c8b99a",
                            paddingBottom: "0px",
                          }}
                        >
                          {isEs ? (item.label_es || item.label_en) : (item.label_en || item.label)}
                        </a>
                        <div style={{ fontSize: 9.5, color: "#9a8a78", lineHeight: 1.4, marginTop: 1, fontFamily: "system-ui,sans-serif" }}>
                          {isEs ? (item.desc_es || item.desc_en) : (item.desc_en || item.desc)}
                        </div>
                      </div>
                    </div>
                    {editMode && (
                      <button
                        onClick={() => onToggleHidden && onToggleHidden(item.id)}
                        className="no-print"
                        style={{
                          fontSize: 8, padding: "1px 5px", borderRadius: 3, cursor: "pointer",
                          background: isHidden ? "#fee2e2" : "#f0fdf4",
                          color: isHidden ? "#b91c1c" : "#166534",
                          border: isHidden ? "1px solid #fca5a5" : "1px solid #86efac",
                          flexShrink: 0, fontFamily: "system-ui,sans-serif",
                        }}
                      >
                        {isEs ? (isHidden ? "Mostrar" : "Ocultar") : (isHidden ? "Show" : "Hide")}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      {/* ── Bottom note ── */}
      <div style={{ padding: "12px 44px", borderTop: "1px solid #e5e0d8", fontSize: 9, color: "#b5a898", fontFamily: "system-ui,sans-serif", fontStyle: "italic" }}>
        All recommendations are personally curated by the Two Travel team.
      </div>

      <div style={{ height: 3, background: "#1c1917", marginTop: "auto" }} />

      <PF n={page} total={total} />
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   KEEP IN TOUCH PAGE
═══════════════════════════════════════════════════════════ */
function KeepInTouchPage({ kickoff, page, total }) {
  const SOCIAL = [
    {
      label: "Instagram",
      handle: "@twotravelconcierge",
      url: "https://www.instagram.com/twotravelconcierge",
      color: "#e1306c",
      icon: (
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect width="24" height="24" rx="6" fill="#e1306c"/>
          <path d="M12 7.5A4.5 4.5 0 1 0 12 16.5 4.5 4.5 0 0 0 12 7.5zm0 7.5a3 3 0 1 1 0-6 3 3 0 0 1 0 6zm4.5-8.25a1.125 1.125 0 1 0 0 2.25 1.125 1.125 0 0 0 0-2.25z" fill="#fff"/>
          <rect x="4" y="4" width="16" height="16" rx="5" stroke="white" strokeWidth="1.5" fill="none"/>
        </svg>
      ),
    },
    {
      label: "Facebook",
      handle: "Two Travel",
      url: "https://www.facebook.com/twotravelconcierge",
      color: "#1877f2",
      icon: (
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect width="24" height="24" rx="6" fill="#1877f2"/>
          <path d="M13.5 8.5h2v-2.5h-2c-1.93 0-3.5 1.57-3.5 3.5v1.5h-2v2.5h2v6h2.5v-6h2l.5-2.5h-2.5V9.5c0-.55.45-1 1-1z" fill="#fff"/>
        </svg>
      ),
    },
    {
      label: "TikTok",
      handle: "@twotravelvip",
      url: "https://www.tiktok.com/@twotravelvip",
      color: "#000",
      icon: (
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect width="24" height="24" rx="6" fill="#000"/>
          <path d="M17 7.5c-.7-.5-1.2-1.2-1.4-2H13v9.3c0 .7-.5 1.2-1.2 1.2s-1.2-.5-1.2-1.2.5-1.2 1.2-1.2c.1 0 .2 0 .3.1V11c-.1 0-.2 0-.3 0-2 0-3.6 1.6-3.6 3.6s1.6 3.6 3.6 3.6 3.6-1.6 3.6-3.6V9.9c.7.5 1.5.7 2.3.7V8.1c-.5 0-.9-.1-1.3-.3-.1-.1-.2-.1-.4-.3z" fill="#fff"/>
        </svg>
      ),
    },
  ];

  const kickoffCity = String(kickoff?.city || kickoff?.destination || "")
    .toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const isMexicoCity = /CDMX|TUL|CABO|MEXICO|CIUDAD|TULUM/.test(kickoffCity);
  const googleReviewUrl = isMexicoCity
    ? "https://www.google.com/maps/place/Two+Travel+Concierge+Mexico+City/@19.4126255,-99.163745,17z/data=!4m8!3m7!1s0x85d1ffe74c93137b:0xa0d5cd7a707b4f62!8m2!3d19.4126255!4d-99.163745!9m1!1b1!16s%2Fg%2F11vj68z9y8?entry=ttu&g_ep=EgoyMDI2MDgxNy4wIKXMDSoASAFQAw%3D%3D"
    : "https://www.google.com/maps/place/Two+Travel/@10.4246252,-75.5499402,17z/data=!4m8!3m7!1s0x8ef62f5261cc37e3:0xc3a9008caaf63acb!8m2!3d10.4246252!4d-75.5473653!9m1!1b1!16s%2Fg%2F11fmc2tt3w?entry=ttu&g_ep=EgoyMDI2MDgxNy4wIKXMDSoASAFQAw%3D%3D";

  const REVIEWS = [
    {
      label: "Google Review",
      sub: "Share your experience on Google",
      url: googleReviewUrl,
      color: "#4285f4",
      icon: (
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect width="24" height="24" rx="6" fill="#fff" stroke="#e5e7eb"/>
          <path d="M12 5.5c1.7 0 3.1.6 4.2 1.6l-1.8 1.8c-.7-.6-1.5-1-2.4-1-2 0-3.6 1.6-3.6 3.6s1.6 3.6 3.6 3.6c1.6 0 2.8-.9 3.3-2.1H12V10.5h5.7c.1.4.1.8.1 1.2 0 3.2-2.1 5.4-5.8 5.4C8.5 17.1 5.9 14.5 5.9 11.5S8.5 5.5 12 5.5z" fill="#4285f4"/>
        </svg>
      ),
    },
    {
      label: "Tripadvisor",
      sub: "Review us on Tripadvisor",
      url: "https://www.tripadvisor.com/UserReviewEdit-g297476-d17750092",
      color: "#34e0a1",
      icon: (
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect width="24" height="24" rx="6" fill="#34e0a1"/>
          <text x="12" y="16" textAnchor="middle" fontSize="10" fontWeight="bold" fill="#000">TA</text>
        </svg>
      ),
    },
  ];

  return (
    <div className="page" style={{ position: "relative", background: "#fff" }}>
      <PH kickoff={kickoff} />

      <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", padding: "40px 40px", textAlign: "center" }}>
        {/* Title */}
        <div style={{ fontSize: 26, fontWeight: 900, color: "#111", letterSpacing: "-.01em", marginBottom: 8 }}>
          Let's keep in touch!
        </div>
        <div style={{ fontSize: 13, color: "#555", lineHeight: 1.7, maxWidth: 480, margin: "0 auto 32px" }}>
          We hope you enjoyed your holiday and that we helped make it unforgettable.<br/>
          Stay connected with us — we'd love to be part of your next adventure.
        </div>

        {/* Follow us */}
        <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".1em", color: "#92400e", marginBottom: 16 }}>
          Follow Us
        </div>
        <div style={{ display: "flex", justifyContent: "center", gap: 32, marginBottom: 36 }}>
          {SOCIAL.map(s => (
            <a
              key={s.label}
              href={s.url}
              target="_blank"
              rel="noreferrer"
              style={{ textDecoration: "none", display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}
            >
              {s.icon}
              <div style={{ fontSize: 11, fontWeight: 700, color: "#111", textAlign: "center" }}>{s.label}</div>
              <div style={{ fontSize: 10, color: "#777", textAlign: "center" }}>{s.handle}</div>
            </a>
          ))}
        </div>

        {/* Destinations — only cities NOT already in this itinerary */}
        {(() => {
          const visitedCodes = String(kickoff?.city || "").toUpperCase().split(",").map(c => c.trim()).filter(Boolean);
          const allDests = [
            { city: "Cartagena",   codes: ["CTG"],        emoji: "🏖️", url: "https://two.travel/cartagena-colombia/" },
            { city: "Medellín",    codes: ["MDE"],        emoji: "🌿", url: "https://two.travel/medellin-colombia/" },
            { city: "Mexico City", codes: ["CDMX"],       emoji: "🌮", url: "https://two.travel/mexico-city/" },
            { city: "Tulum",       codes: ["TUL"],        emoji: "🌴", url: "https://two.travel/tulum/" },
            { city: "Los Cabos",   codes: ["CAB","CABO"], emoji: "🌵", url: "https://two.travel/cabo-san-lucas/" },
          ];
          const dests = allDests.filter(d => !d.codes.some(c => visitedCodes.includes(c)));
          if (!dests.length) return null;
          return (
            <>
              <div style={{ borderTop: "1.5px solid #f3e8d8", maxWidth: 360, margin: "0 auto 28px" }} />
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".1em", color: "#92400e", marginBottom: 10 }}>
                Explore Our Destinations
              </div>
              <p style={{ fontSize: 11, color: "#6b5a3e", lineHeight: 1.6, marginBottom: 20, maxWidth: 480, textAlign: "center", margin: "0 auto 20px" }}>
                Whether it's a luxury getaway, a corporate retreat, or an unforgettable celebration, Two Travel is here to curate every detail. With a presence in Cartagena, Medellín, Mexico City, Tulum, and Los Cabos, count on us wherever your next adventure takes you.
              </p>
              <div style={{ display: "flex", justifyContent: "center", gap: 20, marginBottom: 36, flexWrap: "wrap" }}>
                {dests.map(d => (
                  <a key={d.city} href={d.url} target="_blank" rel="noreferrer" style={{ textDecoration: "none", textAlign: "center", background: "#fdf8f2", border: "1.5px solid #f3e8d8", borderRadius: 12, padding: "14px 20px", minWidth: 90, display: "block" }}>
                    <div style={{ fontSize: 24, marginBottom: 4 }}>{d.emoji}</div>
                    <div style={{ fontSize: 11, fontWeight: 700, color: "#1a1814" }}>{d.city}</div>
                  </a>
                ))}
              </div>
            </>
          );
        })()}
        <div style={{ borderTop: "1.5px solid #f3e8d8", maxWidth: 360, margin: "0 auto 28px" }} />

        {/* Leave a review */}
        <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".1em", color: "#92400e", marginBottom: 6 }}>
          Leave Us a Review
        </div>
        <div style={{ fontSize: 12, color: "#666", marginBottom: 20 }}>
          Your feedback means the world to us. Help other travelers discover Two Travel!
        </div>
        <div style={{ display: "flex", justifyContent: "center", gap: 28 }}>
          {REVIEWS.map(r => (
            <a
              key={r.label}
              href={r.url}
              target="_blank"
              rel="noreferrer"
              style={{
                textDecoration: "none", display: "flex", flexDirection: "column", alignItems: "center", gap: 6,
                background: "#fafafa", border: "1.5px solid #f3e8d8", borderRadius: 12, padding: "16px 24px",
              }}
            >
              {r.icon}
              <div style={{ fontSize: 12, fontWeight: 700, color: "#111" }}>{r.label}</div>
              <div style={{ fontSize: 10, color: "#888", maxWidth: 120, textAlign: "center" }}>{r.sub}</div>
            </a>
          ))}
        </div>

        {/* Tagline */}
        <div style={{ marginTop: 40, fontSize: 11, color: "#bbb", letterSpacing: ".03em" }}>
          twotravelvip.com · @twotravelconcierge
        </div>
      </div>

      <PF n={page} total={total} />
    </div>
  );
}

function BillingPage({ kickoff }) {
  return (
    <div className="no-print" style={{ margin: "24px 0" }}>
      <div style={{ border: "1px solid #e5e7eb", borderRadius: 10, padding: "16px 20px", background: "#fafafa" }}>
        <div style={{ fontSize: 9, letterSpacing: "0.2em", textTransform: "uppercase", color: "#aaa", marginBottom: 10 }}>
          Internal · QuickBooks — solo visible en modo edición, no se imprime
        </div>
        <BillingBlock kickoff={kickoff} />
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   DAY PAGE
═══════════════════════════════════════════════════════════ */
function DayPage({ kickoff, day, page, total, lang, editMode, onRemoveDay, onRemoveItem, onRemoveItems, onDuplicateItem, onAddItem, billingBlock, hasFamilies, patchDay, patchItemFn, dayFlights, onMoveItem, patchDayFlight }) {
  const minutesToHHMM = m => { const h = Math.floor(m / 60); const min = m % 60; return `${String(h).padStart(2,"0")}:${String(min).padStart(2,"0")}`; };
  const parseTime = t => {
    const s = String(t || "").trim();
    const m24 = s.match(/^(\d{1,2}):(\d{2})/i);
    if (!m24) return Infinity;
    let h = +m24[1], min = +m24[2];
    const ampm = s.match(/\d:\d{2}\s*(AM|PM)/i);
    if (ampm) { const pm = ampm[1].toUpperCase()==="PM"; if (pm&&h!==12) h+=12; if (!pm&&h===12) h=0; }
    return h * 60 + min;
  };
  const displayItems = groupChefMenuItems(day.items);
  // Always show items in array order (concierge controls order via ↑↓).
  // Flights are inserted by time between items so they appear at the right moment.
  const allEntries = (() => {
    const items = displayItems.map((it, itemIdx) => ({ kind:"item", it, itemIdx: it._origIdx !== undefined ? it._origIdx : itemIdx, itemIdxs: it._chefGroupOrigIdxs || null, sortTime: parseTime(it.time || "") }));
    const flights = (dayFlights || []).map(({ flight, type }) => ({ kind:"flight", flight, type, sortTime: parseTime(flight.time || "") }));
    if (!flights.length) return items;
    // Insert each flight before the first item whose time is strictly after the flight's time.
    const result = [...items];
    for (const fl of [...flights].sort((a,b) => a.sortTime - b.sortTime)) {
      const insertAt = result.findIndex(e => e.kind === "item" && e.sortTime > fl.sortTime);
      if (insertAt === -1) result.push(fl); else result.splice(insertAt, 0, fl);
    }
    return result;
  })();

  return (
    <div className="page" style={{ position: "relative" }}>
      <PH kickoff={kickoff}/>

      {/* Day / Section band — with remove button in edit mode */}
      <div className={day.isSection ? "day-band day-band--section" : "day-band"} style={{ position: "relative" }}>
        <div className="day-band-inner">
          <div className="day-band-row">
            {day.isSection ? (
              <Editable value={day.label} tag="span" className="day-band-label" editMode={editMode} onChange={v => patchDay?.("label", v)}/>
            ) : (
              <>
                <span className="day-band-sup">{lang === "es" ? "Día" : "Day"}</span>
                <Editable value={day.label} tag="span" className="day-band-label" editMode={editMode} onChange={v => patchDay?.("label", v)}/>
              </>
            )}
          </div>
          {day.title && (
            <Editable value={day.title} tag="div" className="day-band-title" editMode={editMode} onChange={v => patchDay?.("title", v)}/>
          )}
        </div>
        {editMode && onRemoveDay && (
          <button
            onClick={onRemoveDay}
            className="no-print"
            title="Remove this section"
            style={{
              background: "#ef4444", color: "#fff", border: "none",
              borderRadius: 6, padding: "4px 10px", fontSize: 11,
              fontWeight: 700, cursor: "pointer", flexShrink: 0,
              marginLeft: 12,
            }}
          >✕ Remove</button>
        )}
      </div>

      <div style={{ flex: 1 }}>
        {allEntries.map((entry, i) => entry.kind === "flight"
          ? (() => {
              const prevEntry = allEntries[i - 1];
              const nextEntry = allEntries[i + 1];
              const canUp   = editMode && patchDayFlight && prevEntry && prevEntry.sortTime !== Infinity;
              const canDown = editMode && patchDayFlight && nextEntry && nextEntry.sortTime !== Infinity;
              const flightKey = `${normFlightNum(entry.flight.flightNumber)}_${entry.flight.date || ""}`;
              return (
                <InlineFlightRow
                  key={`fl-${i}`}
                  flight={entry.flight} lang={lang} type={entry.type}
                  editMode={editMode}
                  onMoveUp={canUp ? () => patchDayFlight(flightKey, entry.type, minutesToHHMM(prevEntry.sortTime - 1)) : null}
                  onMoveDown={canDown ? () => patchDayFlight(flightKey, entry.type, minutesToHHMM(nextEntry.sortTime + 1)) : null}
                />
              );
            })()
          : entry.it.isBlock
          ? (
            <div key={i} style={{ margin: "10px 0", position: "relative", display:"flex", borderLeft:"3px solid #d1c4a8", borderBottom:"1px solid #f0f0f0", background:"#faf9f7" }}>
              <div style={{ flex:1, padding:"14px 20px" }}>
                {editMode && onRemoveItem && (
                  <button onClick={() => entry.itemIdxs && onRemoveItems ? onRemoveItems(entry.itemIdxs) : onRemoveItem(entry.itemIdx ?? i)} style={{position:"absolute",top:6,right:8,border:"none",background:"none",cursor:"pointer",color:"#9ca3af",fontSize:11,zIndex:2}}>✕</button>
                )}
                <div dangerouslySetInnerHTML={{ __html: (entry.it.cartItem.html || "")
                  .replace(/\*\*([^*]+)\*\*/g,"<strong>$1</strong>")
                  .replace(/\[([^\]]*)\]\(\s*(https?:\/\/[^)]+?)\s*\)/g,(_, t, u) => `<a href="${driveViewUrl(u.trim())}" target="_blank" rel="noreferrer" style="color:#1d4ed8;text-decoration:underline">${t}</a>`)
                  .replace(/\n/g,"<br>") }} style={{ fontSize: 12.5, color: "#374151", lineHeight: 1.7, wordBreak:"break-word", overflowWrap:"anywhere" }} />
              </div>
            </div>
          ) : (
            <div key={i} style={{ position: "relative", borderTop: i > 0 ? "1px solid #f0ece6" : "none" }}>
              {editMode && onMoveItem && (
                <div className="no-print" style={{ position:"absolute", left:-30, top:"50%", transform:"translateY(-50%)", display:"flex", flexDirection:"column", gap:2, zIndex:10 }}>
                  {(() => {
                    const idx = entry.itemIdx ?? i;
                    const isFirst = idx === 0;
                    const isLast  = idx >= displayItems.length - 1;
                    return (<>
                      <button
                        onClick={() => onMoveItem(idx, -1)}
                        disabled={isFirst}
                        style={{ border:"1px solid #d1d5db", borderRadius:3, background:"#fff", color: isFirst ? "#d1d5db" : "#374151", cursor: isFirst ? "default" : "pointer", fontSize:10, padding:"1px 5px", lineHeight:1.2 }}
                      >↑</button>
                      <button
                        onClick={() => onMoveItem(idx, +1)}
                        disabled={isLast}
                        style={{ border:"1px solid #d1d5db", borderRadius:3, background:"#fff", color: isLast ? "#d1d5db" : "#374151", cursor: isLast ? "default" : "pointer", fontSize:10, padding:"1px 5px", lineHeight:1.2 }}
                      >↓</button>
                    </>);
                  })()}
                </div>
              )}
              {entry.it._chefMenuGroup
                ? <ChefMenuGroupCard it={entry.it} lang={lang} editMode={editMode} onRemove={entry.itemIdxs && onRemoveItems ? () => onRemoveItems(entry.itemIdxs) : (onRemoveItem ? () => onRemoveItem(entry.itemIdx ?? i) : undefined)} patchItem={patchItemFn ? (field, val) => patchItemFn(entry.itemIdx ?? i, field, val) : undefined} />
                : <EventBlock
                    it={entry.it}
                    lang={lang}
                    editMode={editMode}
                    hasFamilies={hasFamilies}
                    onRemove={onRemoveItem ? () => onRemoveItem(entry.itemIdx ?? i) : undefined}
                    onDuplicate={onDuplicateItem ? () => onDuplicateItem(entry.itemIdx ?? i) : undefined}
                    patchItem={patchItemFn ? (field, val) => patchItemFn(entry.itemIdx ?? i, field, val) : undefined}
                  />
              }
            </div>
          )
        )}

        {/* Add service button (edit mode only) */}
        {editMode && onAddItem && (
          <div className="no-print" style={{
            padding: "12px 40px", borderTop: "1px dashed #e0e0e0",
          }}>
            <button
              onClick={onAddItem}
              style={{
                background: "#f0f9ff", color: "#1d4ed8", border: "1px dashed #93c5fd",
                borderRadius: 6, padding: "6px 14px", fontSize: 11,
                fontWeight: 600, cursor: "pointer",
              }}
            >+ Add service block</button>
          </div>
        )}
      </div>

      {/* Billing data block — only on last day page */}
      {billingBlock}

      <PF n={page} total={total}/>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   MAIN COMPONENT
═══════════════════════════════════════════════════════════ */
export default function ItineraryPrintView() {
  const params    = new URLSearchParams(window.location.search);
  const kickoffId   = params.get("kickoffId");
  const lang        = params.get("lang") === "es" ? "es" : "en";
  // Edit mode ONLY when concierge explicitly adds ?edit=1 — client link never has this
  const canEdit     = params.get("edit") === "1";
  // When embedded in the concierge panel iframe, hide the save bar (panel has its own save button)
  const embedded    = params.get("embed") === "1";

  const [kickoff,   setKickoff]   = useState(null);
  const [catalog,   setCatalog]   = useState([]);
  const [loading,   setLoading]   = useState(true);
  const [error,     setError]     = useState("");
  const [editMode,  setEditMode]  = useState(canEdit);
  // Mutable deep-copy of days used during edit mode (add/remove days & items)
  const [editDays,  setEditDays]  = useState(null);
  const editDaysRef = useRef(null); // always in sync with editDays for synchronous reads in saveSnapshot
  const _editDaysInitRef = useRef(false); // prevents re-init on every kickoff update (e.g. after saveSnapshot)
  // Catalog picker: { dayIndex } when open, null when closed
  const [pickerForDay, setPickerForDay] = useState(null);
  const [localPreTrip, setLocalPreTrip] = useState(null);

  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState("");
  const [pdfNotes, setPdfNotes] = useState("");
  const [cityGuideHidden, setCityGuideHidden] = useState("");
  const [cityGuideIntro, setCityGuideIntro] = useState("");
  const [checkinResponses, setCheckinResponses] = useState([]);

  // Sync editDays from snapshot when entering edit mode. Guard prevents re-init when
  // kickoff updates after saveSnapshot (which would overwrite in-progress inline edits).
  useEffect(() => {
    if (!editMode) {
      _editDaysInitRef.current = false;
      setEditDays(null);
      return;
    }
    if (!kickoff || _editDaysInitRef.current) return;
    // Always derive from cart+dayMeta (the single source of truth).
    // itinerarySnapshot is no longer used as primary source; cart edits
    // from ItineraryCanvas and ItineraryPrintView both go to cart.
    const initDays = JSON.parse(JSON.stringify(days));
    editDaysRef.current = initDays;
    setEditDays(initDays);
    setLocalPreTrip(null);
    setPdfNotes(kickoff?.pdfNotes || "");
    setCityGuideHidden(kickoff?.cityGuideHidden || "");
    setCityGuideIntro(kickoff?.cityGuideIntro || "");
    _editDaysInitRef.current = true;
    editDaysModifiedRef.current = false; // reset on init so panel knows no changes yet
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editMode, kickoff]);

  // When embedded in the concierge panel, listen for a save trigger from the parent.
  // saveSnapshotRef is defined after saveSnapshot below; the handler always reads the ref so it
  // gets the latest version of saveSnapshot (with current pdfNotes, cityGuideIntro, etc.).
  const saveSnapshotRef = useRef(null);
  // Tracks whether _upd was called (user made inline edits). Reset on editDays init.
  const editDaysModifiedRef = useRef(false);
  useEffect(() => {
    if (!embedded) return;
    const handler = async (e) => {
      if (e.data?.type === "tt-save") {
        // Flush any in-progress edits: blur forces onBlur which calls onChange/patchItem,
        // updating editDaysRef.current synchronously before saveSnapshot reads it.
        if (document.activeElement && document.activeElement !== document.body) {
          document.activeElement.blur();
        }
        await saveSnapshotRef.current?.();
        // Signal whether the iframe actually changed the cart so the panel can decide
        // whether to use the iframe's saved cart or the canvas's cart.
        window.parent?.postMessage({ type: "tt-save-done", cartModified: editDaysModifiedRef.current }, "*");
      }
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [embedded]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── Edit-mode mutation helpers ── */
  const _upd = (updater) => {
    editDaysModifiedRef.current = true;
    // Compute next state synchronously from the ref (always current, unlike React state
    // which may be stale inside a batch). Updating the ref here — before setEditDays —
    // guarantees saveSnapshot reads the latest value even when called in the same event.
    const next = updater(editDaysRef.current);
    editDaysRef.current = next;
    setEditDays(next);
  };

  const removeDay = (di) =>
    _upd(prev => prev.filter((_, i) => i !== di));

  const removeItem = (di, ii) =>
    _upd(prev => prev.map((day, i) =>
      i !== di ? day : { ...day, items: day.items.filter((_, j) => j !== ii) }
    ));

  const removeItemsByIdxs = (di, idxs) =>
    _upd(prev => prev.map((day, i) =>
      i !== di ? day : { ...day, items: day.items.filter((_, j) => !idxs.includes(j)) }
    ));

  const patchDay = (di, field, val) =>
    _upd(prev => prev.map((day, i) =>
      i !== di ? day : { ...day, [field]: val }
    ));

  const patchItem = (di, ii, field, val) =>
    _upd(prev => prev.map((day, i) =>
      i !== di ? day : {
        ...day,
        items: day.items.map((it, j) => {
          if (j !== ii) return it;
          const updated = { ...it, [field]: val };
          // Mirror editable fields to _rawCartItem so saveSnapshot writes them to cart
          if (updated._rawCartItem) {
            const cartMirror = {};
            if (field === "title")       cartMirror.displayName = val;
            else if (field === "time")   cartMirror.timeLabel   = val;
            else if (field === "notes")  cartMirror.notes       = val;
            else if (field === "description") {
              cartMirror.description    = val;
              cartMirror.description_en = val;
              cartMirror.description_es = val;
            }
            else if (field === "confirmed")   cartMirror.confirmed   = val;
            else if (field === "price")       cartMirror.priceOverride_cop = val;
            else if (field === "priceUsd")    cartMirror.priceUsd = val;
            else if (field === "cancellation") cartMirror.cancellation = val;
            else if (field === "schedule")     cartMirror.schedule = val;
            else if (field === "deposit")      cartMirror.deposit = val;
            else if (field === "dressCode")    { cartMirror.dressCode = val; cartMirror.dressCode_en = val; }
            else if (field === "highlights")   { cartMirror.highlights = val; cartMirror.highlights_en = val; }
            else if (field === "location")     cartMirror.location = val;
            else if (field === "priceTiers")   cartMirror.priceTiers = val;
            else if (field === "passengers")   cartMirror.passengers = val;
            else if (field === "duration")     cartMirror.duration = val;
            else if (field === "_noImgBlock")  cartMirror.noImgBlock = val;
            if (Object.keys(cartMirror).length) {
              updated._rawCartItem = { ...updated._rawCartItem, ...cartMirror };
            }
          }
          return updated;
        }),
      }
    ));

  const moveItem = (di, ii, dir) =>
    _upd(prev => prev.map((day, i) => {
      if (i !== di) return day;
      const items = [...day.items];
      const j = ii + dir;
      if (j < 0 || j >= items.length) return day;
      [items[ii], items[j]] = [items[j], items[ii]];
      return { ...day, items };
    }));

  const duplicateItem = (di, ii) =>
    _upd(prev => prev.map((day, i) => {
      if (i !== di) return day;
      const items = [...day.items];
      const copy = { ...items[ii] };
      items.splice(ii + 1, 0, copy);
      return { ...day, items };
    }));

  const patchFlightTime = async (flightKey, flightType, timeVal) => {
    if (!kickoffId) return;
    const arrKey = flightType === "arrival" ? "arrivals" : "departures";
    let list = [];
    try { list = JSON.parse(kickoff[arrKey] || "[]"); } catch {}
    const normFn = s => (s || "").toUpperCase().replace(/\s/g, "");
    const updated = list.map(f => {
      const k = `${normFn(f.flightNumber)}_${f.date || ""}`;
      return k === flightKey ? { ...f, time: timeVal } : f;
    });
    const patch = { [arrKey]: JSON.stringify(updated) };
    setKickoff(prev => ({ ...prev, [arrKey]: JSON.stringify(updated) }));
    try { await updateKickoffInSheet(kickoffId, patch); } catch {}
  };

  const saveSnapshot = async () => {
    if (saving) return; // prevent double-click
    // Save scroll position — disabling a button moves browser focus to body → scrolls to top.
    const savedScroll = window.scrollY;
    // Use ref to get the latest editDays synchronously — avoids losing an inline
    // edit that triggered setEditDays just before the save button click (React
    // batches setState so the state variable may still hold the previous value).
    const currentDays = editDaysRef.current || editDays;
    if (!kickoffId || !currentDays) return;
    setSaving(true);
    // Restore scroll after React re-render (double rAF ensures paint cycle is done).
    requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, savedScroll)));
    const now = new Date().toISOString();

    // Rebuild cart and dayMeta from editDays so the ItineraryCanvas stays in sync.
    // Items with _rawCartItem carry the original cart entry; _isNewService items are
    // newly added from the catalog; unrecognized items fall back to title matching.
    let origCart = [];
    try { origCart = Array.isArray(kickoff?.cart) ? kickoff.cart : JSON.parse(kickoff?.cart || "[]"); } catch {}
    const newCart = [];
    currentDays.forEach((day, _di) => {
      (day.items || []).forEach((it, si) => {
        if (it._rawCartItem) {
          newCart.push({ ...it._rawCartItem, dayLabel: day.label, sortOrder: si });
        } else if (it._isNewService) {
          newCart.push({
            id: it._serviceId || null,
            dayLabel: day.label,
            sortOrder: si,
            timeLabel: it.time || "",
            displayName: it.title || "",
            notes: it.notes || "",
            confirmed: it.confirmed !== false,
            priceUsd: it.priceUsd || 0,
            price: it.price || "",
            priceUnit: it.priceUnit || "",
            category: it.category || "",
            image: it.image || "",
          });
        } else {
          // Snapshot item without a cart ref — try to match by title+dayLabel
          const match = origCart.find(c => c.dayLabel === day.label &&
            (c.displayName || c.name || c.name_es || c.name_en) === it.title);
          if (match) newCart.push({ ...match, dayLabel: day.label, sortOrder: si });
        }
      });
    });
    const newDayMeta = currentDays.map(d => ({ label: d.label, title: d.title || "", date: d.date || "" }));

    const updates = {
      cart: JSON.stringify(newCart),
      dayMeta: JSON.stringify(newDayMeta),
      pdfNotes: pdfNotes.trim(),
      cityGuideHidden: cityGuideHidden,
      cityGuideIntro: cityGuideIntro.trim(),
      itineraryUpdatedAt: now,
    };
    // Always update local state and localStorage so edits persist in session.
    // Write even when there is no existing entry — EditDrawer reads from localStorage
    // to pick up description edits; a missing entry would fall back to the stale canvas cart.
    setKickoff(prev => ({ ...prev, ...updates }));
    try {
      const cached = localStorage.getItem(`tt_kp_${kickoffId}`);
      const existingData = cached ? (JSON.parse(cached).data || {}) : {};
      localStorage.setItem(`tt_kp_${kickoffId}`, JSON.stringify({ ts: Date.now(), data: { ...existingData, ...updates } }));
    } catch {}
    try {
      await updateKickoffInSheet(kickoffId, updates);
      const ts = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      setSavedAt(ts);
    } catch (err) {
      setSavedAt("⚠️ Error al guardar en servidor");
    } finally {
      setSaving(false);
    }
  };
  // Keep saveSnapshotRef in sync so the embedded tt-save handler always calls the latest version.
  saveSnapshotRef.current = saveSnapshot;

  // Open catalog picker for a specific day
  const openPickerForDay = (di) => setPickerForDay(di);

  // Called when user selects a service from the picker modal
  const addServiceFromCatalog = (di, svc) => {
    const desc = lang === "es"
      ? (svc.description?.es || svc.descriptionEs || svc.description?.en || "")
      : (svc.description?.en || svc.descriptionEn || svc.description?.es || "");
    _upd(prev => prev.map((day, i) =>
      i !== di ? day : {
        ...day,
        items: [...day.items, {
          time:         svc.schedule || "",
          duration:     svc.duration || "",
          title:        svc.name || "",
          description:  desc,
          highlights:   Array.isArray(svc.highlights) ? svc.highlights : [],
          includes:     svc.includes || "",
          location:     svc.location || "",
          address:      svc.address || "",
          city:         svc.city || "",
          price:        (Number(kickoff?.clientType) === 2 ? (svc.price_tier_2 || svc.price_cop || svc.priceCop) : (svc.price_tier_1 || svc.price_cop || svc.priceCop)) || "",
          priceUsd:     num(svc.price_tier_1 || svc.priceTier1 || 0),
          priceUnit:    svc.priceUnit || "",
          deposit:      svc.deposit || "",
          cancellation: svc.cancellation || "",
          menuUrl:      svc.menuUrl || "",
          mapsUrl:      svc.mapsUrl || "",
          image:        svc.image || "",
          qbCode:       svc.quickbooksCode || "",
          category:     svc.category || "",
          familyFriendly: !!(svc.family_friendly),
          confirmed:    null,
          sort:         day.items.length,
          _isNewService: true,
          _serviceId:   svc.id || svc._id || null,
        }]
      }
    ));
  };

  const addBlankDay = () =>
    _upd(prev => {
      const base = prev || days;
      return [...base, {
        label: lang === "es" ? `Día ${base.length + 1}` : `Day ${base.length + 1}`,
        title: "",
        items: [],
      }];
    });


  useEffect(() => {
    if (!kickoffId) { setError("No kickoffId in URL"); setLoading(false); return; }
    const GAS_URL = import.meta.env.VITE_GAS_URL;

    // Fast path: ConciergePanel pre-caches the kickoff in localStorage before opening the iframe.
    // This makes the preview load instantly without a GAS round-trip.
    try {
      const raw = localStorage.getItem(`tt_kp_${kickoffId}`);
      if (raw) {
        const { ts, data } = JSON.parse(raw);
        if (data && Date.now() - ts < 12 * 60 * 60 * 1000) {
          fetchServicesFromSheet()
            .then(cats => { setKickoff(data); setCatalog(cats); })
            .catch(e => setError(e.message))
            .finally(() => setLoading(false));
          return;
        }
      }
    } catch {}

    // Slow path: direct client link — fetch from GAS with timeout
    const withTimeout = (promise, ms) => Promise.race([
      promise,
      new Promise((_, rej) => setTimeout(() => rej(new Error("Timeout — el servidor tardó demasiado. Recarga para intentar de nuevo.")), ms)),
    ]);

    withTimeout(
      Promise.all([fetchKickoffById(kickoffId), fetchServicesFromSheet()]),
      35000
    )
      .then(async ([k, cats]) => {
        if (!k) throw new Error("Kickoff no encontrado. Verifica el link.");
        // Auto-fill address + photo from Properties portfolio if missing
        if ((!k.accommodationAddr || !k.accommodationPhoto) && k.accommodationName) {
          try {
            const name = encodeURIComponent(k.accommodationName.trim());
            const r = await fetch(`${GAS_URL}?action=getProperty&name=${name}`);
            const d = await r.json();
            const dt = d?.data || {};
            const addr = dt.Address || dt.address || "";
            const mapsUrl = dt["Maps URL"] || dt.mapsUrl || dt["Google Maps"] || "";
            const photo = dt.photoUrl || dt.PhotoUrl || dt.photo || dt.Photo || dt.coverPhoto || dt.CoverPhoto || dt["Photo URL"] || dt.photo_url || dt.image || dt.Image || dt.imageUrl || dt["Cover Photo"] || dt["Image URL"] || "";
            if (addr && !k.accommodationAddr) k = { ...k, accommodationAddr: addr };
            if (mapsUrl && !k.accommodationMapsUrl) k = { ...k, accommodationMapsUrl: mapsUrl };
            if (photo && !k.accommodationPhoto) k = { ...k, accommodationPhoto: photo };
          } catch {}
        }
        setKickoff(k);
        setCatalog(cats);
      })
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));
  }, [kickoffId]);

  useEffect(() => {
    if (!kickoffId) return;
    fetchCheckinResponses(kickoffId).then(setCheckinResponses).catch(() => {});
  }, [kickoffId]);

  useEffect(() => {
    if (embedded || !kickoff?.guestName) return;
    document.title = `${kickoff.guestName} — Concierge Itinerary | Two Travel`;
    return () => { document.title = "Two Travel — Concierge Itinerary"; };
  }, [embedded, kickoff?.guestName]);

  const days = useMemo(() => {
    if (!kickoff) return [];
    const cartRaw = kickoff.cart;
    const matched = matchCart(cartRaw, catalog, kickoff);
    const result = buildDays(matched, lang, parseJsonField(kickoff.dayMeta), kickoff.city, kickoff.clientType || 1);
    // Derive _subItems for chef/foodonboard grouped items that pre-date the subItems field
    if (catalog.length > 0) {
      const isFobName = n => {
        const l = n.toLowerCase();
        return (l.includes("food") && l.includes("board")) || (l.includes("chef") && l.includes("board")) ||
          (l.includes("self") && l.includes("catering")) || (l.includes("boat") && l.includes("lunch")) ||
          l.includes("catering") || (l.includes("comida") && l.includes("bord"));
      };
      result.forEach(day => {
        (day.items || []).forEach(it => {
          if (!it._subItems && (it.description || "").includes("•")) {
            const itName = (it.name || it.name_en || "").toLowerCase();
            const isFobItem = itName.includes("food") || itName.includes("comida");
            const catSvcs = isFobItem
              ? catalog.filter(s => isFobName(s.name_en || s.name || ""))
              : catalog.filter(s => s.category === it.category);
            const bullets = it.description.split("\n")
              .filter(l => l.trimStart().startsWith("•"))
              .map(l => l.replace(/^[\s•]+/, "").replace(/\*\*/g, "").split("—")[0].trim())
              .filter(Boolean);
            if (bullets.length > 0) {
              it._subItems = bullets.map(label => {
                const svc = catSvcs.find(s => {
                  const nm = (s.name_en || s.name || "").replace(/\*\*/g, "");
                  return nm && (label === nm || label.startsWith(nm) || nm.startsWith(label.slice(0, Math.min(label.length, 15))));
                });
                return { name: label, nameEs: svc?.name || label, menuUrl: svc?.menuUrl || "", image: svc?.image || "" };
              });
            }
          }
        });
      });
    }
    return result;
  }, [kickoff, catalog, lang]);

  // Detect families/kids in group (show Family Friendly badge only then)
  const hasFamilies = useMemo(() => {
    if (!kickoff) return false;
    try {
      const q = JSON.parse(kickoff.quizAnswers || "null");
      if (q?.kids === "yes") return true;
      if ((q?.vibes || []).includes("family")) return true;
    } catch {}
    // Also check groupType or any explicit field
    const gt = String(kickoff.groupType || "").toLowerCase();
    return gt.includes("famil") || gt.includes("kids") || gt.includes("child");
  }, [kickoff]);

  // First available service image → cover hero
  const heroImage = useMemo(() => {
    for (const day of days) {
      for (const it of day.items) {
        if (it.image) return it.image;
      }
    }
    return "";
  }, [days]);

  /* ── Loading ── */
  if (loading) return (
    <div style={{
      minHeight: "100vh", display: "flex", alignItems: "center",
      justifyContent: "center", fontFamily: "sans-serif",
      color: "#999", flexDirection: "column", gap: 12,
    }}>
      <div style={{
        width: 24, height: 24, border: "2px solid #eee",
        borderTopColor: "#333", borderRadius: "50%",
        animation: "spin .7s linear infinite",
      }}/>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
      <p style={{ fontSize: 12 }}>Building itinerary…</p>
    </div>
  );

  /* ── Error ── */
  if (error) return (
    <div style={{
      minHeight: "100vh", display: "flex", alignItems: "center",
      justifyContent: "center", fontFamily: "sans-serif",
      flexDirection: "column", gap: 12, padding: 24, textAlign: "center",
    }}>
      <p style={{ color: "#c00", fontSize: 13, maxWidth: 320 }}>{error}</p>
      <button onClick={() => window.location.reload()}
        style={{ fontSize: 12, padding: "6px 16px", borderRadius: 8,
          border: "1px solid #ccc", background: "#fff", cursor: "pointer" }}>
        Reintentar
      </button>
    </div>
  );

  if (!kickoff) return null;

  // Use editDays when in edit mode (allows add/remove), fallback to computed days
  const activeDays = (editMode && editDays) ? editDays : days;

  const hasPreTrip = true; // always shown — falls back to DEFAULT_PRETRIP_PDF when empty
  const hasSummary = activeDays.length > 0;
  const total = 1 + (hasSummary ? 1 : 0) + 1 + activeDays.length + (pdfNotes.trim() ? 1 : 0) + 1 + 1 + 1; // +billing +cityguide +keepintouch
  let pageNum = 1;

  const ctrl = {
    padding: "7px 14px", borderRadius: 6, fontSize: 12, cursor: "pointer",
    fontFamily: "system-ui,sans-serif",
  };

  return (
    <div className="root" style={{ padding: "28px 16px 60px", minHeight: "100vh" }}>
      <style>{CSS}</style>

      {/* ── Edit mode banner ── */}
      {editMode && !embedded && (
        <div className="edit-mode-bar no-print">
          <span>
            <b>✏️ Edit mode</b>
            {" "}— click any text field to edit. Changes print as-is.
          </span>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            {savedAt && (
              <span style={{ fontSize: 11, color: savedAt.startsWith("⚠️") ? "#fca5a5" : "rgba(255,255,255,.7)", fontWeight: savedAt.startsWith("⚠️") ? 700 : 400 }}>
                {savedAt.startsWith("⚠️") ? savedAt : `✓ Guardado ${savedAt}`}
              </span>
            )}
            <button
              onClick={saveSnapshot}
              style={{ ...ctrl, background: saving ? "rgba(255,255,255,.2)" : "#22c55e", color: "#fff", border: "none", fontWeight: 700, opacity: saving ? .7 : 1, pointerEvents: saving ? "none" : "auto" }}>
              {saving ? "Guardando…" : "💾 Guardar"}
            </button>
            <button onClick={async () => { await saveSnapshot(); setEditMode(false); }}
              style={{ ...ctrl, background: "rgba(255,255,255,.15)", color: "#fff", border: "1px solid rgba(255,255,255,.35)", opacity: saving ? .7 : 1, pointerEvents: saving ? "none" : "auto" }}>
              ✓ Guardar y Cerrar
            </button>
            <button onClick={() => window.print()}
              style={{ ...ctrl, background: "#fff", color: "#1d4ed8", border: "none", fontWeight: 700 }}>
              ↓ PDF
            </button>
          </div>
        </div>
      )}

      {/* ── Floating toolbar ── */}
      <div className="no-print" style={{
        position: "fixed", top: editMode ? 48 : 14, right: 14, zIndex: 100,
        display: "flex", gap: 8, alignItems: "center",
        transition: "top .2s",
      }}>
        {!embedded && (
          <a href={`?mode=itinerary&kickoffId=${kickoffId}&lang=${lang === "en" ? "es" : "en"}`}
            style={{ ...ctrl, border: "1px solid #ddd", color: "#555", background: "#fff",
              textDecoration: "none", boxShadow: "0 1px 4px rgba(0,0,0,.08)" }}>
            {lang === "en" ? "🇨🇴 ES" : "🇺🇸 EN"}
          </a>
        )}
        {canEdit && !embedded && (
          <button onClick={() => setEditMode(v => !v)}
            style={{ ...ctrl,
              background: editMode ? "#1d4ed8" : "#fff",
              color: editMode ? "#fff" : "#333",
              border: editMode ? "none" : "1px solid #ddd",
              fontWeight: 600, boxShadow: "0 1px 4px rgba(0,0,0,.08)",
            }}>
            {editMode ? "✏️ Editando" : "✏️ Editar"}
          </button>
        )}
        {canEdit && editMode && (
          <button onClick={addBlankDay}
            style={{ ...ctrl, background: "#ecfdf5", color: "#065f46",
              border: "1px solid #a7f3d0", fontWeight: 600 }}>
            + Día
          </button>
        )}
        <button onClick={() => window.print()}
          style={{ ...ctrl, background: "#111", color: "#fff", border: "none",
            fontWeight: 600, boxShadow: "0 1px 4px rgba(0,0,0,.15)" }}>
          ↓ PDF
        </button>
      </div>

      {/* ── Pages ── */}
      <CoverPage
        kickoff={kickoff}
        total={total}
        lang={lang}
        editMode={editMode}
        checkinResponses={checkinResponses}
      />

      {/* WelcomePage removed — content is repetitive with cover page */}

      {hasSummary && (
        <SummaryPage
          kickoff={kickoff}
          days={activeDays}
          page={++pageNum}
          total={total}
          lang={lang}
          editMode={editMode}
        />
      )}

      

      <FlightTracker kickoff={kickoff} lang={lang} editMode={editMode} onPatchFlight={(key, val) => patchFlightTime(key, "arrival", val)} />

      {(() => {
        let arrivals = [];
        let departures = [];
        try { arrivals = JSON.parse(kickoff.arrivals || "[]").filter(f => f.flightNumber); } catch {}
        try { departures = JSON.parse(kickoff.departures || "[]").filter(f => f.flightNumber); } catch {}
        const baseDate = kickoff.arrivalDate || kickoff.arrivalDate2 || "";
        const isoForDay = (di) => {
          if (!baseDate) return "";
          const d = new Date(baseDate + "T12:00:00");
          d.setDate(d.getDate() + di);
          return d.toISOString().slice(0, 10);
        };
        const groupByFlight = (list) => {
          const grouped = {};
          list.forEach(f => {
            const k = `${normFlightNum(f.flightNumber)}_${f.date || ""}`;
            if (!grouped[k]) grouped[k] = { ...f, flightNumber: normFlightNum(f.flightNumber), names: [] };
            if (f.name) f.name.split(/\s*\+\s*/).forEach(n => { const t = n.trim(); if (t && !grouped[k].names.includes(t)) grouped[k].names.push(t); });
          });
          return Object.values(grouped).map(g => ({ ...g, name: g.names.join(" + ") }));
        };
        return activeDays.map((day, di) => {
          const dateStr = day.date || isoForDay(di);
          const dayFlights = dateStr ? [
            ...groupByFlight(arrivals.filter(f => f.date === dateStr)).map(f => ({ flight:f, type:"arrival" })),
            ...groupByFlight(departures.filter(f => f.date === dateStr)).map(f => ({ flight:f, type:"departure" })),
          ] : [];
          return (
            <DayPage
              key={`${day.label}-${di}`}
              kickoff={kickoff}
              day={day}
              page={++pageNum}
              total={total}
              lang={lang}
              editMode={editMode}
              onRemoveDay={editMode ? () => removeDay(di) : undefined}
              onRemoveItem={editMode ? (ii) => removeItem(di, ii) : undefined}
              onRemoveItems={editMode ? (idxs) => removeItemsByIdxs(di, idxs) : undefined}
              onDuplicateItem={editMode ? (ii) => duplicateItem(di, ii) : undefined}
              onMoveItem={editMode ? (ii, dir) => moveItem(di, ii, dir) : undefined}
              onAddItem={editMode ? () => openPickerForDay(di) : undefined}
              billingBlock={null}
              hasFamilies={hasFamilies}
              patchDay={editMode ? (field, val) => patchDay(di, field, val) : undefined}
              patchItemFn={editMode ? (ii, field, val) => patchItem(di, ii, field, val) : undefined}
              dayFlights={dayFlights}
              patchDayFlight={editMode ? (flightKey, type, newTime) => patchFlightTime(flightKey, type, newTime) : undefined}
            />
          );
        });
      })()}

      <DepartureTracker kickoff={kickoff} lang={lang} editMode={editMode} onPatchFlight={(key, val) => patchFlightTime(key, "departure", val)} />

      {/* ── PDF notes block (printable) ── */}
      {pdfNotes.trim() && (
        <div className="page">
          <PH kickoff={kickoff}/>
          <div className="section-eyebrow">{lang === "en" ? "Additional Info" : "Información Adicional"}</div>
          <div style={{ marginTop: 16, lineHeight: 1.7, fontSize: 13, color: "#222" }}>
            {pdfNotes.trim().split("\n").map((raw, i) => {
              const line = raw.trim();
              if (!line) return <div key={i} style={{ height: 8 }} />;
              const isTitle  = line === line.toUpperCase() && line.length > 2 && !/^[-*•]/.test(line);
              const isBullet = /^[-*•]/.test(line);
              if (isTitle) return (
                <div key={i} style={{ fontWeight: 700, fontSize: 14, letterSpacing: ".03em", textTransform: "uppercase", color: "#111", marginTop: 16, marginBottom: 4 }}>
                  {line}
                </div>
              );
              if (isBullet) return (
                <div key={i} style={{ display: "flex", gap: 8, paddingLeft: 8, marginBottom: 2 }}>
                  <span style={{ color: "#888", flexShrink: 0 }}>—</span>
                  <span>{line.replace(/^[-*•]\s*/, "")}</span>
                </div>
              );
              return <p key={i} style={{ margin: "0 0 6px" }}>{line}</p>;
            })}
          </div>
          <PF n={++pageNum} total={total}/>
        </div>
      )}

      {/* ── City Guide page ── */}
      <CityGuidePage
        kickoff={kickoff}
        cityGuideHidden={editMode ? cityGuideHidden : (kickoff.cityGuideHidden || "")}
        cityGuideIntro={editMode ? cityGuideIntro : (kickoff.cityGuideIntro || "")}
        onIntroChange={setCityGuideIntro}
        page={++pageNum}
        total={total}
        lang={lang}
        editMode={editMode}
        onToggleHidden={(itemId) => {
          setCityGuideHidden(prev => {
            const list = prev.split(",").map(s => s.trim()).filter(Boolean);
            const updated = list.includes(itemId)
              ? list.filter(id => id !== itemId)
              : [...list, itemId];
            return updated.join(",");
          });
        }}
      />

      {/* ── Let's Keep in Touch page ── */}
      <KeepInTouchPage kickoff={kickoff} page={++pageNum} total={total} />

      {/* ── Billing page (internal QB use — hidden from clients) ── */}
      {editMode && <BillingPage kickoff={kickoff} />}

      {/* Catalog picker modal */}
      {editMode && pickerForDay !== null && (
        <CatalogPicker
          catalog={catalog}
          lang={lang}
          onSelect={(svc) => addServiceFromCatalog(pickerForDay, svc)}
          onClose={() => setPickerForDay(null)}
        />
      )}

      {/* ── PDF free-text block (legacy — replaced by per-day blocks) ── */}
      {false && editMode && (
        <div className="no-print" style={{
          maxWidth: 680, margin: "32px auto 0", padding: "20px 24px",
          background: "#fff", border: "1px solid #e5e7eb", borderRadius: 10,
          boxShadow: "0 1px 4px rgba(0,0,0,.06)",
        }}>
          <p style={{ fontSize: 11, fontWeight: 700, color: "#6366f1", textTransform: "uppercase", letterSpacing: ".05em", marginBottom: 4 }}>
            Bloque libre en PDF
          </p>
          <p style={{ fontSize: 10.5, color: "#9ca3af", marginBottom: 10 }}>
            Se imprime al final del PDF. <b>TITULO</b> en mayúsculas, <b>- item</b> para listas, párrafos normales fluyen solos.
          </p>
          <textarea
            value={pdfNotes}
            onChange={e => setPdfNotes(e.target.value)}
            rows={7}
            style={{
              width: "100%", border: "1px solid #e5e7eb", borderRadius: 6,
              padding: "10px 12px", fontSize: 13, resize: "vertical",
              fontFamily: "inherit", boxSizing: "border-box", lineHeight: 1.6,
            }}
            placeholder={"ACTIVIDADES ADICIONALES\n- Reserva restaurante Marea\n- Transfer aeropuerto confirmado\n\nNota: Llevar pasaporte para check-in."}
          />
          <p style={{ fontSize: 10, color: "#d1d5db", marginTop: 6 }}>
            Guardar con el botón ↑ de la barra de edición para que se refleje en el PDF del cliente.
          </p>
        </div>
      )}

      <div className="no-print" style={{
        textAlign: "center", padding: "20px 16px",
        fontSize: 11, color: "#ccc",
      }}>
        Two Travel · two.travel
      </div>
    </div>
  );
}
