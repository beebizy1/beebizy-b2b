import type { AttendeePortal } from "./attendeeAgenda";

/** Explicit isolated design/demo content. Never used by a live HTTP repository. */
export function demoConference():AttendeePortal {
  const titles=["Better questions. Bigger possibilities.","The teams we want to be part of","From a good idea to a working prototype","A more human kind of leadership","Design for the people in the room","Small experiments, lasting change","The next chapter of community","Turning insight into action","What great collaboration feels like","The art of making things simple","Technology with a human purpose","Build your next bold move","Conversations that move us forward","Making space for fresh perspectives","Take the idea. Make it happen."];
  const speakers=["Maya Chen","Jordan Ellis","Sam Rivera","Alex Morgan","Avery James","Taylor Brooks"];
  const tracks=["Ideas & inspiration","People & leadership","Hands-on practice"];
  const rooms=["Pacific Hall","Cedar Studio","The Workshop"];
  const sessions=Array.from({length:30},(_,i)=>{
    const day=Math.floor(i/15),n=i%15,slot=Math.floor(n/3),hour=[9,10,12,14,15][slot],minute=slot===1||slot===4?30:0;
    const start=`2027-05-${18+day}T${String(hour).padStart(2,'0')}:${String(minute).padStart(2,'0')}:00-07:00`;
    return {id:`00000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,eventId:"conference-demo",title:titles[(n+day*3)%titles.length],description:"A fresh perspective, an honest conversation, and ideas you can put to work. Join this session to explore practical examples with the people building what comes next.",speaker:speakers[(n+day)%speakers.length],room:rooms[n%3],track:tracks[n%3],startsAt:new Date(start).toISOString(),endsAt:new Date(Date.parse(start)+60*60000).toISOString(),capacity:[120,45,30][n%3],reserved:Math.min([120,45,30][n%3],[76,18,21,84,34][n%5]),status:"published" as const,revision:1,updatedAt:"2027-05-01T12:00:00Z",streamUrl:""};
  });
  return {
    event:{id:"conference-demo",title:"Forward Summit",timeZone:"America/Los_Angeles",startsAt:"2027-05-18T09:00:00-07:00",endsAt:"2027-05-19T18:00:00-07:00",imageUrl:null,registrationPath:"/conference-preview"},
    sessions,attendee:{id:"demo-attendee",name:"Alex"},choices:[],feedPath:"",calendar:{configured:false,connected:false,email:null,pending:false,lastSyncedAt:null,error:null},ratings:[],ratingSummaries:[],
    content:{attendeeGuide:{
      beforeArrival:"Check in at the main lobby from 8:00 AM. Pick up your badge before heading to Pacific Hall.",
      localGuide:"The waterfront cafés are a short walk from the west entrance. Take the promenade for a quiet lunch break.",
      wifi:"Choose Harbor Guest. Ask for the access code at check-in.",
      help:"Visit the welcome desk in the main lobby from 8:00 AM to 6:00 PM on both days.",
    },organization:"Forward community",tagline:"Good people. Fresh perspectives. What’s next.",logoUrl:"",accent:"#f4d70b",venueName:"Harbor Conference Center",supportEmail:"",sponsors:[
      {id:"northstar",name:"northstar",tier:"Presenting partner",description:"Helping good ideas find their direction.",logoUrl:"",website:""},
      {id:"openfield",name:"openfield",tier:"Community partner",description:"More room for people and possibilities.",logoUrl:"",website:""},
      {id:"arc",name:"arc",tier:"Experience partner",description:"Connecting the dots between ideas and action.",logoUrl:"",website:""},
    ],exhibitors:[
      {id:"exhibit-1",name:"Northstar Lab",tier:"Innovation",description:"Explore practical tools for your next bold idea. Stop by for a hands-on conversation with the team.",logoUrl:"",website:"",booth:"B01",mapId:"main-hall",areaId:"booth-1"},
      {id:"exhibit-2",name:"Openfield Studio",tier:"Community",description:"Meet the people designing better experiences, one conversation at a time.",logoUrl:"",website:"",booth:"B03",mapId:"main-hall",areaId:"booth-3"},
      {id:"exhibit-3",name:"Arc Collective",tier:"Collaboration",description:"Discover a new way to bring your team’s ideas together.",logoUrl:"",website:"",booth:"B05",mapId:"main-hall",areaId:"booth-5"},
    ],maps:[{id:"main-hall",name:"Ground floor",imageUrl:"",areas:[
      {id:"pacific",label:"Pacific Hall",kind:"room",x:8,y:9,width:27,height:27},
      {id:"cedar",label:"Cedar Studio",kind:"room",x:41,y:9,width:23,height:27},
      {id:"workshop",label:"The Workshop",kind:"room",x:70,y:9,width:22,height:27},
      {id:"coffee",label:"Coffee & conversation",kind:"amenity",x:8,y:43,width:24,height:12},
      ...Array.from({length:6},(_,i)=>({id:`booth-${i+1}`,label:`B0${i+1}`,kind:"booth" as const,x:8+i*14.2,y:65,width:12,height:12})),
      {id:"entry",label:"You arrive here",kind:"amenity",x:36,y:86,width:28,height:9},
    ]}]},
    announcements:[
      {id:"demo-update-1",title:"Your summit starts here",body:"Explore the full agenda, pick the sessions that spark your curiosity, and make these two days your own.",sessionId:null,publishedAt:"2027-05-18T08:00:00-07:00",read:false},
      {id:"demo-update-2",title:"A little room for conversation",body:"Coffee and our partner booths are on the ground floor. Open the venue map to find your way.",sessionId:null,publishedAt:"2027-05-18T08:15:00-07:00",read:false},
    ],
  };
}
