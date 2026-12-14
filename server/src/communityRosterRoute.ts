/**
 * GET /api/community — a question's public roster.
 *
 * Access is resolved STRICTLY (fail closed): the roster is read only after the
 * database policy says the proposal is enabled and visible to this session. A
 * policy lookup failure answers 503 without reading any roster; it never falls
 * back to the built-in seed catalog. The roster itself does not depend on who
 * asks, but whether it may be returned does.
 *
 * Every reply (roster, CSV, 400/403/503 and errors) is `Cache-Control: private,
 * no-store` with `Vary: Cookie`, set before access is resolved: a reply that was
 * authorized must never be reused by any cache after a visibility or auth change
 * (a credentialless request does not by itself force the network).
 *
 * The roster carries a strong ETag of its exact JSON body (no global revision,
 * nothing cached server-side). A conditional request is answered only AFTER
 * access is re-resolved strictly and the roster re-read: 304 when the current
 * representation is byte-identical, otherwise 200 with the new body; a denial
 * is a denial. This lets a client confirm a speculative copy against current
 * membership without downloading it again.
 */
import { createHash } from "node:crypto";
import type { Request, Response, NextFunction, RequestHandler } from "express";
import type { Pool } from "pg";
import { BIP110_COMPAT_PROPOSAL_ID, type ProposalId } from "./proposalCatalog.js";
import { resolveProposalAccessAsync } from "./proposals.js";
import { buildStanceCsvExport } from "./stanceCsvExport.js";
import type { StanceValue } from "./stanceHistory.js";

export type CommunityRosterRouteDeps = {
  pool: Pool;
  sessionHandle: (req: Request) => string | null | undefined;
  loadRoster: (proposalId: ProposalId) => Promise<Record<string, unknown>[]>;
  onCounts?: (proposalId: ProposalId, count: number) => void;
};

export function setRosterNoStore(res: Response): void {
  res.setHeader("Cache-Control", "private, no-store");
  res.vary("Cookie");
}

/** Sends JSON without an ETag (no 304 revalidation of an earlier authorized body). */
function sendJsonNoEtag(res: Response, body: unknown): void {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

/** Strict access for a roster read; answers 503/400/403 itself and returns null then. */
async function rosterAccess(pool: Pool, req: Request, sessionHandle: string | null | undefined, res: Response) {
  const access = await resolveProposalAccessAsync(pool, {
    rawProposal: req.query.proposal ?? req.query.bip,
    sessionHandle,
    strict: true,
  });
  if (access.unavailable) {
    res.setHeader("Retry-After", "5");
    res.status(503);
    sendJsonNoEtag(res, { error: "proposal_policy_unavailable" });
    return null;
  }
  if (!access.known) {
    res.status(400);
    sendJsonNoEtag(res, { error: "unknown_proposal" });
    return null;
  }
  if (!access.allowed) {
    res.status(403);
    sendJsonNoEtag(res, { error: "forbidden_proposal" });
    return null;
  }
  return access;
}

/** Strong validator of an exact representation. */
export function rosterEtag(body: string): string {
  return `"r-${createHash("sha256").update(body).digest("base64url").slice(0, 32)}"`;
}

/** If-None-Match (weak comparison, list form) against the current validator; `*` is not honoured. */
function matchesIfNoneMatch(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  const bare = etag.replace(/^W\//, "");
  return header.split(",").some((t) => t.trim().replace(/^W\//, "") === bare);
}

/** Sends the roster with its validator; 304 only for an identical current representation. */
function sendRoster(req: Request, res: Response, payload: unknown): void {
  const body = JSON.stringify(payload);
  const etag = rosterEtag(body);
  res.setHeader("ETag", etag);
  if (matchesIfNoneMatch(req.get("if-none-match"), etag)) {
    res.status(304).end();
    return;
  }
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(body);
}

export function createCommunityRosterHandler(deps: CommunityRosterRouteDeps): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    setRosterNoStore(res);
    try {
      const access = await rosterAccess(deps.pool, req, deps.sessionHandle(req), res);
      if (!access) return;
      const withStance = await deps.loadRoster(access.proposalId);
      deps.onCounts?.(access.proposalId, withStance.length);
      // BIP110: keep legacy bare-array response for public clients.
      if (access.proposalId === BIP110_COMPAT_PROPOSAL_ID) {
        sendRoster(req, res, withStance);
        return;
      }
      sendRoster(req, res, { proposal_id: access.proposalId, accounts: withStance });
    } catch (err) {
      next(err);
    }
  };
}

export const STANCE_CSV_EXPORTS: ReadonlyArray<{ file: string; stance: StanceValue }> = [
  { file: "export-against.csv", stance: "against" },
  { file: "export-neutral.csv", stance: "neutral" },
  { file: "export-approve.csv", stance: "approve" },
];

/** GET /api/stances/export-<stance>.csv — the same roster, same strict access. */
export function createStanceCsvExportHandler(
  deps: Omit<CommunityRosterRouteDeps, "onCounts">,
  stance: StanceValue
): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    setRosterNoStore(res);
    try {
      const access = await rosterAccess(deps.pool, req, deps.sessionHandle(req), res);
      if (!access) return;
      const rows = await deps.loadRoster(access.proposalId);
      const { filename, content } = buildStanceCsvExport(rows, stance);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.end(content);
    } catch (err) {
      next(err);
    }
  };
}
