/** Allowlisted site branding assets served from /branding/<file> with fixed MIME types. */
export const BRANDING_FILES = {
  "favicon.png": "image/png",
  "apple-touch-icon.png": "image/png",
  "icon-192.png": "image/png",
  "icon-512.png": "image/png",
  "logo.png": "image/png",
  "site.webmanifest": "application/manifest+json",
} as const;

export type BrandingFile = keyof typeof BRANDING_FILES;

export const BRANDING_FILE_NAMES = Object.keys(
  BRANDING_FILES,
) as readonly BrandingFile[];

export const BRANDING_CSP = "default-src 'none'; sandbox";

export function isBrandingFile(name: string): name is BrandingFile {
  return Object.hasOwn(BRANDING_FILES, name);
}
