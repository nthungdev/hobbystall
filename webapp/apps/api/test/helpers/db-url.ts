export const TEMPLATE_DB = "hobbystall_test_template";

/** The same server URL pointing at another database. */
export function databaseUrl(base: string, database: string): string {
  const url = new URL(base);
  url.pathname = "/" + database;
  return url.toString();
}
