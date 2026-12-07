/**
 * Privileged admin stance tools (CH-ADMIN-VERIFIED-X-ADD).
 *
 * POST /api/admin/stance          mode "edit" (default): member stance edit, no provider.
 *                                 mode "add": provider-verified Add (also for accounts known elsewhere).
 * POST /api/admin/x-account/lookup  read-only preview for Add (no write, no lock).
 * POST /api/admin/profile-refresh   profile + avatar only ("Retry avatar"); never touches stances.
 * POST /api/admin/galaxy-removal    remove one account's answer from ONE question.
 *
 * Every write transaction takes the shared identity lock first (identityLock.ts)
 * and re-reads its target under it, so a concurrent removal / privacy deletion
 * and these writes are strictly ordered. Network verification never runs inside
 * a transaction. Privacy deletion always wins. Mandatory verification failure
 * writes nothing; avatar capture failure is reported, never hidden.
 */

import type { Request, Response, NextFunction } from "express";
import type { Pool, PoolClient } from "pg";
import type { StanceValue } from "./stanceHistory.js";
import {
  X_ACCOUNT_ERROR_MESSAGES,
  X_ACCOUNT_ERROR_STATUS,
  isValidXHandle,
  type VerifiedXAccount,
  type XAccountLookupResult,
} from "./adminXAccount.js";
import type { AvatarDownloadResult, AvatarFailureReason, DownloadedAvatar } from "./adminAvatarCapture.js";
import type { VerifyPostResult, StanceExplanationPublicDto, VerifiedExplanationPost } from "./stanceExplanations.js";
import { upsertVerifiedStanceExplanation, toPublicExplanation, loadExplanationsForUser } from "./stanceExplanations.js";
import {
  findModerationRecords,
  isPrivacySuppressedTarget,
  isRestorableModerationRecord,
  type ModerationRecord,
} from "./adminTargetGuard.js";
import { IdentityBusyError, lockIdentityKeys, lockLateIdentityKeys } from "./identityLock.js";
import {
  isModerationRestored,
  latestGalaxyRemoval,
  removeFromGalaxy,
  restoreModerationForProposal,
} from "./galaxyMembership.js";
import { budgetSignal } from "./fetchWithDeadline.js";

export const VERIFICATION_BUDGET_MS = 25_000;

export type UpsertStanceWithHistory = (
  client: PoolClient,
  args: {
    xUserId: string;
    handle: string;
    name: string | null;
    avatarUrl: string | null;
    followersCount: number | null;
    stance: StanceValue;
    changedBy: "admin";
    proposalId: string;
  }
) => Promise<{ row: Record<string, unknown>; changed: boolean }>;

export type AdminStanceHandlerDeps = {
  getSessionUser: (req: Request) => { x_user_id: string; handle: string } | null;
  isPrivilegedManualEditorHandle: (handle: unknown) => boolean;
  normalizeHandle: (value: unknown) => string;
  normalizeStanceValue: (raw: unknown) => StanceValue | null;
  resolveProposalAccess: (opts: {
    rawProposal: unknown;
    sessionHandle: unknown;
  }) => Promise<{ proposalId: string; allowed: boolean; known: boolean }>;
  getProposalById: (id: string) => { status?: string } | null | undefined;
  isFinalProposalStatus: (status: unknown) => boolean;
  pool: Pool;
  upsertStanceWithHistory: UpsertStanceWithHistory;
  /** Provider account lookup (injected; fixtures only in strict test mode). */
  resolveXAccount: (handle: string, opts: { signal?: AbortSignal }) => Promise<XAccountLookupResult>;
  /** Hardened avatar download (no DB). */
  downloadAvatar: (url: string | null, opts: { signal?: AbortSignal }) => Promise<AvatarDownloadResult>;
  /** Write avatar bytes under the verified id; returns the public path. */
  storeAvatar: (xUserId: string, image: DownloadedAvatar) => Promise<string>;
  /** Whether a stored public avatar path still has its file. */
  hasLocalAvatar: (publicPath: string) => boolean;
  /** Post verification against the expected account (no DB). */
  verifyPost: (args: {
    xUserId: string;
    handle: string;
    proposalId: string;
    tweetUrl: unknown;
    signal?: AbortSignal;
  }) => Promise<VerifyPostResult>;
  /** Digit X id of the BIP110 seed entry for this handle, if any. */
  seedXUserIdForHandle: (handle: string) => Promise<string | null>;
  /** Called after a committed roster change (stats cache invalidation). */
  onRosterChanged?: () => void;
  verificationBudgetMs?: number;
};

type Json = Record<string, unknown>;

function send(res: Response, status: number, body: Json): void {
  res.status(status).json(body);
}

function err(res: Response, status: number, error: string, message?: string, extra?: Json): void {
  send(res, status, { error, ...(message ? { message } : {}), ...(extra ?? {}) });
}

const MESSAGES = {
  forbidden: "Only the site admin can do this.",
  identity_privacy_deleted: "This account was deleted for privacy and cannot be re-added by an admin.",
  identity_removed: "This account was removed from the website.",
  identity_conflict: "Another account on the site already uses this handle. Nothing was saved.",
  legacy_identity_exists:
    "An older manual entry already uses this handle. It can still be edited from the member list; it is not merged automatically.",
  identity_changed: "The X account behind this handle changed since the preview. Look it up again.",
  not_in_galaxy: "This account has no position on this question. Use Add user.",
  target_mismatch: "The selected account changed. Reopen it and try again.",
  busy_retry: "This account is being changed by another request. Please try again.",
  proposal_stances_frozen: "This proposal is a final locked snapshot. Positions can no longer be changed.",
  use_own_position: "Use “Choose your position” for your own account.",
  target_not_found: "This account is no longer on the site.",
};

/** Admin-facing wording for post verification (the target, not "your" account). */
function postMessages(handle: string) {
  return {
    invalid_tweet_url: `Enter a direct link to a post by @${handle}.`,
    tweet_author_mismatch: `This post was not published by @${handle}.`,
    tweet_unavailable: "This X post could not be found or is not publicly accessible.",
    verification_unavailable: "X post verification is temporarily unavailable. Nothing was saved; please try again.",
    verification_failed: "This X post could not be verified right now. Nothing was saved; please try again.",
  };
}

function isNumericId(v: unknown): boolean {
  return /^\d{1,30}$/.test(String(v ?? "").trim());
}

async function rollback(client: PoolClient): Promise<void> {
  try {
    await client.query("ROLLBACK");
  } catch {
    // ignore
  }
}

export function createAdminHandlers(deps: AdminStanceHandlerDeps) {
  const budgetMs = deps.verificationBudgetMs ?? VERIFICATION_BUDGET_MS;

  /** Privileged session + proposal access + (optionally) not a final question. */
  async function gate(
    req: Request,
    res: Response,
    opts: { requireProposal: boolean }
  ): Promise<{ user: { x_user_id: string; handle: string }; proposalId: string | null } | null> {
    const user = deps.getSessionUser(req);
    if (!user || !deps.isPrivilegedManualEditorHandle(user.handle)) {
      err(res, 403, "forbidden");
      return null;
    }
    if (!opts.requireProposal) return { user, proposalId: null };
    const access = await deps.resolveProposalAccess({
      rawProposal: req.body?.proposal ?? req.body?.proposal_id,
      sessionHandle: user.handle,
    });
    if (!access.known) {
      err(res, 400, "unknown_proposal");
      return null;
    }
    if (!access.allowed) {
      err(res, 403, "forbidden_proposal");
      return null;
    }
    if (deps.isFinalProposalStatus(deps.getProposalById(access.proposalId)?.status)) {
      err(res, 409, "proposal_stances_frozen", MESSAGES.proposal_stances_frozen);
      return null;
    }
    return { user, proposalId: access.proposalId };
  }

  function lookupError(res: Response, r: Extract<XAccountLookupResult, { ok: false }>): void {
    if (r.error === "verification_rate_limited" && r.retryAfterMs) {
      res.setHeader?.("Retry-After", String(Math.ceil(r.retryAfterMs / 1000)));
    }
    if (r.reason && r.error === "verification_unavailable") {
      // Operator diagnostics only: reason code, never payloads or secrets.
      console.warn("[admin-x-account] lookup failed", { reason: r.reason });
    }
    err(res, X_ACCOUNT_ERROR_STATUS[r.error], r.error, X_ACCOUNT_ERROR_MESSAGES[r.error]);
  }

  /** Identity classification shared by preview and commit (reads only). */
  async function classifyIdentity(
    db: Pick<PoolClient, "query">,
    account: VerifiedXAccount,
    opts: { forUpdate: boolean }
  ): Promise<
    | { ok: true; row: Json | null; other: Json | null }
    | { ok: false; error: "identity_conflict" | "legacy_identity_exists" }
  > {
    const lock = opts.forUpdate ? " FOR UPDATE" : "";
    const byId = await db.query(`SELECT * FROM community_users WHERE x_user_id = $1 LIMIT 1${lock}`, [
      account.x_user_id,
    ]);
    const row = (byId.rows[0] ?? null) as Json | null;
    const byHandle = await db.query(
      `SELECT * FROM community_users WHERE lower(coalesce(handle, '')) = $1 AND x_user_id IS DISTINCT FROM $2 LIMIT 1${lock}`,
      [account.handle, account.x_user_id]
    );
    const other = (byHandle.rows[0] ?? null) as Json | null;
    if (other) {
      return {
        ok: false,
        error: isNumericId(other.x_user_id) ? "identity_conflict" : "legacy_identity_exists",
      };
    }
    const seedId = await deps.seedXUserIdForHandle(account.handle);
    if (seedId && seedId !== account.x_user_id) return { ok: false, error: "identity_conflict" };
    return { ok: true, row, other };
  }

  /** Active moderation records not already restored for this question. */
  async function blockingModeration(
    db: Pick<PoolClient, "query">,
    account: VerifiedXAccount,
    requestedHandle: string,
    proposalId: string,
    rowExists: boolean
  ): Promise<ModerationRecord[]> {
    const records = await findModerationRecords(db, {
      handles: [requestedHandle, account.handle],
      xUserIds: [account.x_user_id],
    });
    if (!records.length) return [];
    if (rowExists && (await isModerationRestored(db, account.x_user_id, proposalId))) return [];
    return records;
  }

  // -------------------------------------------------------------------------
  // Preview
  async function postLookup(req: Request, res: Response, next: NextFunction) {
    const budget = budgetSignal(budgetMs);
    try {
      const g = await gate(req, res, { requireProposal: true });
      if (!g) return;
      const proposalId = g.proposalId!;
      const handle = deps.normalizeHandle(req.body?.handle);
      if (!isValidXHandle(handle)) {
        err(res, 400, "invalid_handle", "Enter a valid X handle: 1–15 letters, numbers or _.");
        return;
      }
      if (handle === deps.normalizeHandle(g.user.handle)) {
        err(res, 400, "use_own_position", MESSAGES.use_own_position);
        return;
      }
      // Privacy wins before any provider spend; moderation does NOT block the preview.
      if (await isPrivacySuppressedTarget(deps.pool, { handles: [handle], xUserIds: [] })) {
        err(res, 409, "identity_privacy_deleted", MESSAGES.identity_privacy_deleted);
        return;
      }
      const looked = await deps.resolveXAccount(handle, { signal: budget.signal });
      if (!looked.ok) {
        lookupError(res, looked);
        return;
      }
      const account = looked.account;
      if (
        await isPrivacySuppressedTarget(deps.pool, {
          handles: [handle, account.handle],
          xUserIds: [account.x_user_id],
        })
      ) {
        err(res, 409, "identity_privacy_deleted", MESSAGES.identity_privacy_deleted);
        return;
      }
      const cls = await classifyIdentity(deps.pool, account, { forUpdate: false });
      if (!cls.ok) {
        err(res, 409, cls.error, MESSAGES[cls.error]);
        return;
      }
      let currentStance: string | null = null;
      let removedHere: { removed_at: string } | null = null;
      if (cls.row) {
        const cur = await deps.pool.query(
          `SELECT stance FROM user_proposal_stances WHERE x_user_id = $1 AND proposal_id = $2 LIMIT 1`,
          [account.x_user_id, proposalId]
        );
        currentStance = deps.normalizeStanceValue(cur.rows[0]?.stance) ?? null;
        removedHere = await latestGalaxyRemoval(deps.pool, account.x_user_id, proposalId);
      }
      const moderation = await blockingModeration(deps.pool, account, handle, proposalId, Boolean(cls.row));
      const moderationRemoved = moderation.length
        ? {
            removed_at: moderation[0]!.removed_at,
            restorable: moderation.every((r) => isRestorableModerationRecord(r, account)),
          }
        : null;

      let explanation: Json | null = null;
      const tweetUrl = String(req.body?.tweet_url ?? "").trim();
      if (tweetUrl) {
        const v = await deps.verifyPost({
          xUserId: account.x_user_id,
          handle: account.handle,
          proposalId,
          tweetUrl,
          signal: budget.signal,
        });
        explanation = v.ok
          ? {
              ok: true,
              tweet_text: v.post.tweetText,
              canonical_url: v.post.canonicalUrl,
              verification_method: v.post.verificationMethod,
            }
          : { ok: false, error: v.error, message: postMessages(account.handle)[v.error as keyof ReturnType<typeof postMessages>] ?? v.message };
      }

      send(res, 200, {
        account,
        state: currentStance ? "member_here" : cls.row ? "known_elsewhere" : "new",
        current_stance_here: currentStance,
        previously_removed_here: removedHere,
        moderation_removed: moderationRemoved,
        explanation,
      });
    } catch (e) {
      next(e);
    } finally {
      budget.dispose();
    }
  }

  // -------------------------------------------------------------------------
  // Add (verified)
  async function handleAdd(
    req: Request,
    res: Response,
    user: { x_user_id: string; handle: string },
    proposalId: string,
    stance: StanceValue
  ) {
    const handle = deps.normalizeHandle(req.body?.handle);
    if (!isValidXHandle(handle)) {
      err(res, 400, "invalid_handle", "Enter a valid X handle: 1–15 letters, numbers or _.");
      return;
    }
    if (handle === deps.normalizeHandle(user.handle)) {
      err(res, 400, "use_own_position", MESSAGES.use_own_position);
      return;
    }
    const expectedId = String(req.body?.expected_x_user_id ?? "").trim();
    if (!isNumericId(expectedId)) {
      err(res, 400, "preview_required", "Look the account up before adding it.");
      return;
    }
    const restoreRemoved = req.body?.restore_removed === true;
    const tweetUrl = String(req.body?.tweet_url ?? "").trim();

    if (await isPrivacySuppressedTarget(deps.pool, { handles: [handle], xUserIds: [expectedId] })) {
      err(res, 409, "identity_privacy_deleted", MESSAGES.identity_privacy_deleted);
      return;
    }

    // ---- Verification: network only, no DB transaction, bounded budget.
    const budget = budgetSignal(budgetMs);
    let account: VerifiedXAccount;
    let post: VerifiedExplanationPost | null = null;
    let image: AvatarDownloadResult | null = null;
    try {
      const looked = await deps.resolveXAccount(handle, { signal: budget.signal });
      if (!looked.ok) {
        lookupError(res, looked);
        return;
      }
      account = looked.account;
      if (account.x_user_id !== expectedId) {
        err(res, 409, "identity_changed", MESSAGES.identity_changed);
        return;
      }
      if (tweetUrl) {
        const v = await deps.verifyPost({
          xUserId: account.x_user_id,
          handle: account.handle,
          proposalId,
          tweetUrl,
          signal: budget.signal,
        });
        if (!v.ok) {
          const msgs = postMessages(account.handle);
          err(res, v.status, v.error, msgs[v.error as keyof typeof msgs] ?? v.message);
          return;
        }
        post = v.post;
      }
      // Download only when there is no usable local file already.
      const existing = await deps.pool.query(
        `SELECT avatar_path FROM community_users WHERE x_user_id = $1 LIMIT 1`,
        [account.x_user_id]
      );
      const existingPath = String(existing.rows[0]?.avatar_path ?? "").trim();
      if (!(existingPath && deps.hasLocalAvatar(existingPath))) {
        image = await deps.downloadAvatar(account.avatar_url, { signal: budget.signal });
      }
    } finally {
      budget.dispose();
    }

    // ---- Commit: one short DB-only transaction under the identity lock.
    const client = await deps.pool.connect();
    let committed = false;
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL statement_timeout = '5s'");
      const held = await lockIdentityKeys(client, {
        handles: [handle, account.handle],
        ids: [account.x_user_id],
      });
      const cls = await classifyIdentity(client, account, { forUpdate: true });
      if (!cls.ok) {
        await rollback(client);
        err(res, 409, cls.error, MESSAGES[cls.error]);
        return;
      }
      if (cls.row) {
        await lockLateIdentityKeys(client, held, { handles: [cls.row.handle] });
      }
      if (
        await isPrivacySuppressedTarget(client, {
          handles: [handle, account.handle, cls.row?.handle],
          xUserIds: [account.x_user_id],
        })
      ) {
        await rollback(client);
        err(res, 409, "identity_privacy_deleted", MESSAGES.identity_privacy_deleted);
        return;
      }
      const moderation = await blockingModeration(client, account, handle, proposalId, Boolean(cls.row));
      if (moderation.length) {
        const restorable = moderation.every((r) => isRestorableModerationRecord(r, account));
        if (!restoreRemoved || !restorable) {
          await rollback(client);
          err(res, 409, "identity_removed", MESSAGES.identity_removed, {
            restorable,
            removed_at: moderation[0]!.removed_at,
          });
          return;
        }
      }

      // Profile: new row gets the verified fields; an existing row is fill-only.
      let target: "created" | "existing";
      if (!cls.row) {
        await client.query(
          `INSERT INTO community_users
             (x_user_id, handle, name, bio, followers_count, account_created_at, avatar_url, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7, now())`,
          [
            account.x_user_id,
            account.handle,
            account.name,
            account.bio,
            account.followers_count,
            account.account_created_at,
            account.avatar_url,
          ]
        );
        target = "created";
      } else {
        await client.query(
          `UPDATE community_users SET
             handle = $2,
             name = COALESCE(NULLIF(name, ''), $3),
             bio = COALESCE(NULLIF(bio, ''), $4),
             followers_count = COALESCE(followers_count, $5),
             account_created_at = COALESCE(account_created_at, $6::timestamptz),
             avatar_url = COALESCE(NULLIF(avatar_url, ''), $7),
             updated_at = now()
           WHERE x_user_id = $1`,
          [
            account.x_user_id,
            account.handle,
            account.name,
            account.bio,
            account.followers_count,
            account.account_created_at,
            account.avatar_url,
          ]
        );
        target = "existing";
      }
      if (moderation.length) {
        await restoreModerationForProposal(client, {
          xUserId: account.x_user_id,
          proposalId,
          restoredBy: deps.normalizeHandle(user.handle),
        });
      }
      // Null profile args: the stance writer can neither blank nor zero anything.
      await deps.upsertStanceWithHistory(client, {
        xUserId: account.x_user_id,
        handle: account.handle,
        name: null,
        avatarUrl: null,
        followersCount: null,
        stance,
        changedBy: "admin",
        proposalId,
      });
      let explanation: StanceExplanationPublicDto | null = null;
      if (post) {
        explanation = await upsertVerifiedStanceExplanation(client, {
          xUserId: account.x_user_id,
          proposalId,
          stance,
          post,
        });
      }
      let avatar: { status: "stored" | "unchanged" | "failed" | "not_attempted"; reason?: AvatarFailureReason } = {
        status: image ? "failed" : "unchanged",
      };
      if (image && image.ok) {
        try {
          const publicPath = await deps.storeAvatar(account.x_user_id, image);
          await client.query(
            `UPDATE community_users SET avatar_path = $2, avatar_source_url = NULLIF($3, ''), updated_at = now()
             WHERE x_user_id = $1`,
            [account.x_user_id, publicPath, image.sourceUrl]
          );
          avatar = { status: "stored" };
        } catch {
          avatar = { status: "failed", reason: "write_failed" };
        }
      } else if (image && !image.ok) {
        avatar = { status: "failed", reason: image.reason };
      }
      const rowRes = await client.query(`SELECT * FROM community_users WHERE x_user_id = $1`, [account.x_user_id]);
      await client.query("COMMIT");
      committed = true;
      deps.onRosterChanged?.();
      const row = { ...(rowRes.rows[0] as Json), stance };
      send(res, 200, {
        ...row,
        stance_explanation: explanation ? toPublicExplanation(explanation, stance) : await currentExplanation(account.x_user_id, proposalId, stance),
        admin_result: {
          target,
          account_check: "provider_verified",
          moderation_restored: moderation.length > 0,
          avatar,
          explanation: { status: post ? "saved" : "unchanged" },
        },
      });
    } catch (e) {
      if (!committed) await rollback(client);
      if (e instanceof IdentityBusyError) {
        err(res, 503, "busy_retry", MESSAGES.busy_retry);
        return;
      }
      throw e;
    } finally {
      client.release();
    }
  }

  async function currentExplanation(xUserId: string, proposalId: string, stance: StanceValue) {
    try {
      const all = await loadExplanationsForUser(deps.pool, xUserId);
      const e = all[proposalId];
      return e ? toPublicExplanation(e, stance) : null;
    } catch {
      return null;
    }
  }

  // -------------------------------------------------------------------------
  // Edit (members of this galaxy, or the admin's own account)
  async function handleEdit(
    req: Request,
    res: Response,
    user: { x_user_id: string; handle: string },
    proposalId: string,
    stance: StanceValue
  ) {
    const reqId = String(req.body?.x_user_id ?? "").trim();
    const reqHandle = deps.normalizeHandle(req.body?.handle);
    const isSelf = (reqId && reqId === user.x_user_id) || (!reqId && reqHandle === deps.normalizeHandle(user.handle));
    const targetId = isSelf ? user.x_user_id : reqId;
    if (!targetId) {
      err(res, 400, "target_required");
      return;
    }
    const client = await deps.pool.connect();
    let committed = false;
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL statement_timeout = '5s'");
      const held = await lockIdentityKeys(client, { ids: [targetId], handles: [reqHandle] });
      const byId = await client.query(`SELECT * FROM community_users WHERE x_user_id = $1 FOR UPDATE`, [targetId]);
      const row = (byId.rows[0] ?? null) as Json | null;
      if (!row) {
        await rollback(client);
        err(res, 409, isSelf ? "target_not_found" : "not_in_galaxy", isSelf ? MESSAGES.target_not_found : MESSAGES.not_in_galaxy);
        return;
      }
      const rowHandle = deps.normalizeHandle(row.handle);
      if (reqHandle && rowHandle !== reqHandle) {
        await rollback(client);
        err(res, 409, "target_mismatch", MESSAGES.target_mismatch);
        return;
      }
      await lockLateIdentityKeys(client, held, { handles: [rowHandle] });
      if (await isPrivacySuppressedTarget(client, { handles: [reqHandle, rowHandle], xUserIds: [targetId] })) {
        await rollback(client);
        err(res, 409, "identity_privacy_deleted", MESSAGES.identity_privacy_deleted);
        return;
      }
      if (!isSelf) {
        const moderation = await findModerationRecords(client, {
          handles: [reqHandle, rowHandle],
          xUserIds: [targetId],
        });
        if (moderation.length && !(await isModerationRestored(client, targetId, proposalId))) {
          await rollback(client);
          err(res, 409, "identity_removed", MESSAGES.identity_removed, { restorable: false });
          return;
        }
        const cur = await client.query(
          `SELECT stance FROM user_proposal_stances WHERE x_user_id = $1 AND proposal_id = $2 FOR UPDATE`,
          [targetId, proposalId]
        );
        if (!cur.rows[0]) {
          await rollback(client);
          err(res, 409, "not_in_galaxy", MESSAGES.not_in_galaxy);
          return;
        }
      }
      // The identity row is locked and exists: this upsert can only update it.
      const result = await deps.upsertStanceWithHistory(client, {
        xUserId: targetId,
        handle: rowHandle,
        name: null,
        avatarUrl: null,
        followersCount: null,
        stance,
        changedBy: "admin",
        proposalId,
      });
      await client.query("COMMIT");
      committed = true;
      deps.onRosterChanged?.();
      // The public explanation for the saved stance (kept when it still matches).
      send(res, 200, { ...result.row, stance, stance_explanation: await currentExplanation(targetId, proposalId, stance) });
    } catch (e) {
      if (!committed) await rollback(client);
      if (e instanceof IdentityBusyError) {
        err(res, 503, "busy_retry", MESSAGES.busy_retry);
        return;
      }
      throw e;
    } finally {
      client.release();
    }
  }

  async function postAdminStance(req: Request, res: Response, next: NextFunction) {
    try {
      const g = await gate(req, res, { requireProposal: true });
      if (!g) return;
      const stance = deps.normalizeStanceValue(req.body?.stance);
      if (!stance) {
        err(res, 400, "invalid_stance");
        return;
      }
      const mode = String(req.body?.mode ?? "edit");
      if (mode === "add") return await handleAdd(req, res, g.user, g.proposalId!, stance);
      if (mode !== "edit") {
        err(res, 400, "invalid_mode");
        return;
      }
      return await handleEdit(req, res, g.user, g.proposalId!, stance);
    } catch (e) {
      next(e);
    }
  }

  // -------------------------------------------------------------------------
  // Profile refresh ("Retry avatar"): profile columns only, never stances.
  async function postProfileRefresh(req: Request, res: Response, next: NextFunction) {
    const budget = budgetSignal(budgetMs);
    try {
      const g = await gate(req, res, { requireProposal: false });
      if (!g) return;
      const xUserId = String(req.body?.x_user_id ?? "").trim();
      if (!isNumericId(xUserId)) {
        err(res, 400, "target_required");
        return;
      }
      const pre = await deps.pool.query(`SELECT handle, avatar_path FROM community_users WHERE x_user_id = $1`, [xUserId]);
      if (!pre.rows[0]) {
        err(res, 404, "target_not_found", MESSAGES.target_not_found);
        return;
      }
      const storedHandle = deps.normalizeHandle(pre.rows[0].handle);
      const looked = await deps.resolveXAccount(storedHandle, { signal: budget.signal });
      if (!looked.ok) {
        lookupError(res, looked);
        return;
      }
      const account = looked.account;
      if (account.x_user_id !== xUserId) {
        err(res, 409, "identity_conflict", MESSAGES.identity_conflict);
        return;
      }
      const image = await deps.downloadAvatar(account.avatar_url, { signal: budget.signal });
      budget.dispose();

      const client = await deps.pool.connect();
      let committed = false;
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL statement_timeout = '5s'");
        await lockIdentityKeys(client, { ids: [xUserId], handles: [storedHandle] });
        const row = await client.query(`SELECT x_user_id FROM community_users WHERE x_user_id = $1 FOR UPDATE`, [xUserId]);
        if (!row.rows[0]) {
          await rollback(client);
          err(res, 404, "target_not_found", MESSAGES.target_not_found);
          return;
        }
        if (await isPrivacySuppressedTarget(client, { handles: [storedHandle], xUserIds: [xUserId] })) {
          await rollback(client);
          err(res, 409, "identity_privacy_deleted", MESSAGES.identity_privacy_deleted);
          return;
        }
        // Profile columns only. Provider values overwrite (a reported 0 is kept);
        // nulls never blank existing data. No stance/history/explanation statement.
        await client.query(
          `UPDATE community_users SET
             name = COALESCE($2, name),
             bio = COALESCE($3, bio),
             followers_count = COALESCE($4, followers_count),
             account_created_at = COALESCE($5::timestamptz, account_created_at),
             avatar_url = COALESCE($6, avatar_url),
             updated_at = now()
           WHERE x_user_id = $1`,
          [xUserId, account.name, account.bio, account.followers_count, account.account_created_at, account.avatar_url]
        );
        let avatar: { status: "stored" | "failed"; reason?: AvatarFailureReason };
        if (image.ok) {
          try {
            const publicPath = await deps.storeAvatar(xUserId, image);
            await client.query(
              `UPDATE community_users SET avatar_path = $2, avatar_source_url = NULLIF($3, ''), updated_at = now()
               WHERE x_user_id = $1`,
              [xUserId, publicPath, image.sourceUrl]
            );
            avatar = { status: "stored" };
          } catch {
            avatar = { status: "failed", reason: "write_failed" };
          }
        } else {
          avatar = { status: "failed", reason: image.reason };
        }
        const out = await client.query(`SELECT * FROM community_users WHERE x_user_id = $1`, [xUserId]);
        await client.query("COMMIT");
        committed = true;
        deps.onRosterChanged?.();
        send(res, 200, { ...(out.rows[0] as Json), admin_result: { avatar } });
      } catch (e) {
        if (!committed) await rollback(client);
        if (e instanceof IdentityBusyError) {
          err(res, 503, "busy_retry", MESSAGES.busy_retry);
          return;
        }
        throw e;
      } finally {
        client.release();
      }
    } catch (e) {
      next(e);
    } finally {
      budget.dispose();
    }
  }

  // -------------------------------------------------------------------------
  // Remove from this galaxy only.
  async function postGalaxyRemoval(req: Request, res: Response, next: NextFunction) {
    try {
      const g = await gate(req, res, { requireProposal: true });
      if (!g) return;
      const proposalId = g.proposalId!;
      const xUserId = String(req.body?.x_user_id ?? "").trim();
      const reqHandle = deps.normalizeHandle(req.body?.handle);
      if (!xUserId) {
        err(res, 400, "target_required");
        return;
      }
      if (xUserId === g.user.x_user_id || (reqHandle && reqHandle === deps.normalizeHandle(g.user.handle))) {
        err(res, 400, "cannot_remove_self", "Use your own position controls for your account.");
        return;
      }
      const client = await deps.pool.connect();
      let committed = false;
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL statement_timeout = '5s'");
        const held = await lockIdentityKeys(client, { ids: [xUserId], handles: [reqHandle] });
        const row = await client.query(`SELECT handle FROM community_users WHERE x_user_id = $1 FOR UPDATE`, [xUserId]);
        if (!row.rows[0]) {
          await rollback(client);
          send(res, 200, { removed: false, reason: "not_in_galaxy" });
          return;
        }
        const rowHandle = deps.normalizeHandle(row.rows[0].handle);
        if (reqHandle && rowHandle !== reqHandle) {
          await rollback(client);
          err(res, 409, "target_mismatch", MESSAGES.target_mismatch);
          return;
        }
        await lockLateIdentityKeys(client, held, { handles: [rowHandle] });
        const result = await removeFromGalaxy(client, {
          xUserId,
          proposalId,
          removedBy: deps.normalizeHandle(g.user.handle),
        });
        await client.query("COMMIT");
        committed = true;
        if (result.removed) deps.onRosterChanged?.();
        send(res, 200, result.removed ? { removed: true, x_user_id: xUserId, handle: rowHandle, proposal_id: proposalId } : result);
      } catch (e) {
        if (!committed) await rollback(client);
        if (e instanceof IdentityBusyError) {
          err(res, 503, "busy_retry", MESSAGES.busy_retry);
          return;
        }
        throw e;
      } finally {
        client.release();
      }
    } catch (e) {
      next(e);
    }
  }

  return { postAdminStance, postLookup, postProfileRefresh, postGalaxyRemoval };
}
