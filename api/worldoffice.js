// World Office API v1 — crear facturas de venta
// Auth: WO usa JWT de sesión. Flujo:
//   1. POST {baseUrl}/login  { email: user+"#licencia#schema#"+licencia, password, canal:"WEB" }
//   2. Response Authorization header = JWT
//   3. Todas las llamadas: Authorization: {jwt}
// Config en Supabase kickoffs id=wo_session_v1:
//   { baseUrl, email, password, licenciaId }  ← cuenta API (Seguridad → Usuarios → Cuenta API)
// La API key de Configuración General → API (wo-api-...) es un identificador del key,
// NO es el JWT que va en el header. Necesitas credenciales de usuario Cuenta API.

import { createClient } from "@supabase/supabase-js";

const SB_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SB_KEY = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;

// Cache del JWT en memoria (válido ~24h por sesión de servidor)
let _jwtCache = null;
let _jwtExpiry = 0;

async function getSession() {
  const sb = createClient(SB_URL, SB_KEY);
  const { data } = await sb.from("kickoffs").select("data").eq("id", "wo_session_v1").single();
  if (!data?.data?.baseUrl || !data?.data?.email || !data?.data?.password) {
    throw new Error(
      "World Office no configurado. Agrega en Supabase kickoffs id=wo_session_v1 con: " +
      "{ baseUrl: 'https://tuempresa.worldoffice.cloud/', email: 'usuario@tuempresa.com#licencia#schema#LICENCIA_ID', password: '...', licenciaId: '...' }"
    );
  }
  return data.data;
}

async function getJWT() {
  if (_jwtCache && Date.now() < _jwtExpiry) return _jwtCache;

  const cfg = await getSession();
  const url = cfg.baseUrl.replace(/\/$/, "") + "/login";
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: cfg.email, password: cfg.password, canal: "WEB" }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`WO login failed ${res.status}: ${body.substring(0, 200)}`);
  }
  const jwt = res.headers.get("Authorization");
  if (!jwt) throw new Error("WO login OK pero sin JWT en Authorization header");
  _jwtCache = jwt;
  _jwtExpiry = Date.now() + 20 * 60 * 60 * 1000; // 20h
  return jwt;
}

async function getBaseUrl() {
  const cfg = await getSession();
  return cfg.baseUrl.replace(/\/$/, "");
}

async function woFetch(path, opts = {}) {
  const [jwt, base] = await Promise.all([getJWT(), getBaseUrl()]);
  const res = await fetch(`${base}/api/v1${path}`, {
    ...opts,
    headers: {
      Authorization: jwt,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(opts.headers || {}),
    },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`WO ${res.status}: ${JSON.stringify(json)}`);
  return json;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const { action, ...body } = req.body || {};

  try {

    // ── STATUS ──────────────────────────────────────
    if (action === "status") {
      await getJWT(); // throws if not configured / login fails
      return res.json({ connected: true });
    }

    // ── LISTAR TIPOS DE DOCUMENTO ────────────────────
    if (action === "list_doc_types") {
      const data = await woFetch("/documentos/listarTiposDocumento", { method: "GET" });
      return res.json({ ok: true, data });
    }

    // ── LISTAR TERCEROS (clientes) ────────────────────
    if (action === "list_terceros") {
      const data = await woFetch("/terceros/listarTerceros", { method: "GET" });
      return res.json({ ok: true, data });
    }

    // ── CREAR FACTURA DE VENTA ────────────────────────
    if (action === "crear_factura") {
      const {
        fecha,            // "YYYY-MM-DD"
        clienteNit,       // NIT del cliente (string)
        clienteNombre,    // nombre del cliente
        descripcion,      // descripción del servicio
        baseComision,     // valor base (sin IVA)
        currency = "COP", // moneda
        prefijo = "FV",   // prefijo de factura
        idFormaPago = 1,  // 1 = Contado (default)
        idMoneda = 1,     // 1 = COP (default)
        porcentajeIva = 19,
      } = body;

      if (!fecha || !baseComision) throw new Error("fecha y baseComision son requeridos");

      const base = Math.round(parseFloat(baseComision));
      const iva  = Math.round(base * porcentajeIva / 100);

      // Buscar o crear tercero por NIT
      let idTercero = null;
      if (clienteNit) {
        try {
          const terceros = await woFetch(`/terceros/buscarTercero?nit=${encodeURIComponent(clienteNit)}`, { method: "GET" });
          idTercero = terceros?.data?.[0]?.id || terceros?.[0]?.id || null;
        } catch (_) { /* tercero no encontrado, continúa sin id */ }
      }

      const payload = {
        documentoTipo: "FV",
        prefijo,
        fecha,
        idFormaPago,
        idMoneda,
        ...(idTercero ? { idTerceroExterno: idTercero } : {}),
        reglones: [
          {
            concepto:      descripcion || "Comisión de servicio",
            cantidad:      1,
            valorUnitario: base,
            porcentajeIva,
          },
        ],
      };

      const result = await woFetch("/documentos/crearDocumentoVenta", {
        method: "POST",
        body: JSON.stringify(payload),
      });

      return res.json({
        ok: true,
        fvt:   result?.prefijo && result?.numero ? `${result.prefijo}-${result.numero}` : result?.id,
        total: base + iva,
        raw:   result,
      });
    }

    return res.status(400).json({ error: `Acción desconocida: ${action}` });

  } catch (e) {
    console.error("WorldOffice error:", e.message);
    return res.status(500).json({ error: e.message });
  }
}
