/**
 * Извлекает сценарии сверки из scripts/verify.mjs в JSON.
 *
 * Сценарии — это данные, а не код. Их нужен один источник: и прежняя
 * программа, и окно сверяются по одному списку. Скрипт нужен один раз,
 * при переносе сверки на TypeScript.
 *
 * Запуск: node scripts/extract_scenarios.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const verifySource = fs.readFileSync(path.join(desktopDir, "scripts", "verify.mjs"), "utf8");

/** Имена массивов со сценариями и словарей с ожидаемыми ответами. */
const GROUPS = [
  { key: "nomenclature", list: "nomenclatureScenarios", phrases: "nomenclaturePhrases" },
  { key: "directory", list: "directoryScenarios", phrases: "directoryPhrases" },
  { key: "reverse", list: "reverseScenarios", phrases: "reversePhrases" },
  { key: "posting", list: "postingScenarios", phrases: "postingPhrases" },
  { key: "personnel", list: "personnelScenarios", phrases: "personnelPhrases" },
];

/**
 * Вспомогательные значения из verify.mjs, нужные сценариям.
 * Список сценариев ссылается на них как на обычные данные.
 */
const HELPERS = {
  unitName: "Цех проведения",
  docDate: "2024-06-01",
  personUnit: "Цех состава",
  personDay: "2024-06-01",
  requiredPhrase: [
    "Не заполнены обязательные поля:",
    "• Воинское звание",
    "• Фамилия",
    "• Имя",
    "• Отчество",
    "• Подразделение",
    "• Приказ о зачислении",
  ].join("\n"),
  postStep(opType, docName, lines, extra = {}) {
    return {
      op: "post",
      opType,
      docName,
      docDate: HELPERS.docDate,
      unitName: HELPERS.unitName,
      lines,
      ...extra,
    };
  },
  personCard(lastName, extra = {}) {
    return {
      rank: "р",
      lastName,
      firstName: "Н",
      patronymic: "О",
      subdivision: HELPERS.personUnit,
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
  },
};

/**
 * Вырезает блок объявления массива или словаря и превращает его в
 * исполняемый код, чтобы прочитать как обычные данные.
 */
function readBlock(name) {
  const pattern = new RegExp(`const ${name} = (\\[[\\s\\S]*?\\n\\]|\\{[\\s\\S]*?\\n\\});`, "m");
  const match = verifySource.match(pattern);
  if (!match) {
    throw new Error(`Не найден блок ${name}`);
  }
  // eslint-disable-next-line no-new-func
  return new Function(...Object.keys(HELPERS), `return ${match[1]};`)(...Object.values(HELPERS));
}

const output = {};
for (const group of GROUPS) {
  const scenarios = readBlock(group.list);
  const phrases = readBlock(group.phrases);
  output[group.key] = {
    phrases,
    scenarios: scenarios.map((scenario) => ({
      name: scenario.name,
      expect: scenario.expect,
      python: scenario.python !== false,
      command: scenario.command,
    })),
  };
  console.log(`${group.key}: ${scenarios.length} сценариев`);
}

const target = path.join(desktopDir, "scripts", "parity-scenarios.json");
fs.writeFileSync(target, `${JSON.stringify(output, null, 1)}\n`, "utf8");
console.log(`Записано: ${target}`);
