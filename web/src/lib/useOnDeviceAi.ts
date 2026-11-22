import { useCallback, useEffect, useState } from "react";
import { getOnDeviceStatus, prepareOnDeviceModel } from "./structurer";
import type { OnDeviceStatus } from "./types";

export interface OnDeviceAiController {
  status: OnDeviceStatus | null;
  progress: number | null;
  error: string | null;
  refresh: () => Promise<void>;
  startDownload: () => Promise<void>;
}

/**
 * Tracks Chrome Gemini Nano availability, polls while a download is active,
 * and allows re-attaching a progress listener to an already-running download.
 */
export function useOnDeviceAi(): OnDeviceAiController {
  const [status, setStatus] = useState<OnDeviceStatus | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const next = await getOnDeviceStatus();
    setStatus(next);
  }, []);

  useEffect(() => {
    let active = true;
    void getOnDeviceStatus().then((next) => {
      if (active) setStatus(next);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (status !== "downloading") return;
    const intervalId = window.setInterval(() => {
      void refresh();
    }, 2000);
    return () => window.clearInterval(intervalId);
  }, [status, refresh]);

  const startDownload = useCallback(async () => {
    setError(null);
    setStatus("downloading");
    setProgress(0);
    try {
      await prepareOnDeviceModel((fraction) => setProgress(fraction));
      setProgress(1);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      await refresh();
    }
  }, [refresh]);

  return { status, progress, error, refresh, startDownload };
}
