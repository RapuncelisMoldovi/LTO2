// Проверка контраста палитры ЛТО по WCAG AA.
// Запуск: node scripts/contrast-check.mjs
// Значения токенов читаются из src/renderer/src/styles.css, чтобы проверка
// не расходилась с реальной палитрой. При изменении цветов правь только
// styles.css - скрипт подхватит н��вые значения сам.
//
// Дополнительно считается предложенный акцент из DESIGN_GUIDE.md: он ещё не
// внесён в токены, но проверяется заранее, чтобы принять решение обоснованно.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const cssPath = join(here, "..", "src", "renderer", "src", "styles.css");
const css = readFileSync(cssPath, "utf8");

function oklchToSrgb(L, C, H) {
  const h = (H * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bl = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  const clamp = (v) => {
    const x = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(Math.max(v, 0), 1 / 2.4) - 0.055;
    return Math.min(1, Math.max(0, x));
  };
  return [clamp(r), clamp(g), clamp(bl)];
}

function luminance(rgb) {
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const [r, g, b] = rgb;
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(fg, bg) {
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

function hex(rgb) {
  return `#${rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;
}

// Читает блок правил и возвращает карту "--token" -> oklch.
// Ищется именно блок с открывающей скобкой, чтобы не попасть в
// @custom-variant dark (&:is(.dark *)) и подобные упоминания.
function readBlock(marker) {
  const start = css.indexOf(`${marker} {`);
  if (start < 0) {
    throw new Error(`Не найден блок ${marker} в styles.css`);
  }
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  const body = css.slice(open + 1, close);
  const tokens = {};
  for (const match of body.matchAll(/--([\w-]+):\s*oklch\(([^)]+)\)/g)) {
    const raw = match[2].trim();
    const slash = raw.indexOf("/");
    const alphaPart = slash >= 0 ? raw.slice(slash + 1).trim() : "";
    const base = slash >= 0 ? raw.slice(0, slash).trim() : raw;
    const parts = base.split(/\s+/).map((part) => Number(part));
    tokens[match[1]] = {
      L: Number(parts[0]),
      C: Number(parts[1] ?? 0),
      H: Number(parts[2] ?? 0),
      alpha: alphaPart ? Number.parseFloat(alphaPart) / 100 : 1,
    };
  }
  return tokens;
}

function toRgb(token) {
  return oklchToSrgb(token.L, token.C, token.H);
}

// Токен с прозрачностью нужно свести с фоном, иначе цвет считается
// неправильным.
function over(fg, bg, alpha) {
  return fg.map((v, i) => v * alpha + bg[i] * (1 - alpha));
}

function buildTheme(tokens) {
  const background = toRgb(tokens.background);
  const borderToken = tokens.border ?? { L: 0, C: 0, H: 0, alpha: 1 };
  const border =
    borderToken.alpha < 1 ? over(toRgb(borderToken), background, borderToken.alpha) : toRgb(borderToken);
  return {
    background,
    foreground: toRgb(tokens.foreground),
    muted: toRgb(tokens.muted),
    mutedForeground: toRgb(tokens["muted-foreground"]),
    scrollbarThumb: over(toRgb(tokens["muted-foreground"]), background, 0.75),
    primary: toRgb(tokens.primary),
    primaryForeground: toRgb(tokens["primary-foreground"]),
    destructive: toRgb(tokens.destructive),
    success: toRgb(tokens.success),
    successForeground: toRgb(tokens["success-foreground"]),
    ring: toRgb(tokens.ring),
    border,
  };
}

const light = buildTheme(readBlock(":root"));
const dark = buildTheme(readBlock(".dark"));

// Предложенный акцент: DESIGN_GUIDE.md, приложение A.
const accentLight = {
  ...light,
  primary: oklchToSrgb(0.52, 0.11, 250),
  primaryForeground: oklchToSrgb(0.99, 0, 0),
  ring: oklchToSrgb(0.62, 0.09, 250),
};
const accentDark = {
  ...dark,
  primary: oklchToSrgb(0.72, 0.1, 250),
  primaryForeground: oklchToSrgb(0.19, 0.02, 250),
  ring: oklchToSrgb(0.68, 0.09, 250),
};

// [имя пары, передний план, фон, минимальное отношение]
const checks = [
  ["текст на фоне", "foreground", "background", 4.5],
  ["текст на приглушённом", "foreground", "muted", 4.5],
  ["метаданные на фоне", "mutedForeground", "background", 4.5],
  ["метаданные на приглушённом", "mutedForeground", "muted", 4.5],
  ["ползунок на фоне", "scrollbarThumb", "background", 3],
  ["текст главного действия", "primaryForeground", "primary", 4.5],
  ["ошибка на фоне", "destructive", "background", 4.5],
  ["отметка заполнения", "successForeground", "success", 4.5],
  ["зелёный статус на фоне", "success", "background", 3],
  ["кольцо фокуса на фоне", "ring", "background", 3],
  ["граница на фоне", "border", "background", 1.2],
];

let failed = 0;

function run(title, theme) {
  console.log(`\n${title}`);
  for (const [name, fg, bg, min] of checks) {
    const value = contrast(theme[fg], theme[bg]);
    const ok = value >= min;
    if (!ok) failed += 1;
    console.log(
      `  ${ok ? "ок  " : "ПЛОХО"} ${name.padEnd(30)} ${hex(theme[fg])} на ${hex(theme[bg])} = ${value.toFixed(2)}:1 (нужно ${min})`,
    );
  }
}

run("Тема: светлая (текущие токены)", light);
run("Тема: тёмная (текущие токены)", dark);
run("Предложенный акцент: светлая", accentLight);
run("Предложенный акцент: тёмная", accentDark);

if (failed > 0) {
  console.error(`\nНе пройдено проверок: ${failed}`);
  process.exit(1);
}
console.log("\nКонтраст в обеих темах в норме.");
