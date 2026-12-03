import { afterEach, describe, expect, it, vi } from "vitest";
import { privateEditorDraftKeySchema, RegistrationGuestDraftRecovery, registrationGuestDraftSchema, type RegistrationGuestDraft, type RegistrationGuestDraftRepository } from "./registrationGuestDraft";

const running: RegistrationGuestDraftRecovery[] = [];
const device = () => { const map = new Map<string, string>(); return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value); } }; };
function repository(): RegistrationGuestDraftRepository {
  const map = new Map<string, RegistrationGuestDraft>();
  return {
    async get(event, key) { return structuredClone(map.get(`${event}:${key}`) ?? null); },
    async save(event, key, draft) { const scope = `${event}:${key}`; const current = map.get(scope); if (!current || current.revision < draft.revision) map.set(scope, structuredClone(draft)); return structuredClone(map.get(scope)!); },
  };
}
function editor(repo: RegistrationGuestDraftRepository, storage = device(), event = "event-1", key = "add-guest", user = "user-1") {
  const item = new RegistrationGuestDraftRecovery(repo, event, key, `${user}:${event}:${key}`, storage, false, { firstName: "", lastName: "" });
  running.push(item); return item;
}
afterEach(() => { running.forEach(item => item.stop()); running.length = 0; vi.restoreAllMocks(); });

describe("private organizer guest drafts", () => {
  it("accepts the keys used by every live conference editor",()=>{
    const eventId="evt_conference_00000000-0000-4000-8000-000000000001";
    for(const key of ["conference-new",`conference-${eventId}`,`conference-content-${eventId}`,`conference-update-${eventId}`,`conference-team-${eventId}`,`conference-access-${eventId}`,`conference-import-${eventId}`,`conference-invites-${eventId}`,`conference-session-${eventId}-00000000-0000-4000-8000-000000000002`])expect(privateEditorDraftKeySchema.safeParse(key).success).toBe(true);
  });
  it("keeps existing editor keys valid without allowing unrelated or malformed namespaces",()=>{
    for(const key of ["vendor-new","vendor-vend_123","competition-new","competition-judge-judge_123","competition-message-program_123"])expect(privateEditorDraftKeySchema.safeParse(key).success).toBe(true);
    for(const key of ["new-organization","conference-other-event","conference-new/other","conference-content-evt_conference_not-a-uuid"])expect(privateEditorDraftKeySchema.safeParse(key).success).toBe(false);
  });
  it("loads published defaults without discarding a slower unfinished server form",async()=>{
    const repo=repository();const values={name:"Unfinished vendor",phone:"new unsaved phone",category:"Decor",cost:"550"};
    await repo.save("event-1","vendor-edit",{values,revision:1000,discarded:false});
    const get=repo.get;let release!:()=>void;
    repo.get=async(...args)=>{await new Promise<void>(resolve=>{release=resolve;});return get(...args);};
    const form=editor(repo,device(),"event-1","vendor-edit");const loading=form.start(()=>{});
    form.setBaseline({name:"Published vendor",phone:"old phone"});
    expect(form.state.revision).toBe(0);expect(form.state.discarded).toBe(true);
    release();await loading;
    expect(form.state.values).toEqual(values);expect(form.state.discarded).toBe(false);
    await form.flush();expect((await get("event-1","vendor-edit"))?.values).toEqual(values);
  });
  it("recovers all sponsor fields privately and clears the draft only after an explicit save", async () => {
    const repo = repository();
    const storage = device();
    const first = editor(repo, storage, "event-1", "sponsor-new");
    await first.start(() => {});
    const values = {
      companyName: "Community Sponsor", tier: "custom", amount: "250",
      logoUrl: "https://example.com/logo.png", contactName: "Jordan",
      contactEmail: "jordan@example.com", notes: "Unfinished\nbenefits", status: "confirmed",
    };
    first.setValues(values);
    await first.flush();
    first.stop();
    const recovered = editor(repo, device(), "event-1", "sponsor-new");
    await recovered.start(() => {});
    expect(recovered.state.values).toEqual(values);
    expect(recovered.state.discarded).toBe(false);
    expect(editor(repo, storage, "event-2", "sponsor-new").state.discarded).toBe(true);
    recovered.complete(values, { companyName: "", logoUrl: "" });
    await recovered.flush();
    expect((await repo.get("event-1", "sponsor-new"))?.discarded).toBe(true);
  });
  it("recovers an event's HubSpot list selection and search on another device without enabling sync", async () => {
    const repo = repository();
    const first = editor(repo, device(), "event-1", "hubspot-registration-list");
    await first.start(() => {});
    const values = { listId: "123", listName: "Demo Day registrations", search: "Demo", offset: "100" };
    first.setValues(values); await first.flush(); first.stop();
    const otherDevice = editor(repo, device(), "event-1", "hubspot-registration-list");
    await otherDevice.start(() => {});
    expect(otherDevice.state.values).toEqual(values);
    expect(otherDevice.state.discarded).toBe(false);
    expect((await repo.get("event-1", "hubspot-registration-list"))?.values).not.toHaveProperty("enabled");
  });
  it("clears an earlier recovery warning when a restarted editor successfully reads an empty server draft", async () => {
    const repo = repository(); const get = vi.spyOn(repo, "get").mockRejectedValueOnce(new Error("Session not ready"));
    const item = editor(repo); await item.start(() => {}); expect(item.state.message).toContain("Server recovery unavailable");
    item.stop(); get.mockResolvedValueOnce(null); await item.start(() => {});
    expect(item.state.message).toBe(""); expect(item.state.discarded).toBe(true);
  });
  it("recovers both names and all custom fields after refresh without submitting a registration", async () => {
    const repo = repository(); const storage = device(); const first = editor(repo, storage); await first.start(() => {});
    const values = { firstName: "María Elena ", lastName: "de la Cruz-Taylor", contact: "qa@example.invalid", segment: "General", organization: "School", status: "pending", "T-shirt size": "M", Notes: "Unfinished\nnotes " };
    first.setValues(values); await first.flush(); first.stop();
    const refreshed = editor(repo, storage); await refreshed.start(() => {});
    expect(refreshed.state.values).toEqual(values);
    expect((await repo.get("event-1", "add-guest"))?.values).toEqual(values);
    expect(registrationGuestDraftSchema.safeParse(await repo.get("event-1", "add-guest")).success).toBe(true);
    expect(editor(repository(), storage, "event-1", "add-guest", "other-user").state.values.firstName).toBe("");
    expect(editor(repository(), storage, "other-event").state.values.firstName).toBe("");
  });
  it("sends the latest edit after a slow earlier save finishes", async () => {
    const repo = repository(); const save = repo.save;
    let release!: () => void; let calls = 0;
    repo.save = async (...args) => { if (++calls === 1) await new Promise<void>(resolve => { release = resolve; }); return save(...args); };
    const item = editor(repo); await item.start(() => {});
    item.setValues({ firstName: "First", lastName: "Draft" }); const pending = item.flush();
    item.setValues({ firstName: "Newest", lastName: "Draft" }); release(); await pending;
    expect((await repo.get("event-1", "add-guest"))?.values.firstName).toBe("Newest");
  });
  it("uses a tombstone so a delayed save cannot restore a completed guest entry", async () => {
    const repo = repository(); const storage = device(); const item = editor(repo, storage); await item.start(() => {});
    item.setValues({ firstName: "Carlin", lastName: "Putman" }); await item.flush(); const old = await repo.get("event-1", "add-guest");
    item.complete(item.state.values); await item.flush(); await repo.save("event-1", "add-guest", old!);
    expect((await repo.get("event-1", "add-guest"))?.discarded).toBe(true);
    expect(editor(repo, storage).state.values).toEqual({ firstName: "", lastName: "" });
  });
  it("keeps the device copy when the server fails and retains newer edits when an earlier submit finishes", async () => {
    const storage = device(); const repo = repository(); repo.save = async () => { throw new Error("Offline"); };
    const item = editor(repo, storage); await item.start(() => {});
    const submitted = { firstName: "Old", lastName: "Draft" }; item.setValues(submitted);
    item.setValues({ firstName: "New", lastName: "Draft" }); item.complete(submitted); await item.flush();
    expect(item.state.discarded).toBe(false); expect(item.state.message).toContain("Device copy saved");
    expect(editor(repository(), storage).state.values.firstName).toBe("New");
  });
  it("asks before replacing a device draft with a newer server draft", async () => {
    const repo = repository(); const storage = device(); const deviceDraft = editor(repo, storage);
    deviceDraft.setValues({ firstName: "Device", lastName: "Copy" }); deviceDraft.stop();
    const remote = { values: { firstName: "Server", lastName: "Copy" }, revision: Date.now() + 10, discarded: false };
    await repo.save("event-1", "add-guest", remote);
    const next = editor(repo, storage); await next.start(() => {});
    expect(next.state.values.firstName).toBe("Device"); expect(next.state.remote?.values.firstName).toBe("Server");
    next.resolve(true); expect(next.state.values.firstName).toBe("Server");
  });
  it("detects simultaneous device edits with the same timestamp instead of claiming both were saved", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    const repo = repository(); const first = editor(repo); const second = editor(repo);
    await first.start(() => {}); await second.start(() => {});
    first.setValues({ firstName: "First", lastName: "Device" }); second.setValues({ firstName: "Second", lastName: "Device" });
    await first.flush(); await second.flush();
    expect(second.state.values.firstName).toBe("Second"); expect(second.state.remote?.values.firstName).toBe("First");
  });
});
