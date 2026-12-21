import { useEffect, useState } from 'react';
import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  Title,
  Tooltip,
} from 'chart.js';
import { Bar, Doughnut } from 'react-chartjs-2';
import {
  AlertTriangle,
  IndianRupee,
  Package,
  PackageOpen,
  Receipt,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { db } from '../db/database';
import { computeDashboardMetrics, type DashboardMetrics } from '../services/dashboardService';
import { formatINR } from '../utils/money';
import { formatQty } from '../utils/quantity';

ChartJS.register(CategoryScale, LinearScale, BarElement, ArcElement, Title, Tooltip, Legend);

export function DashboardPage() {
  const { refreshCounter, role, setActivePage } = useApp();
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [chartPeriod, setChartPeriod] = useState<'weekly' | 'monthly'>('weekly');

  useEffect(() => {
    computeDashboardMetrics(db).then(setMetrics);
  }, [refreshCounter]);

  if (!metrics) {
    return <div className="p-6 text-sm text-slate-500">Loading dashboard metrics...</div>;
  }

  const series = chartPeriod === 'weekly' ? metrics.weeklyHistory : metrics.monthlyHistory;
  const totalPeriodSales = series.reduce((a, b) => a + b.salesPaise, 0);
  const totalPeriodGross = series.reduce((a, b) => a + b.grossProfitPaise, 0);
  const totalPeriodExpenses = series.reduce((a, b) => a + b.expensesPaise, 0);
  const totalPeriodNet = totalPeriodGross - totalPeriodExpenses;

  const barData = {
    labels: series.map((p) => p.label),
    datasets:
      role === 'owner'
        ? [
            {
              label: 'Sales (₹)',
              data: series.map((p) => Math.round(p.salesPaise / 100)),
              backgroundColor: 'rgba(30, 58, 138, 0.85)',
              borderRadius: 6,
            },
            {
              label: 'Gross Profit (₹)',
              data: series.map((p) => Math.round(p.grossProfitPaise / 100)),
              backgroundColor: 'rgba(16, 185, 129, 0.85)',
              borderRadius: 6,
            },
            {
              label: 'Net Profit (₹)',
              data: series.map((p) => Math.round(p.netProfitPaise / 100)),
              backgroundColor: 'rgba(245, 158, 11, 0.85)',
              borderRadius: 6,
            },
          ]
        : [
            {
              label: 'Sales (₹)',
              data: series.map((p) => Math.round(p.salesPaise / 100)),
              backgroundColor: 'rgba(30, 58, 138, 0.85)',
              borderRadius: 6,
            },
          ],
  };

  const splitSum =
    metrics.todaySplit.cashPaise +
    metrics.todaySplit.upiPaise +
    metrics.todaySplit.cardPaise +
    metrics.todaySplit.creditPaise;

  const doughnutData = {
    labels: ['Cash', 'UPI', 'Card', 'Credit (Udhaar)'],
    datasets: [
      {
        data:
          splitSum > 0
            ? [
                metrics.todaySplit.cashPaise / 100,
                metrics.todaySplit.upiPaise / 100,
                metrics.todaySplit.cardPaise / 100,
                metrics.todaySplit.creditPaise / 100,
              ]
            : [1, 0, 0, 0],
        backgroundColor:
          splitSum > 0
            ? ['#10b981', '#2563eb', '#8b5cf6', '#f59e0b']
            : ['#e2e8f0', '#e2e8f0', '#e2e8f0', '#e2e8f0'],
        borderWidth: 0,
      },
    ],
  };

  return (
    <div className="space-y-5">
      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Today&apos;s Sales</span>
            <IndianRupee className="w-4 h-4 text-blue-700" />
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1">
            {formatINR(metrics.todaySalesPaise)}
          </div>
          <div className="text-xs text-slate-500 mt-1 flex items-center gap-1">
            <Receipt className="w-3.5 h-3.5" />
            {metrics.todayBillCount} completed bill(s) today
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Today&apos;s Collection</span>
            <Wallet className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-bold text-emerald-700 mt-1">
            {formatINR(metrics.todayCollection.totalPaise)}
          </div>
          <div className="grid grid-cols-2 gap-x-3 mt-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500">In Cash:</span>
              <span className="font-semibold text-slate-800">
                {formatINR(metrics.todayCollection.cashPaise, true)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">In Bank:</span>
              <span className="font-semibold text-blue-700">
                {formatINR(metrics.todayCollection.bankPaise, true)}
              </span>
            </div>
          </div>
        </div>

        <div
          onClick={() => setActivePage('customers')}
          className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm cursor-pointer hover:border-amber-400 transition"
        >
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Net Receivable (Customers)</span>
            <Users className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-bold text-amber-700 mt-1">
            {formatINR(metrics.netReceivableFromCustomerPaise)}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Across {metrics.pendingDuesCustomers.length} customer(s)
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Net Payable (Suppliers)</span>
            <Receipt className="w-4 h-4 text-rose-600" />
          </div>
          <div className="text-2xl font-bold text-rose-700 mt-1">
            {formatINR(metrics.netPayableToSupplierPaise)}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Outstanding purchase balance
          </div>
        </div>
      </div>

      {/* Secondary Ledger, Stock & Profit Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div
          onClick={() => setActivePage('inventory')}
          className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm cursor-pointer hover:border-blue-400 transition"
        >
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Remaining Bags After Sold</span>
            <Package className="w-4 h-4 text-blue-700" />
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1">
            {formatQty(metrics.remainingBagsMilliUnits, 'bag')}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Sold: {formatQty(metrics.soldBagsMilliUnits, 'bag')} · {metrics.bagSkuCount} bag item(s)
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Total Collections</span>
            <TrendingUp className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1">
            {formatINR(metrics.totalCollectionsPaise)}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            All cash &amp; bank receipts
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Expense</span>
            <PackageOpen className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1">
            {formatINR(metrics.totalExpensePaise)}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Today&apos;s Expense: <span className="font-semibold text-slate-700">{formatINR(metrics.todayExpensePaise)}</span>
          </div>
        </div>

        {role === 'owner' && (
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span>Profit After Expense</span>
              <IndianRupee className="w-4 h-4 text-emerald-600" />
            </div>
            <div
              className={`text-2xl font-bold mt-1 ${
                metrics.totalProfitAfterExpensePaise >= 0 ? 'text-emerald-700' : 'text-red-600'
              }`}
            >
              {formatINR(metrics.totalProfitAfterExpensePaise)}
            </div>
            <div className="text-xs text-slate-500 mt-1">
              Today:{' '}
              <span
                className={`font-semibold ${
                  metrics.todayProfitAfterExpensePaise >= 0 ? 'text-emerald-700' : 'text-red-600'
                }`}
              >
                {formatINR(metrics.todayProfitAfterExpensePaise)}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {chartPeriod === 'weekly' ? 'Last 7 Days' : 'Last 6 Months'} Sales
                {role === 'owner' ? ' & Profit' : ''}
              </h2>
              <p className="text-xs text-slate-500">
                Sales: <span className="font-semibold text-slate-800">{formatINR(totalPeriodSales)}</span>
                {role === 'owner' && (
                  <>
                    {' '}· Gross Profit:{' '}
                    <span className="font-semibold text-emerald-700">{formatINR(totalPeriodGross)}</span>
                    {' '}· Expenses:{' '}
                    <span className="font-semibold text-slate-700">{formatINR(totalPeriodExpenses)}</span>
                    {' '}· Profit After Expense:{' '}
                    <span className={`font-semibold ${totalPeriodNet >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                      {formatINR(totalPeriodNet)}
                    </span>
                  </>
                )}
              </p>
            </div>
            <div className="flex bg-slate-100 rounded-lg p-0.5 text-xs font-medium">
              <button
                onClick={() => setChartPeriod('weekly')}
                className={`px-3 py-1 rounded-md ${
                  chartPeriod === 'weekly' ? 'bg-white shadow text-blue-900' : 'text-slate-600'
                }`}
              >
                Weekly
              </button>
              <button
                onClick={() => setChartPeriod('monthly')}
                className={`px-3 py-1 rounded-md ${
                  chartPeriod === 'monthly' ? 'bg-white shadow text-blue-900' : 'text-slate-600'
                }`}
              >
                Monthly
              </button>
            </div>
          </div>

          <div className="h-64">
            <Bar
              data={barData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { position: 'bottom' } },
              }}
            />
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Today&apos;s Collection Mix</h2>
            <p className="text-xs text-slate-500">Cash vs UPI vs Card vs Credit</p>
          </div>
          <div className="h-52 flex items-center justify-center my-2">
            <Doughnut
              data={doughnutData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { position: 'bottom' } },
              }}
            />
          </div>
          {splitSum === 0 && (
            <p className="text-center text-xs text-slate-400">No sales recorded today yet</p>
          )}
        </div>
      </div>

      {/* Bottom Row: Weekly Customers + Alerts & Dues */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Weekly Customer Activity</h2>
            <Users className="w-4 h-4 text-blue-700" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-blue-50 rounded-xl p-3">
              <div className="text-xs text-blue-700 font-medium">New (7 days)</div>
              <div className="text-xl font-bold text-blue-900">
                {metrics.weeklyCustomers.newCustomersCount}
              </div>
            </div>
            <div className="bg-emerald-50 rounded-xl p-3">
              <div className="text-xs text-emerald-700 font-medium">Repeat Buyers</div>
              <div className="text-xl font-bold text-emerald-900">
                {metrics.weeklyCustomers.repeatCustomersCount}
              </div>
            </div>
          </div>
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
              Top 5 Customers (Last 7 Days)
            </h3>
            {metrics.weeklyCustomers.top5.length === 0 ? (
              <p className="text-xs text-slate-400">No saved customer bills this week</p>
            ) : (
              <div className="space-y-1.5">
                {metrics.weeklyCustomers.top5.map((c) => (
                  <div
                    key={c.customerId}
                    className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 last:border-0"
                  >
                    <div>
                      <div className="font-medium text-slate-800">{c.name}</div>
                      <div className="text-[11px] text-slate-400">{c.billCount} bill(s)</div>
                    </div>
                    <div className="font-semibold text-slate-900">
                      {formatINR(c.totalSpentPaise)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Low-Stock Alerts</h2>
            <AlertTriangle className="w-4 h-4 text-red-600" />
          </div>
          {metrics.lowStockItems.length === 0 ? (
            <p className="text-xs text-emerald-700 bg-emerald-50 rounded-lg p-3">
              All items are stocked above threshold.
            </p>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {metrics.lowStockItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between text-xs p-2 rounded-lg bg-red-50/70 border border-red-100"
                >
                  <div>
                    <div className="font-semibold text-slate-900">{item.name}</div>
                    <div className="text-[11px] text-slate-500">SKU: {item.sku}</div>
                  </div>
                  <div className="text-right">
                    <div className="font-bold text-red-700">
                      {formatQty(item.stockMilliUnits, item.unit)}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      Min: {formatQty(item.lowStockThresholdMilliUnits, item.unit)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Pending Dues (Udhaar)</h2>
            <button
              onClick={() => setActivePage('customers')}
              className="text-xs text-blue-700 font-medium hover:underline"
            >
              Collect →
            </button>
          </div>
          {metrics.pendingDuesCustomers.length === 0 ? (
            <p className="text-xs text-emerald-700 bg-emerald-50 rounded-lg p-3">
              No pending customer dues.
            </p>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {metrics.pendingDuesCustomers.slice(0, 8).map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 last:border-0"
                >
                  <div>
                    <div className="font-medium text-slate-900">{c.name}</div>
                    <div className="text-[11px] text-slate-400">{c.phone}</div>
                  </div>
                  <div className="font-bold text-amber-700">{formatINR(c.balancePaise)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}