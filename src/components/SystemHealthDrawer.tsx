import { useEffect, useState } from 'react';
import { Activity, X } from 'lucide-react';
import { fetchSystemHealth, type SystemHealthResponse } from '../lib/platformApi';

interface SystemHealthDrawerProps {
  open: boolean;
  onClose: () => void;
}

export function SystemHealthDrawer({ open, onClose }: SystemHealthDrawerProps) {
  const [data, setData] = useState<SystemHealthResponse | null>(null);

  useEffect(() => {
    if (!open) return;
    void fetchSystemHealth().then(setData).catch(() => {});
  }, [open]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-label="Platform Data Sources & API Health"
      className="fixed bottom-4 right-4 z-50 w-[92vw] max-w-md rounded-2xl border border-white/15 bg-[#0C1322] p-4 shadow-2xl text-xs space-y-3"
    >
      <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
        <span className="inline-flex items-center gap-2 font-semibold text-[#E6EDF7]">
          <Activity className="h-4 w-4 text-[#5DCAA5]" />
          Data Source & Service Readiness
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close service status"
          className="rounded-lg p-1 text-[#9FB0C7] hover:bg-white/10"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
        {data?.sources.map((src) => (
          <div
            key={src.id}
            className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#101A2C] px-3 py-2"
          >
            <div className="min-w-0">
              <p className="font-semibold text-[#E6EDF7] truncate">{src.name}</p>
              <p className="text-[10px] text-[#9FB0C7] truncate">{src.detail}</p>
            </div>
            <div className="text-right shrink-0 font-mono-tabular">
              <span
                className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                  src.status === 'healthy'
                    ? 'bg-[#5DCAA5]/20 text-[#5DCAA5]'
                    : src.status === 'unconfigured'
                    ? 'bg-amber-400/15 text-amber-300'
                    : 'bg-rose-500/20 text-rose-300'
                }`}
              >
                {src.status}
              </span>
              {src.latencyMs !== null ? (
                <p className="mt-0.5 text-[10px] text-[#9FB0C7]">{src.latencyMs}ms</p>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
