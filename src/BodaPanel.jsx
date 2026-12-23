import React, { useState, useEffect, useCallback, useRef, lazy, Suspense } from "react";
import { supabase } from "./supabaseClient.js";
import logoImg from "./assets/logo-two-lovers.webp";
const DirectorioBodas = lazy(() => import("./DirectorioBodas.jsx"));

// ─── BRAND ───────────────────────────────────────────────────────────────────
const R = {
  dark:   "#1A1814",
  mid:    "#3D3A35",
  accent: "#9A7D52",
  light:  "#FAF8F5",
  cream:  "#F7F4EF",
  gold:   "#C4A272",
  muted:  "#7A7570",
  text:   "#1A1814",
  text2:  "#3D3A35",
  border: "rgba(26,24,20,0.10)",
  white:  "#FFFFFF",
};
const HDR = { background: R.dark, padding:"20px 26px", display:"flex", alignItems:"center", justifyContent:"space-between", flexShrink:0, borderBottom:`1px solid rgba(255,255,255,0.07)` };
const GOLD_BAR = { height:2, background:`linear-gradient(90deg,transparent,${R.accent} 30%,${R.gold} 50%,${R.accent} 70%,transparent)`, flexShrink:0 };
const CARD = { background:R.white, border:`1px solid rgba(26,24,20,0.09)`, borderRadius:0 };

// ─── HELPERS ─────────────────────────────────────────────────────────────────
function parseDate(d) { if(!d) return null; const dt=new Date(typeof d==="string"&&d.length===10?d+"T12:00:00":d); return isNaN(dt)?null:dt; }
function toDateInput(d) { const dt=parseDate(d); return dt?dt.toISOString().slice(0,10):""; }
function fmtDate(d) { const dt=parseDate(d); if(!dt) return d?String(d):""; return dt.toLocaleDateString("es-CO",{day:"numeric",month:"short",year:"numeric"}); }
function daysUntil(d) { const dt=parseDate(d); if(!dt) return null; const t=new Date(); t.setHours(0,0,0,0); return Math.ceil((dt-t)/86400000); }
function uid() { return "t_"+Date.now().toString(36)+Math.random().toString(36).slice(2,5); }
function fmt$(n) { const v=parseFloat(String(n).replace(/,/g,".")); return isNaN(v)?"":v.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:2}); }

const FASES        = ["Onboarding","Planning","Pre-Wedding","Wedding Day","Post-Wedding"];
const ESTADOS_BODA = ["Activa","En pausa","Terminada","Cancelada"];
const ESTADOS_TASK = ["Pendiente","En curso","Terminado","Cancelado"];
const FASE_COLORS  = { "Onboarding":{"bg":"#eff6ff","color":"#1e40af"}, "Planning":{"bg":"#f5f3ff","color":"#6d28d9"}, "Pre-Wedding":{"bg":"#fffbeb","color":"#b45309"}, "Wedding Day":{"bg":"#f7f4ef","color":"#9A7D52"}, "Post-Wedding":{"bg":"#f0fdf4","color":"#166534"} };

const GAS_URL = import.meta.env.VITE_GAS_URL;

// ─── DATA LAYER (Supabase) ────────────────────────────────────────────────────
const BODAS_CACHE_KEY = "tt_bodas_cache";
const BODAS_CACHE_TTL = 5 * 60 * 1000; // 5 min

// parseJ handles both already-parsed arrays/objects (from Supabase JSONB) and
// JSON strings (from legacy GAS data during migration).
function parseJ(v, fallback) {
  if (Array.isArray(v) || (v !== null && typeof v === "object")) return v ?? fallback;
  try { return v ? JSON.parse(v) : fallback; } catch { return fallback; }
}

function rowToBoda(row) {
  return {
    id:          row.id          || "",
    clienteName: row.clienteName || "",
    weddingDate: row.weddingDate || "",
    venue:       row.venue       || "",
    responsable: row.responsable || "",
    contact:     row.contact     || "",
    coupleEmail:  row.coupleEmail  || "",
    coupleEmail2: row.coupleEmail2 || "",
    ceremonyType: row.ceremonyType || "",
    phase:        row.phase        || "Onboarding",
    status:      row.status      || "Activa",
    guestCount:  row.guestCount  || "",
    budget:      row.budget      || "",
    notes:       row.notes       || "",
    coverPhoto:  row.coverPhoto  || "",
    tasks:       parseJ(row.tasks,       []),
    suppliers:   parseJ(row.suppliers,   []),
    songs:       parseJ(row.songs,       []),
    photos:      parseJ(row.photos,      []),
    calls:       parseJ(row.calls,       []),
    guests:      parseJ(row.guests,      []),
    palette:     parseJ(row.palette,     []),
    schedule:    parseJ(row.schedule,    []),
    budgetItems: parseJ(row.budgetItems, []),
    payments:    parseJ(row.payments,    []),
    contracts:   parseJ(row.contracts,   []),
    seating:     parseJ(row.seating,     []),
    studio:      parseJ(row.studio,      []),
    documents:   parseJ(row.documents,   []),
    floorUrl:    row.floorUrl    || "",
    plan:        parseJ(row.plan,        null),
    plans:       parseJ(row.plans,       []),
    ...(Array.isArray(row.weddingEvents) && row.weddingEvents.length ? { weddingEvents: row.weddingEvents } : {}),
    ...(row.dayModes && typeof row.dayModes === "object" ? { dayModes: row.dayModes } : {}),
  };
}

function getBodasCache() {
  try { const { ts, data } = JSON.parse(sessionStorage.getItem(BODAS_CACHE_KEY)||"null")||{}; if (!data) return null; return { data, stale: Date.now()-ts > BODAS_CACHE_TTL }; } catch { return null; }
}
function setBodasCache(data) {
  try { sessionStorage.setItem(BODAS_CACHE_KEY, JSON.stringify({ ts: Date.now(), data })); } catch {}
}
function clearBodasCache() {
  try { sessionStorage.removeItem(BODAS_CACHE_KEY); } catch {}
}

// Sync boda tasks to the shared `tasks` table so TareasPanel can see them
async function syncBodaTasks(boda, taskList) {
  try {
    if (taskList.length > 0) {
      await supabase.from("tasks").upsert(
        taskList.map(t => ({
          id: t.id,
          data: {
            kickoffName: boda.clienteName,
            kickoffId: boda.id,
            source: "bodas",
            taskName: t.taskName || "",
            assignedTo: t.assignedTo || "",
            fase: t.phase || t.fase || "General",
            dueDate: t.dueDate || "",
            status: t.status || "Pendiente",
            notes: t.notes || "",
          }
        }))
      );
    }
    // Delete tasks removed from the boda
    const { data: existing } = await supabase.from("tasks").select("id")
      .filter("data->>kickoffId", "eq", boda.id);
    if (existing?.length) {
      const keep = new Set(taskList.map(t => t.id));
      const toDelete = existing.map(r => r.id).filter(id => !keep.has(id));
      if (toDelete.length) await supabase.from("tasks").delete().in("id", toDelete);
    }
  } catch(e) { console.warn("syncBodaTasks:", e.message); }
}

// GAS kept only for email and user listing
async function gasPost(body) {
  const r = await fetch(GAS_URL, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body) });
  const text = await r.text();
  if (text.trimStart().startsWith("<")) throw new Error("Error de conexión con el servidor.");
  return JSON.parse(text);
}

async function fetchFreshBodas() {
  const { data, error } = await supabase
    .from("bodas")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  const bodas = (data || []).map(row => ({ ...rowToBoda(row.data || row), id: row.id }));
  setBodasCache(bodas);
  return bodas;
}
/* Última versión de cada boda que este navegador cargó o guardó. apiSaveNotes solo escribe
   las listas que cambiaron respecto a esa base: así una pestaña abierta hace rato no pisa lo
   que otra persona (o una importación) guardó después en otra lista de la misma boda. */
const _bodaBase = new Map();
const NOTE_KEYS = ["tasks","suppliers","songs","photos","calls","guests","palette","budgetItems","payments","contracts","seating","studio","documents"];
function noteSnapshot(b) {
  const o = {};
  NOTE_KEYS.forEach(k => { o[k] = JSON.stringify(b[k] || []); });
  o.weddingEvents = JSON.stringify(Array.isArray(b.weddingEvents) ? b.weddingEvents : []);
  o.dayModes = JSON.stringify(b.dayModes && typeof b.dayModes === "object" ? b.dayModes : {});
  return o;
}
function touchBodaBase(id, patch) {
  const base = _bodaBase.get(id); if (!base) return;
  const next = { ...base };
  Object.keys(patch || {}).forEach(k => { if (k in next) next[k] = JSON.stringify(patch[k] || (k === "dayModes" ? {} : [])); });
  _bodaBase.set(id, next);
}
function rememberBodas(list) { (list || []).forEach(b => { if (b && b.id) _bodaBase.set(b.id, noteSnapshot(b)); }); return list; }
async function apiBodas(forceRefresh = false) {
  if (forceRefresh) { clearBodasCache(); return rememberBodas(await fetchFreshBodas()); }
  const cached = getBodasCache();
  if (cached && !cached.stale) return rememberBodas(cached.data);
  return rememberBodas(await fetchFreshBodas());
}
async function apiSaveBoda(f) {
  clearBodasCache();
  const id = "boda_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const payload = {
    id, clienteName: f.clienteName, weddingDate: f.weddingDate, venue: f.venue,
    responsable: f.responsable, contact: f.contact, coupleEmail: f.coupleEmail || "",
    coupleEmail2: f.coupleEmail2 || "", ceremonyType: f.ceremonyType || "",
    phase: f.phase, status: f.status, guestCount: f.guestCount, budget: f.budget,
    notes: f.notes, coverPhoto: f.coverPhoto || "",
    tasks: [], suppliers: [], songs: [], photos: [], calls: [], guests: [], palette: [],
    schedule: [], budgetItems: [], payments: [], contracts: [], seating: [], studio: [],
  };
  const { error } = await supabase.from("bodas").insert({ id, data: payload });
  if (error) throw new Error(error.message);
  return id;
}
async function apiUpdateBoda(id, f) {
  clearBodasCache();
  const { data: existing, error: readErr } = await supabase.from("bodas").select("data").eq("id", id).single();
  /* sin la versión guardada no se escribe: se perdería todo lo demás de la boda */
  if (readErr || !existing?.data) throw new Error(readErr?.message || "No se pudo leer la boda antes de guardar");
  const merged = { ...existing.data, ...f };
  const { error } = await supabase.from("bodas").update({ data: merged }).eq("id", id);
  if (error) throw new Error(error.message);
  touchBodaBase(id, f);
}
async function apiSaveNotes(id, boda) {
  clearBodasCache();
  const all = {
    tasks: boda.tasks || [], suppliers: boda.suppliers || [], songs: boda.songs || [],
    photos: boda.photos || [], calls: boda.calls || [], guests: boda.guests || [],
    palette: boda.palette || [], budgetItems: boda.budgetItems || [],
    payments: boda.payments || [], contracts: boda.contracts || [],
    seating: boda.seating || [], studio: boda.studio || [],
    documents: boda.documents || [],
    // días del evento y visibilidad por día: antes no se guardaban y se perdían al recargar
    ...(Array.isArray(boda.weddingEvents) && boda.weddingEvents.length ? { weddingEvents: boda.weddingEvents } : {}),
    ...(boda.dayModes && typeof boda.dayModes === "object" ? { dayModes: boda.dayModes } : {}),
  };
  /* solo se escriben las listas que cambiaron desde la última vez que este navegador vio la boda */
  const base = _bodaBase.get(id);
  const updates = {};
  Object.keys(all).forEach(k => { if (!base || base[k] !== JSON.stringify(all[k])) updates[k] = all[k]; });
  if (!Object.keys(updates).length) return;
  const { data: existing, error: readErr } = await supabase.from("bodas").select("data").eq("id", id).single();
  if (base && (readErr || !existing?.data)) throw new Error(readErr?.message || "No se pudo leer la boda antes de guardar");
  const merged = { ...(existing?.data || {}), ...updates };
  const { error } = await supabase.from("bodas").update({ data: merged }).eq("id", id);
  if (error) throw new Error(error.message);
  const next = { ...(base || noteSnapshot(all)) };
  Object.keys(updates).forEach(k => { next[k] = JSON.stringify(updates[k]); });
  _bodaBase.set(id, next);
}
async function apiUpdateSchedule(id, sc) {
  clearBodasCache();
  const { data: existing } = await supabase.from("bodas").select("data").eq("id", id).single();
  const merged = { ...(existing?.data || {}), schedule: sc };
  const { error } = await supabase.from("bodas").update({ data: merged }).eq("id", id);
  if (error) throw new Error(error.message);
}
async function apiDeleteBoda(id) {
  clearBodasCache();
  const { error } = await supabase.from("bodas").delete().eq("id", id);
  if (error) throw new Error(error.message);
}


// ─── STYLES ───────────────────────────────────────────────────────────────────
const INP    = { width:"100%",border:`1px solid ${R.border}`,borderRadius:2,padding:"8px 12px",  fontSize:13,fontFamily:"'Jost',sans-serif",outline:"none",color:R.text,background:R.white,boxSizing:"border-box" };
const INP_SM = {...INP,padding:"6px 10px",fontSize:12};

// ─── BODA FORM ───────────────────────────────────────────────────────────────
function BodaForm({ boda, onSave, onCancel, saving, users=[], onFileUpload, uploadingCover, coverInputRef }) {
  const [f,setF]=useState({clienteName:boda?.clienteName||"",weddingDate:toDateInput(boda?.weddingDate),venue:boda?.venue||"",responsable:boda?.responsable||"",phase:boda?.phase||"Onboarding",status:boda?.status||"Activa",guestCount:boda?.guestCount||"",budget:boda?.budget||"",notes:boda?.notes||"",contact:boda?.contact||"",coupleEmail:boda?.coupleEmail||"",coupleEmail2:boda?.coupleEmail2||"",ceremonyType:boda?.ceremonyType||"",coverPhoto:boda?.coverPhoto||""});
  const set=(k,v)=>setF(p=>({...p,[k]:v}));
  const localFileRef=React.useRef(null);
  const fileRef=coverInputRef||localFileRef;
  return (
    <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12}}>
      <div style={{gridColumn:"span 2"}}><label style={{fontSize:11,color:R.muted,display:"block",marginBottom:4}}>Nombre del cliente *</label><input style={INP} value={f.clienteName} onChange={e=>set("clienteName",e.target.value)} placeholder="Ej: Ana & Carlos" /></div>
      <div><label style={{fontSize:11,color:R.muted,display:"block",marginBottom:4}}>Fecha de boda</label><input type="date" style={INP} value={f.weddingDate} onChange={e=>set("weddingDate",e.target.value)} /></div>
      <div><label style={{fontSize:11,color:R.muted,display:"block",marginBottom:4}}>Responsable</label>
        {users.length>0?(<select style={INP} value={f.responsable} onChange={e=>set("responsable",e.target.value)}><option value="">— seleccionar —</option>{users.map(u=><option key={u.email} value={u.name||u.email}>{u.name||u.email}</option>)}</select>):<input style={INP} value={f.responsable} onChange={e=>set("responsable",e.target.value)} placeholder="Nombre o email" />}
      </div>
      <div><label style={{fontSize:11,color:R.muted,display:"block",marginBottom:4}}>Venue</label><input style={INP} value={f.venue} onChange={e=>set("venue",e.target.value)} placeholder="Nombre del lugar" /></div>
      <div><label style={{fontSize:11,color:R.muted,display:"block",marginBottom:4}}>Contacto cliente</label><input style={INP} value={f.contact} onChange={e=>set("contact",e.target.value)} placeholder="WhatsApp o email" /></div>
      <div><label style={{fontSize:11,color:R.muted,display:"block",marginBottom:4}}>Email novia/novio 1 💌</label><input type="email" style={INP} value={f.coupleEmail} onChange={e=>set("coupleEmail",e.target.value)} placeholder="Para notificaciones de tareas" /></div>
      <div><label style={{fontSize:11,color:R.muted,display:"block",marginBottom:4}}>Email novia/novio 2 💌</label><input type="email" style={INP} value={f.coupleEmail2} onChange={e=>set("coupleEmail2",e.target.value)} placeholder="Segundo correo (opcional)" /></div>
      <div><label style={{fontSize:11,color:R.muted,display:"block",marginBottom:4}}>Tipo de ceremonia</label><select style={INP} value={f.ceremonyType} onChange={e=>set("ceremonyType",e.target.value)}><option value="">— seleccionar —</option><option>Religiosa</option><option>Civil</option><option>Simbólica</option></select></div>
      <div style={{gridColumn:"span 2"}}>
        <label style={{fontSize:11,color:R.muted,display:"block",marginBottom:4}}>Foto de portada</label>
        <div style={{display:"flex",gap:6,alignItems:"center"}}>
          <input style={{...INP,flex:1}} value={f.coverPhoto} onChange={e=>set("coverPhoto",e.target.value)} placeholder="Pega URL o sube imagen →" />
          <input ref={fileRef} type="file" accept="image/*" style={{display:"none"}}
            onChange={e=>{
              if(onFileUpload) onFileUpload(e,(url)=>set("coverPhoto",url));
              else{
                const file=e.target.files?.[0]; if(!file) return;
                const r=new FileReader(); r.onload=ev=>set("coverPhoto",ev.target.result); r.readAsDataURL(file);
              }
            }} />
          <button type="button" disabled={uploadingCover} onClick={()=>fileRef.current?.click()}
            style={{background:R.dark,color:R.gold,border:`1px solid ${R.gold}40`,borderRadius:2,padding:"8px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif",whiteSpace:"nowrap",opacity:uploadingCover?.6:1}}>
            {uploadingCover?"⏳":"📷 Subir"}
          </button>
        </div>
        {f.coverPhoto&&f.coverPhoto.startsWith("http")&&(
          <img src={f.coverPhoto} alt="preview" onError={e=>e.target.style.display="none"}
            style={{marginTop:8,height:56,width:"auto",borderRadius:6,objectFit:"cover",border:`1px solid ${R.border}`}} />
        )}
      </div>
      <div><label style={{fontSize:11,color:R.muted,display:"block",marginBottom:4}}>Fase</label><select style={INP} value={f.phase} onChange={e=>set("phase",e.target.value)}>{FASES.map(p=><option key={p}>{p}</option>)}</select></div>
      <div><label style={{fontSize:11,color:R.muted,display:"block",marginBottom:4}}>Estado</label><select style={INP} value={f.status} onChange={e=>set("status",e.target.value)}>{ESTADOS_BODA.map(s=><option key={s}>{s}</option>)}</select></div>
      <div><label style={{fontSize:11,color:R.muted,display:"block",marginBottom:4}}>N° invitados</label><input type="number" style={INP} value={f.guestCount} onChange={e=>set("guestCount",e.target.value)} placeholder="150" /></div>
      <div><label style={{fontSize:11,color:R.muted,display:"block",marginBottom:4}}>Presupuesto (USD)</label><input type="number" style={INP} value={f.budget} onChange={e=>set("budget",e.target.value)} placeholder="25000" /></div>
      <div style={{gridColumn:"span 2"}}><label style={{fontSize:11,color:R.muted,display:"block",marginBottom:4}}>Notas internas</label><textarea style={{...INP,resize:"vertical"}} rows={3} value={f.notes} onChange={e=>set("notes",e.target.value)} placeholder="Detalles, preferencias, pendientes..." /></div>
      <div style={{gridColumn:"span 2",display:"flex",gap:8,paddingTop:4}}>
        <button onClick={()=>onSave(f)} disabled={saving||!f.clienteName.trim()} style={{background:R.accent,color:"#fff",border:"none",borderRadius:2,padding:"9px 20px",fontSize:13,fontWeight:600,cursor:"pointer",opacity:(saving||!f.clienteName.trim())?.5:1,fontFamily:"'Jost',sans-serif",letterSpacing:".04em"}}>{saving?"Guardando...":boda?"Guardar cambios":"Crear boda"}</button>
        <button onClick={onCancel} style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:2,padding:"9px 20px",fontSize:13,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Cancelar</button>
      </div>
    </div>
  );
}

function TaskToggleBtn({ isDone, accent, onToggle }) {
  return (
    <button onClick={e=>{e.stopPropagation();onToggle();}}
      title={isDone?"Marcar pendiente":"Marcar terminada"}
      style={{marginTop:2,width:18,height:18,borderRadius:"50%",flexShrink:0,
        border:isDone?"2px solid #34a853":`2px solid ${accent||"#9a7d52"}`,
        background:isDone?"#34a853":"transparent",
        cursor:"pointer",color:"#fff",fontSize:10,
        display:"flex",alignItems:"center",justifyContent:"center",padding:0}}
    >{isDone?"✓":""}</button>
  );
}

// ─── TAREAS TAB ───────────────────────────────────────────────────────────────
function TasksTab({ boda, users, onPatch }) {
  const [tasks,setTasks]=useState(boda.tasks||[]);
  const [show,setShow]=useState(false);
  const [saving,setSaving]=useState(false);
  const [saveErr,setSaveErr]=useState("");
  const [blank,setBlank]=useState({taskName:"",assignedTo:"",dueDate:"",status:"Pendiente",phase:"General",notes:""});
  const [filterPerson,setFilterPerson]=useState("");
  const [filterSort,setFilterSort]=useState("due");
  const [section,setSection]=useState("equipo");
  const [editingId,setEditingId]=useState(null);
  const [editForm,setEditForm]=useState({});
  const today=new Date(); today.setHours(0,0,0,0);
  const isNoviosTask=t=>(t.assignedTo||"")==="Novios";
  // Merge tasks from TareasPanel (tasks table) that belong to this boda
  useEffect(()=>{
    (async()=>{
      try{
        const {data}=await supabase.from("tasks").select("*");
        if(!data) return;
        const flat=data.map(r=>({id:r.id,...(r.data||{})}));
        const mine=flat.filter(t=>t.taskName&&(
          t.kickoffId===boda.id||
          (t.kickoffName&&t.kickoffName.toLowerCase()===boda.clienteName.toLowerCase())
        ));
        if(!mine.length) return;
        setTasks(prev=>{
          const ids=new Set(prev.map(t=>t.id));
          const toAdd=mine.filter(t=>!ids.has(t.id));
          if(!toAdd.length) return prev;
          const merged=[...prev,...toAdd];
          // persist merged list back to boda.tasks
          onPatch({tasks:merged});
          apiSaveNotes(boda.id,{...boda,tasks:merged}).catch(()=>{});
          return merged;
        });
      }catch(e){console.warn("load remote tasks:",e.message);}
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[boda.id]);
  function cat(t) { if(!t.dueDate) return "up"; const d=new Date(t.dueDate+"T12:00:00"); d.setHours(0,0,0,0); if(d<today) return "late"; if(d.getTime()===today.getTime()) return "today"; return "up"; }
  async function persist(u){ setTasks(u); onPatch({tasks:u}); try{ await apiSaveNotes(boda.id,{...boda,tasks:u}); } catch(e){ setSaveErr("No se pudo guardar: "+e.message); setTimeout(()=>setSaveErr(""),6000); } syncBodaTasks(boda,u).catch(()=>{}); }
  async function sendTaskEmail(taskName, dueDate, isReminder) {
    const emails = [boda.coupleEmail, boda.coupleEmail2].filter(e => e && e.includes("@"));
    if (!emails.length) return;
    try {
      for (const email of emails) {
        await gasPost({ action:"sendBodaTaskEmail", payload:{ to:email, taskName, bodaName:boda.clienteName, dueDate:dueDate||"", isReminder:!!isReminder } });
      }
    } catch(e) { console.warn("Email error:", e.message); }
  }
  async function add(){ if(!blank.taskName.trim()) return; setSaving(true); const assignedTo=section==="novios"?"Novios":blank.assignedTo; const newTask={...blank,assignedTo,id:uid(),createdAt:new Date().toISOString()}; await persist([...tasks,newTask]); if(assignedTo==="Novios") await sendTaskEmail(blank.taskName, blank.dueDate, false); setBlank({taskName:"",assignedTo:"",dueDate:"",status:"Pendiente",phase:"General",notes:""}); setShow(false); setSaving(false); }
  async function toggle(id){ const u=tasks.map(t=>t.id===id?{...t,status:t.status==="Terminado"?"Pendiente":"Terminado"}:t); try{await persist(u);}catch{setTasks(tasks);} }
  async function remove(id){ try{await persist(tasks.filter(t=>t.id!==id));}catch{setTasks(tasks);} }
  function startEdit(t){ setEditingId(t.id); setEditForm({taskName:t.taskName||"",assignedTo:t.assignedTo||"",dueDate:t.dueDate||"",notes:t.notes||""}); }
  async function saveEdit(id){ await persist(tasks.map(t=>t.id===id?{...t,...editForm}:t)); setEditingId(null); }
  const allActive=tasks.filter(t=>!["Terminado","Cancelado"].includes(t.status));
  const noviosCount=allActive.filter(isNoviosTask).length;
  const equipoCount=allActive.filter(t=>!isNoviosTask(t)).length;
  const sectionActive=section==="novios"?allActive.filter(isNoviosTask):allActive.filter(t=>!isNoviosTask(t));
  const persons=[...new Set(sectionActive.map(t=>t.assignedTo).filter(Boolean))];
  const active=(filterPerson?sectionActive.filter(t=>(t.assignedTo||"")===filterPerson):sectionActive)
    .sort((a,b)=>{if(filterSort!=="due")return 0;const da=a.dueDate||"9999";const db=b.dueDate||"9999";return da>db?1:da<db?-1:0;});
  const done  =tasks.filter(t=>["Terminado","Cancelado"].includes(t.status)&&(section==="novios"?isNoviosTask(t):!isNoviosTask(t)));
  const rowBg=(t)=>({late:"#fff5f5",today:"#fffbeb",up:R.white}[cat(t)]);
  const rowBd=(t)=>({late:"#fca5a5",today:"#fcd34d",up:R.border}[cat(t)]);
  return (
    <div>
      {/* Section tabs */}
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12,gap:8}}>
        <div style={{display:"flex",gap:6}}>
          {[["equipo","👥 Equipo",equipoCount],["novios","💍 Novios",noviosCount]].map(([v,l,c])=>(
            <button key={v} onClick={()=>{setSection(v);setFilterPerson("");setShow(false);}}
              style={{padding:"5px 14px",borderRadius:2,border:`1px solid ${section===v?R.accent:R.border}`,background:section===v?R.accent:"transparent",color:section===v?"#fff":R.muted,fontSize:11,cursor:"pointer",fontFamily:"'Jost',sans-serif",fontWeight:600,letterSpacing:".03em"}}>
              {l} {c>0&&<span style={{background:section===v?"rgba(255,255,255,.25)":"#f3f4f6",borderRadius:99,padding:"0 6px",fontSize:10,marginLeft:4}}>{c}</span>}
            </button>
          ))}
        </div>
        <button onClick={()=>setShow(v=>!v)} style={{background:show?R.accent:"#1a0812",color:"#fff",border:"none",borderRadius:8,padding:"7px 16px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif",fontWeight:600,letterSpacing:".04em"}}>+ Tarea {section==="novios"?"novios":"equipo"}</button>
      </div>
      {sectionActive.length>1&&section==="equipo"&&(
        <div style={{display:"flex",gap:6,marginBottom:10,flexWrap:"wrap"}}>
          <select value={filterPerson} onChange={e=>setFilterPerson(e.target.value)} style={{...INP_SM,flex:1,minWidth:120}}>
            <option value="">👤 Todos</option>
            {persons.map(p=><option key={p} value={p}>{p}</option>)}
          </select>
          <select value={filterSort} onChange={e=>setFilterSort(e.target.value)} style={{...INP_SM,width:"auto",flex:"0 0 auto"}}>
            <option value="due">📅 Por fecha</option>
            <option value="none">Sin orden</option>
          </select>
        </div>
      )}
      {show&&(
        <div style={{background:R.light,border:`1px solid ${R.border}`,borderRadius:12,padding:14,marginBottom:12}}>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:8}}>
            <div style={{gridColumn:"span 2"}}><input style={INP_SM} value={blank.taskName} onChange={e=>setBlank(p=>({...p,taskName:e.target.value}))} placeholder="Descripción de la tarea *" /></div>
            <select style={INP_SM} value={blank.assignedTo} onChange={e=>setBlank(p=>({...p,assignedTo:e.target.value}))}>
              <option value="">— responsable —</option>
              {section==="novios"
                ? <>
                    <option value="Novios">💍 Novios</option>
                    {(boda.clienteName||"").split(/[&\/,]/).map(n=>n.trim()).filter(Boolean).map(n=><option key={n} value={n}>{n}</option>)}
                  </>
                : <>
                    {users.length>0
                      ? users.map(u=><option key={u.email} value={u.name||u.email}>{u.name||u.email}</option>)
                      : <option value="Two Lovers">Two Lovers</option>
                    }
                    {(boda.suppliers||[]).filter(s=>s.name).map(s=><option key={s.id||s.name} value={s.name}>{s.name}{s.category?` (${s.category})`:""}</option>)}
                  </>
              }
            </select>
            <input type="date" style={INP_SM} value={blank.dueDate} onChange={e=>setBlank(p=>({...p,dueDate:e.target.value}))} />
            <select style={INP_SM} value={blank.phase} onChange={e=>setBlank(p=>({...p,phase:e.target.value}))}>{["General",...FASES].map(ph=><option key={ph}>{ph}</option>)}</select>
            <select style={INP_SM} value={blank.status} onChange={e=>setBlank(p=>({...p,status:e.target.value}))}>{ESTADOS_TASK.map(s=><option key={s}>{s}</option>)}</select>
            <div style={{gridColumn:"span 2"}}><input style={INP_SM} value={blank.notes} onChange={e=>setBlank(p=>({...p,notes:e.target.value}))} placeholder="Notas (opcional)" /></div>
          </div>
          <div style={{display:"flex",gap:8}}>
            <button onClick={add} disabled={saving||!blank.taskName.trim()} style={{background:R.accent,color:"#fff",border:"none",borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",opacity:(saving||!blank.taskName.trim())?.5:1,fontFamily:"'Jost',sans-serif"}}>{saving?"...":"Agregar"}</button>
            <button onClick={()=>setShow(false)} style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Cancelar</button>
          </div>
        </div>
      )}
      {saveErr&&<p style={{fontSize:11,color:"#b91c1c",background:"#fef2f2",border:"1px solid #fca5a5",borderRadius:8,padding:"6px 12px",marginBottom:8}}>{saveErr}</p>}
      {active.length===0&&!show&&<p style={{fontSize:12,color:R.muted,fontStyle:"italic",padding:"8px 0"}}>Sin tareas activas.</p>}
      {active.map(t=>(
        <div key={t.id} style={{border:`1px solid ${editingId===t.id?R.accent:rowBd(t)}`,borderRadius:12,padding:"10px 14px",background:editingId===t.id?R.light:rowBg(t),marginBottom:6}}>
          {editingId===t.id ? (
            <div>
              <input style={{...INP_SM,width:"100%",marginBottom:6}} value={editForm.taskName} onChange={e=>setEditForm(p=>({...p,taskName:e.target.value}))} placeholder="Descripción *" />
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:6,marginBottom:6}}>
                <select style={INP_SM} value={editForm.assignedTo} onChange={e=>setEditForm(p=>({...p,assignedTo:e.target.value}))}>
                  <option value="">— responsable —</option>
                  {users.length>0 ? users.map(u=><option key={u.email} value={u.name||u.email}>{u.name||u.email}</option>) : null}
                </select>
                <input type="date" style={INP_SM} value={editForm.dueDate} onChange={e=>setEditForm(p=>({...p,dueDate:e.target.value}))} />
              </div>
              <input style={{...INP_SM,width:"100%",marginBottom:8}} value={editForm.notes} onChange={e=>setEditForm(p=>({...p,notes:e.target.value}))} placeholder="Notas (opcional)" />
              <div style={{display:"flex",gap:6}}>
                <button onClick={()=>saveEdit(t.id)} style={{background:R.accent,color:"#fff",border:"none",borderRadius:8,padding:"5px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Guardar</button>
                <button onClick={()=>setEditingId(null)} style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:8,padding:"5px 12px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Cancelar</button>
              </div>
            </div>
          ) : (
            <div style={{display:"flex",alignItems:"flex-start",gap:10}}>
              <button onClick={()=>toggle(t.id)} style={{width:16,height:16,borderRadius:4,border:`1.5px solid ${R.border}`,background:R.white,cursor:"pointer",flexShrink:0,marginTop:2}} />
              <div style={{flex:1,minWidth:0}}>
                <p style={{fontSize:13,fontWeight:500,color:R.text,margin:0}}>{t.taskName}</p>
                <div style={{display:"flex",flexWrap:"wrap",gap:"4px 10px",marginTop:3,fontSize:11,color:R.muted}}>
                  {t.assignedTo&&<span>👤 {t.assignedTo}</span>}
                  {t.dueDate&&<span>📅 {fmtDate(t.dueDate)}</span>}
                  {t.phase&&t.phase!=="General"&&<span style={{color:R.accent}}>{t.phase}</span>}
                  {t.notes&&<span style={{fontStyle:"italic"}}>{t.notes}</span>}
                  {cat(t)==="late" &&<span style={{fontWeight:700,color:"#fff",background:"#dc2626",borderRadius:10,padding:"1px 7px"}}>⚠ {Math.ceil((new Date()-new Date(t.dueDate+"T12:00:00"))/(86400000))}d atraso</span>}
                  {cat(t)==="today"&&<span style={{fontWeight:600,color:"#d97706"}}>🔥 Hoy</span>}
                </div>
              </div>
              <div style={{display:"flex",flexDirection:"column",gap:4,alignItems:"flex-end"}}>
                {t.assignedTo==="Novios"&&boda.coupleEmail&&(
                  <button onClick={()=>sendTaskEmail(t.taskName,t.dueDate,true)} title="Enviar recordatorio por email" style={{background:"transparent",color:R.gold,border:`1px solid ${R.gold}`,borderRadius:6,padding:"2px 8px",fontSize:10,cursor:"pointer",whiteSpace:"nowrap",fontFamily:"'Jost',sans-serif"}}>📧 Recordar</button>
                )}
                <button onClick={()=>startEdit(t)} style={{color:R.muted,background:"none",border:"none",cursor:"pointer",fontSize:12,padding:"0 2px"}} title="Editar">✏️</button>
                <button onClick={()=>remove(t.id)} style={{color:R.border,background:"none",border:"none",cursor:"pointer",fontSize:14,padding:"0 2px"}}>✕</button>
              </div>
            </div>
          )}
        </div>
      ))}
      {done.length>0&&(
        <details style={{marginTop:8}}><summary style={{fontSize:11,color:R.muted,cursor:"pointer",userSelect:"none"}}>Ver {done.length} terminadas/canceladas</summary>
          <div style={{marginTop:8}}>
            {done.map(t=>(
              <div key={t.id} style={{display:"flex",alignItems:"center",gap:10,border:`1px solid ${R.border}`,borderRadius:10,padding:"8px 12px",marginBottom:4,background:R.cream}}>
                <button onClick={()=>toggle(t.id)} style={{width:16,height:16,borderRadius:4,border:"1.5px solid #86efac",background:"#dcfce7",cursor:"pointer",flexShrink:0}} />
                <span style={{fontSize:12,color:R.muted,textDecoration:"line-through",flex:1}}>{t.taskName}</span>
                <button onClick={()=>remove(t.id)} style={{color:R.border,background:"none",border:"none",cursor:"pointer",fontSize:12}}>✕</button>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

// ─── PROVEEDORES TAB ──────────────────────────────────────────────────────────
const SUP_CATS     = ["Fotografía y video","Maquillaje y peinado","DJ","Música en vivo","Decoración","Producción","Tarimas","Pirotecnia","Mulatas y tamboreros","Carros antiguos","Fotocabina","Hora loca","Experiencias","Tortas y postres","Catering","Flores","Transporte","Venue","Papelería","Otro"];
const SUP_CITIES   = ["","Medellín","Cartagena","Bogotá","Ciudad de México","Tulum","Cali"];
const SUP_STATUSES = ["Cotizando","Contratado","Pagado","Cancelado"];
const SUP_STYLE    = { "Cotizando":{bg:"#fffbeb",color:"#b45309",dot:"#f59e0b"}, "Contratado":{bg:"#eff6ff",color:"#1d4ed8",dot:"#3b82f6"}, "Pagado":{bg:"#f0fdf4",color:"#16a34a",dot:"#22c55e"}, "Cancelado":{bg:"#f5f5f4",color:"#78716c",dot:"#a8a29e"} };

function ProveedoresTab({ boda, onPatch }) {
  const [suppliers,setSuppliers]=useState(boda.suppliers||[]);
  const [show,setShow]=useState(false);
  const [saving,setSaving]=useState(false);
  const [editId,setEditId]=useState(null);
  const EMPTY={category:"Fotografía y video",city:"",company:"",contact:"",phone:"",email:"",status:"Cotizando",quote:"",currency:"USD",commission:"",venueType:"",notes:"",instagram:""};
  const [blank,setBlank]=useState(EMPTY);
  const [dirProvs,setDirProvs]=useState(null);
  const [provSearch,setProvSearch]=useState("");
  const [provOpen,setProvOpen]=useState(false);

  useEffect(()=>{
    if(dirProvs!==null) return;
    supabase.from("directorio_bodas").select("*").eq("id","proveedores").single()
      .then(({data})=>{ setDirProvs(data?.data||[]); }).catch(()=>setDirProvs([]));
  },[dirProvs]);

  const provMatches = (dirProvs||[]).filter(p=>
    !provSearch.trim()||[p.company,p.contact,p.category].some(f=>f?.toLowerCase().includes(provSearch.toLowerCase()))
  ).slice(0,14);

  function pickProv(p){
    setBlank(b=>({...b,company:p.company||b.company,contact:p.contact||b.contact,phone:p.phone||b.phone,email:p.email||b.email,instagram:p.instagram||b.instagram,category:p.category||b.category,city:p.city||b.city}));
    setProvSearch(""); setProvOpen(false);
  }

  async function persist(u){ setSuppliers(u); onPatch({suppliers:u}); await apiSaveNotes(boda.id,{...boda,suppliers:u}); }
  async function save(){ if(!(blank.company||"").trim()) return; setSaving(true); try{ if(editId){await persist(suppliers.map(s=>s.id===editId?{...blank,id:editId}:s)); setEditId(null);}else{await persist([...suppliers,{...blank,id:uid()}]);} setBlank(EMPTY); setShow(false);}catch(e){alert("Error: "+e.message);} setSaving(false); }
  function startEdit(s){ setBlank({...EMPTY,...s}); setEditId(s.id); setShow(true); }
  async function del(id){ try{await persist(suppliers.filter(s=>s.id!==id));}catch{setSuppliers(suppliers);} }
  async function nextStatus(id){ const order=["Cotizando","Contratado","Pagado"]; try{await persist(suppliers.map(s=>{ if(s.id!==id) return s; const i=order.indexOf(s.status); return{...s,status:i>=0&&i<order.length-1?order[i+1]:s.status}; }));}catch{setSuppliers(suppliers);} }

  const totalFor=(st)=>suppliers.filter(s=>s.status===st&&s.quote).reduce((a,s)=>a+(parseFloat(String(s.quote).replace(/,/g,"."))||0),0);
  const committed=totalFor("Contratado")+totalFor("Pagado");

  return (
    <div>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12}}>
        <div style={{display:"flex",gap:12,alignItems:"center"}}>
          <span style={{fontSize:11,fontWeight:600,color:R.muted,textTransform:"uppercase",letterSpacing:".06em"}}>{suppliers.length} proveedor{suppliers.length!==1?"es":""}</span>
          {committed>0&&<span style={{fontSize:11,color:"#16a34a",fontWeight:600}}>💰 ${fmt$(committed)} USD</span>}
        </div>
        <button onClick={()=>{setBlank(EMPTY);setEditId(null);setShow(v=>!v);}} style={{background:"transparent",color:R.accent,border:`1px solid ${R.border}`,borderRadius:8,padding:"5px 12px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>+ Agregar</button>
      </div>

      {show&&(
        <div style={{background:R.light,border:`1px solid ${R.border}`,borderRadius:12,padding:14,marginBottom:16}}>
          {/* Directory search */}
          <div style={{position:"relative",marginBottom:8}}>
            <input style={{...INP_SM,width:"100%",boxSizing:"border-box",paddingLeft:28}} value={provSearch}
              onChange={e=>{setProvSearch(e.target.value);setProvOpen(true);}}
              onFocus={()=>{if((dirProvs||[]).length>0)setProvOpen(true);}}
              onBlur={()=>setTimeout(()=>setProvOpen(false),180)}
              placeholder="🔍 Buscar en directorio..." />
            {provOpen&&provMatches.length>0&&(
              <div style={{position:"absolute",top:"100%",left:0,right:0,background:R.white,border:`1px solid ${R.border}`,borderRadius:8,zIndex:99,boxShadow:"0 6px 20px rgba(0,0,0,.13)",maxHeight:240,overflowY:"auto"}}>
                {!provSearch.trim()&&<p style={{fontSize:10,fontWeight:700,color:R.accent,textTransform:"uppercase",letterSpacing:".07em",margin:0,padding:"6px 12px 4px",borderBottom:`1px solid ${R.light}`}}>Directorio · {(dirProvs||[]).length} proveedores</p>}
                {provMatches.map((p,i)=>(
                  <button key={i} onMouseDown={()=>pickProv(p)}
                    style={{display:"flex",alignItems:"center",gap:8,width:"100%",textAlign:"left",padding:"7px 12px",background:"transparent",border:"none",cursor:"pointer",fontFamily:"'Jost',sans-serif",borderBottom:i<provMatches.length-1?`1px solid ${R.light}`:"none"}}>
                    <div style={{flex:1,minWidth:0}}>
                      <span style={{fontSize:12,fontWeight:500,color:R.text}}>{p.company}</span>
                      {p.contact&&<span style={{fontSize:11,color:R.muted,marginLeft:6}}>{p.contact}</span>}
                    </div>
                    <div style={{flexShrink:0,textAlign:"right"}}>
                      {p.category&&<span style={{fontSize:10,color:R.accent,display:"block"}}>{p.category}</span>}
                      {p.city&&<span style={{fontSize:10,color:R.muted}}>{p.city}</span>}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:8}}>
            <select style={INP_SM} value={blank.city}     onChange={e=>setBlank(p=>({...p,city:e.target.value}))}    ><option value="">🌎 Ciudad</option>{SUP_CITIES.filter(Boolean).map(c=><option key={c}>{c}</option>)}</select>
            <select style={INP_SM} value={blank.category} onChange={e=>setBlank(p=>({...p,category:e.target.value}))}>{SUP_CATS.map(c=><option key={c}>{c}</option>)}</select>
            <select style={INP_SM} value={blank.status}   onChange={e=>setBlank(p=>({...p,status:e.target.value}))}>{SUP_STATUSES.map(s=><option key={s}>{s}</option>)}</select>
            <div style={{gridColumn:"span 2"}}><input style={INP_SM} value={blank.company}   onChange={e=>setBlank(p=>({...p,company:e.target.value}))}   placeholder="Nombre empresa / proveedor *" /></div>
            <input style={INP_SM} value={blank.contact}   onChange={e=>setBlank(p=>({...p,contact:e.target.value}))}   placeholder="Contacto" />
            <input style={INP_SM} value={blank.phone}     onChange={e=>setBlank(p=>({...p,phone:e.target.value}))}     placeholder="Teléfono / WhatsApp" />
            <input style={INP_SM} value={blank.email}     onChange={e=>setBlank(p=>({...p,email:e.target.value}))}     placeholder="Email" />
            <input style={INP_SM} value={blank.instagram} onChange={e=>setBlank(p=>({...p,instagram:e.target.value}))} placeholder="@instagram" />
            <div style={{display:"flex",gap:6}}>
              <input style={{...INP_SM,flex:1}} type="number" value={blank.quote}    onChange={e=>setBlank(p=>({...p,quote:e.target.value}))}    placeholder="Cotización" />
              <select style={{...INP_SM,width:70,flex:"0 0 auto"}} value={blank.currency} onChange={e=>setBlank(p=>({...p,currency:e.target.value}))}><option>USD</option><option>COP</option><option>MXN</option></select>
            </div>
            <div style={{gridColumn:"span 2"}}><textarea style={{...INP_SM,resize:"vertical"}} rows={2} value={blank.notes} onChange={e=>setBlank(p=>({...p,notes:e.target.value}))} placeholder="Notas, link brochure, observaciones..." /></div>
            <input style={INP_SM} type="number" value={blank.commission} onChange={e=>setBlank(p=>({...p,commission:e.target.value}))} placeholder="Comisión (%)" />
            <select style={INP_SM} value={blank.venueType} onChange={e=>setBlank(p=>({...p,venueType:e.target.value}))}><option value="">Tipo de evento</option><option value="Pre-boda">Pre-boda</option><option value="Boda">Boda</option></select>
          </div>
          <div style={{display:"flex",gap:8}}>
            <button onClick={save} disabled={saving||!(blank.company||"").trim()} style={{background:R.accent,color:"#fff",border:"none",borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",opacity:(saving||!(blank.company||"").trim())?.5:1,fontFamily:"'Jost',sans-serif"}}>{saving?"...":(editId?"Guardar":"Agregar")}</button>
            <button onClick={()=>{setShow(false);setEditId(null);}} style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Cancelar</button>
          </div>
        </div>
      )}

      {suppliers.length===0&&!show&&<p style={{fontSize:12,color:R.muted,fontStyle:"italic",padding:"8px 0"}}>Sin proveedores. Agrega el primero arriba.</p>}

      {(()=>{
        const CITY_EMOJI={"Medellín":"🌿","Cartagena":"🌊","Bogotá":"🏙","Ciudad de México":"🌮","Tulum":"🌴","Cali":"💃"};
        const usedCities=[...new Set(suppliers.map(s=>s.city||""))];
        const cityOrder=[...SUP_CITIES.filter(c=>usedCities.includes(c)),...usedCities.filter(c=>!SUP_CITIES.includes(c)&&c!==""),""];
        const cityGroups=cityOrder.map(city=>({
          city,
          label: city || "Sin ciudad",
          suppliers: suppliers.filter(s=>(s.city||"")===(city)),
        })).filter(g=>g.suppliers.length>0);
        return cityGroups.map(({city,label,suppliers:citySups})=>(
          <div key={city||"__none"} style={{marginBottom:20}}>
            {cityGroups.length>1&&<div style={{display:"flex",alignItems:"center",gap:8,marginBottom:10}}><div style={{height:1,flex:1,background:R.border}}></div><span style={{fontSize:10,fontWeight:700,color:R.accent,textTransform:"uppercase",letterSpacing:".1em",padding:"0 10px"}}>{city?(CITY_EMOJI[city]||"📍")+" "+city:"📦 Sin ciudad"}</span><div style={{height:1,flex:1,background:R.border}}></div></div>}
            {SUP_CATS.filter(c=>citySups.some(s=>s.category===c)).map(cat=>(
              <div key={cat} style={{marginBottom:14}}>
                <p style={{fontSize:11,fontWeight:700,color:R.muted,textTransform:"uppercase",letterSpacing:".06em",margin:"0 0 6px"}}>{cat}</p>
                {citySups.filter(s=>s.category===cat).map(s=>{
                  const ss=SUP_STYLE[s.status]||SUP_STYLE["Cotizando"];
                  return (
                    <div key={s.id} style={{border:`1px solid ${R.border}`,borderRadius:12,padding:"12px 14px",marginBottom:6,background:R.white}}>
                      <div style={{display:"flex",alignItems:"flex-start",gap:10}}>
                        <div style={{flex:1,minWidth:0}}>
                          <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap",marginBottom:4}}>
                            <span style={{fontSize:13,fontWeight:600,color:R.text}}>{s.company}</span>
                            <span style={{fontSize:10,fontWeight:600,padding:"2px 8px",borderRadius:99,background:ss.bg,color:ss.color,display:"flex",alignItems:"center",gap:4}}>
                              <span style={{width:5,height:5,borderRadius:"50%",background:ss.dot,display:"inline-block"}} />{s.status}
                            </span>
                            {s.quote&&<span style={{fontSize:11,fontWeight:600,color:"#1d4ed8"}}>${fmt$(s.quote)} {s.currency}</span>}
                          </div>
                          <div style={{display:"flex",flexWrap:"wrap",gap:"2px 10px",fontSize:11,color:R.muted}}>
                            {s.contact  &&<span>👤 {s.contact}</span>}
                            {s.phone    &&<span>📱 <a href={`https://wa.me/${s.phone.replace(/\D/g,"")}`} target="_blank" rel="noreferrer" style={{color:R.muted}}>{s.phone}</a></span>}
                            {s.email    &&<span>✉️ <a href={`mailto:${s.email}`} style={{color:R.muted}}>{s.email}</a></span>}
                            {s.instagram&&<span>📷 <a href={`https://instagram.com/${s.instagram.replace("@","")}`} target="_blank" rel="noreferrer" style={{color:R.muted}}>{s.instagram}</a></span>}
                            {s.commission&&<span>💸 Comisión: {s.commission}%</span>}
                            {s.venueType&&<span>🎪 {s.venueType}</span>}
                          </div>
                          {s.notes&&<p style={{fontSize:11,color:R.text2,margin:"4px 0 0",whiteSpace:"pre-line"}}>{s.notes}</p>}
                        </div>
                        <div style={{display:"flex",flexDirection:"column",gap:4,alignItems:"flex-end",flexShrink:0}}>
                          {s.status!=="Pagado"&&s.status!=="Cancelado"&&(
                            <button onClick={()=>nextStatus(s.id)} style={{fontSize:10,background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:6,padding:"3px 8px",cursor:"pointer",whiteSpace:"nowrap",fontFamily:"'Jost',sans-serif"}}>→ Avanzar</button>
                          )}
                          <button onClick={()=>startEdit(s)} style={{fontSize:10,background:"transparent",color:R.accent,border:`1px solid ${R.border}`,borderRadius:6,padding:"3px 8px",cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>✏️ Editar</button>
                          <button onClick={()=>del(s.id)} style={{fontSize:10,background:"transparent",color:R.border,border:"none",borderRadius:6,padding:"3px 8px",cursor:"pointer"}}>🗑</button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
            {citySups.filter(s=>!SUP_CATS.includes(s.category)).length>0&&(
              <div style={{marginBottom:14}}>
                <p style={{fontSize:11,fontWeight:700,color:R.muted,textTransform:"uppercase",letterSpacing:".06em",margin:"0 0 6px"}}>Otro</p>
                {citySups.filter(s=>!SUP_CATS.includes(s.category)).map(s=>{
                  const ss=SUP_STYLE[s.status]||SUP_STYLE["Cotizando"];
                  return (
                    <div key={s.id} style={{border:`1px solid ${R.border}`,borderRadius:12,padding:"12px 14px",marginBottom:6,background:R.white}}>
                      <div style={{display:"flex",alignItems:"center",gap:8}}><span style={{fontSize:13,fontWeight:600,color:R.text}}>{s.company}</span><span style={{fontSize:10,fontWeight:600,padding:"2px 8px",borderRadius:99,background:ss.bg,color:ss.color}}>{s.status}</span>{s.quote&&<span style={{fontSize:11,fontWeight:600,color:"#1d4ed8"}}>${fmt$(s.quote)} {s.currency}</span>}</div>
                      <div style={{display:"flex",gap:8,marginTop:6,justifyContent:"flex-end"}}>
                        <button onClick={()=>startEdit(s)} style={{fontSize:10,background:"transparent",color:R.accent,border:`1px solid ${R.border}`,borderRadius:6,padding:"3px 8px",cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>✏️ Editar</button>
                        <button onClick={()=>del(s.id)} style={{fontSize:10,background:"transparent",color:R.border,border:"none",borderRadius:6,padding:"3px 8px",cursor:"pointer"}}>🗑</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ));
      })()}

      {suppliers.length>0&&(
        <div style={{borderTop:`1px solid ${R.border}`,paddingTop:12,marginTop:4,display:"flex",flexWrap:"wrap",gap:"8px 20px"}}>
          {SUP_STATUSES.map(st=>{ const t=totalFor(st); if(!t) return null; const ss=SUP_STYLE[st]; return <span key={st} style={{fontSize:12,color:ss.color,fontWeight:600}}>{st}: ${fmt$(t)} USD</span>; })}
        </div>
      )}
    </div>
  );
}

// ─── MÚSICA TAB ───────────────────────────────────────────────────────────────
const SONG_MOMENTS=["Entrada novios","Entrada novia","Primer baile","Vals con padres","Salida ceremonia","Coctel","Cena","Fiesta — apertura","Fiesta — cierre","Hora loca","Último baile","Otro"];

function MusicTab({ boda, onPatch }) {
  const [songs,setSongs]=useState(boda.songs||[]);
  const [meetings,setMeetings]=useState(boda.musicMeetings||[]);
  const [show,setShow]=useState(false);
  const [showMeet,setShowMeet]=useState(false);
  const [saving,setSaving]=useState(false);
  const [savingMeet,setSavingMeet]=useState(false);
  const [blank,setBlank]=useState({moment:"Primer baile",title:"",artist:"",url:"",notes:""});
  const [blankMeet,setBlankMeet]=useState({date:new Date().toISOString().slice(0,10),topic:"",notes:""});

  async function persist(u){ setSongs(u); onPatch({songs:u}); await apiSaveNotes(boda.id,{...boda,songs:u}); }
  async function persistMeet(u){ setMeetings(u); onPatch({musicMeetings:u}); await apiSaveNotes(boda.id,{...boda,musicMeetings:u}); }
  async function add(){ if(!blank.title.trim()) return; setSaving(true); try{await persist([...songs,{...blank,id:uid()}]); setBlank({moment:"Primer baile",title:"",artist:"",url:"",notes:""}); setShow(false);}catch(e){alert("Error: "+e.message);} setSaving(false); }
  async function del(id){ try{await persist(songs.filter(s=>s.id!==id));}catch{setSongs(songs);} }
  async function addMeet(){ if(!blankMeet.notes.trim()) return; setSavingMeet(true); try{await persistMeet([{...blankMeet,id:uid()},...meetings]); setBlankMeet({date:new Date().toISOString().slice(0,10),topic:"",notes:""}); setShowMeet(false);}catch(e){alert("Error: "+e.message);} setSavingMeet(false); }
  async function delMeet(id){ try{await persistMeet(meetings.filter(m=>m.id!==id));}catch{setMeetings(meetings);} }

  return (
    <div>
      {/* ── Canciones ── */}
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12}}>
        <span style={{fontSize:11,fontWeight:600,color:R.muted,textTransform:"uppercase",letterSpacing:".06em"}}>{songs.length} canción{songs.length!==1?"es":""}</span>
        <button onClick={()=>setShow(v=>!v)} style={{background:"transparent",color:R.accent,border:`1px solid ${R.border}`,borderRadius:8,padding:"5px 12px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>+ Canción</button>
      </div>
      {show&&(
        <div style={{background:R.light,border:`1px solid ${R.border}`,borderRadius:12,padding:14,marginBottom:16}}>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:8}}>
            <div style={{gridColumn:"span 2"}}><select style={INP_SM} value={blank.moment} onChange={e=>setBlank(p=>({...p,moment:e.target.value}))}>{SONG_MOMENTS.map(m=><option key={m}>{m}</option>)}</select></div>
            <input style={INP_SM} value={blank.title}  onChange={e=>setBlank(p=>({...p,title:e.target.value}))}  placeholder="Nombre de la canción *" />
            <input style={INP_SM} value={blank.artist} onChange={e=>setBlank(p=>({...p,artist:e.target.value}))} placeholder="Artista" />
            <div style={{gridColumn:"span 2"}}><input style={INP_SM} value={blank.url} onChange={e=>setBlank(p=>({...p,url:e.target.value}))} placeholder="🎧 Link Spotify / YouTube..." /></div>
            <div style={{gridColumn:"span 2"}}><input style={INP_SM} value={blank.notes} onChange={e=>setBlank(p=>({...p,notes:e.target.value}))} placeholder="Notas (versión, instrucciones DJ...)" /></div>
          </div>
          <div style={{display:"flex",gap:8}}>
            <button onClick={add} disabled={saving||!blank.title.trim()} style={{background:R.accent,color:"#fff",border:"none",borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",opacity:(saving||!blank.title.trim())?.5:1,fontFamily:"'Jost',sans-serif"}}>{saving?"...":"Agregar"}</button>
            <button onClick={()=>setShow(false)} style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Cancelar</button>
          </div>
        </div>
      )}
      {songs.length===0&&!show&&<p style={{fontSize:12,color:R.muted,fontStyle:"italic",padding:"8px 0"}}>Sin canciones. Agrega la primera arriba.</p>}
      {SONG_MOMENTS.filter(m=>songs.some(s=>s.moment===m)).map(moment=>(
        <div key={moment} style={{marginBottom:14}}>
          <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:6}}>
            <span style={{fontSize:12}}>🎵</span>
            <p style={{fontSize:11,fontWeight:700,color:R.muted,textTransform:"uppercase",letterSpacing:".06em",margin:0}}>{moment}</p>
          </div>
          {songs.filter(s=>s.moment===moment).map(s=>(
            <div key={s.id} style={{border:`1px solid ${R.border}`,borderRadius:10,padding:"10px 14px",marginBottom:4,background:R.white,display:"flex",alignItems:"flex-start",gap:10}}>
              <div style={{flex:1}}>
                <p style={{fontSize:13,fontWeight:500,color:R.text,margin:0}}>{s.title}</p>
                {s.artist&&<p style={{fontSize:11,color:R.muted,margin:"2px 0 0"}}>— {s.artist}</p>}
                {s.url&&<p style={{fontSize:11,margin:"3px 0 0"}}><a href={s.url} target="_blank" rel="noreferrer" style={{color:R.accent,textDecoration:"none"}}>🎧 Escuchar</a></p>}
                {s.notes&&<p style={{fontSize:11,color:R.text2,margin:"3px 0 0"}}>{s.notes}</p>}
              </div>
              <button onClick={()=>del(s.id)} style={{color:R.border,background:"none",border:"none",cursor:"pointer",fontSize:13}}>✕</button>
            </div>
          ))}
        </div>
      ))}

      {/* ── Reuniones con músicos ── */}
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginTop:24,marginBottom:12,paddingTop:16,borderTop:`1px solid ${R.border}`}}>
        <span style={{fontSize:11,fontWeight:600,color:R.muted,textTransform:"uppercase",letterSpacing:".06em"}}>🎹 Reuniones</span>
        <button onClick={()=>setShowMeet(v=>!v)} style={{background:"transparent",color:R.accent,border:`1px solid ${R.border}`,borderRadius:8,padding:"5px 12px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>+ Reunión</button>
      </div>
      {showMeet&&(
        <div style={{background:R.light,border:`1px solid ${R.border}`,borderRadius:12,padding:14,marginBottom:16}}>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:8}}>
            <input type="date" style={INP_SM} value={blankMeet.date} onChange={e=>setBlankMeet(p=>({...p,date:e.target.value}))} />
            <input style={INP_SM} value={blankMeet.topic} onChange={e=>setBlankMeet(p=>({...p,topic:e.target.value}))} placeholder="Tema (ej: Reunión con DJ)" />
            <div style={{gridColumn:"span 2"}}><textarea style={{...INP_SM,resize:"vertical"}} rows={3} value={blankMeet.notes} onChange={e=>setBlankMeet(p=>({...p,notes:e.target.value}))} placeholder="Notas / acuerdos de la reunión *" /></div>
          </div>
          <div style={{display:"flex",gap:8}}>
            <button onClick={addMeet} disabled={savingMeet||!blankMeet.notes.trim()} style={{background:R.accent,color:"#fff",border:"none",borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",opacity:(savingMeet||!blankMeet.notes.trim())?.5:1,fontFamily:"'Jost',sans-serif"}}>{savingMeet?"...":"Guardar"}</button>
            <button onClick={()=>setShowMeet(false)} style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Cancelar</button>
          </div>
        </div>
      )}
      {meetings.length===0&&!showMeet&&<p style={{fontSize:12,color:R.muted,fontStyle:"italic",padding:"4px 0 8px"}}>Sin reuniones aún.</p>}
      {meetings.map(m=>(
        <div key={m.id} style={{borderLeft:`3px solid ${R.accent}`,borderRadius:"0 10px 10px 0",background:R.white,padding:"12px 14px",marginBottom:8,border:`1px solid ${R.border}`,borderLeftColor:R.accent,borderLeftWidth:3}}>
          <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:6}}>
            <div style={{display:"flex",alignItems:"center",gap:8}}>
              {m.topic&&<span style={{fontSize:13,fontWeight:600,color:R.text}}>{m.topic}</span>}
              <span style={{fontSize:10,fontWeight:600,padding:"2px 8px",borderRadius:99,background:"rgba(201,169,110,.12)",color:R.accent}}>{fmtDate(m.date)}</span>
            </div>
            <button onClick={()=>delMeet(m.id)} style={{color:R.border,background:"none",border:"none",cursor:"pointer",fontSize:13}}>✕</button>
          </div>
          <p style={{fontSize:13,color:R.text2,margin:0,whiteSpace:"pre-line",lineHeight:1.6}}>{m.notes}</p>
        </div>
      ))}
    </div>
  );
}

// ─── FOTOS TAB ────────────────────────────────────────────────────────────────
const PHOTO_CATS=["General","Decoración","Flores","Mesa principal","Iluminación","Vestido","Peinado/Maquillaje","Torta","Stationery","Entrada/Arco","Otro"];

function FotosTab({ boda, onPatch }) {
  const [photos,setPhotos]=useState(boda.photos||[]);
  const [show,setShow]=useState(false);
  const [saving,setSaving]=useState(false);
  const [blank,setBlank]=useState({url:"",label:"",category:"General",notes:""});

  async function persist(u){ setPhotos(u); onPatch({photos:u}); await apiSaveNotes(boda.id,{...boda,photos:u}); }
  async function add(){ if(!blank.url.trim()) return; setSaving(true); try{await persist([...photos,{...blank,id:uid()}]); setBlank({url:"",label:"",category:"General",notes:""}); setShow(false);}catch(e){alert("Error: "+e.message);} setSaving(false); }
  async function del(id){ try{await persist(photos.filter(p=>p.id!==id));}catch{setPhotos(photos);} }

  return (
    <div>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12}}>
        <span style={{fontSize:11,fontWeight:600,color:R.muted,textTransform:"uppercase",letterSpacing:".06em"}}>{photos.length} foto{photos.length!==1?"s":""} de referencia</span>
        <button onClick={()=>setShow(v=>!v)} style={{background:"transparent",color:R.accent,border:`1px solid ${R.border}`,borderRadius:8,padding:"5px 12px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>+ Agregar</button>
      </div>
      {show&&(
        <div style={{background:R.light,border:`1px solid ${R.border}`,borderRadius:12,padding:14,marginBottom:16}}>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:8}}>
            <div style={{gridColumn:"span 2"}}><input style={INP_SM} value={blank.url} onChange={e=>setBlank(p=>({...p,url:e.target.value}))} placeholder="URL de imagen (Pinterest, Instagram, Drive...) *" /></div>
            <input style={INP_SM} value={blank.label} onChange={e=>setBlank(p=>({...p,label:e.target.value}))} placeholder="Título / descripción" />
            <select style={INP_SM} value={blank.category} onChange={e=>setBlank(p=>({...p,category:e.target.value}))}>{PHOTO_CATS.map(c=><option key={c}>{c}</option>)}</select>
            <div style={{gridColumn:"span 2"}}><input style={INP_SM} value={blank.notes} onChange={e=>setBlank(p=>({...p,notes:e.target.value}))} placeholder="Notas (qué me gusta, adaptación...)" /></div>
          </div>
          <div style={{display:"flex",gap:8}}>
            <button onClick={add} disabled={saving||!blank.url.trim()} style={{background:R.accent,color:"#fff",border:"none",borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",opacity:(saving||!blank.url.trim())?.5:1,fontFamily:"'Jost',sans-serif"}}>{saving?"...":"Agregar"}</button>
            <button onClick={()=>setShow(false)} style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Cancelar</button>
          </div>
        </div>
      )}
      {photos.length===0&&!show&&<p style={{fontSize:12,color:R.muted,fontStyle:"italic",padding:"8px 0"}}>Sin fotos. Agrega referencias de Pinterest, Instagram o Drive.</p>}
      {[...new Set([...PHOTO_CATS,...photos.map(p=>p.category||"General")])].filter(c=>photos.some(p=>(p.category||"General")===c)).map(cat=>(
        <div key={cat} style={{marginBottom:16}}>
          <p style={{fontSize:11,fontWeight:700,color:R.muted,textTransform:"uppercase",letterSpacing:".06em",margin:"0 0 8px"}}>🖼 {cat}</p>
          <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(140px,1fr))",gap:8}}>
            {photos.filter(p=>(p.category||"General")===cat).map(p=>(
              <div key={p.id} style={{border:`1px solid ${R.border}`,borderRadius:10,overflow:"hidden",background:R.white,position:"relative"}}>
                <a href={p.url} target="_blank" rel="noreferrer" style={{display:"block",textDecoration:"none"}}>
                  <div style={{width:"100%",paddingTop:"75%",position:"relative",background:"#f5f5f4",overflow:"hidden"}}>
                    <img src={p.url} alt={p.label||cat} onError={e=>{e.target.style.display="none"; if(e.target.nextSibling) e.target.nextSibling.style.display="flex";}}
                      style={{position:"absolute",inset:0,width:"100%",height:"100%",objectFit:"cover"}} />
                    <div style={{position:"absolute",inset:0,display:"none",alignItems:"center",justifyContent:"center",fontSize:28}}>🖼</div>
                  </div>
                  {p.label&&<p style={{fontSize:11,color:R.text,margin:0,padding:"6px 8px",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{p.label}</p>}
                  {p.notes&&<p style={{fontSize:10,color:R.muted,margin:0,padding:"0 8px 6px",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{p.notes}</p>}
                </a>
                <button onClick={()=>del(p.id)} style={{position:"absolute",top:4,right:4,background:"rgba(0,0,0,.5)",color:"#fff",border:"none",borderRadius:"50%",width:18,height:18,fontSize:10,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center"}}>✕</button>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── LLAMADAS TAB ─────────────────────────────────────────────────────────────
function LlamadasTab({ boda, onPatch }) {
  const [calls,setCalls]=useState(boda.calls||[]);
  const [show,setShow]=useState(false);
  const [saving,setSaving]=useState(false);
  const [blank,setBlank]=useState({date:new Date().toISOString().slice(0,10),topic:"",summary:"",followUps:""});

  async function persist(u){ setCalls(u); onPatch({calls:u}); await apiSaveNotes(boda.id,{...boda,calls:u}); }
  async function add(){ if(!blank.summary.trim()) return; setSaving(true); try{await persist([{...blank,id:uid()},...calls]); setBlank({date:new Date().toISOString().slice(0,10),topic:"",summary:"",followUps:""}); setShow(false);}catch(e){alert("Error: "+e.message);} setSaving(false); }
  async function del(id){ try{await persist(calls.filter(c=>c.id!==id));}catch{setCalls(calls);} }

  return (
    <div>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12}}>
        <span style={{fontSize:11,fontWeight:600,color:R.muted,textTransform:"uppercase",letterSpacing:".06em"}}>{calls.length} nota{calls.length!==1?"s":""}</span>
        <button onClick={()=>setShow(v=>!v)} style={{background:"transparent",color:R.accent,border:`1px solid ${R.border}`,borderRadius:8,padding:"5px 12px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>+ Nueva nota</button>
      </div>
      {show&&(
        <div style={{background:R.light,border:`1px solid ${R.border}`,borderRadius:12,padding:14,marginBottom:16}}>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:8}}>
            <input type="date" style={INP_SM} value={blank.date}  onChange={e=>setBlank(p=>({...p,date:e.target.value}))} />
            <input style={INP_SM} value={blank.topic} onChange={e=>setBlank(p=>({...p,topic:e.target.value}))} placeholder="Tema (ej: Llamada kickoff)" />
            <div style={{gridColumn:"span 2"}}><textarea style={{...INP_SM,resize:"vertical"}} rows={4} value={blank.summary}   onChange={e=>setBlank(p=>({...p,summary:e.target.value}))}   placeholder="Resumen de la llamada / reunión *" /></div>
            <div style={{gridColumn:"span 2"}}><textarea style={{...INP_SM,resize:"vertical"}} rows={2} value={blank.followUps} onChange={e=>setBlank(p=>({...p,followUps:e.target.value}))} placeholder="Pendientes / follow-ups (uno por línea)" /></div>
          </div>
          <div style={{display:"flex",gap:8}}>
            <button onClick={add} disabled={saving||!blank.summary.trim()} style={{background:R.accent,color:"#fff",border:"none",borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",opacity:(saving||!blank.summary.trim())?.5:1,fontFamily:"'Jost',sans-serif"}}>{saving?"...":"Guardar"}</button>
            <button onClick={()=>setShow(false)} style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Cancelar</button>
          </div>
        </div>
      )}
      {calls.length===0&&!show&&<p style={{fontSize:12,color:R.muted,fontStyle:"italic",padding:"8px 0"}}>Sin notas de llamadas aún.</p>}
      {calls.map(c=>(
        <div key={c.id} style={{borderLeft:`3px solid ${R.accent}`,background:R.white,borderRadius:"0 12px 12px 0",border:`1px solid ${R.border}`,borderLeftColor:R.accent,borderLeftWidth:3,padding:"14px 16px",marginBottom:10,boxShadow:"0 1px 4px rgba(0,0,0,.04)"}}>
          <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:8,marginBottom:8}}>
            <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
              <span style={{fontSize:10,fontWeight:700,padding:"3px 10px",borderRadius:99,background:"rgba(201,169,110,.12)",color:R.accent,letterSpacing:".04em"}}>{fmtDate(c.date)}</span>
              {c.topic&&<span style={{fontSize:13,fontWeight:600,color:R.text}}>{c.topic}</span>}
            </div>
            <button onClick={()=>del(c.id)} style={{color:R.border,background:"none",border:"none",cursor:"pointer",fontSize:13,flexShrink:0,marginTop:2}}>✕</button>
          </div>
          <p style={{fontSize:13,color:R.text2,margin:0,whiteSpace:"pre-line",lineHeight:1.65}}>{c.summary}</p>
          {c.followUps&&(
            <div style={{marginTop:10,paddingTop:10,borderTop:`1px dashed ${R.border}`}}>
              <p style={{fontSize:10,fontWeight:700,color:R.accent,margin:"0 0 6px",textTransform:"uppercase",letterSpacing:".06em"}}>Pendientes</p>
              {c.followUps.split("\n").filter(Boolean).map((f,i)=>(
                <div key={i} style={{display:"flex",alignItems:"flex-start",gap:8,marginBottom:4}}>
                  <span style={{width:6,height:6,borderRadius:"50%",background:R.accent,marginTop:5,flexShrink:0}} />
                  <p style={{fontSize:12,color:R.text,margin:0,lineHeight:1.5}}>{f}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// ─── TIMELINE ────────────────────────────────────────────────────────────────
const M_CATS=["General","Novios","Proveedores","Coordinación","Música","Fotos/Video","Protocolo","⚠️ Alerta"];
const TW_TEAM=["Caro","Alexandra","Michel","Ray","Daniela","Valentina","Sofía","Mariana","Camila","Juliana"];
const TIMELINE_PRESETS=[
  {d:"Llegada del equipo",      cat:"Coordinación"},
  {d:"Preparación de la novia", cat:"Novios"},
  {d:"Sesión de fotos",         cat:"Fotos/Video"},
  {d:"Llegada de invitados",    cat:"General"},
  {d:"Inicio de la ceremonia",  cat:"Protocolo"},
  {d:"Salida de novios",        cat:"Novios"},
  {d:"Cocktail",                cat:"General"},
  {d:"Ingreso al salón",        cat:"General"},
  {d:"Primer baile",            cat:"Novios"},
  {d:"Brindis",                 cat:"Protocolo"},
  {d:"Cena / Banquete",         cat:"General"},
  {d:"Corte del pastel",        cat:"Novios"},
  {d:"Pista de baile",          cat:"Música"},
  {d:"Hora loca",               cat:"Música"},
  {d:"Cierre del evento",       cat:"Coordinación"},
];
const M_COLORS={"General":{bg:"#f5f5f4",color:"#57534e"},"Novios":{bg:"#fff0f3",color:"#be123c"},"Proveedores":{bg:"#fffbeb",color:"#b45309"},"Coordinación":{bg:"#eff6ff",color:"#1d4ed8"},"Música":{bg:"#f5f3ff",color:"#7c3aed"},"Fotos/Video":{bg:"#f0fdfa",color:"#0f766e"},"Protocolo":{bg:"#fff7ed",color:"#c2410c"},"⚠️ Alerta":{bg:"#fef2f2",color:"#dc2626"}};

const TL_HIGHLIGHTS=[
  {label:"Sin resaltar",value:""},
  {label:"Rosa",value:"#fce7f3"},
  {label:"Dorado",value:"#fef3c7"},
  {label:"Azul",value:"#dbeafe"},
  {label:"Verde",value:"#dcfce7"},
  {label:"Lila",value:"#ede9fe"},
];

function TimelineEventForm({val,setVal,saving,onSubmit,onCancel,submitLabel,availableSuppliers,weddingEvents=[]}){
  const evSuppliers=val.suppliers||[];
  function toggleSup(name){setVal(p=>{const cur=p.suppliers||[];return{...p,suppliers:cur.includes(name)?cur.filter(s=>s!==name):[...cur,name]};});}
  return(
    <div style={{background:R.light,border:`1px solid ${R.border}`,borderRadius:12,padding:14,marginBottom:16}}>
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:8}}>
        <input type="time" style={INP_SM} value={val.time} onChange={e=>setVal(p=>({...p,time:e.target.value}))} />
        <select style={INP_SM} value={val.category} onChange={e=>setVal(p=>({...p,category:e.target.value}))}>{M_CATS.map(c=><option key={c}>{c}</option>)}</select>
        <div style={{gridColumn:"span 2"}}><input style={INP_SM} value={val.description} onChange={e=>setVal(p=>({...p,description:e.target.value}))} placeholder="Descripción del evento *" /></div>
        <select style={INP_SM} value={val.assignedTo} onChange={e=>setVal(p=>({...p,assignedTo:e.target.value}))}>
          <option value="">— responsable —</option>
          <optgroup label="Equipo Two Travel">
            {TW_TEAM.map(m=><option key={m} value={m}>{m}</option>)}
          </optgroup>
          {availableSuppliers&&availableSuppliers.filter(s=>s.name).length>0&&(
            <optgroup label="Proveedores">
              {availableSuppliers.filter(s=>s.name).map(s=><option key={s.id||s.name} value={s.name}>{s.name}{s.category?` (${s.category})`:""}</option>)}
            </optgroup>
          )}
        </select>
        <input style={INP_SM} value={val.notes} onChange={e=>setVal(p=>({...p,notes:e.target.value}))} placeholder="Notas" />
        <div style={{gridColumn:"span 2"}}><input style={INP_SM} value={val.url||""} onChange={e=>setVal(p=>({...p,url:e.target.value}))} placeholder="URL (opcional) — ej. Google Maps, Drive, Spotify…" /></div>
        <div style={{gridColumn:"span 2",display:"flex",gap:8}}>
          {weddingEvents.length>0?(
            <select style={{...INP_SM,flex:1}}
              value={weddingEvents.findIndex((_,i)=>(i+1)===(val.dayIndex||1))>-1?val.dayIndex||1:""}
              onChange={e=>{
                const idx=Number(e.target.value);
                const ev=weddingEvents[idx-1];
                setVal(p=>({...p,dayIndex:idx,dayLabel:ev?ev.name:""}));
              }}>
              <option value="">— Evento de la boda —</option>
              {weddingEvents.map((ev,i)=><option key={ev.id||i} value={i+1}>{ev.name}</option>)}
            </select>
          ):(
            <>
              <select style={{...INP_SM,flex:"0 0 90px"}} value={val.dayIndex||1} onChange={e=>setVal(p=>({...p,dayIndex:Number(e.target.value)}))}>
                {[1,2,3,4,5].map(d=><option key={d} value={d}>Día {d}</option>)}
              </select>
              <input style={INP_SM} value={val.dayLabel||""} onChange={e=>setVal(p=>({...p,dayLabel:e.target.value}))} placeholder="Etiqueta (ej: Jueves 28 Jun · Pre-Wedding)" />
            </>
          )}
        </div>
        {availableSuppliers&&availableSuppliers.length>0&&(
          <div style={{gridColumn:"span 2"}}>
            <p style={{fontSize:10,color:R.muted,margin:"0 0 5px",fontWeight:600,textTransform:"uppercase",letterSpacing:".06em"}}>Proveedores</p>
            <div style={{display:"flex",flexWrap:"wrap",gap:5}}>
              {availableSuppliers.filter(s=>s.name).map(s=>{
                const on=evSuppliers.includes(s.name);
                return(<button key={s.id||s.name} type="button" onClick={()=>toggleSup(s.name)}
                  style={{fontSize:11,padding:"3px 10px",borderRadius:99,border:`1px solid ${on?R.accent:R.border}`,background:on?R.accent:"transparent",color:on?"#fff":R.muted,cursor:"pointer",fontFamily:"'Jost',sans-serif",transition:"all .15s"}}>
                  {s.name}{s.category?` · ${s.category}`:""}
                </button>);
              })}
            </div>
          </div>
        )}
        <div style={{gridColumn:"span 2",display:"flex",flexWrap:"wrap",gap:10,alignItems:"center"}}>
          <label style={{display:"flex",alignItems:"center",gap:6,fontSize:12,color:R.muted,cursor:"pointer"}}><input type="checkbox" checked={val.isInternal} onChange={e=>setVal(p=>({...p,isInternal:e.target.checked}))} /> Solo interno</label>
          <label style={{display:"flex",alignItems:"center",gap:6,fontSize:12,color:R.muted,cursor:"pointer"}}><input type="checkbox" checked={val.isHighlight} onChange={e=>setVal(p=>({...p,isHighlight:e.target.checked}))} /> ⭐ Destacado</label>
          <div style={{display:"flex",alignItems:"center",gap:6,marginLeft:"auto"}}>
            <span style={{fontSize:11,color:R.muted}}>🖍 Resaltar:</span>
            {TL_HIGHLIGHTS.map(h=>(
              <button key={h.value} title={h.label} onClick={()=>setVal(p=>({...p,highlightColor:h.value}))}
                style={{width:18,height:18,borderRadius:4,border:val.highlightColor===h.value?`2px solid ${R.accent}`:"1px solid #ddd",background:h.value||"#fff",cursor:"pointer",padding:0,flexShrink:0}} />
            ))}
          </div>
        </div>
      </div>
      <div style={{display:"flex",gap:8}}>
        <button onClick={onSubmit} disabled={saving||!val.time||!val.description.trim()} title={(!val.time||!val.description.trim())?"Completa la hora y descripción para continuar":""} style={{background:R.accent,color:"#fff",border:"none",borderRadius:8,padding:"6px 14px",fontSize:12,cursor:(saving||!val.time||!val.description.trim())?"not-allowed":"pointer",opacity:(saving||!val.time||!val.description.trim())?.5:1,fontFamily:"'Jost',sans-serif"}}>{saving?"...":submitLabel}</button>
        <button onClick={onCancel} style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Cancelar</button>
      </div>
    </div>
  );
}

function TimelineTab({ boda, onScheduleChange, onPatch }) {
  const [schedule,setSchedule]=useState(boda.schedule||[]);
  const [dayModes,setDayModes]=useState(boda.dayModes||{});
  const [show,setShow]=useState(false);
  const [saving,setSaving]=useState(false);
  const [editing,setEditing]=useState(null);
  const [view,setView]=useState("interno");
  const [showPresets,setShowPresets]=useState(false);
  const weddingEventsAll=boda.weddingEvents||[{id:"preboda",name:"PREBODA"},{id:"boda",name:"BODA"},{id:"postboda",name:"POSTBODA"}];
  const [activeDayIdx,setActiveDayIdx]=useState(1);
  const activeDayLabel=weddingEventsAll[activeDayIdx-1]?.name||"";
  const BLANK={time:"",description:"",assignedTo:"",notes:"",url:"",suppliers:[],category:"General",isInternal:false,isHighlight:false,highlightColor:"",dayIndex:activeDayIdx,dayLabel:activeDayLabel};
  const [blank,setBlank]=useState(BLANK);
  const sorted=[...schedule].sort((a,b)=>{const di=(a.dayIndex||1)-(b.dayIndex||1);if(di!==0)return di;return(a.time||"").localeCompare(b.time||"");});
  /* track: "cliente" = versión del timeline hecha para el cliente (no se repite en la vista interna);
     "interno" = minuto a minuto del equipo. Sin track = aparece en ambas según isInternal. */
  const sortedInt=sorted.filter(e=>e.track!=="cliente");
  const visible=view==="cliente"?sorted.filter(e=>!e.isInternal&&dayModes[e.dayIndex||1]!=="interno"):sortedInt;
  async function persist(u){ setSchedule(u); onScheduleChange(u); await apiUpdateSchedule(boda.id,u); }
  async function persistDayModes(dm){ setDayModes(dm); onPatch&&onPatch({dayModes:dm}); await apiSaveNotes(boda.id,{...boda,dayModes:dm}); }
  function toggleDayMode(di){ persistDayModes({...dayModes,[di]:dayModes[di]==="interno"?"ambos":"interno"}); }
  async function add(){ if(!blank.time||!blank.description.trim()) return; setSaving(true); try{await persist([...schedule,{...blank,id:uid()}]); setBlank({...BLANK,dayIndex:activeDayIdx,dayLabel:activeDayLabel}); setShow(false);}catch(e){alert("Error: "+e.message);} setSaving(false); }
  async function saveEdit(){ if(!editing||!editing.time||!editing.description.trim()) return; setSaving(true); try{await persist(schedule.map(e=>e.id===editing.id?editing:e)); setEditing(null);}catch(e){alert("Error: "+e.message);} setSaving(false); }
  async function del(id){ try{await persist(schedule.filter(e=>e.id!==id));}catch{setSchedule(schedule);} }

  const multiDay=sorted.some(e=>(e.dayIndex||1)>1);

  function printMinutoAMinuto(){
    const toprint=view==="cliente"?sorted.filter(e=>!e.isInternal):sortedInt;
    const dayGroups=[];
    toprint.forEach(e=>{
      const di=e.dayIndex||1;
      if(!dayGroups.length||dayGroups[dayGroups.length-1].di!==di){
        dayGroups.push({di,label:e.dayLabel||`Día ${di}`,events:[]});
      }
      dayGroups[dayGroups.length-1].events.push(e);
    });
    const sups=(boda.suppliers||[]).filter(s=>s.name);
    const w=window.open("","_blank","width=1000,height=1100");
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Minuto a Minuto — ${boda.clienteName}</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Arial,sans-serif;font-size:11px;color:#1a1814;padding:24px 28px}
.main-title{text-align:center;font-weight:bold;font-size:13px;border:2px solid #1a1814;padding:8px;margin-bottom:16px;letter-spacing:.05em;text-transform:uppercase}
.info-block{margin-bottom:14px;font-size:11px;line-height:1.7}
.info-row{display:flex;gap:8px;margin-bottom:1px}
.info-label{font-weight:bold;min-width:120px;text-transform:uppercase}
.prov-title{font-weight:bold;text-decoration:underline;margin:14px 0 6px;font-size:11px;text-transform:uppercase}
.prov-item{margin-bottom:3px;line-height:1.5}
.prov-name{font-weight:bold}
table{width:100%;border-collapse:collapse;margin-top:20px}
th{background:#1a0812;color:#c9a96e;padding:7px 8px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.08em;border:1px solid #1a0812}
td{padding:6px 8px;border:1px solid #d4cfc9;vertical-align:top;font-size:11px;line-height:1.45}
.day-row td{background:#c9a96e;color:#fff;font-weight:bold;text-align:center;font-size:11px;letter-spacing:.06em;border:1px solid #b89050;padding:6px}
.hora{color:#b4975a;font-weight:700;white-space:nowrap;width:72px}
.acto{width:200px;font-weight:500}
.resp{width:160px;color:#444}
.notes{color:#333}
a{color:#b4975a}
.foot{font-size:9px;color:#aaa;margin-top:24px;text-align:right;border-top:1px solid #eee;padding-top:8px}
@media print{@page{margin:10mm 12mm;size:A4 landscape}button{display:none}}
</style></head><body>
<div class="main-title">MINUTO A MINUTO BODA — ${boda.clienteName.toUpperCase()}</div>
<div class="info-block">
  <div class="info-row"><span class="info-label">BODA:</span><span>${boda.clienteName}</span></div>
  ${boda.weddingDate?`<div class="info-row"><span class="info-label">FECHA:</span><span>${boda.weddingDate}</span></div>`:""}
  ${boda.guestCount?`<div class="info-row"><span class="info-label">PAX:</span><span>${boda.guestCount} PAX</span></div>`:""}
  ${boda.venue?`<div class="info-row"><span class="info-label">CEREMONIA:</span><span>${boda.venue}</span></div>`:""}
</div>
${sups.length?`<div class="prov-title">PROVEEDORES</div>${sups.map(s=>`<div class="prov-item"><span class="prov-name">${s.name}</span>${s.category?` — ${s.category}`:""}${s.phone?` — Cel. ${s.phone}`:""}</div>`).join("")}`:""}
<table>
  <thead><tr><th style="width:72px">HORA</th><th style="width:200px">ACTO</th><th style="width:160px">RESPONSABLE</th><th>NOTAS</th></tr></thead>
  <tbody>
    ${dayGroups.map(g=>`<tr class="day-row"><td colspan="4">${g.label.toUpperCase()}</td></tr>${g.events.map(e=>`<tr><td class="hora">${e.time||""}</td><td class="acto">${(e.description||"").replace(/&/g,"&amp;").replace(/</g,"&lt;")}</td><td class="resp">${[e.assignedTo,...(e.suppliers||[])].filter(Boolean).join("<br/>")}</td><td class="notes">${(e.notes||"").replace(/\n/g,"<br/>").replace(/&/g,"&amp;")}${e.url?`<br/><a href="${e.url}">${e.url}</a>`:""}</td></tr>`).join("")}`).join("")}
  </tbody>
</table>
<div class="foot">Two Lovers — Two Travel &nbsp;·&nbsp; ${new Date().toLocaleDateString("es-CO")} &nbsp;·&nbsp; Vista: ${view}</div>
<script>window.onload=()=>window.print();</script>
</body></html>`);
    w.document.close();
  }

  function printMinutoAMinutoEN(){
    const toprint=view==="cliente"?sorted.filter(e=>!e.isInternal):sortedInt;
    const dayGroups=[];
    toprint.forEach(e=>{
      const di=e.dayIndex||1;
      if(!dayGroups.length||dayGroups[dayGroups.length-1].di!==di){
        dayGroups.push({di,label:e.dayLabel||`Day ${di}`,events:[]});
      }
      dayGroups[dayGroups.length-1].events.push(e);
    });
    const sups=(boda.suppliers||[]).filter(s=>s.name);
    const w=window.open("","_blank","width=1000,height=1100");
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Wedding Day Timeline — ${boda.clienteName}</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Arial,sans-serif;font-size:11px;color:#1a1814;padding:24px 28px}
.main-title{text-align:center;font-weight:bold;font-size:13px;border:2px solid #1a1814;padding:8px;margin-bottom:16px;letter-spacing:.05em;text-transform:uppercase}
.info-block{margin-bottom:14px;font-size:11px;line-height:1.7}
.info-row{display:flex;gap:8px;margin-bottom:1px}
.info-label{font-weight:bold;min-width:120px;text-transform:uppercase}
.prov-title{font-weight:bold;text-decoration:underline;margin:14px 0 6px;font-size:11px;text-transform:uppercase}
.prov-item{margin-bottom:3px;line-height:1.5}
.prov-name{font-weight:bold}
table{width:100%;border-collapse:collapse;margin-top:20px}
th{background:#1a0812;color:#c9a96e;padding:7px 8px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.08em;border:1px solid #1a0812}
td{padding:6px 8px;border:1px solid #d4cfc9;vertical-align:top;font-size:11px;line-height:1.45}
.day-row td{background:#c9a96e;color:#fff;font-weight:bold;text-align:center;font-size:11px;letter-spacing:.06em;border:1px solid #b89050;padding:6px}
.hora{color:#b4975a;font-weight:700;white-space:nowrap;width:72px}
.acto{width:200px;font-weight:500}
.resp{width:160px;color:#444}
.notes{color:#333}
a{color:#b4975a}
.foot{font-size:9px;color:#aaa;margin-top:24px;text-align:right;border-top:1px solid #eee;padding-top:8px}
@media print{@page{margin:10mm 12mm;size:A4 landscape}button{display:none}}
</style></head><body>
<div class="main-title">WEDDING DAY TIMELINE — ${boda.clienteName.toUpperCase()}</div>
<div class="info-block">
  <div class="info-row"><span class="info-label">WEDDING:</span><span>${boda.clienteName}</span></div>
  ${boda.weddingDate?`<div class="info-row"><span class="info-label">DATE:</span><span>${boda.weddingDate}</span></div>`:""}
  ${boda.guestCount?`<div class="info-row"><span class="info-label">GUESTS:</span><span>${boda.guestCount} PAX</span></div>`:""}
  ${boda.venue?`<div class="info-row"><span class="info-label">VENUE:</span><span>${boda.venue}</span></div>`:""}
</div>
${sups.length?`<div class="prov-title">VENDORS</div>${sups.map(s=>`<div class="prov-item"><span class="prov-name">${s.name}</span>${s.category?` — ${s.category}`:""}${s.phone?` — Ph. ${s.phone}`:""}</div>`).join("")}`:""}
<table>
  <thead><tr><th style="width:72px">TIME</th><th style="width:200px">EVENT</th><th style="width:160px">RESPONSIBLE</th><th>NOTES</th></tr></thead>
  <tbody>
    ${dayGroups.map(g=>`<tr class="day-row"><td colspan="4">${g.label.toUpperCase()}</td></tr>${g.events.map(e=>`<tr><td class="hora">${e.time||""}</td><td class="acto">${(e.description||"").replace(/&/g,"&amp;").replace(/</g,"&lt;")}</td><td class="resp">${[e.assignedTo,...(e.suppliers||[])].filter(Boolean).join("<br/>")}</td><td class="notes">${(e.notes||"").replace(/\n/g,"<br/>").replace(/&/g,"&amp;")}${e.url?`<br/><a href="${e.url}">${e.url}</a>`:""}</td></tr>`).join("")}`).join("")}
  </tbody>
</table>
<div class="foot">Two Lovers — Two Travel &nbsp;·&nbsp; ${new Date().toLocaleDateString("en-US")} &nbsp;·&nbsp; View: ${view}</div>
<script>window.onload=()=>window.print();</script>
</body></html>`);
    w.document.close();
  }

  function printByResponsable(name){
    const evts=sortedInt.filter(e=>e.assignedTo===name||(e.suppliers||[]).includes(name));
    if(!evts.length){alert(`Sin eventos para ${name}`);return;}
    const w=window.open("","_blank","width=900,height=1000");
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Eventos — ${name}</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Arial,sans-serif;font-size:11px;color:#1a1814;padding:24px 28px}
.title{text-align:center;font-weight:bold;font-size:13px;border:2px solid #1a1814;padding:8px;margin-bottom:16px;letter-spacing:.05em;text-transform:uppercase}
.sub{text-align:center;font-size:11px;color:#666;margin-bottom:18px}
table{width:100%;border-collapse:collapse}
th{background:#1a0812;color:#c9a96e;padding:7px 8px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.08em;border:1px solid #1a0812}
td{padding:6px 8px;border:1px solid #d4cfc9;vertical-align:top;font-size:11px;line-height:1.45}
.hora{color:#b4975a;font-weight:700;white-space:nowrap;width:72px}
.foot{font-size:9px;color:#aaa;margin-top:24px;text-align:right;border-top:1px solid #eee;padding-top:8px}
@media print{@page{margin:10mm 12mm;size:A4 portrait}button{display:none}}
</style></head><body>
<div class="title">EVENTOS — ${name.toUpperCase()}</div>
<div class="sub">${boda.clienteName}${boda.weddingDate?` · ${boda.weddingDate}`:""}</div>
<table>
  <thead><tr><th style="width:72px">HORA</th><th>EVENTO</th><th>NOTAS</th></tr></thead>
  <tbody>${evts.map(e=>`<tr><td class="hora">${e.time||""}</td><td>${(e.description||"").replace(/&/g,"&amp;")}</td><td>${(e.notes||"").replace(/\n/g,"<br/>").replace(/&/g,"&amp;")}${e.url?`<br/><a href="${e.url}">${e.url}</a>`:""}</td></tr>`).join("")}</tbody>
</table>
<div class="foot">Two Travel &nbsp;·&nbsp; ${new Date().toLocaleDateString("es-CO")}</div>
<script>window.onload=()=>window.print();</script>
</body></html>`);
    w.document.close();
  }

  const responsables=[...new Set(sortedInt.flatMap(e=>[e.assignedTo,...(e.suppliers||[])]).filter(Boolean))].sort();
  const dayGroupsAll=(()=>{const g=[];sorted.forEach(e=>{const di=e.dayIndex||1;if(!g.length||g[g.length-1].di!==di){g.push({di,label:e.dayLabel||`Día ${di}`,events:[]});}g[g.length-1].events.push(e);});return g;})();

  function printByDay(di){
    const toprint=view==="cliente"?sorted.filter(e=>!e.isInternal):sortedInt;
    const evts=toprint.filter(e=>(e.dayIndex||1)===di);
    if(!evts.length){alert("Sin eventos para este día");return;}
    const label=dayGroupsAll.find(g=>g.di===di)?.label||`Día ${di}`;
    const sups=(boda.suppliers||[]).filter(s=>s.name);
    const w=window.open("","_blank","width=1000,height=1100");
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${label} — ${boda.clienteName}</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Arial,sans-serif;font-size:11px;color:#1a1814;padding:24px 28px}
.main-title{text-align:center;font-weight:bold;font-size:13px;border:2px solid #1a1814;padding:8px;margin-bottom:4px;letter-spacing:.05em;text-transform:uppercase}
.day-title{text-align:center;font-size:11px;color:#b4975a;font-weight:600;letter-spacing:.08em;text-transform:uppercase;margin-bottom:16px}
.info-block{margin-bottom:14px;font-size:11px;line-height:1.7}
.info-row{display:flex;gap:8px;margin-bottom:1px}
.info-label{font-weight:bold;min-width:120px;text-transform:uppercase}
.prov-title{font-weight:bold;text-decoration:underline;margin:14px 0 6px;font-size:11px;text-transform:uppercase}
.prov-item{margin-bottom:3px;line-height:1.5}
.prov-name{font-weight:bold}
table{width:100%;border-collapse:collapse;margin-top:20px}
th{background:#1a0812;color:#c9a96e;padding:7px 8px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.08em;border:1px solid #1a0812}
td{padding:6px 8px;border:1px solid #d4cfc9;vertical-align:top;font-size:11px;line-height:1.45}
.hora{color:#b4975a;font-weight:700;white-space:nowrap;width:72px}
.acto{width:200px;font-weight:500}
.resp{width:160px;color:#444}
.notes{color:#333}
a{color:#b4975a}
.foot{font-size:9px;color:#aaa;margin-top:24px;text-align:right;border-top:1px solid #eee;padding-top:8px}
@media print{@page{margin:10mm 12mm;size:A4 landscape}button{display:none}}
</style></head><body>
<div class="main-title">MINUTO A MINUTO BODA — ${boda.clienteName.toUpperCase()}</div>
<div class="day-title">${label.toUpperCase()}</div>
<div class="info-block">
  <div class="info-row"><span class="info-label">BODA:</span><span>${boda.clienteName}</span></div>
  ${boda.weddingDate?`<div class="info-row"><span class="info-label">FECHA:</span><span>${boda.weddingDate}</span></div>`:""}
  ${boda.guestCount?`<div class="info-row"><span class="info-label">PAX:</span><span>${boda.guestCount} PAX</span></div>`:""}
  ${boda.venue?`<div class="info-row"><span class="info-label">CEREMONIA:</span><span>${boda.venue}</span></div>`:""}
</div>
${sups.length?`<div class="prov-title">PROVEEDORES</div>${sups.map(s=>`<div class="prov-item"><span class="prov-name">${s.name}</span>${s.category?` — ${s.category}`:""}${s.phone?` — Cel. ${s.phone}`:""}</div>`).join("")}`:""}
<table>
  <thead><tr><th style="width:72px">HORA</th><th style="width:200px">ACTO</th><th style="width:160px">RESPONSABLE</th><th>NOTAS</th></tr></thead>
  <tbody>
    ${evts.map(e=>`<tr><td class="hora">${e.time||""}</td><td class="acto">${(e.description||"").replace(/&/g,"&amp;").replace(/</g,"&lt;")}</td><td class="resp">${[e.assignedTo,...(e.suppliers||[])].filter(Boolean).join("<br/>")}</td><td class="notes">${(e.notes||"").replace(/\n/g,"<br/>").replace(/&/g,"&amp;")}${e.url?`<br/><a href="${e.url}">${e.url}</a>`:""}</td></tr>`).join("")}
  </tbody>
</table>
<div class="foot">Two Lovers — Two Travel &nbsp;·&nbsp; ${new Date().toLocaleDateString("es-CO")} &nbsp;·&nbsp; ${label}</div>
<script>window.onload=()=>window.print();</script>
</body></html>`);
    w.document.close();
  }

  return (
    <div>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12}}>
        <div style={{display:"flex",gap:6}}>
          {[["interno","🔐 Interno"],["cliente","👤 Cliente"]].map(([v,l])=>(
            <button key={v} onClick={()=>setView(v)} style={{padding:"4px 12px",borderRadius:2,border:`1px solid ${view===v?R.accent:R.border}`,background:view===v?R.accent:"transparent",color:view===v?"#fff":R.muted,fontSize:11,cursor:"pointer",fontFamily:"'Jost',sans-serif",fontWeight:600,letterSpacing:".03em"}}>
              {l}
            </button>
          ))}
        </div>
        <div style={{display:"flex",gap:8}}>
          {sorted.length>0&&<button onClick={printMinutoAMinuto} title="Imprimir Minuto a Minuto (ES)" style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:8,padding:"5px 12px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>🖨 ES</button>}
          {sorted.length>0&&<button onClick={printMinutoAMinutoEN} title="Print Timeline (EN)" style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:8,padding:"5px 12px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>🖨 EN</button>}
          {responsables.length>0&&(
            <select style={{...INP_SM,height:32,borderRadius:8,fontSize:11}} onChange={e=>{if(e.target.value)printByResponsable(e.target.value);e.target.value="";}} defaultValue="">
              <option value="">📄 PDF por responsable…</option>
              {responsables.map(r=><option key={r} value={r}>{r}</option>)}
            </select>
          )}
          {dayGroupsAll.length>1&&(
            <select style={{...INP_SM,height:32,borderRadius:8,fontSize:11}} onChange={e=>{if(e.target.value)printByDay(Number(e.target.value));e.target.value="";}} defaultValue="">
              <option value="">📅 PDF por día…</option>
              {dayGroupsAll.map(g=><option key={g.di} value={g.di}>{g.label}</option>)}
            </select>
          )}
          {weddingEventsAll.length>0&&(
            <select value={activeDayIdx} onChange={e=>{const idx=Number(e.target.value);setActiveDayIdx(idx);setBlank(b=>({...b,dayIndex:idx,dayLabel:weddingEventsAll[idx-1]?.name||""}));}}
              style={{...INP_SM,height:32,borderRadius:8,fontSize:11,fontWeight:600,color:R.accent,border:`1px solid ${R.accent}`,background:"rgba(201,169,110,.07)"}}>
              {weddingEventsAll.map((ev,i)=><option key={ev.id||i} value={i+1}>{ev.name}</option>)}
            </select>
          )}
          <button onClick={()=>{setShowPresets(v=>!v);setShow(false);setEditing(null);}} style={{background:showPresets?R.gold:"transparent",color:showPresets?"#fff":R.muted,border:`1px solid ${showPresets?R.gold:R.border}`,borderRadius:8,padding:"7px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif",fontWeight:600,letterSpacing:".03em"}}>⚡ Rápidos</button>
          <button onClick={()=>{setBlank(b=>({...b,dayIndex:activeDayIdx,dayLabel:activeDayLabel}));setShow(v=>!v);setEditing(null);setShowPresets(false);}} style={{background:show?R.accent:"#1a0812",color:"#fff",border:"none",borderRadius:8,padding:"7px 18px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif",fontWeight:600,letterSpacing:".03em"}}>+ Evento</button>
        </div>
      </div>
      {showPresets&&(
        <div style={{background:R.light,border:`1px solid ${R.border}`,borderRadius:12,padding:14,marginBottom:16}}>
          <p style={{fontSize:11,fontWeight:700,color:R.muted,textTransform:"uppercase",letterSpacing:".07em",margin:"0 0 10px"}}>Eventos del día — clic para agregar</p>
          <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
            {TIMELINE_PRESETS.map(p=>(
              <button key={p.d} onClick={()=>{setBlank(b=>({...b,description:p.d,category:p.cat,dayIndex:activeDayIdx,dayLabel:activeDayLabel}));setShow(true);setShowPresets(false);}}
                style={{fontSize:11,padding:"4px 12px",borderRadius:99,background:R.white,border:`1px solid ${R.border}`,cursor:"pointer",color:R.text,fontFamily:"'Jost',sans-serif",transition:"border-color .15s"}}
                onMouseEnter={e=>{e.currentTarget.style.borderColor=R.accent;e.currentTarget.style.color=R.accent;}}
                onMouseLeave={e=>{e.currentTarget.style.borderColor=R.border;e.currentTarget.style.color=R.text;}}>
                {p.d}
              </button>
            ))}
          </div>
        </div>
      )}
      {show&&!editing&&<TimelineEventForm val={blank} setVal={setBlank} saving={saving} onSubmit={add} onCancel={()=>setShow(false)} submitLabel="Agregar" availableSuppliers={boda.suppliers||[]} weddingEvents={boda.weddingEvents||[{id:"preboda",name:"PREBODA"},{id:"boda",name:"BODA"},{id:"postboda",name:"POSTBODA"}]} />}
      {editing&&<TimelineEventForm val={editing} setVal={v=>setEditing(p=>({...p,...(typeof v==="function"?v(p):v)}))} saving={saving} onSubmit={saveEdit} onCancel={()=>setEditing(null)} submitLabel="Guardar" availableSuppliers={boda.suppliers||[]} weddingEvents={boda.weddingEvents||[{id:"preboda",name:"PREBODA"},{id:"boda",name:"BODA"},{id:"postboda",name:"POSTBODA"}]} />}
      {visible.length===0&&!show&&<p style={{fontSize:12,color:R.muted,fontStyle:"italic",padding:"8px 0"}}>{sorted.length===0?"Sin eventos. Agrega el primero arriba.":"No hay eventos para la vista cliente."}</p>}
      <div style={{position:"relative"}}>
        {visible.length>0&&<div style={{position:"absolute",left:55,top:8,bottom:8,width:1,background:R.border}} />}
        {visible.map((ev,idx)=>{
          const cs=M_COLORS[ev.category]||M_COLORS["General"];
          const isAlerta=ev.category==="⚠️ Alerta";
          const hl=!!ev.isHighlight;
          const hlBg=ev.highlightColor||(isAlerta?"#fef2f2":hl?"#fffbf0":ev.isInternal?"#fafafa":R.white);
          const hlBd=ev.highlightColor||(isAlerta?"#fca5a5":hl?R.gold:ev.isInternal?"#e5e7eb":R.border);
          const prevDay=idx>0?(visible[idx-1].dayIndex||1):null;
          const currDay=ev.dayIndex||1;
          const showDay=multiDay&&prevDay!==currDay;
          const dayLbl=ev.dayLabel||`Día ${currDay}`;
          return (
            <React.Fragment key={ev.id}>
              {showDay&&<div style={{display:"flex",alignItems:"center",gap:8,marginBottom:10,marginLeft:66,flexWrap:"wrap"}}>
                <div style={{background:R.gold,color:"#fff",padding:"5px 16px",borderRadius:8,fontSize:11,fontWeight:700,letterSpacing:".05em",textTransform:"uppercase"}}>{dayLbl}</div>
                <button onClick={()=>toggleDayMode(currDay)} title="Alternar visibilidad de este día en la vista cliente" style={{fontSize:10,padding:"3px 10px",borderRadius:99,border:`1px solid ${dayModes[currDay]==="interno"?R.border:R.gold}`,background:dayModes[currDay]==="interno"?"#f3f4f6":"rgba(201,169,110,.1)",color:dayModes[currDay]==="interno"?"#6b7280":R.accent,cursor:"pointer",fontFamily:"'Jost',sans-serif",fontWeight:600}}>
                  {dayModes[currDay]==="interno"?"🔐 Solo interno":"🌐 Visible cliente"}
                </button>
              </div>}
            <div style={{display:"flex",gap:12,alignItems:"flex-start",marginBottom:10}}>
              <div style={{width:54,textAlign:"right",flexShrink:0,paddingTop:10}}><span style={{fontSize:12,fontFamily:"'Jost',sans-serif",fontWeight:600,color:R.text,letterSpacing:".02em",fontVariantNumeric:"tabular-nums"}}>{ev.time}</span></div>
              <div style={{display:"flex",alignItems:"flex-start",gap:10,flex:1,minWidth:0}}>
                <div style={{width:10,height:10,borderRadius:"50%",background:hl||ev.highlightColor?R.gold:R.accent,flexShrink:0,marginTop:12,zIndex:1,boxShadow:`0 0 0 3px ${hl||ev.highlightColor?"rgba(201,169,110,.2)":R.light}`}} />
                <div style={{flex:1,background:hlBg,border:`1px solid ${hlBd}`,borderRadius:12,padding:"10px 14px",minWidth:0,borderLeft:ev.highlightColor?`4px solid ${R.gold}`:undefined}}>
                  <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:8}}>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
                        {hl&&<span style={{fontSize:12}}>⭐</span>}
                        <span style={{fontSize:13,fontWeight:hl?600:500,color:R.text}}>{ev.description}</span>
                        <span style={{fontSize:10,padding:"2px 8px",borderRadius:99,fontWeight:500,background:cs.bg,color:cs.color}}>{ev.category}</span>
                        {ev.dayLabel&&<span style={{fontSize:10,padding:"2px 8px",borderRadius:99,fontWeight:600,background:"rgba(201,169,110,.10)",color:R.accent,border:`1px solid rgba(201,169,110,.30)`}}>💍 {ev.dayLabel}</span>}
                        {ev.isInternal&&<span style={{fontSize:9,padding:"2px 6px",borderRadius:99,background:"#f3f4f6",color:"#6b7280"}}>🔐</span>}
                      </div>
                      {ev.assignedTo&&<p style={{fontSize:11,color:R.muted,margin:"3px 0 0"}}>👤 {ev.assignedTo}</p>}
                      {ev.notes     &&<p style={{fontSize:11,color:R.muted,margin:"2px 0 0",whiteSpace:"pre-wrap"}}>{ev.notes}</p>}
                      {ev.url       &&<a href={ev.url} target="_blank" rel="noopener noreferrer" onClick={e=>e.stopPropagation()} style={{fontSize:11,color:R.accent,margin:"3px 0 0",display:"inline-block",wordBreak:"break-all",textDecoration:"underline"}}>🔗 {ev.url.replace(/^https?:\/\/(www\.)?/,"").split("/")[0]}</a>}
                      {(ev.suppliers&&ev.suppliers.length>0)&&<div style={{display:"flex",flexWrap:"wrap",gap:4,marginTop:5}}>{ev.suppliers.map(s=><span key={s} style={{fontSize:10,padding:"2px 8px",borderRadius:99,background:R.light,border:`1px solid ${R.border}`,color:R.muted}}>🏢 {s}</span>)}</div>}
                    </div>
                    <div style={{display:"flex",gap:4,flexShrink:0,alignItems:"center"}}>
                      <button onClick={()=>persist(schedule.map(e=>e.id===ev.id?{...e,isInternal:!e.isInternal,track:undefined}:e))} title={ev.isInternal?"Solo interno — clic para hacer visible al cliente":"Visible al cliente — clic para marcar como interno"} style={{fontSize:11,padding:"2px 7px",borderRadius:99,border:`1px solid ${ev.isInternal?R.border:R.gold}`,background:ev.isInternal?"#f3f4f6":"rgba(201,169,110,.12)",color:ev.isInternal?"#6b7280":R.accent,cursor:"pointer",fontFamily:"'Jost',sans-serif",fontWeight:600,lineHeight:1.4}}>
                        {ev.isInternal?"🔐":"🌐"}
                      </button>
                      <button onClick={()=>{setEditing({...ev});setShow(false);}} style={{color:R.muted,background:"none",border:"none",cursor:"pointer",fontSize:12,padding:"0 3px"}}>✏️</button>
                      <button onClick={()=>del(ev.id)} style={{color:R.border,background:"none",border:"none",cursor:"pointer",fontSize:14,padding:"0 2px"}}>✕</button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

// ─── PALETA ───────────────────────────────────────────────────────────────────
function PaletteTab({ boda, onPatch }) {
  const [palette,setPalette]=useState(boda.palette||[]);
  const [show,setShow]=useState(false);
  const [saving,setSaving]=useState(false);
  const [copied,setCopied]=useState(null);
  const [blank,setBlank]=useState({color:"#c9a96e",name:"",notes:""});

  async function persist(u){ setPalette(u); onPatch({palette:u}); await apiSaveNotes(boda.id,{...boda,palette:u}); }
  async function add(){ setSaving(true); try{await persist([...palette,{...blank,id:uid()}]); setBlank({color:"#c9a96e",name:"",notes:""}); setShow(false);}catch(e){alert("Error: "+e.message);} setSaving(false); }
  async function del(id){ try{await persist(palette.filter(p=>p.id!==id));}catch{setPalette(palette);} }

  function copyHex(hex){
    navigator.clipboard.writeText(hex.toUpperCase()).then(()=>{ setCopied(hex); setTimeout(()=>setCopied(null),1600); });
  }
  function onSwatch(hex){
    const r=parseInt(hex.slice(1,3),16),g=parseInt(hex.slice(3,5),16),b=parseInt(hex.slice(5,7),16);
    return (0.299*r+0.587*g+0.114*b)>145?"#1a0812":"#ffffff";
  }

  return (
    <div>
      {/* Hero color strip */}
      {palette.length>0&&(
        <div style={{borderRadius:14,overflow:"hidden",height:52,display:"flex",marginBottom:24,boxShadow:"0 6px 24px rgba(0,0,0,.1)"}}>
          {palette.map((p,i)=>(
            <div key={p.id} title={p.name||p.color} style={{flex:1,background:p.color,transition:"flex .25s",cursor:"pointer",position:"relative"}}
              onClick={()=>copyHex(p.color)}>
              {copied===p.color&&(
                <div style={{position:"absolute",inset:0,display:"flex",alignItems:"center",justifyContent:"center",background:"rgba(0,0,0,.25)"}}>
                  <span style={{fontSize:11,color:"#fff",fontFamily:"'Jost',sans-serif",fontWeight:600}}>✓</span>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Toolbar */}
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:16}}>
        <div>
          <span style={{fontFamily:"'Cormorant Garamond',serif",fontSize:17,fontStyle:"italic",color:R.text,fontWeight:400}}>Paleta de la boda</span>
          {palette.length>0&&<span style={{fontSize:11,color:R.muted,marginLeft:10}}>{palette.length} color{palette.length!==1?"es":""}</span>}
        </div>
        <button onClick={()=>setShow(v=>!v)} style={{background:show?"transparent":R.dark,color:show?R.muted:R.white,border:`1px solid ${show?R.border:R.dark}`,borderRadius:9,padding:"6px 16px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif",letterSpacing:".03em",transition:"all .15s"}}>
          {show?"Cancelar":"+ Color"}
        </button>
      </div>

      {/* Add form */}
      {show&&(
        <div style={{background:R.light,border:`1px solid ${R.border}`,borderRadius:14,padding:16,marginBottom:20}}>
          <div style={{display:"grid",gridTemplateColumns:"52px 1fr 1fr",gap:10,marginBottom:12,alignItems:"center"}}>
            <div style={{position:"relative"}}>
              <input type="color" value={blank.color} onChange={e=>setBlank(p=>({...p,color:e.target.value}))}
                style={{width:52,height:44,border:`1.5px solid ${R.border}`,borderRadius:10,cursor:"pointer",padding:3,background:"transparent"}} />
            </div>
            <input style={INP_SM} value={blank.name}  onChange={e=>setBlank(p=>({...p,name:e.target.value}))}  placeholder="Nombre del color (ej: Burdeos)" autoFocus />
            <input style={INP_SM} value={blank.notes} onChange={e=>setBlank(p=>({...p,notes:e.target.value}))} placeholder="Uso (ej: Flores principales)" />
          </div>
          {/* Preview */}
          <div style={{height:36,borderRadius:10,background:blank.color,marginBottom:12,display:"flex",alignItems:"center",paddingLeft:14}}>
            <span style={{fontSize:12,fontFamily:"'Cormorant Garamond',serif",fontStyle:"italic",fontWeight:400,color:onSwatch(blank.color)}}>{blank.name||blank.color.toUpperCase()}</span>
          </div>
          <div style={{display:"flex",gap:8}}>
            <button onClick={add} disabled={saving} style={{background:R.dark,color:"#fff",border:"none",borderRadius:9,padding:"7px 18px",fontSize:12,cursor:"pointer",opacity:saving?.5:1,fontFamily:"'Jost',sans-serif"}}>{saving?"Guardando…":"Agregar"}</button>
            <button onClick={()=>setShow(false)} style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:9,padding:"7px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Cancelar</button>
          </div>
        </div>
      )}

      {/* Empty state */}
      {palette.length===0&&!show&&(
        <div style={{textAlign:"center",padding:"40px 0",color:R.muted}}>
          <div style={{display:"flex",gap:6,justifyContent:"center",marginBottom:16}}>
            {["#c9a96e","#be123c","#fdf6f8","#1a0812","#7f1d3a"].map(c=>(
              <div key={c} style={{width:32,height:32,borderRadius:"50%",background:c,boxShadow:"0 2px 8px rgba(0,0,0,.12)"}}/>
            ))}
          </div>
          <p style={{fontSize:16,margin:"0 0 4px",fontFamily:"'Cormorant Garamond',serif",fontStyle:"italic",color:R.text2}}>Sin paleta definida</p>
          <p style={{fontSize:11,margin:0}}>Agrega los colores de la boda para tener todo en un lugar</p>
        </div>
      )}

      {/* Swatches grid */}
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(150px,1fr))",gap:14}}>
        {palette.map(p=>{
          const tc=onSwatch(p.color);
          const isCopied=copied===p.color;
          return (
            <div key={p.id} style={{borderRadius:18,overflow:"hidden",border:`1px solid ${R.border}`,background:R.white,boxShadow:"0 3px 16px rgba(0,0,0,.06)",transition:"transform .18s,box-shadow .18s"}}
              onMouseEnter={e=>{e.currentTarget.style.transform="translateY(-2px)";e.currentTarget.style.boxShadow="0 8px 28px rgba(0,0,0,.12)";}}
              onMouseLeave={e=>{e.currentTarget.style.transform="none";e.currentTarget.style.boxShadow="0 3px 16px rgba(0,0,0,.06)";}}>
              {/* Swatch block */}
              <div style={{height:120,background:p.color,position:"relative",cursor:"pointer"}} onClick={()=>copyHex(p.color)}>
                {/* Name overlay */}
                {p.name&&(
                  <div style={{position:"absolute",bottom:0,left:0,right:0,padding:"24px 12px 10px",background:`linear-gradient(transparent,rgba(0,0,0,${tc==="#1a0812"?".08":".35"}))`}}>
                    <p style={{fontFamily:"'Cormorant Garamond',serif",fontSize:15,fontStyle:"italic",fontWeight:400,color:tc,margin:0,lineHeight:1.1,textShadow:tc==="#ffffff"?"0 1px 3px rgba(0,0,0,.4)":"none"}}>{p.name}</p>
                  </div>
                )}
                {/* Copy / hex badge */}
                <div style={{position:"absolute",top:8,right:8,background:"rgba(0,0,0,.32)",backdropFilter:"blur(4px)",borderRadius:7,padding:"3px 7px",transition:"opacity .2s",opacity:.8}}>
                  <span style={{fontSize:9,color:"#fff",fontFamily:"monospace",letterSpacing:".05em"}}>{isCopied?"✓ copiado":p.color.toUpperCase()}</span>
                </div>
                {/* Delete */}
                <button onClick={e=>{e.stopPropagation();del(p.id);}}
                  style={{position:"absolute",top:6,left:6,background:"rgba(0,0,0,.32)",backdropFilter:"blur(4px)",color:"#fff",border:"none",borderRadius:"50%",width:20,height:20,fontSize:11,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",lineHeight:1,opacity:.7}}>×</button>
              </div>
              {/* Info below */}
              <div style={{padding:"10px 12px 12px"}}>
                <p style={{fontSize:12,fontWeight:600,color:R.text,margin:0,fontFamily:"'Jost',sans-serif"}}>{p.name||"Sin nombre"}</p>
                <p style={{fontSize:10,color:R.muted,margin:"2px 0 0",fontFamily:"monospace",letterSpacing:".04em"}}>{p.color.toUpperCase()}</p>
                {p.notes&&<p style={{fontSize:10,color:R.muted,margin:"4px 0 0",fontStyle:"italic",lineHeight:1.3}}>{p.notes}</p>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── INVITADOS TAB ───────────────────────────────────────────────────────────
const RSVP_STATES=["Pendiente","Confirmado","No asiste"];
const GUEST_LISTS=[["A","Lista A"],["B","Espera B"],["C","Espera C"]];
const DEFAULT_W_EVENTS=[{id:"preboda",name:"PREBODA"},{id:"boda",name:"BODA"},{id:"postboda",name:"POSTBODA"}];
const RSVP_STYLE={"Pendiente":{bg:"#fff7ed",color:"#c2410c"},"Confirmado":{bg:"#f0fdf4",color:"#15803d"},"No asiste":{bg:"#f1f5f9",color:"#64748b"}};
const G_EVENTS=[["preboda","🌸","PREBODA"],["boda","💒","BODA"],["postboda","🥂","POSTBODA"]];
const MEAL_OPTIONS=["Sin especificar","Carne","Pescado","Vegetariano","Vegano","Sin gluten","Infantil"];

/* ── Excel (.xlsx) sin librerías: una hoja con encabezado en negrita, zip sin compresión ── */
function buildXlsx(sheetName, rows, widths){
  const esc=v=>String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
  const colName=i=>{ let n=i+1,o=""; while(n>0){ const r=(n-1)%26; o=String.fromCharCode(65+r)+o; n=Math.floor((n-1)/26); } return o; };
  const sheetRows=rows.map((r,ri)=>`<row r="${ri+1}">`+r.map((v,ci)=>{
    const ref=colName(ci)+(ri+1), st=ri===0?' s="1"':"";
    if(v===null||v===undefined||v==="") return "";
    if(typeof v==="number"&&isFinite(v)) return `<c r="${ref}"${st}><v>${v}</v></c>`;
    return `<c r="${ref}"${st} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  }).join("")+"</row>").join("");
  const cols=(widths||[]).map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join("");
  const X='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const files=[
    ["[Content_Types].xml",X+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
    ["_rels/.rels",X+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ["xl/workbook.xml",X+`<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${esc(String(sheetName).replace(/[\\/?*:[\]]/g," ").slice(0,31)||"Hoja1")}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels",X+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
    ["xl/styles.xml",X+'<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF7F4EF"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'],
    ["xl/worksheets/sheet1.xml",X+`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols?`<cols>${cols}</cols>`:""}<sheetData>${sheetRows}</sheetData></worksheet>`],
  ];
  const enc=new TextEncoder();
  const crcT=(()=>{ const t=new Uint32Array(256); for(let n=0;n<256;n++){ let c=n; for(let k=0;k<8;k++) c=c&1?0xEDB88320^(c>>>1):c>>>1; t[n]=c>>>0; } return t; })();
  const crc32=b=>{ let c=0xFFFFFFFF; for(let i=0;i<b.length;i++) c=crcT[(c^b[i])&0xFF]^(c>>>8); return (c^0xFFFFFFFF)>>>0; };
  const parts=[], central=[]; let off=0;
  files.forEach(([name,text])=>{
    const nb=enc.encode(name), data=enc.encode(text), crc=crc32(data);
    const lh=new DataView(new ArrayBuffer(30));
    lh.setUint32(0,0x04034b50,true); lh.setUint16(4,20,true); lh.setUint16(6,0x0800,true); lh.setUint16(8,0,true); lh.setUint16(10,0,true); lh.setUint16(12,0x21,true);
    lh.setUint32(14,crc,true); lh.setUint32(18,data.length,true); lh.setUint32(22,data.length,true); lh.setUint16(26,nb.length,true); lh.setUint16(28,0,true);
    const ch=new DataView(new ArrayBuffer(46));
    ch.setUint32(0,0x02014b50,true); ch.setUint16(4,20,true); ch.setUint16(6,20,true); ch.setUint16(8,0x0800,true); ch.setUint16(10,0,true); ch.setUint16(12,0,true); ch.setUint16(14,0x21,true);
    ch.setUint32(16,crc,true); ch.setUint32(20,data.length,true); ch.setUint32(24,data.length,true); ch.setUint16(28,nb.length,true); ch.setUint32(42,off,true);
    parts.push(new Uint8Array(lh.buffer),nb,data); central.push(new Uint8Array(ch.buffer),nb);
    off+=30+nb.length+data.length;
  });
  const cSize=central.reduce((a,b)=>a+b.length,0);
  const end=new DataView(new ArrayBuffer(22));
  end.setUint32(0,0x06054b50,true); end.setUint16(8,files.length,true); end.setUint16(10,files.length,true); end.setUint32(12,cSize,true); end.setUint32(16,off,true);
  return new Blob([...parts,...central,new Uint8Array(end.buffer)],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
}
function downloadBlob(blob, filename){
  const url=URL.createObjectURL(blob); const a=document.createElement("a");
  a.href=url; a.download=filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
}

function GuestTab({ boda, onPatch }) {
  const [guests,setGuests]=useState(boda.guests||[]);
  const [wEvents,setWEvents]=useState(boda.weddingEvents||DEFAULT_W_EVENTS);
  const [show,setShow]=useState(false);
  const [showEvents,setShowEvents]=useState(false);
  const [saving,setSaving]=useState(false);
  const [filter,setFilter]=useState("todos");
  const [filterEvent,setFilterEvent]=useState("todos");
  const [view,setView]=useState("lista");
  const [editId,setEditId]=useState(null);
  const [newEvName,setNewEvName]=useState("");
  const [copied,setCopied]=useState(false);

  const BLANK={name:"",phoneCode:"+57",contact:"",email:"",table:"",tableId:"",rsvp:"Pendiente",eventIds:wEvents.map(e=>e.id),meal:"Sin especificar",gender:"",notes:"",companions:[],group:"",party:"",list:"A",address:""};
  const [blank,setBlank]=useState(BLANK);
  const [filterGroup,setFilterGroup]=useState("todos");
  const [filterList,setFilterList]=useState("todos");

  function gInEvent(g,evId){ return (g.eventIds||[]).includes(evId)||(evId==="ceremony"&&g.ceremony)||(evId==="cocktail"&&g.cocktail)||(evId==="reception"&&g.reception); }
  function toggleEvId(evId){ setBlank(p=>{const cur=p.eventIds||[];return{...p,eventIds:cur.includes(evId)?cur.filter(x=>x!==evId):[...cur,evId]};});}

  async function persistGuests(u){ setGuests(u); onPatch({guests:u}); await apiSaveNotes(boda.id,{...boda,guests:u,weddingEvents:wEvents}); }
  async function persistEvents(ev){ setWEvents(ev); onPatch({weddingEvents:ev}); await apiSaveNotes(boda.id,{...boda,guests,weddingEvents:ev}); }

  async function add(){
    if(!blank.name.trim()) return;
    setSaving(true);
    try{
      if(editId){ await persistGuests(guests.map(g=>g.id===editId?{...blank,id:editId}:g)); setEditId(null); }
      else { await persistGuests([...guests,{...blank,id:uid()}]); }
      setBlank({...BLANK,eventIds:wEvents.map(e=>e.id)}); setShow(false);
    }catch(e){alert("Error: "+e.message);} setSaving(false);
  }
  function startEdit(g){ setBlank({...BLANK,...g,eventIds:g.eventIds||(wEvents.filter(e=>g[e.id]!==false).map(e=>e.id))}); setEditId(g.id); setShow(true); }
  async function del(id){ try{await persistGuests(guests.filter(g=>g.id!==id));}catch{setGuests(guests);} }
  async function cycleRsvp(id){ const u=guests.map(g=>{if(g.id!==id)return g; const idx=(RSVP_STATES.indexOf(g.rsvp||"Pendiente")+1)%RSVP_STATES.length; return {...g,rsvp:RSVP_STATES[idx]};}); try{await persistGuests(u);}catch{setGuests(guests);} }

  async function addEvent(){ if(!newEvName.trim()) return; const ev={id:uid(),name:newEvName.trim()}; await persistEvents([...wEvents,ev]); setNewEvName(""); }
  async function delEvent(id){ await persistEvents(wEvents.filter(e=>e.id!==id)); }

  function printByEvent(evId){
    const ev=wEvents.find(e=>e.id===evId); if(!ev) return;
    const list=guests.filter(g=>gInEvent(g,evId));
    if(!list.length){alert(`Sin invitados para ${ev.name}`);return;}
    const confirmed=list.filter(g=>g.rsvp==="Confirmado").length;
    const w=window.open("","_blank","width=900,height=1000");
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Lista ${ev.name} — ${boda.clienteName}</title>
<style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:Arial,sans-serif;font-size:11px;color:#1a1814;padding:24px 28px}.title{text-align:center;font-weight:bold;font-size:13px;border:2px solid #1a1814;padding:8px;margin-bottom:6px;letter-spacing:.05em;text-transform:uppercase}.sub{text-align:center;font-size:11px;color:#666;margin-bottom:18px}table{width:100%;border-collapse:collapse}th{background:#1a0812;color:#c9a96e;padding:7px 8px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.08em}td{padding:6px 8px;border-bottom:1px solid #e5e7eb;font-size:11px}.rsvp-ok{color:#15803d;font-weight:600}.rsvp-no{color:#6b7280}.foot{font-size:9px;color:#aaa;margin-top:24px;text-align:right;border-top:1px solid #eee;padding-top:8px}@media print{@page{margin:10mm 12mm;size:A4 portrait}}</style></head><body>
<div class="title">LISTA DE INVITADOS — ${ev.name.toUpperCase()}</div>
<div class="sub">${boda.clienteName}${boda.weddingDate?" · "+boda.weddingDate:""} &nbsp;·&nbsp; ${list.length} invitados · ${confirmed} confirmados</div>
<table><thead><tr><th>#</th><th>Nombre</th><th>RSVP</th><th>Menú</th><th>Email / WhatsApp</th><th>Notas</th></tr></thead><tbody>
${list.map((g,i)=>`<tr><td>${i+1}</td><td>${g.name}</td><td class="${g.rsvp==="Confirmado"?"rsvp-ok":"rsvp-no"}">${g.rsvp||"Pendiente"}</td><td>${g.meal&&g.meal!=="Sin especificar"?g.meal:"–"}</td><td>${g.email||g.contact||""}</td><td>${g.notes||""}</td></tr>`).join("")}
</tbody></table>
<div class="foot">Two Travel &nbsp;·&nbsp; ${new Date().toLocaleDateString("es-CO")}</div>
<script>window.onload=()=>window.print();</script></body></html>`);
    w.document.close();
  }

  function printAllergies(){
    const list=guests.filter(g=>(g.notes&&g.notes.trim())||(g.meal&&g.meal!=="Sin especificar"));
    if(!list.length){alert("Sin restricciones dietéticas registradas.");return;}
    const w=window.open("","_blank","width=900,height=1000");
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Alergias Chef — ${boda.clienteName}</title>
<style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:Arial,sans-serif;font-size:11px;color:#1a1814;padding:24px 28px}.title{text-align:center;font-weight:bold;font-size:13px;border:2px solid #1a1814;padding:8px;margin-bottom:6px;letter-spacing:.05em;text-transform:uppercase}.sub{text-align:center;font-size:11px;color:#666;margin-bottom:18px}.note{background:#fffbeb;border:1px solid #fde68a;border-radius:6px;padding:8px 12px;margin-bottom:16px;font-size:10px;color:#92400e}table{width:100%;border-collapse:collapse}th{background:#1a0812;color:#c9a96e;padding:7px 8px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.08em}td{padding:6px 8px;border-bottom:1px solid #e5e7eb;font-size:11px;vertical-align:top}.name{font-weight:600}.meal-tag{display:inline-block;background:#fef3c7;color:#92400e;border:1px solid #fde68a;border-radius:99px;padding:2px 8px;font-size:10px}.foot{font-size:9px;color:#aaa;margin-top:24px;text-align:right;border-top:1px solid #eee;padding-top:8px}@media print{@page{margin:10mm 12mm;size:A4 portrait}}</style></head><body>
<div class="title">RESTRICCIONES DIETÉTICAS Y ALERGIAS</div>
<div class="sub">${boda.clienteName}${boda.weddingDate?" · "+boda.weddingDate:""} &nbsp;·&nbsp; ${list.length} personas con restricciones</div>
<div class="note">⚠️ Este listado es confidencial y de uso exclusivo para el equipo de cocina. Verificar con cada invitado ante la menor duda.</div>
<table><thead><tr><th>#</th><th>Invitado</th><th>Menú especial</th><th>Alergia / Restricción</th></tr></thead><tbody>
${list.map((g,i)=>`<tr><td>${i+1}</td><td class="name">${g.name}</td><td>${g.meal&&g.meal!=="Sin especificar"?`<span class="meal-tag">${g.meal}</span>`:"–"}</td><td>${(g.notes||"").replace(/&/g,"&amp;").replace(/\n/g,"<br/>")}</td></tr>`).join("")}
</tbody></table>
<div class="foot">Two Travel &nbsp;·&nbsp; ${new Date().toLocaleDateString("es-CO")} &nbsp;·&nbsp; CONFIDENCIAL — Solo cocina</div>
<script>window.onload=()=>window.print();</script></body></html>`);
    w.document.close();
  }

  function printAllGuests(){
    if(!guests.length){alert("Sin invitados.");return;}
    const confirmed=guests.filter(g=>g.rsvp==="Confirmado").length;
    const w=window.open("","_blank","width=900,height=1000");
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Lista completa — ${boda.clienteName}</title>
<style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:Arial,sans-serif;font-size:11px;color:#1a1814;padding:24px 28px}.title{text-align:center;font-weight:bold;font-size:13px;border:2px solid #1a1814;padding:8px;margin-bottom:6px;letter-spacing:.05em;text-transform:uppercase}.sub{text-align:center;font-size:11px;color:#666;margin-bottom:18px}table{width:100%;border-collapse:collapse}th{background:#1a0812;color:#c9a96e;padding:7px 8px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.08em}td{padding:6px 8px;border-bottom:1px solid #e5e7eb;font-size:11px}.rsvp-ok{color:#15803d;font-weight:600}.rsvp-no{color:#6b7280}.foot{font-size:9px;color:#aaa;margin-top:24px;text-align:right;border-top:1px solid #eee;padding-top:8px}@media print{@page{margin:10mm 12mm;size:A4 portrait}}</style></head><body>
<div class="title">LISTA COMPLETA DE INVITADOS</div>
<div class="sub">${boda.clienteName}${boda.weddingDate?" · "+boda.weddingDate:""} &nbsp;·&nbsp; ${guests.length} invitados · ${confirmed} confirmados</div>
<table><thead><tr><th>#</th><th>Nombre</th><th>RSVP</th><th>Menú</th><th>Mesa</th><th>Email / WhatsApp</th><th>Notas</th></tr></thead><tbody>
${guests.map((g,i)=>{
  const mesa=boda.seating?.find?.(t=>t.id===g.tableId);
  return `<tr><td>${i+1}</td><td>${g.name}</td><td class="${g.rsvp==="Confirmado"?"rsvp-ok":"rsvp-no"}">${g.rsvp||"Pendiente"}</td><td>${g.meal&&g.meal!=="Sin especificar"?g.meal:"–"}</td><td>${mesa?mesa.name:"–"}</td><td>${g.email||g.contact||""}</td><td>${g.notes||""}</td></tr>`;
}).join("")}
</tbody></table>
<div class="foot">Two Travel &nbsp;·&nbsp; ${new Date().toLocaleDateString("es-CO")}</div>
<script>window.onload=()=>window.print();</script></body></html>`);
    w.document.close();
  }

  /* Descarga la lista completa (no solo lo filtrado) como Excel */
  function downloadGuestsExcel(){
    if(!guests.length){alert("Sin invitados.");return;}
    const head=["#","N.º RSVP","Nombre","Rol","Grupo","Lista","Party","RSVP",...wEvents.map(e=>e.name),"Menú","Mesa","WhatsApp","Email","Dirección","Género","Acompañantes","Notas"];
    const rows=guests.map((g,i)=>{
      const mesa=(boda.seating||[]).find(t=>t.id===g.tableId);
      const comp=(g.companions||[]).map(c=>typeof c==="string"?c:(c&&(c.name||[c.firstName,c.lastName].filter(Boolean).join(" ")))||"").filter(Boolean).join(", ");
      const tel=g.contact?(String(g.contact).startsWith("+")?g.contact:`${g.phoneCode||""} ${g.contact}`.trim()):"";
      return [i+1,g.rsvpNumber||"",g.name||"",g.role||"",g.group||"",g.list||"",g.party||"",g.rsvp||"Pendiente",
        ...wEvents.map(e=>gInEvent(g,e.id)?"Sí":""),
        g.meal&&g.meal!=="Sin especificar"?g.meal:"",mesa?mesa.name:(g.table||""),tel,g.email||"",g.address||"",g.gender||"",comp,g.notes||""];
    });
    const widths=[5,9,28,12,20,7,18,13,...wEvents.map(()=>12),26,14,18,30,26,10,26,40];
    const safe=String(boda.clienteName||"boda").replace(/[^\p{L}\p{N}]+/gu," ").trim().replace(/ +/g,"_");
    downloadBlob(buildXlsx("Invitados",[head,...rows],widths),`Invitados_${safe}.xlsx`);
  }

  const rsvpUrl=`${window.location.origin}/?mode=bodas-rsvp&bodaId=${boda.id}`;
  const rsvpUrlEn=`${window.location.origin}/?mode=bodas-rsvp&bodaId=${boda.id}&lang=en`;
  function copyRsvp(which){ const url=which==="en"?rsvpUrlEn:rsvpUrl; navigator.clipboard.writeText(url).then(()=>{setCopied(which);setTimeout(()=>setCopied(false),2000);}); }

  const confirmed=guests.filter(g=>g.rsvp==="Confirmado").length;
  const pending=guests.filter(g=>g.rsvp==="Pendiente"||!g.rsvp).length;
  const noAsiste=guests.filter(g=>g.rsvp==="No asiste").length;
  const byEvent=filterEvent==="todos"?guests:guests.filter(g=>gInEvent(g,filterEvent));
  const groupNames=[...new Set(guests.map(g=>g.group).filter(Boolean))].sort();
  const hasWaitlist=guests.some(g=>g.list&&g.list!=="A");
  const visible=byEvent
    .filter(g=>filter==="todos"||(g.rsvp||"Pendiente")===filter)
    .filter(g=>filterGroup==="todos"||(filterGroup==="_none"?!g.group:g.group===filterGroup))
    .filter(g=>filterList==="todos"||(g.list||"A")===filterList);
  /* menús propios de la boda (ej. importados) además de los estándar */
  const mealOpts=[...new Set([...MEAL_OPTIONS,...guests.map(g=>g.meal).filter(Boolean)])];
  const mealSummary=mealOpts.filter(m=>m!=="Sin especificar").map(m=>({m,n:guests.filter(g=>g.rsvp==="Confirmado"&&g.meal===m).length})).filter(x=>x.n>0);

  const alertGuests=guests.filter(g=>g.notes&&g.notes.trim());

  return (
    <div>
      {/* Alertas / notas de invitados */}
      {alertGuests.length>0&&(
        <div style={{background:"#fffbeb",border:"1px solid #fde68a",borderRadius:10,padding:"10px 14px",marginBottom:12}}>
          <p style={{fontSize:11,fontWeight:700,color:"#92400e",margin:"0 0 8px",textTransform:"uppercase",letterSpacing:".06em"}}>⚠️ Alertas y notas ({alertGuests.length})</p>
          <div style={{display:"flex",flexDirection:"column",gap:5}}>
            {alertGuests.map(g=>(
              <div key={g.id} style={{display:"flex",alignItems:"flex-start",gap:8,fontSize:11}}>
                <span style={{fontWeight:600,color:"#78350f",flexShrink:0,minWidth:80,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{g.name}</span>
                <span style={{color:"#92400e",lineHeight:1.4}}>{g.notes}</span>
                {g.meal&&g.meal!=="Sin especificar"&&<span style={{marginLeft:"auto",flexShrink:0,fontSize:10,padding:"1px 7px",borderRadius:99,background:"#fef3c7",color:"#92400e",border:"1px solid #fde68a"}}>🍽 {g.meal}</span>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* RSVP links */}
      <div style={{background:"#f0fdf4",border:"1px solid #bbf7d0",borderRadius:10,padding:"10px 14px",marginBottom:12,display:"flex",flexDirection:"column",gap:8}}>
        <span style={{fontSize:11,color:"#15803d",fontWeight:600}}>🔗 Links RSVP para invitados</span>
        <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
          <span style={{fontSize:10,color:"#166534",fontWeight:600,minWidth:22}}>ES</span>
          <code style={{flex:1,fontSize:10,color:"#166534",background:"#dcfce7",padding:"3px 8px",borderRadius:6,wordBreak:"break-all"}}>{rsvpUrl}</code>
          <button onClick={()=>copyRsvp("es")} style={{background:"#15803d",color:"#fff",border:"none",borderRadius:8,padding:"5px 12px",fontSize:11,cursor:"pointer",fontFamily:"'Jost',sans-serif",flexShrink:0}}>{copied==="es"?"✓ Copiado":"Copiar"}</button>
        </div>
        <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
          <span style={{fontSize:10,color:"#166534",fontWeight:600,minWidth:22}}>EN</span>
          <code style={{flex:1,fontSize:10,color:"#166534",background:"#dcfce7",padding:"3px 8px",borderRadius:6,wordBreak:"break-all"}}>{rsvpUrlEn}</code>
          <button onClick={()=>copyRsvp("en")} style={{background:"#15803d",color:"#fff",border:"none",borderRadius:8,padding:"5px 12px",fontSize:11,cursor:"pointer",fontFamily:"'Jost',sans-serif",flexShrink:0}}>{copied==="en"?"✓ Copied":"Copy"}</button>
        </div>
      </div>

      {/* Header */}
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:10,flexWrap:"wrap",gap:8}}>
        <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
          <span style={{fontSize:11,fontWeight:700,color:R.text,background:R.cream,borderRadius:99,padding:"2px 10px",border:`1px solid ${R.border}`}}>{guests.length} total</span>
          {confirmed>0&&<span style={{fontSize:11,fontWeight:600,color:"#15803d",background:"#f0fdf4",borderRadius:99,padding:"2px 8px",border:"1px solid #bbf7d0"}}>✅ {confirmed}</span>}
          {pending>0&&<span style={{fontSize:11,fontWeight:600,color:"#c2410c",background:"#fff7ed",borderRadius:99,padding:"2px 8px",border:"1px solid #fed7aa"}}>⏳ {pending}</span>}
          {noAsiste>0&&<span style={{fontSize:11,color:"#64748b",background:"#f1f5f9",borderRadius:99,padding:"2px 8px",border:"1px solid #e2e8f0"}}>✕ {noAsiste}</span>}
        </div>
        <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
          {[["lista","☰"],["tabla","⊞"]].map(([v,ic])=>(
            <button key={v} onClick={()=>setView(v)} title={v==="lista"?"Vista lista":"Vista tabla"} style={{padding:"4px 10px",borderRadius:8,border:`1px solid ${view===v?R.accent:R.border}`,background:view===v?R.accent:"transparent",color:view===v?"#fff":R.muted,fontSize:13,cursor:"pointer"}}>{ic}</button>
          ))}
          <button onClick={downloadGuestsExcel} title="Descargar la lista completa de invitados en Excel" style={{padding:"4px 10px",borderRadius:8,border:`1px solid ${R.border}`,background:"transparent",color:R.muted,fontSize:11,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>⬇ Excel</button>
          <button onClick={()=>setShowEvents(v=>!v)} style={{padding:"4px 10px",borderRadius:8,border:`1px solid ${showEvents?R.gold:R.border}`,background:showEvents?R.gold:"transparent",color:showEvents?"#fff":R.muted,fontSize:11,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>⚙️ Eventos</button>
          <button onClick={()=>{setShow(v=>!v);setEditId(null);setBlank({...BLANK,eventIds:wEvents.map(e=>e.id)});}} style={{background:"transparent",color:R.accent,border:`1px solid ${R.border}`,borderRadius:8,padding:"5px 12px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>+ Invitado</button>
        </div>
      </div>

      {/* Event manager */}
      {showEvents&&(
        <div style={{background:R.light,border:`1px solid ${R.border}`,borderRadius:12,padding:14,marginBottom:14}}>
          <p style={{fontSize:11,fontWeight:700,color:R.muted,textTransform:"uppercase",letterSpacing:".06em",margin:"0 0 10px"}}>Eventos de la boda</p>
          <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:10}}>
            {wEvents.map(ev=>(
              <span key={ev.id} style={{display:"inline-flex",alignItems:"center",gap:6,background:R.white,border:`1px solid ${R.border}`,borderRadius:99,padding:"3px 10px",fontSize:11}}>
                {ev.name}
                <button onClick={()=>delEvent(ev.id)} style={{background:"none",border:"none",color:R.muted,cursor:"pointer",padding:0,lineHeight:1,fontSize:12}}>✕</button>
              </span>
            ))}
          </div>
          <div style={{display:"flex",gap:8}}>
            <input style={{...INP_SM,flex:1}} value={newEvName} onChange={e=>setNewEvName(e.target.value)} onKeyDown={e=>e.key==="Enter"&&addEvent()} placeholder="Nuevo evento (ej: Cena de práctica, Bote…)" />
            <button onClick={addEvent} disabled={!newEvName.trim()} style={{background:R.accent,color:"#fff",border:"none",borderRadius:8,padding:"5px 14px",fontSize:12,cursor:"pointer",opacity:!newEvName.trim()?.5:1,fontFamily:"'Jost',sans-serif"}}>Agregar</button>
          </div>
        </div>
      )}

      {/* Filters */}
      <div style={{display:"flex",gap:6,marginBottom:10,flexWrap:"wrap",alignItems:"center"}}>
        <div style={{display:"flex",gap:4,flexWrap:"wrap"}}>
          {["todos","Confirmado","Pendiente","No asiste"].map(f=>(
            <button key={f} onClick={()=>setFilter(f)} style={{padding:"3px 10px",borderRadius:2,border:`1px solid ${filter===f?R.accent:R.border}`,background:filter===f?R.accent:"transparent",color:filter===f?"#fff":R.muted,fontSize:11,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>
              {f==="todos"?"Todos":f}
            </button>
          ))}
        </div>
        <div style={{display:"flex",gap:4,flexWrap:"wrap",marginLeft:"auto",alignItems:"center"}}>
          {groupNames.length>0&&(
            <select value={filterGroup} onChange={e=>setFilterGroup(e.target.value)} style={{...INP_SM,height:28,fontSize:11}}>
              <option value="todos">Todos los grupos</option>
              {groupNames.map(n=><option key={n} value={n}>{n} ({guests.filter(g=>g.group===n).length})</option>)}
              <option value="_none">Sin grupo</option>
            </select>
          )}
          {hasWaitlist&&(
            <select value={filterList} onChange={e=>setFilterList(e.target.value)} style={{...INP_SM,height:28,fontSize:11}}>
              <option value="todos">Todas las listas</option>
              {GUEST_LISTS.map(([v,l])=><option key={v} value={v}>{l} ({guests.filter(g=>(g.list||"A")===v).length})</option>)}
            </select>
          )}
          {wEvents.length>0&&(
            <select value={filterEvent} onChange={e=>setFilterEvent(e.target.value)} style={{...INP_SM,height:28,fontSize:11}}>
              <option value="todos">Todos los eventos</option>
              {wEvents.map(ev=><option key={ev.id} value={ev.id}>{ev.name}</option>)}
            </select>
          )}
          {wEvents.map(ev=>(
            <button key={ev.id} onClick={()=>printByEvent(ev.id)} title={`PDF invitados: ${ev.name}`}
              style={{padding:"3px 9px",borderRadius:8,border:`1px solid ${R.border}`,background:R.white,color:R.muted,fontSize:10,cursor:"pointer",fontFamily:"'Jost',sans-serif",whiteSpace:"nowrap"}}>
              📄 {ev.name}
            </button>
          ))}
          <button onClick={printAllGuests} title="PDF lista completa"
            style={{padding:"3px 9px",borderRadius:8,border:`1px solid ${R.accent}`,background:R.white,color:R.accent,fontSize:10,cursor:"pointer",fontFamily:"'Jost',sans-serif",whiteSpace:"nowrap",fontWeight:600}}>
            📄 Lista completa
          </button>
          <button onClick={printAllergies} title="PDF de alergias y restricciones para el chef"
            style={{padding:"3px 9px",borderRadius:8,border:`1px solid #15803d`,background:R.white,color:"#15803d",fontSize:10,cursor:"pointer",fontFamily:"'Jost',sans-serif",whiteSpace:"nowrap",fontWeight:600}}>
            🌿 Chef
          </button>
        </div>
      </div>

      {/* Add/Edit form */}
      {show&&(
        <div style={{background:R.light,border:`1px solid ${R.border}`,borderRadius:12,padding:14,marginBottom:16}}>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:8}}>
            <input style={INP_SM} value={blank.name}    onChange={e=>setBlank(p=>({...p,name:e.target.value}))}    placeholder="Nombre del invitado *" />
            <select style={INP_SM} value={blank.gender||""} onChange={e=>setBlank(p=>({...p,gender:e.target.value}))}>
              <option value="">Género</option>
              <option value="Hombre">Hombre</option>
              <option value="Mujer">Mujer</option>
              <option value="No especificado">No especificado</option>
            </select>
            <div style={{display:"flex",gap:4}}>
              <select style={{...INP_SM,width:80,flex:"0 0 auto"}} value={blank.phoneCode||"+57"} onChange={e=>setBlank(p=>({...p,phoneCode:e.target.value}))}>
                {["+57","+1","+52","+34","+44","+55","+598","+593"].map(c=><option key={c}>{c}</option>)}
              </select>
              <input style={{...INP_SM,flex:1}} value={blank.contact||""} onChange={e=>setBlank(p=>({...p,contact:e.target.value}))} placeholder="WhatsApp" />
            </div>
            <input style={INP_SM} value={blank.email||""}   onChange={e=>setBlank(p=>({...p,email:e.target.value}))}   placeholder="Email" />
            {(boda.seating||[]).length>0?(
              <select style={INP_SM} value={blank.tableId||""} onChange={e=>setBlank(p=>({...p,tableId:e.target.value}))}>
                <option value="">Sin mesa</option>
                {(boda.seating||[]).map(t=><option key={t.id} value={t.id}>{t.name} ({t.seats} lugares)</option>)}
              </select>
            ):(
              <input style={INP_SM} value={blank.table||""} onChange={e=>setBlank(p=>({...p,table:e.target.value}))} placeholder="Mesa" />
            )}
            <select style={INP_SM} value={blank.rsvp} onChange={e=>setBlank(p=>({...p,rsvp:e.target.value}))}>{RSVP_STATES.map(s=><option key={s}>{s}</option>)}</select>
            <select style={INP_SM} value={blank.meal} onChange={e=>setBlank(p=>({...p,meal:e.target.value}))}>{mealOpts.map(m=><option key={m}>{m}</option>)}</select>
            <div>
              <input style={INP_SM} list="tt-guest-groups" value={blank.group||""} onChange={e=>setBlank(p=>({...p,group:e.target.value}))} placeholder="Grupo (ej. Familia de la novia)" />
              <datalist id="tt-guest-groups">{groupNames.map(n=><option key={n} value={n}/>)}</datalist>
            </div>
            <select style={INP_SM} value={blank.list||"A"} onChange={e=>setBlank(p=>({...p,list:e.target.value}))} title="Lista de invitados">{GUEST_LISTS.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select>
            <input style={INP_SM} value={blank.party||""} onChange={e=>setBlank(p=>({...p,party:e.target.value}))} placeholder="Invitación / familia (ej. Familia Pérez)" />
            <input style={INP_SM} value={blank.address||""} onChange={e=>setBlank(p=>({...p,address:e.target.value}))} placeholder="Dirección" />
            <div style={{gridColumn:"span 2"}}><input style={INP_SM} value={blank.notes||""} onChange={e=>setBlank(p=>({...p,notes:e.target.value}))} placeholder="Notas / restricciones" /></div>
            <div style={{gridColumn:"span 2"}}>
              <p style={{fontSize:10,color:R.muted,fontWeight:600,textTransform:"uppercase",letterSpacing:".06em",margin:"0 0 6px"}}>Acompañantes:</p>
              {(blank.companions||[]).map((c,ci)=>(
                <div key={ci} style={{display:"flex",gap:6,marginBottom:6,alignItems:"center"}}>
                  <input style={{...INP_SM,flex:2}} value={c.name||""} onChange={e=>{const u=[...(blank.companions||[])];u[ci]={...u[ci],name:e.target.value};setBlank(p=>({...p,companions:u}));}} placeholder="Nombre" />
                  <select style={{...INP_SM,flex:1}} value={c.gender||""} onChange={e=>{const u=[...(blank.companions||[])];u[ci]={...u[ci],gender:e.target.value};setBlank(p=>({...p,companions:u}));}}>
                    <option value="">Género</option><option>Hombre</option><option>Mujer</option><option>No especificado</option>
                  </select>
                  <select style={{...INP_SM,flex:1}} value={c.type||"Adulto"} onChange={e=>{const u=[...(blank.companions||[])];u[ci]={...u[ci],type:e.target.value};setBlank(p=>({...p,companions:u}));}}>
                    <option>Adulto</option><option>Niño</option><option>Niña</option>
                  </select>
                  <button type="button" onClick={()=>setBlank(p=>({...p,companions:(p.companions||[]).filter((_,i)=>i!==ci)}))} style={{background:"none",border:"none",color:R.muted,cursor:"pointer",fontSize:15,lineHeight:1,flexShrink:0}}>×</button>
                </div>
              ))}
              <button type="button" onClick={()=>setBlank(p=>({...p,companions:[...(p.companions||[]),{name:"",gender:"",type:"Adulto"}]}))}
                style={{fontSize:11,color:R.accent,background:"none",border:`1px dashed ${R.accent}`,borderRadius:6,padding:"3px 10px",cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>+ Acompañante</button>
            </div>
            <div style={{gridColumn:"span 2"}}>
              <p style={{fontSize:10,color:R.muted,fontWeight:600,textTransform:"uppercase",letterSpacing:".06em",margin:"0 0 6px"}}>Asistirá a:</p>
              <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
                {wEvents.map(ev=>{
                  const on=(blank.eventIds||[]).includes(ev.id);
                  return(<button key={ev.id} type="button" onClick={()=>toggleEvId(ev.id)}
                    style={{fontSize:11,padding:"3px 12px",borderRadius:99,border:`1px solid ${on?R.accent:R.border}`,background:on?R.accent:"transparent",color:on?"#fff":R.muted,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>
                    {ev.name}
                  </button>);
                })}
              </div>
            </div>
          </div>
          <div style={{display:"flex",gap:8}}>
            <button onClick={add} disabled={saving||!blank.name.trim()} style={{background:R.accent,color:"#fff",border:"none",borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",opacity:(saving||!blank.name.trim())?.5:1,fontFamily:"'Jost',sans-serif"}}>{saving?"...":(editId?"Guardar":"Agregar")}</button>
            <button onClick={()=>{setShow(false);setEditId(null);}} style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Cancelar</button>
          </div>
        </div>
      )}

      {/* Table view */}
      {view==="tabla"&&(
        <div>
          <div style={{overflowX:"auto",marginBottom:16}}>
            <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
              <thead>
                <tr style={{background:R.cream}}>
                  <th style={{textAlign:"left",padding:"8px 12px",borderBottom:`1px solid ${R.border}`,fontWeight:600,color:R.text,fontSize:11}}>Invitado</th>
                  {groupNames.length>0&&<th style={{textAlign:"left",padding:"8px 8px",borderBottom:`1px solid ${R.border}`,fontWeight:600,color:R.muted,fontSize:10}}>Grupo</th>}
                  {wEvents.map(ev=><th key={ev.id} style={{padding:"8px 8px",borderBottom:`1px solid ${R.border}`,fontWeight:600,color:R.muted,fontSize:10,textAlign:"center",whiteSpace:"nowrap"}}>{ev.name}</th>)}
                  <th style={{padding:"8px 8px",borderBottom:`1px solid ${R.border}`,fontWeight:600,color:R.muted,fontSize:10,textAlign:"center"}}>Menú</th>
                  <th style={{padding:"8px 8px",borderBottom:`1px solid ${R.border}`,fontWeight:600,color:R.muted,fontSize:10,textAlign:"center"}}>RSVP</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((g,i)=>{
                  const rs=RSVP_STYLE[g.rsvp||"Pendiente"];
                  return (
                    <tr key={g.id} style={{background:i%2===0?R.white:R.cream}}>
                      <td style={{padding:"7px 12px",borderBottom:`1px solid ${R.border}`,color:R.text,fontWeight:500}}>
                        {g.name}
                        {g.contact&&<div style={{fontSize:10,color:R.muted}}>{g.contact}</div>}
                        {g.email&&<div style={{fontSize:10,color:R.muted}}>{g.email}</div>}
                      </td>
                      {groupNames.length>0&&<td style={{padding:"7px 8px",borderBottom:`1px solid ${R.border}`,fontSize:11,color:R.muted}}>{g.group||"–"}{g.list&&g.list!=="A"?` · Espera ${g.list}`:""}</td>}
                      {wEvents.map(ev=>(
                        <td key={ev.id} style={{textAlign:"center",padding:"7px 8px",borderBottom:`1px solid ${R.border}`}}>
                          {gInEvent(g,ev.id)?<span style={{color:"#15803d",fontSize:13}}>✓</span>:<span style={{color:"#e2e8f0",fontSize:13}}>–</span>}
                        </td>
                      ))}
                      <td style={{textAlign:"center",padding:"7px 8px",borderBottom:`1px solid ${R.border}`,fontSize:11,color:R.muted}}>{g.meal&&g.meal!=="Sin especificar"?g.meal:"–"}</td>
                      <td style={{textAlign:"center",padding:"7px 8px",borderBottom:`1px solid ${R.border}`}}>
                        <button onClick={()=>cycleRsvp(g.id)} style={{fontSize:10,fontWeight:600,padding:"2px 8px",borderRadius:99,background:rs.bg,color:rs.color,border:"none",cursor:"pointer",whiteSpace:"nowrap",fontFamily:"'Jost',sans-serif"}}>{g.rsvp||"Pendiente"}</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {mealSummary.length>0&&(
            <div style={{background:R.cream,borderRadius:12,padding:"12px 16px",border:`1px solid ${R.border}`}}>
              <p style={{fontSize:11,fontWeight:700,color:R.muted,textTransform:"uppercase",letterSpacing:".06em",margin:"0 0 10px"}}>Resumen de menú (confirmados)</p>
              <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
                {mealSummary.map(({m,n})=>(
                  <div key={m} style={{background:R.white,borderRadius:8,padding:"6px 12px",border:`1px solid ${R.border}`,textAlign:"center"}}>
                    <p style={{fontSize:16,fontWeight:700,color:R.accent,margin:0}}>{n}</p>
                    <p style={{fontSize:10,color:R.muted,margin:"2px 0 0"}}>{m}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* List view */}
      {view==="lista"&&(
        <>
          {visible.length===0&&!show&&<p style={{fontSize:12,color:R.muted,fontStyle:"italic",padding:"8px 0"}}>{guests.length===0?"Sin invitados. Agrega el primero arriba.":"Sin invitados con ese filtro."}</p>}
          <div style={{display:"flex",flexDirection:"column",gap:6}}>
            {visible.map(g=>{
              const rs=RSVP_STYLE[g.rsvp||"Pendiente"]||RSVP_STYLE["Pendiente"];
              return (
                <div key={g.id} style={{border:`1px solid ${R.border}`,borderRadius:10,padding:"10px 14px",background:R.white,display:"flex",alignItems:"center",gap:10}}>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
                      <span style={{fontSize:13,fontWeight:500,color:R.text}}>{g.name}</span>
                      {g.meal&&g.meal!=="Sin especificar"&&<span style={{fontSize:10,padding:"1px 7px",borderRadius:99,background:"#fffbeb",color:"#92400e"}}>🍽 {g.meal}</span>}
                      {g.group&&<span style={{fontSize:10,padding:"1px 7px",borderRadius:99,background:"#eef2ff",color:"#4338ca"}}>{g.group}</span>}
                      {g.list&&g.list!=="A"&&<span style={{fontSize:10,padding:"1px 7px",borderRadius:99,background:"#f1f5f9",color:"#475569"}}>Espera {g.list}</span>}
                      <div style={{display:"flex",gap:3,flexWrap:"wrap"}}>
                        {wEvents.filter(ev=>gInEvent(g,ev.id)).map(ev=><span key={ev.id} style={{fontSize:9,padding:"1px 6px",borderRadius:99,background:R.light,color:R.accent}}>{ev.name}</span>)}
                      </div>
                    </div>
                    {(g.notes||g.contact||g.email||g.party||g.address)&&<p style={{fontSize:11,color:R.muted,margin:"2px 0 0"}}>{[g.party,g.contact,g.email,g.address,g.notes].filter(Boolean).join(" · ")}</p>}
                  </div>
                  <button onClick={()=>cycleRsvp(g.id)} style={{fontSize:11,fontWeight:600,padding:"3px 10px",borderRadius:99,background:rs.bg,color:rs.color,border:"none",cursor:"pointer",whiteSpace:"nowrap",flexShrink:0,fontFamily:"'Jost',sans-serif"}}>{g.rsvp||"Pendiente"}</button>
                  <button onClick={()=>startEdit(g)} style={{color:R.muted,background:"none",border:"none",cursor:"pointer",fontSize:12,flexShrink:0}}>✏️</button>
                  <button onClick={()=>del(g.id)} style={{color:R.border,background:"none",border:"none",cursor:"pointer",fontSize:13,flexShrink:0}}>✕</button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

// ─── PRESUPUESTO + PAGOS ──────────────────────────────────────────────────────
const BUDGET_CATS = [
  "Lugar / Venue","Catering / Banquete","Fotografía","Video",
  "Decoración","Flores","DJ / Música en vivo","Vestido / Vestimenta",
  "Invitaciones / Papelería","Pastel / Postres","Cabello y Maquillaje",
  "Transporte","Coordinación","Luna de Miel","Otro",
];
const B_STATUS       = ["Pendiente","Anticipo","Parcial","Pagado"];
const B_STATUS_STYLE = {
  "Pendiente":{bg:"#fef3c7",color:"#92400e"},
  "Anticipo": {bg:"#eff6ff",color:"#1d4ed8"},
  "Parcial":  {bg:"#f5f3ff",color:"#6d28d9"},
  "Pagado":   {bg:"#dcfce7",color:"#166534"},
};
const PAY_TYPES   = ["Anticipo","Abono","Saldo final","Devolución","Otro"];
const PAY_METHODS = ["Transferencia","Efectivo","Tarjeta","Nequi/Daviplata","PayPal","Otro"];

function PresupuestoTab({ boda, onPatch }) {
  const [items,  setItems]  = useState(boda.budgetItems || []);
  const [show,   setShow]   = useState(false);
  const [saving, setSaving] = useState(false);
  const [editId, setEditId] = useState(null);
  const [blank,  setBlank]  = useState({ category:BUDGET_CATS[0], budgetAmount:"", actualCost:"", supplier:"", paymentStatus:"Pendiente", paymentDate:"", notes:"" });

  async function persist(u) { setItems(u); onPatch({ budgetItems:u }); await apiSaveNotes(boda.id,{...boda,budgetItems:u}); }
  async function add() {
    setSaving(true);
    try {
      if (editId) { await persist(items.map(it=>it.id===editId?{...blank,id:editId}:it)); }
      else        { await persist([...items,{...blank,id:uid()}]); }
      setBlank({category:BUDGET_CATS[0],budgetAmount:"",actualCost:"",supplier:"",paymentStatus:"Pendiente",paymentDate:"",notes:""});
      setShow(false); setEditId(null);
    } catch(e){alert("Error: "+e.message);} setSaving(false);
  }
  function startEdit(it){ setBlank({...it}); setEditId(it.id); setShow(true); }
  async function del(id){ try{await persist(items.filter(it=>it.id!==id));}catch{setItems(items);} }
  async function cycleStatus(id){ const u=items.map(it=>{if(it.id!==id)return it; const idx=(B_STATUS.indexOf(it.paymentStatus||"Pendiente")+1)%B_STATUS.length; return{...it,paymentStatus:B_STATUS[idx]};}); try{await persist(u);}catch{setItems(items);} }

  const num = s=>parseFloat(String(s||"").replace(/,/g,"."))||0;
  const totalBudget=items.reduce((s,it)=>s+num(it.budgetAmount),0);
  const totalActual=items.reduce((s,it)=>s+num(it.actualCost),0);
  const diff=totalBudget-totalActual;
  const pctUsed=totalBudget>0?Math.min(100,(totalActual/totalBudget)*100):0;

  return (
    <div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:8,marginBottom:16}}>
        {[{label:"Presupuesto",n:`$${fmt$(totalBudget)}`,color:R.accent},{label:"Gasto real",n:`$${fmt$(totalActual)}`,color:"#1d4ed8"},{label:diff>=0?"Disponible":"Excedido",n:`$${fmt$(Math.abs(diff))}`,color:diff>=0?"#166534":"#dc2626"}].map(s=>(
          <div key={s.label} style={{textAlign:"center",background:R.cream,borderRadius:10,padding:"10px 8px",border:`1px solid ${R.border}`}}>
            <p style={{fontSize:18,fontWeight:700,color:s.color,margin:0,fontVariantNumeric:"tabular-nums"}}>{s.n}</p>
            <p style={{fontSize:10,color:R.muted,margin:"2px 0 0"}}>{s.label}</p>
          </div>
        ))}
      </div>
      {totalBudget>0&&(
        <div style={{marginBottom:16}}>
          <div style={{height:6,background:R.light,borderRadius:99,overflow:"hidden"}}>
            <div style={{height:"100%",width:`${pctUsed}%`,background:pctUsed>=100?"#dc2626":pctUsed>=80?"#f59e0b":R.accent,borderRadius:99,transition:"width .3s"}} />
          </div>
          <p style={{fontSize:10,color:R.muted,margin:"3px 0 0",textAlign:"right"}}>{pctUsed.toFixed(0)}% del presupuesto</p>
        </div>
      )}
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
        <span style={{fontSize:11,fontWeight:600,color:R.muted,textTransform:"uppercase",letterSpacing:".06em"}}>{items.length} categoría{items.length!==1?"s":""}</span>
        <button onClick={()=>{setBlank({category:BUDGET_CATS[0],budgetAmount:"",actualCost:"",supplier:"",paymentStatus:"Pendiente",notes:""});setEditId(null);setShow(v=>!v);}} style={{background:"transparent",color:R.accent,border:`1px solid ${R.border}`,borderRadius:8,padding:"5px 12px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>+ Agregar</button>
      </div>
      {show&&(
        <div style={{background:R.light,border:`1px solid ${R.border}`,borderRadius:12,padding:14,marginBottom:16}}>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:8}}>
            <select style={INP_SM} value={blank.category} onChange={e=>setBlank(p=>({...p,category:e.target.value}))}>{BUDGET_CATS.map(c=><option key={c}>{c}</option>)}</select>
            <select style={INP_SM} value={blank.paymentStatus} onChange={e=>setBlank(p=>({...p,paymentStatus:e.target.value}))}>{B_STATUS.map(s=><option key={s}>{s}</option>)}</select>
            <input style={INP_SM} type="number" value={blank.budgetAmount} onChange={e=>setBlank(p=>({...p,budgetAmount:e.target.value}))} placeholder="Presupuesto USD" />
            <input style={INP_SM} type="number" value={blank.actualCost}   onChange={e=>setBlank(p=>({...p,actualCost:e.target.value}))}   placeholder="Costo real USD" />
            <input style={INP_SM} value={blank.supplier} onChange={e=>setBlank(p=>({...p,supplier:e.target.value}))} placeholder="Proveedor" />
            <input type="date" style={INP_SM} value={blank.paymentDate} onChange={e=>setBlank(p=>({...p,paymentDate:e.target.value}))} title="Fecha de pago acordada" />
            <div style={{gridColumn:"span 2"}}><input style={INP_SM} value={blank.notes} onChange={e=>setBlank(p=>({...p,notes:e.target.value}))} placeholder="Notas" /></div>
          </div>
          <div style={{display:"flex",gap:8}}>
            <button onClick={add} disabled={saving} style={{background:R.accent,color:"#fff",border:"none",borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",opacity:saving?.5:1,fontFamily:"'Jost',sans-serif"}}>{saving?"...":editId?"Guardar":"Agregar"}</button>
            <button onClick={()=>{setShow(false);setEditId(null);}} style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Cancelar</button>
          </div>
        </div>
      )}
      {items.length===0&&!show&&<p style={{fontSize:12,color:R.muted,fontStyle:"italic",padding:"8px 0"}}>Sin categorías. Agrega la primera arriba.</p>}
      <div style={{display:"flex",flexDirection:"column",gap:8}}>
        {items.map(it=>{
          const st=B_STATUS_STYLE[it.paymentStatus||"Pendiente"]||B_STATUS_STYLE["Pendiente"];
          const b=num(it.budgetAmount), a=num(it.actualCost);
          const pct=b>0?Math.min(100,(a/b)*100):0;
          return (
            <div key={it.id} style={{border:`1px solid ${R.border}`,borderRadius:12,padding:"12px 14px",background:R.white}}>
              <div style={{display:"flex",alignItems:"flex-start",gap:10}}>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap",marginBottom:4}}>
                    <span style={{fontSize:13,fontWeight:600,color:R.text}}>{it.category}</span>
                    {it.supplier&&<span style={{fontSize:11,color:R.muted}}>{it.supplier}</span>}
                  </div>
                  <div style={{display:"flex",gap:16,fontSize:12,color:R.text2,marginBottom:b>0?8:0,flexWrap:"wrap"}}>
                    {b>0&&<span>💰 Ppto: <strong>${fmt$(b)}</strong></span>}
                    {a>0&&<span>🧾 Real: <strong>${fmt$(a)}</strong></span>}
                    {b>0&&a>0&&<span style={{color:a<=b?"#166534":"#dc2626"}}>{a<=b?`✅ $${fmt$(b-a)} libre`:`⚠️ $${fmt$(a-b)} extra`}</span>}
                    {it.paymentDate&&<span style={{color:R.muted}}>📅 {it.paymentDate}</span>}
                  </div>
                  {b>0&&<div style={{height:4,background:R.light,borderRadius:99,overflow:"hidden"}}><div style={{height:"100%",width:`${pct}%`,background:pct>=100?"#dc2626":pct>=80?"#f59e0b":"#22c55e",borderRadius:99}} /></div>}
                  {it.notes&&<p style={{fontSize:11,color:R.muted,margin:"4px 0 0"}}>{it.notes}</p>}
                </div>
                <div style={{display:"flex",flexDirection:"column",gap:4,alignItems:"flex-end",flexShrink:0}}>
                  <button onClick={()=>cycleStatus(it.id)} style={{fontSize:11,fontWeight:600,padding:"3px 10px",borderRadius:99,background:st.bg,color:st.color,border:"none",cursor:"pointer",whiteSpace:"nowrap",fontFamily:"'Jost',sans-serif"}}>{it.paymentStatus||"Pendiente"}</button>
                  <div style={{display:"flex",gap:4}}>
                    <button onClick={()=>startEdit(it)} style={{color:R.muted,background:"none",border:"none",cursor:"pointer",fontSize:12}}>✏️</button>
                    <button onClick={()=>del(it.id)}    style={{color:R.border,background:"none",border:"none",cursor:"pointer",fontSize:12}}>✕</button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PagosTab({ boda, onPatch }) {
  const [payments, setPayments] = useState(boda.payments || []);
  const [show,   setShow]   = useState(false);
  const [saving, setSaving] = useState(false);
  const [editId, setEditId] = useState(null);
  const [blank,  setBlank]  = useState({ concept:"", amount:"", type:"Anticipo", method:"Transferencia", date:"", supplier:"", notes:"", received:true });

  async function persist(u){ setPayments(u); onPatch({payments:u}); await apiSaveNotes(boda.id,{...boda,payments:u}); }
  async function add(){
    if(!blank.concept.trim()||!blank.amount) return;
    setSaving(true);
    try {
      if(editId){ await persist(payments.map(p=>p.id===editId?{...blank,id:editId}:p)); }
      else      { await persist([...payments,{...blank,id:uid()}]); }
      setBlank({concept:"",amount:"",type:"Anticipo",method:"Transferencia",date:"",supplier:"",notes:"",received:true});
      setShow(false); setEditId(null);
    } catch(e){alert("Error: "+e.message);} setSaving(false);
  }
  function startEdit(p){ setBlank({...p}); setEditId(p.id); setShow(true); }
  async function del(id){ try{await persist(payments.filter(p=>p.id!==id));}catch{setPayments(payments);} }
  async function toggleReceived(id){ const u=payments.map(p=>p.id===id?{...p,received:!p.received}:p); try{await persist(u);}catch{setPayments(payments);} }

  const num = s=>parseFloat(String(s||"").replace(/,/g,"."))||0;
  const totalIn  = payments.filter(p=>p.received&&p.type!=="Devolución").reduce((s,p)=>s+num(p.amount),0);
  const totalOut = payments.filter(p=>p.received&&p.type==="Devolución").reduce((s,p)=>s+num(p.amount),0);
  const pending  = payments.filter(p=>!p.received).reduce((s,p)=>s+num(p.amount),0);

  return (
    <div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:8,marginBottom:16}}>
        {[{label:"Recibido",n:`$${fmt$(totalIn)}`,color:"#166534"},{label:"Pendiente",n:`$${fmt$(pending)}`,color:"#92400e"},{label:"Devoluciones",n:`$${fmt$(totalOut)}`,color:"#dc2626"}].map(s=>(
          <div key={s.label} style={{textAlign:"center",background:R.cream,borderRadius:10,padding:"10px 8px",border:`1px solid ${R.border}`}}>
            <p style={{fontSize:18,fontWeight:700,color:s.color,margin:0,fontVariantNumeric:"tabular-nums"}}>{s.n}</p>
            <p style={{fontSize:10,color:R.muted,margin:"2px 0 0"}}>{s.label}</p>
          </div>
        ))}
      </div>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
        <span style={{fontSize:11,fontWeight:600,color:R.muted,textTransform:"uppercase",letterSpacing:".06em"}}>{payments.length} pago{payments.length!==1?"s":""}</span>
        <button onClick={()=>{setBlank({concept:"",amount:"",type:"Anticipo",method:"Transferencia",date:"",supplier:"",notes:"",received:true});setEditId(null);setShow(v=>!v);}} style={{background:"transparent",color:R.accent,border:`1px solid ${R.border}`,borderRadius:8,padding:"5px 12px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>+ Registrar</button>
      </div>
      {show&&(
        <div style={{background:R.light,border:`1px solid ${R.border}`,borderRadius:12,padding:14,marginBottom:16}}>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:8}}>
            <input style={{...INP_SM,gridColumn:"span 2"}} value={blank.concept} onChange={e=>setBlank(p=>({...p,concept:e.target.value}))} placeholder="Concepto *" />
            <input style={INP_SM} type="number" value={blank.amount} onChange={e=>setBlank(p=>({...p,amount:e.target.value}))} placeholder="Monto USD *" />
            <select style={INP_SM} value={blank.type}   onChange={e=>setBlank(p=>({...p,type:e.target.value}))}>{PAY_TYPES.map(t=><option key={t}>{t}</option>)}</select>
            <select style={INP_SM} value={blank.method} onChange={e=>setBlank(p=>({...p,method:e.target.value}))}>{PAY_METHODS.map(m=><option key={m}>{m}</option>)}</select>
            <input style={INP_SM} type="date" value={blank.date} onChange={e=>setBlank(p=>({...p,date:e.target.value}))} />
            <input style={INP_SM} value={blank.supplier} onChange={e=>setBlank(p=>({...p,supplier:e.target.value}))} placeholder="Proveedor / Cliente" />
            <input style={INP_SM} value={blank.notes}    onChange={e=>setBlank(p=>({...p,notes:e.target.value}))}    placeholder="Notas" />
            <label style={{display:"flex",alignItems:"center",gap:6,fontSize:12,color:R.muted,cursor:"pointer"}}><input type="checkbox" checked={blank.received} onChange={e=>setBlank(p=>({...p,received:e.target.checked}))} /> Confirmado / recibido</label>
          </div>
          <div style={{display:"flex",gap:8}}>
            <button onClick={add} disabled={saving||!blank.concept.trim()||!blank.amount} style={{background:R.accent,color:"#fff",border:"none",borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",opacity:(saving||!blank.concept.trim()||!blank.amount)?.5:1,fontFamily:"'Jost',sans-serif"}}>{saving?"...":editId?"Guardar":"Registrar"}</button>
            <button onClick={()=>{setShow(false);setEditId(null);}} style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Cancelar</button>
          </div>
        </div>
      )}
      {payments.length===0&&!show&&<p style={{fontSize:12,color:R.muted,fontStyle:"italic",padding:"8px 0"}}>Sin pagos registrados. Agrega el primero arriba.</p>}
      <div style={{display:"flex",flexDirection:"column",gap:6}}>
        {[...payments].sort((a,b)=>(b.date||"").localeCompare(a.date||"")).map(p=>{
          const amt=num(p.amount);
          return (
            <div key={p.id} style={{border:`1px solid ${R.border}`,borderRadius:10,padding:"10px 14px",background:R.white,display:"flex",alignItems:"center",gap:10,opacity:p.received?1:.7}}>
              <div style={{flex:1,minWidth:0}}>
                <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
                  <span style={{fontSize:13,fontWeight:600,color:R.text}}>{p.concept}</span>
                  <span style={{fontSize:11,padding:"1px 7px",borderRadius:99,background:R.light,color:R.muted}}>{p.type}</span>
                  {p.supplier&&<span style={{fontSize:11,color:R.muted}}>{p.supplier}</span>}
                </div>
                <div style={{display:"flex",gap:12,fontSize:11,color:R.muted,marginTop:2,flexWrap:"wrap"}}>
                  {p.date&&<span>📅 {fmtDate(p.date)}</span>}
                  {p.method&&<span>💳 {p.method}</span>}
                  {p.notes&&<span>{p.notes}</span>}
                </div>
              </div>
              <span style={{fontSize:14,fontWeight:700,color:p.type==="Devolución"?"#dc2626":"#166534",fontVariantNumeric:"tabular-nums",flexShrink:0}}>{p.type==="Devolución"?"-":"+"} ${fmt$(amt)}</span>
              <button onClick={()=>toggleReceived(p.id)} title={p.received?"Confirmado":"Pendiente"} style={{fontSize:14,background:"none",border:"none",cursor:"pointer",flexShrink:0,opacity:p.received?1:.35}}>✅</button>
              <button onClick={()=>startEdit(p)}  style={{color:R.muted, background:"none",border:"none",cursor:"pointer",fontSize:12,flexShrink:0}}>✏️</button>
              <button onClick={()=>del(p.id)}     style={{color:R.border,background:"none",border:"none",cursor:"pointer",fontSize:13,flexShrink:0}}>✕</button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── DESIGN STUDIO ───────────────────────────────────────────────────────────
const STUDIO_CATS=["Fotografía","Video","Flores","Decoración","Venue","Planos / Layout","Catering","Música","Iluminación","Papelería","Vestido","Inspiración","Otro"];

function DesignStudioTab({ boda, onPatch }) {
  const [items,setItems]=useState(boda.studio||[]);
  const [show,setShow]=useState(false);
  const [saving,setSaving]=useState(false);
  const [editId,setEditId]=useState(null);
  const [filter,setFilter]=useState("todos");
  const BLANK={title:"",category:STUDIO_CATS[0],url:"",notes:""};
  const [blank,setBlank]=useState(BLANK);

  async function persist(u){ setItems(u); onPatch({studio:u}); await apiSaveNotes(boda.id,{...boda,studio:u}); }
  async function add(){
    if(!blank.title.trim()) return;
    setSaving(true);
    try{
      if(editId){ await persist(items.map(it=>it.id===editId?{...blank,id:editId}:it)); setEditId(null); }
      else { await persist([...items,{...blank,id:uid()}]); }
      setBlank(BLANK); setShow(false);
    }catch(e){alert("Error: "+e.message);} setSaving(false);
  }
  function startEdit(it){ setBlank({...BLANK,...it}); setEditId(it.id); setShow(true); }
  async function del(id){ try{await persist(items.filter(it=>it.id!==id));}catch{setItems(items);} }

  const visible=filter==="todos"?items:items.filter(it=>it.category===filter);
  const cats=[...new Set(items.map(it=>it.category))];

  function isImage(url){ return /\.(jpg|jpeg|png|gif|webp|avif|svg)(\?|$)/i.test(url)||url.includes("drive.google.com/uc")||url.includes("lh3.googleusercontent"); }

  return (
    <div>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12,flexWrap:"wrap",gap:8}}>
        <span style={{fontSize:11,fontWeight:600,color:R.muted,textTransform:"uppercase",letterSpacing:".06em"}}>{items.length} referencia{items.length!==1?"s":""}</span>
        <button onClick={()=>{setShow(v=>!v);setEditId(null);setBlank(BLANK);}} style={{background:"transparent",color:R.accent,border:`1px solid ${R.border}`,borderRadius:8,padding:"5px 12px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>+ Agregar</button>
      </div>
      {cats.length>0&&(
        <div style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:12}}>
          {["todos",...cats].map(c=>(
            <button key={c} onClick={()=>setFilter(c)} style={{padding:"3px 10px",borderRadius:2,border:`1px solid ${filter===c?R.accent:R.border}`,background:filter===c?R.accent:"transparent",color:filter===c?"#fff":R.muted,fontSize:11,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>
              {c==="todos"?"Todos":c}
            </button>
          ))}
        </div>
      )}
      {show&&(
        <div style={{background:R.light,border:`1px solid ${R.border}`,borderRadius:12,padding:14,marginBottom:16}}>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:8}}>
            <input style={INP_SM} value={blank.title}    onChange={e=>setBlank(p=>({...p,title:e.target.value}))}    placeholder="Título / nombre *" />
            <select style={INP_SM} value={blank.category} onChange={e=>setBlank(p=>({...p,category:e.target.value}))}>{STUDIO_CATS.map(c=><option key={c}>{c}</option>)}</select>
            <div style={{gridColumn:"span 2"}}><input style={INP_SM} value={blank.url} onChange={e=>setBlank(p=>({...p,url:e.target.value}))} placeholder="URL (imagen, Pinterest, Drive, PDF...)" /></div>
            <div style={{gridColumn:"span 2"}}><input style={INP_SM} value={blank.notes} onChange={e=>setBlank(p=>({...p,notes:e.target.value}))} placeholder="Notas / descripción" /></div>
          </div>
          <div style={{display:"flex",gap:8}}>
            <button onClick={add} disabled={saving||!blank.title.trim()} style={{background:R.accent,color:"#fff",border:"none",borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",opacity:(saving||!blank.title.trim())?.5:1,fontFamily:"'Jost',sans-serif"}}>{saving?"...":(editId?"Guardar":"Agregar")}</button>
            <button onClick={()=>{setShow(false);setEditId(null);}} style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Cancelar</button>
          </div>
        </div>
      )}
      {visible.length===0&&!show&&<p style={{fontSize:12,color:R.muted,fontStyle:"italic",padding:"8px 0"}}>{items.length===0?"Sin referencias aún. Agrega fotos, links de Pinterest, PDFs de proveedores...":"Sin items en esta categoría."}</p>}
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(200px,1fr))",gap:12}}>
        {visible.map(it=>(
          <div key={it.id} style={{background:R.white,border:`1px solid ${R.border}`,borderRadius:14,overflow:"hidden",position:"relative"}}>
            {/* Preview */}
            {it.url&&isImage(it.url)?(
              <div style={{height:140,overflow:"hidden",background:R.cream,position:"relative"}}>
                <img src={it.url} alt={it.title} style={{width:"100%",height:"100%",objectFit:"cover",display:"block"}} onError={e=>{e.target.parentElement.innerHTML='<div style="display:flex;align-items:center;justify-content:center;height:100%;font-size:28px;">🖼</div>';}} />
              </div>
            ):it.url?(
              <div style={{height:80,background:`linear-gradient(135deg,${R.dark},${R.mid})`,display:"flex",alignItems:"center",justifyContent:"center"}}>
                <a href={it.url} target="_blank" rel="noreferrer" onClick={e=>e.stopPropagation()} style={{color:R.gold,fontSize:12,fontFamily:"'Jost',sans-serif",textDecoration:"none",display:"flex",alignItems:"center",gap:6}}>
                  <span style={{fontSize:20}}>{it.url.includes("pdf")?"📄":"🔗"}</span> Ver enlace →
                </a>
              </div>
            ):(
              <div style={{height:80,background:R.light,display:"flex",alignItems:"center",justifyContent:"center",fontSize:24}}>✨</div>
            )}
            <div style={{padding:"10px 12px"}}>
              <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:6}}>
                <div style={{flex:1,minWidth:0}}>
                  <p style={{fontSize:13,fontWeight:600,color:R.text,margin:"0 0 2px",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{it.title}</p>
                  <span style={{fontSize:10,padding:"1px 7px",borderRadius:99,background:R.light,color:R.accent,fontWeight:600}}>{it.category}</span>
                  {it.notes&&<p style={{fontSize:11,color:R.muted,margin:"4px 0 0"}}>{it.notes}</p>}
                </div>
                <div style={{display:"flex",flexDirection:"column",gap:2,flexShrink:0}}>
                  {it.url&&<a href={it.url} target="_blank" rel="noreferrer" style={{color:R.muted,fontSize:12,textDecoration:"none"}} title="Abrir link">↗</a>}
                  <button onClick={()=>startEdit(it)} style={{color:R.muted,background:"none",border:"none",cursor:"pointer",fontSize:11,padding:0}}>✏️</button>
                  <button onClick={()=>del(it.id)} style={{color:R.border,background:"none",border:"none",cursor:"pointer",fontSize:12,padding:0}}>✕</button>
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── MESAS / SEATING ─────────────────────────────────────────────────────────
const TABLE_SHAPES=["Redonda","Rectangular","Cuadrada","Imperial"];
const ELEMENT_TYPES=[{v:"mesa",l:"Mesa"},{v:"decoracion",l:"Decoración"},{v:"arco",l:"Arco/Huppa"},{v:"musico",l:"Músico"},{v:"planta",l:"Planta"},{v:"puerta",l:"Puerta"},{v:"dj",l:"DJ Booth"},{v:"barra",l:"Barra"},{v:"pista",l:"Pista de baile"},{v:"otro",l:"Otro"}];
const ELEMENT_ICONS={decoracion:"🌸",dj:"🎧",barra:"🍸",pista:"💃",otro:"📦"};

/* Mini SVG preview for library items — fixed 44×34 viewport */
function LibIcon({r}){
  const W=44, H=34, gold=R.gold, accent=R.accent;
  const type=r.elType||(r.shape==="Redonda"?"redonda":"rect");
  if(type==="redonda"){
    const cr=Math.min(W,H)*0.3; const sr=2.5; const Rc=cr+sr+2; const n=r.seats||8;
    return(<svg width={W} height={H} style={{display:"block",overflow:"visible"}}>
      {Array.from({length:n},(_,i)=>{const a=(i/n)*Math.PI*2-Math.PI/2;return <circle key={i} cx={W/2+Rc*Math.cos(a)} cy={H/2+Rc*Math.sin(a)} r={sr} fill="#d1d5db"/>;})}
      <circle cx={W/2} cy={H/2} r={cr} fill="rgba(201,169,110,.12)" stroke={accent} strokeWidth={1.5}/>
    </svg>);
  }
  if(type==="rect"){
    const rw=W-10, rh=H-14; const rx=(W-rw)/2, ry=(H-rh)/2;
    const nt=Math.max(2,Math.round(rw/9)), nb=nt;
    return(<svg width={W} height={H} style={{display:"block",overflow:"visible"}}>
      {Array.from({length:nt},(_,i)=><circle key={`t${i}`} cx={rx+rw*(i+0.5)/nt} cy={ry-4} r={2.5} fill="#d1d5db"/>)}
      {Array.from({length:nb},(_,i)=><circle key={`b${i}`} cx={rx+rw*(i+0.5)/nb} cy={ry+rh+4} r={2.5} fill="#d1d5db"/>)}
      <rect x={rx} y={ry} width={rw} height={rh} rx={2} fill="rgba(201,169,110,.12)" stroke={accent} strokeWidth={1.5}/>
    </svg>);
  }
  if(type==="silla"){
    return(<svg width={W} height={H} style={{display:"block",overflow:"visible"}}>
      <rect x={W*0.12} y={H*0.3} width={W*0.76} height={H*0.52} rx={3} fill="#d4b896" stroke={accent} strokeWidth={1.2}/>
      <rect x={W*0.22} y={H*0.14} width={W*0.56} height={H*0.19} rx={2} fill="#b8956e" stroke={accent} strokeWidth={0.8}/>
    </svg>);
  }
  if(type==="dj"){
    return(<svg width={W} height={H} style={{display:"block",overflow:"visible"}}>
      <path d={`M${W*0.1},${H*0.08} L${W*0.9},${H*0.08} L${W},${H*0.92} L0,${H*0.92} Z`} fill="#1a0812" stroke={gold} strokeWidth={1.2}/>
      <circle cx={W*0.3} cy={H*0.68} r={W*0.12} fill="#111" stroke={gold} strokeWidth={0.8}/>
      <circle cx={W*0.7} cy={H*0.68} r={W*0.12} fill="#111" stroke={gold} strokeWidth={0.8}/>
      <circle cx={W*0.3} cy={H*0.68} r={W*0.03} fill={gold}/>
      <circle cx={W*0.7} cy={H*0.68} r={W*0.03} fill={gold}/>
    </svg>);
  }
  if(type==="barra"){
    return(<svg width={W} height={H} style={{display:"block",overflow:"visible"}}>
      <rect x={1} y={H*0.28} width={W-2} height={H*0.44} rx={3} fill="#1a0812" stroke={gold} strokeWidth={1}/>
      {[0.22,0.42,0.62,0.82].map((p,i)=><rect key={i} x={W*p-3} y={H*0.33} width={6} height={H*0.32} rx={2} fill={["#c9a96e","#2d5016","#6b1a2e","#c9a96e"][i]}/>)}
    </svg>);
  }
  if(type==="pista"){
    const n=4;
    return(<svg width={W} height={H} style={{display:"block",overflow:"visible"}}>
      {Array.from({length:n},(_,i)=>Array.from({length:n-1},(_,j)=>(
        <rect key={`${i}-${j}`} x={i*W/n} y={j*H/(n-1)} width={W/n} height={H/(n-1)}
          fill={(i+j)%2===0?"rgba(201,169,110,.3)":"rgba(201,169,110,.07)"}
          stroke="rgba(201,169,110,.25)" strokeWidth={0.4}/>
      )))}
    </svg>);
  }
  if(type==="arco"){
    const pw=W*0.1;
    return(<svg width={W} height={H} style={{display:"block",overflow:"visible"}}>
      <rect x={1} y={1} width={pw} height={H-2} rx={2} fill="#d4b896" stroke={accent} strokeWidth={1}/>
      <rect x={W-pw-1} y={1} width={pw} height={H-2} rx={2} fill="#d4b896" stroke={accent} strokeWidth={1}/>
      <rect x={1} y={1} width={W-2} height={H*0.14} rx={2} fill={gold} stroke={gold} strokeWidth={0}/>
      <path d={`M${1+pw},${H*0.18} Q${W/2},${H*0.55} ${W-1-pw},${H*0.18}`} fill="rgba(201,169,110,.2)" stroke={gold} strokeWidth={1} strokeDasharray="3,2"/>
    </svg>);
  }
  if(type==="musico"){
    return(<svg width={W} height={H} style={{display:"block",overflow:"visible"}}>
      <ellipse cx={W/2} cy={H/2} rx={W*0.38} ry={H*0.42} fill="rgba(154,125,82,.14)" stroke={accent} strokeWidth={1.2}/>
      <text x={W/2} y={H/2+1} textAnchor="middle" dominantBaseline="middle" fontSize={H*0.52} style={{userSelect:"none"}}>{r.emoji}</text>
    </svg>);
  }
  if(type==="planta"){
    return(<svg width={W} height={H} style={{display:"block",overflow:"visible"}}>
      <ellipse cx={W/2} cy={H/2} rx={W*0.38} ry={H*0.42} fill="rgba(34,197,94,.2)" stroke="#16a34a" strokeWidth={1.2}/>
      <text x={W/2} y={H/2+1} textAnchor="middle" dominantBaseline="middle" fontSize={H*0.52} style={{userSelect:"none"}}>{r.emoji}</text>
    </svg>);
  }
  if(type==="puerta"){
    return(<svg width={W} height={H} style={{display:"block",overflow:"visible"}}>
      <rect x={1} y={1} width={W*0.14} height={H-2} rx={1} fill="#d4b896" stroke={accent} strokeWidth={1}/>
      <rect x={1} y={1} width={W*0.72} height={H*0.22} rx={1} fill="#b8956e" stroke={accent} strokeWidth={0.8}/>
      <path d={`M${W*0.72+1},${H*0.11} A${H*0.88},${H*0.88} 0 0,0 ${W*0.14+1+H*0.82},${H-1}`} fill="rgba(154,125,82,.1)" stroke={accent} strokeWidth={0.8} strokeDasharray="4,2"/>
    </svg>);
  }
  /* decoracion / otro / fallback */
  return(<svg width={W} height={H} style={{display:"block",overflow:"visible"}}>
    <rect x={2} y={2} width={W-4} height={H-4} rx={4} fill="rgba(201,169,110,.08)" stroke={gold} strokeWidth={1} strokeDasharray="4,2"/>
    <text x={W/2} y={H/2+1} textAnchor="middle" dominantBaseline="middle" fontSize={H*0.6} style={{userSelect:"none"}}>{r.emoji}</text>
  </svg>);
}

// SVG table-with-chairs renderer — 1 px = 1 cm, real scale
function TableViz({table, tGuests, isSelected, opts}) {
  const o=opts||{};
  const showName=o.names!==false;
  const gLabel=g=>{ const n=(g.name||"").length>18?(g.name||"").slice(0,17)+"…":(g.name||""); return o.meals&&g.meal?`${n} · ${g.meal}`:n; };
  const total=table.seats||0, filled=tGuests.length;
  const ratio=filled/Math.max(1,total);
  const chairCol=ratio>=1?"#ef4444":ratio>0.7?"#f59e0b":"#4ade80";
  const emptyCol="#d1d5db";
  const stroke=isSelected?R.accent:ratio>=1?"#ef4444":ratio>0?"#22c55e":R.border;
  const tableBg=ratio>=1?"#fef2f2":ratio>0?"#f0fdf4":"#fff";
  const nameText=s=>(s||"").length>12?(s||"").slice(0,11)+"…":(s||"");

  /* ── Non-table elements ── */
  if(table.type&&table.type!=="mesa"){
    /* 1 unidad local = 1 cm; la escala real la aplica el contenedor (pxPerM) */
    const bw=Math.round(Math.max(20,Math.min(3000,Number(table.w)||120)));
    const bh=Math.round(Math.max(20,Math.min(3000,Number(table.h)||80)));
    const sel=isSelected?R.accent:R.gold;
    const lbl=<text x={2+bw/2} y={bh+16} textAnchor="middle" fontSize={8} fontFamily="'Jost',sans-serif" fill={R.muted}>{nameText(table.name)}</text>;
    const dim=<text x={2+bw/2} y={bh+26} textAnchor="middle" fontSize={7} fontFamily="'Jost',sans-serif" fill={R.gold}>{bw}×{bh}cm</text>;

    if(table.type==="sillas"){
      /* bloque de sillas (filas de ceremonia): chairs = centros en cm dentro del bloque */
      const ch=Array.isArray(table.chairs)?table.chairs:[];
      const cs=Math.max(15,Number(table.chairSize)||40);
      return(
        <svg width={bw+4} height={bh+20} style={{display:"block",overflow:"visible"}}>
          <rect x={2} y={2} width={bw} height={bh} fill="rgba(201,169,110,.05)" stroke={sel} strokeWidth={isSelected?2:0.8} strokeDasharray="8 5"/>
          {ch.map((c,i)=><rect key={i} x={2+c.x-cs/2} y={2+c.y-cs/2} width={cs} height={cs} rx={cs*0.22} fill="#d4b896" stroke="#b8956e" strokeWidth={1}/>)}
          {lbl}
        </svg>
      );
    }

    if(table.type==="rect"||table.type==="elipse"){
      const fs=Math.max(4,Number(table.fontSize)||Math.max(10,Math.min(28,bh*0.3)));
      const lines=String(table.name||"").split("\n");
      const fill=table.fill||"#ffffff", stk=table.stroke||"#6b7280";
      return(
        <svg width={bw+4} height={bh+4} style={{display:"block",overflow:"visible"}}>
          {table.type==="elipse"
            ?<ellipse cx={2+bw/2} cy={2+bh/2} rx={bw/2} ry={bh/2} fill={fill} stroke={stk} strokeWidth={1.5}/>
            :<rect x={2} y={2} width={bw} height={bh} fill={fill} stroke={stk} strokeWidth={1.5}/>}
          {lines.map((l,i)=><text key={i} x={2+bw/2} y={2+bh/2+(i-(lines.length-1)/2)*fs*1.15} textAnchor="middle" dominantBaseline="middle"
            fontSize={fs} fontFamily="'Jost',sans-serif" fontWeight={table.bold?700:400} fill={table.color||R.text}>{l}</text>)}
        </svg>
      );
    }

    if(table.type==="texto"){
      const fs=Math.max(4,Number(table.fontSize)||36);
      const lines=String(table.name||"").split("\n");
      return(
        <svg width={bw+4} height={bh+4} style={{display:"block",overflow:"visible"}}>
          <rect x={2} y={2} width={bw} height={bh} fill="transparent" stroke={isSelected?R.accent:"none"} strokeWidth={1.5} strokeDasharray="5 4"/>
          {lines.map((l,i)=><text key={i} x={2+bw/2} y={2+bh/2+(i-(lines.length-1)/2)*fs*1.15} textAnchor="middle" dominantBaseline="middle"
            fontSize={fs} fontFamily="'Jost',sans-serif" fontWeight={table.bold?700:400} fill={table.color||R.text}>{l}</text>)}
        </svg>
      );
    }

    if(table.type==="dj"){
      const cx=2+bw/2, kR=Math.max(3,bh*0.07);
      return(
        <svg width={bw+4} height={bh+30} style={{display:"block",overflow:"visible"}}>
          {/* Body */}
          <path d={`M${2+bw*0.08},${2} L${2+bw*0.92},${2} L${2+bw},${2+bh} L${2},${2+bh} Z`} fill="#1a0812" stroke={sel} strokeWidth={isSelected?2:1.5}/>
          {/* Top rail */}
          <rect x={2+bw*0.1} y={2+bh*0.1} width={bw*0.8} height={bh*0.18} rx={2} fill="#2d1b3d" stroke="#c9a96e" strokeWidth={0.8}/>
          {/* Faders */}
          {[0.18,0.3,0.42,0.58,0.7,0.82].map((p,i)=>(
            <g key={i}>
              <rect x={2+bw*p-1.5} y={2+bh*0.33} width={3} height={bh*0.22} rx={1} fill="#444"/>
              <rect x={2+bw*p-4} y={2+bh*(0.37+i%3*0.04)} width={8} height={3} rx={1} fill="#c9a96e"/>
            </g>
          ))}
          {/* Knobs */}
          {[0.2,0.35,0.65,0.8].map((p,i)=>(
            <circle key={i} cx={2+bw*p} cy={2+bh*0.62} r={kR} fill="#c9a96e" stroke="#1a0812" strokeWidth={0.5}/>
          ))}
          {/* Vinyl platters */}
          <circle cx={2+bw*0.25} cy={2+bh*0.78} r={bh*0.13} fill="#111" stroke="#c9a96e" strokeWidth={0.8}/>
          <circle cx={2+bw*0.25} cy={2+bh*0.78} r={bh*0.035} fill="#c9a96e"/>
          <circle cx={2+bw*0.75} cy={2+bh*0.78} r={bh*0.13} fill="#111" stroke="#c9a96e" strokeWidth={0.8}/>
          <circle cx={2+bw*0.75} cy={2+bh*0.78} r={bh*0.035} fill="#c9a96e"/>
          <text x={cx} y={2+bh*0.52} textAnchor="middle" fontSize={Math.max(7,bh*0.12)} fontFamily="'Jost',sans-serif" fontWeight="700" fill="#c9a96e">DJ</text>
          {lbl}
        </svg>
      );
    }

    if(table.type==="barra"){
      const btl=Math.floor(bw/22);
      return(
        <svg width={bw+4} height={bh+20} style={{display:"block",overflow:"visible"}}>
          <rect x={2} y={2} width={bw} height={bh} rx={5} fill="#1a0812" stroke={sel} strokeWidth={isSelected?2:1.5}/>
          <rect x={2} y={2} width={bw} height={bh*0.22} rx={5} fill="#2d1519"/>
          {Array.from({length:btl},(_,i)=>(
            <g key={i}>
              <rect x={2+8+i*22} y={2+bh*0.28} width={12} height={bh*0.45} rx={4} fill={["#c9a96e","#2d5016","#6b1a2e"][i%3]} stroke="rgba(255,255,255,.15)" strokeWidth={0.5}/>
              <rect x={2+10+i*22} y={2+bh*0.2} width={8} height={bh*0.12} rx={2} fill={["#c9a96e","#2d5016","#6b1a2e"][i%3]}/>
              <ellipse cx={2+14+i*22} cy={2+bh*0.73} rx={6} ry={2.5} fill="rgba(255,255,255,.12)"/>
            </g>
          ))}
          {lbl}
        </svg>
      );
    }

    if(table.type==="pista"){
      const nt=Math.max(2,Math.floor(bw/28)), nv=Math.max(2,Math.floor(bh/28));
      const tw2=bw/nt, th2=bh/nv;
      return(
        <svg width={bw+4} height={bh+20} style={{display:"block",overflow:"visible"}}>
          <rect x={2} y={2} width={bw} height={bh} fill="#f5f0e8" stroke={sel} strokeWidth={isSelected?2:1.5}/>
          {Array.from({length:nt},(_,i)=>Array.from({length:nv},(_,j)=>(
            <rect key={`${i}-${j}`} x={2+i*tw2} y={2+j*th2} width={tw2} height={th2}
              fill={(i+j)%2===0?"rgba(201,169,110,.18)":"rgba(201,169,110,.04)"}
              stroke="rgba(201,169,110,.25)" strokeWidth={0.5}/>
          )))}
          <text x={2+bw/2} y={2+bh/2} textAnchor="middle" dominantBaseline="middle"
            fontSize={Math.max(9,Math.min(18,bw*0.09))} fontFamily="'Jost',sans-serif"
            fill="rgba(201,169,110,.5)" fontWeight="700" letterSpacing="3">PISTA</text>
          {lbl}
        </svg>
      );
    }

    if(table.type==="silla"){
      /* Single chair, top-view */
      const cW=bw, cH=bh;
      return(
        <svg width={cW+4} height={cH+20} style={{display:"block",overflow:"visible"}}>
          <rect x={2} y={2+cH*0.12} width={cW} height={cH*0.62} rx={4} fill="#d4b896" stroke={sel} strokeWidth={isSelected?2:1.2}/>
          <rect x={2+cW*0.08} y={2} width={cW*0.84} height={cH*0.16} rx={3} fill="#b8956e" stroke={sel} strokeWidth={1}/>
          {lbl}
        </svg>
      );
    }

    if(table.type==="arco"){
      const pw=Math.max(10,bw*0.08), ph=bh;
      return(
        <svg width={bw+4} height={bh+30} style={{display:"block",overflow:"visible"}}>
          <rect x={2} y={2} width={pw} height={ph} rx={3} fill="#d4b896" stroke={sel} strokeWidth={isSelected?2:1.2}/>
          <rect x={2+bw-pw} y={2} width={pw} height={ph} rx={3} fill="#d4b896" stroke={sel} strokeWidth={isSelected?2:1.2}/>
          <rect x={2} y={2} width={bw} height={Math.max(8,ph*0.1)} rx={3} fill="#c9a96e" stroke={sel} strokeWidth={isSelected?2:1}/>
          <path d={`M${2+pw},${2+Math.max(8,ph*0.12)} Q${2+bw/2},${2+ph*0.3} ${2+bw-pw},${2+Math.max(8,ph*0.12)}`} fill="rgba(201,169,110,.15)" stroke="rgba(201,169,110,.5)" strokeWidth={1} strokeDasharray="4,3"/>
          <text x={2+bw/2} y={2+ph*0.55} textAnchor="middle" fontSize={Math.min(18,bw*0.14)} style={{userSelect:"none"}}>🌸</text>
          {lbl}
        </svg>
      );
    }

    if(table.type==="musico"){
      const emojiMap={Chelo:"🎻",Sax:"🎷",Pianista:"🎹",Violinista:"🎻",Guitarrista:"🎸",DJ:"🎧"};
      const instr=Object.keys(emojiMap).find(k=>table.name&&table.name.includes(k));
      const instrEmoji=instr?emojiMap[instr]:"🎵";
      return(
        <svg width={bw+4} height={bh+30} style={{display:"block",overflow:"visible"}}>
          <ellipse cx={2+bw/2} cy={2+bh/2} rx={bw/2} ry={bh/2} fill="rgba(154,125,82,.12)" stroke={sel} strokeWidth={isSelected?2:1.5}/>
          <text x={2+bw/2} y={2+bh*0.4} textAnchor="middle" fontSize={Math.min(22,bw*0.4)} style={{userSelect:"none"}}>👤</text>
          <text x={2+bw/2} y={2+bh*0.75} textAnchor="middle" fontSize={Math.min(14,bw*0.25)} style={{userSelect:"none"}}>{instrEmoji}</text>
          {lbl}
        </svg>
      );
    }

    if(table.type==="planta"){
      return(
        <svg width={bw+4} height={bh+30} style={{display:"block",overflow:"visible"}}>
          <ellipse cx={2+bw/2} cy={2+bh/2} rx={bw/2} ry={bh/2} fill="rgba(34,197,94,.18)" stroke={isSelected?"#16a34a":sel} strokeWidth={isSelected?2:1.2}/>
          <text x={2+bw/2} y={2+bh*0.5} textAnchor="middle" dominantBaseline="middle" fontSize={Math.min(28,Math.min(bw,bh)*0.6)} style={{userSelect:"none"}}>🌿</text>
          {lbl}
        </svg>
      );
    }

    if(table.type==="puerta"){
      return(
        <svg width={bw+bh+4} height={bh+30} style={{display:"block",overflow:"visible"}}>
          <rect x={2} y={2} width={bw*0.15} height={bh} rx={2} fill="#d4b896" stroke={sel} strokeWidth={isSelected?2:1.2}/>
          <rect x={2} y={2} width={bw} height={bh*0.18} rx={2} fill="#b8956e" stroke={sel} strokeWidth={1}/>
          <path d={`M${2+bw},${2+bh*0.09} A${bh},${bh} 0 0,0 ${2+bw*0.15+bh*0.9},${2+bh}`} fill="rgba(154,125,82,.1)" stroke={sel} strokeWidth={1} strokeDasharray="5,3"/>
          {lbl}
        </svg>
      );
    }

    /* decoracion / otro */
    const icons={decoracion:"🌸",otro:"📦"};
    const dispEmoji=table.emoji||icons[table.type]||"📦";
    return(
      <svg width={bw+4} height={bh+30} style={{display:"block",overflow:"visible"}}>
        <rect x={2} y={2} width={bw} height={bh} rx={8} fill="rgba(201,169,110,.08)" stroke={sel} strokeWidth={isSelected?2:1.5} strokeDasharray="6,3"/>
        <text x={2+bw/2} y={2+bh*0.45} textAnchor="middle" dominantBaseline="middle" fontSize={Math.min(28,bh*0.45)} style={{userSelect:"none"}}>{dispEmoji}</text>
        <text x={2+bw/2} y={2+bh*0.78} textAnchor="middle" fontSize={Math.max(7,Math.min(10,bw*0.09))} fontFamily="'Jost',sans-serif" fill={R.muted}>{nameText(table.name)}</text>
        {dim}
      </svg>
    );
  }

  /* ── Round table — real scale ── */
  if(table.shape==="Redonda"){
    const dia=Math.max(50,Math.min(400,Number(table.w)||120));
    const Rt=dia/2;
    const shown=Math.min(total,20);
    /* silla real ≈ 45 cm; se reduce solo si no caben alrededor */
    const rc=Math.max(9,Math.min(22,(Math.PI*(Rt+27))/Math.max(1,shown)*0.9));
    const Rc=Rt+5+rc;
    const sz=(Rc+rc+6)*2; const cx=sz/2, cy=sz/2;
    const fSize=Math.max(7,Math.min(13,Rt*0.28));
    return (
      <svg width={sz} height={sz} style={{display:"block",overflow:"visible"}}>
        {Array.from({length:shown},(_,i)=>{
          const a=(i/shown)*2*Math.PI-Math.PI/2;
          const scx=cx+Rc*Math.cos(a), scy=cy+Rc*Math.sin(a);
          /* draw chair as rounded rect rotated toward table */
          const ang=Math.atan2(scy-cy,scx-cx)*(180/Math.PI)+90;
          return(
            <g key={i} transform={`rotate(${ang},${scx},${scy})`}>
              <rect x={scx-rc} y={scy-rc} width={rc*2} height={rc*1.7} rx={rc*0.4}
                fill={i<filled?chairCol:emptyCol} stroke="rgba(0,0,0,.15)" strokeWidth={0.5}/>
              <rect x={scx-rc*0.7} y={scy-rc-3} width={rc*1.4} height={4} rx={2}
                fill={i<filled?chairCol:emptyCol} stroke="rgba(0,0,0,.12)" strokeWidth={0.3}/>
            </g>
          );
        })}
        {(o.nums||o.guests)&&Array.from({length:shown},(_,i)=>{
          const a=(i/shown)*2*Math.PI-Math.PI/2, deg=a*180/Math.PI, flip=Math.cos(a)<-0.01;
          const gx=cx+(Rc+rc+7)*Math.cos(a), gy=cy+(Rc+rc+7)*Math.sin(a), g=tGuests[i];
          return(
            <g key={`n${i}`}>
              {o.nums&&<text x={cx+Rc*Math.cos(a)} y={cy+Rc*Math.sin(a)} textAnchor="middle" dominantBaseline="middle" fontSize={rc*0.95} fontFamily="'Jost',sans-serif" fill="#44403c">{i+1}</text>}
              {o.guests&&g&&<text transform={`rotate(${flip?deg+180:deg},${gx},${gy})`} x={gx} y={gy} dominantBaseline="middle" textAnchor={flip?"end":"start"} fontSize={13} fontFamily="'Jost',sans-serif" fill={R.text2}>{gLabel(g)}</text>}
            </g>
          );
        })}
        <circle cx={cx} cy={cy} r={Rt} fill={tableBg} stroke={stroke} strokeWidth={isSelected?2:1.5}/>
        {showName&&<text x={cx} y={cy-fSize*0.4} textAnchor="middle" fontSize={fSize} fontFamily="'Jost',sans-serif" fontWeight="700" fill={R.text}>{nameText(table.name)}</text>}
        <text x={cx} y={cy+fSize*0.9} textAnchor="middle" fontSize={Math.max(6,fSize*0.7)} fontFamily="'Jost',sans-serif" fill={R.muted}>{filled}/{total}</text>
        <text x={cx} y={cy+fSize*1.9} textAnchor="middle" fontSize={Math.max(5,fSize*0.6)} fontFamily="'Jost',sans-serif" fill={R.gold}>Ø{dia}cm</text>
      </svg>
    );
  }

  /* ── Rectangular / Imperial / Cuadrada — real scale ── */
  const tw=Math.max(60,Math.min(1200,Number(table.w)||(table.shape==="Imperial"?400:240)));
  const th=Math.max(40,Math.min(300,Number(table.h)||75));
  const perTop=Math.ceil(total/2), perBot=total-perTop;
  /* silla real ≈ 45×45 cm; se angosta solo si no caben a lo largo */
  const cw=Math.min(45,Math.max(12,tw/Math.max(1,perTop)*0.85));
  const ch=Math.max(14,Math.min(45,cw));
  const gap=6;
  const svgW=tw+8, svgH=th+2*(ch+gap)+8;
  const ty=ch+gap+4;
  const fSize=Math.max(7,Math.min(13,th*0.22));
  function chairX(i,n){ return 4+(tw*(i+0.5)/Math.max(1,n))-cw/2; }
  const topN=Math.ceil(filled/2);
  return (
    <svg width={svgW} height={svgH} style={{display:"block",overflow:"visible"}}>
      {Array.from({length:perTop},(_,i)=>(
        <g key={`t${i}`}>
          <rect x={chairX(i,perTop)} y={4} width={cw} height={ch} rx={3} fill={i<Math.ceil(filled/2)?chairCol:emptyCol} stroke="rgba(0,0,0,.12)" strokeWidth={0.5}/>
          <rect x={chairX(i,perTop)+cw*0.1} y={2} width={cw*0.8} height={4} rx={2} fill={i<Math.ceil(filled/2)?chairCol:emptyCol} stroke="rgba(0,0,0,.1)" strokeWidth={0.3}/>
        </g>
      ))}
      {Array.from({length:perBot},(_,i)=>(
        <g key={`b${i}`}>
          <rect x={chairX(i,perBot)} y={ty+th+gap} width={cw} height={ch} rx={3} fill={i<filled-topN?chairCol:emptyCol} stroke="rgba(0,0,0,.12)" strokeWidth={0.5}/>
          <rect x={chairX(i,perBot)+cw*0.1} y={ty+th+gap+ch} width={cw*0.8} height={4} rx={2} fill={i<filled-topN?chairCol:emptyCol} stroke="rgba(0,0,0,.1)" strokeWidth={0.3}/>
        </g>
      ))}
      {(o.nums||o.guests)&&Array.from({length:perTop},(_,i)=>{
        const x=chairX(i,perTop)+cw/2, g=i<topN?tGuests[i]:null;
        return(
          <g key={`tn${i}`}>
            {o.nums&&<text x={x} y={4+ch/2} textAnchor="middle" dominantBaseline="middle" fontSize={Math.min(cw,ch)*0.5} fontFamily="'Jost',sans-serif" fill="#44403c">{i+1}</text>}
            {o.guests&&g&&<text transform={`rotate(-90,${x},-3)`} x={x} y={-3} dominantBaseline="middle" textAnchor="start" fontSize={13} fontFamily="'Jost',sans-serif" fill={R.text2}>{gLabel(g)}</text>}
          </g>
        );
      })}
      {(o.nums||o.guests)&&Array.from({length:perBot},(_,i)=>{
        const x=chairX(i,perBot)+cw/2, yb=ty+th+gap+ch+9, g=tGuests[topN+i]||null;
        return(
          <g key={`bn${i}`}>
            {o.nums&&<text x={x} y={ty+th+gap+ch/2} textAnchor="middle" dominantBaseline="middle" fontSize={Math.min(cw,ch)*0.5} fontFamily="'Jost',sans-serif" fill="#44403c">{perTop+i+1}</text>}
            {o.guests&&g&&<text transform={`rotate(-90,${x},${yb})`} x={x} y={yb} dominantBaseline="middle" textAnchor="end" fontSize={13} fontFamily="'Jost',sans-serif" fill={R.text2}>{gLabel(g)}</text>}
          </g>
        );
      })}
      <rect x={4} y={ty} width={tw} height={th} rx={table.shape==="Imperial"?3:5} fill={tableBg} stroke={stroke} strokeWidth={isSelected?2:1.5}/>
      {showName&&<text x={4+tw/2} y={ty+th/2-fSize*0.3} textAnchor="middle" fontSize={fSize} fontFamily="'Jost',sans-serif" fontWeight="700" fill={R.text}>{nameText(table.name)}</text>}
      <text x={4+tw/2} y={ty+th/2+fSize*0.9} textAnchor="middle" fontSize={Math.max(6,fSize*0.75)} fontFamily="'Jost',sans-serif" fill={R.muted}>{filled}/{total}</text>
      <text x={4+tw/2} y={ty+th/2+fSize*1.9} textAnchor="middle" fontSize={Math.max(5,fSize*0.6)} fontFamily="'Jost',sans-serif" fill={R.gold}>{tw}×{th}cm</text>
    </svg>
  );
}

const DEFAULT_FLOOR_SVG = `<svg viewBox="0 0 700 480" xmlns="http://www.w3.org/2000/svg" width="100%" height="100%">
  <rect x="14" y="14" width="672" height="452" fill="#fdf4f7" stroke="#7f1d3a" stroke-width="5" rx="3"/>
  <rect x="14" y="14" width="672" height="74" fill="#f5e5ee" stroke="none" rx="3"/>
  <line x1="14" y1="88" x2="686" y2="88" stroke="#7f1d3a" stroke-width="1.5"/>
  <line x1="14" y1="91" x2="686" y2="91" stroke="#c9a96e" stroke-width="0.6" stroke-dasharray="5,9"/>
  <text x="350" y="57" text-anchor="middle" font-size="15" fill="#7f1d3a" font-family="Georgia,serif" font-style="italic">Escenario · Mesa de honor</text>
  <rect x="200" y="152" width="300" height="200" rx="8" fill="rgba(201,169,110,.06)" stroke="#c9a96e" stroke-width="1.5" stroke-dasharray="9,6"/>
  <text x="350" y="256" text-anchor="middle" font-size="11" fill="#c9a96e" font-family="Arial,sans-serif" letter-spacing="2.5">PISTA DE BAILE</text>
  <rect x="605" y="160" width="70" height="36" rx="4" fill="#f5e5ee" stroke="#7f1d3a" stroke-width="1.5"/>
  <text x="640" y="182" text-anchor="middle" font-size="11" fill="#7f1d3a" font-family="Arial,sans-serif">Bar</text>
  <rect x="16" y="190" width="70" height="36" rx="4" fill="#f5e5ee" stroke="#7f1d3a" stroke-width="1.5"/>
  <text x="51" y="212" text-anchor="middle" font-size="10" fill="#7f1d3a" font-family="Arial,sans-serif">Recepción</text>
  <line x1="302" y1="462" x2="302" y2="466" stroke="#7f1d3a" stroke-width="2.5"/>
  <line x1="398" y1="462" x2="398" y2="466" stroke="#7f1d3a" stroke-width="2.5"/>
  <path d="M302,462 Q350,428 398,462" fill="none" stroke="#7f1d3a" stroke-width="1.5" stroke-dasharray="5,3"/>
  <text x="350" y="477" text-anchor="middle" font-size="9" fill="#7f1d3a" font-family="Arial,sans-serif" letter-spacing="2">ENTRADA</text>
  <line x1="14" y1="300" x2="18" y2="300" stroke="#7f1d3a" stroke-width="2"/>
  <line x1="14" y1="360" x2="18" y2="360" stroke="#7f1d3a" stroke-width="2"/>
  <path d="M14,300 Q44,330 14,360" fill="none" stroke="#7f1d3a" stroke-width="1.5" stroke-dasharray="4,3"/>
  <text x="36" y="333" text-anchor="middle" font-size="8" fill="#7f1d3a" font-family="Arial,sans-serif" transform="rotate(-90,36,333)">Salida</text>
</svg>`;

const VENUE_FLOORS = {
  "Baluarte SFJ": [
    {label:"Plano general",   url:"/venue-floors/baluarte-sfj/plano.jpg"},
    {label:"Vista 1",         url:"/venue-floors/baluarte-sfj/vista1.jpg"},
    {label:"Vista 2",         url:"/venue-floors/baluarte-sfj/vista2.jpg"},
  ],
  "Baluarte Santiago Apóstol": [
    {label:"Plano",           url:"/venue-floors/baluarte-santiago-apostol/plano.jpg"},
  ],
  "Casa Cochera del Gobernador": [
    {label:"Salón AC",        url:"/venue-floors/casa-cochera-gobernador/salon.jpg"},
    {label:"Rooftop",         url:"/venue-floors/casa-cochera-gobernador/rooftop.jpg"},
    {label:"Terraza",         url:"/venue-floors/casa-cochera-gobernador/terraza.jpg"},
  ],
  "Casa Córdoba Cabal": [
    {label:"Segundo piso",    url:"/venue-floors/casa-cordoba-cabal/segundo-piso.jpg"},
    {label:"Tercer piso",     url:"/venue-floors/casa-cordoba-cabal/tercer-piso.jpg"},
    {label:"Terraza",         url:"/venue-floors/casa-cordoba-cabal/terraza.jpg"},
  ],
  "Casa El Rosal": [
    {label:"Plano 1",         url:"/venue-floors/casa-el-rosal/plano1.jpg"},
    {label:"Plano 2",         url:"/venue-floors/casa-el-rosal/plano2.jpg"},
    {label:"Plano 3",         url:"/venue-floors/casa-el-rosal/plano3.jpg"},
  ],
  "Casa Estrella": [
    {label:"Segundo piso",    url:"/venue-floors/casa-estrella/segundo-piso.png"},
    {label:"Segundo piso (detalle)", url:"/venue-floors/casa-estrella/segundo-piso-detalle.jpg"},
  ],
  "Casa Santiago Botero": [
    {label:"Overview",        url:"/venue-floors/casa-santiago-botero/overview.jpg"},
    {label:"Primer piso",     url:"/venue-floors/casa-santiago-botero/primer-piso.jpg"},
    {label:"Primer piso (detalle)", url:"/venue-floors/casa-santiago-botero/primer-piso-detalle.jpg"},
    {label:"Rooftop",         url:"/venue-floors/casa-santiago-botero/rooftop.jpg"},
  ],
  "Museo Naval": [
    {label:"Piso 1",          url:"/venue-floors/museo-naval/piso1.jpg"},
    {label:"Piso 2",          url:"/venue-floors/museo-naval/piso2.jpg"},
  ],
  "Restaurante Fuerte del Pastelillo": [
    {label:"Plano general",   url:"/venue-floors/restaurante-pastelillo/plano.jpg"},
    {label:"Muelle + Restaurante", url:"/venue-floors/restaurante-pastelillo/muelle.jpg"},
    {label:"Medidas",         url:"/venue-floors/restaurante-pastelillo/medidas.jpg"},
    {label:"Zona de cañones", url:"/venue-floors/restaurante-pastelillo/canones.jpg"},
  ],
};

/* ── Unidades del plano ── */
const FT_IN_M=0.3048;
function fmtLen(m,unit){
  const ft=m/FT_IN_M;
  const a=`${m<10?m.toFixed(2):m.toFixed(1)} m`;
  const b=`${ft.toFixed(1)} ft`;
  return unit==="ft"?`${b} · ${a}`:`${a} · ${b}`;
}
function fmtCm(cm,unit){ const c=Number(cm)||0; return unit==="ft"?`${(c/30.48).toFixed(1)} ft`:`${(c/100).toFixed(2)} m`; }
const GRID_OPTS={m:[[50,"50 cm"],[100,"1 m"],[200,"2 m"]],ft:[[30.48,"1 ft"],[152.4,"5 ft"],[304.8,"10 ft"]]};

/* Una boda puede tener varios planos (recepción, ceremonia, cóctel…). El principal vive en
   boda.seating / boda.plan / boda.floorUrl; los demás en boda.plans[] con su propia asignación de mesas. */
const PLAN_BTN={background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:8,padding:"5px 12px",fontSize:11,cursor:"pointer",fontFamily:"'Jost',sans-serif"};
function SeatingTab({ boda, onPatch }) {
  const [plans,setPlans]=useState(()=>Array.isArray(boda.plans)?boda.plans:[]);
  const plansRef=useRef(plans); plansRef.current=plans;
  const [active,setActive]=useState("main");
  const [mainName,setMainName]=useState((boda.plan&&boda.plan.name)||"Recepción");
  const [naming,setNaming]=useState(null); // {mode:"new"|"rename",value}
  const [confirmDel,setConfirmDel]=useState(false);
  async function savePlans(next){
    plansRef.current=next; setPlans(next); onPatch({plans:next});
    try{ await apiUpdateBoda(boda.id,{plans:next}); }catch{}
  }
  const cur=active==="main"?null:plans.find(p=>p.id===active)||null;
  const upd=fn=>savePlans(plansRef.current.map(p=>p.id===active?fn(p):p));
  const store=cur?{
    seating:s=>upd(p=>({...p,seating:s})),
    guests:g=>{ const assign={}; g.forEach(x=>{ if(x.tableId) assign[x.id]=x.tableId; }); return upd(p=>({...p,assign})); },
    plan:(pl,extra={})=>upd(p=>({...p,plan:pl,...("floorUrl" in extra?{floorUrl:extra.floorUrl}:{})})),
  }:null;
  const view=cur?{...boda,seating:cur.seating||[],plan:cur.plan||{},floorUrl:cur.floorUrl||"",
    guests:(boda.guests||[]).map(g=>({...g,tableId:(cur.assign||{})[g.id]||"",table:""}))}:boda;
  async function submitName(e){
    e.preventDefault();
    const v=(naming.value||"").trim(); if(!v) return;
    if(naming.mode==="new"){
      const id="pl_"+uid();
      await savePlans([...plansRef.current,{id,name:v,seating:[],plan:{},floorUrl:"",assign:{}}]);
      setActive(id);
    }else if(cur){ await upd(p=>({...p,name:v})); }
    else{
      setMainName(v);
      const pl={...(boda.plan||{}),name:v};
      onPatch({plan:pl}); try{ await apiUpdateBoda(boda.id,{plan:pl}); }catch{}
    }
    setNaming(null);
  }
  async function removePlan(){
    if(!cur) return;
    const id=cur.id; setActive("main"); setConfirmDel(false);
    await savePlans(plansRef.current.filter(p=>p.id!==id));
  }
  return(
    <div>
      {(naming||confirmDel)&&(
      <div style={{display:"flex",alignItems:"center",gap:6,flexWrap:"wrap",marginBottom:8}}>
        {naming?(
          <form onSubmit={submitName} style={{display:"flex",alignItems:"center",gap:6}}>
            <span style={{fontSize:11,color:R.muted}}>{naming.mode==="new"?"Nuevo plano:":"Nombre del plano:"}</span>
            <input autoFocus style={{...INP_SM,width:210}} value={naming.value} onChange={e=>setNaming(n=>({...n,value:e.target.value}))}
              placeholder={naming.mode==="new"?"Nombre (ej. Ceremonia)":"Nombre del plano"}/>
            <button type="submit" style={{...PLAN_BTN,background:R.accent,borderColor:R.accent,color:"#fff"}}>{naming.mode==="new"?"Crear":"Guardar"}</button>
            <button type="button" style={PLAN_BTN} onClick={()=>setNaming(null)}>Cancelar</button>
          </form>
        ):(
          <span style={{display:"flex",alignItems:"center",gap:6,fontSize:11,color:R.muted}}>
            ¿Eliminar el plano “{cur&&cur.name}”?
            <button style={{...PLAN_BTN,background:"#b91c1c",borderColor:"#b91c1c",color:"#fff"}} onClick={removePlan}>Sí, eliminar</button>
            <button style={PLAN_BTN} onClick={()=>setConfirmDel(false)}>No</button>
          </span>
        )}
      </div>
      )}
      <SeatingCanvas key={active} boda={view} onPatch={onPatch} store={store} lsId={cur?boda.id+"_"+cur.id:boda.id}
        nav={{list:[{id:"main",name:mainName},...plans.map(p=>({id:p.id,name:p.name||"Plano"}))],active,
          onPick:id=>{setActive(id);setConfirmDel(false);setNaming(null);},
          onNew:()=>{setConfirmDel(false);setNaming({mode:"new",value:""});},
          onRename:()=>{setConfirmDel(false);setNaming({mode:"rename",value:cur?cur.name||"":mainName});},
          onDelete:()=>{setNaming(null);setConfirmDel(true);}}}/>
    </div>
  );
}

/* ── Biblioteca del plano: mismas categorías y nombres que usa el equipo en AislePlanner ── */
const INCH=2.54, FOOT=30.48;
const libT=(n,shape,w,h,seats)=>({n,k:"mesa",shape,w:Math.round(w),h:Math.round(h),seats});
const libE=(n,type,w,h,emoji)=>({n,k:"el",type,w:Math.round(w),h:Math.round(h),emoji});
const libC=(n,cer)=>({n,k:"cer",cer});
const LIB_TBL=[
  ['30" Round',"Redonda",30*INCH,30*INCH,2],['36" Round',"Redonda",36*INCH,36*INCH,4],['48" Round',"Redonda",48*INCH,48*INCH,6],
  ['54" Round',"Redonda",54*INCH,54*INCH,8],['60" Round',"Redonda",60*INCH,60*INCH,10],['66" Round',"Redonda",66*INCH,66*INCH,10],['72" Round',"Redonda",72*INCH,72*INCH,12],
  ["4' x 30\" Long","Rectangular",4*FOOT,30*INCH,4],["6' x 30\" Long","Rectangular",6*FOOT,30*INCH,6],["8' x 30\" Long","Rectangular",8*FOOT,30*INCH,8],
  ["8' x 40\" Queen","Rectangular",8*FOOT,40*INCH,10],["8' x 42\" Long","Rectangular",8*FOOT,42*INCH,10],["8' x 48\" King","Rectangular",8*FOOT,48*INCH,10],
  ['30" Square',"Cuadrada",30*INCH,30*INCH,4],['36" Square',"Cuadrada",36*INCH,36*INCH,4],['48" Square',"Cuadrada",48*INCH,48*INCH,8],['60" Square',"Cuadrada",60*INCH,60*INCH,8],['72" Square',"Cuadrada",72*INCH,72*INCH,12],
  ['24" Highboy',"Redonda",24*INCH,24*INCH,0],['30" Highboy',"Redonda",30*INCH,30*INCH,0],['36" Highboy',"Redonda",36*INCH,36*INCH,0],
  ['60" Sweetheart',"Rectangular",60*INCH,30*INCH,2],['48" Sweetheart',"Rectangular",48*INCH,30*INCH,2],
  ["Classroom 6' x 24\"","Rectangular",6*FOOT,24*INCH,3],["Classroom 8' x 24\"","Rectangular",8*FOOT,24*INCH,4],["Classroom 6' x 18\"","Rectangular",6*FOOT,18*INCH,3],["Classroom 8' x 18\"","Rectangular",8*FOOT,18*INCH,4],
];
const AP_LIBRARY=[
  ["SPECIALITY TABLES",[libT("24' kings table","Rectangular",24*FOOT,48*INCH,24),libT("Mesa Teka","Rectangular",300,110,10)]],
  ["ARCOS",[libE("Huppa 2 patas","arco",200,60),libE("Hexagono","arco",200,200),libE("huppa 2","arco",180,60),libE("Huppa 3","arco",250,250),libE("Arco","arco",150,50)]],
  ["MÚSICOS",[libE("Chelo","musico",80,80,"🎻"),libE("Sax","musico",80,80,"🎷"),libE("Pianista","musico",150,80,"🎹"),libE("Violinista","musico",80,80,"🎻"),libE("Guitarrista","musico",80,80,"🎸")]],
  ["PERSONAJES",[libE("Novios","otro",100,60,"💑"),libE("Oficiante","otro",60,60,"🧑‍⚖️")]],
  ["ILUMINACIÓN & PRODUCCIÓN",[libE("Trilogía de velas","decoracion",60,60,"🕯"),libE("Vela","decoracion",30,30,"🕯"),libE("bola1","decoracion",60,60,"🪩"),libE("bola 2","decoracion",100,100,"🪩"),libE("Dj Booth","dj",150,75),libE("Dj","otro",80,80,"🎧"),libE("Par Led","otro",30,30,"💡")]],
  ["JARDINERAS",[libE("Jardinera 1","planta",120,40),libE("Jardinera 2","planta",200,40),libE("Palmera","planta",80,80)]],
  ["CAKE",[libE("Mesa de torta","otro",90,90,"🍰")]],
  ["CAFÉ",[libE("Estación de café","otro",180,60,"☕")]],
  ["MOBILIARIO & DECO",[libE("Bar","barra",200,60),libE("Divan","decoracion",180,80,"🛋"),libE("Canoa","decoracion",300,80,"🛶"),libE("Seatting Chart","decoracion",100,40,"🪧"),libE("Cigar bar","decoracion",120,60,"🥃"),libE("cocos","decoracion",40,40,"🥥"),libE("Paleta","decoracion",80,60,"🍭"),libE("Guest Book","decoracion",60,40,"📖"),libE("fotocabina","decoracion",120,120,"📸"),libE("360","decoracion",150,150,"🔄"),libE("teléfono vintage","decoracion",30,20,"📞"),libE("Teléfono vintage rosado","decoracion",30,20,"☎️"),libE("London Cabina","decoracion",120,80,"📮")]],
  ["TABLES WITH CHAIRS",LIB_TBL.map(r=>libT(...r))],
  ["TABLES WITHOUT CHAIRS",LIB_TBL.map(r=>libT(r[0],r[1],r[2],r[3],0))],
  ["CHAIRS",[libE("Banquet","silla",45,45),libE("Folding","silla",45,45),libE("Chiavari","silla",40,40)]],
  ["FURNITURE",[libE("Arm Chair","decoracion",90,90,"🛋"),libE("Love Seat","decoracion",150,90,"🛋"),libE("Sofa","decoracion",210,90,"🛋"),libE("Coffee Table","rect",120,60),libE("End Table","rect",60,60),libE("Ottoman","rect",60,60),libE("Ottoman Round","elipse",60,60),libE("Bar 4'","barra",4*FOOT,60),libE("Bar 6'","barra",6*FOOT,60),libE("Bar 8'","barra",8*FOOT,60)]],
  ["CEREMONY SEATING",[libC("Amphitheater with 6' Aisle",{perSide:7,rows:7,aisle:183,step:91,curv:1,angle:0}),libC("Arched with 6' Aisle",{perSide:5,rows:6,aisle:183,step:91,curv:.5,angle:0}),libC("Chevron with 6' Aisle",{perSide:5,rows:6,aisle:183,step:91,curv:0,angle:20}),libC("Straight with 6' Aisle",{perSide:5,rows:6,aisle:183,step:91,curv:0,angle:0})]],
  ["ROWS OF CHAIRS",[libC("Arched",{perSide:10,rows:1,aisle:0,step:91,curv:.6,angle:0}),libC("Straight",{perSide:10,rows:1,aisle:0,step:91,curv:0,angle:0})]],
  ["AUDIO / VISUAL",[libE('Monitor 40"',"otro",100,20,"📺"),libE('Monitor 56"',"otro",140,20,"📺"),libE("Speaker","otro",50,50,"🔊"),libE("Uplights","otro",30,30,"💡")]],
  ["ELECTRICAL",[libE("Generator","otro",150,80,"⚡"),libE("Outlet","otro",20,20,"🔌"),libE("Outlet Double","otro",30,20,"🔌"),libE("Power Drop","otro",30,30,"🔋")]],
  ["OUTDOOR",[libE("Heater","otro",60,60,"🔥"),libE("Market Umbrella 9'","otro",9*FOOT,9*FOOT,"⛱"),libE("Market Umbrella 11'","otro",11*FOOT,11*FOOT,"⛱"),libE("Tent 10' x 10'","otro",10*FOOT,10*FOOT,"⛺")]],
  ["PLANTS",[libE("Hedge","planta",200,40),libE("Modern Plant S","planta",40,40),libE("Modern Plant M","planta",60,60),libE("Modern Plant L","planta",90,90),libE("Plant S","planta",40,40),libE("Plant M","planta",60,60),libE("Plant L","planta",90,90)]],
  ["VENUE ELEMENTS",[libE("Double Door","puerta",180,20),libE("Left Door","puerta",90,20),libE("Right Door","puerta",90,20),libE("Restrooms","otro",100,100,"🚻"),libE("Stairs","otro",120,200,"🪜"),libE("Stage Icon","otro",300,200,"🎤"),libE("Pista de baile","pista",300,300)]],
];

/* Sillas de ceremonia: genera las posiciones (cm) de un bloque a partir de sus parámetros */
function genCeremony(p){
  const cs=41, pitch=46;
  const perSide=Math.max(1,Math.min(40,Math.round(Number(p.perSide)||5))), rows=Math.max(1,Math.min(40,Math.round(Number(p.rows)||1)));
  const aisle=Math.max(0,Number(p.aisle)||0), step=Math.max(45,Number(p.step)||91);
  const curv=Math.max(0,Math.min(1,Number(p.curv)||0)), tan=Math.tan((Math.max(0,Math.min(45,Number(p.angle)||0)))*Math.PI/180);
  const R0=curv>0?350/curv:0;
  const pts=[];
  for(let r=0;r<rows;r++){
    const xs=[];
    if(aisle>0){ for(let i=0;i<perSide;i++){ const d=aisle/2+cs/2+i*pitch; xs.push(-d,d); } }
    else{ for(let i=0;i<perSide;i++) xs.push((i-(perSide-1)/2)*pitch); }
    xs.forEach(x=>{
      let px=x, py=r*step+Math.abs(x)*tan;
      if(R0){ const rad=R0+r*step, th=x/rad; px=rad*Math.sin(th); py=-R0+rad*Math.cos(th); }
      pts.push({x:px,y:py});
    });
  }
  const minX=Math.min(...pts.map(q=>q.x)), minY=Math.min(...pts.map(q=>q.y)), maxX=Math.max(...pts.map(q=>q.x)), maxY=Math.max(...pts.map(q=>q.y));
  return {chairs:pts.map(q=>({x:Math.round(q.x-minX+cs/2),y:Math.round(q.y-minY+cs/2)})),w:Math.round(maxX-minX+cs),h:Math.round(maxY-minY+cs),chairSize:cs};
}

/* Caja de un elemento en unidades locales (cm), igual a como lo dibuja TableViz */
function vizBox(t){
  if(t.type&&t.type!=="mesa"){
    const bw=Math.round(Math.max(20,Math.min(3000,Number(t.w)||120))), bh=Math.round(Math.max(20,Math.min(3000,Number(t.h)||80)));
    return {x:2,y:2,w:bw,h:bh,ew:bw,eh:bh};
  }
  const total=t.seats||0;
  if(t.shape==="Redonda"){
    const dia=Math.max(50,Math.min(400,Number(t.w)||120)), Rt=dia/2, shown=Math.min(total,20);
    const rc=Math.max(9,Math.min(22,(Math.PI*(Rt+27))/Math.max(1,shown)*0.9)), sz=(Rt+5+rc+rc+6)*2;
    return {x:0,y:0,w:sz,h:sz,ew:dia,eh:dia,round:true,tb:{x:sz/2-Rt,y:sz/2-Rt,w:dia,h:dia}};
  }
  const tw=Math.max(60,Math.min(1200,Number(t.w)||(t.shape==="Imperial"?400:240))), th=Math.max(40,Math.min(300,Number(t.h)||75));
  const perTop=Math.ceil(total/2), cw=Math.min(45,Math.max(12,tw/Math.max(1,perTop)*0.85)), ch=Math.max(14,Math.min(45,cw));
  return {x:0,y:0,w:tw+8,h:th+2*(ch+6)+8,ew:tw,eh:th,tb:{x:4,y:ch+10,w:tw,h:th}};
}
function rotv(x,y,deg){ const a=deg*Math.PI/180, c=Math.cos(a), s=Math.sin(a); return [x*c-y*s,x*s+y*c]; }
const isMesaEl=t=>!t.type||t.type==="mesa";

/* Solo cambia la mesa de cada invitado, leyendo antes la versión guardada (no pisa otros cambios) */
async function apiPatchGuestTables(id,guests){
  clearBodasCache();
  const { data: existing, error: e0 } = await supabase.from("bodas").select("data").eq("id", id).single();
  if (e0 || !existing?.data) throw new Error(e0?.message || "No se pudo leer la boda");
  const map={}; guests.forEach(g=>{ map[g.id]=g.tableId||""; });
  const cur=Array.isArray(existing.data.guests)?existing.data.guests:[];
  const merged={...existing.data,guests:cur.map(g=>(g.id in map)&&(g.tableId||"")!==map[g.id]?{...g,tableId:map[g.id]}:g)};
  const { error } = await supabase.from("bodas").update({ data: merged }).eq("id", id);
  if (error) throw new Error(error.message);
}

/* Campo numérico que solo aplica al salir o con Enter */
function PlanNum({value,onCommit,suffix,width=62,min,disabled}){
  const [txt,setTxt]=useState(String(value)); const [foc,setFoc]=useState(false);
  useEffect(()=>{ if(!foc) setTxt(String(value)); },[value,foc]);
  const commit=()=>{ const v=parseFloat(String(txt).replace(",",".")); if(isFinite(v)&&(min==null||v>=min)){ if(v!==Number(value)) onCommit(v); } else setTxt(String(value)); };
  return(
    <span style={{display:"inline-flex",alignItems:"center",border:`1px solid ${R.border}`,borderRadius:3,background:disabled?R.cream:R.white,padding:"0 6px",height:26,boxSizing:"border-box",width}}>
      <input value={txt} disabled={disabled} inputMode="decimal" onFocus={e=>{setFoc(true);e.target.select();}} onBlur={()=>{setFoc(false);commit();}} onChange={e=>setTxt(e.target.value)}
        onKeyDown={e=>{ if(e.key==="Enter") e.currentTarget.blur(); }}
        style={{border:"none",outline:"none",background:"transparent",width:"100%",minWidth:0,fontSize:11,fontFamily:"'Jost',sans-serif",color:R.text,textAlign:"right",padding:0}}/>
      {suffix&&<span style={{fontSize:10,color:R.muted,marginLeft:2}}>{suffix}</span>}
    </span>
  );
}

const PT_ICON={
  undo:<path d="M7 5 3 9l4 4M3 9h8a5 5 0 0 1 0 10H9" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>,
  redo:<path d="m15 5 4 4-4 4m4-4h-8a5 5 0 0 0 0 10h2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>,
  trash:<path d="M4 7h14M9 7V4h4v3m-7 0 1 12h8l1-12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>,
  align:<path d="M4 3v16M8 6h10v4H8zM8 13h6v4H8z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/>,
  order:<><path d="M8 8h11v11H8z" fill="currentColor"/><path d="M3 3h11v3M3 3v11h3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/></>,
  ruler:<path d="m3 15 12-12 4 4-12 12zM7 11l2 2M10 8l2 2M13 5l2 2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round"/>,
  help:<><circle cx="11" cy="11" r="9" fill="currentColor"/><text x="11" y="15.5" textAnchor="middle" fontSize="13" fontWeight="700" fill="#fff" fontFamily="'Jost',sans-serif">?</text></>,
  side:<><rect x="3" y="3" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2"/><rect x="12" y="3" width="7" height="16" fill="currentColor"/></>,
  win:<path d="M9 4H4v14h14v-5M12 4h6v6M18 4l-8 8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>,
  fit:<path d="M4 9V4h5M18 13v5h-5M4 4l6 6M18 18l-6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>,
  hand:<path d="M8 11V5a1.5 1.5 0 0 1 3 0v5m0-1V4a1.5 1.5 0 0 1 3 0v6m0-4a1.5 1.5 0 0 1 3 0v8a5 5 0 0 1-5 5h-1a5 5 0 0 1-4-2l-3-5a1.5 1.5 0 0 1 2.500-1.500L8 13" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/>,
};
function PtIcon({n,size=18}){ return <svg width={size} height={size} viewBox="0 0 22 22" style={{display:"block"}}>{PT_ICON[n]}</svg>; }

const PLAN_VIEW_DEF={grid:true,gridCm:100,service:false,snap:false,snapCm:50,panCtl:true,zoomCtl:true,names:true,nums:false,guests:true,meals:false};

function SeatingCanvas({ boda, onPatch, store, lsId, nav }) {
  const lsKey=lsId||boda.id;
  const savedPlan=boda.plan||{};
  const [seating,setSeatingState]=useState(()=>(boda.seating||[]).map((t,i)=>({x:80+(i%4)*170,y:60+Math.floor(i/4)*160,...t})));
  const [guests,setGuestsState]=useState(boda.guests||[]);
  const seatingRef=useRef(seating); const guestsRef=useRef(guests);
  const setSeating=s=>{ const n=typeof s==="function"?s(seatingRef.current):s; seatingRef.current=n; setSeatingState(n); };
  const setGuests=g=>{ guestsRef.current=g; setGuestsState(g); };
  /* dónde se guarda este plano: por defecto en los campos principales de la boda */
  const st=store||{
    seating:async s=>{ onPatch({seating:s}); await apiUpdateBoda(boda.id,{seating:s}); },
    guests:async g=>{ onPatch({guests:g}); await apiPatchGuestTables(boda.id,g); touchBodaBase(boda.id,{guests:g}); },
    plan:async(p,extra={})=>{ onPatch({plan:p,...extra}); await apiUpdateBoda(boda.id,{plan:p,...extra}); },
  };
  const stRef=useRef(st); stRef.current=st;
  /* todas las escrituras van en fila, para que una no pise a la otra */
  const queue=useRef(Promise.resolve());
  const enqueue=fn=>{ const run=()=>Promise.resolve().then(fn).catch(()=>{}); queue.current=queue.current.then(run,run); return queue.current; };
  const saveTimer=useRef(null);
  function saveNow(){ if(saveTimer.current){ clearTimeout(saveTimer.current); saveTimer.current=null; } const s=seatingRef.current; return enqueue(()=>stRef.current.seating(s)); }
  function saveSoon(){ if(saveTimer.current) clearTimeout(saveTimer.current); saveTimer.current=setTimeout(()=>{ saveTimer.current=null; saveNow(); },500); }
  const saveGuestsNow=g=>enqueue(()=>stRef.current.guests(g));
  useEffect(()=>()=>{ if(saveTimer.current){ clearTimeout(saveTimer.current); const s=seatingRef.current; stRef.current.seating(s).catch(()=>{}); } },[]);

  const [floorUrl,setFloorUrl]=useState(()=>{ try{return boda.floorUrl||localStorage.getItem("tt_floor_"+lsKey)||"";}catch{return boda.floorUrl||"";} });
  const [bgNat,setBgNat]=useState(null);
  const [selIds,setSelIds]=useState([]);
  const [pendingGuest,setPendingGuest]=useState(null);
  const [view,setView]=useState({...PLAN_VIEW_DEF,...(savedPlan.view||{})});
  /* Escala única del plano: px de lienzo por metro real. Todo (mesas, elementos,
     cuadrícula, líneas de medida) se dibuja con esta escala. Se guarda en la boda. */
  const [pxPerM,setPxPerM]=useState(()=>{ if(Number(savedPlan.pxPerM)>0) return Number(savedPlan.pxPerM); try{const v=Number(localStorage.getItem("tt_tvscale_"+lsKey));return v?v*100:50;}catch{return 50;} });
  const [calibrated,setCalibrated]=useState(!!savedPlan.calibrated);
  const [bgScale,setBgScale]=useState(()=>{ if(Number(savedPlan.bgScale)>0) return Number(savedPlan.bgScale); try{const v=Number(localStorage.getItem("tt_bgscale_"+lsKey));return v||1;}catch{return 1;} });
  const [bgLocked,setBgLocked]=useState(savedPlan.bgLocked!==false);
  const [bgOpacity,setBgOpacity]=useState(Number(savedPlan.bgOpacity)>0?Number(savedPlan.bgOpacity):0.55);
  const [unit,setUnit]=useState(savedPlan.unit==="ft"?"ft":"m");
  const [measures,setMeasures]=useState(()=>Array.isArray(savedPlan.measures)?savedPlan.measures:[]);
  const [drawLine,setDrawLine]=useState(null);   // línea en curso (medir / definir escala)
  const [calibLine,setCalibLine]=useState(null); // línea de escala esperando su medida real
  const [calibVal,setCalibVal]=useState("");
  const [calibUnit,setCalibUnit]=useState(savedPlan.unit==="ft"?"ft":"m");
  const [bgOff,setBgOffState]=useState({x:Number(savedPlan.bgX)||0,y:Number(savedPlan.bgY)||0}); // posición de la imagen en el lienzo
  const bgOffRef=useRef(bgOff); const setBgOff=o=>{ bgOffRef.current=o; setBgOffState(o); };
  const tableVizScale=pxPerM/100;
  const planRef=useRef(null);
  planRef.current={...savedPlan,pxPerM,calibrated,bgScale,unit,measures,bgX:bgOff.x,bgY:bgOff.y,view,bgLocked,bgOpacity};
  const canvasRef=useRef(null);
  const scrollRef=useRef(null);
  const [zoom,setZoom]=useState(1);
  const [mode,setMode]=useState("layout");      // "layout" (plano) | "seating" (asientos)
  const [tool,setTool]=useState("none");        // "none" | "measure" | "calibrate" | "pan"
  const [topTab,setTopTab]=useState("shape");   // shape | style | canvas
  const [botTab,setBotTab]=useState("library"); // library | venues | guests
  const [sideOpen,setSideOpen]=useState(true);
  const [menu,setMenu]=useState(null);          // insert | align | order | plan | help
  const [libQ,setLibQ]=useState("");
  const [guestQ,setGuestQ]=useState("");
  const [guestAll,setGuestAll]=useState(false);
  const [marquee,setMarquee]=useState(null);
  const [busy,setBusy]=useState(null);
  const [space,setSpace]=useState(false);
  const spaceRef=useRef(false);
  const gest=useRef(null);
  const noClick=useRef(false);
  const clip=useRef([]);
  const hist=useRef({undo:[],redo:[]});
  const lastSnap=useRef({key:"",t:0});
  const [,bump]=useState(0);
  const keyH=useRef(null);

  const clampZ=z=>Math.round(Math.max(0.3,Math.min(4,z))*10)/10;
  const clampN=(a,b,v)=>Math.max(a,Math.min(b,v));
  const s=tableVizScale;
  const W0=bgNat?Math.min(1100,780*bgNat.w/bgNat.h):1100, H0=bgNat?W0*bgNat.h/bgNat.w:780;
  const bgW=W0*bgScale, bgH=H0*bgScale;
  const bgSel=selIds[0]==="__bg";
  const lineMode=tool==="measure"||tool==="calibrate";
  const uLbl=unit==="ft"?"ft":"m";
  const cmToU=cm=>Number((unit==="ft"?cm/30.48:cm/100).toFixed(2));
  const uToCm=v=>unit==="ft"?v*30.48:v*100;
  const pxToU=px=>cmToU(px/pxPerM*100);
  const uToPx=v=>uToCm(v)/100*pxPerM;

  /* ── Historial (deshacer / rehacer) ── */
  const assignOf=g=>{ const a={}; g.forEach(x=>{ if(x.tableId) a[x.id]=x.tableId; }); return a; };
  function snap(key){
    const now=Date.now();
    if(key&&lastSnap.current.key===key&&now-lastSnap.current.t<1500){ lastSnap.current.t=now; return; }
    lastSnap.current={key:key||"",t:now};
    const h=hist.current; h.undo.push({seating:seatingRef.current,assign:assignOf(guestsRef.current)});
    if(h.undo.length>80) h.undo.shift(); h.redo=[]; bump(n=>n+1);
  }
  function restore(sn){
    const g0=guestsRef.current;
    const g=g0.map(x=>(x.tableId||"")===(sn.assign[x.id]||"")?x:{...x,tableId:sn.assign[x.id]||""});
    const gch=g.some((x,i)=>x!==g0[i]);
    setSeating(sn.seating); if(gch) setGuests(g);
    setSelIds(ids=>ids.filter(id=>sn.seating.some(t=>t.id===id)));
    saveNow(); if(gch) saveGuestsNow(g);
  }
  function undo(){ const h=hist.current; if(!h.undo.length) return; const sn=h.undo.pop(); h.redo.push({seating:seatingRef.current,assign:assignOf(guestsRef.current)}); lastSnap.current={key:"",t:0}; bump(n=>n+1); restore(sn); }
  function redo(){ const h=hist.current; if(!h.redo.length) return; const sn=h.redo.pop(); h.undo.push({seating:seatingRef.current,assign:assignOf(guestsRef.current)}); lastSnap.current={key:"",t:0}; bump(n=>n+1); restore(sn); }

  /* Guarda la escala/medidas/preferencias del plano (y opcionalmente otros campos) en una sola escritura */
  function persistPlan(over={},extra={}){ const p={...planRef.current,...over}; planRef.current=p; return enqueue(()=>stRef.current.plan(p,extra)); }
  function setV(patch){ const v={...view,...patch}; setView(v); persistPlan({view:v}); }
  /* escala real en pantalla del lienzo (zoom propio + cualquier zoom de la página) */
  function canvasPt(e){ const r=canvasRef.current.getBoundingClientRect(); const z=r.width/1100||1; return {x:(e.clientX-r.left)/z,y:(e.clientY-r.top)/z}; }
  function applyCalibration(){
    if(!calibLine) return;
    const val=parseFloat(String(calibVal).replace(",","."));
    if(!(val>0)) return;
    const meters=calibUnit==="ft"?val*FT_IN_M:val;
    const lenPx=Math.hypot(calibLine.x2-calibLine.x1,calibLine.y2-calibLine.y1);
    const next=Math.max(2,Math.min(2000,lenPx/meters));
    setPxPerM(next); setCalibrated(true); setCalibLine(null); setCalibVal(""); setTool("none");
    persistPlan({pxPerM:next,calibrated:true});
  }

  /* ── Geometría ── */
  const localCenter=t=>{ const b=vizBox(t); return [(b.x+b.w/2)*s,(b.y+b.h/2)*s]; };
  const worldCenter=t=>{ const [lx,ly]=localCenter(t); const [ox,oy]=rotv(lx,ly,t.rotation||0); return {x:(t.x||0)+ox,y:(t.y||0)+oy}; };
  const rotAround=(t,r,c)=>{ const [lx,ly]=localCenter(t); const [ox,oy]=rotv(lx,ly,r); return {...t,rotation:r,x:c.x-ox,y:c.y-oy}; };
  const aabb=t=>{ const b=vizBox(t), c=worldCenter(t), a=(t.rotation||0)*Math.PI/180; const hw=(Math.abs(Math.cos(a))*b.w+Math.abs(Math.sin(a))*b.h)/2*s, hh=(Math.abs(Math.sin(a))*b.w+Math.abs(Math.cos(a))*b.h)/2*s; return {x0:c.x-hw,y0:c.y-hh,x1:c.x+hw,y1:c.y+hh,cx:c.x,cy:c.y}; };
  const sizeLabel=n=>isMesaEl(n)&&n.shape==="Redonda"?`Ø ${n.w||""} cm`:`${n.w||""}×${n.h||""} cm`;

  /* ── Cambios sobre elementos ── */
  function patchEls(ids,fn,key){
    snap(key);
    setSeating(prev=>prev.map(t=>ids.includes(t.id)?fn(t):t));
    saveSoon();
  }
  const elIds=selIds.filter(i=>i!=="__bg");
  function updateSel(patch,key){
    patchEls(elIds,t=>{ const n={...t,...patch}; if("w" in patch||"h" in patch||"shape" in patch) n.size=sizeLabel(n); return n; },key||("f:"+Object.keys(patch).join(",")));
  }
  function setRotation(r){ const rr=((Math.round(r)%360)+360)%360; patchEls(elIds,t=>rotAround(t,rr,worldCenter(t)),"rot"); }
  function rotateBy(d){ patchEls(elIds,t=>rotAround(t,(((t.rotation||0)+d)%360+360)%360,worldCenter(t)),"rotby"); }
  function setCer(patch){ patchEls(elIds,t=>{ if(!t.cer) return t; const cer={...t.cer,...patch}; const g=genCeremony(cer); return {...t,cer,chairs:g.chairs,chairSize:g.chairSize,w:String(g.w),h:String(g.h),size:`${g.w}×${g.h} cm`}; },"cer"); }
  function deleteSel(){
    if(!elIds.length) return; snap();
    const next=seatingRef.current.filter(t=>!elIds.includes(t.id));
    const g0=guestsRef.current, g=g0.map(x=>elIds.includes(x.tableId)?{...x,tableId:""}:x), gch=g.some((x,i)=>x!==g0[i]);
    setSeating(next); if(gch) setGuests(g); setSelIds([]);
    saveNow(); if(gch) saveGuestsNow(g);
  }
  function viewCenter(){ const el=scrollRef.current; if(!el) return {x:550,y:390}; return {x:clampN(40,1060,(el.scrollLeft+el.clientWidth/2)/zoom),y:clampN(40,740,(el.scrollTop+el.clientHeight/2)/zoom)}; }
  function placeAt(t,at){ const [lx,ly]=localCenter(t); const [ox,oy]=rotv(lx,ly,t.rotation||0); return {...t,x:clampN(0,1080,at.x-ox),y:clampN(0,760,at.y-oy)}; }
  function addEls(list){ snap(); const next=[...seatingRef.current,...list]; setSeating(next); setSelIds(list.map(t=>t.id)); setTopTab("shape"); saveNow(); }
  function insertItem(it,at){
    let t;
    if(it.k==="mesa"){
      const n=seatingRef.current.filter(isMesaEl).length+1;
      t={id:uid(),type:"mesa",name:it.seats>0?`Mesa ${n}`:it.n,shape:it.shape,seats:it.seats,w:String(it.w),h:String(it.h),rotation:0};
    }else if(it.k==="cer"){
      const g=genCeremony(it.cer);
      t={id:uid(),type:"sillas",name:it.n,seats:0,shape:"",cer:it.cer,chairs:g.chairs,chairSize:g.chairSize,w:String(g.w),h:String(g.h),rotation:0};
    }else{
      t={id:uid(),type:it.type,name:it.n,seats:0,shape:"",w:String(it.w),h:String(it.h),rotation:0,...(it.emoji?{emoji:it.emoji}:{}),...(it.fontSize?{fontSize:it.fontSize}:{})};
    }
    t.size=sizeLabel(t);
    addEls([placeAt(t,at||viewCenter())]);
    if(mode!=="layout") setMode("layout");
  }
  function duplicateSel(){ const src=seatingRef.current.filter(t=>elIds.includes(t.id)); if(!src.length) return; const d=0.3*pxPerM; addEls(src.map(t=>({...t,id:uid(),x:(t.x||0)+d,y:(t.y||0)+d,locked:false}))); }
  function copySel(){ clip.current=seatingRef.current.filter(t=>elIds.includes(t.id)); }
  function pasteClip(){ if(!clip.current.length) return; const d=0.3*pxPerM; addEls(clip.current.map(t=>({...t,id:uid(),x:(t.x||0)+d,y:(t.y||0)+d,locked:false}))); }
  function alignSel(how){
    const els=seatingRef.current.filter(t=>elIds.includes(t.id)&&!t.locked); if(els.length<2) return;
    const bx=els.map(t=>({t,b:aabb(t)}));
    const X0=Math.min(...bx.map(o=>o.b.x0)), X1=Math.max(...bx.map(o=>o.b.x1)), Y0=Math.min(...bx.map(o=>o.b.y0)), Y1=Math.max(...bx.map(o=>o.b.y1));
    const mv={};
    if(how==="dh"||how==="dv"){
      const ax=how==="dh"?"cx":"cy"; const sorted=[...bx].sort((a,b)=>a.b[ax]-b.b[ax]); const a0=sorted[0].b[ax], a1=sorted[sorted.length-1].b[ax];
      sorted.forEach((o,i)=>{ const target=a0+(a1-a0)*i/(sorted.length-1); mv[o.t.id]=how==="dh"?[target-o.b.cx,0]:[0,target-o.b.cy]; });
    }else bx.forEach(o=>{
      const b=o.b;
      mv[o.t.id]=how==="l"?[X0-b.x0,0]:how==="r"?[X1-b.x1,0]:how==="c"?[(X0+X1)/2-b.cx,0]:how==="t"?[0,Y0-b.y0]:how==="b"?[0,Y1-b.y1]:[0,(Y0+Y1)/2-b.cy];
    });
    patchEls(Object.keys(mv),t=>({...t,x:(t.x||0)+mv[t.id][0],y:(t.y||0)+mv[t.id][1]}));
  }
  function orderSel(how){
    if(!elIds.length) return; snap();
    const all=seatingRef.current, sel=all.filter(t=>elIds.includes(t.id)), rest=all.filter(t=>!elIds.includes(t.id));
    let next;
    if(how==="front") next=[...rest,...sel];
    else if(how==="back") next=[...sel,...rest];
    else{
      next=[...all]; const idx=next.map((t,i)=>elIds.includes(t.id)?i:-1).filter(i=>i>=0);
      if(how==="fwd"){ for(let k=idx.length-1;k>=0;k--){ const i=idx[k]; if(i<next.length-1&&!elIds.includes(next[i+1].id)){ [next[i],next[i+1]]=[next[i+1],next[i]]; } } }
      else{ for(let k=0;k<idx.length;k++){ const i=idx[k]; if(i>0&&!elIds.includes(next[i-1].id)){ [next[i],next[i-1]]=[next[i-1],next[i]]; } } }
    }
    setSeating(next); saveNow();
  }
  function assignGuest(gId,tId){ snap(); const u=guestsRef.current.map(g=>g.id===gId?{...g,tableId:tId}:g); setGuests(u); saveGuestsNow(u); }

  /* ── Gestos del ratón ── */
  function insideBg(p){ return p.x>=bgOff.x&&p.x<=bgOff.x+bgW&&p.y>=bgOff.y&&p.y<=bgOff.y+bgH; }
  function onElDown(e,t){
    if(e.button!==0||tool!=="none"||spaceRef.current) return;   // medir / mover lienzo: lo maneja el lienzo
    if(mode==="seating"){ e.stopPropagation(); return; }
    if(t.locked) return;                                        // bloqueado: solo con doble clic
    e.stopPropagation(); e.preventDefault(); noClick.current=false;
    if(document.activeElement&&document.activeElement.blur) document.activeElement.blur();
    setMenu(null);
    if(e.shiftKey){ setSelIds(ids=>ids.includes(t.id)?ids.filter(i=>i!==t.id):[...ids.filter(i=>i!=="__bg"),t.id]); return; }
    const ids=selIds.includes(t.id)?elIds:[t.id];
    if(!selIds.includes(t.id)) setSelIds([t.id]);
    const orig={}; seatingRef.current.forEach(x=>{ if(ids.includes(x.id)&&!x.locked) orig[x.id]={x:x.x||0,y:x.y||0}; });
    gest.current={kind:"move",start:canvasPt(e),orig,lead:t.id,moved:false}; setBusy("move");
  }
  function onHandleDown(e,t,hx,hy){
    if(e.button!==0) return; e.stopPropagation(); e.preventDefault();
    gest.current={kind:"resize",start:canvasPt(e),t0:t,b0:vizBox(t),hx,hy,moved:false}; setBusy("resize");
  }
  function onRotDown(e,t){
    if(e.button!==0) return; e.stopPropagation(); e.preventDefault();
    gest.current={kind:"rotate",id:t.id,c:worldCenter(t),moved:false}; setBusy("rotate");
  }
  function onCanvasDown(e){
    noClick.current=false;
    if(e.button===1||(e.button===0&&(tool==="pan"||spaceRef.current))){
      e.preventDefault(); const el=scrollRef.current;
      gest.current={kind:"pan",sx:e.clientX,sy:e.clientY,sl:el.scrollLeft,st:el.scrollTop,moved:false}; setBusy("pan"); return;
    }
    if(e.button!==0) return;
    e.preventDefault();
    if(document.activeElement&&document.activeElement.blur) document.activeElement.blur();
    const p=canvasPt(e);
    if(lineMode){ setCalibLine(null); const line={x1:p.x,y1:p.y,x2:p.x,y2:p.y}; gest.current={kind:"line",line}; setDrawLine(line); return; }
    if(mode==="layout"&&bgSel&&!bgLocked&&floorUrl&&insideBg(p)){ gest.current={kind:"bg",start:p,o:{...bgOffRef.current},moved:false}; setBusy("move"); return; }
    gest.current={kind:"marquee",start:p,box:null};
  }
  function onCanvasMove(e){
    const g=gest.current; if(!g) return;
    if(g.kind==="pan"){ g.moved=true; const el=scrollRef.current; el.scrollLeft=g.sl-(e.clientX-g.sx); el.scrollTop=g.st-(e.clientY-g.sy); return; }
    const p=canvasPt(e);
    if(g.kind==="line"){
      let {x,y}=p; if(e.shiftKey){ if(Math.abs(x-g.line.x1)>Math.abs(y-g.line.y1)) y=g.line.y1; else x=g.line.x1; }
      g.line={...g.line,x2:x,y2:y}; setDrawLine(g.line); return;
    }
    if(g.kind==="marquee"){ g.box={x1:g.start.x,y1:g.start.y,x2:p.x,y2:p.y}; if(Math.hypot(p.x-g.start.x,p.y-g.start.y)>4) setMarquee(g.box); return; }
    const dx=p.x-g.start?.x, dy=p.y-g.start?.y;
    if(g.kind==="move"){
      if(!g.moved){ if(Math.hypot(dx,dy)<3) return; g.moved=true; snap(); }
      let ddx=dx, ddy=dy; const o=g.orig[g.lead];
      if(o){
        let nx=o.x+dx, ny=o.y+dy;
        if(view.snap&&!e.ctrlKey&&!e.altKey){ const st2=(view.snapCm||50)/100*pxPerM; nx=Math.round(nx/st2)*st2; ny=Math.round(ny/st2)*st2; }
        nx=clampN(0,1080,nx); ny=clampN(0,760,ny); ddx=nx-o.x; ddy=ny-o.y;
      }
      setSeating(prev=>prev.map(t=>g.orig[t.id]?{...t,x:g.orig[t.id].x+ddx,y:g.orig[t.id].y+ddy}:t));
      return;
    }
    if(g.kind==="bg"){ if(!g.moved&&Math.hypot(dx,dy)<3) return; g.moved=true; setBgOff({x:g.o.x+dx,y:g.o.y+dy}); return; }
    if(g.kind==="resize"){
      if(!g.moved){ if(Math.hypot(dx,dy)<2) return; g.moved=true; snap(); }
      const t0=g.t0, b0=g.b0, [lx,ly]=rotv(dx,dy,-(t0.rotation||0)); const cx=lx/s, cy=ly/s;
      let w1=b0.ew, h1=b0.eh;
      if(b0.round){ const d=g.hx&&g.hy?(g.hx*cx+g.hy*cy)/2:g.hx?g.hx*cx:g.hy*cy; w1=h1=clampN(50,400,Math.round(b0.ew+d)); }
      else{
        if(g.hx) w1=Math.round(b0.ew+g.hx*cx); if(g.hy) h1=Math.round(b0.eh+g.hy*cy);
        if(isMesaEl(t0)){ w1=clampN(60,1200,w1); h1=clampN(40,300,h1); } else { w1=clampN(20,3000,w1); h1=clampN(20,3000,h1); }
      }
      const n={...t0,w:String(w1),h:String(h1)}; n.size=sizeLabel(n);
      if(t0.type==="sillas"&&Array.isArray(t0.chairs)) n.chairs=t0.chairs.map(c=>({x:c.x*w1/b0.ew,y:c.y*h1/b0.eh}));
      const b1=vizBox(n); const shx=g.hx<0?-(b1.w-b0.w):0, shy=g.hy<0?-(b1.h-b0.h):0;
      const [wx,wy]=rotv(shx*s,shy*s,t0.rotation||0);
      n.x=(t0.x||0)+wx; n.y=(t0.y||0)+wy;
      setSeating(prev=>prev.map(t=>t.id===t0.id?n:t));
      return;
    }
    if(g.kind==="rotate"){
      if(!g.moved){ g.moved=true; snap(); }
      let r=Math.round(Math.atan2(p.y-g.c.y,p.x-g.c.x)*180/Math.PI+90); r=((r%360)+360)%360;
      if(e.shiftKey) r=(Math.round(r/15)*15)%360;
      setSeating(prev=>prev.map(t=>t.id===g.id?rotAround(t,r,g.c):t));
    }
  }
  function onCanvasUp(){
    const g=gest.current; gest.current=null; setBusy(null);
    if(!g) return;
    if(g.kind==="line"){
      const d=g.line; setDrawLine(null); noClick.current=true;
      if(Math.hypot(d.x2-d.x1,d.y2-d.y1)>=6){
        if(tool==="calibrate"){ setCalibLine(d); setCalibVal(""); }
        else { const ms=[...measures,{...d,id:uid()}]; setMeasures(ms); persistPlan({measures:ms}); }
      }
      return;
    }
    if(g.kind==="marquee"){
      setMarquee(null);
      const m=g.box;
      if(m&&Math.hypot(m.x2-m.x1,m.y2-m.y1)>4){
        noClick.current=true;
        const x0=Math.min(m.x1,m.x2), x1=Math.max(m.x1,m.x2), y0=Math.min(m.y1,m.y2), y1=Math.max(m.y1,m.y2);
        setSelIds(seatingRef.current.filter(t=>{ if(t.locked) return false; const c=worldCenter(t); return c.x>=x0&&c.x<=x1&&c.y>=y0&&c.y<=y1; }).map(t=>t.id));
      }
      return;
    }
    if(g.kind==="pan"){ if(g.moved) noClick.current=true; return; }
    if(g.kind==="bg"){ if(g.moved){ noClick.current=true; persistPlan({bgX:bgOffRef.current.x,bgY:bgOffRef.current.y}); } return; }
    if(g.moved){ noClick.current=true; saveNow(); }   // el clic que sigue al arrastre no debe deseleccionar
  }
  function fitView(){ const el=scrollRef.current; if(!el) return; setZoom(clampZ(Math.floor(Math.min(el.clientWidth/1100,el.clientHeight/780)*10)/10)); el.scrollLeft=0; el.scrollTop=0; }
  function toggleMeasure(){ setCalibLine(null); setDrawLine(null); setTool(t=>t==="measure"?"none":"measure"); }
  function startCalibrate(){ setCalibLine(null); setDrawLine(null); setTool("calibrate"); setMenu(null); }

  /* Ctrl/⌘ + rueda = zoom (la rueda sola desplaza el plano, como en AislePlanner) */
  useEffect(()=>{
    const el=scrollRef.current; if(!el) return;
    const h=e=>{ if(e.ctrlKey||e.metaKey){ e.preventDefault(); setZoom(z=>clampZ(z+(e.deltaY>0?-0.1:0.1))); } };
    el.addEventListener("wheel",h,{passive:false}); return ()=>el.removeEventListener("wheel",h);
  },[]);
  /* Atajos de teclado */
  keyH.current=e=>{
    const ae=document.activeElement; const typing=ae&&(/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)||ae.isContentEditable);
    if(e.type==="keyup"){ if(e.code==="Space"){ spaceRef.current=false; setSpace(false); } return; }
    if(typing) return;
    const mod=e.metaKey||e.ctrlKey, c=e.code;
    if(c==="Space"){ e.preventDefault(); if(!spaceRef.current){ spaceRef.current=true; setSpace(true); } return; }
    if(mod&&c==="KeyZ"){ e.preventDefault(); if(e.shiftKey) redo(); else undo(); return; }
    if(mod&&c==="KeyY"){ e.preventDefault(); redo(); return; }
    if(mod&&e.shiftKey&&c==="KeyM"){ e.preventDefault(); toggleMeasure(); return; }
    if(mod&&e.shiftKey&&c==="KeyG"){ e.preventDefault(); setV({grid:!view.grid}); return; }
    if(mod&&e.shiftKey&&c==="KeyS"){ e.preventDefault(); setV({service:!view.service}); return; }
    if(mod&&e.shiftKey&&c==="KeyL"){ e.preventDefault(); setV(e.altKey?{names:!view.names}:{nums:!view.nums}); return; }
    if(mod&&e.shiftKey&&c==="Digit1"){ e.preventDefault(); setSideOpen(v=>!v); return; }
    if(mod&&(c==="Equal"||c==="NumpadAdd")){ e.preventDefault(); setZoom(z=>clampZ(z+0.1)); return; }
    if(mod&&(c==="Minus"||c==="NumpadSubtract")){ e.preventDefault(); setZoom(z=>clampZ(z-0.1)); return; }
    if(mod&&c==="Digit0"){ e.preventDefault(); fitView(); return; }
    if(c==="Escape"){ if(tool!=="none"){ setTool("none"); setCalibLine(null); setDrawLine(null); } else setSelIds([]); setPendingGuest(null); setMenu(null); return; }
    if(mode!=="layout") return;
    if(mod&&c==="KeyD"){ e.preventDefault(); duplicateSel(); return; }
    if(mod&&c==="KeyC"){ copySel(); return; }
    if(mod&&c==="KeyV"){ if(clip.current.length){ e.preventDefault(); pasteClip(); } return; }
    if((c==="Delete"||c==="Backspace")&&elIds.length){ e.preventDefault(); deleteSel(); return; }
    if(/^Arrow/.test(c)&&elIds.length){
      e.preventDefault();
      const d=(e.shiftKey?10:1)/100*pxPerM, dx=c==="ArrowLeft"?-d:c==="ArrowRight"?d:0, dy=c==="ArrowUp"?-d:c==="ArrowDown"?d:0;
      patchEls(elIds,t=>t.locked?t:{...t,x:(t.x||0)+dx,y:(t.y||0)+dy},"nudge");
    }
  };
  useEffect(()=>{ const h=e=>keyH.current&&keyH.current(e); window.addEventListener("keydown",h); window.addEventListener("keyup",h); return ()=>{ window.removeEventListener("keydown",h); window.removeEventListener("keyup",h); }; },[]);

  /* ── Imagen del plano ── */
  function setFloor(u){
    setFloorUrl(u); setBgNat(null);
    try{ if(u) localStorage.setItem("tt_floor_"+lsKey,u); else localStorage.removeItem("tt_floor_"+lsKey); }catch{}
    /* imagen nueva = escala sin definir */
    setCalibrated(false); setBgOff({x:0,y:0}); setBgScale(1); if(!u) setSelIds(ids=>ids.filter(i=>i!=="__bg"));
    if(!u||u.startsWith("/")||u.startsWith("http")) persistPlan({calibrated:false,bgX:0,bgY:0,bgScale:1},{floorUrl:u});
  }
  async function handleFloorFile(e){
    const file=e.target.files[0]; if(!file) return; e.target.value="";
    try{
      /* se sube a Storage para que todo el equipo vea el mismo plano */
      const ext=(file.name.split(".").pop()||"jpg").toLowerCase();
      const path=`${boda.id}/plano_${uid()}.${ext}`;
      const {data:up,error}=await supabase.storage.from("boda-contratos").upload(path,file,{contentType:file.type,upsert:true});
      if(error) throw error;
      setFloor(supabase.storage.from("boda-contratos").getPublicUrl(up.path).data.publicUrl);
    }catch{
      /* sin conexión a Storage: queda solo en este navegador */
      const reader=new FileReader();
      reader.onload=ev=>setFloor(ev.target.result);
      reader.readAsDataURL(file);
    }
    setMenu(null);
  }
  /* Tamaño real de la imagen: escribir su ancho fija la escala del plano (px por metro) */
  function setBgWidthU(v){ const m=uToCm(v)/100; if(!(m>0)) return; const next=clampN(2,2000,bgW/m); setPxPerM(next); setCalibrated(true); persistPlan({pxPerM:next,calibrated:true}); }

  /* ── Derivados ── */
  const tables=seating.filter(isMesaEl);
  const assigned=guests.filter(g=>g.tableId&&seating.find(t=>t.id===g.tableId));
  const unassigned=guests.filter(g=>!g.tableId||!seating.find(t=>t.id===g.tableId));
  const selTable=selIds.length===1&&!bgSel?seating.find(t=>t.id===selIds[0])||null:null;
  const selGuests=selTable?guests.filter(g=>g.tableId===selTable.id):[];
  const pendingName=pendingGuest?guests.find(g=>g.id===pendingGuest)?.name:"";
  const seatCount=seating.reduce((a,t)=>a+(isMesaEl(t)?(t.seats||0):t.type==="sillas"?(t.chairs||[]).length:0),0);
  const gridPx=((view.gridCm||100)/100)*pxPerM;          // px reales por cuadro
  const gridOn=view.grid&&gridPx>=6;
  /* barra de escala: la longitud "redonda" que quede entre ~40 y ~200 px */
  const barSteps=unit==="ft"?[1,2,5,10,20,50,100]:[0.5,1,2,5,10,20,50];
  const barUnitM=unit==="ft"?FT_IN_M:1;
  const barVal=barSteps.find(v=>v*barUnitM*pxPerM*zoom>=36)||barSteps[barSteps.length-1];
  const barPx=Math.min(220,barVal*barUnitM*pxPerM*zoom);
  const lenLabel=px=>{ const m=px/pxPerM; return unit==="ft"?`${(m/FT_IN_M).toFixed(2)}ft`:`${m.toFixed(2)}m`; };
  const GOLD=R.gold, GOLDD=R.accent;
  const tbBtn=(on,dis)=>({background:on?GOLD:"transparent",color:dis?"rgba(26,24,20,.22)":on?"#fff":GOLDD,border:"none",borderRadius:3,width:30,height:28,display:"inline-flex",alignItems:"center",justifyContent:"center",cursor:dis?"default":"pointer",padding:0});
  const tabBtn=on=>({flex:1,background:on?GOLD:R.white,color:on?"#fff":"#a8a29e",border:"none",borderRight:`1px solid ${R.border}`,padding:"9px 0",fontSize:10,letterSpacing:".14em",cursor:"pointer",fontFamily:"'Jost',sans-serif",fontWeight:500});
  const menuBox={position:"absolute",top:"calc(100% + 4px)",background:R.white,border:`1px solid ${R.border}`,boxShadow:"0 8px 24px rgba(0,0,0,.14)",borderRadius:4,padding:"4px 0",zIndex:300,minWidth:190};
  const menuItem=dis=>({display:"block",width:"100%",textAlign:"left",background:"none",border:"none",padding:"7px 14px",fontSize:12,color:dis?"#c4bfb8":R.text,cursor:dis?"default":"pointer",fontFamily:"'Jost',sans-serif",whiteSpace:"nowrap"});
  const ROW={display:"flex",alignItems:"center",gap:8,marginBottom:8};
  const LBL={width:66,flexShrink:0,textAlign:"right",fontSize:11,color:R.text2,fontFamily:"'Jost',sans-serif"};
  const CAP={fontSize:9,color:R.muted,textAlign:"center",marginTop:2,fontFamily:"'Jost',sans-serif"};
  const TXT={border:`1px solid ${R.border}`,borderRadius:3,padding:"4px 7px",fontSize:11,fontFamily:"'Jost',sans-serif",color:R.text,background:R.white,outline:"none",boxSizing:"border-box",height:26,minWidth:0};
  const BTN_SM={background:"transparent",color:R.text2,border:`1px solid ${R.border}`,borderRadius:3,padding:"5px 10px",fontSize:11,cursor:"pointer",fontFamily:"'Jost',sans-serif"};
  const chk=(on,label,onChange,hint)=>(
    <label style={{display:"flex",alignItems:"flex-start",gap:7,fontSize:11,color:R.text,cursor:"pointer",fontFamily:"'Jost',sans-serif",lineHeight:1.35}}>
      <input type="checkbox" checked={!!on} onChange={e=>onChange(e.target.checked)} style={{accentColor:GOLD,margin:"1px 0 0",width:14,height:14,flexShrink:0}}/>
      <span>{label}{hint&&<span style={{display:"block",fontSize:9.5,color:R.muted}}>{hint}</span>}</span>
    </label>
  );
  const curPlanName=nav?(nav.list.find(p=>p.id===nav.active)||nav.list[0]).name:"Plano";
  const libFiltered=AP_LIBRARY.map(([cat,items])=>[cat,items.filter(it=>!libQ.trim()||(it.n+" "+cat).toLowerCase().includes(libQ.trim().toLowerCase()))]).filter(([,items])=>items.length);
  const guestList=(guestAll?guests:unassigned).filter(g=>!guestQ.trim()||(g.name||"").toLowerCase().includes(guestQ.trim().toLowerCase()));
  const hs=7/(s*zoom||1);   // tamaño de las agarraderas en unidades locales (constante en pantalla)

  /* ── Panel FORMA ── */
  function shapePanel(){
    if(bgSel&&floorUrl) return(
      <div>
        <p style={{fontSize:10,letterSpacing:".1em",color:R.muted,margin:"0 0 10px",textTransform:"uppercase"}}>Imagen del plano</p>
        <div style={ROW}><span style={LBL}>Posición</span>
          <div><PlanNum value={pxToU(bgOff.x)} suffix={uLbl} disabled={bgLocked} onCommit={v=>{ const o={x:uToPx(v),y:bgOffRef.current.y}; setBgOff(o); persistPlan({bgX:o.x,bgY:o.y}); }}/><div style={CAP}>X</div></div>
          <div><PlanNum value={pxToU(bgOff.y)} suffix={uLbl} disabled={bgLocked} onCommit={v=>{ const o={x:bgOffRef.current.x,y:uToPx(v)}; setBgOff(o); persistPlan({bgX:o.x,bgY:o.y}); }}/><div style={CAP}>Y</div></div>
        </div>
        <div style={ROW}><span style={LBL}>Tamaño</span>
          <div><PlanNum value={pxToU(bgW)} suffix={uLbl} min={0.1} onCommit={setBgWidthU}/><div style={CAP}>Ancho</div></div>
          <div><PlanNum value={pxToU(bgH)} suffix={uLbl} min={0.1} onCommit={v=>setBgWidthU(v*bgW/bgH)}/><div style={CAP}>Alto</div></div>
        </div>
        <div style={{...ROW,alignItems:"flex-start"}}><span style={LBL}>Bloqueada</span>
          {chk(bgLocked,"",v=>{ setBgLocked(v); persistPlan({bgLocked:v}); },"Los objetos bloqueados solo se seleccionan con doble clic")}
        </div>
        <div style={ROW}><span style={LBL}>Opacidad</span>
          <input type="range" min={0.15} max={1} step={0.05} value={bgOpacity} onChange={e=>setBgOpacity(Number(e.target.value))} onPointerUp={()=>persistPlan()} onKeyUp={()=>persistPlan()} style={{flex:1,accentColor:GOLD}}/>
        </div>
        <button onClick={startCalibrate} style={{...BTN_SM,width:"100%",background:GOLD,borderColor:GOLD,color:"#fff",letterSpacing:".08em",marginBottom:6}}>DEFINIR ESCALA DE LA IMAGEN</button>
        <p style={{fontSize:10,color:calibrated?"#166534":R.muted,margin:"0 0 8px",lineHeight:1.4}}>{calibrated?"✓ Escala definida: las medidas del plano son reales.":"Dibuja una línea sobre una medida conocida (una pared, una puerta) y escribe cuánto mide."}</p>
        <div style={{display:"flex",gap:6}}>
          <label style={{...BTN_SM,flex:1,textAlign:"center"}}>Cambiar imagen<input type="file" accept="image/*" onChange={handleFloorFile} style={{display:"none"}}/></label>
          <button onClick={()=>setFloor("")} style={{...BTN_SM,color:"#b91c1c"}}>Quitar</button>
        </div>
      </div>
    );
    if(selIds.length>1) return(
      <div>
        <p style={{fontSize:12,color:R.text,margin:"0 0 8px"}}><strong>{selIds.length}</strong> objetos seleccionados</p>
        <p style={{fontSize:10.5,color:R.muted,margin:"0 0 10px",lineHeight:1.4}}>Arrastra uno para moverlos todos. Usa Alinear y Ordenar en la barra de arriba.</p>
        <div style={{display:"flex",gap:6}}>
          <button onClick={duplicateSel} style={{...BTN_SM,flex:1}}>Duplicar</button>
          <button onClick={deleteSel} style={{...BTN_SM,flex:1,color:"#b91c1c"}}>Borrar</button>
        </div>
      </div>
    );
    if(selTable){
      const t=selTable, b=vizBox(t), mesa=isMesaEl(t), round=mesa&&t.shape==="Redonda";
      if(mode==="seating"&&mesa) return(
        <div>
          <p style={{fontFamily:"'Cormorant Garamond',serif",fontSize:17,fontStyle:"italic",color:R.text,margin:"0 0 2px"}}>{t.name}</p>
          <p style={{fontSize:10,color:R.muted,margin:"0 0 8px",letterSpacing:".06em",textTransform:"uppercase"}}>{selGuests.length}/{t.seats||0} puestos</p>
          {selGuests.map(g=>(
            <div key={g.id} style={{marginBottom:4,background:R.cream,borderRadius:4,padding:"4px 8px",border:`1px solid ${R.border}`}}>
              <div style={{display:"flex",alignItems:"center",gap:6}}>
                <span style={{flex:1,fontSize:11,color:R.text,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{g.name}</span>
                <button onClick={()=>assignGuest(g.id,"")} title="Quitar de esta mesa" style={{background:"none",border:"none",color:R.muted,cursor:"pointer",fontSize:13,lineHeight:1,flexShrink:0}}>×</button>
              </div>
              {tables.length>1&&(
                <select defaultValue="" onChange={e=>{ if(e.target.value){ assignGuest(g.id,e.target.value); e.target.value=""; } }}
                  style={{fontSize:9,border:`1px dashed ${R.border}`,borderRadius:3,padding:"2px 4px",background:"transparent",color:R.muted,fontFamily:"'Jost',sans-serif",cursor:"pointer",width:"100%",marginTop:3}}>
                  <option value="">Mover a otra mesa…</option>
                  {tables.filter(x=>x.id!==t.id).map(x=>{ const filled=guests.filter(y=>y.tableId===x.id).length; return <option key={x.id} value={x.id} disabled={filled>=(x.seats||0)}>{x.name} ({filled}/{x.seats||0})</option>; })}
                </select>
              )}
            </div>
          ))}
          {selGuests.length>=(t.seats||0)?<p style={{fontSize:10,color:"#dc2626",margin:"8px 0 0",fontWeight:600,textAlign:"center"}}>Mesa completa</p>
            :<p style={{fontSize:10,color:R.muted,margin:"8px 0 0",lineHeight:1.4}}>Arrastra invitados desde la pestaña INVITADOS hasta esta mesa, o haz clic en un invitado y luego en la mesa.</p>}
        </div>
      );
      return(
        <div>
          <div style={ROW}><span style={LBL}>{t.type==="texto"?"Texto":"Nombre"}</span>
            {t.type==="texto"
              ?<textarea value={t.name||""} onChange={e=>updateSel({name:e.target.value},"name")} rows={2} style={{...TXT,flex:1,height:"auto",resize:"vertical"}}/>
              :<input value={t.name||""} onChange={e=>updateSel({name:e.target.value},"name")} style={{...TXT,flex:1}}/>}
          </div>
          {mesa&&<div style={ROW}><span style={LBL}>Forma</span>
            <select value={t.shape||"Redonda"} onChange={e=>updateSel({shape:e.target.value})} style={{...TXT,flex:1,cursor:"pointer"}}>{TABLE_SHAPES.map(x=><option key={x}>{x}</option>)}</select>
          </div>}
          <div style={ROW}><span style={LBL}>Posición</span>
            <div><PlanNum value={pxToU(t.x||0)} suffix={uLbl} disabled={t.locked} onCommit={v=>updateSel({x:uToPx(v)})}/><div style={CAP}>X</div></div>
            <div><PlanNum value={pxToU(t.y||0)} suffix={uLbl} disabled={t.locked} onCommit={v=>updateSel({y:uToPx(v)})}/><div style={CAP}>Y</div></div>
          </div>
          <div style={ROW}><span style={LBL}>Tamaño</span>
            {round
              ?<div><PlanNum value={cmToU(b.ew)} suffix={uLbl} min={0.1} onCommit={v=>{ const d=String(Math.round(uToCm(v))); updateSel({w:d,h:d}); }}/><div style={CAP}>Diámetro</div></div>
              :<>
                <div><PlanNum value={cmToU(b.ew)} suffix={uLbl} min={0.1} onCommit={v=>updateSel({w:String(Math.round(uToCm(v)))})}/><div style={CAP}>Largo</div></div>
                <div><PlanNum value={cmToU(b.eh)} suffix={uLbl} min={0.1} onCommit={v=>updateSel({h:String(Math.round(uToCm(v)))})}/><div style={CAP}>Ancho</div></div>
              </>}
          </div>
          {mesa&&<div style={ROW}><span style={LBL}>Sillas</span>
            <div><PlanNum value={t.seats||0} min={0} onCommit={v=>updateSel({seats:clampN(0,60,Math.round(v))})}/><div style={CAP}>Cantidad</div></div>
            <div style={{fontSize:10,color:R.muted,alignSelf:"flex-start",paddingTop:6}}>{selGuests.length} sentados</div>
          </div>}
          {t.type==="sillas"&&t.cer&&<>
            <div style={ROW}><span style={LBL}>Sillas</span>
              <div><PlanNum value={t.cer.perSide} min={1} onCommit={v=>setCer({perSide:v})}/><div style={CAP}>{t.cer.aisle>0?"Por lado":"Por fila"}</div></div>
              <div><PlanNum value={t.cer.rows} min={1} onCommit={v=>setCer({rows:v})}/><div style={CAP}>Filas</div></div>
            </div>
            <div style={ROW}><span style={LBL}>Pasillo</span>
              <div><PlanNum value={cmToU(t.cer.aisle)} suffix={uLbl} min={0} onCommit={v=>setCer({aisle:Math.round(uToCm(v))})}/><div style={CAP}>Ancho</div></div>
              <div><PlanNum value={cmToU(t.cer.step)} suffix={uLbl} min={0.4} onCommit={v=>setCer({step:Math.round(uToCm(v))})}/><div style={CAP}>Entre filas</div></div>
            </div>
            <div style={ROW}><span style={LBL}>Curva</span>
              <div><PlanNum value={Math.round((t.cer.curv||0)*100)} suffix="%" min={0} onCommit={v=>setCer({curv:clampN(0,1,v/100)})}/><div style={CAP}>Curvatura</div></div>
              <div><PlanNum value={t.cer.angle||0} suffix="°" min={0} onCommit={v=>setCer({angle:clampN(0,45,v)})}/><div style={CAP}>Ángulo</div></div>
            </div>
          </>}
          <div style={ROW}><span style={LBL}>Rotar</span>
            <div><PlanNum value={Math.round(t.rotation||0)} suffix="°" disabled={t.locked} onCommit={setRotation}/><div style={CAP}>Ángulo</div></div>
            <div style={{display:"flex",gap:4,alignSelf:"flex-start"}}>
              <button onClick={()=>rotateBy(-90)} disabled={t.locked} title="Girar 90° a la izquierda" style={{...BTN_SM,padding:"3px 8px",height:26}}>↺</button>
              <button onClick={()=>rotateBy(90)} disabled={t.locked} title="Girar 90° a la derecha" style={{...BTN_SM,padding:"3px 8px",height:26}}>↻</button>
            </div>
          </div>
          <div style={{...ROW,alignItems:"flex-start"}}><span style={LBL}>Bloqueado</span>
            {chk(t.locked,"",v=>updateSel({locked:v}),"Los objetos bloqueados solo se seleccionan con doble clic")}
          </div>
          <div style={{display:"flex",gap:6,marginTop:4}}>
            <button onClick={duplicateSel} style={{...BTN_SM,flex:1}}>Duplicar</button>
            <button onClick={deleteSel} style={{...BTN_SM,flex:1,color:"#b91c1c"}}>Borrar</button>
          </div>
        </div>
      );
    }
    return(
      <div style={{display:"flex",flexDirection:"column",gap:8}}>
        {chk(view.names,"Mostrar nombres de mesa",v=>setV({names:v}))}
        {chk(view.nums,"Mostrar números de silla",v=>setV({nums:v}))}
        {chk(view.guests,"Mostrar nombres de invitados",v=>setV({guests:v}))}
        {chk(view.meals,"Mostrar comidas",v=>setV({meals:v}))}
        <p style={{fontSize:10,color:R.muted,margin:"4px 0 0",lineHeight:1.45}}>Haz clic en un objeto para ver su posición, tamaño y rotación.{floorUrl?" Doble clic sobre la imagen del plano para moverla o definir su escala.":""}</p>
      </div>
    );
  }
  /* ── Panel ESTILO ── */
  function stylePanel(){
    const els=seating.filter(t=>elIds.includes(t.id));
    if(!els.length) return <p style={{fontSize:11,color:R.muted,margin:0,lineHeight:1.45}}>Selecciona un texto o una forma para cambiar su letra y sus colores.</p>;
    const t=els[0], styl=els.every(x=>["texto","rect","elipse"].includes(x.type));
    if(!styl) return <p style={{fontSize:11,color:R.muted,margin:0,lineHeight:1.45}}>Este objeto usa el estilo de la biblioteca. Los textos y las formas (rectángulo, elipse) sí permiten cambiar letra y colores.</p>;
    const col=(label,key,def)=>(
      <div style={ROW}><span style={LBL}>{label}</span>
        <input type="color" value={t[key]||def} onChange={e=>updateSel({[key]:e.target.value},"col"+key)} style={{width:34,height:26,padding:0,border:`1px solid ${R.border}`,borderRadius:3,background:R.white,cursor:"pointer"}}/>
        {t[key]&&<button onClick={()=>updateSel({[key]:""})} style={{...BTN_SM,padding:"3px 8px"}}>Quitar</button>}
      </div>
    );
    return(
      <div>
        <div style={ROW}><span style={LBL}>Letra</span>
          <div><PlanNum value={Number(t.fontSize)||(t.type==="texto"?36:24)} suffix="cm" min={4} onCommit={v=>updateSel({fontSize:clampN(4,400,Math.round(v))})}/><div style={CAP}>Tamaño</div></div>
          <label style={{display:"flex",alignItems:"center",gap:5,fontSize:11,alignSelf:"flex-start",paddingTop:5,cursor:"pointer"}}><input type="checkbox" checked={!!t.bold} onChange={e=>updateSel({bold:e.target.checked})} style={{accentColor:GOLD}}/>Negrita</label>
        </div>
        {col("Texto","color","#1a1814")}
        {t.type!=="texto"&&col("Relleno","fill","#ffffff")}
        {t.type!=="texto"&&col("Línea","stroke","#6b7280")}
      </div>
    );
  }
  /* ── Panel LIENZO ── */
  function canvasPanel(){
    return(
      <div>
        <div style={ROW}><span style={LBL}>Unidades</span>
          <select value={unit} onChange={e=>{ const u=e.target.value; setUnit(u); setCalibUnit(u); const v={...view,gridCm:u==="ft"?152.4:100,snapCm:u==="ft"?30.48:50}; setView(v); persistPlan({unit:u,view:v}); }} style={{...TXT,flex:1,cursor:"pointer"}}>
            <option value="ft">Pies</option><option value="m">Metros</option>
          </select>
        </div>
        <div style={{...ROW,alignItems:"flex-start"}}><span style={{...LBL,paddingTop:1}}>Cuadrícula</span>
          <div style={{flex:1}}>
            {chk(view.grid,"Mostrar cuadrícula",v=>setV({grid:v}))}
            <div style={{display:"flex",alignItems:"center",gap:6,marginTop:6}}>
              <select value={view.gridCm} onChange={e=>setV({gridCm:Number(e.target.value)})} style={{...TXT,width:86,cursor:"pointer"}}>
                {(GRID_OPTS[unit].some(o=>o[0]===view.gridCm)?GRID_OPTS[unit]:[...GRID_OPTS[unit],[view.gridCm,`${view.gridCm} cm`]]).map(([v,l])=><option key={v} value={v}>{l}</option>)}
              </select>
              <span style={{fontSize:11,color:R.text2}}>Espaciado</span>
            </div>
          </div>
        </div>
        <div style={{...ROW,alignItems:"flex-start"}}><span style={{...LBL,paddingTop:1}}>Servicio</span>
          {chk(view.service,"Mostrar áreas de servicio",v=>setV({service:v}),"75 cm alrededor de cada mesa")}
        </div>
        <div style={{...ROW,alignItems:"flex-start"}}><span style={{...LBL,paddingTop:1}}>Ajuste</span>
          {chk(view.snap,`Ajustar a incrementos de ${unit==="ft"?"1 ft":"50 cm"}`,v=>setV({snap:v,snapCm:unit==="ft"?30.48:50}),"Mantén Ctrl para desactivarlo un momento")}
        </div>
        <div style={{...ROW,alignItems:"flex-start"}}><span style={{...LBL,paddingTop:1}}>Controles</span>
          <div style={{display:"flex",flexDirection:"column",gap:6}}>
            {chk(view.panCtl,"Mostrar control de mover",v=>setV({panCtl:v}))}
            {chk(view.zoomCtl,"Mostrar control de zoom",v=>setV({zoomCtl:v}))}
          </div>
        </div>
        <div style={{...ROW,alignItems:"flex-start",marginBottom:0}}><span style={{...LBL,paddingTop:1}}>Escala</span>
          <div style={{flex:1}}>
            {calibrated
              ?<p style={{fontSize:11,color:"#166534",margin:"0 0 6px"}}>✓ Escala definida <button onClick={()=>{ setCalibrated(false); persistPlan({calibrated:false}); }} title="Quitar la escala y ajustar a mano" style={{background:"none",border:"none",color:"#166534",cursor:"pointer",fontSize:12,padding:0}}>×</button></p>
              :<div style={{marginBottom:6}}>
                <input type="range" min={10} max={200} step={1} value={Math.min(200,Math.max(10,pxPerM))} onChange={e=>setPxPerM(Number(e.target.value))} onPointerUp={()=>persistPlan()} onKeyUp={()=>persistPlan()} style={{width:"100%",accentColor:GOLD}} title="Tamaño de mesas y elementos sobre el plano"/>
                <p style={{fontSize:9.5,color:R.muted,margin:0}}>Sin definir: las medidas son aproximadas.</p>
              </div>}
            <button onClick={startCalibrate} style={{...BTN_SM,width:"100%"}}>Definir escala con una línea</button>
          </div>
        </div>
      </div>
    );
  }

  const selBox=t=>{
    const b=vizBox(t), lock=!!t.locked, lay=mode==="layout";
    const H=(hx,hy,cur)=>(
      <div key={`${hx}${hy}`} onMouseDown={e=>onHandleDown(e,t,hx,hy)}
        style={{position:"absolute",left:b.x+b.w*(hx+1)/2-hs/2,top:b.y+b.h*(hy+1)/2-hs/2,width:hs,height:hs,background:"#fff",border:`${1/(s*zoom)}px solid ${GOLDD}`,boxSizing:"border-box",cursor:cur,zIndex:3}}/>
    );
    return(
      <>
        <div style={{position:"absolute",left:b.x,top:b.y,width:b.w,height:b.h,border:`${1.5/(s*zoom)}px solid ${GOLD}`,boxSizing:"border-box",pointerEvents:"none",zIndex:2}}/>
        {lay&&!lock&&selIds.length===1&&<>
          {H(-1,-1,"nwse-resize")}{H(1,1,"nwse-resize")}{H(1,-1,"nesw-resize")}{H(-1,1,"nesw-resize")}
          {!vizBox(t).round&&<>{H(0,-1,"ns-resize")}{H(0,1,"ns-resize")}{H(-1,0,"ew-resize")}{H(1,0,"ew-resize")}</>}
          <div style={{position:"absolute",left:b.x+b.w/2-0.5/(s*zoom),top:b.y-22/(s*zoom),width:1/(s*zoom),height:22/(s*zoom),background:GOLD,pointerEvents:"none",zIndex:2}}/>
          <div onMouseDown={e=>onRotDown(e,t)} title="Arrastra para girar (Shift = de 15° en 15°)"
            style={{position:"absolute",left:b.x+b.w/2-hs/2,top:b.y-22/(s*zoom)-hs,width:hs,height:hs,borderRadius:"50%",background:GOLD,cursor:"grab",zIndex:3}}/>
        </>}
      </>
    );
  };

  return (
    <div onMouseDown={e=>{ if(menu&&!e.target.closest("[data-menu]")) setMenu(null); }}>
      {/* ── Barra superior (mismo orden que AislePlanner) ── */}
      <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:8,position:"relative",minHeight:34,background:R.white,border:`1px solid ${R.border}`,padding:"3px 8px"}}>
        <div style={{display:"flex",alignItems:"center",gap:4,flex:1,minWidth:0}}>
          <div style={{position:"relative"}} data-menu="1">
            <button onClick={()=>setMenu(m=>m==="insert"?null:"insert")} style={{background:GOLD,color:"#fff",border:"none",borderRadius:3,padding:"7px 13px",fontSize:11,letterSpacing:".13em",cursor:"pointer",fontFamily:"'Jost',sans-serif",fontWeight:500}} title="Insertar un objeto en el plano">INSERTAR</button>
            {menu==="insert"&&(
              <div style={{...menuBox,left:0}}>
                {[["Mesa redonda",libT("Mesa","Redonda",152,152,10)],["Mesa rectangular",libT("Mesa","Rectangular",244,76,8)],["Texto",{...libE("Texto","texto",220,50),fontSize:36}],["Rectángulo",libE("","rect",200,120)],["Elipse",libE("","elipse",200,120)],["Pista de baile",libE("Pista de baile","pista",300,300)],["Fila de sillas",libC("Fila de sillas",{perSide:10,rows:1,aisle:0,step:91,curv:0,angle:0})]].map(([l,it])=>(
                  <button key={l} style={menuItem()} onClick={()=>{ insertItem(it); setMenu(null); }}>{l}</button>
                ))}
                <div style={{height:1,background:R.border,margin:"4px 0"}}/>
                <label style={{...menuItem(),boxSizing:"border-box"}}>Imagen del plano…<input type="file" accept="image/*" onChange={handleFloorFile} style={{display:"none"}}/></label>
                <button style={menuItem()} onClick={()=>{ setBotTab("library"); setSideOpen(true); setMenu(null); }}>Más objetos en la Biblioteca →</button>
              </div>
            )}
          </div>
          <button onClick={undo} disabled={!hist.current.undo.length} style={tbBtn(false,!hist.current.undo.length)} title="Deshacer (⌘Z)"><PtIcon n="undo"/></button>
          <button onClick={redo} disabled={!hist.current.redo.length} style={tbBtn(false,!hist.current.redo.length)} title="Rehacer (⇧⌘Z)"><PtIcon n="redo"/></button>
          <button onClick={deleteSel} disabled={!elIds.length||mode!=="layout"} style={tbBtn(false,!elIds.length||mode!=="layout")} title="Borrar selección (Supr)"><PtIcon n="trash"/></button>
          <div style={{position:"relative"}} data-menu="1">
            <button onClick={()=>elIds.length>1&&setMenu(m=>m==="align"?null:"align")} style={tbBtn(menu==="align",elIds.length<2)} title="Opciones de alineación (selecciona dos o más objetos)"><PtIcon n="align"/></button>
            {menu==="align"&&(
              <div style={{...menuBox,left:0}}>
                {[["l","Alinear a la izquierda"],["c","Centrar horizontalmente"],["r","Alinear a la derecha"],["t","Alinear arriba"],["m","Centrar verticalmente"],["b","Alinear abajo"],["dh","Distribuir horizontalmente"],["dv","Distribuir verticalmente"]].map(([k,l])=>(
                  <button key={k} style={menuItem((k==="dh"||k==="dv")&&elIds.length<3)} disabled={(k==="dh"||k==="dv")&&elIds.length<3} onClick={()=>{ alignSel(k); setMenu(null); }}>{l}</button>
                ))}
              </div>
            )}
          </div>
          <div style={{position:"relative"}} data-menu="1">
            <button onClick={()=>elIds.length&&setMenu(m=>m==="order"?null:"order")} style={tbBtn(menu==="order",!elIds.length)} title="Opciones de orden (qué queda encima)"><PtIcon n="order"/></button>
            {menu==="order"&&(
              <div style={{...menuBox,left:0}}>
                {[["front","Traer al frente"],["fwd","Traer adelante"],["bwd","Enviar atrás"],["back","Enviar al fondo"]].map(([k,l])=>(
                  <button key={k} style={menuItem()} onClick={()=>{ orderSel(k); setMenu(null); }}>{l}</button>
                ))}
              </div>
            )}
          </div>
          <button onClick={toggleMeasure} style={tbBtn(tool==="measure")} title="Medir (⇧⌘M): arrastra sobre el plano para medir una distancia"><PtIcon n="ruler"/></button>
        </div>
        {/* centro: plano ▾ : PLANO | ASIENTOS */}
        <div style={{display:"flex",alignItems:"center",gap:10,fontFamily:"'Jost',sans-serif",fontSize:11,letterSpacing:".16em"}}>
          <div style={{position:"relative"}} data-menu="1">
            <button onClick={()=>nav&&setMenu(m=>m==="plan"?null:"plan")} style={{background:"none",border:"none",borderBottom:`1px solid ${R.text}`,padding:"2px 0",fontSize:11,letterSpacing:".16em",color:R.text,cursor:nav?"pointer":"default",fontFamily:"'Jost',sans-serif",textTransform:"uppercase"}} title="Cambiar de plano">{curPlanName} {nav&&<span style={{fontSize:8}}>▼</span>}</button>
            {menu==="plan"&&nav&&(
              <div style={{...menuBox,left:"50%",transform:"translateX(-50%)",letterSpacing:0}}>
                {nav.list.map(p=><button key={p.id} style={{...menuItem(),fontWeight:p.id===nav.active?600:400}} onClick={()=>{ setMenu(null); nav.onPick(p.id); }}>{p.id===nav.active?"✓ ":"   "}{p.name}</button>)}
                <div style={{height:1,background:R.border,margin:"4px 0"}}/>
                <button style={menuItem()} onClick={()=>{ setMenu(null); nav.onNew(); }}>+ Nuevo plano…</button>
                <button style={menuItem()} onClick={()=>{ setMenu(null); nav.onRename(); }}>Cambiar nombre…</button>
                {nav.active!=="main"&&<button style={{...menuItem(),color:"#b91c1c"}} onClick={()=>{ setMenu(null); nav.onDelete(); }}>Eliminar este plano</button>}
              </div>
            )}
          </div>
          <span style={{color:R.text}}>:</span>
          {[["layout","PLANO"],["seating","ASIENTOS"]].map(([k,l])=>(
            <button key={k} onClick={()=>{ setMode(k); setPendingGuest(null); if(k==="seating"){ setBotTab("guests"); setTool("none"); } else setBotTab("library"); }}
              style={{background:"none",border:"none",borderBottom:`1px solid ${mode===k?R.text:"transparent"}`,padding:"2px 0",fontSize:11,letterSpacing:".16em",color:mode===k?R.text:GOLD,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}
              title={k==="layout"?"Mover, girar y dimensionar los objetos del plano":"Sentar invitados en las mesas"}>{l}</button>
          ))}
        </div>
        <div style={{display:"flex",alignItems:"center",gap:4,flex:1,justifyContent:"flex-end"}}>
          <div style={{position:"relative"}} data-menu="1">
            <button onClick={()=>setMenu(m=>m==="help"?null:"help")} style={tbBtn(menu==="help")} title="Ayuda del plano"><PtIcon n="help"/></button>
            {menu==="help"&&(
              <div style={{...menuBox,right:0,width:330,padding:"12px 14px",fontSize:11,lineHeight:1.55,color:R.text2,fontFamily:"'Jost',sans-serif"}}>
                <p style={{margin:"0 0 6px",fontWeight:600,color:R.text}}>Cómo se usa (igual que en AislePlanner)</p>
                <p style={{margin:"0 0 5px"}}><strong>Medir:</strong> botón de la regla (⇧⌘M) y arrastra sobre el plano. Shift = línea recta.</p>
                <p style={{margin:"0 0 5px"}}><strong>Escala del plano:</strong> doble clic en la imagen → “Definir escala de la imagen” → dibuja una línea sobre una medida conocida y escribe cuánto mide.</p>
                <p style={{margin:"0 0 5px"}}><strong>Agregar:</strong> arrastra o haz clic en un objeto de la BIBLIOTECA, o usa INSERTAR.</p>
                <p style={{margin:"0 0 5px"}}><strong>Seleccionar:</strong> clic; Shift+clic o arrastra un recuadro para varios. Los bloqueados, con doble clic.</p>
                <p style={{margin:"0 0 5px"}}><strong>Mover / tamaño / girar:</strong> arrastra el objeto, los cuadritos de las esquinas o el punto de arriba. Flechas = mover fino.</p>
                <p style={{margin:"0 0 5px"}}><strong>Zoom:</strong> Ctrl/⌘ + rueda, ⌘+ y ⌘−. <strong>Mover el plano:</strong> rueda, botón central o barra espaciadora + arrastrar.</p>
                <p style={{margin:0}}><strong>Atajos:</strong> ⌘Z deshacer · ⇧⌘Z rehacer · Supr borrar · ⌘D duplicar · ⇧⌘G cuadrícula · ⇧⌘S áreas de servicio · ⇧⌘1 panel.</p>
              </div>
            )}
          </div>
          <button onClick={()=>setSideOpen(v=>!v)} style={tbBtn(false)} title="Mostrar u ocultar el panel (⇧⌘1)"><PtIcon n="side"/></button>
          <button onClick={()=>window.open(`${window.location.origin}/?mode=bodas-mesas&id=${boda.id}`,"_blank","width=1300,height=850")} style={{...tbBtn(true),width:32}} title="Abrir en ventana grande"><PtIcon n="win"/></button>
        </div>
      </div>

      {/* Medir / definir escala */}
      {tool==="measure"&&(
        <div style={{background:R.light,border:`1px solid ${R.border}`,padding:"7px 12px",marginBottom:8,display:"flex",gap:10,flexWrap:"wrap",alignItems:"center",fontSize:11,color:R.text2,fontFamily:"'Jost',sans-serif"}}>
          <span>📏 Arrastra sobre el plano para medir. <strong>Shift</strong> = línea recta.{!calibrated&&" La escala aún no está definida: las medidas son aproximadas."}</span>
          <div style={{flex:1}}/>
          {measures.length>0&&<button onClick={()=>{ setMeasures([]); persistPlan({measures:[]}); }} style={{...BTN_SM,color:"#dc2626"}}>Borrar medidas ({measures.length})</button>}
          <button onClick={()=>setTool("none")} style={BTN_SM}>Listo</button>
        </div>
      )}
      {tool==="calibrate"&&(
        <div style={{background:"#fffbeb",border:"1px solid #fde68a",padding:"7px 12px",marginBottom:8,display:"flex",gap:10,flexWrap:"wrap",alignItems:"center",fontSize:11,color:R.text2,fontFamily:"'Jost',sans-serif"}}>
          {!calibLine?(
            <span>📐 <strong>Paso 1.</strong> Dibuja una línea sobre algo cuya medida real conozcas (una pared, una puerta, una cota del plano). <strong>Shift</strong> = línea recta.</span>
          ):(
            <>
              <span>📐 <strong>Paso 2.</strong> ¿Cuánto mide esa línea en la vida real?</span>
              <input autoFocus value={calibVal} onChange={e=>setCalibVal(e.target.value)} onKeyDown={e=>{ if(e.key==="Enter") applyCalibration(); }}
                inputMode="decimal" placeholder={calibUnit==="ft"?"ej. 16.5":"ej. 5.07"} style={{...TXT,width:80}}/>
              <select value={calibUnit} onChange={e=>setCalibUnit(e.target.value)} style={{...TXT,cursor:"pointer"}}>
                <option value="m">metros</option><option value="ft">pies (ft)</option>
              </select>
              <button onClick={applyCalibration} disabled={!(parseFloat(String(calibVal).replace(",","."))>0)}
                style={{...BTN_SM,background:GOLD,borderColor:GOLD,color:"#fff",opacity:parseFloat(String(calibVal).replace(",","."))>0?1:.5}}>Aplicar escala</button>
            </>
          )}
          <div style={{flex:1}}/>
          <button onClick={()=>{ setTool("none"); setCalibLine(null); }} style={BTN_SM}>Cancelar</button>
        </div>
      )}

      {/* ── LIENZO + PANEL ── */}
      <div style={{display:"flex",gap:0,alignItems:"stretch",height:"calc(100vh - 215px)",minHeight:440,border:`1px solid ${R.border}`,background:R.white}}>
        <div style={{flex:1,position:"relative",minWidth:0}}>
        <div ref={scrollRef} style={{position:"absolute",inset:0,overflow:"auto",background:"#f3f1ed"}}>
        {/* el espaciador da el área de desplazamiento a la escala actual */}
        <div style={{width:1100*zoom,height:780*zoom,position:"relative",flexShrink:0}}>
        <div
          ref={canvasRef}
          style={{
            position:"absolute",top:0,left:0,width:1100,height:780,
            transform:`scale(${zoom})`,transformOrigin:"0 0",
            background:"#fff",
            backgroundImage:gridOn?`repeating-linear-gradient(0deg,transparent,transparent ${gridPx-1}px,rgba(0,0,0,.07) ${gridPx-1}px,rgba(0,0,0,.07) ${gridPx}px),repeating-linear-gradient(90deg,transparent,transparent ${gridPx-1}px,rgba(0,0,0,.07) ${gridPx-1}px,rgba(0,0,0,.07) ${gridPx}px)`:"none",
            backgroundSize:gridOn?`${gridPx}px ${gridPx}px`:"auto",
            cursor:lineMode?"crosshair":busy==="pan"?"grabbing":(tool==="pan"||space)?"grab":busy==="move"?"grabbing":"default",userSelect:"none",flexShrink:0,
          }}
          onMouseDown={onCanvasDown}
          onMouseMove={onCanvasMove}
          onMouseUp={onCanvasUp}
          onMouseLeave={onCanvasUp}
          onClick={()=>{ if(noClick.current){ noClick.current=false; return; } setSelIds([]); setPendingGuest(null); }}
          onDoubleClick={e=>{ if(mode==="layout"&&tool==="none"&&floorUrl&&insideBg(canvasPt(e))){ setSelIds(["__bg"]); setTopTab("shape"); setSideOpen(true); } }}
          onDragOver={e=>{ if(e.dataTransfer.types.includes("text/tt-lib")) e.preventDefault(); }}
          onDrop={e=>{ const k=e.dataTransfer.getData("text/tt-lib"); if(!k) return; e.preventDefault(); const [ci,ii]=k.split(":").map(Number); const it=AP_LIBRARY[ci]&&AP_LIBRARY[ci][1][ii]; if(it) insertItem(it,canvasPt(e)); }}
        >
          {/* Imagen del plano */}
          {floorUrl&&<img src={floorUrl} alt="" draggable={false} onLoad={e=>setBgNat({w:e.target.naturalWidth||1100,h:e.target.naturalHeight||780})}
            style={{position:"absolute",top:bgOff.y,left:bgOff.x,width:"100%",height:"100%",objectFit:"contain",objectPosition:"top left",transform:`scale(${bgScale})`,transformOrigin:"top left",opacity:bgOpacity,pointerEvents:"none"}}/>}
          {floorUrl&&bgSel&&<div style={{position:"absolute",left:bgOff.x,top:bgOff.y,width:bgW,height:bgH,border:`${1.5/zoom}px solid ${GOLD}`,boxSizing:"border-box",pointerEvents:"none",cursor:"move"}}/>}

          {/* Invitado pendiente de sentar */}
          {pendingGuest&&(
            <div style={{position:"absolute",top:14,left:"50%",transform:"translateX(-50%)",background:"rgba(26,8,18,.88)",backdropFilter:"blur(8px)",borderRadius:10,padding:"9px 18px",display:"flex",gap:12,alignItems:"center",zIndex:100,border:`1px solid ${R.gold}`,boxShadow:"0 4px 20px rgba(0,0,0,.25)"}}>
              <div style={{width:6,height:6,borderRadius:"50%",background:R.gold,flexShrink:0}}/>
              <span style={{fontSize:12,color:R.white,fontFamily:"'Jost',sans-serif"}}>Haz clic en una mesa para sentar a <strong style={{color:R.gold}}>{pendingName}</strong></span>
              <button onClick={e=>{e.stopPropagation();setPendingGuest(null);}} style={{background:"none",border:"none",color:"rgba(255,255,255,.5)",cursor:"pointer",fontSize:16,lineHeight:1,padding:0,marginLeft:4}}>×</button>
            </div>
          )}

          {/* Plano vacío */}
          {seating.length===0&&!floorUrl&&(
            <div style={{position:"absolute",top:"42%",left:0,right:0,textAlign:"center",pointerEvents:"none"}}>
              <p style={{fontSize:13,color:R.muted,margin:0,fontFamily:"'Jost',sans-serif",letterSpacing:".03em"}}>Arrastra mesas y objetos desde la BIBLIOTECA · En VENUES eliges el plano del lugar</p>
            </div>
          )}

          {/* Objetos */}
          {seating.map(tbl=>{
            const mesa=isMesaEl(tbl);
            const tG=guests.filter(g=>g.tableId===tbl.id);
            const isSel=selIds.includes(tbl.id);
            const isFull=mesa&&tG.length>=(tbl.seats||0);
            const highlight=pendingGuest&&mesa&&!isFull;
            const b=view.service&&mesa?vizBox(tbl):null;
            return (
              <div key={tbl.id}
                data-tbl="1"
                style={{position:"absolute",left:tbl.x||0,top:tbl.y||0,cursor:lineMode?"crosshair":(tool==="pan"||space)?"inherit":mode==="seating"?(mesa?"pointer":"default"):tbl.locked?"default":"move",
                  transform:`${tbl.rotation?`rotate(${tbl.rotation}deg) `:""}scale(${tableVizScale})`,transformOrigin:"top left",
                  filter:highlight?"drop-shadow(0 4px 12px rgba(201,169,110,.6))":"none"}}
                onMouseDown={e=>onElDown(e,tbl)}
                onDoubleClick={e=>{ e.stopPropagation(); if(mode==="layout"&&tool==="none"){ setSelIds([tbl.id]); setTopTab("shape"); setSideOpen(true); } }}
                onDragOver={e=>{ if(mesa&&e.dataTransfer.types.includes("text/tt-guest")) e.preventDefault(); }}
                onDrop={e=>{ const gid=e.dataTransfer.getData("text/tt-guest"); if(!gid||!mesa) return; e.preventDefault(); e.stopPropagation(); if(!isFull){ assignGuest(gid,tbl.id); setSelIds([tbl.id]); } }}
                onClick={e=>{
                  e.stopPropagation();
                  if(lineMode||tool==="pan") return;
                  if(pendingGuest){ if(mesa&&!isFull){ assignGuest(pendingGuest,tbl.id); setPendingGuest(null); setSelIds([tbl.id]); } return; }
                  if(mode==="seating"){ if(mesa){ setSelIds([tbl.id]); setTopTab("shape"); } }
                }}>
                {b&&b.tb&&<div style={{position:"absolute",left:b.tb.x-75,top:b.tb.y-75,width:b.tb.w+150,height:b.tb.h+150,borderRadius:b.round?"50%":75,border:"2px dashed rgba(196,162,114,.75)",background:"rgba(196,162,114,.07)",boxSizing:"border-box",pointerEvents:"none"}}/>}
                <TableViz table={tbl} tGuests={tG} isSelected={false} opts={view}/>
                {isSel&&selBox(tbl)}
              </div>
            );
          })}

          {/* Recuadro de selección */}
          {marquee&&<div style={{position:"absolute",left:Math.min(marquee.x1,marquee.x2),top:Math.min(marquee.y1,marquee.y2),width:Math.abs(marquee.x2-marquee.x1),height:Math.abs(marquee.y2-marquee.y1),border:`${1/zoom}px dashed ${GOLDD}`,background:"rgba(196,162,114,.12)",pointerEvents:"none",zIndex:60}}/>}

          {/* Líneas de medida / escala */}
          <svg width={1100} height={780} style={{position:"absolute",top:0,left:0,overflow:"visible",pointerEvents:"none",zIndex:50}}>
            {[...measures.map(m=>({...m,kind:"m"})),...(drawLine?[{...drawLine,id:"_draw",kind:tool==="calibrate"?"c":"m"}]:[]),...(calibLine?[{...calibLine,id:"_calib",kind:"c"}]:[])].map(m=>{
              const dx=m.x2-m.x1, dy=m.y2-m.y1, len=Math.hypot(dx,dy); if(len<1) return null;
              const col=m.kind==="c"?"#d97706":GOLDD;
              const k=1/zoom, nx=-dy/len*5*k, ny=dx/len*5*k, ux=dx/len, uy=dy/len;
              const label=m.kind==="c"?(m.id==="_calib"?"línea de referencia":""):lenLabel(len);
              const right=ux>=0, lx=m.x2+ux*8*k, ly=m.y2+uy*8*k;
              return (
                <g key={m.id}>
                  <line x1={m.x1} y1={m.y1} x2={m.x2} y2={m.y2} stroke="#fff" strokeWidth={4*k} strokeLinecap="round" opacity={.7}/>
                  <line x1={m.x1} y1={m.y1} x2={m.x2} y2={m.y2} stroke={col} strokeWidth={1.6*k} strokeDasharray={m.kind==="c"?`${6*k},${4*k}`:"none"}/>
                  <line x1={m.x1-nx} y1={m.y1-ny} x2={m.x1+nx} y2={m.y1+ny} stroke={col} strokeWidth={1.6*k}/>
                  <line x1={m.x2-nx} y1={m.y2-ny} x2={m.x2+nx} y2={m.y2+ny} stroke={col} strokeWidth={1.6*k}/>
                  {label&&<text x={lx} y={ly+4*k} textAnchor={right?"start":"end"} fontSize={13*k} fontFamily="'Jost',sans-serif" fontWeight="700" fill={col} stroke="#fff" strokeWidth={3*k} paintOrder="stroke">{label}</text>}
                  {m.kind==="m"&&m.id!=="_draw"&&(
                    <g style={{pointerEvents:"auto",cursor:"pointer"}}
                      onMouseDown={e=>e.stopPropagation()}
                      onClick={e=>{ e.stopPropagation(); const ms=measures.filter(x=>x.id!==m.id); setMeasures(ms); persistPlan({measures:ms}); }}>
                      <title>Borrar esta medida</title>
                      <circle cx={m.x1-ux*12*k} cy={m.y1-uy*12*k} r={7*k} fill="#fff" stroke={col} strokeWidth={1*k}/>
                      <text x={m.x1-ux*12*k} y={m.y1-uy*12*k+3.5*k} textAnchor="middle" fontSize={10*k} fill={col}>×</text>
                    </g>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
        </div>{/* espaciador */}
        </div>

        {/* Estado (igual que la línea de AislePlanner) */}
        <div style={{position:"absolute",left:10,bottom:8,display:"flex",gap:10,alignItems:"center",background:"rgba(255,255,255,.9)",border:`1px solid ${R.border}`,padding:"4px 10px",fontSize:10.5,color:R.text2,fontFamily:"'Jost',sans-serif",pointerEvents:"none"}}>
          <span style={{display:"inline-flex",alignItems:"center",gap:5}} title={calibrated?"Escala del plano":"Escala aproximada: aún no se ha definido"}><i style={{display:"inline-block",width:barPx,height:5,borderLeft:"1.5px solid rgba(0,0,0,.5)",borderRight:"1.5px solid rgba(0,0,0,.5)",borderBottom:"1.5px solid rgba(0,0,0,.5)"}}/>{barVal} {uLbl}{calibrated?"":" aprox."}</span>
          <span><strong>{tables.length}</strong> Mesas</span><span><strong>{seatCount}</strong> Puestos</span><span><strong>{guests.length}</strong> Invitados</span><span><strong>{assigned.length}</strong> Sentados</span>
          {mode==="seating"&&[["#4ade80","Libre"],["#f59e0b","+70%"],["#ef4444","Llena"]].map(([c,l])=><span key={l} style={{display:"inline-flex",alignItems:"center",gap:3}}><i style={{width:7,height:7,borderRadius:"50%",background:c,display:"inline-block"}}/>{l}</span>)}
        </div>
        {/* Controles de zoom y de mover (abajo a la derecha) */}
        <div style={{position:"absolute",right:12,bottom:10,display:"flex",flexDirection:"column",gap:6,alignItems:"center"}}>
          {view.panCtl&&<button onClick={()=>setTool(t=>t==="pan"?"none":"pan")} title="Mover el plano: arrastra con este botón activo, con el botón central del ratón o con la barra espaciadora"
            style={{width:26,height:26,background:tool==="pan"?GOLD:"#fff",color:tool==="pan"?"#fff":GOLDD,border:`1px solid ${tool==="pan"?GOLD:R.border}`,cursor:"pointer",padding:0,display:"flex",alignItems:"center",justifyContent:"center"}}><PtIcon n="hand" size={16}/></button>}
          {view.zoomCtl&&<>
            <button onClick={fitView} title="Ajustar a la pantalla (⌘0)" style={{width:26,height:26,background:"#fff",color:GOLDD,border:`1px solid ${R.border}`,cursor:"pointer",padding:0,display:"flex",alignItems:"center",justifyContent:"center"}}><PtIcon n="fit" size={15}/></button>
            <div style={{display:"flex",flexDirection:"column",border:`1px solid ${R.border}`,background:"#fff"}}>
              <button onClick={()=>setZoom(z=>clampZ(z+0.1))} title="Acercar (⌘+ / Ctrl+rueda)" style={{width:24,height:24,background:"none",border:"none",borderBottom:`1px solid ${R.border}`,color:GOLDD,cursor:"pointer",fontSize:16,lineHeight:1,padding:0}}>+</button>
              <button onClick={()=>setZoom(z=>clampZ(z-0.1))} title="Alejar (⌘−)" style={{width:24,height:24,background:"none",border:"none",color:GOLDD,cursor:"pointer",fontSize:16,lineHeight:1,padding:0}}>−</button>
            </div>
            <span style={{fontSize:9,color:R.muted,fontFamily:"'Jost',sans-serif"}}>{Math.round(zoom*100)}%</span>
          </>}
        </div>
        </div>

        {/* ── Panel derecho ── */}
        {sideOpen&&(
        <div style={{width:264,flexShrink:0,display:"flex",flexDirection:"column",height:"100%",minHeight:0,borderLeft:`1px solid ${R.border}`,background:R.white}}>
          <div style={{display:"flex",borderBottom:`1px solid ${R.border}`,flexShrink:0}}>
            {[["shape","FORMA"],["style","ESTILO"],["canvas","LIENZO"]].map(([k,l])=><button key={k} onClick={()=>setTopTab(k)} style={tabBtn(topTab===k)}>{l}</button>)}
          </div>
          <div style={{padding:"12px 12px 10px",overflowY:"auto",flex:"0 1 auto",maxHeight:"52%",minHeight:92,borderBottom:`1px solid ${R.border}`}}>
            {topTab==="shape"?shapePanel():topTab==="style"?stylePanel():canvasPanel()}
          </div>
          <div style={{display:"flex",borderBottom:`1px solid ${R.border}`,flexShrink:0}}>
            {[["library","BIBLIOTECA"],["venues","VENUES"],["guests","INVITADOS"]].map(([k,l])=><button key={k} onClick={()=>setBotTab(k)} style={tabBtn(botTab===k)}>{l}</button>)}
          </div>
          <div style={{flex:1,minHeight:0,overflowY:"auto"}}>
            {botTab==="library"&&(
              <div>
                <div style={{padding:"6px 8px"}}><input value={libQ} onChange={e=>setLibQ(e.target.value)} placeholder="Buscar en la biblioteca" style={{...TXT,width:"100%"}}/></div>
                {libFiltered.map(([cat,items])=>(
                  <div key={cat}>
                    <p style={{margin:0,padding:"9px 12px",fontSize:10,letterSpacing:".13em",color:R.text,background:R.cream,borderTop:`1px solid ${R.border}`,borderBottom:`1px solid ${R.border}`,fontFamily:"'Jost',sans-serif"}}>{cat}</p>
                    {items.map(it=>{
                      const ci=AP_LIBRARY.findIndex(c=>c[0]===cat), ii=AP_LIBRARY[ci][1].indexOf(it);
                      return(
                        <div key={it.n+ii} draggable onDragStart={e=>{ e.dataTransfer.setData("text/tt-lib",`${ci}:${ii}`); e.dataTransfer.effectAllowed="copy"; }}
                          onClick={()=>insertItem(it)} title="Haz clic o arrastra al plano"
                          style={{display:"flex",alignItems:"center",gap:10,padding:"5px 12px",cursor:"grab",borderBottom:`1px solid rgba(26,24,20,.05)`}}
                          onMouseEnter={e=>{e.currentTarget.style.background=R.light;}} onMouseLeave={e=>{e.currentTarget.style.background="transparent";}}>
                          <div style={{width:34,height:28,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,transform:"scale(.7)"}}>
                            <LibIcon r={it.k==="mesa"?{shape:it.shape==="Redonda"?"Redonda":"Rectangular",seats:Math.min(it.seats||0,10)}:it.k==="cer"?{elType:"silla"}:{elType:["rect","elipse","texto"].includes(it.type)?"otro":it.type,emoji:it.emoji||ELEMENT_ICONS[it.type]||"▭"}}/>
                          </div>
                          <span style={{fontSize:12,color:R.text2,fontFamily:"'Jost',sans-serif",flex:1}}>{it.n}</span>
                          <span style={{fontSize:9,color:"#b8b2aa"}}>{it.k==="cer"?"":`${it.w}×${it.h}`}</span>
                        </div>
                      );
                    })}
                  </div>
                ))}
                {!libFiltered.length&&<p style={{fontSize:11,color:R.muted,padding:"12px",margin:0}}>Nada con ese nombre.</p>}
              </div>
            )}
            {botTab==="venues"&&(
              <div>
                <div style={{padding:"8px 10px",display:"flex",gap:6,borderBottom:`1px solid ${R.border}`}}>
                  <label style={{...BTN_SM,flex:1,textAlign:"center",background:GOLD,borderColor:GOLD,color:"#fff"}}>Subir plano<input type="file" accept="image/*" onChange={handleFloorFile} style={{display:"none"}}/></label>
                  {floorUrl&&<button onClick={()=>setFloor("")} style={{...BTN_SM,color:"#b91c1c"}}>Quitar</button>}
                </div>
                {Object.entries(VENUE_FLOORS).map(([venue,plans])=>(
                  <div key={venue}>
                    <p style={{margin:0,padding:"9px 12px",fontSize:10,letterSpacing:".1em",color:R.text,background:R.cream,borderBottom:`1px solid ${R.border}`,fontFamily:"'Jost',sans-serif",textTransform:"uppercase"}}>{venue}</p>
                    {plans.map(p=>(
                      <button key={p.url} onClick={()=>setFloor(p.url)} title="Usar este plano de fondo"
                        style={{display:"flex",alignItems:"center",gap:10,width:"100%",textAlign:"left",background:floorUrl===p.url?R.light:"none",border:"none",borderBottom:`1px solid rgba(26,24,20,.05)`,padding:"6px 12px",cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>
                        <img src={p.url} alt="" loading="lazy" style={{width:44,height:32,objectFit:"cover",border:`1px solid ${R.border}`,flexShrink:0}}/>
                        <span style={{fontSize:12,color:R.text2,flex:1}}>{p.label}</span>
                        {floorUrl===p.url&&<span style={{fontSize:11,color:GOLDD}}>✓</span>}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            )}
            {botTab==="guests"&&(
              <div>
                <div style={{padding:"6px 8px",display:"flex",gap:6,alignItems:"center"}}>
                  <input value={guestQ} onChange={e=>setGuestQ(e.target.value)} placeholder="Buscar invitado" style={{...TXT,flex:1}}/>
                  {pendingGuest&&<button onClick={()=>setPendingGuest(null)} style={{...BTN_SM,padding:"3px 8px"}}>Cancelar</button>}
                </div>
                <div style={{display:"flex",borderTop:`1px solid ${R.border}`,borderBottom:`1px solid ${R.border}`}}>
                  {[[false,`Sin mesa (${unassigned.length})`],[true,`Todos (${guests.length})`]].map(([k,l])=>(
                    <button key={String(k)} onClick={()=>setGuestAll(k)} style={{flex:1,background:guestAll===k?R.cream:"none",border:"none",padding:"6px 0",fontSize:10.5,color:guestAll===k?R.text:R.muted,cursor:"pointer",fontFamily:"'Jost',sans-serif",fontWeight:guestAll===k?600:400}}>{l}</button>
                  ))}
                </div>
                {guestList.length===0&&<p style={{fontSize:11,color:R.muted,fontStyle:"italic",margin:0,textAlign:"center",padding:"14px 8px"}}>{guests.length===0?"Esta boda aún no tiene invitados.":guestAll?"Nadie con ese nombre.":"Todos los invitados están sentados."}</p>}
                {guestList.map(g=>{
                  const isActive=pendingGuest===g.id; const tb=g.tableId&&seating.find(t=>t.id===g.tableId);
                  return(
                    <div key={g.id} draggable onDragStart={e=>{ e.dataTransfer.setData("text/tt-guest",g.id); e.dataTransfer.effectAllowed="move"; }}
                      onClick={()=>setPendingGuest(isActive?null:g.id)} title="Arrástralo a una mesa, o haz clic aquí y luego en la mesa"
                      style={{display:"flex",alignItems:"center",gap:6,padding:"6px 12px",cursor:"grab",borderBottom:`1px solid rgba(26,24,20,.05)`,background:isActive?GOLD:"transparent",color:isActive?"#fff":R.text}}>
                      <span style={{fontSize:12,flex:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",fontFamily:"'Jost',sans-serif"}}>{g.name}</span>
                      {tb&&<span style={{fontSize:9.5,color:isActive?"#fff":R.muted,whiteSpace:"nowrap",maxWidth:86,overflow:"hidden",textOverflow:"ellipsis"}}>{tb.name}</span>}
                      {tb&&<button onClick={e=>{ e.stopPropagation(); assignGuest(g.id,""); }} title="Quitar de su mesa" style={{background:"none",border:"none",color:isActive?"#fff":R.muted,cursor:"pointer",fontSize:13,lineHeight:1,padding:0}}>×</button>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        )}
      </div>

    </div>
  );
}

// ─── DOCUMENTOS TAB ──────────────────────────────────────────────────────────
const MONDAY_FORM_URL = "https://forms.monday.com/forms/99c0b5a10e920b746a5299a20243e274?r=use1";

const DOC_DEFS = [
  { id:"wedding_finance",   icon:"📊", label:"Wedding Finance Internal", desc:"Presupuesto, proveedores, P&L y comisiones", gasAction:"createWeddingFinanceSheet" },
  { id:"finance_cliente",   icon:"💰", label:"Finance de Cliente",        desc:"Hoja de finanzas del cliente con pagos y estimados",   gasAction:"createFinanceClienteSheet" },
  { id:"solicitud_facturas",icon:"📋", label:"Solicitud de Facturas",     desc:"Formulario Monday.com para solicitar facturas",        link: MONDAY_FORM_URL },
];

function DocumentosTab({ boda, onPatch }) {
  const [docs, setDocs]     = useState(boda.documents || []);
  const [loading, setLoading] = useState({});
  const [err, setErr]       = useState({});

  async function persistDocs(updated) {
    setDocs(updated);
    await apiSaveNotes(boda.id, { ...boda, documents: updated });
    onPatch({ documents: updated });
  }

  async function generateDoc(def) {
    setLoading(l => ({ ...l, [def.id]: true }));
    setErr(e => ({ ...e, [def.id]: null }));
    try {
      const res = await gasPost({ action: def.gasAction, clienteName: boda.clienteName, weddingDate: boda.weddingDate });
      if (!res.url) throw new Error(res.error || "Sin URL en respuesta");
      const existing = docs.filter(d => d.type !== def.id);
      await persistDocs([...existing, { type: def.id, url: res.url, createdAt: new Date().toISOString() }]);
    } catch(e) {
      setErr(ev => ({ ...ev, [def.id]: e.message }));
    } finally {
      setLoading(l => ({ ...l, [def.id]: false }));
    }
  }

  async function removeDoc(typeId) {
    await persistDocs(docs.filter(d => d.type !== typeId));
  }

  return (
    <div style={{ display:"flex", flexDirection:"column", gap:14 }}>
      <p style={{ margin:"0 0 6px", fontSize:12, color:R.muted, fontFamily:"'Jost',sans-serif" }}>
        El botón <strong>Generar</strong> crea el sheet directamente en Google Drive con el nombre del cliente listo.
      </p>
      {DOC_DEFS.map(dt => {
        const existing = docs.find(d => d.type === dt.id);
        const isLoading = loading[dt.id];
        const error = err[dt.id];
        return (
          <div key={dt.id} style={{ border:`1px solid ${R.border}`, borderRadius:4, padding:"14px 16px" }}>
            <div style={{ display:"flex", alignItems:"flex-start", gap:12 }}>
              <span style={{ fontSize:22, lineHeight:1, flexShrink:0 }}>{dt.icon}</span>
              <div style={{ flex:1 }}>
                <p style={{ margin:"0 0 2px", fontSize:13, fontWeight:600, color:R.text, fontFamily:"'Jost',sans-serif" }}>{dt.label}</p>
                <p style={{ margin:"0 0 10px", fontSize:12, color:R.muted, fontFamily:"'Jost',sans-serif" }}>{dt.desc}</p>
                {existing ? (
                  <div style={{ display:"flex", gap:10, alignItems:"center", flexWrap:"wrap" }}>
                    <a href={existing.url} target="_blank" rel="noopener noreferrer"
                      style={{ fontSize:12, color:R.accent, textDecoration:"none", fontFamily:"'Jost',sans-serif", fontWeight:500 }}>
                      🔗 Abrir documento
                    </a>
                    <span style={{ fontSize:10, color:R.muted }}>{new Date(existing.createdAt).toLocaleDateString("es-CO")}</span>
                    <button onClick={()=>removeDoc(dt.id)}
                      style={{ marginLeft:"auto", background:"none", border:"none", color:"#c0392b", cursor:"pointer", fontSize:12 }}>✕</button>
                  </div>
                ) : dt.link ? (
                  <a href={dt.link} target="_blank" rel="noopener noreferrer"
                    style={{ display:"inline-flex", alignItems:"center", gap:4, background:R.dark, color:R.gold, border:`1px solid rgba(196,162,114,.3)`, borderRadius:2, padding:"5px 14px", fontSize:12, textDecoration:"none", fontFamily:"'Jost',sans-serif" }}>
                    Abrir formulario ↗
                  </a>
                ) : (
                  <div>
                    <button onClick={()=>generateDoc(dt)} disabled={isLoading}
                      style={{ display:"inline-flex", alignItems:"center", gap:6, background:R.dark, color:R.gold, border:`1px solid rgba(196,162,114,.3)`, borderRadius:2, padding:"6px 16px", fontSize:12, cursor:isLoading?"wait":"pointer", fontFamily:"'Jost',sans-serif", letterSpacing:".03em", opacity:isLoading?.7:1 }}>
                      {isLoading ? "⏳ Generando…" : "✨ Generar sheet"}
                    </button>
                    {error && <p style={{ margin:"6px 0 0", fontSize:11, color:"#c0392b", fontFamily:"'Jost',sans-serif" }}>Error: {error}</p>}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ─── BODA DETAIL ─────────────────────────────────────────────────────────────
function BodaDetail({ boda:init, users, onBack, onRefresh, initialTab="", onTabChange }) {
  const [boda,setBoda]=useState(init);
  const [tab,setTab]=useState(initialTab||"resumen");
  function changeTab(t){ setTab(t); onTabChange?.(t); }
  const [editing,setEditing]=useState(false);
  const [saving,setSaving]=useState(false);
  const [copied,setCopied]=useState(false);
  const [uploadingCover,setUploadingCover]=useState(false);
  const contentRef=useRef(null);
  const coverInputRef=useRef(null);

  async function handleCoverUpload(e, onSuccess){
    const file=e.target.files?.[0]; if(!file) return;
    setUploadingCover(true);
    try{
      const ext=file.name.split('.').pop()||"jpg";
      const path=`${boda.id}/cover_${uid()}.${ext}`;
      const {data:upData,error:upErr}=await supabase.storage.from("boda-contratos").upload(path,file,{contentType:file.type,upsert:true});
      if(upErr) throw upErr;
      const {data:urlData}=supabase.storage.from("boda-contratos").getPublicUrl(upData.path);
      const newUrl=urlData.publicUrl;
      const {data:ex}=await supabase.from("bodas").select("data").eq("id",boda.id).single();
      await supabase.from("bodas").update({data:{...(ex?.data||{}),coverPhoto:newUrl}}).eq("id",boda.id);
      setBoda(b=>({...b,coverPhoto:newUrl}));
      if(onSuccess) onSuccess(newUrl);
    }catch(err){ alert("Error al subir foto: "+err.message); }
    setUploadingCover(false);
    if(coverInputRef.current) coverInputRef.current.value="";
  }
  useEffect(()=>{
    if(!contentRef.current) return;
    const rect=contentRef.current.getBoundingClientRect();
    // If content top is behind the sticky tab bar (~99px from top), scroll it into view
    if(rect.top < 110) window.scrollTo({top:window.scrollY+rect.top-70,behavior:"instant"});
  },[tab]);
  function shareLink() {
    const url=`${window.location.origin}/?mode=bodas-cliente&id=${boda.id}`;
    navigator.clipboard.writeText(url).then(()=>{ setCopied(true); setTimeout(()=>setCopied(false),2200); });
  }
  function handlePrint() {
    const w=window.open("","_blank","width=860,height=980");
    const activeTasks_=(boda.tasks||[]).filter(t=>!["Terminado","Cancelado"].includes(t.status));
    const doneTasks=(boda.tasks||[]).filter(t=>t.status==="Terminado");
    const sups=(boda.suppliers||[]);
    const pays=(boda.payments||[]);
    const budget=(boda.budgetItems||[]);
    const timeline=[...(boda.schedule||[])].sort((a,b)=>(a.time||"").localeCompare(b.time||""));
    const contracts=(boda.contracts||[]);
    const num=n=>parseFloat(String(n||"").replace(/,/g,"."))||0;
    const fmt=n=>num(n).toLocaleString("es-CO");
    const budgetTotal=budget.reduce((s,it)=>s+num(it.budgetAmount),0);
    const actualTotal=budget.reduce((s,it)=>s+num(it.actualCost),0);
    const payReceived=pays.filter(p=>p.received&&p.type!=="Devolución").reduce((s,p)=>s+num(p.amount),0);
    const payPending=pays.filter(p=>!p.received).reduce((s,p)=>s+num(p.amount),0);
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${boda.clienteName} — Brief</title>
<style>
*{box-sizing:border-box}
body{font-family:'Georgia',serif;max-width:740px;margin:0 auto;padding:0 24px 48px;color:#1a1814;line-height:1.55}
.cover{width:100%;height:260px;object-fit:cover;display:block;margin:0 -24px;width:calc(100% + 48px);border-bottom:3px solid #c4a26a}
.cover-placeholder{width:calc(100% + 48px);margin:0 -24px;height:120px;background:linear-gradient(135deg,#1a1814 0%,#2e2a24 100%);display:flex;align-items:center;justify-content:center;border-bottom:3px solid #c4a26a}
.cover-placeholder p{font-family:'Georgia',serif;font-size:28px;font-style:italic;color:#c4a26a;letter-spacing:.08em}
.header{padding:28px 0 0}
h1{font-size:36px;font-style:italic;font-weight:400;margin:0 0 4px;letter-spacing:.03em}
.sub{font-size:10px;text-transform:uppercase;letter-spacing:.14em;color:#b4975a;font-family:Arial,sans-serif;margin:0 0 20px}
h2{font-size:10px;text-transform:uppercase;letter-spacing:.09em;color:#aaa;font-family:Arial,sans-serif;margin:32px 0 10px;border-bottom:1px solid #e8e4de;padding-bottom:5px;page-break-after:avoid}
.meta{display:flex;flex-wrap:wrap;gap:4px 22px;font-size:12px;color:#555;font-family:Arial,sans-serif;margin-bottom:16px}
.badge{background:#f5efe6;color:#92693d;border-radius:4px;padding:2px 8px;font-size:11px;font-family:Arial,sans-serif;display:inline-block}
.notes{font-size:13px;color:#444;font-family:Arial,sans-serif;margin:10px 0 0;white-space:pre-line}
table{width:100%;border-collapse:collapse;font-size:12px;font-family:Arial,sans-serif;page-break-inside:avoid}
td,th{padding:5px 8px;border-bottom:1px solid #f0ebe4;text-align:left;vertical-align:top}
th{font-weight:700;color:#aaa;text-transform:uppercase;font-size:9px;letter-spacing:.06em;background:#faf8f5}
.totals{display:flex;gap:20px;flex-wrap:wrap;font-family:Arial,sans-serif;font-size:12px;margin-top:8px;padding:8px;background:#faf8f5;border-radius:6px}
.totals strong{color:#1a1814}
.tl-time{color:#b4975a;font-weight:700;white-space:nowrap;font-family:Arial,sans-serif}
.tl-cat{font-size:10px;color:#888;font-family:Arial,sans-serif}
.cst-badge{font-size:10px;font-weight:700;padding:1px 7px;border-radius:99px;font-family:Arial,sans-serif}
.foot{font-size:10px;color:#ccc;font-family:Arial,sans-serif;margin-top:48px;text-align:right;border-top:1px solid #eee;padding-top:8px}
@media print{@page{margin:15mm 18mm}body{padding:0 0 30px}.cover,.cover-placeholder{margin:0;width:100%}}
</style></head><body>
${boda.coverPhoto
  ?`<img class="cover" src="${boda.coverPhoto}" alt="${boda.clienteName}" />`
  :`<div class="cover-placeholder"><p>${boda.clienteName}</p></div>`}
<div class="header">
<h1>${boda.clienteName}</h1>
<p class="sub">Two Lovers — Two Travel</p>
<div class="meta">
  ${boda.weddingDate?`<span>💍 ${boda.weddingDate}</span>`:""}
  ${boda.venue?`<span>📍 ${boda.venue}</span>`:""}
  ${boda.responsable?`<span>👤 ${boda.responsable}</span>`:""}
  ${boda.guestCount?`<span>👥 ${boda.guestCount} invitados</span>`:""}
  ${boda.contact?`<span>📱 ${boda.contact}</span>`:""}
  ${boda.status?`<span class="badge">${boda.status}</span>`:""}
  ${boda.phase?`<span class="badge">${boda.phase}</span>`:""}
</div>
${boda.notes?`<p class="notes">${boda.notes}</p>`:""}
</div>

${budget.length?`<h2>Presupuesto (${budget.length} ítems)</h2>
<table><thead><tr><th>Categoría</th><th>Proveedor</th><th>Presupuestado</th><th>Costo real</th><th>Estado pago</th></tr></thead><tbody>
${budget.map(it=>`<tr><td>${it.category||""}</td><td>${it.supplier||""}</td><td>${it.budgetAmount?`$${fmt(it.budgetAmount)} USD`:""}</td><td>${it.actualCost?`$${fmt(it.actualCost)} USD`:""}</td><td>${it.paymentStatus||""}</td></tr>`).join("")}
</tbody></table>
<div class="totals">
  <span>Presupuestado total: <strong>$${fmt(budgetTotal)} USD</strong></span>
  <span>Costo real total: <strong>$${fmt(actualTotal)} USD</strong></span>
  ${budgetTotal>0?`<span>Diferencia: <strong style="color:${actualTotal>budgetTotal?"#dc2626":"#16a34a"}">$${fmt(Math.abs(actualTotal-budgetTotal))} USD ${actualTotal>budgetTotal?"sobre":"bajo"} presupuesto</strong></span>`:""}
</div>`:""}

${pays.length?`<h2>Pagos (${pays.length})</h2>
<table><thead><tr><th>Concepto</th><th>Tipo</th><th>Monto</th><th>Recibido</th><th>Fecha</th></tr></thead><tbody>
${pays.map(p=>`<tr><td>${p.concept||""}</td><td>${p.type||""}</td><td>$${fmt(p.amount)}</td><td>${p.received?"✓":""}</td><td>${p.date||""}</td></tr>`).join("")}
</tbody></table>
<div class="totals">
  <span>Recibido: <strong style="color:#16a34a">$${fmt(payReceived)} USD</strong></span>
  <span>Pendiente: <strong style="color:${payPending>0?"#dc2626":"#16a34a"}">$${fmt(payPending)} USD</strong></span>
</div>`:""}

${timeline.length?`<h2>Timeline (${timeline.length} eventos)</h2>
<table><thead><tr><th>Hora</th><th>Categoría</th><th>Evento</th><th>Responsable</th><th>Notas</th></tr></thead><tbody>
${timeline.map(e=>`<tr><td class="tl-time">${e.time||""}</td><td class="tl-cat">${e.category||""}</td><td>${e.description||""}${e.isHighlight?" ⭐":""}</td><td>${e.assignedTo||""}</td><td>${e.notes||""}</td></tr>`).join("")}
</tbody></table>`:""}

${sups.length?`<h2>Proveedores (${sups.length})</h2>
<table><thead><tr><th>Empresa</th><th>Categoría</th><th>Ciudad</th><th>Estado</th><th>Cotización</th><th>Contacto</th></tr></thead><tbody>
${sups.map(s=>`<tr><td>${s.company}</td><td>${s.category||""}</td><td>${s.city||""}</td><td>${s.status}</td><td>${s.quote?`$${fmt(s.quote)} ${s.currency||"USD"}`:""}</td><td>${s.contact||""}${s.phone?` · ${s.phone}`:""}</td></tr>`).join("")}
</tbody></table>`:""}

${activeTasks_.length?`<h2>Tareas activas (${activeTasks_.length})</h2>
<table><thead><tr><th>Tarea</th><th>Responsable</th><th>Fecha límite</th><th>Fase</th></tr></thead><tbody>
${activeTasks_.map(t=>`<tr><td>${t.taskName}</td><td>${t.assignedTo||""}</td><td>${t.dueDate||""}</td><td>${t.phase||""}</td></tr>`).join("")}
</tbody></table>`:""}

${contracts.length?`<h2>Contratos (${contracts.length})</h2>
<table><thead><tr><th>Título</th><th>Estado</th><th>Fecha</th></tr></thead><tbody>
${contracts.map(c=>`<tr><td>${c.title||""}</td><td><span class="cst-badge">${c.status||""}</span></td><td>${c.createdAt||""}</td></tr>`).join("")}
</tbody></table>`:""}

${(boda.seating||[]).length?`<h2>Distribución de mesas (${(boda.seating||[]).length})</h2>
<table><thead><tr><th>Mesa</th><th>Forma</th><th>Medida</th><th>Capacidad</th><th>Asignados</th></tr></thead><tbody>
${(boda.seating||[]).map(t=>{const tG=(boda.guests||[]).filter(g=>g.tableId===t.id);return`<tr><td>${t.name}</td><td>${t.shape||""}</td><td>${t.size||"—"}</td><td>${t.seats}</td><td>${tG.length}</td></tr>`;}).join("")}
</tbody></table>`:""}

${doneTasks.length?`<h2>Tareas completadas (${doneTasks.length})</h2>
<table><thead><tr><th>Tarea</th><th>Fase</th></tr></thead><tbody>
${doneTasks.map(t=>`<tr><td>${t.taskName}</td><td>${t.phase||""}</td></tr>`).join("")}
</tbody></table>`:""}

<p class="foot">Two Lovers — Two Travel &nbsp;·&nbsp; ${new Date().toLocaleDateString("es-CO")}</p>
<script>window.onload=()=>{window.print();}</script></body></html>`);
    w.document.close();
  }
  const days=daysUntil(boda.weddingDate);
  const ph=FASE_COLORS[boda.phase]||{bg:"#f5f5f4",color:"#57534e"};
  const activeTasks=(boda.tasks||[]).filter(t=>!["Terminado","Cancelado"].includes(t.status));

  const handleSave=async(form)=>{ setSaving(true); try{await apiUpdateBoda(boda.id,form); setBoda(b=>({...b,...form})); setEditing(false); onRefresh();}catch(e){alert("Error: "+e.message);} setSaving(false); };
  const handlePatch=useCallback((patch)=>{ setBoda(b=>({...b,...patch})); },[]);

  const TABS=[
    {id:"resumen",      label:"Resumen"},
    {id:"tareas",       label:`Tareas (${(boda.tasks||[]).length})`},
    {id:"documentos",   label:"📄 Docs"},
    {id:"contratos",    label:`Contratos (${(boda.contracts||[]).length})`},
    {id:"timeline",     label:"Timeline"},
    {id:"invitados",    label:`Invitados (${(boda.guests||[]).length})`},
    {id:"mesas",        label:`Mesas`},
    {id:"palette",      label:"Paleta"},
    {id:"studio",       label:`Estudio (${(boda.studio||[]).length})`},
    {id:"proveedores",  label:`Proveedores (${(boda.suppliers||[]).length})`},
    {id:"musica",       label:`Música (${(boda.songs||[]).length})`},
    {id:"fotos",        label:`Fotos (${(boda.photos||[]).length})`},
    {id:"llamadas",     label:`Notas (${(boda.calls||[]).length})`},
  ];

  return (
    <div style={{width:"100%"}}>
      <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:20}}>
        <button onClick={onBack} style={{background:"none",border:"none",color:R.muted,cursor:"pointer",fontSize:12,padding:0,fontFamily:"'Jost',sans-serif",letterSpacing:".04em",textTransform:"uppercase"}}>← Bodas</button>
        <span style={{color:R.border,fontSize:12}}>/</span>
        <span style={{fontSize:13,color:R.text2,fontFamily:"'Cormorant Garamond',serif",fontStyle:"italic"}}>{boda.clienteName}</span>
      </div>

      <div style={{...CARD,marginBottom:16}}>
        <div style={{...HDR,padding:"0 0 0 0",flexDirection:"column",alignItems:"stretch"}}>
          {/* Cover photo strip */}
          {boda.coverPhoto&&(
            <div style={{height:120,backgroundImage:`url(${boda.coverPhoto})`,backgroundSize:"cover",backgroundPosition:"center top",position:"relative"}}>
              <div style={{position:"absolute",inset:0,background:"linear-gradient(to bottom, rgba(26,24,20,.15) 0%, rgba(26,24,20,.85) 100%)"}} />
            </div>
          )}
          {/* Main header row */}
          <div style={{padding:"18px 26px 16px",display:"flex",alignItems:"flex-end",justifyContent:"space-between",gap:12,background:boda.coverPhoto?"transparent":R.dark,marginTop:boda.coverPhoto?"-52px":0,position:"relative",zIndex:1}}>
            <div style={{flex:1,minWidth:0}}>
              <p style={{fontFamily:"'Cormorant Garamond',serif",fontSize:32,fontWeight:400,color:R.white,margin:0,letterSpacing:".04em",fontStyle:"italic",lineHeight:1.1,textShadow:"0 1px 8px rgba(0,0,0,.4)"}}>{boda.clienteName}</p>
              <div style={{display:"flex",flexWrap:"wrap",gap:"6px 16px",marginTop:6,alignItems:"center"}}>
                {boda.weddingDate&&<span style={{fontSize:11,color:R.gold,letterSpacing:".06em",textTransform:"uppercase",fontFamily:"'Jost',sans-serif",fontWeight:500}}>💍 {fmtDate(boda.weddingDate)}</span>}
                {boda.status&&<span style={{fontSize:10,fontWeight:700,padding:"3px 10px",borderRadius:99,background:"rgba(196,162,114,.2)",color:R.gold,letterSpacing:".06em",textTransform:"uppercase",border:"1px solid rgba(196,162,114,.3)"}}>{boda.status}</span>}
                {boda.venue&&<span style={{fontSize:11,color:"rgba(255,255,255,.55)",fontFamily:"'Jost',sans-serif"}}>📍 {boda.venue}</span>}
              </div>
            </div>
            <div style={{display:"flex",flexDirection:"column",alignItems:"flex-end",gap:8,flexShrink:0}}>
              <div style={{display:"flex",gap:8,alignItems:"center"}}>
                <span style={{fontSize:10,fontWeight:700,padding:"3px 10px",borderRadius:2,background:ph.bg,color:ph.color,letterSpacing:".07em",textTransform:"uppercase"}}>{boda.phase}</span>
                {days!==null&&(
                  <div style={{background:"rgba(26,24,20,.5)",border:`1px solid rgba(196,162,114,.35)`,borderRadius:2,padding:"3px 10px",textAlign:"center",backdropFilter:"blur(4px)"}}>
                    <p style={{fontSize:9,color:"rgba(255,255,255,.55)",margin:0,textTransform:"uppercase",letterSpacing:".08em",lineHeight:1}}>{days<0?"celebrada":"faltan"}</p>
                    <p style={{fontSize:17,fontWeight:700,color:days<=30&&days>=0?"#E8C96A":R.gold,margin:0,fontVariantNumeric:"tabular-nums",lineHeight:1.2}}>{days<0?`${Math.abs(days)}d`:`${days}d`}</p>
                  </div>
                )}
              </div>
              <div style={{display:"flex",gap:6}}>
                <input ref={coverInputRef} type="file" accept="image/*" onChange={handleCoverUpload} style={{display:"none"}} />
                <button onClick={handlePrint} style={{background:"rgba(255,255,255,.08)",color:R.gold,border:`1px solid rgba(196,162,114,.30)`,borderRadius:2,padding:"4px 12px",fontSize:11,cursor:"pointer",fontFamily:"'Jost',sans-serif",letterSpacing:".04em"}}>📄 PDF</button>
                <button onClick={shareLink} style={{background:"rgba(255,255,255,.08)",color:copied?"#86efac":R.gold,border:`1px solid ${copied?"rgba(134,239,172,.35)":"rgba(196,162,114,.30)"}`,borderRadius:2,padding:"4px 12px",fontSize:11,cursor:"pointer",fontFamily:"'Jost',sans-serif",letterSpacing:".04em",transition:"all .2s"}}>{copied?"✓ Copiado":"🔗 Compartir"}</button>
                <button onClick={()=>coverInputRef.current?.click()} disabled={uploadingCover} title="Subir foto de portada" style={{background:"rgba(255,255,255,.08)",color:R.gold,border:`1px solid rgba(196,162,114,.30)`,borderRadius:2,padding:"4px 12px",fontSize:11,cursor:"pointer",fontFamily:"'Jost',sans-serif",letterSpacing:".04em",opacity:uploadingCover?.6:1}}>{uploadingCover?"⏳":"📷"} Foto</button>
                <button onClick={()=>setEditing(v=>!v)} style={{background:editing?"rgba(255,255,255,.15)":"rgba(255,255,255,.08)",color:R.white,border:"1px solid rgba(255,255,255,.18)",borderRadius:2,padding:"4px 12px",fontSize:11,cursor:"pointer",fontFamily:"'Jost',sans-serif",letterSpacing:".04em"}}>{editing?"Cancelar":"✏️ Editar"}</button>
              </div>
            </div>
          </div>
        </div>
        <div style={GOLD_BAR} />
        {editing&&<div style={{padding:20}}><BodaForm boda={boda} onSave={handleSave} onCancel={()=>setEditing(false)} saving={saving} users={users} onFileUpload={handleCoverUpload} uploadingCover={uploadingCover} coverInputRef={coverInputRef} /></div>}
      </div>

      <div style={CARD}>
        <div style={{overflowX:"auto",borderBottom:`1px solid ${R.border}`,position:"sticky",top:56,zIndex:100,background:R.white}}>
          <div style={{display:"flex",minWidth:"max-content"}}>
            {TABS.map(t=>(
              <button key={t.id} onClick={()=>changeTab(t.id)}
                style={{padding:"13px 17px",border:"none",borderBottom:tab===t.id?`2.5px solid ${R.gold}`:"2.5px solid transparent",background:"transparent",fontSize:12,fontWeight:tab===t.id?600:400,color:tab===t.id?R.text:R.muted,cursor:"pointer",fontFamily:"'Jost',sans-serif",whiteSpace:"nowrap",transition:"color .15s",letterSpacing:tab===t.id?".01em":"normal"}}>
                {t.label}
              </button>
            ))}
          </div>
        </div>
        <div ref={contentRef} style={{padding:20}}>
          {tab==="resumen"&&(
            <div>
              {/* Info fields */}
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:"14px 32px",marginBottom:20}}>
                {boda.venue      &&<C label="Venue"       v={boda.venue} />}
                {boda.responsable&&<C label="Responsable" v={boda.responsable} />}
                {boda.contact    &&<C label="Contacto"    v={boda.contact} />}
                {boda.guestCount &&<C label="Invitados estimados" v={boda.guestCount} />}
                {boda.budget     &&<C label="Presupuesto" v={`$${fmt$(boda.budget)} USD`} />}
                {boda.status     &&<C label="Estado"      v={boda.status} />}
                {boda.notes&&<div style={{gridColumn:"span 2"}}><C label="Notas" v={boda.notes} multi /></div>}
              </div>
              {/* Stats */}
              {(()=>{
                const num=s=>parseFloat(String(s||"").replace(/,/g,"."))||0;
                const budgetTotal=(boda.budgetItems||[]).reduce((s,it)=>s+num(it.budgetAmount),0);
                const actualTotal=(boda.budgetItems||[]).reduce((s,it)=>s+num(it.actualCost),0);
                const payReceived=(boda.payments||[]).filter(p=>p.received&&p.type!=="Devolución").reduce((s,p)=>s+num(p.amount),0);
                const payPending=(boda.payments||[]).filter(p=>!p.received).reduce((s,p)=>s+num(p.amount),0);
                const gConfirmed=(boda.guests||[]).filter(g=>g.rsvp==="Confirmado").length;
                const gTotal=(boda.guests||[]).length;
                const stats=[
                  {label:"Tareas activas",   n:activeTasks.length,                                                                         accent:R.accent,   icon:"✓"},
                  {label:"Confirmados",       n:gTotal>0?`${gConfirmed} / ${gTotal}`:"—",                                                  accent:"#15803d",  icon:"👥"},
                  {label:"Proveedores",       n:(boda.suppliers||[]).length||"—",                                                          accent:"#1d4ed8",  icon:"🤝"},
                  {label:"Presupuesto",       n:budgetTotal>0?`$${(budgetTotal/1000).toFixed(0)}k`:"—",                                    accent:R.gold,     icon:"$"},
                  {label:"Gasto real",        n:actualTotal>0?`$${(actualTotal/1000).toFixed(0)}k`:"—",                                    accent:"#7c3aed",  icon:"↗"},
                  {label:payPending>0?"Por cobrar":"Cobrado",n:payPending>0?`$${(payPending/1000).toFixed(0)}k`:`$${(payReceived/1000).toFixed(0)}k`,accent:payPending>0?"#92400e":"#166534",icon:"💰"},
                ];
                return (
                  <div style={{borderTop:`1px solid ${R.border}`,paddingTop:16,display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:10}}>
                    {stats.map(s=>(
                      <div key={s.label} style={{borderRadius:14,padding:"12px 14px",background:R.white,border:`1px solid ${R.border}`,borderLeft:`3px solid ${s.accent}`,position:"relative",overflow:"hidden"}}>
                        <div style={{position:"absolute",top:8,right:10,fontSize:16,opacity:.12,lineHeight:1}}>{s.icon}</div>
                        <p style={{fontSize:20,fontWeight:700,color:s.accent,margin:"0 0 3px",fontVariantNumeric:"tabular-nums",fontFamily:"'Cormorant Garamond',serif"}}>{s.n}</p>
                        <p style={{fontSize:10,color:R.muted,margin:0,letterSpacing:".03em",textTransform:"uppercase"}}>{s.label}</p>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          )}
          {tab==="presupuesto" &&<PresupuestoTab  boda={boda} onPatch={handlePatch} />}
          {tab==="pagos"       &&<PagosTab        boda={boda} onPatch={handlePatch} />}
          {tab==="contratos"   &&<ContratosTab    boda={boda} onPatch={handlePatch} />}
          {tab==="timeline"    &&<TimelineTab     boda={boda} onScheduleChange={sc=>setBoda(b=>({...b,schedule:sc}))} onPatch={handlePatch} />}
          {tab==="invitados"  &&<GuestTab         boda={boda} onPatch={handlePatch} />}
          {tab==="mesas"      &&<SeatingTab       boda={boda} onPatch={handlePatch} />}
          {tab==="palette"    &&<PaletteTab       boda={boda} onPatch={handlePatch} />}
          {tab==="studio"     &&<DesignStudioTab  boda={boda} onPatch={handlePatch} />}
          {tab==="proveedores"&&<ProveedoresTab boda={boda} onPatch={handlePatch} />}
          {tab==="musica"     &&<MusicTab       boda={boda} onPatch={handlePatch} />}
          {tab==="fotos"      &&<FotosTab       boda={boda} onPatch={handlePatch} />}
          {tab==="llamadas"   &&<LlamadasTab    boda={boda} onPatch={handlePatch} />}
          {tab==="tareas"     &&<TasksTab       boda={boda} users={users} onPatch={handlePatch} />}
          {tab==="documentos" &&<DocumentosTab   boda={boda} onPatch={handlePatch} />}
        </div>
      </div>
    </div>
  );
}

function C({label,v,multi}) {
  return (
    <div>
      <span style={{display:"block",fontSize:10,color:R.muted,marginBottom:3,textTransform:"uppercase",letterSpacing:".07em",fontFamily:"'Jost',sans-serif",fontWeight:600}}>{label}</span>
      <p style={{fontSize:14,color:R.text,margin:0,whiteSpace:multi?"pre-line":"normal",lineHeight:1.45,fontFamily:"'Jost',sans-serif"}}>{v}</p>
    </div>
  );
}

// ─── CONTRATOS ────────────────────────────────────────────────────────────────
const CONTRACT_STATUSES = ["Borrador","Enviado al cliente","Firmado","Vencido"];
const CONTRACT_STATUS_STYLE = {
  "Borrador":           {bg:"#f3f4f6",color:"#374151"},
  "Enviado al cliente": {bg:"#eff6ff",color:"#1d4ed8"},
  "Firmado":            {bg:"#dcfce7",color:"#166534"},
  "Vencido":            {bg:"#fef3c7",color:"#92400e"},
};

function makeContractBody(boda) {
  const half = boda.budget ? (parseFloat(boda.budget)/2).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:0}) : "___";
  const total = boda.budget ? parseFloat(boda.budget).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:0}) : "___";
  const today = new Date().toLocaleDateString("es-CO",{day:"numeric",month:"long",year:"numeric"});
  return `CONTRATO DE SERVICIOS DE COORDINACIÓN DE BODAS

Celebrado en la ciudad de Cartagena, el ${today}.

PARTES:
• Coordinadora: Two Travel Concierge, en adelante "LA COORDINADORA"
• Cliente(s): ${boda.clienteName||"___"}, en adelante "EL/LA CLIENTE"

DATOS DEL EVENTO:
• Fecha de la boda: ${boda.weddingDate ? fmtDate(boda.weddingDate) : "___"}
• Lugar: ${boda.venue||"___"}
• Número estimado de invitados: ${boda.guestCount||"___"}

SERVICIOS CONTRATADOS:
La Coordinadora se compromete a prestar los siguientes servicios:
1. Coordinación integral del día de la boda
2. Gestión y supervisión de proveedores
3. Elaboración de minuto a minuto
4. Acompañamiento en degustaciones y visitas al venue
5. Comunicación continua con el equipo de proveedores

HONORARIOS Y FORMA DE PAGO:
El monto total acordado es de USD $${total} (dólares americanos), pagadero así:
• Anticipo del 50%: USD $${half} — al firmar este contrato
• Saldo del 50%:    USD $${half} — 30 días antes de la fecha del evento

En caso de cancelación con más de 90 días de anticipación se devuelve el 50% del anticipo.
Con menos de 90 días, el anticipo no es reembolsable.

OBLIGACIONES DEL CLIENTE:
• Proveer información y documentos solicitados en los plazos acordados.
• Respetar los canales de comunicación y horarios de atención establecidos.
• Realizar los pagos en las fechas pactadas.

LIMITACIÓN DE RESPONSABILIDAD:
La Coordinadora no será responsable por eventos de fuerza mayor (desastres naturales,
pandemias, decisiones gubernamentales) ni por incumplimientos de terceros proveedores.

FIRMAS:

___________________________________        ___________________________________
Two Travel Concierge                           ${boda.clienteName||"Cliente"}
Representante Legal                            Fecha: ___________________
`;
}

function printContract(contract, boda) {
  const w = window.open("","_blank","width=800,height=900");
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Contrato — ${boda.clienteName}</title>
<style>
  body{font-family:Georgia,serif;font-size:13px;line-height:1.8;color:#111;max-width:700px;margin:40px auto;padding:0 20px;}
  h1{font-size:15px;letter-spacing:.08em;text-align:center;text-transform:uppercase;border-bottom:1px solid #ccc;padding-bottom:10px;margin-bottom:20px;}
  pre{white-space:pre-wrap;font-family:inherit;font-size:13px;line-height:1.9;}
  @media print{body{margin:0;padding:20px;}button{display:none}}
</style></head><body>
<button onclick="window.print()" style="position:fixed;top:12px;right:12px;background:#1a0812;color:#fff;border:none;padding:8px 18px;font-size:13px;cursor:pointer;border-radius:6px;">🖨 Imprimir / PDF</button>
<pre>${contract.body.replace(/</g,"&lt;").replace(/>/g,"&gt;")}</pre>
</body></html>`);
  w.document.close();
}

function ContratosTab({ boda, onPatch }) {
  const [contracts, setContracts] = useState(boda.contracts || []);
  const [saving,    setSaving]    = useState(false);
  const [uploading, setUploading] = useState(null); // field name being uploaded
  const [showNew,   setShowNew]   = useState(false);
  const [editId,    setEditId]    = useState(null);

  const BLANK_C = {title:"",notes:"",supplierName:"",contractDate:"",amount:"",status:"Borrador",pdfUrl:"",imageUrl:""};
  const [newForm,  setNewForm]  = useState(BLANK_C);
  const [editForm, setEditForm] = useState(BLANK_C);

  async function uploadFile(file, field, setter) {
    if(!file) return;
    setUploading(field);
    try {
      const ext = file.name.split(".").pop();
      const path = `${boda.id}/${Date.now()}.${ext}`;
      const { error } = await supabase.storage.from("boda-contratos").upload(path, file, { contentType: file.type, upsert: true });
      if (error) throw error;
      const { data } = supabase.storage.from("boda-contratos").getPublicUrl(path);
      setter(p => ({ ...p, [field]: data.publicUrl }));
    } catch(e) { alert("Error subiendo archivo: " + e.message); }
    setUploading(null);
  }

  async function persist(u) { setContracts(u); onPatch({contracts:u}); await apiSaveNotes(boda.id,{...boda,contracts:u}); }

  async function addContract() {
    if (!newForm.title.trim()) return;
    setSaving(true);
    const c = { ...newForm, id: uid(), createdAt: new Date().toISOString().slice(0,10) };
    try { await persist([...contracts, c]); setNewForm(BLANK_C); setShowNew(false); }
    catch(e) { alert("Error: " + e.message); }
    setSaving(false);
  }

  async function saveEdit() {
    setSaving(true);
    try { await persist(contracts.map(c => c.id===editId ? {...c,...editForm} : c)); setEditId(null); }
    catch(e) { alert("Error: " + e.message); }
    setSaving(false);
  }

  async function del(id) {
    if (!window.confirm("¿Eliminar este contrato?")) return;
    try { await persist(contracts.filter(c=>c.id!==id)); if(editId===id) setEditId(null); } catch {}
  }

  function cycleStatus(id) {
    const u = contracts.map(c => { if(c.id!==id) return c; const i=(CONTRACT_STATUSES.indexOf(c.status)+1)%CONTRACT_STATUSES.length; return{...c,status:CONTRACT_STATUSES[i]}; });
    persist(u);
  }

  function openEdit(c) {
    setEditForm({ title:c.title||"", notes:c.notes||"", supplierName:c.supplierName||"", contractDate:c.contractDate||"", amount:c.amount||"", status:c.status||"Borrador", pdfUrl:c.pdfUrl||"", imageUrl:c.imageUrl||"" });
    setEditId(c.id);
    setShowNew(false);
  }

  function openMergePdfs(){
    const pdfs=contracts.filter(c=>c.pdfUrl);
    if(pdfs.length<2){alert("Necesitas al menos 2 contratos con PDF adjunto para combinar.");return;}
    const w=window.open("","_blank","width=700,height=500");
    const pdfList=pdfs.map((c,i)=>`<div class="item" data-url="${c.pdfUrl}">
      <input type="checkbox" id="p${i}" checked>
      <label for="p${i}">${c.title||c.supplierName||"Contrato "+(i+1)}</label>
    </div>`).join("");
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Combinar PDFs — ${boda.clienteName}</title>
<script src="https://unpkg.com/pdf-lib@1.17.1/dist/pdf-lib.min.js"><\/script>
<style>*{box-sizing:border-box}body{font-family:Arial,sans-serif;font-size:13px;color:#1a1814;padding:24px;background:#faf8f4}h2{margin:0 0 16px;font-size:16px}
.item{display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid #e8e2d9}label{cursor:pointer;flex:1}
button{background:#9b6a37;color:#fff;border:none;border-radius:8px;padding:10px 20px;font-size:13px;cursor:pointer;margin-top:16px;font-family:Arial,sans-serif}
button:disabled{opacity:.5;cursor:not-allowed}#status{margin-top:12px;font-size:12px;color:#666}</style>
</head><body>
<h2>Combinar PDFs — ${boda.clienteName}</h2>
<p style="font-size:12px;color:#888;margin:0 0 14px">Selecciona los PDFs a combinar (en el orden mostrado):</p>
${pdfList}
<button id="btn" onclick="mergePdfs()">Combinar y descargar</button>
<div id="status"></div>
<script>
async function mergePdfs(){
  const btn=document.getElementById("btn");const status=document.getElementById("status");
  btn.disabled=true;
  const checked=[...document.querySelectorAll(".item input:checked")].map(el=>el.closest(".item").dataset.url);
  if(checked.length<1){status.textContent="Selecciona al menos 1 PDF.";btn.disabled=false;return;}
  status.textContent="Cargando PDFs…";
  try{
    const {PDFDocument}=PDFLib;const merged=await PDFDocument.create();
    for(let i=0;i<checked.length;i++){
      status.textContent="Procesando PDF "+(i+1)+"/"+checked.length+"…";
      const res=await fetch(checked[i]);if(!res.ok) throw new Error("No se pudo cargar: "+checked[i]);
      const buf=await res.arrayBuffer();const doc=await PDFDocument.load(buf,{ignoreEncryption:true});
      const pages=await merged.copyPages(doc,doc.getPageIndices());pages.forEach(p=>merged.addPage(p));
    }
    status.textContent="Generando PDF combinado…";
    const bytes=await merged.save();const blob=new Blob([bytes],{type:"application/pdf"});
    const a=document.createElement("a");a.href=URL.createObjectURL(blob);
    a.download="Contratos_${boda.clienteName.replace(/\\s+/g,"_")}.pdf";a.click();
    status.textContent="✅ Listo. Revisa tus descargas.";
  }catch(e){status.textContent="Error: "+e.message;}
  btn.disabled=false;
}
<\/script></body></html>`);
    w.document.close();
  }

  // Shared attachment row renderer
  function AttachRow({ form, setForm, prefix="" }) {
    const up = uploading;
    return (
      <div style={{gridColumn:"span 2",display:"flex",flexWrap:"wrap",gap:8,alignItems:"center"}}>
        {/* PDF */}
        <label style={{background:R.dark,color:"#fff",borderRadius:7,padding:"5px 12px",fontSize:11,cursor:up?"not-allowed":"pointer",whiteSpace:"nowrap",fontFamily:"'Jost',sans-serif",opacity:up?.6:1,display:"flex",alignItems:"center",gap:6}}>
          📎 {up===prefix+"pdfUrl"?"Subiendo…":"Adjuntar PDF"}
          <input type="file" accept=".pdf,.doc,.docx" style={{display:"none"}} disabled={!!up} onChange={e=>uploadFile(e.target.files?.[0], prefix+"pdfUrl", setForm)} />
        </label>
        {/* Image */}
        <label style={{background:"#1e40af",color:"#fff",borderRadius:7,padding:"5px 12px",fontSize:11,cursor:up?"not-allowed":"pointer",whiteSpace:"nowrap",fontFamily:"'Jost',sans-serif",opacity:up?.6:1,display:"flex",alignItems:"center",gap:6}}>
          🖼 {up===prefix+"imageUrl"?"Subiendo…":"Adjuntar imagen"}
          <input type="file" accept="image/*" style={{display:"none"}} disabled={!!up} onChange={e=>uploadFile(e.target.files?.[0], prefix+"imageUrl", setForm)} />
        </label>
        {form[prefix+"pdfUrl"]&&<a href={form[prefix+"pdfUrl"]} target="_blank" rel="noopener noreferrer" style={{fontSize:11,color:R.accent,textDecoration:"underline"}}>Ver PDF →</a>}
        {form[prefix+"imageUrl"]&&<a href={form[prefix+"imageUrl"]} target="_blank" rel="noopener noreferrer" style={{fontSize:11,color:"#1e40af",textDecoration:"underline"}}>Ver imagen →</a>}
      </div>
    );
  }

  return (
    <div>
      {/* Toolbar */}
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14,flexWrap:"wrap",gap:8}}>
        <span style={{fontSize:11,fontWeight:600,color:R.muted,textTransform:"uppercase",letterSpacing:".06em"}}>{contracts.length} contrato{contracts.length!==1?"s":""}</span>
        <div style={{display:"flex",gap:8}}>
          {contracts.filter(c=>c.pdfUrl).length>=2&&(
            <button onClick={openMergePdfs} style={{background:"transparent",color:R.accent,border:`1px solid ${R.border}`,borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>📎 Combinar PDFs</button>
          )}
          <button onClick={()=>{setShowNew(v=>!v);setEditId(null);}} style={{background:R.accent,color:"#fff",border:"none",borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>+ Nuevo contrato</button>
        </div>
      </div>

      {/* New contract form */}
      {showNew&&(
        <div style={{background:R.light,border:`1px solid ${R.border}`,borderRadius:12,padding:16,marginBottom:16}}>
          <p style={{margin:"0 0 10px",fontSize:11,fontWeight:700,color:R.muted,textTransform:"uppercase",letterSpacing:".07em"}}>Nuevo contrato</p>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:8}}>
            <div style={{gridColumn:"span 2"}}>
              <input style={INP_SM} value={newForm.title} onChange={e=>setNewForm(p=>({...p,title:e.target.value}))} placeholder="Título *  (ej: Contrato fotógrafo)" autoFocus />
            </div>
            <input style={INP_SM} value={newForm.supplierName} onChange={e=>setNewForm(p=>({...p,supplierName:e.target.value}))} placeholder="Proveedor" />
            <input type="date" style={INP_SM} value={newForm.contractDate} onChange={e=>setNewForm(p=>({...p,contractDate:e.target.value}))} />
            <input style={INP_SM} value={newForm.amount} onChange={e=>setNewForm(p=>({...p,amount:e.target.value}))} placeholder="Monto (ej: 2500 USD)" />
            <select style={INP_SM} value={newForm.status} onChange={e=>setNewForm(p=>({...p,status:e.target.value}))}>{CONTRACT_STATUSES.map(s=><option key={s}>{s}</option>)}</select>
            <div style={{gridColumn:"span 2"}}>
              <textarea style={{...INP_SM,resize:"vertical",minHeight:60}} value={newForm.notes} onChange={e=>setNewForm(p=>({...p,notes:e.target.value}))} placeholder="Notas / detalles del contrato…" />
            </div>
            <AttachRow form={newForm} setForm={setNewForm} />
          </div>
          {(newForm.imageUrl)&&<img src={newForm.imageUrl} alt="" style={{maxHeight:120,maxWidth:"100%",borderRadius:8,marginBottom:8,objectFit:"cover"}}/>}
          <div style={{display:"flex",gap:8}}>
            <button onClick={addContract} disabled={saving||!newForm.title.trim()} style={{background:R.accent,color:"#fff",border:"none",borderRadius:8,padding:"7px 16px",fontSize:12,cursor:"pointer",opacity:(saving||!newForm.title.trim())?.5:1,fontFamily:"'Jost',sans-serif"}}>{saving?"Guardando…":"Agregar"}</button>
            <button onClick={()=>setShowNew(false)} style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:8,padding:"7px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Cancelar</button>
          </div>
        </div>
      )}

      {contracts.length===0&&!showNew&&<p style={{fontSize:12,color:R.muted,fontStyle:"italic",padding:"8px 0"}}>Sin contratos aún. Presiona "+ Nuevo contrato" para agregar el primero.</p>}

      {/* Contracts list */}
      <div style={{display:"flex",flexDirection:"column",gap:8}}>
        {contracts.map(c=>{
          const st  = CONTRACT_STATUS_STYLE[c.status]||CONTRACT_STATUS_STYLE["Borrador"];
          const isE = editId===c.id;
          return (
            <div key={c.id} style={{border:`1px solid ${isE?R.accent:R.border}`,borderRadius:12,background:R.white,overflow:"hidden",transition:"border-color .15s"}}>
              {/* Card header */}
              <div style={{padding:"12px 16px",display:"flex",alignItems:"flex-start",gap:12}}>
                <div style={{flex:1,minWidth:0}}>
                  <p style={{fontSize:13,fontWeight:600,color:R.text,margin:"0 0 3px",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{c.title}</p>
                  <div style={{display:"flex",flexWrap:"wrap",gap:"3px 10px"}}>
                    {c.createdAt&&<span style={{fontSize:11,color:R.muted}}>Creado {c.createdAt}</span>}
                    {c.supplierName&&<span style={{fontSize:11,color:R.muted}}>· {c.supplierName}</span>}
                    {c.contractDate&&<span style={{fontSize:11,color:R.muted}}>· {c.contractDate}</span>}
                    {c.amount&&<span style={{fontSize:11,color:"#16a34a",fontWeight:600}}>· {c.amount}</span>}
                  </div>
                  {c.notes&&<p style={{margin:"5px 0 0",fontSize:11,color:R.muted,lineHeight:1.55,whiteSpace:"pre-line"}}>{c.notes}</p>}
                  {/* Attachments preview */}
                  <div style={{display:"flex",gap:8,marginTop:c.notes?6:4,flexWrap:"wrap",alignItems:"center"}}>
                    {c.pdfUrl&&<a href={c.pdfUrl} target="_blank" rel="noopener noreferrer" style={{fontSize:11,color:R.accent,textDecoration:"underline",display:"flex",alignItems:"center",gap:3}}>📎 PDF</a>}
                    {c.imageUrl&&<a href={c.imageUrl} target="_blank" rel="noopener noreferrer"><img src={c.imageUrl} alt="" style={{height:36,borderRadius:5,objectFit:"cover",border:`1px solid ${R.border}`}}/></a>}
                  </div>
                </div>
                <div style={{display:"flex",flexDirection:"column",alignItems:"flex-end",gap:6,flexShrink:0}}>
                  <button onClick={()=>cycleStatus(c.id)} style={{fontSize:10,fontWeight:600,padding:"3px 10px",borderRadius:99,background:st.bg,color:st.color,border:"none",cursor:"pointer",whiteSpace:"nowrap",fontFamily:"'Jost',sans-serif"}}>{c.status}</button>
                  <div style={{display:"flex",gap:4}}>
                    <button onClick={()=>isE?setEditId(null):openEdit(c)} style={{background:"none",border:`1px solid ${R.border}`,borderRadius:6,cursor:"pointer",fontSize:11,color:isE?R.accent:R.muted,padding:"2px 7px",fontFamily:"'Jost',sans-serif"}}>{isE?"Cerrar":"✏️"}</button>
                    <button onClick={()=>del(c.id)} style={{background:"none",border:"none",cursor:"pointer",fontSize:13,color:R.border,padding:"2px 4px"}}>✕</button>
                  </div>
                </div>
              </div>

              {/* Inline edit */}
              {isE&&(
                <div style={{borderTop:`1px solid ${R.border}`,padding:"14px 16px",background:R.light}}>
                  <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:8}}>
                    <div style={{gridColumn:"span 2"}}>
                      <input style={INP_SM} value={editForm.title} onChange={e=>setEditForm(p=>({...p,title:e.target.value}))} placeholder="Título *" />
                    </div>
                    <input style={INP_SM} value={editForm.supplierName} onChange={e=>setEditForm(p=>({...p,supplierName:e.target.value}))} placeholder="Proveedor" />
                    <input type="date" style={INP_SM} value={editForm.contractDate} onChange={e=>setEditForm(p=>({...p,contractDate:e.target.value}))} />
                    <input style={INP_SM} value={editForm.amount} onChange={e=>setEditForm(p=>({...p,amount:e.target.value}))} placeholder="Monto (ej: 2500 USD)" />
                    <select style={INP_SM} value={editForm.status} onChange={e=>setEditForm(p=>({...p,status:e.target.value}))}>{CONTRACT_STATUSES.map(s=><option key={s}>{s}</option>)}</select>
                    <div style={{gridColumn:"span 2"}}>
                      <textarea style={{...INP_SM,resize:"vertical",minHeight:60}} value={editForm.notes} onChange={e=>setEditForm(p=>({...p,notes:e.target.value}))} placeholder="Notas / detalles del contrato…" />
                    </div>
                    <AttachRow form={editForm} setForm={setEditForm} prefix="" />
                  </div>
                  {editForm.imageUrl&&<img src={editForm.imageUrl} alt="" style={{maxHeight:100,maxWidth:"100%",borderRadius:8,marginBottom:8,objectFit:"cover"}}/>}
                  <div style={{display:"flex",gap:8}}>
                    <button onClick={saveEdit} disabled={saving} style={{background:R.accent,color:"#fff",border:"none",borderRadius:8,padding:"6px 16px",fontSize:12,cursor:"pointer",opacity:saving?.5:1,fontFamily:"'Jost',sans-serif"}}>{saving?"Guardando…":"Guardar"}</button>
                    <button onClick={()=>setEditId(null)} style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:8,padding:"6px 12px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Cancelar</button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── CALENDARIO ───────────────────────────────────────────────────────────────
const MONTH_NAMES = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
const DAY_NAMES   = ["Lun","Mar","Mié","Jue","Vie","Sáb","Dom"];

function CalendarioView({ bodas, onSelectBoda }) {
  const now = new Date();
  const [year,  setYear]  = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth()); // 0-based

  function prev() { if(month===0){setMonth(11);setYear(y=>y-1);}else setMonth(m=>m-1); }
  function next() { if(month===11){setMonth(0);setYear(y=>y+1);}else setMonth(m=>m+1); }
  function goToday(){ setYear(now.getFullYear()); setMonth(now.getMonth()); }

  // Build calendar grid (Mon-based)
  const firstDay = new Date(year, month, 1);
  const lastDay  = new Date(year, month+1, 0);
  const startDow = (firstDay.getDay()+6)%7; // 0=Mon
  const totalDays= lastDay.getDate();

  // Map bodas to dates in this month
  const bodaByDate = {};
  bodas.forEach(b=>{
    if(!b.weddingDate) return;
    const d = parseDate(b.weddingDate);
    if(!d||d.getFullYear()!==year||d.getMonth()!==month) return;
    const key = d.getDate();
    if(!bodaByDate[key]) bodaByDate[key]=[];
    bodaByDate[key].push(b);
  });

  // Bodas this month (for sidebar)
  const thisMonth = bodas.filter(b=>{ const d=parseDate(b.weddingDate); return d&&d.getFullYear()===year&&d.getMonth()===month; }).sort((a,b)=>parseDate(a.weddingDate)-parseDate(b.weddingDate));

  // Grid cells
  const cells = [];
  for(let i=0;i<startDow;i++) cells.push(null);
  for(let d=1;d<=totalDays;d++) cells.push(d);
  while(cells.length%7!==0) cells.push(null);

  const todayDate = now.getDate(), todayMonth = now.getMonth(), todayYear = now.getFullYear();

  return (
    <div>
      {/* Header */}
      <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:20}}>
        <button onClick={prev} style={{background:"none",border:`1px solid ${R.border}`,borderRadius:8,padding:"6px 12px",cursor:"pointer",fontSize:14,color:R.muted}}>‹</button>
        <p style={{flex:1,textAlign:"center",margin:0,fontSize:16,fontWeight:700,color:R.text,fontFamily:"'Cormorant Garamond',serif",letterSpacing:".04em"}}>{MONTH_NAMES[month]} {year}</p>
        <button onClick={next} style={{background:"none",border:`1px solid ${R.border}`,borderRadius:8,padding:"6px 12px",cursor:"pointer",fontSize:14,color:R.muted}}>›</button>
        <button onClick={goToday} style={{background:"transparent",color:R.accent,border:`1px solid ${R.border}`,borderRadius:8,padding:"6px 12px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Hoy</button>
      </div>

      <div style={{display:"grid",gridTemplateColumns:"1fr auto",gap:20,alignItems:"start"}}>
        {/* Calendar grid */}
        <div>
          {/* Day headers */}
          <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:2,marginBottom:4}}>
            {DAY_NAMES.map(d=><p key={d} style={{textAlign:"center",fontSize:10,fontWeight:600,color:R.muted,margin:0,padding:"4px 0",textTransform:"uppercase",letterSpacing:".06em"}}>{d}</p>)}
          </div>
          {/* Cells */}
          <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:2}}>
            {cells.map((day,i)=>{
              if(!day) return <div key={`e${i}`} />;
              const isToday = day===todayDate&&month===todayMonth&&year===todayYear;
              const bodaHere = bodaByDate[day]||[];
              return (
                <div key={day} style={{minHeight:64,border:`1px solid ${bodaHere.length>0?R.accent:R.border}`,borderRadius:0,padding:"4px 6px",background:isToday?R.light:bodaHere.length>0?R.cream:R.white,position:"relative"}}>
                  <p style={{fontSize:11,fontWeight:isToday?700:400,color:isToday?R.accent:R.muted,margin:"0 0 4px"}}>{day}</p>
                  {bodaHere.map(b=>(
                    <button key={b.id} onClick={()=>onSelectBoda(b)}
                      style={{display:"block",width:"100%",background:R.accent,color:"#fff",border:"none",borderRadius:4,padding:"2px 5px",fontSize:9,cursor:"pointer",fontFamily:"'Jost',sans-serif",textAlign:"left",marginBottom:2,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
                      💍 {b.clienteName}
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        </div>

        {/* Sidebar: this month's bodas */}
        <div style={{width:200,border:`1px solid ${R.border}`,borderRadius:0,overflow:"hidden",background:R.white,flexShrink:0}}>
          <div style={{padding:"10px 14px",borderBottom:`1px solid ${R.border}`,background:R.dark}}>
            <p style={{fontSize:11,fontWeight:600,color:"rgba(255,255,255,.7)",margin:0,textTransform:"uppercase",letterSpacing:".06em"}}>💍 Este mes ({thisMonth.length})</p>
          </div>
          {thisMonth.length===0
            ? <p style={{fontSize:12,color:R.muted,fontStyle:"italic",padding:"12px 14px",margin:0}}>Sin bodas en {MONTH_NAMES[month]}.</p>
            : thisMonth.map(b=>(
              <button key={b.id} onClick={()=>onSelectBoda(b)}
                style={{display:"block",width:"100%",background:"none",border:"none",borderBottom:`1px solid ${R.light}`,padding:"10px 14px",cursor:"pointer",textAlign:"left",fontFamily:"'Jost',sans-serif"}}>
                <p style={{fontSize:12,fontWeight:600,color:R.text,margin:"0 0 2px",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{b.clienteName}</p>
                <p style={{fontSize:10,color:R.muted,margin:0}}>📅 {fmtDate(b.weddingDate).split(" ").slice(0,2).join(" ")}</p>
              </button>
            ))
          }
        </div>
      </div>
    </div>
  );
}

// ─── GLOBAL TASKS VIEW ───────────────────────────────────────────────────────
function GlobalTasksView({ bodas, users, onSelectBoda, onAddTask, onPatchTask }) {
  const today=new Date(); today.setHours(0,0,0,0);
  const [section,setSection]=useState("equipo");
  const [filterPerson,setFilterPerson]=useState("");
  const [filterBoda,setFilterBoda]=useState("");
  const [filterStatus,setFilterStatus]=useState("active");
  const [filterQ,setFilterQ]=useState("");
  const [showAdd,setShowAdd]=useState(false);
  const [addBodaId,setAddBodaId]=useState("");
  const [addName,setAddName]=useState("");
  const [addDate,setAddDate]=useState("");
  const [addAssignee,setAddAssignee]=useState("");
  const [saving,setSaving]=useState(false);
  const [editingKey,setEditingKey]=useState(null);
  const [editForm,setEditForm]=useState({});

  useEffect(()=>{ setAddBodaId(filterBoda); },[filterBoda]);

  const allTasks=bodas.flatMap(b=>(b.tasks||[]).map(t=>({...t,bodaName:b.clienteName,bodaId:b.id})));
  const isNovios=t=>(t.assignedTo||"")==="Novios";
  const sectionTasks=allTasks.filter(t=>section==="novios"?isNovios(t):!isNovios(t));
  const persons=[...new Set(sectionTasks.filter(t=>!isNovios(t)).map(t=>t.assignedTo).filter(Boolean))].sort();

  function cat(t){ if(!t.dueDate) return "up"; const d=new Date(t.dueDate+"T12:00:00"); d.setHours(0,0,0,0); if(d<today) return "late"; if(d.getTime()===today.getTime()) return "today"; return "up"; }

  const filtered=sectionTasks
    .filter(t=>{
      if(filterStatus==="active"  && ["Terminado","Cancelado"].includes(t.status)) return false;
      if(filterStatus==="done"    && !["Terminado","Cancelado"].includes(t.status)) return false;
      if(filterStatus==="overdue" && (["Terminado","Cancelado"].includes(t.status) || cat(t)!=="late")) return false;
      if(filterPerson && (t.assignedTo||"")!==filterPerson) return false;
      if(filterBoda   && t.bodaId!==filterBoda) return false;
      if(filterQ){ const q=filterQ.toLowerCase(); if(![t.taskName,t.bodaName,t.assignedTo,t.notes].some(f=>(f||"").toLowerCase().includes(q))) return false; }
      return true;
    })
    .sort((a,b)=>{
      const pa=cat(a)==="late"?0:cat(a)==="today"?1:2;
      const pb=cat(b)==="late"?0:cat(b)==="today"?1:2;
      if(pa!==pb) return pa-pb;
      const da=a.dueDate||"9999"; const db=b.dueDate||"9999";
      return da>db?1:da<db?-1:0;
    });

  const late=filtered.filter(t=>cat(t)==="late").length;
  const todayN=filtered.filter(t=>cat(t)==="today").length;
  const noviosCount=allTasks.filter(t=>isNovios(t)&&!["Terminado","Cancelado"].includes(t.status)).length;
  const equipoCount=allTasks.filter(t=>!isNovios(t)&&!["Terminado","Cancelado"].includes(t.status)).length;

  async function addNoviosTask(){
    if(!addBodaId||!addName.trim()) return;
    setSaving(true);
    try{
      await onAddTask(addBodaId,{id:uid(),taskName:addName,assignedTo:"Novios",dueDate:addDate,status:"Pendiente",phase:"General",notes:""});
      setAddName(""); setAddDate(""); setAddBodaId(filterBoda); setShowAdd(false);
    }catch(e){alert("Error: "+e.message);}
    setSaving(false);
  }
  async function addEquipoTask(){
    if(!addBodaId||!addName.trim()) return;
    setSaving(true);
    try{
      await onAddTask(addBodaId,{id:uid(),taskName:addName,assignedTo:addAssignee||"",dueDate:addDate,status:"Pendiente",phase:"General",notes:""});
      setAddName(""); setAddDate(""); setAddBodaId(filterBoda); setAddAssignee(""); setShowAdd(false);
    }catch(e){alert("Error: "+e.message);}
    setSaving(false);
  }
  function startEdit(t){ setEditingKey(t.bodaId+":"+t.id); setEditForm({taskName:t.taskName||"",assignedTo:t.assignedTo||"",dueDate:t.dueDate||"",status:t.status||"Pendiente",notes:t.notes||""}); }
  async function saveEdit(t){ if(!onPatchTask) return; await onPatchTask(t.bodaId,t.id,editForm); setEditingKey(null); }

  const TAB_BTN=(id,label,count)=>(
    <button onClick={()=>{setSection(id);setFilterPerson("");setFilterBoda("");setShowAdd(false);}}
      style={{padding:"8px 18px",border:"none",borderBottom:section===id?`2.5px solid ${R.gold}`:"2.5px solid transparent",background:"transparent",fontSize:12,fontWeight:section===id?600:400,color:section===id?R.text:R.muted,cursor:"pointer",fontFamily:"'Jost',sans-serif",display:"flex",alignItems:"center",gap:6}}>
      {label}{count>0&&<span style={{fontSize:10,fontWeight:700,background:section===id?R.accent:"#e5e7eb",color:section===id?"#fff":R.muted,borderRadius:99,padding:"1px 6px",minWidth:16,textAlign:"center"}}>{count}</span>}
    </button>
  );

  return (
    <div>
      {/* Section tabs */}
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",borderBottom:`1px solid ${R.border}`,marginBottom:16}}>
        <div style={{display:"flex"}}>
          {TAB_BTN("equipo","👥 Equipo",equipoCount)}
          {TAB_BTN("novios","💍 Novios",noviosCount)}
        </div>
        <button onClick={()=>setShowAdd(v=>!v)} style={{background:showAdd?R.accent:"#1a0812",color:"#fff",border:"none",borderRadius:8,padding:"5px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif",fontWeight:600,marginBottom:4}}>+ Tarea {section==="novios"?"para novios":"para equipo"}</button>
      </div>

      {/* Add task form (equipo or novios) */}
      {showAdd&&(
        <div style={{background:R.light,border:`1px solid ${R.border}`,borderRadius:12,padding:14,marginBottom:14}}>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:8}}>
            <select style={{...INP_SM,gridColumn:"span 2"}} value={addBodaId} onChange={e=>setAddBodaId(e.target.value)}>
              <option value="">💍 Selecciona boda *</option>
              {bodas.filter(b=>b.status==="Activa"||b.status==="En planificación").sort((a,b)=>(a.clienteName||"").localeCompare(b.clienteName||"","es")).map(b=><option key={b.id} value={b.id}>{b.clienteName}</option>)}
            </select>
            <input style={{...INP_SM,gridColumn:"span 2"}} value={addName} onChange={e=>setAddName(e.target.value)} placeholder="Descripción de la tarea *" />
            <input type="date" style={INP_SM} value={addDate} onChange={e=>setAddDate(e.target.value)} />
            {section==="equipo"&&(
              <select style={INP_SM} value={addAssignee} onChange={e=>setAddAssignee(e.target.value)}>
                <option value="">👤 Asignar a...</option>
                {(users||[]).filter(u=>u.name).map(u=><option key={u.id||u.name} value={u.name}>{u.name}</option>)}
              </select>
            )}
          </div>
          <div style={{display:"flex",gap:8}}>
            <button onClick={section==="novios"?addNoviosTask:addEquipoTask} disabled={saving||!addBodaId||!addName.trim()} style={{background:R.accent,color:"#fff",border:"none",borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",opacity:(saving||!addBodaId||!addName.trim())?.5:1,fontFamily:"'Jost',sans-serif"}}>{saving?"...":"Agregar"}</button>
            <button onClick={()=>setShowAdd(false)} style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:8,padding:"6px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Cancelar</button>
          </div>
        </div>
      )}

      {/* Filters */}
      <div style={{display:"flex",flexWrap:"wrap",gap:8,marginBottom:8}}>
        <select value={filterStatus} onChange={e=>setFilterStatus(e.target.value)} style={{...INP_SM,width:"auto"}}>
          <option value="active">Activas</option>
          <option value="overdue">⚠️ Atrasadas</option>
          <option value="all">Todas</option>
          <option value="done">Terminadas</option>
        </select>
        {section==="equipo"&&<select value={filterPerson} onChange={e=>setFilterPerson(e.target.value)} style={{...INP_SM,flex:1,minWidth:130}}>
          <option value="">👤 Todas las personas</option>
          {persons.map(p=><option key={p} value={p}>{p}</option>)}
        </select>}
        <select value={filterBoda} onChange={e=>setFilterBoda(e.target.value)} style={{...INP_SM,flex:1,minWidth:150}}>
          <option value="">💍 Todas las bodas</option>
          {bodas.filter(b=>b.tasks?.some(t=>section==="novios"?isNovios(t):!isNovios(t))).sort((a,b)=>(a.clienteName||"").localeCompare(b.clienteName||"","es")).map(b=><option key={b.id} value={b.id}>{b.clienteName}</option>)}
        </select>
      </div>
      <div style={{display:"flex",gap:8,marginBottom:14}}>
        <input value={filterQ} onChange={e=>setFilterQ(e.target.value)} placeholder="🔍 Buscar tarea, proveedor, novios..." style={{...INP_SM,flex:1}} />
        {filterQ&&<button onClick={()=>setFilterQ("")} style={{...INP_SM,cursor:"pointer",padding:"4px 10px"}}>✕</button>}
      </div>

      {/* Summary chips */}
      <div style={{display:"flex",gap:10,marginBottom:16,flexWrap:"wrap"}}>
        <span style={{fontSize:11,fontWeight:600,padding:"3px 10px",borderRadius:99,background:"#fef2f2",color:"#dc2626"}}>{late} atrasadas</span>
        <span style={{fontSize:11,fontWeight:600,padding:"3px 10px",borderRadius:99,background:"#fffbeb",color:"#b45309"}}>{todayN} hoy</span>
        <span style={{fontSize:11,fontWeight:600,padding:"3px 10px",borderRadius:99,background:R.light,color:R.accent}}>{filtered.length} total</span>
      </div>

      {filtered.length===0&&<p style={{fontSize:12,color:R.muted,fontStyle:"italic",padding:"16px 0"}}>Sin tareas {section==="novios"?"para novios":"del equipo"}.</p>}
      {filtered.map(t=>{
        const c=cat(t);
        const eKey=t.bodaId+":"+t.id;
        const isEditing=editingKey===eKey;
        const rowBg={late:"#fff5f5",today:"#fffbeb",up:R.white}[c];
        const rowBd={late:"#fca5a5",today:"#fcd34d",up:R.border}[c];
        const targetBoda=bodas.find(b=>b.id===t.bodaId);
        return (
          <div key={t.id+t.bodaId}
            style={{background:isEditing?R.light:rowBg,border:`1px solid ${isEditing?R.accent:rowBd}`,borderRadius:12,padding:"10px 14px",marginBottom:6,fontFamily:"'Jost',sans-serif"}}>
            {isEditing ? (
              <div>
                <input style={{...INP_SM,width:"100%",marginBottom:6,boxSizing:"border-box"}} value={editForm.taskName} onChange={e=>setEditForm(p=>({...p,taskName:e.target.value}))} placeholder="Descripción *" />
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:6,marginBottom:6}}>
                  <select style={INP_SM} value={editForm.assignedTo} onChange={e=>setEditForm(p=>({...p,assignedTo:e.target.value}))}>
                    <option value="">— responsable —</option>
                    {(users||[]).filter(u=>u.name).map(u=><option key={u.id||u.name} value={u.name}>{u.name}</option>)}
                  </select>
                  <input type="date" style={INP_SM} value={editForm.dueDate} onChange={e=>setEditForm(p=>({...p,dueDate:e.target.value}))} />
                  <select style={INP_SM} value={editForm.status} onChange={e=>setEditForm(p=>({...p,status:e.target.value}))}>{ESTADOS_TASK.map(s=><option key={s}>{s}</option>)}</select>
                  <input style={INP_SM} value={editForm.notes} onChange={e=>setEditForm(p=>({...p,notes:e.target.value}))} placeholder="Notas (opcional)" />
                </div>
                <div style={{display:"flex",gap:6}}>
                  <button onClick={()=>saveEdit(t)} style={{background:R.accent,color:"#fff",border:"none",borderRadius:8,padding:"5px 14px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Guardar</button>
                  <button onClick={()=>setEditingKey(null)} style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:8,padding:"5px 12px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>Cancelar</button>
                </div>
              </div>
            ) : (
              <div style={{display:"flex",alignItems:"flex-start",gap:10,width:"100%"}}>
                {onPatchTask&&<TaskToggleBtn isDone={["Terminado","Cancelado"].includes(t.status)} accent={R.accent} onToggle={()=>onPatchTask(t.bodaId,t.id,{status:["Terminado","Cancelado"].includes(t.status)?"Pendiente":"Terminado"})} />}
                <div style={{flex:1,minWidth:0}}>
                  <p style={{fontSize:13,fontWeight:500,color:R.text,margin:0,textDecoration:["Terminado","Cancelado"].includes(t.status)?"line-through":"none",opacity:["Terminado","Cancelado"].includes(t.status)?0.5:1}}>{t.taskName}</p>
                  <div style={{display:"flex",flexWrap:"wrap",gap:"3px 10px",marginTop:3,fontSize:11,color:R.muted}}>
                    <button onClick={()=>onSelectBoda(targetBoda)} style={{background:"none",border:"none",padding:0,cursor:targetBoda?"pointer":"default",fontFamily:"'Jost',sans-serif",display:"flex",alignItems:"center",gap:4}}>
                      <span style={{color:R.accent,fontWeight:600}}>💍 {t.bodaName}</span>
                      {targetBoda&&<span style={{fontSize:10,color:R.accent,background:"rgba(201,169,110,.12)",padding:"1px 6px",borderRadius:99}}>→ Ver</span>}
                    </button>
                    {t.assignedTo&&section==="equipo"&&<span>👤 {t.assignedTo}</span>}
                    {t.dueDate&&<span>📅 {t.dueDate}</span>}
                    {t.phase&&t.phase!=="General"&&<span>{t.phase}</span>}
                    {c==="late"&&<span style={{fontWeight:700,color:"#fff",background:"#dc2626",borderRadius:10,padding:"1px 7px"}}>⚠ {Math.ceil((new Date()-new Date(t.dueDate+"T12:00:00"))/(86400000))}d atraso</span>}
                    {c==="today"&&<span style={{fontWeight:700,color:"#d97706"}}>🔥 Hoy</span>}
                  </div>
                </div>
                {onPatchTask&&<button onClick={()=>startEdit(t)} style={{background:"transparent",border:`1px solid ${R.border}`,borderRadius:6,cursor:"pointer",fontSize:11,color:R.muted,padding:"3px 9px",flexShrink:0,fontFamily:"'Jost',sans-serif",whiteSpace:"nowrap"}} title="Editar tarea">✏️ Editar</button>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ─── GLOBAL DASHBOARD ────────────────────────────────────────────────────────
function GlobalDashboard({ bodas, onSelectBoda }) {
  const today = new Date(); today.setHours(0,0,0,0);
  const in30  = new Date(today.getTime() + 30*86400000);

  // KPIs
  const activas   = bodas.filter(b=>b.status==="Activa");
  const proximas  = activas.filter(b=>{ const d=parseDate(b.weddingDate); return d&&d>=today&&d<=in30; });
  const allTasks  = bodas.flatMap(b=>(b.tasks||[]).map(t=>({...t,bodaName:b.clienteName,bodaId:b.id})));
  const overdue   = allTasks.filter(t=>{ if(["Terminado","Cancelado"].includes(t.status)||!t.dueDate) return false; const d=new Date(t.dueDate+"T12:00:00"); d.setHours(0,0,0,0); return d<today; });
  const allPays   = bodas.flatMap(b=>(b.payments||[]).map(p=>({...p,bodaName:b.clienteName,bodaId:b.id})));
  const pendingPays = allPays.filter(p=>!p.received);
  const num = s=>parseFloat(String(s||"").replace(/,/g,"."))||0;
  const pendingAmt = pendingPays.reduce((s,p)=>s+num(p.amount),0);

  // Pipeline
  const pipeline = FASES.map(f=>({ fase:f, bodas:activas.filter(b=>b.phase===f), ...FASE_COLORS[f] }));

  // Upcoming (next 6, future only)
  const upcoming = [...activas]
    .filter(b=>{ const d=parseDate(b.weddingDate); return d&&d>=today; })
    .sort((a,b)=>parseDate(a.weddingDate)-parseDate(b.weddingDate))
    .slice(0,6);

  const kpis = [
    { label:"Bodas activas",    n:activas.length,        color:R.accent,   icon:"💍" },
    { label:"Próximas 30 días", n:proximas.length,       color:"#7c3aed",  icon:"📅" },
    { label:"Tareas vencidas",  n:overdue.length,        color:overdue.length>0?"#dc2626":"#16a34a", icon:"⚠️" },
    { label:"Pago pendiente",   n:`$${fmt$(pendingAmt)}`,color:pendingAmt>0?"#92400e":"#16a34a",     icon:"💰" },
  ];

  return (
    <div>
      {/* KPIs */}
      <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:12,marginBottom:28}}>
        {kpis.map(k=>(
          <div key={k.label} style={{background:R.white,border:`1px solid ${R.border}`,borderRadius:14,padding:"16px 14px",textAlign:"center"}}>
            <p style={{fontSize:22,margin:"0 0 4px"}}>{k.icon}</p>
            <p style={{fontSize:22,fontWeight:700,color:k.color,margin:0,fontVariantNumeric:"tabular-nums"}}>{k.n}</p>
            <p style={{fontSize:10,color:R.muted,margin:"4px 0 0",letterSpacing:".04em"}}>{k.label}</p>
          </div>
        ))}
      </div>

      {/* Tareas vencidas */}
      {overdue.length>0&&(
        <div style={{...CARD,marginBottom:20,borderLeft:`3px solid #dc2626`}}>
          <div style={{padding:"12px 18px",borderBottom:`1px solid ${R.border}`,display:"flex",alignItems:"center",gap:8}}>
            <span style={{background:"#dc2626",color:"#fff",borderRadius:99,padding:"2px 10px",fontSize:11,fontWeight:700,letterSpacing:".04em"}}>⚠️ {overdue.length} vencidas</span>
            <p style={{fontSize:12,fontWeight:600,color:R.muted,margin:0,textTransform:"uppercase",letterSpacing:".07em"}}>Tareas con retraso</p>
          </div>
          <div style={{padding:"8px 18px 12px",maxHeight:200,overflowY:"auto",display:"flex",flexDirection:"column"}}>
            {overdue.slice(0,8).map(t=>{
              const d=new Date(t.dueDate+"T12:00:00"); d.setHours(0,0,0,0);
              const late=Math.ceil((today-d)/86400000);
              return (
                <button key={t.id} onClick={()=>onSelectBoda(bodas.find(b=>b.id===t.bodaId))} style={{display:"flex",alignItems:"center",gap:8,width:"100%",background:"none",border:"none",borderBottom:`1px solid ${R.light}`,padding:"7px 0",cursor:"pointer",textAlign:"left",fontFamily:"'Jost',sans-serif"}}>
                  <span style={{fontSize:10,fontWeight:700,padding:"2px 6px",borderRadius:99,background:"#fee2e2",color:"#dc2626",flexShrink:0}}>{late}d</span>
                  <div style={{flex:1,minWidth:0}}>
                    <p style={{fontSize:12,fontWeight:500,color:R.text,margin:0,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{t.taskName}</p>
                    <p style={{fontSize:10,color:R.muted,margin:"1px 0 0"}}>{t.bodaName}{t.assignedTo?` · ${t.assignedTo}`:""}</p>
                  </div>
                </button>
              );
            })}
            {overdue.length>8&&<p style={{fontSize:11,color:R.muted,padding:"6px 0 0"}}>+{overdue.length-8} más vencidas</p>}
          </div>
        </div>
      )}

      {/* ── Proyectos grid (Aisle Planner style) ── */}
      {activas.length>0&&(
        <div style={{marginBottom:32}}>
          <div style={{display:"flex",alignItems:"baseline",gap:10,marginBottom:18}}>
            <p style={{fontFamily:"'Cormorant Garamond',serif",fontSize:22,fontWeight:400,fontStyle:"italic",color:R.text,margin:0}}>Proyectos activos</p>
            <span style={{fontSize:11,color:R.muted,letterSpacing:".04em"}}>{activas.length} bodas</span>
          </div>
          <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(145px,1fr))",gap:"24px 20px"}}>
            {[...activas]
              .sort((a,b)=>{
                const hasOverdueA=overdue.some(t=>t.bodaId===a.id)?1:0;
                const hasOverdueB=overdue.some(t=>t.bodaId===b.id)?1:0;
                if(hasOverdueB!==hasOverdueA) return hasOverdueB-hasOverdueA;
                const da=parseDate(a.weddingDate),db=parseDate(b.weddingDate);
                if(!da&&!db) return 0; if(!da) return 1; if(!db) return -1; return da-db;
              })
              .map(boda=>{
                const days=daysUntil(boda.weddingDate);
                const initials=boda.clienteName.split(/[&,\/\s]+/).filter(Boolean).map(w=>w[0]?.toUpperCase()||"").slice(0,2).join("");
                const urgent=days!==null&&days>=0&&days<=7;
                const hasDelay=overdue.some(t=>t.bodaId===boda.id);
                const nDelay=overdue.filter(t=>t.bodaId===boda.id).length;
                return (
                  <button key={boda.id} onClick={()=>onSelectBoda(boda)}
                    style={{background:"none",border:"none",cursor:"pointer",padding:0,fontFamily:"'Jost',sans-serif",display:"flex",flexDirection:"column",alignItems:"center",gap:10,transition:"opacity .15s"}}
                    onMouseEnter={e=>e.currentTarget.style.opacity=".78"}
                    onMouseLeave={e=>e.currentTarget.style.opacity="1"}>
                    <div style={{position:"relative",flexShrink:0}}>
                    {hasDelay&&<span style={{position:"absolute",top:4,right:4,zIndex:2,background:"#dc2626",color:"#fff",borderRadius:"50%",width:20,height:20,display:"flex",alignItems:"center",justifyContent:"center",fontSize:10,fontWeight:700,border:"2px solid #fff",boxShadow:"0 1px 4px rgba(0,0,0,.3)"}}>{nDelay>9?"9+":nDelay}</span>}
                    <div style={{width:120,height:120,borderRadius:"50%",overflow:"hidden",background:`linear-gradient(145deg,${R.dark} 0%,#252220 100%)`,border:`2.5px solid ${hasDelay?"#dc2626":urgent?"#f59e0b":"rgba(154,125,82,.22)"}`,boxShadow:hasDelay?"0 0 0 3px rgba(220,38,38,.18)":urgent?"0 0 0 3px rgba(245,158,11,.18)":"none"}}>
                      {boda.coverPhoto?(
                        <img src={boda.coverPhoto} alt={boda.clienteName} style={{width:"100%",height:"100%",objectFit:"cover",display:"block"}} onError={e=>{e.target.style.display="none";}} />
                      ):(
                        <div style={{width:"100%",height:"100%",display:"flex",alignItems:"center",justifyContent:"center"}}>
                          <span style={{fontFamily:"'Cormorant Garamond',serif",fontSize:36,fontWeight:400,color:R.gold,fontStyle:"italic"}}>{initials||"💍"}</span>
                        </div>
                      )}
                    </div>
                    </div>{/* end position:relative wrapper */}
                    <div style={{textAlign:"center",width:"100%",padding:"0 4px"}}>
                      <p style={{fontFamily:"'Cormorant Garamond',serif",fontSize:15,fontWeight:400,fontStyle:"italic",color:R.text,margin:0,lineHeight:1.3}}>{boda.clienteName}</p>
                      {boda.weddingDate&&<p style={{fontSize:10,color:R.muted,margin:"3px 0 0",letterSpacing:".03em"}}>{fmtDate(boda.weddingDate)}</p>}
                      {days!==null&&<p style={{fontSize:10,fontWeight:600,margin:"2px 0 0",color:days<0?R.muted:days===0?"#dc2626":days<=7?"#d97706":R.accent}}>{days<0?"Celebrada":days===0?"¡Hoy!":days===1?"Mañana":`${days} días`}</p>}
                    </div>
                  </button>
                );
              })
            }
          </div>
          <div style={{height:1,background:R.border,margin:"28px 0 0"}} />
        </div>
      )}

      {/* Pipeline */}
      <div style={{...CARD,marginBottom:20,overflow:"visible"}}>
        <div style={{padding:"14px 18px 12px",borderBottom:`1px solid ${R.border}`}}>
          <p style={{fontSize:12,fontWeight:600,color:R.muted,margin:0,textTransform:"uppercase",letterSpacing:".07em"}}>Pipeline por fase</p>
        </div>
        <div style={{padding:"14px 18px",display:"flex",gap:8,overflowX:"auto"}}>
          {pipeline.map(p=>(
            <div key={p.fase} style={{flex:"1 0 120px",background:p.bg||R.light,borderRadius:10,padding:"10px 12px",border:`1px solid ${R.border}`,minWidth:0}}>
              <p style={{fontSize:10,fontWeight:700,color:p.color||R.muted,margin:"0 0 6px",textTransform:"uppercase",letterSpacing:".05em"}}>{p.fase}</p>
              <p style={{fontSize:24,fontWeight:700,color:p.color||R.text,margin:"0 0 6px"}}>{p.bodas.length}</p>
              <div style={{display:"flex",flexDirection:"column",gap:3}}>
                {p.bodas.slice(0,3).map(b=>(
                  <button key={b.id} onClick={()=>onSelectBoda(b)} style={{background:"rgba(255,255,255,.7)",border:`1px solid ${R.border}`,borderRadius:6,padding:"3px 7px",fontSize:10,color:R.text,cursor:"pointer",textAlign:"left",fontFamily:"'Jost',sans-serif",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
                    {b.clienteName}
                  </button>
                ))}
                {p.bodas.length>3&&<span style={{fontSize:10,color:R.muted}}>+{p.bodas.length-3} más</span>}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Próximas bodas */}
      <div style={{...CARD,marginBottom:16}}>
        <div style={{padding:"12px 16px",borderBottom:`1px solid ${R.border}`}}>
          <p style={{fontSize:12,fontWeight:600,color:R.muted,margin:0,textTransform:"uppercase",letterSpacing:".07em"}}>📅 Próximas bodas</p>
        </div>
        <div style={{padding:"8px 16px 12px"}}>
          {upcoming.length===0&&<p style={{fontSize:12,color:R.muted,fontStyle:"italic",padding:"8px 0"}}>Sin bodas próximas.</p>}
          {upcoming.map(b=>{
            const days=daysUntil(b.weddingDate);
            return (
              <button key={b.id} onClick={()=>onSelectBoda(b)} style={{display:"flex",alignItems:"center",gap:10,width:"100%",background:"none",border:"none",borderBottom:`1px solid ${R.light}`,padding:"8px 0",cursor:"pointer",textAlign:"left",fontFamily:"'Jost',sans-serif"}}>
                <div style={{background:R.light,borderRadius:8,padding:"4px 8px",textAlign:"center",flexShrink:0,minWidth:40}}>
                  <p style={{fontSize:13,fontWeight:700,color:R.accent,margin:0,fontFamily:"'Cormorant Garamond',serif"}}>{fmtDate(b.weddingDate).split(" ")[0]}</p>
                  <p style={{fontSize:9,color:R.muted,margin:0}}>{fmtDate(b.weddingDate).split(" ")[1]?.toUpperCase()}</p>
                </div>
                <div style={{flex:1,minWidth:0}}>
                  <p style={{fontSize:13,fontWeight:600,color:R.text,margin:0,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{b.clienteName}</p>
                  <p style={{fontSize:11,color:days<=7?"#dc2626":days<=30?"#d97706":R.muted,margin:"1px 0 0"}}>{days===0?"¡Hoy!":days===1?"Mañana":`en ${days} días`}</p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

    </div>
  );
}

// ─── TASK TEMPLATES ───────────────────────────────────────────────────────────
const TMPL=[
  {phase:"Onboarding",  taskName:"Crear chat con cliente y equipo", mode:"kickoff",       offset:0},
  {phase:"Onboarding",  taskName:"Enviar mensaje de bienvenida",    mode:"kickoff",       offset:0},
  {phase:"Onboarding",  taskName:"Recopilar documentos",            mode:"kickoff",       offset:1},
  {phase:"Onboarding",  taskName:"Solicitar venues",                mode:"kickoff",       offset:1},
  {phase:"Onboarding",  taskName:"Enviar budget sheets",            mode:"kickoff",       offset:2},
  {phase:"Onboarding",  taskName:"Schedule concierge call",         mode:"kickoff",       offset:7},
  {phase:"Planning",    taskName:"Seleccionar proveedores",         mode:"wedding_minus", offset:90},
  {phase:"Planning",    taskName:"Programar degustaciones",         mode:"wedding_minus", offset:60},
  {phase:"Pre-Wedding", taskName:"Minuto a minuto listo",           mode:"wedding_minus", offset:30},
  {phase:"Wedding Day", taskName:"Coordinación general",            mode:"wedding",       offset:0},
  {phase:"Post-Wedding",taskName:"Factura final",                   mode:"wedding_plus",  offset:2},
];
function calcDate(mode,offset,wd) {
  const now=new Date(); now.setHours(9,0,0,0); const w=wd?new Date(wd+"T12:00:00"):null; const D=86400000;
  if(mode==="kickoff")       return new Date(now.getTime()+offset*D).toISOString().slice(0,10);
  if(mode==="wedding_minus") return (w?new Date(w.getTime()-offset*D):new Date(now.getTime()+offset*D)).toISOString().slice(0,10);
  if(mode==="wedding")       return (w||new Date(now.getTime()+120*D)).toISOString().slice(0,10);
  if(mode==="wedding_plus")  return (w?new Date(w.getTime()+offset*D):new Date(now.getTime()+(120+offset)*D)).toISOString().slice(0,10);
  return "";
}

// ─── MAIN PANEL ───────────────────────────────────────────────────────────────
export default function BodaPanel({ currentUser, onLogout, initialBodaId="", initialTab="" }) {
  const [bodas,        setBodas]        = useState([]);
  const [users,        setUsers]        = useState([]);
  const [loading,      setLoading]      = useState(true);
  const [refreshing,   setRefreshing]   = useState(false);
  const [err,          setErr]          = useState("");
  const [selected,     setSelected]     = useState(null);
  const [_initialJumped, setInitialJumped] = useState(false);
  const [showNew,      setShowNew]      = useState(false);
  const [saving,       setSaving]       = useState(false);
  const [search,       setSearch]       = useState("");
  const [filterStatus, setFilterStatus] = useState("all");
  const [mainView,     setMainView]     = useState("dashboard");
  const [showTemplate, setShowTemplate] = useState(false);
  const [templateTasks, setTemplateTasks] = useState(
    TMPL.map(t=>({taskName:t.taskName,fase:t.phase||t.fase||"Onboarding",assignedTo:t.assignedTo||"",mode:t.mode||"kickoff",offsetDays:t.offset??t.offsetDays??0,priority:t.priority||"media",notes:t.notes||""}))
  );
  const [templateSaving, setTemplateSaving] = useState(false);
  const [showPast,      setShowPast]       = useState(false);
  const [detailTab,     setDetailTab]      = useState(initialTab||"resumen");

  // Load users from GAS in background — never blocks bodas from showing.
  const loadUsers = useCallback(() => {
    fetch(GAS_URL, { method:"POST", headers:{"Content-Type":"text/plain;charset=utf-8"}, body:JSON.stringify({action:"listUsers"}) })
      .then(r => r.json())
      .then(uRes => {
        const gasUsers = Array.isArray(uRes?.data) ? uRes.data.filter(u => u.active !== "false") : [];
        const always = [{ name:"Oskalia", email:"oskalia@two.travel" }];
        const merged = [...gasUsers];
        always.forEach(a => { if (!merged.some(u => u.email===a.email || u.name===a.name)) merged.push(a); });
        setUsers(merged);
      })
      .catch(() => {});
  }, []);

  const load=useCallback(async(force=false)=>{
    // Show cached bodas immediately — no loading spinner if we have data
    if (!force) {
      const cached = getBodasCache();
      if (cached) {
        setBodas(cached.data);
        setLoading(false);
        loadUsers();
        if (cached.stale) fetchFreshBodas().then(fresh => setBodas(fresh)).catch(()=>{});
        return;
      }
    }
    setLoading(true); setErr("");
    // Load bodas from Supabase (fast); users from GAS in background (slow — don't await).
    loadUsers();
    try{
      const list = await apiBodas(force);
      setBodas(list);
    }catch(e){
      const m=e.message||"";
      setErr("Error cargando datos: "+m);
    }
    setLoading(false);
  },[loadUsers]);
  useEffect(()=>{load();},[load]);

  useEffect(()=>{
    if(!initialBodaId||_initialJumped||loading||bodas.length===0) return;
    const found=bodas.find(b=>b.id===initialBodaId);
    if(found){ setSelected(found); setInitialJumped(true); }
  },[initialBodaId,_initialJumped,loading,bodas]);

  const forceRefresh=useCallback(async()=>{
    setRefreshing(true);
    try{ const list=await apiBodas(true); setBodas(list); if(selected)setSelected(list.find(b=>b.id===selected.id)||null); }catch{}
    setRefreshing(false);
  },[selected]);

  const handleRefresh=useCallback(async()=>{
    try{ const list=await apiBodas(); setBodas(list); if(selected)setSelected(list.find(b=>b.id===selected.id)||null); }catch{}
  },[selected]);

  const loadTemplate = async () => {
    try {
      const { data } = await supabase.from("tasks").select("data").eq("id","__boda_template__").single();
      if (data?.data?.templateTasks?.length) setTemplateTasks(data.data.templateTasks);
    } catch {}
  };

  const saveTemplate = async () => {
    setTemplateSaving(true);
    try {
      await supabase.from("tasks").upsert({ id:"__boda_template__", data:{ isTemplate:true, templateTasks } });
      setShowTemplate(false);
    } catch(e) { alert("Error guardando plantilla: "+e.message); }
    setTemplateSaving(false);
  };

  const handleCreate=async(form)=>{
    setSaving(true);
    try{
      // Load latest template from Supabase (fall back to local state)
      let tmpl = templateTasks;
      try {
        const { data:tr } = await supabase.from("tasks").select("data").eq("id","__boda_template__").single();
        if (tr?.data?.templateTasks?.length) tmpl = tr.data.templateTasks;
      } catch {}

      const id=await apiSaveBoda(form);

      // Insert template tasks into Supabase tasks table
      if (tmpl.length > 0) {
        const rows = tmpl.map(t=>({
          id: "boda_"+Date.now()+"_"+Math.random().toString(36).slice(2,6),
          data: {
            taskName: t.taskName,
            fase: t.fase||"Onboarding",
            assignedTo: t.assignedTo||form.responsable||"Alexandra",
            dueDate: calcDate(t.mode, t.offsetDays??t.offset??0, form.weddingDate),
            status: "pendiente",
            priority: t.priority||"media",
            notes: t.notes||"",
            kickoffId: id,
            kickoffName: form.clienteName,
            source: "bodas",
            createdAt: new Date().toISOString(),
          }
        }));
        await supabase.from("tasks").insert(rows);
      }

      // Old format for BodaDetail internal task list
      const oldTasks=tmpl.map(t=>({id:uid(),taskName:t.taskName,phase:t.fase||t.phase||"Onboarding",assignedTo:t.assignedTo||form.responsable||"",dueDate:calcDate(t.mode,t.offsetDays??t.offset??0,form.weddingDate),status:"Pendiente",notes:t.notes||""}));
      await apiSaveNotes(id,{tasks:oldTasks,suppliers:[],songs:[],photos:[],calls:[]});
      setShowNew(false); await load();
    }catch(e){alert("Error al crear: "+e.message);}
    setSaving(false);
  };

  const handleDelete=async(e,boda)=>{
    e.stopPropagation();
    if(!window.confirm(`¿Eliminar "${boda.clienteName}"?`)) return;
    try{await apiDeleteBoda(boda.id); setBodas(p=>p.filter(b=>b.id!==boda.id));}catch(e){alert("Error: "+e.message);}
  };

  const today=new Date(); today.setHours(0,0,0,0);
  const allFiltered=bodas.filter(b=>{
    const q=search.toLowerCase();
    return (!search||b.clienteName?.toLowerCase().includes(q)||b.venue?.toLowerCase().includes(q)||b.responsable?.toLowerCase().includes(q))
        &&(filterStatus==="all"||b.status===filterStatus);
  });
  const isPast=b=>b.weddingDate&&new Date(b.weddingDate+"T12:00:00")<today;
  const upcoming=allFiltered.filter(b=>!isPast(b)).sort((a,b)=>{ if(a.weddingDate&&b.weddingDate) return new Date(a.weddingDate)-new Date(b.weddingDate); return a.weddingDate?-1:1; });
  const past=allFiltered.filter(isPast).sort((a,b)=>new Date(b.weddingDate)-new Date(a.weddingDate));
  const filtered=[...upcoming,...(showPast?past:[])];

  if(selected){
    const isMesas=detailTab==="mesas";
    return (
      <div style={{minHeight:"100vh",background:R.cream,fontFamily:"'Jost',sans-serif",zoom:1.1}}>
        <div style={{padding:isMesas?"16px 0 0":"24px 32px 60px"}}>
          <BodaDetail boda={selected} users={users} onBack={()=>setSelected(null)} onRefresh={handleRefresh} initialTab={initialTab} onTabChange={t=>{setDetailTab(t);}} />
        </div>
      </div>
    );
  }

  return (
    <div style={{minHeight:"100vh",background:R.cream,fontFamily:"'Jost',sans-serif",zoom:1.1}}>
      <div style={{background:R.dark,padding:"0 24px",borderBottom:"1px solid rgba(255,255,255,0.07)",position:"sticky",top:0,zIndex:200}}>
        <div style={GOLD_BAR} />
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"16px 0"}}>
          <div style={{display:"flex",alignItems:"center",gap:16}}>
            <div style={{display:"flex",flexDirection:"column",gap:2}}>
              <img src={logoImg} alt="Two Lovers" style={{height:90,objectFit:"contain",objectPosition:"left center",maxWidth:380,mixBlendMode:"screen"}}/>
              <p style={{fontSize:9,color:R.gold,margin:0,letterSpacing:".14em",textTransform:"uppercase",fontFamily:"'Jost',sans-serif",fontWeight:500}}>{bodas.filter(b=>b.status==="Activa").length} bodas activas</p>
            </div>
          </div>
          <div style={{display:"flex",alignItems:"center",gap:10}}>
            <span style={{fontSize:11,color:"rgba(255,255,255,.4)",letterSpacing:".03em"}}>{currentUser?.name||currentUser?.email}</span>
            <button onClick={forceRefresh} disabled={refreshing} title="Recargar desde Supabase"
              style={{background:"rgba(255,255,255,.07)",color:refreshing?"rgba(255,255,255,.25)":"rgba(255,255,255,.55)",border:"1px solid rgba(255,255,255,.12)",borderRadius:8,padding:"5px 10px",fontSize:14,cursor:"pointer",transition:"opacity .15s",lineHeight:1}}>
              {refreshing?"⏳":"🔄"}
            </button>
            <a href="/menu.html" style={{background:"rgba(255,255,255,.07)",color:"rgba(255,255,255,.55)",border:"1px solid rgba(255,255,255,.12)",borderRadius:8,padding:"5px 14px",fontSize:11,cursor:"pointer",fontFamily:"'Jost',sans-serif",letterSpacing:".04em",textDecoration:"none"}}>← Menú</a>
            <button onClick={onLogout} style={{background:"rgba(255,255,255,.07)",color:"rgba(255,255,255,.55)",border:"1px solid rgba(255,255,255,.12)",borderRadius:8,padding:"5px 14px",fontSize:11,cursor:"pointer",fontFamily:"'Jost',sans-serif",letterSpacing:".04em"}}>Salir</button>
          </div>
        </div>
      </div>

      <div style={{padding:"24px 32px 60px"}}>
        {/* Main nav tabs */}
        <div style={{display:"flex",alignItems:"center",gap:0,marginBottom:20,borderBottom:`1px solid ${R.border}`}}>
          {[{id:"dashboard",label:"📊 Dashboard"},{id:"calendario",label:"📆 Calendario"},{id:"lista",label:"💍 Lista"},{id:"tareas",label:"📋 Tareas"},{id:"directorio",label:"📋 Directorio"}].map(v=>(
            <button key={v.id} onClick={()=>setMainView(v.id)}
              style={{padding:"12px 22px",border:"none",borderBottom:mainView===v.id?`2.5px solid ${R.gold}`:"2.5px solid transparent",background:"transparent",fontSize:13,fontWeight:mainView===v.id?600:400,color:mainView===v.id?R.text:R.muted,cursor:"pointer",fontFamily:"'Jost',sans-serif",transition:"color .15s",letterSpacing:mainView===v.id?".01em":"normal"}}>
              {v.label}
            </button>
          ))}
          <div style={{flex:1}} />
          <button onClick={()=>{loadTemplate();setShowTemplate(true);}}
            style={{background:"transparent",color:R.muted,border:`1px solid ${R.border}`,borderRadius:2,padding:"7px 14px",fontSize:11,fontWeight:500,cursor:"pointer",flexShrink:0,fontFamily:"'Jost',sans-serif",marginBottom:2,letterSpacing:".04em",marginRight:8}}>✏️ Tareas automáticas</button>
          <button onClick={()=>setShowNew(v=>!v)} style={{background:R.accent,color:"#fff",border:"none",borderRadius:2,padding:"8px 20px",fontSize:12,fontWeight:600,cursor:"pointer",flexShrink:0,fontFamily:"'Jost',sans-serif",marginBottom:2,letterSpacing:".06em",textTransform:"uppercase"}}>+ Nueva boda</button>
        </div>

        {/* Lista filters — only in lista view */}
        {mainView==="lista"&&bodas.length>0&&(
        <div style={{display:"flex",flexWrap:"wrap",gap:10,marginBottom:20}}>
          <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Buscar boda, venue, responsable..." style={{...INP,flex:1,minWidth:200}} />
          <select value={filterStatus} onChange={e=>setFilterStatus(e.target.value)} style={{...INP,width:"auto",flex:"0 0 auto"}}><option value="all">Todos los estados</option>{ESTADOS_BODA.map(s=><option key={s}>{s}</option>)}</select>
          {past.length>0&&<button onClick={()=>setShowPast(v=>!v)} style={{background:"transparent",border:`1px solid ${R.border}`,borderRadius:2,padding:"7px 14px",fontSize:11,color:showPast?R.accent:R.muted,cursor:"pointer",fontFamily:"'Jost',sans-serif",whiteSpace:"nowrap",flexShrink:0}}>{showPast?"Ocultar pasadas":` Ver pasadas (${past.length})`}</button>}
        </div>
        )}

        {showNew&&(
          <div style={{...CARD,marginBottom:16}}>
            <div style={HDR}><span style={{fontFamily:"'Cormorant Garamond',serif",fontSize:18,color:R.white,fontWeight:500}}>💍 Nueva boda</span></div>
            <div style={GOLD_BAR} />
            <div style={{padding:20}}><BodaForm onSave={handleCreate} onCancel={()=>setShowNew(false)} saving={saving} users={users} /></div>
          </div>
        )}

        {err&&<div style={{background:"#fef2f2",border:"1px solid #fca5a5",borderRadius:2,padding:"12px 16px",marginBottom:16,display:"flex",justifyContent:"space-between",alignItems:"center"}}><span style={{fontSize:13,color:"#b91c1c"}}>{err}</span><button onClick={load} style={{background:"none",border:"none",color:R.accent,cursor:"pointer",fontSize:13,textDecoration:"underline",fontFamily:"'Jost',sans-serif"}}>Reintentar</button></div>}

        {/* Dashboard view */}
        {mainView==="dashboard"&&!loading&&<GlobalDashboard bodas={bodas} onSelectBoda={b=>{setSelected(b);}} />}
        {mainView==="calendario"&&!loading&&<CalendarioView bodas={bodas} onSelectBoda={b=>{setSelected(b);}} />}
        {mainView==="tareas"&&!loading&&<GlobalTasksView bodas={bodas} users={users} onSelectBoda={b=>{setSelected(b);}} onAddTask={async(bodaId,task)=>{ const b=bodas.find(x=>x.id===bodaId); if(!b) return; const newTasks=[...(b.tasks||[]),task]; await apiSaveNotes(bodaId,{...b,tasks:newTasks}); setBodas(prev=>prev.map(x=>x.id===bodaId?{...x,tasks:newTasks}:x)); }} onPatchTask={async(bodaId,taskId,patch)=>{ const b=bodas.find(x=>x.id===bodaId); if(!b) return; const newTasks=(b.tasks||[]).map(t=>t.id===taskId?{...t,...patch}:t); await apiSaveNotes(bodaId,{...b,tasks:newTasks}); setBodas(prev=>prev.map(x=>x.id===bodaId?{...x,tasks:newTasks}:x)); }} />}
        {mainView==="directorio"&&(
          <Suspense fallback={<div style={{textAlign:"center",padding:"60px 0",color:R.muted,fontSize:13}}>Cargando directorio…</div>}>
            <DirectorioBodas currentUser={currentUser} embedded />
          </Suspense>
        )}

        {(mainView==="dashboard"||mainView==="calendario"||mainView==="tareas")&&loading&&(
          <div style={{textAlign:"center",padding:"60px 0"}}>
            <div style={{width:28,height:28,border:`2px solid ${R.border}`,borderTop:`2px solid ${R.accent}`,borderRadius:"50%",animation:"spin 1s linear infinite",margin:"0 auto 12px"}} />
            <p style={{fontSize:13,color:R.muted}}>Cargando dashboard...</p>
            <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
          </div>
        )}
        {mainView==="lista"&&(loading?(
          <div style={{textAlign:"center",padding:"60px 0"}}>
            <div style={{width:28,height:28,border:`2px solid ${R.border}`,borderTop:`2px solid ${R.accent}`,borderRadius:"50%",animation:"spin 1s linear infinite",margin:"0 auto 12px"}} />
            <p style={{fontSize:13,color:R.muted}}>Cargando bodas...</p>
            <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
          </div>
        ):filtered.length===0?(
          <div style={{textAlign:"center",padding:"60px 0"}}>
            <p style={{fontSize:40,margin:"0 0 12px"}}>💍</p>
            <p style={{fontSize:14,color:R.muted}}>{bodas.length===0?"Aún no hay bodas. Crea la primera arriba.":"Sin resultados para esa búsqueda."}</p>
          </div>
        ):(
          <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(280px,1fr))",gap:20}}>
            {filtered.map(boda=>{
              const days=daysUntil(boda.weddingDate);
              const ph=FASE_COLORS[boda.phase]||{bg:"#f5f5f4",color:"#57534e"};
              const active=(boda.tasks||[]).filter(t=>!["Terminado","Cancelado"].includes(t.status));
              const late=active.filter(t=>{ if(!t.dueDate) return false; const d=new Date(t.dueDate+"T12:00:00"); d.setHours(0,0,0,0); return d<today; });
              const confirmed=(boda.guests||[]).filter(g=>g.rsvp==="Confirmado").length;
              const initials=boda.clienteName.split(/[&,\/\s]+/).filter(Boolean).map(w=>w[0]?.toUpperCase()||"").slice(0,2).join("");
              return (
                <div key={boda.id} onClick={()=>setSelected(boda)}
                  style={{background:R.white,border:`1px solid ${R.border}`,borderRadius:0,overflow:"hidden",cursor:"pointer",transition:"transform .2s ease,box-shadow .2s,border-color .2s",display:"flex",flexDirection:"column"}}
                  onMouseEnter={e=>{e.currentTarget.style.transform="translateY(-3px)";e.currentTarget.style.boxShadow=`0 12px 40px rgba(26,24,20,.10),0 0 0 1px rgba(154,125,82,.30)`;e.currentTarget.style.borderColor="rgba(154,125,82,.35)";}}
                  onMouseLeave={e=>{e.currentTarget.style.transform="none";e.currentTarget.style.boxShadow="none";e.currentTarget.style.borderColor=R.border;}}>
                  {/* Photo / cover area */}
                  <div style={{position:"relative",height:175,background:`linear-gradient(145deg,${R.dark} 0%,#252220 100%)`,flexShrink:0}}>
                    {boda.coverPhoto?(
                      <img src={boda.coverPhoto} alt={boda.clienteName} style={{width:"100%",height:"100%",objectFit:"cover",display:"block"}} onError={e=>{e.target.style.display="none";}} />
                    ):(
                      <div style={{width:"100%",height:"100%",display:"flex",alignItems:"center",justifyContent:"center"}}>
                        <div style={{width:76,height:76,borderRadius:"50%",background:"rgba(255,255,255,.08)",border:"1.5px solid rgba(201,169,110,.55)",display:"flex",alignItems:"center",justifyContent:"center",boxShadow:"0 0 40px rgba(201,169,110,.15)"}}>
                          <span style={{fontFamily:"'Cormorant Garamond',serif",fontSize:30,fontWeight:400,color:R.gold,letterSpacing:".04em",fontStyle:"italic"}}>{initials||"💍"}</span>
                        </div>
                      </div>
                    )}
                    {/* Subtle bottom gradient overlay */}
                    <div style={{position:"absolute",bottom:0,left:0,right:0,height:50,background:"linear-gradient(transparent,rgba(26,24,20,.5))",pointerEvents:"none"}} />
                    {/* Days badge */}
                    {days!==null&&(
                      <div style={{position:"absolute",top:12,right:12,background:"rgba(26,24,20,.65)",backdropFilter:"blur(8px)",borderRadius:2,padding:"5px 11px",textAlign:"center",border:"1px solid rgba(255,255,255,.10)"}}>
                        <p style={{fontSize:9,color:"rgba(255,255,255,.55)",margin:0,textTransform:"uppercase",letterSpacing:".08em",lineHeight:1}}>{days<0?"celebrada":"faltan"}</p>
                        <p style={{fontSize:16,fontWeight:700,color:days<=30&&days>=0?"#E8C96A":R.gold,margin:"2px 0 0",fontVariantNumeric:"tabular-nums",lineHeight:1}}>{days<0?`${Math.abs(days)}d`:`${days}d`}</p>
                      </div>
                    )}
                    {/* Phase badge */}
                    <div style={{position:"absolute",top:12,left:12,background:"rgba(255,255,255,.90)",backdropFilter:"blur(4px)",borderRadius:2,padding:"3px 10px"}}>
                      <span style={{fontSize:9,fontWeight:700,color:ph.color,textTransform:"uppercase",letterSpacing:".08em"}}>{boda.phase}</span>
                    </div>
                    {/* Late tasks warning */}
                    {late.length>0&&(
                      <div style={{position:"absolute",bottom:10,left:12,background:"rgba(180,83,9,.88)",backdropFilter:"blur(4px)",borderRadius:2,padding:"3px 10px",border:"1px solid rgba(255,255,255,.12)"}}>
                        <span style={{fontSize:9,fontWeight:700,color:"#fff"}}>⚠️ {late.length} atrasada{late.length>1?"s":""}</span>
                      </div>
                    )}
                    {/* Delete btn */}
                    <button onClick={e=>handleDelete(e,boda)}
                      style={{position:"absolute",bottom:8,right:10,width:26,height:26,borderRadius:"50%",background:"rgba(0,0,0,.35)",border:"1px solid rgba(255,255,255,.12)",cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",fontSize:11,color:"rgba(255,255,255,.65)",transition:"all .15s"}}
                      onMouseEnter={e=>{e.currentTarget.style.background="rgba(220,38,38,.8)";e.currentTarget.style.color="#fff";}}
                      onMouseLeave={e=>{e.currentTarget.style.background="rgba(0,0,0,.35)";e.currentTarget.style.color="rgba(255,255,255,.65)";}}>🗑</button>
                  </div>
                  {/* Card body */}
                  <div style={{padding:"16px 18px",flex:1,display:"flex",flexDirection:"column",gap:7}}>
                    <p style={{fontFamily:"'Cormorant Garamond',serif",fontSize:21,fontWeight:400,fontStyle:"italic",color:R.text,margin:0,lineHeight:1.15,letterSpacing:".02em"}}>{boda.clienteName}</p>
                    {boda.weddingDate&&<p style={{fontSize:11,color:R.gold,margin:0,fontWeight:600,letterSpacing:".04em",textTransform:"uppercase"}}>💍 {fmtDate(boda.weddingDate)}</p>}
                    <div style={{display:"flex",flexWrap:"wrap",gap:"3px 10px",fontSize:11,color:R.text2,marginTop:1}}>
                      {boda.venue&&<span style={{display:"flex",alignItems:"center",gap:3}}>📍 {boda.venue}</span>}
                      {boda.responsable&&<span>👤 {boda.responsable}</span>}
                    </div>
                    <div style={{display:"flex",gap:5,flexWrap:"wrap",marginTop:"auto",paddingTop:10,borderTop:`1px solid ${R.border}`}}>
                      {active.length>0&&<span style={{fontSize:10,fontWeight:600,padding:"3px 9px",borderRadius:2,background:R.light,color:R.accent,letterSpacing:".04em"}}>{active.length} tarea{active.length>1?"s":""}</span>}
                      {confirmed>0&&<span style={{fontSize:10,fontWeight:600,padding:"3px 9px",borderRadius:2,background:"#f0fdf4",color:"#15803d"}}>✓ {confirmed}</span>}
                      {boda.guestCount&&!confirmed&&<span style={{fontSize:10,padding:"3px 9px",borderRadius:2,background:R.cream,color:R.muted}}>👥 {boda.guestCount}</span>}
                      <span style={{fontSize:10,fontWeight:600,padding:"3px 9px",borderRadius:2,marginLeft:"auto",background:boda.status==="Activa"?"#f0fdf4":boda.status==="En pausa"?"#fffbeb":"#f5f5f4",color:boda.status==="Activa"?"#15803d":boda.status==="En pausa"?"#b45309":"#57534e"}}>{boda.status}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      {/* ── Template modal ── */}
      {showTemplate&&(
        <div style={{position:"fixed",inset:0,background:"rgba(26,24,20,.65)",zIndex:9999,display:"flex",alignItems:"center",justifyContent:"center",padding:16}}
          onClick={()=>setShowTemplate(false)}>
          <div style={{background:"#fff",borderRadius:0,width:"100%",maxWidth:620,maxHeight:"85vh",display:"flex",flexDirection:"column",overflow:"hidden",boxShadow:"0 20px 60px rgba(0,0,0,.25)"}}
            onClick={e=>e.stopPropagation()}>
            <div style={{background:R.dark,padding:"16px 20px",display:"flex",alignItems:"center",justifyContent:"space-between"}}>
              <div>
                <p style={{fontFamily:"'Cormorant Garamond',serif",fontSize:18,color:"#fff",margin:0,fontStyle:"italic"}}>Tareas automáticas</p>
                <p style={{fontSize:10,color:R.gold,margin:"2px 0 0",letterSpacing:".08em",textTransform:"uppercase"}}>Se crean al crear una nueva boda</p>
              </div>
              <button onClick={()=>setShowTemplate(false)} style={{background:"none",border:"none",color:"rgba(255,255,255,.5)",fontSize:20,cursor:"pointer",lineHeight:1}}>✕</button>
            </div>
            <div style={{height:3,background:`linear-gradient(90deg,transparent,${R.gold},transparent)`}}/>
            <div style={{overflowY:"auto",flex:1,padding:"16px 20px",display:"flex",flexDirection:"column",gap:8}}>
              {templateTasks.map((t,i)=>(
                <div key={i} style={{background:R.cream,border:`1px solid ${R.border}`,borderRadius:0,padding:"10px 12px",display:"flex",flexDirection:"column",gap:6}}>
                  <div style={{display:"flex",gap:8,alignItems:"flex-start"}}>
                    <input value={t.taskName} onChange={e=>setTemplateTasks(p=>p.map((x,j)=>j===i?{...x,taskName:e.target.value}:x))}
                      placeholder="Nombre de la tarea" style={{flex:1,border:`1px solid ${R.border}`,borderRadius:2,padding:"6px 10px",fontSize:12.5,fontFamily:"'Jost',sans-serif",background:"#fff",outline:"none"}}/>
                    <button onClick={()=>setTemplateTasks(p=>p.filter((_,j)=>j!==i))}
                      style={{background:"none",border:"none",color:R.muted,cursor:"pointer",fontSize:16,flexShrink:0,lineHeight:1,padding:"4px"}}>✕</button>
                  </div>
                  <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
                    <select value={t.fase} onChange={e=>setTemplateTasks(p=>p.map((x,j)=>j===i?{...x,fase:e.target.value}:x))}
                      style={{fontSize:11,border:`1px solid ${R.border}`,borderRadius:2,padding:"4px 8px",fontFamily:"'Jost',sans-serif",background:"#fff",color:R.text2,outline:"none"}}>
                      {["Onboarding","Planning","Pre-Wedding","Wedding Day","Post-Wedding"].map(f=><option key={f}>{f}</option>)}
                    </select>
                    <select value={t.mode} onChange={e=>setTemplateTasks(p=>p.map((x,j)=>j===i?{...x,mode:e.target.value}:x))}
                      style={{fontSize:11,border:`1px solid ${R.border}`,borderRadius:2,padding:"4px 8px",fontFamily:"'Jost',sans-serif",background:"#fff",color:R.text2,outline:"none"}}>
                      <option value="kickoff">Días desde kickoff</option>
                      <option value="wedding_minus">Días antes de boda</option>
                      <option value="wedding">Día de la boda</option>
                      <option value="wedding_plus">Días después de boda</option>
                    </select>
                    {t.mode!=="wedding"&&(
                      <input type="number" min={0} value={t.offsetDays??0} onChange={e=>setTemplateTasks(p=>p.map((x,j)=>j===i?{...x,offsetDays:Number(e.target.value)}:x))}
                        style={{width:54,fontSize:11,border:`1px solid ${R.border}`,borderRadius:2,padding:"4px 8px",fontFamily:"'Jost',sans-serif",background:"#fff",textAlign:"center",outline:"none"}}/>
                    )}
                    <input value={t.assignedTo} onChange={e=>setTemplateTasks(p=>p.map((x,j)=>j===i?{...x,assignedTo:e.target.value}:x))}
                      placeholder="Asignada (vacío = responsable)" style={{flex:1,minWidth:120,fontSize:11,border:`1px solid ${R.border}`,borderRadius:2,padding:"4px 8px",fontFamily:"'Jost',sans-serif",background:"#fff",outline:"none"}}/>
                    <select value={t.priority||"media"} onChange={e=>setTemplateTasks(p=>p.map((x,j)=>j===i?{...x,priority:e.target.value}:x))}
                      style={{fontSize:11,border:`1px solid ${R.border}`,borderRadius:2,padding:"4px 8px",fontFamily:"'Jost',sans-serif",background:"#fff",color:R.text2,outline:"none"}}>
                      <option value="urgente">🔴 Urgente</option>
                      <option value="alta">🟠 Alta</option>
                      <option value="media">🟡 Media</option>
                      <option value="baja">⚪ Baja</option>
                    </select>
                  </div>
                </div>
              ))}
              <button onClick={()=>setTemplateTasks(p=>[...p,{taskName:"",fase:"Onboarding",assignedTo:"",mode:"kickoff",offsetDays:0,priority:"media",notes:""}])}
                style={{background:"transparent",border:`1px dashed ${R.border}`,borderRadius:2,padding:"10px",fontSize:12,color:R.muted,cursor:"pointer",fontFamily:"'Jost',sans-serif",textAlign:"center"}}>
                + Agregar tarea
              </button>
            </div>
            <div style={{borderTop:`1px solid ${R.border}`,padding:"12px 20px",display:"flex",gap:10,justifyContent:"flex-end",background:R.cream}}>
              <button onClick={()=>setShowTemplate(false)}
                style={{background:"transparent",border:`1px solid ${R.border}`,borderRadius:2,padding:"8px 20px",fontSize:12,cursor:"pointer",fontFamily:"'Jost',sans-serif",color:R.muted}}>Cancelar</button>
              <button onClick={saveTemplate} disabled={templateSaving}
                style={{background:R.accent,color:"#fff",border:"none",borderRadius:2,padding:"8px 24px",fontSize:12,fontWeight:600,cursor:"pointer",fontFamily:"'Jost',sans-serif",opacity:templateSaving?.6:1,letterSpacing:".04em"}}>
                {templateSaving?"Guardando...":"Guardar plantilla"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
