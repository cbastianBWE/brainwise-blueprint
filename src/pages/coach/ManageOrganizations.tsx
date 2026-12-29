import { Link, Navigate } from "react-router-dom";
import { useManagedOrganizations } from "@/contexts/ManagedOrgContext";
import { ManagedOrgSpinner } from "@/components/coach/ManagedOrgLayout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function ManageOrganizations() {
  const organizations = useManagedOrganizations();
  if (organizations.isLoading) return <ManagedOrgSpinner />;
  if (organizations.isError) return <div className="p-6 space-y-3"><p>Could not load your managed organizations.</p><Button onClick={() => organizations.refetch()}>Retry</Button></div>;
  const rows = organizations.data ?? [];
  if (rows.length === 1) return <Navigate to={`/coach/manage/${rows[0].organization_id}/users`} replace />;
  return <div className="p-6 space-y-6">
    <h1 className="text-2xl font-semibold">Manage Organization</h1>
    {rows.length === 0 ? <p className="text-muted-foreground">You are not managing any organizations. BrainWise turns this on for each organization.</p> :
      <div className="grid gap-4 md:grid-cols-2">{rows.map(row => <Card key={row.organization_id}><CardHeader><CardTitle>{row.organization_name}</CardTitle></CardHeader><CardContent><Button asChild><Link to={`/coach/manage/${row.organization_id}/users`}>Manage organization</Link></Button></CardContent></Card>)}</div>}
  </div>;
}