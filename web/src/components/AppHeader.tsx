export interface AppHeaderProps {
  boardName: string;
  postCount: number;
  isOffline: boolean;
  simulatedOffline: boolean;
  onOpenMenu?: () => void;
}

export function AppHeader({
  boardName,
  postCount,
  isOffline,
  simulatedOffline,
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
  }

  return (
    <header className="app-header">
      <div className="app-header__inner">
        <div className="app-header__top">
          <span className="app-header__product">Porchlight</span>
          {onOpenMenu && (
            <div className="app-header__actions">
              <button
                type="button"
                className="app-header__link"
                aria-label={`${boardName} menu`}
                onClick={onOpenMenu}
              >
                {boardName} · Menu
              </button>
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
