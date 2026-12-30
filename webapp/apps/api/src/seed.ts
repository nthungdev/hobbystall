import { type ProductDraft, productDraftSchema } from "@hobbystall/shared";
import { count } from "drizzle-orm";
import { createDb, type Tx } from "./db/client";
import { transactions } from "./db/schema";
import { loadEnv } from "./env";
import { addDays, todayIn } from "./lib/dates";
import { createLogger } from "./logger";
import { runMigrations } from "./migrate";
import { type ServiceCtx, systemCtx } from "./services/context";
import { createConversion } from "./services/conversions";
import { createTransaction } from "./services/transactions";

async function seedLedger(
  tx: Tx,
  ctx: ServiceCtx,
  today: string,
): Promise<void> {
  const day = (offset: number): string => addDays(today, offset);
  const box = productDraftSchema.parse({
    name: "Pokemon Card 151 Booster Box",
    category: "SV2a",
    kind: "sealed",
  });
  const pack = productDraftSchema.parse({
    name: "Pokemon Card 151 Booster Pack",
    category: "SV2a",
    kind: "sealed",
  });
  const meowth = productDraftSchema.parse({
    name: "Meowth ex 062/088",
    variant: "Holofoil",
    category: "Pokemon Card 151",
    setName: "Pokemon Card 151",
    cardNumber: "062/088",
    rarity: "Double Rare",
  });
  const buy = (
    product: ProductDraft,
    quantity: number,
    unitPrice: number,
    date: string,
    where: string,
  ) =>
    createTransaction(
      tx,
      {
        type: "BUY",
        date,
        product,
        quantity,
        unitPrice,
        marketPrice: null,
        counterpartyId: null,
        counterpartyName: where,
        note: "",
      },
      ctx,
      { today },
    );
  const sell = (
    product: ProductDraft,
    quantity: number,
    unitPrice: number,
    date: string,
    customer: string,
  ) =>
    createTransaction(
      tx,
      {
        type: "SELL",
        date,
        product,
        quantity,
        unitPrice,
        marketPrice: null,
        counterpartyId: null,
        counterpartyName: customer,
        note: "",
      },
      ctx,
      { today },
    );

  await buy(box, 2, 100, day(-40), "Card Shop");
  await buy(box, 1, 50, day(-35), "Card Shop");
  await buy(meowth, 4, 2.5, day(-20), "Online");
  await createConversion(
    tx,
    {
      date: day(-30),
      fromProduct: box,
      fromQty: 1,
      note: "Opened a box",
      targets: [{ product: pack, toQty: 36, costTransferred: 100 }],
    },
    ctx,
    { today },
  );
  await sell(pack, 3, 5, day(-10), "Local customer");
  await sell(meowth, 1, 6, day(-2), "Local customer");
}

/** Sample data for local development: `pnpm db:seed` or `node dist/seed.js` (production needs --force). */
async function main(): Promise<void> {
  const env = loadEnv();
  if (env.NODE_ENV === "production" && !process.argv.includes("--force")) {
    throw new Error(
      "Refusing to seed a production database. Re-run with --force if you really mean it.",
    );
  }
  const logger = createLogger(env.LOG_LEVEL);
  const handle = createDb(env.DATABASE_URL, 2);
  try {
    await runMigrations(handle.pool, env.MIGRATIONS_DIR);
    const [existing] = await handle.db
      .select({ n: count() })
      .from(transactions);
    if ((existing?.n ?? 0) > 0) {
      logger.info("ledger already has rows; seed skipped");
      return;
    }
    await handle.db.transaction((tx) =>
      seedLedger(tx, systemCtx(), todayIn(env.APP_TIMEZONE)),
    );
    logger.info("seed data inserted");
  } finally {
    await handle.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
