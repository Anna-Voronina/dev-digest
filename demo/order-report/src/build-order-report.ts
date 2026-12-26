import { findOrdersByEmail, findProductNames, type IDatabase } from "./find-orders.ts";

export interface IOrderReport {
  total: number;
  average: number;
  orders: { id: string; productNames: string[] }[];
}

export async function buildOrderReport(database: IDatabase, email: string): Promise<IOrderReport> {
  const orders = await findOrdersByEmail(database, email);
  const reportOrders: IOrderReport["orders"] = [];
  let total = 0;

  for (const order of orders) {
    const productNames = await findProductNames(database, order.id);

    total += order.total;
    reportOrders.push({ id: order.id, productNames });
  }

  return { total, average: total / orders.length, orders: reportOrders };
}
