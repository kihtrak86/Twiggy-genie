import { CheckCircle2, ChevronDown, ChevronRight, Loader2, Terminal, XCircle } from 'lucide-react';
import React, { useState } from 'react';
export const ToolTracePanel = ({ traces }) => {
    const [expandedId, setExpandedId] = useState(null);
    if (!Array.isArray(traces) || traces.length === 0)
        return null;
    return (<div className="mb-2.5 space-y-1.5">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        <Terminal className="w-3 h-3"/>
        MCP Tool Execution Trace ({traces.length})
      </div>
      {traces.map((t) => {
            const isOpen = expandedId === t.id;
            // Guard against missing/null args (e.g., empty objects stripped by MongoDB minimization)
            const safeArgs = t.args && typeof t.args === 'object' ? t.args : {};
            const argEntries = Object.entries(safeArgs);
            return (<div key={t.id} className="rounded-lg border border-slate-200 bg-slate-50 text-xs overflow-hidden">
            <button type="button" onClick={() => setExpandedId(isOpen ? null : t.id)} className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-slate-100 transition text-left">
              <div className="flex items-center gap-2 min-w-0">
                {t.status === 'running' && (<Loader2 className="w-3.5 h-3.5 text-brand-500 animate-spin shrink-0"/>)}
                {t.status === 'success' && (<CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0"/>)}
                {t.status === 'error' && (<XCircle className="w-3.5 h-3.5 text-red-600 shrink-0"/>)}
                <code className="font-semibold text-slate-800">{t.name}</code>
                {argEntries.length > 0 && (<span className="text-slate-500 truncate">
                    ({argEntries
                        .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
                        .join(', ')})
                  </span>)}
              </div>
              <div className="flex items-center gap-2 shrink-0 text-slate-400">
                {t.duration_ms !== undefined && <span>{t.duration_ms}ms</span>}
                {isOpen ? (<ChevronDown className="w-3.5 h-3.5"/>) : (<ChevronRight className="w-3.5 h-3.5"/>)}
              </div>
            </button>
            {isOpen && (<div className="border-t border-slate-200 bg-white p-2.5 space-y-2">
                <div>
                  <div className="text-[10px] font-semibold uppercase text-slate-400 mb-0.5">
                    Input Parameters
                  </div>
                  <pre className="text-[11px] bg-slate-50 p-2 rounded overflow-x-auto text-slate-700">
                    {JSON.stringify(safeArgs, null, 2)}
                  </pre>
                </div>
                {t.result !== undefined && (<div>
                    <div className="text-[10px] font-semibold uppercase text-slate-400 mb-0.5">
                      {t.status === 'error' ? 'Error Output' : 'Tool Output'}
                    </div>
                    <pre className={`text-[11px] p-2 rounded overflow-x-auto max-h-48 ${t.status === 'error'
                            ? 'bg-red-50 text-red-800'
                            : 'bg-slate-50 text-slate-700'}`}>
                      {JSON.stringify(t.result, null, 2)}
                    </pre>
                  </div>)}
              </div>)}
          </div>);
        })}
    </div>);
};
