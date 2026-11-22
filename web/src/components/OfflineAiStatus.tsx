import type { OnDeviceAiController } from "../lib/useOnDeviceAi";

export interface OfflineAiStatusProps {
  ai: OnDeviceAiController;
  size?: "footer" | "dialog";
}

/** Shows offline sorting readiness and a thin progress bar during the one-time download. */
export function OfflineAiStatus({ ai, size = "footer" }: OfflineAiStatusProps) {
  const { status, progress, error, startDownload } = ai;
  const pct = progress === null ? null : Math.round(progress * 100);
  const isDownloading = status === "downloading";

  let text = "Checking offline sorting…";
  if (error) {
    text = "Setup didn't finish. Try again.";
  } else if (status === "available") {
    text = "Offline sorting is ready on this device.";
  } else if (status === "downloadable") {
    text = "Offline sorting isn't set up on this device.";
  } else if (status === "downloading") {
    text =
      pct !== null
        ? `Setting up offline sorting… ${pct}%`
        : "Setting up offline sorting…";
  } else if (status === "unavailable" || status === "unsupported") {
    text = "This device sorts notes in the cloud. Without signal, notes are saved and sorted later.";
  }

  return (
    <div className={`ai-inline ${size === "dialog" ? "ai-inline--dialog" : ""}`}>
      <div className="ai-inline__row">
        <span>{text}</span>

        {!error && status === "downloadable" && (
          <button
            type="button"
            className="btn-text ai-inline__btn"
            onClick={() => void startDownload()}
          >
            Set it up (one-time download)
          </button>
        )}

        {!error && isDownloading && progress === null && (
          <button
            type="button"
            className="btn-text ai-inline__btn"
            onClick={() => void startDownload()}
          >
            Show progress
          </button>
        )}

        {error && (
          <button
            type="button"
            className="btn-text ai-inline__btn"
            onClick={() => void startDownload()}
          >
            Try again
          </button>
        )}
      </div>

      {!error && isDownloading && (
        <div
          className="progress-rule"
          role="progressbar"
          aria-label="Offline sorting setup progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct ?? undefined}
        >
          <div
            className={`progress-rule__fill ${progress === null || progress === 0 ? "is-indeterminate" : ""}`}
            style={{ width: pct ? `${pct}%` : undefined }}
          />
        </div>
      )}
    </div>
  );
}
