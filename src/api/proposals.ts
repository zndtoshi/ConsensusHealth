import { mapApiProposal, type ProposalApiItem, type ProposalConfig } from "../config/proposals";

export type ProposalsResponse = {
  generated_at?: string;
  admin_galaxies?: boolean;
  session_x_user_id?: string | null;
  items: ProposalApiItem[];
};

export async function fetchAccessibleProposals(opts?: {
  apiBase?: string;
  signal?: AbortSignal;
}): Promise<{ adminGalaxies: boolean; sessionXUserId: string | null; items: ProposalConfig[] }> {
  const base = (opts?.apiBase || "").replace(/\/$/, "");
  const res = await fetch(`${base}/api/proposals`, {
    credentials: "include",
    // Session-dependent (admin-only entries): never reuse a cached answer.
    cache: "no-store",
    signal: opts?.signal,
  });
  if (!res.ok) throw new Error(`Failed to load proposals (${res.status})`);
  const data = (await res.json()) as ProposalsResponse;
  const items = Array.isArray(data.items) ? data.items.map(mapApiProposal) : [];
  return {
    adminGalaxies: Boolean(data.admin_galaxies),
    sessionXUserId:
      typeof data.session_x_user_id === "string" && data.session_x_user_id.trim() ? data.session_x_user_id.trim() : null,
    items,
  };
}
