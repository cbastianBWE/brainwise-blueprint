// The one place that knows whether BrainWise is running as a website or inside
// the iOS / Android app. Everything app-only goes through these helpers, so the
// website keeps behaving exactly as it did before the app existed.
import { Capacitor } from "@capacitor/core";
import { toast } from "sonner";

const WEB_ORIGIN = "https://brainwiseenterprises.com";

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

/**
 * Origin for links that leave this screen: emailed, copied, shared, or handed to
 * Supabase. Inside the app window.location.origin is an internal address that
 * means nothing to anyone else.
 */
export function publicOrigin(): string {
  return isNativeApp() ? WEB_ORIGIN : window.location.origin;
}

/** Path for a link that belongs to BrainWise, or null for anything else. */
export function internalPath(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url, window.location.origin);
    if (parsed.origin !== window.location.origin && parsed.origin !== publicOrigin()) return null;
    return parsed.pathname + parsed.search + parsed.hash;
  } catch {
    return null;
  }
}

/** Apple and Google restrict how digital purchases are sold, so the app sells nothing. */
export function purchasesEnabled(): boolean {
  return !isNativeApp();
}

export const PAID_ORDERS_NOTE = "Paid orders aren't available in the app.";

/** Every redirect to a checkout or billing page goes through here. */
export function goToCheckout(url: string): void {
  if (!purchasesEnabled()) {
    toast.info("This isn't available in the app.");
    return;
  }
  window.location.href = url;
}

/** The "you've used your coaching runs" message. No upgrade prompt in the app. */
export function toastCoachingRunsUsed(): void {
  if (!purchasesEnabled()) {
    toast.error("You've used your coaching runs.");
    return;
  }
  toast.error("You've used your coaching runs.", {
    description: "Upgrade for more.",
    action: { label: "Upgrade", onClick: () => (window.location.href = "/pricing") },
  });
}

export function openExternal(url: string): void {
  if (!isNativeApp()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  void import("@capacitor/browser")
    .then(({ Browser }) => Browser.open({ url }))
    .catch(() => toast.error("Couldn't open that link."));
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Download on the web. In the app, write the file and open the share sheet. */
export async function saveFile(blob: Blob, filename: string): Promise<void> {
  if (!isNativeApp()) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }

  let uri: string;
  try {
    const { Filesystem, Directory } = await import("@capacitor/filesystem");
    const written = await Filesystem.writeFile({
      path: filename.replace(/[\\/:*?"<>|]+/g, "-"),
      data: await blobToBase64(blob),
      directory: Directory.Cache,
    });
    uri = written.uri;
  } catch {
    toast.error("Couldn't save that file. Please try again.");
    return;
  }
  try {
    const { Share } = await import("@capacitor/share");
    await Share.share({ files: [uri] });
  } catch (e) {
    // Closing the share sheet rejects too, and that is not an error.
    if (!/cancel/i.test(e instanceof Error ? e.message : String(e))) {
      toast.error("Couldn't open the share options. Please try again.");
    }
  }
}

/** jsPDF's own save on the web, the share sheet in the app. */
export async function savePdf(
  doc: { save: (name: string) => unknown; output: (type: "blob") => Blob },
  filename: string,
): Promise<void> {
  if (isNativeApp()) await saveFile(doc.output("blob"), filename);
  else doc.save(filename);
}
