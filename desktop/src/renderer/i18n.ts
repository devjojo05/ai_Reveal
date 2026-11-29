export type Lang = "fr" | "en";

function initial(): Lang {
  const saved = localStorage.getItem("lang");
  if (saved === "fr" || saved === "en") return saved;
  return navigator.language.toLowerCase().startsWith("fr") ? "fr" : "en";
}

let current: Lang = initial();
document.documentElement.lang = current;

export const lang = () => current;
export const locale = () => (current === "fr" ? "fr-FR" : "en-US");

export function setLang(l: Lang) {
  current = l;
  localStorage.setItem("lang", l);
  document.documentElement.lang = l;
}

export const t = (fr: string, en: string) => (current === "fr" ? fr : en);
