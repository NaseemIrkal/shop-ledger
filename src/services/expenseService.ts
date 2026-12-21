import { db, type ShopLedgerDB } from '../db/database';
import { withWriteLock } from '../db/lock';
import type { Expense, ExpenseCategory, UserRole } from '../types/domain';
import { requireNonEmpty } from '../utils/validation';
import { appendAuditLog } from './auditService';

export interface ExpenseInput {
  category: ExpenseCategory;
  title: string;
  amountPaise: number;
  expenseDate: string; // YYYY-MM-DD
  notes: string;
}

export async function createExpense(
  input: ExpenseInput,
  actor: UserRole,
  database: ShopLedgerDB = db
): Promise<Expense> {
  const title = requireNonEmpty(input.title, 'Expense title', 120);
  if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
    throw new Error('Expense amount must be greater than zero');
  }

  return withWriteLock(() =>
    database.transaction('rw', [database.expenses, database.auditLogs], async () => {
      const now = new Date().toISOString();
      const expense: Expense = {
        category: input.category,
        title,
        amountPaise: input.amountPaise,
        expenseDate: input.expenseDate || now.slice(0, 10),
        notes: (input.notes || '').trim().slice(0, 250),
        isDeleted: false,
        createdBy: actor,
        createdAt: now,
      };
      const id = await database.expenses.add(expense);
      expense.id = id;

      await appendAuditLog(database, {
        actor,
        action: 'CREATE',
        entityType: 'expense',
        entityId: String(id),
        summary: `Recorded expense "${title}" (${input.category}) ₹${(input.amountPaise / 100).toFixed(2)}`,
      });

      return expense;
    })
  );
}

export async function softDeleteExpense(
  id: number,
  actor: UserRole,
  database: ShopLedgerDB = db
): Promise<void> {
  if (actor !== 'owner') {
    throw new Error('Only Owner can delete expenses');
  }

  return withWriteLock(() =>
    database.transaction('rw', [database.expenses, database.auditLogs], async () => {
      const existing = await database.expenses.get(id);
      if (!existing || existing.isDeleted) throw new Error('Expense not found');

      await database.expenses.update(id, { isDeleted: true });
      await appendAuditLog(database, {
        actor,
        action: 'SOFT_DELETE',
        entityType: 'expense',
        entityId: String(id),
        summary: `Deleted expense "${existing.title}"`,
      });
    })
  );
}
