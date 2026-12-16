import { describe, expect, it } from "vitest";
import { pitchSource } from "./pitchVideo";

describe("BuzzPitch inline playback", () => {
  it.each([
    "https://youtu.be/Abc123_45-x?si=remove",
    "https://www.youtube.com/watch?v=Abc123_45-x",
    "https://m.youtube.com/shorts/Abc123_45-x",
    "https://www.youtube-nocookie.com/embed/Abc123_45-x",
  ])("normalizes %s", (url) => {
    expect(pitchSource(url)).toMatchObject({
      kind: "embed",
      source:
        "https://www.youtube-nocookie.com/embed/Abc123_45-x?playsinline=1&autoplay=1",
      original: url,
    });
  });
  it("retains unlisted video access while stripping unrelated settings", () => {
    for (const url of [
      "https://vimeo.com/124729/abcd123",
      "https://player.vimeo.com/video/124729?h=abcd123&loop=true",
    ]) {
      expect(pitchSource(url)?.source).toBe(
        "https://player.vimeo.com/video/124729?dnt=1&autoplay=1&h=abcd123",
      );
    }
    expect(
      pitchSource(
        "https://drive.google.com/file/d/jp-1_2/view?resourcekey=key-1&usp=sharing",
      )?.source,
    ).toBe("https://drive.google.com/file/d/jp-1_2/preview?resourcekey=key-1");
    const id = "a".repeat(32);
    expect(pitchSource("https://www.loom.com/share/" + id)?.source).toBe(
      "https://www.loom.com/embed/" + id,
    );
  });
  it("preserves signed media links for the native player", () => {
    const original = "https://media.example.com/pitch.MP4?sig=test";
    expect(pitchSource(original)).toMatchObject({
      kind: "file",
      source: original,
    });
  });
  it.each([
    "",
    "https://",
    "javascript:alert(1)",
    "http://site.test/video.mp4",
    "https://guest:password@youtube.com/watch?v=Abc123_45-x",
  ])("rejects %s", (url) => expect(pitchSource(url)).toBeNull());
  it.each([
    "https://youtu.be.evil.example/Abc123_45-x",
    "https://youtube.com:8000/embed/Abc123_45-x",
    "https://site.test/watch?v=Abc123_45-x",
    "https://vimeo.com/123/xyz/else",
    "https://site.test/?url=a.mp4",
    "https://youtube.com/watch?v=bad",
  ])("uses a link only for %s", (url) =>
    expect(pitchSource(url)?.kind).toBe("link"),
  );
});
