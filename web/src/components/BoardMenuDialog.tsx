import { useId } from "react";
import type { ColorScheme } from "../lib/theme";
import { useModalDialog } from "../lib/useModalDialog";
import type { OnDeviceAiController } from "../lib/useOnDeviceAi";
import { OfflineAiStatus } from "./OfflineAiStatus";

export interface BoardMenuDialogProps {
  isOpen: boolean;
  boardName: string;
  displayName: string;
  themeOverride: ColorScheme | null;
  lockedByUrl: boolean;
  demoMode: boolean;
  simulatedOffline: boolean;
  ai: OnDeviceAiController;
  onClose: () => void;
  onOpenBoards: () => void;
  onOpenLedger: () => void;
  onOpenYourName: () => void;
  onChangeTheme: (next: ColorScheme | null) => void;
  onToggleSimulatedOffline: () => void;
}

export function BoardMenuDialog({
  isOpen,
  boardName,
  displayName,
  themeOverride,
  lockedByUrl,
  demoMode,
  simulatedOffline,
  ai,
  onClose,
  onOpenBoards,
  onOpenLedger,
  onOpenYourName,
  onChangeTheme,
  onToggleSimulatedOffline,
}: BoardMenuDialogProps) {
  const titleId = useId();
  const dialogRef = useModalDialog({
    isOpen,
    onClose,
    lightDismiss: true,
  });

  const handleAction = (fn: () => void) => {
    onClose();
    fn();
  };

  return (
    <dialog ref={dialogRef} className="sheet-dialog board-menu-dialog" aria-labelledby={titleId}>
      <div className="dialog-header">
        <h1 id={titleId} className="firstrun-heading">
          {boardName}
        </h1>
        <button type="button" className="btn-text" onClick={onClose}>
          Close
        </button>
      </div>

      <div className="dialog-body">
        <div className="board-menu-list" role="group" aria-label="Board options">
          <button
            type="button"
            className="board-menu-row"
            onClick={() => handleAction(onOpenBoards)}
          >
            <span className="board-menu-row__label">Boards</span>
            <span className="board-menu-row__value">{boardName}</span>
          </button>

          <button
            type="button"
            className="board-menu-row"
            onClick={() => handleAction(onOpenLedger)}
          >
            <span className="board-menu-row__label">Ledger</span>
            <span className="board-menu-row__value">Summary &amp; checks</span>
          </button>

          <button
            type="button"
            className="board-menu-row"
            onClick={() => handleAction(onOpenYourName)}
          >
            <span className="board-menu-row__label">Your name</span>
            <span className="board-menu-row__value">{displayName || "Neighbor"}</span>
          </button>

          <div className="board-menu-theme">
            <span className="board-menu-row__label">Theme</span>
            <div className="theme-segment" role="group" aria-label="Color theme">
              {(
                [
                  { id: "light", label: "Light" },
                  { id: "dark", label: "Dark" },
                  { id: null, label: "System" },
                ] as const
              ).map((option) => (
                <button
                  key={option.label}
                  type="button"
                  className="theme-segment__btn"
                  aria-pressed={themeOverride === option.id}
                  disabled={lockedByUrl}
                  onClick={() => onChangeTheme(option.id)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {demoMode && (
            <button
              type="button"
              className="board-menu-row"
              aria-pressed={simulatedOffline}
              onClick={onToggleSimulatedOffline}
            >
              <span className="board-menu-row__label">Simulate no signal</span>
              <span className="board-menu-row__value">{simulatedOffline ? "On" : "Off"}</span>
            </button>
          )}
        </div>

        <OfflineAiStatus ai={ai} size="card" />
      </div>
    </dialog>
  );
}
