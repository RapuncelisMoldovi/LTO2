import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { documentCount as countDocuments } from "./dbTools.mjs";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = path.resolve(desktopDir, "..");
const electronPath = path.join(desktopDir, "node_modules", "electron", "dist", "electron.exe");
const mainPath = path.join(desktopDir, "out", "main", "index.js");
const sections = [
  ["overview", "Обзор"],
  ["stock", "Остатки"],
  ["journal", "Журнал"],
  ["conduct", "Проведение"],
  ["orders", "Наряды"],
  ["personnel", "Личный состав"],
  ["summary", "Сводная карточка"],
  ["nomenclature", "Номенклатура"],
  ["units", "Подразделения"],
  ["norms", "Нормы"],
  ["part", "Часть"],
];
const sizes = [
  [1280, 800],
  [1440, 900],
];

if (!fs.existsSync(mainPath)) {
  throw new Error("Нет сборки. Сначала выполните npm run build.");
}

const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), "lto-ux-baseline-"));
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "lto-ux-profile-"));
const port = 9300 + Math.floor(Math.random() * 400);
let child;
let socket;
let sequence = 0;
const pending = new Map();

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function appEnvironment(env) {
  const result = { ...process.env, ...env };
  delete result.ELECTRON_RUN_AS_NODE;
  return result;
}

async function removeTemporary(pathToRemove) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      fs.rmSync(pathToRemove, { recursive: true, force: true });
      return;
    } catch (error) {
      if (attempt === 9) {
        console.warn(`Временный каталог требует удаления вручную: ${pathToRemove}: ${error.message}`);
        return;
      }
      await delay(300);
    }
  }
}

function createDelayedBuild() {
  const delayedDir = fs.mkdtempSync(path.join(os.tmpdir(), "lto-ux-build-"));
  const delayedOut = path.join(delayedDir, "out");
  fs.cpSync(path.join(desktopDir, "out"), delayedOut, { recursive: true });
  fs.symlinkSync(path.join(desktopDir, "node_modules"), path.join(delayedDir, "node_modules"), "junction");
  const preloadPath = path.join(delayedOut, "preload", "index.js");
  const original = fs.readFileSync(preloadPath, "utf8");
  let delayedSource = original;
  for (const [channel, argument] of [["postBasket", "input"], ["issueFromPerson", "input"], ["returnFromPerson", "input"], ["reversePosting", "target"]]) {
    const plain = `electron.ipcRenderer.invoke("lto:${channel}", ${argument})`;
    const delayed = `new Promise((resolve, reject) => setTimeout(() => electron.ipcRenderer.invoke("lto:${channel}", ${argument}).then(resolve, reject), 500))`;
    if (!delayedSource.includes(plain)) {
      throw new Error(`Не удалось настроить задержку ${channel} во временной сборке`);
    }
    delayedSource = delayedSource.replace(plain, delayed);
  }
  fs.writeFileSync(preloadPath, delayedSource, "utf8");
  return { delayedDir, mainPath: path.join(delayedOut, "main", "index.js") };
}

function createFixture() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lto-ux-"));
  const target = path.join(folder, "ux.db");
  // Нативный модуль better-sqlite3 собран под Electron, фикстуру тоже запускаем им.
  const result = spawnSync(
    electronPath,
    ["--import", "tsx", path.join(desktopDir, "scripts", "seedUxFixture.ts"), target],
    { cwd: desktopDir, encoding: "utf8", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } },
  );
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || "Не удалось создать UX-базу");
  }
  return result.stdout.trim();
}

async function waitForTarget() {
  let lastError;
  for (let attempt = 0; attempt < 200; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await response.json();
      const page = targets.find((target) => target.type === "page");
      if (page?.webSocketDebuggerUrl) {
        return page.webSocketDebuggerUrl;
      }
    } catch (error) {
      lastError = error;
    }
    if (child.exitCode != null) {
      break;
    }
    await delay(100);
  }
  throw new Error(`Electron не открыл отладочный порт: ${lastError?.message || "процесс завершился"}; exit=${child.exitCode}, signal=${child.signalCode}`);
}

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const result = await send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "Ошибка Runtime.evaluate");
  }
  return result.result?.value;
}

async function waitFor(expression, timeout = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await evaluate(expression)) {
      return;
    }
    await delay(100);
  }
  throw new Error(`Состояние не наступило: ${expression}`);
}

async function clickButton(text) {
  const clicked = await evaluate(`(() => {
    const button = [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === ${JSON.stringify(text)});
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!clicked) {
    const visible = await evaluate(`[...document.querySelectorAll('button')].map((item) => {
      const rect = item.getBoundingClientRect();
      return {
        text: item.textContent.trim().slice(0, 30),
        aria: item.getAttribute('aria-label'),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
    }).filter((item) => item.text || item.aria)`);
    throw new Error(`Кнопка не найдена: ${text}. Кнопки в окне: ${JSON.stringify(visible)}`);
  }
}

async function clickAriaLabel(label) {
  const clicked = await evaluate(`(() => {
    const button = document.querySelector('button[aria-label=' + ${JSON.stringify(JSON.stringify(label))} + ']');
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!clicked) {
    throw new Error(`Кнопка с aria-label не найдена: ${label}`);
  }
}

async function clickDialogButton(text) {
  const clicked = await evaluate(`(() => {
    const dialogs = [...document.querySelectorAll('[role=dialog]')];
    const dialog = dialogs.at(-1);
    const button = dialog ? [...dialog.querySelectorAll('button')].find((item) => item.textContent.trim().startsWith(${JSON.stringify(text)})) : null;
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!clicked) {
    throw new Error(`Кнопка Dialog не найдена: ${text}`);
  }
}

/** Клик по триггеру списка: текст точный или шаблоном (подпись зависит от данных). */
async function pointerClickButton(text, textPattern) {
  const point = await evaluate(`(() => {
    const options = [...document.querySelectorAll('button')];
    const button = options.find((item) => {
      const label = item.textContent.trim();
      const matched = ${textPattern ? `new RegExp(${JSON.stringify(textPattern.source)}).test(label)` : `label === ${JSON.stringify(text)}`};
      if (!matched) return false;
      const rect = item.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
    if (!button) return null;
    const rect = button.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  })()`);
  if (!point) {
    throw new Error(`Кнопка не найдена: ${text ?? textPattern}`);
  }
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 });
}

/**
 * Выбор варианта в списке. Триггер и вариант задаются точной подписью или
 * шаблоном: подпись зависит от данных справочника.
 */
async function chooseOption(trigger, option, optionPattern) {
  const triggerPattern = trigger instanceof RegExp ? trigger : null;
  const pattern = optionPattern ? optionPattern.source : null;
  await pointerClickButton(triggerPattern ? undefined : trigger, triggerPattern);
  await waitFor(
    pattern
      ? `[...document.querySelectorAll('[role=option]')].some((element) => new RegExp(${JSON.stringify(pattern)}).test(element.textContent.trim()))`
      : `[...document.querySelectorAll('[role=option]')].some((element) => element.textContent.trim() === ${JSON.stringify(option)})`,
  );
  const clicked = await evaluate(`(() => {
    const options = [...document.querySelectorAll('[role=option]')];
    const item = ${pattern ? `options.find((element) => new RegExp(${JSON.stringify(pattern)}).test(element.textContent.trim()))` : `options.find((element) => element.textContent.trim() === ${JSON.stringify(option)})`};
    if (!item) return false;
    item.click();
    return true;
  })()`);
  if (!clicked) {
    throw new Error(`Вариант не найден: ${option ?? optionPattern}`);
  }
}

function documentCount(dbPath, docName) {
  return countDocuments(dbPath, docName);
}

async function openRequisites() {
  const expanded = await evaluate(`document.querySelector('button[aria-controls="conduct-requisites"]')?.getAttribute('aria-expanded') === 'true'`);
  if (!expanded) {
    await clickButton("Реквизиты");
  }
  await waitFor("document.querySelector('#conduct-requisites')?.getAttribute('aria-hidden') === 'false'");
}

async function closeRequisites() {
  const expanded = await evaluate(`document.querySelector('button[aria-controls="conduct-requisites"]')?.getAttribute('aria-expanded') === 'true'`);
  if (expanded) {
    await clickButton("Реквизиты");
  }
  await waitFor("document.querySelector('#conduct-requisites')?.getAttribute('aria-hidden') === 'true'");
}

async function openSection(title) {
  const visible = await evaluate(`[...document.querySelectorAll('button')].some((item) => {
    if (item.textContent.trim() !== ${JSON.stringify(title)}) return false;
    const rect = item.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  })`);
  if (!visible) {
    await clickAriaLabel("Свернуть панель");
    // При крупном увеличении боковая панель уходит в лист и монтируется позже.
    await waitFor(
      `[...document.querySelectorAll('button')].some((item) => {
        if (item.textContent.trim() !== ${JSON.stringify(title)}) return false;
        const rect = item.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      })`,
    );
    await clickButton(title);
    const point = await evaluate("({ x: innerWidth - 8, y: Math.round(innerHeight / 2) })");
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 });
    await delay(100);
    return;
  }
  await clickButton(title);
}

async function clickTheme(theme) {
  const label = theme === "dark" ? "Тёмная тема" : "Светлая тема";
  await clickButton("Вид");
  await waitFor("Boolean(document.querySelector('[role=menuitemradio]'))");
  const clicked = await evaluate(`(() => {
    const item = [...document.querySelectorAll('[role=menuitemradio]')].find((element) => element.textContent.trim() === ${JSON.stringify(label)});
    if (!item) return false;
    item.click();
    return true;
  })()`);
  if (!clicked) {
    throw new Error(`Переключатель темы не найден: ${label}`);
  }
  await waitFor(`Boolean(document.querySelector('.dark')) === ${theme === "dark"}`);
  await waitFor("!document.querySelector('[data-slot=menubar-content]')");
}

async function insertIntoInput(index, text) {
  await evaluate(`document.querySelectorAll('input')[${index}].focus()`);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "a", code: "KeyA", modifiers: 2, windowsVirtualKeyCode: 65 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", modifiers: 2, windowsVirtualKeyCode: 65 });
  await send("Input.insertText", { text });
}

/**
 * Ввод в поле по видимой подписи. Порядок полей на экране меняется, поэтому
 * ищем control по связанной подписи, а не по индексу.
 */
async function insertIntoField(label, text) {
  const focused = await evaluate(`(() => {
    const caption = [...document.querySelectorAll('label')].find((item) => item.textContent.trim() === ${JSON.stringify(label)});
    const control = caption ? document.getElementById(caption.getAttribute('for')) : null;
    if (!control) return false;
    control.focus();
    return true;
  })()`);
  if (!focused) {
    throw new Error(`Поле с подписью не найдено: ${label}`);
  }
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "a", code: "KeyA", modifiers: 2, windowsVirtualKeyCode: 65 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", modifiers: 2, windowsVirtualKeyCode: 65 });
  await send("Input.insertText", { text });
}

async function login(login, password) {
  await waitFor("document.querySelectorAll('input').length >= 2");
  await insertIntoInput(0, login);
  await insertIntoInput(1, password);
  await clickButton("Войти");
  await waitFor("Boolean(document.querySelector('h1'))");
}

async function logout() {
  await clickButton("Файл");
  await waitFor("[...document.querySelectorAll('[role=menuitem]')].some((element) => element.textContent.trim() === 'Выйти из учётной записи')");
  const clicked = await evaluate(`(() => {
    const item = [...document.querySelectorAll('[role=menuitem]')].find((element) => element.textContent.trim() === 'Выйти из учётной записи');
    if (!item) return false;
    item.click();
    return true;
  })()`);
  if (!clicked) {
    throw new Error("Пункт выхода не найден");
  }
  await waitFor("document.querySelectorAll('input').length >= 2");
}

function layoutMetrics() {
  return evaluate(`(() => {
    const visible = (element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
    };
    const controlName = (element) => {
      if (element.getAttribute('aria-label')) return element.getAttribute('aria-label');
      const labelledBy = element.getAttribute('aria-labelledby');
      if (labelledBy && labelledBy.split(/\\s+/).some((id) => document.getElementById(id)?.textContent.trim())) return 'labelledby';
      if (element.id && document.querySelector('label[for=' + JSON.stringify(element.id) + ']')) return 'label';
      if (element.closest('label')) return 'wrapped-label';
      return '';
    };
    return {
      viewport: { width: innerWidth, height: innerHeight },
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      shell: (() => {
        const element = document.querySelector('.shell-body');
        return element ? { clientWidth: element.clientWidth, scrollWidth: element.scrollWidth } : null;
      })(),
      tableAreas: [...document.querySelectorAll('.table-wrap')].map((element) => ({
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
        clientHeight: element.clientHeight,
        scrollHeight: element.scrollHeight,
      })),
      tables: [...document.querySelectorAll('[data-slot=scroll-area-viewport]')].map((element) => ({
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
        clientHeight: element.clientHeight,
        scrollHeight: element.scrollHeight,
      })),
      unnamedInputs: [...document.querySelectorAll('input, [role=combobox]')].filter(visible).filter((element) => !controlName(element)).map((element) => ({
        tag: element.tagName,
        type: element.getAttribute('type') || element.getAttribute('role') || '',
        placeholder: element.getAttribute('placeholder') || '',
      })),
      clickableRows: [...document.querySelectorAll('tr')].filter((row) => row.onclick || row.getAttribute('tabindex')).length,
      truncated: [...document.querySelectorAll('.truncate')].filter(visible).filter((element) => element.scrollWidth > element.clientWidth).map((element) => ({
        text: element.textContent.trim(),
        hasTitle: Boolean(element.getAttribute('title')),
      })),
    };
  })()`);
}

async function capture(sectionId, theme, width, height) {
  const screenshot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const file = `${String(width)}x${height}-${theme}-${sectionId}.png`;
  fs.writeFileSync(path.join(outputDir, file), Buffer.from(screenshot.data, "base64"));
  return { sectionId, theme, width, height, file, metrics: await layoutMetrics() };
}

async function keyboardProbe() {
  await evaluate("document.activeElement instanceof HTMLElement && document.activeElement.blur()");
  const stops = [];
  for (let index = 0; index < 32; index += 1) {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    stops.push(await evaluate(`(() => {
      const element = document.activeElement;
      if (!(element instanceof HTMLElement)) return null;
      return {
        tag: element.tagName,
        text: (element.getAttribute('aria-label') || element.textContent || '').trim().slice(0, 100),
        role: element.getAttribute('role'),
        placeholder: element.getAttribute('placeholder'),
      };
    })()`));
  }
  return stops;
}

async function run() {
  const dbPath = createFixture();
  const delayedBuild = process.env.UX_PENDING_DELAY === "1" ? createDelayedBuild() : null;
  const electronLog = fs.openSync(path.join(outputDir, "electron.log"), "w");
  child = spawn(electronPath, [delayedBuild?.mainPath ?? mainPath, `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`], {
    cwd: desktopDir,
    env: appEnvironment({
      LTO_DB_PATH: dbPath,
      NODE_PATH: [path.join(desktopDir, "node_modules"), process.env.NODE_PATH].filter(Boolean).join(path.delimiter),
    }),
    stdio: ["ignore", electronLog, electronLog],
  });
  try {
    const target = await waitForTarget();
    socket = new WebSocket(target);
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (!message.id || !pending.has(message.id)) {
        return;
      }
      const handlers = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) {
        handlers.reject(new Error(message.error.message));
      } else {
        handlers.resolve(message.result || {});
      }
    };
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = reject;
    });
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Accessibility.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await waitFor("document.readyState === 'complete'");

    await login("Учёт тест", "parol-1234");

    const captures = [];
    if (process.env.UX_BASELINE_FAST !== "1") {
      for (const theme of ["light", "dark"]) {
        for (const [width, height] of sizes) {
          await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
          for (const [sectionId, title] of sections) {
            await clickButton(title);
            await delay(180);
            captures.push(await capture(sectionId, theme, width, height));
          }
        }
        await clickTheme(theme === "light" ? "dark" : "light");
      }
    }

    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await clickButton("Проведение");
    await delay(200);
    const keyboard = await keyboardProbe();
    await evaluate(`(() => {
      const button = [...document.querySelectorAll('button[aria-label^="Добавить:"]')][0];
      if (!button) return false;
      button.focus();
      return true;
    })()`);
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await delay(80);
    const selectionProbe = await evaluate(`(() => {
      const selected = document.querySelector('[data-conduct="selected"]');
      const basket = document.querySelector('[data-conduct="basket"]');
      return { selectedText: selected?.textContent.trim() || '', added: basket?.textContent.startsWith('В корзине 1') };
    })()`);
    if (!selectionProbe.selectedText || selectionProbe.selectedText.startsWith("Выберите позицию") || !selectionProbe.added) {
      throw new Error(`Добавление строки с клавиатуры не сработало: ${JSON.stringify(selectionProbe)}`);
    }
    await evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === 'Очистить корзину');
      if (!button) return false;
      button.focus();
      button.click();
      return true;
    })()`);
    await waitFor("Boolean(document.querySelector('[role=dialog]'))");
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await waitFor("!document.querySelector('[role=dialog]')");
    await delay(100);
    const dialogFocusProbe = await evaluate("document.activeElement?.textContent?.trim() || ''");
    if (dialogFocusProbe !== "Очистить корзину") {
      throw new Error(`Фокус после Dialog не вернулся: ${dialogFocusProbe}`);
    }
    const axTree = await send("Accessibility.getFullAXTree");
    const axControls = axTree.nodes
      .filter((node) => !node.ignored && ["textbox", "combobox", "button"].includes(node.role?.value))
      .map((node) => ({ role: node.role.value, name: node.name?.value || "" }));

    const zoom = [];
    for (const factor of [1.5, 2]) {
      await send("Emulation.setDeviceMetricsOverride", {
        width: Math.round(1280 / factor),
        height: Math.round(800 / factor),
        deviceScaleFactor: factor,
        mobile: false,
      });
      for (const [sectionId, title] of sections.filter(([id]) => ["conduct", "personnel", "summary"].includes(id))) {
        await openSection(title);
        await delay(180);
        zoom.push(await capture(`${sectionId}-zoom-${factor}`, "light", 1280, 800));
      }
    }

    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    const states = [];
    await openSection("Остатки");
    await delay(180);
    await insertIntoInput(0, "ТЕСТ-НЕТ-ТАКОЙ-ПОЗИЦИИ");
    await delay(220);
    states.push(await capture("stock-empty-search", "light", 1280, 800));

    await insertIntoInput(0, "Куртка учебная");
    await delay(220);
    // Кнопка истории носит aria-label с названием позиции, а не текст «История».
    const historyClicked = await evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find((item) =>
        (item.getAttribute('aria-label') || '').startsWith('История перемещений:'));
      if (!button) return false;
      button.click();
      return true;
    })()`);
    if (!historyClicked) {
      throw new Error("Кнопка истории в остатках не найдена");
    }
    await waitFor("[...document.querySelectorAll('h1')].some((item) => item.textContent.trim() === 'История перемещений')");
    await delay(220);
    const historyProbe = await evaluate(`(() => {
      const heading = [...document.querySelectorAll('h2')].map((item) => item.textContent.trim()).join(' | ');
      const rows = document.querySelectorAll('table tbody tr').length;
      return { heading, rows };
    })()`);
    if (!historyProbe.heading.includes("Куртка учебная") || historyProbe.rows === 0) {
      throw new Error("Страница истории не открылась: " + JSON.stringify(historyProbe));
    }
    states.push(await capture("history-item", "light", 1280, 800));

    await chooseOption("Все размеры", undefined, /^48 \(/);
    await delay(220);
    states.push(await capture("history-size-48", "light", 1280, 800));
    const sizeProbe = await evaluate("[...document.querySelectorAll('table tbody tr')].map((row) => row.textContent.trim().slice(0, 60))");
    if (!sizeProbe.every((text) => text.includes("48"))) {
      throw new Error("Фильтр размера показал чужой размер: " + JSON.stringify(sizeProbe));
    }
    await chooseOption(/^48 \(/, "Все размеры");
    await delay(220);

    await clickTheme("dark");
    await delay(200);
    states.push(await capture("history-item-dark", "dark", 1280, 800));
    await clickTheme("light");
    await delay(200);

    await openSection("Проведение");
    await delay(200);
    await clickButton("Добавить");
    await waitFor("document.querySelector('[data-conduct=\"basket\"]')?.textContent.startsWith('В корзине 1')");
    await openRequisites();
    await delay(500);
    await insertIntoField("Документ", "ТЕСТ-PENDING-1");
    await chooseOption("Выберите", "Тестовое подразделение");
    states.push(await capture("conduct-requisites", "light", 1280, 800));
    await closeRequisites();
    await clickTheme("dark");
    await openRequisites();
    await delay(500);
    states.push(await capture("conduct-requisites", "dark", 1280, 800));
    await closeRequisites();
    await clickTheme("light");
    await clickButton("Провести");
    await delay(0);
    const pendingState = await evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === 'Провожу...');
      return {
        disabled: Boolean(button?.disabled),
        hasSpinner: Boolean(button?.querySelector('[data-slot=spinner]')),
        alert: document.querySelector('[role=alert]')?.textContent.trim() || '',
        basket: document.querySelector('[data-conduct="basket"]')?.textContent || '',
      };
    })()`);
    if (!pendingState.disabled || !pendingState.hasSpinner) {
      throw new Error(`Нет pending-состояния проводки: ${JSON.stringify(pendingState)}`);
    }
    states.push(await capture("conduct-pending", "light", 1280, 800));
    await clickButton("Провожу...");
    await waitFor("[...document.querySelectorAll('button')].some((item) => item.textContent.trim() === 'Провести' && !item.disabled)");
    const postingProbe = { ...pendingState, documents: documentCount(dbPath, "ТЕСТ-PENDING-1") };
    if (postingProbe.documents !== 1) {
      throw new Error(`Повторная отправка создала лишние строки: ${JSON.stringify(postingProbe)}`);
    }

    await clickButton("Добавить");
    await waitFor("document.querySelector('[data-conduct=\"basket\"]')?.textContent.startsWith('В корзине 1')");
    await openRequisites();
    await delay(500);
    await insertIntoField("Документ", "");
    await closeRequisites();
    await clickButton("Провести");
    await waitFor("Boolean(document.querySelector('[role=alert]'))");
    const errorProbe = await evaluate(`(() => {
      const alert = document.querySelector('[role=alert]');
      const basket = document.querySelector('[data-conduct="basket"]')?.textContent || '';
      const caption = [...document.querySelectorAll('label')].find((item) => item.textContent.trim() === 'Документ');
      const documentInput = caption ? document.getElementById(caption.getAttribute('for')) : null;
      return { error: alert?.textContent.trim() || '', basket: basket || '', document: documentInput?.value || '' };
    })()`);
    if (!errorProbe.error || !errorProbe.basket.startsWith("В корзине 1") || errorProbe.document !== "") {
      throw new Error(`Данные после ошибки не сохранились: ${JSON.stringify(errorProbe)}`);
    }

    await evaluate("document.getElementById('conduct-out')?.click()");
    await openRequisites();
    await delay(500);
    await waitFor("[...document.querySelectorAll('label')].some((item) => item.textContent.trim() === 'ФИО получателя')");
    await chooseOption("Без получателя", undefined, /Тестов Проверка/);
    await closeRequisites();
    const drawerProbe = await evaluate(`(() => {
      const control = (label) => {
        const caption = [...document.querySelectorAll('label')].find((item) => item.textContent.trim() === label);
        return caption ? document.getElementById(caption.getAttribute('for')) : null;
      };
      const panel = document.querySelector('#conduct-requisites');
      return {
        recipientVisible: panel?.getAttribute('aria-hidden') === 'true' && Boolean(control('ФИО получателя')),
        recipientChecked: control('ФИО получателя')?.textContent.includes('Тестов Проверка'),
        uncheckedDocumentCleared: control('Документ')?.value === '',
        requisitesClosed: panel?.getAttribute('aria-hidden') === 'true',
      };
    })()`);
    if (!drawerProbe.recipientVisible || !drawerProbe.recipientChecked || !drawerProbe.uncheckedDocumentCleared || !drawerProbe.requisitesClosed) {
      throw new Error(`Реквизиты после скрытия панели не сохранились: ${JSON.stringify(drawerProbe)}`);
    }

    await openSection("Личный состав");
    await delay(200);
    await clickAriaLabel("Выбрать: Тестов Проверка Интерфейсовна");
    await clickButton("Выдать");
    await waitFor("Boolean(document.querySelector('[role=dialog]'))");
    await insertIntoInput(1, "Куртка");
    await delay(200);
    await clickDialogButton("Куртка учебная, 48");
    await insertIntoInput(3, "ТЕСТ-ВЫДАЧА-PENDING");
    await clickDialogButton("Выдать");
    await delay(0);
    const issueProbe = await evaluate(`(() => {
      const dialog = [...document.querySelectorAll('[role=dialog]')].at(-1);
      const button = dialog ? [...dialog.querySelectorAll('button')].find((item) => item.textContent.trim() === 'Выдаю...') : null;
      return { disabled: Boolean(button?.disabled), hasSpinner: Boolean(button?.querySelector('[data-slot=spinner]')) };
    })()`);
    if (!issueProbe.disabled || !issueProbe.hasSpinner) {
      throw new Error(`Нет pending-состояния выдачи: ${JSON.stringify(issueProbe)}`);
    }
    await clickDialogButton("Выдаю...");
    await waitFor("!document.querySelector('[role=dialog]')");

    await clickButton("Принять сдачу");
    await waitFor("Boolean(document.querySelector('[role=dialog]'))");
    await clickDialogButton("Куртка учебная");
    await insertIntoInput(2, "ТЕСТ-СДАЧА-PENDING");
    await clickDialogButton("Принять сдачу");
    await delay(0);
    const returnProbe = await evaluate(`(() => {
      const dialog = [...document.querySelectorAll('[role=dialog]')].at(-1);
      const button = dialog ? [...dialog.querySelectorAll('button')].find((item) => item.textContent.trim() === 'Принимаю сдачу...') : null;
      return { disabled: Boolean(button?.disabled), hasSpinner: Boolean(button?.querySelector('[data-slot=spinner]')) };
    })()`);
    if (!returnProbe.disabled || !returnProbe.hasSpinner) {
      throw new Error(`Нет pending-состояния сдачи: ${JSON.stringify(returnProbe)}`);
    }
    await clickDialogButton("Принимаю сдачу...");
    await waitFor("!document.querySelector('[role=dialog]')");

    await openSection("Журнал");
    await delay(200);
    await clickButton("Открыть");
    await waitFor("Boolean(document.querySelector('[role=dialog]'))");
    await clickDialogButton("Отменить операцию");
    await clickDialogButton("Отменить операцию");
    await delay(0);
    const reverseProbe = await evaluate(`(() => {
      const dialog = [...document.querySelectorAll('[role=dialog]')].at(-1);
      const button = dialog ? [...dialog.querySelectorAll('button')].find((item) => item.textContent.trim() === 'Отменяю...') : null;
      return { disabled: Boolean(button?.disabled), hasSpinner: Boolean(button?.querySelector('[data-slot=spinner]')) };
    })()`);
    if (!reverseProbe.disabled || !reverseProbe.hasSpinner) {
      throw new Error(`Нет pending-состояния отмены: ${JSON.stringify(reverseProbe)}`);
    }
    await clickDialogButton("Отменяю...");
    await waitFor("!document.querySelector('[role=dialog]')");

    await logout();
    await insertIntoInput(0, "Учёт тест");
    await insertIntoInput(1, "wrong-password");
    await clickButton("Войти");
    await waitFor("Boolean(document.querySelector('[role=alert]'))");
    states.push(await capture("login-error", "light", 1280, 800));
    await login("Просмотр тест", "parol-1234");
    await openSection("Проведение");
    await delay(180);
    states.push(await capture("conduct-readonly", "light", 1280, 800));
    await openSection("Остатки");
    await delay(180);
    states.push(await capture("stock-readonly", "light", 1280, 800));

    fs.writeFileSync(
      path.join(outputDir, "manifest.json"),
      JSON.stringify({ captures, keyboard, selectionProbe, dialogFocusProbe, axControls, zoom, states, postingProbe, errorProbe, drawerProbe, issueProbe, returnProbe, reverseProbe }, null, 2),
      "utf8",
    );
    console.log(`UX-снимки: ${outputDir}`);
    console.log(`Разделов: ${sections.length}, снимков: ${captures.length + zoom.length + states.length}`);
  } finally {
    if (socket) {
      socket.close();
    }
    child.kill();
    if (child.exitCode == null) {
      await Promise.race([once(child, "exit"), delay(3000)]);
    }
    await removeTemporary(profileDir);
    await removeTemporary(path.dirname(dbPath));
    if (delayedBuild) {
      await removeTemporary(delayedBuild.delayedDir);
    }
  }
}

run().catch((error) => {
  if (child && child.exitCode == null) {
    child.kill();
  }
  console.error(error);
  process.exitCode = 1;
});
