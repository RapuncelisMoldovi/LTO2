import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import type { JournalAttachment, JournalAttachmentContent } from "../shared/ipc";
import { loadReverseRows, type ReverseTarget } from "./reverse";

export const ATTACHMENT_MAX_BYTES = 15 * 1024 * 1024;
export const ATTACHMENT_MAX_COUNT = 20;

export class AttachmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttachmentError";
  }
}

type Candidate = {
  name: string;
  mimeType: "application/pdf" | "image/jpeg";
  sizeBytes: number;
  sha256: string;
  data: Buffer;
};

function targetKey(target: ReverseTarget): string {
  const postingId = (target.postingId ?? "").trim();
  if (postingId) {
    return `posting:${postingId}`;
  }
  if (target.journalId != null && Number.isInteger(target.journalId) && target.journalId > 0) {
    return `legacy:${target.journalId}`;
  }
  throw new AttachmentError("Не удалось определить проводку для сканов.");
}

function assertOperation(db: Database.Database, target: ReverseTarget): string {
  if (loadReverseRows(db, target).length === 0) {
    throw new AttachmentError("Проводка не найдена.");
  }
  return targetKey(target);
}

function readCandidate(filePath: string): Candidate {
  const name = path.basename(filePath);
  try {
    const extension = path.extname(name).toLowerCase();
    const mimeType = extension === ".pdf" ? "application/pdf" : extension === ".jpg" || extension === ".jpeg" ? "image/jpeg" : null;
    if (!mimeType) {
      throw new AttachmentError(`Файл «${name}» не является PDF или JPG.`);
    }
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0) {
      throw new AttachmentError(`Файл «${name}» пуст или недоступен.`);
    }
    if (stat.size > ATTACHMENT_MAX_BYTES) {
      throw new AttachmentError(`Файл «${name}» больше 15 МБ.`);
    }
    const data = fs.readFileSync(filePath);
    const valid = mimeType === "application/pdf"
      ? data.subarray(0, 5).toString("ascii") === "%PDF-"
      : data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
    if (!valid) {
      throw new AttachmentError(`Содержимое файла «${name}» не соответствует его формату.`);
    }
    return {
      name,
      mimeType,
      sizeBytes: data.length,
      sha256: createHash("sha256").update(data).digest("hex"),
      data,
    };
  } catch (error) {
    if (error instanceof AttachmentError) {
      throw error;
    }
    throw new AttachmentError(`Не удалось прочитать файл «${name}».`);
  }
}

function insertCandidate(db: Database.Database, key: string, candidate: Candidate, createdAt: string): void {
  db.prepare(
    `INSERT OR IGNORE INTO posting_attachments(
       posting_key, original_name, mime_type, size_bytes, sha256, data, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(key, candidate.name, candidate.mimeType, candidate.sizeBytes, candidate.sha256, candidate.data, createdAt);
}

function migrateLegacy(db: Database.Database, key: string): void {
  if (!key.startsWith("posting:")) {
    return;
  }
  const postingId = key.slice("posting:".length);
  const rows = db.prepare("SELECT path, created_at FROM posting_files WHERE posting_id = ?").all(postingId) as Array<{ path: string; created_at: string }>;
  for (const row of rows) {
    try {
      insertCandidate(db, key, readCandidate(String(row.path)), String(row.created_at));
    } catch {
      // Старый файл мог быть перемещён: запись в прежней таблице сохраняем.
    }
  }
}

function mapAttachment(row: Record<string, unknown>): JournalAttachment {
  return {
    id: Number(row.id),
    name: String(row.original_name),
    mimeType: String(row.mime_type) as JournalAttachment["mimeType"],
    sizeBytes: Number(row.size_bytes),
    createdAt: String(row.created_at),
  };
}

export function listAttachments(db: Database.Database, target: ReverseTarget): JournalAttachment[] {
  const key = targetKey(target);
  migrateLegacy(db, key);
  const rows = db.prepare(
    `SELECT id, original_name, mime_type, size_bytes, created_at
     FROM posting_attachments WHERE posting_key = ? ORDER BY id DESC`,
  ).all(key) as Array<Record<string, unknown>>;
  return rows.map(mapAttachment);
}

export function addAttachments(
  db: Database.Database,
  target: ReverseTarget,
  paths: string[],
): { added: number; skipped: number; files: JournalAttachment[] } {
  const key = assertOperation(db, target);
  const candidates = paths.map(readCandidate);
  const existing = new Set(
    (db.prepare("SELECT sha256 FROM posting_attachments WHERE posting_key = ?").all(key) as Array<{ sha256: string }>)
      .map((row) => row.sha256),
  );
  const selected = new Set<string>();
  const unique = candidates.filter((candidate) => {
    if (existing.has(candidate.sha256) || selected.has(candidate.sha256)) {
      return false;
    }
    selected.add(candidate.sha256);
    return true;
  });
  if (existing.size + unique.length > ATTACHMENT_MAX_COUNT) {
    throw new AttachmentError(`К одной проводке можно прикрепить не больше ${ATTACHMENT_MAX_COUNT} сканов.`);
  }
  const createdAt = new Date().toISOString();
  db.transaction(() => {
    for (const candidate of unique) {
      insertCandidate(db, key, candidate, createdAt);
    }
  })();
  return { added: unique.length, skipped: candidates.length - unique.length, files: listAttachments(db, target) };
}

export function readAttachment(db: Database.Database, id: number): JournalAttachmentContent {
  if (!Number.isInteger(id) || id <= 0) {
    throw new AttachmentError("Скан не найден.");
  }
  const row = db.prepare(
    `SELECT id, original_name, mime_type, size_bytes, created_at, data
     FROM posting_attachments WHERE id = ?`,
  ).get(id) as (Record<string, unknown> & { data: Buffer }) | undefined;
  if (!row) {
    throw new AttachmentError("Скан не найден.");
  }
  return { ...mapAttachment(row), dataBase64: row.data.toString("base64") };
}
