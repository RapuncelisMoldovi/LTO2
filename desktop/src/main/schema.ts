import type Database from "better-sqlite3";

/**
 * Схема базы ЛТО и её перенос со старой базы.
 *
 * Схема перенесена из прежней программы без изменений: те же таблицы,
 * те же ограничения, те же индексы. Перенос проверяет не номер версии,
 * а форму таблиц, поэтому база с неполной записью о версии приводится
 * к нужному виду так же надёжно, как база с правильной.
 */

export const SCHEMA_VERSION = 9;

/** Системное подразделение, его нельзя удалить. */
export const PROTECTED_UNIT_NAME = "Вещевой склад";

const BASE_SCHEMA = `
CREATE TABLE IF NOT EXISTS units (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL
);

CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    base_code TEXT NOT NULL,
    uom TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('qty', 'serial'))
);

CREATE TABLE IF NOT EXISTS variants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    size_name TEXT NOT NULL,
    full_code TEXT NOT NULL UNIQUE
);

-- category: 1 - новое, 2 - б/у (сданное личным составом)
CREATE TABLE IF NOT EXISTS stock_qty (
    variant_id INTEGER NOT NULL REFERENCES variants(id) ON DELETE CASCADE,
    category INTEGER NOT NULL DEFAULT 1 CHECK (category IN (1,2)),
    quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    PRIMARY KEY (variant_id, category)
);

-- Один и тот же заводской номер может быть у разных изделий (разный variant_id).
CREATE TABLE IF NOT EXISTS stock_serial (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    variant_id INTEGER NOT NULL REFERENCES variants(id) ON DELETE CASCADE,
    factory_sn TEXT NOT NULL,
    manufacture_year INTEGER,
    category INTEGER NOT NULL DEFAULT 1,
    UNIQUE(variant_id, factory_sn)
);

CREATE TABLE IF NOT EXISTS journal (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    op_type TEXT NOT NULL CHECK (op_type IN ('IN','OUT')),
    variant_id INTEGER NOT NULL REFERENCES variants(id),
    quantity INTEGER,
    factory_sn TEXT,
    manufacture_year INTEGER,
    unit_id INTEGER REFERENCES units(id),
    doc_name TEXT,
    posting_id TEXT,
    doc_date TEXT,
    qty_cat1 INTEGER,
    qty_cat2 INTEGER
);

CREATE TABLE IF NOT EXISTS work_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    order_no TEXT NOT NULL,
    unit_id INTEGER REFERENCES units(id),
    description TEXT,
    status TEXT NOT NULL CHECK (status IN ('не реализован', 'реализован частично', 'реализован'))
);

CREATE TABLE IF NOT EXISTS work_order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    work_order_id INTEGER NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
    variant_id INTEGER NOT NULL REFERENCES variants(id),
    quantity INTEGER NOT NULL CHECK (quantity > 0)
);

CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id INTEGER,
    details TEXT
);

CREATE TABLE IF NOT EXISTS personnel (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rank TEXT NOT NULL DEFAULT '',
    last_name TEXT NOT NULL,
    first_name TEXT NOT NULL DEFAULT '',
    patronymic TEXT NOT NULL DEFAULT '',
    subdivision TEXT NOT NULL DEFAULT '',
    supply_norm TEXT NOT NULL DEFAULT '44' CHECK (supply_norm IN ('44','45')),
    order_enroll TEXT NOT NULL DEFAULT '',
    order_exclude TEXT NOT NULL DEFAULT '',
    certificate TEXT NOT NULL DEFAULT '',
    height INTEGER,
    neck REAL,
    chest REAL,
    headwear TEXT NOT NULL DEFAULT '',
    footwear TEXT NOT NULL DEFAULT '',
    clothing_size TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','excluded')),
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS person_issues (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    person_id INTEGER NOT NULL REFERENCES personnel(id),
    variant_id INTEGER NOT NULL REFERENCES variants(id),
    qty INTEGER NOT NULL DEFAULT 1,
    factory_sn TEXT,
    issue_date TEXT NOT NULL,
    doc_name TEXT NOT NULL DEFAULT '',
    op_type TEXT NOT NULL CHECK (op_type IN ('ISSUE','RETURN')),
    journal_id INTEGER REFERENCES journal(id)
);

CREATE TABLE IF NOT EXISTS supply_norms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    supply_norm TEXT NOT NULL CHECK (supply_norm IN ('44','45')),
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    climate TEXT NOT NULL DEFAULT 'холодный',
    quantity INTEGER NOT NULL DEFAULT 0,
    wear_years REAL,
    UNIQUE(supply_norm, item_id, climate)
);

CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS _init_flags (
    name TEXT PRIMARY KEY,
    value INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    login TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('учёт', 'просмотр'))
);

CREATE TABLE IF NOT EXISTS invoice_drafts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_user_id INTEGER NOT NULL,
    login TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK (status IN ('review', 'posting', 'posted', 'cancelled')),
    op_type TEXT NOT NULL DEFAULT '',
    doc_name TEXT NOT NULL DEFAULT '',
    doc_date TEXT NOT NULL DEFAULT '',
    unit_id INTEGER,
    lines_json TEXT NOT NULL DEFAULT '[]',
    scan_path TEXT NOT NULL DEFAULT '',
    scan_sha256 TEXT NOT NULL DEFAULT '',
    posting_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS posting_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    posting_id TEXT NOT NULL UNIQUE,
    path TEXT NOT NULL,
    sha256 TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS posting_attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    posting_key TEXT NOT NULL,
    original_name TEXT NOT NULL,
    mime_type TEXT NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg')),
    size_bytes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    data BLOB NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(posting_key, sha256)
);

CREATE TABLE IF NOT EXISTS invoice_buffer (
    update_id INTEGER PRIMARY KEY,
    telegram_user_id INTEGER NOT NULL,
    login TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('ready', 'done', 'failed')),
    announced INTEGER NOT NULL DEFAULT 0,
    op_type TEXT NOT NULL DEFAULT '',
    doc_name TEXT NOT NULL DEFAULT '',
    doc_date TEXT NOT NULL DEFAULT '',
    unit_id INTEGER,
    unit_name TEXT NOT NULL DEFAULT '',
    lines_json TEXT NOT NULL DEFAULT '[]',
    scan_path TEXT NOT NULL DEFAULT '',
    scan_sha256 TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
`;

/**
 * Индексы создаются после переноса колонок: часть колонок появляется
 * только в ходе переноса старой базы.
 */
const INDEXES = `
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_telegram_id
    ON users(telegram_id) WHERE telegram_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_login_key ON users(login_key);
CREATE INDEX IF NOT EXISTS idx_invoice_buffer_user
    ON invoice_buffer(telegram_user_id, status, update_id);
CREATE INDEX IF NOT EXISTS idx_journal_variant ON journal(variant_id);
CREATE INDEX IF NOT EXISTS idx_journal_doc_name ON journal(doc_name);
CREATE INDEX IF NOT EXISTS idx_journal_date ON journal(date);
CREATE INDEX IF NOT EXISTS idx_journal_doc_date ON journal(doc_date);
CREATE INDEX IF NOT EXISTS idx_journal_posting ON journal(posting_id);
CREATE INDEX IF NOT EXISTS idx_posting_attachments_key ON posting_attachments(posting_key);
CREATE INDEX IF NOT EXISTS idx_journal_work_order ON journal(work_order_id);
CREATE INDEX IF NOT EXISTS idx_variants_item ON variants(item_id);
CREATE INDEX IF NOT EXISTS idx_items_category ON items(category);
CREATE INDEX IF NOT EXISTS idx_stock_serial_variant ON stock_serial(variant_id);
CREATE INDEX IF NOT EXISTS idx_work_order_items_wo ON work_order_items(work_order_id);
`;

export function schemaVersion(db: Database.Database): number {
  const row = db
    .prepare("SELECT value FROM _init_flags WHERE name = 'schema_version'")
    .get() as { value: number } | undefined;
  return row == null ? 0 : Number(row.value);
}

function setSchemaVersion(db: Database.Database, version: number): void {
  if (schemaVersion(db) === version) {
    return;
  }
  db.prepare("INSERT OR REPLACE INTO _init_flags(name, value) VALUES ('schema_version', ?)").run(version);
}

export function tableExists(db: Database.Database, name: string): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name);
  return row != null;
}

function tableSql(db: Database.Database, name: string): string {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name) as { sql: string | null } | undefined;
  return row?.sql ?? "";
}

function columns(db: Database.Database, table: string): string[] {
  if (!tableExists(db, table)) {
    return [];
  }
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

function ensureColumn(db: Database.Database, table: string, column: string, declaration: string): void {
  if (!tableExists(db, table)) {
    return;
  }
  if (!columns(db, table).includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${declaration}`);
  }
}

/**
 * Добирает недостающие колонки. Операция повторяемая и безопасная:
 * существующие данные не трогаются.
 */
function ensureKnownColumns(db: Database.Database): void {
  // Журнал: реквизиты документа, наряд, категории расхода.
  ensureColumn(db, "journal", "doc_name", "doc_name TEXT");
  ensureColumn(db, "journal", "work_order_id", "work_order_id INTEGER REFERENCES work_orders(id)");
  ensureColumn(db, "journal", "manufacture_year", "manufacture_year INTEGER");
  ensureColumn(db, "journal", "posting_id", "posting_id TEXT");
  ensureColumn(db, "journal", "doc_date", "doc_date TEXT");
  ensureColumn(db, "journal", "qty_cat1", "qty_cat1 INTEGER");
  ensureColumn(db, "journal", "qty_cat2", "qty_cat2 INTEGER");
  ensureColumn(db, "journal", "factory_sn", "factory_sn TEXT");

  // Серийный учёт: год выпуска и категория.
  ensureColumn(db, "stock_serial", "manufacture_year", "manufacture_year INTEGER");
  ensureColumn(db, "stock_serial", "category", "category INTEGER NOT NULL DEFAULT 1");

  // Выдача личному составу: заводской номер.
  ensureColumn(db, "person_issues", "factory_sn", "factory_sn TEXT");

  // Категория номенклатуры. Идёт до архива: порядок колонок в таблице
  // совпадает с прежней программой, и снимки состояния остаются сравнимыми.
  ensureColumn(db, "items", "category", "category TEXT NOT NULL DEFAULT 'лётное снаряжение'");

  // Архив вместо стирания истории и имя учётной записи в аудите.
  ensureColumn(db, "items", "archived", "archived INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "variants", "archived", "archived INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "personnel", "archived", "archived INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "audit_log", "actor", "actor TEXT NOT NULL DEFAULT ''");

  // Пользователи: ключ входа и привязка Telegram.
  ensureColumn(db, "users", "login_key", "login_key TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "users", "telegram_id", "telegram_id INTEGER");

  // Черновик накладной: название подразделения с бланка.
  ensureColumn(db, "invoice_drafts", "unit_name", "unit_name TEXT NOT NULL DEFAULT ''");
}

/**
 * Количественный остаток хранится по категориям. В старой базе остаток
 * был один на изделие, без категории: переносим его в первую категорию.
 */
function repairStockQty(db: Database.Database): void {
  if (!tableExists(db, "stock_qty")) {
    return;
  }
  const sql = tableSql(db, "stock_qty");
  const hasCategory = columns(db, "stock_qty").includes("category");
  if (hasCategory && sql.includes("PRIMARY KEY (variant_id, category)")) {
    return;
  }
  const oldColumns = columns(db, "stock_qty");
  const select = oldColumns.includes("quantity") ? "variant_id, 1, quantity" : "variant_id, 1, 0";
  db.exec(`
    CREATE TABLE stock_qty_new (
        variant_id INTEGER NOT NULL REFERENCES variants(id) ON DELETE CASCADE,
        category INTEGER NOT NULL DEFAULT 1 CHECK (category IN (1,2)),
        quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
        PRIMARY KEY (variant_id, category)
    );
    INSERT INTO stock_qty_new (variant_id, category, quantity) SELECT ${select} FROM stock_qty;
    DROP TABLE stock_qty;
    ALTER TABLE stock_qty_new RENAME TO stock_qty;
  `);
}

/**
 * Заводской номер уникален в паре изделие и размер, а не глобально.
 * В старой базе он был уникален глобально: снимаем лишнее ограничение.
 */
function repairStockSerial(db: Database.Database): void {
  if (!tableExists(db, "stock_serial")) {
    return;
  }
  const sql = tableSql(db, "stock_serial");
  if (!sql.includes("factory_sn TEXT NOT NULL UNIQUE")) {
    return;
  }
  const hasYear = columns(db, "stock_serial").includes("manufacture_year");
  const hasCategory = columns(db, "stock_serial").includes("category");
  const yearColumn = hasYear ? "manufacture_year" : "NULL";
  const yearValue = hasYear ? "manufacture_year" : "NULL";
  const categoryColumn = hasCategory ? "category" : "1";
  const categoryValue = hasCategory ? "COALESCE(category, 1)" : "1";
  db.exec(`
    CREATE TABLE stock_serial_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        variant_id INTEGER NOT NULL REFERENCES variants(id) ON DELETE CASCADE,
        factory_sn TEXT NOT NULL,
        manufacture_year INTEGER,
        category INTEGER NOT NULL DEFAULT 1,
        UNIQUE(variant_id, factory_sn)
    );
    INSERT INTO stock_serial_new (id, variant_id, factory_sn, ${yearColumn}, ${categoryColumn})
      SELECT id, variant_id, factory_sn, ${yearValue}, ${categoryValue} FROM stock_serial;
    DROP TABLE stock_serial;
    ALTER TABLE stock_serial_new RENAME TO stock_serial;
  `);
}

/**
 * Статус наряда в старой базе был в женском роду. Переносим строки
 * в таблицу с нынешними значениями и ссылками на подразделения.
 */
function repairWorkOrders(db: Database.Database): void {
  if (!tableExists(db, "work_orders")) {
    return;
  }
  const sql = tableSql(db, "work_orders");
  const needsStatus = sql.includes("реализована") || sql.includes("реализована частично");
  const wrongReference = sql.includes("_work_orders_old");
  if (!needsStatus && !wrongReference) {
    return;
  }
  db.exec(`
    ALTER TABLE work_orders RENAME TO _work_orders_old;
    CREATE TABLE work_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        order_no TEXT NOT NULL,
        unit_id INTEGER REFERENCES units(id),
        description TEXT,
        status TEXT NOT NULL CHECK (status IN ('не реализован', 'реализован частично', 'реализован'))
    );
    INSERT INTO work_orders (id, created_at, order_no, unit_id, description, status)
      SELECT id, created_at, order_no, unit_id, description,
        CASE status
          WHEN 'не реализована' THEN 'не реализован'
          WHEN 'реализована частично' THEN 'реализован частично'
          WHEN 'реализована' THEN 'реализован'
          ELSE status
        END
      FROM _work_orders_old;
    DROP TABLE _work_orders_old;
  `);
  for (const table of ["journal", "work_order_items"]) {
    if (!tableExists(db, table)) {
      continue;
    }
    const tableDefinition = tableSql(db, table);
    if (!tableDefinition.includes("_work_orders_old")) {
      continue;
    }
    db.exec(`
      ALTER TABLE ${table} RENAME TO _${table}_repair;
      ${tableDefinition.replace("_work_orders_old", "work_orders")};
      INSERT INTO ${table} SELECT * FROM _${table}_repair;
      DROP TABLE _${table}_repair;
    `);
  }
}

/**
 * Логин без учёта регистра: ключ входа уникален, записи не удаляются.
 * Если в старой базе есть логины, равные без учёта регистра, первая запись
 * сохраняет имя, остальным к имени добавляется их id.
 */
function backfillLoginKeys(db: Database.Database, loginKey: (login: string | null) => string): void {
  if (!tableExists(db, "users")) {
    return;
  }
  const rows = db.prepare("SELECT id, login, login_key FROM users ORDER BY id").all() as Array<{
    id: number;
    login: string;
    login_key: string;
  }>;
  const exact = new Set(rows.map((row) => String(row.login)));
  const taken = new Set<string>();
  for (const row of rows) {
    const id = Number(row.id);
    let login = String(row.login);
    let key = loginKey(login);
    if (taken.has(key)) {
      while (taken.has(key) || exact.has(login)) {
        login = `${login}_${id}`;
        key = loginKey(login);
      }
      exact.add(login);
    }
    taken.add(key);
    if (row.login === login && row.login_key === key) {
      continue;
    }
    db.prepare("UPDATE users SET login = ?, login_key = ? WHERE id = ?").run(login, key, id);
  }
}

/**
 * Приводит базу к текущей схеме: создаёт недостающие таблицы, чинит форму
 * старых таблиц и отмечает версию. Возвращает версию до и после.
 *
 * Перенос идёт при выключенных внешних ключах: таблицы пересоздаются
 * целиком, и проверка ссылок мешала бы перенести старые данные.
 */
export function applySchema(
  db: Database.Database,
  loginKey: (login: string | null) => string,
): { from: number; to: number } {
  const from = tableExists(db, "_init_flags") ? schemaVersion(db) : 0;
  const foreignKeys = db.pragma("foreign_keys", { simple: true }) === 1;
  db.pragma("foreign_keys = OFF");
  try {
    db.exec(BASE_SCHEMA);

    ensureKnownColumns(db);
    repairStockQty(db);
    repairStockSerial(db);
    repairWorkOrders(db);
    backfillLoginKeys(db, loginKey);

    db.exec(INDEXES);
    seedDefaults(db);
    setSchemaVersion(db, SCHEMA_VERSION);
  } finally {
    if (foreignKeys) {
      db.pragma("foreign_keys = ON");
    }
  }
  return { from, to: SCHEMA_VERSION };
}

/**
 * Подразделения по умолчанию ставятся только при самом первом запуске.
 * Флаг не даёт восстанавливать их после того, как пользователь удалил
 * подразделения.
 */
function seedDefaults(db: Database.Database): void {
  const units = db.prepare("SELECT COUNT(*) AS c FROM units").get() as { c: number };
  const items = db.prepare("SELECT COUNT(*) AS c FROM items").get() as { c: number };
  const flag = db.prepare("SELECT value FROM _init_flags WHERE name = 'default_units_added'").get();
  if (Number(units.c) === 0 && Number(items.c) === 0 && flag == null) {
    db.prepare("INSERT INTO units(name) VALUES (?)").run("Склад-основной");
    db.prepare("INSERT INTO units(name) VALUES (?)").run("Цех-1");
    db.prepare("INSERT OR REPLACE INTO _init_flags(name, value) VALUES ('default_units_added', 1)").run();
  }
  db.prepare(
    `INSERT INTO units(name)
     SELECT ?
     WHERE NOT EXISTS (SELECT 1 FROM units WHERE name = ?)`,
  ).run(PROTECTED_UNIT_NAME, PROTECTED_UNIT_NAME);
}
