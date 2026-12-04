import type { CommunityInput, CommunityState, PersonCard, SpeakerInput } from "./conferenceCommunity";
import type { RegistrationGuestDraft } from "./registrationGuestDraft";
import type { AgendaRepository, AttendeePortal, PublicAgenda } from "./attendeeAgenda";
import type { ConferenceRepository } from "./conference";
import type { ConferenceSetupDraft } from "./conferenceSetup";
import type { ConferenceAdministrationRepository } from "./conferenceAdministration";

export interface ConferenceWorkspace {
  eventId:string; title:string; revision:number; publishedRevision:number|null;
  draft:ConferenceSetupDraft; publicPath:string|null; registrationPath:string|null;
}
export interface ConferenceAudience {
  rows:Array<{registrationId:string;name:string;email:string;invitationStatus:string|null;error:string|null}>;
  nextOffset:number|null;
}
export interface ConferenceWorkflowRepository {
  list():Promise<Array<Pick<ConferenceWorkspace,"eventId"|"title"|"revision"|"publishedRevision">>>;
  create(draft:ConferenceSetupDraft,creationId:string):Promise<ConferenceWorkspace>;
  get(eventId:string):Promise<ConferenceWorkspace>;
  save(eventId:string,revision:number,draft:ConferenceSetupDraft):Promise<ConferenceWorkspace>;
  publish(eventId:string,revision:number):Promise<ConferenceWorkspace>;
  audience(eventId:string,offset?:number):Promise<ConferenceAudience>;
  invite(eventId:string,registrationIds:string[],consent:boolean):Promise<{sent:number;failed:number;alreadySent:number}>;
  preview(eventId:string):Promise<PublicAgenda>;
  agenda:AgendaRepository;
  conference:ConferenceRepository;
  calendarStatus(id:string,access:string):Promise<AttendeePortal>;
  social: {
    speakers(token:string):Promise<PersonCard[]>;
    speakerList(eventId:string):Promise<SpeakerInput[]>;
    publishSpeaker(eventId:string,input:SpeakerInput,original:SpeakerInput|null):Promise<{ok:boolean}>;
    state(id:string,access:string):Promise<CommunityState>;
    write(id:string,access:string,input:CommunityInput):Promise<{ok:boolean}>;
    draft(id:string,access:string):Promise<RegistrationGuestDraft|null>;
    saveDraft(id:string,access:string,draft:RegistrationGuestDraft):Promise<RegistrationGuestDraft>;
  };
  admin:ConferenceAdministrationRepository;
}
