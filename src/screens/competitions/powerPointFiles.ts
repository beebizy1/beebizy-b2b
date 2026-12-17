import { unzipSync } from "fflate";
import { Presentation } from "pptx-wasm";
import wasm from "pptx-wasm/wasm?url";
import {
  deckFile,
  MAX_PPTX_BYTES,
  MAX_SLIDES,
  type DeckFile,
  type DeckUpload,
} from "@/data/powerPoint";

const hex = (v: Uint8Array) =>
  Array.from(v, (b) => b.toString(16).padStart(2, "0")).join("");
const binary = (s: string) =>
  new Uint8Array(s.match(/../g)!.map((b) => Number.parseInt(b, 16)));
const cacheName = "buzzpitch-demo-decks-v1";
const demoLocation = (id: string) =>
  new URL("/buzzpitch/demo-decks/" + id, location.origin).href;

export function validateArchive(source: ArrayBuffer) {
  if (!source.byteLength || source.byteLength > MAX_PPTX_BYTES)
    throw new Error("Choose a PowerPoint file up to 25 MB.");
  let bytes = 0,
    slides = 0,
    parts = 0,
    presentation = false,
    manifest = false;
  try {
    // Inspect the ZIP directory without inflating its contents.
    unzipSync(new Uint8Array(source), {
      filter: (item) => {
        bytes += item.originalSize;
        if (
          ++parts > 10000 ||
          bytes > 120 * 1024 * 1024 ||
          item.originalSize > 40 * 1024 * 1024 ||
          /(?:^|\/)vbaProject\.bin$/i.test(item.name)
        )
          throw new Error("Unsupported archive");
        if (item.name === "ppt/presentation.xml") presentation = true;
        if (item.name === "[Content_Types].xml") manifest = true;
        if (/^ppt\/slides\/slide\d+\.xml$/.test(item.name)) slides++;
        return false;
      },
    });
  } catch {
    throw new Error(
      "Choose a standard .pptx without macros or a password. Compress large images first.",
    );
  }
  if (!presentation || !manifest || !slides)
    throw new Error(
      "This file isn’t a PowerPoint presentation. Save it as .pptx and try again.",
    );
  if (slides > MAX_SLIDES)
    throw new Error("Choose a presentation with up to 100 slides.");
}

export async function openPowerPoint(source: ArrayBuffer, signal: AbortSignal) {
  validateArchive(source);
  const deck = await Presentation.open(source, {
    wasm,
    useEmbeddedFonts: false,
    signal,
  });
  const ratio = deck.slideSize.width / deck.slideSize.height;
  if (
    !deck.slideCount ||
    deck.slideCount > MAX_SLIDES ||
    !(ratio >= 0.2 && ratio <= 5) ||
    signal.aborted
  ) {
    deck.destroy();
    throw new Error("This file doesn’t contain viewable slides.");
  }
  return deck;
}

export async function encryptDeck(bytes: ArrayBuffer) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.importKey("raw", secret, "AES-GCM", false, [
    "encrypt",
  ]);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    bytes,
  );
  return { ciphertext, key: hex(secret), iv: hex(iv) };
}

export async function decryptDeck(file: DeckFile, bytes: ArrayBuffer) {
  if (bytes.byteLength !== file.bytes + 16)
    throw new Error("The file is incomplete.");
  const key = await crypto.subtle.importKey(
    "raw",
    binary(file.key),
    "AES-GCM",
    false,
    ["decrypt"],
  );
  return crypto.subtle.decrypt(
    { name: "AES-GCM", iv: binary(file.iv) },
    key,
    bytes,
  );
}

export async function attachDeck(
  file: File,
  ticket: () => Promise<DeckUpload>,
  signal: AbortSignal,
  progress: (n: number) => void,
) {
  if (!/\.pptx$/i.test(file.name) || file.size > MAX_PPTX_BYTES || !file.size)
    throw new Error("Choose a .pptx file up to 25 MB.");
  const source = await file.arrayBuffer();
  const deck = await openPowerPoint(source, signal);
  const count = deck.slideCount;
  try {
    await deck.render(0, document.createElement("canvas"), {
      width: 640,
      height: 360,
      dpr: 1,
    });
  } finally {
    deck.destroy();
  }
  signal.throwIfAborted();
  const { ciphertext, key, iv } = await encryptDeck(source);
  const grant = await ticket();
  signal.throwIfAborted();
  progress(0);
  let url: string;
  if ("local" in grant) {
    const store = await caches.open(cacheName);
    await store.put(demoLocation(grant.id), new Response(ciphertext));
    url = "local:" + grant.id;
  } else {
    const { put } = await import("@vercel/blob/client");
    const result = await put(
      grant.pathname,
      new Blob([ciphertext], { type: "application/octet-stream" }),
      {
        access: "public",
        contentType: "application/octet-stream",
        token: grant.token,
        abortSignal: signal,
        onUploadProgress: (e) => progress(Math.round(e.percentage)),
      },
    );
    url = result.url;
  }
  return deckFile.parse({
    id: grant.id,
    url,
    name: file.name.slice(-200),
    bytes: file.size,
    count,
    key,
    iv,
  });
}

export async function loadDeck(raw: DeckFile, signal: AbortSignal) {
  const file = deckFile.parse(raw);
  const response = file.url.startsWith("local:")
    ? await (await caches.open(cacheName)).match(demoLocation(file.id))
    : await fetch(file.url, {
        signal,
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
      });
  if (!response?.ok) throw new Error("Could not load this presentation.");
  if (Number(response.headers.get("content-length")) > MAX_PPTX_BYTES + 16)
    throw new Error("Presentation too large.");
  const source = await decryptDeck(file, await response.arrayBuffer());
  signal.throwIfAborted();
  return openPowerPoint(source, signal);
}
