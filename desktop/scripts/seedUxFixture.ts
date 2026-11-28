import fs from "node:fs";
import Database from "better-sqlite3";
import PDFDocument from "pdfkit";
import { addAttachments } from "../src/main/attachments";
import { addUnit, saveUnitClimate, saveUnitNumber, setSupplyNorm } from "../src/main/directory";
import { addItem, addVariant } from "../src/main/nomenclature";
import { addPerson, issueToPerson, type PersonInput } from "../src/main/personnel";
import { addWorkOrder, addWorkOrderItem, postBasket } from "../src/main/posting";
import { addUser } from "../src/main/users";
import { applySchema } from "../src/main/schema";
import { loginKey } from "../src/main/loginKey";
import { clearSession, establishSession } from "../src/main/session";

/**
 * Временная база для проверки интерфейса. Все люди и документы вымышлены.
 *
 * Запуск: node scripts/electronNode.mjs --import tsx scripts/seedUxFixture.ts <путь к файлу>
 */
const target = process.argv[2];
if (!target) {
  console.error("Укажите путь к файлу базы.");
  process.exit(1);
}

function makeItem(
  db: Database.Database,
  name: string,
  code: string,
  itemType: "qty" | "serial",
): { itemId: number; variantId: number } {
  const itemId = addItem(db, name, code, "шт", itemType, "лётное снаряжение");
  const variantId = addVariant(db, itemId, itemType === "qty" ? "48" : "Без размера", code, itemType);
  return { itemId, variantId };
}

function person(lastName: string, subdivision: string, norm: string): PersonInput {
  return {
    rank: "тест",
    lastName,
    firstName: "Проверка",
    patronymic: "Интерфейсовна",
    subdivision,
    supplyNorm: norm,
    orderEnroll: "ТЕСТ-ЗАЧ-001",
    orderExclude: "",
    certificate: "",
    height: 180,
    neck: 40,
    chest: 100,
    headwear: "58",
    footwear: "43",
    clothingSize: "48",
  };
}

function dayAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  const part = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())}`;
}

async function run() {
  const db = new Database(target);
  try {
  db.function("lower_text", { deterministic: true }, (value: unknown) =>
    String(value ?? "").toLowerCase(),
  );
  db.pragma("foreign_keys = ON");
  applySchema(db, loginKey);
  establishSession("учёт");

  addUser(db, "Учёт тест", "parol-1234", "учёт");
  addUser(db, "Просмотр тест", "parol-1234", "просмотр");
  saveUnitNumber(db, "ТЕСТ-000");
  saveUnitClimate(db, "умеренный");
  const unitId = addUnit(db, "Тестовое подразделение");
  const otherUnitId = addUnit(db, "Учебный цех с длинным названием для проверки переноса");

  const jacket = makeItem(db, "Куртка учебная", "4400001001", "qty");
  const trousers = makeItem(
    db,
    "Брюки учебные с очень длинным наименованием для проверки таблиц и подсказок",
    "4400001002",
    "qty",
  );
  const helmet = makeItem(db, "Шлем учебный серийный", "4400001003", "serial");
  makeItem(db, "Позиция без остатка", "4400001009", "qty");

  const dayEarly = dayAgo(20);
  const dayMiddle = dayAgo(10);
  const dayLate = dayAgo(2);

  postBasket(db, {
    opType: "IN",
    docName: "ТЕСТ-ПР-001",
    docDate: dayEarly,
    unitId,
    workOrderId: null,
    lines: [
      { variantId: jacket.variantId, qty: 12, category: 1 },
      { variantId: trousers.variantId, qty: 8, category: 1 },
    ],
  });
  postBasket(db, {
    opType: "IN",
    docName: "ТЕСТ-ПР-002-ДЛИННЫЙ-ДОКУМЕНТ",
    docDate: dayMiddle,
    unitId: otherUnitId,
    workOrderId: null,
    lines: [{ variantId: jacket.variantId, qty: 4, category: 2 }],
  });
  postBasket(db, {
    opType: "IN",
    docName: "ТЕСТ-ПР-003",
    docDate: dayMiddle,
    unitId,
    workOrderId: null,
    lines: [
      { variantId: helmet.variantId, qty: 1, sn: "ТЕСТ-SN-001", manufactureYear: 2024, category: 1 },
      { variantId: helmet.variantId, qty: 1, sn: "ТЕСТ-SN-002", manufactureYear: 2025, category: 1 },
    ],
  });

  const first = addPerson(db, person("Тестов", "Тестовое подразделение", "44"));
  const second = addPerson(db, person("Проверочный", "Учебный цех с длинным названием для проверки переноса", "44"));
  addPerson(db, person("Сводный", "Тестовое подразделение", "45"));
  issueToPerson(db, {
    personId: first,
    docName: "ТЕСТ-ВЫД-001",
    docDate: dayLate,
    unitId,
    lines: [
      { variantId: jacket.variantId, qty: 2 },
      { variantId: helmet.variantId, qty: 1, sn: "ТЕСТ-SN-001" },
    ],
  });
  issueToPerson(db, {
    personId: second,
    docName: "ТЕСТ-ВЫД-002",
    docDate: dayLate,
    unitId: otherUnitId,
    lines: [{ variantId: trousers.variantId, qty: 1 }],
  });

  const orderId = addWorkOrder(db, "ТЕСТ-НР-001", unitId, "Учебный наряд для проверки интерфейса");
  addWorkOrderItem(db, orderId, jacket.variantId, 3);
  addWorkOrderItem(db, orderId, trousers.variantId, 2);
  setSupplyNorm(db, "44", jacket.itemId, "умеренный", 1, 2);
  setSupplyNorm(db, "44", trousers.itemId, "умеренный", 1, 2);
  setSupplyNorm(db, "44", helmet.itemId, "умеренный", 1, 5);
  setSupplyNorm(db, "45", jacket.itemId, "умеренный", 2, 3);

  const posting = db.prepare("SELECT posting_id FROM journal WHERE doc_name = 'ТЕСТ-ВЫД-002' LIMIT 1").get() as { posting_id: string };
  const pdfPath = `${target}.scan.pdf`;
  const jpgPath = `${target}.scan.jpg`;
  const pdf = new PDFDocument();
  const output = fs.createWriteStream(pdfPath);
  pdf.pipe(output);
  pdf.text("Test attachment");
  pdf.end();
  await new Promise<void>((resolve, reject) => {
    output.on("finish", resolve);
    output.on("error", reject);
  });
  const jpeg = "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD9U6KKKAP/2Q==";
  fs.writeFileSync(jpgPath, Buffer.from(jpeg, "base64"));
  addAttachments(db, { postingId: posting.posting_id, journalId: null }, [pdfPath, jpgPath]);
  fs.rmSync(pdfPath, { force: true });
  fs.rmSync(jpgPath, { force: true });
  } finally {
    clearSession();
    db.close();
  }
  console.log(target);
}

void run();
