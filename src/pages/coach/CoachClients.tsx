import { PAID_ORDERS_NOTE, goToCheckout, publicOrigin, purchasesEnabled } from "@/lib/platform";
import { useEffect, useState } from "react";
import { Switch } from "@/components/ui/switch";
import { useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription,
} from "@/components/ui/dialog";
import FormDialogShell from "@/components/coach/FormDialogShell";

import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger, TooltipProvider } from "@/components/ui/tooltip";
import {
  Users, ClipboardCheck, Clock, Plus, Send, Eye, Mail, ArrowLeft, ChevronDown, Loader2, AlertCircle, Copy,
} from "lucide-react";
import { format } from "date-fns";
import BulkInviteModal from "@/components/coach/BulkInviteModal";
import ShareableLinkModal from "@/components/coach/ShareableLinkModal";
import BulkSeatLinkModal from "@/components/coach/BulkSeatLinkModal";
import PendingInvitations from "@/components/coach/PendingInvitations";
import WalkthroughChoice from "@/components/coach/WalkthroughChoice";

import CouplesTab from "@/components/coach/relationship/CouplesTab";
import { INSTRUMENTS as CANONICAL_INSTRUMENTS } from "@/lib/instruments";
import { escHtml } from "@/lib/escHtml";

// Adapter: canonical instruments → CoachClients-internal shape used in 7+ callsites
// throughout this file (form rendering, getSelectedUuids, toggleInstrument, etc.).
// Filter out admin-assignment-only variants (EPN) — they're not offered via coach order flow.
const INSTRUMENTS = CANONICAL_INSTRUMENTS
  .filter((i) => !i.requires_assignment)
  .map((i) => ({
    id: i.short_name,
    uuid: i.uuid,
    name: i.name,
    desc: i.description,
  }));

// The PTP is the only instrument with professional/personal contexts.
// selectedInstruments holds short names, so resolve INST-001's short name once.
const PTP_META = CANONICAL_INSTRUMENTS.find((i) => i.instrument_id === "INST-001");
const PTP_SHORT_ID = PTP_META?.short_name ?? "PTP";
const PTP_UUID = PTP_META?.uuid ?? "";

const CERT_TYPE_TO_INSTRUMENTS: Record<string, string[]> = {
  ptp_coach: ["PTP"],
  ai_transformation_coach: ["NAI", "AIRSA", "HSS"],
  ai_transformation_ptp_coach: ["PTP", "NAI", "AIRSA", "HSS"],
  my_brainwise_coach: ["PTP", "NAI", "AIRSA", "HSS"],
};

interface ClientRow {
  id: string;
  client_email: string;
  client_user_id: string | null;
  client_name: string | null;
  invitation_status: string;
  assessment_id: string | null;
  assessment_status: string | null;
  completed_at: string | null;
  instrument_name: string | null;
  created_at: string;
  stripe_payment_intent_id: string | null;
  debrief_completed: boolean;
  results_released: boolean;
  revoked_at: string | null;
  expires_at: string | null;
  walkthrough_enabled: boolean | null;
  instrument_id: string | null;
  preferred_first_context: 'professional' | 'personal' | 'both' | null;
}

interface UniqueClient {
  client_email: string;
  client_user_id: string | null;
  client_name: string | null;
  assessment_count: number;
  completed_count: number;
  pending_count: number;
}

interface CoachCertificationActiveRow {
  certification_type: string;
  status: string;
}

interface OwnCertRow {
  id: string;
  certification_type: string;
  status: string;
  free_uses_expire_at: string | null;
}

interface SendCoachInvitationEmailResult {
  dispatched: boolean;
}

interface CreateActorDebriefOrderResult {
  actor_id: string;
  coach_client_id: string;
  instrument_id: string;
  actors_used: number;
  actor_cap: number;
  expires_at: string;
  email_dispatched: boolean;
}

export default function CoachClients() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [uniqueClients, setUniqueClients] = useState<UniqueClient[]>([]);
  const [selectedClientEmail, setSelectedClientEmail] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [clientsError, setClientsError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [orderTab, setOrderTab] = useState<"coach-pays" | "client-pays">(purchasesEnabled() ? "coach-pays" : "client-pays");


  // Form state
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [selectedInstruments, setSelectedInstruments] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [instrumentError, setInstrumentError] = useState(false);
  const [sendingReminderId, setSendingReminderId] = useState<string | null>(null);
  const [resultsReleased, setResultsReleased] = useState(false);
  const [preferredContext, setPreferredContext] = useState<'professional' | 'personal' | 'both' | null>(null);
  const [walkthroughChoice, setWalkthroughChoice] = useState<"default" | "on" | "off">("default");

  const [allowedInstrumentIds, setAllowedInstrumentIds] = useState<Set<string>>(new Set());
  const [certsLoaded, setCertsLoaded] = useState(false);
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [shareableModalOpen, setShareableModalOpen] = useState(false);
  const [seatLinkModalOpen, setSeatLinkModalOpen] = useState(false);
  const [seatLinks, setSeatLinks] = useState<Array<{ id: string; token: string; instrument_id: string; seats_total: number; seats_claimed: number; status: string; coach_note: string | null; created_at: string }>>([]);
  // Tab selection is URL-driven: /coach/clients?tab=couples deep-links the
  // Safety Inbox from a My Relationship alert.
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const [activeTab, setActiveTab] = useState<"clients" | "pending" | "couples">(
    tabParam === "pending" ? "pending" : "clients",
  );
  // `couples` is gated behind an async RPC, so it is held as an intent and only
  // applied once access resolves — never selected against a missing trigger.
  const [couplesIntent, setCouplesIntent] = useState(tabParam === "couples");
  // Single seam for My Relationship coach access. Today the function returns
  // true for every practitioner coach; a future purchase/entitlement rule
  // changes only that function, never this component.
  const [canAccessCouples, setCanAccessCouples] = useState(false);
  const [couplesAccessResolved, setCouplesAccessResolved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase.rpc("bw_coach_can_access_my_relationship");
      if (!cancelled) {
        setCanAccessCouples(data === true);
        setCouplesAccessResolved(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // React to the `tab` parameter changing (deep link, back/forward).
  useEffect(() => {
    if (tabParam === "pending" || tabParam === "clients") {
      setActiveTab(tabParam);
      setCouplesIntent(false);
    } else if (tabParam === "couples") {
      setCouplesIntent(true);
    } else {
      setCouplesIntent(false);
    }
  }, [tabParam]);

  // Apply (or discard) the couples intent once access is known.
  useEffect(() => {
    if (!couplesIntent || !couplesAccessResolved) return;
    if (canAccessCouples) {
      setActiveTab("couples");
    } else {
      setActiveTab("clients");
      setCouplesIntent(false);
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete("tab");
          return next;
        },
        { replace: true },
      );
    }
  }, [couplesIntent, couplesAccessResolved, canAccessCouples, setSearchParams]);

  const handleTabChange = (v: string) => {
    const value = v as "clients" | "pending" | "couples";
    setActiveTab(value);
    setCouplesIntent(value === "couples");
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("tab", value);
        return next;
      },
      { replace: true },
    );
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error } = await (supabase.rpc as any)("bw_get_my_coach_settings");
      if (cancelled || error) return;
      const row = Array.isArray(data) ? data[0] : data;
      setWalkthroughDefault(!!row?.walkthrough_default);
    })();
    return () => { cancelled = true; };
  }, []);
  const [perAssessmentPrice, setPerAssessmentPrice] = useState<number | null>(null);
  const [perAssessmentPriceId, setPerAssessmentPriceId] = useState<string | null>(null);
  const [actorCert, setActorCert] = useState<{ id: string; certification_type: string; status: string; free_uses_expire_at: string | null } | null>(null);
  const [actorsUsed, setActorsUsed] = useState<number>(0);
  const [isActorDebrief, setIsActorDebrief] = useState(false);
  const [freePool, setFreePool] = useState<Record<string, number>>({});
  const [walkthroughDefault, setWalkthroughDefault] = useState<boolean | null>(null);
  const [walkthroughBusy, setWalkthroughBusy] = useState(false);
  const [isFreeGrant, setIsFreeGrant] = useState(false);

  const hasAnyFreeBalance = Object.values(freePool).some((b) => b > 0);

  const canOfferActorDebrief =
    !!actorCert
    && actorCert.certification_type === 'ptp_coach'
    && (!actorCert.free_uses_expire_at || new Date(actorCert.free_uses_expire_at) > new Date())
    && actorsUsed < 4;

  const canOrderAssessment = allowedInstrumentIds.size > 0 || canOfferActorDebrief;
  const actorOnlyMode = certsLoaded && allowedInstrumentIds.size === 0 && canOfferActorDebrief;
  const ptpChoiceNeeded = (!isFreeGrant && (isActorDebrief || actorOnlyMode)) || selectedInstruments.includes(PTP_SHORT_ID);

  const fetchClients = async () => {
    if (!user) return;
    setLoading(true);
    setClientsError(null);

    try {
      const { data: ccRows, error: ccError } = await supabase
        .from("coach_clients")
        .select("id, client_email, client_user_id, invitation_status, assessment_id, instrument_id, coach_notes, created_at, stripe_payment_intent_id, debrief_completed, results_released, revoked_at, expires_at, walkthrough_enabled, preferred_first_context")
        .eq("coach_user_id", user.id)
        .order("created_at", { ascending: false });
      if (ccError) throw new Error(ccError.message);
      if (!ccRows) { setLoading(false); return; }

      const enriched: ClientRow[] = [];

      for (const cc of ccRows) {
        let clientName: string | null = null;
        let assessmentStatus: string | null = null;
        let completedAt: string | null = null;
        let instrumentName: string | null = null;

        if (cc.client_user_id) {
          const { data: u } = await supabase
            .from("users")
            .select("full_name")
            .eq("id", cc.client_user_id)
            .single();
          clientName = u?.full_name || null;
        }

        if (cc.assessment_id) {
          const { data: a } = await supabase
            .from("assessments")
            .select("status, completed_at, instrument_id")
            .eq("id", cc.assessment_id)
            .single();
          if (a) {
            assessmentStatus = a.status;
            completedAt = a.completed_at;
            const { data: inst } = await supabase
              .from("instruments")
              .select("instrument_name")
              .eq("instrument_id", a.instrument_id)
              .limit(1)
              .single();
            instrumentName = inst?.instrument_name || a.instrument_id;
          }
        } else if (cc.instrument_id) {
          // No assessment yet, but we have the instrument_id from coach_clients
          const instMatch = INSTRUMENTS.find(i => i.uuid === cc.instrument_id);
          instrumentName = instMatch?.name || null;
          if (!instrumentName) {
            // Try DB lookup by UUID id column
            const { data: inst } = await supabase
              .from("instruments")
              .select("instrument_name")
              .eq("id", cc.instrument_id)
              .limit(1)
              .single();
            instrumentName = inst?.instrument_name || null;
          }
        }

        enriched.push({
          id: cc.id,
          instrument_id: cc.instrument_id ?? null,
          preferred_first_context: ((cc as { preferred_first_context?: string | null }).preferred_first_context ?? null) as ClientRow['preferred_first_context'],
          client_email: cc.client_email,
          client_user_id: cc.client_user_id,
          client_name: clientName,
          invitation_status: cc.invitation_status,
          assessment_id: cc.assessment_id,
          assessment_status: assessmentStatus,
          completed_at: completedAt,
          instrument_name: instrumentName,
          created_at: cc.created_at,
          stripe_payment_intent_id: cc.stripe_payment_intent_id,
          debrief_completed: cc.debrief_completed,
          results_released: cc.results_released,
          revoked_at: cc.revoked_at,
          expires_at: cc.expires_at,
          walkthrough_enabled: (cc as { walkthrough_enabled?: boolean | null }).walkthrough_enabled ?? null,
        });
      }

      // Derive unique clients
      const clientMap: Record<string, UniqueClient> = {};
      for (const row of enriched) {
        if (row.revoked_at !== null) continue;
        const e = row.client_email;
        if (!clientMap[e]) {
          clientMap[e] = {
            client_email: e,
            client_user_id: row.client_user_id,
            client_name: row.client_name,
            assessment_count: 0,
            completed_count: 0,
            pending_count: 0,
          };
        }
        clientMap[e].assessment_count++;
        if (row.assessment_status === "completed") clientMap[e].completed_count++;
        if (row.invitation_status === "sent" || row.invitation_status === "opened" || row.invitation_status === "partially_completed") clientMap[e].pending_count++;
        if (!clientMap[e].client_name && row.client_name) clientMap[e].client_name = row.client_name;
        if (!clientMap[e].client_user_id && row.client_user_id) clientMap[e].client_user_id = row.client_user_id;
      }

      setClients(enriched);
      setUniqueClients(Object.values(clientMap));
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to load clients";
      setClientsError(msg);
      setClients([]);
      setUniqueClients([]);
    } finally {
      setLoading(false);
    }
  };

  const fetchSeatLinks = async () => {
    if (!user) return;
    const { data, error } = await supabase
      .from("coach_bulk_links" as any)
      .select("id, token, instrument_id, seats_total, seats_claimed, status, coach_note, created_at")
      .eq("coach_user_id", user.id)
      .in("status", ["active", "exhausted"])
      .order("created_at", { ascending: false });
    if (!error && data) setSeatLinks(data as any);
  };

  const seatLinkInstrumentName = (uuid: string) => {
    const map: Record<string, string> = {
      "02618e9a-d411-44cf-b316-fe368edeac03": "PTP",
      "77d1290f-1daf-44e0-931f-b9b8ad185520": "NAI",
      "abb62120-8cc8-435f-babc-dd6a27fbc235": "AIRSA",
      "90216d9d-153c-4b7b-abe0-1d7845c9e6e0": "HSS",
    };
    return map[uuid] ?? "Assessment";
  };

  useEffect(() => { fetchClients(); fetchSeatLinks(); }, [user]);

  useEffect(() => {
    if (!user) return;
    (async () => {
      const { data, error } = await supabase
        .from("coach_certifications")
        .select("certification_type, status")
        .eq("user_id", user.id)
        .eq("status", "certified");
      if (error) {
        console.error("coach_certifications fetch error:", error);
        setAllowedInstrumentIds(new Set());
        setCertsLoaded(true);
        return;
      }
      const allowed = new Set<string>();
      (data ?? []).forEach((row: CoachCertificationActiveRow) => {
        const ids = CERT_TYPE_TO_INSTRUMENTS[row.certification_type] ?? [];
        ids.forEach(id => allowed.add(id));
      });
      setAllowedInstrumentIds(allowed);
      setCertsLoaded(true);

      // Fetch trainee's own certification for actor-debrief eligibility
      const { data: ownCertData } = await supabase
        .from("coach_certifications")
        .select("id, certification_type, status, free_uses_expire_at")
        .eq("user_id", user.id)
        .eq("certification_type", "ptp_coach")
        .in("status", ["in_progress", "certified"])
        .order("created_at", { ascending: true })
        .limit(1);
      const ownCert = (ownCertData?.[0] as OwnCertRow | undefined) ?? null;
      setActorCert(ownCert);
      if (ownCert?.id) {
        const { count } = await supabase
          .from("coach_certification_actors")
          .select("*", { count: "exact", head: true })
          .eq("certification_id", ownCert.id)
          .in("status", ["invited", "started", "completed"]);
        setActorsUsed(count ?? 0);
      }

      // Load the coach's own free-client-assessment pool
      const { data: freePoolRows } = await supabase
        .from("coach_free_assessment_pool")
        .select("instrument_id, balance")
        .eq("coach_user_id", user.id);
      const poolMap: Record<string, number> = {};
      (freePoolRows ?? []).forEach((r: any) => {
        if (r?.instrument_id) poolMap[r.instrument_id] = Number(r.balance) || 0;
      });
      setFreePool(poolMap);
    })();
  }, [user]);

  useEffect(() => {
    (async () => {
      const { data, error } = await supabase
        .from("subscription_plans")
        .select("price_usd, stripe_price_id")
        .eq("plan_name", "Per Assessment")
        .eq("billing_period", "one_time")
        .eq("is_active", true)
        .single();
      if (error) {
        console.error("[CoachClients] Per Assessment price lookup failed:", error);
        setPerAssessmentPrice(null);
        setPerAssessmentPriceId(null);
        return;
      }
      setPerAssessmentPrice(Number(data.price_usd));
      setPerAssessmentPriceId(data.stripe_price_id ?? null);
    })();
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const bulkCheckout = params.get("bulk_checkout");
    if (bulkCheckout === "success") {
      toast.success("Bulk order completed", {
        description: "Your client invitations have been sent.",
      });
      fetchClients();
      params.delete("bulk_checkout");
      params.delete("session_id");
      const newUrl = window.location.pathname + (params.toString() ? `?${params.toString()}` : "");
      window.history.replaceState({}, "", newUrl);
    } else if (bulkCheckout === "cancelled") {
      toast.error("Checkout cancelled", {
        description: "Your batch was not sent.",
      });
      params.delete("bulk_checkout");
      const newUrl = window.location.pathname + (params.toString() ? `?${params.toString()}` : "");
      window.history.replaceState({}, "", newUrl);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("checkout") === "bulk_success") {
      toast.success("Seat link is live", {
        description: "Your prepaid link is ready to share below.",
      });
      fetchSeatLinks();
      params.delete("checkout");
      params.delete("session_id");
      const newUrl = window.location.pathname + (params.toString() ? `?${params.toString()}` : "");
      window.history.replaceState({}, "", newUrl);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refreshFreePool = async () => {
    if (!user) return;
    const { data } = await supabase
      .from("coach_free_assessment_pool")
      .select("instrument_id, balance")
      .eq("coach_user_id", user.id);
    const poolMap: Record<string, number> = {};
    (data ?? []).forEach((r: any) => {
      if (r?.instrument_id) poolMap[r.instrument_id] = Number(r.balance) || 0;
    });
    setFreePool(poolMap);
  };

  const resetForm = () => {
    setFirstName(""); setLastName(""); setEmail(""); setNote("");
    setSelectedInstruments([]); setInstrumentError(false);
    setResultsReleased(false);
    setPreferredContext(null);
    setWalkthroughChoice("default");
    setIsActorDebrief(false);
    setIsFreeGrant(false);
    setOrderTab(purchasesEnabled() ? "coach-pays" : "client-pays");

  };

  const walkthroughValue = (): boolean | null =>
    walkthroughChoice === "default" ? null : walkthroughChoice === "on";


  const toggleInstrument = (instrumentId: string) => {
    setInstrumentError(false);
    setSelectedInstruments(prev =>
      prev.includes(instrumentId)
        ? prev.filter(id => id !== instrumentId)
        : [...prev, instrumentId]
    );
  };

  const getSelectedUuids = (): string => {
    return selectedInstruments
      .map(id => INSTRUMENTS.find(i => i.id === id)?.uuid)
      .filter(Boolean)
      .join(",");
  };

  const handleOrderCoachPays = async () => {
    if (!purchasesEnabled()) {
      toast.info(PAID_ORDERS_NOTE);
      return;
    }
    if (ptpChoiceNeeded && !preferredContext) {
      toast.error("Choose a PTP variant before sending.");
      return;
    }
    if (!user || !email) {
      toast.error("Please fill in client email.");
      return;
    }
    if (selectedInstruments.length === 0) {
      setInstrumentError(true);
      toast.error("Please select at least one assessment instrument.");
      return;
    }
    if (!perAssessmentPriceId) {
      toast.error("Pricing is unavailable right now. Please refresh and try again.");
      return;
    }
    setSubmitting(true);
    try {
      const instrumentIds = getSelectedUuids();
      const payload = {
        price_id: perAssessmentPriceId,
        mode: "coach_order",
        instrument_ids: instrumentIds,
        quantity: selectedInstruments.length,
        client_email: email,
        client_first_name: firstName,
        client_last_name: lastName,
        coach_note: note,
        results_released: resultsReleased,
        preferred_first_context: preferredContext,
        walkthrough_enabled: walkthroughValue(),

      };
      console.log("[CoachClients] create-checkout payload:", JSON.stringify(payload, null, 2));

      const { data, error } = await supabase.functions.invoke("create-checkout", {
        body: payload,
      });
      console.log("[CoachClients] create-checkout response:", JSON.stringify({ data, error }));
      if (error) {
        let errorMsg = "Edge function error";
        try {
          if (error instanceof Error) errorMsg = error.message;
          if (typeof error === "object" && "context" in error) {
            const errWithContext = error as { context?: { json?: () => Promise<{ error?: string } | undefined> } };
            const body = await errWithContext.context?.json?.();
            if (body?.error) errorMsg = body.error;
          }
        } catch { /* ignore parse errors */ }
        throw new Error(errorMsg);
      }
      if (data?.url) {
        goToCheckout(data.url);
      } else {
        console.error("[CoachClients] No URL in response data:", data);
        throw new Error("No checkout URL returned. Response: " + JSON.stringify(data));
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Unknown error";
      toast.error("Failed to start checkout: " + msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleOrderClientPays = async () => {
    if (ptpChoiceNeeded && !preferredContext) {
      toast.error("Choose a PTP variant before sending.");
      return;
    }
    if (!user || !email) {
      toast.error("Please fill in client email.");
      return;
    }
    if (selectedInstruments.length === 0) {
      setInstrumentError(true);
      toast.error("Please select at least one assessment instrument.");
      return;
    }
    setSubmitting(true);

    // Create one coach_clients record per selected instrument
    const instrumentUuids = selectedInstruments
      .map(id => INSTRUMENTS.find(i => i.id === id)?.uuid)
      .filter(Boolean) as string[];

    let hasError = false;
    for (const uuid of instrumentUuids) {
      const { error } = await supabase.from("coach_clients").insert({
        coach_user_id: user.id,
        client_email: email,
        invitation_status: "sent",
        coach_notes: note || null,
        instrument_id: uuid,
        results_released: resultsReleased,
        preferred_first_context: uuid === PTP_UUID ? preferredContext : null,
        walkthrough_enabled: walkthroughValue(),

      });
      if (error) {
        toast.error("Failed to create client record: " + error.message);
        hasError = true;
        break;
      }
    }

    if (!hasError) {
      // Build and send invitation email
      const selectedNames = selectedInstruments
        .map(id => INSTRUMENTS.find(i => i.id === id)?.name)
        .filter(Boolean) as string[];

      const instrumentListHtml = selectedNames
        .map(n => `<li style="margin-bottom:6px;">${escHtml(n)}</li>`)
        .join("");

      const coachNoteHtml = note
        ? `<blockquote style="border-left:4px solid #F5741A;margin:20px 0;padding:12px 16px;background:#ffffff;border-radius:4px;font-style:italic;color:#4B4751;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">"${escHtml(note).replace(/\n/g, "<br/>")}"</blockquote>`
        : "";

      const signupUrl = `${publicOrigin()}/signup?email=${encodeURIComponent(email)}`;

      const html = `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#F9F7F1;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#F9F7F1;padding:40px 0;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:8px;overflow:hidden;">
        <tr><td style="background:#021F36;padding:24px 32px;">
          <h1 style="margin:0;color:#ffffff;font-size:22px;font-family:'Poppins','Helvetica Neue',Arial,sans-serif;font-weight:800;letter-spacing:-0.01em;">BrainWise Enterprises</h1>
        </td></tr>
        <tr><td style="padding:32px;">
          <h2 style="font-size:20px;color:#021F36;margin:0 0 16px;font-family:'Poppins','Helvetica Neue',Arial,sans-serif;font-weight:700;letter-spacing:-0.01em;">Hi ${escHtml(firstName) || "there"},</h2>
          <p style="font-size:15px;color:#4B4751;line-height:1.6;margin:0 0 16px;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;font-weight:400;">
            You've been invited to complete a BrainWise assessment${selectedNames.length > 1 ? "s" : ""}. When you register, you'll be able to choose your preferred payment method.
          </p>
          <ul style="font-size:15px;color:#4B4751;line-height:1.8;padding-left:20px;margin:0 0 16px;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">
            ${instrumentListHtml}
          </ul>
          ${coachNoteHtml}
          <p style="font-size:14px;color:#4B4751;margin:0 0 28px;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">
            Please complete your assessment${selectedNames.length > 1 ? "s" : ""} within <strong>14 days</strong> of receiving this invitation.
          </p>
          <table cellpadding="0" cellspacing="0" style="margin:0 0 28px;"><tr><td style="background:#F5741A;border-radius:999px;padding:14px 28px;">
            <a href="${signupUrl}" style="color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">Get Started</a>
          </td></tr></table>
          <p style="font-size:14px;color:#4B4751;margin:0;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">Best regards,<br/><strong>The BrainWise Team</strong></p>
        </td></tr>
        <tr><td style="padding:20px 32px;border-top:1px solid #EDEAE0;text-align:center;">
          <p style="font-size:12px;color:#6D6875;margin:0;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">© ${new Date().getFullYear()} BrainWise Enterprises. All rights reserved.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`.trim();

      const { data: emailData, error: emailError } = await supabase.rpc(
        "send_coach_invitation_email",
        {
          p_to: email,
          p_subject: "You've Been Invited to Complete a BrainWise Assessment",
          p_html: html,
          p_email_type: "coach_invitation_self_pay",
        },
      );
      const emailResult = emailData as unknown as SendCoachInvitationEmailResult | null;
      if (emailError || !emailResult?.dispatched) {
        console.error("[CoachClients] send_coach_invitation_email failed:", emailError);
        toast.warning("Client records created but invitation email failed to send.");
      } else {
        toast.success("Invitation sent!", {
          description: `${firstName} ${lastName} (${email}) has been invited for ${selectedNames.length} assessment${selectedNames.length > 1 ? "s" : ""}.`,
        });
      }

      resetForm();
      setModalOpen(false);
      fetchClients();
    }

    setSubmitting(false);
  };

  const handleOrderActorDebrief = async () => {
    if (ptpChoiceNeeded && !preferredContext) {
      toast.error("Choose a PTP variant before sending.");
      return;
    }
    if (!actorCert) return;
    if (!email) {
      toast.error("Please fill in client email.");
      return;
    }
    setSubmitting(true);

    // Build the invitation email HTML (same style as handleOrderClientPays)
    const ptpName = "Personal Threat Profile";
    const instrumentListHtml = `<li style="margin-bottom:6px;">${escHtml(ptpName)}</li>`;
    const coachNoteHtml = note
      ? `<blockquote style="border-left:4px solid #F5741A;margin:20px 0;padding:12px 16px;background:#ffffff;border-radius:4px;font-style:italic;color:#4B4751;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">"${escHtml(note).replace(/\n/g, "<br/>")}"</blockquote>`
      : "";
    const signupUrl = `${publicOrigin()}/signup?email=${encodeURIComponent(email)}`;
    const html = `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#F9F7F1;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#F9F7F1;padding:40px 0;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:8px;overflow:hidden;">
        <tr><td style="background:#021F36;padding:24px 32px;">
          <h1 style="margin:0;color:#ffffff;font-size:22px;font-family:'Poppins','Helvetica Neue',Arial,sans-serif;font-weight:800;letter-spacing:-0.01em;">BrainWise Enterprises</h1>
        </td></tr>
        <tr><td style="padding:32px;">
          <h2 style="font-size:20px;color:#021F36;margin:0 0 16px;font-family:'Poppins','Helvetica Neue',Arial,sans-serif;font-weight:700;letter-spacing:-0.01em;">Hi ${escHtml(firstName) || "there"},</h2>
          <p style="font-size:15px;color:#4B4751;line-height:1.6;margin:0 0 16px;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;font-weight:400;">
            You've been invited to complete a BrainWise assessment.
          </p>
          <ul style="font-size:15px;color:#4B4751;line-height:1.8;padding-left:20px;margin:0 0 16px;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">
            ${instrumentListHtml}
          </ul>
          ${coachNoteHtml}
          <p style="font-size:14px;color:#4B4751;margin:0 0 28px;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">
            Please complete your assessment within <strong>14 days</strong> of receiving this invitation.
          </p>
          <table cellpadding="0" cellspacing="0" style="margin:0 0 28px;"><tr><td style="background:#F5741A;border-radius:999px;padding:14px 28px;">
            <a href="${signupUrl}" style="color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">Get Started</a>
          </td></tr></table>
          <p style="font-size:14px;color:#4B4751;margin:0;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">Best regards,<br/><strong>The BrainWise Team</strong></p>
        </td></tr>
        <tr><td style="padding:20px 32px;border-top:1px solid #EDEAE0;text-align:center;">
          <p style="font-size:12px;color:#6D6875;margin:0;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">© ${new Date().getFullYear()} BrainWise Enterprises. All rights reserved.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`.trim();

    const { data, error } = await supabase.rpc("create_actor_debrief_order", {
      p_actor_email: email.trim().toLowerCase(),
      p_actor_first_name: firstName.trim() || null,
      p_certification_id: actorCert.id,
      p_coach_note: note.trim() || null,
      p_email_html: html,
      p_results_released: resultsReleased,
      p_preferred_first_context: preferredContext,
      p_walkthrough_enabled: walkthroughValue(),

    });
    const result = data as unknown as CreateActorDebriefOrderResult | null;
    if (error) {
      const map: Record<string, string> = {
        actor_debrief_cap_reached: "You have used all 4 actor debriefs for this certification.",
        free_use_window_expired: "Your free certification-practice window has expired.",
        actor_debrief_not_supported_for_cert_type: "Actor debriefs are not available for this certification type yet.",
        not_your_certification: "That certification does not belong to you.",
        certification_not_active: "Your certification is not active.",
        invalid_email_format: "Please enter a valid email address.",
        certification_not_found: "Certification not found.",
      };
      const key = (error.message || "").split(":")[0].trim();
      toast.error(map[key] ?? ("Could not create actor debrief: " + error.message));
      setSubmitting(false);
      return;
    }

    if (result?.email_dispatched) {
      toast.success("Actor debrief invitation sent.");
    } else {
      toast.warning("Actor debrief created — the invitation email may be delayed.");
    }

    setActorsUsed(n => n + 1);
    resetForm();
    setIsActorDebrief(false);
    setModalOpen(false);
    fetchClients();
    setSubmitting(false);
  };

  const handleOrderFreeGrant = async () => {
    if (ptpChoiceNeeded && !preferredContext) {
      toast.error("Choose a PTP variant before sending.");
      return;
    }
    if (!user || !email) {
      toast.error("Please fill in client email.");
      return;
    }
    if (selectedInstruments.length === 0) {
      setInstrumentError(true);
      toast.error("Please select at least one assessment instrument.");
      return;
    }
    setSubmitting(true);

    const instCodes = selectedInstruments
      .map((shortId) => CANONICAL_INSTRUMENTS.find((i) => i.short_name === shortId)?.instrument_id)
      .filter(Boolean) as string[];

    const { error } = await supabase.rpc("create_free_client_order" as any, {
      p_client_email: email,
      p_client_first_name: firstName || null,
      p_client_last_name: lastName || null,
      p_instrument_ids: instCodes,
      p_coach_note: note || null,
      p_results_released: resultsReleased,
      p_preferred_first_context: preferredContext,
      p_walkthrough_enabled: walkthroughValue(),

    } as any);

    if (error) {
      const map: Record<string, string> = {
        insufficient_free_balance: "You don't have enough free assessments left for one of the selected instruments.",
        no_instruments: "Please select at least one assessment instrument.",
        invalid_email_format: "Please enter a valid email address.",
      };
      const key = (error.message || "").split(":")[0].trim();
      toast.error(map[key] ?? ("Could not send free assessment: " + error.message));
      setSubmitting(false);
      return;
    }

    // Send invitation email (reuse the exact same flow as handleOrderClientPays)
    const selectedNames = selectedInstruments
      .map((id) => INSTRUMENTS.find((i) => i.id === id)?.name)
      .filter(Boolean) as string[];

    const instrumentListHtml = selectedNames
      .map((n) => `<li style="margin-bottom:6px;">${escHtml(n)}</li>`)
      .join("");

    const coachNoteHtml = note
      ? `<blockquote style="border-left:4px solid #F5741A;margin:20px 0;padding:12px 16px;background:#ffffff;border-radius:4px;font-style:italic;color:#4B4751;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">"${escHtml(note).replace(/\n/g, "<br/>")}"</blockquote>`
      : "";

    const signupUrl = `${publicOrigin()}/signup?email=${encodeURIComponent(email)}`;

    const html = `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#F9F7F1;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#F9F7F1;padding:40px 0;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:8px;overflow:hidden;">
        <tr><td style="background:#021F36;padding:24px 32px;">
          <h1 style="margin:0;color:#ffffff;font-size:22px;font-family:'Poppins','Helvetica Neue',Arial,sans-serif;font-weight:800;letter-spacing:-0.01em;">BrainWise Enterprises</h1>
        </td></tr>
        <tr><td style="padding:32px;">
          <h2 style="font-size:20px;color:#021F36;margin:0 0 16px;font-family:'Poppins','Helvetica Neue',Arial,sans-serif;font-weight:700;letter-spacing:-0.01em;">Hi ${escHtml(firstName) || "there"},</h2>
          <p style="font-size:15px;color:#4B4751;line-height:1.6;margin:0 0 16px;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;font-weight:400;">
            You've been invited to complete a BrainWise assessment${selectedNames.length > 1 ? "s" : ""}. When you register, you'll be able to choose your preferred payment method.
          </p>
          <ul style="font-size:15px;color:#4B4751;line-height:1.8;padding-left:20px;margin:0 0 16px;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">
            ${instrumentListHtml}
          </ul>
          ${coachNoteHtml}
          <p style="font-size:14px;color:#4B4751;margin:0 0 28px;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">
            Please complete your assessment${selectedNames.length > 1 ? "s" : ""} within <strong>14 days</strong> of receiving this invitation.
          </p>
          <table cellpadding="0" cellspacing="0" style="margin:0 0 28px;"><tr><td style="background:#F5741A;border-radius:999px;padding:14px 28px;">
            <a href="${signupUrl}" style="color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">Get Started</a>
          </td></tr></table>
          <p style="font-size:14px;color:#4B4751;margin:0;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">Best regards,<br/><strong>The BrainWise Team</strong></p>
        </td></tr>
        <tr><td style="padding:20px 32px;border-top:1px solid #EDEAE0;text-align:center;">
          <p style="font-size:12px;color:#6D6875;margin:0;font-family:'Montserrat','Helvetica Neue',Arial,sans-serif;">© ${new Date().getFullYear()} BrainWise Enterprises. All rights reserved.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`.trim();

    const { data: emailData, error: emailError } = await supabase.rpc(
      "send_coach_invitation_email",
      {
        p_to: email,
        p_subject: "You've Been Invited to Complete a BrainWise Assessment",
        p_html: html,
        p_email_type: "coach_invitation_self_pay",
      },
    );
    const emailResult = emailData as unknown as SendCoachInvitationEmailResult | null;
    if (emailError || !emailResult?.dispatched) {
      console.error("[CoachClients] send_coach_invitation_email failed:", emailError);
      toast.warning("Free assessment created but invitation email failed to send.");
    } else {
      toast.success("Free assessment invitation sent!", {
        description: `${firstName} ${lastName} (${email}) has been invited for ${selectedNames.length} assessment${selectedNames.length > 1 ? "s" : ""}.`,
      });
    }

    resetForm();
    await refreshFreePool();
    setModalOpen(false);
    fetchClients();
    setSubmitting(false);
  };

  // Stats
  // totalSignedUpClients: distinct emails where the client has a user account
  // (client_user_id IS NOT NULL means signup completed and trigger fired).
  const totalSignedUpClients = new Set(
    clients.filter(c => c.client_user_id !== null).map(c => c.client_email)
  ).size;

  // pendingInvitationsCount: distinct rows still awaiting redemption
  // (matches PendingInvitations card query).
  const pendingInvitationsCount = clients.filter(c => {
    if (c.invitation_status !== "sent" && c.invitation_status !== "opened" && c.invitation_status !== "partially_completed") return false;
    if (c.assessment_id !== null) return false;
    if (c.revoked_at !== null) return false;
    if (c.expires_at !== null && new Date(c.expires_at) <= new Date()) return false;
    return true;
  }).length;

  const completedThisMonth = clients.filter(c => {
    if (!c.completed_at) return false;
    const d = new Date(c.completed_at);
    const now = new Date();
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  }).length;

  // assessmentsPending: assessments started but not yet completed
  // (distinct from pending invitations: these have an assessment_id).
  const assessmentsPending = clients.filter(c =>
    c.assessment_id !== null && c.assessment_status !== "completed"
  ).length;

  const getStatusBadge = (status: string | null, invitationStatus: string) => {
    if (!status) {
      if (invitationStatus === "sent") return <Badge variant="secondary">Sent</Badge>;
      if (invitationStatus === "opened") return <Badge variant="secondary">Opened</Badge>;
      if (invitationStatus === "partially_completed") return <Badge variant="secondary">In Progress</Badge>;
      return <Badge variant="outline">Pending</Badge>;
    }
    switch (status) {
      case "completed": return <Badge className="bg-accent text-accent-foreground">Completed</Badge>;
      case "in_progress": return <Badge variant="secondary">In Progress</Badge>;
      default: return <Badge variant="outline">{status}</Badge>;
    }
  };

  const handleRemind = async (client: ClientRow) => {
    setSendingReminderId(client.id);
    try {
      const { data, error } = await supabase.functions.invoke(
        "coach_invitation_resend",
        { body: { coach_client_id: client.id } }
      );
      if (error) {
        console.error("[CoachClients] coach_invitation_resend error:", error);
        const errorCode = (data as { error_code?: string } | null)?.error_code;
        const errorMessage = (data as { error_message?: string } | null)?.error_message;
        if (errorCode === "rate_limited") {
          toast.warning(errorMessage || "A reminder was already sent in the last 24 hours.");
        } else if (errorCode === "nothing_to_remind") {
          toast.info(errorMessage || "No pending assessments to remind about.");
        } else {
          toast.warning(errorMessage || "Failed to send reminder email.");
        }
      } else {
        const instrumentCount = (data as { instruments_count?: number } | null)?.instruments_count ?? 1;
        toast.success(
          `Reminder sent to ${client.client_email} for ${instrumentCount} assessment${instrumentCount !== 1 ? "s" : ""}.`
        );
      }
    } catch (err) {
      console.error("[CoachClients] remind exception:", err);
      toast.warning("Failed to send reminder email.");
    } finally {
      setSendingReminderId(null);
    }
  };

  const sharedFormFields = (
    <div className="space-y-3 mt-4">
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label className="text-sm">First Name</Label>
          <Input value={firstName} onChange={e => setFirstName(e.target.value)} placeholder="Jane" />
        </div>
        <div className="space-y-1">
          <Label className="text-sm">Last Name</Label>
          <Input value={lastName} onChange={e => setLastName(e.target.value)} placeholder="Doe" />
        </div>
      </div>
      <div className="space-y-1">
        <Label className="text-sm">Client Email</Label>
        <Input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="jane@company.com" />
      </div>
      <div className="space-y-1">
        <Label className="text-sm">Personal Note <span className="text-muted-foreground">(optional)</span></Label>
        <Textarea value={note} onChange={e => setNote(e.target.value)} placeholder="A brief message to your client..." rows={2} />
      </div>
      {(!isFreeGrant && (isActorDebrief || actorOnlyMode)) ? (
        <div className="space-y-2">
          <Label className="text-sm">Assessment Instrument</Label>
          <div className="rounded-md border border-border p-3 text-sm">
            <span className="font-medium">Instrument:</span> PTP (Personal Threat Profile){actorOnlyMode ? " — covered by your in-progress certification." : ""}
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <Label className="text-sm">Assessment Instruments <span className="text-muted-foreground">(select at least one)</span></Label>
          <div className={`space-y-2 rounded-md border p-3 ${instrumentError ? "border-destructive" : "border-border"}`}>
            {INSTRUMENTS
              .filter(inst => {
                if (isFreeGrant) {
                  const code = CANONICAL_INSTRUMENTS.find(i => i.short_name === inst.id)?.instrument_id;
                  return !!code && (freePool[code] ?? 0) > 0;
                }
                return allowedInstrumentIds.has(inst.id);
              })
              .map(inst => {
                const code = CANONICAL_INSTRUMENTS.find(i => i.short_name === inst.id)?.instrument_id;
                const remaining = code ? (freePool[code] ?? 0) : 0;
                return (
                  <label key={inst.id} className="flex items-start gap-3 cursor-pointer">
                    <Checkbox
                      checked={selectedInstruments.includes(inst.id)}
                      onCheckedChange={() => toggleInstrument(inst.id)}
                      className="mt-0.5"
                    />
                    <div className="flex-1">
                      <span className="font-medium text-sm">{inst.id}</span>
                      <span className="text-muted-foreground text-xs ml-2">— {inst.name}</span>
                      {isFreeGrant && (
                        <span className="text-xs text-muted-foreground ml-2">({remaining} free remaining)</span>
                      )}
                      <p className="text-xs text-muted-foreground mt-0.5">{inst.desc}</p>
                    </div>
                  </label>
                );
              })}
            {!isFreeGrant && certsLoaded && allowedInstrumentIds.size === 0 && (
              <div className="rounded-md border border-dashed border-muted-foreground/30 p-4 text-sm text-muted-foreground">
                You don't have any active certifications. Complete a certification path to start ordering assessments for clients.{" "}
                <a href="/certifications" className="text-primary underline underline-offset-2">View certifications</a>
              </div>
            )}
          </div>
          {instrumentError && (
            <p className="text-xs text-destructive">Please select at least one instrument.</p>
          )}
          {purchasesEnabled() && !isFreeGrant && selectedInstruments.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {selectedInstruments.length} instrument{selectedInstruments.length !== 1 ? "s" : ""} selected
              {" "}— {perAssessmentPrice !== null
                ? `$${(selectedInstruments.length * perAssessmentPrice).toFixed(2)} total`
                : "loading price…"}
            </p>
          )}
        </div>
      )}
      <div className="flex items-center justify-between rounded-md border p-3">
        <div className="space-y-0.5">
          <Label className="text-sm">Allow client to see results immediately</Label>
          <p className="text-xs text-muted-foreground">If off, client must wait for practitioner debrief before viewing results</p>
        </div>
        <Switch checked={resultsReleased} onCheckedChange={setResultsReleased} />
      </div>
      {/* PTP is the only instrument with contexts. In the actor-debrief branch the
          instrument is always the PTP and isn't chosen via selectedInstruments. */}
      {((!isFreeGrant && (isActorDebrief || actorOnlyMode)) || selectedInstruments.includes(PTP_SHORT_ID)) && (
        <div className="space-y-2 pt-2">
          <Label className="text-sm">PTP variant your client will take (required)</Label>
          <p className="text-xs text-muted-foreground">
The PTP has a work half and a personal half. Your client takes the variant you choose. If you assign one half, they can take the other half after finishing it.
</p>
          <div className="flex flex-wrap gap-2">
            {([
              { v: 'professional', label: "Corporate / Professional" },
              { v: 'personal', label: "Personal / Social" },
              { v: 'both', label: "Combined (both halves)" },
            ] as const).map((opt) => (
              <Button
                key={opt.label}
                type="button"
                size="sm"
                variant={preferredContext === opt.v ? "default" : "outline"}
                onClick={() => setPreferredContext(opt.v)}
              >
                {opt.label}
              </Button>
            ))}
          </div>
          {!preferredContext && <p className="text-xs text-muted-foreground">Choose a variant to continue.</p>}
        </div>
      )}
      <WalkthroughChoice
        value={walkthroughChoice}
        onChange={setWalkthroughChoice}
        coachDefault={walkthroughDefault}
      />

      {canOfferActorDebrief && (
        <div className="flex items-center justify-between rounded-md border p-3">
          <div className="space-y-0.5 pr-3">
            <Label className="text-sm">This is an actor debrief (certification practice)</Label>
            <p className="text-xs text-muted-foreground">
              {actorOnlyMode
                ? `You're in your certification practice phase — only actor debriefs are available until you're fully certified. ${4 - actorsUsed} of 4 remaining.`
                : `Covered by your certification — no payment required. ${4 - actorsUsed} of 4 remaining.`}
            </p>
          </div>
          <Switch
            checked={isActorDebrief}
            onCheckedChange={(v) => {
              setIsActorDebrief(v);
              if (v) setIsFreeGrant(false);
            }}
            disabled={actorOnlyMode}
          />
        </div>
      )}
      {hasAnyFreeBalance && (
        <div className="flex items-center justify-between rounded-md border p-3">
          <div className="space-y-0.5 pr-3">
            <Label className="text-sm">Send as a free assessment (from your granted pool)</Label>
            <p className="text-xs text-muted-foreground">
              Uses one of your admin-granted free client assessments — no payment required.
            </p>
          </div>
          <Switch
            checked={isFreeGrant}
            onCheckedChange={(v) => {
              setIsFreeGrant(v);
              if (v) setIsActorDebrief(false);
              setSelectedInstruments([]);
              setInstrumentError(false);
            }}
          />
        </div>
      )}
    </div>
  );



  return (
    <div className="py-8 px-4 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">My Clients</h1>
          <p className="text-sm text-muted-foreground mt-1">Manage your coaching clients and assessments</p>
        </div>
        {!canOrderAssessment ? (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0}>
                  <Button className="gap-2" disabled>
                    <Plus className="h-4 w-4" aria-hidden="true" /> Order Assessment <ChevronDown className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>
                You need an active certification to order assessments
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button className="gap-2">
                <Plus className="h-4 w-4" aria-hidden="true" /> Order Assessment <ChevronDown className="h-4 w-4" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => { resetForm(); if (actorOnlyMode) setIsActorDebrief(true); setModalOpen(true); }}>
                Single client
              </DropdownMenuItem>
              {actorOnlyMode ? (
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <div>
                        <DropdownMenuItem disabled onSelect={(e) => e.preventDefault()}>
                          Bulk invite
                        </DropdownMenuItem>
                      </div>
                    </TooltipTrigger>
                    <TooltipContent side="left">Available after certification</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              ) : (
                <DropdownMenuItem onClick={() => setBulkModalOpen(true)}>
                  Bulk invite
                </DropdownMenuItem>
              )}
              {actorOnlyMode ? (
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <div>
                        <DropdownMenuItem disabled onSelect={(e) => e.preventDefault()}>
                          Generate shareable link
                        </DropdownMenuItem>
                      </div>
                    </TooltipTrigger>
                    <TooltipContent side="left">Available after certification</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              ) : (
                <DropdownMenuItem onClick={() => setShareableModalOpen(true)}>
                  Generate shareable link
                </DropdownMenuItem>
              )}
              {purchasesEnabled() && (
                <DropdownMenuItem
                  onClick={() => setSeatLinkModalOpen(true)}
                  disabled={certsLoaded && allowedInstrumentIds.size === 0}
                >
                  Generate prepaid seat link
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        <Dialog open={modalOpen} onOpenChange={setModalOpen}>
          <FormDialogShell
            className="max-w-lg"
            title="Order Assessment"
            description="Set up an assessment for a new or existing client"
            footer={
              isFreeGrant ? (
                <Button className="w-full gap-2" onClick={handleOrderFreeGrant} disabled={submitting || !email || (ptpChoiceNeeded && !preferredContext)}>
                  <Send className="h-4 w-4" aria-hidden="true" /> {submitting ? "Sending..." : "Send Free Assessment"}
                </Button>
              ) : isActorDebrief ? (
                <Button className="w-full gap-2" onClick={handleOrderActorDebrief} disabled={submitting || !email || (ptpChoiceNeeded && !preferredContext)}>
                  <Send className="h-4 w-4" aria-hidden="true" /> {submitting ? "Sending..." : "Send Actor Debrief Invitation"}
                </Button>
              ) : orderTab === "coach-pays" ? (
                <Button className="w-full gap-2" onClick={handleOrderCoachPays}
                        disabled={submitting || !email || !perAssessmentPriceId || (ptpChoiceNeeded && !preferredContext)}>
                  <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                  {submitting ? "Processing..." : "Proceed to Payment"}
                </Button>
              ) : (
                <Button className="w-full gap-2" onClick={handleOrderClientPays}
                        disabled={submitting || !email || (ptpChoiceNeeded && !preferredContext)}>
                  <Send className="h-4 w-4" aria-hidden="true" />
                  {submitting ? "Sending..." : "Send Invitation"}
                </Button>
              )
            }
          >
            {isFreeGrant ? (
              <div className="mt-2">
                {sharedFormFields}
              </div>
            ) : isActorDebrief ? (
              <div className="mt-2">
                {sharedFormFields}
              </div>
            ) : (
              <Tabs value={orderTab} onValueChange={(v) => setOrderTab(v as "coach-pays" | "client-pays")} className="mt-2">
                {purchasesEnabled() ? (
                  <TabsList className="grid w-full grid-cols-2">
                    <TabsTrigger value="coach-pays">I'll Pay for My Client</TabsTrigger>
                    <TabsTrigger value="client-pays">Client Pays Themselves</TabsTrigger>
                  </TabsList>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Your client chooses how to pay when they register. {PAID_ORDERS_NOTE}
                  </p>
                )}

                {sharedFormFields}
              </Tabs>
            )}
          </FormDialogShell>

        </Dialog>


        <BulkInviteModal
          open={bulkModalOpen}
          onOpenChange={setBulkModalOpen}
          allowedInstrumentIds={allowedInstrumentIds}
          perAssessmentPrice={perAssessmentPrice}
          coachWalkthroughDefault={walkthroughDefault}
          onComplete={() => { setBulkModalOpen(false); fetchClients(); }}
        />

        <ShareableLinkModal
          open={shareableModalOpen}
          onOpenChange={setShareableModalOpen}
          allowedInstrumentIds={allowedInstrumentIds}
          perAssessmentPrice={perAssessmentPrice}
          coachWalkthroughDefault={walkthroughDefault}
          onComplete={() => { setShareableModalOpen(false); fetchClients(); }}
        />

        <BulkSeatLinkModal
          open={seatLinkModalOpen}
          onOpenChange={setSeatLinkModalOpen}
          allowedInstrumentIds={allowedInstrumentIds}
          perAssessmentPrice={perAssessmentPrice}
          coachWalkthroughDefault={walkthroughDefault}
          onComplete={() => { setSeatLinkModalOpen(false); fetchSeatLinks(); }}

        />
      </div>

      {/* Stat cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="flex items-center gap-3 py-4">
            <div className="rounded-lg bg-primary/10 p-2"><Users className="h-5 w-5 text-primary" aria-hidden="true" /></div>
            <div>
              <p className="text-2xl font-bold text-foreground">{totalSignedUpClients}</p>
              <p className="text-xs text-muted-foreground">Total Clients</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-3 py-4">
            <div className="rounded-lg bg-primary/10 p-2"><Mail className="h-5 w-5 text-primary" aria-hidden="true" /></div>
            <div>
              <p className="text-2xl font-bold text-foreground">{pendingInvitationsCount}</p>
              <p className="text-xs text-muted-foreground">Pending Invitations</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-3 py-4">
            <div className="rounded-lg bg-accent/10 p-2"><ClipboardCheck className="h-5 w-5 text-accent" aria-hidden="true" /></div>
            <div>
              <p className="text-2xl font-bold text-foreground">{completedThisMonth}</p>
              <p className="text-xs text-muted-foreground">Completed This Month</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-3 py-4">
            <div className="rounded-lg bg-destructive/10 p-2"><Clock className="h-5 w-5 text-destructive" aria-hidden="true" /></div>
            <div>
              <p className="text-2xl font-bold text-foreground">{assessmentsPending}</p>
              <p className="text-xs text-muted-foreground">Assessments Pending</p>
            </div>
          </CardContent>
        </Card>
      </div>

      {seatLinks.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Prepaid Seat Links</CardTitle>
            <CardDescription>
              Share these links. Each signup uses one prepaid seat.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {seatLinks.map(link => {
              const url = `${publicOrigin()}/signup?bulk=${link.token}`;
              const remaining = Math.max(link.seats_total - link.seats_claimed, 0);
              const exhausted = link.status === "exhausted" || remaining === 0;
              return (
                <div key={link.id} className="flex items-start justify-between gap-4 rounded-md border p-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{seatLinkInstrumentName(link.instrument_id)}</span>
                      <Badge variant={exhausted ? "secondary" : "default"}>
                        {exhausted ? "Full" : "Active"}
                      </Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {link.seats_claimed} of {link.seats_total} seats used · {remaining} remaining
                    </p>
                    {link.coach_note && (
                      <p className="text-xs text-muted-foreground italic">"{link.coach_note}"</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Input readOnly value={url} className="w-64 text-xs" onFocus={(e) => e.currentTarget.select()} />
                    <Button
                      size="icon"
                      variant="outline"
                      onClick={() => { navigator.clipboard.writeText(url); toast.success("Link copied"); }}
                      aria-label="Copy link"
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}



      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <TabsList className={`grid w-full max-w-2xl ${canAccessCouples ? "grid-cols-3" : "grid-cols-2"}`}>
          <TabsTrigger value="clients">Clients</TabsTrigger>
          <TabsTrigger value="pending">Pending Invitations</TabsTrigger>
          {canAccessCouples && <TabsTrigger value="couples">Couples</TabsTrigger>}
        </TabsList>

        <TabsContent value="clients" className="mt-4">
          {loading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2
            className="h-8 w-8 animate-spin text-muted-foreground"
            role="status"
            aria-label="Loading clients"
          />
        </div>
      ) : clientsError ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16 space-y-3">
            <AlertCircle className="h-8 w-8 text-destructive" aria-hidden="true" />
            <p className="text-sm text-muted-foreground text-center">
              Couldn't load clients: {clientsError}
            </p>
            <Button variant="outline" size="sm" onClick={fetchClients}>
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : clients.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16 space-y-4">
            <Users className="h-12 w-12 text-muted-foreground/40" aria-hidden="true" />
            <div className="text-center">
              <h3 className="text-lg font-medium text-foreground">No clients yet</h3>
              <p className="text-sm text-muted-foreground mt-1">
                Get started by ordering an assessment for your first client.
              </p>
            </div>
            {!canOrderAssessment ? (
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span tabIndex={0}>
                      <Button className="gap-2" disabled>
                        <Plus className="h-4 w-4" aria-hidden="true" /> Order Your First Assessment
                      </Button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    You need an active certification to order assessments
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            ) : (
              <Button className="gap-2" onClick={() => { resetForm(); if (actorOnlyMode) setIsActorDebrief(true); setModalOpen(true); }}>
                <Plus className="h-4 w-4" aria-hidden="true" /> Order Your First Assessment
              </Button>
            )}
          </CardContent>
        </Card>
      ) : selectedClientEmail === null ? (
        /* Level 1 — Client List */
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Client Roster</CardTitle>
            <CardDescription>
              {uniqueClients.length} client{uniqueClients.length !== 1 ? "s" : ""}
            </CardDescription>
            <div className="pt-2">
              <Input
                placeholder="Search by name or email..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="max-w-sm"
              />
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Client</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Assessments</TableHead>
                    <TableHead>Completed</TableHead>
                    <TableHead>Pending</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(() => {
                    const filteredUniqueClients = uniqueClients.filter(uc => {
                      if (!searchQuery.trim()) return true;
                      const q = searchQuery.toLowerCase();
                      return (uc.client_name?.toLowerCase().includes(q) || uc.client_email.toLowerCase().includes(q));
                    });
                    if (filteredUniqueClients.length === 0) {
                      return (
                        <TableRow>
                          <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                            {searchQuery.trim()
                              ? "No clients match your search."
                              : "No clients to display."}
                          </TableCell>
                        </TableRow>
                      );
                    }
                    return filteredUniqueClients.map(uc => (
                    <TableRow key={uc.client_email}>
                      <TableCell className="font-medium">
                        {uc.client_name || uc.client_email}
                      </TableCell>
                      <TableCell className="text-sm">{uc.client_email}</TableCell>
                      <TableCell className="text-sm">{uc.assessment_count}</TableCell>
                      <TableCell className="text-sm">{uc.completed_count}</TableCell>
                      <TableCell className="text-sm">{uc.pending_count}</TableCell>
                      <TableCell className="text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1"
                          onClick={() => { setSelectedClientEmail(uc.client_email); setSearchQuery(""); }}
                        >
                          <Eye className="h-3 w-3" aria-hidden="true" /> View Assessments
                        </Button>
                      </TableCell>
                    </TableRow>
                  ));
                  })()}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      ) : (
        /* Level 2 — Assessment Detail for selected client */
        <Card>
          <CardHeader>
            <div className="flex items-center gap-3 mb-2">
              <Button variant="ghost" size="sm" className="gap-1" onClick={() => setSelectedClientEmail(null)}>
                <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to Clients
              </Button>
            </div>
            <CardTitle className="text-lg">
              {clients.find(c => c.client_email === selectedClientEmail)?.client_name || selectedClientEmail}
            </CardTitle>
            <CardDescription>{selectedClientEmail}</CardDescription>
            <div className="pt-2">
              <Button
                size="sm"
                className="gap-1"
                disabled={certsLoaded && allowedInstrumentIds.size === 0}
                onClick={() => {
                  resetForm();
                  if (actorOnlyMode) setIsActorDebrief(true);
                  setEmail(selectedClientEmail);
                  setModalOpen(true);
                }}
                title={certsLoaded && allowedInstrumentIds.size === 0
                  ? (actorOnlyMode ? "Available after certification" : "You need an active certification to order assessments")
                  : undefined}
              >
                <Plus className="h-3 w-3" aria-hidden="true" /> Order Assessment for This Client
              </Button>
            </div>
            {(() => {
              const rows = clients.filter(c => c.client_email === selectedClientEmail && c.revoked_at === null);
              const current = rows.length ? rows[0].walkthrough_enabled : null;
              const value = current === null ? "default" : current ? "on" : "off";
              const onChange = async (v: string) => {
                if (!selectedClientEmail) return;
                setWalkthroughBusy(true);
                const { error } = await (supabase.rpc as any)("bw_set_client_walkthrough", {
                  p_client_email: selectedClientEmail,
                  p_enabled: v === "default" ? null : v === "on",
                });
                setWalkthroughBusy(false);
                if (error) {
                  toast.error(error.message || "Could not save your choice");
                  return;
                }
                await fetchClients();
                toast.success(
                  v === "default"
                    ? "This client now follows your practice default"
                    : v === "on"
                      ? "This client will be offered the guided walkthrough"
                      : "You'll walk this client through their report yourself",
                );
              };
              return (
                <div className="pt-4 space-y-1.5 max-w-md">
                  <Label className="text-sm">Guided walkthrough</Label>
                  <p className="text-xs text-muted-foreground">
                    An optional AI walkthrough that reads this client through their own report
                    before you meet. Choose whichever fits how you want to run the debrief.
                  </p>
                  <Select value={value} onValueChange={onChange} disabled={walkthroughBusy}>
                    <SelectTrigger className="h-9">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="default">
                        Use my default{walkthroughDefault === null ? "" : walkthroughDefault ? " (currently on)" : " (currently off)"}
                      </SelectItem>
                      <SelectItem value="on">On for this client</SelectItem>
                      <SelectItem value="off">Off for this client</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              );
            })()}
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Instrument</TableHead>
                    <TableHead>PTP variant</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Date Sent</TableHead>
                    <TableHead>Completed</TableHead>
                    <TableHead>Payment</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {clients
                    .filter(c => c.client_email === selectedClientEmail && c.revoked_at === null)
                    .map(c => (
                    <TableRow key={c.id}>
                      <TableCell className="text-sm">{c.instrument_name || "—"}</TableCell>
                      <TableCell className="text-sm">
                        {c.instrument_id === PTP_UUID ? (
                          <Select
                            value={c.preferred_first_context ?? undefined}
                            disabled={c.assessment_status === "completed" || !!c.revoked_at}
                            onValueChange={async (value) => {
                              const { error } = await supabase.rpc(
                                "coach_set_client_ptp_context" as never,
                                { p_coach_client_id: c.id, p_context: value } as never,
                              );
                              if (error) {
                                toast.error(error.message);
                                return;
                              }
                              toast.success("Variant updated. If your client has already started, they finish the variant they started.");
                              fetchClients();
                            }}
                          >
                            <SelectTrigger className="h-8 w-[200px]" aria-label="PTP variant">
                              <SelectValue placeholder="Not assigned" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="professional">Corporate / Professional</SelectItem>
                              <SelectItem value="personal">Personal / Social</SelectItem>
                              <SelectItem value="both">Combined (both halves)</SelectItem>
                            </SelectContent>
                          </Select>
                        ) : "—"}
                      </TableCell>
                      <TableCell>{getStatusBadge(c.assessment_status, c.invitation_status)}</TableCell>
                      <TableCell className="text-sm">
                        {c.created_at ? format(new Date(c.created_at), "MMM d, yyyy") : "—"}
                      </TableCell>
                      <TableCell className="text-sm">
                        {c.completed_at ? format(new Date(c.completed_at), "MMM d, yyyy") : "—"}
                      </TableCell>
                      <TableCell>
                        {c.stripe_payment_intent_id ? (
                          <Badge variant="default" className="text-xs">Practitioner Paid</Badge>
                        ) : (
                          <Badge variant="outline" className="text-xs">Self Pay</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right space-x-2">
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1"
                          disabled={c.assessment_status !== "completed"}
                          onClick={() => navigate(`/coach/client-results?user_id=${c.client_user_id}&assessment_id=${c.assessment_id}`)}
                        >
                          <Eye className="h-3 w-3" aria-hidden="true" /> Results
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="gap-1"
                          disabled={(c.invitation_status !== "sent" && c.invitation_status !== "opened" && c.invitation_status !== "partially_completed") || sendingReminderId === c.id}
                          onClick={() => handleRemind(c)}
                        >
                          <Mail className="h-3 w-3" aria-hidden="true" /> {sendingReminderId === c.id ? "Sending..." : "Remind"}
                        </Button>
                        {c.assessment_status === "completed" && (
                          <Button
                            size="sm"
                            variant={c.debrief_completed ? "secondary" : "default"}
                            className="gap-1"
                            disabled={c.debrief_completed}
                            onClick={async () => {
                              const { error } = await supabase
                                .from("coach_clients")
                                .update({ debrief_completed: true })
                                .eq("id", c.id);
                              if (!error) fetchClients();
                            }}
                          >
                            {c.debrief_completed ? "Debrief Done" : "Mark Debrief Complete"}
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}
        </TabsContent>

        <TabsContent value="pending" className="mt-4">
          <PendingInvitations
            coachUserId={user?.id ?? null}
            onChanged={fetchClients}
          />
        </TabsContent>

        {canAccessCouples && (
          <TabsContent value="couples" className="mt-4">
            <CouplesTab />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
