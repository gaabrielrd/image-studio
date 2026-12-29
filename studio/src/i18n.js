import pt from "./pt.json" with { type: "json" };
import presetNames from "./presetNames.json" with { type: "json" };

const storageKey = "frame.language";
let language = "en";
try {
  if (globalThis.localStorage?.getItem(storageKey) === "pt-BR") language = "pt-BR";
} catch { /* Storage may be disabled in this browser. */ }

export const locale = () => language;
export const t = (message) =>
  language === "pt-BR" && Object.hasOwn(pt, message) ? pt[message] : message;

function updateDocument() {
  if (typeof document === "undefined") return;
  document.documentElement.lang = language;
  document.title = "Frame · " + t("Local studio");
}
updateDocument();

export function setLanguage(next) {
  language = next === "pt-BR" ? next : "en";
  updateDocument();
  try {
    globalThis.localStorage?.setItem(storageKey, language);
  } catch { /* The selection still applies until the page is closed. */ }
  return language;
}

// Translate only unmodified built-in names. Custom presets and prompts stay verbatim.
export function presetName(preset) {
  const pair = presetNames[preset?.id];
  return language === "en" && pair && preset.name === pair[0] ? pair[1] : preset?.name;
}

export function textModelName(file) {
  if (!file || file.startsWith("Muse-Glimmer-1.5-30B-")) return "Muse Glimmer 1.5 30B";
  return file.split(/[\\/]/).pop().replace(/\.gguf$/i, "").replace(/[-_.]+/g, " ");
}

export function imageName(name) {
  return ["Nova imagem", "New image"].includes(name) ? t("New image") : name;
}
