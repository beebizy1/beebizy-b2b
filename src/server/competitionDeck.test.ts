import { describe, expect, it, vi } from "vitest";
import { emptyEntry } from "../data/competitions";
import { requestDeckUpload, saveCompetitionEntry } from "./competitions";

const { grant, sign, head } = vi.hoisted(() => ({
  grant: vi.fn(),
  sign: vi.fn(),
  head: vi.fn(),
}));
vi.mock("./db.ts", () => ({ db: {} }));
vi.mock("./competitionAccess.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./competitionAccess")>()),
  founderGrant: grant,
}));
vi.mock("@vercel/blob/client", () => ({
  generateClientTokenFromReadWriteToken: sign,
}));
vi.mock("@vercel/blob", () => ({ head }));

const row = {
  id: crypto.randomUUID(),
  email: "founder@example.org",
  document: {},
  submittedAt: null,
};
const p = {
  config: {
    published: true,
    questions: [],
    opensAt: "2000-01-01T00:00:00Z",
    closesAt: "2100-01-01T00:00:00Z",
  },
};
const id = crypto.randomUUID();
const path = "buzzpitch/" + row.id + "/pitch/" + id + ".bin";
const url = "https://sample.public.blob.vercel-storage.com/" + path;
const file = {
  id,
  url,
  name: "Demo.pptx",
  count: 2,
  bytes: 32000,
  key: "af".repeat(32),
  iv: "21".repeat(12),
};
const access = { verifiedEmail: row.email };

describe("competition attachment storage", () => {
  it("checks founder access and the application window before signing a single immutable path", async () => {
    const upload = () =>
      requestDeckUpload(row.id, access, { slot: "pitch", bytes: file.bytes });
    grant
      .mockRejectedValueOnce(new Error("Not allowed"))
      .mockResolvedValueOnce({
        row,
        p: { config: { ...p.config, published: false } },
      })
      .mockResolvedValueOnce({ row, p });
    await expect(upload()).rejects.toThrow("Not allowed");
    await expect(upload()).rejects.toThrow("not open");
    expect(sign).not.toHaveBeenCalled();
    sign.mockResolvedValueOnce("test");
    const result = await upload();
    expect(grant).toHaveBeenCalledWith(row.id, access);
    expect(result.pathname).toBe(
      "buzzpitch/" + row.id + "/pitch/" + result.id + ".bin",
    );
    expect(sign).toHaveBeenCalledWith({
      pathname: result.pathname,
      maximumSizeInBytes: file.bytes + 16,
      allowedContentTypes: ["application/octet-stream"],
      allowOverwrite: false,
      addRandomSuffix: false,
      validUntil: expect.any(Number),
    });
  });

  it("rejects foreign paths, wrong stores, truncated blobs and missing uploads before writing", async () => {
    grant.mockResolvedValue({ row, p });
    const save = (url: string) =>
      saveCompetitionEntry(row.id, access, {
        revision: 1,
        document: {
          ...emptyEntry("Maya", row.email),
          deckFile: { ...file, url },
        },
      });
    await expect(
      save(url.replace(row.id, crypto.randomUUID())),
    ).rejects.toThrow("different application");
    expect(head).not.toHaveBeenCalled();
    const blob = {
      url,
      size: file.bytes + 16,
      contentType: "application/octet-stream",
    };
    head
      .mockResolvedValueOnce(blob)
      .mockResolvedValueOnce({ ...blob, size: file.bytes })
      .mockRejectedValueOnce(new Error());
    await expect(save(url.replace("sample.", "other."))).rejects.toThrow(
      "did not match",
    );
    await expect(save(url)).rejects.toThrow("did not match");
    await expect(save(url)).rejects.toThrow("Could not verify");
    expect(head.mock.calls).toEqual([[path], [path], [path]]);
  });
});
