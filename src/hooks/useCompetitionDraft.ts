import { useEffect, useMemo, useState } from "react";
import {
  CompetitionDraft,
  type CompetitionDraftState,
  type DraftVersion,
} from "@/data/competitionDraft";
export function useCompetitionDraft<T>(
  key: string,
  record: DraftVersion<T>,
  save: (revision: number, document: T) => Promise<DraftVersion<T>>,
  parse: (value: unknown) => T,
  deviceOnly = false,
  followServer = false,
) {
  const [state, setState] = useState<CompetitionDraftState<T>>({
    ...record,
    status: deviceOnly ? "device" : "saved",
    error: null,
    dirty: false,
  });
  // Each editor is remounted with a scope/id key; query refreshes must not replace unfinished input.
  /* eslint-disable react-hooks/exhaustive-deps -- Scope/id owns this editor; query callbacks must not replace unfinished work. */
  const controller = useMemo(
    () =>
      new CompetitionDraft(
        key,
        record,
        save,
        localStorage,
        parse,
        setState,
        deviceOnly,
      ),
    [key],
  );
  /* eslint-enable react-hooks/exhaustive-deps */
  useEffect(() => {
    controller.start();
    setState({ ...controller.state });
    if (controller.state.dirty && controller.state.status !== "conflict")
      void controller.flush();
    return () => controller.stop();
  }, [controller]);
  useEffect(() => {
    if (followServer) controller.receiveSaved(record);
  }, [controller, record, followServer]);
  return {
    state,
    current: () => controller.state,
    document: state.document,
    setDocument: (value: T) => controller.update(value),
    flush: () => controller.flush(),
    loadSaved: (value: DraftVersion<T>) => controller.loadSaved(value),
  };
}
