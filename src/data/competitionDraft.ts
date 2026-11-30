import { competitionErrorMessage } from "./competitions";
export interface DraftVersion<T> {
  document: T;
  revision: number;
}
export interface DraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
export interface CompetitionDraftState<T> {
  document: T;
  revision: number;
  status: "saved" | "device" | "saving" | "failed" | "conflict";
  error: string | null;
  dirty: boolean;
}
/** Complete-document recovery with serial writes, revision fences and per-writer acknowledgement. */
export class CompetitionDraft<T> {
  state: CompetitionDraftState<T>;
  private sequence = 0;
  private saving = false;
  private failures = 0;
  private writer = crypto.randomUUID();
  private stopped = false;
  private recoveredRaw: string | null = null;
  private incoming: DraftVersion<T> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(
    private key: string,
    record: DraftVersion<T>,
    private save: (revision: number, document: T) => Promise<DraftVersion<T>>,
    private storage: DraftStorage,
    private parse: (value: unknown) => T,
    private changed: (state: CompetitionDraftState<T>) => void,
    private deviceOnly = false,
  ) {
    this.state = {
      ...structuredClone(record),
      status: deviceOnly ? "device" : "saved",
      error: null,
      dirty: false,
    };
    try {
      const raw = storage.getItem(key);
      if (raw) {
        const local = JSON.parse(raw) as {
          document: unknown;
          baseRevision: number;
        };
        this.state.document = parse(local.document);
        this.recoveredRaw = raw;
        this.state.dirty = true;
        if (local.baseRevision !== record.revision) {
          this.state.status = "conflict";
          this.state.error =
            "A saved version changed while you were away. Your recovered device draft is preserved. Download it before loading the saved version.";
        }
      }
    } catch {
      this.state.status = "failed";
      this.state.error =
        "Device recovery could not be read. Your saved server version is loaded; check your downloaded recovery copy before replacing it.";
    }
  }
  private emit() {
    if (!this.stopped) this.changed({ ...this.state });
  }
  private backup(onlyIfOwned = false) {
    if (this.stopped) return;
    try {
      if (onlyIfOwned) {
        const raw = this.storage.getItem(this.key);
        const local = raw ? JSON.parse(raw) : null;
        if (local?.writer !== this.writer || local.sequence !== this.sequence)
          return;
      }
      this.storage.setItem(
        this.key,
        JSON.stringify({
          document: this.state.document,
          baseRevision: this.state.revision,
          writer: this.writer,
          sequence: this.sequence,
        }),
      );
    } catch {
      this.state.status = "failed";
      this.state.error =
        "Device backup is unavailable. Keep this page open until Beebizy confirms a save, or download your draft.";
    }
  }
  update(document: T) {
    if (this.stopped) return;
    this.state.document = structuredClone(document);
    this.sequence++;
    this.state.dirty = true;
    this.backup();
    this.emit();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.flush();
    }, 500);
  }
  async flush() {
    clearTimeout(this.timer);
    if (this.saving) return false;
    if (this.state.status === "conflict") return false;
    if (this.recoveredRaw && this.state.dirty) {
      try {
        if (this.storage.getItem(this.key) === this.recoveredRaw) this.backup();
      } catch {
        /* A server save can still succeed without device storage. */
      }
      this.recoveredRaw = null;
    }
    this.saving = true;
    try {
      while (this.state.dirty && !this.stopped) {
        const sequence = this.sequence,
          document = structuredClone(this.state.document);
        this.state.status = "saving";
        this.state.error = null;
        this.emit();
        const saved = await this.save(this.state.revision, document);
        if (this.stopped) return false;
        this.state.revision = saved.revision;
        if (sequence === this.sequence) {
          this.state.document = saved.document;
          this.state.dirty = false;
          try {
            const raw = this.storage.getItem(this.key);
            const local = raw ? JSON.parse(raw) : null;
            if (local?.writer === this.writer && local.sequence === sequence)
              this.storage.removeItem(this.key);
          } catch {
            /* Acknowledged server data remains authoritative. */
          }
        } else this.backup(true);
        this.state.status = this.deviceOnly ? "device" : "saved";
        this.emit();
      }
      this.failures = 0;
      return !this.state.dirty;
    } catch (error) {
      const conflict =
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "conflict";
      this.state.status = conflict ? "conflict" : "failed";
      this.state.error = competitionErrorMessage(error);
      if (
        !this.stopped &&
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "unavailable" &&
        this.failures < 2
      ) {
        this.failures += 1;
        this.timer = setTimeout(() => {
          void this.flush();
        }, 1200 * this.failures);
      }
      this.backup(true);
      this.emit();
      return false;
    } finally {
      this.saving = false;
      if (this.incoming) {
        const next = this.incoming;
        this.incoming = undefined;
        this.receiveSaved(next);
      }
    }
  }
  /** Follow newer acknowledged records only when clean; never clear another writer's backup. */
  receiveSaved(record: DraftVersion<T>) {
    if (this.stopped || record.revision <= this.state.revision) return;
    if (this.saving) {
      this.incoming = structuredClone(record);
      return;
    }
    if (this.state.dirty) {
      if (this.state.status !== "conflict") {
        this.state.status = "conflict";
        this.state.error =
          "The saved rules changed in another window. Your device draft is preserved; download it before loading the saved version.";
        this.emit();
      }
      return;
    }
    if (this.state.status === "failed" || this.state.status === "conflict")
      return;
    this.sequence++;
    this.state = {
      ...structuredClone(record),
      status: this.deviceOnly ? "device" : "saved",
      error: null,
      dirty: false,
    };
    this.emit();
  }
  loadSaved(record: DraftVersion<T>) {
    if (this.saving || this.stopped) return;
    this.sequence++;
    this.state = {
      ...structuredClone(record),
      status: this.deviceOnly ? "device" : "saved",
      error: null,
      dirty: false,
    };
    this.storage.removeItem(this.key);
    this.emit();
  }
  start() {
    this.stopped = false;
  }
  stop() {
    clearTimeout(this.timer);
    this.stopped = true;
  }
}
