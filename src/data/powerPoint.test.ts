import { describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import {
  entryDocumentSchema,
  emptyEntry,
  entryMissing,
  newCompetition,
  scuTrackQuestion,
  scuTracks,
} from "./competitions";
import {
  deckFile,
  MAX_PPTX_BYTES,
  uploadRequest,
  canAttachDeck,
} from "./powerPoint";
import {
  encryptDeck,
  decryptDeck,
  validateArchive,
} from "@/screens/competitions/powerPointFiles";
import { memoryCompetitions as repo } from "./memory/competitions";

const parts = {
  "[Content_Types].xml": strToU8("types"),
  "ppt/presentation.xml": strToU8("deck"),
  "ppt/slides/slide1.xml": strToU8("slide"),
};
const zip = (files: Record<string, Uint8Array>) =>
  new Uint8Array(zipSync(files)).buffer;
const meta = {
  name: "Campus Loop.pptx",
  id: crypto.randomUUID(),
  count: 1,
  key: "ab".repeat(32),
  iv: "21".repeat(12),
  bytes: 1024,
  url: "local:" + crypto.randomUUID(),
};

describe("PowerPoint attachments", () => {
  it("checks the archive and limits rather than trusting the extension", () => {
    expect(() => validateArchive(zip(parts))).not.toThrow();
    expect(() =>
      validateArchive(zip({ "other.xml": parts["ppt/presentation.xml"] })),
    ).toThrow(/presentation/);
    expect(() =>
      validateArchive(
        zip({ ...parts, "ppt/vbaProject.bin": new Uint8Array(3) }),
      ),
    ).toThrow(/macros/);
    expect(() => validateArchive(new ArrayBuffer(0))).toThrow(/25 MB/);
    expect(() =>
      uploadRequest.parse({ slot: "pitch", bytes: MAX_PPTX_BYTES + 1 }),
    ).toThrow();
    expect(() =>
      deckFile.parse({ ...meta, url: "https://other.example/file" }),
    ).toThrow();
    expect(() => deckFile.parse({ ...meta, count: 101 })).toThrow();
  });
  it("round-trips exact bytes, detecting wrong keys and damaged uploads", async () => {
    const source = zip(parts);
    const { ciphertext, key, iv } = await encryptDeck(source);
    const file = { ...meta, bytes: source.byteLength, key, iv };
    expect(await decryptDeck(file, ciphertext)).toEqual(source);
    await expect(
      decryptDeck({ ...file, key: meta.key }, ciphertext),
    ).rejects.toThrow();
    new Uint8Array(ciphertext)[0] ^= 1;
    await expect(decryptDeck(file, ciphertext)).rejects.toThrow();
  });
  it("accepts a file instead of a deck link and keeps video required for SCU", () => {
    const cfg = { ...newCompetition("Example"), highSchoolLiveRubric: [] };
    const doc = entryDocumentSchema.parse({
      ...emptyEntry("Maya", "maya@example.org"),
      venture: "Campus Loop",
      deckFile: meta,
      answers: { [scuTrackQuestion]: scuTracks[1] },
    });
    expect(entryMissing(cfg, doc)).toContain("Pitch video link");
    expect(entryMissing(cfg, doc)).not.toContain("Pitch deck or link");
    expect(entryMissing(cfg, { ...doc, deckFile: undefined })).toContain(
      "Pitch deck or link",
    );
  });
  it("enforces submission and finalist permissions", () => {
    const draft = {
      submittedAt: null,
      feedbackReleased: false,
      decision: "pending",
    };
    expect(canAttachDeck("pitch", draft, false)).toBe(false);
    expect(canAttachDeck("pitch", draft, true)).toBe(true);
    const submitted = {
      ...draft,
      submittedAt: new Date(),
      decision: "finalist",
    };
    expect(canAttachDeck("pitch", submitted, true)).toBe(false);
    expect(canAttachDeck("final", submitted, true)).toBe(false);
    expect(
      canAttachDeck("final", { ...submitted, feedbackReleased: true }, false),
    ).toBe(true);
  });
  it("preserves decks through revisions, locks the pitch and only exposes the file in assigned details", async () => {
    let p = await repo.create("Deck QA");
    const start = new Date(Date.now() - 60000).toISOString(),
      end = new Date(Date.now() + 86400000).toISOString();
    p = await repo.save(p.id, p.revision, {
      ...p.config,
      published: true,
      opensAt: start,
      closesAt: end,
      virtualStartsAt: start,
      virtualEndsAt: end,
    });
    const g = await repo.start(p.publicToken, "Maya", "maya@example.org");
    let e = (await repo.founder(g.id, g.access)).entry;
    await expect(
      repo.requestDeckUpload(e.id, "invalid", "pitch", 23),
    ).rejects.toThrow();
    const grant = await repo.requestDeckUpload(
      e.id,
      g.access,
      "pitch",
      meta.bytes,
    );
    const deck = { ...meta, id: grant.id, url: "local:" + grant.id };
    const document = {
      ...e.document,
      deckFile: deck,
      venture: "Campus Loop",
      answers: Object.fromEntries(
        p.config.questions.map((q) => [q.id, "An answer"]),
      ),
    };
    e = await repo.saveEntry(e.id, g.access, e.revision, document);
    await expect(
      repo.saveEntry(e.id, g.access, e.revision - 1, document),
    ).rejects.toThrow();
    expect(
      (await repo.founder(g.id, g.access)).entry.document.deckFile,
    ).toEqual(deck);
    e = await repo.submitEntry(e.id, g.access, e.revision);
    await expect(
      repo.requestDeckUpload(e.id, g.access, "pitch", 23),
    ).rejects.toThrow();
    await expect(
      repo.saveEntry(e.id, g.access, e.revision, document),
    ).rejects.toThrow();
    const j = await repo.addJudge(p.id, {
      name: "Ana",
      email: "ana@example.org",
      rounds: ["virtual"],
      conflicts: [],
    });
    expect((await repo.judge(j.id, j.access)).entries).toHaveLength(0);
    const review = await repo.assign(p.id, e.id, j.id, "virtual");
    const view = await repo.judge(j.id, j.access, review.id);
    expect(view.entryDetails?.document.deckFile).toEqual(deck);
    expect(JSON.stringify(view.entries)).not.toContain(deck.key);
    const selected = await repo.updateEntry(p.id, e.id, {
      revision: e.revision,
      decision: "finalist",
      feedbackReleased: true,
    });
    const updated = await repo.saveSlides(
      e.id,
      g.access,
      "",
      selected.revision,
      meta,
    );
    expect(updated.document.slidesFile).toEqual(meta);
    expect(updated.document.deckFile).toEqual(deck);
    expect(updated.history[0].document.deckFile).toEqual(deck);
    await repo.revokeJudge(p.id, j.id);
    await expect(repo.judge(j.id, j.access, review.id)).rejects.toThrow();
  });
});
