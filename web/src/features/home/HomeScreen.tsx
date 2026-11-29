import { useId, useMemo, useState, type FormEvent } from "react";
import { BUILTIN_BOARDS, loadRecentBoards } from "../../lib/boards";
import { boardExists } from "../../lib/boardRepo";
import { DEFAULT_BOARD_ID } from "../../lib/format";
import "./home.css";

interface HomeScreenProps {
  isOnline: boolean;
}

const DEMO_HREF = `?board=${DEFAULT_BOARD_ID}&demo=1`;

/** Accepts a full board link (…?board=oak-street-4f2a), a porchlight:// link, or a bare code. */
export function parseBoardInput(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  let candidate = text;
  try {
    const url = new URL(text);
    if (url.protocol === "porchlight:") {
      candidate = url.pathname.replace(/^\/+/, "") || url.hostname;
      if (url.hostname === "board") candidate = url.pathname.replace(/^\/+/, "");
    } else {
      candidate = url.searchParams.get("board") ?? "";
    }
  } catch {
    const m = text.match(/[?&]board=([^&#\s]+)/);
    if (m) candidate = decodeURIComponent(m[1]);
  }
  const cleaned = candidate
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || null;
}

export function HomeScreen({ isOnline }: HomeScreenProps) {
  const inputId = useId();
  const [code, setCode] = useState("");
  const [checking, setChecking] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  const builtinIds = useMemo(() => new Set(BUILTIN_BOARDS.map((b) => b.id)), []);
  const recent = useMemo(
    () => loadRecentBoards().filter((b) => !builtinIds.has(b.id)),
    [builtinIds],
  );

  async function handleJoin(event: FormEvent) {
    event.preventDefault();
    const boardId = parseBoardInput(code);
    if (!boardId) {
      setJoinError("Paste the board link a neighbor sent you, or type its code.");
      return;
    }
    setChecking(true);
    setJoinError(null);
    const exists = await boardExists(boardId, !isOnline);
    setChecking(false);
    if (exists === false) {
      setJoinError(`No board with the code "${boardId}". Check the link, or start a board for your street.`);
      return;
    }
    window.location.search = `?board=${encodeURIComponent(boardId)}`;
  }

  return (
    <div className="home-shell">
      <main className="home" id="main-board" tabIndex={-1}>
        <header className="home-brand">
          <svg className="home-brand__mark" viewBox="176 276 672 472" aria-hidden="true">
            <polygon points="176,588 512,276 848,588 848,678 512,366 176,678" fill="currentColor" />
            <rect x="412" y="548" width="200" height="200" fill="var(--lamp)" />
          </svg>
          <span className="home-brand__word">Porchlight</span>
        </header>

        <h1 className="home-title">A neighborhood board that keeps working when the network doesn't.</h1>
        <p className="home-lede">
          Neighbors post what they need or can share, in their own words. Each phone sorts notes on its own,
          passes them phone to phone when there is no signal, and syncs when the signal comes back.
        </p>

        {!isOnline && (
          <p className="home-note" role="status">
            No signal right now. Boards you have opened before still work. Starting or joining a new board needs a
            connection once.
          </p>
        )}

        {recent.length > 0 && (
          <section className="home-section" aria-labelledby={`${inputId}-recent`}>
            <h2 className="home-section__title" id={`${inputId}-recent`}>
              Your boards
            </h2>
            <ul className="home-boards" role="list">
              {recent.map((b) => (
                <li key={b.id}>
                  <a className="home-board-row" href={`?board=${encodeURIComponent(b.id)}`}>
                    <span className="home-board-row__name">{b.name}</span>
                    <span className="home-board-row__id">{b.id}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="home-section" aria-labelledby={`${inputId}-start`}>
          <h2 className="home-section__title" id={`${inputId}-start`}>
            Start a board for your street
          </h2>
          <p className="home-section__body">
            Find your street on the map. Porchlight saves the streets and buildings around it to this device, so the
            board works with no signal. Then share the link with neighbors.
          </p>
          <a className="btn-primary home-cta" href="?create=1">
            Start a board
          </a>
        </section>

        <section className="home-section" aria-labelledby={`${inputId}-join`}>
          <h2 className="home-section__title" id={`${inputId}-join`}>
            Join a neighbor's board
          </h2>
          <form className="home-join" onSubmit={(e) => void handleJoin(e)} noValidate>
            <label className="home-join__label" htmlFor={inputId}>
              Board link or code
            </label>
            <div className="home-join__row">
              <input
                id={inputId}
                className="home-join__input"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  if (joinError) setJoinError(null);
                }}
                placeholder="oak-street-4f2a"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                aria-describedby={joinError ? `${inputId}-err` : undefined}
                aria-invalid={joinError ? true : undefined}
              />
              <button type="submit" className="btn-secondary home-join__btn" disabled={checking}>
                {checking ? "Checking…" : "Open board"}
              </button>
            </div>
            {joinError && (
              <p className="home-join__error" id={`${inputId}-err`} role="alert">
                {joinError}
              </p>
            )}
          </form>
        </section>

        <section className="home-demo" aria-labelledby={`${inputId}-demo`}>
          <span className="home-demo__tag">Demo</span>
          <h2 className="home-section__title" id={`${inputId}-demo`}>
            See it on a sample board first
          </h2>
          <p className="home-section__body">
            Swannanoa, North Carolina, after flooding cut off roads. The board is filled with sample notes from made-up
            neighbors, so you can try sorting, carrying notes phone to phone, and the walking round without touching a
            real neighborhood.
          </p>
          <a className="btn-secondary home-cta" href={DEMO_HREF}>
            Open the Swannanoa demo
          </a>
        </section>

        <footer className="home-foot">
          Works on iPhone and in Chrome. Open source, Apache-2.0.
        </footer>
      </main>
    </div>
  );
}
