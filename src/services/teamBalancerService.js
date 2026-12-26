import { getPlayerStats } from '../utils/helpers';
import { calculatePowerRating, deduplicateMatches, safeNum } from '../utils/statsEngine';
import { OPENROUTER_MODEL } from './aiReportService';

export const BALANCER_MODEL = OPENROUTER_MODEL;

// Extract notable teammate chemistry pairs among the checked-in players
const extractCheckedInPairs = (confirmedPlayers = [], matches = []) => {
    const idSet = new Set(confirmedPlayers.map((p) => p.id));
    const nameMap = new Map(confirmedPlayers.map((p) => [p.id, p.name]));
    const cleanMatches = deduplicateMatches(matches);
    const pairMap = new Map();

    cleanMatches.forEach((match) => {
        const stats = match?.stats || {};
        const byTeam = { blue: [], white: [] };
        Object.keys(stats).forEach((pid) => {
            if (!idSet.has(pid)) return;
            const pStats = stats[pid];
            if (pStats?.team === 'blue' || pStats?.team === 'white') {
                byTeam[pStats.team].push({ id: pid, stats: pStats });
            }
        });

        ['blue', 'white'].forEach((teamKey) => {
            const roster = byTeam[teamKey];
            if (roster.length < 2) return;
            const sample = roster[0].stats;
            const winCredit =
                sample.win !== undefined && sample.win !== null && Number.isFinite(Number(sample.win))
                    ? Math.max(0, Math.min(1, Number(sample.win)))
                    : safeNum(sample.goalsFor) > safeNum(sample.goalsAgainst)
                    ? 1
                    : 0;

            for (let i = 0; i < roster.length; i += 1) {
                for (let j = i + 1; j < roster.length; j += 1) {
                    const [a, b] = roster[i].id < roster[j].id ? [roster[i].id, roster[j].id] : [roster[j].id, roster[i].id];
                    const key = `${a}__${b}`;
                    const entry = pairMap.get(key) || { a, b, games: 0, wins: 0 };
                    entry.games += 1;
                    entry.wins += winCredit;
                    pairMap.set(key, entry);
                }
            }
        });
    });

    return Array.from(pairMap.values())
        .filter((e) => e.games >= 2)
        .map((e) => ({
            players: [nameMap.get(e.a), nameMap.get(e.b)],
            playerIds: [e.a, e.b],
            gamesTogether: e.games,
            winRatePct: Math.round((e.wins / e.games) * 100)
        }))
        .sort((x, y) => y.winRatePct - x.winRatePct || y.gamesTogether - x.gamesTogether)
        .slice(0, 8);
};

// Build verified, PII-free payload for AI-assisted team balancing
export const buildTeamBalancePayload = ({
    confirmedPlayers = [],
    matches = [],
    ratingWeights = {},
    isQuadMode = false
}) => {
    const validPlayers = (confirmedPlayers || []).filter((p) => p && p.id && p.name);
    if (validPlayers.length < 2) return null;

    const profiles = validPlayers.map((p) => {
        const power = calculatePowerRating(p, matches, ratingWeights);
        const careerStats = getPlayerStats(p, matches, 'all', ratingWeights);
        return {
            id: p.id,
            name: p.name,
            powerRating: power.powerRating,
            rollingAvgRating: power.rollingAvg,
            recentTrackedGames: power.recentCount,
            baseTier: power.baseTier.label,
            baseTierRating: power.baseTier.rating,
            isNewOrLowSample: power.recentCount < 3,
            goalsPerGame: Number((careerStats.goalsPerGame || 0).toFixed(2)),
            assistsPerGame: Number((careerStats.assistsPerGame || 0).toFixed(2)),
            avgGoalsAgainst: Number((careerStats.avgGoalsAgainst || 0).toFixed(1)),
            winRatePct: Math.round(careerStats.winRate || 0),
            lastFiveForm: careerStats.lastFiveFormSummary || 'N/A'
        };
    });

    return {
        mode: isQuadMode ? 'quad' : 'standard',
        teamKeys: isQuadMode ? ['blue', 'white', 'red', 'green'] : ['blue', 'white'],
        playerCount: profiles.length,
        players: profiles,
        notableChemistryPairs: extractCheckedInPairs(validPlayers, matches)
    };
};

// Strictly validate that every checked-in player ID is placed exactly once and team sizes are balanced
export const validateTeamBalanceResponse = (rawResponse, expectedPlayerIds = [], isQuadMode = false) => {
    if (!rawResponse || typeof rawResponse !== 'object') {
        return { valid: false, error: 'Team balance response is not a JSON object.' };
    }

    const teamKeys = isQuadMode ? ['blue', 'white', 'red', 'green'] : ['blue', 'white'];
    const teamsObj = rawResponse.teams;
    if (!teamsObj || typeof teamsObj !== 'object') {
        return { valid: false, error: 'Missing "teams" object in balance response.' };
    }

    const expectedSet = new Set(expectedPlayerIds);
    const seen = new Set();
    const cleanedTeams = { blue: [], white: [], red: [], green: [] };
    const sizes = [];

    for (const key of teamKeys) {
        const arr = teamsObj[key];
        if (!Array.isArray(arr) || arr.length === 0) {
            return { valid: false, error: `Team "${key}" must be a non-empty array of player IDs.` };
        }
        for (const pid of arr) {
            if (typeof pid !== 'string' || !expectedSet.has(pid)) {
                return { valid: false, error: `Unknown or invalid player ID "${pid}" in team "${key}".` };
            }
            if (seen.has(pid)) {
                return { valid: false, error: `Duplicate player ID "${pid}" assigned to multiple teams.` };
            }
            seen.add(pid);
            cleanedTeams[key].push(pid);
        }
        sizes.push(arr.length);
    }

    if (seen.size !== expectedSet.size) {
        return { valid: false, error: `Expected ${expectedSet.size} assigned players, got ${seen.size}.` };
    }

    const minSize = Math.min(...sizes);
    const maxSize = Math.max(...sizes);
    if (maxSize - minSize > 1) {
        return { valid: false, error: `Uneven team sizes (${sizes.join(', ')}). Teams must differ by at most 1 player.` };
    }

    const rationale =
        typeof rawResponse.rationale === 'string' && rawResponse.rationale.trim()
            ? rawResponse.rationale.trim()
            : 'Balanced teams across rolling 0–10 Power Ratings, attacking/defensive profiles, and teammate chemistry.';

    return {
        valid: true,
        data: {
            teams: cleanedTeams,
            rationale
        }
    };
};

// Instant deterministic snake-draft fallback using 0-10 Power Ratings
export const buildDeterministicBalancedTeams = (
    confirmedPlayers = [],
    matches = [],
    ratingWeights = {},
    isQuadMode = false
) => {
    const scored = [...confirmedPlayers].sort((a, b) => {
        const rA = calculatePowerRating(a, matches, ratingWeights).powerRating;
        const rB = calculatePowerRating(b, matches, ratingWeights).powerRating;
        if (rB !== rA) return rB - rA;
        return a.name.localeCompare(b.name);
    });

    const teams = { blue: [], white: [], red: [], green: [] };

    if (isQuadMode) {
        const snakePattern = ['blue', 'white', 'red', 'green', 'green', 'red', 'white', 'blue'];
        scored.forEach((p, idx) => {
            teams[snakePattern[idx % 8]].push(p);
        });
    } else {
        scored.forEach((p, idx) => {
            const mod = idx % 4;
            if (mod === 0 || mod === 3) teams.blue.push(p);
            else teams.white.push(p);
        });
    }

    return {
        teams,
        rationale: 'Snake-drafted evenly by rolling 0–10 Power Ratings (recent match ratings blended with Base Tiers).',
        source: 'verified-local'
    };
};

// Request AI-assisted team balancing from /api/balance-teams
export const balanceTeamsFromServer = async (payload, fetchImpl = fetch) => {
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.players)) {
        throw new Error('Verified team balance payload is required.');
    }

    let response;
    try {
        response = await fetchImpl('/api/balance-teams', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload })
        });
    } catch (networkErr) {
        const err = new Error(`Network error contacting team balancer server: ${networkErr.message || 'Failed to fetch'}`);
        err.code = 'NETWORK_ERROR';
        throw err;
    }

    let body = null;
    try {
        body = await response.json();
    } catch (_) {
        const err = new Error(`Invalid JSON response from server (HTTP ${response.status}).`);
        err.code = 'INVALID_SERVER_JSON';
        err.status = response.status;
        throw err;
    }

    if (!response.ok) {
        const err = new Error(body?.error || `Server returned HTTP ${response.status}`);
        err.code = body?.code || 'SERVER_ERROR';
        err.status = response.status;
        throw err;
    }

    const expectedIds = payload.players.map((p) => p.id);
    const isQuadMode = payload.mode === 'quad';
    const validation = validateTeamBalanceResponse(body?.balance || body, expectedIds, isQuadMode);
    if (!validation.valid) {
        const err = new Error(`AI team balance validation failed: ${validation.error}`);
        err.code = 'VALIDATION_ERROR';
        throw err;
    }

    return {
        ...validation.data,
        model: body?.model || BALANCER_MODEL,
        generatedAt: body?.generatedAt || new Date().toISOString(),
        source: body?.source || 'openrouter'
    };
};
