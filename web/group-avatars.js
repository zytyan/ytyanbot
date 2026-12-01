import { api, query, tg } from "./ui.jsx";

const lifetime = 12 * 60 * 60 * 1000;
const images = new Map();
const pending = new Map();
const prefix = "ytyan-group-avatars-";

export function avatarKey(id) {
  // Groups and their avatars are shown only after an authenticated directory/detail response.
  const owner = tg?.initDataUnsafe?.user?.id;
  return Number.isSafeInteger(owner) ? owner + "/" + id : String(id);
}

export function cachedAvatar(key) {
  const entry = images.get(key);
  if (entry?.expires > Date.now()) return entry.src;
  return "";
}

async function imageUrl(blob) {
  const src = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = src;
    await image.decode();
    return src;
  } catch (error) {
    URL.revokeObjectURL(src);
    throw error;
  }
}

let cleanedDay;
async function storedAvatar(key, id) {
  const day = Math.floor(Date.now() / 86400000);
  const url = "/group-avatar-cache/" + key;
  let cache;
  // An authenticated Telegram account can reuse a photo across Mini App launches.
  if (key.includes("/")) {
    try {
      const storage = globalThis.caches;
      if (storage && cleanedDay !== day) {
        cleanedDay = day;
        for (const name of await storage.keys()) {
          if (name.startsWith(prefix) && Number(name.slice(prefix.length)) < day - 1) {
            await storage.delete(name);
          }
        }
      }
      if (storage) {
        cache = await storage.open(prefix + day);
        const hit = await cache.match(url) ??
          await storage.match(url, { cacheName: prefix + (day - 1) });
        const expires = Date.parse(hit?.headers.get("Expires"));
        if (hit && expires > Date.now()) return { src: await imageUrl(await hit.blob()), expires };
      }
    } catch { /* Embedded browsers can disable persistent storage. */ }
  }
  const blob = await api(query("group-avatar", { id }), { binary: true });
  const src = await imageUrl(blob);
  const expires = Date.now() + lifetime;
  if (cache) {
    await cache.put(
      url,
      new Response(blob, {
        headers: { Expires: new Date(expires).toUTCString() },
      }),
    ).catch(() => {});
  }
  return { src, expires };
}

export function loadAvatar(key, id) {
  const hit = cachedAvatar(key);
  if (hit) return Promise.resolve(hit);
  if (pending.has(key)) return pending.get(key);
  const request = storedAvatar(key, id).then((entry) => {
    for (const [k, entry] of images) {
      if (k === key || entry.expires <= Date.now() || images.size >= 128) {
        URL.revokeObjectURL(entry.src);
        images.delete(k);
      }
    }
    images.set(key, entry);
    return entry.src;
  }).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}
