import { useEffect, useState } from "react";

export interface StatusBannersProps {
  isOffline: boolean;
  simulatedOffline: boolean;
  errorMessage: string | null;
  onDismissError: () => void;
}

export function StatusBanners({
  isOffline,
  simulatedOffline,
  errorMessage,
  onDismissError,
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

  return (
    <>
      <div aria-live="polite" aria-atomic="true">
        {isOffline && (
          <div className="offline-banner">
            <div className="offline-banner__inner">
              No signal{simulatedOffline ? " (simulated)" : ""}. You can still post. Notes are
              saved on this phone and sent when signal returns.
            </div>
          </div>
        )}

        {!isOffline && showReconnected && (
          <div className="reconnected-line">
            <div className="reconnected-line__inner">Back online. Sending saved notes…</div>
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
