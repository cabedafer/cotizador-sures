// Lista compartida de contactos de productores.
// Los datos se guardan en Netlify Blobs y solo salen con el link privado.
// Se entra con un link privado: productores/#k=LLAVE. Aca solo esta la huella de la llave,
// de la que no se puede volver a la llave. Para anular el link: generar otra y cambiar la huella.
import { createHash, timingSafeEqual } from "node:crypto";
import { getStore } from "./blobs.mjs";

const HUELLA = "7e8adb380b41da1b247190cf944afb293b91cf4b53e3649ac8210a1a81c918d2";
const RUTA = /^(contactos\/549\d{10}|config\/mensaje)$/;
const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const permitido = (req) => timingSafeEqual(createHash("sha256").update((req.headers.get("authorization") || "").replace("Bearer ", "")).digest(), Buffer.from(HUELLA, "hex"));

// Cada contacto es una entrada propia: dos socios en contactos distintos nunca se pisan
async function todo(store) {
  const { blobs } = await store.list({ prefix: "docs/" });
  const e = await Promise.all(blobs.map(async (b) => [b.key.slice(5), await store.get(b.key, { type: "json" })]));
  return Object.fromEntries(e.filter(([, d]) => d));
}

// Lee, aplica el cambio y guarda solo si nadie escribio en el medio
async function cambiar(store, clave, fn) {
  for (let i = 0; i < 8; i++) {
    const r = await store.getWithMetadata(clave, { type: "json" });
    const d = fn(r ? r.data : {});
    const w = await store.setJSON(clave, d, r ? { onlyIfMatch: r.etag } : { onlyIfNew: true });
    if (w.modified) return d;
    await new Promise((ok) => setTimeout(ok, 40 + Math.random() * 160));
  }
  throw new Error("ocupado");
}

export default async (req) => {
  if (req.method !== "POST") return json({ error: "metodo" }, 405);
  if (!permitido(req)) return json({ error: "sesion" }, 401);
  let b;
  try { b = await req.json(); } catch { return json({ error: "pedido" }, 400); }
  const store = getStore({ name: "productores", consistency: "strong" });
  try {
    const out = (docs) => json({ docs });
    if (b.op === "leer") return out(await todo(store));
    if (b.op === "importar") {
      const e = Object.entries(b.docs || {}).filter(([p, d]) => RUTA.test(p) && d && typeof d === "object");
      if (!e.length || e.length > 1000) return json({ error: "pedido" }, 400);
      for (let i = 0; i < e.length; i += 25) await Promise.all(e.slice(i, i + 25).map(([p, d]) => store.setJSON("docs/" + p, d, { onlyIfNew: true })));
      return out(await todo(store));
    }
    // Imagen del mensaje: el archivo va aparte y docs/config/imagen solo avisa que version hay
    if (b.op === "imagen") return json({ imagen: (await store.get("imagen", { type: "json" })) || null });
    if (b.op === "subir-imagen") {
      if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(b.data || "") || b.data.length > 3e6) return json({ error: "imagen" }, 400);
      const doc = { v: Date.now() };
      await store.setJSON("imagen", { ...doc, data: b.data });
      await store.setJSON("docs/config/imagen", doc);
      return json({ path: "config/imagen", doc });
    }
    if (b.op === "quitar-imagen") {
      await store.delete("docs/config/imagen");
      await store.delete("imagen");
      return json({ path: "config/imagen", doc: null });
    }
    if (!RUTA.test(b.path || "")) return json({ error: "pedido" }, 400);
    if (b.op !== "borrar" && (!b.data || typeof b.data !== "object" || JSON.stringify(b.data).length > 20000)) return json({ error: "pedido" }, 400);
    if (!["guardar", "actualizar", "borrar"].includes(b.op)) return json({ error: "pedido" }, 400);
    const k = "docs/" + b.path;
    if (b.op === "borrar") { await store.delete(k); return json({ path: b.path, doc: null }); }
    if (b.op === "guardar") { await store.setJSON(k, b.data); return json({ path: b.path, doc: b.data }); }
    if (!(await store.getMetadata(k))) return json({ error: "no-existe" }, 404);
    return json({ path: b.path, doc: await cambiar(store, k, (d) => ({ ...d, ...b.data })) });
  } catch (e) {
    console.error(e);
    return json({ error: "servidor" }, 500);
  }
};

export const config = { path: "/api/productores" };
