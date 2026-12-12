import { afterEach, describe, expect, it, vi } from "vitest";
import { attendeeGoogleRequest, googleSessionPayload, isOwnedGoogleEvent, managedGoogleId } from "./attendeeGoogleProvider";
import { demoConference } from "../data/conferenceDemo";
afterEach(()=>vi.unstubAllGlobals());
describe("attendee Google provider boundary",()=>{
  it("owns only the precise attendee/session pair and changes IDs after tombstones",()=>{
    const data=demoConference(),session=data.sessions[0];
    const body=googleSessionPayload(data.event,session,'r1');
    expect(isOwnedGoogleEvent(body,'r1',session.id)).toBe(true);
    expect(isOwnedGoogleEvent(body,'r2',session.id)).toBe(false);
    expect(isOwnedGoogleEvent({id:'personal'},'r1',session.id)).toBe(false);
    expect(managedGoogleId('r1',session.id,0)).toMatch(/^[0-9a-f]{64}$/);
    expect(managedGoogleId('r1',session.id,0)).not.toBe(managedGoogleId('r1',session.id,1));
    expect(body.start.timeZone).toBe('America/Los_Angeles');
    expect(body).not.toHaveProperty('attendees');
  });
  it("targets only a known managed primary-calendar ID and suppresses calendar invitations",async()=>{
    const fetcher=vi.fn().mockResolvedValue(new Response(null,{status:204}));vi.stubGlobal('fetch',fetcher);
    await attendeeGoogleRequest('private-token','known-id','DELETE');
    expect(fetcher.mock.calls[0][0]).toBe('https://www.googleapis.com/calendar/v3/calendars/primary/events/known-id?sendUpdates=none');
    expect(fetcher.mock.calls[0][1].method).toBe('DELETE');
  });
  it("keeps temporary failures distinct from deleted entries without leaking provider payloads",async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(new Response(null,{status:410})).mockResolvedValueOnce(new Response('secret provider diagnostics',{status:503})));
    expect((await attendeeGoogleRequest('token','id')).status).toBe(410);
    await expect(attendeeGoogleRequest('token','id')).rejects.toThrow('temporarily unavailable (503)');
  });
});
