/** Lightweight Knowledge Base document types, constants, and filename helpers (zero heavy parser deps). */
export class KnowledgeError extends Error {}

export type DocKind = "pdf" | "docx" | "xlsx" | "csv" | "pptx" | "txt" | "md" | "json" | "html" | "url";
export type FileDocKind = Exclude<DocKind, "url">;

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_TEXT_CHARS = 400_000;

const EXT_TO_KIND: Record<string, FileDocKind> = {
  pdf: "pdf",
  docx: "docx",
  doc: "docx",
  odt: "docx",
  rtf: "docx",
  xlsx: "xlsx",
  xls: "xlsx",
  ods: "xlsx",
  csv: "csv",
  tsv: "csv",
  pptx: "pptx",
  odp: "pptx",
  txt: "txt",
  log: "txt",
  md: "md",
  markdown: "md",
  mdx: "md",
  json: "json",
  jsonl: "json",
  yaml: "json",
  yml: "json",
  xml: "json",
  html: "html",
  htm: "html",
  xhtml: "html",
};

export const SUPPORTED_FILE_EXTENSIONS = Object.keys(EXT_TO_KIND);

export function extensionFromFilename(name: string): string {
  const clean = name.trim().toLowerCase();
  const idx = clean.lastIndexOf(".");
  return idx >= 0 ? clean.slice(idx + 1) : "";
}

export function kindFromFilename(name: string): DocKind | null {
  const ext = extensionFromFilename(name);
  return EXT_TO_KIND[ext] ?? null;
}

export function kindFromContentType(contentType: string): FileDocKind | null {
  const ct = contentType.toLowerCase();
  if (ct.includes("application/pdf")) return "pdf";
  if (ct.includes("wordprocessingml") || ct.includes("msword") || ct.includes("opendocument.text") || ct.includes("rtf")) return "docx";
  if (ct.includes("spreadsheetml") || ct.includes("ms-excel") || ct.includes("opendocument.spreadsheet")) return "xlsx";
  if (ct.includes("text/csv") || ct.includes("tab-separated-values")) return "csv";
  if (ct.includes("presentationml") || ct.includes("opendocument.presentation")) return "pptx";
  if (ct.includes("text/markdown")) return "md";
  if (ct.includes("application/json") || ct.includes("yaml") || ct.includes("application/xml") || ct.includes("text/xml")) return "json";
  if (ct.includes("text/html") || ct.includes("application/xhtml")) return "html";
  if (ct.includes("text/plain")) return "txt";
  return null;
}
