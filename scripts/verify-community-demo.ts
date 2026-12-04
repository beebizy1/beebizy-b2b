import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import { db } from "../src/server/db.ts";
import * as s from "../src/server/schema.ts";
import { installQaNeonDns } from "./qa-neon-network.ts";
import { createConference, publishConference, conferenceWorkspace } from "../src/server/conferenceWorkflow.ts";
import { blankConferenceSetup,newSetupSession } from "../src/data/conferenceSetup.ts";
import { createAgendaAccess } from "../src/server/agendaStore.ts";
import { communityState,communityWrite,directory,publishSpeaker } from "../src/server/conferenceCommunity.ts";
import type {CommunityInput} from "../src/data/conferenceCommunity.ts";
import type {RequestContext} from "../src/server/auth.ts";

const close=installQaNeonDns();
const origin='https://beebizy-studio-preview.vercel.app';
const id='5808d97a-12b3-46da-aae0-e7e8eef5bf0f',eventId='evt_conference_'+id;
const sessions=['c2ac2963-658b-43b7-b2bf-ac6d28ad6668','f299bb56-ac4b-40bb-8b9a-12aacb631410'];
const title='Community Summit (Fictional Demo)';
function uuid(key:string){
  const h=createHash('sha256').update(eventId+key).digest('hex');
  return h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20,32);
}
try{
  const [source]=await db.select().from(s.events).where(eq(s.events.id,'evt_conference_dec35f82-ba0f-4605-94ed-d0518bb4ede2'));
  assert.ok(['Forward Summit (Demo)','PCC Future of Work Conference'].includes(source.title));
  const [seat]=await db.select().from(s.workspaceMembers).where(and(eq(s.workspaceMembers.workspaceId,source.workspaceId),eq(s.workspaceMembers.email,'tarang@beebizy.com')));
  assert.equal(seat.role,'owner');
  const ctx:RequestContext={workspaceId:seat.workspaceId,userId:seat.userId,email:seat.email,role:'owner'};
  const day='2027-03-22',draft={...blankConferenceSetup(),title,organization:'Beebizy demo',tagline:'A fictional conference for exploring attendee conversations.',firstDay:day,lastDay:day,step:3};
  const names=['Maya Chen','Jordan Ellis','Riley Morgan'];
  draft.sessions=sessions.map((sessionId,i)=>({...newSetupSession(day),id:sessionId,title:i?'Community by design':'Opening panel',speaker:names[i],room:'Forum',start:i?'11:00':'09:00',end:i?'12:00':'10:00',description:i?'How small teams welcome a new community.':'A conversation about accessible events.'}));
  let record=await createConference(ctx,{creationId:id,draft});
  assert.equal(record.title,title);
  if(!record.publishedRevision)await publishConference(ctx,eventId,{revision:record.revision});
  record=await conferenceWorkspace(ctx,eventId);
  const grants=[];
  for(let i=0;i<3;i++){
    const guestId='att_social_demo_'+uuid('g'+i),reg='reg_social_demo_'+uuid('r'+i);
    await db.insert(s.guests).values({id:guestId,workspaceId:ctx.workspaceId,name:names[i],contact:'community-summit-demo-'+i+'@example.com'}).onConflictDoNothing();
    await db.insert(s.registrations).values({id:reg,eventId,workspaceId:ctx.workspaceId,guestId,status:'confirmed'}).onConflictDoNothing();
    grants.push(await createAgendaAccess(reg));
    if(i<2){
      const [present]=await db.select().from(s.conferencePeople).where(eq(s.conferencePeople.registrationId,reg));
      if(!present?.speaker)await publishSpeaker(ctx,eventId,{original:null,input:{registrationId:reg,speaker:true,title:i?'Community program lead':'Conference designer',bio:i?'Jordan builds mentoring programs and hosts small-group workshops. Fictional demo speaker.':'Maya designs accessible events and leads the opening discussion. Fictional demo speaker.',photo:'',sessionIds:[sessions[i]]}});
    }
  }
  const write=(i:number,input:CommunityInput)=>communityWrite(grants[i].id,grants[i].access,input);
  const read=(i:number)=>communityState(grants[i].id,grants[i].access);
  const post=(i:number,key:string,body:string,patch:{parent?:string;sessionId?:string;peer?:string}={})=>write(i,{kind:'post',id:uuid(key),body,parent:null,sessionId:null,peer:null,...patch});
  const speakers=await directory(eventId);assert.equal(speakers.length,2);
  const maya=speakers.find(p=>p.name===names[0])!;
  await write(2,{kind:'networking',enabled:true});
  await write(0,{kind:'networking',enabled:true});
  assert.ok((await read(0)).people.some(p=>p.name===names[2]));
  assert.ok(!(await read(1)).people.some(p=>p.name===names[2]));
  await post(2,'topic','Anyone joining the opening panel? I would love to meet other first-time attendees.');
  await post(1,'reply','I will be there. Let’s meet by the Forum entrance.',{parent:uuid('topic')});
  await post(2,'question','How do you make a panel welcoming for first-time attendees?',{sessionId:sessions[0]});
  await post(0,'answer','We take the first question in writing and give people a minute to think.',{sessionId:sessions[0],parent:uuid('question')});
  await post(2,'private','Thanks for the panel, Maya. Which workshop would you suggest next?',{peer:maya.id});
  const inbox=(await read(0)).posts.find(p=>p.id===uuid('private'))!;
  assert.ok(inbox.peer);
  await post(0,'private-reply','Try Community by design at 11. Jordan has a hands-on exercise.',{peer:inbox.peer});
  assert.ok((await read(2)).posts.some(p=>p.id===uuid('private-reply')));
  assert.ok(!(await read(1)).posts.some(p=>p.id===uuid('private')||p.id===uuid('private-reply')));
  await write(2,{kind:'networking',enabled:false});assert.ok(!(await read(0)).people.some(p=>p.name===names[2]));
  await write(2,{kind:'networking',enabled:true});
  await assert.rejects(()=>communityState(grants[0].id,grants[2].access));
  await assert.rejects(()=>post(2,'wrong-session','Out of scope',{sessionId:randomUUID()}));
  await assert.rejects(()=>post(2,'wrong-peer','Out of scope',{peer:randomUUID()}));
  await assert.rejects(()=>post(1,'private-thread','Invalid parent',{parent:uuid('private')}));
  const choices=grants.map((g,i)=>'<li><a href="'+origin+'/agenda/'+g.id+'#access='+g.access+'">'+names[i]+' ('+(i===2?'attendee':'speaker')+')</a></li>').join('');
  await writeFile('/Users/tarang/Downloads/Beebizy Community Summit - Demo Access.html','<!doctype html><meta name="viewport" content="width=device-width"><title>Community Summit demo</title><main style="max-width:600px;margin:10vh auto;padding:20px;font:18px/1.8 system-ui"><h1>Community Summit</h1><p>Private demo invitations for fictional people. Open Riley’s agenda, tap Event menu, then choose Community board, Panel Q&amp;A, Networking or Private messages. Open Maya’s agenda to see the speaker’s inbox.</p><ul>'+choices+'</ul><p><a href="'+origin+record.publicPath+'">Public attendee view</a></p></main>',{mode:0o600});
  console.log(JSON.stringify({publicPath:record.publicPath,eventId,speakers:speakers.length,privateRecipientCheck:true,optOutCheck:true}));
}finally{await close();}
