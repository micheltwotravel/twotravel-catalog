// QuickBooks Online API — create estimates, refresh tokens
import { createClient } from "@supabase/supabase-js";

const SB_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SB_KEY = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
const QB_BASE = "https://quickbooks.api.intuit.com/v3/company";

// Discover QB custom field name→DefinitionId map, caching 7 days in Supabase
async function getQbFieldMap(qbFetchFn, realm_id, token) {
  const sb = createClient(SB_URL, SB_KEY);
  // Check cache
  try {
    const { data: c } = await sb.from("kickoffs").select("data").eq("id","qb_field_map_v1").single();
    if (c?.data?.fields && c.data.cachedAt > Date.now() - 7*24*3600*1000) return c.data.fields;
  } catch(_) {}

  const hdrs = { headers: { Authorization:`Bearer ${token}`, Accept:"application/json" } };
  let fields = {};

  // Method 1: CustomFieldDefinition query (QBO Advanced)
  try {
    const r = await qbFetchFn(`${QB_BASE}/${realm_id}/query?query=${encodeURIComponent("SELECT * FROM CustomFieldDefinition")}&minorversion=65`, hdrs);
    const j = await r.json();
    for (const d of j?.QueryResponse?.CustomFieldDefinition||[]) {
      const id = String(d.Id||d.DefinitionId||""); const name = (d.Name||"").toLowerCase().trim();
      if (id && name) fields[name] = id;
    }
  } catch(_) {}

  // Method 2: Preferences.SalesFormsPrefs.CustomField (nested: outer=groups by tx type, inner=defs)
  if (!Object.keys(fields).length) try {
    const r = await qbFetchFn(`${QB_BASE}/${realm_id}/preferences?minorversion=65`, hdrs);
    const j = await r.json();
    const outer = j?.Preferences?.SalesFormsPrefs?.CustomField || [];
    for (const group of outer) {
      // Try outer level (some QB versions place defs directly here)
      const id0 = String(group.DefinitionId||group.Id||""); const n0 = (group.Name||"").toLowerCase().trim();
      if (id0 && n0) fields[n0] = id0;
      // Try inner level (QB nests actual field definitions one level deeper)
      for (const cf of group.CustomField||[]) {
        const id = String(cf.DefinitionId||cf.CustomFieldDefinitionId||cf.Id||""); const name = (cf.Name||"").toLowerCase().trim();
        if (id && name) fields[name] = id;
      }
    }
  } catch(_) {}

  // Method 3: Most recent Estimate's CustomField array (even if empty, QB includes slot definitions)
  if (!Object.keys(fields).length) try {
    const q = encodeURIComponent("SELECT * FROM Estimate ORDER BY MetaData.LastUpdatedTime DESC MAXRESULTS 1");
    const r = await qbFetchFn(`${QB_BASE}/${realm_id}/query?query=${q}&minorversion=65`, hdrs);
    const j = await r.json();
    for (const cf of j?.QueryResponse?.Estimate?.[0]?.CustomField||[]) {
      const id = String(cf.DefinitionId||""); const name = (cf.Name||"").toLowerCase().trim();
      if (id && name) fields[name] = id;
    }
  } catch(_) {}

  // Save to cache regardless (even empty, to avoid hammering QB)
  try { await sb.from("kickoffs").upsert({ id:"qb_field_map_v1", data:{ fields, cachedAt:Date.now() } }); } catch(_) {}
  return fields;
}

async function getTokens() {
  const sb = createClient(SB_URL, SB_KEY);
  const { data } = await sb.from("kickoffs").select("data").eq("id", "qb_tokens_v1").single();
  if (!data?.data) throw new Error("QB not connected — visit /api/qb-oauth first");
  return data.data;
}

async function refreshIfNeeded(stored) {
  if (Date.now() < (stored.expires_at || 0) - 60_000) return stored.access_token;

  const basic = Buffer.from(`${process.env.QB_CLIENT_ID}:${process.env.QB_CLIENT_SECRET}`).toString("base64");
  const r = await fetch("https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer", {
    method: "POST",
    headers: { "Authorization": `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: stored.refresh_token }),
  });
  const tokens = await r.json();
  if (!r.ok) throw new Error(`Token refresh failed: ${JSON.stringify(tokens)}`);

  const sb = createClient(SB_URL, SB_KEY);
  const updated = {
    ...stored,
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token || stored.refresh_token,
    expires_at: Date.now() + tokens.expires_in * 1000,
  };
  await sb.from("kickoffs").update({ data: updated }).eq("id", "qb_tokens_v1");
  return updated.access_token;
}

// QB fetch with retry on 429 ThrottleExceeded (exponential backoff)
async function qbFetch(url, opts = {}, retries = 3) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const r = await fetch(url, opts);
    if (r.status !== 429) return r;
    if (attempt === retries) return r;
    await new Promise(res => setTimeout(res, 500 * Math.pow(2, attempt)));
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const { action, ...body } = req.body || {};

  try {
    const stored = await getTokens();
    const token  = await refreshIfNeeded(stored);
    const { realm_id } = stored;

    if (action === "status") {
      return res.json({ connected: true, realm_id, connected_at: stored.connected_at });
    }

    // Enable QB Plus standard custom fields 1,2,3 via Preferences update
    if (action === "enable_custom_fields") {
      const prefBody = {
        sparse: true,
        SalesFormsPrefs: {
          CustomField: [
            { CustomField: [
              { Name: "SalesFormsPrefs.UseSalesCustom1", Type: "BooleanType", BooleanValue: true },
              { Name: "SalesFormsPrefs.UseSalesCustom2", Type: "BooleanType", BooleanValue: true },
              { Name: "SalesFormsPrefs.UseSalesCustom3", Type: "BooleanType", BooleanValue: true },
            ]},
            { CustomField: [
              { Name: "SalesFormsPrefs.SalesCustomName1", Type: "StringType", StringValue: "Source" },
              { Name: "SalesFormsPrefs.SalesCustomName2", Type: "StringType", StringValue: "Our Price" },
              { Name: "SalesFormsPrefs.SalesCustomName3", Type: "StringType", StringValue: "Concierge Rep" },
            ]},
          ]
        }
      };
      const r = await qbFetch(`${QB_BASE}/${realm_id}/preferences?minorversion=65`, {
        method: "POST",
        headers: { Authorization:`Bearer ${token}`, Accept:"application/json", "Content-Type":"application/json" },
        body: JSON.stringify(prefBody),
      });
      const j = await r.json();
      return res.json({ ok: r.ok, status: r.status, body: j });
    }

    // Temp diagnostic: get a specific estimate by DocNumber to see CustomField structure
    if (action === "get_estimate_raw") {
      const { docNumber } = body;
      const q = encodeURIComponent(`SELECT * FROM Estimate WHERE DocNumber = '${docNumber}'`);
      const r = await qbFetch(`${QB_BASE}/${realm_id}/query?query=${q}&minorversion=65`,
        { headers: { Authorization:`Bearer ${token}`, Accept:"application/json" } });
      const j = await r.json();
      const est = j?.QueryResponse?.Estimate?.[0];
      return res.json({ ok: true, id: est?.Id, docNumber: est?.DocNumber, customField: est?.CustomField, allKeys: est ? Object.keys(est) : [] });
    }

    // Diagnostic + cache: discover custom field IDs via all methods
    if (action === "get_custom_fields") {
      // Force refresh by clearing cache first
      try { const sb2 = createClient(SB_URL, SB_KEY); await sb2.from("kickoffs").delete().eq("id","qb_field_map_v1"); } catch(_) {}
      const fieldMap = await getQbFieldMap(qbFetch, realm_id, token);

      // Raw diagnostics — try every possible approach
      const diag = {};

      // 1. Preferences — show nested CustomField structure
      try {
        const r = await qbFetch(`${QB_BASE}/${realm_id}/preferences?minorversion=65`,
          { headers: { Authorization:`Bearer ${token}`, Accept:"application/json" } });
        const j = await r.json();
        diag.prefStatus = r.status;
        diag.prefRaw = j?.Preferences ? Object.keys(j.Preferences) : j;
        // Extract all nested custom fields
        const outer = j?.Preferences?.SalesFormsPrefs?.CustomField || [];
        diag.nestedCF = outer.map(g => ({
          groupKeys: Object.keys(g),
          inner: g.CustomField || []
        }));
      } catch(e) { diag.prefError = e.message; }

      // 2. CustomFieldDefinition query
      try {
        const r = await qbFetch(`${QB_BASE}/${realm_id}/query?query=${encodeURIComponent("SELECT * FROM CustomFieldDefinition")}&minorversion=65`,
          { headers: { Authorization:`Bearer ${token}`, Accept:"application/json" } });
        const j = await r.json();
        diag.cfdStatus = r.status;
        diag.customFieldDefinitions = j?.QueryResponse;
        diag.cfdErrorBody = j; // full error body on 400
      } catch(e) { diag.cfdError = e.message; }

      // 3. Try GET /customfielddefinition/{id} for IDs 1-6
      diag.cfdById = {};
      for (const id of ["1","2","3","4","5","6"]) {
        try {
          const r = await qbFetch(`${QB_BASE}/${realm_id}/customfielddefinition/${id}?minorversion=65`,
            { headers: { Authorization:`Bearer ${token}`, Accept:"application/json" } });
          const j = await r.json();
          diag.cfdById[id] = { status: r.status, body: j };
        } catch(e) { diag.cfdById[id] = { error: e.message }; }
      }

      // 3. Last 5 estimates — look for any with CustomField data
      try {
        const q = encodeURIComponent("SELECT * FROM Estimate ORDER BY MetaData.LastUpdatedTime DESC MAXRESULTS 5");
        const r = await qbFetch(`${QB_BASE}/${realm_id}/query?query=${q}&minorversion=65`,
          { headers: { Authorization:`Bearer ${token}`, Accept:"application/json" } });
        const j = await r.json();
        diag.estStatus = r.status;
        diag.recentEstimates = (j?.QueryResponse?.Estimate||[]).map(e=>({
          Id: e.Id, DocNumber: e.DocNumber, CustomField: e.CustomField
        }));
      } catch(e) { diag.estError = e.message; }

      return res.json({ ok: true, fieldMap, diag });
    }

    if (action === "create_estimate") {
      // body: { customerName, customerEmail, items: [{description, qty, unitPrice, qbCode}], conciergeRep, ourPrice, ... }
      const {
        customerName, customerEmail, items = [], currency = "USD", memo = "",
        conciergeRep = "", ourPrice = "", salesRep = "",
        source = "", checkIn = "", checkOut = "", vendorName = "",
      } = body;

      // QB requires ItemRef on every SalesItemLineDetail.
      // Find or create a QB Item for each unique qbCode, then cache the Id.

      const itemRefCache = {};
      let incomeAcctIdCache = null;
      async function resolveItemRef(qbCode, description) {
        if (itemRefCache[qbCode]) return itemRefCache[qbCode];
        // 1. Search by exact name match (the code itself, e.g. "SE022")
        const sq = await qbFetch(
          `${QB_BASE}/${realm_id}/query?query=${encodeURIComponent(`SELECT * FROM Item WHERE Name = '${qbCode.replace(/'/g,"\\'")}'`)}&minorversion=65`,
          { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } }
        );
        const sj = await sq.json();
        let found = sj?.QueryResponse?.Item?.[0];
        // 2. If not found by name, search by Sku (the code may be a SKU on a differently-named item)
        if (!found) {
          const sq2 = await qbFetch(
            `${QB_BASE}/${realm_id}/query?query=${encodeURIComponent(`SELECT * FROM Item WHERE Sku = '${qbCode.replace(/'/g,"\\'")}'`)}&minorversion=65`,
            { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } }
          );
          const sj2 = await sq2.json();
          found = sj2?.QueryResponse?.Item?.[0];
        }
        let itemId = found?.Id;
        const itemName = found?.Name || description || qbCode;
        // 3. Create if still not found — use human-readable description as name, qbCode as Sku
        if (!itemId) {
          if (!incomeAcctIdCache) {
            const aq = await qbFetch(
              `${QB_BASE}/${realm_id}/query?query=${encodeURIComponent("SELECT * FROM Account WHERE AccountType = 'Income' MAXRESULTS 1")}&minorversion=65`,
              { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } }
            );
            const aj = await aq.json();
            incomeAcctIdCache = aj?.QueryResponse?.Account?.[0]?.Id || "1";
          }
          const itemName2 = description || qbCode;
          const cr = await qbFetch(`${QB_BASE}/${realm_id}/item?minorversion=65`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" },
            body: JSON.stringify({ Name: itemName2, Sku: qbCode, Type: "Service", IncomeAccountRef: { value: incomeAcctIdCache } }),
          });
          const cj = await cr.json();
          itemId = cj?.Item?.Id;
          if (!itemId) throw new Error(`Could not create QB item "${qbCode}": ${JSON.stringify(cj)}`);
          itemRefCache[qbCode] = { value: itemId, name: itemName2 };
          return itemRefCache[qbCode];
        }
        itemRefCache[qbCode] = { value: itemId, name: itemName };
        return itemRefCache[qbCode];
      }

      // Build line items — resolve ItemRef sequentially to avoid QB rate limiting
      const Line = [];
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const itemRef = await resolveItemRef(it.qbCode, it.description);
        Line.push({
          LineNum:     i + 1,
          Amount:      parseFloat(it.unitPrice || 0) * parseFloat(it.qty || 1),
          DetailType:  "SalesItemLineDetail",
          Description: it.description,
          SalesItemLineDetail: {
            ItemRef:   itemRef,
            Qty:       parseFloat(it.qty || 1),
            UnitPrice: parseFloat(it.unitPrice || 0),
          },
        });
      }

      // Find or create customer by name
      const searchRes = await fetch(
        `${QB_BASE}/${realm_id}/query?query=${encodeURIComponent(`SELECT * FROM Customer WHERE DisplayName = '${customerName.replace(/'/g, "\\'")}'`)}&minorversion=65`,
        { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } }
      );
      const searchJson = await searchRes.json();
      let customerId = searchJson?.QueryResponse?.Customer?.[0]?.Id;

      // Create customer if not found
      if (!customerId) {
        const custRes = await fetch(`${QB_BASE}/${realm_id}/customer?minorversion=65`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({
            DisplayName: customerName,
            PrimaryEmailAddr: customerEmail ? { Address: customerEmail } : undefined,
          }),
        });
        const custJson = await custRes.json();
        customerId = custJson?.Customer?.Id;
        if (!customerId) throw new Error(`Could not create customer: ${JSON.stringify(custJson)}`);
      }

      // QB Plus standard custom fields: DefinitionId "1"=Source, "2"=Our Price, "3"=Concierge Rep
      // (Enable via /api/quickbooks action:"enable_custom_fields" once per account)
      const customFields = [
        source       && { DefinitionId: "1", Name: "Source",        Type: "StringType", StringValue: String(source) },
        ourPrice     && { DefinitionId: "2", Name: "Our Price",     Type: "StringType", StringValue: String(ourPrice) },
        (conciergeRep||salesRep) && { DefinitionId: "3", Name: "Concierge Rep", Type: "StringType", StringValue: String(conciergeRep||salesRep) },
      ].filter(Boolean);

      const estBody = {
        Line,
        CustomerRef: { value: customerId },
        CurrencyRef: { value: currency },
        ...(memo ? { CustomerMemo: { value: memo } } : {}),
        ...(customFields.length ? { CustomField: customFields } : {}),
      };

      const estRes = await fetch(`${QB_BASE}/${realm_id}/estimate?minorversion=65`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify(estBody),
      });
      const estJson = await estRes.json();
      if (!estRes.ok) throw new Error(`QB estimate error: ${JSON.stringify(estJson)}`);
      const est = estJson?.Estimate;

      return res.json({
        ok: true,
        estimateId: est?.Id,
        estimateNum: est?.DocNumber,
        totalAmt: est?.TotalAmt,
        customFieldsSent: customFields.length,
        qbUrl: `https://app.qbo.intuit.com/app/estimate?txnId=${est?.Id}`,
      });
    }

    // ── CREATE JOURNAL ENTRY (Colombia commissions) ───────────────────────
    if (action === "create_journal_entry") {
      const {
        amount,              // base commission amount (before IVA)
        currency = "COP",
        fecha,               // ISO date YYYY-MM-DD
        clientName = "",
        vendorName = "",
        ciudad = "",         // MDE, CTG, BOG, etc. → QB Class
        retencionRate = 0.10,// retención de renta (default 10%)
        ivaRate = 0.19,      // IVA rate (default 19%)
        bankAccount = "Corriente 0250", // partial name to search Bancolombia COP account
      } = body;

      const base    = Math.round(parseFloat(amount));
      const iva     = Math.round(base * ivaRate);
      const ret     = Math.round(base * retencionRate);
      const netBank = base + iva - ret;

      // Find QB account by partial FullyQualifiedName
      async function findAccount(partial) {
        const q = `SELECT * FROM Account WHERE FullyQualifiedName LIKE '%${partial.replace(/'/g,"\\'")}%' MAXRESULTS 1`;
        const r = await fetch(
          `${QB_BASE}/${realm_id}/query?query=${encodeURIComponent(q)}&minorversion=65`,
          { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } }
        );
        const j = await r.json();
        const acc = j?.QueryResponse?.Account?.[0];
        if (!acc) throw new Error(`QB account not found: "${partial}"`);
        return { value: acc.Id, name: acc.FullyQualifiedName };
      }

      // Find QB Class by name (for city/location tracking) — returns null if not found
      async function findClass(name) {
        if (!name) return null;
        const q = `SELECT * FROM Class WHERE FullyQualifiedName LIKE '%${name.replace(/'/g,"\\'")}%' MAXRESULTS 1`;
        const r = await fetch(
          `${QB_BASE}/${realm_id}/query?query=${encodeURIComponent(q)}&minorversion=65`,
          { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } }
        );
        const j = await r.json();
        const cls = j?.QueryResponse?.Class?.[0];
        return cls ? { value: cls.Id, name: cls.FullyQualifiedName } : null;
      }

      // Find or create QB Customer — returns { value: id, name }
      async function findOrCreateCustomer(displayName) {
        if (!displayName) return null;
        const safe = displayName.replace(/'/g, "\\'");
        const sq = await fetch(
          `${QB_BASE}/${realm_id}/query?query=${encodeURIComponent(`SELECT * FROM Customer WHERE DisplayName = '${safe}'`)}&minorversion=65`,
          { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } }
        );
        const sj = await sq.json();
        let id = sj?.QueryResponse?.Customer?.[0]?.Id;
        if (!id) {
          const cr = await fetch(`${QB_BASE}/${realm_id}/customer?minorversion=65`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" },
            body: JSON.stringify({ DisplayName: displayName }),
          });
          const cj = await cr.json();
          id = cj?.Customer?.Id;
          if (!id) throw new Error(`Could not create QB customer "${displayName}": ${JSON.stringify(cj)}`);
        }
        return { value: id, name: displayName };
      }

      const [incomeAcc, ivaAcc, retAcc, bankAcc, classRef, customerRef] = await Promise.all([
        findAccount("Concierge Commission"),
        findAccount("IVA 19%"),
        findAccount("Retenciones Practicadas"),
        findAccount(bankAccount),
        findClass(ciudad),
        findOrCreateCustomer(clientName),
      ]);

      const memo = `Comisión ${vendorName}${clientName ? " — " + clientName : ""}`;

      const journalEntry = {
        TxnDate: fecha || new Date().toISOString().slice(0, 10),
        CurrencyRef: { value: currency },
        ...(memo ? { PrivateNote: memo } : {}),
        Line: [
          {
            DetailType: "JournalEntryLineDetail",
            Amount: base,
            Description: memo,
            JournalEntryLineDetail: {
              PostingType: "Credit",
              AccountRef: incomeAcc,
              ...(classRef  ? { ClassRef: classRef } : {}),
              ...(customerRef ? { Entity: { Type: "Customer", EntityRef: customerRef } } : {}),
            },
          },
          {
            DetailType: "JournalEntryLineDetail",
            Amount: iva,
            Description: `IVA 19% sobre comisión`,
            JournalEntryLineDetail: {
              PostingType: "Credit",
              AccountRef: ivaAcc,
            },
          },
          {
            DetailType: "JournalEntryLineDetail",
            Amount: ret,
            Description: `Retención renta ${Math.round(retencionRate * 100)}%`,
            JournalEntryLineDetail: {
              PostingType: "Debit",
              AccountRef: retAcc,
            },
          },
          {
            DetailType: "JournalEntryLineDetail",
            Amount: netBank,
            Description: `Pago neto recibido`,
            JournalEntryLineDetail: {
              PostingType: "Debit",
              AccountRef: bankAcc,
            },
          },
        ],
      };

      const jeRes = await fetch(`${QB_BASE}/${realm_id}/journalentry?minorversion=65`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify(journalEntry),
      });
      const jeJson = await jeRes.json();
      if (!jeRes.ok) throw new Error(`QB JE error: ${JSON.stringify(jeJson)}`);

      const je = jeJson?.JournalEntry;
      return res.json({
        ok: true,
        jeId: je?.Id,
        jeNum: je?.DocNumber,
        base, iva, ret, netBank,
        qbUrl: `https://app.qbo.intuit.com/app/journal?txnId=${je?.Id}`,
      });
    }

    return res.status(400).json({ error: `Unknown action: ${action}` });

  } catch (e) {
    console.error("QB error:", e.message);
    return res.status(500).json({ error: e.message });
  }
}
