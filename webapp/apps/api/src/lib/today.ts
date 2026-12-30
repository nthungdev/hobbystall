import type { AppContext } from "../context";
import { todayIn } from "./dates";

/** Today in APP_TIMEZONE (the default ledger date). */
export function today(c: AppContext): string {
  const { env, now } = c.get("app");
  return todayIn(env.APP_TIMEZONE, now());
}
