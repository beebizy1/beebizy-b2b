import { useEffect, useRef, useState } from "react";
import type { Presentation } from "pptx-wasm";
import {
  ArrowLeft,
  ArrowRight,
  FileSliders,
  Maximize2,
  UploadCloud,
  RotateCw,
  LoaderCircle,
} from "lucide-react";
import type { DeckFile, DeckSlot } from "@/data/powerPoint";
import { useData } from "@/data/provider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Field } from "./Fields";

const navStyle =
  "flex size-11 shrink-0 items-center justify-center rounded-lg hover:bg-white/15 disabled:opacity-30";
function SlideFrame({
  deck,
  index,
  go,
  expand,
}: {
  deck: Presentation;
  index: number;
  go: (n: number) => void;
  expand?: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState(false);
  const ratio = deck.slideSize.width / deck.slideSize.height;
  const count = deck.slideCount;
  const label = "Slide " + (index + 1) + " of " + count;
  useEffect(() => {
    const element = canvas.current!;
    let active = true;
    const render = async () => {
      try {
        const buffer = document.createElement("canvas");
        const width = Math.round(Math.min(1920, 1600 * ratio));
        await deck.render(index, buffer, {
          width,
          height: Math.round(width / ratio),
          dpr: 1,
        });
        if (!active) return;
        element.width = buffer.width;
        element.height = buffer.height;
        element.getContext("2d")!.drawImage(buffer, 0, 0);
        element.setAttribute("aria-label", label + ". " + deck.text(index));
        setError(false);
      } catch {
        if (active) setError(true);
      }
    };
    const stop = deck.onAssetsReady(() => void render());
    void render();
    return () => {
      active = false;
      stop();
    };
  }, [deck, index, label, ratio]);
  return (
    <div
      role="group"
      tabIndex={0}
      aria-label="PowerPoint viewer"
      className="overflow-hidden rounded-xl bg-[#101625] text-white focus-visible:ring-2 focus-visible:ring-primary"
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        go(
          Math.min(
            count - 1,
            Math.max(0, index + (e.key === "ArrowRight" ? 1 : -1)),
          ),
        );
      }}
    >
      <canvas
        key={index}
        ref={canvas}
        role="img"
        aria-label={label}
        className="mx-auto block w-full bg-white object-contain"
        style={{
          aspectRatio: String(ratio),
          maxHeight: expand ? "50dvh" : "75dvh",
          display: error ? "none" : "block",
        }}
      />
      {error && (
        <p className="p-6 text-sm" role="alert">
          Slide {index + 1} couldn’t display. Try another slide.
        </p>
      )}
      <div className="h-1 bg-white/20">
        <div
          className="h-full bg-[#ffdb31] motion-safe:transition-all"
          style={{ width: ((index + 1) / count) * 100 + "%" }}
        />
      </div>
      <div className="flex items-center justify-between gap-1 px-2 py-1">
        <button
          type="button"
          aria-label="Previous slide"
          className={navStyle}
          disabled={!index}
          onClick={() => go(index - 1)}
        >
          <ArrowLeft size={19} />
        </button>
        <span aria-live="polite" className="text-sm font-semibold tabular-nums">
          {label}
        </span>
        <button
          type="button"
          aria-label="Next slide"
          className={navStyle}
          disabled={index === count - 1}
          onClick={() => go(index + 1)}
        >
          <ArrowRight size={19} />
        </button>
        {expand && (
          <button
            className={navStyle}
            type="button"
            aria-label="Expand presentation"
            onClick={expand}
          >
            <Maximize2 size={18} />
          </button>
        )}
      </div>
    </div>
  );
}

function Viewer({ file: initialFile }: { file: DeckFile }) {
  // An upload has an immutable ID. Portal refreshes can return the same file as a new object.
  const [file] = useState(initialFile);
  const [deck, setDeck] = useState<Presentation>();
  const [expanded, setExpanded] = useState(false);
  const [index, go] = useState(0);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    let opened: Presentation | undefined;
    void import("./powerPointFiles")
      .then((m) => m.loadDeck(file, abort.signal))
      .then((result) => {
        if (abort.signal.aborted) {
          result.destroy();
          return;
        }
        opened = result;
        setDeck(result);
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => {
      abort.abort();
      opened?.destroy();
    };
  }, [file, retry]);
  if (failed)
    return (
      <div role="alert" className="space-y-2 text-sm">
        <p>
          We couldn’t open this deck. Check your connection or ask the founder
          to verify the file.
        </p>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setFailed(false);
            setRetry((n) => n + 1);
          }}
        >
          <RotateCw />
          Try again
        </Button>
      </div>
    );
  if (!deck)
    return (
      <p role="status" className="flex items-center gap-2 py-5 text-sm">
        <LoaderCircle className="animate-spin" size={16} />
        Loading slides…
      </p>
    );
  return (
    <>
      <SlideFrame
        deck={deck}
        index={index}
        go={go}
        expand={() => setExpanded(true)}
      />
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent
          className="w-[96vw] max-w-[1400px] gap-3 p-3 sm:max-w-[min(96vw,1400px)]"
          aria-describedby={undefined}
        >
          <DialogTitle className="truncate px-1 pr-10">{file.name}</DialogTitle>
          <SlideFrame deck={deck} index={index} go={go} />
        </DialogContent>
      </Dialog>
    </>
  );
}

export function PitchDeck({
  file,
  label = "Pitch deck",
  show = false,
}: {
  file: DeckFile;
  label?: string;
  show?: boolean;
}) {
  const [opened, setOpened] = useState(show);
  return (
    <section
      aria-label={label}
      className="min-w-0 rounded-xl border border-hairline bg-card p-3 sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-40 items-center gap-3">
          <FileSliders className="shrink-0 text-orange-700" size={24} />
          <div className="min-w-0">
            <h3 className="text-sm font-bold">{label}</h3>
            <p
              className="truncate text-xs text-muted-foreground"
              title={file.name}
            >
              {file.name} · {file.count} {file.count === 1 ? "slide" : "slides"}
            </p>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-expanded={opened}
          onClick={() => setOpened((v) => !v)}
        >
          {opened ? "Hide slides" : "View slides"}
        </Button>
      </div>
      {opened && (
        <div className="mt-3">
          <Viewer key={file.id} file={file} />
        </div>
      )}
    </section>
  );
}

type InputProps = {
  entryId: string;
  access: string;
  slot: DeckSlot;
  file?: DeckFile;
  link: string;
  required?: boolean;
  onChange: (link: string, file?: DeckFile) => void;
  onBusy?: (v: boolean) => void;
};
export function DeckInput({
  entryId,
  access,
  slot,
  file,
  link,
  required,
  onChange,
  onBusy,
}: InputProps) {
  const adapter = useData();
  const input = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [pending, setPending] = useState<File>();
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [byLink, setByLink] = useState(!!link);
  useEffect(() => () => controller.current?.abort(), []);
  const title = slot === "pitch" ? "Pitch deck" : "Finalist slides";
  async function upload(selected: File) {
    const abort = new AbortController();
    controller.current = abort;
    setPending(selected);
    setProgress(-1);
    setError("");
    onBusy?.(true);
    try {
      const { attachDeck } = await import("./powerPointFiles");
      const saved = await attachDeck(
        selected,
        () =>
          adapter.competitions.requestDeckUpload(
            entryId,
            access,
            slot,
            selected.size,
          ),
        abort.signal,
        setProgress,
      );
      if (!abort.signal.aborted) {
        onChange("", saved);
        setPending(undefined);
        setByLink(false);
      }
    } catch (reason) {
      if (!abort.signal.aborted)
        setError(
          reason instanceof Error && reason.message.length < 155
            ? reason.message
            : "Could not add this PowerPoint. Check your file and try again.",
        );
    } finally {
      if (!abort.signal.aborted) {
        controller.current = null;
        setProgress(null);
        onBusy?.(false);
      }
    }
  }
  return (
    <div className="min-w-0 space-y-3">
      <p className="text-sm font-bold">
        {title}
        {required ? " *" : " (optional)"}
      </p>
      {file && <PitchDeck file={file} key={file.id} label={title} show />}
      {progress !== null ? (
        <p role="status" className="flex gap-2 text-sm">
          <LoaderCircle size={18} className="animate-spin" />
          {progress < 0
            ? "Checking slides…"
            : "Uploading PowerPoint… " + progress + "%"}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => input.current?.click()}
          >
            <UploadCloud />
            {file ? "Replace PowerPoint" : "Upload PowerPoint"}
          </Button>
          {file ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                onChange("");
                setError("");
                setPending(undefined);
              }}
            >
              Remove
            </Button>
          ) : (
            !byLink && (
              <button
                className="text-sm font-semibold underline underline-offset-4"
                type="button"
                onClick={() => setByLink(true)}
              >
                Use a link instead
              </button>
            )
          )}
        </div>
      )}
      <input
        type="file"
        ref={input}
        aria-label={"Choose " + title.toLowerCase() + " file"}
        hidden
        accept=".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation"
        onChange={(e) => {
          const selected = e.target.files?.[0];
          e.target.value = "";
          if (selected) void upload(selected);
        }}
      />
      {error && (
        <div role="alert" className="text-sm text-destructive">
          {error}{" "}
          {pending && (
            <button
              type="button"
              className="font-bold underline"
              onClick={() => void upload(pending)}
            >
              Retry upload
            </button>
          )}
        </div>
      )}
      {!file && (byLink || link) && (
        <Field
          disabled={progress !== null}
          label={title + " link"}
          value={link}
          onChange={(value) => onChange(value)}
          help="Use an https:// sharing link. External links open on their host."
        />
      )}
      <p className="text-xs leading-5 text-muted-foreground">
        .pptx · 25 MB · up to 100 slides. Remove private notes before uploading.
        Slides display without animations.
        {link ? " An upload will replace this link." : ""}
      </p>
    </div>
  );
}
