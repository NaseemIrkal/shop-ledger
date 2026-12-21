import React from 'react';
import { AlertTriangle, Download, RotateCcw } from 'lucide-react';
import { logAppError } from '../services/auditService';
import { exportBackupPayload, triggerFileDownload } from '../services/backupService';

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, errorMessage: error?.message || 'Unexpected application error' };
  }

  componentDidCatch(error: Error): void {
    logAppError('ReactErrorBoundary', error);
  }

  handleEmergencyBackup = async () => {
    try {
      const payload = await exportBackupPayload();
      triggerFileDownload(
        `emergency-backup-${new Date().toISOString().slice(0, 10)}.json`,
        JSON.stringify(payload, null, 2),
        'application/json'
      );
    } catch (err) {
      alert(`Could not export backup: ${(err as Error).message}`);
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-red-200 rounded-2xl shadow-lg p-6 space-y-4">
            <div className="flex items-center gap-3 text-red-700">
              <AlertTriangle className="w-7 h-7 shrink-0" />
              <h1 className="text-xl font-bold">Something went wrong</h1>
            </div>
            <p className="text-sm text-slate-600">
              Your business data in IndexedDB is safe. An unexpected screen error occurred and has
              been saved to the local error log.
            </p>
            <div className="bg-red-50 border border-red-100 rounded-lg p-3 text-xs font-mono text-red-800 break-words">
              {this.state.errorMessage}
            </div>
            <div className="flex flex-wrap gap-3 pt-2">
              <button
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-2 px-4 py-2 bg-blue-800 text-white rounded-lg text-sm font-medium hover:bg-blue-900"
              >
                <RotateCcw className="w-4 h-4" />
                Reload App
              </button>
              <button
                onClick={this.handleEmergencyBackup}
                className="inline-flex items-center gap-2 px-4 py-2 border border-slate-300 bg-white text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
              >
                <Download className="w-4 h-4" />
                Emergency JSON Backup
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
