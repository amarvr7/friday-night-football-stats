import { isMatchInSeason } from './helpers';
import { getMatchDate } from './matchHelpers';

// Default configurable weights for the pickup-calibrated 0-10 Match Rating
export const DEFAULT_RATING_WEIGHTS = {
    baseline: 6.0,
    goalWeight: 0.8,           // 1st goal (+0.8), diminishing on 2nd/3rd/4th+
    assistWeight: 0.55,        // 1st assist (+0.55), diminishing on 2nd/3rd+
    winBonus: 0.7,
    drawBonus: 0.2,
    lossPenalty: -0.4,
    cleanSheetBonus: 0.8,      // 0 goals conceded
    stingyDefenseBonus: 0.45,  // 1 goal conceded
    solidDefenseBonus: 0.2,    // 2 goals conceded
    leakyDefenseStep: -0.1,    // per goal conceded above 5 (capped at -0.4)
    motmBonus: 0.6,
    hatTrickBonus: 0.25,
    ownGoalPenalty: -0.7,
    goalShareCap: 0.35,        // up to +0.35 on win/draw (half on loss) for high share of team goals
    goalDiffMultiplier: 0.1,
    goalDiffCap: 0.4,
    minRating: 0.0,
    maxRating: 10.0
};

// Starter base tiers for new / low-sample players (fades out via Bayesian smoothing as matches are logged)
export const BASE_TIERS = {
    developing: { id: 'developing', label: 'Developing', rating: 5.6, description: 'Newer or casual player building rhythm' },
    regular: { id: 'regular', label: 'Regular', rating: 6.3, description: 'Solid Friday night regular (default)' },
    strong: { id: 'strong', label: 'Strong', rating: 6.9, description: 'Consistent impact player' },
    elite: { id: 'elite', label: 'Elite', rating: 7.5, description: 'Proven difference-maker / ringer' }
};

export const BASE_TIER_LIST = [
    BASE_TIERS.developing,
    BASE_TIERS.regular,
    BASE_TIERS.strong,
    BASE_TIERS.elite
];

export const DEFAULT_BASE_TIER = 'regular';
export const POWER_RATING_WINDOW = 12;
export const POWER_RATING_PRIOR_GAMES = 4;

export const getPlayerBaseTier = (player) => {
    const key = player?.baseTier;
    if (key && BASE_TIERS[key]) return BASE_TIERS[key];
    return BASE_TIERS[DEFAULT_BASE_TIER];
};

// FotMob-style color helper for 0-10 ratings
export const getRatingColorClass = (rating) => {
    const val = safeNum(rating, 0);
    if (val >= 8.0) return 'text-yellow-400';
    if (val >= 7.0) return 'text-green-400';
    if (val >= 6.0) return 'text-cyan-400';
    if (val > 0) return 'text-slate-300';
    return 'text-slate-500';
};

export const getRatingPillClass = (rating) => {
    const val = safeNum(rating, 0);
    if (val >= 8.0) return 'bg-yellow-500/20 text-yellow-400 border-yellow-500/40';
    if (val >= 7.0) return 'bg-green-500/20 text-green-400 border-green-500/40';
    if (val >= 6.0) return 'bg-cyan-500/20 text-cyan-400 border-cyan-500/40';
    if (val > 0) return 'bg-slate-800 text-slate-300 border-slate-700';
    return 'bg-slate-900 text-slate-500 border-slate-800';
};

// Sanitize a numeric value safely
export const safeNum = (val, fallback = 0) => {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : fallback;
};

// Compute a deterministic fingerprint for a match to detect duplicate submissions or stat changes
export const computeMatchFingerprint = (match) => {
    if (!match || !match.stats || typeof match.stats !== 'object') return '';
    const stats = match.stats;
    const sortedPlayerIds = Object.keys(stats).sort();
    if (sortedPlayerIds.length === 0) return '';

    const playerPart = sortedPlayerIds.map(pid => {
        const s = stats[pid] || {};
        const team = s.team || 'blue';
        const g = Math.max(0, safeNum(s.goals));
        const a = Math.max(0, safeNum(s.assists));
        const og = Math.max(0, safeNum(s.ownGoals));
        const w = Math.max(0, safeNum(s.win));
        const cs = s.cleanSheet ? 1 : 0;
        const gf = Math.max(0, safeNum(s.goalsFor));
        const ga = Math.max(0, safeNum(s.goalsAgainst));
        return `${pid}:${team}:${g}:${a}:${og}:${w}:${cs}:${gf}:${ga}`;
    }).join('|');

    const motm = match.motm || '';
    const pkWinner = match.pkWinner || '';
    const bOg = Math.max(0, safeNum(match.blueOwnGoals));
    const wOg = Math.max(0, safeNum(match.whiteOwnGoals));
    const labels = match.teamLabels ? `${match.teamLabels.blue || 'Blue'}-${match.teamLabels.white || 'White'}` : 'Blue-White';

    return `${labels}#${motm}#${pkWinner}#${bOg}:${wOg}#${playerPart}`;
};

// Deduplicate and sanitize matches list:
// 1. Filters out null/invalid/empty matches
// 2. Deduplicates by match ID
// 3. Deduplicates rapid duplicate submissions (identical fingerprint within a 5-minute window, or when timestamp is pending)
export const deduplicateMatches = (matches = []) => {
    if (!Array.isArray(matches)) return [];

    const seenIds = new Set();
    const seenSignatures = new Map(); // fingerprint -> array of timestamps (ms)
    const cleanMatches = [];

    const DUPLICATE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

    for (const match of matches) {
        if (!match || typeof match !== 'object') continue;
        if (!match.stats || typeof match.stats !== 'object') continue;

        const playerKeys = Object.keys(match.stats).filter(pid => match.stats[pid] && typeof match.stats[pid] === 'object');
        if (playerKeys.length === 0) continue;

        if (match.id) {
            if (seenIds.has(match.id)) continue;
            seenIds.add(match.id);
        }

        const fingerprint = computeMatchFingerprint(match);
        if (!fingerprint) continue;

        const matchDate = getMatchDate(match);
        const timeMs = matchDate ? matchDate.getTime() : null;

        if (seenSignatures.has(fingerprint)) {
            const prevTimes = seenSignatures.get(fingerprint);
            const isDuplicateSubmission = prevTimes.some(prevTime => {
                if (timeMs === null || prevTime === null) return true;
                return Math.abs(timeMs - prevTime) <= DUPLICATE_WINDOW_MS;
            });
            if (isDuplicateSubmission) {
                continue;
            }
            prevTimes.push(timeMs);
        } else {
            seenSignatures.set(fingerprint, [timeMs]);
        }

        cleanMatches.push(match);
    }

    // Sort newest first
    return cleanMatches.sort((a, b) => {
        const timeA = getMatchDate(a)?.getTime() ?? Number.MAX_SAFE_INTEGER;
        const timeB = getMatchDate(b)?.getTime() ?? Number.MAX_SAFE_INTEGER;
        return timeB - timeA;
    });
};

// Diminishing-returns curve so multi-goal pickup games don't compress everyone to 10.0
const computeDiminishingContribution = (count, firstWeight, multipliers) => {
    let total = 0;
    for (let i = 0; i < count; i += 1) {
        const mult = i < multipliers.length ? multipliers[i] : multipliers[multipliers.length - 1];
        total += firstWeight * mult;
    }
    return total;
};

// Configurable pickup-calibrated 0-10 Match Rating calculated purely in code
export const calculateMatchContributionRating = (playerMatchStats, isMotm = false, customWeights = {}) => {
    if (!playerMatchStats || typeof playerMatchStats !== 'object') return 0;

    const w = { ...DEFAULT_RATING_WEIGHTS, ...(customWeights || {}) };

    const goals = Math.max(0, safeNum(playerMatchStats.goals));
    const assists = Math.max(0, safeNum(playerMatchStats.assists));
    const ownGoals = Math.max(0, safeNum(playerMatchStats.ownGoals));
    const winVal = safeNum(playerMatchStats.win, 0);
    const cleanSheet = Boolean(playerMatchStats.cleanSheet);
    const goalsFor = Math.max(0, safeNum(playerMatchStats.goalsFor));
    const goalsAgainst = Math.max(0, safeNum(playerMatchStats.goalsAgainst));
    const hasScoreContext =
        playerMatchStats.goalsFor !== undefined || playerMatchStats.goalsAgainst !== undefined;

    let rating = safeNum(w.baseline, 6.0);

    // 1. Attacking contributions (with diminishing returns)
    const goalW = Math.max(0, safeNum(w.goalWeight, 0.8));
    const assistW = Math.max(0, safeNum(w.assistWeight, 0.55));
    rating += computeDiminishingContribution(goals, goalW, [1.0, 0.75, 0.5625, 0.375]);
    rating += computeDiminishingContribution(assists, assistW, [1.0, 0.727, 0.455]);
    if (goals >= 3) {
        rating += Math.max(0, safeNum(w.hatTrickBonus, 0.25));
    }

    // Team goal-share bonus: carrying a tight low-scoring game counts more than stat-padding a blowout
    const goalShareCap = Math.max(0, safeNum(w.goalShareCap, 0.35));
    if (goalsFor > 0 && goals + assists > 0 && goalShareCap > 0) {
        const share = Math.min(1, (goals + assists) / goalsFor);
        const effectiveCap = winVal >= 0.5 ? goalShareCap : goalShareCap * 0.45;
        rating += share * effectiveCap;
    }

    // 2. Match outcome (normalize penalty signs so positive admin inputs still penalize)
    if (winVal >= 1) {
        rating += Math.max(0, safeNum(w.winBonus, 0.7));
    } else if (winVal === 0.5) {
        rating += safeNum(w.drawBonus, 0.2);
    } else {
        rating -= Math.abs(safeNum(w.lossPenalty, -0.4));
    }

    // 3. Defensive stinginess & discipline
    if (cleanSheet || (hasScoreContext && goalsAgainst === 0)) {
        rating += Math.max(0, safeNum(w.cleanSheetBonus, 0.8));
    } else if (hasScoreContext && goalsAgainst === 1) {
        rating += Math.max(0, safeNum(w.stingyDefenseBonus, 0.45));
    } else if (hasScoreContext && goalsAgainst === 2) {
        rating += Math.max(0, safeNum(w.solidDefenseBonus, 0.2));
    } else if (hasScoreContext && goalsAgainst >= 6) {
        const leakyStep = Math.abs(safeNum(w.leakyDefenseStep, -0.1));
        rating -= Math.min(0.4, (goalsAgainst - 5) * leakyStep);
    }

    if (ownGoals > 0) {
        rating -= ownGoals * Math.abs(safeNum(w.ownGoalPenalty, -0.7));
    }

    // 4. Goal differential factor (capped)
    const goalDiff = goalsFor - goalsAgainst;
    const gdCap = Math.abs(safeNum(w.goalDiffCap, 0.4));
    const gdEffect = Math.max(-gdCap, Math.min(gdCap, goalDiff * safeNum(w.goalDiffMultiplier, 0.1)));
    rating += gdEffect;

    // 5. Squad eye-test (Man of the Match)
    if (isMotm) {
        rating += Math.max(0, safeNum(w.motmBonus, 0.6));
    }

    const minR = safeNum(w.minRating, 0.0);
    const maxR = safeNum(w.maxRating, 10.0);
    const clamped = Math.max(minR, Math.min(maxR, rating));

    return Number(clamped.toFixed(1));
};

// Rolling Power Rating (0-10) across the player's last 12 tracked matches (all seasons),
// smoothly blended with their Admin-set Base Tier so new players start accurately and
// ratings carry smoothly across Jan 1 season rollovers.
export const calculatePowerRating = (player, matches = [], customWeights = {}) => {
    const baseTier = getPlayerBaseTier(player);
    if (!player || !player.id) {
        return {
            powerRating: baseTier.rating,
            rollingAvg: 0,
            recentCount: 0,
            baseTier,
            confidencePct: 0
        };
    }

    const cleanMatches = deduplicateMatches(matches);
    const appearances = cleanMatches.filter(
        (m) => m.stats && m.stats[player.id] && typeof m.stats[player.id] === 'object'
    );
    const recent = appearances.slice(0, POWER_RATING_WINDOW);

    if (recent.length === 0) {
        return {
            powerRating: baseTier.rating,
            rollingAvg: 0,
            recentCount: 0,
            baseTier,
            confidencePct: 0
        };
    }

    let sum = 0;
    recent.forEach((m) => {
        const isMotm = m.motm === player.id;
        sum += calculateMatchContributionRating(m.stats[player.id], isMotm, customWeights);
    });

    const rollingAvg = sum / recent.length;
    const blended = (sum + baseTier.rating * POWER_RATING_PRIOR_GAMES) / (recent.length + POWER_RATING_PRIOR_GAMES);

    return {
        powerRating: Number(blended.toFixed(1)),
        rollingAvg: Number(rollingAvg.toFixed(1)),
        recentCount: recent.length,
        baseTier,
        confidencePct: Math.round((recent.length / (recent.length + POWER_RATING_PRIOR_GAMES)) * 100)
    };
};

// Calculate all players' MCR for a single match
export const calculateAllMatchRatings = (match, players = [], customWeights = {}) => {
    if (!match || !match.stats || typeof match.stats !== 'object') return {};

    const ratings = {};
    Object.keys(match.stats).forEach(pid => {
        const pStats = match.stats[pid];
        if (!pStats || typeof pStats !== 'object') return;
        const isMotm = match.motm === pid;
        const rating = calculateMatchContributionRating(pStats, isMotm, customWeights);
        const playerObj = players.find(p => p.id === pid);
        ratings[pid] = {
            playerId: pid,
            name: playerObj?.name || 'Unknown',
            team: pStats.team || 'blue',
            rating,
            goals: Math.max(0, safeNum(pStats.goals)),
            assists: Math.max(0, safeNum(pStats.assists)),
            ownGoals: Math.max(0, safeNum(pStats.ownGoals)),
            cleanSheet: Boolean(pStats.cleanSheet),
            win: safeNum(pStats.win, 0),
            isMotm
        };
    });

    return ratings;
};

// Calculate last-five-match form for a player in a given season ('all', '2026', '2027', ...)
export const getLastFiveForm = (player, matches = [], season = 'all', customWeights = {}) => {
    if (!player || !player.id) {
        return { results: [], detailed: [], summary: 'N/A', averageRating: 0 };
    }

    const cleanMatches = deduplicateMatches(matches);
    const seasonMatches = season && season !== 'all'
        ? cleanMatches.filter(m => isMatchInSeason(m, season))
        : cleanMatches;

    // Repeat appearances across matches (including Big Night Game 1 and Game 2) are each distinct appearances,
    // ordered newest first. Within a single match object, player.id is keyed once.
    const playerAppearances = seasonMatches.filter(m => m.stats && m.stats[player.id] && typeof m.stats[player.id] === 'object');
    const lastFive = playerAppearances.slice(0, 5);

    const results = [];
    const detailed = [];
    let ratingSum = 0;

    lastFive.forEach(m => {
        const pStats = m.stats[player.id];
        const winVal = safeNum(pStats.win, 0);
        const resultChar = winVal >= 1 ? 'W' : winVal === 0.5 ? 'D' : 'L';
        const isMotm = m.motm === player.id;
        const rating = calculateMatchContributionRating(pStats, isMotm, customWeights);

        results.push(resultChar);
        ratingSum += rating;
        detailed.push({
            matchId: m.id,
            result: resultChar,
            goals: Math.max(0, safeNum(pStats.goals)),
            assists: Math.max(0, safeNum(pStats.assists)),
            cleanSheet: Boolean(pStats.cleanSheet),
            isMotm,
            rating
        });
    });

    return {
        results,
        detailed,
        summary: results.length > 0 ? results.join('-') : 'No recent matches',
        averageRating: results.length > 0 ? Number((ratingSum / results.length).toFixed(1)) : 0
    };
};

// Count unique calendar match nights in a season and return the minimum tracked
// appearances required to qualify for rate/rating awards (40% of match nights, min 3 once 4+ nights exist).
// Counting nights instead of raw match docs ensures Big Nights (2 games in 1 night) don't penalize players.
export const getSeasonMinMatchesForQualification = (matches = [], season = 'all', ratio = 0.4) => {
    const cleanMatches = deduplicateMatches(matches);
    const seasonMatches = season && season !== 'all'
        ? cleanMatches.filter((m) => isMatchInSeason(m, season))
        : cleanMatches;

    if (seasonMatches.length === 0) return 1;

    const uniqueNights = new Set();
    seasonMatches.forEach((m, idx) => {
        const d = getMatchDate(m);
        uniqueNights.add(d ? d.toDateString() : `nodate_${idx}`);
    });

    const nightCount = uniqueNights.size;
    if (nightCount < 4) return 1;
    return Math.max(3, Math.ceil(nightCount * ratio));
};

// Calculate Premier League-style leaderboards: Golden Boot, Playmaker, Most Wins, Clean Sheets, Match Rating
export const getPremierLeagueLeaderboards = (players = [], matches = [], season = '2026', customWeights = {}, getPlayerStatsFn = null) => {
    if (!Array.isArray(players) || players.length === 0) {
        return {
            goldenBoot: [],
            playmaker: [],
            mostWins: [],
            cleanSheets: [],
            matchRating: [],
            minRatingMatches: 1
        };
    }

    const cleanMatches = deduplicateMatches(matches);
    const minRatingMatches = getSeasonMinMatchesForQualification(cleanMatches, season, 0.4);

    const enrichedPlayers = players
        .filter(p => p && p.id && p.name)
        .map(p => {
            const stats = getPlayerStatsFn
                ? getPlayerStatsFn(p, cleanMatches, season, customWeights)
                : { goals: 0, assists: 0, wins: 0, cleanSheets: 0, gamesPlayed: 0, goalsPerGame: 0, assistsPerGame: 0, winRate: 0, avgMatchRating: 0 };
            return {
                ...p,
                ...stats
            };
        })
        .filter(p => p.gamesPlayed > 0);

    // 1. Golden Boot: Most Goals (Tiebreakers: Higher Goals/App -> More Assists -> Fewer Games Played)
    const goldenBoot = [...enrichedPlayers]
        .filter(p => p.goals > 0)
        .sort((a, b) => {
            if (b.goals !== a.goals) return b.goals - a.goals;
            if (b.goalsPerGame !== a.goalsPerGame) return b.goalsPerGame - a.goalsPerGame;
            if (b.assists !== a.assists) return b.assists - a.assists;
            return a.gamesPlayed - b.gamesPlayed;
        });

    // 2. Playmaker: Most Assists (Tiebreakers: Higher Assists/App -> More Goals -> Fewer Games Played)
    const playmaker = [...enrichedPlayers]
        .filter(p => p.assists > 0)
        .sort((a, b) => {
            if (b.assists !== a.assists) return b.assists - a.assists;
            if (b.assistsPerGame !== a.assistsPerGame) return b.assistsPerGame - a.assistsPerGame;
            if (b.goals !== a.goals) return b.goals - a.goals;
            return a.gamesPlayed - b.gamesPlayed;
        });

    // 3. Most Wins: Highest Wins total (Tiebreakers: Higher Win % -> Higher Goal Contributions -> Fewer Games Played)
    const mostWins = [...enrichedPlayers]
        .filter(p => p.wins > 0)
        .sort((a, b) => {
            if (b.wins !== a.wins) return b.wins - a.wins;
            if (b.winRate !== a.winRate) return b.winRate - a.winRate;
            if (b.goalContrib !== a.goalContrib) return b.goalContrib - a.goalContrib;
            return a.gamesPlayed - b.gamesPlayed;
        });

    // 4. Clean Sheets: Most Clean Sheets (Tiebreakers: Higher CS ratio -> Fewer Goals Against -> More Wins)
    const cleanSheets = [...enrichedPlayers]
        .filter(p => p.cleanSheets > 0)
        .sort((a, b) => {
            if (b.cleanSheets !== a.cleanSheets) return b.cleanSheets - a.cleanSheets;
            const csRateA = a.gamesPlayed > 0 ? a.cleanSheets / a.gamesPlayed : 0;
            const csRateB = b.gamesPlayed > 0 ? b.cleanSheets / b.gamesPlayed : 0;
            if (csRateB !== csRateA) return csRateB - csRateA;
            if (a.goalsAgainst !== b.goalsAgainst) return a.goalsAgainst - b.goalsAgainst;
            return b.wins - a.wins;
        });

    // 5. Match Rating (0-10) Leaderboard: requires 40% of season match nights (falls back if nobody qualifies yet)
    const allRatedPlayers = [...enrichedPlayers]
        .filter(p => (p.trackedMatchesPlayed || 0) > 0 && (p.avgMatchRating || 0) > 0);
    const qualifiedRated = allRatedPlayers.filter(p => (p.trackedMatchesPlayed || 0) >= minRatingMatches);
    const ratingPool = qualifiedRated.length > 0 ? qualifiedRated : allRatedPlayers;

    const matchRating = ratingPool.sort((a, b) => {
        if (b.avgMatchRating !== a.avgMatchRating) return b.avgMatchRating - a.avgMatchRating;
        if (b.trackedMatchesPlayed !== a.trackedMatchesPlayed) return b.trackedMatchesPlayed - a.trackedMatchesPlayed;
        return b.goalContrib - a.goalContrib;
    });

    return {
        goldenBoot,
        playmaker,
        mostWins,
        cleanSheets,
        matchRating,
        minRatingMatches
    };
};
