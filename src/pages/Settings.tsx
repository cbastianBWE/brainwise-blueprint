import { useEffect, useState, useCallback } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Loader2, User, Globe, Bell, Trash2, ShieldCheck, Plus, Copy, Check } from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useQueryClient } from "@tanstack/react-query";
import { useMfaRequired, useMfaSatisfied } from "@/hooks/useMfaStatus";
import { callIdentityMutation } from "@/lib/identityMutation";
import { useTrustedDevices, useRevokeTrustedDevice } from "@/hooks/useTrustedDevices";

interface MfaFactor {
  id: string;
  friendly_name?: string;
  factor_type: string;
  status: string;
  created_at: string;
}

function MfaSection({ userId }: { userId: string }) {
  const queryClient = useQueryClient();
  const { data: mfaRequired } = useMfaRequired(userId);
  const { data: mfaSatisfied } = useMfaSatisfied(userId);
  const [factors, setFactors] = useState<MfaFactor[]>([]);
  const [loadingFactors, setLoadingFactors] = useState(true);
  const [enrolling, setEnrolling] = useState(false);
  const [enrollFactorId, setEnrollFactorId] = useState<string | null>(null);
  const [qrSvg, setQrSvg] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showAddedNotice, setShowAddedNotice] = useState(false);

  const refreshFactors = useCallback(async () => {
    setLoadingFactors(true);
    try {
      const { data, error } = await supabase.auth.mfa.listFactors();
      if (error) throw error;
      const verified = (data?.totp ?? []).filter((f) => f.status === "verified");
      setFactors(verified as MfaFactor[]);
    } catch {
      // ignore
    } finally {
      setLoadingFactors(false);
    }
  }, []);

  useEffect(() => {
    refreshFactors();
  }, [refreshFactors]);

  const startEnroll = async () => {
    setEnrolling(true);
    try {
      const result = await callIdentityMutation({ action: 'mfa_enroll' });
      if (!result.ok) throw new Error(result.error ?? 'Failed to start enrollment');
      setEnrollFactorId(result.data.factor_id);
      setQrSvg(result.data.qr_code);
      setSecret(result.data.secret);
    } catch (err: any) {
      toast.error(err?.message || "Failed to start enrollment");
      setEnrolling(false);
    }
  };

  const cancelEnroll = async () => {
    if (enrollFactorId) {
      try {
        await callIdentityMutation({ action: 'mfa_unenroll', factor_id: enrollFactorId });
      } catch {
        // ignore
      }
    }
    setEnrollFactorId(null);
    setQrSvg(null);
    setSecret(null);
    setCode("");
    setEnrolling(false);
  };

  const verifyEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enrollFactorId) return;
    setVerifying(true);
    try {
      const { data: ch, error: chErr } = await supabase.auth.mfa.challenge({ factorId: enrollFactorId });
      if (chErr) throw chErr;
      const { error: vErr } = await supabase.auth.mfa.verify({
        factorId: enrollFactorId,
        challengeId: ch.id,
        code: code.trim(),
      });
      if (vErr) throw vErr;
      const wasFirst = factors.length === 0;
      toast.success("Authenticator added");
      setEnrollFactorId(null);
      setQrSvg(null);
      setSecret(null);
      setCode("");
      setEnrolling(false);
      if (wasFirst) setShowAddedNotice(true);
      await queryClient.invalidateQueries({ queryKey: ["mfa-satisfied", userId] });
      await refreshFactors();
    } catch (err: any) {
      toast.error(err?.message || "Verification failed");
    } finally {
      setVerifying(false);
    }
  };

  const unenroll = async (factorId: string) => {
    try {
      const result = await callIdentityMutation({ action: 'mfa_unenroll', factor_id: factorId });
      if (!result.ok) throw new Error(result.error ?? 'Failed to remove authenticator');
      toast.success("Authenticator removed");
      if (mfaRequired && factors.length <= 1) {
        toast.warning("Your organization requires MFA — you'll need to set it up again to continue.");
      }
      await queryClient.invalidateQueries({ queryKey: ["mfa-satisfied", userId] });
      await refreshFactors();
    } catch (err: any) {
      toast.error(err?.message || "Failed to remove authenticator");
    }
  };

  const copySecret = async () => {
    if (!secret) return;
    await navigator.clipboard.writeText(secret);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  // Required + not satisfied = show banner instead
  if (mfaRequired === true && mfaSatisfied === false) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <ShieldCheck className="h-5 w-5" /> Two-Factor Authentication
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="rounded-md border border-primary/30 bg-primary/5 p-4 text-sm">
            Two-factor setup required.{" "}
            <Link to="/mfa-enrollment" className="text-primary underline font-medium">
              Set up now
            </Link>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <ShieldCheck className="h-5 w-5" /> Two-Factor Authentication
        </CardTitle>
        <CardDescription>
          Add an authenticator app for an extra layer of security.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {showAddedNotice && (
          <div className="rounded-md border border-primary/30 bg-primary/5 p-3 text-sm">
            Your next login will require a code from your authenticator app.
          </div>
        )}

        {loadingFactors ? (
          <div className="flex items-center text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading...
          </div>
        ) : factors.length === 0 ? (
          <p className="text-sm text-muted-foreground">No authenticators enrolled.</p>
        ) : (
          <div className="space-y-2">
            {factors.map((f) => (
              <div
                key={f.id}
                className="flex items-center justify-between border rounded-md p-3"
              >
                <div className="text-sm">
                  <div className="font-medium">{f.friendly_name || "Authenticator app"}</div>
                  <div className="text-xs text-muted-foreground">
                    Enrolled {new Date(f.created_at).toLocaleDateString()}
                  </div>
                </div>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button variant="outline" size="sm">Unenroll</Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Remove this authenticator?</AlertDialogTitle>
                      <AlertDialogDescription>
                        Are you sure? You will need to enroll again to access MFA-required features.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction onClick={() => unenroll(f.id)}>
                        Remove
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            ))}
          </div>
        )}

        {!enrolling && !enrollFactorId && (
          <Button variant="outline" onClick={startEnroll}>
            <Plus className="h-4 w-4 mr-2" /> Add authenticator app
          </Button>
        )}

        {enrollFactorId && qrSvg && (
          <div className="space-y-3 border rounded-md p-4">
            <div className="flex justify-center bg-white p-4 rounded-md border">
              <div dangerouslySetInnerHTML={{ __html: qrSvg }} />
            </div>
            {secret && (
              <div className="space-y-1">
                <Label className="text-xs">Or enter this secret manually</Label>
                <div className="flex gap-2">
                  <Input value={secret} readOnly className="font-mono text-xs" />
                  <Button type="button" size="icon" variant="outline" onClick={copySecret}>
                    {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  </Button>
                </div>
              </div>
            )}
            <form onSubmit={verifyEnroll} className="space-y-2">
              <Label htmlFor="mfa-enroll-code">6-digit code</Label>
              <Input
                id="mfa-enroll-code"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                placeholder="123456"
              />
              <div className="flex gap-2">
                <Button type="submit" disabled={verifying || code.length !== 6}>
                  {verifying ? "Verifying..." : "Verify and enable"}
                </Button>
                <Button type="button" variant="ghost" onClick={cancelEnroll}>
                  Cancel
                </Button>
              </div>
            </form>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function TrustedDevicesCard({ userId }: { userId: string }) {
  const { data: devices } = useTrustedDevices(userId);
  const revoke = useRevokeTrustedDevice();

  if (!devices || devices.length === 0) return null;

  const fmt = (d: string | null) => (d ? new Date(d).toLocaleDateString() : "never");

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <ShieldCheck className="h-5 w-5" /> Trusted devices
        </CardTitle>
        <CardDescription>
          Browsers where you can skip the two-factor code. Revoke any you don't recognize.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="space-y-2">
          {devices.map((d) => (
            <div key={d.id} className="flex items-center justify-between border rounded-md p-3">
              <div className="text-sm">
                <div className="font-medium flex items-center gap-2">
                  {d.label || "This browser"}
                  {d.impersonation_trusted_at && (
                    <Badge variant="secondary" className="text-xs">Impersonation</Badge>
                  )}
                </div>
                <div className="text-xs text-muted-foreground">
                  Added {fmt(d.created_at)} · Last used {fmt(d.last_used_at)}
                </div>
              </div>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" size="sm">Revoke</Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Revoke this trusted device?</AlertDialogTitle>
                    <AlertDialogDescription>
                      The next sign-in from that browser will require a verification code.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={() => revoke.mutate(d.id)}>
                      Revoke
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}



const timezones = [
  "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles",
  "America/Anchorage", "Pacific/Honolulu", "Europe/London", "Europe/Paris",
  "Europe/Berlin", "Asia/Tokyo", "Asia/Shanghai", "Asia/Kolkata",
  "Australia/Sydney", "Pacific/Auckland",
];

const dateFormats = ["MM/DD/YYYY", "DD/MM/YYYY", "YYYY-MM-DD"];

const formatAccountType = (t: string | null) => {
  const map: Record<string, string> = {
    individual: "Individual",
    practitioner: "Practitioner",
    admin: "Admin",
    brainwise_super_admin: "Super Admin",
    corporate_employee: "Corporate Employee",
  };
  return map[t ?? ""] ?? t ?? "Unknown";
};

export default function SettingsPage() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [savedField, setSavedField] = useState<string | null>(null);

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [accountType, setAccountType] = useState<string | null>(null);
  const [timezone, setTimezone] = useState("America/New_York");
  const [dateFormat, setDateFormat] = useState("MM/DD/YYYY");

  const showSaved = useCallback((field: string) => {
    setSavedField(field);
    setTimeout(() => setSavedField(null), 2000);
  }, []);

  useEffect(() => {
    if (!user) return;
    (async () => {
      const { data, error } = await supabase
        .from("users")
        .select("full_name, email, account_type, timezone, date_format")
        .eq("id", user.id)
        .single();
      if (error) {
        toast.error("Failed to load settings");
        setLoading(false);
        return;
      }
      setFullName(data.full_name ?? "");
      setEmail(data.email);
      setAccountType(data.account_type);
      setTimezone(data.timezone ?? "America/New_York");
      setDateFormat(data.date_format ?? "MM/DD/YYYY");
      setLoading(false);
    })();
  }, [user]);

  const saveName = async () => {
    const { error } = await supabase.from("users").update({ full_name: fullName }).eq("id", user!.id);
    if (error) { toast.error("Failed to save name"); return; }
    showSaved("name");
  };

  const saveEmail = async () => {
    const result = await callIdentityMutation({ action: 'update_email', new_email: email });
    if (!result.ok) { toast.error(result.error ?? 'Failed to update email'); return; }
    toast.success("Confirmation email sent to your new address");
    showSaved("email");
  };

  const changePassword = async () => {
    const { error } = await supabase.auth.resetPasswordForEmail(email);
    if (error) { toast.error(error.message); return; }
    toast.success("Password reset email sent");
  };

  const savePreference = async (field: "timezone" | "date_format", value: string) => {
    if (field === "timezone") setTimezone(value);
    else setDateFormat(value);
    const updatePayload = field === "timezone" ? { timezone: value } : { date_format: value };
    const { error } = await supabase.from("users").update(updatePayload).eq("id", user!.id);
    if (error) { toast.error("Failed to save preference"); return; }
    showSaved(field);
  };


  const deleteAccount = async () => {
    try {
      const { error } = await supabase.functions.invoke('delete-account');
      if (error) throw error;
      await signOut();
      navigate('/');
    } catch (err) {
      toast.error('Failed to delete account. Please try again.');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const SavedBadge = ({ field }: { field: string }) =>
    savedField === field ? <Badge variant="secondary" className="ml-2 text-xs">Saved</Badge> : null;

  return (
    <div className="max-w-2xl mx-auto space-y-6 p-4 md:p-6">
      <h1 className="text-2xl font-bold">General Settings</h1>

      {/* Profile */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <User className="h-5 w-5" /> Profile
          </CardTitle>
          <CardDescription>Manage your personal information</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center">
              <Label htmlFor="fullName">Full Name</Label>
              <SavedBadge field="name" />
            </div>
            <div className="flex gap-2">
              <Input id="fullName" value={fullName} onChange={(e) => setFullName(e.target.value)} />
              <Button size="sm" onClick={saveName}>Save</Button>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center">
              <Label htmlFor="email">Email</Label>
              <SavedBadge field="email" />
            </div>
            <div className="flex gap-2">
              <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              <Button size="sm" onClick={saveEmail}>Save</Button>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <Button variant="outline" size="sm" onClick={changePassword}>Change Password</Button>
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              Account Type: <Badge variant="outline">{formatAccountType(accountType)}</Badge>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* MFA */}
      {user && <MfaSection userId={user.id} />}
      {user && <TrustedDevicesCard userId={user.id} />}

      {/* Preferences */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Globe className="h-5 w-5" /> Preferences
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center">
              <Label>Timezone</Label>
              <SavedBadge field="timezone" />
            </div>
            <Select value={timezone} onValueChange={(v) => savePreference("timezone", v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {timezones.map((tz) => (
                  <SelectItem key={tz} value={tz}>{tz.replace(/_/g, " ")}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <div className="flex items-center">
              <Label>Date Format</Label>
              <SavedBadge field="date_format" />
            </div>
            <Select value={dateFormat} onValueChange={(v) => savePreference("date_format", v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {dateFormats.map((f) => (
                  <SelectItem key={f} value={f}>{f}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Label>Language</Label>
              <Badge variant="secondary" className="text-xs">Coming Soon</Badge>
            </div>
            <Select disabled value="en">
              <SelectTrigger><SelectValue placeholder="English (Default)" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="en">English (Default)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* Notifications */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Bell className="h-5 w-5" /> Notifications
          </CardTitle>
          <CardDescription>
            Manage which notifications you receive and how.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" onClick={() => navigate('/settings/notifications')}>
            Manage notifications
          </Button>
        </CardContent>
      </Card>

      {/* Account */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg text-destructive">
            <Trash2 className="h-5 w-5" /> Account
          </CardTitle>
        </CardHeader>
        <CardContent>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="destructive">Delete Account</Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete your account?</AlertDialogTitle>
                <AlertDialogDescription asChild>
                  <div className="space-y-2">
                    <p>Your account is locked right away and any subscription is cancelled.</p>
                    <p>You have 90 days to change your mind. Sign in during that time to restore your account. After that, your personal details, assessments, chats and coaching work are erased and cannot be recovered.</p>
                    <p>We keep payment records and proof of consent. Reports you share with other people stay available to them without your name. If your account belongs to an organization, it keeps your scores without your name.</p>
                  </div>
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  onClick={deleteAccount}
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                >
                  Delete Account
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </CardContent>
      </Card>
    </div>
  );
}
