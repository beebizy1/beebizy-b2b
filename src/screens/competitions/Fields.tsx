import { GuestDraftStatus } from "@/components/GuestDraftStatus";
import type {
  GuestDraftState,
  RegistrationGuestDraftRecovery,
} from "@/data/registrationGuestDraft";
import { downloadText } from "./helpers";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import type {
  CompetitionDraftState,
  DraftVersion,
} from "@/data/competitionDraft";
export const inputClass =
  "w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm text-foreground shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";
export function Field({
  label,
  value,
  onChange,
  multiline = false,
  type = "text",
  disabled = false,
  help,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  type?: string;
  disabled?: boolean;
  help?: string;
}) {
  const id = useId();
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      {multiline ? (
        <textarea
          id={id}
          className={inputClass}
          rows={4}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <input
          id={id}
          type={type}
          className={inputClass}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      )}{" "}
      {help ? (
        <p className="text-xs leading-5 text-muted-foreground">{help}</p>
      ) : null}
    </div>
  );
}
export function Toggle({
  label,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex items-start gap-3 text-sm leading-6">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 size-4 accent-primary"
      />
      <span>{label}</span>
    </label>
  );
}
export function DraftBar<T>({
  state,
  flush,
  loadSaved,
  record,
  history = [],
  restore,
}: {
  state: CompetitionDraftState<T>;
  flush: () => Promise<boolean>;
  loadSaved: (record: DraftVersion<T>) => void;
  record: DraftVersion<T>;
  history?: Array<{ revision: number; document: T; savedAt: string }>;
  restore?: (doc: T) => void;
}) {
  return (
    <div className="comp-save-bar space-y-3" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-medium">
          {state.status === "saving"
            ? "Saving your work…"
            : state.status === "device"
              ? "Saved in this browser (demo)"
              : state.status === "saved" && !state.dirty
                ? "Saved to Beebizy"
                : state.status === "conflict"
                  ? "Your device draft needs review"
                  : state.dirty
                    ? "Your changes are backed up on this device"
                    : "Save needs attention"}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              downloadText(
                "beebizy-pitch-draft.json",
                JSON.stringify(state.document, null, 2),
              )
            }
          >
            Download draft
          </Button>
          {state.dirty || state.status === "failed" ? (
            <Button
              size="sm"
              disabled={
                state.status === "saving" || state.status === "conflict"
              }
              onClick={() => void flush()}
            >
              Save now
            </Button>
          ) : null}
          {state.status === "conflict" ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (
                  confirm(
                    "Download your device draft first if you want to keep it. Load the saved server version?",
                  )
                ) {
                  loadSaved(record);
                  window.location.reload();
                }
              }}
            >
              Load saved version
            </Button>
          ) : null}
        </div>
      </div>
      {state.error ? (
        <p className="text-sm text-destructive">{state.error}</p>
      ) : null}
      {history.length && restore ? (
        <details>
          <summary>Version history</summary>
          <label className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            Previous versions
            <select
              aria-label="Restore a previous draft version"
              className={inputClass + " max-w-xs"}
              value=""
              onChange={(e) => {
                const v = history.find(
                  (v) => String(v.revision) === e.target.value,
                );
                if (v) restore(v.document);
              }}
            >
              <option value="">Choose a version to restore</option>
              {history.map((v) => (
                <option key={v.revision} value={v.revision}>
                  Version {v.revision} · {new Date(v.savedAt).toLocaleString()}
                </option>
              ))}
            </select>
          </label>
        </details>
      ) : null}
    </div>
  );
}
export function ExternalLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return href ? (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium underline underline-offset-4"
    >
      {children}
    </a>
  ) : null;
}

export function EditorDraftStatus({
  state,
  recovery,
}: {
  state: GuestDraftState;
  recovery: RegistrationGuestDraftRecovery;
}) {
  return (
    <GuestDraftStatus
      state={{
        ...state,
        message: state.message.replace(/guest details/gi, "draft"),
      }}
      recovery={recovery}
    />
  );
}
