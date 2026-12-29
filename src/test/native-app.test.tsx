import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const state = vi.hoisted(() => ({
  native: false,
  user: null as { id: string } | null,
  redirectByRole: vi.fn(),
  writeFile: vi.fn(async () => ({ uri: "file:///cache/x.pdf" })),
  share: vi.fn(async () => ({})),
}));
vi.mock("@capacitor/core", async (orig) => ({
  ...(await orig<typeof import("@capacitor/core")>()),
  Capacitor: { isNativePlatform: () => state.native },
}));
vi.mock("@capacitor/filesystem", () => ({ Filesystem: { writeFile: state.writeFile }, Directory: { Cache: "CACHE" } }));
vi.mock("@capacitor/share", () => ({ Share: { share: state.share } }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: state.user, loading: false }),
  useRoleRedirect: () => ({ redirectByRole: state.redirectByRole }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), info: vi.fn() } }));

import { toast } from "sonner";
import { internalPath, publicOrigin, purchasesEnabled, savePdf } from "@/lib/platform";
import { handleBackButton } from "@/lib/nativeSetup";
import { StartRoute, WebOnly } from "@/components/native/NativeRoutes";

const app = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<StartRoute><p>marketing home</p></StartRoute>} />
        <Route path="/login" element={<p>login page</p>} />
        <Route path="/about" element={<WebOnly><p>about page</p></WebOnly>} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  state.native = false;
  state.user = null;
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("on the website", () => {
  it("keeps the marketing pages, links and purchases as they were", () => {
    app("/");
    expect(screen.getByText("marketing home")).toBeTruthy();
    cleanup();
    app("/about");
    expect(screen.getByText("about page")).toBeTruthy();
    expect(publicOrigin()).toBe(window.location.origin);
    expect(purchasesEnabled()).toBe(true);
    expect(internalPath("https://brainwiseenterprises.com/help")).toBeNull();
  });

  it("saves PDFs with jsPDF's own download", async () => {
    const doc = { save: vi.fn(), output: vi.fn() };
    await savePdf(doc, "a.pdf");
    expect(doc.save).toHaveBeenCalledWith("a.pdf");
    expect(state.writeFile).not.toHaveBeenCalled();
  });
});

describe("in the phone app", () => {
  beforeEach(() => { state.native = true; });

  it("sends signed-out people from any marketing page to login", () => {
    app("/about");
    expect(screen.getByText("login page")).toBeTruthy();
  });

  it("sends signed-in people to their role's home", async () => {
    state.user = { id: "u1" };
    app("/");
    await waitFor(() => expect(state.redirectByRole).toHaveBeenCalledWith("u1"));
    expect(state.redirectByRole).toHaveBeenCalledTimes(1);
  });

  it("uses the public address in links and turns purchases off", () => {
    expect(publicOrigin()).toBe("https://brainwiseenterprises.com");
    expect(purchasesEnabled()).toBe(false);
    expect(internalPath("https://brainwiseenterprises.com/help?a=1")).toBe("/help?a=1");
    expect(internalPath("https://example.com/help")).toBeNull();
  });

  it("shares PDFs, and treats a closed share sheet as a cancel", async () => {
    const doc = { save: vi.fn(), output: () => new Blob(["x"]) };
    await savePdf(doc, "Results 1/2.pdf");
    expect(doc.save).not.toHaveBeenCalled();
    expect(state.writeFile).toHaveBeenCalledWith(expect.objectContaining({ path: "Results 1-2.pdf" }));
    expect(state.share).toHaveBeenCalledWith({ files: ["file:///cache/x.pdf"] });
    state.share.mockRejectedValueOnce(new Error("Share canceled"));
    await savePdf(doc, "b.pdf");
    expect(toast.error).not.toHaveBeenCalled();
    state.share.mockRejectedValueOnce(new Error("boom"));
    await savePdf(doc, "b.pdf");
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it("closes an open dialog before the back button leaves the screen", () => {
    const minimize = vi.fn();
    const onKey = vi.fn();
    document.addEventListener("keydown", onKey, { once: true });
    document.body.innerHTML = '<div role="dialog" data-state="open"></div>';
    handleBackButton(true, minimize);
    expect(onKey.mock.calls[0][0].key).toBe("Escape");
    expect(minimize).not.toHaveBeenCalled();
    document.body.innerHTML = "";
    handleBackButton(false, minimize);
    expect(minimize).toHaveBeenCalledTimes(1);
  });
});
