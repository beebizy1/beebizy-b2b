import type { ConferenceWorkflowRepository } from "../conferenceWorkflow";
interface Client {get<T>(path:string):Promise<T>;post<T>(path:string,body?:unknown):Promise<T>;put<T>(path:string,body:unknown):Promise<T>}
export function conferenceHttp(client:Client,publicRequest:<T>(path:string,init?:RequestInit)=>Promise<T>):ConferenceWorkflowRepository {
  const pub=<T>(path:string,access='',method='GET',body?:unknown)=>publicRequest<T>(`/public/agenda${path}`,{method,headers:access?{'x-beebizy-agenda-access':access}:{},...(body===undefined?{}:{body:JSON.stringify(body)})});
  return {
    list:()=>client.get('/conferences'),create:(draft,creationId)=>client.post('/conferences',{draft,creationId}),
    get:id=>client.get(`/conferences/${id}`),save:(id,revision,draft)=>client.put(`/conferences/${id}`,{revision,draft}),
    publish:(id,revision)=>client.post(`/conferences/${id}/publish`,{revision}),
    audience:(id,offset=0)=>client.get(`/conferences/${id}/audience?offset=${offset}`),
    invite:(id,registrationIds,consent)=>client.post(`/conferences/${id}/invitations`,{registrationIds,consent}),
    preview:id=>client.get(`/conferences/${id}/preview`),calendarStatus:(id,access)=>pub(`/attendees/${id}`,access),
    agenda:{
      publicAgenda:token=>pub(`/events/${token}`),requestAccess:(token,email)=>pub(`/events/${token}/access`,'','POST',{email}),
      portal:(id,access)=>pub(`/attendees/${id}`,access),choose:(id,access,sessionId,selected)=>pub(`/attendees/${id}/choices`,access,'PUT',{sessionId,selected}),
      connectGoogle:(id,access)=>pub(`/attendees/${id}/google/connect`,access,'POST'),
      syncGoogle:(id,access)=>pub(`/attendees/${id}/google/sync`,access,'POST'),
      disconnectGoogle:(id,access)=>pub(`/attendees/${id}/google/disconnect`,access,'POST'),
      calendarFile:async(id,access)=>(await pub<{calendar:string}>(`/attendees/${id}/calendar`,access)).calendar,
    },
    conference:{
      content:id=>client.get(`/conferences/${id}/content`),saveContent:(id,revision,document)=>client.put(`/conferences/${id}/content`,{revision,document}),publishContent:(id,revision)=>client.post(`/conferences/${id}/content/publish`,{revision}),
      announcements:id=>client.get(`/conferences/${id}/updates`),publishAnnouncement:(id,announcementId,document)=>client.put(`/conferences/${id}/updates/${announcementId}`,document),
      readAnnouncements:async(id,access,ids)=>{await pub(`/attendees/${id}/updates`,access,'POST',{ids});},
      ratingDraft:(id,access,sessionId)=>pub(`/attendees/${id}/ratings/${sessionId}`,access),
      saveRatingDraft:(id,access,sessionId,draft)=>pub(`/attendees/${id}/ratings/${sessionId}`,access,'PUT',draft),
      submitRating:(id,access,sessionId,revision)=>pub(`/attendees/${id}/ratings/${sessionId}/submit`,access,'POST',{revision}),
      ratings:id=>client.get(`/conferences/${id}/ratings`),
    },
  };
}
