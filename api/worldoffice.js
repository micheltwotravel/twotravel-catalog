// World Office API v1 — crear facturas de venta
// Token: Configuración → Configuración General → API
// Docs: https://developer.worldoffice.cloud/

import { createClient } from "@supabase/supabase-js";

const SB_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SB_KEY = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
const WO_BASE = "https://api.worldoffice.cloud/api/v1";

async function getToken() {
  const sb = createClient(SB_URL, SB_KEY);
  const { data } = await sb.from("kickoffs").select("data").eq("id", "wo_token_v1").single();
  if (!data?.data?.token) throw new Error("World Office no configurado — agrega el token en Supabase (id: wo_token_v1, campo data.token)");
  return data.data.token;
}

async function woFetch(path, opts = {}, token) {
  const res = await fetch(`${WO_BASE}${path}`, {
    ...opts,
    headers: {
      Authorization: `WO ${token}`,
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
    const token = await getToken();

    // ── STATUS ──────────────────────────────────────
    if (action === "status") {
      return res.json({ connected: true });
    }

    // ── LISTAR TIPOS DE DOCUMENTO ────────────────────
    if (action === "list_doc_types") {
      const data = await woFetch("/documentos/listarTiposDocumento", { method: "GET" }, token);
      return res.json({ ok: true, data });
    }

    // ── LISTAR TERCEROS (clientes) ────────────────────
    if (action === "list_terceros") {
      const data = await woFetch("/terceros/listarTerceros", { method: "GET" }, token);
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
          const terceros = await woFetch(`/terceros/buscarTercero?nit=${encodeURIComponent(clienteNit)}`, { method: "GET" }, token);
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
      }, token);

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
