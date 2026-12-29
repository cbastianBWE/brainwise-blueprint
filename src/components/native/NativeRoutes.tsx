import { isNativeApp } from "@/lib/platform";
import { ReactNode, useEffect, useRef } from "react";
import { Navigate } from "react-router-dom";
import { useAuth, useRoleRedirect } from "@/hooks/useAuth";

/** First screen of the phone app: straight to work, or to the login page. */
function NativeStart() {
  const { user, loading } = useAuth();
  const { redirectByRole } = useRoleRedirect();
  const started = useRef(false);

  useEffect(() => {
    if (loading || !user || started.current) return;
    started.current = true;
    void redirectByRole(user.id);
  }, [loading, user, redirectByRole]);

  if (!loading && !user) return <Navigate to="/login" replace />;
  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
    </div>
  );
}

export function StartRoute({ children }: { children: ReactNode }) {
  return isNativeApp() ? <NativeStart /> : <>{children}</>;
}

/** Pages that only exist on the website. In the app they lead somewhere useful. */
export function WebOnly({ children, to = "/" }: { children: ReactNode; to?: string }) {
  return isNativeApp() ? <Navigate to={to} replace /> : <>{children}</>;
}
