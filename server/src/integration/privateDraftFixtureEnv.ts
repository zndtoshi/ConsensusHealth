/**
 * Side-effect module: import FIRST in an integration file that needs the
 * strict-test-mode private-draft fixture seed (server/src/proposalCatalog.ts).
 * Each integration file runs in its own process (node --test), so this never
 * affects other files. Never imported by production code.
 */
process.env.NODE_ENV = "test";
process.env.CONSENSUSHEALTH_E2E = "1";
process.env.E2E_PRIVATE_DRAFT_FIXTURE = "1";
