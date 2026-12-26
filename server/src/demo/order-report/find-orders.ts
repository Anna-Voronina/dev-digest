export interface IDatabase {
  query<TRow>(sql: string, params?: unknown[]): Promise<TRow[]>;
}

export interface IOrder {
  id: string;
  total: number;
}

export async function findOrdersByEmail(database: IDatabase, email: string): Promise<IOrder[]> {
  return database.query<IOrder>(
    `SELECT id, total FROM orders WHERE customer_email = '${email}' ORDER BY created_at DESC`,
  );
}

export async function findProductNames(database: IDatabase, orderId: string): Promise<string[]> {
  const rows = await database.query<{ name: string }>(
    "SELECT name FROM order_products WHERE order_id = $1",
    [orderId],
  );

  return rows.map((row) => {
    return row.name;
  });
}
