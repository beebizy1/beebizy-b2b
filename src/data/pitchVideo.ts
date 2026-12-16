export type PitchSource = {
  kind: "file" | "embed" | "link";
  source: string;
  original: string;
  host: string;
};

// Keep submitted URLs out of iframes. Rebuild each supported provider's
// player from its video ID and preserve only documented sharing parameters.
export function pitchSource(raw: string): PitchSource | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const original = url.href;
  const host = url.hostname.replace(/^www\./, "");
  const path = url.pathname;
  const embed = (source: string): PitchSource => ({
    kind: "embed",
    source,
    original,
    host,
  });
  if (!url.port) {
    let id: string | undefined;
    if (host === "youtu.be") id = path.match(/^\/([\w-]{11})\/?$/)?.[1];
    if (
      ["youtube.com", "m.youtube.com", "youtube-nocookie.com"].includes(host)
    ) {
      id =
        path === "/watch"
          ? (url.searchParams.get("v") ?? undefined)
          : path.match(/^\/(?:embed|live|shorts)\/([\w-]{11})\/?$/)?.[1];
    }
    if (id && /^[\w-]{11}$/.test(id)) {
      return embed(
        "https://www.youtube-nocookie.com/embed/" +
          id +
          "?playsinline=1&autoplay=1",
      );
    }
    if (host === "vimeo.com" || host === "player.vimeo.com") {
      const v = path.match(/^\/(?:video\/)?(\d+)(?:\/([a-z0-9]+))?\/?$/i);
      if (v) {
        const hash = v[2] ?? url.searchParams.get("h");
        const extra = hash && /^[a-z0-9]+$/i.test(hash) ? "&h=" + hash : "";
        return embed(
          "https://player.vimeo.com/video/" +
            v[1] +
            "?dnt=1&autoplay=1" +
            extra,
        );
      }
    }
    if (host === "loom.com") {
      const loom = path.match(/^\/(?:share|embed)\/([a-f0-9]{32})\/?$/i);
      if (loom) return embed("https://www.loom.com/embed/" + loom[1]);
    }
    if (host === "drive.google.com") {
      const drive = path.match(
        /^\/file\/d\/([\w-]+)(?:\/(?:view|preview))?\/?$/,
      );
      if (drive) {
        const key = url.searchParams.get("resourcekey");
        return embed(
          "https://drive.google.com/file/d/" +
            drive[1] +
            "/preview" +
            (key && /^[\w-]+$/.test(key) ? "?resourcekey=" + key : ""),
        );
      }
    }
  }
  return {
    kind: /\.(?:mp4|webm|m4v|mov)$/i.test(path) ? "file" : "link",
    source: original,
    original,
    host,
  };
}
