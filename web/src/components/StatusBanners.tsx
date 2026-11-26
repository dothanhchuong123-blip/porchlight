import { useEffect, useState } from "react";

export interface StatusBannersProps {
  isOffline: boolean;
  simulatedOffline: boolean;
  errorMessage: string | null;
  onDismissError: () => void;
  showOffline?: boolean;
  pendingCount?: number;
  variant?: "paper" | "night";
}

export function StatusBanners({
  isOffline,
  simulatedOffline,
  errorMessage,
  onDismissError,
  variant = "paper",
  showOffline = true,
  pendingCount = 0,
}: StatusBannersProps) {
  const [prevOffline, setPrevOffline] = useState(isOffline);
  const [showReconnected, setShowReconnected] = useState(false);

  if (prevOffline !== isOffline) {
    setPrevOffline(isOffline);
    setShowReconnected(prevOffline && !isOffline);
  }

  useEffect(() => {
    if (!showReconnected) return;
    const timer = window.setTimeout(() => setShowReconnected(false), 3000);
    return () => window.clearTimeout(timer);
  }, [showReconnected]);

  const offlineClass =
    variant === "night" ? "offline-banner offline-banner--night" : "offline-banner";
  const reconnectedClass =
    variant === "night" ? "reconnected-line reconnected-line--night" : "reconnected-line";

  return (
    <>
      <div aria-live="polite" aria-atomic="true">
        {isOffline && showOffline && (
          <div className={offlineClass}>
            <div className="offline-banner__inner">
              No signal{simulatedOffline ? " (simulated)" : ""}. You can still post. Notes are
              saved on this phone and sent when signal returns.
            </div>
          </div>
        )}

        {!isOffline && showReconnected && (
          <div className={reconnectedClass}>
            <div className="reconnected-line__inner">
              {pendingCount > 0 ? "Back online. Sending saved notes…" : "Back online."}
            </div>
          </div>
        )}
      </div>

      {errorMessage && (
        <div className="error-banner-wrap">
          <div className="error-banner" role="alert">
            <span>{errorMessage}</span>
            <button type="button" className="btn-text" onClick={onDismissError}>
              Dismiss
            </button>
          </div>
        </div>
      )}
    </>
  );
}
