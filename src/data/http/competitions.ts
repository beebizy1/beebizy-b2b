import type {
  CompetitionRepository,
  CompetitionProgram,
  CompetitionSnapshot,
  CompetitionEntry,
  CompetitionReview,
  CompetitionMessage,
  CompetitionAccess,
  FounderCompetitionPortal,
  JudgeCompetitionPortal,
  PublicCompetition,
  CompetitionSurveyDraft,
} from "../competitions";
interface Client {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  put<T>(path: string, body: unknown): Promise<T>;
  patch<T>(path: string, body: unknown): Promise<T>;
}
export function competitionHttp(
  client: Client,
  publicRequest: <T>(path: string, init?: RequestInit) => Promise<T>,
): CompetitionRepository {
  const pub = <T>(path: string, access = "", method = "GET", body?: unknown) =>
    publicRequest<T>(`/public/competitions${path}`, {
      method,
      headers: access ? { "x-beebizy-pitch-access": access } : {},
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return {
    automation: (id) => client.get(`/competitions/${id}/automation`),
    saveAutomation: (id, revision, document) =>
      client.put(`/competitions/${id}/automation`, { revision, document }),
    approveAutomation: (id, revision, programRevision, consent) =>
      client.post(`/competitions/${id}/automation/approve`, {
        revision,
        programRevision,
        consent,
      }),
    pauseAutomation: (id) =>
      client.post(`/competitions/${id}/automation/pause`),
    runAutomation: (id) => client.post(`/competitions/${id}/automation/run`),
    savePlan: (id, revision, document) =>
      client.put(`/competitions/${id}/plan`, { revision, document }),
    list: () => client.get<CompetitionProgram[]>("/competitions"),
    create: (title) =>
      client.post<CompetitionProgram>("/competitions", { title }),
    get: (id, options) => {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(options ?? {}))
        if (v !== undefined) params.set(k, String(v));
      return client.get<CompetitionSnapshot>(`/competitions/${id}?${params}`);
    },
    entriesPage: (id, offset) =>
      client.get<{ entries: CompetitionEntry[]; nextOffset: number | null }>(
        `/competitions/${id}/entries?offset=${offset}`,
      ),
    save: (id, revision, config) =>
      client.put<CompetitionProgram>(`/competitions/${id}`, {
        revision,
        config,
      }),
    addJudge: (id, draft) =>
      client.post<CompetitionAccess>(`/competitions/${id}/judges`, draft),
    revokeJudge: async (id, judgeId) => {
      await client.post(`/competitions/${id}/judges/${judgeId}/revoke`);
    },
    assign: (id, entryId, judgeId, round) =>
      client.post<CompetitionReview>(`/competitions/${id}/reviews`, {
        entryId,
        judgeId,
        round,
      }),
    updateEntry: (id, entryId, patch) =>
      client.patch<CompetitionEntry>(
        `/competitions/${id}/entries/${entryId}`,
        patch,
      ),
    draftMessages: (id, input) =>
      client.post<CompetitionMessage[]>(`/competitions/${id}/messages`, input),
    sendMessages: (id, messageIds, consent) =>
      client.post<CompetitionMessage[]>(`/competitions/${id}/messages/send`, {
        messageIds,
        consent,
      }),
    publicProgram: (token) => pub<PublicCompetition>(`/program/${token}`),
    start: (token, name, email) =>
      pub<CompetitionAccess>(`/program/${token}`, "", "POST", { name, email }),
    founder: (id, access) =>
      pub<FounderCompetitionPortal>(`/founder/${id}`, access),
    requestDeckUpload: (id, access, slot, bytes) =>
      pub<import("../powerPoint").DeckUpload>(
        `/founder/${id}/deck-upload`,
        access,
        "POST",
        { slot, bytes },
      ),
    saveEntry: (id, access, revision, document) =>
      pub<CompetitionEntry>(`/founder/${id}`, access, "PUT", {
        revision,
        document,
      }),
    submitEntry: (id, access, revision) =>
      pub<CompetitionEntry>(`/founder/${id}/submit`, access, "POST", {
        revision,
      }),
    saveSlides: (id, access, slidesUrl, revision, slidesFile) =>
      pub<CompetitionEntry>(`/founder/${id}/slides`, access, "PUT", {
        slidesUrl,
        slidesFile,
        revision,
      }),
    judge: (id, access, reviewId) =>
      pub<JudgeCompetitionPortal>(
        `/judge/${id}${reviewId ? "?review=" + encodeURIComponent(reviewId) : ""}`,
        access,
      ),
    saveReview: (judgeId, access, id, revision, document, submit) =>
      pub<CompetitionReview>(`/judge/${judgeId}/reviews/${id}`, access, "PUT", {
        revision,
        document,
        submit,
      }),
    survey: (role, id, access, text, revision) =>
      pub<CompetitionSurveyDraft>(`/${role}/${id}/survey`, access, "PUT", {
        text,
        revision,
      }),
    saveSurveyDraft: (role, id, access, revision, document) =>
      pub<CompetitionSurveyDraft>(
        `/${role}/${id}/survey-draft`,
        access,
        "PUT",
        { revision, document },
      ),
  };
}
