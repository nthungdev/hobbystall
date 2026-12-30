import { appInitial, DEFAULT_APP_NAME, DEFAULT_SOURCE_URL } from "./branding";

// Set at build time from APP_NAME and SOURCE_URL (see vite.config.ts). Unit tests run without them.
declare const __APP_NAME__: string | undefined;
declare const __SOURCE_URL__: string | undefined;

export const APP_NAME =
  typeof __APP_NAME__ === "string" ? __APP_NAME__ : DEFAULT_APP_NAME;
export const APP_INITIAL = appInitial(APP_NAME);
export const SOURCE_URL =
  typeof __SOURCE_URL__ === "string" ? __SOURCE_URL__ : DEFAULT_SOURCE_URL;
