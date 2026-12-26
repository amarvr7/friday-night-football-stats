import React from 'react';
import { getRatingColorClass } from '../utils/statsEngine';

const LeaderboardRow = ({ player, rank, rating, stats, showAssists }) => {
    const gp = stats ? stats.gamesPlayed : (player.gamesPlayed || 0);
    const winsRaw = stats ? stats.wins : (player.wins || 0);
    const wins = winsRaw % 1 === 0 ? winsRaw : winsRaw.toFixed(1);
    const goals = stats ? stats.goals : (player.goals || 0);
    const assists = stats ? (stats.assists || 0) : (player.assists || 0);
    const cs = stats ? (stats.cleanSheets || 0) : (player.cleanSheets || 0);
    const form = stats?.lastFiveForm || [];
    const trackedGames = stats?.trackedMatchesPlayed || 0;
    const displayRating = typeof rating === 'number' && rating > 0 ? rating : (stats?.avgMatchRating || 0);
    const hasTrackedRating = trackedGames > 0 && displayRating > 0;

    return (
        <div className="group flex items-center justify-between p-3 sm:p-4 bg-slate-800/80 border-b border-slate-700/70 last:border-0 hover:bg-slate-700/40 active:bg-slate-700/60 transition-colors min-h-[64px]">
            <div className="flex items-center gap-2.5 sm:gap-3.5 flex-1 min-w-0">
                <div className={`w-6 h-6 sm:w-7 sm:h-7 flex items-center justify-center rounded-full font-black text-[11px] sm:text-xs flex-shrink-0 ${
                    rank === 1 ? 'bg-yellow-500 text-slate-950 shadow-[0_0_10px_rgba(234,179,8,0.4)]' :
                    rank === 2 ? 'bg-slate-300 text-slate-950' :
                    rank === 3 ? 'bg-amber-600 text-white' :
                    'bg-slate-700/80 text-slate-400'
                }`}>
                    {rank}
                </div>
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full border border-slate-700 bg-slate-900 overflow-hidden flex items-center justify-center shrink-0">
                    <img src={player.photoUrl || '/logo.png'} alt={player.name} className="w-full h-full object-cover" />
                </div>
                <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                        <div className="font-bold text-white text-sm sm:text-base truncate">{player.name}</div>
                        {form.length > 0 && (
                            <div className="hidden md:flex items-center gap-0.5 flex-shrink-0" title={`Last ${form.length}: ${form.join('-')}`}>
                                {form.map((r, i) => (
                                    <span
                                        key={i}
                                        className={`w-3.5 h-3.5 rounded-full text-[8px] font-black flex items-center justify-center ${
                                            r === 'W' ? 'bg-green-600 text-white' :
                                            r === 'D' ? 'bg-slate-500 text-white' :
                                            'bg-red-600 text-white'
                                        }`}
                                    >
                                        {r}
                                    </span>
                                ))}
                            </div>
                        )}
                    </div>
                    <div className="text-[11px] sm:text-xs text-slate-400 flex flex-wrap gap-x-1.5 sm:gap-x-2 gap-y-0.5 items-center">
                        <span>{gp} GP</span>
                        <span className="text-slate-600">•</span>
                        <span className="text-green-400 font-semibold">{wins} W</span>
                        <span className="text-slate-600 sm:hidden">•</span>
                        <span className="text-pink-400 font-semibold sm:hidden">{goals} G</span>
                        {showAssists && (
                            <>
                                <span className="text-slate-600 sm:hidden">•</span>
                                <span className="text-yellow-400 font-semibold sm:hidden">{assists} A</span>
                            </>
                        )}
                        {cs > 0 && (
                            <>
                                <span className="text-slate-600 sm:hidden">•</span>
                                <span className="text-teal-400 font-semibold sm:hidden">{cs} CS</span>
                            </>
                        )}
                    </div>
                </div>
            </div>
            <div className="flex items-center gap-3 sm:gap-5 flex-shrink-0 ml-2">
                {cs > 0 && (
                    <div className="text-center hidden md:block">
                        <div className="text-[10px] text-slate-500 uppercase font-bold">CS</div>
                        <div className="text-teal-400 font-mono text-base font-bold">{cs}</div>
                    </div>
                )}
                {showAssists && (
                    <div className="text-center hidden sm:block">
                        <div className="text-[10px] text-slate-500 uppercase font-bold">Assists</div>
                        <div className="text-white font-mono text-base font-bold">{assists}</div>
                    </div>
                )}
                <div className="text-center hidden sm:block">
                    <div className="text-[10px] text-slate-500 uppercase font-bold">Goals</div>
                    <div className="text-white font-mono text-base font-bold">{goals}</div>
                </div>
                <div
                    className="text-center bg-slate-900 px-2.5 py-1.5 rounded-xl border border-slate-700/80 min-w-[52px] sm:min-w-[60px]"
                    title={hasTrackedRating ? `Average Match Rating across ${trackedGames} tracked game${trackedGames === 1 ? '' : 's'}` : 'No tracked matches in this period'}
                >
                    <div className="text-[8px] sm:text-[9px] text-slate-500 uppercase font-black leading-none mb-0.5">RTG</div>
                    <div className={`font-black font-mono text-base sm:text-lg leading-none ${hasTrackedRating ? getRatingColorClass(displayRating) : 'text-slate-500'}`}>
                        {hasTrackedRating ? displayRating.toFixed(1) : '—'}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default LeaderboardRow;
