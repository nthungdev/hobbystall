/** Used by vite.config.ts at build time and by the app, so it imports nothing. */
export const DEFAULT_APP_NAME = "HobbyStall";
export const DEFAULT_SOURCE_URL = "https://github.com/nthungdev/hobbystall";

/** The letter in the logo and the browser tab icon. */
export function appInitial(name: string): string {
  const first = [...name].find((char) => /[\p{L}\p{N}]/u.test(char));
  return first?.toLocaleUpperCase("en") ?? "?";
}

/** The link in the footer. Anything but a web address stops the build. */
export function sourceUrl(value: string | undefined): string {
  const text = value?.trim();
  if (!text) return DEFAULT_SOURCE_URL;
  if (!(/^https?:\/\//i.test(text) && URL.canParse(text)))
    throw new Error("SOURCE_URL must start with http:// or https://.");
  return text;
}

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const escapeMarkup = (text: string): string =>
  text.replace(/[&<>"']/g, (char) => ENTITIES[char]!);

/** Puts the app name in the title of index.html. */
export function brandHtml(html: string, name: string): string {
  return html.replace(
    `<title>${DEFAULT_APP_NAME}</title>`,
    () => `<title>${escapeMarkup(name)}</title>`,
  );
}

/** Builds the default PWA web manifest emitted under default-branding/site.webmanifest. */
export function buildWebManifest(name: string): string {
  return `${JSON.stringify(
    {
      name,
      short_name: name,
      display: "standalone",
      icons: [
        {
          src: "/branding/icon-192.png",
          sizes: "192x192",
          type: "image/png",
        },
        {
          src: "/branding/icon-512.png",
          sizes: "512x512",
          type: "image/png",
        },
      ],
    },
    null,
    2,
  )}\n`;
}
