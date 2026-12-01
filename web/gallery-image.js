import { api, query, tg } from "./ui.jsx";

export async function galleryImage(id, signal, retry) {
  const path = query("image", { id });
  const owner = tg?.initDataUnsafe?.user?.id;
  // The gallery list is authenticated on every visit. Keep saved bytes scoped to this account
  // while allowing a fresh Telegram login to reuse the same FileUniqueId.
  const key = "/api/" + path;
  let storage;
  if (Number.isSafeInteger(owner)) {
    try {
      storage = await globalThis.caches?.open("ytyan-gallery-v1-" + owner);
      const hit = !retry && await storage?.match(key);
      if (hit) return { blob: await hit.blob() };
    } catch { /* Private webviews may only provide the HTTP cache. */ }
  }
  const blob = await api(path, { signal, binary: true, cache: retry ? "reload" : "default" });
  return {
    blob,
    save: storage ? () => storage.put(key, new Response(blob)).catch(() => {}) : null,
  };
}
