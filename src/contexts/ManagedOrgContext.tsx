import { createContext, useCallback, useContext } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

export interface ManagedOrganization { organization_id: string; organization_name: string; }
interface ManagedOrg { organizationId: string; organizationName: string; }
const ManagedOrgContext = createContext<ManagedOrg | null>(null);

export function useManagedOrganizations() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["my-managed-organizations", user?.id],
    enabled: !!user,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const { data, error } = await (supabase.rpc as any)("my_managed_organizations");
      if (error) throw error;
      return (data ?? []) as ManagedOrganization[];
    },
  });
}

export function ManagedOrgProvider({ children, ...value }: ManagedOrg & { children: React.ReactNode }) {
  return <ManagedOrgContext.Provider value={value}>{children}</ManagedOrgContext.Provider>;
}

export function useManagedOrg() { return useContext(ManagedOrgContext); }

// Preserve RPC arguments and results, but refresh access when permission is revoked.
export function useManagedOrgRpc() {
  const managed = useManagedOrg();
  const qc = useQueryClient();
  return useCallback(async (...args: any[]) => {
    const result = await (supabase.rpc as any)(...args);
    if (managed && result.error?.code === "42501") {
      toast.error(result.error.message);
      void qc.invalidateQueries({ queryKey: ["my-managed-organizations"] });
    }
    return result;
  }, [managed?.organizationId, qc]);
}