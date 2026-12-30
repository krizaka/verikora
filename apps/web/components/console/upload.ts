import type { DocumentKind, DocumentSummary } from "@verikora/core";

/**
 * The one list of what the drop zones accept: PDF, office text and photos. `name` is how the refusal sentences say it
 * (`library.refusedType`, `errors.UNSUPPORTED_TYPE`; a test holds them to this list). A HEIC is named by extension too
 * (a browser often gives it no type).
 */
export const ACCEPTED_FORMATS = [
  { name: "PDF", mimes: ["application/pdf"], extensions: [".pdf"] },
  { name: "TXT", mimes: ["text/plain"], extensions: [".txt"] },
  {
    name: "DOCX",
    mimes: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    extensions: [".docx"],
  },
  { name: "ODT", mimes: ["application/vnd.oasis.opendocument.text"], extensions: [".odt"] },
  { name: "PNG", mimes: ["image/png"], extensions: [".png"] },
  { name: "JPEG", mimes: ["image/jpeg"], extensions: [".jpg", ".jpeg"] },
  { name: "HEIC", mimes: ["image/heic", "image/heif"], extensions: [".heic", ".heif"] },
  { name: "WebP", mimes: ["image/webp"], extensions: [".webp"] },
] as const;

export const ACCEPT = [
  ...ACCEPTED_FORMATS.flatMap((format) => format.mimes),
  ...ACCEPTED_FORMATS.flatMap((format) => format.extensions),
].join(",");
/** The same, as the rules `DropOverlay` takes. */
export const ACCEPT_RULES: readonly string[] = ACCEPT.split(",");

export const isPhotoFile = (file: { name: string; type?: string }) =>
  /^image\/(png|jpeg|heic|heif|webp)$/.test(file.type ?? "") || /\.(png|jpe?g|heic|heif|webp)$/i.test(file.name);

/** Where a dropped file lands: a collection, a folder of it, or the default collection (nothing). */
export interface Placement {
  collectionId: string | null;
  folderId: string | null;
}

/** Sends files to the BFF with their progress (XMLHttpRequest: fetch reports no upload progress), aborted on pause. One path for every drop zone of the app. */
export function send(
  files: File[],
  kind: DocumentKind | "auto",
  placement: Placement | undefined,
  keep: boolean,
  signal: AbortSignal,
  onProgress: (sent: number) => void,
): Promise<{ document: DocumentSummary; duplicate: boolean }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/documents");
    xhr.responseType = "json";
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () =>
      xhr.status < 300
        ? resolve(xhr.response)
        : reject(refusedBy(xhr.status, xhr.response, (name) => xhr.getResponseHeader(name)));
    xhr.onerror = () => reject(Object.assign(new Error("NETWORK"), { body: { code: "NETWORK" } }));
    signal.addEventListener("abort", () => xhr.abort());
    const body = new FormData();
    for (const file of files) body.append("file", file);
    body.append("kind", kind);
    body.append("keep", String(keep));
    if (placement?.collectionId) body.append("collectionId", placement.collectionId);
    if (placement?.folderId) body.append("folderId", placement.folderId);
    xhr.send(body);
  });
}

/**
 * The refusal of an upload: the JSON body's code, or — when the DigitalOcean ingress swapped the body for its 504 page — the
 * `X-Error-Code` header it kept (krizaka-internal#3225).
 */
export function refusedBy(status: number, body: unknown, header: (name: string) => string | null): Error {
  const record = body && typeof body === "object" ? (body as { code?: unknown }) : {};
  const fromHeader = header("x-error-code");
  const headerCode = fromHeader && /^[A-Z][A-Z0-9_]{1,63}$/.test(fromHeader) ? fromHeader : undefined;
  const code = typeof record.code === "string" ? record.code : (headerCode ?? "UNKNOWN");
  return Object.assign(new Error(code), { status, body: { ...record, code } });
}

/** The code the BFF refused with, or UNKNOWN. */
export const refusalCode = (error: unknown): string => (error as { body?: { code?: string } })?.body?.code ?? "UNKNOWN";

/** The refusal in the person's words, its code kept on the error (the queue's retry rule reads it). */
export const translated = (error: unknown, say: (key: string) => string): Error => {
  const code = refusalCode(error);
  return Object.assign(new Error(say(`errors.${code}`)), { body: { code } });
};
