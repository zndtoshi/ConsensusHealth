import test from "node:test";
import assert from "node:assert/strict";
import { MAX_STORED_FOLLOWERS, mapProviderUser, resolveXAccountForAdmin } from "./adminXAccount.js";

const BIG = "1879123456789012345";

function provider(body: unknown, init: { status?: number; headers?: Record<string, string>; raw?: string } = {}) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl = (async (url: string, reqInit?: RequestInit) => {
    calls.push({ url: String(url), init: reqInit });
    return new Response(init.raw ?? JSON.stringify(body), { status: init.status ?? 200, headers: init.headers });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

const user = (over: Record<string, unknown> = {}) => ({
  id: BIG,
  userName: "Alice",
  name: "  Alice   A  ",
  description: "x",
  profile_bio: { description: " Bio  text " },
  followers: 12,
  createdAt: "2015-03-04T05:06:07.000000Z",
  profilePicture: "https://pbs.twimg.com/profile_images/1/a_normal.jpg",
  protected: false,
  ...over,
});

test("maps only the public profile fields; ids stay strings; key sent only as a header", async () => {
  // Long id emitted as a JSON NUMBER must not lose precision.
  const raw = JSON.stringify({ status: "success", data: user() }).replace(`"id":"${BIG}"`, `"id":${BIG}`);
  const p = provider(null, { raw });
  const r = await resolveXAccountForAdmin("@ALICE", { apiKey: "secret-key", fetchImpl: p.fetchImpl });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(r.account, {
    x_user_id: BIG,
    handle: "alice",
    name: "Alice A",
    bio: "Bio text",
    followers_count: 12,
    account_created_at: "2015-03-04T05:06:07.000Z",
    avatar_url: "https://pbs.twimg.com/profile_images/1/a.jpg",
    protected: false,
  });
  assert.equal(p.calls.length, 1);
  assert.equal(new URL(p.calls[0]!.url).origin, "https://api.twitterapi.io");
  assert.equal(new URL(p.calls[0]!.url).searchParams.get("userName"), "alice");
  assert.ok(!p.calls[0]!.url.includes("secret-key"));
  assert.equal((p.calls[0]!.init?.headers as Record<string, string>)["X-API-Key"], "secret-key");
  assert.equal(p.calls[0]!.init?.redirect, "manual");
});

test("followers: 0 is kept; negative, fractional, huge or missing → unavailable (null)", () => {
  const f = (v: unknown) => {
    const r = mapProviderUser(user({ followers: v }), "alice");
    return r.ok ? r.account.followers_count : "error";
  };
  assert.equal(f(0), 0);
  assert.equal(f(MAX_STORED_FOLLOWERS), MAX_STORED_FOLLOWERS);
  for (const v of [-1, 1.5, MAX_STORED_FOLLOWERS + 1, "12", null, undefined]) assert.equal(f(v), null, String(v));
});

test("unusable identities fail closed", () => {
  assert.deepEqual(mapProviderUser(user({ unavailable: true }), "alice"), {
    ok: false,
    error: "x_account_unavailable",
    reason: "provider_unavailable",
  });
  assert.equal((mapProviderUser(user({ userName: "bob" }), "alice") as { error?: string }).error, "identity_conflict");
  assert.equal((mapProviderUser(user({ id: "12a" }), "alice") as { error?: string }).error, "identity_conflict");
  assert.equal((mapProviderUser(user({ id: 123 }), "alice") as { error?: string }).error, "identity_conflict");
  const foreign = mapProviderUser(user({ profilePicture: "https://evil.test/a.jpg" }), "alice");
  assert.ok(foreign.ok && foreign.account.avatar_url === null);
});

test("provider responses map to typed, retryable or final errors", async () => {
  const cases: Array<[Parameters<typeof provider>, string]> = [
    [[{ status: "error", msg: "user not found" }], "x_account_not_found"],
    [[{ status: "error", msg: "boom" }], "verification_unavailable"],
    [[{}, { status: 429, headers: { "retry-after": "7" } }], "verification_rate_limited"],
    [[{}, { status: 401 }], "verification_unavailable"],
    [[{}, { status: 500 }], "verification_unavailable"],
    [[{}, { status: 301, headers: { location: "https://evil.test" } }], "verification_unavailable"],
    [[null, { raw: "<html>" }], "verification_unavailable"],
    [[null, { raw: "x".repeat(300_000) }], "verification_unavailable"],
  ];
  for (const [args, expected] of cases) {
    const p = provider(...args);
    const r = await resolveXAccountForAdmin("alice", { apiKey: "k", fetchImpl: p.fetchImpl });
    assert.equal(r.ok ? "ok" : r.error, expected, JSON.stringify(args).slice(0, 80));
  }
  const rl = provider({}, { status: 429, headers: { "retry-after": "7" } });
  const r = await resolveXAccountForAdmin("alice", { apiKey: "k", fetchImpl: rl.fetchImpl });
  assert.ok(!r.ok && r.retryAfterMs === 7000);
});

test("missing key, invalid handle and a hanging body never reach a write", async () => {
  const none = await resolveXAccountForAdmin("alice", { apiKey: "", fetchImpl: provider({}).fetchImpl });
  assert.ok(!none.ok && none.error === "verification_not_configured");
  const bad = await resolveXAccountForAdmin("a-b", { apiKey: "k", fetchImpl: provider({}).fetchImpl });
  assert.ok(!bad.ok && bad.error === "identity_conflict");
  const hang = (async (_u: unknown, init?: RequestInit) =>
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode("{"));
          init?.signal?.addEventListener("abort", () => c.error(Object.assign(new Error("x"), { name: "AbortError" })));
        },
      })
    )) as unknown as typeof fetch;
  const t = await resolveXAccountForAdmin("alice", { apiKey: "k", fetchImpl: hang, timeoutMs: 100 });
  assert.ok(!t.ok && t.error === "verification_unavailable" && t.reason === "timeout");
});
