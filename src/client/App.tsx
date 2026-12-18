import { useEffect, useState } from "react";
import { ReceiverAdminView } from "./pages/ReceiverAdminView";
import { SenderMobileView } from "./pages/SenderMobileView";

function inferInitialMode(): "receiver" | "sender" {
  if (typeof window === "undefined") {
    return "sender";
  }
  const host = window.location.hostname.toLowerCase();
  const isLocal =
    host === "localhost" || host === "127.0.0.1" || host === "::1";
  const isPreview = window.location.pathname.startsWith("/sender");
  return isLocal && !isPreview ? "receiver" : "sender";
}

export function App() {
  const [mode, setMode] = useState<"receiver" | "sender">(inferInitialMode);

  useEffect(() => {
    const isPreview = window.location.pathname.startsWith("/sender");
    const url = isPreview
      ? "/api/client-mode?preview=sender"
      : "/api/client-mode";
    void fetch(url)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { mode?: "receiver" | "sender" } | null) => {
        if (data?.mode === "receiver" || data?.mode === "sender") {
          setMode(data.mode);
        }
      })
      .catch(() => undefined);
  }, []);

  return mode === "receiver" ? <ReceiverAdminView /> : <SenderMobileView />;
}
