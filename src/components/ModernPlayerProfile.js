import React, { useState } from 'react';
import { Camera, Sliders, Flame, Target, Trophy, Award, Sparkles, Plus, Minus, Edit3, GitCompareArrows, TrendingUp, Shield } from 'lucide-react';
import { getPlayerStats, BASE_SEASONS } from '../utils/helpers';
import { getRatingColorClass, getRatingPillClass, getPlayerBaseTier } from '../utils/statsEngine';
import PlayerMatchLog from './PlayerMatchLog';

const ModernPlayerProfile = ({
    player,
    rank,
    matches = [],
    players = [],
    initialSeason = 'all',
    availableSeasons = BASE_SEASONS,
    onUploadClick,
    onEditBaseTier,
    onCompare,
    canEdit,
    onStatChange,
    seasonStats,
    streaks,
    ratingWeights = {}
}) => {
    const [activeSeason, setActiveSeason] = useState(initialSeason);
    const [editingStats, setEditingStats] = useState(false);

    const hasManualSeasonData = Object.keys(player || {}).some(k => /^season\d{4}$/.test(k));
    const statsToUse = matches.length > 0 || player.historical || hasManualSeasonData
        ? getPlayerStats(player, matches, activeSeason, ratingWeights)
        : (seasonStats || player);

    const baseTier = statsToUse.baseTier || getPlayerBaseTier(player);
    const hasTrackedInSeason = (statsToUse.trackedMatchesPlayed || 0) > 0 && (statsToUse.avgMatchRating || 0) > 0;
    const heroRating = hasTrackedInSeason
        ? statsToUse.avgMatchRating
        : (statsToUse.powerRating || baseTier.rating);
    const heroLabel = hasTrackedInSeason ? 'RATING' : 'TIER';

    const winRate = statsToUse.gamesPlayed > 0
        ? ((statsToUse.wins / statsToUse.gamesPlayed) * 100).toFixed(0)
        : '0';

    const goalsPerGame = statsToUse.gamesPlayed > 0
        ? (statsToUse.goals / statsToUse.gamesPlayed).toFixed(2)
        : '0.00';

    const assistsPerGame = statsToUse.gamesPlayed > 0
        ? ((statsToUse.assists || 0) / statsToUse.gamesPlayed).toFixed(2)
        : '0.00';

    const avgMcr = hasTrackedInSeason ? statsToUse.avgMatchRating.toFixed(1) : 'N/A';
    const powerRatingText = (statsToUse.powerRating || baseTier.rating).toFixed(1);
    const lastFiveDetailed = statsToUse.lastFiveDetailed || [];
    const bestMatch = statsToUse.bestMatchInfo || null;

    const winsFormatted = (statsToUse.wins || 0) % 1 === 0
        ? (statsToUse.wins || 0)
        : (statsToUse.wins || 0).toFixed(1);

    const StatBox = ({ label, value, valueClass = 'text-white', statKey = null, step = 1 }) => (
        <div className="bg-slate-950/70 p-2 sm:p-2.5 rounded-xl border border-slate-800/80 flex flex-col justify-between">
            <span className="text-[8px] sm:text-[9px] text-slate-500 font-black uppercase tracking-wider block">{label}</span>
            <div className="flex items-center justify-center gap-1.5 mt-0.5">
                {canEdit && editingStats && statKey && onStatChange && (
                    <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); onStatChange(statKey, -step, activeSeason); }}
                        className="w-6 h-6 rounded-md bg-slate-800 hover:bg-red-500/30 text-slate-300 hover:text-red-300 flex items-center justify-center border border-slate-700"
                    >
                        <Minus size={11} />
                    </button>
                )}
                <span className={`text-sm sm:text-base font-black font-mono ${valueClass}`}>{value}</span>
                {canEdit && editingStats && statKey && onStatChange && (
                    <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); onStatChange(statKey, step, activeSeason); }}
                        className="w-6 h-6 rounded-md bg-slate-800 hover:bg-green-500/30 text-slate-300 hover:text-green-300 flex items-center justify-center border border-slate-700"
                    >
                        <Plus size={11} />
                    </button>
                )}
            </div>
        </div>
    );

    return (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-2xl relative overflow-hidden w-full">
            {/* Ambient Background Glows */}
            <div className="absolute top-0 left-0 w-32 h-32 bg-blue-500/10 rounded-full blur-3xl pointer-events-none"></div>
            <div className="absolute bottom-0 right-0 w-32 h-32 bg-purple-500/10 rounded-full blur-3xl pointer-events-none"></div>

            {/* Profile Header */}
            <div className="flex items-center gap-3.5 sm:gap-5 pb-4 border-b border-slate-800/80 relative z-10">
                <div className="relative group w-16 h-16 sm:w-22 sm:h-22 rounded-full overflow-hidden border-2 border-slate-700 bg-slate-800 shadow-lg flex items-center justify-center shrink-0">
                    <img
                        src={player.photoUrl || '/logo.png'}
                        alt={player.name}
                        className="w-full h-full object-cover"
                    />

                    {onUploadClick && canEdit && (
                        <button
                            onClick={(e) => { e.stopPropagation(); onUploadClick(); }}
                            className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity"
                        >
                            <Camera className="text-white drop-shadow-md" size={18} />
                        </button>
                    )}
                </div>

                <div className="flex-1 min-w-0">
                    <h2 className="text-lg sm:text-2xl font-black text-white tracking-tight leading-tight mb-1 truncate">
                        {player.name}
                    </h2>
                    <div className="text-[10px] sm:text-xs text-slate-400 font-bold uppercase tracking-wider flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-purple-300">
                            {baseTier.label} Tier
                        </span>
                        {rank > 0 && (
                            <>
                                <span>•</span>
                                <span className="text-slate-400">Rank #{rank}</span>
                            </>
                        )}
                    </div>
                </div>

                {/* FotMob-style 0-10 Rating Badge & Edit Base Tier */}
                <div className="flex items-center gap-1.5 shrink-0">
                    <div
                        className={`w-14 h-14 sm:w-16 sm:h-16 flex flex-col items-center justify-center bg-slate-950/90 border-2 rounded-2xl shadow-lg select-none ${
                            heroRating >= 8.0
                                ? 'border-yellow-500/50'
                                : heroRating >= 7.0
                                ? 'border-green-500/50'
                                : 'border-cyan-500/40'
                        }`}
                        title={hasTrackedInSeason ? `${activeSeason === 'all' ? 'Career' : activeSeason} avg 0–10 Match Rating` : `Starter Base Tier (${baseTier.label})`}
                    >
                        <span className={`text-xl sm:text-2xl font-black font-mono tracking-tighter leading-none ${getRatingColorClass(heroRating)}`}>
                            {heroRating.toFixed(1)}
                        </span>
                        <span className="text-[8px] font-black text-slate-400 tracking-wider uppercase leading-none mt-1">
                            {heroLabel}
                        </span>
                    </div>

                    {canEdit && onEditBaseTier && (
                        <button
                            onClick={(e) => { e.stopPropagation(); onEditBaseTier(); }}
                            className="bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white p-2.5 rounded-xl transition-all shadow-md"
                            title="Edit Base Tier"
                        >
                            <Sliders size={16} />
                        </button>
                    )}
                </div>
            </div>

            {/* Form & Streak Badges */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 relative z-10">
                <div className="flex flex-wrap items-center gap-1.5">
                    {streaks && streaks.last5 && streaks.last5.length > 0 && (
                        <div className="flex items-center gap-1 bg-slate-950/60 px-2 py-1 rounded-xl border border-slate-800/80">
                            <span className="text-[9px] text-slate-500 font-black uppercase tracking-wider mr-1">Form</span>
                            {streaks.last5.map((r, i) => (
                                <div
                                    key={i}
                                    className={`w-4 h-4 rounded-full flex items-center justify-center text-[8px] font-black ${
                                        r === 'W' ? 'bg-green-600 text-white' :
                                        r === 'D' ? 'bg-slate-500 text-white' :
                                        'bg-red-600 text-white'
                                    }`}
                                >
                                    {r}
                                </div>
                            ))}
                        </div>
                    )}

                    {streaks && streaks.winStreak >= 3 && (
                        <div className="bg-orange-500/15 border border-orange-500/30 text-orange-400 text-[10px] font-black px-2 py-1 rounded-xl flex items-center gap-1">
                            <Flame size={10} fill="currentColor" /> {streaks.winStreak}W
                        </div>
                    )}

                    {streaks && streaks.goalStreak >= 3 && (
                        <div className="bg-blue-500/15 border border-blue-500/30 text-blue-400 text-[10px] font-black px-2 py-1 rounded-xl flex items-center gap-1">
                            <Target size={10} /> {streaks.goalStreak}G
                        </div>
                    )}

                    {streaks && streaks.cleanSheetStreak >= 3 && (
                        <div className="bg-teal-500/15 border border-teal-500/30 text-teal-400 text-[10px] font-black px-2 py-1 rounded-xl flex items-center gap-1">
                            <Sparkles size={10} /> {streaks.cleanSheetStreak}CS
                        </div>
                    )}

                    {statsToUse.motms > 0 && (
                        <div className="bg-yellow-500/15 border border-yellow-500/30 text-yellow-400 text-[10px] font-black px-2 py-1 rounded-xl flex items-center gap-1">
                            <Trophy size={10} /> {statsToUse.motms} MOTM
                        </div>
                    )}
                </div>

                {/* Season Toggle inside Profile */}
                <div className="flex bg-slate-950 rounded-xl p-0.5 border border-slate-800 ml-auto">
                    <button
                        type="button"
                        onClick={() => setActiveSeason('all')}
                        className={`px-2 py-1 rounded-lg text-[10px] font-bold transition-all ${activeSeason === 'all' ? 'bg-slate-700 text-white' : 'text-slate-500 hover:text-slate-300'}`}
                    >
                        All-Time
                    </button>
                    {availableSeasons.map(year => (
                        <button
                            key={year}
                            type="button"
                            onClick={() => setActiveSeason(year)}
                            className={`px-2 py-1 rounded-lg text-[10px] font-bold transition-all ${activeSeason === year ? 'bg-green-600 text-white' : 'text-slate-500 hover:text-slate-300'}`}
                        >
                            {year}
                        </button>
                    ))}
                </div>
            </div>

            {/* Profile Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 mt-4 relative z-10">
                {/* Left Panel: Match Rating Breakdown & Recent Form (Replaces FIFA Sliders) */}
                <div className="bg-slate-950/40 border border-slate-800/80 rounded-xl p-3 flex flex-col justify-between space-y-3">
                    <div>
                        <div className="flex items-center justify-between mb-2.5 pb-1.5 border-b border-slate-800/60">
                            <h3 className="text-xs font-black text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                                <TrendingUp size={13} className="text-cyan-400" /> Match Ratings
                            </h3>
                            <span className="text-[9px] font-bold uppercase text-slate-500">0–10 Scale</span>
                        </div>

                        {/* Rolling Power Rating & Season Avg */}
                        <div className="grid grid-cols-2 gap-2 mb-2.5">
                            <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-2 text-center">
                                <span className="text-[8px] text-slate-500 font-black uppercase tracking-wider block">Power Rating</span>
                                <span className={`text-base font-black font-mono ${getRatingColorClass(statsToUse.powerRating || baseTier.rating)}`}>
                                    {powerRatingText}
                                </span>
                                <span className="text-[9px] text-slate-500 block">
                                    {statsToUse.recentTrackedCount > 0 ? `Last ${statsToUse.recentTrackedCount} GP` : 'Base Tier'}
                                </span>
                            </div>
                            <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-2 text-center">
                                <span className="text-[8px] text-slate-500 font-black uppercase tracking-wider block">
                                    {activeSeason !== 'all' ? `${activeSeason} Avg` : 'Tracked Avg'}
                                </span>
                                <span className={`text-base font-black font-mono ${hasTrackedInSeason ? getRatingColorClass(statsToUse.avgMatchRating) : 'text-slate-500'}`}>
                                    {avgMcr}
                                </span>
                                <span className="text-[9px] text-slate-500 block">
                                    {statsToUse.trackedMatchesPlayed || 0} tracked
                                </span>
                            </div>
                        </div>

                        {/* Last 5 Match Rating Pills */}
                        <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-2.5 mb-2.5">
                            <div className="flex items-center justify-between text-[9px] font-black uppercase tracking-wider text-slate-400 mb-1.5">
                                <span>Last 5 Ratings</span>
                                {statsToUse.lastFiveAvgRating > 0 && (
                                    <span className="font-mono text-slate-300">Avg {statsToUse.lastFiveAvgRating.toFixed(1)}</span>
                                )}
                            </div>
                            {lastFiveDetailed.length > 0 ? (
                                <div className="flex items-center gap-1.5 flex-wrap">
                                    {lastFiveDetailed.map((entry, idx) => (
                                        <div
                                            key={entry.matchId || idx}
                                            title={`${entry.result} · ${entry.goals}G ${entry.assists}A${entry.isMotm ? ' · MOTM' : ''}`}
                                            className={`px-2 py-1 rounded-lg border text-[11px] font-mono font-black flex items-center gap-1 ${getRatingPillClass(entry.rating)}`}
                                        >
                                            <span>{entry.rating.toFixed(1)}</span>
                                            <span className={`w-1.5 h-1.5 rounded-full ${
                                                entry.result === 'W' ? 'bg-green-400' :
                                                entry.result === 'D' ? 'bg-slate-400' : 'bg-red-400'
                                            }`} />
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <p className="text-[11px] text-slate-500">No tracked games in this view yet.</p>
                            )}
                        </div>

                        {/* Best Match & Defensive Conceded Avg */}
                        {bestMatch ? (
                            <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-2.5 flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                    <span className="text-[9px] font-black uppercase tracking-wider text-yellow-400 block">Best Match</span>
                                    <span className="text-[11px] font-bold text-slate-200 truncate block">{bestMatch.scoreline}</span>
                                    <span className="text-[9px] text-slate-500">{bestMatch.goals}G · {bestMatch.assists}A · {bestMatch.dateLabel}</span>
                                </div>
                                <span className={`px-2 py-1 rounded-lg border font-mono font-black text-xs shrink-0 ${getRatingPillClass(bestMatch.rating)}`}>
                                    {bestMatch.rating.toFixed(1)}
                                </span>
                            </div>
                        ) : (
                            <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-2.5 flex items-center gap-2 text-[11px] text-slate-400">
                                <Shield size={14} className="text-slate-500 shrink-0" />
                                <span>Play tracked games to unlock match rating breakdown.</span>
                            </div>
                        )}
                    </div>

                    {/* Base Tier Footer */}
                    <div className="pt-2 border-t border-slate-800/60 flex items-center justify-between text-[10px]">
                        <span className="text-slate-500 font-bold">
                            Base Tier: <span className="text-purple-300">{baseTier.label} ({baseTier.rating.toFixed(1)})</span>
                        </span>
                        {canEdit && onEditBaseTier && (
                            <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); onEditBaseTier(); }}
                                className="text-blue-400 hover:text-blue-300 font-bold"
                            >
                                Change
                            </button>
                        )}
                    </div>
                </div>

                {/* Right Panel: Season Stats Grid */}
                <div className="bg-slate-950/40 border border-slate-800/80 rounded-xl p-3">
                    <div className="flex items-center justify-between mb-2.5 pb-1.5 border-b border-slate-800/60">
                        <h3 className="text-xs font-black text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                            <Award size={13} className="text-purple-500" /> {activeSeason !== 'all' ? `${activeSeason} Stats` : 'Career Stats'}
                        </h3>
                        {canEdit && onStatChange && (
                            <button
                                type="button"
                                onClick={() => setEditingStats(!editingStats)}
                                className={`text-[10px] font-bold px-2 py-0.5 rounded flex items-center gap-1 transition-colors ${editingStats ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-400 hover:text-white'}`}
                            >
                                <Edit3 size={10} /> {editingStats ? 'Done' : 'Adjust'}
                            </button>
                        )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-center">
                        <StatBox label="Played" value={statsToUse.gamesPlayed || 0} statKey="gamesPlayed" />
                        <StatBox label="Wins" value={winsFormatted} valueClass="text-green-400" statKey="wins" step={0.5} />
                        <StatBox label="Win Rate" value={`${winRate}%`} />
                        <StatBox label="Avg GA" value={hasTrackedInSeason ? (statsToUse.avgGoalsAgainst || 0).toFixed(1) : 'N/A'} valueClass="text-cyan-400" />
                        <StatBox label="Goals" value={statsToUse.goals || 0} statKey="goals" />
                        <StatBox label="Assists" value={statsToUse.assists || 0} statKey="assists" />
                        <StatBox label="G+A" value={(statsToUse.goals || 0) + (statsToUse.assists || 0)} valueClass="text-yellow-500" />
                        <StatBox label="Clean Sheets" value={statsToUse.cleanSheets || 0} valueClass="text-teal-400" statKey="cleanSheets" />
                        <StatBox label="Goals/App" value={goalsPerGame} />
                        <StatBox label="Assists/App" value={assistsPerGame} />
                    </div>
                </div>
            </div>

            {/* Extra Stats Row (GF / GA / MOTM / HT) */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3 relative z-10">
                <div className="bg-slate-950/40 border border-slate-800/60 px-2.5 py-2 rounded-xl flex justify-between items-center text-[11px]">
                    <span className="font-bold text-slate-500 uppercase">GF</span>
                    <span className="font-mono font-black text-green-400">{statsToUse.goalsFor || 0}</span>
                </div>
                <div className="bg-slate-950/40 border border-slate-800/60 px-2.5 py-2 rounded-xl flex justify-between items-center text-[11px]">
                    <span className="font-bold text-slate-500 uppercase">GA</span>
                    <span className="font-mono font-black text-red-400">{statsToUse.goalsAgainst || 0}</span>
                </div>
                <div className="bg-slate-950/40 border border-slate-800/60 px-2.5 py-2 rounded-xl flex justify-between items-center text-[11px]">
                    <span className="font-bold text-slate-500 uppercase">MOTM</span>
                    <span className="font-mono font-black text-yellow-400">{statsToUse.motms || 0}</span>
                </div>
                <div className="bg-slate-950/40 border border-slate-800/60 px-2.5 py-2 rounded-xl flex justify-between items-center text-[11px]">
                    <span className="font-bold text-slate-500 uppercase">Hat-Tricks</span>
                    <span className="font-mono font-black text-pink-400">{statsToUse.hatTricks || 0}</span>
                </div>
            </div>

            {/* Match Log */}
            <PlayerMatchLog player={player} matches={matches} players={players} season={activeSeason} ratingWeights={ratingWeights} />

            {/* Compare */}
            {onCompare && (
                <button
                    type="button"
                    onClick={() => onCompare(player, activeSeason)}
                    aria-label={`Compare ${player.name} with another player`}
                    className="w-full mt-3 relative z-10 bg-slate-950/60 hover:bg-slate-800 border border-slate-700/80 text-slate-200 hover:text-white font-bold py-2.5 rounded-xl flex items-center justify-center gap-2 text-xs sm:text-sm transition-colors"
                >
                    <GitCompareArrows size={15} className="text-cyan-400" /> Compare with another player
                </button>
            )}
        </div>
    );
};

export default ModernPlayerProfile;
