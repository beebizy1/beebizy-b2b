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
  it("follows a newer saved record when clean without clearing another writer's recovery", () => {
    const s = storage();
    const d = new CompetitionDraft(
      "draft",
      { document: initial, revision: 1 },
      async (revision, document) => ({ document, revision: revision + 1 }),
      s,
      parse,
      () => {},
    );
    const backup = JSON.stringify({
      document: { ...initial, text: "Other device draft" },
      baseRevision: 1,
      writer: "other",
      sequence: 1,
    });
    s.setItem("draft", backup);
    d.receiveSaved({
      document: { ...initial, text: "New saved rules" },
      revision: 2,
    });
    expect(d.state.document.text).toBe("New saved rules");
    expect(d.state.revision).toBe(2);
    expect(s.getItem("draft")).toBe(backup);
    d.stop();
  });
  it("preserves local edits as a visible conflict when another saved revision arrives", () => {
    const s = storage();
    const d = new CompetitionDraft(
      "draft",
      { document: initial, revision: 1 },
      async (revision, document) => ({ document, revision: revision + 1 }),
      s,
      parse,
      () => {},
    );
    d.update({ ...initial, text: "My unfinished rule" });
    d.receiveSaved({
      document: { ...initial, text: "Other saved rule" },
      revision: 2,
    });
    expect(d.state.document.text).toBe("My unfinished rule");
    expect(d.state.status).toBe("conflict");
    expect(JSON.parse(s.getItem("draft")!).document.text).toBe(
      "My unfinished rule",
    );
    d.stop();
  });
  it("adopts a newer query acknowledgement after an in-flight save finishes cleanly", async () => {
    const s = storage();
    let resolve!: (value: {
      document: typeof initial;
      revision: number;
    }) => void;
    const d = new CompetitionDraft(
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
    d.update({ ...initial, text: "My save" });
    const pending = d.flush();
    d.receiveSaved({
      document: { ...initial, text: "Latest server rule" },
      revision: 3,
    });
    resolve({ document: { ...initial, text: "My save" }, revision: 2 });
    await pending;
    expect(d.state.document.text).toBe("Latest server rule");
    expect(d.state.revision).toBe(3);
    d.stop();
  });
  it("acknowledges an unchanged recovered backup so the next reload does not falsely conflict", async () => {
    const s = storage();
    const save = async (revision: number, document: typeof initial) => ({
      document,
      revision: revision + 1,
    });
    const first = new CompetitionDraft(
      "draft",
      { document: initial, revision: 1 },
      save,
      s,
      parse,
      () => {},
    );
    first.update({ ...initial, text: "Recovered work" });
    first.stop();
    const second = new CompetitionDraft(
      "draft",
      { document: initial, revision: 1 },
      save,
      s,
      parse,
      () => {},
    );
    expect(await second.flush()).toBe(true);
    expect(s.getItem("draft")).toBeNull();
    const third = new CompetitionDraft(
      "draft",
      { document: second.state.document, revision: 2 },
      save,
      s,
      parse,
      () => {},
    );
    expect(third.state.status).toBe("saved");
    second.stop();
    third.stop();
  });
  it.each(["resolve", "reject"])(
    "preserves a remounted editor after an old save %ss",
    async (outcome) => {
      const s = storage();
      let resolve!: (value: {
        document: typeof initial;
        revision: number;
      }) => void;
      let reject!: (error: Error) => void;
      const old = new CompetitionDraft(
        "draft",
        { document: initial, revision: 1 },
        () =>
          new Promise((yes, no) => {
            resolve = yes;
            reject = no;
          }),
        s,
        parse,
        () => {},
      );
      old.update({ ...initial, text: "older work" });
      const pending = old.flush();
      old.update({ ...initial, text: "older work changed during save" });
      old.stop();
      const next = new CompetitionDraft(
        "draft",
        { document: initial, revision: 1 },
        async (_, document) => ({ document, revision: 2 }),
        s,
        parse,
        () => {},
      );
      next.update({ ...initial, text: "newer work" });
      if (outcome === "resolve") resolve({ document: initial, revision: 2 });
      else reject(new Error("Offline"));
      await pending;
      expect(JSON.parse(s.getItem("draft")!).document.text).toBe("newer work");
      next.stop();
    },
  );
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

it("does not let an unmounted publisher clear a newer editor's backup", () => {
  const s = storage();
  const old = new CompetitionDraft(
    "draft",
    { document: initial, revision: 1 },
    async () => ({ document: initial, revision: 2 }),
    s,
    parse,
    () => {},
  );
  old.stop();
  const next = new CompetitionDraft(
    "draft",
    { document: initial, revision: 1 },
    async () => ({ document: initial, revision: 2 }),
    s,
    parse,
    () => {},
  );
  next.update({ ...initial, text: "new work" });
  old.loadSaved({ document: initial, revision: 2 });
  expect(JSON.parse(s.getItem("draft")!).document.text).toBe("new work");
  next.stop();
});
