import { z } from "zod";
import { competitionHistory, type Version } from "./competitions.ts";

export const profileRole = z.enum(["startup", "judge"]);
export type ProfileRole = z.infer<typeof profileRole>;

export const profileDocument = z
  .object({
    name: z.string().max(160),
    organization: z.string().max(180),
    focus: z.string().max(160),
    bio: z.string().max(1600),
  })
  .strict();
export type Profile = z.infer<typeof profileDocument>;
export const completeProfile = profileDocument.extend({
  name: z.string().trim().min(1, "Enter your full name.").max(160),
  organization: z
    .string()
    .trim()
    .min(1, "Enter your startup or organization.")
    .max(180),
  focus: z.string().trim().min(1, "Enter your area of focus.").max(160),
});
export const profileChange = z
  .object({
    revision: z.number().int().positive(),
    document: profileDocument,
    confirm: z.boolean(),
  })
  .strict();

export interface ProfileRecord {
  revision: number;
  document: Profile;
  history: Version<Profile>[];
  saved: Profile | null;
}
export type Participation = {
  id: string;
  programId: string;
  title: string;
  status: string;
};
export type ProfileHome = {
  profile: ProfileRecord;
  email: string;
  activity: Participation[];
  requests: { programId: string; title: string; revoked: boolean }[];
};
export type JudgeRequest = Profile & { email: string };

export function emptyProfile(): ProfileRecord {
  return {
    revision: 1,
    document: { name: "", organization: "", focus: "", bio: "" },
    history: [],
    saved: null,
  };
}

export function reviseProfile(
  current: ProfileRecord,
  change: z.infer<typeof profileChange>,
): ProfileRecord {
  const document = change.confirm
    ? completeProfile.parse(change.document)
    : profileDocument.parse(change.document);
  return {
    revision: current.revision + 1,
    document,
    saved: change.confirm ? document : current.saved,
    history: competitionHistory([
      {
        revision: current.revision,
        document: current.document,
        savedAt: new Date().toISOString(),
      },
      ...current.history,
    ]),
  };
}
export function profilePath(role: ProfileRole, token?: string) {
  return `/buzzpitch/${role}${token ? "/" + encodeURIComponent(token) : ""}`;
}
