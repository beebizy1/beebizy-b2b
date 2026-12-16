import type { ConferenceWorkflowRepository } from "../conferenceWorkflow";
interface Client {get<T>(path:string):Promise<T>;post<T>(path:string,body?:unknown):Promise<T>;put<T>(path:string,body:unknown):Promise<T>}
export function conferenceHttp(client:Client,publicRequest:<T>(path:string,init?:RequestInit)=>Promise<T>):ConferenceWorkflowRepository {
  const pub=<T>(path:string,access='',method='GET',body?:unknown)=>publicRequest<T>(`/public/agenda${path}`,{method,headers:access?{'x-beebizy-agenda-access':access}:{},...(body===undefined?{}:{body:JSON.stringify(body)})});
  return {
    list:()=>client.get('/conferences'),create:(draft,creationId)=>client.post('/conferences',{draft,creationId}),
    social:{
      speakers:token=>pub(`/events/${token}/speakers`),
      speakerList:id=>client.get(`/conferences/${id}/speakers`),
      publishSpeaker:(id,input,original)=>client.put(`/conferences/${id}/speakers`,{input,original}),
      state:(id,access)=>pub(`/attendees/${id}/community`,access),
      write:(id,access,input)=>pub(`/attendees/${id}/community`,access,'POST',input),
      draft:(id,access)=>pub(`/attendees/${id}/community/draft`,access),
      saveDraft:(id,access,draft)=>pub(`/attendees/${id}/community/draft`,access,'PUT',draft),
    },
    admin:{
      dashboard:id=>client.get(`/conferences/${id}/dashboard`),
      roster:(id,filter={})=>{const query=new URLSearchParams();for(const [key,value] of Object.entries(filter))if(value!==undefined&&value!=='')query.set(key,String(value));return client.get(`/conferences/${id}/attendees?${query}`);},
      report:(id,kind)=>client.get(`/conferences/${id}/reports/${kind}`),
      team:id=>client.get(`/conferences/${id}/team`),
      setAdmin:(id,userId,enabled)=>client.put(`/conferences/${id}/team`,{userId,enabled}),
      inviteTeam:(id,email)=>client.post(`/conferences/${id}/team/invite`,{email}),
      imports:id=>client.get(`/conferences/${id}/imports`),
      importAttendees:(id,metadata,rows)=>client.post(`/conferences/${id}/imports`,{...metadata,rows}),
      requests:id=>client.get(`/conferences/${id}/access-requests`),
      reviewRequest:(id,requestId,revision,decision)=>client.put(`/conferences/${id}/access-requests/${requestId}`,{revision,decision}),
      myStaffRequest:id=>client.get(`/conferences/${id}/staff-access`),
      requestStaffAccess:(id,draft)=>client.post(`/conferences/${id}/staff-access`,draft),
      requestEntry:(token,draft)=>pub(`/events/${token}/join`,'','POST',draft),
    },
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
