import { describe, it, expect } from "vitest";
import { CompetitionDraft, type DraftStorage } from "./competitionDraft";
import { DataError } from "./adapter";
function storage(): DraftStorage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => {
      m.set(k, v);
    },
    removeItem: (k) => {
      m.delete(k);
    },
  };
}
const parse = (v: unknown) =>
  v as { text: string; nested: { answers: string[] } };
const initial = { text: "old", nested: { answers: ["a", "b"] } };
describe("competition draft recovery", () => {
  it("backs up every nested field immediately and restores the full unfinished document", () => {
    const s = storage();
    const d = new CompetitionDraft(
      "draft",
      { document: initial, revision: 1 },
      async () => ({ document: initial, revision: 2 }),
      s,
      parse,
      () => {},
    );
    const next = { text: "new", nested: { answers: ["edited", "another"] } };
    d.update(next);
    d.stop();
    const restored = new CompetitionDraft(
      "draft",
      { document: initial, revision: 1 },
      async () => ({ document: initial, revision: 2 }),
      s,
      parse,
      () => {},
    );
    expect(restored.state.document).toEqual(next);
    expect(restored.state.dirty).toBe(true);
    restored.stop();
  });
  it("serializes edits made during a save and acknowledges only the latest version", async () => {
    const s = storage();
    let resolve: (v: {
      document: typeof initial;
      revision: number;
    }) => void = () => {};
    const revisions: number[] = [];
    const d = new CompetitionDraft(
      "draft",
      { document: initial, revision: 1 },
      async (revision, document) => {
        revisions.push(revision);
        if (revisions.length === 1)
          return new Promise((r) => {
            resolve = r;
          });
        return { document, revision: revision + 1 };
      },
      s,
      parse,
      () => {},
    );
    d.update({ ...initial, text: "first" });
    const flushing = d.flush();
    d.update({ ...initial, text: "second" });
    resolve({ document: { ...initial, text: "first" }, revision: 2 });
    await flushing;
    expect(revisions).toEqual([1, 2]);
    expect(d.state.document.text).toBe("second");
    expect(d.state.revision).toBe(3);
    expect(s.getItem("draft")).toBeNull();
    d.stop();
  });
  it("preserves work on a server conflict and never replaces it with a late response", async () => {
    const s = storage();
    const d = new CompetitionDraft(
      "draft",
      { document: initial, revision: 2 },
      async () => {
        throw new DataError("conflict", "Another window saved.");
      },
      s,
      parse,
      () => {},
    );
    d.update({ ...initial, text: "local" });
    expect(await d.flush()).toBe(false);
    expect(d.state.status).toBe("conflict");
    expect(JSON.parse(s.getItem("draft")!).document.text).toBe("local");
    d.stop();
  });
  it("protects another window's newer device backup from an old acknowledgement", async () => {
    const s = storage();
    let resolve: (v: {
      document: typeof initial;
      revision: number;
    }) => void = () => {};
    const first = new CompetitionDraft(
      "draft",
      { document: initial, revision: 1 },
      () =>
        new Promise((r) => {
          resolve = r;
        }),
      s,
      parse,
      () => {},
    );
    first.update({ ...initial, text: "first" });
    const saving = first.flush();
    const second = new CompetitionDraft(
      "draft",
      { document: initial, revision: 1 },
      async () => ({ document: initial, revision: 2 }),
      s,
      parse,
      () => {},
    );
    second.update({ ...initial, text: "second" });
    resolve({ document: { ...initial, text: "first" }, revision: 2 });
    await saving;
    expect(JSON.parse(s.getItem("draft")!).document.text).toBe("second");
    first.stop();
    second.stop();
  });
});

it("does not let an unmounted publisher clear a newer editor's backup",()=>{const s=storage();const old=new CompetitionDraft("draft",{document:initial,revision:1},async()=>({document:initial,revision:2}),s,parse,()=>{});old.stop();const next=new CompetitionDraft("draft",{document:initial,revision:1},async()=>({document:initial,revision:2}),s,parse,()=>{});next.update({...initial,text:"new work"});old.loadSaved({document:initial,revision:2});expect(JSON.parse(s.getItem("draft")!).document.text).toBe("new work");next.stop();});
