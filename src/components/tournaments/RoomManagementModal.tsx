import React, { useState, useEffect } from 'react';
import { 
  KeyRound, 
  Lock, 
  Copy, 
  Check, 
  ShieldAlert, 
  Clock, 
  Calendar, 
  X, 
  Eye, 
  EyeOff,
  Radio,
  Save
} from 'lucide-react';
import { Tournament, TournamentRoom } from '../../types';
import { getTournamentRoom, saveTournamentRoom } from '../../services/adminService';

interface RoomManagementModalProps {
  tournament: Tournament;
  onClose: () => void;
}

export const RoomManagementModal: React.FC<RoomManagementModalProps> = ({
  tournament,
  onClose
}) => {
  const [roomId, setRoomId] = useState('');
  const [roomPassword, setRoomPassword] = useState('');
  const [releaseDateTime, setReleaseDateTime] = useState('');
  const [matchStartTime, setMatchStartTime] = useState(`${tournament.matchDate} ${tournament.matchTime}`);
  const [isReleased, setIsReleased] = useState(false);
  const [showPassword, setShowPassword] = useState(true);
  const [copiedField, setCopiedField] = useState<'id' | 'pass' | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    const loadRoom = async () => {
      setIsLoading(true);
      try {
        const room = await getTournamentRoom(tournament.id);
        if (room) {
          setRoomId(room.roomId || '');
          setRoomPassword(room.roomPassword || '');
          setReleaseDateTime(room.releaseDateTime || '');
          setMatchStartTime(room.matchStartTime || `${tournament.matchDate} ${tournament.matchTime}`);
          setIsReleased(room.isReleased || false);
        }
      } catch (err) {
        console.warn('Error loading room details:', err);
      } finally {
        setIsLoading(false);
      }
    };
    loadRoom();
  }, [tournament.id, tournament.matchDate, tournament.matchTime]);

  const handleCopy = (val: string, field: 'id' | 'pass') => {
    if (!val) return;
    navigator.clipboard.writeText(val);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setSaveSuccess(false);
    setSaveError(null);

    try {
      await saveTournamentRoom({
        tournamentId: tournament.id,
        roomId: roomId.trim(),
        roomPassword: roomPassword.trim(),
        releaseDateTime,
        matchStartTime,
        isReleased,
        updatedBy: 'admin',
        updatedAt: new Date().toISOString()
      });
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
    } catch (err) {
      setSaveError(`Failed to save room details: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
      <div className="bg-[#0f131c] border border-slate-800 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="p-5 border-b border-slate-800 flex items-center justify-between bg-[#090c13]/80">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-purple-500/10 border border-purple-500/30 rounded-xl text-purple-400">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">Room Credentials Vault</h3>
              <p className="text-xs text-slate-400 truncate max-w-xs">{tournament.tournamentName}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Security Alert Banner with Actual Match Start Time */}
        <div className="p-3.5 bg-amber-950/30 border-b border-amber-500/30 flex items-start gap-2.5 text-xs text-amber-300">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p>
              Before release, Room ID & Password remain hidden from players:
            </p>
            <p className="font-mono font-bold text-amber-200">
              "Room ID & Password will be published 15 minutes before match start ({tournament.matchDate} {tournament.matchTime} IST)."
            </p>
          </div>
        </div>

        {isLoading ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading secure credentials...</div>
        ) : (
          <form onSubmit={handleSave} className="p-5 space-y-4">
            {saveSuccess && (
              <div className="p-3 bg-emerald-950/40 border border-emerald-500/40 rounded-xl text-xs text-emerald-300 font-semibold text-center">
                Room credentials saved securely to Firestore.
              </div>
            )}
            {saveError && (
              <div className="p-3 bg-red-950/40 border border-red-500/40 rounded-xl text-xs text-red-300 font-semibold text-center">
                {saveError}
              </div>
            )}

            {/* Room ID */}
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Custom Free Fire Room ID
              </label>
              <div className="relative">
                <input
                  type="text"
                  value={roomId}
                  onChange={(e) => setRoomId(e.target.value)}
                  placeholder="e.g. 8492018"
                  className="w-full pl-3 pr-10 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-sm font-mono font-bold text-emerald-400 focus:outline-none focus:border-purple-500"
                />
                <button
                  type="button"
                  onClick={() => handleCopy(roomId, 'id')}
                  disabled={!roomId}
                  title="Copy Room ID"
                  className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-white disabled:opacity-40"
                >
                  {copiedField === 'id' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Room Password */}
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Room Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={roomPassword}
                  onChange={(e) => setRoomPassword(e.target.value)}
                  placeholder="e.g. 7788"
                  className="w-full pl-3 pr-20 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-sm font-mono font-bold text-white focus:outline-none focus:border-purple-500"
                />
                <div className="absolute inset-y-0 right-0 pr-3 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="text-slate-400 hover:text-white"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopy(roomPassword, 'pass')}
                    disabled={!roomPassword}
                    title="Copy Password"
                    className="text-slate-400 hover:text-white disabled:opacity-40"
                  >
                    {copiedField === 'pass' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>

            {/* Match Times */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                  Scheduled Match Time
                </label>
                <input
                  type="text"
                  value={matchStartTime}
                  onChange={(e) => setMatchStartTime(e.target.value)}
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-slate-200 font-mono"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                  Auto-Release Time (Optional)
                </label>
                <input
                  type="text"
                  value={releaseDateTime}
                  onChange={(e) => setReleaseDateTime(e.target.value)}
                  placeholder="15m before start"
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-slate-200 font-mono"
                />
              </div>
            </div>

            {/* Release Switch */}
            <div className="p-3.5 rounded-xl bg-[#090c13] border border-slate-800 flex items-center justify-between">
              <div>
                <div className="text-xs font-bold text-white flex items-center gap-2">
                  <span>Release to Eligible Players</span>
                  {isReleased && (
                    <span className="px-1.5 py-0.5 text-[10px] font-bold bg-emerald-500/20 text-emerald-400 rounded">
                      LIVE
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  When enabled, registered players can view credentials on the app.
                </p>
              </div>

              <button
                type="button"
                onClick={() => setIsReleased(!isReleased)}
                className={`w-12 h-6 flex items-center rounded-full p-1 transition-colors cursor-pointer ${
                  isReleased ? 'bg-emerald-500 justify-end' : 'bg-slate-700 justify-start'
                }`}
              >
                <div className="w-4 h-4 bg-white rounded-full shadow-md" />
              </button>
            </div>

            {/* Actions */}
            <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl transition-colors cursor-pointer"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-5 py-2 bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs rounded-xl transition-all shadow-[0_0_15px_rgba(147,51,234,0.3)] flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                <span>{isSaving ? 'Encrypting & Saving...' : 'Save Room Credentials'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
