import { describe, expect, it } from "vitest";
import { agendaDays, attendeeCalendar, chosenSessions, sessionDay, sessionDocumentSchema, sessionsOverlap, type AgendaSession } from "./attendeeAgenda";

const session: AgendaSession = { id:"session-1",eventId:"event-1",title:"Design, together",description:"First line\nSecond line",speaker:"Ana",room:"Hall A",track:"Design",startsAt:"2027-03-21T09:00:00-07:00",endsAt:"2027-03-21T10:00:00-07:00",status:"published",capacity:10,revision:3,reserved:2,updatedAt:"2027-03-01T12:00:00Z" };
const event = {id:"event-1",title:"Two-day conference",timeZone:"America/Los_Angeles",startsAt:session.startsAt,endsAt:"2027-03-22T18:00:00-07:00",imageUrl:null,registrationPath:"/e/example"};
describe("attendee agenda",()=>{
  it("requires a valid positive session window and capacity",()=>{
    const {id:_,eventId:_e,revision:_r,reserved:_c,updatedAt:_u,...document}=session;
    expect(sessionDocumentSchema.safeParse(document).success).toBe(true);
    expect(sessionDocumentSchema.safeParse({...document,endsAt:document.startsAt}).success).toBe(false);
    expect(sessionDocumentSchema.safeParse({...document,capacity:0}).success).toBe(false);
  });
  it("detects overlapping parallel sessions while allowing back-to-back choices",()=>{
    expect(sessionsOverlap(session,{...session,startsAt:"2027-03-21T09:30:00-07:00"})).toBe(true);
    expect(sessionsOverlap(session,{...session,startsAt:session.endsAt,endsAt:"2027-03-21T11:00:00-07:00"})).toBe(false);
    expect(sessionsOverlap(session,{...session,startsAt:"2027-03-22T09:00:00-07:00",endsAt:"2027-03-22T10:00:00-07:00"})).toBe(false);
  });
  it("groups by the event time zone across midnight",()=>{
    expect(sessionDay({...session,startsAt:"2027-03-22T01:00:00Z"},event.timeZone)).toBe("2027-03-21");
  });
  it("keeps all event days visible without requiring a session on each day",()=>{
    expect(agendaDays(event, [session])).toEqual(["2027-03-21", "2027-03-22"]);
    expect(agendaDays({...event, startsAt:"2027-03-13T23:00:00-08:00", endsAt:"2027-03-15T00:30:00-07:00"},[])).toEqual(["2027-03-13","2027-03-14","2027-03-15"]);
  });
  it("shows all options but builds a personal schedule from only selected published sessions",()=>{
    const sessions=Array.from({length:15},(_,i)=>({...session,id:`session-${i}`}));
    const choices=sessions.slice(0,5).map(s=>({sessionId:s.id,selected:true,revision:1,updatedAt:session.updatedAt}));
    expect(chosenSessions(sessions,choices)).toHaveLength(5);
    expect(sessions).toHaveLength(15);
    expect(chosenSessions(sessions.map(s=>({...s,status:"cancelled"})),choices)).toHaveLength(0);
  });
  it("keeps calendar IDs stable, escapes text and publishes cancellation tombstones",()=>{
    const choice={sessionId:session.id,selected:true,revision:1,updatedAt:session.updatedAt};
    const active=attendeeCalendar(event,"attendee-1",[session],[choice]);
    expect(active).toContain("UID:session-1.attendee-1@agenda.beebizy.com");
    expect(active).toContain("DTSTART:20270321T160000Z");
    expect(active).toContain("SUMMARY:Design\\, together");
    expect(active).toContain("DESCRIPTION:First line\\nSecond line");
    const cancelled=attendeeCalendar(event,"attendee-1",[session],[{...choice,selected:false,revision:2}]);
    expect(cancelled).toContain("STATUS:CANCELLED");
    expect(cancelled).toContain("SEQUENCE:5");
    expect(cancelled).toContain("UID:session-1.attendee-1@agenda.beebizy.com");
    expect(attendeeCalendar(event,"attendee-2",[session],[choice])).not.toContain("attendee-1@");
  });
  it("prevents ICS line injection and folds Unicode by UTF-8 bytes",()=>{
    const text=attendeeCalendar(event,"attendee-1",[{...session,title:"東京".repeat(60)+"\r\nBEGIN:VALARM"}],[{sessionId:session.id,selected:true,revision:1,updatedAt:session.updatedAt}]);
    expect(text).not.toContain("\r\nBEGIN:VALARM");
    for(const line of text.split("\r\n"))expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });
});
