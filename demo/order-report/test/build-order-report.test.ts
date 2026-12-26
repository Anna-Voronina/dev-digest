import assert from "node:assert/strict";
import { test } from "node:test";
import { buildOrderReport } from "../src/index.ts";
import type { IDatabase } from "../src/find-orders.ts";

test("adds up the customer's orders and lists their products", async () => {
  const database: IDatabase = {
    async query<TRow>(sql: string) {
      const rows = sql.includes("order_products")
        ? [{ name: "Notebook" }]
        : [
            { id: "order-1", total: 10 },
            { id: "order-2", total: 30 },
          ];

      return rows as TRow[];
    },
  };

  const report = await buildOrderReport(database, "customer@example.com");

  assert.equal(report.total, 40);
  assert.equal(report.average, 20);
  assert.deepEqual(report.orders[0], { id: "order-1", productNames: ["Notebook"] });
});
