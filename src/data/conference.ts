import { z } from "zod";
import type { RegistrationGuestDraft } from "./registrationGuestDraft";

export const conferenceLink = z.string().max(2000).refine(value => {
  if (!value) return true;
  try { return new URL(value).protocol === "https:"; } catch { return false; }
}, "Use a complete https:// link.");
const label=z.string().trim().min(1).max(200);
const sponsorSchema=z.object({id:z.string().min(1).max(100),name:label,tier:z.string().max(80),description:z.string().max(2000),logoUrl:conferenceLink,website:conferenceLink}).strict();
const exhibitorSchema=sponsorSchema.extend({booth:z.string().max(80),mapId:z.string().max(100),areaId:z.string().max(100)}).strict();
const mapAreaSchema=z.object({id:z.string().min(1).max(100),label,kind:z.enum(["room","booth","amenity"]),x:z.number().min(0).max(99),y:z.number().min(0).max(99),width:z.number().min(1).max(100),height:z.number().min(1).max(100)}).strict().refine(a=>a.x+a.width<=100&&a.y+a.height<=100,"Keep the area inside the venue map.");
const mapSchema=z.object({id:z.string().min(1).max(100),name:label,imageUrl:conferenceLink,areas:z.array(mapAreaSchema).max(300)}).strict();
export const conferenceContentSchema=z.object({
  organization:z.string().max(160),tagline:z.string().max(240),logoUrl:conferenceLink,accent:z.string().regex(/^#[0-9a-fA-F]{6}$/),
  attendeeGuide:z.object({
    beforeArrival:z.string().max(2000),
    localGuide:z.string().max(2000),
    wifi:z.string().max(500),
    help:z.string().max(1000),
  }).strict().optional(),
  venueName:z.string().max(200),supportEmail:z.union([z.literal(""),z.string().email().max(320)]),
  sponsors:z.array(sponsorSchema).max(100),exhibitors:z.array(exhibitorSchema).max(300),maps:z.array(mapSchema).max(12),
}).strict().superRefine((value,context)=>{
  for(const key of ["sponsors","exhibitors","maps"] as const){
    if(new Set(value[key].map(item=>item.id)).size!==value[key].length)context.addIssue({code:"custom",path:[key],message:"Each item needs a different ID."});
  }
  for(const [i,exhibitor] of value.exhibitors.entries()){
    if(exhibitor.mapId&&!value.maps.some(map=>map.id===exhibitor.mapId&&(!exhibitor.areaId||map.areas.some(area=>area.id===exhibitor.areaId))))context.addIssue({code:"custom",path:["exhibitors",i],message:"Choose an existing venue map and booth area."});
  }
});
export type ConferenceContent=z.infer<typeof conferenceContentSchema>;
export type ConferenceSponsor=ConferenceContent["sponsors"][number];
export type ConferenceExhibitor=ConferenceContent["exhibitors"][number];
export type ConferenceMap=ConferenceContent["maps"][number];
export const emptyConferenceContent=():ConferenceContent=>({organization:"",tagline:"",logoUrl:"",accent:"#f6d900",venueName:"",supportEmail:"",sponsors:[],exhibitors:[],maps:[]});
/** Keep organizer-managed attendee details when the agenda builder regenerates its fields. */
export function withAttendeeDetails(built: ConferenceContent, saved: ConferenceContent): ConferenceContent {
  const { maps, exhibitors, supportEmail, accent, attendeeGuide } = saved;
  return { ...built, maps, exhibitors, supportEmail, accent, attendeeGuide };
}

export interface ConferenceContentRecord {document:ConferenceContent;publishedDocument:ConferenceContent|null;revision:number;publishedRevision:number|null}
export interface ConferenceAnnouncement {id:string;title:string;body:string;sessionId:string|null;publishedAt:string;read:boolean}
export const announcementSchema=z.object({title:label,body:z.string().trim().min(1).max(4000),sessionId:z.string().uuid().nullable()}).strict();
export const ratingValuesSchema=z.object({sessionScore:z.enum(["","1","2","3","4","5"]),speakerScore:z.enum(["","1","2","3","4","5"]),comment:z.string().max(2000)}).strict();
export interface ConferenceRating {sessionId:string;sessionScore:number;speakerScore:number|null;comment:string;submittedAt:string}
export interface SessionRatingSummary {sessionId:string;count:number;sessionAverage:number|null;speakerAverage:number|null}
export interface ConferenceRepository {
  content(eventId:string):Promise<ConferenceContentRecord>;
  saveContent(eventId:string,expectedRevision:number,document:ConferenceContent):Promise<ConferenceContentRecord>;
  publishContent(eventId:string,expectedRevision:number):Promise<ConferenceContentRecord>;
  announcements(eventId:string):Promise<ConferenceAnnouncement[]>;
  publishAnnouncement(eventId:string,id:string,document:z.infer<typeof announcementSchema>):Promise<ConferenceAnnouncement>;
  readAnnouncements(id:string,access:string,ids:string[]):Promise<void>;
  ratingDraft(id:string,access:string,sessionId:string):Promise<RegistrationGuestDraft|null>;
  saveRatingDraft(id:string,access:string,sessionId:string,draft:RegistrationGuestDraft):Promise<RegistrationGuestDraft>;
  submitRating(id:string,access:string,sessionId:string,revision:number):Promise<ConferenceRating>;
  ratings(eventId:string):Promise<{summaries:SessionRatingSummary[];feedback:Array<ConferenceRating&{attendee:string}>}>;
}
export function streamEmbed(raw:string):string|null {
  try {
    const url=new URL(raw);if(url.protocol!=="https:")return null;
    let id:string|null=null;
    if(["www.youtube.com","youtube.com","m.youtube.com"].includes(url.hostname))id=url.searchParams.get("v")??url.pathname.match(/^\/(?:live|embed)\/([\w-]{11})/)?.[1]??null;
    if(url.hostname==="youtu.be")id=url.pathname.slice(1);
    if(id&&/^[\w-]{11}$/.test(id))return `https://www.youtube-nocookie.com/embed/${id}`;
    if(["vimeo.com","www.vimeo.com","player.vimeo.com"].includes(url.hostname)){
      const video=url.pathname.match(/(?:\/video)?\/(\d+)/)?.[1];
      if(video)return `https://player.vimeo.com/video/${video}`;
    }
    return null;
  }catch{return null;}
}
