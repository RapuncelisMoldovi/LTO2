import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import { addAttachments, listAttachments, readAttachment } from "./attachments";
import { loginKey } from "./loginKey";
import { applySchema } from "./schema";

function tempDb(): { db: Database.Database; dir: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lto-attachments-"));
  const db = new Database(path.join(dir, "warehouse.db"));
  db.function("lower_text", { deterministic: true }, (value: unknown) => String(value ?? "").toLowerCase());
  applySchema(db, loginKey);
  db.prepare("INSERT INTO items(id, name, base_code, type, uom, category) VALUES (1, 'Изделие', '1000000001', 'qty', 'шт', 'лётное снаряжение')").run();
  db.prepare("INSERT INTO variants(id, item_id, size_name, full_code) VALUES (1, 1, '48', '1000000001-48')").run();
  const journal = db.prepare("INSERT INTO journal(id, date, op_type, variant_id, quantity, posting_id, doc_date) VALUES (?, ?, 'IN', 1, 1, ?, ?)");
  journal.run(1, "2026-01-01 10:00:00", "p1", "2026-01-01");
  journal.run(2, "2026-01-01 10:00:00", "p1", "2026-01-01");
  journal.run(3, "2026-01-02 10:00:00", null, "2026-01-02");
  return {
    db,
    dir,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("проводка хранит несколько сканов, не дублирует файлы и отдаёт содержимое", () => {
  const { db, dir, cleanup } = tempDb();
  try {
    const pdf = path.join(dir, "document.pdf");
    const jpg = path.join(dir, "photo.jpg");
    const pdfBytes = Buffer.from("%PDF-1.7\nтест");
    const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    fs.writeFileSync(pdf, pdfBytes);
    fs.writeFileSync(jpg, jpgBytes);

    const added = addAttachments(db, { postingId: "p1", journalId: null }, [pdf, jpg]);
    assert.equal(added.added, 2);
    assert.equal(added.files.length, 2);
    const duplicate = addAttachments(db, { postingId: "p1", journalId: null }, [pdf]);
    assert.equal(duplicate.added, 0);
    assert.equal(duplicate.skipped, 1);
    assert.equal(duplicate.files.length, 2);

    const stored = readAttachment(db, added.files.find((file) => file.name === "document.pdf")!.id);
    assert.equal(stored.mimeType, "application/pdf");
    assert.equal(Buffer.from(stored.dataBase64, "base64").equals(pdfBytes), true);

    const legacy = addAttachments(db, { postingId: null, journalId: 3 }, [jpg]);
    assert.equal(legacy.added, 1);
    assert.equal(legacy.files.length, 1);

    const invalid = path.join(dir, "invalid.pdf");
    fs.writeFileSync(invalid, "не pdf");
    assert.throws(() => addAttachments(db, { postingId: "p1", journalId: null }, [invalid]), /не соответствует/);
    assert.equal(listAttachments(db, { postingId: "p1", journalId: null }).length, 2);
  } finally {
    cleanup();
  }
});

test("доступный старый скан переносится из posting_files без изменения прежней записи", () => {
  const { db, dir, cleanup } = tempDb();
  try {
    const legacy = path.join(dir, "legacy.jpg");
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 4, 5]);
    fs.writeFileSync(legacy, bytes);
    db.prepare("INSERT INTO posting_files(posting_id, path, sha256, created_at) VALUES ('p1', ?, '', '2026-01-01')").run(legacy);

    const files = listAttachments(db, { postingId: "p1", journalId: null });
    assert.equal(files.length, 1);
    assert.equal(files[0].name, "legacy.jpg");
    assert.equal(Buffer.from(readAttachment(db, files[0].id).dataBase64, "base64").equals(bytes), true);
    const old = db.prepare("SELECT path FROM posting_files WHERE posting_id = 'p1'").get() as { path: string };
    assert.equal(old.path, legacy);
  } finally {
    cleanup();
  }
});
