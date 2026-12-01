import { assertEquals } from "@std/assert";
import { ownerAuthStatus } from "../../src/admin/auth.ts";

Deno.test("owner Mini App authentication verifies all decoded fields including signature, freshness and identity", () => {
  const now = 1770000000, token = "1234:TEST";
  const data = new URLSearchParams([
    ["user", JSON.stringify({ id: 123, first_name: "阿 明" })],
    ["query_id", "test+query"],
    ["auth_date", String(now)],
    ["signature", "test-signature"],
    ["hash", "7bfccf723a400840dec649655b380f646927bdc8199f69558f1058028db5bc3d"],
  ]);
  const header = "tma " + data;
  assertEquals(ownerAuthStatus(header, token, 123, now), 200);
  assertEquals(ownerAuthStatus(header, token, 321, now), 403);
  assertEquals(ownerAuthStatus(header, token, 0, now), 403);
  assertEquals(ownerAuthStatus(header, token, 123, now + 3600), 401);
  assertEquals(ownerAuthStatus(header, token, 123, now - 31), 401);
  assertEquals(ownerAuthStatus(header, "other", 123, now), 401);
  assertEquals(ownerAuthStatus(null, token, 123, now), 401);
  assertEquals(ownerAuthStatus(header + "&auth_date=" + now, token, 123, now), 401);
  data.set("user", '{"id":321}');
  assertEquals(ownerAuthStatus("tma " + data, token, 321, now), 401);
});
