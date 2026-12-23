const { list, del, issueSignedToken } = require("@vercel/blob");
const { handleUploadPresigned } = require("@vercel/blob/client");
const auth = require("./_panel-auth");

const PREFIX = "contenido/";
const TYPES = ["image/*", "video/*"];
const MAX_BYTES = 5 * 1024 * 1024 * 1024;

// Devuelve null si puede entrar; si no, { status, error }
async function denied(req) {
  const email = auth.normalEmail(req.headers["x-compass-email"]);
  const pin = String(req.headers["x-compass-pin"] || "");
  const wrong = { status: 401, error: "Correo o PIN incorrecto" };
  if (!email || !pin) return wrong;
  const result = await auth.checkPin(auth.db(), email, pin);
  if (result.status === 429) return result;
  return result.ok && auth.isActive(result.user) ? null : wrong;
}

module.exports = async function handler(req, res) {
  try {
    const no = await denied(req);
    if (no) return res.status(no.status).json({ error: no.error });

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
