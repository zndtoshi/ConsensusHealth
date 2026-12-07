import test from "node:test";
import assert from "node:assert/strict";
import { BodyTooLargeError, DeadlineExceededError, fetchBodyWithDeadline, fetchWithSignal } from "./fetchWithDeadline.js";

/** Response whose body sends `first` and then never ends (until aborted). */
function hangingBody(first: string, signal?: AbortSignal | null): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(first));
      signal?.addEventListener("abort", () => controller.error(Object.assign(new Error("aborted"), { name: "AbortError" })));
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": "application/json" } });
}

test("deadline covers the BODY: a stream that hangs after headers times out", async () => {
  const fetchImpl = (async (_u: unknown, init?: RequestInit) => hangingBody("{", init?.signal)) as typeof fetch;
  const t0 = Date.now();
  await assert.rejects(
    fetchBodyWithDeadline(fetchImpl, "https://example.test/x", {}, { timeoutMs: 150, maxBytes: 1000 }),
    DeadlineExceededError
  );
  assert.ok(Date.now() - t0 < 2000);
});

test("redirects are never followed and are returned as-is", async () => {
  let seen: RequestInit | undefined;
  const fetchImpl = (async (_u: unknown, init?: RequestInit) => {
    seen = init;
    return new Response(null, { status: 302, headers: { location: "https://evil.test/" } });
  }) as typeof fetch;
  const r = await fetchBodyWithDeadline(fetchImpl, "https://example.test/x", {}, { timeoutMs: 1000, maxBytes: 10 });
  assert.equal(seen?.redirect, "manual");
  assert.equal(r.status, 302);
});

test("declared Content-Length and streamed size are both capped", async () => {
  const declared = (async () =>
    new Response("x".repeat(5), { headers: { "content-length": "999999" } })) as typeof fetch;
  await assert.rejects(fetchBodyWithDeadline(declared, "https://e.test", {}, { timeoutMs: 1000, maxBytes: 100 }), BodyTooLargeError);
  const streamed = (async () => new Response("y".repeat(500))) as typeof fetch;
  await assert.rejects(fetchBodyWithDeadline(streamed, "https://e.test", {}, { timeoutMs: 1000, maxBytes: 100 }), BodyTooLargeError);
  const ok = await fetchBodyWithDeadline((async () => new Response("ok")) as typeof fetch, "https://e.test", {}, { timeoutMs: 1000, maxBytes: 100 });
  assert.equal(Buffer.from(ok.bytes).toString(), "ok");
});

test("an external budget signal aborts too", async () => {
  const c = new AbortController();
  const fetchImpl = (async (_u: unknown, init?: RequestInit) => hangingBody("{", init?.signal)) as typeof fetch;
  const p = fetchBodyWithDeadline(fetchImpl, "https://e.test", {}, { timeoutMs: 10_000, maxBytes: 100, signal: c.signal });
  setTimeout(() => c.abort(), 50);
  await assert.rejects(p, DeadlineExceededError);
  // fetchWithSignal forwards the budget to wrapped fetches.
  let got: AbortSignal | null | undefined;
  await fetchWithSignal((async (_u: unknown, init?: RequestInit) => {
    got = init?.signal;
    return new Response("");
  }) as typeof fetch, c.signal)("https://e.test");
  assert.ok(got?.aborted);
});
