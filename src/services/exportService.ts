import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { db, ensureSettingsInitialized, type ShopLedgerDB } from '../db/database';
import type { Sale, SaleItem } from '../types/domain';
import { formatDateDDMMYYYY, formatDateTimeDDMMYYYY, toLocalDateKey } from '../utils/date';
import { formatINR } from '../utils/money';
import { formatQty } from '../utils/quantity';
import { triggerFileDownload } from './backupService';

function inDateRange(isoOrDate: string, fromDate: string, toDate: string): boolean {
  const key = toLocalDateKey(isoOrDate);
  if (fromDate && key < fromDate) return false;
  if (toDate && key > toDate) return false;
  return true;
}

function escapeCsvCell(val: unknown): string {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function exportAccountantCSV(
  fromDate: string,
  toDate: string,
  database: ShopLedgerDB = db
): Promise<string> {
  const sales = (await database.sales.toArray()).filter((s) =>
    inDateRange(s.createdAt, fromDate, toDate)
  );

  const headers = [
    'Invoice No',
    'Date',
    'Status',
    'Customer',
    'Phone',
    'Subtotal (INR)',
    'Discount (INR)',
    'Tax (INR)',
    'Round Off (INR)',
    'Grand Total (INR)',
    'Paid (INR)',
    'Credit/Udhaar (INR)',
    'Payment Mode',
    'Cash (INR)',
    'UPI (INR)',
    'Card (INR)',
  ];

  const rows = sales.map((s) => [
    s.invoiceNumber,
    formatDateDDMMYYYY(s.createdAt),
    s.status.toUpperCase(),
    s.customerName,
    s.customerPhone,
    (s.subtotalPaise / 100).toFixed(2),
    (s.discountPaise / 100).toFixed(2),
    (s.taxTotalPaise / 100).toFixed(2),
    (s.roundOffPaise / 100).toFixed(2),
    (s.grandTotalPaise / 100).toFixed(2),
    (s.paidPaise / 100).toFixed(2),
    (s.creditPaise / 100).toFixed(2),
    s.paymentMethod.toUpperCase(),
    ((s.paymentBreakdown?.cashPaise ?? 0) / 100).toFixed(2),
    ((s.paymentBreakdown?.upiPaise ?? 0) / 100).toFixed(2),
    ((s.paymentBreakdown?.cardPaise ?? 0) / 100).toFixed(2),
  ]);

  const csvContent =
    [headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
  const filename = `sales-register-${fromDate || 'all'}-to-${toDate || 'all'}.csv`;
  triggerFileDownload(filename, csvContent, 'text/csv;charset=utf-8');
  return filename;
}

export async function exportAccountantExcel(
  fromDate: string,
  toDate: string,
  database: ShopLedgerDB = db
): Promise<string> {
  const [sales, saleItems, purchases, payments, expenses, inventory, customers] =
    await Promise.all([
      database.sales.toArray(),
      database.saleItems.toArray(),
      database.purchases.toArray(),
      database.customerPayments.toArray(),
      database.expenses.filter((e) => !e.isDeleted).toArray(),
      database.inventory.filter((i) => !i.isDeleted).toArray(),
      database.customers.filter((c) => !c.isDeleted).toArray(),
    ]);

  const filteredSales = sales.filter((s) => inDateRange(s.createdAt, fromDate, toDate));
  const saleIds = new Set(filteredSales.map((s) => s.id));
  const filteredItems = saleItems.filter((si) => saleIds.has(si.saleId));
  const filteredPurchases = purchases.filter((p) => inDateRange(p.purchaseDate, fromDate, toDate));
  const filteredPayments = payments.filter((p) => inDateRange(p.createdAt, fromDate, toDate));
  const filteredExpenses = expenses.filter((e) => inDateRange(e.expenseDate, fromDate, toDate));

  const wb = XLSX.utils.book_new();

  const salesRows = filteredSales.map((s) => ({
    'Invoice No': s.invoiceNumber,
    Date: formatDateDDMMYYYY(s.createdAt),
    Status: s.status.toUpperCase(),
    Customer: s.customerName,
    Phone: s.customerPhone,
    'Subtotal (INR)': s.subtotalPaise / 100,
    'Discount (INR)': s.discountPaise / 100,
    'Tax (INR)': s.taxTotalPaise / 100,
    'Grand Total (INR)': s.grandTotalPaise / 100,
    'Paid (INR)': s.paidPaise / 100,
    'Credit (INR)': s.creditPaise / 100,
    Mode: s.paymentMethod.toUpperCase(),
    'Cancel Reason': s.cancelReason || '',
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(salesRows), 'Sales');

  const itemRows = filteredItems.map((si) => ({
    'Sale ID': si.saleId,
    Item: si.itemName,
    SKU: si.sku,
    Qty: si.qtyMilliUnits / 1000,
    Unit: si.unit,
    'Rate (INR)': si.unitPricePaise / 100,
    'Tax %': si.taxPercent,
    'Tax (INR)': si.taxAmountPaise / 100,
    'Line Total (INR)': si.lineTotalPaise / 100,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(itemRows), 'SaleItems');

  const purchaseRows = filteredPurchases.map((p) => ({
    Date: formatDateDDMMYYYY(p.purchaseDate),
    Supplier: p.supplierName,
    'Invoice No': p.supplierInvoiceNo,
    'Items Count': p.items.length,
    'Total (INR)': p.totalPaise / 100,
    Notes: p.notes,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(purchaseRows), 'Purchases');

  const payRows = filteredPayments.map((p) => ({
    Date: formatDateDDMMYYYY(p.createdAt),
    Customer: p.customerName,
    Method: p.method.toUpperCase(),
    'Amount (INR)': p.amountPaise / 100,
    Notes: p.notes,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(payRows), 'CustomerPayments');

  const expRows = filteredExpenses.map((e) => ({
    Date: formatDateDDMMYYYY(e.expenseDate),
    Category: e.category,
    Title: e.title,
    'Amount (INR)': e.amountPaise / 100,
    Notes: e.notes,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(expRows), 'Expenses');

  const invRows = inventory.map((i) => ({
    Name: i.name,
    SKU: i.sku,
    Category: i.category,
    Stock: i.stockMilliUnits / 1000,
    Unit: i.unit,
    'Purchase Price (INR)': i.purchasePricePaise / 100,
    'Selling Price (INR)': i.sellingPricePaise / 100,
    'Tax %': i.taxPercent,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(invRows), 'Inventory');

  const custRows = customers.map((c) => ({
    Name: c.name,
    Phone: c.phone,
    GSTIN: c.gstin,
    'Outstanding Balance (INR)': c.balancePaise / 100,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(custRows), 'CustomerDues');

  const filename = `shop-ledger-accounts-${fromDate || 'all'}-to-${toDate || 'all'}.xlsx`;
  const buffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  triggerFileDownload(
    filename,
    buffer,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  return filename;
}

export async function exportRecordsPDF(
  fromDate: string,
  toDate: string,
  database: ShopLedgerDB = db
): Promise<string> {
  const [settings, sales, purchases, payments, expenses] = await Promise.all([
    ensureSettingsInitialized(database),
    database.sales.toArray(),
    database.purchases.toArray(),
    database.customerPayments.toArray(),
    database.expenses.filter((e) => !e.isDeleted).toArray(),
  ]);

  const fSales = sales.filter((s) => inDateRange(s.createdAt, fromDate, toDate));
  const fPurchases = purchases.filter((p) => inDateRange(p.purchaseDate, fromDate, toDate));
  const fPayments = payments.filter((p) => inDateRange(p.createdAt, fromDate, toDate));
  const fExpenses = expenses.filter((e) => inDateRange(e.expenseDate, fromDate, toDate));

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  doc.setFontSize(16);
  doc.text(settings.shopName, 14, 16);
  doc.setFontSize(9);
  doc.setTextColor(90);
  doc.text(
    `Full Business Record Report | Range: ${fromDate ? formatDateDDMMYYYY(fromDate) : 'Start'} to ${
      toDate ? formatDateDDMMYYYY(toDate) : 'Today'
    } | Generated: ${formatDateTimeDDMMYYYY(new Date())}`,
    14,
    22
  );
  if (settings.gstin) {
    doc.text(`GSTIN: ${settings.gstin} | Ph: ${settings.phone}`, 14, 27);
  }

  const completedSales = fSales.filter((s) => s.status === 'completed');
  const totalSalesPaise = completedSales.reduce((acc, s) => acc + s.grandTotalPaise, 0);
  const totalPurchasesPaise = fPurchases.reduce((acc, p) => acc + p.totalPaise, 0);
  const totalExpensesPaise = fExpenses.reduce((acc, e) => acc + e.amountPaise, 0);
  const totalPaymentsPaise = fPayments.reduce((acc, p) => acc + p.amountPaise, 0);

  autoTable(doc, {
    startY: 32,
    head: [['Summary Metric', 'Count', 'Amount']],
    body: [
      ['Completed Sales', String(completedSales.length), formatINR(totalSalesPaise)],
      ['Purchases (Stock-In)', String(fPurchases.length), formatINR(totalPurchasesPaise)],
      ['Customer Dues Collected', String(fPayments.length), formatINR(totalPaymentsPaise)],
      ['Expenses', String(fExpenses.length), formatINR(totalExpensesPaise)],
    ],
    theme: 'grid',
    headStyles: { fillColor: [30, 58, 138] },
  });

  const lastY1 = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 70;
  doc.setFontSize(11);
  doc.setTextColor(20);
  doc.text('Sales Register', 14, lastY1 + 8);

  autoTable(doc, {
    startY: lastY1 + 11,
    head: [['Invoice', 'Date', 'Customer', 'Mode', 'Status', 'Total', 'Credit']],
    body: fSales.map((s) => [
      s.invoiceNumber,
      formatDateDDMMYYYY(s.createdAt),
      s.customerName,
      s.paymentMethod.toUpperCase(),
      s.status.toUpperCase(),
      formatINR(s.grandTotalPaise),
      formatINR(s.creditPaise),
    ]),
    styles: { fontSize: 8 },
    headStyles: { fillColor: [30, 58, 138] },
  });

  if (fPurchases.length > 0) {
    const y2 = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 120;
    doc.text('Purchases', 14, y2 + 8);
    autoTable(doc, {
      startY: y2 + 11,
      head: [['Date', 'Supplier', 'Supplier Inv', 'Items', 'Total']],
      body: fPurchases.map((p) => [
        formatDateDDMMYYYY(p.purchaseDate),
        p.supplierName,
        p.supplierInvoiceNo,
        String(p.items.length),
        formatINR(p.totalPaise),
      ]),
      styles: { fontSize: 8 },
      headStyles: { fillColor: [15, 118, 110] },
    });
  }

  if (fExpenses.length > 0) {
    const y3 = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 160;
    doc.text('Expenses', 14, y3 + 8);
    autoTable(doc, {
      startY: y3 + 11,
      head: [['Date', 'Category', 'Title', 'Amount']],
      body: fExpenses.map((e) => [
        formatDateDDMMYYYY(e.expenseDate),
        e.category,
        e.title,
        formatINR(e.amountPaise),
      ]),
      styles: { fontSize: 8 },
      headStyles: { fillColor: [180, 83, 9] },
    });
  }

  const filename = `shop-ledger-report-${fromDate || 'all'}-to-${toDate || 'all'}.pdf`;
  doc.save(filename);
  return filename;
}

export async function exportSingleInvoicePDF(
  sale: Sale,
  items: SaleItem[],
  database: ShopLedgerDB = db
): Promise<void> {
  const settings = await ensureSettingsInitialized(database);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  doc.setFontSize(16);
  doc.text(settings.shopName, 14, 16);
  doc.setFontSize(9);
  doc.setTextColor(80);
  if (settings.address) doc.text(settings.address, 14, 22);
  doc.text(
    `${settings.phone ? `Ph: ${settings.phone}` : ''} ${settings.gstin ? `| GSTIN: ${settings.gstin}` : ''}`.trim(),
    14,
    27
  );

  doc.setTextColor(20);
  doc.setFontSize(12);
  doc.text(sale.status === 'cancelled' ? 'TAX INVOICE (CANCELLED)' : 'TAX INVOICE', 145, 16);
  doc.setFontSize(9);
  doc.text(`Invoice: ${sale.invoiceNumber}`, 145, 22);
  doc.text(`Date: ${formatDateTimeDDMMYYYY(sale.createdAt)}`, 145, 27);

  doc.line(14, 32, 196, 32);
  doc.text(`Bill To: ${sale.customerName}${sale.customerPhone ? ` (${sale.customerPhone})` : ''}`, 14, 38);
  doc.text(`Payment Mode: ${sale.paymentMethod.toUpperCase()}`, 145, 38);

  autoTable(doc, {
    startY: 43,
    head: [['#', 'Item', 'Qty', 'Rate', 'Tax %', 'Tax', 'Amount']],
    body: items.map((it, idx) => [
      String(idx + 1),
      it.itemName,
      formatQty(it.qtyMilliUnits, it.unit),
      formatINR(it.unitPricePaise),
      `${it.taxPercent}%`,
      formatINR(it.taxAmountPaise),
      formatINR(it.lineTotalPaise),
    ]),
    styles: { fontSize: 9 },
    headStyles: { fillColor: [30, 41, 59] },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 100;
  doc.setFontSize(10);
  doc.text(`Subtotal (Ex-Tax): ${formatINR(sale.subtotalPaise)}`, 132, finalY + 10);
  doc.text(`Tax (GST): ${formatINR(sale.taxTotalPaise)}`, 132, finalY + 16);
  doc.text(`Discount: -${formatINR(sale.discountPaise)}`, 132, finalY + 22);
  doc.text(`Round Off: ${formatINR(sale.roundOffPaise)}`, 132, finalY + 28);
  doc.setFontSize(12);
  doc.text(`Grand Total: ${formatINR(sale.grandTotalPaise)}`, 132, finalY + 36);
  doc.setFontSize(9);
  doc.text(`Paid: ${formatINR(sale.paidPaise)} | Balance/Credit: ${formatINR(sale.creditPaise)}`, 132, finalY + 42);

  if (settings.invoiceFooter) {
    doc.setTextColor(100);
    doc.text(settings.invoiceFooter, 14, finalY + 54, { maxWidth: 180 });
  }

  doc.save(`${sale.invoiceNumber}.pdf`);
}
