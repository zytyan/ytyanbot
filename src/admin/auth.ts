import { createHmac, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";

// Telegram Mini Apps sign decoded field values, sorted by field name, excluding hash.
export function ownerAuthStatus(
  authorization: string | null,
  token: string,
  owner: number,
  now: number,
): 200 | 401 | 403 {
  if (!authorization?.startsWith("tma ") || authorization.length > 16_384 || !token) return 401;
  const data = new URLSearchParams(authorization.slice(4));
  const hash = data.get("hash") ?? "";
  const fields = [...data.keys()];
  if (!/^[a-f0-9]{64}$/.test(hash) || new Set(fields).size !== fields.length) return 401;
  data.delete("hash");
  data.sort();
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  const expected = createHmac("sha256", secret)
    .update([...data].map(([key, value]) => key + "=" + value).join("\n")).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, "hex"))) return 401;
  const date = data.get("auth_date") ?? "";
  if (!/^\d+$/.test(date) || Number(date) > now + 30 || now - Number(date) >= 3600) return 401;
  try {
    const id = JSON.parse(data.get("user") ?? "null")?.id;
    return Number.isSafeInteger(owner) && owner > 0 && id === owner ? 200 : 403;
  } catch {
    return 401;
  }
}
