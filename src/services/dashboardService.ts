import { db, type ShopLedgerDB } from '../db/database';
import type { Customer, InventoryItem } from '../types/domain';
import { formatDateDDMMYYYY, toLocalDateKey } from '../utils/date';

export interface PeriodProfitPoint {
  label: string;
  key: string;
  salesPaise: number;
  grossProfitPaise: number;
  expensesPaise: number;
  netProfitPaise: number;
  billCount: number;
}

export interface TopCustomerStat {
  customerId: number;
  name: string;
  phone: string;
  billCount: number;
  totalSpentPaise: number;
}

export interface DashboardMetrics {
  todaySalesPaise: number;
  todayBillCount: number;
  todaySplit: {
    cashPaise: number;
    upiPaise: number;
    cardPaise: number;
    creditPaise: number;
  };
  todayCollection: {
    cashPaise: number;
    bankPaise: number;
    totalPaise: number;
  };
  totalCollectionsPaise: number;
  netPayableToSupplierPaise: number;
  netReceivableFromCustomerPaise: number;
  remainingBagsMilliUnits: number;
  soldBagsMilliUnits: number;
  bagSkuCount: number;
  todayExpensePaise: number;
  totalExpensePaise: number;
  todayProfitAfterExpensePaise: number;
  totalProfitAfterExpensePaise: number;
  weeklyCustomers: {
    newCustomersCount: number;
    repeatCustomersCount: number;
    top5: TopCustomerStat[];
  };
  weeklyHistory: PeriodProfitPoint[];
  monthlyHistory: PeriodProfitPoint[];
  lowStockItems: InventoryItem[];
  pendingDuesCustomers: Customer[];
  totalPendingDuesPaise: number;
}

export async function computeDashboardMetrics(
  database: ShopLedgerDB = db,
  now = new Date()
): Promise<DashboardMetrics> {
  const [allSales, allSaleItems, allPurchases, allCustomerPayments, allCustomers, allInventory, allExpenses] =
    await Promise.all([
      database.sales.toArray(),
      database.saleItems.toArray(),
      database.purchases.toArray(),
      database.customerPayments.toArray(),
      database.customers.filter((c) => !c.isDeleted).toArray(),
      database.inventory.filter((i) => !i.isDeleted).toArray(),
      database.expenses.filter((e) => !e.isDeleted).toArray(),
    ]);

  const completedSales = allSales.filter((s) => s.status === 'completed');
  const completedSaleIds = new Set(
    completedSales.map((s) => s.id).filter((id): id is number => typeof id === 'number')
  );
  const todayKey = toLocalDateKey(now);

  const computeGrossProfit = (s: (typeof completedSales)[number]) => {
    const netRevenueExTax = s.grandTotalPaise - s.taxTotalPaise;
    return netRevenueExTax - s.totalCostPaise;
  };

  // 4 & 7: Today's sales, collection (Cash + Bank), expenses & profit after expense
  let todaySalesPaise = 0;
  let todayBillCount = 0;
  let todayGrossProfitPaise = 0;
  const todaySplit = { cashPaise: 0, upiPaise: 0, cardPaise: 0, creditPaise: 0 };
  const todayCollection = { cashPaise: 0, bankPaise: 0, totalPaise: 0 };

  let totalCollectionsPaise = 0;
  let totalGrossProfitPaise = 0;

  for (const s of completedSales) {
    const gp = computeGrossProfit(s);
    totalGrossProfitPaise += gp;

    const saleCash = s.paymentBreakdown?.cashPaise ?? 0;
    const saleUpi = s.paymentBreakdown?.upiPaise ?? 0;
    const saleCard = s.paymentBreakdown?.cardPaise ?? 0;
    const saleCredit = s.paymentBreakdown?.creditPaise ?? 0;
    const collectedFromSale = Math.max(0, saleCash + saleUpi + saleCard);
    totalCollectionsPaise += collectedFromSale;

    if (toLocalDateKey(s.createdAt) === todayKey) {
      todaySalesPaise += s.grandTotalPaise;
      todayBillCount += 1;
      todayGrossProfitPaise += gp;
      todaySplit.cashPaise += saleCash;
      todaySplit.upiPaise += saleUpi;
      todaySplit.cardPaise += saleCard;
      todaySplit.creditPaise += saleCredit;

      todayCollection.cashPaise += saleCash;
      todayCollection.bankPaise += saleUpi + saleCard;
    }
  }

  for (const pm of allCustomerPayments) {
    const amt = Math.max(0, pm.amountPaise);
    totalCollectionsPaise += amt;
    if (toLocalDateKey(pm.createdAt) === todayKey) {
      if (pm.method === 'cash') {
        todayCollection.cashPaise += amt;
      } else {
        todayCollection.bankPaise += amt;
      }
    }
  }

  todayCollection.totalPaise = todayCollection.cashPaise + todayCollection.bankPaise;

  // 1: Net Payable to Supplier
  const netPayableToSupplierPaise = allPurchases.reduce((sum, p) => {
    const paid = typeof p.paidPaise === 'number' ? p.paidPaise : 0;
    return sum + Math.max(0, p.totalPaise - paid);
  }, 0);

  // 3: Remaining Bags after Sold
  const bagItems = allInventory.filter((i) => i.unit === 'bag');
  const remainingBagsMilliUnits = bagItems.reduce((sum, i) => sum + i.stockMilliUnits, 0);
  const bagItemIds = new Set(
    bagItems.map((i) => i.id).filter((id): id is number => typeof id === 'number')
  );
  const soldBagsMilliUnits = allSaleItems
    .filter((si) => completedSaleIds.has(si.saleId) && (si.unit === 'bag' || bagItemIds.has(si.itemId)))
    .reduce((sum, si) => sum + si.qtyMilliUnits, 0);

  // 6 & 7: Expenses & Profit after Expense
  let todayExpensePaise = 0;
  let totalExpensePaise = 0;
  for (const exp of allExpenses) {
    totalExpensePaise += exp.amountPaise;
    if (exp.expenseDate.slice(0, 10) === todayKey) {
      todayExpensePaise += exp.amountPaise;
    }
  }

  const todayProfitAfterExpensePaise = todayGrossProfitPaise - todayExpensePaise;
  const totalProfitAfterExpensePaise = totalGrossProfitPaise - totalExpensePaise;

  // Build 7-day map
  const weeklyMap = new Map<string, PeriodProfitPoint>();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = toLocalDateKey(d);
    weeklyMap.set(key, {
      label: formatDateDDMMYYYY(d).slice(0, 5),
      key,
      salesPaise: 0,
      grossProfitPaise: 0,
      expensesPaise: 0,
      netProfitPaise: 0,
      billCount: 0,
    });
  }

  // Build 6-month map
  const monthlyMap = new Map<string, PeriodProfitPoint>();
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    monthlyMap.set(key, {
      label: `${monthNames[d.getMonth()]} ${String(d.getFullYear()).slice(-2)}`,
      key,
      salesPaise: 0,
      grossProfitPaise: 0,
      expensesPaise: 0,
      netProfitPaise: 0,
      billCount: 0,
    });
  }

  for (const s of completedSales) {
    const dayKey = toLocalDateKey(s.createdAt);
    const monthKey = dayKey.slice(0, 7);
    const gp = computeGrossProfit(s);

    const wPoint = weeklyMap.get(dayKey);
    if (wPoint) {
      wPoint.salesPaise += s.grandTotalPaise;
      wPoint.grossProfitPaise += gp;
      wPoint.billCount += 1;
    }

    const mPoint = monthlyMap.get(monthKey);
    if (mPoint) {
      mPoint.salesPaise += s.grandTotalPaise;
      mPoint.grossProfitPaise += gp;
      mPoint.billCount += 1;
    }
  }

  for (const exp of allExpenses) {
    const expDateKey = exp.expenseDate.slice(0, 10);
    const expMonthKey = expDateKey.slice(0, 7);
    const wPoint = weeklyMap.get(expDateKey);
    if (wPoint) wPoint.expensesPaise += exp.amountPaise;
    const mPoint = monthlyMap.get(expMonthKey);
    if (mPoint) mPoint.expensesPaise += exp.amountPaise;
  }

  const weeklyHistory = Array.from(weeklyMap.values()).map((p) => ({
    ...p,
    netProfitPaise: p.grossProfitPaise - p.expensesPaise,
  }));

  const monthlyHistory = Array.from(monthlyMap.values()).map((p) => ({
    ...p,
    netProfitPaise: p.grossProfitPaise - p.expensesPaise,
  }));

  // Weekly customer activity (last 7 days)
  const sevenDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0, 0);
  const weekCustomerTotals = new Map<number, TopCustomerStat>();
  const lifetimeBillsPerCustomer = new Map<number, number>();

  for (const s of completedSales) {
    if (s.customerId !== null) {
      lifetimeBillsPerCustomer.set(
        s.customerId,
        (lifetimeBillsPerCustomer.get(s.customerId) ?? 0) + 1
      );
      if (new Date(s.createdAt) >= sevenDaysAgo) {
        const prev = weekCustomerTotals.get(s.customerId);
        if (prev) {
          prev.billCount += 1;
          prev.totalSpentPaise += s.grandTotalPaise;
        } else {
          weekCustomerTotals.set(s.customerId, {
            customerId: s.customerId,
            name: s.customerName,
            phone: s.customerPhone,
            billCount: 1,
            totalSpentPaise: s.grandTotalPaise,
          });
        }
      }
    }
  }

  const newCustomersCount = allCustomers.filter(
    (c) => new Date(c.createdAt) >= sevenDaysAgo
  ).length;

  let repeatCustomersCount = 0;
  for (const [custId] of weekCustomerTotals) {
    if ((lifetimeBillsPerCustomer.get(custId) ?? 0) > 1) {
      repeatCustomersCount += 1;
    }
  }

  const top5 = Array.from(weekCustomerTotals.values())
    .sort((a, b) => b.totalSpentPaise - a.totalSpentPaise)
    .slice(0, 5);

  const lowStockItems = allInventory
    .filter((i) => i.stockMilliUnits <= i.lowStockThresholdMilliUnits)
    .sort((a, b) => a.stockMilliUnits - b.stockMilliUnits);

  const pendingDuesCustomers = allCustomers
    .filter((c) => c.balancePaise > 0)
    .sort((a, b) => b.balancePaise - a.balancePaise);

  const totalPendingDuesPaise = pendingDuesCustomers.reduce(
    (sum, c) => sum + c.balancePaise,
    0
  );

  return {
    todaySalesPaise,
    todayBillCount,
    todaySplit,
    todayCollection,
    totalCollectionsPaise,
    netPayableToSupplierPaise,
    netReceivableFromCustomerPaise: totalPendingDuesPaise,
    remainingBagsMilliUnits,
    soldBagsMilliUnits,
    bagSkuCount: bagItems.length,
    todayExpensePaise,
    totalExpensePaise,
    todayProfitAfterExpensePaise,
    totalProfitAfterExpensePaise,
    weeklyCustomers: {
      newCustomersCount,
      repeatCustomersCount,
      top5,
    },
    weeklyHistory,
    monthlyHistory,
    lowStockItems,
    pendingDuesCustomers,
    totalPendingDuesPaise,
  };
}