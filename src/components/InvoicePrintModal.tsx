import { useState } from 'react';
import { Download, Printer, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { exportSingleInvoicePDF } from '../services/exportService';
import { formatDateTimeDDMMYYYY } from '../utils/date';
import { formatINR } from '../utils/money';
import { formatQty } from '../utils/quantity';

export function InvoicePrintModal() {
  const { printTarget, closePrintModal, settings } = useApp();
  const [layout, setLayout] = useState<'80mm' | '58mm' | 'a4'>(
    printTarget?.layout ?? settings.defaultThermalWidth
  );

  if (!printTarget) return null;
  const { sale, items } = printTarget;
  const activeLayout = layout || settings.defaultThermalWidth;
  const isThermal = activeLayout !== 'a4';

  const cgstPaise = Math.floor(sale.taxTotalPaise / 2);
  const sgstPaise = sale.taxTotalPaise - cgstPaise;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-3 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full max-h-[92vh] flex flex-col">
        {/* Toolbar */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 bg-slate-50 rounded-t-2xl">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-slate-800">
              Invoice {sale.invoiceNumber}
            </span>
            <div className="flex rounded-lg bg-slate-200 p-0.5 text-xs font-medium">
              {(['80mm', '58mm', 'a4'] as const).map((mode) => (
                <button
                  key={mode}
                  onClick={() => setLayout(mode)}
                  className={`px-2.5 py-1 rounded-md uppercase transition ${
                    activeLayout === mode ? 'bg-white text-blue-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => exportSingleInvoicePDF(sale, items)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 bg-white text-slate-700 rounded-lg text-xs font-medium hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5" />
              Save PDF
            </button>
            <button
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-blue-800 text-white rounded-lg text-xs font-semibold hover:bg-blue-900"
            >
              <Printer className="w-3.5 h-3.5" />
              Print ({activeLayout.toUpperCase()})
            </button>
            <button
              onClick={closePrintModal}
              className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Preview Body */}
        <div className="p-6 overflow-y-auto bg-slate-100 flex justify-center">
          <div
            id="print-invoice-root"
            className={`bg-white text-slate-900 shadow-sm border border-slate-200 layout-${activeLayout} ${
              activeLayout === 'a4'
                ? 'w-[190mm] p-8 text-sm'
                : activeLayout === '80mm'
                ? 'w-[80mm] p-3 text-xs font-mono'
                : 'w-[58mm] p-2 text-[11px] font-mono'
            }`}
          >
            {/* Header */}
            <div className={isThermal ? 'text-center space-y-0.5 pb-2 border-b border-dashed border-slate-400' : 'flex justify-between items-start pb-4 border-b border-slate-300'}>
              <div className={isThermal ? '' : 'space-y-1'}>
                {settings.logoDataUrl && (
                  <img
                    src={settings.logoDataUrl}
                    alt="Shop logo"
                    className={isThermal ? 'h-10 mx-auto object-contain mb-1' : 'h-12 object-contain mb-1'}
                  />
                )}
                <div className={isThermal ? 'font-bold text-sm uppercase' : 'font-bold text-xl text-slate-900'}>
                  {settings.shopName}
                </div>
                {settings.tagline && (
                  <div className="text-[11px] text-slate-600">{settings.tagline}</div>
                )}
                {settings.address && <div className="text-[11px] text-slate-700">{settings.address}</div>}
                <div className="text-[11px] text-slate-700">
                  {settings.phone && <span>Ph: {settings.phone}</span>}
                  {settings.phone && settings.gstin && <span> | </span>}
                  {settings.gstin && <span>GSTIN: {settings.gstin}</span>}
                </div>
              </div>

              <div className={isThermal ? 'pt-1' : 'text-right space-y-0.5'}>
                <div className="font-bold uppercase">
                  {sale.status === 'cancelled' ? 'CANCELLED BILL' : settings.gstin ? 'TAX INVOICE' : 'BILL / RECEIPT'}
                </div>
                <div>No: {sale.invoiceNumber}</div>
                <div>Date: {formatDateTimeDDMMYYYY(sale.createdAt)}</div>
              </div>
            </div>

            {/* Customer info */}
            <div className="py-2 border-b border-dashed border-slate-300 flex justify-between flex-wrap gap-1">
              <div>
                <span className="font-semibold">Customer: </span>
                {sale.customerName}
                {sale.customerPhone ? ` (${sale.customerPhone})` : ''}
              </div>
              <div>
                <span className="font-semibold">Pay: </span>
                {sale.paymentMethod.toUpperCase()}
              </div>
            </div>

            {/* Items */}
            <table className="w-full my-2 border-collapse">
              <thead>
                <tr className="border-b border-slate-400 text-left">
                  <th className="py-1">Item</th>
                  <th className="py-1 text-right">Qty</th>
                  {!isThermal && <th className="py-1 text-right">Rate</th>}
                  {!isThermal && <th className="py-1 text-right">Tax</th>}
                  <th className="py-1 text-right">Amt</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it, idx) => (
                  <tr key={idx} className="border-b border-dotted border-slate-200">
                    <td className="py-1 pr-1">
                      <div className="font-medium leading-tight">{it.itemName}</div>
                      {isThermal && (
                        <div className="text-[10px] text-slate-500">
                          {formatINR(it.unitPricePaise)} {it.taxPercent > 0 ? `(GST ${it.taxPercent}%)` : ''}
                        </div>
                      )}
                    </td>
                    <td className="py-1 text-right whitespace-nowrap">
                      {formatQty(it.qtyMilliUnits, it.unit)}
                    </td>
                    {!isThermal && (
                      <td className="py-1 text-right whitespace-nowrap">
                        {formatINR(it.unitPricePaise)}
                      </td>
                    )}
                    {!isThermal && (
                      <td className="py-1 text-right whitespace-nowrap">
                        {it.taxPercent}% ({formatINR(it.taxAmountPaise)})
                      </td>
                    )}
                    <td className="py-1 text-right font-medium whitespace-nowrap">
                      {formatINR(it.lineTotalPaise)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Totals */}
            <div className="border-t border-dashed border-slate-400 pt-2 space-y-1">
              <div className="flex justify-between">
                <span>Subtotal (Ex-Tax)</span>
                <span>{formatINR(sale.subtotalPaise)}</span>
              </div>
              {sale.taxTotalPaise > 0 && (
                <>
                  <div className="flex justify-between text-slate-600">
                    <span>CGST</span>
                    <span>{formatINR(cgstPaise)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>SGST</span>
                    <span>{formatINR(sgstPaise)}</span>
                  </div>
                </>
              )}
              {sale.discountPaise > 0 && (
                <div className="flex justify-between">
                  <span>Discount</span>
                  <span>-{formatINR(sale.discountPaise)}</span>
                </div>
              )}
              {sale.roundOffPaise !== 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Round Off</span>
                  <span>{formatINR(sale.roundOffPaise)}</span>
                </div>
              )}
              <div className="flex justify-between font-bold text-base border-t border-slate-400 pt-1">
                <span>GRAND TOTAL</span>
                <span>{formatINR(sale.grandTotalPaise)}</span>
              </div>
              <div className="flex justify-between text-[11px] pt-1">
                <span>Paid: {formatINR(sale.paidPaise)}</span>
                <span>Udhaar/Credit: {formatINR(sale.creditPaise)}</span>
              </div>
            </div>

            {sale.status === 'cancelled' && (
              <div className="mt-2 p-1.5 border border-red-400 text-red-700 text-center font-bold">
                CANCELLED: {sale.cancelReason}
              </div>
            )}

            {settings.invoiceFooter && (
              <div className="mt-3 pt-2 border-t border-dashed border-slate-300 text-center text-[10px] text-slate-600">
                {settings.invoiceFooter}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
