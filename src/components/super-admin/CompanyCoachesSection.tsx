import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Loader2, Search, UserPlus, Trash2 } from "lucide-react";
import { format } from "date-fns";
import { Switch } from "@/components/ui/switch";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

interface OrgCoach {
  coach_user_id: string;
  full_name: string | null;
  email: string;
  assigned_at: string;
  note: string | null;
  can_manage: boolean;
  can_manage_set_at: string | null;
  is_super_admin: boolean;
}
interface CoachHit { user_id: string; full_name: string | null; email: string; }

// NOTE: (supabase.rpc as any) casts are intentional — generated types are stale this session.
export default function CompanyCoachesSection({ orgId }: { orgId: string }) {
  const { toast } = useToast();
  const [coaches, setCoaches] = useState<OrgCoach[]>([]);
  const [loading, setLoading] = useState(true);

  const [addOpen, setAddOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<CoachHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [assigningId, setAssigningId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [managementChange, setManagementChange] = useState<{ coach: OrgCoach; enabled: boolean } | null>(null);
  const [managementBusy, setManagementBusy] = useState<string | null>(null);
  const searchSeq = useRef(0);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await (supabase.rpc as any)("org_list_coaches", { p_org: orgId });
    if (!error) setCoaches((data as OrgCoach[]) ?? []);
    setLoading(false);
  }, [orgId]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!addOpen) return;
    const q = query.trim();
    if (q.length < 2) { setHits([]); return; }
    const seq = ++searchSeq.current;
    setSearching(true);
    const t = setTimeout(async () => {
      const { data } = await (supabase.rpc as any)("admin_search_coaches", { p_query: q });
      if (seq === searchSeq.current) {
        setHits((data as CoachHit[]) ?? []);
        setSearching(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [query, addOpen]);

  const assignedIds = new Set(coaches.map(c => c.coach_user_id));

  const confirmManagement = async () => {
    if (!managementChange || managementBusy) return;
    const { coach, enabled } = managementChange;
    setManagementBusy(coach.coach_user_id);
    try {
      const { error } = await (supabase.rpc as any)("org_set_coach_can_manage", {
        p_organization_id: orgId, p_coach_user_id: coach.coach_user_id, p_enabled: enabled,
      });
      if (error) throw error;
      toast({ title: enabled ? "Organization management turned on" : "Organization management turned off" });
      setManagementChange(null);
      await load();
    } catch (error: any) {
      toast({ title: "Couldn't change organization management", description: error.message, variant: "destructive" });
    } finally {
      setManagementBusy(null);
    }
  };

  const assign = async (coachUserId: string) => {
    setAssigningId(coachUserId);
    const { error } = await (supabase.rpc as any)("org_assign_coach", {
      p_organization_id: orgId, p_coach_user_id: coachUserId, p_note: null,
    });
    setAssigningId(null);
    if (error) { toast({ title: "Couldn't assign practitioner", description: error.message, variant: "destructive" }); return; }
    toast({ title: "Practitioner assigned" });
    setAddOpen(false); setQuery(""); setHits([]);
    load();
  };

  const unassign = async (coachUserId: string) => {
    setRemoving(coachUserId);
    const { error } = await (supabase.rpc as any)("org_unassign_coach", {
      p_organization_id: orgId, p_coach_user_id: coachUserId,
    });
    setRemoving(null);
    if (error) { toast({ title: "Couldn't remove practitioner", description: error.message, variant: "destructive" }); return; }
    toast({ title: "Practitioner removed" });
    load();
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle>Organization Practitioners</CardTitle>
          <CardDescription>
            An assigned practitioner can view and coach every member of this organization
            (results, development plans, coaching, and team/paired reports).
            {" "}Turn on Can manage organization to also let them run the organization's admin tools.
          </CardDescription>
        </div>
        <Button onClick={() => setAddOpen(true)} className="gap-2 shrink-0">
          <UserPlus className="h-4 w-4" /> Assign practitioner
        </Button>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : coaches.length === 0 ? (
          <p className="text-sm text-muted-foreground py-6 text-center">
            No practitioners assigned to this organization yet.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Practitioner</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Assigned</TableHead>
                <TableHead>Can manage organization</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {coaches.map(c => (
                <TableRow key={c.coach_user_id}>
                  <TableCell>{c.full_name || "—"}</TableCell>
                  <TableCell>{c.email}</TableCell>
                  <TableCell>{c.assigned_at ? format(new Date(c.assigned_at), "MMM d, yyyy") : ""}</TableCell>
                  <TableCell>
                    {c.is_super_admin ? <span className="text-sm text-muted-foreground">Full access already</span> : <div className="space-y-1">
                      <Switch aria-label={`Can manage organization for ${c.full_name || c.email}`} checked={c.can_manage} disabled={managementBusy === c.coach_user_id} onCheckedChange={enabled => setManagementChange({ coach: c, enabled })} />
                      {c.can_manage && c.can_manage_set_at && <p className="text-xs text-muted-foreground">Since {format(new Date(c.can_manage_set_at), "MMM d, yyyy")}</p>}
                    </div>}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="gap-1 text-destructive hover:text-destructive"
                      onClick={() => unassign(c.coach_user_id)}
                      disabled={removing === c.coach_user_id}
                    >
                      {removing === c.coach_user_id
                        ? <Loader2 className="h-4 w-4 animate-spin" />
                        : <Trash2 className="h-4 w-4" />}
                      Remove
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>

      <AlertDialog open={!!managementChange} onOpenChange={open => { if (!open && !managementBusy) setManagementChange(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{managementChange?.enabled ? `Let ${managementChange.coach.full_name || managementChange.coach.email} manage this organization?` : `Stop ${managementChange?.coach.full_name || managementChange?.coach.email} managing this organization?`}</AlertDialogTitle>
            <AlertDialogDescription>{managementChange?.enabled
              ? "They will be able to invite and deactivate employees, reset employee passwords, change organization features, and use the dashboards and interventions. They cannot invite admins, change admin accounts, or change the contract. Everything they do is logged. Members should be told before you turn this on."
              : "They lose these tools right away. They stay assigned as a practitioner and keep seeing results."}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={!!managementBusy}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={!!managementBusy} onClick={event => { event.preventDefault(); void confirmManagement(); }}>{managementChange?.enabled ? "Turn on" : "Turn off"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={addOpen} onOpenChange={(o) => { setAddOpen(o); if (!o) { setQuery(""); setHits([]); } }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Assign a practitioner</DialogTitle>
            <DialogDescription>Search certified practitioners by name or email.</DialogDescription>
          </DialogHeader>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search practitioners…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-9"
              autoFocus
            />
          </div>
          <div className="max-h-72 overflow-y-auto space-y-1">
            {searching && (
              <div className="flex justify-center py-4">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            )}
            {!searching && query.trim().length >= 2 && hits.length === 0 && (
              <p className="text-sm text-muted-foreground text-center py-4">No practitioners found.</p>
            )}
            {hits.map(h => {
              const already = assignedIds.has(h.user_id);
              return (
                <div key={h.user_id} className="flex items-center justify-between gap-3 rounded-md border p-2.5">
                  <div className="min-w-0">
                    <p className="font-medium truncate">{h.full_name || h.email}</p>
                    <p className="text-xs text-muted-foreground truncate">{h.email}</p>
                  </div>
                  <Button
                    size="sm"
                    variant={already ? "secondary" : "default"}
                    disabled={already || assigningId === h.user_id}
                    onClick={() => assign(h.user_id)}
                  >
                    {assigningId === h.user_id
                      ? <Loader2 className="h-4 w-4 animate-spin" />
                      : already ? "Assigned" : "Assign"}
                  </Button>
                </div>
              );
            })}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
