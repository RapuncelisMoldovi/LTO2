import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createEmptyFile,
  createSchemaCopy,
  createVersionFile,
  dumpFlags,
  pythonPath,
  repoDir,
  seedReadFixture,
} from "./pythonDb.mjs";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const electronBin = path.join(
  desktopDir,
  "node_modules",
  "electron",
  "dist",
  process.platform === "win32" ? "electron.exe" : "electron",
);
const mainFile = path.join(desktopDir, "out", "main", "index.js");
const liveDatabase = path.join(repoDir, "warehouse.db");

function fail(message) {
  console.error(message);
  process.exit(1);
}

function runElectron(env) {
  const resultFile = path.join(
    os.tmpdir(),
    `lto-result-${Date.now()}-${Math.random().toString(16).slice(2)}.json`,
  );
  const result = spawnSync(electronBin, [mainFile], {
    cwd: desktopDir,
    encoding: "utf8",
    env: { ...process.env, LTO_RESULT_FILE: resultFile, ...env },
  });
  let payload = null;
  if (fs.existsSync(resultFile)) {
    payload = JSON.parse(fs.readFileSync(resultFile, "utf8"));
    fs.unlinkSync(resultFile);
  }
  return { status: result.status, payload, stderr: result.stderr };
}

function statOf(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  const stat = fs.statSync(filePath);
  return { size: stat.size, mtimeMs: stat.mtimeMs };
}

if (!fs.existsSync(mainFile)) {
  fail("Нет сборки. Сначала выполните electron-vite build.");
}

const liveAtStart = {
  db: statOf(liveDatabase),
  wal: statOf(`${liveDatabase}-wal`),
  shm: statOf(`${liveDatabase}-shm`),
};

const copyPath = createSchemaCopy();
const flagsBefore = dumpFlags(copyPath);
const opened = runElectron({ LTO_VERIFY: "1", LTO_DB_PATH: copyPath });
if (opened.status !== 0 || !opened.payload?.ok || opened.payload.schemaVersion !== 7) {
  fail(`Копия схемы 7 не открылась: ${opened.stderr}\n${JSON.stringify(opened.payload)}`);
}
if (opened.payload.loweredSample !== "склад") {
  fail(`py_lower не совпал: ${opened.payload.loweredSample}`);
}
const flagsAfter = dumpFlags(copyPath);
if (flagsBefore !== flagsAfter) {
  fail("Чтение изменило _init_flags.");
}
const lowered = opened.payload.flags;
if (!Array.isArray(lowered)) {
  fail("Снимок флагов не вернулся.");
}
console.log("Схема 7 прочитана, флаги не изменились.");

const oldPath = createVersionFile(6);
const rejected = runElectron({ LTO_VERIFY: "1", LTO_DB_PATH: oldPath });
if (rejected.status === 0 || !String(rejected.payload?.message || "").includes("Ожидается 7")) {
  fail(`Версия 6 не отклонена: ${JSON.stringify(rejected.payload)}`);
}
if (dumpFlags(oldPath) !== "[[\"schema_version\", 6]]" && dumpFlags(oldPath) !== '[["schema_version", 6]]') {
  const actual = dumpFlags(oldPath);
  if (!actual.includes("6")) {
    fail(`Версия 6 изменилась: ${actual}`);
  }
}
console.log("Схема 6 отклонена без миграции.");

const emptyPath = createEmptyFile();
const empty = runElectron({ LTO_VERIFY: "1", LTO_DB_PATH: emptyPath });
if (empty.status === 0 || !String(empty.payload?.message || "").includes("нет схемы")) {
  fail(`Пустая база не отклонена: ${JSON.stringify(empty.payload)}`);
}
console.log("База без схемы отклонена.");

function liveStamp() {
  return {
    db: statOf(liveDatabase),
    wal: statOf(`${liveDatabase}-wal`),
    shm: statOf(`${liveDatabase}-shm`),
  };
}

const beforeRead = liveStamp();
const expectFile = path.join(os.tmpdir(), `lto-read-${Date.now()}.json`);
let seededPath = "";
try {
  seededPath = seedReadFixture(expectFile);
  const compared = runElectron({
    LTO_READ_PARITY: "1",
    LTO_DB_PATH: seededPath,
    LTO_EXPECT_FILE: expectFile,
  });
  if (compared.status !== 0 || !compared.payload?.ok) {
    fail(`Сверка чтения не сошлась: ${compared.payload?.message || compared.stderr}`);
  }
  console.log("Чтение совпало с Python.");
  const emptyUsers = runElectron({ LTO_READ_PARITY: "empty", LTO_DB_PATH: copyPath });
  if (emptyUsers.status !== 0 || !emptyUsers.payload?.ok) {
    fail(`Пустой вход не отклонён: ${emptyUsers.payload?.message || emptyUsers.stderr}`);
  }
  console.log("База без учётных записей не пускает внутрь.");
} finally {
  if (seededPath) {
    fs.rmSync(path.dirname(seededPath), { recursive: true, force: true });
  }
  if (fs.existsSync(expectFile)) {
    fs.rmSync(expectFile, { force: true });
  }
}
if (JSON.stringify(beforeRead) !== JSON.stringify(liveStamp())) {
  fail("Сверка чтения изменила файл базы или служебные файлы WAL.");
}

function revPython(args) {
  const script = path.join(desktopDir, "scripts", "reverse_parity.py");
  const result = spawnSync(pythonPath, [script, ...args], {
    cwd: repoDir,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    fail("Подготовка отмены не удалась.");
  }
  return result.stdout.trim();
}

function dirPython(args) {
  const script = path.join(desktopDir, "scripts", "directory_parity.py");
  const result = spawnSync(pythonPath, [script, ...args], {
    cwd: repoDir,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    fail("Подготовка подразделений не удалась.");
  }
  return result.stdout.trim();
}

function nomPython(args) {
  const script = path.join(desktopDir, "scripts", "nomenclature_parity.py");
  const result = spawnSync(pythonPath, [script, ...args], {
    cwd: repoDir,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    fail("Подготовка номенклатуры не удалась.");
  }
  return result.stdout.trim();
}

function compareDump(actual, expected) {
  if (JSON.stringify(actual.flags) !== JSON.stringify(expected.flags)) {
    return "Схема изменилась.";
  }
  for (const key of Object.keys(expected)) {
    if (key === "flags") {
      continue;
    }
    const left = JSON.stringify(actual[key]);
    const right = JSON.stringify(expected[key]);
    if (left === right) {
      continue;
    }
    const leftCount = Array.isArray(actual[key]) ? actual[key].length : -1;
    const rightCount = Array.isArray(expected[key]) ? expected[key].length : -1;
    if (leftCount !== rightCount) {
      return `${key} не совпали: строк ${leftCount} и ${rightCount}.`;
    }
    if (Array.isArray(actual[key]) && Array.isArray(expected[key])) {
      for (let index = 0; index < actual[key].length; index += 1) {
        if (JSON.stringify(actual[key][index]) !== JSON.stringify(expected[key][index])) {
          return `${key} не совпали по полям, строка ${index + 1}.`;
        }
      }
    }
    return `${key} не совпали по полям.`;
  }
  return "";
}

const nomenclaturePhrases = {
  OK: "",
  DUPLICATE: "Вариант с таким полным кодом уже существует.",
  STOCK: "На складе есть остаток. Сначала спишите его. Журнал не удаляется.",
  DENIED: "Недостаточно прав. Эта роль только для просмотра.",
};

const nomenclatureScenarios = [
  {
    name: "create",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [
        {
          op: "createItem",
          name: "Новая куртка",
          baseCode: "4400000301",
          uom: "шт",
          itemType: "qty",
          category: "парашютно-десантное",
        },
      ],
    },
  },
  {
    name: "category",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [
        {
          op: "createItem",
          name: "Без категории",
          baseCode: "4400000302",
          uom: "шт",
          itemType: "qty",
          category: "неизвестная",
        },
      ],
    },
  },
  {
    name: "edit",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [
        {
          op: "updateItem",
          baseCode: "4400000204",
          name: "Ряд обновлён",
          uom: "шт",
          itemType: "qty",
          category: "лётное снаряжение",
        },
        {
          op: "updateVariant",
          fullCode: "4400000248",
          sizeName: "50",
          nextFullCode: "4400000250",
        },
      ],
    },
  },
  {
    name: "duplicate",
    python: true,
    expect: "DUPLICATE",
    command: {
      role: "учёт",
      steps: [{ op: "addVariant", baseCode: "4400000201", sizeName: "52", fullCode: "4400000205" }],
    },
  },
  {
    name: "delete",
    python: true,
    expect: "OK",
    command: { role: "учёт", steps: [{ op: "deleteItem", baseCode: "4400000201" }] },
  },
  {
    name: "stock",
    python: true,
    expect: "STOCK",
    command: { role: "учёт", steps: [{ op: "deleteItem", baseCode: "4400000202" }] },
  },
  {
    name: "archive",
    python: true,
    expect: "OK",
    command: { role: "учёт", steps: [{ op: "deleteItem", baseCode: "4400000203" }] },
  },
  {
    name: "size",
    python: true,
    expect: "OK",
    command: { role: "учёт", steps: [{ op: "deleteVariant", fullCode: "4400000248" }] },
  },
  {
    name: "viewer",
    python: true,
    expect: "DENIED",
    command: {
      role: "просмотр",
      steps: [
        {
          op: "createItem",
          name: "Чужая",
          baseCode: "4400000303",
          uom: "шт",
          itemType: "qty",
          category: "лётное снаряжение",
        },
      ],
    },
  },
  {
    name: "nosession",
    python: false,
    expect: "DENIED",
    command: {
      role: null,
      steps: [
        {
          op: "createItem",
          name: "Без входа",
          baseCode: "4400000304",
          uom: "шт",
          itemType: "qty",
          category: "лётное снаряжение",
        },
      ],
    },
  },
];

const beforeNomenclature = liveStamp();
const baselinePath = nomPython(["baseline"]);
try {
  for (const scenario of nomenclatureScenarios) {
    const folder = path.dirname(baselinePath);
    const pyPath = path.join(folder, `${scenario.name}-py.db`);
    const nodePath = path.join(folder, `${scenario.name}-node.db`);
    fs.copyFileSync(baselinePath, pyPath);
    fs.copyFileSync(baselinePath, nodePath);
    const commandFile = path.join(folder, `${scenario.name}.json`);
    fs.writeFileSync(commandFile, JSON.stringify(scenario.command), "utf8");
    if (scenario.python) {
      const token = nomPython(["apply", pyPath, commandFile]).split(/\r?\n/).pop();
      if (token !== scenario.expect) {
        fail(`Python разошёлся в сценарии ${scenario.name}.`);
      }
    }
    const electron = runElectron({
      LTO_NOMENCLATURE: "1",
      LTO_DB_PATH: nodePath,
      LTO_COMMAND_FILE: commandFile,
    });
    const phrase = nomenclaturePhrases[scenario.expect];
    if (scenario.expect === "OK") {
      if (electron.status !== 0 || !electron.payload?.ok) {
        fail(`Номенклатура не записалась: ${scenario.name}.`);
      }
    } else if (electron.payload?.message !== phrase) {
      fail(`Номенклатура ответила иначе: ${scenario.name}.`);
    }
    const pyDump = path.join(folder, `${scenario.name}-py.json`);
    const nodeDump = path.join(folder, `${scenario.name}-node.json`);
    nomPython(["dump", scenario.python ? pyPath : baselinePath, pyDump]);
    nomPython(["dump", nodePath, nodeDump]);
    const mismatch = compareDump(
      JSON.parse(fs.readFileSync(nodeDump, "utf8")),
      JSON.parse(fs.readFileSync(pyDump, "utf8")),
    );
    if (mismatch) {
      fail(`${scenario.name}: ${mismatch}`);
    }
  }
} finally {
  fs.rmSync(path.dirname(baselinePath), { recursive: true, force: true });
}
if (JSON.stringify(beforeNomenclature) !== JSON.stringify(liveStamp())) {
  fail("Сверка номенклатуры изменила файл базы или служебные файлы WAL.");
}
console.log("Номенклатура совпала с Python.");

const directoryPhrases = {
  OK: "",
  EMPTY: "Наименование не может быть пустым.",
  DUPLICATE: "Подразделение с таким именем уже существует.",
  PROTECTED: "Подразделение «Вещевой склад» — системное, его нельзя удалить",
  USED: "Невозможно удалить подразделение, так как оно уже используется в операциях.",
  DENIED: "Недостаточно прав. Эта роль только для просмотра.",
};

const directoryScenarios = [
  {
    name: "add-unit",
    python: true,
    expect: "OK",
    command: { role: "учёт", steps: [{ op: "addUnit", name: "Цех альфа" }] },
  },
  {
    name: "empty-unit",
    python: true,
    expect: "EMPTY",
    command: { role: "учёт", steps: [{ op: "addUnit", name: "   " }] },
  },
  {
    name: "duplicate-unit",
    python: true,
    expect: "DUPLICATE",
    command: { role: "учёт", steps: [{ op: "addUnit", name: "Цех-1" }] },
  },
  {
    name: "delete-free",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [
        { op: "addUnit", name: "Цех свободный" },
        { op: "deleteUnit", name: "Цех свободный" },
      ],
    },
  },
  {
    name: "protected-unit",
    python: true,
    expect: "PROTECTED",
    command: { role: "учёт", steps: [{ op: "deleteUnit", name: "Вещевой склад" }] },
  },
  {
    name: "used-unit",
    python: true,
    expect: "USED",
    command: { role: "учёт", steps: [{ op: "deleteUnit", name: "Цех журнала" }] },
  },
  {
    name: "norm-upsert",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [
        {
          op: "setNorm",
          baseCode: "4400000401",
          supplyNorm: "44",
          climate: "жаркий",
          quantity: 2,
          wearYears: 4,
        },
        {
          op: "setNorm",
          baseCode: "4400000401",
          supplyNorm: "44",
          climate: "жаркий",
          quantity: 5,
          wearYears: null,
        },
      ],
    },
  },
  {
    name: "norm-unknown",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [
        {
          op: "setNorm",
          baseCode: "4400000401",
          supplyNorm: "99",
          climate: "тропики",
          quantity: 1,
          wearYears: null,
        },
      ],
    },
  },
  {
    name: "norm-delete",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [{ op: "deleteNorm", baseCode: "4400000401", supplyNorm: "45", climate: "умеренный" }],
    },
  },
  {
    name: "part",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [{ op: "savePart", unitNumber: "45118", climate: "умеренный" }],
    },
  },
  {
    name: "viewer-unit",
    python: true,
    expect: "DENIED",
    command: { role: "просмотр", steps: [{ op: "addUnit", name: "Чужой цех" }] },
  },
  {
    name: "nosession-unit",
    python: false,
    expect: "DENIED",
    command: { role: null, steps: [{ op: "addUnit", name: "Без входа" }] },
  },
];

const beforeDirectory = liveStamp();
const directoryBaseline = dirPython(["baseline"]);
try {
  for (const scenario of directoryScenarios) {
    const folder = path.dirname(directoryBaseline);
    const pyPath = path.join(folder, `${scenario.name}-py.db`);
    const nodePath = path.join(folder, `${scenario.name}-node.db`);
    fs.copyFileSync(directoryBaseline, pyPath);
    fs.copyFileSync(directoryBaseline, nodePath);
    const commandFile = path.join(folder, `${scenario.name}.json`);
    fs.writeFileSync(commandFile, JSON.stringify(scenario.command), "utf8");
    if (scenario.python) {
      const token = dirPython(["apply", pyPath, commandFile]).split(/\r?\n/).pop();
      if (token !== scenario.expect) {
        fail(`Python разошёлся в сценарии ${scenario.name}.`);
      }
    }
    const electron = runElectron({
      LTO_DIRECTORY: "1",
      LTO_DB_PATH: nodePath,
      LTO_COMMAND_FILE: commandFile,
    });
    const phrase = directoryPhrases[scenario.expect];
    if (scenario.expect === "OK") {
      if (electron.status !== 0 || !electron.payload?.ok) {
        fail(`Подразделения не записались: ${scenario.name}.`);
      }
    } else if (electron.payload?.message !== phrase) {
      fail(`Подразделения ответили иначе: ${scenario.name}.`);
    }
    const pyDump = path.join(folder, `${scenario.name}-py.json`);
    const nodeDump = path.join(folder, `${scenario.name}-node.json`);
    dirPython(["dump", scenario.python ? pyPath : directoryBaseline, pyDump]);
    dirPython(["dump", nodePath, nodeDump]);
    const mismatch = compareDump(
      JSON.parse(fs.readFileSync(nodeDump, "utf8")),
      JSON.parse(fs.readFileSync(pyDump, "utf8")),
    );
    if (mismatch) {
      fail(`${scenario.name}: ${mismatch}`);
    }
  }
} finally {
  fs.rmSync(path.dirname(directoryBaseline), { recursive: true, force: true });
}
if (JSON.stringify(beforeDirectory) !== JSON.stringify(liveStamp())) {
  fail("Сверка подразделений изменила файл базы или служебные файлы WAL.");
}
console.log("Подразделения, нормы и часть совпали с Python.");

const reversePhrases = {
  OK: "",
  ALREADY: "S/N «СН-УЖЕ» уже на складе — возможно, операция уже была отменена",
  MISSING: "S/N «СН-НЕТ» не найден на складе",
  NOSTOCK: "Нет остатка категории 1 для изменения на -3",
  DENIED: "Недостаточно прав. Эта роль только для просмотра.",
};

const reverseScenarios = [
  { name: "in-one", python: true, expect: "OK", command: { role: "учёт", postingId: "p-in-a", journalId: null } },
  { name: "out-split", python: true, expect: "OK", command: { role: "учёт", postingId: "p-out-split", journalId: null } },
  { name: "out-old", python: true, expect: "OK", command: { role: "учёт", postingId: "p-out-old", journalId: null } },
  { name: "in-person", python: true, expect: "OK", command: { role: "учёт", postingId: "p-in-person", journalId: null } },
  { name: "sn-out", python: true, expect: "OK", command: { role: "учёт", postingId: "p-sn-out", journalId: null } },
  { name: "sn-cat2", python: true, expect: "OK", command: { role: "учёт", postingId: "p-sn-cat2", journalId: null } },
  { name: "sn-in", python: true, expect: "OK", command: { role: "учёт", postingId: "p-sn-in", journalId: null } },
  { name: "sn-already", python: true, expect: "ALREADY", command: { role: "учёт", postingId: "p-sn-already", journalId: null } },
  { name: "sn-missing", python: true, expect: "MISSING", command: { role: "учёт", postingId: "p-sn-missing", journalId: null } },
  { name: "no-stock", python: true, expect: "NOSTOCK", command: { role: "учёт", postingId: "p-no-stock", journalId: null } },
  { name: "work-order", python: true, expect: "OK", command: { role: "учёт", postingId: "p-wo", journalId: null } },
  {
    name: "legacy",
    python: true,
    expect: "OK",
    command: { role: "учёт", postingId: "", journalId: null, journalDoc: "Д-ПУСТО-1" },
  },
  { name: "viewer-reverse", python: true, expect: "DENIED", command: { role: "просмотр", postingId: "p-in-a", journalId: null } },
  { name: "nosession-reverse", python: false, expect: "DENIED", command: { role: null, postingId: "p-in-a", journalId: null } },
];

const beforeReverse = liveStamp();
const reverseBaseline = revPython(["baseline"]);
try {
  for (const scenario of reverseScenarios) {
    const folder = path.dirname(reverseBaseline);
    const pyPath = path.join(folder, `${scenario.name}-py.db`);
    const nodePath = path.join(folder, `${scenario.name}-node.db`);
    fs.copyFileSync(reverseBaseline, pyPath);
    fs.copyFileSync(reverseBaseline, nodePath);
    const commandFile = path.join(folder, `${scenario.name}.json`);
    fs.writeFileSync(commandFile, JSON.stringify(scenario.command), "utf8");
    if (scenario.python) {
      const token = revPython(["apply", pyPath, commandFile]).split(/\r?\n/).pop();
      if (token !== scenario.expect) {
        fail(`Python разошёлся в сценарии ${scenario.name}.`);
      }
    }
    const electron = runElectron({
      LTO_REVERSE: "1",
      LTO_DB_PATH: nodePath,
      LTO_COMMAND_FILE: commandFile,
    });
    const phrase = reversePhrases[scenario.expect];
    if (scenario.expect === "OK") {
      if (electron.status !== 0 || !electron.payload?.ok) {
        fail(`Отмена не записалась: ${scenario.name}.`);
      }
    } else if (electron.payload?.message !== phrase) {
      fail(`Отмена ответила иначе: ${scenario.name}.`);
    }
    const pyDump = path.join(folder, `${scenario.name}-py.json`);
    const nodeDump = path.join(folder, `${scenario.name}-node.json`);
    revPython(["dump", scenario.python ? pyPath : reverseBaseline, pyDump]);
    revPython(["dump", nodePath, nodeDump]);
    const mismatch = compareDump(
      JSON.parse(fs.readFileSync(nodeDump, "utf8")),
      JSON.parse(fs.readFileSync(pyDump, "utf8")),
    );
    if (mismatch) {
      fail(`${scenario.name}: ${mismatch}`);
    }
  }
} finally {
  fs.rmSync(path.dirname(reverseBaseline), { recursive: true, force: true });
}
if (JSON.stringify(beforeReverse) !== JSON.stringify(liveStamp())) {
  fail("Сверка отмены изменила файл базы или служебные файлы WAL.");
}
console.log("Отмена проводки совпала с Python.");

function postPython(args) {
  const script = path.join(desktopDir, "scripts", "posting_parity.py");
  const result = spawnSync(pythonPath, [script, ...args], {
    cwd: repoDir,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    fail("Подготовка проведения не удалась.");
  }
  return result.stdout.trim();
}

const postingPhrases = {
  OK: "",
  SHORT: "Недостаточно на складе: требуется 4, доступно 1",
  MISSING: "S/N «СН-НЕТ» не найден на складе",
  DUPLICATE: "S/N «СН-ПАРА» уже числится на складе по этой позиции",
  LINKED: "Запись связана с другими данными.",
  DOC: "Введите номер учётного документа.",
  UNIT: "Выберите подразделение из справочника.",
  EMPTY: "Корзина пуста. Добавьте позицию из поиска.",
  ORDER: "Введите номер наряда.",
  DENIED: "Недостаточно прав. Эта роль только для просмотра.",
};

const unitName = "Цех проведения";
const docDate = "2024-06-01";

function postStep(opType, docName, lines, extra = {}) {
  return {
    op: "post",
    opType,
    docName,
    docDate,
    unitName,
    lines,
    ...extra,
  };
}

const postingScenarios = [
  {
    name: "in-two",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [
        postStep("IN", "Д-ОБЩ", [
          { fullCode: "4400000601", qty: 2, category: 1 },
          { fullCode: "4400000601", qty: 1, category: 1 },
        ]),
        postStep("IN", "Д-ОБЩ", [{ fullCode: "4400000601", qty: 4, category: 1 }]),
      ],
    },
  },
  {
    name: "in-cat2",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [postStep("IN", "Д-БУ", [{ fullCode: "4400000601", qty: 3, category: 2 }])],
    },
  },
  {
    name: "out-split",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [postStep("OUT", "Д-ДОЛИ", [{ fullCode: "4400000607", qty: 6 }])],
    },
  },
  {
    name: "serial-in",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [
        postStep("IN", "Д-СН", [
          { fullCode: "4400000603", sn: "СН-НОВ", category: 1, manufactureYear: 2020 },
        ]),
      ],
    },
  },
  {
    name: "serial-other",
    python: true,
    expect: "DUPLICATE",
    command: {
      role: "учёт",
      steps: [
        postStep("IN", "Д-ДРУГОЙ", [
          { fullCode: "4400000604", sn: "СН-ПАРА", category: 1, manufactureYear: 2018 },
        ]),
        postStep("IN", "Д-ПОВТОР", [
          { fullCode: "4400000603", sn: "СН-ПАРА", category: 1, manufactureYear: 2018 },
        ]),
      ],
    },
  },
  {
    name: "serial-rollback",
    python: true,
    expect: "DUPLICATE",
    command: {
      role: "учёт",
      steps: [
        postStep("IN", "Д-ОТКАТ", [
          { fullCode: "4400000605", qty: 2, category: 1 },
          { fullCode: "4400000603", sn: "СН-ПАРА", category: 1, manufactureYear: 2019 },
        ]),
      ],
    },
  },
  {
    name: "serial-missing",
    python: true,
    expect: "MISSING",
    command: {
      role: "учёт",
      steps: [
        postStep("OUT", "Д-НЕТ", [
          { fullCode: "4400000605", qty: 1 },
          { fullCode: "4400000603", sn: "СН-НЕТ" },
        ]),
      ],
    },
  },
  {
    name: "shortage",
    python: true,
    expect: "SHORT",
    command: {
      role: "учёт",
      steps: [postStep("OUT", "Д-МАЛО", [{ fullCode: "4400000602", qty: 4 }])],
    },
  },
  {
    name: "empty-doc",
    python: true,
    expect: "DOC",
    command: {
      role: "учёт",
      steps: [postStep("IN", "", [{ fullCode: "4400000601", qty: 1, category: 1 }])],
    },
  },
  {
    name: "empty-unit",
    python: true,
    expect: "UNIT",
    command: {
      role: "учёт",
      steps: [postStep("IN", "Д-ПУСТО", [{ fullCode: "4400000601", qty: 1, category: 1 }], { unitName: null })],
    },
  },
  {
    name: "empty-basket",
    python: true,
    expect: "EMPTY",
    command: {
      role: "учёт",
      steps: [postStep("IN", "Д-КОР", [])],
    },
  },
  {
    name: "new-order",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [{ op: "addOrder", orderNo: "НР-НОВ", unitName: null, description: "новый" }],
    },
  },
  {
    name: "empty-order",
    python: true,
    expect: "ORDER",
    command: {
      role: "учёт",
      steps: [{ op: "addOrder", orderNo: "", unitName: null, description: "" }],
    },
  },
  {
    name: "add-twice",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [
        { op: "addItem", orderNo: "НР-СВОБ", fullCode: "4400000601", quantity: 2 },
        { op: "addItem", orderNo: "НР-СВОБ", fullCode: "4400000601", quantity: 3 },
      ],
    },
  },
  {
    name: "update-item",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [{ op: "updateItem", orderNo: "НР-СВОБ", fullCode: "4400000601", quantity: 9 }],
    },
  },
  {
    name: "delete-item",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [{ op: "deleteItem", orderNo: "НР-СВОБ", fullCode: "4400000601" }],
    },
  },
  {
    name: "issue-order",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [
        postStep("OUT", "Д-НАР", [{ fullCode: "4400000606", qty: 2 }], { workOrderNo: "НР-ВЫД" }),
      ],
    },
  },
  {
    name: "edit-order",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [
        {
          op: "updateOrder",
          orderNo: "НР-ПРАВ",
          nextNo: "НР-ПРАВ-2",
          unitName,
          description: "после правки",
        },
      ],
    },
  },
  {
    name: "delete-free",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [{ op: "deleteOrder", orderNo: "НР-СВОБ" }],
    },
  },
  {
    name: "delete-linked",
    python: true,
    expect: "LINKED",
    command: {
      role: "учёт",
      steps: [{ op: "deleteOrder", orderNo: "НР-ЖУРН" }],
    },
  },
  {
    name: "viewer-post",
    python: true,
    expect: "DENIED",
    command: {
      role: "просмотр",
      steps: [postStep("IN", "Д-РОЛЬ", [{ fullCode: "4400000601", qty: 1, category: 1 }])],
    },
  },
  {
    name: "nosession-post",
    python: false,
    expect: "DENIED",
    command: {
      role: null,
      steps: [postStep("IN", "Д-РОЛЬ", [{ fullCode: "4400000601", qty: 1, category: 1 }])],
    },
  },
];

const beforePosting = liveStamp();
const postingBaseline = postPython(["baseline"]);
try {
  for (const scenario of postingScenarios) {
    const folder = path.dirname(postingBaseline);
    const pyPath = path.join(folder, `${scenario.name}-py.db`);
    const nodePath = path.join(folder, `${scenario.name}-node.db`);
    fs.copyFileSync(postingBaseline, pyPath);
    fs.copyFileSync(postingBaseline, nodePath);
    const commandFile = path.join(folder, `${scenario.name}.json`);
    fs.writeFileSync(commandFile, JSON.stringify(scenario.command), "utf8");
    if (scenario.python) {
      const token = postPython(["apply", pyPath, commandFile]).split(/\r?\n/).pop();
      if (token !== scenario.expect) {
        fail(`Python разошёлся в сценарии ${scenario.name}.`);
      }
    }
    const electron = runElectron({
      LTO_POSTING: "1",
      LTO_DB_PATH: nodePath,
      LTO_COMMAND_FILE: commandFile,
    });
    const phrase = postingPhrases[scenario.expect];
    if (scenario.expect === "OK") {
      if (electron.status !== 0 || !electron.payload?.ok) {
        fail(`Проведение не записалось: ${scenario.name}.`);
      }
    } else if (electron.payload?.message !== phrase) {
      fail(`Проведение ответило иначе: ${scenario.name}.`);
    }
    const pyDump = path.join(folder, `${scenario.name}-py.json`);
    const nodeDump = path.join(folder, `${scenario.name}-node.json`);
    postPython(["dump", scenario.python ? pyPath : postingBaseline, pyDump]);
    postPython(["dump", nodePath, nodeDump]);
    const mismatch = compareDump(
      JSON.parse(fs.readFileSync(nodeDump, "utf8")),
      JSON.parse(fs.readFileSync(pyDump, "utf8")),
    );
    if (mismatch) {
      fail(`${scenario.name}: ${mismatch}`);
    }
  }
} finally {
  fs.rmSync(path.dirname(postingBaseline), { recursive: true, force: true });
}
if (JSON.stringify(beforePosting) !== JSON.stringify(liveStamp())) {
  fail("Сверка проведения изменила файл базы или служебные файлы WAL.");
}
console.log("Проведение и наряды совпали с Python.");

function personPython(args) {
  const script = path.join(desktopDir, "scripts", "personnel_parity.py");
  const result = spawnSync(pythonPath, [script, ...args], {
    cwd: repoDir,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    fail("Подготовка личного состава не удалась.");
  }
  return result.stdout.trim();
}

const personUnit = "Цех состава";
const personDay = "2024-06-01";
const requiredPhrase = [
  "Не заполнены обязательные поля:",
  "• Воинское звание",
  "• Фамилия",
  "• Имя",
  "• Отчество",
  "• Подразделение",
  "• Приказ о зачислении",
].join("\n");

function personCard(lastName, extra = {}) {
  return {
    rank: "р",
    lastName,
    firstName: "Н",
    patronymic: "О",
    subdivision: personUnit,
    supplyNorm: "44",
    orderEnroll: "1",
    orderExclude: "",
    certificate: "",
    height: null,
    neck: null,
    chest: null,
    headwear: "",
    footwear: "",
    clothingSize: "",
    ...extra,
  };
}

const personnelPhrases = {
  OK: "",
  REQUIRED: requiredPhrase,
  ARCHIVE: "На руках есть имущество. Сначала примите сдачу. Карточка не стирается.",
  SHORT: "Недостаточно на складе: требуется 4, доступно 1",
  MISSING: "S/N «СН-НЕТ» не найден на складе",
  OVER: "За человеком числится меньше: требуется сдать 6, числится 5",
  NOTHELD: "S/N «СН-ЧУЖ» не числится за человеком",
  DUP: "S/N «СН-ГОД» указан в корзине несколько раз",
  ONSTOCK: "S/N «СН-СКЛ» уже на складе",
  DOC: "Введите номер учётного документа.",
  EMPTY: "Добавьте хотя бы одну позицию в выдачу.",
  UNIT: "Подразделения человека нет в справочнике. Выберите его в карточке, новое из текста не создаётся.",
  DENIED: "Недостаточно прав. Эта роль только для просмотра.",
};

const personnelScenarios = [
  {
    name: "add-person",
    python: true,
    expect: "OK",
    command: { role: "учёт", steps: [{ op: "add", person: personCard("П4") }] },
  },
  {
    name: "norm-44",
    python: true,
    expect: "OK",
    command: { role: "учёт", steps: [{ op: "add", person: personCard("П4", { supplyNorm: "99" }) }] },
  },
  {
    name: "edit-person",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [{ op: "update", personKey: "p2", person: personCard("П2", { clothingSize: "48" }) }],
    },
  },
  {
    name: "status-person",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [
        { op: "status", personKey: "p2", status: "excluded", orderExclude: "1" },
        { op: "status", personKey: "p2", status: "active", orderExclude: "" },
      ],
    },
  },
  {
    name: "archive-free",
    python: true,
    expect: "OK",
    command: { role: "учёт", steps: [{ op: "archive", personKey: "p2" }] },
  },
  {
    name: "archive-held",
    python: true,
    expect: "ARCHIVE",
    command: { role: "учёт", steps: [{ op: "archive", personKey: "p1" }] },
  },
  {
    name: "issue-person",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [
        {
          op: "issue",
          personKey: "p1",
          unitName: personUnit,
          docName: "Д-Ч",
          docDate: personDay,
          lines: [
            { fullCode: "4400000701", qty: 2 },
            { fullCode: "4400000701", qty: 4 },
          ],
        },
      ],
    },
  },
  {
    name: "issue-unit",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [
        {
          op: "post",
          unitName: personUnit,
          docName: "Д-БЕЗ",
          docDate: personDay,
          lines: [{ fullCode: "4400000701", qty: 6 }],
        },
      ],
    },
  },
  {
    name: "issue-serial",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [
        {
          op: "issue",
          personKey: "p1",
          unitName: personUnit,
          docName: "Д-СНВ",
          docDate: personDay,
          lines: [{ fullCode: "4400000704", sn: "СН-НОВ" }],
        },
      ],
    },
  },
  {
    name: "issue-order",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [
        {
          op: "issue",
          personKey: "p1",
          unitName: personUnit,
          docName: "Д-НР",
          docDate: personDay,
          workOrderNo: "НР-ЛС",
          lines: [{ fullCode: "4400000706", qty: 2 }],
        },
      ],
    },
  },
  {
    name: "issue-short",
    python: true,
    expect: "SHORT",
    command: {
      role: "учёт",
      steps: [
        {
          op: "issue",
          personKey: "p1",
          unitName: personUnit,
          docName: "Д-МАЛО",
          docDate: personDay,
          lines: [
            { fullCode: "4400000702", qty: 1 },
            { fullCode: "4400000705", qty: 4 },
          ],
        },
      ],
    },
  },
  {
    name: "issue-missing",
    python: true,
    expect: "MISSING",
    command: {
      role: "учёт",
      steps: [
        {
          op: "issue",
          personKey: "p1",
          unitName: personUnit,
          docName: "Д-НЕТ",
          docDate: personDay,
          lines: [
            { fullCode: "4400000702", qty: 1 },
            { fullCode: "4400000704", sn: "СН-НЕТ" },
          ],
        },
      ],
    },
  },
  {
    name: "return-over",
    python: true,
    expect: "OVER",
    command: {
      role: "учёт",
      steps: [
        {
          op: "return",
          personKey: "p1",
          docName: "Д-СДА",
          docDate: personDay,
          lines: [
            { fullCode: "4400000702", qty: 3 },
            { fullCode: "4400000702", qty: 3 },
          ],
        },
      ],
    },
  },
  {
    name: "return-ok",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [
        {
          op: "return",
          personKey: "p1",
          docName: "Д-СДА",
          docDate: personDay,
          lines: [
            { fullCode: "4400000702", qty: 1 },
            { fullCode: "4400000702", qty: 2 },
          ],
        },
      ],
    },
  },
  {
    name: "return-serial",
    python: true,
    expect: "OK",
    command: {
      role: "учёт",
      steps: [
        {
          op: "return",
          personKey: "p1",
          docName: "Д-ГОД",
          docDate: personDay,
          lines: [{ fullCode: "4400000703", sn: "СН-ГОД" }],
        },
      ],
    },
  },
  {
    name: "return-missing",
    python: true,
    expect: "NOTHELD",
    command: {
      role: "учёт",
      steps: [
        {
          op: "return",
          personKey: "p1",
          docName: "Д-ЧУЖ",
          docDate: personDay,
          lines: [{ fullCode: "4400000703", sn: "СН-ЧУЖ" }],
        },
      ],
    },
  },
  {
    name: "return-dup",
    python: true,
    expect: "DUP",
    command: {
      role: "учёт",
      steps: [
        {
          op: "return",
          personKey: "p1",
          docName: "Д-ПОВ",
          docDate: personDay,
          lines: [
            { fullCode: "4400000703", sn: "СН-ГОД" },
            { fullCode: "4400000703", sn: "СН-ГОД" },
          ],
        },
      ],
    },
  },
  {
    name: "return-stock",
    python: true,
    expect: "ONSTOCK",
    command: {
      role: "учёт",
      steps: [
        {
          op: "return",
          personKey: "p1",
          docName: "Д-СКЛ",
          docDate: personDay,
          lines: [{ fullCode: "4400000703", sn: "СН-СКЛ" }],
        },
      ],
    },
  },
  {
    name: "empty-doc",
    python: true,
    expect: "DOC",
    command: {
      role: "учёт",
      steps: [{ op: "issueCard", personKey: "p1", docName: "", lines: [{ fullCode: "4400000701", qty: 1 }] }],
    },
  },
  {
    name: "empty-issue",
    python: true,
    expect: "EMPTY",
    command: { role: "учёт", steps: [{ op: "issueCard", personKey: "p1", docName: "Д-ПУСТО", lines: [] }] },
  },
  {
    name: "loose-unit",
    python: true,
    expect: "UNIT",
    command: {
      role: "учёт",
      steps: [
        {
          op: "issueCard",
          personKey: "p3",
          docName: "Д-ВНЕ",
          lines: [{ fullCode: "4400000701", qty: 1 }],
        },
      ],
    },
  },
  {
    name: "empty-fields",
    python: true,
    expect: "REQUIRED",
    command: {
      role: "учёт",
      steps: [
        {
          op: "add",
          person: {
            rank: "",
            lastName: "",
            firstName: "",
            patronymic: "",
            subdivision: "",
            supplyNorm: "44",
            orderEnroll: "",
            orderExclude: "",
            certificate: "",
            height: null,
            neck: null,
            chest: null,
            headwear: "",
            footwear: "",
            clothingSize: "",
          },
        },
      ],
    },
  },
  {
    name: "viewer-person",
    python: true,
    expect: "DENIED",
    command: {
      role: "просмотр",
      steps: [
        {
          op: "issue",
          personKey: "p1",
          unitName: personUnit,
          docName: "Д-РОЛЬ",
          docDate: personDay,
          lines: [{ fullCode: "4400000701", qty: 1 }],
        },
      ],
    },
  },
  {
    name: "nosession-person",
    python: false,
    expect: "DENIED",
    command: {
      role: null,
      steps: [
        {
          op: "issue",
          personKey: "p1",
          unitName: personUnit,
          docName: "Д-РОЛЬ",
          docDate: personDay,
          lines: [{ fullCode: "4400000701", qty: 1 }],
        },
      ],
    },
  },
];

const beforePersonnel = liveStamp();
const personnelBaseline = personPython(["baseline"]);
try {
  for (const scenario of personnelScenarios) {
    const folder = path.dirname(personnelBaseline);
    const pyPath = path.join(folder, `${scenario.name}-py.db`);
    const nodePath = path.join(folder, `${scenario.name}-node.db`);
    fs.copyFileSync(personnelBaseline, pyPath);
    fs.copyFileSync(personnelBaseline, nodePath);
    const commandFile = path.join(folder, `${scenario.name}.json`);
    fs.writeFileSync(commandFile, JSON.stringify(scenario.command), "utf8");
    if (scenario.python) {
      const token = personPython(["apply", pyPath, commandFile]).split(/\r?\n/).pop();
      if (token !== scenario.expect) {
        fail(`Python разошёлся в сценарии ${scenario.name}.`);
      }
    }
    const electron = runElectron({
      LTO_PERSONNEL: "1",
      LTO_DB_PATH: nodePath,
      LTO_COMMAND_FILE: commandFile,
    });
    const phrase = personnelPhrases[scenario.expect];
    if (scenario.expect === "OK") {
      if (electron.status !== 0 || !electron.payload?.ok) {
        fail(`Личный состав не записался: ${scenario.name}.`);
      }
    } else if (electron.payload?.message !== phrase) {
      fail(`Личный состав ответил иначе: ${scenario.name}.`);
    }
    const pyDump = path.join(folder, `${scenario.name}-py.json`);
    const nodeDump = path.join(folder, `${scenario.name}-node.json`);
    personPython(["dump", scenario.python ? pyPath : personnelBaseline, pyDump]);
    personPython(["dump", nodePath, nodeDump]);
    const mismatch = compareDump(
      JSON.parse(fs.readFileSync(nodeDump, "utf8")),
      JSON.parse(fs.readFileSync(pyDump, "utf8")),
    );
    if (mismatch) {
      fail(`${scenario.name}: ${mismatch}`);
    }
  }
} finally {
  fs.rmSync(path.dirname(personnelBaseline), { recursive: true, force: true });
}
if (JSON.stringify(beforePersonnel) !== JSON.stringify(liveStamp())) {
  fail("Сверка личного состава изменила файл базы или служебные файлы WAL.");
}
console.log("Личный состав, выдача и сдача совпали с Python.");

function summaryPython(args) {
  const script = path.join(desktopDir, "scripts", "summary_parity.py");
  const result = spawnSync(pythonPath, [script, ...args], {
    cwd: repoDir,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    const error = new Error("summary");
    error.summaryMessage = "Подготовка сводной карточки не удалась.";
    throw error;
  }
  return result.stdout.trim();
}

function summaryMismatch(actual, expected) {
  const keys = ["climate", "norms", "extras", "people", "cells"];
  for (const key of keys) {
    const problem = summaryValueMismatch(actual?.[key], expected?.[key]);
    if (problem) {
      return `${key} не совпали, ${problem}`;
    }
  }
  return "";
}

function summaryValueMismatch(actual, expected) {
  if (typeof actual === "number" && typeof expected === "number") {
    return Math.abs(actual - expected) < 1e-6 ? "" : "поля";
  }
  if (Array.isArray(actual) && Array.isArray(expected)) {
    if (actual.length !== expected.length) {
      return `строк ${actual.length} и ${expected.length}`;
    }
    for (let index = 0; index < actual.length; index += 1) {
      if (summaryValueMismatch(actual[index], expected[index])) {
        return `строка ${index + 1}`;
      }
    }
    return "";
  }
  if (actual && expected && typeof actual === "object" && typeof expected === "object") {
    for (const field of ["baseCode", "quantity", "wearYears"]) {
      if (summaryValueMismatch(actual[field], expected[field])) {
        return "поля";
      }
    }
    return "";
  }
  return actual === expected ? "" : "поля";
}

const summaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lto-summary-"));
const beforeSummary = liveStamp();
const summaryBaseline = summaryPython(["baseline"]);
const summaryCases = [
  ["card-44", { role: "учёт", norm: "44" }, true],
  ["card-45", { role: "учёт", norm: "45" }, true],
  ["card-unknown", { role: "учёт", norm: "нет" }, true],
  ["card-cold", { role: "учёт", norm: "44", dropClimate: true }, true],
  ["card-empty", { role: "учёт", norm: "44", wipe: true }, true],
  ["card-viewer", { role: "просмотр", norm: "44" }, true],
  ["card-nosession", { role: null, norm: "44" }, false],
];
let summaryError = "";
try {
  for (const [name, command, compare] of summaryCases) {
    const nodeDb = path.join(summaryRoot, `${name}-node.db`);
    const pyDb = path.join(summaryRoot, `${name}-py.db`);
    const commandFile = path.join(summaryRoot, `${name}.json`);
    const pyOut = path.join(summaryRoot, `${name}-py.json`);
    fs.copyFileSync(summaryBaseline, nodeDb);
    fs.copyFileSync(summaryBaseline, pyDb);
    fs.writeFileSync(commandFile, JSON.stringify(command));
    summaryPython(["prepare", nodeDb, commandFile]);
    summaryPython(["prepare", pyDb, commandFile]);
    const before = statOf(nodeDb);
    const flagsBefore = dumpFlags(nodeDb);
    const electron = runElectron({
      LTO_SUMMARY: "1",
      LTO_DB_PATH: nodeDb,
      LTO_COMMAND_FILE: commandFile,
    });
    if (statOf(nodeDb).mtimeMs !== before.mtimeMs || statOf(nodeDb).size !== before.size) {
      summaryError = `${name}: файл копии изменился`;
      break;
    }
    if (dumpFlags(nodeDb) !== flagsBefore) {
      summaryError = `${name}: флаги изменились`;
      break;
    }
    if (!compare) {
      if (electron.payload?.ok || electron.payload?.message !== "Нужен вход.") {
        summaryError = `${name}: чтение без входа должно остановиться`;
        break;
      }
      continue;
    }
    if (electron.status !== 0 || !electron.payload?.ok) {
      summaryError = `${name}: чтение не выполнено`;
      break;
    }
    summaryPython(["dump", pyDb, commandFile, pyOut]);
    const mismatch = summaryMismatch(
      electron.payload.summary,
      JSON.parse(fs.readFileSync(pyOut, "utf8")),
    );
    if (mismatch) {
      summaryError = `${name}: ${mismatch}`;
      break;
    }
  }
} catch (error) {
  summaryError = error.summaryMessage || "Подготовка сводной карточки не удалась.";
} finally {
  fs.rmSync(summaryRoot, { recursive: true, force: true });
}
if (summaryError) {
  fail(summaryError);
}
if (JSON.stringify(beforeSummary) !== JSON.stringify(liveStamp())) {
  fail("Сверка сводной карточки изменила файл базы или служебные файлы WAL.");
}
console.log("Сводная карточка совпала с Python.");

function usersPython(args) {
  const script = path.join(desktopDir, "scripts", "users_parity.py");
  const result = spawnSync(pythonPath, [script, ...args], {
    cwd: repoDir,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    const error = new Error("users");
    error.usersMessage = "Подготовка пользователей не удалась.";
    throw error;
  }
  return result.stdout.trim();
}

function usersMismatch(actual, expected) {
  if (!Array.isArray(actual) || !Array.isArray(expected)) {
    return "список";
  }
  if (actual.length !== expected.length) {
    return `строк ${actual.length} и ${expected.length}`;
  }
  for (let index = 0; index < actual.length; index += 1) {
    const left = actual[index];
    const right = expected[index];
    if (
      left.login !== right.login ||
      left.loginKey !== right.loginKey ||
      left.role !== right.role ||
      left.telegramEmpty !== right.telegramEmpty
    ) {
      return `строка ${index + 1}`;
    }
  }
  return "";
}

const usersRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lto-users-"));
const beforeUsers = liveStamp();
const usersBaseline = usersPython(["baseline"]);
const usersPass = "parol-1234";
const usersWrong = "parol-0000";
const usersInitial = path.join(usersRoot, "initial.json");
fs.writeFileSync(
  usersInitial,
  JSON.stringify({ login: "u-write", password: usersPass, userRole: "учёт", role: "учёт" }),
);
const userCases = [
  {
    name: "first-ok",
    command: { op: "first", role: null, login: "u-write", password: usersPass, password2: usersPass, userRole: "учёт" },
    expect: "FIRST",
    python: true,
    check: true,
    quiet: false,
  },
  {
    name: "first-role",
    command: {
      op: "first",
      role: null,
      login: "u-write",
      password: usersPass,
      password2: usersPass,
      userRole: "просмотр",
      seedRole: "учёт",
    },
    expect: "FIRST",
    python: true,
    check: true,
    quiet: false,
  },
  {
    name: "first-mismatch",
    command: { op: "first", role: null, login: "u-write", password: usersPass, password2: usersWrong },
    expect: "Пароли не совпадают.",
    python: false,
    check: false,
    quiet: true,
  },
  {
    name: "first-blank",
    command: { op: "first", role: null, login: "   ", password: usersPass, password2: usersPass },
    expect: "Укажите имя для входа.",
    python: true,
    check: false,
    quiet: false,
  },
  {
    name: "first-short",
    command: { op: "first", role: null, login: "u-write", password: "1234567", password2: "1234567" },
    expect: "Пароль должен быть не короче 8 символов.",
    python: true,
    check: false,
    quiet: false,
  },
  {
    name: "first-again",
    prepare: true,
    command: { op: "first", role: null, login: "u-read", password: usersPass, password2: usersPass },
    expect: "Учётные записи уже есть. Войдите под существующим именем.",
    python: false,
    check: false,
    quiet: false,
  },
  {
    name: "add-read",
    prepare: true,
    command: { op: "add", role: "учёт", login: "u-read", password: usersPass, userRole: "просмотр" },
    expect: "OK",
    python: true,
    check: true,
    list: true,
    quiet: false,
  },
  {
    name: "add-case",
    prepare: true,
    command: { op: "add", role: "учёт", login: " U-Write ", password: usersPass, userRole: "просмотр" },
    expect: "Такое имя для входа уже есть.",
    python: true,
    check: false,
    quiet: false,
  },
  {
    name: "add-role",
    prepare: true,
    command: { op: "add", role: "учёт", login: "u-read", password: usersPass, userRole: "админ" },
    expect: "Роль должна быть «учёт» или «просмотр».",
    python: true,
    check: false,
    quiet: false,
  },
  {
    name: "add-viewer",
    prepare: true,
    command: { op: "add", role: "просмотр", login: "u-read", password: usersPass, userRole: "просмотр" },
    expect: "Недостаточно прав. Эта роль только для просмотра.",
    python: true,
    check: false,
    quiet: true,
  },
  {
    name: "add-nosession",
    prepare: true,
    command: { op: "add", role: null, login: "u-read", password: usersPass, userRole: "просмотр" },
    expect: "Недостаточно прав. Эта роль только для просмотра.",
    python: false,
    check: false,
    quiet: true,
  },
  {
    name: "list-nosession",
    prepare: true,
    command: { op: "list", role: null },
    expect: "Нужен вход.",
    python: false,
    check: false,
    quiet: true,
  },
  {
    name: "auth-ok",
    prepare: true,
    command: { op: "auth", role: null, login: "u-write", password: usersPass },
    expect: "ROLE",
    python: false,
    check: false,
    quiet: true,
  },
  {
    name: "auth-bad",
    prepare: true,
    command: { op: "auth", role: null, login: "u-write", password: usersWrong },
    expect: "Неверное имя или пароль.",
    python: false,
    check: false,
    quiet: true,
  },
];
let usersError = "";
try {
  for (const scenario of userCases) {
    const nodeDb = path.join(usersRoot, `${scenario.name}-node.db`);
    const pyDb = path.join(usersRoot, `${scenario.name}-py.db`);
    const commandFile = path.join(usersRoot, `${scenario.name}.json`);
    const pyOut = path.join(usersRoot, `${scenario.name}-py.json`);
    const nodeOut = path.join(usersRoot, `${scenario.name}-node.json`);
    fs.copyFileSync(usersBaseline, nodeDb);
    fs.copyFileSync(usersBaseline, pyDb);
    if (scenario.prepare) {
      usersPython(["apply", nodeDb, usersInitial]);
      usersPython(["apply", pyDb, usersInitial]);
    }
    fs.writeFileSync(commandFile, JSON.stringify(scenario.command));
    const before = statOf(nodeDb);
    const beforeWal = statOf(`${nodeDb}-wal`);
    const flagsBefore = dumpFlags(nodeDb);
    const electron = runElectron({
      LTO_USERS: "1",
      LTO_DB_PATH: nodeDb,
      LTO_COMMAND_FILE: commandFile,
    });
    if (dumpFlags(nodeDb) !== flagsBefore) {
      usersError = `${scenario.name}: флаги изменились`;
      break;
    }
    if (scenario.quiet) {
      const after = statOf(nodeDb);
      if (after.mtimeMs !== before.mtimeMs || after.size !== before.size || JSON.stringify(statOf(`${nodeDb}-wal`)) !== JSON.stringify(beforeWal)) {
        usersError = `${scenario.name}: файл копии изменился`;
        break;
      }
    }
    const payload = electron.payload;
    if (scenario.expect === "FIRST" || scenario.expect === "ROLE") {
      if (electron.status !== 0 || !payload?.ok || payload.role !== "учёт") {
        usersError = `${scenario.name}: вход не выполнен`;
        break;
      }
    } else if (scenario.expect === "OK") {
      if (electron.status !== 0 || !payload?.ok) {
        usersError = `${scenario.name}: запись не выполнена`;
        break;
      }
    } else if (payload?.message !== scenario.expect) {
      usersError = `${scenario.name}: ответ не совпал`;
      break;
    }
    if (scenario.python) {
      const token = usersPython(["apply", pyDb, commandFile]);
      const wanted = scenario.expect === "FIRST" || scenario.expect === "OK" ? "OK" : scenario.expect;
      if (token !== wanted) {
        usersError = `${scenario.name}: Python ответил иначе`;
        break;
      }
    }
    usersPython(["dump", nodeDb, nodeOut]);
    usersPython(["dump", pyDb, pyOut]);
    const mismatch = usersMismatch(
      JSON.parse(fs.readFileSync(nodeOut, "utf8")),
      JSON.parse(fs.readFileSync(pyOut, "utf8")),
    );
    if (mismatch) {
      usersError = `${scenario.name}: записи не совпали, ${mismatch}`;
      break;
    }
    if (scenario.check) {
      const token = usersPython(["check", nodeDb, commandFile]);
      if (token !== "OK") {
        usersError = `${scenario.name}: пароль не подошёл`;
        break;
      }
    }
    if (scenario.list) {
      const listFile = path.join(usersRoot, `${scenario.name}-list.json`);
      fs.writeFileSync(listFile, JSON.stringify({ op: "list", role: "учёт" }));
      const listed = runElectron({
        LTO_USERS: "1",
        LTO_DB_PATH: nodeDb,
        LTO_COMMAND_FILE: listFile,
      });
      const dumped = JSON.parse(fs.readFileSync(nodeOut, "utf8"));
      const rows = listed.payload?.users;
      if (listed.status !== 0 || !listed.payload?.ok || !Array.isArray(rows) || rows.length !== dumped.length) {
        usersError = `${scenario.name}: список не открылся`;
        break;
      }
      for (let index = 0; index < rows.length; index += 1) {
        if (rows[index].login !== dumped[index].login || rows[index].role !== dumped[index].role) {
          usersError = `${scenario.name}: список не совпал, строка ${index + 1}`;
          break;
        }
      }
      if (usersError) {
        break;
      }
    }
  }
} catch (error) {
  usersError = error.usersMessage || "Подготовка пользователей не удалась.";
} finally {
  fs.rmSync(usersRoot, { recursive: true, force: true });
}
if (usersError) {
  fail(usersError);
}
if (JSON.stringify(beforeUsers) !== JSON.stringify(liveStamp())) {
  fail("Сверка пользователей изменила файл базы или служебные файлы WAL.");
}
console.log("Пользователи совпали с Python.");

function journalExportPython(args) {
  const script = path.join(desktopDir, "scripts", "journal_export_parity.py");
  const result = spawnSync(pythonPath, [script, ...args], {
    cwd: repoDir,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    const token = (result.stdout || "").trim().split(/\r?\n/).pop();
    const error = new Error("journal-export");
    error.journalMessage =
      token === "FORMULA"
        ? "Журнал Excel: текст записан формулой"
        : token && token.startsWith("ROW")
          ? `Журнал Excel не совпал, ${token.replace("ROW ", "строка ")}`
          : token && token.startsWith("ROWS")
            ? "Журнал Excel не совпал по числу строк"
            : "Подготовка выгрузки журнала не удалась.";
    throw error;
  }
  return result.stdout.trim();
}

const journalExportRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lto-journal-xlsx-"));
const journalExportBaseline = journalExportPython(["baseline"]);
const journalLimitBaseline = journalExportPython(["baseline-limit"]);
const journalExportCases = [
  ["sheet", { role: "учёт", dateFrom: "2024-01-01", dateTo: "2024-12-31", unitId: null, confirm: true }, false, journalExportBaseline],
  ["dates", { role: "учёт", dateFrom: "2024-06-01", dateTo: "2024-06-02", unitId: null, confirm: true }, false, journalExportBaseline],
  ["viewer", { role: "просмотр", dateFrom: "2024-01-01", dateTo: "2024-12-31", unitId: null, confirm: true }, false, journalExportBaseline],
  ["nosession", { role: null, dateFrom: "2024-01-01", dateTo: "2024-12-31", unitId: null, confirm: true }, true, journalExportBaseline],
  ["limit-stop", { role: "учёт", dateFrom: "", dateTo: "", unitId: null, confirm: false }, "cancel", journalLimitBaseline],
  ["limit-go", { role: "учёт", dateFrom: "", dateTo: "", unitId: null, confirm: true }, false, journalLimitBaseline],
];
let journalExportError = "";
try {
  for (const [name, command, stopped, source] of journalExportCases) {
    const nodeDb = path.join(journalExportRoot, `${name}.db`);
    const commandFile = path.join(journalExportRoot, `${name}.json`);
    const book = path.join(journalExportRoot, `${name}.xlsx`);
    fs.copyFileSync(source, nodeDb);
    fs.writeFileSync(commandFile, JSON.stringify(command));
    const before = statOf(nodeDb);
    const flagsBefore = dumpFlags(nodeDb);
    const electron = runElectron({
      LTO_JOURNAL_EXPORT: "1",
      LTO_DB_PATH: nodeDb,
      LTO_COMMAND_FILE: commandFile,
      LTO_EXPORT_PATH: book,
    });
    if (statOf(nodeDb).size !== before.size || dumpFlags(nodeDb) !== flagsBefore) {
      journalExportError = `${name}: файл копии изменился`;
      break;
    }
    if (stopped === true) {
      if (electron.payload?.ok || electron.payload?.message !== "Нужен вход." || fs.existsSync(book)) {
        journalExportError = `${name}: чтение без входа должно остановиться`;
        break;
      }
      continue;
    }
    if (stopped === "cancel") {
      if (!electron.payload?.ok || !electron.payload?.cancelled || fs.existsSync(book)) {
        journalExportError = `${name}: выгрузка не должна была записаться`;
        break;
      }
      continue;
    }
    if (electron.status !== 0 || !electron.payload?.ok || electron.payload?.cancelled) {
      journalExportError = `${name}: выгрузка не выполнена`;
      break;
    }
    const token = journalExportPython(["compare", nodeDb, book, commandFile]);
    if (token !== "OK") {
      journalExportError = `${name}: выгрузка не совпала`;
      break;
    }
  }
} catch (error) {
  journalExportError = error.journalMessage || "Подготовка выгрузки журнала не удалась.";
} finally {
  fs.rmSync(journalExportRoot, { recursive: true, force: true });
}
if (journalExportError) {
  fail(journalExportError);
}
console.log("Выгрузка журнала в Excel совпала с Python.");

function stockExportPython(args) {
  const script = path.join(desktopDir, "scripts", "stock_export_parity.py");
  const result = spawnSync(pythonPath, [script, ...args], {
    cwd: repoDir,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    const token = (result.stdout || "").trim().split(/\r?\n/).pop();
    const error = new Error("stock-export");
    error.stockMessage =
      token === "FORMULA"
        ? "Остатки Excel: текст записан формулой"
        : token === "SHEET"
          ? "Остатки Excel: другой лист"
          : token && token.startsWith("ROW")
            ? `Остатки Excel не совпали, ${token.replace("ROW ", "строка ")}`
            : token && token.startsWith("ROWS")
              ? "Остатки Excel не совпали по числу строк"
              : "Подготовка выгрузки остатков не удалась.";
    throw error;
  }
  return result.stdout.trim();
}

const stockExportRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lto-stock-xlsx-"));
let stockExportError = "";
try {
  const stockExportBaseline = stockExportPython(["baseline"]);
  const stockEmptyBaseline = stockExportPython(["baseline-empty"]);
  const stockExportCases = [
    ["sheet", { role: "учёт" }, false, stockExportBaseline],
    ["viewer", { role: "просмотр" }, false, stockExportBaseline],
    ["nosession", { role: null }, true, stockExportBaseline],
    ["empty", { role: "учёт" }, false, stockEmptyBaseline],
  ];
  for (const [name, command, stopped, source] of stockExportCases) {
    const nodeDb = path.join(stockExportRoot, `${name}.db`);
    const commandFile = path.join(stockExportRoot, `${name}.json`);
    const book = path.join(stockExportRoot, `${name}.xlsx`);
    fs.copyFileSync(source, nodeDb);
    fs.writeFileSync(commandFile, JSON.stringify(command));
    const before = statOf(nodeDb);
    const flagsBefore = dumpFlags(nodeDb);
    const electron = runElectron({
      LTO_STOCK_EXPORT: "1",
      LTO_DB_PATH: nodeDb,
      LTO_COMMAND_FILE: commandFile,
      LTO_EXPORT_PATH: book,
    });
    if (statOf(nodeDb).size !== before.size || dumpFlags(nodeDb) !== flagsBefore) {
      stockExportError = `${name}: файл копии изменился`;
      break;
    }
    if (stopped === true) {
      if (electron.payload?.ok || electron.payload?.message !== "Нужен вход." || fs.existsSync(book)) {
        stockExportError = `${name}: чтение без входа должно остановиться`;
        break;
      }
      continue;
    }
    if (electron.status !== 0 || !electron.payload?.ok) {
      stockExportError = `${name}: выгрузка не выполнена`;
      break;
    }
    const token = stockExportPython(["compare", nodeDb, book]);
    if (token !== "OK") {
      stockExportError = `${name}: выгрузка не совпала`;
      break;
    }
  }
} catch (error) {
  stockExportError = error.stockMessage || "Подготовка выгрузки остатков не удалась.";
} finally {
  fs.rmSync(stockExportRoot, { recursive: true, force: true });
}
if (stockExportError) {
  fail(stockExportError);
}
console.log("Выгрузка остатков в Excel совпала с Python.");

function journalPdfPython(args) {
  const script = path.join(desktopDir, "scripts", "journal_pdf_parity.py");
  const result = spawnSync(pythonPath, [script, ...args], {
    cwd: repoDir,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    const token = (result.stdout || "").trim().split(/\r?\n/).pop();
    const error = new Error("journal-pdf");
    error.pdfMessage =
      token === "TITLE"
        ? "Журнал PDF: нет заголовка"
        : token === "PAGE"
          ? "Журнал PDF: другой размер страницы"
          : token && token.startsWith("ROW")
            ? `Журнал PDF не совпал, ${token.replace("ROW ", "строка ")}`
            : token === "ROWS"
              ? "Журнал PDF не совпал по числу строк"
              : "Подготовка выгрузки журнала в PDF не удалась.";
    throw error;
  }
  return result.stdout.trim();
}

const journalPdfRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lto-journal-pdf-"));
const journalPdfCases = [
  ["sheet", { role: "учёт", dateFrom: "2024-01-01", dateTo: "2024-12-31", unitId: null, confirm: true }, false, journalExportBaseline],
  ["dates", { role: "учёт", dateFrom: "2024-06-01", dateTo: "2024-06-02", unitId: null, confirm: true }, false, journalExportBaseline],
  ["viewer", { role: "просмотр", dateFrom: "2024-01-01", dateTo: "2024-12-31", unitId: null, confirm: true }, false, journalExportBaseline],
  ["nosession", { role: null, dateFrom: "2024-01-01", dateTo: "2024-12-31", unitId: null, confirm: true }, true, journalExportBaseline],
  ["limit-stop", { role: "учёт", dateFrom: "", dateTo: "", unitId: null, confirm: false }, "cancel", journalLimitBaseline],
  ["limit-go", { role: "учёт", dateFrom: "", dateTo: "", unitId: null, confirm: true }, false, journalLimitBaseline],
];
let journalPdfError = "";
try {
  for (const [name, command, stopped, source] of journalPdfCases) {
    const nodeDb = path.join(journalPdfRoot, `${name}.db`);
    const commandFile = path.join(journalPdfRoot, `${name}.json`);
    const book = path.join(journalPdfRoot, `${name}.pdf`);
    fs.copyFileSync(source, nodeDb);
    fs.writeFileSync(commandFile, JSON.stringify(command));
    const before = statOf(nodeDb);
    const flagsBefore = dumpFlags(nodeDb);
    const electron = runElectron({
      LTO_JOURNAL_PDF: "1",
      LTO_DB_PATH: nodeDb,
      LTO_COMMAND_FILE: commandFile,
      LTO_EXPORT_PATH: book,
    });
    if (statOf(nodeDb).size !== before.size || dumpFlags(nodeDb) !== flagsBefore) {
      journalPdfError = `${name}: файл копии изменился`;
      break;
    }
    if (stopped === true) {
      if (electron.payload?.ok || electron.payload?.message !== "Нужен вход." || fs.existsSync(book)) {
        journalPdfError = `${name}: чтение без входа должно остановиться`;
        break;
      }
      continue;
    }
    if (stopped === "cancel") {
      if (!electron.payload?.ok || !electron.payload?.cancelled || fs.existsSync(book)) {
        journalPdfError = `${name}: выгрузка не должна была записаться`;
        break;
      }
      continue;
    }
    if (electron.status !== 0 || !electron.payload?.ok || electron.payload?.cancelled) {
      journalPdfError = `${name}: выгрузка не выполнена`;
      break;
    }
    const token = journalPdfPython(["compare", nodeDb, book, commandFile]);
    if (token !== "OK") {
      journalPdfError = `${name}: выгрузка не совпала`;
      break;
    }
  }
} catch (error) {
  journalPdfError = error.pdfMessage || "Подготовка выгрузки журнала в PDF не удалась.";
} finally {
  fs.rmSync(journalPdfRoot, { recursive: true, force: true });
}
if (journalPdfError) {
  fail(journalPdfError);
}
console.log("Выгрузка журнала в PDF совпала с Python.");

function stockPdfPython(args) {
  const script = path.join(desktopDir, "scripts", "stock_pdf_parity.py");
  const result = spawnSync(pythonPath, [script, ...args], {
    cwd: repoDir,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    const token = (result.stdout || "").trim().split(/\r?\n/).pop();
    const error = new Error("stock-pdf");
    error.stockPdfMessage =
      token === "TITLE"
        ? "Остатки PDF: нет заголовка"
        : token === "STAMP"
          ? "Остатки PDF: нет времени формирования"
          : token === "PAGE"
            ? "Остатки PDF: другой размер страницы"
            : token && token.startsWith("ROW")
              ? `Остатки PDF не совпали, ${token.replace("ROW ", "строка ")}`
              : token === "ROWS"
                ? "Остатки PDF не совпали по составу"
                : "Подготовка выгрузки остатков в PDF не удалась.";
    throw error;
  }
  return result.stdout.trim();
}

const stockPdfRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lto-stock-pdf-"));
let stockPdfError = "";
try {
  const stockPdfBaseline = stockPdfPython(["baseline"]);
  const stockPdfEmpty = stockPdfPython(["baseline-empty"]);
  const stockPdfCases = [
    ["sheet", { role: "учёт" }, false, stockPdfBaseline],
    ["viewer", { role: "просмотр" }, false, stockPdfBaseline],
    ["nosession", { role: null }, true, stockPdfBaseline],
    ["empty", { role: "учёт" }, false, stockPdfEmpty],
  ];
  for (const [name, command, stopped, source] of stockPdfCases) {
    const nodeDb = path.join(stockPdfRoot, `${name}.db`);
    const commandFile = path.join(stockPdfRoot, `${name}.json`);
    const book = path.join(stockPdfRoot, `${name}.pdf`);
    fs.copyFileSync(source, nodeDb);
    fs.writeFileSync(commandFile, JSON.stringify(command));
    const before = statOf(nodeDb);
    const flagsBefore = dumpFlags(nodeDb);
    const electron = runElectron({
      LTO_STOCK_PDF: "1",
      LTO_DB_PATH: nodeDb,
      LTO_COMMAND_FILE: commandFile,
      LTO_EXPORT_PATH: book,
    });
    if (statOf(nodeDb).size !== before.size || dumpFlags(nodeDb) !== flagsBefore) {
      stockPdfError = `${name}: файл копии изменился`;
      break;
    }
    if (stopped === true) {
      if (electron.payload?.ok || electron.payload?.message !== "Нужен вход." || fs.existsSync(book)) {
        stockPdfError = `${name}: чтение без входа должно остановиться`;
        break;
      }
      continue;
    }
    if (electron.status !== 0 || !electron.payload?.ok) {
      stockPdfError = `${name}: выгрузка не выполнена`;
      break;
    }
    const token = stockPdfPython(["compare", nodeDb, book]);
    if (token !== "OK") {
      stockPdfError = `${name}: выгрузка не совпала`;
      break;
    }
  }
} catch (error) {
  stockPdfError = error.stockPdfMessage || "Подготовка выгрузки остатков в PDF не удалась.";
} finally {
  fs.rmSync(stockPdfRoot, { recursive: true, force: true });
}
if (stockPdfError) {
  fail(stockPdfError);
}
console.log("Выгрузка остатков в PDF совпала с Python.");

function cardsPdfPython(args) {
  const script = path.join(desktopDir, "scripts", "cards_pdf_parity.py");
  const result = spawnSync(pythonPath, [script, ...args], {
    cwd: repoDir,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    const token = (result.stdout || "").trim().split(/\r?\n/).pop();
    const error = new Error("cards-pdf");
    error.cardsMessage =
      token === "STAMP"
        ? "Карточки PDF: нет времени формирования"
        : token === "PAGE"
          ? "Карточки PDF: другой размер страницы"
          : token && token.startsWith("ROW")
            ? `Карточки PDF не совпали, ${token.replace("ROW ", "карточка ")}`
            : token === "ROWS"
              ? "Карточки PDF не совпали по составу"
              : "Подготовка выгрузки карточек не удалась.";
    throw error;
  }
  return result.stdout.trim();
}

const cardsPdfRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lto-cards-pdf-"));
let cardsPdfError = "";
try {
  const cardsBaseline = cardsPdfPython(["baseline"]);
  const cardsPlain = cardsPdfPython(["baseline-plain"]);
  const cardsArchived = cardsPdfPython(["baseline-archived"]);
  const pair = cardsPdfPython(["ids", cardsBaseline]).split(",").map((id) => Number(id));
  const cardsCases = [
    ["cards", { role: "учёт", scope: "ids", ids: pair }, false, cardsBaseline],
    ["viewer", { role: "просмотр", scope: "ids", ids: pair }, false, cardsBaseline],
    ["all", { role: "учёт", scope: "all" }, false, cardsBaseline],
    ["plain", { role: "учёт", scope: "all" }, false, cardsPlain],
    ["nosession", { role: null, scope: "ids", ids: pair }, true, cardsBaseline],
    ["missing", { role: "учёт", scope: "ids", ids: [999999] }, "missing", cardsBaseline],
    ["nobody", { role: "учёт", scope: "all" }, "nobody", cardsArchived],
  ];
  for (const [name, command, stopped, source] of cardsCases) {
    const nodeDb = path.join(cardsPdfRoot, `${name}.db`);
    const commandFile = path.join(cardsPdfRoot, `${name}.json`);
    const book = path.join(cardsPdfRoot, `${name}.pdf`);
    fs.copyFileSync(source, nodeDb);
    fs.writeFileSync(commandFile, JSON.stringify(command));
    const before = statOf(nodeDb);
    const flagsBefore = dumpFlags(nodeDb);
    const electron = runElectron({
      LTO_CARDS_PDF: "1",
      LTO_DB_PATH: nodeDb,
      LTO_COMMAND_FILE: commandFile,
      LTO_EXPORT_PATH: book,
    });
    if (statOf(nodeDb).size !== before.size || dumpFlags(nodeDb) !== flagsBefore) {
      cardsPdfError = `${name}: файл копии изменился`;
      break;
    }
    if (stopped === true) {
      if (electron.payload?.ok || electron.payload?.message !== "Нужен вход." || fs.existsSync(book)) {
        cardsPdfError = `${name}: чтение без входа должно остановиться`;
        break;
      }
      continue;
    }
    if (stopped === "missing") {
      if (
        electron.payload?.ok ||
        electron.payload?.message !==
          "Не удалось подготовить данные для выгрузки. Повторите экспорт; подробности записаны в журнал приложения." ||
        fs.existsSync(book)
      ) {
        cardsPdfError = `${name}: пустой список не должен писать файл`;
        break;
      }
      continue;
    }
    if (stopped === "nobody") {
      if (electron.payload?.ok || electron.payload?.message !== "В списке личного состава никого нет." || fs.existsSync(book)) {
        cardsPdfError = `${name}: пустой список не должен писать файл`;
        break;
      }
      continue;
    }
    if (electron.status !== 0 || !electron.payload?.ok) {
      cardsPdfError = `${name}: выгрузка не выполнена`;
      break;
    }
    const token = cardsPdfPython(["compare", nodeDb, book, commandFile]);
    if (token !== "OK") {
      cardsPdfError = `${name}: выгрузка не совпала`;
      break;
    }
  }
} catch (error) {
  cardsPdfError = error.cardsMessage || "Подготовка выгрузки карточек не удалась.";
} finally {
  fs.rmSync(cardsPdfRoot, { recursive: true, force: true });
}
if (cardsPdfError) {
  fail(cardsPdfError);
}
console.log("Выгрузка карточек в PDF совпала с Python.");

function nomImportPython(args) {
  const script = path.join(desktopDir, "scripts", "nomenclature_import_parity.py");
  const result = spawnSync(pythonPath, [script, ...args], {
    cwd: repoDir,
    encoding: "utf8",
  });
  const token = (result.stdout || "").trim().split(/\r?\n/).filter(Boolean).pop() || "";
  return { status: result.status, token };
}

function nomImportExplain(token) {
  if (token === "COUNT") {
    return "количество не совпало";
  }
  if (token === "MSG") {
    return "текст ответа не совпал";
  }
  if (token.startsWith("ERROR ")) {
    return `предупреждение ${token.slice(6)} не совпало`;
  }
  if (token.startsWith("ITEMS ")) {
    return `строка изделий ${token.slice(6)}`;
  }
  if (token.startsWith("VARIANTS ")) {
    return `строка вариантов ${token.slice(9)}`;
  }
  if (token.startsWith("STOCK ")) {
    return `строка остатков ${token.slice(6)}`;
  }
  return "подготовка не удалась";
}

const nomImportRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lto-nom-import-"));
let nomImportError = "";
let nomImportSource = "";
try {
  const prepared = nomImportPython(["prepare"]);
  if (prepared.status !== 0 || !prepared.token) {
    throw new Error("prepare");
  }
  nomImportSource = prepared.token;
  const flight = "лётное снаряжение";
  const parachute = "парашютно-десантное";
  const denied = "Недостаточно прав. Эта роль только для просмотра.";
  const nomImportCases = [
    ["flight", "flight.xlsx", { role: "учёт", category: flight, times: 1 }, false],
    ["unknown", "flight.xlsx", { role: "учёт", category: "нет", times: 1 }, false],
    ["warn", "warn.xlsx", { role: "учёт", category: flight, times: 1 }, false],
    ["pdi", "pdi.xlsx", { role: "учёт", category: parachute, times: 1 }, false],
    ["dup", "dup.xlsx", { role: "учёт", category: parachute, times: 1 }, false],
    ["again", "flight.xlsx", { role: "учёт", category: flight, times: 2 }, false],
    ["pdi-again", "pdi.xlsx", { role: "учёт", category: parachute, times: 2 }, false],
    ["empty", "empty.xlsx", { role: "учёт", category: flight, times: 1 }, false],
    ["bad", "bad.bin", { role: "учёт", category: flight, times: 1 }, false],
    ["viewer", "bad.bin", { role: "просмотр", category: flight, times: 1 }, true],
    ["nosession", "bad.bin", { role: null, category: flight, times: 1 }, true],
  ];
  for (const [name, fileName, command, quiet] of nomImportCases) {
    const nodeDb = path.join(nomImportRoot, `${name}.db`);
    const commandFile = path.join(nomImportRoot, `${name}.json`);
    const reportFile = path.join(nomImportRoot, `${name}-report.json`);
    const book = path.join(nomImportSource, fileName);
    fs.copyFileSync(path.join(nomImportSource, "base.db"), nodeDb);
    fs.writeFileSync(commandFile, JSON.stringify(command));
    const before = statOf(nodeDb);
    const beforeWal = statOf(`${nodeDb}-wal`);
    const flagsBefore = dumpFlags(nodeDb);
    const electron = runElectron({
      LTO_NOMENCLATURE_IMPORT: "1",
      LTO_DB_PATH: nodeDb,
      LTO_COMMAND_FILE: commandFile,
      LTO_IMPORT_FILE: book,
    });
    if (dumpFlags(nodeDb) !== flagsBefore) {
      nomImportError = `${name}: флаги изменились`;
      break;
    }
    if (quiet) {
      const after = statOf(nodeDb);
      if (
        after.mtimeMs !== before.mtimeMs ||
        after.size !== before.size ||
        JSON.stringify(statOf(`${nodeDb}-wal`)) !== JSON.stringify(beforeWal)
      ) {
        nomImportError = `${name}: файл копии изменился`;
        break;
      }
      if (electron.payload?.ok || electron.payload?.message !== denied) {
        nomImportError = `${name}: запись без права должна остановиться`;
        break;
      }
      const same = nomImportPython(["unchanged", path.join(nomImportSource, "base.db"), nodeDb]);
      if (same.status !== 0 || same.token !== "OK") {
        nomImportError = `${name}: ${nomImportExplain(same.token)}`;
        break;
      }
      continue;
    }
    if (electron.status !== 0 || !electron.payload?.ok) {
      nomImportError = `${name}: импорт не выполнен`;
      break;
    }
    fs.writeFileSync(reportFile, JSON.stringify(electron.payload));
    const compared = nomImportPython([
      "compare",
      path.join(nomImportSource, "base.db"),
      nodeDb,
      book,
      command.category,
      String(command.times),
      reportFile,
    ]);
    if (compared.status !== 0 || compared.token !== "OK") {
      nomImportError = `${name}: ${nomImportExplain(compared.token)}`;
      break;
    }
  }
} catch {
  nomImportError = nomImportError || "Подготовка импорта номенклатуры не удалась.";
} finally {
  fs.rmSync(nomImportRoot, { recursive: true, force: true });
  if (nomImportSource) {
    fs.rmSync(nomImportSource, { recursive: true, force: true });
  }
}
if (nomImportError) {
  fail(nomImportError);
}
console.log("Импорт номенклатуры из Excel совпал с Python.");

function normsImportPython(args) {
  const script = path.join(desktopDir, "scripts", "norms_import_parity.py");
  const result = spawnSync(pythonPath, [script, ...args], {
    cwd: repoDir,
    encoding: "utf8",
  });
  const token = (result.stdout || "").trim().split(/\r?\n/).filter(Boolean).pop() || "";
  return { status: result.status, token };
}

function normsImportExplain(token) {
  if (token === "COUNT") {
    return "количество не совпало";
  }
  if (token === "MSG") {
    return "текст ответа не совпал";
  }
  if (token.startsWith("ERROR ")) {
    return `предупреждение ${token.slice(6)} не совпало`;
  }
  if (token.startsWith("ITEMS ")) {
    return `строка изделий ${token.slice(6)}`;
  }
  if (token.startsWith("VARIANTS ")) {
    return `строка вариантов ${token.slice(9)}`;
  }
  if (token.startsWith("NORMS ")) {
    return `строка норм ${token.slice(6)}`;
  }
  if (token.startsWith("STOCK ")) {
    return `строка остатков ${token.slice(6)}`;
  }
  return "подготовка не удалась";
}

const normsImportRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lto-norm-import-"));
let normsImportError = "";
let normsImportSource = "";
try {
  const prepared = normsImportPython(["prepare"]);
  if (prepared.status !== 0 || !prepared.token) {
    throw new Error("prepare");
  }
  normsImportSource = prepared.token;
  const denied = "Недостаточно прав. Эта роль только для просмотра.";
  const normsImportCases = [
    ["norm", "norm.xlsx", { role: "учёт", supplyNorm: "44", times: 1 }, false],
    ["summary", "summary.xlsx", { role: "учёт", supplyNorm: "44", times: 1 }, false],
    ["file-45", "list-45.xlsx", { role: "учёт", supplyNorm: "", times: 1 }, false],
    ["create", "create.xlsx", { role: "учёт", supplyNorm: "44", createItems: true, times: 1 }, false],
    ["again", "norm.xlsx", { role: "учёт", supplyNorm: "44", times: 2 }, false],
    ["empty", "empty.xlsx", { role: "учёт", supplyNorm: "44", times: 1 }, false],
    ["bad", "bad.bin", { role: "учёт", supplyNorm: "44", times: 1 }, false],
    ["viewer", "bad.bin", { role: "просмотр", supplyNorm: "44", times: 1 }, true],
    ["nosession", "bad.bin", { role: null, supplyNorm: "44", times: 1 }, true],
  ];
  for (const [name, fileName, command, quiet] of normsImportCases) {
    const nodeDb = path.join(normsImportRoot, `${name}.db`);
    const commandFile = path.join(normsImportRoot, `${name}.json`);
    const reportFile = path.join(normsImportRoot, `${name}-report.json`);
    const book = path.join(normsImportSource, fileName);
    fs.copyFileSync(path.join(normsImportSource, "base.db"), nodeDb);
    fs.writeFileSync(commandFile, JSON.stringify(command));
    const before = statOf(nodeDb);
    const beforeWal = statOf(`${nodeDb}-wal`);
    const flagsBefore = dumpFlags(nodeDb);
    const electron = runElectron({
      LTO_NORMS_IMPORT: "1",
      LTO_DB_PATH: nodeDb,
      LTO_COMMAND_FILE: commandFile,
      LTO_IMPORT_FILE: book,
    });
    if (dumpFlags(nodeDb) !== flagsBefore) {
      normsImportError = `${name}: флаги изменились`;
      break;
    }
    if (quiet) {
      const after = statOf(nodeDb);
      if (
        after.mtimeMs !== before.mtimeMs ||
        after.size !== before.size ||
        JSON.stringify(statOf(`${nodeDb}-wal`)) !== JSON.stringify(beforeWal)
      ) {
        normsImportError = `${name}: файл копии изменился`;
        break;
      }
      if (electron.payload?.ok || electron.payload?.message !== denied) {
        normsImportError = `${name}: запись без права должна остановиться`;
        break;
      }
      const same = normsImportPython(["unchanged", path.join(normsImportSource, "base.db"), nodeDb]);
      if (same.status !== 0 || same.token !== "OK") {
        normsImportError = `${name}: ${normsImportExplain(same.token)}`;
        break;
      }
      continue;
    }
    if (electron.status !== 0 || !electron.payload?.ok) {
      normsImportError = `${name}: импорт не выполнен`;
      break;
    }
    fs.writeFileSync(reportFile, JSON.stringify(electron.payload));
    const compared = normsImportPython([
      "compare",
      path.join(normsImportSource, "base.db"),
      nodeDb,
      book,
      command.supplyNorm,
      command.createItems ? "1" : "0",
      String(command.times),
      reportFile,
    ]);
    if (compared.status !== 0 || compared.token !== "OK") {
      normsImportError = `${name}: ${normsImportExplain(compared.token)}`;
      break;
    }
  }
} catch {
  normsImportError = normsImportError || "Подготовка импорта норм не удалась.";
} finally {
  fs.rmSync(normsImportRoot, { recursive: true, force: true });
  if (normsImportSource) {
    fs.rmSync(normsImportSource, { recursive: true, force: true });
  }
}
if (normsImportError) {
  fail(normsImportError);
}
console.log("Импорт норм из Excel совпал с Python.");

function personnelImportPython(args) {
  const script = path.join(desktopDir, "scripts", "personnel_import_parity.py");
  const result = spawnSync(pythonPath, [script, ...args], {
    cwd: repoDir,
    encoding: "utf8",
  });
  const token = (result.stdout || "").trim().split(/\r?\n/).filter(Boolean).pop() || "";
  return { status: result.status, token };
}

function personnelImportExplain(token) {
  if (token === "COUNT") {
    return "количество не совпало";
  }
  if (token === "MSG") {
    return "текст ответа не совпал";
  }
  if (token.startsWith("ERROR ")) {
    return `предупреждение ${token.slice(6)} не совпало`;
  }
  if (token.startsWith("ROW ")) {
    return `строка ${token.slice(4)}`;
  }
  return "подготовка не удалась";
}

const personnelImportRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lto-people-import-"));
let personnelImportError = "";
let personnelImportSource = "";
try {
  const prepared = personnelImportPython(["prepare"]);
  if (prepared.status !== 0 || !prepared.token) {
    throw new Error("prepare");
  }
  personnelImportSource = prepared.token;
  const denied = "Недостаточно прав. Эта роль только для просмотра.";
  const personnelImportCases = [
    ["list", ["list.xlsx"], { role: "учёт" }, false],
    ["sheet45", ["sheet45.xlsx"], { role: "учёт" }, false],
    ["again", ["list.xlsx", "list.xlsx"], { role: "учёт" }, false],
    ["update", ["list.xlsx", "update.xlsx"], { role: "учёт" }, false],
    ["empty", ["empty.xlsx"], { role: "учёт" }, false],
    ["bad", ["bad.bin"], { role: "учёт" }, false],
    ["viewer", ["bad.bin"], { role: "просмотр" }, true],
    ["nosession", ["bad.bin"], { role: null }, true],
  ];
  for (const [name, fileNames, command, quiet] of personnelImportCases) {
    const nodeDb = path.join(personnelImportRoot, `${name}.db`);
    const reportFile = path.join(personnelImportRoot, `${name}-report.json`);
    fs.copyFileSync(path.join(personnelImportSource, "base.db"), nodeDb);
    const before = statOf(nodeDb);
    const beforeWal = statOf(`${nodeDb}-wal`);
    const flagsBefore = dumpFlags(nodeDb);
    let electron = null;
    for (const fileName of fileNames) {
      const commandFile = path.join(personnelImportRoot, `${name}-${fileName}.json`);
      fs.writeFileSync(commandFile, JSON.stringify(command));
      electron = runElectron({
        LTO_PERSONNEL_IMPORT: "1",
        LTO_DB_PATH: nodeDb,
        LTO_COMMAND_FILE: commandFile,
        LTO_IMPORT_FILE: path.join(personnelImportSource, fileName),
      });
      if (electron.status !== 0 || !electron.payload?.ok) {
        break;
      }
    }
    if (dumpFlags(nodeDb) !== flagsBefore) {
      personnelImportError = `${name}: флаги изменились`;
      break;
    }
    if (quiet) {
      const after = statOf(nodeDb);
      if (
        after.mtimeMs !== before.mtimeMs ||
        after.size !== before.size ||
        JSON.stringify(statOf(`${nodeDb}-wal`)) !== JSON.stringify(beforeWal)
      ) {
        personnelImportError = `${name}: файл копии изменился`;
        break;
      }
      if (electron?.payload?.ok || electron?.payload?.message !== denied) {
        personnelImportError = `${name}: запись без права должна остановиться`;
        break;
      }
      const same = personnelImportPython(["unchanged", path.join(personnelImportSource, "base.db"), nodeDb]);
      if (same.status !== 0 || same.token !== "OK") {
        personnelImportError = `${name}: ${personnelImportExplain(same.token)}`;
        break;
      }
      continue;
    }
    if (!electron || electron.status !== 0 || !electron.payload?.ok) {
      personnelImportError = `${name}: импорт не выполнен`;
      break;
    }
    fs.writeFileSync(reportFile, JSON.stringify(electron.payload));
    const compared = personnelImportPython([
      "compare",
      path.join(personnelImportSource, "base.db"),
      nodeDb,
      reportFile,
      ...fileNames.map((fileName) => path.join(personnelImportSource, fileName)),
    ]);
    if (compared.status !== 0 || compared.token !== "OK") {
      personnelImportError = `${name}: ${personnelImportExplain(compared.token)}`;
      break;
    }
  }
} catch {
  personnelImportError = personnelImportError || "Подготовка импорта личного состава не удалась.";
} finally {
  fs.rmSync(personnelImportRoot, { recursive: true, force: true });
  if (personnelImportSource) {
    fs.rmSync(personnelImportSource, { recursive: true, force: true });
  }
}
if (personnelImportError) {
  fail(personnelImportError);
}
console.log("Импорт личного состава из Excel совпал с Python.");

function stockImportPython(args) {
  const script = path.join(desktopDir, "scripts", "stock_import_parity.py");
  const result = spawnSync(pythonPath, [script, ...args], {
    cwd: repoDir,
    encoding: "utf8",
  });
  const token = (result.stdout || "").trim().split(/\r?\n/).filter(Boolean).pop() || "";
  return { status: result.status, token };
}

function stockImportExplain(token) {
  if (token === "COUNT") {
    return "количество не совпало";
  }
  if (token === "MSG") {
    return "текст ответа не совпал";
  }
  if (token.startsWith("ERROR ")) {
    return `ошибка чтения ${token.slice(6)} не совпала`;
  }
  if (token.startsWith("WARN ")) {
    return `предупреждение ${token.slice(5)} не совпало`;
  }
  if (token.startsWith("ROW ")) {
    return `строка ${token.slice(4)}`;
  }
  return "подготовка не удалась";
}

const stockImportRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lto-stock-import-"));
let stockImportError = "";
let stockImportSource = "";
try {
  const prepared = stockImportPython(["prepare"]);
  if (prepared.status !== 0 || !prepared.token) {
    throw new Error("prepare");
  }
  stockImportSource = prepared.token;
  const stockMeta = JSON.parse(fs.readFileSync(path.join(stockImportSource, "meta.json"), "utf8"));
  const denied = "Недостаточно прав. Эта роль только для просмотра.";
  const stockImportCases = [
    ["stock", ["stock.xlsx"], { role: "учёт", unitId: stockMeta.unitId, docName: stockMeta.docName }, false],
    ["again", ["stock.xlsx", "stock.xlsx"], { role: "учёт", unitId: stockMeta.unitId, docName: stockMeta.docName }, false],
    ["header", ["header.xlsx"], { role: "учёт", unitId: stockMeta.unitId, docName: stockMeta.docName }, false],
    ["empty", ["empty.xlsx"], { role: "учёт", unitId: stockMeta.unitId, docName: stockMeta.docName }, false],
    ["bad", ["bad.bin"], { role: "учёт", unitId: stockMeta.unitId, docName: stockMeta.docName }, false],
    ["viewer", ["bad.bin"], { role: "просмотр", unitId: stockMeta.unitId, docName: stockMeta.docName }, true],
    ["nosession", ["bad.bin"], { role: null, unitId: stockMeta.unitId, docName: stockMeta.docName }, true],
  ];
  for (const [name, fileNames, command, quiet] of stockImportCases) {
    const nodeDb = path.join(stockImportRoot, `${name}.db`);
    const reportFile = path.join(stockImportRoot, `${name}-report.json`);
    fs.copyFileSync(path.join(stockImportSource, "base.db"), nodeDb);
    const before = statOf(nodeDb);
    const beforeWal = statOf(`${nodeDb}-wal`);
    const flagsBefore = dumpFlags(nodeDb);
    let electron = null;
    for (const fileName of fileNames) {
      const commandFile = path.join(stockImportRoot, `${name}-${fileName}.json`);
      fs.writeFileSync(commandFile, JSON.stringify(command));
      electron = runElectron({
        LTO_STOCK_IMPORT: "1",
        LTO_DB_PATH: nodeDb,
        LTO_COMMAND_FILE: commandFile,
        LTO_IMPORT_FILE: path.join(stockImportSource, fileName),
      });
      if (electron.status !== 0 || !electron.payload?.ok) {
        break;
      }
    }
    if (dumpFlags(nodeDb) !== flagsBefore) {
      stockImportError = `${name}: флаги изменились`;
      break;
    }
    if (quiet) {
      const after = statOf(nodeDb);
      if (
        after.mtimeMs !== before.mtimeMs ||
        after.size !== before.size ||
        JSON.stringify(statOf(`${nodeDb}-wal`)) !== JSON.stringify(beforeWal)
      ) {
        stockImportError = `${name}: файл копии изменился`;
        break;
      }
      if (electron?.payload?.ok || electron?.payload?.message !== denied) {
        stockImportError = `${name}: запись без права должна остановиться`;
        break;
      }
      const same = stockImportPython(["unchanged", path.join(stockImportSource, "base.db"), nodeDb]);
      if (same.status !== 0 || same.token !== "OK") {
        stockImportError = `${name}: ${stockImportExplain(same.token)}`;
        break;
      }
      continue;
    }
    if (!electron || electron.status !== 0 || !electron.payload?.ok) {
      stockImportError = `${name}: импорт не выполнен`;
      break;
    }
    fs.writeFileSync(reportFile, JSON.stringify(electron.payload));
    const compared = stockImportPython([
      "compare",
      path.join(stockImportSource, "base.db"),
      nodeDb,
      reportFile,
      ...fileNames.map((fileName) => path.join(stockImportSource, fileName)),
    ]);
    if (compared.status !== 0 || compared.token !== "OK") {
      stockImportError = `${name}: ${stockImportExplain(compared.token)}`;
      break;
    }
  }
} catch {
  stockImportError = stockImportError || "Подготовка импорта остатков не удалась.";
} finally {
  fs.rmSync(stockImportRoot, { recursive: true, force: true });
  if (stockImportSource) {
    fs.rmSync(stockImportSource, { recursive: true, force: true });
  }
}
if (stockImportError) {
  fail(stockImportError);
}
console.log("Импорт серийных остатков из Excel совпал с Python.");

const readyFile = path.join(os.tmpdir(), `lto-hold-${Date.now()}.txt`);
const stopFile = path.join(os.tmpdir(), `lto-stop-${Date.now()}.txt`);
const holder = spawn(electronBin, [mainFile], {
  cwd: desktopDir,
  stdio: "ignore",
  env: { ...process.env, LTO_HOLD_FILE: readyFile, LTO_HOLD_STOP: stopFile },
});
try {
  const started = Date.now();
  while (!fs.existsSync(readyFile)) {
    if (Date.now() - started > 15000) {
      fail("Первое окно не взяло блокировку.");
    }
    spawnSync(process.execPath, ["-e", "setTimeout(() => {}, 50)"], { timeout: 200 });
  }
  if (fs.readFileSync(readyFile, "utf8") !== "locked") {
    fail("Первое окно не удержало единственный экземпляр.");
  }
  const second = runElectron({});
  if (second.status !== 2) {
    fail(`Второе окно не закрылось. Код ${second.status}.`);
  }
  console.log("Второе окно не стартовало.");
} finally {
  fs.writeFileSync(stopFile, "stop", "utf8");
  holder.kill();
}
if (JSON.stringify(liveAtStart) !== JSON.stringify(liveStamp())) {
  fail("Сверка изменила файл базы или служебные файлы WAL.");
}
