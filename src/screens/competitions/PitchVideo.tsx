import { useState } from "react";
import { ExternalLink, Play, Pin, PinOff } from "lucide-react";
import { pitchSource } from "@/data/pitchVideo";

export function PitchVideo({
  url,
  venture,
  preview = false,
}: {
  url: string;
  venture: string;
  preview?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pin, setPin] = useState(true);
  const media = pitchSource(url);
  if (!media) return null;
  const title = venture.trim() || "Startup";
  const label = preview ? "Preview pitch video" : "Play pitch video";
  const link = (
    <a
      href={media.original}
      target="_blank"
      rel="noreferrer noopener"
      className="inline-flex min-h-9 items-center gap-1 text-xs font-semibold underline underline-offset-4"
    >
      Open original video <ExternalLink size={13} aria-hidden="true" />
    </a>
  );
  if (failed || media.kind === "link")
    return (
      <div className="rounded-xl border border-hairline px-4 py-3 text-sm">
        <p role="status">
          {failed
            ? "This video couldn’t play here. Try the original link or check viewing permissions."
            : "This host needs its own player. Open the video in a new tab."}
        </p>
        {link}
      </div>
    );
  const pinned = !preview && pin && open;
  return (
    <div
      className={
        "min-w-0 self-start rounded-xl bg-card " +
        (pinned ? "sticky top-1 z-10 shadow-sm" : "")
      }
    >
      {open ? (
        <div className="flex justify-center overflow-hidden rounded-xl bg-black">
          {media.kind === "file" ? (
            <video
              controls
              playsInline
              autoPlay
              src={media.source}
              aria-label={title + " pitch video"}
              className="aspect-video w-full object-contain"
              style={{ maxHeight: pinned ? "32dvh" : "60dvh" }}
              onError={() => setFailed(true)}
            />
          ) : (
            <iframe
              title={title + " pitch video"}
              src={media.source}
              allowFullScreen
              referrerPolicy="strict-origin"
              allow="autoplay; fullscreen; picture-in-picture"
              className="aspect-video w-full border-0"
              style={{ maxHeight: pinned ? "32dvh" : "60dvh" }}
            />
          )}
        </div>
      ) : (
        <button
          type="button"
          aria-label={label + " for " + title}
          className="group flex w-full items-center gap-4 rounded-xl bg-[#111726] px-5 py-5 text-left text-white hover:bg-[#1e283b]"
          onClick={() => setOpen(true)}
        >
          <span className="grid size-12 shrink-0 place-items-center rounded-full bg-[#ffdb31] text-[#111726] motion-safe:transition-transform group-hover:scale-105">
            <Play size={21} fill="currentColor" aria-hidden="true" />
          </span>
          <span className="min-w-0">
            <strong className="block text-base font-bold">{label}</strong>
            <span className="block truncate text-xs text-slate-300">
              {title} · {media.host}
            </span>
          </span>
        </button>
      )}
      {open && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 px-2 py-1">
          {!preview && (
            <button
              type="button"
              aria-pressed={pin}
              onClick={() => setPin((v) => !v)}
              className="inline-flex min-h-9 items-center gap-1 text-xs font-semibold"
            >
              {pin ? <PinOff size={14} /> : <Pin size={14} />}{" "}
              {pin ? "Unpin video" : "Pin while scoring"}
            </button>
          )}
          {link}
        </div>
      )}
    </div>
  );
}
