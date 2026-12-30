DROP VIEW IF EXISTS "inventory_summary";
--> statement-breakpoint
DROP VIEW IF EXISTS "inventory_movements";
--> statement-breakpoint
ALTER TABLE "transactions" ALTER COLUMN "total" SET DATA TYPE numeric(28, 2);
--> statement-breakpoint
CREATE VIEW inventory_movements AS
  SELECT product_id, occurred_on, 'buy'::text AS kind, id AS ref_id, quantity AS qty_in, total AS cost_in, 0 AS qty_out,
         0::numeric AS revenue, 0 AS sell_qty
    FROM transactions WHERE type = 'buy' AND voided_at IS NULL
  UNION ALL
  SELECT product_id, occurred_on, 'sell', id, 0, 0, quantity, total, quantity
    FROM transactions WHERE type = 'sell' AND voided_at IS NULL
  UNION ALL
  -- Once per conversion header, however many targets it has (D1).
  SELECT c.from_product_id, c.occurred_on, 'convert_out', c.id, 0, 0, c.from_qty, 0, 0
    FROM conversions c WHERE c.voided_at IS NULL
  UNION ALL
  SELECT l.to_product_id, c.occurred_on, 'convert_in', c.id, l.to_qty, l.cost_transferred, 0, 0, 0
    FROM conversion_lines l JOIN conversions c ON c.id = l.conversion_id WHERE c.voided_at IS NULL;
--> statement-breakpoint
CREATE VIEW inventory_summary AS
WITH agg AS (
  SELECT product_id, sum(qty_in) AS qty_in, sum(cost_in) AS cost_in, sum(qty_out) AS qty_out, sum(sell_qty) AS sell_qty,
         sum(revenue) AS revenue, sum(CASE WHEN kind = 'convert_out' THEN qty_out ELSE 0 END) AS conv_out_qty
    FROM inventory_movements GROUP BY product_id
)
SELECT p.id AS product_id, p.display_name AS name, coalesce(p.category, 'N/A') AS category,
  a.qty_in - a.qty_out AS in_stock,
  coalesce(a.cost_in / nullif(a.qty_in, 0), 0) AS avg_buy_cost,
  (a.qty_in - a.qty_out) * coalesce(a.cost_in / nullif(a.qty_in, 0), 0) AS inventory_value,
  a.sell_qty,
  coalesce(a.revenue / nullif(a.sell_qty, 0), 0) AS avg_sold_price,
  (coalesce(a.revenue / nullif(a.sell_qty, 0), 0) - coalesce(a.cost_in / nullif(a.qty_in, 0), 0)) * a.sell_qty AS total_profit,
  CASE WHEN a.sell_qty > 0 AND a.revenue > 0
       THEN (a.revenue / a.sell_qty - coalesce(a.cost_in / nullif(a.qty_in, 0), 0)) / (a.revenue / a.sell_qty)
       ELSE 0 END AS profit_margin
FROM agg a JOIN products p ON p.id = a.product_id
WHERE a.qty_in > 0 OR a.sell_qty > 0 OR a.conv_out_qty > 0;
