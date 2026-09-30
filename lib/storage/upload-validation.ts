import "server-only";

import { getTranslations } from "next-intl/server";

/**
 * Server-side checks for every file a user uploads — PRD §12.1.
 *
 * The browser's `accept` list, the file name and the declared content type are
 * all the uploader's to choose, so none of them decides anything here. The type
 * is read from the file's own first bytes and checked against what that upload
 * may contain; the stored extension and content type come from that result. A
 * renamed .html can't land in a public bucket as a "photo", and an oversized
 * file is refused before it is read into memory.
 */

type FileType = "image/jpeg" | "image/png" | "image/webp" | "image/heic" | "application/pdf";

/**
 * - `image` — profile photos: JPEG, PNG or WebP, up to 5 MB (the avatars
 *   bucket's own cap).
 * - `document` — certificates, client invoices and references: a PDF or a
 *   photo of one (HEIC included, as phones save it), up to 10 MB (the
 *   certificates and client-documents buckets' cap).
 */
export type UploadKind = "image" | "document";

const RULES: Record<UploadKind, { maxBytes: number; types: readonly FileType[] }> = {
  image: {
    maxBytes: 5 * 1024 * 1024,
    types: ["image/jpeg", "image/png", "image/webp"],
  },
  document: {
    maxBytes: 10 * 1024 * 1024,
    types: ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"],
  },
};

const EXTENSIONS: Record<FileType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "application/pdf": "pdf",
};

// ISO-BMFF brands a HEIC/HEIF photo declares in its `ftyp` box.
const HEIF_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1"]);

export type UploadProblem = "missing" | "tooLarge" | "unsupportedType";

export type CheckedUpload =
  | { ok: true; buffer: Buffer; contentType: FileType; extension: string }
  | { ok: false; problem: UploadProblem };

function hasBytes(bytes: Buffer, signature: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((byte, i) => bytes[offset + i] === byte);
}

function ascii(bytes: Buffer, start: number, end: number): string {
  return bytes.toString("latin1", start, end);
}

/** The file's real type, from its leading bytes; null for anything else. */
function sniffFileType(bytes: Buffer): FileType | null {
  if (hasBytes(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (hasBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") {
    return "image/webp";
  }
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === "ftyp" && HEIF_BRANDS.has(ascii(bytes, 8, 12))) {
    return "image/heic";
  }
  // The PDF header may follow a little leading junk (the spec allows it within
  // the first kilobyte), which some scanners do write.
  if (ascii(bytes, 0, Math.min(bytes.length, 1024)).includes("%PDF-")) return "application/pdf";
  return null;
}

/** Checks bytes already in memory. */
export function checkUploadBuffer(buffer: Buffer, kind: UploadKind): CheckedUpload {
  const rule = RULES[kind];
  if (buffer.length === 0) return { ok: false, problem: "missing" };
  if (buffer.length > rule.maxBytes) return { ok: false, problem: "tooLarge" };
  const type = sniffFileType(buffer);
  if (!type || !rule.types.includes(type)) return { ok: false, problem: "unsupportedType" };
  return { ok: true, buffer, contentType: type, extension: EXTENSIONS[type] };
}

/** A multipart form field. Its size is checked before the body is read. */
export async function checkUploadFile(
  entry: FormDataEntryValue | null,
  kind: UploadKind
): Promise<CheckedUpload> {
  if (!entry || typeof entry === "string" || entry.size === 0) {
    return { ok: false, problem: "missing" };
  }
  if (entry.size > RULES[kind].maxBytes) return { ok: false, problem: "tooLarge" };
  return checkUploadBuffer(Buffer.from(await entry.arrayBuffer()), kind);
}

/** A base64 body sent to a server action — measured before it is decoded. */
export function checkUploadBase64(base64: unknown, kind: UploadKind): CheckedUpload {
  if (typeof base64 !== "string" || base64.length === 0) return { ok: false, problem: "missing" };
  // Four base64 characters carry three bytes.
  if (Math.floor((base64.length * 3) / 4) > RULES[kind].maxBytes + 3) {
    return { ok: false, problem: "tooLarge" };
  }
  return checkUploadBuffer(Buffer.from(base64, "base64"), kind);
}

/** What to tell the uploader, in their language. */
export async function uploadProblemMessage(
  problem: UploadProblem,
  kind: UploadKind
): Promise<string> {
  const t = await getTranslations("securityPlus.upload");
  if (problem === "missing") return (await getTranslations("actionErrors"))("noFileSelected");
  if (problem === "tooLarge") {
    return t("fileTooLarge", { maxMb: RULES[kind].maxBytes / (1024 * 1024) });
  }
  return kind === "image" ? t("unsupportedImage") : t("unsupportedDocument");
}
