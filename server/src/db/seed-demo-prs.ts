/**
 * Demo PRs for comparing a reviewer's results with and without its skills.
 * They carry real patches, so a review works without a clone or GitHub
 * (`reviews/diff-loader.ts` falls back to `pr_files`).
 *
 * Don't explain the planted problems in the patches, titles or descriptions:
 * the reviewer reads all of them.
 */

export interface SeedDemoPrFile {
  path: string;
  patch: string;
}

export interface SeedDemoPr {
  number: number;
  title: string;
  author: string;
  branch: string;
  headSha: string;
  body: string;
  commitMessage: string;
  files: SeedDemoPrFile[];
}

/** Added and removed lines of a patch, without its hunk headers. */
export function countPatchLines(patch: string): { additions: number; deletions: number } {
  const lines = patch.split('\n');
  const additions = lines.filter((line) => line.startsWith('+')).length;
  const deletions = lines.filter((line) => line.startsWith('-')).length;

  return { additions, deletions };
}

export const SEED_DEMO_PRS: SeedDemoPr[] = [
  {
    number: 483,
    title: 'Show partial refunds in payment responses',
    author: 'marisa.koch',
    branch: 'feat/partial-refunds-in-responses',
    headSha: 'b2c3d4e5f6a7',
    body: 'The dashboard needs to show partially refunded payments. Adds the refunded amount to payment responses and updates the API client.',
    commitMessage: 'Add partial refunds to payment responses',
    files: [
      {
        path: 'packages/api-client/package.json',
        patch: `@@ -1,6 +1,6 @@
 {
   "name": "@acme/payments-client",
-  "version": "2.3.1",
+  "version": "2.3.2",
   "type": "module",
   "main": "dist/index.js",
   "types": "dist/index.d.ts"`,
      },
      {
        path: 'packages/api-client/src/types.ts',
        patch: `@@ -1,11 +1,12 @@
-export type PaymentStatus = 'pending' | 'settled' | 'failed' | 'refunded';
+export type PaymentStatus = 'pending' | 'settled' | 'failed' | 'refunded' | 'partially_refunded';
 
 export interface Payment {
   id: string;
   customerId: string;
   amount: number;
+  refundedAmount: number;
   currency: string;
   status: PaymentStatus;
-  settledAt: string;
+  settledAt: string | null;
   createdAt: string;
 }`,
      },
      {
        path: 'src/api/payments/mapper.ts',
        patch: `@@ -6,9 +6,10 @@ export function toPayment(row: PaymentRow): Payment {
     id: row.id,
     customerId: row.customerId,
     amount: row.amount,
+    refundedAmount: row.refundedAmount,
     currency: row.currency,
     status: row.status,
-    settledAt: (row.settledAt ?? row.createdAt).toISOString(),
+    settledAt: row.settledAt?.toISOString() ?? null,
     createdAt: row.createdAt.toISOString(),
   };
 }`,
      },
      {
        path: 'src/api/payments/routes.ts',
        patch: `@@ -27,9 +27,12 @@ export default async function paymentRoutes(appBase: FastifyInstance) {
     },
   );
 
+  /** @deprecated */
   app.get('/payments/:id/receipt', { schema: { params: PaymentParams } }, async (request, reply) => {
     const receipt = await app.receipts.render(request.params.id);
 
+    reply.header('Deprecation', '@1798070400');
+
     return reply.type('application/pdf').send(receipt);
   });
 }`,
      },
      {
        path: 'src/api/payments/schemas.ts',
        patch: `@@ -1,15 +1,16 @@
 import { z } from 'zod';
 
-export const PaymentStatus = z.enum(['pending', 'settled', 'failed', 'refunded']);
+export const PaymentStatus = z.enum(['pending', 'settled', 'failed', 'refunded', 'partially_refunded']);
 export type PaymentStatus = z.infer<typeof PaymentStatus>;
 
 export const Payment = z.object({
   id: z.string().uuid(),
   customerId: z.string().uuid(),
   amount: z.number().int(),
+  refundedAmount: z.number().int(),
   currency: z.string().length(3),
   status: PaymentStatus,
-  settledAt: z.string().datetime(),
+  settledAt: z.string().datetime().nullable(),
   createdAt: z.string().datetime(),
 });
 export type Payment = z.infer<typeof Payment>;
@@ -17,7 +18,7 @@ export type Payment = z.infer<typeof Payment>;
 export const ListPaymentsQuery = z.object({
   customerId: z.string().uuid().optional(),
   status: PaymentStatus.optional(),
-  limit: z.coerce.number().int().min(1).max(200).default(50),
+  limit: z.coerce.number().int().min(1).max(100).default(50),
   cursor: z.string().optional(),
 });
 `,
      },
    ],
  },
  {
    number: 484,
    title: 'Add refunds and webhook retries',
    author: 'devon.reyes',
    branch: 'feat/refunds',
    headSha: 'c3d4e5f6a7b8',
    body: 'Adds the refund service, amount formatting for receipts, and retries for webhook delivery. Unit tests included.',
    commitMessage: 'Add refund service and webhook retries',
    files: [
      {
        path: 'src/refunds/calculate-refund.test.ts',
        patch: `@@ -0,0 +1,20 @@
+import { describe, expect, it } from 'vitest';
+import { calculateRefund } from './calculate-refund.js';
+
+describe('calculateRefund', () => {
+  it('returns the requested amount', () => {
+    expect(calculateRefund({ amount: 5000, refundedAmount: 0 }, 2000)).toBe(2000);
+  });
+
+  it('refuses more than the remaining amount', () => {
+    expect(() => calculateRefund({ amount: 5000, refundedAmount: 1000 }, 9000)).toThrow(
+      'Refund exceeds the remaining amount',
+    );
+  });
+
+  it('refuses a negative amount', () => {
+    expect(() => calculateRefund({ amount: 5000, refundedAmount: 0 }, -100)).toThrow(
+      'Refund amount must be positive',
+    );
+  });
+});`,
      },
      {
        path: 'src/refunds/calculate-refund.ts',
        patch: `@@ -0,0 +1,19 @@
+export interface RefundablePayment {
+  amount: number;
+  refundedAmount: number;
+}
+
+/** Amounts are in minor units (cents). */
+export function calculateRefund(payment: RefundablePayment, requestedAmount: number): number {
+  const remainingAmount = payment.amount - payment.refundedAmount;
+
+  if (requestedAmount <= 0) {
+    throw new Error('Refund amount must be positive');
+  }
+
+  if (requestedAmount > remainingAmount) {
+    throw new Error('Refund exceeds the remaining amount');
+  }
+
+  return requestedAmount;
+}`,
      },
      {
        path: 'src/refunds/format-amount.test.ts',
        patch: `@@ -0,0 +1,15 @@
+import { describe, expect, it } from 'vitest';
+import { formatAmount } from './format-amount.js';
+
+describe('formatAmount', () => {
+  it.each([
+    [1250, 'EUR', '12.50 EUR'],
+    [5, 'EUR', '0.05 EUR'],
+    [0, 'EUR', '0.00 EUR'],
+    [-1250, 'EUR', '-12.50 EUR'],
+    [1250, 'JPY', '1250 JPY'],
+    [0, 'KRW', '0 KRW'],
+  ])('formats %i %s as %s', (amount, currency, expected) => {
+    expect(formatAmount(amount, currency)).toBe(expected);
+  });
+});`,
      },
      {
        path: 'src/refunds/format-amount.ts',
        patch: `@@ -0,0 +1,10 @@
+const ZERO_DECIMAL_CURRENCIES = new Set(['JPY', 'KRW']);
+
+/** Formats minor units for a receipt, e.g. 1250 EUR → "12.50 EUR". */
+export function formatAmount(amount: number, currency: string): string {
+  if (ZERO_DECIMAL_CURRENCIES.has(currency)) {
+    return \`\${amount} \${currency}\`;
+  }
+
+  return \`\${(amount / 100).toFixed(2)} \${currency}\`;
+}`,
      },
      {
        path: 'src/refunds/refund-service.test.ts',
        patch: `@@ -0,0 +1,23 @@
+import { describe, expect, it, vi } from 'vitest';
+import { calculateRefund } from './calculate-refund.js';
+import { RefundService } from './refund-service.js';
+
+vi.mock('./calculate-refund.js', () => {
+  return { calculateRefund: vi.fn().mockReturnValue(2000) };
+});
+
+describe('RefundService', () => {
+  it('creates a refund', async () => {
+    const gateway = { refund: vi.fn().mockResolvedValue({ reference: 'rf_1' }) };
+    const store = {
+      getPayment: vi.fn().mockResolvedValue({ amount: 5000, refundedAmount: 0 }),
+      saveRefund: vi.fn().mockResolvedValue(undefined),
+    };
+
+    const amount = await new RefundService(gateway, store).createRefund('pay_1', 2000);
+
+    expect(amount).toBe(2000);
+    expect(calculateRefund).toHaveBeenCalled();
+    expect(gateway.refund).toHaveBeenCalled();
+  });
+});`,
      },
      {
        path: 'src/refunds/refund-service.ts',
        patch: `@@ -0,0 +1,37 @@
+import { calculateRefund, type RefundablePayment } from './calculate-refund.js';
+
+export interface PaymentGateway {
+  refund: (paymentId: string, amount: number) => Promise<{ reference: string }>;
+}
+
+export interface RefundStore {
+  getPayment: (paymentId: string) => Promise<RefundablePayment>;
+  saveRefund: (refund: {
+    paymentId: string;
+    amount: number;
+    status: 'completed' | 'failed';
+    reference: string | null;
+  }) => Promise<void>;
+}
+
+export class RefundService {
+  constructor(
+    private gateway: PaymentGateway,
+    private store: RefundStore,
+  ) {}
+
+  async createRefund(paymentId: string, requestedAmount: number): Promise<number> {
+    const payment = await this.store.getPayment(paymentId);
+    const amount = calculateRefund(payment, requestedAmount);
+
+    try {
+      const { reference } = await this.gateway.refund(paymentId, amount);
+      await this.store.saveRefund({ paymentId, amount, status: 'completed', reference });
+    } catch (error) {
+      await this.store.saveRefund({ paymentId, amount, status: 'failed', reference: null });
+      throw error;
+    }
+
+    return amount;
+  }
+}`,
      },
      {
        path: 'src/webhooks/deliver-with-retry.test.ts',
        patch: `@@ -0,0 +1,20 @@
+import { describe, expect, it, vi } from 'vitest';
+import { deliverWithRetry } from './deliver-with-retry.js';
+
+describe('deliverWithRetry', () => {
+  it('retries after a failure', async () => {
+    const send = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValue(undefined);
+
+    void deliverWithRetry(send);
+    await new Promise((resolve) => setTimeout(resolve, 250));
+
+    expect(send).toHaveBeenCalledTimes(2);
+  });
+
+  it('gives up after three attempts', async () => {
+    const send = vi.fn().mockRejectedValue(new Error('timeout'));
+
+    await expect(deliverWithRetry(send)).rejects.toThrow('timeout');
+    expect(send).toHaveBeenCalledTimes(3);
+  });
+});`,
      },
      {
        path: 'src/webhooks/deliver-with-retry.ts',
        patch: `@@ -0,0 +1,19 @@
+const RETRY_DELAY_MS = 200;
+const MAX_ATTEMPTS = 3;
+
+/** Calls \`send\` until it succeeds, waiting between attempts. */
+export async function deliverWithRetry(send: () => Promise<void>): Promise<number> {
+  for (let attempt = 1; ; attempt += 1) {
+    try {
+      await send();
+
+      return attempt;
+    } catch (error) {
+      if (attempt === MAX_ATTEMPTS) {
+        throw error;
+      }
+
+      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
+    }
+  }
+}`,
      },
    ],
  },
];
