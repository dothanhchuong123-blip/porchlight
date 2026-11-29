import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { createMapBoard } from "../../lib/boardRepo";
import {
  buildBoardId,
  geocodeAddress,
  reverseGeocodePlace,
} from "../../lib/geocoder";
import { fetchOverpassMap, MAP_RADIUS_M, processOverpassData, type LatLng } from "../../lib/mapdata";

export interface CreateBoardProps {
  isOnline: boolean;
  authorUid: string | null;
  returnBoardId: string | null;
}

export function CreateBoard({ isOnline, authorUid, returnBoardId }: CreateBoardProps) {
  const addressInputId = useId();
  const boardNameInputId = useId();

  const [step, setStep] = useState<"locate" | "name">("locate");
  const [addressQuery, setAddressQuery] = useState("");
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);

  const [center, setCenter] = useState<LatLng | null>(null);
  const [placeLabel, setPlaceLabel] = useState<string>("");
  const [boardName, setBoardName] = useState<string>("");
  const [boardSuffix] = useState<string>(() =>
    Math.random().toString(36).slice(2, 6).replace(/[^a-z0-9]/g, "0").padEnd(4, "0"),
  );

  const [creating, setCreating] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const fetchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, []);

  const boardId = useMemo(
    () => buildBoardId(boardName || "neighborhood", boardSuffix),
    [boardName, boardSuffix],
  );

  function handleUseMyLocation() {
    setLocateError(null);
    if (!isOnline) {
      setLocateError("Creating a board needs signal once. After that the map works offline.");
      return;
    }
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocateError("This browser doesn't share location. Try typing an address below.");
      return;
    }

    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const coords: LatLng = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        const suggested = await reverseGeocodePlace(coords.lat, coords.lng);
        setCenter(coords);
        setPlaceLabel(`${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`);
        setBoardName(suggested);
        setLocating(false);
        setStep("name");
      },
      (err) => {
        setLocating(false);
        if (err.code === 1) {
          setLocateError("Location wasn't shared. Type a street and town below instead.");
        } else {
          setLocateError("Couldn't get your location. Type a street and town below.");
        }
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  }

  async function handleAddressSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLocateError(null);
    if (!isOnline) {
      setLocateError("Creating a board needs signal once. After that the map works offline.");
      return;
    }

    setLocating(true);
    try {
      const found = await geocodeAddress(addressQuery);
      setCenter({ lat: found.lat, lng: found.lng });
      setPlaceLabel(found.displayName);
      setBoardName(found.suggestedName);
      setStep("name");
    } catch (err) {
      setLocateError(
        err instanceof Error ? err.message : "Couldn't find that address. Try a street and town.",
      );
    } finally {
      setLocating(false);
    }
  }

  async function handleCreateBoard(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!center) return;
    setCreateError(null);

    const cleanName = boardName.trim();
    if (!cleanName) {
      setCreateError("Give this board a short name first.");
      return;
    }
    if (!isOnline) {
      setCreateError("Creating a board needs signal once. After that the map works offline.");
      return;
    }
    if (!authorUid) {
      setCreateError("Still connecting. Try again in a moment.");
      return;
    }

    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    setCreating(true);
    setProgressText("Downloading streets and buildings…");
    try {
      let fetchRadiusM = MAP_RADIUS_M;
      let osm;
      try {
        osm = await fetchOverpassMap(center, fetchRadiusM, controller.signal, {
          onProgress: (msg) => setProgressText(msg),
        });
      } catch (firstErr) {
        if (controller.signal.aborted) throw firstErr;
        fetchRadiusM = 400;
        setProgressText("Dense area or busy server — trying a closer 400 m view…");
        osm = await fetchOverpassMap(center, fetchRadiusM, controller.signal, {
          onProgress: (msg) => setProgressText(msg),
        });
      }

      const buildingEstimate = osm.elements.filter(
        (el) => el.type === "way" && Boolean(el.tags?.building),
      ).length;
      setProgressText(
        buildingEstimate > 0
          ? `Drawing ${buildingEstimate} buildings…`
          : "Drawing local streets…",
      );

      const processed = processOverpassData(osm, center, fetchRadiusM);
      setProgressText("Saving the map to the board…");

      await createMapBoard({
        boardId,
        name: cleanName.slice(0, 80),
        area: cleanName.slice(0, 80),
        center,
        radiusM: processed.radiusM,
        uid: authorUid,
        encoded: processed.encoded,
        streetNames: processed.streetNames,
        osmFetchedAt: Date.now(),
      });

      window.location.assign(`?board=${encodeURIComponent(boardId)}`);
    } catch (err) {
      if (controller.signal.aborted) {
        setProgressText(null);
        setCreating(false);
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      setCreateError(
        msg.includes("Overpass") || msg.includes("timed out")
          ? "OpenStreetMap didn't respond right now. Try again in a moment."
          : "Couldn't save the board right now. Check your signal and try again.",
      );
      setProgressText(null);
      setCreating(false);
    }
  }

  return (
    <div className="create-board-shell">
      <header className="app-header">
        <div className="app-header__inner">

          <div className="app-header__row">
            <h1 className="app-header__title">Start a neighborhood board</h1>
            <a
              href={returnBoardId ? `?board=${encodeURIComponent(returnBoardId)}` : "/"}
              className="btn-text btn-text--muted"
            >
              {returnBoardId ? "Back to board" : "Back"}
            </a>
          </div>
        </div>
      </header>

      <main className="create-board-main">
        {!isOnline && (
          <div className="offline-banner" role="status">
            <div className="offline-banner__inner">
              Creating a board needs signal once. After that the map works offline.
            </div>
          </div>
        )}

        {step === "locate" && (
          <section className="create-board-step" aria-label="Locate neighborhood">
            <h2 className="create-board-title">Where is your neighborhood?</h2>
            <p className="field-hint">
              We'll download the real streets and house footprints from OpenStreetMap so neighbors
              can see where help is needed even without cell signal.
            </p>

            <button
              type="button"
              className="btn-primary"
              disabled={locating}
              onClick={handleUseMyLocation}
            >
              {locating ? "Checking location…" : "Use my location"}
            </button>

            <div className="create-board-divider">or</div>

            <form className="compose-stack" onSubmit={(e) => void handleAddressSubmit(e)} noValidate>
              <label className="field-group" htmlFor={addressInputId}>
                <span className="field-label">Address or town</span>
                <input
                  id={addressInputId}
                  type="text"
                  value={addressQuery}
                  onChange={(e) => {
                    setAddressQuery(e.target.value);
                    if (locateError) setLocateError(null);
                  }}
                  placeholder="e.g. Black Mountain, NC or 100 Whitson Ave, Swannanoa"
                  disabled={locating}
                />
              </label>

              {locateError && (
                <p className="field-error" role="alert">
                  {locateError}
                </p>
              )}

              <button type="submit" className="btn-primary" disabled={locating}>
                {locating ? "Looking up…" : "Find neighborhood"}
              </button>
            </form>
          </section>
        )}

        {step === "name" && (
          <section className="create-board-step" aria-label="Name the board">
            <h2 className="create-board-title">Name the board</h2>
            {placeLabel && <p className="field-hint">{placeLabel}</p>}

            <form className="compose-stack" onSubmit={(e) => void handleCreateBoard(e)} noValidate>
              <label className="field-group" htmlFor={boardNameInputId}>
                <span className="field-label">Board name</span>
                <input
                  id={boardNameInputId}
                  type="text"
                  maxLength={80}
                  value={boardName}
                  onChange={(e) => {
                    setBoardName(e.target.value);
                    if (createError) setCreateError(null);
                  }}
                  disabled={creating}
                />
              </label>

              <p className="create-board-slug">Board ID: {boardId}</p>
              <p className="field-hint">
                Streets and buildings within 600 m. About 1 MB, once.
              </p>

              {progressText && (
                <div className="create-board-progress" role="status" aria-live="polite">
                  <span>{progressText}</span>
                  <div className="progress-rule">
                    <div className="progress-rule__fill is-indeterminate" />
                  </div>
                </div>
              )}

              {createError && (
                <div className="field-error" role="alert">
                  {createError}
                </div>
              )}

              <div className="compose-actions">
                <button type="submit" className="btn-primary" disabled={creating}>
                  {createError ? "Try again" : creating ? "Creating…" : "Create board"}
                </button>
                <button
                  type="button"
                  className="btn-text"
                  disabled={creating}
                  onClick={() => {
                    fetchAbortRef.current?.abort();
                    setCreateError(null);
                    setProgressText(null);
                    setStep("locate");
                  }}
                >
                  Change location
                </button>
              </div>
            </form>
          </section>
        )}
      </main>
    </div>
  );
}
