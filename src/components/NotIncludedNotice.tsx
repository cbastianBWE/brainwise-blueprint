import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";

/** Neutral stand-in for prices and purchase buttons, which the phone app does not show. */
export default function NotIncludedNotice({ showBack = false }: { showBack?: boolean }) {
  const navigate = useNavigate();
  const text = <p className="text-sm text-muted-foreground">This isn't included in your account yet.</p>;
  if (!showBack) return text;
  return (
    <div className="max-w-md mx-auto py-12 px-4 text-center space-y-4">
      {text}
      <Button onClick={() => navigate("/dashboard", { replace: true })}>Back to dashboard</Button>
    </div>
  );
}
