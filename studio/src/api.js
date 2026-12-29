import { t } from "./i18n.js";
import { exportType } from "./prompt.js";
export async function api(path, method = "GET", body) {
  const response = await fetch("/api/" + path, {
    method,
    headers:
      body instanceof FormData
        ? {}
        : body === undefined
          ? {}
          : { "Content-Type": "application/json" },
    body:
      body === undefined
        ? undefined
        : body instanceof FormData
          ? body
          : JSON.stringify(body),
  });
  const result = await response
    .json()
    .catch(() => ({
      error: t("The local service returned an invalid response."),
    }));
  if (!response.ok || result.error)
    throw new Error(t(result.error) || `${t("Request failed (")}${response.status}).`);
  return result;
}
export async function upload(file) {
  const data = new FormData();
  data.append("image", file);
  return api("upload", "POST", data);
}
export const imageUrl = (id, thumb = true) =>
  id ? `/media/${id}${thumb ? "?thumb=1" : ""}` : null;

export function downloadProps(img, format = img.exportFormat || "png") {
  const { ext, label } = exportType(format);
  return {
    href: imageUrl(img.id, false) + (ext === "png" ? "" : `?format=${format}`),
    download: `frame-${img.seed}.${ext}`,
    title: `${t("Download ")}${label}`,
    "aria-label": `${t("Download ")}${label}${t(" with seed ")}${img.seed}`,
  };
}
