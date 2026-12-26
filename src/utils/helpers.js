import SEED_DATA from './seedData';
import {
    deduplicateMatches,
    calculateMatchContributionRating,
    calculatePowerRating,
    getPlayerBaseTier,
    getLastFiveForm,
    safeNum
} from './statsEngine';
import { getMatchDate, isSameCalendarDay, formatMatchDate } from './matchHelpers';

export const mapRating = (val) => {
    if (!val) return 60;
    const base = 35 + (val * 12);
    return Math.min(Math.round(base + (val > 4.5 ? 4 : 0)), 99);
};

export const BASE_SEASONS = ['2026', '2027'];

// Determine which season year (e.g. '2026', '2027') a match belongs to based on its date
export const getMatchSeason = (m, now = new Date()) => {
    if (!m) return null;
    const date = getMatchDate(m);
    if (date) {
        return String(date.getFullYear());
    }
    if (m.season && /^\d{4}$/.test(String(m.season))) {
        return String(m.season);
    }
    // Newly created match with pending serverTimestamp() belongs to current calendar year
    const fallbackYear = now instanceof Date && !isNaN(now.getTime()) ? now.getFullYear() : new Date().getFullYear();
    return String(Math.max(2026, fallbackYear));
};

// Check whether a match belongs to a specific season ('all' or a 4-digit year string like '2026' / '2027')
export const isMatchInSeason = (m, season = 'all') => {
    if (!m) return false;
    if (!season || season === 'all') return true;
    return getMatchSeason(m) === String(season);
};

// Backwards-compatible alias
export const isMatchIn2026 = (m) => isMatchInSeason(m, '2026');

// Return the Firestore property name for manual adjustments for a given year (e.g. 'season2026', 'season2027')
export const getSeasonFieldName = (season) => `season${String(season)}`;

// Read manual adjustments stored on a player doc for a single season year
export const getSeasonManualStats = (player, season) => {
    if (!player || typeof player !== 'object' || !season || season === 'all') {
        return {};
    }
    const fieldName = getSeasonFieldName(season);
    const data = player[fieldName];
    return data && typeof data === 'object' ? data : {};
};

// Sum manual adjustments across all seasonYYYY maps on a player doc (season2026, season2027, ...)
export const getAllManualSeasonStats = (player) => {
    const totals = {
        gamesPlayed: 0,
        goals: 0,
        wins: 0,
        assists: 0,
        cleanSheets: 0,
        goalsFor: 0,
        goalsAgainst: 0,
        motms: 0,
        ownGoals: 0,
        hatTricks: 0
    };
    if (!player || typeof player !== 'object') return totals;

    Object.keys(player).forEach(key => {
        if (!/^season\d{4}$/.test(key)) return;
        const s = player[key];
        if (!s || typeof s !== 'object') return;
        totals.gamesPlayed += safeNum(s.games);
        totals.goals += safeNum(s.goals);
        totals.wins += safeNum(s.wins);
        totals.assists += safeNum(s.assists);
        totals.cleanSheets += safeNum(s.cleanSheets);
        totals.goalsFor += safeNum(s.goalsFor);
        totals.goalsAgainst += safeNum(s.goalsAgainst);
        totals.motms += safeNum(s.motms);
        totals.ownGoals += safeNum(s.ownGoals);
        totals.hatTricks += safeNum(s.hatTricks);
    });

    return totals;
};

// Collect all available season years (always includes 2026 & 2027, plus any newer years found in data)
export const getAvailableSeasons = (matches = [], players = [], now = new Date()) => {
    const years = new Set(BASE_SEASONS);
    const currentYear = now instanceof Date && !isNaN(now.getTime()) ? now.getFullYear() : new Date().getFullYear();
    if (currentYear >= 2026) {
        years.add(String(currentYear));
    }

    (matches || []).forEach(m => {
        const y = getMatchSeason(m, now);
        if (y && Number(y) >= 2026) years.add(y);
    });

    (players || []).forEach(p => {
        if (!p || typeof p !== 'object') return;
        Object.keys(p).forEach(key => {
            const match = /^season(\d{4})$/.exec(key);
            if (match && Number(match[1]) >= 2026) {
                years.add(match[1]);
            }
        });
    });

    return Array.from(years).sort((a, b) => Number(a) - Number(b));
};

// Default active season: stays on '2026' until a match is logged in 2027 (or later),
// then automatically defaults to the newest year with at least one tracked match.
export const getDefaultSeason = (matches = []) => {
    const cleanMatches = deduplicateMatches(matches);
    let latestSeasonYear = 2026;

    cleanMatches.forEach(m => {
        const y = Number(getMatchSeason(m));
        if (Number.isFinite(y) && y > latestSeasonYear) {
            latestSeasonYear = y;
        }
    });

    return String(latestSeasonYear);
};

// Retrieve pre-2026 historical baseline for a player, reconciling any top-level legacy edits
export const getPlayerHistoricalBaseline = (player, allMatchStats = null) => {
    if (!player || typeof player !== 'object') {
        return {
            gamesPlayed: 0,
            goals: 0,
            wins: 0,
            assists: 0,
            cleanSheets: 0,
            goalsFor: 0,
            goalsAgainst: 0,
            motms: 0,
            ownGoals: 0,
            hatTricks: 0
        };
    }

    const seed = SEED_DATA.find(s => s.name.toLowerCase() === (player.name || '').toLowerCase());

    const base = {
        gamesPlayed: Math.max(0, safeNum(player.historical?.gamesPlayed ?? (seed?.gamesPlayed || 0))),
        goals: Math.max(0, safeNum(player.historical?.goals ?? (seed?.goals || 0))),
        wins: Math.max(0, safeNum(player.historical?.wins ?? (seed?.wins || 0))),
        assists: Math.max(0, safeNum(player.historical?.assists ?? 0)),
        cleanSheets: Math.max(0, safeNum(player.historical?.cleanSheets ?? 0)),
        goalsFor: Math.max(0, safeNum(player.historical?.goalsFor ?? 0)),
        goalsAgainst: Math.max(0, safeNum(player.historical?.goalsAgainst ?? 0)),
        motms: Math.max(0, safeNum(player.historical?.motms ?? 0)),
        ownGoals: Math.max(0, safeNum(player.historical?.ownGoals ?? 0)),
        hatTricks: Math.max(0, safeNum(player.historical?.hatTricks ?? 0))
    };

    // If top-level player fields were manually incremented via All-Time Quick Stats or Legacy Importer
    // without updating player.historical, recover the difference so no tracked stats are lost.
    // Subtract all manual seasonYYYY adjustments too, since those also increment top-level fields
    // and are added separately in getPlayerStats — preventing double-counting.
    if (!player.historical && allMatchStats) {
        const manualSeasons = getAllManualSeasonStats(player);
        const fields = ['gamesPlayed', 'goals', 'wins', 'assists', 'cleanSheets', 'goalsFor', 'goalsAgainst', 'motms', 'ownGoals'];
        fields.forEach(f => {
            const topLevelVal = typeof player[f] === 'number' && Number.isFinite(player[f]) ? player[f] : 0;
            const matchVal = safeNum(allMatchStats[f]);
            const manualSeasonVal = safeNum(manualSeasons[f]);
            const impliedBaseline = Math.max(0, topLevelVal - matchVal - manualSeasonVal);
            if (impliedBaseline > base[f]) {
                base[f] = impliedBaseline;
            }
        });
    }

    return base;
};

// Calculate unified, accurate stats for a player for a given season ('all', '2026', '2027', ...)
export const getPlayerStats = (player, matches = [], season = 'all', customWeights = {}) => {
    if (!player || typeof player !== 'object') {
        return {
            goals: 0,
            wins: 0,
            gamesPlayed: 0,
            assists: 0,
            cleanSheets: 0,
            goalsFor: 0,
            goalsAgainst: 0,
            motms: 0,
            ownGoals: 0,
            hatTricks: 0,
            goalContrib: 0,
            winRate: 0,
            goalsPerGame: 0,
            assistsPerGame: 0,
            goalContributionsPerGame: 0,
            avgMatchRating: 0,
            trackedMatchesPlayed: 0,
            lastFiveForm: [],
            lastFiveFormSummary: 'N/A',
            lastFiveDetailed: []
        };
    }

    const isSpecificSeason = Boolean(season && season !== 'all');
    const cleanMatches = deduplicateMatches(matches);

    // Filter matches to the requested season (or keep all for career totals)
    const relevantMatches = isSpecificSeason
        ? cleanMatches.filter(m => isMatchInSeason(m, season))
        : cleanMatches;

    const matchStats = calculateStatsFromMatches(player, relevantMatches, customWeights);
    const allMatchStats = isSpecificSeason ? null : matchStats;

    let manualStats;
    if (isSpecificSeason) {
        const s = getSeasonManualStats(player, season);
        manualStats = {
            gamesPlayed: safeNum(s.games),
            goals: safeNum(s.goals),
            wins: safeNum(s.wins),
            assists: safeNum(s.assists),
            cleanSheets: safeNum(s.cleanSheets),
            goalsFor: safeNum(s.goalsFor),
            goalsAgainst: safeNum(s.goalsAgainst),
            motms: safeNum(s.motms),
            ownGoals: safeNum(s.ownGoals),
            hatTricks: safeNum(s.hatTricks)
        };
    } else {
        manualStats = getAllManualSeasonStats(player);
    }

    const baseline = isSpecificSeason
        ? { gamesPlayed: 0, goals: 0, wins: 0, assists: 0, cleanSheets: 0, goalsFor: 0, goalsAgainst: 0, motms: 0, ownGoals: 0, hatTricks: 0 }
        : getPlayerHistoricalBaseline(player, allMatchStats);

    const goals = Math.max(0, baseline.goals + matchStats.goals + manualStats.goals);
    const wins = Math.max(0, baseline.wins + matchStats.wins + manualStats.wins);
    const gamesPlayed = Math.max(0, baseline.gamesPlayed + matchStats.gamesPlayed + manualStats.gamesPlayed);
    const assists = Math.max(0, baseline.assists + matchStats.assists + manualStats.assists);
    const cleanSheets = Math.max(0, baseline.cleanSheets + matchStats.cleanSheets + manualStats.cleanSheets);
    const goalsFor = Math.max(0, baseline.goalsFor + matchStats.goalsFor + manualStats.goalsFor);
    const goalsAgainst = Math.max(0, baseline.goalsAgainst + matchStats.goalsAgainst + manualStats.goalsAgainst);
    const motms = Math.max(0, baseline.motms + (matchStats.motms || 0) + manualStats.motms);
    const ownGoals = Math.max(0, (baseline.ownGoals || 0) + (matchStats.ownGoals || 0) + manualStats.ownGoals);
    const hatTricks = Math.max(0, (baseline.hatTricks || 0) + (matchStats.hatTricks || 0) + manualStats.hatTricks);

    const goalContrib = goals + assists;
    const winRate = gamesPlayed > 0 ? Math.min(100, Math.max(0, (wins / gamesPlayed) * 100)) : 0;
    const goalsPerGame = gamesPlayed > 0 ? goals / gamesPlayed : 0;
    const assistsPerGame = gamesPlayed > 0 ? assists / gamesPlayed : 0;
    const goalContributionsPerGame = gamesPlayed > 0 ? goalContrib / gamesPlayed : 0;

    const formInfo = getLastFiveForm(player, cleanMatches, season, customWeights);
    const powerInfo = calculatePowerRating(player, cleanMatches, customWeights);
    const trackedCount = matchStats.gamesPlayed || 0;
    const baseTier = getPlayerBaseTier(player);
    // Lightly smoothed season rating (2-game prior) for fair standings ranking without letting 1-game flukes jump veterans
    const standingsRating = trackedCount > 0
        ? Number((((matchStats.totalMatchRating || 0) + baseTier.rating * 2) / (trackedCount + 2)).toFixed(2))
        : 0;

    return {
        goals,
        wins,
        gamesPlayed,
        assists,
        cleanSheets,
        goalsFor,
        goalsAgainst,
        motms,
        ownGoals,
        hatTricks,
        goalContrib,
        winRate,
        goalsPerGame,
        assistsPerGame,
        goalContributionsPerGame,
        avgMatchRating: matchStats.avgMatchRating || 0,
        bestMatchRating: matchStats.bestMatchRating || 0,
        bestMatchInfo: matchStats.bestMatchInfo || null,
        avgGoalsAgainst: matchStats.avgGoalsAgainst || 0,
        standingsRating,
        powerRating: powerInfo.powerRating,
        rollingAvgRating: powerInfo.rollingAvg,
        recentTrackedCount: powerInfo.recentCount,
        baseTier: powerInfo.baseTier,
        trackedMatchesPlayed: trackedCount,
        lastFiveForm: formInfo.results,
        lastFiveFormSummary: formInfo.summary,
        lastFiveDetailed: formInfo.detailed,
        lastFiveAvgRating: formInfo.averageRating
    };
};

// Calculate stats dynamically from a list of matches (handles deduplication, incomplete records, and 0-10 Match Rating)
export const calculateStatsFromMatches = (player, matches = [], customWeights = {}) => {
    let stats = {
        goals: 0,
        wins: 0,
        gamesPlayed: 0,
        assists: 0,
        cleanSheets: 0,
        goalsFor: 0,
        goalsAgainst: 0,
        ownGoals: 0,
        hatTricks: 0,
        motms: 0,
        totalMatchRating: 0,
        avgMatchRating: 0,
        bestMatchRating: 0,
        bestMatchInfo: null,
        avgGoalsAgainst: 0
    };

    if (!player || !player.id) return stats;

    const cleanMatches = deduplicateMatches(matches);

    cleanMatches.forEach(m => {
        const pStats = m.stats && m.stats[player.id];
        if (pStats && typeof pStats === 'object') {
            const pGoals = Math.max(0, safeNum(pStats.goals));
            const pWins = Math.max(0, safeNum(pStats.win));
            const pAssists = Math.max(0, safeNum(pStats.assists));
            const pGF = Math.max(0, safeNum(pStats.goalsFor));
            const pGA = Math.max(0, safeNum(pStats.goalsAgainst));
            const pOG = Math.max(0, safeNum(pStats.ownGoals));
            const isMotm = m.motm === player.id;

            stats.gamesPlayed++;
            stats.goals += pGoals;
            stats.wins += pWins;
            stats.assists += pAssists;
            if (pStats.cleanSheet) stats.cleanSheets++;
            stats.goalsFor += pGF;
            stats.goalsAgainst += pGA;
            stats.ownGoals += pOG;
            if (pGoals >= 3) stats.hatTricks++;
            if (isMotm) stats.motms++;

            const matchRating = calculateMatchContributionRating(pStats, isMotm, customWeights);
            stats.totalMatchRating += matchRating;

            if (matchRating > stats.bestMatchRating) {
                const labels = m.teamLabels || { blue: 'Blue', white: 'White' };
                const isBlue = pStats.team === 'blue';
                const teamLabel = isBlue ? labels.blue : labels.white;
                const oppLabel = isBlue ? labels.white : labels.blue;
                stats.bestMatchRating = matchRating;
                stats.bestMatchInfo = {
                    rating: matchRating,
                    goals: pGoals,
                    assists: pAssists,
                    cleanSheet: Boolean(pStats.cleanSheet),
                    isMotm,
                    scoreline: `${teamLabel} ${pGF}–${pGA} ${oppLabel}`,
                    dateLabel: formatMatchDate(m)
                };
            }
        }
    });

    stats.avgMatchRating = stats.gamesPlayed > 0
        ? Number((stats.totalMatchRating / stats.gamesPlayed).toFixed(1))
        : 0;
    stats.avgGoalsAgainst = stats.gamesPlayed > 0
        ? Number((stats.goalsAgainst / stats.gamesPlayed).toFixed(1))
        : 0;

    return stats;
};
export const calculateOverall = (player, statsOverride = null, streaks = null, forceDynamic = false) => {
    let baseRating;

    // Only use manual ratings if we aren't forcing dynamic stat calculation
    if (player.ratings && !forceDynamic) {
        const { fitness, control, shooting, defense } = player.ratings;
        const avg = (fitness * 1.0 + control * 1.2 + shooting * 1.0 + defense * 0.8) / 4;
        baseRating = mapRating(avg);
    } else {
        const goals = statsOverride ? statsOverride.goals : (player.goals || 0);
        const wins = statsOverride ? statsOverride.wins : (player.wins || 0);
        const gamesPlayed = statsOverride ? statsOverride.gamesPlayed : (player.gamesPlayed || 0);

        const assists = statsOverride ? (statsOverride.assists || 0) : (player.assists || 0);
        const cleanSheets = statsOverride ? (statsOverride.cleanSheets || 0) : (player.cleanSheets || 0);
        const motms = statsOverride ? (statsOverride.motms || 0) : (player.motms || 0);

        if (!gamesPlayed || gamesPlayed === 0) return 60;

        // Base rating starts at 60 to allow a wider bell curve for lower-impact players
        let rating = 60;

        // 1. Accumulation Bonus (Volume/Elo)
        const gamesBonus = Math.min(gamesPlayed * 0.1, 5);
        const winsBonus = Math.min(wins * 0.2, 5);
        const motmsBonus = Math.min(motms * 0.5, 5);

        rating += gamesBonus + winsBonus + motmsBonus;

        // 2. Performance Bonus via Bayesian Smoothing
        // Add 2 dummy games of 0 stats if player has fewer than 5 games.
        // This stops 1-game wonders from getting 99 ratings without reading all-time history.
        const smoothingGames = gamesPlayed < 5 ? 2 : 0;
        const adjustedGames = gamesPlayed + smoothingGames;

        const goalsPerGame = goals / adjustedGames;
        const assistsPerGame = assists / adjustedGames;
        const csPerGame = cleanSheets / adjustedGames;
        const winRate = wins / adjustedGames;

        // Higher multi-caps to compensate for lower baseline so elite veterans still hit 99
        const goalsBonus = Math.min(goalsPerGame * 7, 12);
        const assistsBonus = Math.min(assistsPerGame * 5, 8);
        const csBonus = Math.min(csPerGame * 12, 12);
        const winBonus = winRate * 12;

        rating += goalsBonus + assistsBonus + csBonus + winBonus;

        baseRating = Math.round(rating);
    }

    let modifier = 0;
    if (streaks) {
        // Form Bonus (Max +5 for max form score of 20)
        modifier += Math.round((streaks.formScore || 0) / 4);

        // Streak Bonus (e.g., +1 for win/goal/assist/cs streak >= 3)
        if (streaks.winStreak >= 3) modifier += 1;
        if (streaks.goalStreak >= 3) modifier += 1;
        if (streaks.assistStreak >= 3) modifier += 1;
        if (streaks.cleanSheetStreak >= 3) modifier += 1;

        // Inactivity Penalty (e.g., -1 for every week missed after 2 weeks, max -5)
        if (streaks.weeksSinceLastPlayed > 2) {
            modifier -= Math.min(streaks.weeksSinceLastPlayed - 2, 5);
        }
    }

    return Math.min(baseRating + modifier, 99);
};

export const compressImage = (file) => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = (event) => {
            const img = new Image();
            img.src = event.target.result;
            img.onload = () => {
                const canvas = document.createElement('canvas');
                const MAX_WIDTH = 300;
                const scaleSize = MAX_WIDTH / img.width;
                canvas.width = MAX_WIDTH;
                canvas.height = img.height * scaleSize;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                resolve(canvas.toDataURL('image/jpeg', 0.7));
            };
        };
        reader.onerror = (error) => reject(error);
    });
};

export const calculateStreaks = (player, matches) => {
    const sortedMatches = deduplicateMatches(matches);
    const playerMatches = sortedMatches.filter(m => m.stats && m.stats[player.id] && typeof m.stats[player.id] === 'object');

    let winStreak = 0;
    let goalStreak = 0;
    let assistStreak = 0;
    let cleanSheetStreak = 0;
    let lossStreak = 0;
    let playedStreak = 0;
    let weeksSinceLastPlayed = 0;
    const last5 = [];

    let formScore = 0;

    // Calculate Weeks Since Last Played using normalized match dates
    if (playerMatches.length > 0) {
        const mostRecentMatch = sortedMatches[0];
        const lastMatchDate = getMatchDate(playerMatches[0]);
        const currentMatchDate = getMatchDate(mostRecentMatch);
        if (lastMatchDate && currentMatchDate) {
            const diffTime = Math.abs(currentMatchDate.getTime() - lastMatchDate.getTime());
            weeksSinceLastPlayed = Math.floor(diffTime / (1000 * 60 * 60 * 24 * 7));
        }
    } else if (sortedMatches.length > 0 && getMatchDate(sortedMatches[0])) {
        weeksSinceLastPlayed = 99; // Never played in tracked matches
    }

    // Played Streak counts consecutive match nights (so on a Big Night with Game 1 & Game 2,
    // playing either game keeps the streak alive).
    const matchNights = [];
    for (let i = 0; i < sortedMatches.length; i++) {
        const m = sortedMatches[i];
        const lastNight = matchNights[matchNights.length - 1];
        if (lastNight && isSameCalendarDay(lastNight[0], m)) {
            lastNight.push(m);
        } else {
            matchNights.push([m]);
        }
    }

    for (let i = 0; i < matchNights.length; i++) {
        const playedOnNight = matchNights[i].some(m => m.stats && m.stats[player.id] && typeof m.stats[player.id] === 'object');
        if (playedOnNight) {
            playedStreak++;
        } else {
            break;
        }
    }

    for (let i = 0; i < playerMatches.length; i++) {
        const m = playerMatches[i];
        const stats = m.stats[player.id] || {};
        const winVal = safeNum(stats.win);
        const goalsVal = safeNum(stats.goals);
        const assistsVal = safeNum(stats.assists);

        // Win Streak
        if (winVal === 1) {
            if (i === winStreak) winStreak++;
        }

        // Loss Streak
        if (winVal === 0) {
            if (i === lossStreak) lossStreak++;
        }

        // Goal Streak
        if (goalsVal > 0) {
            if (i === goalStreak) goalStreak++;
        }

        // Assist Streak
        if (assistsVal > 0) {
            if (i === assistStreak) assistStreak++;
        }

        // Clean Sheet Streak
        if (stats.cleanSheet) {
            if (i === cleanSheetStreak) cleanSheetStreak++;
        }

        // Last 5 Games & Form Score
        if (i < 5) {
            if (winVal === 1) {
                last5.push('W');
                formScore += 3;
            } else if (winVal === 0.5) {
                last5.push('D');
                formScore += 1;
            } else {
                last5.push('L');
            }

            formScore += goalsVal * 1;
            formScore += assistsVal * 0.5;
            if (stats.cleanSheet) formScore += 0.5;
        }
    }

    return {
        winStreak,
        lossStreak,
        goalStreak,
        assistStreak,
        cleanSheetStreak,
        playedStreak,
        last5,
        formScore: Math.min(formScore, 20),
        weeksSinceLastPlayed
    };
};
