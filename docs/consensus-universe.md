# Consensus Universe

Internal notes for the multi-proposal (galaxy) data model and migrations.

## Canonical data model

- `user_proposal_stances` and `user_proposal_stance_history` are **authoritative** for every proposal — numbered BIPs (including BIP110) and non-BIP topics such as `quantum-freeze`.
- `community_users.stance`, `stance_history`, and `stance_events` are BIP110 **compatibility mirrors only**.
- After migration `2026-07-consensus-universe-v1`, user-visible reads must not use legacy stance columns/tables.
- Dual-write: every BIP110 stance change updates canonical tables first, then mirrors legacy tables in the **same transaction**. If the mirror fails, the whole write rolls back.
- Legacy mirrors may be removed later once all consumers and operational scripts use proposal tables only.

## Proposals vs. topics

- A row in `proposals` is either a numbered **BIP** (`bip_number` set) or a non-BIP **topic** / open question (`bip_number IS NULL`). Never invent a BIP number for a topic.
- `bip_number` is nullable (`ALTER TABLE proposals ALTER COLUMN bip_number DROP NOT NULL`, idempotent and metadata-only, run inside the locked boot transaction). `UNIQUE` still holds for numbered rows; any number of topics may be `NULL`.
- `GET /api/proposals` returns `bip_number: null` and `kind: "topic"` for topics (`kind: "bip"` otherwise), ordered by `display_order, bip_number NULLS LAST, id`.
- Topic ids are lowercase slugs matching `^[a-z][a-z0-9-]{1,63}$`. Resolvers match an exact topic id first, then the legacy BIP forms (`bip110`, `110`, `BIP-110`). A number can never resolve to a topic.
- Routes: BIPs live at `/bip/:n`, topics at `/topic/:slug`. The overview is at `/overview`.
- Stance values stay `against` / `neutral` / `approve` for every row. Topic-specific wording and colours (for `quantum-freeze`: Never freeze / Undecided / Freeze vulnerable coins, with a white middle answer) live only in `src/config/proposalPresentation.ts`; BIPs keep Against / Neutral / Approve and their existing colours.

## `DEFAULT_PROPOSAL_ID` vs. the landing galaxy

- `DEFAULT_PROPOSAL_ID` is the **BIP110 compatibility identity** and must stay `"bip110"` on server and client. It gates the legacy mirror writes, the BIP110-only seed union, the legacy bare-array `/api/community` response, the legacy `/api/me.stance` field, and the default for API callers that omit `proposal`. Server code uses the explicit alias `BIP110_COMPAT_PROPOSAL_ID` at those gates.
- The homepage (`/`) shows `LANDING_PROPOSAL_ID` (`hashstone-waystone`, "Hashstone or Waystone?"), a **frontend-only** concept in `src/config/proposals.ts`. `/`, unknown paths, `/bip/<unknown>` and `/topic/<unknown>` resolve to the landing galaxy (or the first accessible proposal if it is unavailable). The server never reads the landing id.
- Never point `DEFAULT_PROPOSAL_ID` at the landing topic: mirror writes and seed unions would move to the wrong galaxy.

## Migration behavior

- `ensureProposalSchema(pool)` uses a dedicated pool client, then:

  ```
  BEGIN
  SELECT pg_advisory_xact_lock(<stable app key>)
  ... schema / catalog / backfill ...
  COMMIT
  ```

- The lock is **transaction-scoped** (`pg_advisory_xact_lock`) so it cannot remain held after commit/rollback.
- Concurrent Render instance boots serialize migration execution safely.
- Version is recorded in `schema_migrations` only after every required step succeeds.
- Catalog sync (`proposals` upsert) is idempotent and runs on every boot.
- One-time BIP110 stance/history backfill runs only when the version is not yet recorded.
- **Do not bump `CONSENSUS_UNIVERSE_MIGRATION_VERSION` for catalog-only or additive schema changes.** A new version string re-runs the BIP110 backfill against live data. Put idempotent DDL (like the `bip_number` change) outside the version-gated branch.
- Stance backfill uses `ON CONFLICT DO NOTHING` and never overwrites a newer canonical stance with an older legacy value.
- History backfill stores `legacy_stance_history_id` and uses `ON CONFLICT DO NOTHING` against a unique index on that column.
- Failure → `ROLLBACK` + client release + rethrow. No partial commit of that migration transaction.
- Logs (no secrets): migration started / lock acquired / migration completed / migration failed.

## History uniqueness

- Preferred key: `legacy_stance_history_id` (stable PK from legacy `stance_history.id`).
- Unique index on `legacy_stance_history_id` (NULLs allowed for runtime events so genuine repeated transitions at different times remain valid).
- Duplicate cleanup keeps the smallest `id` before creating the unique index.

## BIP110 seed accounts

- Seed accounts are associated with BIP110 at the **query layer** via a clearly scoped `UNION` for graph/CSV.
- Seeds are **not** copied into BIP54/BIP448/BIP460 or any topic, and do not create duplicate `community_users` rows. Topics always start empty.

## Admin-entered positions

- The privileged editor sets a position for one question at a time through `POST /api/admin/stance` (explicit `proposal`). It writes the canonical `user_proposal_stances` row plus a `changed_by = 'admin'` history row for that question only; the BIP110 legacy mirrors are updated only when the question is BIP110. Other questions' stances are untouched.
- `mode: "edit"` (default) changes the answer of a current member of that question, resolved by X user id under the shared identity lock (`identityLock.ts`); it never creates an identity or a first answer and needs no provider.
- `mode: "add"` is always provider-verified (TwitterAPI.io lookup, preview via `POST /api/admin/x-account/lookup`, then re-verified on commit): only a real numeric X id can create a `community_users` row, with the public profile (name, bio, followers — a reported 0 is stored as 0, unavailable as NULL —, account creation date) and a locally stored avatar (`adminAvatarCapture.ts`). An optional explanation post must be verified for that account. New `manual:<handle>` identities are no longer created; an existing legacy entry for the handle makes the add fail closed (`legacy_identity_exists`). Existing profile fields are only filled, never overwritten. `POST /api/admin/profile-refresh` ("Retry avatar") writes profile columns only.
- **Tombstone guard:** before any identity, stance or history write, a matching `privacy_suppressions` record always rejects the request with `409 identity_privacy_deleted`. A matching `removed_community_users` record rejects with `409 identity_removed` unless the account has already been explicitly restored for this question or the verified Add confirms an eligible restoration, as described below. Rejected transactions write nothing; the global tombstone/removal records are not cleared. An account owner's own sign-in / re-registration path is unchanged.
- Final-locked questions still reject admin writes (`409 proposal_stances_frozen`), and non-privileged sessions get `403`.
- **Galaxy-scoped removal and restoration** (additive tables, idempotent boot DDL, no migration-version bump):
  - `proposal_stance_removals` — `POST /api/admin/galaxy-removal` removes one account's answer for ONE question: it records the removed stance plus an explanation snapshot, then deletes that question's stance and explanation. The account, profile, avatar, other questions and all history rows are kept; no global tombstone is written. It is not a ban: a verified admin Add or the account's own deliberate new answer returns it. History-only public readers (history lists, playback, change statistics) show an account only while it has a current answer there, so every public number agrees with the roster. Sign-in identity merges re-key these rows and never carry over a stance older than the latest removal.
  - `moderation_restorations` — a confirmed verified Add (`restore_removed: true`) can restore an account hidden by the old site-wide moderation removal for the selected question only. The `removed_community_users` record stays active, so the account (its BIP110 seed entry, earlier hidden answers in other questions, Name-the-fork) stays hidden elsewhere; every public reader applies the same rule. After such a restoration, the account's own deliberate new answer in another question enrolls it there. Records naming a different numeric X id are never restorable. Privacy deletion always wins and erases both tables' rows (FK cascade).

- **One-shot targeted corrections** (`server/src/dataCorrections.ts`): owner-authorized data corrections run once at boot after the schema step, serialised by an advisory lock and the identity lock. Their evaluation is recorded in `schema_migrations` as `data-correction:<id>` and the outcome is logged, so later boots never replay them or undo a later removal. They fail closed (exact numeric X id AND handle, privacy suppression wins, ambiguous moderation records, an earlier galaxy removal or a different existing answer skip; the same existing hidden answer is only made visible) and write through the normal canonical writer (`changed_by = 'system'`, BIP110 mirrors included); profiles and other questions are untouched, and final-question API locks are unchanged. The first one restores @oomahq (id 1861017169158410240) to BIP110 approve with a scoped restoration. In the BIP110 roster, a restored identity is shown from its current database row (its old seed entry is dropped); all other seed entries are filtered as before.

## "New since your last visit" intro

- Public on every individual galaxy (BIPs and topics; never the overview). `GET /api/stances/new?proposal=<id>` returns the latest canonical `user_proposal_stance_history` event per account (`changed_by` user/admin) for that question only, newest first, capped at 9, for accounts still present in `community_users` with a stance on that question.
- The browser keeps state per galaxy: last-seen marker `consensus_health_last_seen_stance_event_v3:<id>` (localStorage) and in-progress session `consensus_health_new_stances_playing_v3:<id>` (sessionStorage). The legacy global v2 marker is read only as BIP110's earlier seen history and is never applied to or written for another galaxy.
- Only avatars drawn in the current roster animate; the marker advances to the newest animated event but never past activity that is in the roster yet hidden by a display filter, or that had not landed when the intro was interrupted (navigation, roster rebuild). Debug mode (`?debugNewStances=1`) never persists anything.

## Adding another proposal

1. Add a seed entry in `server/src/proposalCatalog.ts` (`PROPOSAL_SEEDS`) with `adminOnly`, `themeKey`, copy, and display order. For a non-BIP topic set `bipNumber: null` and use a slug id.
2. Mirror a public entry in `FALLBACK_PROPOSALS` (`src/config/proposals.ts`); a unit test compares both lists. Never mirror an admin-only draft there (see below).
3. If needed, add an approved theme in `src/config/proposalThemes.ts` and the server `isValidThemeKey` (`nebula-red` | `nebula-cyan` | `nebula-violet` | `nebula-yellow` | `nebula-blue` | `nebula-silver` or a new validated key). Never apply raw DB CSS.
4. For a topic, add its wording/context in `src/config/proposalPresentation.ts` (otherwise a neutral No / Don't know / Yes default is used).
5. Deploy; boot migration syncs the `proposals` table. No new proposal-specific API routes should normally be required.
6. Access policy comes from `admin_only` / `enabled` on the proposal row (seed sync re-applies known seed values on boot).
7. Confirm seed policy: only BIP110 unions static seed JSON; new galaxies start empty (no seeds).

Frontend navigation, adjacent wrapping, distant galaxies, header labels, URL parsing, and themes derive from `/api/proposals` (accessible catalog). Invalid URLs fall back to the landing galaxy (`hashstone-waystone`), else the first accessible proposal. Coin freeze stays at `/topic/quantum-freeze`.

## Homepage comparison (`hashstone-waystone`)

`hashstone-waystone` ("Hashstone or Waystone?", "Which Bitcoin signature upgrade do you prefer?") is the public homepage question: enabled, not admin-only, `ongoing`, `bipNumber: null`, theme `nebula-silver`, display order 0 (first in the menu and overview; the other questions follow in their previous order). It was published from the former private draft with the same id. The boot seed upsert promoted the existing row in place, keeping every recorded preference, history entry and explanation, without copying or deleting anything.

- **Everyone sees it on `/`.** That includes anonymous, ordinary and admin visitors, with no redirect. It is first in `FALLBACK_PROPOSALS`, so a slow or failed startup already shows this question (never a flash of Coin freeze or BIP110). Other questions keep their deep links. `DEFAULT_PROPOSAL_ID` (BIP110 API semantics) is unchanged.
- **Public surfaces.** Catalog, overview totals, roster, statistics, history and CSV exports are public, as for any ongoing question. Answer writes still need a signed-in account (anonymous writes get 401), and ordinary accounts can answer. Admin-only actions keep their existing gates.
- **Wording.** The published `presentation` lives in the server seed and is mirrored in the frontend (`HASHSTONE_WAYSTONE_PRESENTATION_DTO`, `src/config/proposalPresentation.ts`) so startup has the right labels. A unit test requires the two copies to be identical, and both pass `sanitizeServerPresentation`. The answers are Hashstone / No preference yet / Waystone, in the `preference` palette, with marks on the two drafts only. There is no banner over the centre cloud and no "Both" choice.
- **Sitemap.** It includes `/topic/hashstone-waystone`.

## Private admin-only drafts

No production seed is admin-only today. The mechanism stays for future drafts and is covered by a strict-test-mode fixture: `fixture-private-draft` (`PRIVATE_DRAFT_FIXTURE_ID`). That seed exists only when `NODE_ENV=test`, `CONSENSUSHEALTH_E2E` and `E2E_PRIVATE_DRAFT_FIXTURE` are all enabled, and production refuses to start with either switch set. Outside fixture mode, a reserved fixture row left in a database is never listed in the catalog, overview or `/api/me`. Other rows, including unrelated admin-only rows, are not deleted or disabled.

A draft is an enabled, `admin_only`, `draft` topic, open only to the privileged editor (`isPrivilegedManualEditorHandle`, server-authoritative).

- **Visibility.** `/api/proposals` lists it, with its server-held `presentation`, only for that session. Anonymous and ordinary sessions never receive its id, title, question or sources, and `/api/me` omits it from `proposal_stances` and `proposal_explanations`. Every proposal-scoped read and write (roster, CSV exports, stats, stance history, playback, new arrivals, stance and explanation writes) refuses other sessions through the strict access checks. Unauthorized requests get 403 and anonymous writes get 401.
- **Not in public totals.** `/api/consensus-overview` still aggregates public proposals only. For the editor, the frontend shows a separate "Private drafts" overview tile with no counts, plus a menu entry marked ADMIN PREVIEW.
- **Wording stays on the server.** A draft's question, labels, comparison text and source links are in its seed's `presentation` (`server/src/proposalCatalog.ts`), not in the frontend bundle or `FALLBACK_PROPOSALS`. `sanitizeServerPresentation` (`src/config/proposalPresentation.ts`) validates them:
  - text length limits;
  - HTTPS-only links;
  - palette and identity marks chosen only from fixed frontend sets.

  A malformed payload falls back to generic wording. The repository is public, so this keeps the text out of shipped assets, not out of source control.
- **Answers.** Internal values stay `against` / `neutral` / `approve`. A preference question shows them left to right with its own labels (for the published comparison: Hashstone / No preference yet / Waystone), always as preferences, never as approve or against.
  - "No preference yet" is an explicit recorded answer.
  - The `preference` palette uses equal-weight periwinkle / silver / teal-blue (no red or green).
  - Original marks (hash-marked stone, standing waymarker) go with the two drafts; there is no mark, banner or caption over the centre cloud.
  - A draft that is admin-only in the session's catalog accepts the editor's own answers (`acceptsOwnAnswers`).
- **Navigation.** A direct `/topic/<draft>` link resolves only from the server catalog. Other sessions see the landing galaxy and never request the draft; the early public roster never targets it. The catalog is fetched again whenever the signed-in identity changes. On logout, admin-only entries are dropped at once, and an open draft is replaced by the landing galaxy before any further request.
- **Verified owner gate.** `/api/proposals` reports `session_x_user_id`, the account its session belonged to. The frontend uses admin-only entries only while `/api/me` confirms that same authenticated account. A failed or unauthenticated `/api/me`, logout, deletion or an account change hides them in the same render and leaves an open draft.
  - The tab revalidates `/api/me` on focus, visibility and bfcache restore, which catches logout or an account switch in another tab.
  - While that check is pending, private content is hidden synchronously, before the next paint: menu, header and overview entries, canvas, avatar list, pointer input, selection, history, own-answer chip, picker, stats and admin editors. The route is kept, so a confirmed owner continues where they were.
  - Only the newest `/api/me` request may settle, and logout or deletion invalidates requests already in flight. An older owner reply can therefore never override a newer signed-out decision.
  - A roster or other reply that arrives late for a question that is no longer active is discarded, as before.
- **No browser persistence.** A private question never reads or writes:
  - the shared layout cache (`consensushealth:layout:v3`, participants' handles and positions);
  - new-arrivals last-seen markers or the playing session (no intro runs for it);
  - the popup-blocked login return snapshot (built from public routes only).
- **Publishing** is a seed change (`adminOnly: false`, `status: "ongoing"`): boot seed sync updates the existing row in place and keeps every answer, history entry and explanation. Server-held wording then reaches everyone, so the owner reviews that decision first.

## Staging and rollback

- Prefer a **copied database** on a temporary Render service before production.
- Safe code rollback: redeploy previous commit / check out `main`. Does not destroy recorded positions.
- Older code against a database that already has the topic row: boots normally (its sync upserts only its own four BIP seeds and leaves the topic untouched). It lists the topic in `/api/proposals` but cannot open it, and `/` shows the overview again. No data is lost. To hide the topic after such a rollback (owner-authorized, non-destructive): `UPDATE proposals SET enabled = FALSE WHERE id = 'quantum-freeze';` — recorded answers are kept, and redeploying newer code re-enables it.
- Rolling back to the private-draft release (49c08e1 and later, before publication): its seed sync turns `hashstone-waystone` back into an admin-only draft on boot. Answers are kept but hidden from everyone except the privileged editor, and `/` shows Coin freeze again. Redeploying the published code makes it public again.
- Code older than the private draft leaves the row untouched (public and ongoing), with generic topic wording (No / Don't know / Yes). To hide it (owner-authorized, non-destructive): `UPDATE proposals SET enabled = FALSE WHERE id = 'hashstone-waystone';` keeps all answers.
- **Never delete a `proposals` row**: `ON DELETE CASCADE` removes every recorded answer for it. Re-adding `NOT NULL` to `bip_number` is neither needed nor possible while a topic row exists.
- Destructive data rollback: dropping `user_proposal_*` tables **destroys** BIP54/BIP448 positions and canonical BIP110 history. Do **not** drop after collecting production positions.

## Local integration tests

```bash
TEST_DATABASE_URL=postgres://user:pass@localhost:5432/consensus_test npm run test:integration
```

Do not point `TEST_DATABASE_URL` at production or shared development data.
