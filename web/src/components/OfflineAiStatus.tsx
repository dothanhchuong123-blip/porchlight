import { useOfflineAiDiagnostics } from "../lib/offlineAiDiagnostics";
import type { OnDeviceAiController } from "../lib/useOnDeviceAi";

export interface OfflineAiStatusProps {
  ai: OnDeviceAiController;
  size?: "footer" | "dialog" | "card" | "banner";
  onDismiss?: () => void;
}

/**
 * Offline sorting status & Chrome on-device model setup card.
 * Explains the benefit, download size/duration, real progress, and exact missing
 * requirements when the browser or hardware cannot sort offline.
 */
export function OfflineAiStatus({ ai, size = "card", onDismiss }: OfflineAiStatusProps) {
  const { status, progress, error, startDownload } = ai;
  const diagnostics = useOfflineAiDiagnostics(status);
  const pct = progress === null ? null : Math.min(100, Math.max(0, Math.round(progress * 100)));
  const isDownloading = status === "downloading";
  const isBanner = size === "banner";

  if (size === "footer") {
    // Kept compact when explicitly requested, while pointing clearly to plain status.
    let shortLine = "Checking offline sorting…";
    if (error) shortLine = "Offline sorting setup didn't finish. Open Menu to try again.";
    else if (status === "available") shortLine = "Offline sorting is ready on this computer.";
    else if (status === "downloadable") shortLine = "Offline sorting isn't set up yet.";
    else if (status === "downloading") {
      shortLine = pct !== null ? `Downloading offline sorting… ${pct}%` : "Downloading offline sorting…";
    } else if (status === "unavailable" || status === "unsupported") {
      shortLine = "Cloud sorting when online · notes save offline";
    }
    return (
      <div className="ai-inline">
        <div className="ai-inline__row">
          <span>{shortLine}</span>
          {!error && status === "downloadable" && (
            <button type="button" className="btn-text ai-inline__btn" onClick={() => void startDownload()}>
              Download offline sorting
            </button>
          )}
        </div>
      </div>
    );
  }

  let statusHeadline = "Checking whether this computer can sort notes offline…";
  let detailLines: string[] = [];

  if (error) {
    statusHeadline = "Setup didn't finish.";
    detailLines = [diagnostics.requirementsNote, diagnostics.fallbackNote];
  } else if (status === "available") {
    statusHeadline = "On — notes can be sorted right on this computer with no signal.";
  } else if (status === "downloadable") {
    statusHeadline =
      "Ready to set up — one-time download (~1.5–4 GB, requires 22 GB free disk space).";
    detailLines = ["Usually takes several minutes and starts only when you click below."];
  } else if (status === "downloading") {
    statusHeadline =
      pct !== null
        ? `Downloading offline sorting… ${pct}%`
        : "Downloading offline sorting…";
    detailLines = ["You can keep using the board while the one-time download finishes."];
  } else if (status === "unavailable" || status === "unsupported") {
    statusHeadline = "This device can't run offline sorting in the browser.";
    detailLines = [...diagnostics.missingRequirements, diagnostics.fallbackNote];
  }

  return (
    <section
      className={`offline-ai-card${isBanner ? " offline-ai-card--banner" : ""}`}
      data-status={status ?? "checking"}
      aria-label="Offline sorting"
    >
      <div className="offline-ai-card__head">
        <div className="offline-ai-card__titles">
          <h2 className="offline-ai-card__title">Offline sorting</h2>
          <p className="offline-ai-card__benefit">
            Sorts notes on this computer, even with no signal.
          </p>
        </div>
        {isBanner && onDismiss && (
          <button type="button" className="btn-text offline-ai-card__dismiss" onClick={onDismiss}>
            Not now
          </button>
        )}
      </div>

      <p className="offline-ai-card__status">{statusHeadline}</p>

      {detailLines.length > 0 && (
        <ul className="offline-ai-card__reasons" role="list">
          {detailLines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}

      {!error && isDownloading && (
        <div className="offline-ai-card__progress">
          <div
            className="progress-rule"
            role="progressbar"
            aria-label="Offline sorting download progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct ?? undefined}
          >
            <div
              className={`progress-rule__fill ${progress === null || progress === 0 ? "is-indeterminate" : ""}`}
              style={{ width: pct ? `${pct}%` : undefined }}
            />
          </div>
          <span className="offline-ai-card__pct">
            {pct !== null ? `${pct}%` : "Starting…"}
          </span>
        </div>
      )}

      <div className="offline-ai-card__actions">
        {!error && status === "downloadable" && (
          <button
            type="button"
            className="btn-secondary offline-ai-card__btn"
            onClick={() => void startDownload()}
          >
            Download offline sorting
          </button>
        )}

        {!error && isDownloading && progress === null && (
          <button
            type="button"
            className="btn-text"
            onClick={() => void startDownload()}
          >
            Check progress
          </button>
        )}

        {error && (
          <button
            type="button"
            className="btn-secondary offline-ai-card__btn"
            onClick={() => void startDownload()}
          >
            Try download again
          </button>
        )}
      </div>
    </section>
  );
}
