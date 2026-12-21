import { useRegisterSW } from 'virtual:pwa-register/react';
import { DownloadCloud, WifiOff } from 'lucide-react';

export function SwUpdatePrompt() {
  const {
    offlineReady: [offlineReady, setOfflineReady],
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisterError(err) {
      console.error('SW registration error', err);
    },
  });

  if (!offlineReady && !needRefresh) return null;

  return (
    <div className="no-print fixed bottom-4 right-4 z-50 max-w-sm bg-slate-900 text-white rounded-xl shadow-xl p-4 border border-slate-700">
      {needRefresh ? (
        <div className="space-y-2">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <DownloadCloud className="w-4 h-4 text-emerald-400" />
            New App Version Available
          </div>
          <p className="text-xs text-slate-300">
            Update safely without losing any bills, inventory, or customer data.
          </p>
          <div className="flex gap-2 pt-1">
            <button
              onClick={() => updateServiceWorker(true)}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 rounded-lg text-xs font-semibold"
            >
              Update Now
            </button>
            <button
              onClick={() => setNeedRefresh(false)}
              className="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 rounded-lg text-xs"
            >
              Later
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs">
            <WifiOff className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>App cached! Ready to work 100% offline.</span>
          </div>
          <button
            onClick={() => setOfflineReady(false)}
            className="text-xs text-slate-400 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
