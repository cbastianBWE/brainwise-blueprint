import { useEffect, useRef } from "react";
import { Navigate, NavLink, Outlet, useLocation, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { ManagedOrgProvider, useManagedOrganizations } from "@/contexts/ManagedOrgContext";
import { DASHBOARD_INSTRUMENT_UUIDS } from "@/hooks/useOrgInstrumentAccess";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export const managedOrgTabs = [
  { path: "users", label: "Users" },
  { path: "features", label: "Features" },
  { path: "nai-dashboard", label: "NAI Dashboard", instrument: DASHBOARD_INSTRUMENT_UUIDS.NAI },
  { path: "ptp-dashboard", label: "PTP Dashboard", instrument: DASHBOARD_INSTRUMENT_UUIDS.PTP },
  { path: "airsa-dashboard", label: "AIRSA Dashboard", instrument: DASHBOARD_INSTRUMENT_UUIDS.AIRSA },
  { path: "interventions", label: "Interventions", dashboard: true },
];

export function visibleManagedTabs(features: { dashboard_access_level: string; instruments_included: string[] } | null) {
  return managedOrgTabs.filter(tab => {
    if (!("instrument" in tab) && !("dashboard" in tab)) return true;
    if (!features || features.dashboard_access_level === "none") return false;
    return !("instrument" in tab) || features.instruments_included?.includes(tab.instrument);
  });
}

export function ManagedOrgSpinner() {
  return <div className="flex items-center justify-center py-12"><div role="status" aria-label="Loading organizations" className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" /></div>;
}

export default function ManagedOrgLayout() {
  const { orgId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const organizations = useManagedOrganizations();
  const org = organizations.data?.find(row => row.organization_id === orgId);
  const warned = useRef<string | null>(null);
  const features = useQuery({
    queryKey: ["managed-org-features", orgId],
    enabled: !!org,
    queryFn: async () => {
      const { data, error } = await (supabase.rpc as any)("org_features_get", { p_org: orgId });
      if (error) {
        if (error.code === "42501") {
          toast.error(error.message);
          void qc.invalidateQueries({ queryKey: ["my-managed-organizations"] });
        }
        throw error;
      }
      return data?.[0] ?? null;
    },
  });
  useEffect(() => {
    if (organizations.isSuccess && !org && warned.current !== orgId) {
      warned.current = orgId ?? "";
      toast.error("You no longer have access to manage that organization.");
    }
  }, [organizations.isSuccess, org, orgId]);

  if (organizations.isLoading) return <ManagedOrgSpinner />;
  if (organizations.isError) return <div className="p-6 space-y-3"><p>Could not load your managed organizations.</p><Button onClick={() => organizations.refetch()}>Retry</Button></div>;
  if (!org) return <Navigate to="/coach/manage" replace />;
  if (features.isLoading) return <ManagedOrgSpinner />;
  if (features.isError) return <div className="p-6 space-y-3"><p>Could not load this organization's features.</p><Button onClick={() => features.refetch()}>Retry</Button></div>;
  const tabs = visibleManagedTabs(features.data);
  const subpage = location.pathname.split("/").pop()!;
  if (!tabs.some(tab => tab.path === subpage)) return <Navigate to={`/coach/manage/${orgId}/users`} replace />;

  return <ManagedOrgProvider key={orgId} organizationId={org.organization_id} organizationName={org.organization_name}>
    <div className="p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Managing {org.organization_name}</h1>
        {organizations.data.length > 1 && <Select value={orgId} onValueChange={id => navigate(`/coach/manage/${id}/${subpage}`)}>
          <SelectTrigger className="w-[260px]" aria-label="Managed organization"><SelectValue /></SelectTrigger>
          <SelectContent>{organizations.data.map(row => <SelectItem key={row.organization_id} value={row.organization_id}>{row.organization_name}</SelectItem>)}</SelectContent>
        </Select>}
      </div>
      <nav aria-label="Organization management" className="flex flex-wrap gap-2">{tabs.map(tab => <NavLink key={tab.path} to={`/coach/manage/${orgId}/${tab.path}`} className={({ isActive }) => `rounded-md px-3 py-2 text-sm ${isActive ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>{tab.label}</NavLink>)}</nav>
    </div>
    <Outlet />
  </ManagedOrgProvider>;
}