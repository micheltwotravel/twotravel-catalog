const { list, del, issueSignedToken } = require("@vercel/blob");
const { handleUploadPresigned } = require("@vercel/blob/client");

const SB_URL = process.env.VITE_SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const PREFIX = "contenido/";
const TYPES = ["image/*", "video/*"];
const MAX_BYTES = 5 * 1024 * 1024 * 1024;

async function isPanelUser(req) {
  const email = String(req.headers["x-compass-email"] || "").trim().toLowerCase();
  const pin = String(req.headers["x-compass-pin"] || "");
  if (!email || !pin) return false;
  const r = await fetch(`${SB_URL}/rest/v1/panel_users?email=eq.${encodeURIComponent(email)}&select=data`, {
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` },
  });
  if (!r.ok) return false;
  const user = (await r.json())[0]?.data;
  return !!user && String(user.pin) === pin && String(user.active) !== "false";
}

module.exports = async function handler(req, res) {
  try {
    if (!(await isPanelUser(req))) return res.status(401).json({ error: "Correo o PIN incorrecto" });

    if (req.method === "GET") {
      const files = [];
      let cursor;
      do {
        const page = await list({ prefix: PREFIX, cursor, limit: 1000 });
        files.push(...page.blobs);
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      return res.json({ files });
    }

    if (req.method === "POST") {
      const result = await handleUploadPresigned({
        body: req.body,
        request: req,
        getSignedToken: async (pathname) => {
          if (!pathname.startsWith(PREFIX) || pathname.includes("..")) throw new Error("Ruta no permitida");
          const limits = {
            allowedContentTypes: TYPES,
            maximumSizeInBytes: MAX_BYTES,
            validUntil: Date.now() + 6 * 60 * 60 * 1000,
          };
          const token = await issueSignedToken({ pathname, operations: ["put"], ...limits });
          return { token, urlOptions: { ...limits, addRandomSuffix: true } };
        },
      });
      return res.json(result);
    }

    if (req.method === "DELETE") {
      const url = new URL(String(req.query.url || ""));
      if (!url.hostname.endsWith(".blob.vercel-storage.com") || !url.pathname.startsWith("/" + PREFIX)) {
        return res.status(400).json({ error: "Archivo no válido" });
      }
      await del(url.href);
      return res.json({ ok: true });
    }

    return res.status(405).json({ error: "Method not allowed" });
  } catch (e) {
    console.error("[content]", e);
    return res.status(500).json({ error: e.message });
  }
};
