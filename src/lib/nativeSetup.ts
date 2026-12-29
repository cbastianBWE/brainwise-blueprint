// Runs once when the phone app starts. Does nothing on the website.
import { isNativeApp } from "@/lib/platform";
import { SystemBars, SystemBarsStyle } from "@capacitor/core";

// Screens the app opens on. Going back from one leaves the app instead of
// returning to the start screen, which would only redirect here again.
const HOME_PATHS = [
  "/", "/login", "/dashboard", "/onboarding", "/coach/clients", "/admin/users", "/super-admin/members",
];

const OPEN_LAYER =
  '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [data-radix-popper-content-wrapper]';

export function handleBackButton(canGoBack: boolean, minimize: () => void): void {
  if (document.querySelector(OPEN_LAYER)) {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    return;
  }
  if (!canGoBack || HOME_PATHS.includes(window.location.pathname)) minimize();
  else window.history.back();
}

export function setupNativeApp(): void {
  if (!isNativeApp()) return;
  document.documentElement.classList.add("native-app");
  // Let the page draw behind the notch and home bar; index.css pads for them.
  document
    .querySelector('meta[name="viewport"]')
    ?.setAttribute("content", "width=device-width, initial-scale=1.0, viewport-fit=cover");
  // "Dark" means a dark background, so the clock and battery icons are light.
  void SystemBars.setStyle({ style: SystemBarsStyle.Dark }).catch(() => {});
  void import("@capacitor/app")
    .then(({ App }) =>
      App.addListener("backButton", ({ canGoBack }) =>
        handleBackButton(canGoBack, () => void App.minimizeApp()),
      ),
    )
    .catch(() => {});
}
