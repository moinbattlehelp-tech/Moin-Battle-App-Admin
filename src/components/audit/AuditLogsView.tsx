import React, { useState, useMemo } from 'react';
import { 
  History, 
  Search, 
  Filter, 
  ShieldCheck, 
  Clock, 
  User, 
  Eye, 
  X, 
  Lock
} from 'lucide-react';
import { AuditLog } from '../../types';

interface AuditLogsViewProps {
  logs: AuditLog[];
  onRefreshLogs: () => void;
}

export const AuditLogsView: React.FC<AuditLogsViewProps> = ({
  logs,
  onRefreshLogs
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [actionFilter, setActionFilter] = useState<string>('all');
  const [selectedLog, setSelectedLog] = useState<AuditLog | null>(null);

  const filteredLogs = useMemo(() => {
    return logs.filter((l) => {
      const q = searchQuery.toLowerCase();
      const actionType = String(l.actionType || 'ADMIN_ACTION');
      const adminEmail = String(l.adminEmail || '—');
      const targetRecordId = String(l.targetRecordId || '—');
      const reason = String(l.reason || '');
      const matchesSearch =
        !q ||
        actionType.toLowerCase().includes(q) ||
        adminEmail.toLowerCase().includes(q) ||
        targetRecordId.toLowerCase().includes(q) ||
        reason.toLowerCase().includes(q);

      const matchesAction = actionFilter === 'all' || actionType === actionFilter;
      return matchesSearch && matchesAction;
    });
  }, [logs, searchQuery, actionFilter]);

  const uniqueActions = useMemo(() => {
    const set = new Set<string>();
    logs.forEach((l) => {
      const action = String(l.actionType || '').trim();
      if (action) {
        set.add(action);
      }
    });
    return Array.from(set).sort();
  }, [logs]);

  return (
    <div className="space-y-6">
      <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <History className="w-5 h-5 text-purple-400" />
            <span>Immutable Administrative Audit Trail</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Tamper-proof record of all administrative operations, permission changes, and financial decisions
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="px-3 py-1 bg-purple-500/10 border border-purple-500/30 text-purple-300 text-xs font-bold rounded-xl font-mono flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5" />
            <span>Append-Only Vault</span>
          </span>
        </div>
      </div>

      {/* Filters and Search */}
      <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute inset-y-0 left-3.5 my-auto pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by action type, admin email, reason, or record ID..."
            className="w-full pl-10 pr-4 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-purple-500"
          />
        </div>

        <div className="flex items-center gap-2">
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-slate-300 focus:outline-none focus:border-purple-500 max-w-xs truncate"
          >
            <option key="all" value="all">All Action Types</option>
            {uniqueActions.map((action) => (
              <option key={action} value={action}>{action}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Audit Log Table */}
      <div className="rounded-2xl bg-[#0f131c] border border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#090c13]/60 text-slate-400 font-semibold uppercase tracking-wider text-[11px]">
                <th className="py-3.5 px-4">Action Type</th>
                <th className="py-3.5 px-4">Admin Actor</th>
                <th className="py-3.5 px-4">Target Record</th>
                <th className="py-3.5 px-4">Reason / Description</th>
                <th className="py-3.5 px-4">Timestamp</th>
                <th className="py-3.5 px-4 text-right">Payload Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-500 font-sans">
                    No audit records found matching criteria.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log, idx) => (
                  <tr 
                    key={log.id || `${log.timestamp || 'log'}_${idx}`}
                    onClick={() => setSelectedLog(log)}
                    className="hover:bg-slate-800/30 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-4">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-purple-500/10 text-purple-300 border border-purple-500/20">
                        {log.actionType || 'ADMIN_ACTION'}
                      </span>
                    </td>

                    <td className="py-3 px-4 font-sans">
                      <div className="font-semibold text-white text-xs truncate max-w-[150px]">
                        {log.adminEmail || '—'}
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono truncate max-w-[150px]">
                        {log.adminUid || 'system'}
                      </div>
                    </td>

                    <td className="py-3 px-4 text-xs text-slate-300 font-mono">
                      <div className="text-white font-bold">{log.targetCollection || 'system'}</div>
                      <div className="text-[10px] text-slate-500 truncate max-w-[120px]">{log.targetRecordId || '—'}</div>
                    </td>

                    <td className="py-3 px-4 font-sans text-xs text-slate-300 max-w-[200px] truncate">
                      {log.reason || 'Administrative action'}
                    </td>

                    <td className="py-3 px-4 text-slate-500 text-[10px]">
                      {new Date(log.timestamp).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
                    </td>

                    <td className="py-3 px-4 text-right font-sans">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedLog(log);
                        }}
                        className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-lg transition-colors cursor-pointer"
                      >
                        Inspect Diff
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Inspect Diff Modal */}
      {selectedLog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl w-full max-w-xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <div>
                <span className="text-[10px] font-bold uppercase font-mono text-purple-400">Audit Record</span>
                <h3 className="text-base font-bold text-white">{selectedLog.actionType}</h3>
              </div>
              <button
                onClick={() => setSelectedLog(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-[#090c13] border border-slate-800 text-xs space-y-1">
              <div><strong>Admin Actor:</strong> {selectedLog.adminEmail} ({selectedLog.adminUid})</div>
              <div><strong>Target:</strong> {selectedLog.targetCollection} / {selectedLog.targetRecordId}</div>
              <div><strong>Justification:</strong> {selectedLog.reason || 'None provided'}</div>
              <div><strong>Timestamp:</strong> {new Date(selectedLog.timestamp).toISOString()}</div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-400 uppercase tracking-wider">Before & After Changes</div>
              <div className="grid grid-cols-2 gap-3 font-mono text-[11px]">
                <div className="p-3 bg-[#090c13] rounded-xl border border-slate-800 overflow-x-auto max-h-48">
                  <div className="text-rose-400 font-bold mb-1">Previous Values</div>
                  <pre className="text-slate-400 whitespace-pre-wrap">{JSON.stringify(selectedLog.previousValues || {}, null, 2)}</pre>
                </div>

                <div className="p-3 bg-[#090c13] rounded-xl border border-slate-800 overflow-x-auto max-h-48">
                  <div className="text-emerald-400 font-bold mb-1">Updated Values</div>
                  <pre className="text-slate-300 whitespace-pre-wrap">{JSON.stringify(selectedLog.updatedValues || {}, null, 2)}</pre>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
