import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ManagedOrgProvider, useManagedOrg, useManagedOrgRpc } from "@/contexts/ManagedOrgContext";
import ManagedOrgLayout, { visibleManagedTabs } from "@/components/coach/ManagedOrgLayout";
import ManageOrganizations from "@/pages/coach/ManageOrganizations";
import Features from "@/pages/company/Features";
import { useOrgInstrumentAccess, DASHBOARD_INSTRUMENT_UUIDS } from "@/hooks/useOrgInstrumentAccess";

const mocks = vi.hoisted(() => ({ queries: [] as any[], rpc: vi.fn(), from: vi.fn(), toast: vi.fn(), user: { id: "practitioner" } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock("@/lib/accountRoles", () => ({ useAccountRole: () => ({ isOrgAdmin: false, isSuperAdmin: true, loading: false }) }));
vi.mock("sonner", () => ({ toast: { error: mocks.toast, success: vi.fn() } }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc, from: mocks.from } }));

function client() { return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }); }
function wrapper(qc = client(), org?: string) {
  return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}>{org ? <ManagedOrgProvider organizationId={org} organizationName={org}>{children}</ManagedOrgProvider> : children}</QueryClientProvider>;
}
function tableResult(data: any) {
  const q: any = { then: (resolve: any) => Promise.resolve({ data, error: null }).then(resolve) };
  for (const key of ["select", "eq", "order", "limit", "maybeSingle", "single", "in", "not", "is", "gt"]) q[key] = vi.fn(() => q);
  return q;
}
beforeEach(() => { vi.clearAllMocks(); mocks.queries.length = 0; });
afterEach(cleanup);

it("null context retains the existing RPC argument list and result", async () => {
  const response = { data: [{ ok: true }], error: null };
  mocks.rpc.mockResolvedValue(response);
  const { result } = renderHook(() => ({ managed: useManagedOrg(), rpc: useManagedOrgRpc() }), { wrapper: wrapper() });
  expect(result.current.managed).toBeNull();
  expect(await result.current.rpc("get_org_usage_summary", { p_instrument: "INST-002" })).toBe(response);
  expect(mocks.rpc).toHaveBeenCalledWith("get_org_usage_summary", { p_instrument: "INST-002" });
});

it("permission removal invalidates managed organizations while preserving the returned error", async () => {
  const qc = client(); const invalidate = vi.spyOn(qc, "invalidateQueries");
  const response = { data: null, error: { code: "42501", message: "Permission removed" } };
  mocks.rpc.mockResolvedValue(response);
  const { result } = renderHook(useManagedOrgRpc, { wrapper: wrapper(qc, "org-a") });
  expect(await result.current("org_admin_members_list", { p_org: "org-a" })).toBe(response);
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["my-managed-organizations"] });
  expect(mocks.toast).toHaveBeenCalledWith("Permission removed");
});

it("managed instrument access skips the super admin shortcut and direct contract view", async () => {
  mocks.rpc.mockResolvedValue({ data: [{ instruments_included: [DASHBOARD_INSTRUMENT_UUIDS.PTP] }], error: null });
  const { result } = renderHook(useOrgInstrumentAccess, { wrapper: wrapper(client(), "org-a") });
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.orgInstrumentIncluded(DASHBOARD_INSTRUMENT_UUIDS.PTP)).toBe(true);
  expect(result.current.orgInstrumentIncluded(DASHBOARD_INSTRUMENT_UUIDS.NAI)).toBe(false);
  expect(mocks.rpc).toHaveBeenCalledWith("org_features_get", { p_org: "org-a" });
  expect(mocks.from).not.toHaveBeenCalled();
});

it("no contract or no dashboard access hides dashboards and interventions", () => {
  expect(visibleManagedTabs(null).map(t => t.path)).toEqual(["users", "features"]);
  expect(visibleManagedTabs({ dashboard_access_level: "none", instruments_included: Object.values(DASHBOARD_INSTRUMENT_UUIDS) }).map(t => t.path)).toEqual(["users", "features"]);
});
it("only included dashboard instruments are shown", () => {
  expect(visibleManagedTabs({ dashboard_access_level: "full", instruments_included: [DASHBOARD_INSTRUMENT_UUIDS.PTP] }).map(t => t.path)).toEqual(["users", "features", "ptp-dashboard", "interventions"]);
});

function layoutRender(entry: string, child: React.ReactNode = <p>Users loaded</p>) {
  return render(<QueryClientProvider client={client()}><MemoryRouter initialEntries={[entry]}><Routes>
    <Route path="/coach/manage" element={<ManageOrganizations />} />
    <Route path="/coach/manage/:orgId" element={<ManagedOrgLayout />}>
      <Route path="users" element={child} /><Route path="ptp-dashboard" element={<p>PTP loaded</p>} />
    </Route>
  </Routes></MemoryRouter></QueryClientProvider>);
}
it("organization lookup errors offer Retry instead of redirecting", async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: { message: "Offline" } });
  layoutRender("/coach/manage/org-a/users");
  expect(await screen.findByText("Could not load your managed organizations.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(2));
  expect(screen.queryByText("You are not managing any organizations. BrainWise turns this on for each organization.")).not.toBeInTheDocument();
});
it("removed organization access returns to the picker", async () => {
  mocks.rpc.mockResolvedValue({ data: [], error: null });
  layoutRender("/coach/manage/org-a/users");
  expect(await screen.findByText("You are not managing any organizations. BrainWise turns this on for each organization.")).toBeVisible();
  expect(mocks.toast).toHaveBeenCalledWith("You no longer have access to manage that organization.");
});
it("hidden dashboard URLs redirect to Users", async () => {
  mocks.rpc.mockImplementation(async (name: string) => ({ data: name === "my_managed_organizations" ? [{ organization_id: "org-a", organization_name: "Alpha" }] : [], error: null }));
  layoutRender("/coach/manage/org-a/ptp-dashboard");
  expect(await screen.findByText("Users loaded")).toBeVisible();
  expect(screen.queryByText("PTP loaded")).not.toBeInTheDocument();
});
it("switching organizations remounts the page instead of displaying earlier state", async () => {
  mocks.rpc.mockImplementation(async (name: string) => ({ data: name === "my_managed_organizations" ? [{ organization_id: "org-a", organization_name: "Alpha" }, { organization_id: "org-b", organization_name: "Beta" }] : [], error: null }));
  function MemberPage() {
    const managed = useManagedOrg()!; const navigate = useNavigate();
    const [members] = __useState(managed.organizationName);
    return <><p>Members for {members}</p><button onClick={() => navigate("/coach/manage/org-b/users")}>Switch to Beta</button></>;
  }
  layoutRender("/coach/manage/org-a/users", <MemberPage />);
  expect(await screen.findByText("Members for Alpha")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Switch to Beta" }));
  expect(await screen.findByText("Members for Beta")).toBeVisible();
  expect(screen.queryByText("Members for Alpha")).not.toBeInTheDocument();
});
import { useState as __useState } from "react";

it("managed feature reads use RPCs and exclude other organizations' overrides", async () => {
  mocks.rpc.mockImplementation(async (name: string) => ({ error: null, data: name === "org_features_get" ? [{ organization_id: "org-a", instruments_included: [], dashboard_access_level: "full", ai_chat_enabled: true }] : [{ id: "a", full_name: "Alpha member", email: "a@example.test", account_type: "corporate_employee", deactivated_at: null }] }));
  mocks.from.mockImplementation((table: string) => tableResult(table === "organizations" ? { mfa_required: false } : table === "member_feature_overrides" ? [{ user_id: "other", feature: "ai_chat", enabled: false }, { user_id: "a", feature: "ai_chat", enabled: true }] : []));
  render(<Features />, { wrapper: wrapper(client(), "org-a") });
  expect(await screen.findByText("Alpha member")).toBeVisible();
  expect(mocks.from.mock.calls.map(call => call[0])).not.toContain("admin_org_users_view");
  expect(mocks.from.mock.calls.map(call => call[0])).not.toContain("organization_features_view");
  expect(mocks.rpc).toHaveBeenCalledWith("org_admin_members_list", { p_org: "org-a" });
  expect(screen.getByText("Supervisor Dashboard Access")).toBeVisible();
  expect(screen.queryByText("other")).not.toBeInTheDocument();
});

import CompanyDashboard from "@/pages/company/CompanyDashboard";
import PTPDashboard from "@/pages/company/PTPDashboard";
import AirsaDashboard from "@/pages/company/AirsaDashboard";

it.each([
  ["NAI", CompanyDashboard, "get_instrument_aggregate"],
  ["PTP", PTPDashboard, "get_instrument_aggregate"],
  ["AIRSA", AirsaDashboard, "get_airsa_aggregate"],
] as const)("%s scopes aggregates, departments, and narrative history to the managed organization", async (_, Page, aggregateRpc) => {
  mocks.rpc.mockImplementation(async (name: string) => ({ error: null, data: name === "org_features_get" ? [{ instruments_included: Object.values(DASHBOARD_INSTRUMENT_UUIDS) }] : name === "org_admin_members_list" ? [] : null }));
  mocks.from.mockImplementation((table: string) => {
    const q = tableResult([]); mocks.queries.push({ table, q }); return q;
  });
  render(<MemoryRouter><Page /></MemoryRouter>, { wrapper: wrapper(client(), "org-a") });
  await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith(aggregateRpc, expect.objectContaining({ p_organization_id: "org-a" })));
  expect(mocks.from.mock.calls.map(call => call[0])).not.toContain("users");
  const scoped = mocks.queries.filter(({ table }) => table === "departments" || table === "org_dashboard_narratives");
  expect(scoped.length).toBeGreaterThanOrEqual(3);
  for (const { q } of scoped) expect(q.eq).toHaveBeenCalledWith("organization_id", "org-a");
});

it.each([
  ["NAI", CompanyDashboard, "INST-002"],
  ["PTP", PTPDashboard, "INST-001"],
] as const)("%s keeps admin usage arguments and unscoped organization reads unchanged", async (_, Page, instrument) => {
  mocks.rpc.mockResolvedValue({ data: null, error: null });
  mocks.from.mockImplementation((table: string) => { const q = tableResult([]); mocks.queries.push({ table, q }); return q; });
  render(<MemoryRouter><Page /></MemoryRouter>, { wrapper: wrapper() });
  await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("get_org_usage_summary", { p_instrument: instrument }));
  for (const { table, q } of mocks.queries) if (table === "departments" || table === "org_dashboard_narratives") expect(q.eq).not.toHaveBeenCalledWith("organization_id", expect.anything());
});

import CompanyCoachesSection from "@/components/super-admin/CompanyCoachesSection";
import AdminUsers from "@/pages/admin/AdminUsers";
import { within } from "@testing-library/react";
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));

it("super administrators must confirm before granting management", async () => {
  mocks.rpc.mockImplementation(async (name: string) => ({ error: null, data: name === "org_list_coaches" ? [{ coach_user_id: "coach-a", full_name: "Alex", email: "alex@example.test", can_manage: false, is_super_admin: false }] : null }));
  render(<CompanyCoachesSection orgId="org-a" />);
  const toggle = await screen.findByRole("switch", { name: "Can manage organization for Alex" });
  fireEvent.click(toggle);
  expect(screen.getByRole("alertdialog")).toHaveTextContent("Let Alex manage this organization?");
  expect(mocks.rpc).not.toHaveBeenCalledWith("org_set_coach_can_manage", expect.anything());
  fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("org_set_coach_can_manage", { p_organization_id: "org-a", p_coach_user_id: "coach-a", p_enabled: true }));
});
it("failed management permission changes leave the switch unchanged", async () => {
  mocks.rpc.mockImplementation(async (name: string) => name === "org_list_coaches" ? { error: null, data: [{ coach_user_id: "coach-a", full_name: "Alex", email: "alex@example.test", can_manage: true, can_manage_set_at: "2026-12-01", is_super_admin: false }] } : { error: { message: "Permission denied" }, data: null });
  render(<CompanyCoachesSection orgId="org-a" />);
  const toggle = await screen.findByRole("switch", { name: "Can manage organization for Alex" });
  fireEvent.click(toggle); fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
  await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ description: "Permission denied", variant: "destructive" })));
  expect(toggle).toBeChecked();
  expect(screen.getByText("Since Dec 1, 2026")).toBeVisible();
});
it("super admin practitioners have no management switch", async () => {
  mocks.rpc.mockResolvedValue({ data: [{ coach_user_id: "super", full_name: "Super", email: "super@example.test", is_super_admin: true }], error: null });
  render(<CompanyCoachesSection orgId="org-a" />);
  expect(await screen.findByText("Full access already")).toBeVisible();
  expect(screen.queryByRole("switch")).not.toBeInTheDocument();
});
it("managed users use the member RPC and do not expose CRM or admin account actions", async () => {
  mocks.rpc.mockImplementation(async (name: string) => ({ error: null, data: name === "org_features_get" ? [{ instruments_included: [] }] : name === "org_admin_members_list" ? [{ id: "admin-a", full_name: "Organization Admin", email: "admin@example.test", account_type: "org_admin", deactivated_at: null }] : [] }));
  mocks.from.mockImplementation(() => tableResult([]));
  render(<MemoryRouter><AdminUsers /></MemoryRouter>, { wrapper: wrapper(client(), "org-a") });
  const tab = screen.getByRole("tab", { name: "Users" });
  fireEvent.mouseDown(tab, { button: 0 });
  expect(await screen.findByText("admin@example.test")).toBeVisible();
  const row = screen.getByRole("row", { name: /admin@example.test/ });
  const button = within(row).getByRole("button");
  fireEvent.keyDown(button, { key: "ArrowDown" });
  expect(await screen.findByRole("menuitem", { name: "Change supervisor" })).toBeVisible();
  expect(screen.queryByRole("menuitem", { name: "Reset password" })).not.toBeInTheDocument();
  expect(screen.queryByRole("menuitem", { name: "Deactivate" })).not.toBeInTheDocument();
  expect(screen.queryByRole("menuitem", { name: "CRM & Operations access" })).not.toBeInTheDocument();
  expect(mocks.from.mock.calls.map(call => call[0])).not.toContain("users");
  expect(mocks.from.mock.calls.map(call => call[0])).not.toContain("admin_org_users_view");
  expect(mocks.rpc).not.toHaveBeenCalledWith("ops_org_user_list");
});
