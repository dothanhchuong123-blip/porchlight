import { useEffect, useId, useState } from "react";
import { buildBoardUrl, getBoardDirectory } from "../lib/boards";
import { useModalDialog } from "../lib/useModalDialog";

export interface BoardSwitcherDialogProps {
  isOpen: boolean;
  boardId: string;
  boardName: string;
  onClose: () => void;
}

export function BoardSwitcherDialog({
  isOpen,
  boardId,
  boardName,
  onClose,
}: BoardSwitcherDialogProps) {
  const titleId = useId();
  const [copyMessage, setCopyMessage] = useState<string | null>(null);

  const handleClose = () => {
    setCopyMessage(null);
    onClose();
  };

  const dialogRef = useModalDialog({
    isOpen,
    onClose: handleClose,
    lightDismiss: true,
  });

  useEffect(() => {
    if (!copyMessage) return;
    const timer = window.setTimeout(() => setCopyMessage(null), 2500);
    return () => window.clearTimeout(timer);
  }, [copyMessage]);

  const directory = isOpen ? getBoardDirectory(boardId, boardName) : [];

  async function handleCopyLink() {
    const shareUrl = buildBoardUrl(boardId);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        setCopyMessage("Link copied");
        return;
      }
    } catch {
      // Fall through to failure note if clipboard permission is blocked.
    }
    setCopyMessage("Copy unavailable here");
  }

  return (
    <dialog ref={dialogRef} className="sheet-dialog" aria-labelledby={titleId}>
      <div className="dialog-header">
        <h1 id={titleId} className="firstrun-heading">
          Boards
        </h1>
        <button type="button" className="btn-text" onClick={handleClose}>
          Close
        </button>
      </div>

      <div className="dialog-body">
        <div className="board-switcher-current">
          <div className="board-switcher-current__meta">
            <span className="board-switcher-current__name">{boardName}</span>
            <span className="board-switcher-current__id">{boardId}</span>
          </div>
          <button type="button" className="btn-text" onClick={() => void handleCopyLink()}>
            Copy board link
          </button>
        </div>

        <div aria-live="polite" className="board-switcher-current__id">
          {isOpen ? copyMessage : null}
        </div>

        <ul className="board-switcher-list" role="list" aria-label="Neighborhood boards">
          {directory.map((entry) => {
            const isCurrent = entry.id === boardId;
            return (
              <li key={entry.id}>
                <a
                  href={buildBoardUrl(entry.id)}
                  className="board-switcher-row"
                  aria-current={isCurrent ? "page" : undefined}
                  onClick={(event) => {
                    if (isCurrent) {
                      event.preventDefault();
                      handleClose();
                    }
                  }}
                >
                  <span className="board-switcher-row__name">{entry.name}</span>
                  <span className="board-switcher-row__tag">
                    {isCurrent ? "Current" : entry.id}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>

        <a
          href={`?create=1&from=${encodeURIComponent(boardId)}`}
          className="btn-primary board-switcher-cta"
        >
          Start a neighborhood board
        </a>

        <a href="/" className="btn-text board-switcher-home">
          Home: all boards and the demo
        </a>
      </div>
    </dialog>
  );
}
