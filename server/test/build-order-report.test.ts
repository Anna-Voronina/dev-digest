import { expect, it } from 'vitest';
import type { IDatabase } from '../src/demo/order-report/find-orders.js';
import { buildOrderReport } from '../src/demo/order-report/index.js';

it("adds up the customer's orders and lists their products", async () => {
  const database: IDatabase = {
    async query<TRow>(sql: string) {
      const rows = sql.includes('order_products')
        ? [{ name: 'Notebook' }]
        : [
            { id: 'order-1', total: 10 },
            { id: 'order-2', total: 30 },
          ];

      return rows as TRow[];
    },
  };

  const report = await buildOrderReport(database, 'customer@example.com');

  expect(report.total).toBe(40);
  expect(report.average).toBe(20);
  expect(report.orders[0]).toEqual({ id: 'order-1', productNames: ['Notebook'] });
});
