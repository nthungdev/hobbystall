import type { LanguageOption } from "./types";

export const LANGUAGE_OPTIONS: readonly LanguageOption[] = [
  { value: "", label: "Default (EN/JA)" },
  { value: "de", label: "German" },
  { value: "es", label: "Spanish" },
  { value: "fr", label: "French" },
  { value: "it", label: "Italian" },
  { value: "pt", label: "Portuguese" },
  { value: "ko", label: "Korean" },
  { value: "zh-cn", label: "Chinese (Simplified)" },
  { value: "zh-tw", label: "Chinese (Traditional)" },
  { value: "th", label: "Thai" },
  { value: "id", label: "Indonesian" },
];

/** Inputs that mean the API default language (EN and JA together), sent as no `lang` param. */
export const DEFAULT_LANGS: readonly string[] = ["", "en", "ja"];
