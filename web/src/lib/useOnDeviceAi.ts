import { useCallback, useEffect, useState } from "react";
import { getOnDevicePhotoStatus, getOnDeviceStatus, prepareOnDeviceModel } from "./structurer";
import type { OnDeviceStatus } from "./types";

export interface OnDeviceAiController {
  status: OnDeviceStatus | null;
  photoStatus: OnDeviceStatus | null;
  progress: number | null;
  error: string | null;
  refresh: () => Promise<void>;
  startDownload: () => Promise<void>;
}

/**
 * Tracks Chrome Gemini Nano availability (text and multimodal photo independently),
 * polls while a download is active, and allows re-attaching a progress listener.
 */
export function useOnDeviceAi(): OnDeviceAiController {
  const [status, setStatus] = useState<OnDeviceStatus | null>(null);
  const [photoStatus, setPhotoStatus] = useState<OnDeviceStatus | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [nextText, nextPhoto] = await Promise.all([
      getOnDeviceStatus(),
      getOnDevicePhotoStatus(),
    ]);
    setStatus(nextText);
    setPhotoStatus(nextPhoto);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([getOnDeviceStatus(), getOnDevicePhotoStatus()]).then(
      ([nextText, nextPhoto]) => {
        if (!active) return;
        setStatus(nextText);
        setPhotoStatus(nextPhoto);
      },
    );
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

  return { status, photoStatus, progress, error, refresh, startDownload };
}
