import { useState, useEffect, useCallback, useRef, useMemo, Fragment } from "react";
import { fetchKickoffsFromSheet, saveKickoffToSheet, updateKickoffInSheet } from "./sheetServices";
import { supabase } from "./supabaseClient";

// ─── BRAND ───────────────────────────────────────────────────────────────────
const BG   = "#f7f4ef";
const DARK = "#1a1814";
const GOLD = "#9a7d52";
const GOLD2= "#c9a96e";
const MUT  = "#7a7570";
const BRD  = "rgba(26,24,20,.09)";
const WHT  = "#ffffff";

// ─── DATA LAYER (kickoff-as-storage) ─────────────────────────────────────────
let _financeCache = null;
let _financeCacheId = null;

async function getFinanceKickoff(forceRefresh = false) {
  const all = await fetchKickoffsFromSheet({ forceRefresh });
  return all.find(k => { try { return JSON.parse(k.conciergeSummary || "{}").type === "financeData"; } catch { return false; } }) || null;
}
async function loadFinanceData(forceRefresh = false) {
  const k = await getFinanceKickoff(forceRefresh);
  if (!k) return { movimientos: [], pagos: [] };
  try {
    const d = JSON.parse(k.internalNotes || "{}");
    _financeCache = d; _financeCacheId = k.id;
    return { movimientos: d.movimientos || [], pagos: d.pagos || [], id: k.id };
  } catch { return { movimientos: [], pagos: [] }; }
}
async function saveFinanceData(patch) {
  const k = await getFinanceKickoff(true);
  const current = k ? JSON.parse(k.internalNotes || "{}") : {};
  const merged = { ...current, ...patch };
  if (k) {
    await updateKickoffInSheet(k.id, { internalNotes: JSON.stringify(merged) });
  } else {
    await saveKickoffToSheet({ guestName:"Finance Data", conciergeSummary:JSON.stringify({type:"financeData"}), internalNotes:JSON.stringify(merged), status:"active" });
  }
}

function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2,5); }
function fmt$(n,cur="") { const v=Math.abs(parseFloat(n)||0); return "$"+v.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:0})+(cur?" "+cur:""); }
function parseDate(d) { if(!d) return null; const dt=new Date(d.length===10?d+"T12:00:00":d); return isNaN(dt)?null:dt; }
function fmtDate(d) { const dt=parseDate(d); if(!dt) return d||"—"; return dt.toLocaleDateString("es-CO",{day:"numeric",month:"short",year:"2-digit"}); }
function monthKey(d) { return d ? d.slice(0,7) : ""; }
function toUSD(amount, currency) {
  const a = parseFloat(amount)||0;
  const c = (currency||"USD").toUpperCase();
  if(c==="USD") return a;
  if(c==="COP") return a/4200;
  if(c==="MXN") return a/18;
  return a;
}

// ─── SHELL COMPARTIDO ──────────────────────────────────────────────────────────
function Shell({ title, subtitle, children }) {
  return (
    <div style={{minHeight:"100vh",background:BG,fontFamily:"'Jost',sans-serif"}}>
      <header style={{background:WHT,borderBottom:`1px solid ${BRD}`,padding:"14px 28px",display:"flex",alignItems:"center",gap:16}}>
        <a href="/menu.html#finanzas" style={{fontSize:18,color:GOLD,textDecoration:"none",padding:"4px 8px",borderRadius:4,lineHeight:1}}>←</a>
        <div>
          <div style={{fontSize:10,letterSpacing:".15em",textTransform:"uppercase",color:GOLD}}>Two Travel · Finanzas</div>
          <div style={{fontFamily:"'Cormorant Garamond',Georgia,serif",fontSize:18,fontWeight:500,color:DARK}}>{title}</div>
        </div>
        {subtitle&&<div style={{marginLeft:"auto",fontSize:12,color:MUT}}>{subtitle}</div>}
      </header>
      <main style={{maxWidth:1060,margin:"0 auto",padding:"28px 24px"}}>{children}</main>
    </div>
  );
}

function KPICard({ label, val, sub, color="#1a1814" }) {
  return (
    <div style={{background:WHT,border:`1px solid ${BRD}`,borderRadius:12,padding:"18px 22px"}}>
      <div style={{fontSize:11,color:MUT,marginBottom:6,textTransform:"uppercase",letterSpacing:".06em"}}>{label}</div>
      <div style={{fontSize:22,fontWeight:700,color,letterSpacing:"-.01em"}}>{val}</div>
      {sub&&<div style={{fontSize:11,color:MUT,marginTop:3}}>{sub}</div>}
    </div>
  );
}

function Spinner() { return <div style={{textAlign:"center",padding:64,color:GOLD}}>Cargando…</div>; }
function Empty({text="Sin datos aún."}) { return <div style={{textAlign:"center",padding:56,color:MUT,fontSize:13}}>{text}</div>; }
function Err({msg,onRetry}) { return <div style={{background:"#fff5f0",border:"1px solid #fca5a5",borderRadius:10,padding:"12px 16px",marginBottom:16,display:"flex",justifyContent:"space-between",alignItems:"center",fontSize:13}}><span style={{color:"#b91c1c"}}>{msg}</span>{onRetry&&<button onClick={onRetry} style={{background:"none",border:"none",color:GOLD,cursor:"pointer",fontSize:12,textDecoration:"underline"}}>Reintentar</button>}</div>; }

const INP = {border:`1px solid ${BRD}`,borderRadius:8,padding:"8px 10px",fontSize:13,width:"100%",boxSizing:"border-box",background:WHT,fontFamily:"'Jost',sans-serif",color:DARK,outline:"none"};

// ─── MOVIMIENTOS BANCARIOS ─────────────────────────────────────────────────────
const MOV_CATS = ["Ingreso cliente","Comisión proveedor","Gasto operativo","Nómina","Transferencia interna","Impuesto","Otro"];
const CURRENCIES = ["USD","COP","MXN"];

export function FinanceMovimientos() {
  const [movs, setMovs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [country, setCountry] = useState("all");
  const [month, setMonth] = useState("all");
  const [showNew, setShowNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const BLANK = {date:new Date().toISOString().slice(0,10),description:"",category:MOV_CATS[0],amount:"",currency:"USD",account:"CO",type:"ingreso",notes:""};
  const [form, setForm] = useState(BLANK);

  const load = useCallback(async () => {
    setLoading(true); setErr("");
    try { const d=await loadFinanceData(true); setMovs(d.movimientos||[]); }
    catch(e){ setErr("Error cargando: "+e.message); }
    setLoading(false);
  }, []);
  useEffect(()=>{load();},[load]);

  const persist = async (next) => {
    setMovs(next);
    await saveFinanceData({ movimientos: next });
  };

  const save = async () => {
    if(!form.date||!form.description.trim()||!form.amount) return;
    setSaving(true);
    try { await persist([...movs,{...form,id:uid()}]); setForm(BLANK); setShowNew(false); }
    catch(e){ alert("Error: "+e.message); }
    setSaving(false);
  };
  const remove = async (id) => {
    try { await persist(movs.filter(m=>m.id!==id)); }
    catch(e){ alert("Error: "+e.message); }
  };

  // Months from movs
  const months = [...new Set(movs.map(m=>monthKey(m.date)).filter(Boolean))].sort().reverse();

  const filtered = movs.filter(m =>
    (country==="all"||m.account===country) &&
    (month==="all"||monthKey(m.date)===month)
  ).sort((a,b)=>(b.date||"").localeCompare(a.date||""));

  const totIng  = filtered.filter(m=>m.type==="ingreso").reduce((s,m)=>s+toUSD(m.amount,m.currency),0);
  const totEgr  = filtered.filter(m=>m.type==="egreso" ).reduce((s,m)=>s+toUSD(m.amount,m.currency),0);
  const balance = totIng - totEgr;

  const set = (k,v) => setForm(f=>({...f,[k]:v}));

  return (
    <Shell title="Movimientos Bancarios">
      {err&&<Err msg={err} onRetry={load} />}

      <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:12,marginBottom:24}}>
        <KPICard label="Ingresos (filtro)" val={fmt$(totIng,"USD")} color="#059669" />
        <KPICard label="Egresos (filtro)"  val={fmt$(totEgr,"USD")} color="#dc2626" />
        <KPICard label="Balance neto"      val={(balance>=0?"+ ":"− ")+fmt$(balance,"USD")} color={balance>=0?"#059669":"#dc2626"} />
      </div>

      {/* Filters + new */}
      <div style={{display:"flex",flexWrap:"wrap",gap:8,marginBottom:14,alignItems:"center"}}>
        <div style={{display:"flex",background:WHT,border:`1px solid ${BRD}`,borderRadius:8,overflow:"hidden"}}>
          {[["all","🌎 Todos"],["CO","🇨🇴 CO"],["MX","🇲🇽 MX"]].map(([v,l])=>(
            <button key={v} onClick={()=>setCountry(v)} style={{padding:"8px 12px",fontSize:12,fontWeight:500,background:country===v?DARK:"transparent",color:country===v?WHT:MUT,border:"none",cursor:"pointer"}}>{l}</button>
          ))}
        </div>
        <select value={month} onChange={e=>setMonth(e.target.value)} style={{...INP,width:"auto",padding:"8px 12px"}}>
          <option value="all">Todos los meses</option>
          {months.map(m=><option key={m} value={m}>{m}</option>)}
        </select>
        <button onClick={()=>setShowNew(v=>!v)} style={{background:DARK,color:WHT,border:"none",borderRadius:8,padding:"9px 16px",fontSize:13,fontWeight:500,cursor:"pointer",marginLeft:"auto"}}>+ Nuevo movimiento</button>
      </div>

      {/* Form */}
      {showNew&&(
        <div style={{background:WHT,border:`1px solid ${BRD}`,borderRadius:12,padding:20,marginBottom:16}}>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:12,marginBottom:12}}>
            <label style={{display:"flex",flexDirection:"column",gap:4,fontSize:11,color:MUT}}>Fecha<input type="date" style={INP} value={form.date} onChange={e=>set("date",e.target.value)} /></label>
            <label style={{display:"flex",flexDirection:"column",gap:4,fontSize:11,color:MUT}}>Tipo<select style={INP} value={form.type} onChange={e=>set("type",e.target.value)}><option value="ingreso">Ingreso</option><option value="egreso">Egreso</option></select></label>
            <label style={{display:"flex",flexDirection:"column",gap:4,fontSize:11,color:MUT}}>Cuenta<select style={INP} value={form.account} onChange={e=>set("account",e.target.value)}><option value="CO">Colombia 🇨🇴</option><option value="MX">México 🇲🇽</option></select></label>
          </div>
          <div style={{display:"grid",gridTemplateColumns:"2fr 1fr 1fr",gap:12,marginBottom:12}}>
            <label style={{display:"flex",flexDirection:"column",gap:4,fontSize:11,color:MUT}}>Descripción<input type="text" style={INP} placeholder="Ej: Pago cliente Martínez" value={form.description} onChange={e=>set("description",e.target.value)} /></label>
            <label style={{display:"flex",flexDirection:"column",gap:4,fontSize:11,color:MUT}}>Monto<input type="number" style={INP} placeholder="0" value={form.amount} onChange={e=>set("amount",e.target.value)} /></label>
            <label style={{display:"flex",flexDirection:"column",gap:4,fontSize:11,color:MUT}}>Moneda<select style={INP} value={form.currency} onChange={e=>set("currency",e.target.value)}>{CURRENCIES.map(c=><option key={c}>{c}</option>)}</select></label>
          </div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12,marginBottom:16}}>
            <label style={{display:"flex",flexDirection:"column",gap:4,fontSize:11,color:MUT}}>Categoría<select style={INP} value={form.category} onChange={e=>set("category",e.target.value)}>{MOV_CATS.map(c=><option key={c}>{c}</option>)}</select></label>
            <label style={{display:"flex",flexDirection:"column",gap:4,fontSize:11,color:MUT}}>Notas<input type="text" style={INP} placeholder="Opcional" value={form.notes} onChange={e=>set("notes",e.target.value)} /></label>
          </div>
          <div style={{display:"flex",gap:8}}>
            <button onClick={save} disabled={saving||!form.description.trim()||!form.amount} style={{background:DARK,color:WHT,border:"none",borderRadius:8,padding:"9px 18px",fontSize:13,fontWeight:500,cursor:"pointer",opacity:(saving||!form.description.trim()||!form.amount)?.6:1}}>{saving?"Guardando…":"Guardar"}</button>
            <button onClick={()=>setShowNew(false)} style={{background:"none",border:`1px solid ${BRD}`,borderRadius:8,padding:"9px 14px",fontSize:13,color:MUT,cursor:"pointer"}}>Cancelar</button>
          </div>
        </div>
      )}

      {/* Table */}
      <div style={{background:WHT,border:`1px solid ${BRD}`,borderRadius:12,overflow:"hidden"}}>
        {loading?<Spinner/>:filtered.length===0?<Empty text="Sin movimientos en este filtro." />:(
          <div style={{overflowX:"auto"}}>
            <table style={{width:"100%",borderCollapse:"collapse",fontSize:13}}>
              <thead>
                <tr style={{background:BG,borderBottom:`1px solid ${BRD}`}}>
                  {["Fecha","Descripción","Categoría","Cuenta","Monto USD","Monto original",""].map(h=>(
                    <th key={h} style={{padding:"10px 14px",textAlign:["Monto USD","Monto original"].includes(h)?"right":"left",fontWeight:600,color:DARK,whiteSpace:"nowrap"}}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map(m=>(
                  <tr key={m.id} style={{borderBottom:`1px solid rgba(26,24,20,.04)`}}>
                    <td style={{padding:"10px 14px",color:MUT,whiteSpace:"nowrap"}}>{fmtDate(m.date)}</td>
                    <td style={{padding:"10px 14px",color:DARK}}>{m.description}{m.notes&&<span style={{fontSize:11,color:GOLD,marginLeft:6}}>· {m.notes}</span>}</td>
                    <td style={{padding:"10px 14px",color:MUT,fontSize:12}}>{m.category}</td>
                    <td style={{padding:"10px 14px"}}>
                      <span style={{fontSize:11,padding:"2px 8px",borderRadius:12,background:m.account==="CO"?"#fef3c7":"#dbeafe",color:m.account==="CO"?"#92400e":"#1e40af"}}>
                        {m.account==="CO"?"🇨🇴 CO":"🇲🇽 MX"}
                      </span>
                    </td>
                    <td style={{padding:"10px 14px",textAlign:"right",color:m.type==="ingreso"?"#059669":"#dc2626",fontWeight:600}}>
                      {m.type==="ingreso"?"+":"−"}{fmt$(toUSD(m.amount,m.currency),"USD")}
                    </td>
                    <td style={{padding:"10px 14px",textAlign:"right",color:MUT,fontSize:12}}>
                      {m.type==="ingreso"?"+":"−"}{m.currency} {parseFloat(m.amount||0).toLocaleString("en-US",{minimumFractionDigits:0})}
                    </td>
                    <td style={{padding:"10px 14px",textAlign:"center"}}>
                      <button onClick={()=>remove(m.id)} style={{background:"none",border:"none",cursor:"pointer",color:"#d1c4b0",fontSize:14}} title="Eliminar">✕</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Shell>
  );
}

// ─── CASH FLOW ─────────────────────────────────────────────────────────────────
export function FinanceCashFlow() {
  const [movs, setMovs] = useState([]);
  const [kickoffs, setKickoffs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setErr("");
    try {
      const [fd, all] = await Promise.all([
        loadFinanceData(true),
        fetchKickoffsFromSheet({ forceRefresh: true }),
      ]);
      setMovs(fd.movimientos || []);
      setKickoffs(all.filter(k => { try{ return !JSON.parse(k.conciergeSummary||"{}").type; }catch{ return true; } }));
    } catch(e) { setErr("Error cargando datos: "+e.message); }
    setLoading(false);
  }, []);
  useEffect(()=>{load();},[load]);

  const now = new Date();
  // Build 10-month window: 3 past + current + 6 future
  const months = Array.from({length:10},(_,i)=>{
    const d = new Date(now.getFullYear(), now.getMonth()-3+i, 1);
    return {
      key: `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`,
      label: d.toLocaleDateString("es-CO",{month:"short",year:"2-digit"}).toUpperCase(),
      isCurrent: d.getFullYear()===now.getFullYear()&&d.getMonth()===now.getMonth(),
    };
  });

  // Ingresos reales por mes
  const ingresado = {};
  movs.filter(m=>m.type==="ingreso").forEach(m=>{
    const k=monthKey(m.date); if(!k) return;
    ingresado[k]=(ingresado[k]||0)+toUSD(m.amount,m.currency);
  });
  // Egresos reales por mes
  const egresado = {};
  movs.filter(m=>m.type==="egreso").forEach(m=>{
    const k=monthKey(m.date); if(!k) return;
    egresado[k]=(egresado[k]||0)+toUSD(m.amount,m.currency);
  });
  // Ingresos esperados: kickoffs con arrivalDate futuro y sin movimiento de ingreso
  const expected = {};
  kickoffs.forEach(k=>{
    if(!k.arrivalDate||k.arrivalDate<now.toISOString().slice(0,10)) return;
    const mk=monthKey(k.arrivalDate);
    // placeholder: $1 each upcoming kickoff contributes to visibility (real data comes from movimientos)
    // Just count upcoming trips as "por cobrar" marker
  });

  const maxBar = Math.max(1,...months.map(m=>Math.max(ingresado[m.key]||0, egresado[m.key]||0)));
  const totalIng = months.reduce((s,m)=>s+(ingresado[m.key]||0),0);
  const totalEgr = months.reduce((s,m)=>s+(egresado[m.key]||0),0);

  if(loading) return <Shell title="Cash Flow"><Spinner /></Shell>;

  return (
    <Shell title="Cash Flow" subtitle={now.toLocaleDateString("es-CO",{month:"long",year:"numeric"})}>
      {err&&<Err msg={err} onRetry={load} />}

      <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:12,marginBottom:24}}>
        <KPICard label="Ingresos (período)"  val={fmt$(totalIng,"USD")} color="#059669" />
        <KPICard label="Egresos (período)"   val={fmt$(totalEgr,"USD")} color="#dc2626" />
        <KPICard label="Resultado neto"      val={(totalIng-totalEgr>=0?"+ ":"− ")+fmt$(totalIng-totalEgr,"USD")} color={totalIng-totalEgr>=0?"#059669":"#dc2626"} />
      </div>

      {/* Dual bar chart */}
      <div style={{background:WHT,border:`1px solid ${BRD}`,borderRadius:12,padding:"24px 20px",marginBottom:20}}>
        <div style={{display:"grid",gridTemplateColumns:`repeat(${months.length},1fr)`,gap:4,alignItems:"end",height:180}}>
          {months.map(m=>{
            const ing=ingresado[m.key]||0;
            const egr=egresado[m.key]||0;
            return (
              <div key={m.key} style={{display:"flex",flexDirection:"column",alignItems:"center",gap:3}}>
                <div style={{display:"flex",gap:2,alignItems:"end",height:150}}>
                  {ing>0&&<div title={`Ingreso: ${fmt$(ing,"USD")}`} style={{width:9,background:m.isCurrent?"#059669":DARK,borderRadius:"3px 3px 0 0",height:`${(ing/maxBar)*140}px`,transition:"height .3s"}} />}
                  {egr>0&&<div title={`Egreso: ${fmt$(egr,"USD")}`}  style={{width:9,background:"#dc2626",       borderRadius:"3px 3px 0 0",height:`${(egr/maxBar)*140}px`,transition:"height .3s"}} />}
                  {ing===0&&egr===0&&<div style={{width:9,height:2,background:"#f0ece4"}} />}
                </div>
                <div style={{fontSize:9,color:m.isCurrent?GOLD:MUT,fontWeight:m.isCurrent?700:400,textAlign:"center"}}>{m.label}</div>
              </div>
            );
          })}
        </div>
        <div style={{display:"flex",gap:20,marginTop:14,fontSize:11,color:MUT}}>
          <span><span style={{display:"inline-block",width:10,height:10,background:DARK,borderRadius:2,marginRight:5,verticalAlign:"middle"}} />Ingresos</span>
          <span><span style={{display:"inline-block",width:10,height:10,background:"#dc2626",borderRadius:2,marginRight:5,verticalAlign:"middle"}} />Egresos</span>
        </div>
      </div>

      {/* Monthly table */}
      <div style={{background:WHT,border:`1px solid ${BRD}`,borderRadius:12,overflow:"hidden"}}>
        <table style={{width:"100%",borderCollapse:"collapse",fontSize:13}}>
          <thead>
            <tr style={{background:BG,borderBottom:`1px solid ${BRD}`}}>
              {["Mes","Ingresos","Egresos","Resultado","Acumulado"].map(h=>(
                <th key={h} style={{padding:"10px 16px",textAlign:h==="Mes"?"left":"right",fontWeight:600,color:DARK}}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(() => {
              let acc = 0;
              return months.map(m=>{
                const ing=ingresado[m.key]||0;
                const egr=egresado[m.key]||0;
                const net=ing-egr;
                if(ing+egr===0) return null;
                acc+=net;
                return (
                  <tr key={m.key} style={{borderBottom:`1px solid rgba(26,24,20,.04)`,background:m.isCurrent?"#fffdf9":"transparent"}}>
                    <td style={{padding:"10px 16px",color:DARK,fontWeight:m.isCurrent?600:400}}>
                      {m.label}{m.isCurrent&&<span style={{fontSize:9,background:GOLD,color:WHT,padding:"1px 5px",borderRadius:8,marginLeft:6}}>HOY</span>}
                    </td>
                    <td style={{padding:"10px 16px",textAlign:"right",color:"#059669",fontWeight:500}}>{fmt$(ing)}</td>
                    <td style={{padding:"10px 16px",textAlign:"right",color:"#dc2626"}}>{egr?fmt$(egr):"—"}</td>
                    <td style={{padding:"10px 16px",textAlign:"right",color:net>=0?"#059669":"#dc2626",fontWeight:600}}>{net>=0?"+":""}{fmt$(net)}</td>
                    <td style={{padding:"10px 16px",textAlign:"right",color:acc>=0?DARK:"#dc2626",fontWeight:500}}>{fmt$(acc)}</td>
                  </tr>
                );
              });
            })()}
          </tbody>
        </table>
      </div>

      {movs.length===0&&!loading&&(
        <div style={{marginTop:20,padding:"14px 18px",background:"#fffdf9",border:`1px solid rgba(154,125,82,.18)`,borderRadius:10,fontSize:12,color:MUT}}>
          <strong style={{color:GOLD}}>Sin datos aún.</strong> Registra movimientos bancarios en <a href="/?mode=f-movimientos" style={{color:GOLD}}>Movimientos Bancarios</a> para ver el cash flow.
        </div>
      )}
    </Shell>
  );
}

// ─── CIERRE MENSUAL ────────────────────────────────────────────────────────────
const CIERRE_ITEMS = [
  {id:"bank-co",    label:"Conciliar cuentas bancarias Colombia",         cat:"Conciliación"},
  {id:"bank-mx",    label:"Conciliar cuentas bancarias México",           cat:"Conciliación"},
  {id:"com-rev",    label:"Revisar comisiones pendientes de proveedores", cat:"Proveedores"},
  {id:"com-ok",     label:"Confirmar comisiones pagadas del mes",         cat:"Proveedores"},
  {id:"pago-co",    label:"Verificar pagos pendientes Colombia",          cat:"Pagos"},
  {id:"pago-mx",    label:"Verificar pagos pendientes México",            cat:"Pagos"},
  {id:"qb-bills",   label:"Exportar bills a QuickBooks",                  cat:"Contabilidad"},
  {id:"qb-income",  label:"Registrar ingresos en QuickBooks",             cat:"Contabilidad"},
  {id:"payana",     label:"Importar pagos a Payana",                      cat:"Contabilidad"},
  {id:"ventas-com", label:"Calcular comisiones de ventas del mes",        cat:"Ventas"},
  {id:"cf-upd",     label:"Actualizar tablero de cash flow",              cat:"Control"},
  {id:"rpt-cont",   label:"Enviar reporte mensual al contador",           cat:"Cierre"},
  {id:"qb-close",   label:"Cerrar período en QuickBooks",                 cat:"Cierre"},
  {id:"aprobacion", label:"Aprobación final de cierre (dirección)",       cat:"Cierre"},
];

export function FinanceCierre() {
  const now = new Date();
  const months = Array.from({length:4},(_,i)=>{
    const d=new Date(now.getFullYear(),now.getMonth()-2+i,1);
    return { key:`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`, label:d.toLocaleDateString("es-CO",{month:"long",year:"numeric"}) };
  });
  const [month, setMonth] = useState(months[2].key);
  const [checked, setChecked] = useState({});
  useEffect(()=>{ try{setChecked(JSON.parse(localStorage.getItem(`finance-cierre-${month}`)||"{}")); }catch{setChecked({});} },[month]);
  const toggle = id => {
    const next={...checked,[id]:!checked[id]};
    setChecked(next);
    try{localStorage.setItem(`finance-cierre-${month}`,JSON.stringify(next));}catch{}
  };
  const done = CIERRE_ITEMS.filter(i=>checked[i.id]).length;
  const pct  = Math.round((done/CIERRE_ITEMS.length)*100);
  const grouped = CIERRE_ITEMS.reduce((acc,item)=>({...acc,[item.cat]:[...(acc[item.cat]||[]),item]}),{});

  return (
    <Shell title="Cierre Mensual">
      <div style={{display:"flex",gap:8,marginBottom:24,flexWrap:"wrap"}}>
        {months.map(m=>(
          <button key={m.key} onClick={()=>setMonth(m.key)} style={{padding:"8px 16px",fontSize:12,fontWeight:500,background:month===m.key?DARK:WHT,color:month===m.key?WHT:MUT,border:`1px solid ${BRD}`,borderRadius:8,cursor:"pointer",textTransform:"capitalize"}}>{m.label}</button>
        ))}
      </div>

      {/* Progress */}
      <div style={{background:WHT,border:`1px solid ${BRD}`,borderRadius:12,padding:"20px 24px",marginBottom:20}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
          <div>
            <span style={{fontFamily:"'Cormorant Garamond',Georgia,serif",fontSize:34,fontWeight:500,color:DARK}}>{pct}%</span>
            <span style={{fontSize:13,color:MUT,marginLeft:12}}>{done} de {CIERRE_ITEMS.length} tareas completadas</span>
          </div>
          {pct===100&&<span style={{fontSize:13,fontWeight:600,color:"#059669",background:"#d1fae5",padding:"4px 14px",borderRadius:20}}>✓ Cierre completo</span>}
        </div>
        <div style={{height:6,background:"#f0ece4",borderRadius:3}}>
          <div style={{height:"100%",width:`${pct}%`,background:pct===100?"#059669":GOLD,borderRadius:3,transition:"width .4s ease"}} />
        </div>
      </div>

      <div style={{display:"flex",flexDirection:"column",gap:10}}>
        {Object.entries(grouped).map(([cat,items])=>(
          <div key={cat} style={{background:WHT,border:`1px solid ${BRD}`,borderRadius:12,overflow:"hidden"}}>
            <div style={{padding:"9px 16px",background:BG,borderBottom:`1px solid rgba(26,24,20,.06)`,fontSize:10,fontWeight:700,color:GOLD,textTransform:"uppercase",letterSpacing:".1em"}}>{cat}</div>
            {items.map((item,idx)=>(
              <div key={item.id} onClick={()=>toggle(item.id)} style={{display:"flex",alignItems:"center",gap:12,padding:"12px 16px",borderBottom:idx<items.length-1?`1px solid rgba(26,24,20,.04)`:"none",cursor:"pointer",background:checked[item.id]?"#fffdf9":"transparent",transition:"background .15s"}}>
                <div style={{width:20,height:20,borderRadius:5,border:checked[item.id]?"none":`2px solid #d1c4b0`,background:checked[item.id]?GOLD:"transparent",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,transition:"all .15s"}}>
                  {checked[item.id]&&<span style={{color:WHT,fontSize:11,fontWeight:700,lineHeight:1}}>✓</span>}
                </div>
                <span style={{fontSize:13,color:checked[item.id]?GOLD:DARK,textDecoration:checked[item.id]?"line-through":"none",transition:"color .15s"}}>{item.label}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </Shell>
  );
}

// ─── TEMPLATES ────────────────────────────────────────────────────────────────
function downloadCSV(filename, headers, rows) {
  const csv=[headers,...rows].map(r=>r.map(v=>`"${String(v).replace(/"/g,'""')}"`).join(";")).join("\n");
  const blob=new Blob(["﻿"+csv],{type:"text/csv;charset=utf-8;"});
  const a=Object.assign(document.createElement("a"),{href:URL.createObjectURL(blob),download:filename});
  a.click(); URL.revokeObjectURL(a.href);
}
const today = new Date().toISOString().slice(0,10);
const mm = today.slice(0,7);

export function FinanceTemplates() {
  const templates = [
    {
      icon:"📥", label:"Payana — Importar pagos",
      desc:"CSV con el formato exacto de columnas que requiere Payana para cargar órdenes de pago.",
      action:()=>downloadCSV("payana-pagos.csv",
        ["Nro. ID proveedor","Nombre proveedor","ID factura","Monto","Concepto","Fecha emisión","Fecha vencimiento","Etiqueta","Tipo ID proveedor","Tipo cuenta","Nro. cuenta","Nombre banco"],
        [["900123456","Proveedor Ejemplo S.A.S","FAC-001","500000","Servicio turístico "+mm,today,"","","NIT","Cuenta de Ahorro","12345678901","BANCOLOMBIA"],
         ["12345678","Otro Proveedor","FAC-002","1200000","Comisión tour "+mm,today,"","","CC","Cuenta de Ahorro","98765432101","DAVIVIENDA"]]
      ),
    },
    {
      icon:"📤", label:"QuickBooks — Bills (cuentas por pagar)",
      desc:"CSV para importar bills a QuickBooks Online desde el módulo de proveedores.",
      action:()=>downloadCSV("qb-bills.csv",
        ["BillNo","Vendor","BillDate","DueDate","Item","Description","Qty","Rate","Amount","Class","Location"],
        [["BILL-001","Proveedor Ejemplo",today,today,"Services","Servicio turístico "+mm,"1","500","500","Colombia","Cartagena"],
         ["BILL-002","Otro Proveedor",today,today,"Services","Comisión actividad","1","200","200","Mexico","CDMX"]]
      ),
    },
    {
      icon:"📋", label:"QuickBooks — Estimates / Cotizaciones",
      desc:"CSV para importar cotizaciones y presupuestos a QuickBooks Online.",
      action:()=>downloadCSV("qb-estimates.csv",
        ["EstimateNo","Customer","Date","ExpiryDate","Item","Description","Qty","Rate","Amount","Class"],
        [["EST-001","Cliente Ejemplo",today,today,"Trip Package","Paquete viaje "+mm,"1","2500","2500","Colombia"],
         ["EST-002","Otro Cliente",today,today,"Trip Package","Paquete Cartagena 5 noches","1","3200","3200","Colombia"]]
      ),
    },
    {
      icon:"🔄", label:"Conciliación Bancaria",
      desc:"Plantilla de trabajo para conciliar extractos bancarios contra registros internos.",
      action:()=>downloadCSV("conciliacion-bancaria.csv",
        ["Fecha","Descripción","Referencia","Débito","Crédito","Saldo","Conciliado (S/N)","Cuenta","País","Notas"],
        [[today,"Depósito cliente","TXN-001","","2500000","2500000","N","Bancolombia 1234","CO",""],
         [today,"Pago a proveedor","TXN-002","500000","","2000000","N","Bancolombia 1234","CO",""]]
      ),
    },
    {
      icon:"💸", label:"Solicitud de pago — Colombia",
      desc:"Plantilla de solicitud de pago en COP para enviar al cliente colombiano.",
      action:()=>downloadCSV("solicitud-pago-co.csv",
        ["Cliente","Concepto","Monto COP","Banco destino","No. Cuenta","Tipo","Fecha límite","Referencia"],
        [["Cliente Ejemplo","Paquete Cartagena 3 noches","3500000","Bancolombia","12345678901","Ahorros",today,"REF-CO-001"]]
      ),
    },
    {
      icon:"🇲🇽", label:"Solicitud de pago — México",
      desc:"Plantilla de solicitud de pago en MXN para cliente mexicano vía SPEI.",
      action:()=>downloadCSV("solicitud-pago-mx.csv",
        ["Cliente","Concepto","Monto MXN","CLABE","Banco","Fecha límite","Referencia"],
        [["Cliente MX","Tour CDMX 2 noches","18000","646180157000000004","BBVA México",today,"REF-MX-001"]]
      ),
    },
  ];

  return (
    <Shell title="Templates" subtitle="Descarga · rellena · importa">
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:16,marginBottom:20}}>
        {templates.map(t=>(
          <div key={t.label} style={{background:WHT,border:`1px solid ${BRD}`,borderRadius:12,padding:"20px 22px",display:"flex",flexDirection:"column"}}>
            <div style={{fontSize:28,marginBottom:10}}>{t.icon}</div>
            <div style={{fontWeight:600,fontSize:14,color:DARK,marginBottom:5}}>{t.label}</div>
            <div style={{fontSize:12,color:MUT,marginBottom:18,lineHeight:1.6,flex:1}}>{t.desc}</div>
            <button onClick={t.action} style={{background:DARK,color:WHT,border:"none",borderRadius:8,padding:"8px 16px",fontSize:12,fontWeight:500,cursor:"pointer",alignSelf:"flex-start"}}>↓ Descargar CSV</button>
          </div>
        ))}
      </div>
      <div style={{padding:"14px 18px",background:"#fffdf9",border:`1px solid rgba(154,125,82,.18)`,borderRadius:10,fontSize:12,color:MUT,lineHeight:1.6}}>
        <strong style={{color:GOLD}}>Nota:</strong> Todos los CSV incluyen BOM UTF-8 para compatibilidad con Excel en español. Las filas de ejemplo son solo referencia — reemplázalas con datos reales antes de importar.
      </div>
    </Shell>
  );
}

// ─── RESERVACIONES & VENTAS ───────────────────────────────────────────────────
async function loadReservations() {
  // Data comes from Slack Events webhook (/api/slack-events) — no HubSpot sync needed
  const { data, error } = await supabase.from("kickoffs").select("data").eq("id", "finance_reservations_v1").single();
  if (error) throw new Error(error.message);
  const d = data?.data || {};
  const notes = typeof d.internalNotes === "string" ? JSON.parse(d.internalNotes) : (d.internalNotes || {});
  return notes.reservations || [];
}

async function saveReservations(rows) {
  const { data: existing, error: fetchErr } = await supabase.from("kickoffs").select("data").eq("id", "finance_reservations_v1").maybeSingle();
  if (fetchErr) throw new Error(fetchErr.message);
  const d = existing?.data || {};
  const notes = typeof d.internalNotes === "string" ? JSON.parse(d.internalNotes) : (d.internalNotes || {});
  const merged = { ...d, internalNotes: JSON.stringify({ ...notes, reservations: rows }) };
  const { error } = await supabase.from("kickoffs").upsert({ id: "finance_reservations_v1", data: merged }, { onConflict: "id" });
  if (error) throw new Error(error.message);
}

const MONTH_NAMES = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
function monthLabel(ym) {
  const [y,m] = ym.split("-");
  return `${MONTH_NAMES[parseInt(m,10)-1]} ${y}`;
}

// Fixed option lists for Planner inline editing
const AREA_TYPE_OPTS    = ["Concierge","Airbnb","VRBO","Homeaway","Boats","Boat/Concierge","Check in only","House/Concierge","Website Bookings","Weddings","House/Weddings","Airbnb/Concierge","Cancelled",""];
const SERVICE_CAT_OPTS  = ["Tours","Activity","Massage","Restaurant","Beach Club","Cake","Decoracion","Cook Service","Transfer","Other"];
const BANCO_OPTS        = ["Zelle","Credit Card / Quickbooks (Lyna)","Cash","Transfer","Nequi","Bancolombia","Other"];
const CURRENCY_OPTS     = ["COP","USD","MXN"];
const COMMISSION_OPTS   = ["Yes","No",""];

function isoToPayana(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return d && m && y ? `${d}/${m}/${y}` : iso;
}

// Fixed color per Customer Type — consistent across calendar, legend, and table
const TYPE_COLOR_MAP = {
  "concierge":          { bg:"#d1fae5", border:"#34d399", text:"#065f46" }, // green
  "airbnb":             { bg:"#fff7ed", border:"#fb923c", text:"#9a3412" }, // orange
  "vrbo":               { bg:"#dbeafe", border:"#60a5fa", text:"#1e40af" }, // blue
  "homeaway":           { bg:"#f1f5f9", border:"#94a3b8", text:"#334155" }, // slate
  "boats":              { bg:"#e0f2fe", border:"#38bdf8", text:"#0c4a6e" }, // sky blue
  "boat/concierge":     { bg:"#ccfbf1", border:"#2dd4bf", text:"#115e59" }, // teal
  "check in only":      { bg:"#1e293b", border:"#475569", text:"#f8fafc" }, // dark
  "house/concierge":    { bg:"#ede9fe", border:"#a78bfa", text:"#5b21b6" }, // purple
  "website bookings":   { bg:"#f3e8ff", border:"#c084fc", text:"#6b21a8" }, // violet
  "weddings":           { bg:"#fef3c7", border:"#fbbf24", text:"#92400e" }, // amber
  "house/weddings":     { bg:"#fce7f3", border:"#f472b6", text:"#9d174d" }, // pink
  "airbnb/concierge":   { bg:"#fed7aa", border:"#f97316", text:"#7c2d12" }, // deep orange
  "cancelled":          { bg:"#fee2e2", border:"#f87171", text:"#991b1b" }, // red
};
const TYPE_PALETTE = [
  { bg:"#dbeafe", border:"#60a5fa", text:"#1e40af" },
  { bg:"#d1fae5", border:"#34d399", text:"#065f46" },
  { bg:"#fef3c7", border:"#fbbf24", text:"#92400e" },
  { bg:"#ede9fe", border:"#a78bfa", text:"#5b21b6" },
  { bg:"#fee2e2", border:"#f87171", text:"#991b1b" },
  { bg:"#e0f2fe", border:"#38bdf8", text:"#0c4a6e" },
  { bg:"#fce7f3", border:"#f472b6", text:"#9d174d" },
  { bg:"#fff7ed", border:"#fb923c", text:"#7c2d12" },
  { bg:"#f0fdf4", border:"#86efac", text:"#14532d" },
  { bg:"#f1f5f9", border:"#94a3b8", text:"#334155" },
];
function typeColor(type) {
  if (!type) return { bg:"#f3f4f6", border:"#d1d5db", text:"#6b7280" };
  const fixed = TYPE_COLOR_MAP[type.toLowerCase().trim()];
  if (fixed) return fixed;
  let h = 0;
  for (let i = 0; i < type.length; i++) h = (h * 31 + type.charCodeAt(i)) & 0xffff;
  return TYPE_PALETTE[h % TYPE_PALETTE.length];
}

// ── Bucket classification: Concierge vs Check-in ────────────────────────────
const CONCIERGE_TYPES = new Set([
  "concierge","airbnb","house/concierge","airbnb/concierge",
  "boat/concierge","vrbo","website bookings","paid search","offline sources","offline sources - repeat client",
]);
const CHECKIN_TYPES = new Set(["check in only","homeaway"]);

function getBucket(row) {
  if (row.bucketOverride) return row.bucketOverride;
  const t = (row.areaCustomerType || row.type || "").toLowerCase().trim();
  if (CHECKIN_TYPES.has(t)) return "checkin";
  if (CONCIERGE_TYPES.has(t)) return "concierge";
  // dealSource fallback for rows without areaCustomerType
  const src = (row.dealSource || "").toLowerCase();
  if (src.includes("homeaway") || src.includes("check in")) return "checkin";
  return "concierge"; // default
}

// Convert "M/D/YY", "M/D/YYYY", "YYYY-MM-DD" → "YYYY-MM-DD"; returns "" if unparseable
function toISODate(v) {
  if (!v) return "";
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0,10);
  // M/D/YY or M/D/YYYY
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    const yr = m[3].length===2 ? (parseInt(m[3])>50?"19":"20")+m[3] : m[3];
    return `${yr}-${m[1].padStart(2,"0")}-${m[2].padStart(2,"0")}`;
  }
  return s;
}

// ── Product catalog: boat and house names from xlsx (lowercase for matching) ──
const BOAT_NAMES = new Set(["angel iv","arrecife","b3","bajale dos","boat animal ii","boat bendita v","boat black bunny","boat black rhino","boat boa vida","boat cahua","boat cauha 43","boat charlie","boat don bruno","boat la chi chi ii","boat no se manana","boat rental","boat sea wolf","boat starland","boat sugar mommy","boat taimados","boat tulum","bote didierucho","bote mar e mar","colusa i","colusa ll","crimson","eloy","emerald","esmerald","f40","fantastika","gemma1","happsea","harb","high land","jessica","king of king","kontiki","la chichi","la morronga","leona","lux","maría del mar","mojana","my papasito","nomade","north star","oly","onlyfans","pink","radiante","realeza 2","realeza 3","samdhi","santa maría del mar","sea bull","shehina","sky","sofia","steam","suggar daddy","the one","titi-ti","todomar","vicky","zenith","a' mar","ambar boat","amen","andhara","arigato","big bucks","black phanter","black sheep","blue horizon","boat catalunya","boat cranchi","boat habla uchalex","boat harb","boat luz 1","boat nederucho","boat ohana","boat red","boat xem 3","bona vida","carpe diem","catamaran","catamaran san juan","chicote","copacetic","cork trick","el capi","el cielo","el decano","esturión x","extra people","flybridge","free","freeland","hope 47","hope leopard","iconique","interceptor","lagoon 44","lontano","makani","makarela","mama","manhattan","marianas de mar ll","marianas del mar","marlet","marmara","maxicat","my toy","mye","neptune","new horizon","nikot1","no se manana","nosso yate","oddy sea","palladium","perseveranti","phase ll","prestocking fee","roger lancha","samadhi","sea & love","sea land","serenity one","shammah","sinfony","skyland","suerte","tinnitus","vagamar","valentina 2","valentina iv","valhala","venecia","victoria","virginia","yacht - sea warrior","rental planton"]);
const HOUSE_NAMES = new Set(["3 bedroom murano elite","apartment altamar 14b","apartment altamar 32b","apartment cabrero marine club","apartment lima","apartment matuna","apartment montu","apartment pombo","apt bovedas 2 bdrom","apto jaime lora","apto opal","apto san piedro","arzobispado","bocagrande apt","bugo","carbonara","cartagena villa","casa antigua","casa atenas","casa barbara","casa bovedas","casa campo","casa cartel","casa castillo","casa catalina","casa cattleya","casa charlies","casa clementina","casa cuarto","casa cuero","casa curato","casa de la iglesias","casa del jardin","casa del patron","casa ember","casa emilia","casa estrada","casa estribos","casa fernandez","casa flores","casa gratamira","casa indias","casa jade","casa jaime","casa luciana","casa lulu de don sancho","casa magdalena","casa makando","casa mantilla","casa maravihala","casa mariposa","casa marlet","casa milagros","casa nouva","casa o carbonara","casa o cochera","casa o getsemani","casa pilar","casa pinango","casa popular 21","casa puesto del sol","casa romana","casa rosse","casa sanfelino","casa santiago botero","casa sebastian","casa serena (chicheria)","casa tierra bomba","casa toro","casa vera","casa yaneth","chirimoya","david 10 bedroom","david 5 bed","david 6 bed","estrella de san pedro","fernandez madrid","house benitez","house jay 14 bedroom","kazu 3 bedroom","la casita","lagos","marks 16 bedroom apto","marks 2 bedroom apto","murano elite 3101","murano elite 3203","murano elite nicky 2 bedroom","murno elite 3101","nicky 2 bedroom","oasis de san pedro","ohana","palmetto beach 2704","puesta del sol","salim 10 bedroom","san agustin","san antonio","vill alpha","villa 1537","villa aduana","villa alma","villa alta/otto","villa amalia","villa amanpuri","villa amarilla","villa ambar","villa aposentos","villa arsenal","villa arte","villa auitamia","villa azura","villa azzurra centro","villa azzurra getsemaní","villa banco popular 11","villa bella","villa bercelio 8 bedrooms","villa blanca","villa botero","villa cabal","villa calablanca baru","villa campo","villa caribe","villa cartujita","villa charlie can","villa chicheria","villa claver","villa colores","villa conde","villa corales","villa cuartel","villa damas","villa escallon","villa esperanza","villa estrella","villa frida","villa havana","villa hidalgo","villa hobo","villa hobo 4 bedroom","villa hobo 7 bedroom","villa inn","villa isabel","villa isla","villa ivy","villa jay ctg 11 bedroom","villa jeison manga","villa jessie 4 bedroom","villa julieta","villa la dominica","villa larga","villa laurel","villa leones de alba","villa leticia","villa lm","villa logos","villa luca","villa lulu de sancho","villa luxury condo","villa mandala","villa mansion david","villa mar","villa maria","villa mariana","villa marie","villa marmol","villa marta","villa marvihala","villa mary","villa mattos","villa mayor","villa mejia","villa milat","villa mis amores","villa moneda","villa oasis","villa of the church","villa of the flowers","villa oracle 7br","villa oracle 9","villa palmas","villa papel","villa patio","villa pierre","villa pinto","villa pulato","villa puntales","villa quero","villa real","villa reno","villa sabas","villa san pedro","villa sancha","villa sandra mattos","villa santa ana","villa santisimo","villa santo domingo","villa santos de piedra","villa sevilla","villa sierpe","villa siete infantes","villa sultan","villa tamarindo","villa tejadillo","villa tin tan","villa toribio","villa torno","villa tranquila","villa tumbamuertos","villa upper","villa yejia","yennys 2 bedroom apto","10 bedroom apt 302","9 bedroom staysee","alta gama 7 bedroom","apto zeta erre","belmonte 201","belmonte penthouse","carboneros 501","casa 10","casa aire","casa ambar","casa arya","casa charline","casa chiraz","casa chocho","casa hellen","casa jardin","casa jardin jiwa","casa manila two travel","casa merlot (alta gama)","casa montana 101","casa negra","casa prime","casa satori","casa tequila","casa verde","cityscape 10 bedrooms","creciente apt","dando villa","daniel lux 7 bedroom","disco house","el encanto","europa penthouse","florida apt","hotel 10","icon resort","jake killiom","kratos villa","la mansion de las palmas","la mansion del parque poblado","lleras penthouse","mansion lleras 9 bedroom","mansión poblado 10 bedroom","medallo","medellin lodging 3 bedroom penthouse","milla de oro","nakua penthouse","palos altos","paz 501","ph en el poblado","platinum luxury resort","poblado 8 bedroom","poblado penthouse","poblado sanctuary 2 bedroom","provenza mansión","serenity","staysee","succhi apto","sunset mansion","sushine apt poblado","the grand palace","villa africa","villa agave","villa aire","villa amazonas","villa bali","villa blanca medellin","villa brisa","villa buena vista","villa cactus","villa cali","villa cata provenza","villa catalina","villa cielo","villa comuna 13","villa envigado (alta gama)","villa las rosas","villa madera","villa manila pr","villa monaco","villa morocco","villa mulata","villa paz","villa persa","villa platinum","villa poblado","villa primavera","villa provenza","villa scarlet","villa sebastian","villa shiraz","villa sol","villa stella","villa tribeca","villa wynwood","villa zorro","vintage suite","5 loft","apto linares","beach house","blue pool","early check in","finca san lucas","fuoco","glass mansion","late check out","mansion casaloma","penthouse los balsos","provenza 34","villa guatape","villa lomas","villa santa maría","villa serena","villas jonathan","2 condesa houses","airy apartment roma norta","apartment beachy","apt lamartine","apto deco condesa","astronauty","ben franklin","campeche 415 two travel","campeche casa 2","campeche casa 3","casa abril 7 bedrooms","casa alberto","casa amsterdam 321","casa anza","casa barro","casa chiapas","casa chula","casa descartes 7","casa jalapa","casa kesh","casa moon","casa rio nazas","casa saltillo","casa shakespeare 185","casa sombrerete","casa soul","casa spirit","casa tati","casa tehuantepec","casa tenengo","casa tierra","casa tonala","casa vitral","casa white lotus (limbo)","casa yosemite","cozumel","designer apts condesa","don rey","duna","goethe 140","guanajuato","horacio","limbo - 8 bedroom 2 apts","limbo 6 bedroom condesa","local apple 11 bedroom apts","mansion condesa","modern colonial gem roma","montes de oca 503","mural apt 7 bedroom","roma 9 bedroom","t4 luxe 6br","thiers 146","three-story house","villa amatlan","villa anahauc","villa dalida","villa ha","villa hacienda","villa jose alvarado","villa limbo 9 bedroom majestic mansion","villa luna limbo","villa manzanillo","villa rousseau 74","villa tankeh","villa tenango","villa tepeji","villa thiers 10 bedroom","villa tohs","villa uh may condesa","wynwood 3 bedroom","xalli","zamora 117"]);

function inferTypeFromItem(item) {
  if (!item) return "";
  const low = item.toLowerCase().trim();
  // Exact match
  if (BOAT_NAMES.has(low)) return "Boats";
  if (HOUSE_NAMES.has(low)) return "House/Concierge";
  // Prefix match: "Campeche 415" matches catalog entry "Campeche 415 Two Travel"
  for (const n of BOAT_NAMES)  { if (n.startsWith(low + " ")) return "Boats"; }
  for (const n of HOUSE_NAMES) { if (n.startsWith(low + " ")) return "House/Concierge"; }
  // Generic keyword match
  if (/\b(yacht|lancha|catamaran|speedboat|bote|velero)\b/i.test(item)) return "Boats";
  if (/\b(villa|casa|apto|apartment|mansion|penthouse|loft|finca|house)\b/i.test(item)) return "House/Concierge";
  return "";
}

// Normalize legacy rows (old schema → new Monday schema)
function normalizeRow(r) {
  if (!r) return r;
  const n = { ...r };
  if (!n.fecha         && n.checkIn)        n.fecha           = n.checkIn;
  if (!n.checkOut      && n.checkOutDate)   n.checkOut        = n.checkOutDate;
  if (!n.conciergeRep  && n.salesRep)       n.conciergeRep    = n.salesRep;
  if (!n.areaCustomerType && n.type)        n.areaCustomerType= n.type;
  // 1. Infer from service item/description using the product catalog (highest priority)
  if (!n.areaCustomerType) {
    const fromItem = inferTypeFromItem(n.serviceDescription || n.item || n.provider);
    if (fromItem) n.areaCustomerType = fromItem;
  }
  // 2. Infer from dealSource (booking channel)
  if (!n.areaCustomerType && n.dealSource) {
    const src = (n.dealSource||"").toLowerCase().trim();
    if (src.includes("airbnb"))        n.areaCustomerType = "Airbnb";
    else if (src.includes("vrbo"))     n.areaCustomerType = "VRBO";
    else if (src.includes("homeaway")) n.areaCustomerType = "Homeaway";
    else if (src.includes("website"))  n.areaCustomerType = "Website Bookings";
    else if (src.includes("wedding"))  n.areaCustomerType = "Weddings";
    else if (src.includes("boat"))     n.areaCustomerType = "Boats";
    else if (src.includes("concierge")) n.areaCustomerType = "Concierge";
  }
  // 3. Infer from provider name
  if (!n.areaCustomerType && n.provider) {
    const prov = (n.provider||"").toLowerCase().trim();
    if (prov.includes("airbnb"))       n.areaCustomerType = "Airbnb";
    else if (prov.includes("vrbo"))    n.areaCustomerType = "VRBO";
    else if (prov.includes("homeaway")) n.areaCustomerType = "Homeaway";
  }
  // 4. Cancelled status always overrides type → red in calendar
  if ((n.servicesStatus||n.status) === "Cancelled") {
    n.areaCustomerType = "Cancelled";
  }
  // 5. Final fallback: conciergeRep or salesRep set → Concierge
  if (!n.areaCustomerType && (n.conciergeRep || n.salesRep)) {
    n.areaCustomerType = "Concierge";
  }
  if (!n.provider      && n.property)       n.provider        = n.property;
  if (!n.precioCOP     && n.rate)            n.precioCOP       = n.rate;
  if (!n.precioCOP     && n.clientTotalUSD) n.precioCOP       = n.clientTotalUSD;
  if (!n.precioProveedor && n.ourPrice)     n.precioProveedor = n.ourPrice;
  if (!n.clientTotalUSD && n.total)         n.clientTotalUSD  = n.total;
  if (!n.totalCommission && n.commission)   n.totalCommission = n.commission;
  if (!n.servicesStatus && n.status)        n.servicesStatus  = n.status;
  if (!n.currency)                          n.currency        = "COP";
  // Normalize dates to ISO format (handles M/D/YY from Monday imports)
  if (n.fecha)   n.fecha   = toISODate(n.fecha);
  if (n.checkOut) n.checkOut = toISODate(n.checkOut);
  // Strip raw numeric HubSpot owner IDs from conciergeRep
  if (n.conciergeRep && /^\d+$/.test(String(n.conciergeRep))) n.conciergeRep = "";
  return n;
}

const ALL_COLS = [
  { key:"resCode",          label:"Código",            w:90,  num:false, readOnly:false },
  { key:"name",             label:"Cliente",           w:160, num:false },
  { key:"conciergeRep",     label:"Concierge Rep",     w:120, num:false, optKey:"conciergeRep" },
  { key:"dealSource",       label:"Deal Source",       w:130, num:false },
  { key:"areaCustomerType", label:"Area / Tipo",       w:110, num:false, optKey:"areaCustomerType" },
  { key:"fecha",            label:"Check In",          w:100, num:false, date:true },
  { key:"checkOut",         label:"Check Out",         w:100, num:false, date:true },
  { key:"fechaConfirmacion",label:"Fecha Confirm.",    w:110, num:false, date:true },
  { key:"provider",         label:"Provider",          w:130, num:false },
  { key:"serviceCategory",  label:"Categoría",         w:110, num:false, optKey:"serviceCategory" },
  { key:"city",             label:"City",              w:100, num:false },
  { key:"serviceDescription",label:"Descripción",      w:140, num:false },
  { key:"qty",              label:"# Personas",        w:70,  num:true  },
  { key:"hora",             label:"Hora",              w:80,  num:false },
  { key:"precioCOP",        label:"Precio Cliente COP",w:120, num:true  },
  { key:"tax",              label:"Tax",               w:80,  num:true  },
  { key:"precioProveedor",  label:"Precio Proveedor",  w:120, num:true  },
  { key:"gananciaBruta",    label:"Ganancia Bruta",    w:110, num:true,  readOnly:true },
  { key:"margen",           label:"Margen %",          w:80,  num:true,  readOnly:true },
  { key:"consumos",         label:"Consumos",          w:90,  num:true  },
  { key:"clientTotalUSD",   label:"Total USD",         w:90,  num:true  },
  { key:"banco",            label:"Banco",             w:120, num:false, optKey:"banco" },
  { key:"currency",         label:"Moneda",            w:70,  num:false, optKey:"currency" },
  { key:"hasCommission",    label:"¿Comisión?",        w:80,  num:false, optKey:"hasCommission" },
  { key:"commissionPct",    label:"% Comisión",        w:80,  num:true  },
  { key:"totalCommission",  label:"Total Comisión",    w:110, num:true,  readOnly:true },
  { key:"servicesStatus",   label:"Status",            w:100, num:false },
  { key:"reflejo",          label:"Reflejo",           w:120, num:false },
  { key:"createdAt",        label:"Recibido",          w:110, num:false, noEdit:true },
  { key:"itinerarioLink",   label:"Itinerario",        w:140, num:false },
];

const STATUS_OPTS = ["Confirmed","Pending","Cancelled",""];

function EditCell({ value, field, onSave, isNum, isDate, options, readOnly }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(value ?? "");
  const ref = useRef();
  const dlId = useRef(`dl-${field}-${Math.random().toString(36).slice(2)}`).current;

  const copFields = ["precioCOP","precioProveedor","gananciaBruta","consumos","totalCommission"];
  const usdFields = ["clientTotalUSD"];

  if (!editing) {
    const display = isNum && val !== "" && val !== null
      ? (copFields.includes(field) ? `$${(parseFloat(val)||0).toLocaleString("es-CO",{minimumFractionDigits:0,maximumFractionDigits:0})}`
        : usdFields.includes(field) ? fmt$(parseFloat(val)||0)
        : field==="margen" ? `${Math.round(parseFloat(val)||0)}%`
        : val)
      : (val || "");
    return (
      <div onClick={()=>{ if(readOnly) return; setVal(value??""); setEditing(true); }}
        style={{minWidth:isNum?60:80, cursor:readOnly?"default":"text", padding:"2px 4px", borderRadius:4,
          whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis",
          color: field==="servicesStatus"
            ? (val==="Confirmed"?"#065f46":val==="Cancelled"?"#991b1b":val==="Pending"?"#92400e":DARK)
            : (isNum?DARK:MUT),
          fontWeight: ["precioCOP","name"].includes(field)?600:400,
          background: readOnly ? "rgba(0,0,0,.025)" : "transparent",
          fontStyle: readOnly ? "italic" : "normal",
        }}
        title={String(val||"")}>
        {field==="servicesStatus"
          ? <span style={{display:"inline-flex",alignItems:"center",gap:4}}>
              <span style={{width:6,height:6,borderRadius:"50%",display:"inline-block",flexShrink:0,
                background:val==="Confirmed"?"#10b981":val==="Cancelled"?"#f87171":val==="Pending"?"#fbbf24":"#d1d5db"}}/>
              {val||"—"}
            </span>
          : (display || <span style={{color:"#d1d5db",fontSize:11}}>—</span>)
        }
      </div>
    );
  }

  const finish = () => {
    setEditing(false);
    if (String(val??"") !== String(value??"")) onSave(val);
  };

  if (field === "servicesStatus") {
    return (
      <select autoFocus value={val} onChange={e=>setVal(e.target.value)} onBlur={finish}
        style={{fontSize:11,border:"1px solid "+GOLD,borderRadius:4,padding:"2px 4px",background:WHT,fontFamily:"'Jost',sans-serif",outline:"none",minWidth:100}}>
        {STATUS_OPTS.map(o=><option key={o} value={o}>{o||"—"}</option>)}
      </select>
    );
  }

  if (options?.length && !isDate && !isNum) {
    return (
      <select autoFocus value={val} onChange={e=>setVal(e.target.value)} onBlur={finish}
        style={{fontSize:11,border:"1px solid "+GOLD,borderRadius:4,padding:"2px 4px",background:WHT,fontFamily:"'Jost',sans-serif",outline:"none",minWidth:100}}>
        <option value="">—</option>
        {options.map(o=><option key={o} value={o}>{o}</option>)}
      </select>
    );
  }

  return (
    <input ref={ref} autoFocus value={val} type={isDate?"date":isNum?"number":"text"}
      onChange={e=>setVal(e.target.value)}
      onBlur={finish}
      onKeyDown={e=>{ if(e.key==="Enter") finish(); if(e.key==="Escape"){ setEditing(false); setVal(value??""); } }}
      style={{fontSize:11,border:"1px solid "+GOLD,borderRadius:4,padding:"2px 6px",width:"100%",
        minWidth: isNum?60:isDate?110:100, maxWidth:200, boxSizing:"border-box",
        background:WHT, fontFamily:"'Jost',sans-serif", outline:"none"}} />
  );
}

// ── Calendar ─────────────────────────────────────────────────────────────────
function ResDetailModal({ res, onClose }) {
  if (!res) return null;
  const tc = typeColor(res.areaCustomerType || res.type);
  const fields = [
    { label:"Cliente",        val: res.name },
    { label:"Email",          val: res.guestEmail },
    { label:"Tipo",           val: res.areaCustomerType || res.type },
    { label:"Check-in",       val: fmtDate(res.fecha || res.checkIn) },
    { label:"Check-out",      val: fmtDate(res.checkOut) },
    { label:"Ciudad",         val: res.city },
    { label:"Propiedad",      val: res.provider || res.property },
    { label:"Categoría",      val: res.serviceCategory },
    { label:"Descripción",    val: res.serviceDescription },
    { label:"Concierge Rep",  val: res.conciergeRep || res.salesRep },
    { label:"Status",         val: res.servicesStatus || res.status },
    { label:"Personas",       val: res.pax },
    { label:"Precio Cliente", val: res.precioCOP ? `$${Number(res.precioCOP).toLocaleString("en-US")} ${res.currency||"COP"}` : res.clientTotalUSD ? `$${res.clientTotalUSD} USD` : null },
    { label:"Precio Prov.",   val: res.precioProveedor ? `$${Number(res.precioProveedor).toLocaleString("en-US")}` : null },
    { label:"Deal Source",    val: res.dealSource },
    { label:"Método de pago", val: res.banco },
    { label:"Notas pago",     val: res.paymentNotes || res.paymentMethodNotes },
    { label:"Notas",          val: res.notes || res.reflejo },
  ].filter(f => f.val != null && f.val !== "" && f.val !== "—");

  return (
    <div onClick={onClose} style={{position:"fixed",inset:0,background:"rgba(0,0,0,.45)",zIndex:1000,display:"flex",alignItems:"center",justifyContent:"center",padding:16}}>
      <div onClick={e=>e.stopPropagation()} style={{background:WHT,borderRadius:14,boxShadow:"0 20px 60px rgba(0,0,0,.25)",width:"100%",maxWidth:460,maxHeight:"85vh",overflow:"auto"}}>
        {/* Header */}
        <div style={{padding:"16px 20px 12px",borderBottom:`1px solid ${BRD}`,display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
          <div>
            <div style={{fontWeight:800,fontSize:16,color:DARK,marginBottom:4}}>{res.name||"Cliente"}</div>
            <span style={{fontSize:11,fontWeight:700,padding:"2px 10px",borderRadius:20,background:tc.bg,color:tc.text,border:`1px solid ${tc.border}`}}>
              {res.areaCustomerType||res.type||"—"}
            </span>
          </div>
          <button onClick={onClose} style={{background:"none",border:"none",fontSize:20,cursor:"pointer",color:MUT,lineHeight:1,padding:4}}>×</button>
        </div>
        {/* Body */}
        <div style={{padding:"14px 20px 20px"}}>
          {fields.map(({label,val})=>(
            <div key={label} style={{display:"flex",gap:12,marginBottom:8,fontSize:13,alignItems:"flex-start"}}>
              <span style={{color:MUT,fontSize:11,fontWeight:600,textTransform:"uppercase",letterSpacing:".04em",minWidth:110,flexShrink:0,paddingTop:1}}>{label}</span>
              <span style={{color:DARK,fontWeight:label==="Cliente"?700:400,flex:1,wordBreak:"break-word"}}>{String(val)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function ReservationsCalendar({ rows }) {
  const now = new Date();
  const [year,  setYear]  = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());
  const [calView, setCalView] = useState("mes"); // "mes" | "gantt" | "lista"
  const [selectedRes, setSelectedRes] = useState(null);
  const [expandedDay, setExpandedDay] = useState(null); // day number with expanded events

  const daysInMonth = new Date(year, month+1, 0).getDate();
  const days = Array.from({length:daysInMonth},(_,i)=>i+1);
  const ym   = `${year}-${String(month+1).padStart(2,"0")}`;

  const prev = () => { if(month===0){setMonth(11);setYear(y=>y-1);}else setMonth(m=>m-1); };
  const next = () => { if(month===11){setMonth(0);setYear(y=>y+1);}else setMonth(m=>m+1); };

  const visible = rows.filter(r => {
    const f = (r.fecha || r.checkIn || "")?.slice(0,7);
    return f === ym;
  }).sort((a,b)=>((a.fecha||a.checkIn||"")).localeCompare((b.fecha||b.checkIn||"")));

  const statusDot = s => s==="Confirmed"?"#10b981":s==="Cancelled"?"#f87171":"#fbbf24";

  // All unique area types in visible rows — for legend
  const allTypes = [...new Set(rows.map(r=>r.areaCustomerType||r.type).filter(Boolean))].sort();

  return (
    <div>
      {/* Nav + view toggle */}
      <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:16,flexWrap:"wrap"}}>
        <button onClick={prev} style={{padding:"6px 12px",fontSize:13,background:"transparent",color:DARK,border:`1px solid ${BRD}`,borderRadius:8,cursor:"pointer"}}>‹</button>
        <span style={{fontWeight:700,fontSize:15,color:DARK,minWidth:180,textAlign:"center"}}>{MONTH_NAMES[month]} {year}</span>
        <button onClick={next} style={{padding:"6px 12px",fontSize:13,background:"transparent",color:DARK,border:`1px solid ${BRD}`,borderRadius:8,cursor:"pointer"}}>›</button>
        <div style={{marginLeft:16,display:"flex",background:WHT,border:`1px solid ${BRD}`,borderRadius:8,overflow:"hidden"}}>
          {[["mes","Mes"],["lista","Lista"]].map(([v,l])=>(
            <button key={v} onClick={()=>setCalView(v)}
              style={{padding:"6px 14px",fontSize:11,fontWeight:600,
                background:calView===v?DARK:"transparent",color:calView===v?WHT:MUT,
                border:"none",cursor:"pointer"}}>{l}</button>
          ))}
        </div>
        <span style={{fontSize:12,color:MUT,marginLeft:8}}>{visible.length} reservaciones</span>
      </div>

      {/* Legend by Customer Type */}
      {allTypes.length > 0 && (
        <div style={{display:"flex",gap:10,flexWrap:"wrap",marginBottom:14}}>
          {allTypes.map(t => {
            const tc = typeColor(t);
            return (
              <span key={t} style={{display:"inline-flex",alignItems:"center",gap:5,
                fontSize:11,fontWeight:600,color:tc.text,background:tc.bg,
                border:`1px solid ${tc.border}`,padding:"3px 10px",borderRadius:20}}>
                {t}
              </span>
            );
          })}
        </div>
      )}

      {visible.length===0 && (
        <div style={{color:MUT,fontSize:13,padding:"30px 0",textAlign:"center"}}>
          No hay reservaciones en {MONTH_NAMES[month]} {year}.
        </div>
      )}

      {/* ── Mes view — Gantt bars from check-in to check-out ── */}
      {calView==="mes" && (() => {
        const firstDow = new Date(`${ym}-01T12:00:00`).getDay();
        const totalCells = Math.ceil((firstDow + daysInMonth) / 7) * 7;
        const cells = Array.from({length:totalCells},(_,i)=>{
          const d = i - firstDow + 1;
          return d >= 1 && d <= daysInMonth ? d : null;
        });
        const weeks = [];
        for (let i=0;i<cells.length;i+=7) weeks.push(cells.slice(i,i+7));

        const isSep = r => /reservations?\s*[\/]\s*sales|two travel\s*:/i.test(r.name||"") && !r.fecha && !r.precioCOP;
        // All reservations that overlap with this month (not just visible[])
        const allRows = rows.filter(r => {
          if (isSep(r)) return false;
          const ci = r.fecha||r.checkIn||"";
          const co = r.checkOut||ci;
          const monthStart = `${ym}-01`;
          const monthEnd   = `${ym}-${String(daysInMonth).padStart(2,"0")}`;
          return ci <= monthEnd && (co || ci) >= monthStart;
        });

        return (
          <div style={{background:WHT,border:`1px solid ${BRD}`,borderRadius:12,overflow:"hidden"}}>
            {/* Day headers */}
            <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",background:BG,borderBottom:`2px solid ${BRD}`}}>
              {["Dom","Lun","Mar","Mié","Jue","Vie","Sáb"].map((d,i)=>(
                <div key={d} style={{padding:"8px 0",textAlign:"center",fontSize:10,fontWeight:700,
                  letterSpacing:".06em",textTransform:"uppercase",
                  color:i===0||i===6?"#b0a898":MUT,
                  borderRight:i<6?`1px solid ${BRD}`:undefined}}>
                  {d}
                </div>
              ))}
            </div>
            {weeks.map((weekDays,wi)=>{
              const wFirst = weekDays.find(d=>d!==null);
              const wLast  = [...weekDays].reverse().find(d=>d!==null);
              const wStartISO = `${ym}-${String(wFirst).padStart(2,"0")}`;
              const wEndISO   = `${ym}-${String(wLast).padStart(2,"0")}`;

              // Reservations overlapping this week
              const weekBars = allRows.map(r=>{
                const ci = r.fecha||r.checkIn||"";
                const co = r.checkOut||ci;
                if (!ci) return null;
                // Overlap check
                if (ci > wEndISO || co < wStartISO) return null;
                // Clamp to month boundaries
                const ciDay = ci.startsWith(ym) ? parseInt(ci.slice(-2)) : 1;
                const coDay = co.startsWith(ym) ? parseInt(co.slice(-2)) : daysInMonth;
                // Find col indices in weekDays
                const startCol = weekDays.findIndex(d=>d!==null && d>=ciDay);
                const endCol   = weekDays.reduce((last,d,i)=>d!==null&&d<=coDay?i:last, startCol);
                if (startCol<0||endCol<0) return null;
                const isCheckInWeek = ci.startsWith(ym) && parseInt(ci.slice(-2)) >= wFirst && parseInt(ci.slice(-2)) <= wLast;
                const isCheckOutWeek = co.startsWith(ym) && parseInt(co.slice(-2)) >= wFirst && parseInt(co.slice(-2)) <= wLast;
                // First time this bar appears (check-in week OR first week of month if started before)
                const isFirstAppearance = isCheckInWeek || weekDays.some(d => d === ciDay);
                return { r, startCol, endCol, isCheckInWeek, isCheckOutWeek, isFirstAppearance };
              }).filter(Boolean);

              const BAR_H = 18, BAR_GAP = 2, TOP_OFFSET = 22;
              const minH = TOP_OFFSET + weekBars.length * (BAR_H + BAR_GAP) + 6;

              return (
                <div key={wi} style={{position:"relative",minHeight:Math.max(70,minH),borderBottom:wi<weeks.length-1?`1px solid ${BRD}`:"none"}}>
                  {/* Day cell borders + numbers */}
                  <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",position:"absolute",inset:0,pointerEvents:"none"}}>
                    {weekDays.map((d,di)=>{
                      const isToday=d===now.getDate()&&month===now.getMonth()&&year===now.getFullYear();
                      return (
                        <div key={di} style={{
                          borderRight:di<6?`1px solid ${BRD}`:undefined,
                          background:!d?"rgba(0,0,0,.02)":isToday?"rgba(192,160,98,.08)":"transparent",
                          padding:"4px 6px",
                        }}>
                          {d && <div style={{fontSize:10,fontWeight:isToday?800:400,color:isToday?GOLD:MUT,textAlign:"right"}}>{d}</div>}
                        </div>
                      );
                    })}
                  </div>
                  {/* Gantt bars */}
                  <div style={{position:"absolute",top:TOP_OFFSET,left:0,right:0,bottom:0}}>
                    {weekBars.map(({r,startCol,endCol,isCheckInWeek,isCheckOutWeek,isFirstAppearance},bi)=>{
                      const tc = typeColor(r.areaCustomerType||r.type);
                      const pctLeft  = (startCol/7)*100;
                      const pctWidth = ((endCol-startCol+1)/7)*100;
                      const isCancelled = (r.servicesStatus||r.status)==="Cancelled";
                      const displayName = r.name||r.provider||"?";
                      return (
                        <div key={bi}
                          onClick={()=>setSelectedRes(r)}
                          title={`${r.name||""} · ${fmtDate(r.fecha||r.checkIn)} → ${fmtDate(r.checkOut)} · ${r.servicesStatus||r.status||""}`}
                          style={{
                            position:"absolute",
                            top: bi*(BAR_H+BAR_GAP),
                            left:`calc(${pctLeft}% + 2px)`,
                            width:`calc(${pctWidth}% - 4px)`,
                            height:BAR_H,
                            background:tc.bg,
                            border:`1px solid ${tc.border}`,
                            borderRadius: isCheckInWeek&&isCheckOutWeek?"4px":isCheckInWeek?"4px 0 0 4px":isCheckOutWeek?"0 4px 4px 0":"0",
                            fontSize:10,fontWeight:700,color:tc.text,
                            padding:"0 5px",
                            overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",
                            cursor:"pointer",
                            opacity:isCancelled?.4:1,
                            lineHeight:`${BAR_H}px`,
                            boxSizing:"border-box",
                          }}>
                          {displayName}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        );
      })()}

      {/* ── Lista view ── */}
      {calView==="lista" && visible.length>0 && (
        <div style={{background:WHT,border:`1px solid ${BRD}`,borderRadius:12,overflow:"hidden"}}>
          <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
            <thead>
              <tr style={{background:BG}}>
                {["","Cliente","Tipo","Fecha","Provider","Categoría","Concierge","Status","Precio COP"].map(h=>(
                  <th key={h} style={{padding:"9px 12px",textAlign:"left",fontWeight:600,
                    color:DARK,fontSize:11,borderBottom:`1px solid ${BRD}`,whiteSpace:"nowrap"}}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((r,i)=>{
                const tc = typeColor(r.areaCustomerType||r.type);
                const st = r.servicesStatus||r.status||"";
                return (
                  <tr key={i} onClick={()=>setSelectedRes(r)} style={{borderBottom:`1px solid rgba(26,24,20,.05)`,
                    background:i%2===0?"transparent":"rgba(247,244,239,.4)",cursor:"pointer"}}>
                    <td style={{padding:"0 0 0 4px",width:4}}>
                      <div style={{width:4,height:"100%",minHeight:38,background:tc.border,borderRadius:2}}/>
                    </td>
                    <td style={{padding:"8px 12px",fontWeight:600,color:DARK}}>{r.name||"—"}</td>
                    <td style={{padding:"8px 12px"}}>
                      {(r.areaCustomerType||r.type) ? (
                        <span style={{fontSize:10,fontWeight:700,padding:"2px 8px",borderRadius:20,
                          background:tc.bg,color:tc.text,border:`1px solid ${tc.border}`}}>
                          {r.areaCustomerType||r.type}
                        </span>
                      ) : <span style={{color:"#d1d5db",fontSize:11}}>—</span>}
                    </td>
                    <td style={{padding:"8px 12px",color:MUT,whiteSpace:"nowrap"}}>{fmtDate(r.fecha||r.checkIn)}</td>
                    <td style={{padding:"8px 12px",color:MUT}}>{r.provider||r.property||"—"}</td>
                    <td style={{padding:"8px 12px",color:MUT}}>{r.serviceCategory||"—"}</td>
                    <td style={{padding:"8px 12px",color:MUT}}>{r.conciergeRep||r.salesRep||"—"}</td>
                    <td style={{padding:"8px 12px"}}>
                      <span style={{display:"inline-flex",alignItems:"center",gap:5,fontSize:11,fontWeight:600,
                        color:st==="Confirmed"?"#065f46":st==="Cancelled"?"#991b1b":"#92400e",
                        background:st==="Confirmed"?"#d1fae5":st==="Cancelled"?"#fee2e2":"#fef3c7",
                        padding:"2px 8px",borderRadius:20}}>
                        <span style={{width:6,height:6,borderRadius:"50%",background:statusDot(st),display:"inline-block"}}/>
                        {st||"—"}
                      </span>
                    </td>
                    <td style={{padding:"8px 12px",textAlign:"right",fontWeight:700,color:DARK,fontVariantNumeric:"tabular-nums"}}>
                      {r.precioCOP ? `$${(parseFloat(r.precioCOP)||0).toLocaleString("es-CO")}` : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr style={{background:BG,borderTop:`2px solid ${BRD}`}}>
                <td colSpan={8} style={{padding:"9px 12px",fontSize:11,fontWeight:600,color:MUT}}>
                  TOTAL MES · {visible.filter(r=>(r.servicesStatus||r.status)==="Confirmed").length} confirmadas
                </td>
                <td style={{padding:"9px 12px",textAlign:"right",fontWeight:700,color:DARK,fontVariantNumeric:"tabular-nums"}}>
                  ${visible.filter(r=>(r.servicesStatus||r.status)==="Confirmed")
                    .reduce((s,r)=>s+(parseFloat(r.precioCOP)||0),0)
                    .toLocaleString("es-CO")}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {/* Reservation detail modal */}
      <ResDetailModal res={selectedRes} onClose={()=>setSelectedRes(null)} />
    </div>
  );
}

// ── Dashboard (Monday-style reports) ─────────────────────────────────────────
const REP_COLORS = ["#6366f1","#10b981","#f59e0b","#ef4444","#8b5cf6","#06b6d4","#f97316","#ec4899"];

function ReservationsDashboard({ rows }) {
  const thisYear = new Date().getFullYear();

  // normalize legacy rows
  const data = rows.map(normalizeRow);
  const confirmed = data.filter(r=>(r.servicesStatus||r.status)==="Confirmed");
  const pending   = data.filter(r=>(r.servicesStatus||r.status)==="Pending");
  const cancelled = data.filter(r=>(r.servicesStatus||r.status)==="Cancelled");

  const totalRev    = confirmed.reduce((s,r)=>s+(parseFloat(r.precioCOP)||0),0);
  const totalProv   = confirmed.reduce((s,r)=>s+(parseFloat(r.precioProveedor)||0),0);
  const grossProfit = totalRev - totalProv;
  const totalComm   = confirmed.reduce((s,r)=>s+(parseFloat(r.totalCommission)||0),0);
  const netProfit   = grossProfit - totalComm;

  // By service category: precioCOP + gananciaBruta
  const byCat = {};
  confirmed.forEach(r=>{
    const k = r.serviceCategory || "Otro";
    if(!byCat[k]) byCat[k]={rev:0,gp:0,cnt:0};
    byCat[k].rev += parseFloat(r.precioCOP)||0;
    byCat[k].gp  += (parseFloat(r.precioCOP)||0)-(parseFloat(r.precioProveedor)||0);
    byCat[k].cnt++;
  });
  const catEntries = Object.entries(byCat).sort((a,b)=>b[1].rev-a[1].rev);
  const maxCatRev  = Math.max(1,...catEntries.map(([,{rev}])=>rev));

  // By client: count of services
  const byClient = {};
  data.forEach(r=>{
    const k = r.name || "Sin nombre";
    byClient[k] = (byClient[k]||0)+1;
  });
  const clientEntries = Object.entries(byClient).sort((a,b)=>b[1]-a[1]).slice(0,10);
  const maxClientCnt  = Math.max(1,...clientEntries.map(([,v])=>v));

  // By client + category: gross profit
  const byClientCat = {};
  confirmed.forEach(r=>{
    const c = r.name||"Sin nombre";
    const k = r.serviceCategory||"Otro";
    if(!byClientCat[c]) byClientCat[c]={};
    byClientCat[c][k] = (byClientCat[c][k]||0) + (parseFloat(r.precioCOP)||0)-(parseFloat(r.precioProveedor)||0);
  });
  const topClients = Object.entries(byClientCat)
    .map(([name,cats])=>({name, total:Object.values(cats).reduce((s,v)=>s+v,0), cats}))
    .sort((a,b)=>b.total-a.total).slice(0,8);
  const allCats = [...new Set(confirmed.map(r=>r.serviceCategory||"Otro"))].sort();
  const CAT_COLORS = ["#6366f1","#10b981","#f59e0b","#ef4444","#8b5cf6","#06b6d4","#f97316","#ec4899"];
  const catColorMap = Object.fromEntries(allCats.map((c,i)=>[c,CAT_COLORS[i%CAT_COLORS.length]]));

  const Card = ({children,style={}}) => (
    <div style={{background:WHT,border:`1px solid ${BRD}`,borderRadius:14,padding:22,...style}}>
      {children}
    </div>
  );
  const CardTitle = ({children}) => (
    <div style={{fontWeight:700,fontSize:12,color:MUT,letterSpacing:.5,
      textTransform:"uppercase",marginBottom:16}}>{children}</div>
  );

  const fmtCOP = v => `$${Math.round(v).toLocaleString("es-CO")}`;

  return (
    <div style={{display:"grid",gap:16}}>
      {/* Row 1: KPIs */}
      <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:12}}>
        {[
          {label:"Revenue Total (COP)",  val:fmtCOP(totalRev),    sub:`${confirmed.length} servicios confirmados`, color:"#059669", bg:"#d1fae5"},
          {label:"Ganancia Bruta",       val:fmtCOP(grossProfit), sub:`${totalRev?Math.round(grossProfit/totalRev*100):0}% margen`,  color:GOLD,    bg:"#fef3c7"},
          {label:"Net Profit",           val:fmtCOP(netProfit),   sub:`Comisiones: ${fmtCOP(totalComm)}`,          color:"#6366f1", bg:"#ede9fe"},
          {label:"# Servicios",          val:data.length,         sub:`${pending.length} pendientes · ${cancelled.length} cancelados`, color:"#0ea5e9", bg:"#e0f2fe"},
        ].map(({label,val,sub,color,bg})=>(
          <Card key={label} style={{borderTop:`4px solid ${color}`}}>
            <div style={{fontSize:11,fontWeight:600,color:MUT,textTransform:"uppercase",letterSpacing:.4,marginBottom:8}}>{label}</div>
            <div style={{fontSize:22,fontWeight:800,color:DARK,lineHeight:1,marginBottom:6,fontVariantNumeric:"tabular-nums"}}>{val}</div>
            <div style={{fontSize:11,color:MUT}}>{sub}</div>
          </Card>
        ))}
      </div>

      {/* Row 2: Revenue vs Gross Profit by Service Category */}
      <Card>
        <CardTitle>Revenue vs. Ganancia Bruta por Categoría</CardTitle>
        {catEntries.length===0
          ? <div style={{color:MUT,fontSize:12}}>Sin datos de categoría de servicio</div>
          : (
            <>
              <div style={{display:"flex",gap:16,marginBottom:12}}>
                <span style={{display:"inline-flex",alignItems:"center",gap:5,fontSize:11,color:MUT}}>
                  <span style={{width:12,height:12,background:GOLD,borderRadius:2,display:"inline-block"}}/>Precio Cliente
                </span>
                <span style={{display:"inline-flex",alignItems:"center",gap:5,fontSize:11,color:MUT}}>
                  <span style={{width:12,height:12,background:"#6366f1",borderRadius:2,display:"inline-block"}}/>Ganancia Bruta
                </span>
              </div>
              <div style={{overflowX:"auto"}}>
                <div style={{display:"flex",gap:12,alignItems:"flex-end",minWidth:catEntries.length*80,paddingBottom:4}}>
                  {catEntries.map(([cat,{rev,gp,cnt}])=>{
                    const revH = Math.max(4,rev/maxCatRev*140);
                    const gpH  = Math.max(4,Math.max(0,gp)/maxCatRev*140);
                    return (
                      <div key={cat} style={{display:"flex",flexDirection:"column",alignItems:"center",gap:4,flex:"1 0 70px",minWidth:70}}>
                        <div style={{fontSize:9,fontWeight:700,color:DARK,textAlign:"center",lineHeight:1.2,marginBottom:2}}>
                          {fmtCOP(rev/1000>=1?rev/1000:rev)}{rev/1000>=1?"k":""}
                        </div>
                        <div style={{display:"flex",alignItems:"flex-end",gap:2,height:140}}>
                          <div style={{width:18,background:GOLD,borderRadius:"4px 4px 0 0",height:revH,transition:"height .3s"}}/>
                          <div style={{width:18,background:"#6366f1",borderRadius:"4px 4px 0 0",height:gpH,transition:"height .3s"}}/>
                        </div>
                        <div style={{fontSize:9,color:MUT,textAlign:"center",lineHeight:1.3,maxWidth:68,wordBreak:"break-word"}}>{cat}</div>
                        <div style={{fontSize:9,color:MUT,opacity:.7}}>{cnt}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )
        }
      </Card>

      {/* Row 3: Services by client + Status breakdown */}
      <div style={{display:"grid",gridTemplateColumns:"2fr 1fr",gap:16}}>
        {/* Services sold by client */}
        <Card>
          <CardTitle>Servicios por Cliente</CardTitle>
          {clientEntries.length===0
            ? <div style={{fontSize:12,color:MUT}}>Sin datos</div>
            : (
              <div style={{display:"flex",flexDirection:"column",gap:8}}>
                {clientEntries.map(([name,cnt],i)=>(
                  <div key={name}>
                    <div style={{display:"flex",justifyContent:"space-between",marginBottom:3}}>
                      <span style={{fontSize:11,color:DARK,fontWeight:600,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",maxWidth:"70%"}}>{name}</span>
                      <span style={{fontSize:11,fontWeight:700,color:DARK}}>{cnt}</span>
                    </div>
                    <div style={{height:8,background:"rgba(0,0,0,.05)",borderRadius:4,overflow:"hidden"}}>
                      <div style={{width:`${cnt/maxClientCnt*100}%`,height:"100%",background:REP_COLORS[i%REP_COLORS.length],borderRadius:4}}/>
                    </div>
                  </div>
                ))}
              </div>
            )
          }
        </Card>

        {/* Status breakdown */}
        <Card>
          <CardTitle>Estado de Servicios</CardTitle>
          <div style={{display:"flex",flexDirection:"column",gap:10}}>
            {[
              {label:"Confirmed", count:confirmed.length, color:"#10b981"},
              {label:"Pending",   count:pending.length,   color:"#fbbf24"},
              {label:"Cancelled", count:cancelled.length, color:"#f87171"},
            ].map(({label,count,color})=>{
              const pct = data.length ? Math.round(count/data.length*100) : 0;
              return (
                <div key={label}>
                  <div style={{display:"flex",justifyContent:"space-between",marginBottom:4}}>
                    <span style={{fontSize:12,color:MUT}}>{label}</span>
                    <span style={{fontSize:12,fontWeight:700,color:DARK}}>{count} <span style={{color:MUT,fontWeight:400}}>({pct}%)</span></span>
                  </div>
                  <div style={{height:10,background:"rgba(0,0,0,.06)",borderRadius:6,overflow:"hidden"}}>
                    <div style={{width:`${pct}%`,height:"100%",background:color,borderRadius:6}}/>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      {/* Row 4: Gross Profit by Client by Category */}
      <Card>
        <CardTitle>Ganancia Bruta por Cliente · por Categoría</CardTitle>
        {topClients.length===0
          ? <div style={{fontSize:12,color:MUT}}>Sin datos confirmados con precio proveedor</div>
          : (
            <>
              {/* Category legend */}
              <div style={{display:"flex",flexWrap:"wrap",gap:8,marginBottom:14}}>
                {allCats.map(c=>(
                  <span key={c} style={{display:"inline-flex",alignItems:"center",gap:4,fontSize:10,color:MUT}}>
                    <span style={{width:10,height:10,background:catColorMap[c],borderRadius:2,display:"inline-block",flexShrink:0}}/>
                    {c}
                  </span>
                ))}
              </div>
              <div style={{display:"flex",flexDirection:"column",gap:10}}>
                {topClients.map(({name,total,cats})=>{
                  const maxGP = Math.max(1,...topClients.map(c=>c.total));
                  return (
                    <div key={name}>
                      <div style={{display:"flex",justifyContent:"space-between",marginBottom:4}}>
                        <span style={{fontSize:11,fontWeight:600,color:DARK,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",maxWidth:"60%"}}>{name}</span>
                        <span style={{fontSize:11,fontWeight:700,color:DARK,fontVariantNumeric:"tabular-nums"}}>{fmtCOP(total)}</span>
                      </div>
                      <div style={{height:14,background:"rgba(0,0,0,.04)",borderRadius:4,overflow:"hidden",display:"flex"}}>
                        {Object.entries(cats).sort((a,b)=>b[1]-a[1]).map(([cat,gp])=>(
                          <div key={cat} title={`${cat}: ${fmtCOP(gp)}`}
                            style={{width:`${Math.max(0,gp)/maxGP*100}%`,height:"100%",
                              background:catColorMap[cat]||"#94a3b8",flexShrink:0}}/>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )
        }
      </Card>
    </div>
  );
}

export function FinanceReservaciones({ currentUser }) {
  const [rows,       setRows]       = useState([]);
  const [loading,    setLoading]    = useState(true);
  const [saving,     setSaving]     = useState(false);
  const [saved,      setSaved]      = useState(false);
  const [isDirty,    setIsDirty]    = useState(false);
  const [err,        setErr]        = useState("");
  const [view,       setView]       = useState("tabla");
  const [search,     setSearch]     = useState("");
  const [typeF,      setTypeF]      = useState("all");
  const [repF,       setRepF]       = useState("all");
  const [statusF,    setStatusF]    = useState("all");
  const [monthF,     setMonthF]     = useState(() => new URLSearchParams(window.location.search).get("month") || "all");
  const [dateFrom,   setDateFrom]   = useState("");
  const [dateTo,     setDateTo]     = useState("");
  const [slackOnly,  setSlackOnly]  = useState(false);
  const [sortCol,    setSortCol]    = useState("createdAt");
  const [sortDir,    setSortDir]    = useState(-1);
  const [ownerNames, setOwnerNames] = useState({});
  const [syncing,    setSyncing]    = useState(false);
  const [syncMsg,    setSyncMsg]    = useState("");
  const [qbStatus,   setQbStatus]   = useState(null); // null=unchecked, true=connected, false=not
  const [qbRows,     setQbRows]     = useState({}); // rowIdx → "loading"|"ok:N"|"err:msg"
  const [providerF,  setProviderF]  = useState("all");
  const [sourceF,    setSourceF]    = useState("all");
  const [bucketTab,  setBucketTab]  = useState("all"); // "all" | "concierge" | "checkin"
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  const load = useCallback(async () => {
    setLoading(true); setErr(""); setIsDirty(false);
    try { setRows((await loadReservations()).map(normalizeRow)); }
    catch(e) { setErr("Error cargando: "+e.message); }
    setLoading(false);
  }, []);
  useEffect(()=>{load();},[load]);

  // Live refresh — poll Supabase every 60 s so new Slack reservations appear automatically
  useEffect(()=>{
    const t = setInterval(()=>{ load(); }, 60_000);
    return ()=>clearInterval(t);
  },[load]);

  // Resolve HubSpot owner IDs → names
  useEffect(() => {
    fetch("/api/hubspot", { method:"POST", headers:{"Content-Type":"application/json"},
      body: JSON.stringify({ action:"get_owners", data:{} }) })
      .then(r=>r.json())
      .then(d=>{ const m={}; (d.owners||[]).forEach(o=>{m[String(o.id)]=o.name;}); setOwnerNames(m); })
      .catch(()=>{});
  }, []);

  // Warn on tab close when there are unsaved changes
  useEffect(()=>{
    const handler = e => { if(isDirty){ e.preventDefault(); e.returnValue=""; } };
    window.addEventListener("beforeunload", handler);
    return ()=>window.removeEventListener("beforeunload", handler);
  },[isDirty]);

  // Check QB connection status on mount
  useEffect(()=>{
    fetch("/api/quickbooks", { method:"POST", headers:{"Content-Type":"application/json"},
      body: JSON.stringify({ action:"status" }) })
      .then(r=>r.json())
      .then(d=>setQbStatus(d.connected===true))
      .catch(()=>setQbStatus(false));
  },[]);

  const syncSlack = async () => {
    if (isDirty && !confirm("Hay cambios sin guardar. ¿Continuar y perderlos?")) return;
    setSyncing(true); setSyncMsg(""); setErr("");
    try {
      const r = await fetch("/api/slack-sync");
      const d = await r.json();
      if (!r.ok) throw new Error(d.error||"Sync falló");
      setSyncMsg(`✓ ${d.count} reservas (${d.added} nuevas de Slack; ${d.skipped} ya existían; ${d.unparsed} sin parsear)`);
      await load();
      setTimeout(()=>setSyncMsg(""), 6000);
    } catch(e) { setErr("Sync error: "+e.message); }
    setSyncing(false);
  };

  const clearAll = () => {
    if (!confirm(`¿Borrar las ${rows.length} reservas? Esto no se puede deshacer hasta que sincronices de nuevo.`)) return;
    setRows([]); setIsDirty(true);
  };

  const createQbEstimate = async (rowIdx, r) => {
    setQbRows(p=>({...p,[rowIdx]:"loading"}));
    try {
      const qbItem = r.serviceDescription || r.serviceCategory || "Concierge Service";
      const items = [{
        description: [r.serviceDescription, r.provider, r.city].filter(Boolean).join(" — "),
        qty: parseFloat(r.qty)||1,
        unitPrice: parseFloat(r.clientTotalUSD||r.precioCOP)||0,
        qbCode: qbItem,
      }];
      const res = await fetch("/api/quickbooks", { method:"POST",
        headers:{"Content-Type":"application/json"},
        body: JSON.stringify({ action:"create_estimate", customerName:r.name||"Cliente",
          customerEmail:r.guestEmail||"", items, currency:r.currency||"USD",
          conciergeRep: r.conciergeRep||r.salesRep||"",
          salesRep:     r.salesRep||r.conciergeRep||"",
          ourPrice:     r.precioProveedor||"",
          source:       r.dealSource||"",
          checkIn:      r.fecha||"",
          checkOut:     r.checkOut||"",
          vendorName:   r.provider||"",
          memo:`Check-in: ${r.fecha||"—"} · Rep: ${r.conciergeRep||r.salesRep||"—"}` }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error||"QB error");
      setQbRows(p=>({...p,[rowIdx]:`ok:${d.estimateNum||d.estimateId}`}));
      window.open(d.qbUrl,"_blank");
    } catch(e) {
      setQbRows(p=>({...p,[rowIdx]:`err:${e.message.slice(0,60)}`}));
    }
  };

  const handleSave = async () => {
    setSaving(true); setErr("");
    try {
      await saveReservations(rowsRef.current);
      setIsDirty(false);
      setSaved(true);
      setTimeout(()=>setSaved(false), 2500);
    } catch(e) { setErr("Error guardando: "+e.message); }
    setSaving(false);
  };

  // All mutations only update local state and mark dirty
  const patchRow = useCallback((rowIdx, field, val) => {
    setRows(prev => prev.map((r,i) => i===rowIdx ? {...r,[field]:val} : r));
    setIsDirty(true);
  }, []);

  const addRow = () => {
    const code = "RES-" + Date.now().toString(36).toUpperCase().slice(-6);
    const blank = {
      resCode: code,
      name:"", conciergeRep:currentUser?.name||"", logisticRep:"", dealSource:"", areaCustomerType:"Concierge",
      fecha:monthF!=="all"?monthF+"-01":new Date().toISOString().slice(0,10), checkOut:"", fechaConfirmacion:"", provider:"", serviceCategory:"", city:"",
      serviceDescription:"", qty:"", hora:"", precioCOP:"", tax:"", precioProveedor:"",
      consumos:"", clientTotalUSD:"", banco:"", currency:"COP", hasCommission:"",
      commissionPct:"", totalCommission:"", servicesStatus:"Pending", reflejo:"",
      itinerarioLink:"",
    };
    setRows(prev => [blank, ...prev]);
    setIsDirty(true);
  };

  const deleteRow = (idx) => {
    if (!confirm("¿Eliminar esta fila?")) return;
    setRows(prev => prev.filter((_,i)=>i!==idx));
    setIsDirty(true);
  };

  const confirmRow = useCallback(async (rowIdx) => {
    const today = new Date().toISOString().slice(0,10);
    const updated = rowsRef.current.map((r,i) =>
      i===rowIdx ? {...r, needsReview:false, servicesStatus:"Confirmed"} : r
    );
    setRows(updated);
    setErr("");
    try {
      await saveReservations(updated);
      setSaved(true); setIsDirty(false);
      setTimeout(()=>setSaved(false), 2500);
    } catch(e) { setErr("Error confirmando: "+e.message); setIsDirty(true); }
  }, []);

  // Emails of clients who have at least one "concierge" reservation (overrides check-in bucket)
  const conciergeEmails = useMemo(() => {
    const s = new Set();
    rows.forEach(r => {
      if (getBucket(r) === "concierge" && r.guestEmail) s.add((r.guestEmail||"").toLowerCase().trim());
    });
    return s;
  }, [rows]);

  const getEffectiveBucket = (r) => {
    const email = (r.guestEmail || "").toLowerCase().trim();
    if (email && conciergeEmails.has(email)) return "concierge";
    return getBucket(r);
  };

  const repOpts      = [...new Set(rows.map(r=>r.conciergeRep||r.salesRep).filter(Boolean))].sort();
  const typeOpts     = [...new Set([...AREA_TYPE_OPTS, ...rows.map(r=>r.areaCustomerType||r.type).filter(Boolean)])].filter(Boolean).sort();
  const providerOpts = [...new Set(rows.map(r=>r.provider||r.property).filter(Boolean))].sort();
  const sourceOpts   = [...new Set(rows.map(r=>r.dealSource).filter(Boolean))].sort();
  const prevMonthYM  = (() => { const d=new Date(); d.setMonth(d.getMonth()-1); return d.toISOString().slice(0,7); })();
  const cellOpts = {
    conciergeRep: repOpts,
    areaCustomerType: AREA_TYPE_OPTS.filter(Boolean),
    serviceCategory: SERVICE_CAT_OPTS,
    banco: BANCO_OPTS,
    currency: CURRENCY_OPTS,
    hasCommission: COMMISSION_OPTS.filter(Boolean),
  };
  const resolveSalesRep = v => (v && ownerNames[String(v)]) ? ownerNames[String(v)] : (v||"—");

  // Month list: by fecha/checkIn when sorted by date, by createdAt when sorted by recientes.
  // Fall back to createdAt when fecha is empty so undated rows still appear in the month they were added.
  const rowMonth = r => sortCol==="createdAt"
    ? (r.createdAt||"").slice(0,7)
    : ((r.fecha||r.checkIn||"").slice(0,7) || (r.createdAt||"").slice(0,7));
  const months = ["all",...[...new Set(rows.map(r=>rowMonth(r)).filter(Boolean))].sort().reverse()];

  // Monday.com group-separator rows — no real client data
  const isSeparator = r => /reservations?\s*[\/]\s*sales|two travel\s*:/i.test(r.name||"") && !r.fecha && !r.precioCOP;

  const filteredIdxs = rows.reduce((acc,r,i)=>{
    if (isSeparator(r)) return acc;
    if (slackOnly && !(r._source||"").startsWith("slack")) return acc;
    if (bucketTab !== "all" && getEffectiveBucket(r) !== bucketTab) return acc;
    const st = r.servicesStatus||r.status||"";
    if (statusF==="hs_pending") { if (!r.needsReview) return acc; }
    else if (statusF!=="all" && st!==statusF) return acc;
    const tp = r.areaCustomerType||r.type||"";
    if (typeF!=="all"   && tp!==typeF)   return acc;
    const rep = r.conciergeRep||r.salesRep||"";
    if (repF!=="all"    && rep!==repF)   return acc;
    const prov = r.provider||r.property||"";
    if (providerF!=="all" && prov!==providerF) return acc;
    const src = r.dealSource||"";
    if (sourceF!=="all" && src!==sourceF) return acc;
    const fecha = r.fecha||r.checkIn||"";
    if (monthF!=="all"  && rowMonth(r)!==monthF) return acc;
    if (dateFrom && fecha && fecha < dateFrom) return acc;
    if (dateTo   && fecha && fecha > dateTo)   return acc;
    if (search) {
      const q=search.toLowerCase();
      if (!(r.name||"").toLowerCase().includes(q) &&
          !(rep).toLowerCase().includes(q) &&
          !(tp).toLowerCase().includes(q) &&
          !(r.provider||r.property||"").toLowerCase().includes(q) &&
          !(r.serviceCategory||"").toLowerCase().includes(q) &&
          !(r.city||"").toLowerCase().includes(q)) return acc;
    }
    acc.push(i);
    return acc;
  },[]);

  const sorted = [...filteredIdxs].sort((ai,bi)=>{
    const a=rows[ai][sortCol]??"", b=rows[bi][sortCol]??"";
    if (!a && b) return 1; if (a && !b) return -1;
    return a<b?-sortDir:a>b?sortDir:0;
  });

  const confirmed    = sorted.filter(i=>(rows[i].servicesStatus||rows[i].status)==="Confirmed");
  const totalRev     = confirmed.reduce((s,i)=>s+(parseFloat(rows[i].precioCOP)||0),0);
  const totalProv    = confirmed.reduce((s,i)=>s+(parseFloat(rows[i].precioProveedor)||0),0);
  const totalGP      = totalRev - totalProv;
  const totalComm    = confirmed.reduce((s,i)=>s+(parseFloat(rows[i].totalCommission)||0),0);

  const thStyle = (col) => ({
    padding:"10px 12px", textAlign:"left", fontWeight:600, color: sortCol===col ? "#2563eb" : "#64748b", whiteSpace:"nowrap",
    fontSize:11, cursor:"pointer", userSelect:"none", position:"sticky", top:0, zIndex:1,
    background: sortCol===col ? "#eff6ff" : "#f8fafc",
    borderBottom:`2px solid ${sortCol===col ? "#bfdbfe" : "#e2e8f0"}`,
    transition:"color .15s,background .15s",
  });
  const sortBy = (col) => { if(sortCol===col) setSortDir(d=>-d); else { setSortCol(col); setSortDir(1); } };

  // Group by service month for table view (skip grouping when sorted by recientes)
  const now48hIso = new Date(Date.now() - 48*3600*1000).toISOString();
  const groups = [];
  if (sortCol === "createdAt") {
    // Flat list — no month groups
    if (sorted.length > 0) groups.push({ mk: null, idxs: sorted });
  } else {
    let curMk = null;
    sorted.forEach(rowIdx => {
      const mk = rowMonth(rows[rowIdx]);
      if (mk !== curMk) { curMk = mk; groups.push({mk, idxs:[]}); }
      groups[groups.length-1].idxs.push(rowIdx);
    });
  }

  const TabBtn = ({label,k}) => (
    <button onClick={()=>setView(k)}
      style={{padding:"7px 18px",fontSize:12,fontWeight:600,
        background:view===k?DARK:"transparent",color:view===k?WHT:MUT,
        border:`1px solid ${BRD}`,borderRadius:8,cursor:"pointer"}}>
      {label}
    </button>
  );

  const filteredRows = sorted.map(i => rows[i]);

  // Calendar gets all rows matching current filters EXCEPT the month filter,
  // so navigating to any month shows its reservations regardless of monthF.
  const calendarRows = rows.filter(r => {
    if (isSeparator(r)) return false;
    if (slackOnly && !(r._source||"").startsWith("slack")) return false;
    const st = r.servicesStatus||r.status||"";
    if (statusF==="hs_pending") { if (!r.needsReview) return false; }
    else if (statusF!=="all" && st!==statusF) return false;
    const tp = r.areaCustomerType||r.type||"";
    if (typeF!=="all" && tp!==typeF) return false;
    const rep = r.conciergeRep||r.salesRep||"";
    if (repF!=="all" && rep!==repF) return false;
    const prov = r.provider||r.property||"";
    if (providerF!=="all" && prov!==providerF) return false;
    const src = r.dealSource||"";
    if (sourceF!=="all" && src!==sourceF) return false;
    const fecha = r.fecha||r.checkIn||"";
    if (dateFrom && fecha && fecha < dateFrom) return false;
    if (dateTo   && fecha && fecha > dateTo)   return false;
    if (search) {
      const q=search.toLowerCase();
      if (!(r.name||"").toLowerCase().includes(q) &&
          !(rep).toLowerCase().includes(q) &&
          !(tp).toLowerCase().includes(q) &&
          !(r.provider||r.property||"").toLowerCase().includes(q) &&
          !(r.serviceCategory||"").toLowerCase().includes(q) &&
          !(r.city||"").toLowerCase().includes(q)) return false;
    }
    return true;
  });

  return (
    <Shell title="Planner" subtitle={`${sorted.length} de ${rows.length} registros`}>
      {err&&<Err msg={err} onRetry={load} />}
      {/* Bad-date warning */}
      {(() => {
        const badRows = rows.filter(r=>{ const y=parseInt((r.fecha||r.checkIn||"").slice(0,4)); return y>new Date().getFullYear()+5; });
        if(!badRows.length) return null;
        return (
          <div style={{background:"#fff7ed",border:"1px solid #fed7aa",borderRadius:10,padding:"10px 14px",
            marginBottom:14,fontSize:12,color:"#9a3412",display:"flex",gap:10,alignItems:"center"}}>
            ⚠️ <strong>{badRows.length} fila{badRows.length!==1?"s":""} con año sospechoso</strong>
            {" "}({badRows.map(r=>r.name||"?").slice(0,3).join(", ")}{badRows.length>3?", …":""}).
            {" "}Busca y corrige la fecha en la tabla.
          </div>
        );
      })()}

      {/* Tabs + Save */}
      <div style={{display:"flex",gap:8,marginBottom:16,alignItems:"center",flexWrap:"wrap"}}>
        <TabBtn label="Tabla" k="tabla"/>
        <TabBtn label="Calendario" k="calendario"/>
        <TabBtn label="Dashboard" k="dashboard"/>
        {/* Bucket toggle — Concierge vs Check-in */}
        <div style={{marginLeft:12,display:"flex",background:"#f8fafc",border:`1px solid ${BRD}`,borderRadius:8,overflow:"hidden",gap:0}}>
          {[
            { k:"all",        label:"Todos",       color:"#374151" },
            { k:"concierge",  label:"🏠 Concierge", color:"#065f46" },
            { k:"checkin",    label:"🔑 Check-in",  color:"#1e3a8a" },
          ].map(({k,label,color})=>(
            <button key={k} onClick={()=>setBucketTab(k)}
              style={{padding:"6px 14px",fontSize:11,fontWeight:700,border:"none",cursor:"pointer",
                background:bucketTab===k?(k==="concierge"?"#d1fae5":k==="checkin"?"#dbeafe":"#1a1814"):"transparent",
                color:bucketTab===k?(k==="concierge"?"#065f46":k==="checkin"?"#1e40af":WHT):MUT,
                transition:"all .15s"}}>{label}</button>
          ))}
        </div>
        <div style={{marginLeft:"auto",display:"flex",alignItems:"center",gap:10}}>
          {saved && <span style={{fontSize:12,color:"#059669",fontWeight:600}}>✓ Guardado</span>}
          {isDirty && !saving && <span style={{fontSize:11,color:GOLD}}>Cambios sin guardar</span>}
          <button onClick={()=>{
            const cols = ALL_COLS.filter(c=>!["resCode","gananciaBruta","margen","totalCommission","reflejo","itinerarioLink","createdAt"].includes(c.key));
            const hdr = cols.map(c=>`<th>${c.label}</th>`).join("");
            const bodyRows = filteredRows.map(r=>`<tr>${cols.map(c=>{
              const v = c.key==="conciergeRep"?(r.conciergeRep||""):((r[c.key]??""));
              return `<td>${v}</td>`;
            }).join("")}</tr>`).join("");
            const html=`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Reservas Two Travel</title>
              <style>body{font-family:Arial,sans-serif;font-size:11px;margin:16px}
              h2{font-size:14px;margin-bottom:8px}
              table{border-collapse:collapse;width:100%}
              th,td{border:1px solid #ccc;padding:4px 6px;text-align:left;white-space:nowrap}
              th{background:#1a1814;color:#fff;font-size:10px;text-transform:uppercase}
              tr:nth-child(even){background:#f9f8f6}
              @media print{body{margin:0}}</style></head>
              <body><h2>Reservas Two Travel — ${new Date().toLocaleDateString("es-CO")}</h2>
              <table><thead><tr>${hdr}</tr></thead><tbody>${bodyRows}</tbody></table>
              <script>window.onload=()=>{window.print();}</script></body></html>`;
            const w=window.open("","_blank");
            w.document.write(html); w.document.close();
          }}
            title="Descargar / imprimir reservas como PDF"
            style={{padding:"8px 12px",fontSize:13,fontWeight:700,border:`1px solid ${BRD}`,borderRadius:8,
              background:WHT,color:DARK,cursor:"pointer",whiteSpace:"nowrap"}}>
            📥 PDF
          </button>
          <button onClick={load} disabled={loading||isDirty}
            title={isDirty?"Guarda primero los cambios":"Recargar datos desde Supabase"}
            style={{padding:"8px 12px",fontSize:13,fontWeight:700,border:`1px solid ${BRD}`,borderRadius:8,
              background:WHT,color:isDirty?MUT:DARK,cursor:isDirty?"not-allowed":"pointer"}}>
            {loading?"⏳":"🔄"}
          </button>
          <button onClick={handleSave} disabled={saving||(!isDirty&&!saved)}
            style={{padding:"8px 20px",fontSize:13,fontWeight:700,whiteSpace:"nowrap",border:"none",borderRadius:8,
              cursor:isDirty||saving?"pointer":"default",transition:"background .2s",
              background:saving?MUT:isDirty?"#059669":saved?"#d1fae5":"#e5e7eb",
              color:saving||isDirty?WHT:saved?"#065f46":"#9ca3af"}}>
            {saving?"Guardando…":saved?"✓ Guardado":isDirty?"💾 Guardar cambios":"Sin cambios"}
          </button>
        </div>
      </div>

      {/* Shared filter bar */}
      <div style={{display:"flex",flexWrap:"wrap",gap:8,marginBottom:16,alignItems:"center",
        background:WHT,border:`1px solid ${BRD}`,borderRadius:10,padding:"10px 12px"}}>
        {view==="tabla" && (
          <button onClick={addRow}
            style={{padding:"7px 14px",fontSize:12,fontWeight:600,background:GOLD,color:WHT,
              border:"none",borderRadius:8,cursor:"pointer",whiteSpace:"nowrap"}}>
            + Nueva fila
          </button>
        )}
        <button onClick={syncSlack} disabled={syncing}
          title="Sincronizar reservas desde el canal de Slack #reservaciones-tt"
          style={{padding:"7px 12px",fontSize:12,fontWeight:600,whiteSpace:"nowrap",
            background:syncing?"#e0f2fe":"#0ea5e9",color:"#fff",
            border:"none",borderRadius:8,cursor:syncing?"not-allowed":"pointer"}}>
          {syncing?"⏳ Sincronizando…":"🔁 Sync Slack"}
        </button>
        <button onClick={clearAll} disabled={rows.length===0}
          title="Borrar todas las reservas del board"
          style={{padding:"7px 12px",fontSize:12,fontWeight:600,whiteSpace:"nowrap",
            background:"#fee2e2",color:"#dc2626",
            border:"1px solid #fca5a5",borderRadius:8,cursor:rows.length===0?"not-allowed":"pointer"}}>
          🗑 Limpiar todo
        </button>
        {syncMsg && <span style={{fontSize:12,color:"#059669",fontWeight:600}}>{syncMsg}</span>}
        {qbStatus===false && <span style={{fontSize:11,color:"#f59e0b"}}>⚠ QB no conectado — <a href="/api/qb-oauth" target="_blank" style={{color:"#d97706"}}>Conectar</a></span>}
        {qbStatus===true  && <>
          <span style={{fontSize:11,color:"#059669"}}>✓ QB Online</span>
          <button onClick={async(e)=>{
            const btn=e.currentTarget; btn.disabled=true; btn.textContent="⏳...";
            try {
              const r=await fetch("/api/quickbooks",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"get_custom_fields"})});
              const d=await r.json();
              console.log("QB get_custom_fields FULL:",JSON.stringify(d,null,2));
              const txt=JSON.stringify(d,null,2);
              const ov=document.createElement("div");
              ov.style.cssText="position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9999;display:flex;align-items:center;justify-content:center";
              ov.innerHTML=`<div style="background:#fff;border-radius:12px;padding:24px;max-width:700px;width:90%;max-height:80vh;overflow:auto;font-family:monospace;font-size:12px;white-space:pre-wrap">`+
                `<div style="display:flex;justify-content:space-between;margin-bottom:12px"><strong style="font-size:14px">QB Diagnostic</strong>`+
                `<button onclick="this.closest('div[style*=fixed]').remove()" style="border:none;background:#f1f5f9;padding:4px 10px;border-radius:6px;cursor:pointer">✕ Cerrar</button></div>`+
                `<div style="color:#059669;font-weight:600;margin-bottom:8px">fieldMap: ${JSON.stringify(d?.fieldMap)}</div>`+
                `<div>${txt.replace(/</g,"&lt;")}</div></div>`;
              document.body.appendChild(ov);
            } catch(err) {
              console.error("QB Fields error:",err);
              const ov=document.createElement("div");
              ov.style.cssText="position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9999;display:flex;align-items:center;justify-content:center";
              ov.innerHTML=`<div style="background:#fff;border-radius:12px;padding:24px;max-width:500px;width:90%"><strong>Error</strong><pre style="color:red">${String(err)}</pre><button onclick="this.closest('div[style*=fixed]').remove()">Cerrar</button></div>`;
              document.body.appendChild(ov);
            } finally { btn.disabled=false; btn.textContent="🔍 QB Fields"; }
          }} style={{fontSize:10,padding:"2px 6px",background:"#e0f2fe",border:"1px solid #38bdf8",borderRadius:4,cursor:"pointer",color:"#0c4a6e"}}>
            🔍 QB Fields
          </button>
        </>}
        <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Buscar…"
          style={{...INP,width:150,padding:"7px 12px",fontSize:12}} />
        <div style={{display:"flex",background:BG,border:`1px solid ${BRD}`,borderRadius:8,overflow:"hidden"}}>
          {[["all","Todos"],["Confirmed","✓ Conf"],["Cancelled","✗ Canc"],["hs_pending","⚡ HS"]].map(([v,l])=>(
            <button key={v} onClick={()=>setStatusF(v)}
              style={{padding:"7px 10px",fontSize:11,fontWeight:500,whiteSpace:"nowrap",
                background:statusF===v?(v==="hs_pending"?"#fcd34d":DARK):"transparent",
                color:statusF===v?(v==="hs_pending"?"#78350f":WHT):MUT,border:"none",cursor:"pointer"}}>
              {l}
            </button>
          ))}
        </div>
        <select value={typeF} onChange={e=>setTypeF(e.target.value)}
          style={{...INP,width:"auto",padding:"7px 10px",fontSize:12,minWidth:130}}>
          <option value="all">Área / Tipo</option>
          {typeOpts.map(t=><option key={t} value={t}>{t}</option>)}
        </select>
        <select value={repF} onChange={e=>setRepF(e.target.value)}
          style={{...INP,width:"auto",padding:"7px 10px",fontSize:12,minWidth:130}}>
          <option value="all">Concierge Rep</option>
          {repOpts.map(r=><option key={r} value={r}>{r}</option>)}
        </select>
        <select value={monthF} onChange={e=>setMonthF(e.target.value)}
          style={{...INP,width:"auto",padding:"7px 10px",fontSize:12,minWidth:130}}>
          <option value="all">{sortCol==="createdAt"?"Mes (Slack)":"Mes llegada"}</option>
          {months.filter(m=>m!=="all").map(m=><option key={m} value={m}>{monthLabel(m)}</option>)}
        </select>
        <button onClick={()=>setMonthF(monthF===prevMonthYM?"all":prevMonthYM)}
          style={{padding:"7px 10px",fontSize:11,fontWeight:600,whiteSpace:"nowrap",
            background:monthF===prevMonthYM?"#7c3aed":"transparent",
            color:monthF===prevMonthYM?"#fff":"#7c3aed",
            border:"1px solid #c4b5fd",borderRadius:8,cursor:"pointer"}}>
          {monthF===prevMonthYM?"✓ Mes pasado":"Mes pasado"}
        </button>
        <select value={providerF} onChange={e=>setProviderF(e.target.value)}
          style={{...INP,width:"auto",padding:"7px 10px",fontSize:12,minWidth:150}}>
          <option value="all">🏠 Propiedad</option>
          {providerOpts.map(p=><option key={p} value={p}>{p}</option>)}
        </select>
        <select value={sourceF} onChange={e=>setSourceF(e.target.value)}
          style={{...INP,width:"auto",padding:"7px 10px",fontSize:12,minWidth:130}}>
          <option value="all">📣 Deal Source</option>
          {sourceOpts.map(s=><option key={s} value={s}>{s}</option>)}
        </select>
        <div style={{display:"flex",alignItems:"center",gap:4,fontSize:11,color:MUT,whiteSpace:"nowrap"}}>
          <span>De</span>
          <input type="date" value={dateFrom} onChange={e=>setDateFrom(e.target.value)}
            style={{...INP,padding:"6px 8px",fontSize:11,width:130}}/>
          <span>a</span>
          <input type="date" value={dateTo} onChange={e=>setDateTo(e.target.value)}
            style={{...INP,padding:"6px 8px",fontSize:11,width:130}}/>
          {(dateFrom||dateTo)&&<button onClick={()=>{setDateFrom("");setDateTo("");}}
            style={{background:"none",border:"none",color:MUT,cursor:"pointer",fontSize:13,padding:"0 2px"}}>✕</button>}
        </div>
        {(search||statusF!=="all"||typeF!=="all"||repF!=="all"||monthF!=="all"||dateFrom||dateTo||providerF!=="all"||sourceF!=="all") && (
          <button onClick={()=>{setSearch("");setStatusF("all");setTypeF("all");setRepF("all");setMonthF("all");setDateFrom("");setDateTo("");setSlackOnly(false);setProviderF("all");setSourceF("all");}}
            style={{padding:"6px 12px",fontSize:11,background:"transparent",color:MUT,
              border:`1px solid ${BRD}`,borderRadius:6,cursor:"pointer",whiteSpace:"nowrap"}}>
            Limpiar filtros
          </button>
        )}
        <span style={{marginLeft:"auto",fontSize:11,color:MUT,fontWeight:600}}>{sorted.length} resultados</span>
      </div>

      {view==="calendario" && <ReservationsCalendar rows={calendarRows}/>}
      {view==="dashboard"  && <ReservationsDashboard rows={filteredRows}/>}

      {view==="tabla" && (
        <>
          {/* KPIs */}
          <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:12,marginBottom:16}}>
            <KPICard label="Confirmadas" val={confirmed.length} color="#065f46" />
            <KPICard label="Precio Cliente COP" val={`$${Math.round(totalRev).toLocaleString("es-CO")}`} color="#2563eb" />
            <KPICard label="Ganancia Bruta" val={`$${Math.round(totalGP).toLocaleString("es-CO")}`} color="#059669" />
            <KPICard label="Comisiones" val={`$${Math.round(totalComm).toLocaleString("es-CO")}`} color="#1d4ed8" />
          </div>

          {/* Table */}
          <div style={{background:WHT,border:`1px solid #e2e8f0`,borderRadius:16,overflow:"hidden",boxShadow:"0 1px 3px rgba(0,0,0,.06)"}}>
            {loading ? <Spinner/> : sorted.length===0 ? <Empty text="Sin resultados." /> : (
              <div style={{overflowX:"auto",maxHeight:"70vh",overflowY:"auto"}}>
                <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
                  <thead>
                    <tr>
                      {ALL_COLS.map(c=>(
                        <th key={c.key} onClick={()=>sortBy(c.key)} style={{...thStyle(c.key),minWidth:c.w}}>
                          {c.label}{sortCol===c.key?(sortDir===1?" ↑":" ↓"):""}
                        </th>
                      ))}
                      <th style={{...thStyle(null),cursor:"default",minWidth:36}}/>
                    </tr>
                  </thead>
                  <tbody>
                    {groups.map(({mk, idxs}) => (
                      <Fragment key={mk||"nodate"}>
                        {mk && (
                          <tr>
                            <td colSpan={ALL_COLS.length+1} style={{padding:"12px 0 0 0"}}>
                              <div style={{
                                display:"flex",alignItems:"center",gap:16,
                                padding:"10px 16px",
                                background:"#0f172a",
                              }}>
                                <span style={{fontSize:13,fontWeight:700,color:"#f1f5f9",letterSpacing:.2}}>
                                  {monthLabel(mk)}
                                </span>
                                <span style={{fontSize:11,color:"#94a3b8",fontWeight:500}}>
                                  {idxs.length} servicios
                                </span>
                                <span style={{
                                  fontSize:10,fontWeight:600,color:"#4ade80",background:"rgba(74,222,128,.12)",
                                  border:"1px solid rgba(74,222,128,.2)",padding:"2px 8px",borderRadius:20,
                                }}>
                                  {idxs.filter(i=>(rows[i].servicesStatus||rows[i].status)==="Confirmed").length} conf
                                </span>
                                <span style={{marginLeft:"auto",fontSize:12,color:"#e2e8f0",fontWeight:700,fontVariantNumeric:"tabular-nums"}}>
                                  ${Math.round(idxs.filter(i=>(rows[i].servicesStatus||rows[i].status)==="Confirmed")
                                    .reduce((s,i)=>s+(parseFloat(rows[i].precioCOP)||0),0)).toLocaleString("es-CO")}
                                </span>
                              </div>
                            </td>
                          </tr>
                        )}
                        {idxs.map((rowIdx,vi)=>{
                          const isHS = !!rows[rowIdx].needsReview;
                          const r = rows[rowIdx];
                          const isNew = !isHS && r.createdAt && r.createdAt >= now48hIso;
                          // computed fields
                          const gb = (parseFloat(r.precioCOP)||0) - (parseFloat(r.precioProveedor)||0);
                          const mg = r.precioCOP ? Math.round(gb/(parseFloat(r.precioCOP)||1)*100) : 0;
                          const tc = r.hasCommission==="Yes" && r.commissionPct
                            ? Math.round((parseFloat(r.precioCOP)||0) * (parseFloat(r.commissionPct)||0) / 100)
                            : (parseFloat(r.totalCommission)||0);
                          const computed = { gananciaBruta: gb||"", margen: mg||"", totalCommission: tc||"" };
                          return (
                          <tr key={rowIdx} style={{borderBottom:`1px solid #f1f5f9`,
                            background:isHS?"#fffbeb":isNew?"#eff6ff":"#ffffff"}}>
                            {ALL_COLS.map(c=>{
                              const val = c.readOnly ? computed[c.key] : r[c.key];
                              return (
                              <td key={c.key} style={{padding:"5px 8px",verticalAlign:"middle",maxWidth:c.w+40}}>
                                {c.noEdit ? (
                                  <span style={{fontSize:11,color:MUT,whiteSpace:"nowrap"}}>
                                    {val ? new Date(val).toLocaleString("es-CO",{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"}) : ""}
                                  </span>
                                ) : c.key==="itinerarioLink" && val && (val.startsWith("http")||val.startsWith("/")) ? (
                                  <a href={val} target="_blank" rel="noreferrer"
                                    style={{fontSize:11,color:"#1d4ed8",whiteSpace:"nowrap",textDecoration:"underline",display:"flex",alignItems:"center",gap:3}}
                                    onClick={e=>e.stopPropagation()}>
                                    🔗 Ver
                                  </a>
                                ) : c.key==="name" && isHS ? (
                                  <div style={{display:"flex",alignItems:"center",gap:5}}>
                                    <EditCell value={val} field={c.key} isNum={c.num} isDate={c.date} options={cellOpts[c.optKey]} readOnly={c.readOnly} onSave={v=>patchRow(rowIdx,c.key,v)} />
                                    <span style={{fontSize:9,fontWeight:700,letterSpacing:".06em",background:"#fef3c7",color:"#92400e",border:"1px solid #fcd34d",padding:"1px 6px",borderRadius:10,flexShrink:0,whiteSpace:"nowrap"}}>HS NUEVO</span>
                                  </div>
                                ) : c.key==="name" && isNew ? (
                                  <div style={{display:"flex",alignItems:"center",gap:5}}>
                                    <EditCell value={val} field={c.key} isNum={c.num} isDate={c.date} options={cellOpts[c.optKey]} readOnly={c.readOnly} onSave={v=>patchRow(rowIdx,c.key,v)} />
                                    <span style={{fontSize:9,fontWeight:700,letterSpacing:".06em",background:"#2563eb",color:"#fff",border:"1px solid #93c5fd",padding:"1px 6px",borderRadius:10,flexShrink:0,whiteSpace:"nowrap"}}>NUEVO</span>
                                  </div>
                                ) : (
                                  <EditCell value={val} field={c.key} isNum={c.num} isDate={c.date} options={cellOpts[c.optKey]} readOnly={c.readOnly} onSave={v=>patchRow(rowIdx,c.key,v)} />
                                )}
                              </td>
                              );
                            })}
                            <td style={{padding:"5px 8px",textAlign:"center",verticalAlign:"middle",whiteSpace:"nowrap"}}>
                              {isHS && (
                                <button onClick={()=>confirmRow(rowIdx)}
                                  style={{background:"#d1fae5",border:"1px solid #6ee7b7",color:"#065f46",
                                    cursor:"pointer",fontSize:11,padding:"3px 8px",borderRadius:6,fontWeight:700,
                                    marginBottom:4,display:"block",width:"100%",whiteSpace:"nowrap"}}
                                  title="Confirmar esta reservación de HubSpot">✓ OK</button>
                              )}
                              {qbRows[rowIdx]==="loading" ? (
                                <span style={{fontSize:10,color:"#2563eb",display:"block",marginBottom:4}}>⏳ QB…</span>
                              ) : qbRows[rowIdx]?.startsWith("ok:") ? (
                                <span style={{fontSize:10,color:"#059669",fontWeight:700,display:"block",marginBottom:4}}>✓ Est.{qbRows[rowIdx].slice(3)}</span>
                              ) : (
                                <button
                                  onClick={()=> qbStatus ? createQbEstimate(rowIdx,r) : window.open("/api/qb-oauth","_blank")}
                                  style={{background: qbStatus?"#eff6ff":"#fef3c7",
                                    border:`1px solid ${qbStatus?"#93c5fd":"#fcd34d"}`,
                                    color: qbStatus?"#1d4ed8":"#92400e",
                                    cursor:"pointer",fontSize:11,padding:"3px 7px",borderRadius:6,fontWeight:700,
                                    marginBottom:4,display:"block",width:"100%",whiteSpace:"nowrap"}}
                                  title={qbStatus?"Crear estimado en QuickBooks vía API":"QB no conectado — clic para conectar"}>
                                  {qbStatus===false?"⚠ QB":"→ QB"}
                                </button>
                              )}
                              {qbRows[rowIdx]?.startsWith("err:") && (
                                <span style={{fontSize:9,color:"#dc2626",display:"block",marginBottom:4,maxWidth:80,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}} title={qbRows[rowIdx].slice(4)}>⚠ {qbRows[rowIdx].slice(4)}</span>
                              )}
                              {/* Move to other bucket */}
                              {(() => {
                                const curBucket = getEffectiveBucket(r);
                                const targetBucket = curBucket === "concierge" ? "checkin" : "concierge";
                                const targetLabel  = targetBucket === "checkin" ? "→ Check-in" : "→ Concierge";
                                return (
                                  <button
                                    onClick={() => { patchRow(rowIdx, "bucketOverride", targetBucket); }}
                                    style={{
                                      background: targetBucket==="checkin"?"#dbeafe":"#d1fae5",
                                      border:`1px solid ${targetBucket==="checkin"?"#93c5fd":"#6ee7b7"}`,
                                      color: targetBucket==="checkin"?"#1e40af":"#065f46",
                                      cursor:"pointer",fontSize:10,padding:"3px 7px",
                                      borderRadius:6,fontWeight:700,marginBottom:4,
                                      display:"block",width:"100%",whiteSpace:"nowrap"
                                    }}
                                    title={`Mover a balde ${targetBucket}`}>{targetLabel}
                                  </button>
                                );
                              })()}
                              <button onClick={()=>deleteRow(rowIdx)}
                                style={{background:"#fee2e2",border:"1px solid #fca5a5",color:"#dc2626",
                                  cursor:"pointer",fontSize:12,lineHeight:1,padding:"3px 7px",
                                  borderRadius:6,fontWeight:700}}
                                title="Eliminar fila">✕</button>
                            </td>
                          </tr>
                          );
                        })}
                      </Fragment>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr style={{background:"#f8fafc",borderTop:`2px solid #e2e8f0`,position:"sticky",bottom:0}}>
                      <td colSpan={12} style={{padding:"10px 12px",color:"#64748b",fontSize:11,fontWeight:600,letterSpacing:".04em"}}>
                        TOTALES — {confirmed.length} confirmadas de {sorted.length} visibles
                      </td>
                      <td style={{padding:"10px 12px",color:"#1e293b",textAlign:"right",fontWeight:700,fontVariantNumeric:"tabular-nums",whiteSpace:"nowrap",fontSize:12}}>
                        ${Math.round(totalRev).toLocaleString("es-CO")}
                      </td>
                      <td style={{padding:"10px 12px",color:"#64748b",textAlign:"right",fontWeight:700,fontVariantNumeric:"tabular-nums",whiteSpace:"nowrap",fontSize:12}}>
                        ${Math.round(totalProv).toLocaleString("es-CO")}
                      </td>
                      <td style={{padding:"10px 12px",color:"#059669",textAlign:"right",fontWeight:700,fontVariantNumeric:"tabular-nums",whiteSpace:"nowrap",fontSize:12}}>
                        ${Math.round(totalGP).toLocaleString("es-CO")}
                      </td>
                      <td colSpan={9}/>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </Shell>
  );
}

// ─── SOLICITUDES DE PAGO A PROVEEDORES ───────────────────────────────────────

const PROV_ID = "finance_proveedores_v1";

async function loadSolicitudes() {
  const { data, error } = await supabase.from("kickoffs").select("data").eq("id", PROV_ID).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return [];
  const notes = typeof data.data?.internalNotes === "string"
    ? JSON.parse(data.data.internalNotes)
    : (data.data?.internalNotes || {});
  return notes.solicitudes || [];
}

async function saveSolicitudes(rows) {
  const { data: existing } = await supabase.from("kickoffs").select("data").eq("id", PROV_ID).maybeSingle();
  const d = existing?.data || {};
  const notes = typeof d.internalNotes === "string" ? JSON.parse(d.internalNotes) : (d.internalNotes || {});
  const merged = { ...d, internalNotes: JSON.stringify({ ...notes, solicitudes: rows }) };
  if (existing) {
    const { error } = await supabase.from("kickoffs").update({ data: merged }).eq("id", PROV_ID);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabase.from("kickoffs").insert({ id: PROV_ID, data: merged });
    if (error) throw new Error(error.message);
  }
}

const PROV_DB_ID = "finance_providers_v1";

async function loadProviderDB() {
  const { data } = await supabase.from("kickoffs").select("data").eq("id", PROV_DB_ID).maybeSingle();
  if (!data) return [];
  const notes = typeof data.data?.internalNotes === "string" ? JSON.parse(data.data.internalNotes) : (data.data?.internalNotes || {});
  return notes.providers || [];
}

async function saveProviderDB(providers) {
  const { data: existing } = await supabase.from("kickoffs").select("data").eq("id", PROV_DB_ID).maybeSingle();
  const d = existing?.data || {};
  const notes = typeof d.internalNotes === "string" ? JSON.parse(d.internalNotes) : (d.internalNotes || {});
  const merged = { ...d, internalNotes: JSON.stringify({ ...notes, providers }) };
  if (existing) { await supabase.from("kickoffs").update({ data: merged }).eq("id", PROV_DB_ID); }
  else { await supabase.from("kickoffs").insert({ id: PROV_DB_ID, data: merged }); }
}

const AREAS    = ["Concierge","Logistica","Marketing","HR","Sales","Finance","Property Management"];
const CLASES   = ["Colombia: Cartagena","Colombia: Medellín","Mexico: Mexico City"];
const PRIOS    = ["Alta","Media","Normal"];
const TIPO_ID  = ["NIT","CC","CE","Pasaporte","RUT"];
const BANCOS   = ["BANCOLOMBIA","DAVIVIENDA","BANCO DE BOGOTÁ","BBVA","NEQUI","SCOTIABANK COLPATRIA","BANCO POPULAR","AV VILLAS","ITAÚ","OTRO"];
const TIPO_CTA = ["Cuenta de Ahorro","Cuenta Corriente"];
const CATS     = ["A/P Casa Moneda:Cleaning Products","A/P Casa Moneda:Maintenance","A/P Casa Moneda:Services","Cartagena:Yachts","Cartagena:Tours","Cartagena:F&B","Medellín:Actividades","México:Actividades","Marketing","HR","Admin"];
const FREQS    = ["Única","Mensual","Quincenal","Semanal","Eventual"];
const STATUS_PROV = { pendiente:{label:"Pendiente",color:"#fef3c7",text:"#92400e"}, aprobada:{label:"Aprobada",color:"#dcfce7",text:"#166534"}, pagada:{label:"Pagada",color:"#dbeafe",text:"#1e3a8a"}, rechazada:{label:"Rechazada",color:"#fee2e2",text:"#991b1b"} };
const STATUS_CONTABLE = { "":{label:"—",color:"#f3f4f6",text:"#6b7280"}, contabilizado:{label:"Contabilizado",color:"#dcfce7",text:"#166534"}, en_curso:{label:"En curso",color:"#fef3c7",text:"#92400e"}, bloqueado:{label:"Bloqueado",color:"#fee2e2",text:"#991b1b"} };

function emptyProvForm(today) {
  return { concepto:"", provId:"", provNombre:"", provTipoId:"NIT", banco:"BANCOLOMBIA", tipoCuenta:"Cuenta de Ahorro", numeroCuenta:"", amount:"", currency:"COP", category:"", area:"Concierge", clase:"Colombia: Cartagena", priority:"Media", dueDate:today, client:"", notes:"", requestedBy:"", assignedTo:"", payFreq:"Única", invoiceUrl:"", soporteUrl:"", prebill:false, lote:today, retencionTipo:"", retencionBase:"", icaTipo:"", icaBase:"" };
}

async function uploadSoporte(file, rowId) {
  const ext  = file.name.split(".").pop();
  const path = `soportes/${rowId}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from("pagos-soportes").upload(path, file, { upsert: true });
  if (error) throw new Error(error.message);
  const { data } = supabase.storage.from("pagos-soportes").getPublicUrl(path);
  return data.publicUrl;
}

function pFmt(n, cur) {
  const v = parseFloat(n)||0;
  if((cur||"COP")==="COP") return "$"+v.toLocaleString("es-CO",{minimumFractionDigits:0})+" COP";
  return "$"+v.toLocaleString("en-US",{minimumFractionDigits:2})+" "+(cur||"USD");
}

const PINP = (extra={}) => ({ style:{width:"100%",padding:"7px 10px",border:`1px solid ${BRD}`,borderRadius:4,fontSize:12,fontFamily:"'Jost',sans-serif",background:WHT,color:DARK,boxSizing:"border-box",...extra} });
const PSEL = () => ({ style:{width:"100%",padding:"7px 10px",border:`1px solid ${BRD}`,borderRadius:4,fontSize:12,fontFamily:"'Jost',sans-serif",background:WHT,color:DARK,boxSizing:"border-box"} });
const FLbl = ({ children }) => <div style={{fontSize:10,fontWeight:700,color:MUT,textTransform:"uppercase",letterSpacing:.5,marginBottom:4}}>{children}</div>;
const FGrp = ({ label, children, half }) => (
  <div style={{flex:half?"0 0 calc(50% - 6px)":"1 1 100%",minWidth:half?140:"auto"}}>
    <FLbl>{label}</FLbl>
    {children}
  </div>
);
const SecHead = ({ children }) => <div style={{fontSize:11,fontWeight:700,color:GOLD,marginBottom:10,textTransform:"uppercase",letterSpacing:.6}}>{children}</div>;

const RETENCIONES_CO = [
  { key:"compras_decl",       label:"Compras generales (declarantes)",                    rate:0.025,  baseMin:523740 },
  { key:"compras_no_decl",    label:"Compras generales (no declarantes)",                 rate:0.035,  baseMin:523740 },
  { key:"tarjeta",            label:"Compras tarjeta débito/crédito",                     rate:0.015,  baseMin:0 },
  { key:"bienes_agro",        label:"Bienes agrícolas/pecuarios sin procesamiento",       rate:0.015,  baseMin:3666180 },
  { key:"combustibles",       label:"Combustibles derivados del petróleo",                rate:0.001,  baseMin:0 },
  { key:"inmueble_viv_1",     label:"Bienes raíces vivienda (≤ 10.000 UVT)",             rate:0.01,   baseMin:0 },
  { key:"inmueble_viv_2",     label:"Bienes raíces vivienda (> 10.000 UVT)",             rate:0.025,  baseMin:523740000 },
  { key:"inmueble_otros",     label:"Bienes raíces uso distinto a vivienda",              rate:0.025,  baseMin:0 },
  { key:"svc_decl",           label:"Servicios generales (declarantes)",                  rate:0.04,   baseMin:104748 },
  { key:"svc_no_decl",        label:"Servicios generales (no declarantes)",               rate:0.06,   baseMin:104748 },
  { key:"hotel_rest",         label:"Hoteles, restaurantes y hospedaje",                  rate:0.035,  baseMin:104748 },
  { key:"transporte_carga",   label:"Transporte de carga",                                rate:0.01,   baseMin:104748 },
  { key:"transporte_pax_terr",label:"Transporte pasajeros terrestre",                     rate:0.035,  baseMin:523740 },
  { key:"transporte_pax_aer", label:"Transporte pasajeros aéreo/marítimo",               rate:0.01,   baseMin:104748 },
  { key:"empleo_temporal",    label:"Servicios temporales de empleo (AIU)",               rate:0.01,   baseMin:104748 },
  { key:"vigilancia_aseo",    label:"Vigilancia y aseo (AIU)",                            rate:0.02,   baseMin:104748 },
  { key:"construccion",       label:"Contratos de construcción y urbanización",           rate:0.02,   baseMin:523740 },
  { key:"arrend_inmueble",    label:"Arrendamiento bienes inmuebles",                     rate:0.035,  baseMin:523740 },
  { key:"arrend_mueble",      label:"Arrendamiento bienes muebles",                       rate:0.04,   baseMin:0 },
  { key:"honorarios_jur",     label:"Honorarios/comisiones (pers. jurídica)",             rate:0.11,   baseMin:0 },
  { key:"honorarios_nat_decl",label:"Honorarios/comisiones (pers. natural declarante)",  rate:0.11,   baseMin:0 },
  { key:"honorarios_nat_no",  label:"Honorarios/comisiones (pers. natural no decl.)",    rate:0.10,   baseMin:0 },
  { key:"software",           label:"Software y consultoría informática",                 rate:0.035,  baseMin:0 },
  { key:"rendimientos",       label:"Rendimientos financieros e intereses",               rate:0.07,   baseMin:0 },
  { key:"loterias",           label:"Loterías, rifas y apuestas",                        rate:0.20,   baseMin:2513952 },
  { key:"retelva",            label:"Retelva 15% (sobre valor IVA)",                     rate:0.15,   baseMin:0 },
];

const ICA_CO = [
  { key:"ica_ctg",     label:"ICA Cartagena (0.856‰)",      rate:0.00856 },
  { key:"ica_ctg_2",   label:"ICA Cartagena — Comercio (1.104‰)", rate:0.001104 },
  { key:"ica_bog",     label:"ICA Bogotá (0.966‰)",          rate:0.00966 },
  { key:"ica_bog_svc", label:"ICA Bogotá — Servicios (4.14‰)",  rate:0.00414 },
  { key:"ica_med",     label:"ICA Medellín (0.414‰)",        rate:0.00414 },
  { key:"ica_baq",     label:"ICA Barranquilla (0.966‰)",    rate:0.00966 },
];

function calcNeto(amount, retencionTipo, retencionBase, icaTipo, icaBase) {
  const total = parseFloat(amount) || 0;
  let neto = total;
  if (retencionTipo) {
    const def = RETENCIONES_CO.find(r=>r.key===retencionTipo);
    if (def) {
      const base = parseFloat(retencionBase) || total;
      if (base >= def.baseMin) neto = Math.round(neto - base * def.rate);
    }
  }
  if (icaTipo) {
    const def = ICA_CO.find(r=>r.key===icaTipo);
    if (def) {
      const base = parseFloat(icaBase) || total;
      neto = Math.round(neto - base * def.rate);
    }
  }
  return neto;
}

export function FinancePagosProveedores() {
  const today = new Date().toISOString().slice(0,10);
  const [rows, setRows]           = useState([]);
  const [providers, setProviders] = useState([]);
  const [loading, setLoading]     = useState(true);
  const [err, setErr]             = useState("");
  const [saving, setSaving]       = useState(false);
  const [showForm, setShowForm]   = useState(false);
  const [editId, setEditId]       = useState(null);
  const [form, setForm]           = useState(emptyProvForm(today));
  const [provSearch, setProvSearch] = useState("");
  const [provSugs, setProvSugs]   = useState([]);
  const [searchQ, setSearchQ]     = useState("");
  const [fStatus, setFStatus]     = useState("");
  const [fArea, setFArea]         = useState("");
  const [fClase, setFClase]       = useState("");
  const [toast, setToast]         = useState("");
  const [uploadingId, setUploadingId] = useState(null);
  const [showProvMgr, setShowProvMgr] = useState(false);
  const [newProvForm, setNewProvForm] = useState({ provId:"", provNombre:"", provTipoId:"NIT", banco:"BANCOLOMBIA", tipoCuenta:"Cuenta de Ahorro", numeroCuenta:"" });

  useEffect(() => {
    Promise.all([loadSolicitudes(), loadProviderDB()])
      .then(([r, p]) => { setRows(r); setProviders(p); setLoading(false); })
      .catch(e => { setErr(e.message); setLoading(false); });
  }, []);

  function showToastMsg(msg) { setToast(msg); setTimeout(()=>setToast(""),3000); }

  function openNew() {
    setEditId(null); setForm(emptyProvForm(today));
    setProvSearch(""); setProvSugs([]); setShowForm(true);
  }
  function openEdit(id) {
    const r = rows.find(x=>x.id===id);
    if(!r) return;
    setEditId(id); setForm({...emptyProvForm(today),...r});
    setProvSearch(r.provNombre||""); setProvSugs([]); setShowForm(true);
  }
  function upd(k,v) { setForm(f=>({...f,[k]:v})); }

  function onProvSearch(q) {
    setProvSearch(q);
    if(!q||q.length<2) { setProvSugs([]); return; }
    const ql = q.toLowerCase();
    setProvSugs(providers.filter(p=>(p.provNombre||"").toLowerCase().includes(ql)||(p.provId||"").includes(q)).slice(0,10));
  }

  function selectProvSug(p) {
    setProvSearch(p.provNombre);
    setProvSugs([]);
    setForm(f=>({...f, provId:p.provId, provNombre:p.provNombre, provTipoId:p.provTipoId||"NIT", banco:p.banco||"BANCOLOMBIA", tipoCuenta:p.tipoCuenta||"Cuenta de Ahorro", numeroCuenta:p.numeroCuenta||""}));
  }

  async function saveNewProvider(entry) {
    if(!entry.provId||!entry.provNombre) return;
    const already = providers.find(p=>p.provId===entry.provId);
    if(already) return;
    const newProv = { provId:entry.provId, provNombre:entry.provNombre, provTipoId:entry.provTipoId, banco:entry.banco, tipoCuenta:entry.tipoCuenta, numeroCuenta:entry.numeroCuenta };
    const updated = [newProv, ...providers];
    setProviders(updated);
    try { await saveProviderDB(updated); } catch {}
  }

  async function submitForm(e) {
    e.preventDefault();
    if(!form.concepto||!form.provNombre||!form.amount||!form.dueDate) { alert("Concepto, Proveedor, Monto y Fecha son requeridos."); return; }
    setSaving(true);
    const isNew = !editId;
    const newId = editId || (Date.now().toString(36)+Math.random().toString(36).slice(2,5));
    const entry = { ...form, amount:parseFloat(form.amount)||0, id:newId, createdAt:editId?(rows.find(x=>x.id===editId)?.createdAt||today):today, status:editId?(rows.find(x=>x.id===editId)?.status||"pendiente"):"pendiente" };
    const updated = editId ? rows.map(r=>r.id===editId?entry:r) : [entry,...rows];
    try {
      await saveSolicitudes(updated);
      await saveNewProvider(entry);
      setRows(updated); setShowForm(false); showToastMsg(editId?"✅ Actualizada":"✅ Solicitud creada");
      if (isNew) {
        const amt = parseFloat(entry.amount)||0;
        const fmtAmt = amt.toLocaleString("es-CO",{style:"currency",currency:"COP",maximumFractionDigits:0});
        const slackText = `💳 *Nueva solicitud de pago*\n*Concepto:* ${entry.concepto}\n*Proveedor:* ${entry.provNombre}\n*Monto:* ${fmtAmt}\n*Fecha pago:* ${entry.dueDate}\n*Cliente:* ${entry.clientName||"—"}\n*Área:* ${entry.area||"—"}\n*Lote:* ${entry.lote||"—"}\n_Enviada desde Compass → Solicitudes de Pago_`;
        const gasUrl = import.meta.env.VITE_GAS_URL;
        if (gasUrl) {
          fetch(gasUrl, { method:"POST", headers:{"Content-Type":"application/json"},
            body: JSON.stringify({ action:"sendSlackMessage", payload:{ text:slackText, channelId:import.meta.env.VITE_SLACK_BILLING_CHANNEL_ID||import.meta.env.VITE_SLACK_ORDERS_CHANNEL_ID||"", slackToken:import.meta.env.VITE_SLACK_BOT_TOKEN||"" }})
          }).catch(()=>{});
        }
      }
    } catch(ex) { alert("Error: "+ex.message); }
    setSaving(false);
  }

  async function setStatus(id, st) {
    const updated = rows.map(r=>r.id===id?{...r,status:st}:r);
    setRows(updated);
    try { await saveSolicitudes(updated); showToastMsg("Estado actualizado"); }
    catch(ex) { showToastMsg("Error: "+ex.message); }
  }

  async function setEstadoContable(id, val) {
    const updated = rows.map(r=>r.id===id?{...r,estadoContable:val}:r);
    setRows(updated);
    try { await saveSolicitudes(updated); showToastMsg("Estado contable actualizado"); }
    catch(ex) { showToastMsg("Error: "+ex.message); }
  }

  async function setRetencion(id, tipo) {
    const updated = rows.map(r=>r.id===id?{...r,retencionTipo:tipo,retencionBase:""}:r);
    setRows(updated);
    try { await saveSolicitudes(updated); }
    catch(ex) { showToastMsg("Error: "+ex.message); }
  }

  function editRetencionBase(id, val) {
    setRows(prev=>prev.map(r=>r.id===id?{...r,retencionBase:val}:r));
  }

  async function saveRetencionBase(id) {
    try { await saveSolicitudes(rows); }
    catch(ex) { showToastMsg("Error: "+ex.message); }
  }

  async function setIca(id, tipo) {
    const updated = rows.map(r=>r.id===id?{...r,icaTipo:tipo,icaBase:""}:r);
    setRows(updated);
    try { await saveSolicitudes(updated); }
    catch(ex) { showToastMsg("Error: "+ex.message); }
  }

  function editIcaBase(id, val) {
    setRows(prev=>prev.map(r=>r.id===id?{...r,icaBase:val}:r));
  }

  async function saveIcaBase(id) {
    try { await saveSolicitudes(rows); }
    catch(ex) { showToastMsg("Error: "+ex.message); }
  }

  async function copyRow(r) {
    const newLote = prompt("Lote destino (YYYY-MM-DD):", today) || today;
    const newId = Date.now().toString(36)+Math.random().toString(36).slice(2,5);
    const copy = {...r, id:newId, lote:newLote, createdAt:today, status:"pendiente", estadoContable:""};
    const updated = [copy, ...rows];
    setRows(updated);
    try { await saveSolicitudes(updated); showToastMsg("✅ Copiada al lote "+newLote); }
    catch(ex) { showToastMsg("Error: "+ex.message); }
  }

  async function deleteRow(id) {
    if(!confirm("¿Eliminar esta solicitud?")) return;
    const updated = rows.filter(r=>r.id!==id);
    setRows(updated);
    try { await saveSolicitudes(updated); showToastMsg("Eliminada"); }
    catch(ex) { showToastMsg("Error: "+ex.message); }
  }

  async function handleSoporteUpload(id, file) {
    if (!file) return;
    setUploadingId(id);
    try {
      const url = await uploadSoporte(file, id);
      const updated = rows.map(r => r.id === id ? { ...r, soporteUrl: url } : r);
      setRows(updated);
      await saveSolicitudes(updated);
      showToastMsg("📎 Soporte adjuntado");
    } catch(ex) {
      showToastMsg("Error subiendo soporte: " + ex.message);
    }
    setUploadingId(null);
  }

  async function notifyApproval(r) {
    const msg = `✅ *Pago aprobado* — ${r.concepto}\nProveedor: ${r.provNombre}\nMonto: ${pFmt(r.amount, r.currency)}\n${r.soporteUrl ? "Soporte: "+r.soporteUrl : "Sin soporte adjunto"}\nProceder con el pago.`;
    try {
      await navigator.clipboard.writeText(msg);
      showToastMsg("📲 Mensaje copiado al portapapeles");
    } catch {
      showToastMsg("⚠️ No se pudo copiar: " + msg.slice(0, 60) + "…");
    }
  }

  function exportPayana() {
    const visible = filtered.filter(r=>r.status==="aprobada"||r.status==="pendiente");
    const headers = ["Nro. ID proveedor","Nombre proveedor","ID factura","Monto","Concepto","Fecha emisión","Fecha vencimiento","Etiqueta","Tipo ID proveedor","Tipo cuenta","Nro. cuenta","Nombre banco"];
    const rowData = visible.map(r=>[r.provId||"",r.provNombre||"",(r.concepto||"").slice(0,40),r.amount||0,"",isoToPayana(r.lote||today),isoToPayana(r.dueDate||""),"",r.provTipoId||"CC",r.tipoCuenta||"",r.numeroCuenta||"",r.banco||""]);
    downloadCSV(`payana-lote-${today}.csv`, headers, rowData);
    showToastMsg("✅ CSV Payana descargado");
  }

  const filtered = rows.filter(r => {
    if(fStatus && r.status!==fStatus) return false;
    if(fArea && r.area!==fArea) return false;
    if(fClase && r.clase!==fClase) return false;
    if(searchQ) { const q=searchQ.toLowerCase(); if(!(r.concepto||"").toLowerCase().includes(q)&&!(r.provNombre||"").toLowerCase().includes(q)&&!(r.client||"").toLowerCase().includes(q)) return false; }
    return true;
  });

  const lotes = {};
  filtered.forEach(r => { const lk=r.lote||r.createdAt?.slice(0,10)||"Sin fecha"; if(!lotes[lk])lotes[lk]=[]; lotes[lk].push(r); });
  const loteKeys = Object.keys(lotes).sort((a,b)=>b.localeCompare(a));

  const totalPending  = filtered.filter(r=>r.status==="pendiente").reduce((s,r)=>s+toUSD(r.amount,r.currency),0);
  const totalApproved = filtered.filter(r=>r.status==="aprobada").reduce((s,r)=>s+toUSD(r.amount,r.currency),0);

  function fmtLote(lk) {
    if(!lk||lk==="Sin fecha") return "Sin lote";
    const [y,m,d] = lk.split("-");
    return `Lote ${d||"?"}.${m||"?"}.${y||"?"}`;
  }

  return (
    <Shell title="Pagos a Proveedores" subtitle="Solicitudes · Aprobaciones · Payana">
      {loading ? (
        <div style={{padding:40,textAlign:"center",color:MUT}}>Cargando solicitudes…</div>
      ) : (
        <>
          {toast && <div style={{position:"fixed",bottom:24,left:"50%",transform:"translateX(-50%)",background:DARK,color:WHT,padding:"10px 22px",borderRadius:8,fontSize:13,zIndex:9999,pointerEvents:"none"}}>{toast}</div>}
          {err && <div style={{padding:"10px 20px",background:"#fee2e2",color:"#991b1b",fontSize:12}}>{err}</div>}

          {/* KPIs */}
          <div style={{display:"flex",gap:12,padding:"16px 24px",background:WHT,borderBottom:`1px solid ${BRD}`,flexWrap:"wrap"}}>
            {[
              {label:"Total solicitudes",val:filtered.length,color:GOLD},
              {label:"Pendientes (USD)",val:"~$"+Math.round(totalPending).toLocaleString(),color:"#f59e0b"},
              {label:"Aprobadas (USD)",val:"~$"+Math.round(totalApproved).toLocaleString(),color:"#10b981"},
              {label:"Lotes",val:loteKeys.length,color:"#6366f1"},
            ].map(({label,val,color})=>(
              <div key={label} style={{flex:"1 1 130px",background:BG,borderRadius:8,padding:"10px 14px",borderTop:`3px solid ${color}`}}>
                <div style={{fontSize:10,color:MUT,fontWeight:600,textTransform:"uppercase",letterSpacing:.5,marginBottom:4}}>{label}</div>
                <div style={{fontSize:20,fontWeight:800,color:DARK,fontVariantNumeric:"tabular-nums"}}>{val}</div>
              </div>
            ))}
          </div>

          {/* Toolbar */}
          <div style={{display:"flex",gap:8,padding:"12px 24px",alignItems:"center",flexWrap:"wrap",background:WHT,borderBottom:`1px solid ${BRD}`}}>
            <input placeholder="Buscar proveedor, concepto, cliente…" value={searchQ} onChange={e=>setSearchQ(e.target.value)}
              style={{flex:"1 1 200px",padding:"7px 12px",border:`1px solid ${BRD}`,borderRadius:4,fontSize:12,fontFamily:"'Jost',sans-serif",minWidth:160}}/>
            {[
              ["Estado",fStatus,setFStatus,Object.entries(STATUS_PROV).map(([k,v])=>({k,label:v.label}))],
              ["Área",fArea,setFArea,AREAS.map(a=>({k:a,label:a}))],
              ["Clase",fClase,setFClase,CLASES.map(c=>({k:c,label:c}))],
            ].map(([name,val,set,opts])=>(
              <select key={name} value={val} onChange={e=>set(e.target.value)}
                style={{padding:"7px 10px",border:`1px solid ${BRD}`,borderRadius:4,fontSize:12,fontFamily:"'Jost',sans-serif",background:WHT}}>
                <option value="">Todos</option>
                {opts.map(o=><option key={o.k} value={o.k}>{o.label}</option>)}
              </select>
            ))}
            <button onClick={exportPayana} style={{padding:"7px 14px",background:"#10b981",color:WHT,border:"none",borderRadius:4,fontSize:12,fontFamily:"'Jost',sans-serif",cursor:"pointer",fontWeight:600}}>⬇ CSV Payana</button>
            <a href="/solicitud-pago.html" target="_blank" rel="noreferrer" style={{padding:"7px 14px",background:"#6366f1",color:WHT,border:"none",borderRadius:4,fontSize:12,fontFamily:"'Jost',sans-serif",cursor:"pointer",fontWeight:600,textDecoration:"none"}}>🔗 Link solicitud</a>
            <button onClick={()=>setShowProvMgr(true)} style={{padding:"7px 14px",background:"#475569",color:WHT,border:"none",borderRadius:4,fontSize:12,fontFamily:"'Jost',sans-serif",cursor:"pointer",fontWeight:600}}>📋 Proveedores</button>
            <button onClick={openNew} style={{padding:"7px 14px",background:GOLD,color:WHT,border:"none",borderRadius:4,fontSize:12,fontFamily:"'Jost',sans-serif",cursor:"pointer",fontWeight:600}}>+ Nueva Solicitud</button>
          </div>

          {/* Lote groups */}
          <div style={{padding:"20px 24px",display:"flex",flexDirection:"column",gap:24}}>
            {loteKeys.length===0 && (
              <div style={{textAlign:"center",padding:60,color:MUT}}>
                <div style={{fontSize:32,marginBottom:12}}>📋</div>
                <div style={{fontSize:15,fontWeight:600}}>No hay solicitudes</div>
                <div style={{fontSize:12,marginTop:6}}>Haz clic en "Nueva Solicitud" para crear la primera.</div>
              </div>
            )}
            {loteKeys.map(lk => {
              const loteRows = lotes[lk];
              const loteTotal = loteRows.reduce((s,r)=>s+(parseFloat(r.amount)||0),0);
              const loteApproved = loteRows.filter(r=>r.status==="aprobada").length;
              const cur = loteRows[0]?.currency||"COP";
              return (
                <div key={lk} style={{background:WHT,borderRadius:8,overflow:"hidden",boxShadow:"0 1px 4px rgba(0,0,0,.07)"}}>
                  <div style={{background:GOLD,padding:"10px 16px",display:"flex",alignItems:"center",gap:12}}>
                    <span style={{fontSize:13,fontWeight:700,color:WHT}}>{fmtLote(lk)}</span>
                    <span style={{fontSize:11,color:"rgba(255,255,255,.8)"}}>{loteRows.length} solicitudes · {loteApproved} aprobadas</span>
                    <span style={{marginLeft:"auto",fontSize:12,fontWeight:700,color:WHT,fontVariantNumeric:"tabular-nums"}}>{pFmt(loteTotal,cur)}</span>
                    <button onClick={()=>{ setEditId(null); setForm({...emptyProvForm(today),lote:lk}); setProvSearch(""); setProvSugs([]); setShowForm(true); }} title="Agregar solicitud a este lote"
                      style={{fontSize:12,padding:"3px 10px",border:"1px solid rgba(255,255,255,.5)",borderRadius:3,background:"rgba(255,255,255,.2)",color:WHT,cursor:"pointer",fontFamily:"'Jost',sans-serif",fontWeight:700}}>＋</button>
                  </div>
                  <div style={{overflowX:"auto"}}>
                    <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
                      <thead>
                        <tr style={{background:BG,borderBottom:`1px solid ${BRD}`}}>
                          {["ID","Nombre","Monto bruto","Ret. fuente","ICA","Neto","Concepto","Cliente","Área","Clase","Prior.","Vcto","Estado","Contable","Soporte",""].map(h=>(
                            <th key={h} style={{padding:"5px 6px",textAlign:"left",fontWeight:600,color:MUT,fontSize:10,textTransform:"uppercase",letterSpacing:.3,whiteSpace:"nowrap"}}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {loteRows.map((r,i) => {
                          const st = STATUS_PROV[r.status] || STATUS_PROV.pendiente;
                          const pid = r.provId ? String(r.provId).slice(-6) : "—";
                          return (
                            <tr key={r.id} style={{borderBottom:`1px solid ${BRD}`,background:i%2===0?WHT:BG}}>
                              <td style={{padding:"5px 6px",color:MUT,fontFamily:"monospace",fontSize:10,whiteSpace:"nowrap"}} title={r.provId||""}>{pid}</td>
                              <td style={{padding:"5px 6px",fontWeight:600,color:DARK,whiteSpace:"nowrap",maxWidth:140,overflow:"hidden",textOverflow:"ellipsis"}}>{r.provNombre||"—"}</td>
                              <td style={{padding:"5px 6px",fontVariantNumeric:"tabular-nums",whiteSpace:"nowrap",fontWeight:600,fontSize:11}}>{pFmt(r.amount,r.currency)}</td>
                              <td style={{padding:"4px 6px",minWidth:170}}>
                                <select value={r.retencionTipo||""} onChange={e=>setRetencion(r.id,e.target.value)}
                                  style={{width:"100%",fontSize:10,padding:"2px 4px",border:`1px solid ${BRD}`,borderRadius:3,background:WHT,color:r.retencionTipo?"#b45309":MUT,cursor:"pointer"}}>
                                  <option value="">– Sin retención –</option>
                                  {RETENCIONES_CO.map(rc=>{
                                    const hasRate=/[%‰]/.test(rc.label);
                                    const pct=hasRate?"":" — "+(+(rc.rate*100).toFixed(2)).toString()+"%";
                                    return <option key={rc.key} value={rc.key}>{rc.label}{pct}</option>;
                                  })}
                                </select>
                                {r.retencionTipo&&(
                                  <input type="text" inputMode="numeric"
                                    value={r.retencionBase||""}
                                    onChange={e=>editRetencionBase(r.id,e.target.value)}
                                    onBlur={()=>saveRetencionBase(r.id)}
                                    placeholder={`Base: ${(parseFloat(r.amount)||0).toLocaleString("es-CO")}`}
                                    style={{width:"100%",fontSize:10,marginTop:3,padding:"2px 4px",border:`1px solid ${BRD}`,borderRadius:3,color:"#92400e",background:"#fefce8"}}
                                    title="Base para calcular la retención (ej: valor sin IVA). Vacío = monto total"/>
                                )}
                              </td>
                              <td style={{padding:"4px 6px",minWidth:160}}>
                                <select value={r.icaTipo||""} onChange={e=>setIca(r.id,e.target.value)}
                                  style={{width:"100%",fontSize:10,padding:"2px 4px",border:`1px solid ${BRD}`,borderRadius:3,background:WHT,color:r.icaTipo?"#1e40af":MUT,cursor:"pointer"}}>
                                  <option value="">– Sin ICA –</option>
                                  {ICA_CO.map(ic=>(
                                    <option key={ic.key} value={ic.key}>{ic.label}</option>
                                  ))}
                                </select>
                                {r.icaTipo&&(
                                  <input type="text" inputMode="numeric"
                                    value={r.icaBase||""}
                                    onChange={e=>editIcaBase(r.id,e.target.value)}
                                    onBlur={()=>saveIcaBase(r.id)}
                                    placeholder={`Base: ${(parseFloat(r.amount)||0).toLocaleString("es-CO")}`}
                                    style={{width:"100%",fontSize:10,marginTop:3,padding:"2px 4px",border:`1px solid ${BRD}`,borderRadius:3,color:"#1e40af",background:"#eff6ff"}}
                                    title="Base para calcular ICA. Vacío = monto total"/>
                                )}
                              </td>
                              <td style={{padding:"5px 6px",fontVariantNumeric:"tabular-nums",whiteSpace:"nowrap",fontSize:11,color:(r.retencionTipo||r.icaTipo)?"#b45309":MUT}}>
                                {pFmt(calcNeto(r.amount,r.retencionTipo,r.retencionBase,r.icaTipo,r.icaBase),r.currency)}
                              </td>
                              <td style={{padding:"5px 6px",color:DARK,maxWidth:160,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",fontSize:11}} title={r.concepto}>{r.concepto||"—"}</td>
                              <td style={{padding:"5px 6px",color:MUT,whiteSpace:"nowrap",maxWidth:100,overflow:"hidden",textOverflow:"ellipsis",fontSize:11}} title={r.client}>{r.client||"—"}</td>
                              <td style={{padding:"5px 6px",color:MUT,whiteSpace:"nowrap",fontSize:11}}>{r.area||"—"}</td>
                              <td style={{padding:"5px 6px",color:MUT,whiteSpace:"nowrap",fontSize:10}}>{(r.clase||"").replace("Colombia: ","CO:").replace("Mexico: ","MX:")}</td>
                              <td style={{padding:"5px 6px"}}>
                                <span style={{padding:"1px 5px",borderRadius:3,fontSize:10,fontWeight:700,background:r.priority==="Alta"?"#fee2e2":r.priority==="Media"?"#fef3c7":"#f0f9ff",color:r.priority==="Alta"?"#991b1b":r.priority==="Media"?"#92400e":"#0369a1"}}>{r.priority||"Normal"}</span>
                              </td>
                              <td style={{padding:"5px 6px",color:MUT,whiteSpace:"nowrap",fontSize:10}}>{r.dueDate||"—"}</td>
                              <td style={{padding:"5px 6px"}}>
                                <select value={r.status||"pendiente"} onChange={e=>setStatus(r.id,e.target.value)}
                                  style={{padding:"2px 4px",border:`1px solid ${BRD}`,borderRadius:3,fontSize:10,fontFamily:"'Jost',sans-serif",background:st.color,color:st.text,fontWeight:600}}>
                                  {Object.entries(STATUS_PROV).map(([k,v])=><option key={k} value={k}>{v.label}</option>)}
                                </select>
                              </td>
                              <td style={{padding:"5px 6px"}}>
                                <select value={r.estadoContable||""} onChange={e=>setEstadoContable(r.id,e.target.value)}
                                  style={{padding:"2px 4px",border:`1px solid ${BRD}`,borderRadius:3,fontSize:10,fontFamily:"'Jost',sans-serif",background:STATUS_CONTABLE[r.estadoContable||""]?.color,color:STATUS_CONTABLE[r.estadoContable||""]?.text,fontWeight:600}}>
                                  {Object.entries(STATUS_CONTABLE).map(([k,v])=><option key={k} value={k}>{v.label}</option>)}
                                </select>
                              </td>
                              <td style={{padding:"5px 6px",whiteSpace:"nowrap",textAlign:"center",display:"flex",alignItems:"center",gap:3,justifyContent:"center"}}>
                                {r.invoiceUrl ? (
                                  <a href={r.invoiceUrl} target="_blank" rel="noreferrer"
                                    style={{fontSize:15,textDecoration:"none"}} title="Ver factura / cuenta de cobro">📄</a>
                                ) : (
                                  <button onClick={()=>openEdit(r.id)} title="Agregar factura / cuenta de cobro"
                                    style={{background:"none",border:"none",cursor:"pointer",fontSize:15,opacity:.35,padding:0,lineHeight:1}}>📄</button>
                                )}
                                {r.soporteUrl ? (
                                  <a href={r.soporteUrl} target="_blank" rel="noreferrer"
                                    style={{fontSize:15,textDecoration:"none"}} title="Ver certificación bancaria / soporte">📎</a>
                                ) : (
                                  <label title="Adjuntar soporte" style={{cursor:"pointer",fontSize:13,color:uploadingId===r.id?"#f59e0b":MUT}}>
                                    {uploadingId===r.id ? "⏳" : "📎+"}
                                    <input type="file" accept="image/*,application/pdf" style={{display:"none"}}
                                      onChange={e=>handleSoporteUpload(r.id, e.target.files[0])}/>
                                  </label>
                                )}
                              </td>
                              <td style={{padding:"5px 6px",whiteSpace:"nowrap"}}>
                                <button onClick={()=>openEdit(r.id)} style={{fontSize:10,padding:"2px 5px",border:`1px solid ${BRD}`,borderRadius:3,background:WHT,cursor:"pointer",marginRight:2,fontFamily:"'Jost',sans-serif"}}>✏️</button>
                                <button onClick={()=>copyRow(r)} title="Copiar a otro lote" style={{fontSize:10,padding:"2px 5px",border:"1px solid #c7d2fe",borderRadius:3,background:"#eef2ff",color:"#4338ca",cursor:"pointer",marginRight:2,fontFamily:"'Jost',sans-serif"}}>📋</button>
                                {r.status==="aprobada" && (
                                  <button onClick={()=>notifyApproval(r)} title="Copiar mensaje de aprobación"
                                    style={{fontSize:10,padding:"2px 5px",border:"1px solid #86efac",borderRadius:3,background:"#f0fdf4",color:"#166534",cursor:"pointer",marginRight:2,fontFamily:"'Jost',sans-serif"}}>📲</button>
                                )}
                                <button onClick={()=>deleteRow(r.id)} style={{fontSize:10,padding:"2px 5px",border:"1px solid #fca5a5",borderRadius:3,background:"#fff5f5",color:"#dc2626",cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>✕</button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr style={{background:"#fef9ec",borderTop:`2px solid ${GOLD}`}}>
                          <td colSpan={2} style={{padding:"8px 10px",fontWeight:700,fontSize:11,color:GOLD,textTransform:"uppercase",letterSpacing:.4}}>Total lote</td>
                          <td style={{padding:"8px 10px",fontVariantNumeric:"tabular-nums",fontWeight:700,fontSize:12,color:GOLD}}>{pFmt(loteTotal,cur)}</td>
                          <td colSpan={11}/>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Form modal */}
          {showForm && (
            <div onClick={e=>{if(e.target===e.currentTarget)setShowForm(false);}} style={{position:"fixed",inset:0,background:"rgba(0,0,0,.45)",display:"flex",alignItems:"center",justifyContent:"center",zIndex:1000,padding:20}}>
              <div style={{background:WHT,borderRadius:12,width:"100%",maxWidth:680,maxHeight:"92vh",overflowY:"auto",boxShadow:"0 20px 60px rgba(0,0,0,.25)"}}>
                <div style={{padding:"16px 22px",borderBottom:`1px solid ${BRD}`,display:"flex",alignItems:"center",justifyContent:"space-between",position:"sticky",top:0,background:WHT,zIndex:1}}>
                  <span style={{fontSize:15,fontWeight:700,color:DARK}}>{editId?"Editar Solicitud":"Nueva Solicitud de Pago"}</span>
                  <button onClick={()=>setShowForm(false)} style={{fontSize:22,background:"none",border:"none",cursor:"pointer",color:MUT,lineHeight:1}}>×</button>
                </div>
                <form onSubmit={submitForm} style={{padding:"20px 22px",display:"flex",flexDirection:"column",gap:16}}>

                  {/* Lote */}
                  <div style={{background:"#fef9ec",border:"1px solid #fde68a",borderRadius:6,padding:"10px 14px",fontSize:12,color:"#92400e",display:"flex",alignItems:"center",gap:10,flexWrap:"wrap"}}>
                    📦 <strong>Lote de pago:</strong> fecha del batch para Payana
                    <input type="date" value={form.lote} onChange={e=>upd("lote",e.target.value)}
                      style={{padding:"3px 8px",border:`1px solid #fde68a`,borderRadius:3,fontSize:12,fontFamily:"'Jost',sans-serif",background:WHT}}/>
                  </div>

                  <FGrp label={<span style={{display:"flex",justifyContent:"space-between",width:"100%"}}>
                    <span>Concepto / Descripción del pago *</span>
                    <span style={{fontWeight:400,color:form.concepto?.length>=38?"#e74c3c":"#aaa"}}>{(form.concepto||"").length} / 40</span>
                  </span>}>
                    <input {...PINP()} value={form.concepto} onChange={e=>upd("concepto",e.target.value.slice(0,40))} placeholder="Ej: Arreglo lavadora Casa Moneda" required maxLength={40}/>
                  </FGrp>

                  <div style={{borderTop:`1px solid ${BRD}`,paddingTop:12}}>
                    <SecHead>Proveedor</SecHead>
                    {/* Autocomplete search */}
                    <div style={{position:"relative",marginBottom:12}}>
                      <FLbl>Buscar por nombre o NIT</FLbl>
                      <input {...PINP()} value={provSearch} onChange={e=>onProvSearch(e.target.value)} placeholder="Escribe nombre o NIT…" autoComplete="off"/>
                      {provSugs.length>0 && (
                        <div style={{position:"absolute",top:"100%",left:0,right:0,background:WHT,border:`1px solid ${BRD}`,borderTop:"none",borderRadius:"0 0 4px 4px",maxHeight:180,overflowY:"auto",zIndex:50,boxShadow:"0 4px 12px rgba(0,0,0,.1)"}}>
                          {provSugs.map(p=>(
                            <div key={p.provId} onClick={()=>selectProvSug(p)}
                              style={{padding:"8px 12px",cursor:"pointer",borderBottom:`1px solid ${BRD}`,fontSize:12}}
                              onMouseEnter={e=>e.currentTarget.style.background=BG} onMouseLeave={e=>e.currentTarget.style.background=WHT}>
                              <div style={{fontWeight:600,color:DARK}}>{p.provNombre}</div>
                              <div style={{fontSize:10,color:MUT}}>{p.provTipoId} {p.provId} · {p.banco} · {p.tipoCuenta}</div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <div style={{display:"flex",gap:12,flexWrap:"wrap"}}>
                      <FGrp label="Tipo ID" half><select {...PSEL()} value={form.provTipoId} onChange={e=>upd("provTipoId",e.target.value)}>{TIPO_ID.map(t=><option key={t}>{t}</option>)}</select></FGrp>
                      <FGrp label="Número ID" half><input {...PINP()} value={form.provId} onChange={e=>upd("provId",e.target.value)} placeholder="890801748"/></FGrp>
                      <FGrp label="Nombre Proveedor *"><input {...PINP()} value={form.provNombre} onChange={e=>{upd("provNombre",e.target.value);setProvSearch(e.target.value);}} placeholder="MABE SERVICIOS" required/></FGrp>
                    </div>
                  </div>

                  <div style={{borderTop:`1px solid ${BRD}`,paddingTop:12}}>
                    <SecHead>Cuenta Bancaria</SecHead>
                    <div style={{display:"flex",gap:12,flexWrap:"wrap"}}>
                      <FGrp label="Banco" half><select {...PSEL()} value={form.banco} onChange={e=>upd("banco",e.target.value)}>{BANCOS.map(b=><option key={b}>{b}</option>)}</select></FGrp>
                      <FGrp label="Tipo de Cuenta" half><select {...PSEL()} value={form.tipoCuenta} onChange={e=>upd("tipoCuenta",e.target.value)}>{TIPO_CTA.map(t=><option key={t}>{t}</option>)}</select></FGrp>
                      <FGrp label="Número de Cuenta"><input {...PINP()} value={form.numeroCuenta} onChange={e=>upd("numeroCuenta",e.target.value)} placeholder="07080174803"/></FGrp>
                    </div>
                  </div>

                  <div style={{borderTop:`1px solid ${BRD}`,paddingTop:12}}>
                    <SecHead>Monto</SecHead>
                    <div style={{display:"flex",gap:12,flexWrap:"wrap"}}>
                      <FGrp label="Monto *" half><input {...PINP()} type="number" min="0" value={form.amount} onChange={e=>upd("amount",e.target.value)} placeholder="349000" required/></FGrp>
                      <FGrp label="Moneda" half><select {...PSEL()} value={form.currency} onChange={e=>upd("currency",e.target.value)}>{["COP","USD","MXN"].map(c=><option key={c}>{c}</option>)}</select></FGrp>
                    </div>
                  </div>

                  <div style={{borderTop:`1px solid ${BRD}`,paddingTop:12}}>
                    <SecHead>Clasificación</SecHead>
                    <div style={{display:"flex",gap:12,flexWrap:"wrap"}}>
                      <FGrp label="Área" half><select {...PSEL()} value={form.area} onChange={e=>upd("area",e.target.value)}>{AREAS.map(a=><option key={a}>{a}</option>)}</select></FGrp>
                      <FGrp label="Clase" half><select {...PSEL()} value={form.clase} onChange={e=>upd("clase",e.target.value)}>{CLASES.map(c=><option key={c}>{c}</option>)}</select></FGrp>
                      <FGrp label="Category / Service"><select {...PSEL()} value={form.category} onChange={e=>upd("category",e.target.value)}><option value="">— seleccionar —</option>{CATS.map(c=><option key={c}>{c}</option>)}</select></FGrp>
                      <FGrp label="Prioridad" half><select {...PSEL()} value={form.priority} onChange={e=>upd("priority",e.target.value)}>{PRIOS.map(p=><option key={p}>{p}</option>)}</select></FGrp>
                      <FGrp label="Fecha Vencimiento *" half><input {...PINP()} type="date" value={form.dueDate} onChange={e=>upd("dueDate",e.target.value)} required/></FGrp>
                    </div>
                  </div>

                  <div style={{borderTop:`1px solid ${BRD}`,paddingTop:12}}>
                    <SecHead>Info adicional</SecHead>
                    <div style={{display:"flex",gap:12,flexWrap:"wrap"}}>
                      <FGrp label="Cliente - Centro de Costos"><input {...PINP()} value={form.client} onChange={e=>upd("client",e.target.value)} placeholder="Nombre del cliente de Slack"/></FGrp>
                      <FGrp label="Solicitado por" half><input {...PINP()} value={form.requestedBy} onChange={e=>upd("requestedBy",e.target.value)}/></FGrp>
                      <FGrp label="Asignado a" half><input {...PINP()} value={form.assignedTo} onChange={e=>upd("assignedTo",e.target.value)}/></FGrp>
                      <FGrp label="Frecuencia de Pago" half><select {...PSEL()} value={form.payFreq} onChange={e=>upd("payFreq",e.target.value)}>{FREQS.map(f=><option key={f}>{f}</option>)}</select></FGrp>
                      <FGrp label="Link Factura / Cuenta de cobro"><input {...PINP()} value={form.invoiceUrl} onChange={e=>upd("invoiceUrl",e.target.value)} placeholder="https://…"/></FGrp>
                      <FGrp label="Soporte de Pago">
                        {form.soporteUrl ? (
                          <div style={{display:"flex",gap:8,alignItems:"center"}}>
                            <a href={form.soporteUrl} target="_blank" rel="noreferrer" style={{fontSize:12,color:"#2563eb"}}>📎 Ver soporte</a>
                            <button type="button" onClick={()=>upd("soporteUrl","")} style={{fontSize:10,padding:"2px 6px",border:`1px solid ${BRD}`,borderRadius:3,background:WHT,cursor:"pointer"}}>Quitar</button>
                          </div>
                        ) : (
                          <div style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center"}}>
                            <label style={{display:"flex",alignItems:"center",gap:6,padding:"6px 10px",border:`1px dashed ${BRD}`,borderRadius:4,cursor:"pointer",fontSize:12,color:MUT,flexShrink:0}}>
                              📎 Subir archivo
                              <input type="file" accept="image/*,application/pdf" style={{display:"none"}}
                                onChange={async e=>{
                                  const file = e.target.files[0]; if(!file) return;
                                  const tmpId = editId||Date.now().toString(36);
                                  try { const url = await uploadSoporte(file,tmpId); upd("soporteUrl",url); showToastMsg("📎 Soporte adjuntado"); }
                                  catch(ex) { showToastMsg("⚠️ Upload fallido — pega el link manualmente"); }
                                }}/>
                            </label>
                            <span style={{fontSize:11,color:MUT}}>o</span>
                            <input {...PINP({flex:"1 1 180px"})} value={form.soporteUrl||""} onChange={e=>upd("soporteUrl",e.target.value)} placeholder="https://drive.google.com/…"/>
                          </div>
                        )}
                      </FGrp>
                      <FGrp label="Notas / Observaciones"><textarea rows={2} {...PINP({resize:"vertical"})} value={form.notes} onChange={e=>upd("notes",e.target.value)}/></FGrp>
                    </div>
                    <label style={{fontSize:12,display:"flex",alignItems:"center",gap:6,cursor:"pointer",marginTop:10}}>
                      <input type="checkbox" checked={!!form.prebill} onChange={e=>upd("prebill",e.target.checked)}/> ¿Pagó Prebill?
                    </label>
                  </div>

                  <div style={{display:"flex",gap:10,justifyContent:"flex-end",paddingTop:8,borderTop:`1px solid ${BRD}`}}>
                    <button type="button" onClick={()=>setShowForm(false)} style={{padding:"8px 18px",fontSize:12,fontFamily:"'Jost',sans-serif",border:`1px solid ${BRD}`,borderRadius:4,background:WHT,cursor:"pointer"}}>Cancelar</button>
                    <button type="submit" disabled={saving} style={{padding:"8px 22px",fontSize:12,fontFamily:"'Jost',sans-serif",border:"none",borderRadius:4,background:GOLD,color:WHT,cursor:"pointer",fontWeight:700}}>
                      {saving?"Guardando…":"Guardar solicitud"}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* Provider Manager Modal */}
          {showProvMgr && (
            <div onClick={e=>{if(e.target===e.currentTarget)setShowProvMgr(false);}} style={{position:"fixed",inset:0,background:"rgba(0,0,0,.45)",display:"flex",alignItems:"center",justifyContent:"center",zIndex:1010,padding:20}}>
              <div style={{background:WHT,borderRadius:12,width:"100%",maxWidth:720,maxHeight:"90vh",overflowY:"auto",boxShadow:"0 20px 60px rgba(0,0,0,.25)"}}>
                <div style={{padding:"16px 22px",borderBottom:`1px solid ${BRD}`,display:"flex",alignItems:"center",justifyContent:"space-between",position:"sticky",top:0,background:WHT,zIndex:1}}>
                  <span style={{fontSize:15,fontWeight:700,color:DARK}}>📋 Base de Proveedores ({providers.length})</span>
                  <button onClick={()=>setShowProvMgr(false)} style={{fontSize:22,background:"none",border:"none",cursor:"pointer",color:MUT}}>×</button>
                </div>
                <div style={{padding:"16px 22px"}}>
                  {/* Add new provider form */}
                  <div style={{background:BG,borderRadius:8,padding:"14px 16px",marginBottom:20,border:`1px solid ${BRD}`}}>
                    <div style={{fontSize:12,fontWeight:700,color:DARK,marginBottom:10}}>+ Agregar Proveedor</div>
                    <div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"flex-end"}}>
                      <div style={{flex:"1 1 80px"}}>
                        <div style={{fontSize:10,color:MUT,marginBottom:3}}>Tipo ID</div>
                        <select value={newProvForm.provTipoId} onChange={e=>setNewProvForm(f=>({...f,provTipoId:e.target.value}))}
                          style={{width:"100%",padding:"5px 7px",border:`1px solid ${BRD}`,borderRadius:4,fontSize:12,fontFamily:"'Jost',sans-serif"}}>
                          {TIPO_ID.map(t=><option key={t}>{t}</option>)}
                        </select>
                      </div>
                      <div style={{flex:"1 1 120px"}}>
                        <div style={{fontSize:10,color:MUT,marginBottom:3}}>Número ID</div>
                        <input value={newProvForm.provId} onChange={e=>setNewProvForm(f=>({...f,provId:e.target.value}))}
                          placeholder="890801748" style={{width:"100%",padding:"5px 7px",border:`1px solid ${BRD}`,borderRadius:4,fontSize:12,fontFamily:"'Jost',sans-serif",boxSizing:"border-box"}}/>
                      </div>
                      <div style={{flex:"2 1 180px"}}>
                        <div style={{fontSize:10,color:MUT,marginBottom:3}}>Nombre Proveedor *</div>
                        <input value={newProvForm.provNombre} onChange={e=>setNewProvForm(f=>({...f,provNombre:e.target.value}))}
                          placeholder="MABE SERVICIOS S.A.S." style={{width:"100%",padding:"5px 7px",border:`1px solid ${BRD}`,borderRadius:4,fontSize:12,fontFamily:"'Jost',sans-serif",boxSizing:"border-box"}}/>
                      </div>
                      <div style={{flex:"1 1 130px"}}>
                        <div style={{fontSize:10,color:MUT,marginBottom:3}}>Banco</div>
                        <select value={newProvForm.banco} onChange={e=>setNewProvForm(f=>({...f,banco:e.target.value}))}
                          style={{width:"100%",padding:"5px 7px",border:`1px solid ${BRD}`,borderRadius:4,fontSize:12,fontFamily:"'Jost',sans-serif"}}>
                          {BANCOS.map(b=><option key={b}>{b}</option>)}
                        </select>
                      </div>
                      <div style={{flex:"1 1 130px"}}>
                        <div style={{fontSize:10,color:MUT,marginBottom:3}}>Tipo Cuenta</div>
                        <select value={newProvForm.tipoCuenta} onChange={e=>setNewProvForm(f=>({...f,tipoCuenta:e.target.value}))}
                          style={{width:"100%",padding:"5px 7px",border:`1px solid ${BRD}`,borderRadius:4,fontSize:12,fontFamily:"'Jost',sans-serif"}}>
                          {TIPO_CTA.map(t=><option key={t}>{t}</option>)}
                        </select>
                      </div>
                      <div style={{flex:"1 1 130px"}}>
                        <div style={{fontSize:10,color:MUT,marginBottom:3}}>Nro. Cuenta</div>
                        <input value={newProvForm.numeroCuenta} onChange={e=>setNewProvForm(f=>({...f,numeroCuenta:e.target.value}))}
                          placeholder="07080174803" style={{width:"100%",padding:"5px 7px",border:`1px solid ${BRD}`,borderRadius:4,fontSize:12,fontFamily:"'Jost',sans-serif",boxSizing:"border-box"}}/>
                      </div>
                      <button onClick={async()=>{
                        if(!newProvForm.provNombre) return alert("Nombre requerido");
                        const entry = {...newProvForm};
                        const already = providers.find(p=>p.provId===entry.provId && p.provNombre===entry.provNombre);
                        if(already) return alert("Proveedor ya existe");
                        const updated = [entry, ...providers];
                        setProviders(updated);
                        try { await saveProviderDB(updated); showToastMsg("✅ Proveedor guardado"); } catch(e) { showToastMsg("Error: "+e.message); }
                        setNewProvForm({ provId:"", provNombre:"", provTipoId:"NIT", banco:"BANCOLOMBIA", tipoCuenta:"Cuenta de Ahorro", numeroCuenta:"" });
                      }} style={{padding:"6px 14px",background:GOLD,color:WHT,border:"none",borderRadius:4,fontSize:12,fontFamily:"'Jost',sans-serif",cursor:"pointer",fontWeight:700,whiteSpace:"nowrap",flexShrink:0}}>
                        + Guardar
                      </button>
                    </div>
                  </div>
                  {/* Provider list */}
                  <div style={{overflowX:"auto"}}>
                    <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
                      <thead>
                        <tr style={{background:BG,borderBottom:`1px solid ${BRD}`}}>
                          {["Tipo ID","ID","Nombre","Banco","Tipo Cta","Nro. Cuenta",""].map(h=>(
                            <th key={h} style={{padding:"7px 10px",textAlign:"left",fontWeight:600,color:MUT,fontSize:10,textTransform:"uppercase",letterSpacing:.4}}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {providers.length===0 && (
                          <tr><td colSpan={7} style={{padding:"24px",textAlign:"center",color:MUT,fontSize:12}}>Sin proveedores. Agrega el primero arriba.</td></tr>
                        )}
                        {providers.map((p,i)=>(
                          <tr key={p.provId+i} style={{borderBottom:`1px solid ${BRD}`,background:i%2===0?WHT:BG}}>
                            <td style={{padding:"7px 10px",color:MUT,fontSize:11}}>{p.provTipoId||"—"}</td>
                            <td style={{padding:"7px 10px",fontFamily:"monospace",color:MUT,fontSize:11}}>{p.provId||"—"}</td>
                            <td style={{padding:"7px 10px",fontWeight:600,color:DARK}}>{p.provNombre||"—"}</td>
                            <td style={{padding:"7px 10px",color:MUT,fontSize:11}}>{p.banco||"—"}</td>
                            <td style={{padding:"7px 10px",color:MUT,fontSize:11}}>{p.tipoCuenta||"—"}</td>
                            <td style={{padding:"7px 10px",fontFamily:"monospace",color:MUT,fontSize:11}}>{p.numeroCuenta||"—"}</td>
                            <td style={{padding:"7px 10px"}}>
                              <button onClick={async()=>{
                                if(!confirm(`Eliminar "${p.provNombre}"?`)) return;
                                const updated = providers.filter((_,j)=>j!==i);
                                setProviders(updated);
                                try { await saveProviderDB(updated); showToastMsg("Proveedor eliminado"); } catch {}
                              }} style={{fontSize:10,padding:"2px 8px",border:"1px solid #fca5a5",borderRadius:3,background:"#fff5f5",color:"#dc2626",cursor:"pointer",fontFamily:"'Jost',sans-serif"}}>✕</button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </Shell>
  );
}

// ─── DATA LAYER: CHECK-IN / CONCIERGE ─────────────────────────────────────────
async function loadCheckin() {
  const { data, error } = await supabase.from("kickoffs").select("data").eq("id", "finance_checkin_v1").single();
  if (error) throw new Error(error.message);
  const d = data?.data || {};
  const notes = typeof d.internalNotes === "string" ? JSON.parse(d.internalNotes) : (d.internalNotes || {});
  return notes.rows || [];
}
async function saveCheckin(rows) {
  const { data: existing, error: fetchErr } = await supabase.from("kickoffs").select("data").eq("id", "finance_checkin_v1").single();
  if (fetchErr) throw new Error(fetchErr.message);
  const d = existing?.data || {};
  const notes = typeof d.internalNotes === "string" ? JSON.parse(d.internalNotes) : (d.internalNotes || {});
  const merged = { ...d, internalNotes: JSON.stringify({ ...notes, rows }) };
  const { error } = await supabase.from("kickoffs").update({ data: merged }).eq("id", "finance_checkin_v1");
  if (error) throw new Error(error.message);
}

const CHECKIN_COLS = [
  { key:"client",        label:"Cliente",        w:160, num:false },
  { key:"conciergeRep",  label:"Concierge",      w:110, num:false },
  { key:"logisticRep",   label:"Logística",      w:110, num:false },
  { key:"date",          label:"Fecha",          w:100, num:false, date:true },
  { key:"hour",          label:"Hora",           w:80,  num:false },
  { key:"city",          label:"Ciudad",         w:130, num:false },
  { key:"category",      label:"Categoría",      w:110, num:false },
  { key:"description",   label:"Descripción",    w:180, num:false },
  { key:"type",          label:"Tipo",           w:110, num:false },
  { key:"people",        label:"Pax",            w:55,  num:true  },
  { key:"provider",      label:"Proveedor",      w:130, num:false },
  { key:"precioCliente", label:"$ Cliente",      w:110, num:true  },
  { key:"precioProv",    label:"$ Prov",         w:100, num:true  },
  { key:"ganancia",      label:"Ganancia",       w:100, num:true  },
  { key:"margen",        label:"Margen",         w:80,  num:true  },
];

export function FinanceCheckin() {
  const [rows,    setRows]    = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving,  setSaving]  = useState(false);
  const [saved,   setSaved]   = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [err,     setErr]     = useState("");
  const [search,  setSearch]  = useState("");
  const [cityF,   setCityF]   = useState("all");
  const [catF,    setCatF]    = useState("all");
  const [repF,    setRepF]    = useState("all");
  const [monthF,  setMonthF]  = useState("all");
  const [sortCol, setSortCol] = useState("date");
  const [sortDir, setSortDir] = useState(1);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  const load = useCallback(async () => {
    setLoading(true); setErr(""); setIsDirty(false);
    try { setRows(await loadCheckin()); }
    catch(e) { setErr("Error cargando: "+e.message); }
    setLoading(false);
  }, []);
  useEffect(()=>{ load(); }, [load]);

  useEffect(()=>{
    const h = e => { if(isDirty){ e.preventDefault(); e.returnValue=""; } };
    window.addEventListener("beforeunload", h);
    return ()=>window.removeEventListener("beforeunload", h);
  },[isDirty]);

  const handleSave = async () => {
    setSaving(true); setErr("");
    try {
      await saveCheckin(rowsRef.current);
      setIsDirty(false); setSaved(true);
      setTimeout(()=>setSaved(false), 2500);
    } catch(e) { setErr("Error guardando: "+e.message); }
    setSaving(false);
  };

  const patchRow = useCallback((idx, field, val) => {
    setRows(prev => prev.map((r,i) => i===idx ? {...r,[field]:val} : r));
    setIsDirty(true);
  }, []);

  const addRow = () => {
    const blank = { client:"", conciergeRep:"", logisticRep:"", date:"", hour:"",
      city:"", category:"", description:"", type:"", people:"", provider:"",
      precioCliente:"", precioProv:"", ganancia:"", margen:"" };
    setRows(prev => [blank, ...prev]);
    setIsDirty(true);
  };

  const deleteRow = (idx) => {
    if (!confirm("¿Eliminar esta fila?")) return;
    setRows(prev => prev.filter((_,i)=>i!==idx));
    setIsDirty(true);
  };

  const cityOpts = ["all",...[...new Set(rows.map(r=>r.city).filter(Boolean))].sort()];
  const catOpts  = ["all",...[...new Set(rows.map(r=>r.category).filter(Boolean))].sort()];
  const repOpts  = ["all",...[...new Set([...rows.map(r=>r.conciergeRep),...rows.map(r=>r.logisticRep)].filter(Boolean))].sort()];
  const months   = ["all",...[...new Set(rows.map(r=>r.date?.slice(0,7)).filter(Boolean))].sort()];

  const filteredIdxs = rows.reduce((acc,r,i)=>{
    if (cityF!=="all"  && r.city!==cityF)   return acc;
    if (catF!=="all"   && r.category!==catF) return acc;
    if (repF!=="all"   && r.conciergeRep!==repF && r.logisticRep!==repF) return acc;
    if (monthF!=="all" && r.date?.slice(0,7)!==monthF) return acc;
    if (search) {
      const q=search.toLowerCase();
      if (!(r.client||"").toLowerCase().includes(q) &&
          !(r.description||"").toLowerCase().includes(q) &&
          !(r.provider||"").toLowerCase().includes(q) &&
          !(r.city||"").toLowerCase().includes(q)) return acc;
    }
    acc.push(i);
    return acc;
  },[]);

  const sorted = [...filteredIdxs].sort((ai,bi)=>{
    const a=rows[ai][sortCol]??"", b=rows[bi][sortCol]??"";
    return a<b?-sortDir:a>b?sortDir:0;
  });

  const totalCliente = sorted.reduce((s,i)=>s+(parseFloat(rows[i].precioCliente)||0),0);
  const totalProv    = sorted.reduce((s,i)=>s+(parseFloat(rows[i].precioProv)||0),0);
  const totalGan     = sorted.reduce((s,i)=>s+(parseFloat(rows[i].ganancia)||0),0);
  const avgMargen    = sorted.length ? sorted.reduce((s,i)=>s+(parseFloat(rows[i].margen)||0),0)/sorted.length : 0;

  const fmtCOP = n => { const v=Math.abs(parseFloat(n)||0); return "$"+Math.round(v).toLocaleString("es-CO")+" COP"; };
  const fmtPct = n => (parseFloat(n)*100).toFixed(0)+"%";

  const thStyle = (col) => ({
    padding:"8px 10px", textAlign:"left", fontWeight:600, color:DARK, whiteSpace:"nowrap",
    fontSize:11, cursor:"pointer", userSelect:"none", position:"sticky", top:0, zIndex:1,
    background: sortCol===col ? "#e8e0d4" : BG, borderBottom:`1px solid ${BRD}`,
  });
  const sortBy = (col) => { if(sortCol===col) setSortDir(d=>-d); else { setSortCol(col); setSortDir(1); } };

  // Group rows by client for visual clarity
  const groups = [];
  let curClient = null;
  sorted.forEach(rowIdx => {
    const cl = rows[rowIdx].client || "";
    if (cl !== curClient) { curClient = cl; groups.push({client:cl, idxs:[]}); }
    groups[groups.length-1].idxs.push(rowIdx);
  });

  return (
    <Shell title="Check-In & Concierge" subtitle={`${sorted.length} de ${rows.length} servicios`}>
      {err && <Err msg={err} onRetry={load} />}

      {/* KPIs */}
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(160px,1fr))",gap:12,marginBottom:20}}>
        <KPICard label="Servicios" val={sorted.length} sub="en vista actual" />
        <KPICard label="Total Cliente" val={fmtCOP(totalCliente)} sub="ingresos brutos" color={GOLD} />
        <KPICard label="Total Proveedor" val={fmtCOP(totalProv)} sub="costo proveedor" />
        <KPICard label="Ganancia" val={fmtCOP(totalGan)} sub={`Margen prom: ${fmtPct(avgMargen)}`} color="#059669" />
      </div>

      {/* Toolbar */}
      <div style={{display:"flex",gap:8,marginBottom:16,alignItems:"center",flexWrap:"wrap",
        background:WHT,border:`1px solid ${BRD}`,borderRadius:10,padding:"10px 12px"}}>
        <button onClick={addRow}
          style={{padding:"7px 14px",fontSize:12,fontWeight:600,background:GOLD,color:WHT,
            border:"none",borderRadius:8,cursor:"pointer",whiteSpace:"nowrap"}}>
          + Nueva fila
        </button>
        <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Buscar…"
          style={{...INP,width:150,padding:"7px 12px",fontSize:12}} />
        <select value={cityF} onChange={e=>setCityF(e.target.value)}
          style={{...INP,width:"auto",padding:"7px 10px",fontSize:12,minWidth:130}}>
          {cityOpts.map(c=><option key={c} value={c}>{c==="all"?"Ciudad":c}</option>)}
        </select>
        <select value={catF} onChange={e=>setCatF(e.target.value)}
          style={{...INP,width:"auto",padding:"7px 10px",fontSize:12,minWidth:110}}>
          {catOpts.map(c=><option key={c} value={c}>{c==="all"?"Categoría":c}</option>)}
        </select>
        <select value={repF} onChange={e=>setRepF(e.target.value)}
          style={{...INP,width:"auto",padding:"7px 10px",fontSize:12,minWidth:120}}>
          {repOpts.map(r=><option key={r} value={r}>{r==="all"?"Rep":r}</option>)}
        </select>
        <select value={monthF} onChange={e=>setMonthF(e.target.value)}
          style={{...INP,width:"auto",padding:"7px 10px",fontSize:12,minWidth:120}}>
          {months.map(m=><option key={m} value={m}>{m==="all"?"Mes":monthLabel(m)}</option>)}
        </select>
        <div style={{marginLeft:"auto",display:"flex",alignItems:"center",gap:10}}>
          {saved && <span style={{fontSize:12,color:"#059669",fontWeight:600}}>✓ Guardado</span>}
          {isDirty && !saving && <span style={{fontSize:11,color:GOLD}}>Cambios sin guardar</span>}
          <button onClick={handleSave} disabled={saving||(!isDirty&&!saved)}
            style={{padding:"8px 20px",fontSize:13,fontWeight:700,whiteSpace:"nowrap",border:"none",borderRadius:8,
              cursor:isDirty||saving?"pointer":"default",transition:"background .2s",
              background:saving?MUT:isDirty?"#059669":saved?"#d1fae5":"#e5e7eb",
              color:saving||isDirty?WHT:saved?"#065f46":"#9ca3af"}}>
            {saving?"Guardando…":saved?"✓ Guardado":isDirty?"💾 Guardar cambios":"Sin cambios"}
          </button>
        </div>
      </div>

      {/* Table */}
      {loading ? <Spinner /> : (
        <div style={{background:WHT,border:`1px solid ${BRD}`,borderRadius:12,overflow:"hidden"}}>
          <div style={{overflowX:"auto"}}>
            <table style={{width:"100%",borderCollapse:"collapse",fontSize:12,tableLayout:"fixed"}}>
              <colgroup>
                {CHECKIN_COLS.map(c=><col key={c.key} style={{width:c.w}}/>)}
                <col style={{width:40}}/>
              </colgroup>
              <thead>
                <tr style={{background:BG}}>
                  {CHECKIN_COLS.map(c=>(
                    <th key={c.key} style={thStyle(c.key)} onClick={()=>sortBy(c.key)}>
                      {c.label}{sortCol===c.key ? (sortDir>0?" ↑":" ↓") : ""}
                    </th>
                  ))}
                  <th style={{...thStyle("_del"),cursor:"default"}}/>
                </tr>
              </thead>
              <tbody>
                {groups.length === 0 && (
                  <tr><td colSpan={CHECKIN_COLS.length+1} style={{padding:40,textAlign:"center",color:MUT}}>Sin resultados</td></tr>
                )}
                {groups.map((grp,gi) => (
                  <Fragment key={gi}>
                    {/* Client group header */}
                    <tr style={{background:"#f0ebe3"}}>
                      <td colSpan={CHECKIN_COLS.length+1}
                        style={{padding:"5px 12px",fontSize:11,fontWeight:700,color:DARK,letterSpacing:".04em"}}>
                        {grp.client || "—"}
                        <span style={{marginLeft:10,fontWeight:400,color:MUT}}>
                          {grp.idxs.length} servicio{grp.idxs.length!==1?"s":""}
                        </span>
                      </td>
                    </tr>
                    {grp.idxs.map((rowIdx,ri) => {
                      const r = rows[rowIdx];
                      const isEven = ri%2===0;
                      return (
                        <tr key={rowIdx} style={{background:isEven?WHT:"#faf9f7",borderBottom:`1px solid ${BRD}`}}>
                          {CHECKIN_COLS.map(col => {
                            const val = r[col.key] ?? "";
                            const isMargen = col.key==="margen";
                            const isGan   = col.key==="ganancia";
                            const isMoney = ["precioCliente","precioProv","ganancia"].includes(col.key);
                            const display = isMargen ? fmtPct(val) : isMoney ? fmtCOP(val) : (col.date?fmtDate(val):(val||""));
                            return (
                              <td key={col.key} style={{padding:"6px 10px",verticalAlign:"middle",
                                color: isGan&&parseFloat(val)>0?"#059669":isGan&&parseFloat(val)<0?"#dc2626":DARK,
                                fontWeight: isMoney&&col.key==="ganancia"?600:400}}>
                                <EditCell
                                  value={val}
                                  field={col.key}
                                  isNum={col.num}
                                  isDate={col.date}
                                  onSave={v=>patchRow(rowIdx,col.key,v)}
                                />
                              </td>
                            );
                          })}
                          <td style={{padding:"4px 6px",textAlign:"center"}}>
                            <button onClick={()=>deleteRow(rowIdx)}
                              style={{background:"none",border:"none",cursor:"pointer",color:"#dc2626",fontSize:14,padding:2}}>
                              ×
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Shell>
  );
}

// ─── DATA LAYER: TRANSPORT ────────────────────────────────────────────────────
async function loadTransport() {
  const { data, error } = await supabase.from("kickoffs").select("data").eq("id", "finance_transport_v1").single();
  if (error) throw new Error(error.message);
  const d = data?.data || {};
  const notes = typeof d.internalNotes === "string" ? JSON.parse(d.internalNotes) : (d.internalNotes || {});
  return notes.rows || [];
}
async function saveTransport(rows) {
  const { data: existing, error: fetchErr } = await supabase.from("kickoffs").select("data").eq("id", "finance_transport_v1").single();
  if (fetchErr) throw new Error(fetchErr.message);
  const d = existing?.data || {};
  const notes = typeof d.internalNotes === "string" ? JSON.parse(d.internalNotes) : (d.internalNotes || {});
  const merged = { ...d, internalNotes: JSON.stringify({ ...notes, rows }) };
  const { error } = await supabase.from("kickoffs").update({ data: merged }).eq("id", "finance_transport_v1");
  if (error) throw new Error(error.message);
}

const TRANSPORT_COLS = [
  { key:"client",       label:"Cliente",     w:150, num:false },
  { key:"logisticRep",  label:"Logística",   w:110, num:false },
  { key:"date",         label:"Fecha",       w:95,  num:false, date:true },
  { key:"hour",         label:"Hora",        w:80,  num:false },
  { key:"city",         label:"Ciudad",      w:130, num:false },
  { key:"provider",     label:"Proveedor",   w:120, num:false },
  { key:"vehiculo",     label:"Vehículo",    w:90,  num:false },
  { key:"flight",       label:"Vuelo",       w:80,  num:false },
  { key:"recorrido",    label:"Recorrido",   w:200, num:false },
  { key:"people",       label:"Pax",         w:55,  num:true  },
  { key:"status",       label:"Estado",      w:90,  num:false },
  { key:"precioProv",   label:"$ Prov",      w:90,  num:true  },
  { key:"precioCliente",label:"$ Cliente",   w:95,  num:true  },
];

export function FinanceTransporte() {
  const [rows,    setRows]    = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving,  setSaving]  = useState(false);
  const [saved,   setSaved]   = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [err,     setErr]     = useState("");
  const [search,  setSearch]  = useState("");
  const [cityF,   setCityF]   = useState("all");
  const [repF,    setRepF]    = useState("all");
  const [monthF,  setMonthF]  = useState("all");
  const [sortCol, setSortCol] = useState("date");
  const [sortDir, setSortDir] = useState(1);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  const load = useCallback(async () => {
    setLoading(true); setErr(""); setIsDirty(false);
    try { setRows(await loadTransport()); }
    catch(e) { setErr("Error cargando: "+e.message); }
    setLoading(false);
  }, []);
  useEffect(()=>{ load(); }, [load]);

  useEffect(()=>{
    const h = e => { if(isDirty){ e.preventDefault(); e.returnValue=""; } };
    window.addEventListener("beforeunload", h);
    return ()=>window.removeEventListener("beforeunload", h);
  },[isDirty]);

  const handleSave = async () => {
    setSaving(true); setErr("");
    try {
      await saveTransport(rowsRef.current);
      setIsDirty(false); setSaved(true);
      setTimeout(()=>setSaved(false), 2500);
    } catch(e) { setErr("Error guardando: "+e.message); }
    setSaving(false);
  };

  const patchRow = useCallback((idx, field, val) => {
    setRows(prev => prev.map((r,i) => i===idx ? {...r,[field]:val} : r));
    setIsDirty(true);
  }, []);

  const addRow = () => {
    const blank = { client:"", logisticRep:"", date:"", hour:"", city:"", provider:"",
      vehiculo:"", flight:"", recorrido:"", people:"", status:"", precioProv:"", precioCliente:"" };
    setRows(prev => [blank, ...prev]);
    setIsDirty(true);
  };

  const deleteRow = (idx) => {
    if (!confirm("¿Eliminar esta fila?")) return;
    setRows(prev => prev.filter((_,i)=>i!==idx));
    setIsDirty(true);
  };

  const cityOpts  = ["all",...[...new Set(rows.map(r=>r.city).filter(Boolean))].sort()];
  const repOpts   = ["all",...[...new Set(rows.map(r=>r.logisticRep).filter(Boolean))].sort()];
  const months    = ["all",...[...new Set(rows.map(r=>r.date?.slice(0,7)).filter(Boolean))].sort()];

  const filteredIdxs = rows.reduce((acc,r,i)=>{
    if (cityF!=="all"  && r.city!==cityF)         return acc;
    if (repF!=="all"   && r.logisticRep!==repF)   return acc;
    if (monthF!=="all" && r.date?.slice(0,7)!==monthF) return acc;
    if (search) {
      const q=search.toLowerCase();
      if (!(r.client||"").toLowerCase().includes(q) &&
          !(r.recorrido||"").toLowerCase().includes(q) &&
          !(r.provider||"").toLowerCase().includes(q) &&
          !(r.flight||"").toLowerCase().includes(q)) return acc;
    }
    acc.push(i);
    return acc;
  },[]);

  const sorted = [...filteredIdxs].sort((ai,bi)=>{
    const a=rows[ai][sortCol]??"", b=rows[bi][sortCol]??"";
    return a<b?-sortDir:a>b?sortDir:0;
  });

  const totalCliente = sorted.reduce((s,i)=>s+(parseFloat(rows[i].precioCliente)||0),0);
  const totalProv    = sorted.reduce((s,i)=>s+(parseFloat(rows[i].precioProv)||0),0);
  const fmtCOP = n => "$"+Math.round(Math.abs(parseFloat(n)||0)).toLocaleString("es-CO")+" COP";

  const thStyle = (col) => ({
    padding:"8px 10px", textAlign:"left", fontWeight:600, color:DARK, whiteSpace:"nowrap",
    fontSize:11, cursor:"pointer", userSelect:"none", position:"sticky", top:0, zIndex:1,
    background: sortCol===col ? "#e8e0d4" : BG, borderBottom:`1px solid ${BRD}`,
  });
  const sortBy = (col) => { if(sortCol===col) setSortDir(d=>-d); else { setSortCol(col); setSortDir(1); } };

  const groups = [];
  let curClient = null;
  sorted.forEach(rowIdx => {
    const cl = rows[rowIdx].client || "";
    if (cl !== curClient) { curClient = cl; groups.push({client:cl, idxs:[]}); }
    groups[groups.length-1].idxs.push(rowIdx);
  });

  return (
    <Shell title="Transporte" subtitle={`${sorted.length} de ${rows.length} servicios`}>
      {err && <Err msg={err} onRetry={load} />}

      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(150px,1fr))",gap:12,marginBottom:20}}>
        <KPICard label="Servicios" val={sorted.length} sub="en vista actual" />
        <KPICard label="Total Cliente" val={fmtCOP(totalCliente)} color={GOLD} />
        <KPICard label="Total Proveedor" val={fmtCOP(totalProv)} />
        <KPICard label="Ganancia" val={fmtCOP(totalCliente-totalProv)} color="#059669" />
      </div>

      <div style={{display:"flex",gap:8,marginBottom:16,alignItems:"center",flexWrap:"wrap",
        background:WHT,border:`1px solid ${BRD}`,borderRadius:10,padding:"10px 12px"}}>
        <button onClick={addRow}
          style={{padding:"7px 14px",fontSize:12,fontWeight:600,background:GOLD,color:WHT,
            border:"none",borderRadius:8,cursor:"pointer",whiteSpace:"nowrap"}}>
          + Nueva fila
        </button>
        <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Buscar…"
          style={{...INP,width:150,padding:"7px 12px",fontSize:12}} />
        <select value={cityF} onChange={e=>setCityF(e.target.value)}
          style={{...INP,width:"auto",padding:"7px 10px",fontSize:12,minWidth:130}}>
          {cityOpts.map(c=><option key={c} value={c}>{c==="all"?"Ciudad":c}</option>)}
        </select>
        <select value={repF} onChange={e=>setRepF(e.target.value)}
          style={{...INP,width:"auto",padding:"7px 10px",fontSize:12,minWidth:120}}>
          {repOpts.map(r=><option key={r} value={r}>{r==="all"?"Logística":r}</option>)}
        </select>
        <select value={monthF} onChange={e=>setMonthF(e.target.value)}
          style={{...INP,width:"auto",padding:"7px 10px",fontSize:12,minWidth:120}}>
          {months.map(m=><option key={m} value={m}>{m==="all"?"Mes":monthLabel(m)}</option>)}
        </select>
        <div style={{marginLeft:"auto",display:"flex",alignItems:"center",gap:10}}>
          {saved && <span style={{fontSize:12,color:"#059669",fontWeight:600}}>✓ Guardado</span>}
          {isDirty && !saving && <span style={{fontSize:11,color:GOLD}}>Cambios sin guardar</span>}
          <button onClick={handleSave} disabled={saving||(!isDirty&&!saved)}
            style={{padding:"8px 20px",fontSize:13,fontWeight:700,whiteSpace:"nowrap",border:"none",borderRadius:8,
              cursor:isDirty||saving?"pointer":"default",
              background:saving?MUT:isDirty?"#059669":saved?"#d1fae5":"#e5e7eb",
              color:saving||isDirty?WHT:saved?"#065f46":"#9ca3af"}}>
            {saving?"Guardando…":saved?"✓ Guardado":isDirty?"💾 Guardar cambios":"Sin cambios"}
          </button>
        </div>
      </div>

      {loading ? <Spinner /> : (
        <div style={{background:WHT,border:`1px solid ${BRD}`,borderRadius:12,overflow:"hidden"}}>
          <div style={{overflowX:"auto"}}>
            <table style={{width:"100%",borderCollapse:"collapse",fontSize:12,tableLayout:"fixed"}}>
              <colgroup>
                {TRANSPORT_COLS.map(c=><col key={c.key} style={{width:c.w}}/>)}
                <col style={{width:40}}/>
              </colgroup>
              <thead>
                <tr style={{background:BG}}>
                  {TRANSPORT_COLS.map(c=>(
                    <th key={c.key} style={thStyle(c.key)} onClick={()=>sortBy(c.key)}>
                      {c.label}{sortCol===c.key?(sortDir>0?" ↑":" ↓"):""}
                    </th>
                  ))}
                  <th style={{...thStyle("_del"),cursor:"default"}}/>
                </tr>
              </thead>
              <tbody>
                {groups.length===0 && (
                  <tr><td colSpan={TRANSPORT_COLS.length+1} style={{padding:40,textAlign:"center",color:MUT}}>Sin resultados</td></tr>
                )}
                {groups.map((grp,gi) => (
                  <Fragment key={gi}>
                    <tr style={{background:"#f0ebe3"}}>
                      <td colSpan={TRANSPORT_COLS.length+1}
                        style={{padding:"5px 12px",fontSize:11,fontWeight:700,color:DARK,letterSpacing:".04em"}}>
                        {grp.client || "—"}
                        <span style={{marginLeft:10,fontWeight:400,color:MUT}}>
                          {grp.idxs.length} transfer{grp.idxs.length!==1?"s":""}
                        </span>
                      </td>
                    </tr>
                    {grp.idxs.map((rowIdx,ri) => {
                      const r = rows[rowIdx];
                      return (
                        <tr key={rowIdx} style={{background:ri%2===0?WHT:"#faf9f7",borderBottom:`1px solid ${BRD}`}}>
                          {TRANSPORT_COLS.map(col=>(
                            <td key={col.key} style={{padding:"6px 10px",verticalAlign:"middle"}}>
                              <EditCell value={r[col.key]??""} field={col.key} isNum={col.num} isDate={col.date}
                                onSave={v=>patchRow(rowIdx,col.key,v)} />
                            </td>
                          ))}
                          <td style={{padding:"4px 6px",textAlign:"center"}}>
                            <button onClick={()=>deleteRow(rowIdx)}
                              style={{background:"none",border:"none",cursor:"pointer",color:"#dc2626",fontSize:14,padding:2}}>
                              ×
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Shell>
  );
}
