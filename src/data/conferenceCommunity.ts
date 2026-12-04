import { z } from "zod";

export interface PersonCard {
  id: string;
  name: string;
  title: string;
  bio: string;
  photo: string;
  speaker: boolean;
  networking?: boolean;
  self?: boolean;
  sessionIds: string[];
}

export interface CommunityPost {
  id: string;
  name: string;
  body: string;
  createdAt: string;
  mine: boolean;
  sessionId: string | null;
  parent: string | null;
  peer: string | null;
  peerName: string | null;
}

export interface CommunityState {
  networking: boolean;
  people: PersonCard[];
  posts: CommunityPost[];
}

export const speakerInput = z.object({
  registrationId: z.string().min(1).max(200),
  speaker: z.boolean(),
  title: z.string().trim().max(160),
  bio: z.string().trim().max(2000),
  photo: z.union([z.literal(""), z.string().url().startsWith("https://").max(2000)]),
  sessionIds: z.array(z.string().uuid()).max(100),
}).strict();

export type SpeakerInput = z.infer<typeof speakerInput>;
export const communityInput = z.discriminatedUnion("kind", [
  z.object({kind:z.literal("networking"), enabled:z.boolean()}).strict(),
  z.object({
    kind:z.literal("post"), id:z.string().uuid(), body:z.string().trim().min(1).max(2000),
    sessionId:z.string().uuid().nullable(), parent:z.string().uuid().nullable(), peer:z.string().uuid().nullable(),
  }).strict(),
]);
export type CommunityInput = z.infer<typeof communityInput>;
