import React, { useState, useEffect } from 'react';
import { Clock, Flame, AlertCircle } from 'lucide-react';
import { getSecondsUntilMatch } from '../../utils/dateUtils';

interface MatchCountdownProps {
  matchDate: string;
  matchTime: string;
  status: string;
  showIcon?: boolean;
}

export const MatchCountdown: React.FC<MatchCountdownProps> = ({
  matchDate,
  matchTime,
  status,
  showIcon = true
}) => {
  const [secondsLeft, setSecondsLeft] = useState<number>(() => getSecondsUntilMatch(matchDate, matchTime));

  useEffect(() => {
    // Immediate calculation
    setSecondsLeft(getSecondsUntilMatch(matchDate, matchTime));

    const interval = setInterval(() => {
      setSecondsLeft(getSecondsUntilMatch(matchDate, matchTime));
    }, 1000);

    return () => clearInterval(interval);
  }, [matchDate, matchTime]);

  // If match is already live or completed or cancelled
  if (status === 'Live' || status === 'live') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-red-500/20 text-red-400 border border-red-500/30 text-[11px] font-bold font-mono uppercase tracking-wider animate-pulse">
        {showIcon && <Flame className="w-3 h-3 text-red-400" />}
        <span>LIVE NOW</span>
      </span>
    );
  }

  if (status === 'Completed' || status === 'completed') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-800 text-slate-400 text-[11px] font-medium font-mono">
        <span>MATCH COMPLETED</span>
      </span>
    );
  }

  if (status === 'Cancelled' || status === 'cancelled') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-800 text-slate-500 text-[11px] font-medium">
        <span>CANCELLED</span>
      </span>
    );
  }

  // 15 minutes = 900 seconds
  const FIFTEEN_MINUTES = 900;

  // Case 1: Match time is reached or passed (<= 0)
  if (secondsLeft <= 0) {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[11px] font-bold font-mono tracking-wider animate-pulse">
        {showIcon && <AlertCircle className="w-3.5 h-3.5 text-amber-400" />}
        <span>Starting Now</span>
      </span>
    );
  }

  // Case 2: <= 15 minutes left (900 seconds) -> Active visible mm:ss countdown
  if (secondsLeft <= FIFTEEN_MINUTES) {
    const minutes = Math.floor(secondsLeft / 60);
    const seconds = secondsLeft % 60;
    const formatted = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;

    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-red-950/40 text-red-400 border border-red-500/40 text-xs font-black font-mono tracking-wider shadow-[0_0_12px_rgba(239,68,68,0.25)]">
        {showIcon && <Clock className="w-3.5 h-3.5 animate-spin" />}
        <span>{formatted}</span>
        <span className="text-[10px] text-red-300 font-sans font-semibold">LEFT</span>
      </span>
    );
  }

  // Case 3: > 15 minutes left -> Show scheduled time formatted
  const hoursLeft = Math.floor(secondsLeft / 3600);
  const minsLeft = Math.floor((secondsLeft % 3600) / 60);

  let countdownText = '';
  if (hoursLeft >= 24) {
    const days = Math.floor(hoursLeft / 24);
    countdownText = `Starts in ${days}d ${hoursLeft % 24}h`;
  } else if (hoursLeft > 0) {
    countdownText = `Starts in ${hoursLeft}h ${minsLeft}m`;
  } else {
    countdownText = `Starts in ${minsLeft}m`;
  }

  return (
    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-800/80 text-slate-300 border border-slate-700/60 text-[11px] font-medium font-mono">
      {showIcon && <Clock className="w-3 h-3 text-emerald-400" />}
      <span>{countdownText}</span>
    </span>
  );
};
