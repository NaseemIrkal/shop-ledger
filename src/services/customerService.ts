import { db, type ShopLedgerDB } from '../db/database';
import { withWriteLock } from '../db/lock';
import type { Customer, CustomerPayment, Sale, UserRole } from '../types/domain';
import { requireNonEmpty, validateGSTIN, validatePhone } from '../utils/validation';
import { appendAuditLog } from './auditService';

export interface CustomerInput {
  name: string;
  phone: string;
  address: string;
  gstin: string;
  notes: string;
}

function validateCustomerInput(input: CustomerInput): CustomerInput {
  return {
    name: requireNonEmpty(input.name, 'Customer name', 120),
    phone: validatePhone(input.phone, true),
    address: (input.address || '').trim().slice(0, 250),
    gstin: validateGSTIN(input.gstin || ''),
    notes: (input.notes || '').trim().slice(0, 300),
  };
}

export async function createCustomer(
  rawInput: CustomerInput,
  actor: UserRole,
  database: ShopLedgerDB = db
): Promise<Customer> {
  const input = validateCustomerInput(rawInput);

  return withWriteLock(() =>
    database.transaction('rw', [database.customers, database.auditLogs], async () => {
      const dup = await database.customers
        .where('phone')
        .equals(input.phone)
        .filter((c) => !c.isDeleted)
        .first();
      if (dup) {
        throw new Error(`Customer "${dup.name}" already uses phone ${input.phone}`);
      }

      const now = new Date().toISOString();
      const customer: Customer = {
        ...input,
        balancePaise: 0,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      };
      const id = await database.customers.add(customer);
      customer.id = id;

      await appendAuditLog(database, {
        actor,
        action: 'CREATE',
        entityType: 'customer',
        entityId: String(id),
        summary: `Added customer "${customer.name}" (${customer.phone})`,
      });

      return customer;
    })
  );
}

export async function updateCustomer(
  id: number,
  rawInput: CustomerInput,
  actor: UserRole,
  database: ShopLedgerDB = db
): Promise<Customer> {
  const input = validateCustomerInput(rawInput);

  return withWriteLock(() =>
    database.transaction('rw', [database.customers, database.auditLogs], async () => {
      const existing = await database.customers.get(id);
      if (!existing || existing.isDeleted) throw new Error('Customer not found');

      const dup = await database.customers
        .where('phone')
        .equals(input.phone)
        .filter((c) => !c.isDeleted && c.id !== id)
        .first();
      if (dup) {
        throw new Error(`Another customer ("${dup.name}") already uses phone ${input.phone}`);
      }

      const updated: Customer = {
        ...existing,
        ...input,
        updatedAt: new Date().toISOString(),
      };
      await database.customers.put(updated);

      await appendAuditLog(database, {
        actor,
        action: 'UPDATE',
        entityType: 'customer',
        entityId: String(id),
        summary: `Updated customer "${updated.name}"`,
      });

      return updated;
    })
  );
}

export async function softDeleteCustomer(
  id: number,
  actor: UserRole,
  database: ShopLedgerDB = db
): Promise<void> {
  if (actor !== 'owner') {
    throw new Error('Only Owner can delete customers');
  }

  return withWriteLock(() =>
    database.transaction('rw', [database.customers, database.auditLogs], async () => {
      const existing = await database.customers.get(id);
      if (!existing || existing.isDeleted) throw new Error('Customer not found');
      if (existing.balancePaise !== 0) {
        throw new Error(
          'Cannot delete customer with pending due balance. Settle dues first.'
        );
      }

      await database.customers.update(id, {
        isDeleted: true,
        updatedAt: new Date().toISOString(),
      });

      await appendAuditLog(database, {
        actor,
        action: 'SOFT_DELETE',
        entityType: 'customer',
        entityId: String(id),
        summary: `Soft-deleted customer "${existing.name}"`,
      });
    })
  );
}

export interface RecordPaymentInput {
  customerId: number;
  amountPaise: number;
  method: 'cash' | 'upi' | 'card';
  notes: string;
}

export async function recordCustomerPayment(
  input: RecordPaymentInput,
  actor: UserRole,
  database: ShopLedgerDB = db
): Promise<CustomerPayment> {
  if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
    throw new Error('Payment amount must be greater than zero');
  }

  return withWriteLock(() =>
    database.transaction(
      'rw',
      [database.customers, database.customerPayments, database.auditLogs],
      async () => {
        const customer = await database.customers.get(input.customerId);
        if (!customer || customer.isDeleted) {
          throw new Error('Customer not found');
        }
        if (input.amountPaise > customer.balancePaise) {
          throw new Error(
            `Payment exceeds customer due balance (due: ₹${(customer.balancePaise / 100).toFixed(2)})`
          );
        }

        const now = new Date().toISOString();
        const payment: CustomerPayment = {
          customerId: customer.id!,
          customerName: customer.name,
          amountPaise: input.amountPaise,
          method: input.method,
          notes: (input.notes || '').trim().slice(0, 200),
          createdBy: actor,
          createdAt: now,
        };
        const paymentId = await database.customerPayments.add(payment);
        payment.id = paymentId;

        await database.customers.update(customer.id!, {
          balancePaise: customer.balancePaise - input.amountPaise,
          updatedAt: now,
        });

        await appendAuditLog(database, {
          actor,
          action: 'PAYMENT',
          entityType: 'customer_payment',
          entityId: String(paymentId),
          summary: `Received ₹${(input.amountPaise / 100).toFixed(2)} (${input.method.toUpperCase()}) from ${customer.name}`,
        });

        return payment;
      }
    )
  );
}

export interface LedgerEntry {
  id: string;
  date: string;
  kind: 'bill' | 'payment' | 'bill_cancelled';
  reference: string;
  description: string;
  debitPaise: number; // increases customer due
  creditPaise: number; // reduces customer due
  runningBalancePaise: number;
  rawSale?: Sale;
  rawPayment?: CustomerPayment;
}

export async function getCustomerLedger(
  customerId: number,
  database: ShopLedgerDB = db
): Promise<LedgerEntry[]> {
  const [sales, payments] = await Promise.all([
    database.sales.where('customerId').equals(customerId).toArray(),
    database.customerPayments.where('customerId').equals(customerId).toArray(),
  ]);

  type RawEvent = {
    sortDate: string;
    id: string;
    kind: LedgerEntry['kind'];
    reference: string;
    description: string;
    debitPaise: number;
    creditPaise: number;
    rawSale?: Sale;
    rawPayment?: CustomerPayment;
  };

  const events: RawEvent[] = [];

  for (const s of sales) {
    if (s.status === 'cancelled') {
      events.push({
        sortDate: s.createdAt,
        id: `sale-${s.id}`,
        kind: 'bill_cancelled',
        reference: s.invoiceNumber,
        description: `Cancelled Bill (${s.cancelReason || 'Cancelled'})`,
        debitPaise: 0,
        creditPaise: 0,
        rawSale: s,
      });
    } else {
      events.push({
        sortDate: s.createdAt,
        id: `sale-${s.id}`,
        kind: 'bill',
        reference: s.invoiceNumber,
        description: `Bill (${s.paymentMethod.toUpperCase()}) — Total ₹${(s.grandTotalPaise / 100).toFixed(2)}, Paid ₹${(s.paidPaise / 100).toFixed(2)}`,
        debitPaise: s.creditPaise,
        creditPaise: 0,
        rawSale: s,
      });
    }
  }

  for (const p of payments) {
    events.push({
      sortDate: p.createdAt,
      id: `pay-${p.id}`,
      kind: 'payment',
      reference: `PAY-${p.id}`,
      description: `Due Payment (${p.method.toUpperCase()})${p.notes ? ` - ${p.notes}` : ''}`,
      debitPaise: 0,
      creditPaise: p.amountPaise,
      rawPayment: p,
    });
  }

  events.sort((a, b) => a.sortDate.localeCompare(b.sortDate));

  let running = 0;
  return events.map((ev) => {
    running += ev.debitPaise - ev.creditPaise;
    return {
      id: ev.id,
      date: ev.sortDate,
      kind: ev.kind,
      reference: ev.reference,
      description: ev.description,
      debitPaise: ev.debitPaise,
      creditPaise: ev.creditPaise,
      runningBalancePaise: running,
      rawSale: ev.rawSale,
      rawPayment: ev.rawPayment,
    };
  });
}
