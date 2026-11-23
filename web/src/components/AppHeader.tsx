export interface AppHeaderProps {
  boardName: string;
  postCount: number;
  isOffline: boolean;
  simulatedOffline: boolean;
  onOpenBoards?: () => void;
}

export function AppHeader({
  boardName,
  postCount,
  isOffline,
  simulatedOffline,
  onOpenBoards,
}: AppHeaderProps) {
  let connectionText = `Connected · ${postCount} ${postCount === 1 ? "notice" : "notices"}`;
  let connectionClass = "app-header__conn app-header__conn--go";

  if (simulatedOffline) {
    connectionText = "No signal (simulated)";
    connectionClass = "app-header__conn app-header__conn--today";
  } else if (isOffline) {
    connectionText = "No signal · saving on this phone";
    connectionClass = "app-header__conn app-header__conn--today";
  }

  return (
    <header className="app-header">
      <div className="app-header__inner">
        <div className="app-header__top">
          <span className="app-header__product">Porchlight</span>
          {onOpenBoards && (
            <div className="app-header__actions">
              <button type="button" className="app-header__link" onClick={onOpenBoards}>
                Boards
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
