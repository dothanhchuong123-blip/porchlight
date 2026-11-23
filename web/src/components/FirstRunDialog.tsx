import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { MAX_DISPLAY_NAME_LENGTH, sanitizeDisplayName } from "../lib/identity";
import { useModalDialog } from "../lib/useModalDialog";
import type { OnDeviceAiController } from "../lib/useOnDeviceAi";
import { OfflineAiStatus } from "./OfflineAiStatus";

export interface FirstRunDialogProps {
  isOpen: boolean;
  isFirstRun: boolean;
  continueToCompose?: boolean;
  initialName: string;
  ai: OnDeviceAiController;
  onSave: (displayName: string) => void;
  onClose: () => void;
}

export function FirstRunDialog({
  isOpen,
  isFirstRun,
  continueToCompose = false,
  initialName,
  ai,
  onSave,
  onClose,
}: FirstRunDialogProps) {
  const titleId = useId();
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();

  const inputRef = useRef<HTMLInputElement | null>(null);
  const [name, setName] = useState(initialName);
  const [submittedEmpty, setSubmittedEmpty] = useState(false);

  const dialogRef = useModalDialog({
    isOpen,
    onClose,
    lightDismiss: true,
  });

  useEffect(() => {
    if (!isOpen) return;
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen]);

  const clean = sanitizeDisplayName(name);
  const showError = submittedEmpty && clean.length === 0;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (clean.length === 0) {
      setSubmittedEmpty(true);
      inputRef.current?.focus();
      return;
    }
    onSave(clean);
  }

  return (
    <dialog ref={dialogRef} className="sheet-dialog" aria-labelledby={titleId}>
      <div className="dialog-header">
        <h2 id={titleId} className="firstrun-heading">
          {isFirstRun ? "Before you post" : "Your name on the board"}
        </h2>
        <button type="button" className="btn-text" onClick={onClose}>
          Close
        </button>
      </div>

      <form className="dialog-body" onSubmit={handleSubmit} noValidate>
        <div className="field-group">
          <label htmlFor={inputId} className="field-label">
            Your name on the board
          </label>
          <span id={hintId} className="field-hint">
            First name, household, or street. For example, Maya on Oak St.
          </span>
          <input
            ref={inputRef}
            id={inputId}
            name="displayName"
            type="text"
            autoComplete="name"
            required
            maxLength={MAX_DISPLAY_NAME_LENGTH}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              if (submittedEmpty) setSubmittedEmpty(false);
            }}
            aria-describedby={showError ? `${hintId} ${errorId}` : hintId}
            aria-invalid={showError ? "true" : undefined}
            autoFocus
            placeholder="Maya on Oak St"
          />
          {showError && (
            <span id={errorId} className="field-error" role="alert">
              Add a name so neighbors know who posted.
            </span>
          )}
        </div>

        {isFirstRun && (
          <div className="field-group">
            <span className="field-label">Posting without signal</span>
            <OfflineAiStatus ai={ai} size="dialog" />
          </div>
        )}

        <div className="compose-actions">
          <button type="submit" className="btn-primary">
            {isFirstRun ? (continueToCompose ? "Continue to post" : "Go to the board") : "Save name"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
