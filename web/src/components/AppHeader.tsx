export interface AppHeaderProps {
  boardName: string;
  postCount: number;
  isOffline: boolean;
  isConnecting?: boolean;
  isLoading?: boolean;
  simulatedOffline: boolean;
  carryCount?: number;
  onOpenCarry?: () => void;
  onOpenLedger?: () => void;
  onOpenMenu?: () => void;
}

export function AppHeader({
  boardName,
  postCount,
  isOffline,
  isConnecting = false,
  isLoading = false,
  simulatedOffline,
  carryCount,
  onOpenCarry,
  onOpenLedger,
  onOpenMenu,
}: AppHeaderProps) {
  let connectionText = `Up to date · ${postCount} ${postCount === 1 ? "notice" : "notices"}`;
  let connectionClass = "app-header__conn app-header__conn--go";

  if (simulatedOffline) {
    connectionText = "No signal · demo";
    connectionClass = "app-header__conn app-header__conn--today";
  } else if (isOffline) {
    connectionText = "No signal · saving notes";
    connectionClass = "app-header__conn app-header__conn--today";
  } else if (isConnecting || (isLoading && postCount === 0)) {
    connectionText = postCount > 0
      ? `Connecting… · ${postCount} ${postCount === 1 ? "notice" : "notices"}`
      : "Connecting…";
    connectionClass = "app-header__conn";
  }

  return (
    <header className="app-header">
      <div className="app-header__inner">
        <div className="app-header__top">
          <span className="app-header__product">Porchlight</span>
          {(onOpenMenu || onOpenCarry || onOpenLedger) && (
            <div className="app-header__actions">
              {onOpenCarry && (
                <button
                  type="button"
                  className="app-header__link"
                  onClick={onOpenCarry}
                >
                  Carry{typeof carryCount === "number" ? ` · ${carryCount}` : ""}
                </button>
              )}
              {onOpenLedger && (
                <button
                  type="button"
                  className="app-header__link"
                  onClick={onOpenLedger}
                >
                  Ledger
                </button>
              )}
              {onOpenMenu && (
                <button
                  type="button"
                  className="app-header__link"
                  aria-label={`${boardName} menu`}
                  onClick={onOpenMenu}
                >
                  {boardName} · Menu
                </button>
              )}
            </div>
          )}
        </div>
        <div className="app-header__row">
          <h1 className="app-header__title">{boardName}</h1>
          <span className={connectionClass} aria-live="polite" aria-atomic="true">
            {connectionText}
          </span>
        </div>
      </div>
    </header>
  );
}
