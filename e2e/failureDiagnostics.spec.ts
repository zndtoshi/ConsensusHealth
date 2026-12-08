/**
 * Unit tests for the failure-diagnostics request recorder (no browser page:
 * a fake event source stands in for Playwright's Page events).
 */
import { expect, test } from "@playwright/test";
import {
  MAX_ENTRIES,
  browserFailureCode,
  MAX_PENDING,
  formatFailureDiagnostics,
  recordPageNetwork,
  type PageEvents,
  type RequestLike,
  type ResponseLike,
} from "./failureDiagnostics";

type Listener = (arg: never) => void;

function fakePage() {
  const listeners = new Map<string, Listener[]>();
  const page = {
    on(event: string, cb: Listener) {
      listeners.set(event, [...(listeners.get(event) || []), cb]);
      return page;
    },
  } as unknown as PageEvents;
  const emit = (event: string, arg: unknown) => {
    for (const cb of listeners.get(event) || []) (cb as (a: unknown) => void)(arg);
  };
  let clock = 0;
  const req = (url: string, method = "GET", failure: string | null = null): RequestLike => ({
    url: () => url,
    method: () => method,
    failure: () => (failure ? { errorText: failure } : null),
  });
  const res = (r: RequestLike, status: number): ResponseLike => ({ request: () => r, status: () => status });
  return {
    page,
    emit,
    req,
    res,
    now: () => clock,
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

test.describe("failure diagnostics recorder", () => {
  test("records start/headers/finished per request; concurrent same-path requests stay distinct", () => {
    const f = fakePage();
    const net = recordPageNetwork(f.page, 0, f.now);
    const a = f.req("http://localhost:8787/api/community?proposal=bip460");
    const b = f.req("http://localhost:8787/api/community?proposal=bip460");
    f.emit("request", a);
    f.tick(5);
    f.emit("request", b);
    f.tick(5);
    f.emit("response", f.res(b, 200));
    f.emit("requestfinished", b);
    expect(net.entries.map((e) => `#${e.n} ${e.e} ${e.p} ${e.s ?? ""}`.trim())).toEqual([
      "#1 start /api/community",
      "#2 start /api/community",
      "#2 headers /api/community 200",
      "#2 finished /api/community 200",
    ]);
    // Only #1 is still pending, with no headers yet.
    expect(net.pending()).toEqual([{ n: 1, m: "GET", p: "/api/community", startedAt: 0, headersAt: null, s: null }]);
  });

  test("headers without a finished body stay pending; failed requests are cleaned up with their failure text", () => {
    const f = fakePage();
    const net = recordPageNetwork(f.page, 0, f.now);
    const me = f.req("http://localhost:8787/api/me");
    const proposals = f.req("http://localhost:8787/api/proposals");
    f.emit("request", me);
    f.emit("request", proposals);
    f.tick(10);
    f.emit("response", f.res(me, 200));
    f.emit("requestfailed", f.req("http://localhost:8787/api/other", "GET", "x")); // never started: still logged, no crash; unrecognised text
    f.emit("requestfailed", Object.assign(proposals, { failure: () => ({ errorText: "net::ERR_ABORTED" }) }));
    expect(net.pending()).toEqual([{ n: 1, m: "GET", p: "/api/me", startedAt: 0, headersAt: 10, s: 200 }]);
    expect(net.entries.filter((e) => e.e === "failed").map((e) => [e.n, e.p, e.s])).toEqual([
      [0, "/api/other", "failed:other"],
      [2, "/api/proposals", "failed:net::ERR_ABORTED"],
    ]);
    const report = formatFailureDiagnostics("t", { fullPageLoading: true }, net, 30);
    expect(report).toContain("1 api/auth request(s) still pending at failure (+0 evicted):");
    expect(report).toContain("#1 GET /api/me started 0 (30 ms ago), headers 200 at 10, body not finished");
  });

  test("ignores untracked paths and never records query strings or other request data", () => {
    const f = fakePage();
    const net = recordPageNetwork(f.page, 0, f.now);
    f.emit("request", f.req("http://localhost:8787/avatars/x.jpg"));
    f.emit("request", f.req("http://localhost:8787/assets/index.js"));
    const login = f.req("http://localhost:8787/auth/x/login?e2e_user=secret_user&code=abc&state=tok", "GET");
    f.emit("request", login);
    f.emit("response", f.res(login, 302));
    const report = formatFailureDiagnostics("t", {}, net, 1);
    expect(net.entries.every((e) => e.p === "/auth/x/login")).toBe(true);
    for (const leaked of ["secret_user", "code=", "state=", "tok", "?", "avatars", "assets"]) {
      expect(report.split("\n").slice(2).join("\n")).not.toContain(leaked);
    }
    expect(Object.keys(net.entries[0]!).sort()).toEqual(["e", "m", "n", "p", "t"]);
  });

  test("failure text is reduced to a recognised browser error code; URLs/tokens in it are never reported", () => {
    expect(browserFailureCode("net::ERR_ABORTED")).toBe("net::ERR_ABORTED");
    expect(browserFailureCode("NS_ERROR_NET_RESET")).toBe("NS_ERROR_NET_RESET");
    expect(browserFailureCode(null)).toBe("other");
    expect(browserFailureCode("Load failed https://x.test/auth/cb?code=tok123&state=s")).toBe("other");
    const f = fakePage();
    const net = recordPageNetwork(f.page, 0, f.now);
    const leaky = "net::ERR_FAILED at https://localhost:8787/auth/x/callback?code=tok123&state=st456 token=abc";
    const r = f.req("http://localhost:8787/auth/x/callback?code=tok123&state=st456", "GET", leaky);
    f.emit("request", r);
    f.emit("requestfailed", r);
    const report = formatFailureDiagnostics("t", {}, net, 5);
    expect(net.entries.at(-1)!.s).toBe("failed:net::ERR_FAILED");
    for (const leaked of ["tok123", "st456", "abc", "https://", "?"]) {
      expect(report.split("\n").slice(2).join("\n")).not.toContain(leaked);
    }
  });

  test("storage is bounded: events keep the newest MAX_ENTRIES; pending evicts the oldest past MAX_PENDING", () => {
    const f = fakePage();
    const net = recordPageNetwork(f.page, 0, f.now);
    const total = MAX_PENDING + 5;
    for (let i = 0; i < total; i++) f.emit("request", f.req(`http://localhost:8787/api/me?i=${i}`));
    expect(net.pending()).toHaveLength(MAX_PENDING);
    expect(net.droppedPending()).toBe(5);
    expect(net.pending()[0]!.n).toBe(6);
    for (let i = 0; i < MAX_ENTRIES; i++) f.emit("request", f.req("http://localhost:8787/api/proposals"));
    expect(net.entries).toHaveLength(MAX_ENTRIES);
    expect(net.entries[0]!.n).toBe(total + 1);
    expect(net.pending()).toHaveLength(MAX_PENDING);
  });
});
