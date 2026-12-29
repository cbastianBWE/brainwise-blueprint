import { purchasesEnabled } from "@/lib/platform";
import { useEffect, useState, useMemo, useCallback, useRef } from "react";

import { useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useUserProfile } from "@/hooks/useUserProfile";
import { useAccountRole } from "@/lib/accountRoles";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useAiUsage } from "@/hooks/useAiUsage";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
  LabelList,
} from "recharts";
import { FileText, MessageSquare, RefreshCw, ArrowRight, AlertTriangle, X, Highlighter } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { format } from "date-fns";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import DrivingFacetScores from "@/components/results/DrivingFacetScores";
import PtpIntroGate from "@/components/results/PtpIntroGate";
import PtpWalkthroughEntry from "@/components/results/PtpWalkthroughEntry";
import {
  PTPProfileOverviewSection,
  PTPDimensionHighlightsSection,
  PTPFacetInsightsElevatedSection,
  PTPFacetInsightsSuppressedSection,
  PTPCrossAssessmentSection,
  PTPAssessmentResponsesSection,
  PTPNarrativeProvider,
  PTPReportProgressOverlay,
} from "@/components/results/PTPNarrativeSections";
import { ReportHighlightProvider } from "@/components/results/ReportHighlight";
import PTPBrainOverview from "@/components/results/PTPBrainOverview";
import PtpOnePagers from "@/components/results/PtpOnePagers";
import PTPFullFacetCharts from "@/components/results/PTPFullFacetCharts";
import NAINarrativeSections from "@/components/results/NAINarrativeSections";
import ExportPdfModal, { type PdfSections } from "@/components/results/ExportPdfModal";
import { generateResultsPdf, type PdfData } from "@/lib/generateResultsPdf";
import { generateNaiPdf, type NaiPdfData } from "@/lib/generateNaiPdf";
import { generateAirsaPdf, type AirsaPdfData } from "@/lib/generateAirsaPdf";
import { assemblePtpPdfData, assembleNaiPdfData, assembleAirsaPdfData } from "@/lib/assemblePdfDataForUser";
import { type AirsaPdfSectionsUi } from "@/components/results/ExportPdfModal";
import AirsaCombinedReport from "@/components/results/AirsaCombinedReport";
import { Loader2 } from "lucide-react";

// Hook: poll narrative_status for a PTP assessment_results row.
// Treats NULL (legacy rows) as 'ready' so older reports render normally.
type PtpNarrativeStatus = "pending" | "generating" | "ready" | "failed";
function usePtpNarrativeStatus(assessmentResultId: string | undefined): {
  status: PtpNarrativeStatus;
  refetch: () => void;
} {
  const [status, setStatus] = useState<PtpNarrativeStatus>("ready");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!assessmentResultId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const poll = async () => {
      const { data } = await supabase
        .from("assessment_results")
        .select("narrative_status, ai_narrative, facet_insights_all_total")
        .eq("id", assessmentResultId)
        .maybeSingle();
      if (cancelled) return;
      const row = data as {
        narrative_status?: string | null;
        ai_narrative?: string | null;
        facet_insights_all_total?: number | null;
      } | null;
      const raw = row?.narrative_status ?? null;
      const rawStatus: PtpNarrativeStatus =
        raw === "generating" || raw === "pending" || raw === "failed" ? raw : "ready";

      // Read-time reconciliation: a row whose rendered content is actually
      // present should display as ready, even if the server flag is 'failed'
      // due to an unrelated background fan-out rejection.
      const { data: facetRow } = await supabase
        .from("facet_interpretations")
        .select("facet_data")
        .eq("assessment_result_id", assessmentResultId)
        .eq("section_type", "facet_insights_all")
        .maybeSingle();
      if (cancelled) return;
      const facetArrayLen = Array.isArray(facetRow?.facet_data)
        ? (facetRow!.facet_data as unknown[]).length
        : 0;

      const aiNarrative = row?.ai_narrative ?? null;
      const facetInsightsAllTotal = row?.facet_insights_all_total ?? null;
      const contentReady =
        !!aiNarrative &&
        aiNarrative.trim().length > 0 &&
        facetArrayLen > 0 &&
        (facetInsightsAllTotal == null || facetArrayLen >= facetInsightsAllTotal);

      let next: PtpNarrativeStatus = rawStatus;
      if (rawStatus === "failed" && contentReady) next = "ready";
      else if ((rawStatus === "generating" || rawStatus === "pending") && contentReady) next = "ready";

      setStatus(next);
      if (next === "generating" || next === "pending") {
        timer = setTimeout(poll, 3000);
      }
    };

    poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [assessmentResultId, tick]);

  return { status, refetch: () => setTick((t) => t + 1) };
}

// Types
interface DimensionScore {
  mean?: number;
  band?: string;
  readiness_level?: string;
  level_mean?: number;
}

interface OverallProfile {
  high_dimensions?: string[];
  low_dimensions?: string[];
  triggered_cross_instrument_recommendations?: string[];
  profile_summary?: string;
}

interface AssessmentResult {
  id: string;
  assessment_id: string;
  user_id: string;
  instrument_id: string | null;
  instrument_version: string | null;
  dimension_scores: Record<string, DimensionScore>;
  overall_profile: OverallProfile | null;
  ai_narrative: string | null;
  ai_version: string | null;
  created_at: string;
}

interface AssessmentWithResult {
  result: AssessmentResult;
  completed_at: string | null;
  instrument_name: string;
  instrument_short_name: string | null;
  scale_type: string | null;
  isPTP: boolean;
  context_type: string | null;
  paired_assessment_id: string | null;
  isAwaitingSupervisor?: boolean;
  pairedManager?: {
    id: string;
    status: string;
    reminder_count: number;
    last_reminder_sent_at: string | null;
  } | null;
}

const BAND_COLORS: Record<string, string> = {
  high: "#1F4E79",
  moderate_high: "#2E75B6",
  moderate: "#8EA9C1",
  moderate_low: "#F4B942",
  low: "#E07B00",
};

import { PTP_DIMENSION_COLORS } from "@/lib/ptpDimensionColors";


const PTP_DIMENSION_NAMES: Record<string, string> = {
  "DIM-PTP-01": "Protection",
  "DIM-PTP-02": "Participation",
  "DIM-PTP-03": "Prediction",
  "DIM-PTP-04": "Purpose",
  "DIM-PTP-05": "Pleasure",
};

const NAI_DIMENSION_COLORS: Record<string, string> = {
  "DIM-NAI-01": "#021F36",
  "DIM-NAI-02": "#F5741A",
  "DIM-NAI-03": "#006D77",
  "DIM-NAI-04": "#3C096C",
  "DIM-NAI-05": "#7a5800",
};

const NAI_DIMENSION_PASTEL: Record<string, string> = {
  "DIM-NAI-01": "#E8EDF1",
  "DIM-NAI-02": "#FEF0E7",
  "DIM-NAI-03": "#E0F0F2",
  "DIM-NAI-04": "#EDE5F4",
  "DIM-NAI-05": "#F0E6D2",
};


interface MyResultsProps {
  isCoachView?: boolean;
  adminView?: boolean;
  orgPractitionerView?: boolean;
  targetUserId?: string;
  preSelectedAssessmentId?: string;
  coachUserId?: string;
  permissionLevel?: 'full_results' | 'score_summary' | null;
  viewLabel?: string; // optional override for the page heading
  defaultInstrumentId?: string;
  allowHighlighting?: boolean;
}

export default function MyResults({ isCoachView = false, adminView = false, orgPractitionerView = false, targetUserId, preSelectedAssessmentId, coachUserId, permissionLevel = null, viewLabel, defaultInstrumentId, allowHighlighting = true }: MyResultsProps) {
  const { user } = useAuth();
  const { profile } = useUserProfile();
  const { isBypassAdmin, isCoach, isCoachPremium, canBypassAssessmentPaywall } = useAccountRole();
  // A paid coach keeps premium-level access; their tier is not in subscription_tier.
  const effectiveTier =
    isBypassAdmin || isCoachPremium ? "premium" : (profile?.subscription_tier ?? "base");
  const hasActiveAccess =
    isBypassAdmin || isCoachPremium || profile?.subscription_status === "active";
  const { usage: aiUsage, fetchUsage: fetchAiUsage } = useAiUsage();
  const chatCreditBalance = aiUsage?.credit_balance ?? 0;
  const canUseChat = hasActiveAccess || chatCreditBalance > 0;
  useEffect(() => {
    if (!isCoachView) {
      fetchAiUsage(effectiveTier);
    }
  }, [isCoachView, effectiveTier, fetchAiUsage]);
  // Coaches are gated on assessment-take; hide "Take/Retake" CTAs for them.
  // Super admins (canBypassAssessmentPaywall) keep full access.
  const canTakeAssessments = canBypassAssessmentPaywall || !isCoach;
  const { toast } = useToast();
  const navigate = useNavigate();
  const effectiveUserId = isCoachView && targetUserId ? targetUserId : user?.id;

  const [assessments, setAssessments] = useState<AssessmentWithResult[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [ptpContextTab, setPtpContextTab] = useState<'professional' | 'personal' | 'combined' | null>(null);
  const [ptpTabOverrideId, setPtpTabOverrideId] = useState<string | null>(null);
  const [bothSplitScores, setBothSplitScores] = useState<{
    professional: Record<string, DimensionScore>;
    personal: Record<string, DimensionScore>;
  } | null>(null);
  const [dimensionFacetRanges, setDimensionFacetRanges] = useState<Record<string, { low: number; high: number }>>({});


  const [loading, setLoading] = useState(true);
  const [pollingNarrative, setPollingNarrative] = useState(false);
  const [dimensionNameMap, setDimensionNameMap] = useState<Map<string, string>>(new Map());
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [clientName, setClientName] = useState<string | null>(null);
  const [debriefPendingIds, setDebriefPendingIds] = useState<Set<string>>(new Set());

  const [shareWithCoach, setShareWithCoach] = useState<boolean | null>(null);

  const [coachViewActive, setCoachViewActive] = useState(isCoachView);
  const [showCoachContent, setShowCoachContent] = useState(false);

  const [chatOpen, setChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<Array<{role: 'user' | 'assistant'; content: string; timestamp: Date}>>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatSessionId, setChatSessionId] = useState<string | null>(null);
  const [showChatUpgradeDialog, setShowChatUpgradeDialog] = useState(false);
  const [refetchKey, setRefetchKey] = useState(0);
  const [airsaActionLoading, setAirsaActionLoading] = useState(false);
  const [showAirsaReleaseDialog, setShowAirsaReleaseDialog] = useState(false);
  const [showAirsaRerateDialog, setShowAirsaRerateDialog] = useState(false);

  useEffect(() => {
    return () => {
      if (chatSessionIdRef.current) {
        supabase.rpc('close_chat_session', { p_session_id: chatSessionIdRef.current });
      }
    };
  }, []);

  // Fetch client name and share preference when in coach view
  useEffect(() => {
    if (!isCoachView || !targetUserId) return;
    supabase
      .from("users")
      .select("full_name, share_results_with_coach")
      .eq("id", targetUserId)
      .single()
      .then(({ data }) => {
        setClientName(data?.full_name ?? null);
        if (!adminView && !orgPractitionerView) setShareWithCoach(data?.share_results_with_coach ?? false);
      });
  }, [isCoachView, targetUserId, adminView, orgPractitionerView]);

  useEffect(() => {
    setCoachViewActive(isCoachView);
  }, [isCoachView]);

  // Coach-only content (coaching questions, NAI pattern alert, CAFES mapping)
  // is gated on the viewer's relationship to the report owner — NOT on
  // isCoachView, which is also true for peers viewing a shared report. Only a
  // coach of this client, an org/company admin in the owner's org, or a super
  // admin qualifies.
  useEffect(() => {
    if (!isCoachView || !effectiveUserId) {
      setShowCoachContent(false);
      return;
    }
    let cancelled = false;
    (supabase as any)
      .rpc("ptp_show_coach_content", { p_owner_user_id: effectiveUserId })
      .then(({ data }: { data: boolean | null }) => {
        if (!cancelled) setShowCoachContent(data === true);
      });
    return () => {
      cancelled = true;
    };
  }, [isCoachView, effectiveUserId]);

  const coachContentActive = coachViewActive && showCoachContent;

  const displayName = isCoachView ? clientName : profile?.full_name;


  // Fetch all completed assessment results
  useEffect(() => {
    if (!effectiveUserId) return;

    const filterMayApply = isCoachView && !adminView && !orgPractitionerView && !!coachUserId;
    if (filterMayApply && shareWithCoach === null) return; // wait until the share preference is known

    let cancelled = false;

    const fetchResults = async () => {
      setLoading(true);

      // Get all results for this user
      // EPN is filed BY an executive ABOUT this user; not a self-administered result, do not surface as a standalone tile.
      const { data: resultsData, error: resultsErr } = await supabase
        .from("assessment_results")
        .select("*")
        .eq("user_id", effectiveUserId)
        .neq("instrument_id", "INST-002L")
        .order("created_at", { ascending: false });

      const results = resultsData ?? [];
      if (resultsErr) {
        console.error("[MyResults] results fetch error", resultsErr);
      }

      // Get assessment details
      const assessmentIds = results.map((r) => r.assessment_id);
      const { data: assessmentRows } = await supabase
        .from("assessments")
        .select("id, completed_at, instrument_id, context_type, paired_assessment_id")
        .in("id", assessmentIds);

      // Get unique instrument IDs
      const instrumentIds = [
        ...new Set(results.map((r) => r.instrument_id).filter(Boolean)),
      ] as string[];
      const { data: instruments } = await supabase
        .from("instruments")
        .select("instrument_id, instrument_name, scale_type, short_name")
        .in("instrument_id", instrumentIds);

      // Fetch dimension names for display
      const { data: dimensionRows } = await supabase
        .from("dimensions_public" as any)
        .select("dimension_id, dimension_name")
        .in("instrument_id", instrumentIds);
      if (cancelled) return;

      const dimNameMap = new Map(
        (dimensionRows ?? []).map((d: any) => [d.dimension_id, d.dimension_name])
      );
      setDimensionNameMap(dimNameMap);

      const instrumentMap = new Map(
        (instruments ?? []).map((i) => [i.instrument_id, i])
      );
      const assessmentMap = new Map(
        (assessmentRows ?? []).map((a) => [a.id, a])
      );

      const combined: AssessmentWithResult[] = results.map((r) => {
        const assessment = assessmentMap.get(r.assessment_id);
        const instrument = instrumentMap.get(r.instrument_id ?? "");
        return {
          result: r as unknown as AssessmentResult,
          completed_at: assessment?.completed_at ?? r.created_at,
          instrument_name: instrument?.instrument_name ?? r.instrument_id ?? "Unknown",
          instrument_short_name: instrument?.short_name ?? null,
          scale_type: instrument?.scale_type ?? null,
          isPTP: (r.instrument_id ?? "").toUpperCase().includes("INST-001"),
          context_type: assessmentMap.get(r.assessment_id)?.context_type ?? null,
          paired_assessment_id: (assessmentMap.get(r.assessment_id) as any)?.paired_assessment_id ?? null,
        };
      });

      // Awaiting AIRSA self assessments (no result row yet because supervisor hasn't completed)
      if (!isCoachView) {
        const { data: awaitingRows } = await supabase
          .from("assessments")
          .select("id, completed_at, paired_assessment_id, self_only_released_at")
          .eq("user_id", effectiveUserId)
          .eq("instrument_id", "INST-003")
          .eq("rater_type", "self")
          .eq("status", "completed")
          .is("self_only_released_at", null);
        if (cancelled) return;

        const existingResultAssessmentIds = new Set(combined.map((c) => c.result.assessment_id));
        const awaitingFiltered = (awaitingRows ?? []).filter(
          (row) => !existingResultAssessmentIds.has(row.id)
        );

        for (const row of awaitingFiltered) {
          let pairedManager: AssessmentWithResult["pairedManager"] = null;
          if (!row.paired_assessment_id) {
            console.error(
              "[AIRSA awaiting] Unexpected NULL paired_assessment_id on self assessment",
              { assessment_id: row.id }
            );
          } else {
            const { data: pairedManagerRows } = await supabase.rpc(
              "airsa_get_my_paired_manager_status" as any,
              { p_self_assessment_id: row.id }
            );
            if (cancelled) return;
            const pmRow = Array.isArray(pairedManagerRows) && pairedManagerRows.length > 0
              ? (pairedManagerRows[0] as any)
              : null;
            pairedManager = pmRow && pmRow.paired_assessment_id
              ? {
                  id: pmRow.paired_assessment_id,
                  status: pmRow.paired_status,
                  reminder_count: pmRow.reminder_count ?? 0,
                  last_reminder_sent_at: pmRow.last_reminder_sent_at,
                }
              : null;
            if (!pairedManager) {
              console.error(
                "[AIRSA awaiting] Paired manager RPC returned no row",
                { assessment_id: row.id }
              );
            }
          }

          combined.push({
            result: {
              id: `awaiting-${row.id}`,
              assessment_id: row.id,
              user_id: effectiveUserId,
              instrument_id: "INST-003",
              instrument_version: null,
              dimension_scores: {},
              overall_profile: null,
              ai_narrative: null,
              ai_version: null,
              created_at: row.completed_at,
            },
            completed_at: row.completed_at,
            instrument_name: "AI Readiness Skills Assessment",
            instrument_short_name: "AIRSA",
            scale_type: null,
            isPTP: false,
            context_type: null,
            paired_assessment_id: row.paired_assessment_id ?? null,
            isAwaitingSupervisor: true,
            pairedManager,
          });
        }

        // Sort merged list by completed_at desc
        combined.sort((a, b) => {
          const ta = a.completed_at ? new Date(a.completed_at).getTime() : 0;
          const tb = b.completed_at ? new Date(b.completed_at).getTime() : 0;
          return tb - ta;
        });
      }

      if (combined.length === 0) {
        if (cancelled) return;
        setLoading(false);
        return;
      }


      // Coach filtering: if share_results_with_coach is false, only show linked assessments
      let filtered = combined;
      if (isCoachView && !adminView && !orgPractitionerView && coachUserId && shareWithCoach === false) {
        const { data: linkedRows } = await supabase
          .from("coach_clients")
          .select("assessment_id, paired_assessment_id")
          .eq("coach_user_id", coachUserId)
          .eq("client_user_id", effectiveUserId)
          .not("assessment_id", "is", null);
        if (cancelled) return;
        const linkedIds = new Set([
          ...(linkedRows ?? []).map(r => r.assessment_id).filter(Boolean),
          ...(linkedRows ?? []).map(r => r.paired_assessment_id).filter(Boolean),
        ]);
        filtered = combined.filter(a => linkedIds.has(a.result.assessment_id));
      }

      // Check which coach-invited assessments have results_released = false
      if (!isCoachView && effectiveUserId) {
        const assessmentIds = filtered.map(a => a.result.assessment_id);
        if (assessmentIds.length > 0) {
          const { data: ccRows } = await supabase
            .from('coach_clients_client_view')
            .select('assessment_id, paired_assessment_id, results_released')
            .eq('client_user_id', effectiveUserId)
            .in('assessment_id', assessmentIds);
          if (cancelled) return;

          const pendingIds = new Set<string>(
            (ccRows ?? [])
              .filter(r => r.results_released === false)
              .flatMap(r => [r.assessment_id, r.paired_assessment_id])
              .filter(Boolean) as string[]
          );
          setDebriefPendingIds(pendingIds);
        }
      }

      if (cancelled) return;
      setAssessments(filtered);
      if (preSelectedAssessmentId) {
        const preSelected = filtered.find(a => a.result.assessment_id === preSelectedAssessmentId);
        setSelectedId(preSelected?.result.id ?? filtered[0]?.result.id ?? "");
      } else if (defaultInstrumentId) {
        const match = filtered.find(a => (a.result.instrument_id ?? "") === defaultInstrumentId);
        setSelectedId(match?.result.id ?? filtered[0]?.result.id ?? "");
      } else {
        setSelectedId(filtered[0]?.result.id ?? "");
      }
      // Initialize PTP context tab based on most recent PTP result
      const mostRecentPtp = filtered.find(a => a.isPTP);
      if (mostRecentPtp?.context_type === 'professional') setPtpContextTab('professional');
      else if (mostRecentPtp?.context_type === 'personal') setPtpContextTab('personal');
      else if (mostRecentPtp?.context_type === 'both') setPtpContextTab('combined');
      else setPtpContextTab(null);

      setLoading(false);
    };

    fetchResults();
    return () => { cancelled = true; };
  }, [effectiveUserId, preSelectedAssessmentId, isCoachView, coachUserId, shareWithCoach, orgPractitionerView, refetchKey]);

  // Selected assessment
  const selected = useMemo(
    () => assessments.find((a) => a.result.id === selectedId),
    [assessments, selectedId]
  );

  // Dropdown entries: collapse paired PTPs (one professional + one personal whose paired_assessment_id
  // mutually reference each other) into a single umbrella entry keyed on the professional row's result.id.
  // Single-context PTPs and non-PTP rows pass through unchanged. Two professional retakes will NOT
  // collapse because their paired_assessment_id points at a personal row, not at each other.
  const dropdownEntries = useMemo<AssessmentWithResult[]>(() => {
    const idToAssessment = new Map(assessments.map((a) => [a.result.assessment_id, a]));
    const consumed = new Set<string>();
    const out: AssessmentWithResult[] = [];
    for (const a of assessments) {
      if (consumed.has(a.result.assessment_id)) continue;
      if (
        a.isPTP &&
        a.paired_assessment_id &&
        (a.context_type === 'professional' || a.context_type === 'personal')
      ) {
        const partner = idToAssessment.get(a.paired_assessment_id);
        if (
          partner &&
          partner.isPTP &&
          partner.paired_assessment_id === a.result.assessment_id &&
          (partner.context_type === 'professional' || partner.context_type === 'personal') &&
          partner.context_type !== a.context_type
        ) {
          const pro = a.context_type === 'professional' ? a : partner;
          const per = a.context_type === 'personal' ? a : partner;
          const latest =
            new Date(pro.completed_at ?? 0).getTime() >= new Date(per.completed_at ?? 0).getTime()
              ? pro.completed_at
              : per.completed_at;
          out.push({ ...pro, completed_at: latest, context_type: 'both' });
          consumed.add(pro.result.assessment_id);
          consumed.add(per.result.assessment_id);
          continue;
        }
      }
      out.push(a);
      consumed.add(a.result.assessment_id);
    }
    out.sort((x, y) => new Date(y.completed_at ?? 0).getTime() - new Date(x.completed_at ?? 0).getTime());
    return out;
  }, [assessments]);


  const isNAI = (selected?.result.instrument_id ?? "").includes("INST-002");

  // PTP tab logic
  const ptpProfessionalResults = useMemo(() =>
    assessments.filter(a => a.isPTP && a.context_type === 'professional')
      .sort((a, b) => new Date(b.completed_at!).getTime() - new Date(a.completed_at!).getTime()),
    [assessments]);

  const ptpPersonalResults = useMemo(() =>
    assessments.filter(a => a.isPTP && a.context_type === 'personal')
      .sort((a, b) => new Date(b.completed_at!).getTime() - new Date(a.completed_at!).getTime()),
    [assessments]);

  const isBothAssessment = selected?.isPTP && selected.context_type === 'both';
  const hasPtpTabs = (ptpProfessionalResults.length > 0 && ptpPersonalResults.length > 0) || isBothAssessment;
  const showPtpTabs = selected?.isPTP && hasPtpTabs;

  // For combined tab: authoritative pooled scores from the backend RPC
  const [combinedDimensionScores, setCombinedDimensionScores] =
    useState<Record<string, DimensionScore> | null>(null);
  const [combinedScoresError, setCombinedScoresError] = useState(false);

  useEffect(() => {
    if (!hasPtpTabs || !effectiveUserId) {
      setCombinedDimensionScores(null);
      setCombinedScoresError(false);
      return;
    }
    let cancelled = false;
    (async () => {
      setCombinedScoresError(false);
      const { data, error } = await supabase.rpc("ptp_dimension_scores" as never, {
        p_user_id: effectiveUserId,
        p_context: "combined",
      } as never);
      if (cancelled) return;
      if (error || !Array.isArray(data)) {
        console.error("[MyResults] ptp_dimension_scores failed", error);
        setCombinedDimensionScores(null);
        setCombinedScoresError(true);
        return;
      }
      const merged: Record<string, DimensionScore> = {};
      for (const row of data as any[]) {
        merged[row.dimension_id] = {
          mean: typeof row.mean === "number" ? row.mean : parseFloat(String(row.mean)),
          band: row.band,
        };
      }
      setCombinedDimensionScores(merged);
    })();
    return () => { cancelled = true; };
  }, [hasPtpTabs, effectiveUserId]);

  // Effective selected based on tab
  const effectiveSelected = useMemo(() => {
    if (!selected?.isPTP || !hasPtpTabs) return selected;
    if (ptpContextTab === 'professional') {
      const override = ptpTabOverrideId ? ptpProfessionalResults.find(a => a.result.id === ptpTabOverrideId) : null;
      return override ?? ptpProfessionalResults[0] ?? selected;
    }
    if (ptpContextTab === 'personal') {
      const override = ptpTabOverrideId ? ptpPersonalResults.find(a => a.result.id === ptpTabOverrideId) : null;
      return override ?? ptpPersonalResults[0] ?? selected;
    }
    if (ptpContextTab === 'combined') return ptpProfessionalResults[0] ?? selected;
    return selected;
  }, [selected, hasPtpTabs, ptpContextTab, ptpTabOverrideId, ptpProfessionalResults, ptpPersonalResults]);

  // Poll narrative readiness for the selected PTP assessment_results row.
  // Hook is unconditional; for non-PTP / undefined IDs it stays at 'ready'.
  const { status: ptpNarrativeStatus, refetch: refetchPtpNarrativeStatus } =
    usePtpNarrativeStatus(effectiveSelected?.isPTP ? effectiveSelected.result.id : undefined);

  // Effective dimension scores
  const effectiveDimensionScores = useMemo(() => {
    if (isBothAssessment && bothSplitScores) {
      if (ptpContextTab === 'professional') return Object.entries(bothSplitScores.professional);
      if (ptpContextTab === 'personal') return Object.entries(bothSplitScores.personal);
      if (ptpContextTab === 'combined') return effectiveSelected ? Object.entries(effectiveSelected.result.dimension_scores) : [];
    }
    if (ptpContextTab === 'combined' && !isBothAssessment) {
      if (combinedScoresError) return [];
      return combinedDimensionScores ? Object.entries(combinedDimensionScores) : [];
    }
    return effectiveSelected ? Object.entries(effectiveSelected.result.dimension_scores) : [];
  }, [ptpContextTab, combinedDimensionScores, combinedScoresError, effectiveSelected, isBothAssessment, bothSplitScores]);

  useEffect(() => {
    if (!effectiveSelected?.isPTP) { setDimensionFacetRanges({}); return; }
    const run = async () => {
      const ids: string[] = [];
      if (effectiveSelected?.result?.assessment_id) ids.push(effectiveSelected.result.assessment_id);
      if (ptpContextTab === 'combined' && !isBothAssessment && ptpPersonalResults[0]?.result?.assessment_id) {
        ids.push(ptpPersonalResults[0].result.assessment_id);
      }
      if (!ids.length) { setDimensionFacetRanges({}); return; }
      const { data: responses } = await supabase
        .from('assessment_responses')
        .select('response_value_numeric, is_reverse_scored, item_id')
        .in('assessment_id', ids);
      if (!responses?.length) { setDimensionFacetRanges({}); return; }
      const itemIds = responses.map(r => r.item_id);
      const { data: items } = await supabase
        .from("items_presentation")
        .select('item_id, dimension_id, context_type')
        .in('item_id', itemIds);
      const itemMap = new Map((items ?? []).map(i => [i.item_id, i]));
      const byDim: Record<string, number[]> = {};
      responses.forEach(r => {
        const item = itemMap.get(r.item_id);
        if (!item?.dimension_id) return;
        if ((ptpContextTab === 'professional' || ptpContextTab === 'personal') && item.context_type !== ptpContextTab) return;
        const raw = Number(r.response_value_numeric);
        const value = r.is_reverse_scored ? 100 - raw : raw;
        if (!byDim[item.dimension_id]) byDim[item.dimension_id] = [];
        byDim[item.dimension_id].push(value);
      });
      const ranges: Record<string, { low: number; high: number }> = {};
      Object.entries(byDim).forEach(([dim, vals]) => {
        ranges[dim] = { low: Math.round(Math.min(...vals)), high: Math.round(Math.max(...vals)) };
      });
      setDimensionFacetRanges(ranges);
    };
    run();
  }, [effectiveSelected, ptpContextTab, isBothAssessment, ptpPersonalResults]);

  // Poll for AI narrative
  useEffect(() => {
    if (!selected || selected.result.ai_narrative || selected.isAwaitingSupervisor) {
      setPollingNarrative(false);
      return;
    }

    setPollingNarrative(true);
    const interval = setInterval(async () => {
      const { data } = await supabase
        .from("assessment_results")
        .select("ai_narrative, ai_version")
        .eq("id", selected.result.id)
        .single();

      if (data?.ai_narrative) {
        setAssessments((prev) =>
          prev.map((a) =>
            a.result.id === selected.result.id
              ? {
                  ...a,
                  result: {
                    ...a.result,
                    ai_narrative: data.ai_narrative,
                    ai_version: data.ai_version,
                  },
                }
              : a
          )
        );
        setPollingNarrative(false);
      }
    }, 5000);

    return () => clearInterval(interval);
  }, [selected?.result.id, selected?.result.ai_narrative, selected?.isAwaitingSupervisor]);

  // Split scores by context for "both" PTP assessments
  useEffect(() => {
    if (!selected?.isPTP || selected.context_type !== 'both') {
      setBothSplitScores(null);
      return;
    }
    const fetchSplitScores = async () => {
      const { data: responses } = await supabase
        .from('assessment_responses')
        .select('response_value_numeric, is_reverse_scored, item_id')
        .eq('assessment_id', selected.result.assessment_id);
      if (!responses?.length) return;

      const itemIds = responses.map(r => r.item_id);
      const { data: items } = await supabase
        .from("items_presentation")
        .select('item_id, dimension_id, context_type')
        .in('item_id', itemIds);

      const itemMap = new Map((items ?? []).map(i => [i.item_id, i]));

      const profDims: Record<string, number[]> = {};
      const persDims: Record<string, number[]> = {};

      responses.forEach(r => {
        const item = itemMap.get(r.item_id);
        if (!item?.dimension_id) return;
        const raw = Number(r.response_value_numeric);
        const value = r.is_reverse_scored ? 100 - raw : raw;
        const ctx = item.context_type;
        const dim = item.dimension_id;
        if (ctx === 'professional') {
          if (!profDims[dim]) profDims[dim] = [];
          profDims[dim].push(value);
        } else if (ctx === 'personal') {
          if (!persDims[dim]) persDims[dim] = [];
          persDims[dim].push(value);
        }
      });

      const toScores = (dimMap: Record<string, number[]>): Record<string, DimensionScore> => {
        const result: Record<string, DimensionScore> = {};
        Object.entries(dimMap).forEach(([dim, vals]) => {
          result[dim] = { mean: Math.round(vals.reduce((a, b) => a + b, 0) / vals.length * 10) / 10 };
        });
        return result;
      };

      setBothSplitScores({
        professional: toScores(profDims),
        personal: toScores(persDims),
      });
    };
    fetchSplitScores();
  }, [selected?.result.assessment_id, selected?.context_type]);



  // Derived data
  const dimensionScores = effectiveDimensionScores;

  const sortedDimensions = useMemo(() => {
    if (!dimensionScores.length) return [];
    return [...dimensionScores].sort((a, b) => {
      const aVal = a[1].mean ?? a[1].level_mean ?? 0;
      const bVal = b[1].mean ?? b[1].level_mean ?? 0;
      return bVal - aVal;
    });
  }, [dimensionScores]);

  const highestDimension = sortedDimensions[0]?.[0] ?? "—";
  const lowestDimension =
    sortedDimensions[sortedDimensions.length - 1]?.[0] ?? "—";

  const resolveDimensionName = (id: string) =>
    dimensionNameMap.get(id) ?? formatDimensionName(id);

  const isSliderInstrument =
    selected?.scale_type?.includes("slider") ||
    selected?.scale_type?.includes("0-100") ||
    ["PTP", "NAI"].some((s) =>
      (selected?.result.instrument_id ?? "").toUpperCase().includes(s)
    );

  const isAIRSA = (selected?.result.instrument_id ?? "") === "INST-003";

  const recommendations =
    (selected?.result.overall_profile as OverallProfile)
      ?.triggered_cross_instrument_recommendations ?? [];

  // PDF export handler
  const handlePdfExport = useCallback(async (sections: PdfSections) => {
    if (!selected || !effectiveSelected) return;
    const additionalAssessmentId =
      ptpContextTab === 'combined' && !isBothAssessment && hasPtpTabs
        ? ptpPersonalResults[0]?.result.assessment_id
        : undefined;
    const pdfData = await assemblePtpPdfData({
      userId: effectiveUserId!,
      assessmentResultId: effectiveSelected.result.id,
      contextTab: ptpContextTab,
      displayName: displayName ?? null,
      sections,
      additionalAssessmentId,
      isCoachView: coachContentActive,
    });
    await generateResultsPdf(pdfData, sections);
  }, [selected, effectiveSelected, ptpContextTab, displayName, effectiveUserId, isBothAssessment, hasPtpTabs, ptpPersonalResults, coachContentActive]);

  const handleNaiPdfExport = useCallback(async (sections: import("@/components/results/ExportPdfModal").NaiPdfSectionsUi) => {
    if (!selected || !isNAI) return;
    const pdfData = await assembleNaiPdfData({
      userId: effectiveUserId!,
      assessmentResultId: selected.result.id,
      isCoachView: coachContentActive,
      displayName: displayName ?? null,
    });
    generateNaiPdf(pdfData, sections);
  }, [selected, isNAI, coachContentActive, displayName, effectiveUserId]);

  const handleAirsaPdfExport = useCallback(async (sections: AirsaPdfSectionsUi) => {
    if (!selected || !isAIRSA) return;
    const pdfData = await assembleAirsaPdfData({
      userId: effectiveUserId!,
      assessmentResultId: selected.result.id,
      isCoachView: coachContentActive,
      displayName: displayName ?? null,
    });
    generateAirsaPdf(pdfData, sections);
  }, [selected, isAIRSA, coachContentActive, displayName, effectiveUserId]);

  const chatMessagesRef = useRef<Array<{role: 'user' | 'assistant'; content: string; timestamp: Date}>>([]);
  const chatSessionIdRef = useRef<string | null>(null);
  const sharingPromptCheckedRef = useRef(false);

  // After a corporate user's first PTP, show the peer-sharing consent once.
  useEffect(() => {
    if (isCoachView || adminView || loading || sharingPromptCheckedRef.current) return;
    if (!user?.id) return;
    const hasPtp = assessments.some((a) => a.isPTP && !a.isAwaitingSupervisor);
    if (!hasPtp) return;
    sharingPromptCheckedRef.current = true;
    (async () => {
      const CORPORATE = ["corporate_employee", "company_admin", "org_admin", "brainwise_super_admin"];
      const { data: u } = await supabase.from("users").select("account_type").eq("id", user.id).maybeSingle();
      if (!u || !CORPORATE.includes(u.account_type ?? "")) return;
      const { data: sp } = await supabase
        .from("sharing_preferences")
        .select("ptp_sharing_prompt_answered_at")
        .eq("user_id", user.id)
        .maybeSingle();
      if (sp && sp.ptp_sharing_prompt_answered_at == null) {
        navigate("/peer-sharing-optin");
      }
    })();
  }, [isCoachView, adminView, loading, assessments, user?.id, navigate]);

  const sendChatMessage = useCallback(async () => {
    if (!chatInput.trim() || !selected || chatLoading) return;
    const userMessage = chatInput.trim();
    setChatInput('');
    const newUserMsg = { role: 'user' as const, content: userMessage, timestamp: new Date() };

    const updatedWithUser = [...chatMessagesRef.current, newUserMsg];
    chatMessagesRef.current = updatedWithUser;
    setChatMessages(updatedWithUser);
    setChatLoading(true);

    let sessionId = chatSessionId;
    if (!sessionId) {
      const { data: session } = await supabase.from('chat_sessions').insert({
        user_id: user!.id,
        assessment_result_ids: [selected.result.id],
        messages: [],
        message_count: 0,
        started_at: new Date().toISOString(),
      }).select('id').single();
      if (session) {
        sessionId = session.id;
        setChatSessionId(session.id);
        chatSessionIdRef.current = session.id;
      }
    }

    try {
      const { data: { session: authSession } } = await supabase.auth.getSession();
      const response = await supabase.functions.invoke('ai-chat', {
        body: {
          message: userMessage,
          conversation_history: chatMessagesRef.current.slice(0, -1).map(m => ({ role: m.role, content: m.content })),
          assessment_result_ids: [selected.result.id],
          subscription_tier: effectiveTier,
        },
        headers: { Authorization: `Bearer ${authSession?.access_token}` },
      });

      if (response.error || response.data?.limit_reached) {
        const errMsg = response.data?.limit_reached
          ? "You've reached your monthly AI message limit."
          : "Failed to get a response. Please try again.";
        const errMsgObj = { role: 'assistant' as const, content: errMsg, timestamp: new Date() };
        const updatedWithErr = [...chatMessagesRef.current, errMsgObj];
        chatMessagesRef.current = updatedWithErr;
        setChatMessages(updatedWithErr);
      } else {
        const assistantMsg = { role: 'assistant' as const, content: response.data.response, timestamp: new Date() };
        const updatedWithAssistant = [...chatMessagesRef.current, assistantMsg];
        chatMessagesRef.current = updatedWithAssistant;
        setChatMessages(updatedWithAssistant);
        if (sessionId) {
          await supabase.rpc('update_chat_session', {
            p_session_id: sessionId,
            p_messages: updatedWithAssistant.map(m => ({ role: m.role, content: m.content, timestamp: m.timestamp.toISOString() })),
            p_message_count: updatedWithAssistant.length,
          });
        }
      }
    } catch {
      const errMsgObj = { role: 'assistant' as const, content: 'Something went wrong. Please try again.', timestamp: new Date() };
      const updatedWithErr = [...chatMessagesRef.current, errMsgObj];
      chatMessagesRef.current = updatedWithErr;
      setChatMessages(updatedWithErr);
    }
    setChatLoading(false);
  }, [chatInput, chatLoading, selected, chatSessionId, user, profile]);

  // Chart data for bar chart
  const chartData = useMemo(() => {
    if (!isSliderInstrument && !(!isAIRSA && !isSliderInstrument)) return [];
    return sortedDimensions.map(([name, score]) => ({
      name: dimensionNameMap.get(name) ?? formatDimensionName(name),
      dimensionId: name,
      value: score.mean ?? score.level_mean ?? 0,
      band: score.band ?? "moderate",
    }));
  }, [sortedDimensions, isSliderInstrument, isAIRSA, dimensionNameMap]);

  if (loading) {
    return (
      <div className="p-6 space-y-6 max-w-5xl mx-auto">
        <Skeleton className="h-10 w-64" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
        <Skeleton className="h-80" />
      </div>
    );
  }

  if (!assessments.length) {
    return (
      <div className="p-6 max-w-5xl mx-auto text-center space-y-4">
        <h1 className="text-2xl font-bold text-foreground">
          {viewLabel ?? (isCoachView ? "Client Results" : "My Results")}
        </h1>
        <p className="text-muted-foreground">
          {isCoachView ? "No completed assessments found for this client." : "You haven't completed any assessments yet."}
        </p>
        {!isCoachView && canTakeAssessments && (
          <Button onClick={() => navigate("/assessment")}>
            Take an Assessment
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="p-6 space-y-8 max-w-5xl mx-auto">
      {!isCoachView && !adminView && !targetUserId &&
        (selected?.result.instrument_id ?? "") === "INST-001" && (
          <PtpIntroGate assessmentResultId={selected?.result.id} />
        )}
      {!isCoachView && !adminView && !targetUserId && selected?.isPTP && (
        <PtpWalkthroughEntry assessmentResultId={selected.result.id} />
      )}
      {/* Assessment selector */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <h1 className="text-2xl font-bold text-foreground">
          {viewLabel ?? (isCoachView ? "Client Results" : "My Results")}
        </h1>
        {dropdownEntries.length > 1 && (
          <Select value={selectedId} onValueChange={setSelectedId}>
            <SelectTrigger className="w-full sm:w-72">
              <SelectValue placeholder="Select assessment" />
            </SelectTrigger>
            <SelectContent>
              {dropdownEntries.map((a) => (
                <SelectItem key={a.result.id} value={a.result.id}>
                  {a.isAwaitingSupervisor
                    ? `AIRSA — Awaiting Supervisor (${format(new Date(a.completed_at!), "MMM yyyy")})`
                    : a.isPTP && a.context_type === 'both'
                    ? `${a.instrument_name} — ${format(new Date(a.completed_at!), "MMM yyyy")}`
                    : a.isPTP && a.context_type
                    ? `PTP ${a.context_type.charAt(0).toUpperCase() + a.context_type.slice(1)} — ${format(new Date(a.completed_at!), "MMM yyyy")}`
                    : `${a.instrument_name} — ${format(new Date(a.completed_at!), "MMM yyyy")}`
                  }
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {selected && selected.isAwaitingSupervisor && (
        <>
          {!isCoachView && canTakeAssessments && (
            <section className="flex flex-wrap gap-3">
              <Button onClick={() => navigate("/assessment")}>
                Take Another Assessment
              </Button>
            </section>
          )}
          <AirsaAwaitingView
            selected={selected}
            isCoachView={isCoachView}
            onRefetch={() => setRefetchKey((k) => k + 1)}
            actionLoading={airsaActionLoading}
            setActionLoading={setAirsaActionLoading}
            showReleaseDialog={showAirsaReleaseDialog}
            setShowReleaseDialog={setShowAirsaReleaseDialog}
            showRerateDialog={showAirsaRerateDialog}
            setShowRerateDialog={setShowAirsaRerateDialog}
            toast={toast}
            navigate={navigate}
          />
        </>
      )}

      {selected && !selected.isAwaitingSupervisor && (
        <>
          {debriefPendingIds.has(selected.result.assessment_id) && (
            <Card className="border-primary/30 bg-primary/5">
              <CardContent className="flex flex-col items-center justify-center py-12 space-y-3 text-center">
                <p className="text-lg font-semibold text-foreground">Results Pending Practitioner Debrief</p>
                <p className="text-sm text-muted-foreground max-w-md">
                  Your practitioner has asked to review your results with you before they are released.
                  Please connect with your practitioner to schedule your debrief session.
                </p>
              </CardContent>
            </Card>
          )}
          {!debriefPendingIds.has(selected.result.assessment_id) && (
            <>
          {/* PTP Context Tabs */}
          {showPtpTabs && (
            <section>
              <Tabs value={ptpContextTab ?? 'professional'} onValueChange={(v) => { setPtpContextTab(v as any); setPtpTabOverrideId(null); }}>
                <TabsList>
                  <TabsTrigger value="professional">Professional</TabsTrigger>
                  <TabsTrigger value="personal">Personal</TabsTrigger>
                  <TabsTrigger value="combined">Combined</TabsTrigger>
                </TabsList>
              </Tabs>
              {ptpContextTab === 'professional' && ptpProfessionalResults.length > 1 && (
                <div className="mt-2">
                  <Select value={ptpTabOverrideId ?? ptpProfessionalResults[0].result.id} onValueChange={setPtpTabOverrideId}>
                    <SelectTrigger className="w-full sm:w-72">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ptpProfessionalResults.map(a => (
                        <SelectItem key={a.result.id} value={a.result.id}>
                          Professional — {format(new Date(a.completed_at!), 'MMM yyyy')}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              {ptpContextTab === 'personal' && ptpPersonalResults.length > 1 && (
                <div className="mt-2">
                  <Select value={ptpTabOverrideId ?? ptpPersonalResults[0].result.id} onValueChange={setPtpTabOverrideId}>
                    <SelectTrigger className="w-full sm:w-72">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ptpPersonalResults.map(a => (
                        <SelectItem key={a.result.id} value={a.result.id}>
                          Personal — {format(new Date(a.completed_at!), 'MMM yyyy')}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              {ptpContextTab === 'combined' && (
                <p className="text-xs text-muted-foreground mt-2">
                  Showing your combined profile, scored across every question from both your Professional and Personal assessments.
                </p>
              )}
            </section>
          )}

          {/* Coach/Client view toggle — only when a coach/admin is viewing another user's NAI result */}
          {showCoachContent && isNAI && (
            <section>
              <Tabs
                value={coachViewActive ? "coach" : "client"}
                onValueChange={(v) => setCoachViewActive(v === "coach")}
              >
                <TabsList>
                  <TabsTrigger value="coach">Practitioner Report</TabsTrigger>
                  <TabsTrigger value="client">Client Report</TabsTrigger>
                </TabsList>
              </Tabs>
              <p className="text-xs text-muted-foreground mt-2">
                {coachViewActive
                  ? "Practitioner view — includes pattern alert, coaching questions, and C.A.F.E.S.–PTP mapping."
                  : "Client view — shows only what the client sees. PDF export will reflect this view."}
              </p>
            </section>
          )}

          {isAIRSA && (
            <AirsaCombinedReport
              assessmentResultId={selected.result.id}
              assessmentId={selected.result.assessment_id}
              userFullName={displayName ?? null}
              completedAt={selected.completed_at}
              instrumentVersion={selected.result.instrument_version}
              isCoachView={coachContentActive}
              canTakeAssessments={canTakeAssessments}
              onExportClick={() => setExportModalOpen(true)}
            />
          )}

          {!isAIRSA && (<>
          {/* SECTION 1 - Profile Overview */}
          <section className="space-y-4">
            <div>
              <h2 className="text-xl font-semibold text-foreground">
                {!isCoachView && "Your "}{selected.instrument_name.replace(/\s*Profile$/i, '')} Profile
                {showPtpTabs && ptpContextTab && (
                  <span className="text-muted-foreground font-normal">
                    {' '}— {ptpContextTab === 'professional' ? 'Professional' : ptpContextTab === 'personal' ? 'Personal' : 'Combined'}
                  </span>
                )}
              </h2>
              {displayName && (
                <p className="text-muted-foreground">{displayName}</p>
              )}
              <p className="text-sm text-muted-foreground">
                Taken{" "}
                {format(new Date(selected.completed_at!), "MMMM yyyy")} |
                Version {selected.result.instrument_version ?? "—"}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <StatCard
                label="Dimensions Assessed"
                value={String(dimensionScores.length)}
              />
              <StatCard
                label="Highest Dimension"
                value={resolveDimensionName(highestDimension)}
              />
              <StatCard
                label="Lowest Dimension"
                value={resolveDimensionName(lowestDimension)}
              />
            </div>
          </section>

          {/* SECTION 1b - Actions */}
          <section className="flex flex-wrap gap-3">
            <Button
              variant="outline"
              onClick={() => setExportModalOpen(true)}
            >
              <FileText className="mr-2 h-4 w-4" /> Export PDF
            </Button>
            {effectiveSelected?.isPTP && displayName && (
              <div id="ptp-section-onepagers">
              <PtpOnePagers
                assessmentResultId={effectiveSelected.result.id}
                userName={displayName}
                dateTaken={effectiveSelected.result.created_at ?? undefined}
                resultCreatedAt={effectiveSelected.result.created_at ?? undefined}
              />
              </div>
            )}
            {!isCoachView && canTakeAssessments && (
              <>
                <Button
                  variant="outline"
                  onClick={() =>
                    navigate(
                      `/assessment?instrument=${selected.result.instrument_id}`
                    )
                  }
                >
                  <RefreshCw className="mr-2 h-4 w-4" /> Retake Assessment
                </Button>
                <Button onClick={() => navigate("/assessment")}>
                  Take Another Assessment
                </Button>
              </>
            )}
          </section>

          {/* Complete other half prompt — PTP only */}
          {!isCoachView && canTakeAssessments && selected.isPTP && !hasPtpTabs && (selected.context_type === 'professional' || selected.context_type === 'personal') && (
            <section>
              <Card className="border-primary/30 bg-primary/5">
                <CardContent className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 py-4">
                  <div>
                    <p className="font-semibold text-foreground text-sm">
                      {selected.context_type === 'professional'
                        ? 'Complete your Personal / Social Profile'
                        : 'Complete your Corporate / Professional Profile'}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {selected.context_type === 'professional'
                        ? 'You completed the professional context. Take the personal half to get your full PTP picture.'
                        : 'You completed the personal context. Take the professional half to get your full PTP picture.'}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => navigate('/assessment?instrument=INST-001&autostart=true')}
                  >
                    Start Now
                  </Button>
                </CardContent>
              </Card>
            </section>
          )}




          {/* NAI Overview — static intro card, renders above dimension scores for NAI only */}
          {isNAI && (
            <section>
              <div
                style={{
                  background: "var(--bw-white)",
                  border: "1px solid var(--border-1)",
                  borderLeft: "4px solid var(--bw-navy)",
                  borderRadius: "var(--r-md)",
                  padding: "var(--s-6)",
                  boxShadow: "var(--shadow-sm)",
                  fontFamily: "var(--font-primary)",
                }}
              >
                <h3
                  style={{
                    fontFamily: "var(--font-display)",
                    fontSize: 18,
                    fontWeight: 600,
                    color: "var(--fg-1)",
                    margin: 0,
                    marginBottom: "var(--s-4)",
                    letterSpacing: "-0.01em",
                  }}
                >
                  Understanding your results
                </h3>
                <div style={{ fontSize: 14, lineHeight: 1.65, color: "var(--fg-2)" }}>
                  <p style={{ margin: 0, marginBottom: "var(--s-3)" }}>
                    How you experience new technology isn't random. It reflects something much more fundamental — the way your brain naturally responds to change, uncertainty, and the demands that come with learning something new.
                  </p>
                  <p style={{ margin: 0, marginBottom: "var(--s-3)" }}>
                    When navigating AI at work feels energizing for some people and draining for others, the difference usually isn't about skill or willingness. It comes down to five specific needs the brain monitors continuously: how much <strong style={{ fontWeight: 600, color: "var(--fg-1)" }}>Certainty</strong> you need about what's ahead, how much <strong style={{ fontWeight: 600, color: "var(--fg-1)" }}>Agency</strong> you need over your own work, how strongly <strong style={{ fontWeight: 600, color: "var(--fg-1)" }}>Fairness</strong> shapes your experience of change, how tied your sense of <strong style={{ fontWeight: 600, color: "var(--fg-1)" }}>Ego Stability</strong> is to feeling competent and respected, and what your <strong style={{ fontWeight: 600, color: "var(--fg-1)" }}>Saturation Threshold</strong> is — how much more your brain can comfortably absorb before it needs to consolidate.
                  </p>
                  <p style={{ margin: 0, marginBottom: "var(--s-3)" }}>
                    The Neuroscience Adoption Index measures exactly those five dimensions. Together they form your personal picture of what makes AI adoption feel natural and sustainable for you — and what conditions need to be in place for you to do your best work with these tools.
                  </p>
                  <p style={{ margin: 0, marginBottom: "var(--s-3)" }}>
                    A higher score in any dimension isn't a warning sign. It simply means that dimension matters more to you, and that understanding it gives you a real advantage in navigating your career as AI becomes a bigger part of how work gets done.
                  </p>
                  <p style={{ margin: 0 }}>
                    This report is a starting point for that understanding. Your individual responses are completely confidential and will never be shared with anyone. What you discover here is yours — and it's designed to help you move forward with more clarity, not less.
                  </p>
                </div>
              </div>
            </section>
          )}

          {effectiveSelected?.isPTP && (
            <section>
              <PTPBrainOverview contextTab={ptpContextTab} />
            </section>
          )}

          {/* SECTION 2 - Profile Chart */}
          <section id="ptp-section-dimension-scores">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Dimension Scores</CardTitle>
              </CardHeader>
              <CardContent>
                {effectiveSelected?.isPTP ? (
                  combinedScoresError && ptpContextTab === 'combined' && !isBothAssessment ? (
                    <p className="text-sm text-muted-foreground py-6 text-center">
                      Combined scores are unavailable for this view.
                    </p>
                  ) : (
                    <PTPDomainCards
                      dimensions={dimensionScores}
                      dimensionNameMap={dimensionNameMap}
                      ranges={dimensionFacetRanges}
                    />
                  )
                ) : isNAI ? (
                  <NAIDomainCards
                    dimensions={dimensionScores}
                    dimensionNameMap={dimensionNameMap}
                  />
                ) : (
                  <ScrollArea className="w-full">
                    <div
                      style={{
                        minWidth: Math.max(400, sortedDimensions.length * 50),
                        height: Math.max(300, sortedDimensions.length * 44),
                      }}
                    >
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={chartData}
                          layout="vertical"
                          margin={{ left: 120, right: 40, top: 8, bottom: 8 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                          <XAxis
                            type="number"
                            domain={isSliderInstrument ? [0, 100] : [0, 4]}
                            tick={{ fontSize: 12 }}
                          />
                          <YAxis
                            dataKey="name"
                            type="category"
                            width={110}
                            tick={{ fontSize: 12 }}
                          />
                          <Tooltip
                            formatter={(value: number) => [
                              String(Math.round(value)),
                              "Score",
                            ]}
                          />
                          <Bar dataKey="value" radius={[0, 4, 4, 0]}>
                            {chartData.map((entry, idx) => (
                              <Cell
                                key={idx}
                                fill={
                                  effectiveSelected?.isPTP
                                    ? PTP_DIMENSION_COLORS[entry.dimensionId] ?? BAND_COLORS.moderate
                                    : BAND_COLORS[entry.band] ?? BAND_COLORS.moderate
                                }
                              />
                            ))}
                            <LabelList
                              dataKey="value"
                              position="right"
                              formatter={(v: number) => String(Math.round(v))}
                              style={{ fontSize: 12, fill: "hsl(var(--foreground))" }}
                            />
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <ScrollBar orientation="horizontal" />
                  </ScrollArea>
                )}
              </CardContent>
            </Card>
          </section>

          {/* SECTION 4 - PTP path: Profile overview + Action Plan + What does this mean to me? + Dimension highlights + Driving facet scores + Facet insights + Cross-assessment + Cross-Instrument Recs + Responses */}
          {effectiveSelected?.isPTP && (() => {
            const ptpNarrativeProps = {
              assessmentResultId: effectiveSelected.result.id,
              assessmentId: effectiveSelected.result.assessment_id,
              additionalAssessmentId:
                ptpContextTab === 'combined' && !isBothAssessment && hasPtpTabs
                  ? ptpPersonalResults[0]?.result.assessment_id
                  : undefined,
              narrative: selected.result.ai_narrative,
              dimensionScores: dimensionScores as [string, { mean?: number; band?: string }][],
              dimensionNameMap,
              recommendations,
              permissionLevel,
              isCoachView: coachContentActive,
              ptpContextTab,
              otherAssessments: assessments.filter(a => a.result.id !== effectiveSelected?.result.id),
            };
            if (ptpNarrativeStatus === "pending" || ptpNarrativeStatus === "generating") {
              return (
                <section>
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-lg flex items-center gap-2">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Preparing your report
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2 text-sm text-muted-foreground">
                      <p>
                        We're generating your personalised narrative sections in the background. This usually takes 30–90 seconds.
                      </p>
                      <p>You can leave this page and come back — it will continue.</p>
                    </CardContent>
                  </Card>
                </section>
              );
            }
            if (ptpNarrativeStatus === "failed") {
              return (
                <section>
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-lg flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4 text-destructive" />
                        Report generation incomplete
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <p className="text-sm text-muted-foreground">
                        Some narrative sections failed to generate. You can continue — any missing sections will fill in automatically when you open them — or retry the full pipeline.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="default"
                          size="sm"
                          onClick={async () => {
                            try {
                              const { error } = await supabase.functions.invoke(
                                "retry-ptp-narratives",
                                { body: { assessment_result_id: effectiveSelected.result.id } },
                              );
                              if (error) {
                                toast({
                                  title: "Retry failed",
                                  description: error.message ?? "Please try again.",
                                  variant: "destructive",
                                });
                                return;
                              }
                              refetchPtpNarrativeStatus();
                            } catch (e) {
                              toast({
                                title: "Retry failed",
                                description: e instanceof Error ? e.message : "Please try again.",
                                variant: "destructive",
                              });
                            }
                          }}
                        >
                          <RefreshCw className="h-3 w-3 mr-1" /> Retry generation
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                </section>
              );
            }
            return (
              <ReportHighlightProvider
                assessmentResultId={effectiveSelected.result.id}
                contextTab={ptpContextTab ?? 'single'}
                enabled={allowHighlighting}
              >
              <PTPNarrativeProvider {...ptpNarrativeProps}>
                <PTPReportProgressOverlay />
                {allowHighlighting && (
                  <div style={{ display: "flex", gap: 10, alignItems: "flex-start",
                    background: "rgba(0,109,119,0.06)", border: "1px solid rgba(0,109,119,0.25)",
                    borderRadius: 10, padding: "10px 14px", margin: "0 0 16px",
                    fontSize: 14, lineHeight: 1.55, color: "#021F36" }}>
                    <Highlighter size={16} style={{ color: "#006D77", marginTop: 2, flexShrink: 0 }} />
                    <span>Tip: select any text in this report to highlight it, and add a comment to anything you want to remember or discuss. Your highlights and notes are saved to your view.</span>
                  </div>
                )}
                <section id="ptp-section-profile-overview">
                  <PTPProfileOverviewSection {...ptpNarrativeProps} />
                </section>
                <section id="ptp-section-dimension-highlights">
                  <PTPDimensionHighlightsSection {...ptpNarrativeProps} />
                </section>
                <section id="ptp-section-driving-facets">
                  <DrivingFacetScores
                    assessmentId={effectiveSelected.result.assessment_id}
                    additionalAssessmentId={ptpContextTab === 'combined' && !isBothAssessment && hasPtpTabs ? ptpPersonalResults[0]?.result.assessment_id : undefined}
                    contextFilter={isBothAssessment && ptpContextTab !== 'combined' ? ptpContextTab as 'professional' | 'personal' : undefined}
                  />
                </section>
                <section id="ptp-section-facet-insights">
                  <PTPFacetInsightsElevatedSection {...ptpNarrativeProps} />
                </section>
                <section>
                  <PTPFacetInsightsSuppressedSection {...ptpNarrativeProps} />
                </section>
                <section>
                  <PTPCrossAssessmentSection {...ptpNarrativeProps} />
                </section>
                {recommendations.length > 0 && canTakeAssessments && (
                  <section>
                    <Card>
                      <CardHeader>
                        <CardTitle className="text-lg">Cross-Instrument Recommendations</CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-3">
                        <p className="text-sm text-muted-foreground">
                          Based on your results, we suggest exploring:
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {recommendations.map((triggerId) => (
                            <Button
                              key={triggerId}
                              variant="outline"
                              size="sm"
                              onClick={() => navigate(`/assessment?instrument=${triggerId}`)}
                            >
                              {triggerId} <ArrowRight className="ml-1 h-3 w-3" />
                            </Button>
                          ))}
                        </div>
                      </CardContent>
                    </Card>
                  </section>
                )}
                <section id="ptp-section-full-facets">
                  <PTPFullFacetCharts
                    assessmentId={effectiveSelected.result.assessment_id}
                    additionalAssessmentId={ptpContextTab === 'combined' && !isBothAssessment && hasPtpTabs ? ptpPersonalResults[0]?.result.assessment_id : undefined}
                    contextFilter={isBothAssessment && ptpContextTab !== 'combined' ? ptpContextTab as 'professional' | 'personal' : undefined}
                    ptpContextTab={ptpContextTab}
                  />
                </section>
                <section id="ptp-section-responses">
                  <PTPAssessmentResponsesSection {...ptpNarrativeProps} />
                </section>
              </PTPNarrativeProvider>
              </ReportHighlightProvider>
            );
          })()}

          {/* SECTION 4 - Non-PTP path */}
          {!effectiveSelected?.isPTP && (
          <section>
            {isNAI ? (
              <NAINarrativeSections
                assessmentResultId={selected.result.id}
                assessmentId={selected.result.assessment_id}
                dimensionScores={dimensionScores as [string, { mean?: number; band?: string }][]}
                dimensionNameMap={dimensionNameMap}
                isCoachView={coachContentActive}
                permissionLevel={permissionLevel}
                otherAssessments={assessments.filter(a => a.result.id !== selected?.result.id)}
              />
            ) : (
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">
                    Your Profile Interpretation
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {isCoachView && permissionLevel === 'score_summary' ? (
                    <p className="text-sm text-muted-foreground">
                      The client has limited practitioner access to scores only.
                    </p>
                  ) : selected.result.ai_narrative ? (
                    <>
                      <div className="max-w-none text-foreground text-sm">
                        <NarrativeRenderer text={selected.result.ai_narrative} />
                      </div>
                      {selected.result.ai_version && (
                        <p className="text-xs text-gray-500 mt-4">
                          Generated with {selected.result.ai_version}
                        </p>
                      )}
                    </>
                  ) : pollingNarrative ? (
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      Your personalized interpretation is being generated. This
                      takes about 30 seconds.
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      No narrative available for this assessment.
                    </p>
                  )}
                </CardContent>
              </Card>
            )}
          </section>
          )}

          </>)}

          {/* Export PDF Modal (lifted out of !isAIRSA so AIRSA can also trigger it) */}
          <ExportPdfModal
            open={exportModalOpen}
            onOpenChange={setExportModalOpen}
            instrumentType={
              isAIRSA ? "AIRSA"
              : isNAI ? "NAI"
              : (effectiveSelected?.isPTP ? "PTP" : "OTHER")
            }
            isCoachView={coachViewActive}
            onExportPtp={handlePdfExport}
            onExportNai={handleNaiPdfExport}
            onExportAirsa={handleAirsaPdfExport}
          />
            </>
          )}
        </>
      )}

      {!isCoachView && selected && !selected.isAwaitingSupervisor && (
        <div className="fixed bottom-24 right-6 z-40 flex flex-col items-end gap-2">
          {chatOpen && canUseChat && (
            <div className="w-80 sm:w-96 h-[480px] bg-background border border-border rounded-2xl shadow-2xl flex flex-col overflow-hidden">
              {/* Chat header */}
              <div className="bg-primary px-4 py-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <img src="/brain-icon.png" alt="" className="h-4 w-4" />
                  <span className="text-sm font-semibold text-primary-foreground">Ask AI</span>
                </div>
                <button onClick={async () => {
                  setChatOpen(false);
                  if (chatSessionId) {
                    await supabase.rpc('close_chat_session', { p_session_id: chatSessionId });
                    setChatSessionId(null);
                  }
                }} className="text-primary-foreground/70 hover:text-primary-foreground">
                  <X className="h-4 w-4" />
                </button>
              </div>
              {/* Context note */}
              <div className="px-3 py-2 bg-muted/50 border-b border-border">
                <p className="text-xs text-muted-foreground">
                  Chatting about your <strong>{selected.instrument_name}</strong> results.{' '}
                  <button onClick={() => navigate('/ai-chat')} className="text-primary underline">Multi-assessment chat →</button>
                </p>
              </div>
              {/* Messages */}
              <div className="flex-1 overflow-y-auto p-3 space-y-3">
                {chatMessages.length === 0 && (
                  <div className="text-center text-xs text-muted-foreground mt-8 space-y-1">
                    <img src="/brain-icon.png" alt="" className="h-8 w-8 mx-auto opacity-30" />
                    <p>Ask me anything about your {selected.instrument_name} results.</p>
                  </div>
                )}
                {chatMessages.map((msg, i) => (
                  <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-[85%] rounded-xl px-3 py-2 text-sm ${msg.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground'}`}>
                      {msg.role === 'assistant' ? (
                        <div className="space-y-1">
                          {msg.content.split('\n').map((line, li) => {
                            const t = line.trim();
                            if (!t) return null;
                            if (t.startsWith('### ')) return <p key={li} className="font-semibold text-primary">{renderInlineMarkdown(t.replace(/^###\s*/, ''))}</p>;
                            if (t.startsWith('## ')) return <p key={li} className="font-semibold text-primary">{renderInlineMarkdown(t.replace(/^##\s*/, ''))}</p>;
                            if (t.startsWith('# ')) return <p key={li} className="font-semibold text-primary">{renderInlineMarkdown(t.replace(/^#\s*/, ''))}</p>;
                            const bulletMatch = t.match(/^[-*]\s+(.+)$/);
                            if (bulletMatch) return (
                              <div key={li} className="flex items-start gap-1.5">
                                <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-foreground/50 shrink-0" />
                                <span>{renderInlineMarkdown(bulletMatch[1])}</span>
                              </div>
                            );
                            return <p key={li}>{renderInlineMarkdown(t)}</p>;
                          })}
                        </div>
                      ) : renderInlineMarkdown(msg.content)}
                    </div>
                  </div>
                ))}
                {chatLoading && (
                  <div className="flex justify-start">
                    <div className="bg-muted rounded-xl px-3 py-2 text-sm text-muted-foreground flex items-center gap-1">
                      <div className="w-1.5 h-1.5 rounded-full bg-muted-foreground animate-bounce" style={{animationDelay:'0ms'}} />
                      <div className="w-1.5 h-1.5 rounded-full bg-muted-foreground animate-bounce" style={{animationDelay:'150ms'}} />
                      <div className="w-1.5 h-1.5 rounded-full bg-muted-foreground animate-bounce" style={{animationDelay:'300ms'}} />
                    </div>
                  </div>
                )}
              </div>
              {/* Input */}
              <div className="p-3 border-t border-border flex gap-2">
                <input
                  className="flex-1 text-sm rounded-lg border border-border bg-background px-3 py-2 focus:outline-none focus:ring-1 focus:ring-primary"
                  placeholder="Ask about your results..."
                  value={chatInput}
                  onChange={e => setChatInput(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && !e.shiftKey && sendChatMessage()}
                />
                <button
                  onClick={sendChatMessage}
                  disabled={!chatInput.trim() || chatLoading}
                  className="bg-primary text-primary-foreground rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50 hover:bg-primary/90"
                >
                  Send
                </button>
              </div>
            </div>
          )}

          {/* Bubble toggle button */}
          <button
            onClick={() => {
              if (!canUseChat) {
                setShowChatUpgradeDialog(true);
              } else {
                setChatOpen(prev => !prev);
              }
            }}
            className="flex items-center gap-2 bg-primary text-primary-foreground rounded-full px-4 py-3 shadow-lg hover:bg-primary/90 transition-all"
          >
            <img src="/brain-icon.png" alt="" className="h-5 w-5" />
            <span className="text-sm font-semibold">Ask AI</span>
          </button>

          {/* Upgrade dialog for non-subscribers */}
          <AlertDialog open={showChatUpgradeDialog} onOpenChange={setShowChatUpgradeDialog}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{purchasesEnabled() ? "Subscription Required" : "AI chat"}</AlertDialogTitle>
                <AlertDialogDescription>
                  {purchasesEnabled()
                    ? "AI chat requires an active subscription. Upgrade to Base or higher to start chatting about your results."
                    : "This isn't included in your account yet."}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter className="flex flex-col items-center gap-2 sm:flex-col">
                {purchasesEnabled() && (
                  <>
                    <AlertDialogAction onClick={() => { setShowChatUpgradeDialog(false); navigate('/pricing'); }}>
                      Upgrade to Premium
                    </AlertDialogAction>
                    <p className="text-xs text-muted-foreground text-center">Base plan also includes AI chat.</p>
                  </>
                )}
                <AlertDialogCancel>{purchasesEnabled() ? "Cancel" : "Close"}</AlertDialogCancel>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      )}
    </div>
  );
}

// --- Sub-components ---

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="text-lg font-semibold text-foreground mt-1">{value}</p>
      </CardContent>
    </Card>
  );
}

function NarrativeRenderer({ text }: { text: string }) {
  const lines = text.split("\n");
  const elements: React.ReactNode[] = [];
  let paragraphBuffer: string[] = [];
  let key = 0;

  const flushParagraph = () => {
    if (paragraphBuffer.length === 0) return;
    elements.push(
      <p key={key++} className="mb-4 leading-relaxed text-foreground">
        {paragraphBuffer.map((line, j) => (
          <span key={j}>
            {j > 0 && <br />}
            {renderInlineMarkdown(line)}
          </span>
        ))}
      </p>
    );
    paragraphBuffer = [];
  };

  for (const raw of lines) {
    const line = raw;
    const trimmed = line.trim();

    // Empty line → flush paragraph
    if (trimmed === "") {
      flushParagraph();
      continue;
    }

    // ## Heading
    if (trimmed.startsWith("## ")) {
      flushParagraph();
      elements.push(
        <h3
          key={key++}
          className="text-lg font-bold mt-8 mb-3 pb-1 border-b"
          style={{ color: "hsl(var(--primary))", borderColor: "hsl(var(--primary) / 0.2)" }}
        >
          {renderInlineMarkdown(trimmed.replace(/^##\s*/, ""))}
        </h3>
      );
      continue;
    }

    // ### Subheading (facet name etc.)
    if (trimmed.startsWith("### ")) {
      flushParagraph();
      elements.push(
        <h4
          key={key++}
          className="text-base font-semibold mt-8 mb-2 pt-4 border-t border-border/40 first:border-t-0 first:pt-0 first:mt-5"
          style={{ color: "hsl(var(--primary))" }}
        >
          {renderInlineMarkdown(trimmed.replace(/^###\s*/, ""))}
        </h4>
      );
      continue;
    }

    // Labeled subsection: "Impact on Self:" / "Impact on Others:"
    const labelMatch = trimmed.match(/^\*\*(.+?:)\*\*$/);
    if (labelMatch) {
      flushParagraph();
      const labelText = labelMatch[1];
      const isImpactOnOthers = /impact on others/i.test(labelText);
      elements.push(
        <p key={key++} className={`text-sm font-semibold text-muted-foreground mb-3 uppercase tracking-wide ${isImpactOnOthers ? "mt-5" : "mt-2"}`}>
          {labelText}
        </p>
      );
      continue;
    }

    // Bullet lines: - text, * text, or emoji-prefixed (✅ ❌)
    const bulletMatch = trimmed.match(/^[-*]\s+(.+)$/);
    const emojiMatch = trimmed.match(/^(✅|❌)\s*(.+)$/);

    if (bulletMatch || emojiMatch) {
      flushParagraph();
      const content = bulletMatch ? bulletMatch[1] : trimmed;
      elements.push(
        <div key={key++} className="flex items-start gap-2 mb-3 ml-2">
          {bulletMatch && !emojiMatch && (
            <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-primary shrink-0" />
          )}
          <span className="text-foreground leading-relaxed">
            {renderInlineMarkdown(content)}
          </span>
        </div>
      );
      continue;
    }

    // Regular text → accumulate into paragraph
    paragraphBuffer.push(trimmed);
  }

  flushParagraph();

  return <div className="space-y-0">{elements}</div>;
}

function renderInlineMarkdown(text: string): React.ReactNode {
  // Strip heading markers (# ## ###) at start of line
  const stripped = text.replace(/^#{1,3}\s+/, '');

  // Split on **bold**, *italic*, and `code` markers
  const parts = stripped.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g);

  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i} className="font-semibold">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('*') && part.endsWith('*') && !part.startsWith('**')) {
      return <em key={i}>{part.slice(1, -1)}</em>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={i} className="bg-muted px-1 py-0.5 rounded text-xs font-mono">{part.slice(1, -1)}</code>;
    }
    return part;
  });
}

function PTPDomainCards({
  dimensions,
  dimensionNameMap,
  ranges,
}: {
  dimensions: [string, DimensionScore][];
  dimensionNameMap: Map<string, string>;
  ranges: Record<string, { low: number; high: number }>;
}) {
  const getBand = (score: number) => {
    if (score >= 70) return "High";
    if (score >= 40) return "Moderate";
    return "Low";
  };

  const textColorFor = (hex: string) => {
    const c = hex.replace('#', '');
    const r = parseInt(c.slice(0, 2), 16) / 255;
    const g = parseInt(c.slice(2, 4), 16) / 255;
    const b = parseInt(c.slice(4, 6), 16) / 255;
    const lin = (v: number) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    return L > 0.5 ? '#021F36' : '#FFFFFF';
  };

  return (
    <div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
      {dimensions.map(([dimId, score]) => {
        const mean = Math.round(score.mean ?? score.level_mean ?? 0);
        const color = PTP_DIMENSION_COLORS[dimId] ?? "#021F36";
        const txt = textColorFor(color);
        const name = dimensionNameMap.get(dimId) ?? PTP_DIMENSION_NAMES[dimId] ?? formatDimensionName(dimId);
        const band = getBand(mean);
        return (
          <div
            key={dimId}
            style={{
              background: color,
              border: "1px solid var(--border-1)",
              borderRadius: "var(--r-md)",
              padding: "var(--s-4)",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              textAlign: "center",
              gap: "var(--s-2)",
              boxShadow: "var(--shadow-sm)",
            }}
          >
            <p
              style={{
                fontFamily: "var(--font-display)",
                fontSize: 13,
                fontWeight: 600,
                color: txt,
                lineHeight: 1.2,
                margin: 0,
              }}
            >
              {name}
            </p>
            <p
              style={{
                fontFamily: "var(--font-display)",
                fontSize: 30,
                fontWeight: 700,
                color: txt,
                margin: 0,
                lineHeight: 1,
              }}
            >
              {mean}
            </p>
            <span
              style={{
                fontFamily: "var(--font-primary)",
                fontSize: 11,
                fontWeight: 600,
                padding: "2px 10px",
                borderRadius: "var(--r-pill)",
                backgroundColor: txt,
                color,
              }}
            >
              {band}
            </span>
            {ranges[dimId] && (
              <p style={{ fontSize: 11, color: txt, opacity: 0.85, margin: 0 }}>
                Lowest {ranges[dimId].low} · Highest {ranges[dimId].high}
              </p>
            )}
          </div>
        );
      })}
      </div>
      <p style={{ fontSize: 11, color: "var(--fg-3)", marginTop: 8, textAlign: "center" }}>
        Score ranges: <strong>Low</strong> 0–39 · <strong>Moderate</strong> 40–69 · <strong>High</strong> 70–100
      </p>
    </div>
  );
}

function NAIDomainCards({
  dimensions,
  dimensionNameMap,
}: {
  dimensions: [string, DimensionScore][];
  dimensionNameMap: Map<string, string>;
}) {
  const getBand = (score: number) => {
    if (score >= 70) return "High";
    if (score >= 40) return "Moderate";
    return "Low";
  };

  const NAI_NAMES: Record<string, string> = {
    "DIM-NAI-01": "Certainty",
    "DIM-NAI-02": "Agency",
    "DIM-NAI-03": "Fairness",
    "DIM-NAI-04": "Ego Stability",
    "DIM-NAI-05": "Saturation Threshold",
  };

  return (
    <div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
      {dimensions.map(([dimId, score]) => {
        const mean = Math.round(score.mean ?? score.level_mean ?? 0);
        const color = NAI_DIMENSION_COLORS[dimId] ?? "#021F36";
        const pastel = NAI_DIMENSION_PASTEL[dimId] ?? "#F9F7F1";
        const name = dimensionNameMap.get(dimId) ?? NAI_NAMES[dimId] ?? formatDimensionName(dimId);
        const band = getBand(mean);
        return (
          <div
            key={dimId}
            className="rounded-xl p-4 flex flex-col items-center text-center space-y-2 border"
            style={{ backgroundColor: pastel, borderColor: color + "40" }}
          >
            <div
              className="w-3 h-3 rounded-full"
              style={{ backgroundColor: color }}
            />
            <p className="text-sm font-semibold text-foreground leading-tight">{name}</p>
            <p
              className="text-3xl font-bold"
              style={{ color }}
            >
              {mean}
            </p>
            <span
              className="text-xs font-medium px-2 py-0.5 rounded-full"
              style={{ backgroundColor: color + "20", color }}
            >
              {band}
            </span>
          </div>
        );
      })}
      </div>
      <p style={{ fontSize: 11, color: "var(--fg-3)", marginTop: 8, textAlign: "center" }}>
        Score ranges: <strong>Low</strong> 0–39 · <strong>Moderate</strong> 40–69 · <strong>High</strong> 70–100
      </p>
    </div>
  );
}

function formatDimensionName(id: string): string {
  return id
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

interface AirsaAwaitingViewProps {
  selected: AssessmentWithResult;
  isCoachView: boolean;
  onRefetch: () => void;
  actionLoading: boolean;
  setActionLoading: (v: boolean) => void;
  showReleaseDialog: boolean;
  setShowReleaseDialog: (v: boolean) => void;
  showRerateDialog: boolean;
  setShowRerateDialog: (v: boolean) => void;
  toast: ReturnType<typeof useToast>["toast"];
  navigate: ReturnType<typeof useNavigate>;
}

function AirsaAwaitingView({
  selected,
  isCoachView,
  onRefetch,
  actionLoading,
  setActionLoading,
  showReleaseDialog,
  setShowReleaseDialog,
  showRerateDialog,
  setShowRerateDialog,
  toast,
  navigate,
}: AirsaAwaitingViewProps) {
  const completedAt = new Date(selected.completed_at!);
  const daysSinceComplete = (Date.now() - completedAt.getTime()) / (24 * 60 * 60 * 1000);
  const releaseAvailableDate = new Date(completedAt.getTime() + 14 * 24 * 60 * 60 * 1000);
  const pairedStatus = selected.pairedManager?.status ?? null;
  const hasPairedManager = !!selected.pairedManager;
  const within14 = daysSinceComplete < 14;
  const beyond90 = daysSinceComplete >= 90 && pairedStatus !== "completed";
  const reminderCount = selected.pairedManager?.reminder_count ?? 0;

  const handleSendReminder = async () => {
    setActionLoading(true);
    const { error: rpcError } = await supabase.rpc("airsa_send_reminder" as any, {
      p_self_assessment_id: selected.result.assessment_id,
    });
    if (rpcError) {
      setActionLoading(false);
      toast({ title: "Cannot send reminder", description: rpcError.message, variant: "destructive" });
      return;
    }
    const { error: fnError } = await supabase.functions.invoke("airsa-supervisor-reminder", {
      body: { manager_assessment_id: selected.pairedManager!.id },
    });
    setActionLoading(false);
    if (fnError) {
      toast({
        title: "Email send failed",
        description: "Reminder logged but email send failed. Please try again later.",
        variant: "destructive",
      });
      return;
    }
    toast({ title: "Reminder sent" });
    onRefetch();
  };

  const handleReleaseConfirm = async () => {
    setShowReleaseDialog(false);
    setActionLoading(true);
    const { error: rpcError } = await supabase.rpc("airsa_release_self_only" as any, {
      p_self_assessment_id: selected.result.assessment_id,
    });
    if (rpcError) {
      setActionLoading(false);
      toast({ title: "Cannot release report", description: rpcError.message, variant: "destructive" });
      return;
    }
    const { error: scoresError } = await supabase.functions.invoke("calculate-scores", {
      body: { assessment_id: selected.result.assessment_id },
    });
    setActionLoading(false);
    if (scoresError) {
      toast({
        title: "Report processing failed",
        description: "Your release was recorded but report generation failed. Try refreshing in a few minutes, or contact support if it persists.",
        variant: "destructive",
      });
      return;
    }
    toast({ title: "Self-only report released" });
    onRefetch();
  };

  const performRerate = async () => {
    setActionLoading(true);
    const { error } = await supabase.rpc("airsa_request_rerate" as any, {
      p_self_assessment_id: selected.result.assessment_id,
    });
    setActionLoading(false);
    if (error) {
      toast({ title: "Cannot re-take", description: error.message, variant: "destructive" });
      return;
    }
    navigate("/assessment?instrument=INST-003&autostart=true");
  };

  const handleRerateClick = () => {
    if (pairedStatus === "in_progress") {
      setShowRerateDialog(true);
    } else {
      performRerate();
    }
  };

  return (
    <>
      {/* Block 1: AIRSA overview */}
      <section>
        <div
          style={{
            background: "var(--bw-white)",
            border: "1px solid var(--border-1)",
            borderLeft: "4px solid var(--bw-navy)",
            borderRadius: "var(--r-md)",
            padding: "var(--s-6)",
            boxShadow: "var(--shadow-sm)",
            fontFamily: "var(--font-primary)",
          }}
        >
          <h3
            style={{
              fontFamily: "var(--font-display)",
              fontSize: 18,
              fontWeight: 600,
              color: "var(--fg-1)",
              margin: 0,
              marginBottom: "var(--s-4)",
              letterSpacing: "-0.01em",
            }}
          >
            Reading your AIRSA
          </h3>
          <div style={{ fontSize: 14, lineHeight: 1.65, color: "var(--fg-2)" }}>
            <p style={{ margin: 0, marginBottom: "var(--s-3)" }}>
              The AI Readiness Skills Assessment measures how prepared you are to work effectively alongside AI tools in your role. It covers 24 specific skills across 8 domains, and rates each one on a three-level readiness scale.
            </p>
            <p style={{ margin: 0, marginBottom: "var(--s-2)", fontWeight: 600, color: "var(--fg-1)" }}>
              The three readiness levels
            </p>
            <ul style={{ margin: 0, marginBottom: "var(--s-3)", paddingLeft: 20 }}>
              <li><strong style={{ fontWeight: 600, color: "var(--fg-1)" }}>Foundational</strong> — early awareness; you recognize the skill but don't yet apply it consistently.</li>
              <li><strong style={{ fontWeight: 600, color: "var(--fg-1)" }}>Proficient</strong> — you apply the skill independently across familiar situations.</li>
              <li><strong style={{ fontWeight: 600, color: "var(--fg-1)" }}>Advanced</strong> — you use the skill fluently and adapt it to new situations.</li>
            </ul>
            <p style={{ margin: 0, marginBottom: "var(--s-2)", fontWeight: 600, color: "var(--fg-1)" }}>
              How to read this report
            </p>
            <p style={{ margin: 0, marginBottom: "var(--s-3)" }}>
              Your AIRSA pairs your self-rating with your manager's rating of the same skills. The two ratings rarely match exactly, and that's the point. Where they line up, you have shared ground to build on. Where they differ, you have information you couldn't get from either rating alone.
            </p>
            <p style={{ margin: 0, marginBottom: "var(--s-3)" }}>
              You'll see your manager's readiness level for each of the 24 skills, not their specific response to each question. Both views use the same three-level scale.
            </p>
            <p style={{ margin: 0, marginBottom: "var(--s-2)" }}>Three patterns matter most:</p>
            <ul style={{ margin: 0, marginBottom: "var(--s-3)", paddingLeft: 20 }}>
              <li><strong style={{ fontWeight: 600, color: "var(--fg-1)" }}>Confirmed strengths</strong> — both rate Advanced. Skills you can lean on and lend to others.</li>
              <li><strong style={{ fontWeight: 600, color: "var(--fg-1)" }}>Blind spots</strong> — you rate yourself higher than your manager does. Worth investigating before they become gaps in visible work.</li>
              <li><strong style={{ fontWeight: 600, color: "var(--fg-1)" }}>Underestimates</strong> — your manager rates you higher than you rate yourself. Often a sign you're underweighting capability you've already built.</li>
            </ul>
            <p style={{ margin: 0 }}>
              This report is the same view your manager sees. It's designed for the two of you to discuss together.
            </p>
          </div>
        </div>
      </section>

      {/* Block 2: Waiting status card */}
      <section>
        <div
          style={{
            background: "var(--bw-white)",
            border: "1px solid var(--border-1)",
            borderLeft: "4px solid var(--bw-amber)",
            borderRadius: "var(--r-md)",
            padding: "var(--s-5)",
            boxShadow: "var(--shadow-sm)",
          }}
        >
          <h3
            style={{
              fontFamily: "var(--font-display)",
              fontSize: 16,
              fontWeight: 600,
              color: "var(--fg-1)",
              margin: 0,
              marginBottom: "var(--s-3)",
            }}
          >
            Waiting on your supervisor
          </h3>
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--s-2)" }}>
            <p style={{ fontSize: 14, lineHeight: 1.6, color: "var(--fg-2)", margin: 0 }}>
              You completed your AIRSA on {format(completedAt, "MMMM d, yyyy")}. Your supervisor was emailed and asked to complete their rating.
            </p>
            {pairedStatus === "pending" && (
              <p style={{ fontSize: 14, lineHeight: 1.6, color: "var(--fg-2)", margin: 0 }}>
                They haven't started yet.
              </p>
            )}
            {pairedStatus === "in_progress" && (
              <p style={{ fontSize: 14, lineHeight: 1.6, color: "var(--fg-2)", margin: 0 }}>
                They've started but haven't finished.
              </p>
            )}
            {reminderCount > 0 && (
              <p style={{ fontSize: 14, lineHeight: 1.6, color: "var(--fg-2)", margin: 0 }}>
                {reminderCount} reminder{reminderCount === 1 ? "" : "s"} sent.
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Block 3: Action buttons (not in practitioner view) */}
      {!isCoachView && (
        <section style={{ display: "flex", flexDirection: "column", gap: "var(--s-3)" }}>
          {!hasPairedManager ? (
            <>
              <div style={{ display: "flex", gap: "var(--s-3)", flexWrap: "wrap" }}>
                <Button disabled>Send reminder to supervisor</Button>
                <Button disabled variant="outline">Release self-only report</Button>
              </div>
              <p style={{ fontSize: 12, color: "var(--fg-3)", margin: 0 }}>
                Your supervisor relationship is in an unexpected state. Contact your administrator.
              </p>
            </>
          ) : within14 ? (
            <>
              <div style={{ display: "flex", gap: "var(--s-3)", flexWrap: "wrap" }}>
                <Button disabled>Send reminder to supervisor</Button>
                <Button disabled variant="outline">Release self-only report</Button>
              </div>
              <p style={{ fontSize: 12, color: "var(--fg-3)", margin: 0 }}>
                Reminders can be sent starting {format(releaseAvailableDate, "MMM d")}.
              </p>
              <p style={{ fontSize: 12, color: "var(--fg-3)", margin: 0 }}>
                Self-only release becomes available {format(releaseAvailableDate, "MMM d")} if your supervisor hasn't completed by then.
              </p>
            </>
          ) : (
            <>
              <div style={{ display: "flex", gap: "var(--s-3)", flexWrap: "wrap" }}>
                <Button onClick={handleSendReminder} disabled={actionLoading}>
                  Send reminder to supervisor
                </Button>
                <Button variant="outline" onClick={() => setShowReleaseDialog(true)} disabled={actionLoading}>
                  Release self-only report
                </Button>
                {beyond90 && (
                  <Button variant="outline" onClick={handleRerateClick} disabled={actionLoading}>
                    Re-take AIRSA
                  </Button>
                )}
              </div>
            </>
          )}

          <AlertDialog open={showReleaseDialog} onOpenChange={setShowReleaseDialog}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Release self-only report?</AlertDialogTitle>
                <AlertDialogDescription>
                  Release your AIRSA without your supervisor's rating? You can still get a combined view if your supervisor completes their rating later.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={handleReleaseConfirm}>Continue</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <AlertDialog open={showRerateDialog} onOpenChange={setShowRerateDialog}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Re-take AIRSA?</AlertDialogTitle>
                <AlertDialogDescription>
                  Your supervisor has started but not finished their rating. Re-taking AIRSA will discard their in-progress rating and start a fresh cycle.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={() => { setShowRerateDialog(false); performRerate(); }}>Continue</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </section>
      )}
    </>
  );
}
