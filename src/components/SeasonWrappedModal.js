import React, { useEffect, useMemo, useState } from 'react';
import {
    X,
    Sparkles,
    Share2,
    RefreshCw,
    CheckCircle2,
    AlertCircle,
    Trophy,
    Flame,
    Users,
    Rocket,
    Copy,
    Check
} from 'lucide-react';
import { doc, onSnapshot, setDoc, serverTimestamp } from 'firebase/firestore';
import { db, PROJECT_ID, COLLECTIONS } from '../services/firebase';
import { BASE_SEASONS } from '../utils/helpers';
import {
    buildSeasonWrappedPayload,
    buildDeterministicSeasonWrapped,
    validateSeasonWrappedResponse,
    isSeasonWrappedCachedAndValid,
    buildShareableWrappedText,
    generateSeasonWrappedFromServer
} from '../services/seasonWrappedService';

const AWARD_CARDS = [
    { key: 'mvp', title: 'Player of the Season', emoji: '🏆', accent: 'border-yellow-500/40 bg-yellow-500/5', badge: 'text-yellow-400' },
    { key: 'goldenBoot', title: 'Golden Boot', emoji: '👟', accent: 'border-pink-500/40 bg-pink-500/5', badge: 'text-pink-400' },
    { key: 'playmaker', title: 'Playmaker', emoji: '🎯', accent: 'border-cyan-500/40 bg-cyan-500/5', badge: 'text-cyan-400' },
    { key: 'goldenGlove', title: 'Golden Glove', emoji: '🧤', accent: 'border-teal-500/40 bg-teal-500/5', badge: 'text-teal-400' },
    { key: 'mostWins', title: 'Victory Leader', emoji: '👑', accent: 'border-emerald-500/40 bg-emerald-500/5', badge: 'text-emerald-400' },
    { key: 'motmKing', title: 'MOTM King', emoji: '⭐', accent: 'border-amber-500/40 bg-amber-500/5', badge: 'text-amber-400' },
    { key: 'ironman', title: 'Ironman', emoji: '💪', accent: 'border-blue-500/40 bg-blue-500/5', badge: 'text-blue-400' }
];

const SeasonWrappedModal = ({
    initialSeason = '2026',
    availableSeasons = BASE_SEASONS,
    players = [],
    matches = [],
    ratingWeights = {},
    playerStreaks = {},
    isAdmin = false,
    onSelectPlayer = null,
    onClose
}) => {
    const [activeSeason, setActiveSeason] = useState(
        initialSeason && initialSeason !== 'all' ? String(initialSeason) : (availableSeasons[0] || '2026')
    );
    const [cachedDoc, setCachedDoc] = useState(null);
    const [isGenerating, setIsGenerating] = useState(false);
    const [error, setError] = useState(null);
    const [copied, setCopied] = useState(false);

    // Subscribe to the cached Season Wrapped doc in Firestore
    useEffect(() => {
        setCachedDoc(null);
        setError(null);
        const docRef = doc(
            db,
            'artifacts',
            PROJECT_ID,
            'public',
            'data',
            COLLECTIONS.SETTINGS,
            `seasonWrapped_${activeSeason}`
        );
        const unsub = onSnapshot(
            docRef,
            (snap) => {
                setCachedDoc(snap.exists() ? snap.data() : null);
            },
            (err) => {
                console.error('Failed to read cached Season Wrapped:', err);
            }
        );
        return () => unsub();
    }, [activeSeason]);

    const payload = useMemo(
        () => buildSeasonWrappedPayload(activeSeason, players, matches, ratingWeights, playerStreaks),
        [activeSeason, players, matches, ratingWeights, playerStreaks]
    );

    const cacheIsFresh = useMemo(
        () => (payload ? isSeasonWrappedCachedAndValid(cachedDoc, payload.fingerprint) : false),
        [cachedDoc, payload]
    );

    const cacheHasValidContent = useMemo(
        () => (cachedDoc ? validateSeasonWrappedResponse(cachedDoc).valid : false),
        [cachedDoc]
    );

    const activeWrapped = useMemo(() => {
        if (!payload) return null;
        if (cachedDoc) {
            const check = validateSeasonWrappedResponse(cachedDoc);
            if (check.valid) {
                return {
                    ...check.data,
                    isAiCached: true,
                    isStale: cachedDoc.fingerprint !== payload.fingerprint,
                    model: cachedDoc.model || 'anthropic/claude-haiku-5.5',
                    generatedAt: cachedDoc.generatedAt || null
                };
            }
        }
        const fallback = buildDeterministicSeasonWrapped(payload);
        return fallback
            ? { ...fallback, isAiCached: false, isStale: false, model: 'Code Engine' }
            : null;
    }, [cachedDoc, payload]);

    const findPlayer = (pid) => players.find((p) => p.id === pid) || null;

    const handleGenerateAi = async () => {
        if (!payload || isGenerating) return;
        setIsGenerating(true);
        setError(null);
        try {
            const aiWrapped = await generateSeasonWrappedFromServer(payload);
            const docRef = doc(
                db,
                'artifacts',
                PROJECT_ID,
                'public',
                'data',
                COLLECTIONS.SETTINGS,
                `seasonWrapped_${activeSeason}`
            );
            await setDoc(docRef, {
                ...aiWrapped,
                updatedAt: serverTimestamp()
            });
        } catch (err) {
            console.warn('Season Wrapped AI generation error:', err);
            setError(err.message || 'AI Season Wrapped service unavailable.');
        } finally {
            setIsGenerating(false);
        }
    };

    const handleShare = async (forceCopy = false) => {
        if (!payload || !activeWrapped) return;
        const text = buildShareableWrappedText(payload, activeWrapped);
        if (!text) return;

        try {
            if (!forceCopy && navigator.share) {
                await navigator.share({
                    title: `Friday Night Football — ${activeSeason} Season Wrapped`,
                    text
                });
                return;
            }
            await navigator.clipboard.writeText(text);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch (err) {
            if (err?.name !== 'AbortError') {
                try {
                    await navigator.clipboard.writeText(text);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                } catch (_) {
                    alert('Could not copy Season Wrapped text.');
                }
            }
        }
    };

    const handlePlayerTap = (pid) => {
        if (!onSelectPlayer || !pid) return;
        const player = findPlayer(pid);
        if (player) {
            onClose();
            onSelectPlayer(player, activeSeason);
        }
    };

    return (
        <div
            className="fixed inset-0 bg-black/85 backdrop-blur-sm z-50 flex items-start justify-center p-2.5 sm:p-4 overflow-y-auto pt-safe pb-safe"
            role="dialog"
            aria-modal="true"
            aria-label={`${activeSeason} Season Wrapped`}
            onClick={onClose}
        >
            <div
                className="relative w-full max-w-3xl my-2 sm:my-6 bg-slate-900 border border-slate-700/90 rounded-2xl shadow-2xl overflow-hidden"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Top Header Bar */}
                <div className="sticky top-0 z-20 bg-slate-950/95 backdrop-blur-md border-b border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <div className="p-1.5 rounded-lg bg-gradient-to-br from-purple-500/30 to-pink-500/30 border border-purple-500/40">
                            <Sparkles size={16} className="text-purple-300" />
                        </div>
                        <div>
                            <h2 className="text-sm sm:text-base font-black uppercase tracking-wider text-white leading-tight">
                                Season Wrapped
                            </h2>
                            <span className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">
                                Friday Night Football Awards
                            </span>
                        </div>
                    </div>

                    <div className="flex items-center gap-2 ml-auto">
                        <div className="flex bg-slate-900 rounded-lg p-0.5 border border-slate-800">
                            {availableSeasons.map((year) => (
                                <button
                                    key={year}
                                    type="button"
                                    onClick={() => setActiveSeason(year)}
                                    className={`px-2.5 py-1 rounded-md text-xs font-bold transition-all ${
                                        activeSeason === year
                                            ? 'bg-gradient-to-r from-purple-600 to-pink-600 text-white shadow-sm'
                                            : 'text-slate-400 hover:text-white'
                                    }`}
                                >
                                    {year}
                                </button>
                            ))}
                        </div>
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Close Season Wrapped"
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700"
                        >
                            <X size={16} />
                        </button>
                    </div>
                </div>

                {/* Body */}
                <div className="p-4 sm:p-6 space-y-5">
                    {!payload || !activeWrapped ? (
                        <div className="text-center py-12 px-4 bg-slate-950/60 rounded-2xl border border-slate-800">
                            <Trophy size={36} className="mx-auto text-slate-600 mb-3" />
                            <h3 className="text-lg font-black text-white mb-1">No {activeSeason} Stats Yet</h3>
                            <p className="text-sm text-slate-400 max-w-md mx-auto">
                                Log your first {activeSeason} match and your {activeSeason} Season Wrapped awards, storylines, and Dynamic Duo will unlock automatically.
                            </p>
                        </div>
                    ) : (
                        <>
                            {/* Hero Banner */}
                            <div className="relative overflow-hidden rounded-2xl border border-purple-500/30 bg-gradient-to-br from-purple-950/70 via-slate-900 to-emerald-950/50 p-5 sm:p-6">
                                <div className="absolute -top-12 -right-12 w-40 h-40 rounded-full bg-pink-500/15 blur-3xl pointer-events-none" />
                                <div className="absolute -bottom-12 -left-12 w-40 h-40 rounded-full bg-cyan-500/15 blur-3xl pointer-events-none" />

                                <div className="relative z-10">
                                    <div className="flex flex-wrap items-center gap-2 mb-2.5">
                                        <span className="text-[10px] font-black uppercase tracking-widest px-2.5 py-0.5 rounded-full bg-purple-500/20 text-purple-200 border border-purple-400/30">
                                            {activeSeason} Season Review
                                        </span>
                                        {activeWrapped.isAiCached ? (
                                            <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                                <CheckCircle2 size={10} /> AI Wrapped
                                            </span>
                                        ) : (
                                            <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-slate-800/90 text-slate-300 border border-slate-700">
                                                Verified Stats Draft
                                            </span>
                                        )}
                                        {activeWrapped.isStale && isAdmin && (
                                            <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                                New matches added — refresh available
                                            </span>
                                        )}
                                    </div>

                                    <h3 className="text-xl sm:text-3xl font-black text-white tracking-tight leading-tight">
                                        {activeWrapped.headline}
                                    </h3>
                                    <p className="text-xs sm:text-sm text-purple-200/90 font-semibold mt-1.5">
                                        {activeWrapped.tagline}
                                    </p>

                                    {/* 4-Stat Hero Strip */}
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-5">
                                        <div className="bg-slate-950/75 border border-slate-800/90 rounded-xl p-3 text-center">
                                            <div className="text-xl sm:text-2xl font-black font-mono text-white">
                                                {payload.totals.trackedMatches}
                                            </div>
                                            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                                Matches
                                            </div>
                                        </div>
                                        <div className="bg-slate-950/75 border border-slate-800/90 rounded-xl p-3 text-center">
                                            <div className="text-xl sm:text-2xl font-black font-mono text-pink-400">
                                                {payload.totals.totalGoals}
                                            </div>
                                            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                                Goals Scored
                                            </div>
                                        </div>
                                        <div className="bg-slate-950/75 border border-slate-800/90 rounded-xl p-3 text-center">
                                            <div className="text-xl sm:text-2xl font-black font-mono text-cyan-400">
                                                {payload.totals.avgGoalsPerMatch}
                                            </div>
                                            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                                Goals / Match
                                            </div>
                                        </div>
                                        <div className="bg-slate-950/75 border border-slate-800/90 rounded-xl p-3 text-center">
                                            <div className="text-xl sm:text-2xl font-black font-mono text-emerald-400">
                                                {payload.totals.activePlayers}
                                            </div>
                                            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                                Active Ballers
                                            </div>
                                        </div>
                                    </div>

                                    {/* Extra Milestone Chips */}
                                    {(payload.totals.totalHatTricks > 0 ||
                                        payload.totals.totalPenaltyShootouts > 0 ||
                                        payload.totals.totalCleanSheetMatches > 0 ||
                                        payload.totals.bigNightsCount > 0) && (
                                        <div className="flex flex-wrap gap-1.5 mt-3">
                                            {payload.totals.totalHatTricks > 0 && (
                                                <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-slate-950/70 border border-slate-800 text-slate-200">
                                                    🎩 {payload.totals.totalHatTricks} Hat-Trick{payload.totals.totalHatTricks === 1 ? '' : 's'}
                                                </span>
                                            )}
                                            {payload.totals.totalCleanSheetMatches > 0 && (
                                                <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-slate-950/70 border border-slate-800 text-slate-200">
                                                    🧤 {payload.totals.totalCleanSheetMatches} Shutout{payload.totals.totalCleanSheetMatches === 1 ? '' : 's'}
                                                </span>
                                            )}
                                            {payload.totals.totalPenaltyShootouts > 0 && (
                                                <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-slate-950/70 border border-slate-800 text-slate-200">
                                                    🎯 {payload.totals.totalPenaltyShootouts} PK Shootout{payload.totals.totalPenaltyShootouts === 1 ? '' : 's'}
                                                </span>
                                            )}
                                            {payload.totals.bigNightsCount > 0 && (
                                                <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-slate-950/70 border border-slate-800 text-slate-200">
                                                    🔥 {payload.totals.bigNightsCount} Big Night{payload.totals.bigNightsCount === 1 ? '' : 's'}
                                                </span>
                                            )}
                                        </div>
                                    )}
                                </div>
                            </div>

                            {isGenerating && (
                                <div className="flex items-center gap-2 text-xs text-purple-300 bg-purple-950/40 border border-purple-500/30 rounded-xl px-3.5 py-2.5">
                                    <RefreshCw size={14} className="animate-spin flex-shrink-0" />
                                    <span>Generating {activeSeason} Season Wrapped via Claude Haiku 5.5…</span>
                                </div>
                            )}

                            {error && (
                                <div className="flex items-center gap-2 text-xs text-amber-300 bg-amber-950/30 border border-amber-500/30 rounded-xl px-3.5 py-2.5">
                                    <AlertCircle size={14} className="flex-shrink-0 text-amber-400" />
                                    <span>{error} Showing verified local Wrapped.</span>
                                </div>
                            )}

                            {/* Season Story */}
                            <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-4 sm:p-5">
                                <h4 className="text-xs font-black uppercase tracking-wider text-cyan-400 mb-2">
                                    The {activeSeason} Story
                                </h4>
                                <p className="text-sm text-slate-200 leading-relaxed">
                                    {activeWrapped.seasonStory}
                                </p>

                                {(payload.matchHighlights?.highestScoringMatch || payload.matchHighlights?.biggestBlowout) && (
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-4 pt-3 border-t border-slate-800/80">
                                        {payload.matchHighlights.highestScoringMatch && (
                                            <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3">
                                                <span className="text-[10px] font-black uppercase tracking-wider text-orange-400 block">
                                                    🎢 Goal Fest of the Year
                                                </span>
                                                <div className="text-sm font-black text-white mt-0.5">
                                                    {payload.matchHighlights.highestScoringMatch.scoreline}
                                                </div>
                                                <span className="text-[11px] text-slate-400">
                                                    {payload.matchHighlights.highestScoringMatch.totalGoals} total goals · {payload.matchHighlights.highestScoringMatch.dateLabel}
                                                </span>
                                            </div>
                                        )}
                                        {payload.matchHighlights.biggestBlowout && (
                                            <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3">
                                                <span className="text-[10px] font-black uppercase tracking-wider text-red-400 block">
                                                    💥 Biggest Statement Win
                                                </span>
                                                <div className="text-sm font-black text-white mt-0.5">
                                                    {payload.matchHighlights.biggestBlowout.scoreline}
                                                </div>
                                                <span className="text-[11px] text-slate-400">
                                                    +{payload.matchHighlights.biggestBlowout.margin} goal margin · {payload.matchHighlights.biggestBlowout.dateLabel}
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* Trophy Room — Awards Grid */}
                            <div>
                                <h4 className="text-xs font-black uppercase tracking-wider text-slate-300 mb-3 flex items-center gap-1.5">
                                    <Trophy size={14} className="text-yellow-400" /> End-of-Season Awards
                                </h4>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    {AWARD_CARDS.map((card) => {
                                        const winner = payload.awards[card.key];
                                        if (!winner) return null;
                                        const playerObj = findPlayer(winner.playerId);
                                        const blurb = activeWrapped.awardBlurbs?.[card.key];

                                        return (
                                            <button
                                                key={card.key}
                                                type="button"
                                                onClick={() => handlePlayerTap(winner.playerId)}
                                                className={`text-left rounded-2xl border p-3.5 transition-all hover:scale-[1.01] ${card.accent}`}
                                            >
                                                <div className="flex items-center justify-between gap-2 mb-2">
                                                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                                                        <span>{card.emoji}</span> {card.title}
                                                    </span>
                                                    <span className={`font-mono font-black text-sm ${card.badge}`}>
                                                        {winner.metricValue}
                                                    </span>
                                                </div>
                                                <div className="flex items-center gap-2.5">
                                                    <div className="w-10 h-10 rounded-full border border-slate-700 bg-slate-800 overflow-hidden shrink-0">
                                                        <img
                                                            src={playerObj?.photoUrl || '/logo.png'}
                                                            alt={winner.name}
                                                            className="w-full h-full object-cover"
                                                        />
                                                    </div>
                                                    <div className="min-w-0 flex-1">
                                                        <div className="font-black text-white text-sm truncate">
                                                            {winner.name}
                                                        </div>
                                                        <div className="text-[11px] text-slate-400 truncate">
                                                            {winner.detail}
                                                        </div>
                                                    </div>
                                                </div>
                                                {blurb && (
                                                    <p className="text-xs text-slate-300 mt-2.5 leading-relaxed">
                                                        {blurb}
                                                    </p>
                                                )}
                                            </button>
                                        );
                                    })}

                                    {/* Single-Match Masterclass */}
                                    {payload.awards.singleMatchMasterclass && (() => {
                                        const perf = payload.awards.singleMatchMasterclass;
                                        const playerObj = findPlayer(perf.playerId);
                                        const blurb = activeWrapped.awardBlurbs?.singleMatchMasterclass;
                                        return (
                                            <button
                                                type="button"
                                                onClick={() => handlePlayerTap(perf.playerId)}
                                                className="text-left rounded-2xl border border-orange-500/40 bg-orange-500/5 p-3.5 transition-all hover:scale-[1.01]"
                                            >
                                                <div className="flex items-center justify-between gap-2 mb-2">
                                                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                                                        <Flame size={12} className="text-orange-400" /> Single-Match Masterclass
                                                    </span>
                                                    <span className="font-mono font-black text-sm text-orange-400">
                                                        {perf.rating.toFixed(1)}/10
                                                    </span>
                                                </div>
                                                <div className="flex items-center gap-2.5">
                                                    <div className="w-10 h-10 rounded-full border border-slate-700 bg-slate-800 overflow-hidden shrink-0">
                                                        <img
                                                            src={playerObj?.photoUrl || '/logo.png'}
                                                            alt={perf.name}
                                                            className="w-full h-full object-cover"
                                                        />
                                                    </div>
                                                    <div className="min-w-0 flex-1">
                                                        <div className="font-black text-white text-sm truncate">
                                                            {perf.name}
                                                        </div>
                                                        <div className="text-[11px] text-slate-400 truncate">
                                                            {perf.goals}G · {perf.assists}A · {perf.scoreline} ({perf.dateLabel})
                                                        </div>
                                                    </div>
                                                </div>
                                                {blurb && (
                                                    <p className="text-xs text-slate-300 mt-2.5 leading-relaxed">
                                                        {blurb}
                                                    </p>
                                                )}
                                            </button>
                                        );
                                    })()}

                                    {/* Dynamic Duo */}
                                    {payload.awards.dynamicDuo && (() => {
                                        const duo = payload.awards.dynamicDuo;
                                        const playerA = findPlayer(duo.playerAId);
                                        const playerB = findPlayer(duo.playerBId);
                                        const blurb = activeWrapped.awardBlurbs?.dynamicDuo;
                                        return (
                                            <div className="rounded-2xl border border-purple-500/40 bg-purple-500/5 p-3.5 sm:col-span-2">
                                                <div className="flex items-center justify-between gap-2 mb-2">
                                                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                                                        <Users size={12} className="text-purple-400" /> Dynamic Duo (Best Chemistry)
                                                    </span>
                                                    <span className="font-mono font-black text-sm text-purple-300">
                                                        {duo.winRate}% Win Rate
                                                    </span>
                                                </div>
                                                <div className="flex items-center gap-3">
                                                    <div className="flex -space-x-2 shrink-0">
                                                        <img
                                                            src={playerA?.photoUrl || '/logo.png'}
                                                            alt={duo.playerAName}
                                                            className="w-10 h-10 rounded-full border-2 border-slate-900 bg-slate-800 object-cover"
                                                        />
                                                        <img
                                                            src={playerB?.photoUrl || '/logo.png'}
                                                            alt={duo.playerBName}
                                                            className="w-10 h-10 rounded-full border-2 border-slate-900 bg-slate-800 object-cover"
                                                        />
                                                    </div>
                                                    <div className="min-w-0 flex-1">
                                                        <div className="font-black text-white text-sm truncate">
                                                            {duo.playerAName} & {duo.playerBName}
                                                        </div>
                                                        <div className="text-[11px] text-slate-400">
                                                            {duo.winsTogether}W in {duo.gamesTogether} shared games · {duo.combinedGA} combined G+A
                                                        </div>
                                                    </div>
                                                </div>
                                                {blurb && (
                                                    <p className="text-xs text-slate-300 mt-2.5 leading-relaxed">
                                                        {blurb}
                                                    </p>
                                                )}
                                            </div>
                                        );
                                    })()}
                                </div>
                            </div>

                            {/* Studio Verdict & Next Season Look-Ahead */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4">
                                    <span className="text-[10px] font-black uppercase tracking-wider text-amber-400 block mb-1.5">
                                        🎙️ Studio Verdict
                                    </span>
                                    <p className="text-xs sm:text-sm text-amber-100 leading-relaxed">
                                        {activeWrapped.punditVerdict}
                                    </p>
                                </div>
                                <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-4">
                                    <span className="text-[10px] font-black uppercase tracking-wider text-emerald-400 flex items-center gap-1 mb-1.5">
                                        <Rocket size={12} /> Bring on {payload.nextSeason}
                                    </span>
                                    <p className="text-xs sm:text-sm text-emerald-100 leading-relaxed">
                                        {activeWrapped.lookAhead}
                                    </p>
                                </div>
                            </div>
                        </>
                    )}
                </div>

                {/* Sticky Footer Actions */}
                <div className="sticky bottom-0 z-20 bg-slate-950/95 backdrop-blur-md border-t border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        {isAdmin && payload && (
                            <button
                                type="button"
                                onClick={handleGenerateAi}
                                disabled={isGenerating}
                                className="bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-500 hover:to-pink-500 disabled:opacity-50 text-white font-bold px-3.5 py-2 rounded-xl text-xs flex items-center gap-1.5 shadow-lg"
                            >
                                <Sparkles size={14} className={isGenerating ? 'animate-spin' : ''} />
                                {isGenerating
                                    ? 'Generating…'
                                    : cacheHasValidContent
                                    ? cacheIsFresh
                                        ? 'Regenerate AI'
                                        : 'Refresh AI Wrapped'
                                    : 'Generate AI Wrapped'}
                            </button>
                        )}
                    </div>

                    <div className="flex items-center gap-2 ml-auto">
                        {payload && activeWrapped && (
                            <>
                                <button
                                    type="button"
                                    onClick={() => handleShare(true)}
                                    className="bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold px-3 py-2 rounded-xl text-xs flex items-center gap-1.5"
                                >
                                    {copied ? <Check size={14} className="text-green-400" /> : <Copy size={14} />}
                                    {copied ? 'Copied!' : 'Copy'}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleShare(false)}
                                    className="bg-blue-600 hover:bg-blue-500 text-white font-bold px-3.5 py-2 rounded-xl text-xs flex items-center gap-1.5 shadow-lg"
                                >
                                    <Share2 size={14} /> Share Wrapped
                                </button>
                            </>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default SeasonWrappedModal;
