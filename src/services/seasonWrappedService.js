import {
    getPlayerStats,
    getSeasonManualStats
} from '../utils/helpers';
import {
    calculateMatchContributionRating,
    computeMatchFingerprint,
    getPremierLeagueLeaderboards,
    getSeasonMinMatchesForQualification,
    safeNum
} from '../utils/statsEngine';
import {
    filterMatchesBySeason,
    formatMatchDate,
    getMatchDate,
    getMatchSummary
} from '../utils/matchHelpers';
import { OPENROUTER_MODEL } from './aiReportService';

export const WRAPPED_MODEL = OPENROUTER_MODEL;

const PROHIBITED_HALLUCINATION_PATTERNS = [
    /\b\d{1,3}(?:st|nd|rd|th)\s+minute\b/i,
    /\b\d{1,3}'\b/,
    /\bxG\b/i,
    /\bexpected goals\b/i,
    /\b\d{1,2}%\s+possession\b/i,
    /\bpass completion\b/i,
    /\bred card\b/i,
    /\byellow card\b/i,
    /\bcorner kick\b/i,
    /\boffside trap\b/i,
    /\bVAR\b/
];

const sanitizeText = (text) => {
    if (typeof text !== 'string') return '';
    let cleaned = text.trim();
    PROHIBITED_HALLUCINATION_PATTERNS.forEach((pattern) => {
        cleaned = cleaned.replace(pattern, '[verified stat]');
    });
    return cleaned;
};

// Deterministic fingerprint covering all matches and manual stats for a season
export const computeSeasonWrappedFingerprint = (season, players = [], matches = []) => {
    const seasonKey = String(season || '2026');
    const seasonMatches = filterMatchesBySeason(matches, seasonKey);
    const matchPart = seasonMatches
        .map((m) => `${m.id || ''}:${computeMatchFingerprint(m)}`)
        .sort()
        .join('||');

    const manualPart = (players || [])
        .map((p) => {
            const s = getSeasonManualStats(p, seasonKey);
            const vals = [
                safeNum(s.games),
                safeNum(s.goals),
                safeNum(s.assists),
                safeNum(s.wins),
                safeNum(s.cleanSheets),
                safeNum(s.motms)
            ];
            return vals.some((v) => v !== 0) ? `${p.id}:${vals.join(',')}` : null;
        })
        .filter(Boolean)
        .sort()
        .join('|');

    return `wrapped-v2:${seasonKey}#${seasonMatches.length}#${matchPart}#${manualPart}`;
};

// Find the strongest teammate pairing within a single season's tracked matches
const findBestSeasonDuo = (seasonMatches = [], players = []) => {
    const pairMap = new Map();

    seasonMatches.forEach((match) => {
        const stats = match?.stats || {};
        const byTeam = { blue: [], white: [] };

        Object.keys(stats).forEach((pid) => {
            const pStats = stats[pid];
            if (!pStats || typeof pStats !== 'object') return;
            if (pStats.team !== 'blue' && pStats.team !== 'white') return;
            byTeam[pStats.team].push({ id: pid, stats: pStats });
        });

        ['blue', 'white'].forEach((teamKey) => {
            const roster = byTeam[teamKey];
            if (roster.length < 2) return;

            const sample = roster[0].stats;
            let winCredit = 0;
            if (sample.win !== undefined && sample.win !== null && Number.isFinite(Number(sample.win))) {
                winCredit = Math.max(0, Math.min(1, Number(sample.win)));
            } else {
                const gf = Math.max(0, safeNum(sample.goalsFor));
                const ga = Math.max(0, safeNum(sample.goalsAgainst));
                winCredit = gf > ga ? 1 : gf === ga ? (match.pkWinner === teamKey ? 1 : match.pkWinner ? 0 : 0.5) : 0;
            }

            for (let i = 0; i < roster.length; i += 1) {
                for (let j = i + 1; j < roster.length; j += 1) {
                    const a = roster[i];
                    const b = roster[j];
                    const [idA, idB] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
                    const key = `${idA}__${idB}`;
                    const entry = pairMap.get(key) || {
                        idA,
                        idB,
                        games: 0,
                        wins: 0,
                        combinedGA: 0
                    };
                    entry.games += 1;
                    entry.wins += winCredit;
                    entry.combinedGA +=
                        Math.max(0, safeNum(a.stats.goals)) +
                        Math.max(0, safeNum(a.stats.assists)) +
                        Math.max(0, safeNum(b.stats.goals)) +
                        Math.max(0, safeNum(b.stats.assists));
                    pairMap.set(key, entry);
                }
            }
        });
    });

    const allPairs = Array.from(pairMap.values());
    if (allPairs.length === 0) return null;

    const minShared = allPairs.some((p) => p.games >= 3) ? 3 : allPairs.some((p) => p.games >= 2) ? 2 : 1;
    const eligible = allPairs.filter((p) => p.games >= minShared);

    eligible.sort((a, b) => {
        const wrA = a.wins / a.games;
        const wrB = b.wins / b.games;
        const scoreA = wrA * 70 + Math.min(a.combinedGA / a.games, 6) * 4 + Math.min(a.games, 10) * 1.5;
        const scoreB = wrB * 70 + Math.min(b.combinedGA / b.games, 6) * 4 + Math.min(b.games, 10) * 1.5;
        if (scoreB !== scoreA) return scoreB - scoreA;
        return b.games - a.games;
    });

    const best = eligible[0];
    const playerA = players.find((p) => p.id === best.idA);
    const playerB = players.find((p) => p.id === best.idB);
    if (!playerA || !playerB) return null;

    return {
        playerAId: playerA.id,
        playerBId: playerB.id,
        playerAName: playerA.name,
        playerBName: playerB.name,
        gamesTogether: best.games,
        winsTogether: Number(best.wins.toFixed(1)),
        winRate: Math.round((best.wins / best.games) * 100),
        combinedGA: best.combinedGA
    };
};

// Find the highest-rated single-match performance of the season
const findSingleMatchMasterclass = (seasonMatches = [], players = [], ratingWeights = {}) => {
    let best = null;

    seasonMatches.forEach((match) => {
        const summary = getMatchSummary(match, players, ratingWeights);
        if (!summary || !match.stats) return;

        Object.keys(match.stats).forEach((pid) => {
            const pStats = match.stats[pid];
            if (!pStats || typeof pStats !== 'object') return;
            const player = players.find((p) => p.id === pid);
            if (!player) return;

            const isMotm = match.motm === pid;
            const rating = calculateMatchContributionRating(pStats, isMotm, ratingWeights);
            const goals = Math.max(0, safeNum(pStats.goals));
            const assists = Math.max(0, safeNum(pStats.assists));
            const goalContrib = goals + assists;
            const win = safeNum(pStats.win, 0);

            const isBetter =
                !best ||
                rating > best.rating ||
                (rating === best.rating && goalContrib > best.goalContrib) ||
                (rating === best.rating && goalContrib === best.goalContrib && goals > best.goals) ||
                (rating === best.rating && goalContrib === best.goalContrib && goals === best.goals && win > best.win);

            if (isBetter) {
                best = {
                    playerId: pid,
                    name: player.name,
                    rating,
                    goals,
                    assists,
                    goalContrib,
                    cleanSheet: Boolean(pStats.cleanSheet),
                    isMotm,
                    win,
                    dateLabel: formatMatchDate(match),
                    scoreline: `${summary.labels.blue} ${summary.blueScore}–${summary.whiteScore} ${summary.labels.white}`
                };
            }
        });
    });

    return best;
};

// Build a complete, verified, PII-free Season Wrapped payload strictly in code
export const buildSeasonWrappedPayload = (
    season,
    players = [],
    matches = [],
    ratingWeights = {},
    playerStreaks = {}
) => {
    const seasonKey = String(season || '2026');
    const seasonMatches = filterMatchesBySeason(matches, seasonKey);

    const activePlayers = (players || [])
        .filter((p) => p && p.id && p.name)
        .map((p) => {
            const stats = getPlayerStats(p, matches, seasonKey, ratingWeights);
            return {
                id: p.id,
                name: p.name,
                ...stats
            };
        })
        .filter((p) => p.gamesPlayed > 0);

    if (seasonMatches.length === 0 && activePlayers.length === 0) {
        return null;
    }

    // Aggregate match-level highlights
    let totalMatchGoals = 0;
    let totalPenaltyShootouts = 0;
    let totalDraws = 0;
    let totalCleanSheetMatches = 0;
    let highestScoringMatch = null;
    let biggestBlowout = null;
    const dayCounts = new Map();

    seasonMatches.forEach((m) => {
        const summary = getMatchSummary(m, players, ratingWeights);
        if (!summary) return;

        const matchGoals = summary.blueScore + summary.whiteScore;
        const margin = Math.abs(summary.blueScore - summary.whiteScore);
        totalMatchGoals += matchGoals;

        if (summary.isDraw) totalDraws += 1;
        if (summary.wentToPks) totalPenaltyShootouts += 1;
        if (summary.blueScore === 0 || summary.whiteScore === 0) totalCleanSheetMatches += 1;

        const d = getMatchDate(m);
        if (d) {
            const dayKey = d.toDateString();
            dayCounts.set(dayKey, (dayCounts.get(dayKey) || 0) + 1);
        }

        const matchCard = {
            dateLabel: summary.dateLabel,
            scoreline: `${summary.labels.blue} ${summary.blueScore}–${summary.whiteScore} ${summary.labels.white}`,
            totalGoals: matchGoals,
            margin,
            wentToPks: summary.wentToPks
        };

        if (!highestScoringMatch || matchGoals > highestScoringMatch.totalGoals) {
            highestScoringMatch = matchCard;
        }
        if (margin > 0 && (!biggestBlowout || margin > biggestBlowout.margin)) {
            biggestBlowout = matchCard;
        }
    });

    const bigNightsCount = Array.from(dayCounts.values()).filter((count) => count >= 2).length;
    const totalPlayerGoals = activePlayers.reduce((acc, p) => acc + p.goals, 0);
    const totalPlayerAssists = activePlayers.reduce((acc, p) => acc + p.assists, 0);
    const totalHatTricks = activePlayers.reduce((acc, p) => acc + (p.hatTricks || 0), 0);

    // Leaderboards using shared Premier League tie-breakers (40% match-night floor for MVP & Match Rating)
    const boards = getPremierLeagueLeaderboards(players, matches, seasonKey, ratingWeights, getPlayerStats);
    const minMatchesForMvp = getSeasonMinMatchesForQualification(seasonMatches, seasonKey, 0.4);
    const mvpCandidates = boards.matchRating.filter((p) => (p.trackedMatchesPlayed || 0) >= minMatchesForMvp);
    const mvpWinner =
        mvpCandidates[0] ||
        boards.matchRating[0] ||
        [...activePlayers].sort((a, b) => b.standingsRating - a.standingsRating || b.goalContrib - a.goalContrib)[0] ||
        null;

    const goldenBootWinner = boards.goldenBoot[0] || null;
    const playmakerWinner = boards.playmaker[0] || null;
    const goldenGloveWinner = boards.cleanSheets[0] || null;
    const mostWinsWinner = boards.mostWins[0] || null;

    const motmWinner = [...activePlayers]
        .filter((p) => (p.motms || 0) > 0)
        .sort((a, b) => b.motms - a.motms || b.avgMatchRating - a.avgMatchRating || b.goalContrib - a.goalContrib)[0] || null;

    const ironmanWinner = [...activePlayers]
        .sort((a, b) => b.gamesPlayed - a.gamesPlayed || b.wins - a.wins || b.goalContrib - a.goalContrib)[0] || null;

    const singleMatchMasterclass = findSingleMatchMasterclass(seasonMatches, players, ratingWeights);
    const dynamicDuo = findBestSeasonDuo(seasonMatches, players);

    const formatWinner = (p, metricLabel, metricValue, detail) =>
        p
            ? {
                  playerId: p.id,
                  name: p.name,
                  metricLabel,
                  metricValue,
                  detail
              }
            : null;

    const topStandings = [...activePlayers]
        .sort((a, b) => b.standingsRating - a.standingsRating || b.avgMatchRating - a.avgMatchRating || b.goalContrib - a.goalContrib)
        .slice(0, 5)
        .map((p, idx) => ({
            rank: idx + 1,
            playerId: p.id,
            name: p.name,
            gamesPlayed: p.gamesPlayed,
            wins: Number(p.wins.toFixed(1)),
            winRate: Math.round(p.winRate),
            goals: p.goals,
            assists: p.assists,
            avgMatchRating: p.avgMatchRating || 0
        }));

    return {
        season: seasonKey,
        nextSeason: String(Number(seasonKey) + 1),
        fingerprint: computeSeasonWrappedFingerprint(seasonKey, players, matches),
        totals: {
            trackedMatches: seasonMatches.length,
            activePlayers: activePlayers.length,
            totalGoals: seasonMatches.length > 0 ? totalMatchGoals : totalPlayerGoals,
            totalAssists: totalPlayerAssists,
            avgGoalsPerMatch: seasonMatches.length > 0 ? Number((totalMatchGoals / seasonMatches.length).toFixed(1)) : 0,
            totalHatTricks,
            totalCleanSheetMatches,
            totalDraws,
            totalPenaltyShootouts,
            bigNightsCount
        },
        awards: {
            mvp: mvpWinner
                ? formatWinner(
                      mvpWinner,
                      'Avg Match Rating',
                      mvpWinner.avgMatchRating > 0 ? `${mvpWinner.avgMatchRating.toFixed(1)}/10` : `${mvpWinner.powerRating.toFixed(1)}/10`,
                      `${mvpWinner.goals}G · ${mvpWinner.assists}A · ${mvpWinner.trackedMatchesPlayed || mvpWinner.gamesPlayed} tracked GP${minMatchesForMvp > 1 ? ` (min ${minMatchesForMvp})` : ''}`
                  )
                : null,
            goldenBoot: goldenBootWinner
                ? formatWinner(
                      goldenBootWinner,
                      'Goals',
                      `${goldenBootWinner.goals}`,
                      `${goldenBootWinner.goalsPerGame.toFixed(2)} G/App in ${goldenBootWinner.gamesPlayed} GP`
                  )
                : null,
            playmaker: playmakerWinner
                ? formatWinner(
                      playmakerWinner,
                      'Assists',
                      `${playmakerWinner.assists}`,
                      `${playmakerWinner.assistsPerGame.toFixed(2)} A/App · ${playmakerWinner.goalContrib} G+A`
                  )
                : null,
            goldenGlove: goldenGloveWinner
                ? formatWinner(
                      goldenGloveWinner,
                      'Clean Sheets',
                      `${goldenGloveWinner.cleanSheets}`,
                      `${goldenGloveWinner.gamesPlayed} GP · ${goldenGloveWinner.goalsAgainst} GA`
                  )
                : null,
            mostWins: mostWinsWinner
                ? formatWinner(
                      mostWinsWinner,
                      'Wins',
                      `${mostWinsWinner.wins % 1 === 0 ? mostWinsWinner.wins : mostWinsWinner.wins.toFixed(1)}`,
                      `${Math.round(mostWinsWinner.winRate)}% win rate in ${mostWinsWinner.gamesPlayed} GP`
                  )
                : null,
            motmKing: motmWinner
                ? formatWinner(
                      motmWinner,
                      'MOTM Awards',
                      `${motmWinner.motms}`,
                      `${motmWinner.goals}G · ${motmWinner.assists}A`
                  )
                : null,
            ironman: ironmanWinner
                ? formatWinner(
                      ironmanWinner,
                      'Appearances',
                      `${ironmanWinner.gamesPlayed}`,
                      `${ironmanWinner.wins % 1 === 0 ? ironmanWinner.wins : ironmanWinner.wins.toFixed(1)}W · ${ironmanWinner.goalContrib} G+A`
                  )
                : null,
            singleMatchMasterclass,
            dynamicDuo
        },
        matchHighlights: {
            highestScoringMatch,
            biggestBlowout
        },
        topStandings
    };
};

// Validate structured AI Season Wrapped response and reject hallucinated stats
export const validateSeasonWrappedResponse = (rawResponse) => {
    if (!rawResponse || typeof rawResponse !== 'object') {
        return { valid: false, error: 'Season Wrapped response is not a JSON object.' };
    }

    const { headline, tagline, seasonStory, awardBlurbs, punditVerdict, lookAhead } = rawResponse;

    if (typeof headline !== 'string' || !headline.trim()) {
        return { valid: false, error: 'Missing headline in Season Wrapped response.' };
    }
    if (typeof tagline !== 'string' || !tagline.trim()) {
        return { valid: false, error: 'Missing tagline in Season Wrapped response.' };
    }
    if (typeof seasonStory !== 'string' || !seasonStory.trim()) {
        return { valid: false, error: 'Missing seasonStory in Season Wrapped response.' };
    }
    if (typeof punditVerdict !== 'string' || !punditVerdict.trim()) {
        return { valid: false, error: 'Missing punditVerdict in Season Wrapped response.' };
    }
    if (typeof lookAhead !== 'string' || !lookAhead.trim()) {
        return { valid: false, error: 'Missing lookAhead in Season Wrapped response.' };
    }

    const blurbsObj = awardBlurbs && typeof awardBlurbs === 'object' && !Array.isArray(awardBlurbs) ? awardBlurbs : {};
    const blurbTexts = Object.values(blurbsObj).map((v) => String(v || ''));

    const combinedText = [headline, tagline, seasonStory, punditVerdict, lookAhead, ...blurbTexts].join(' ');
    for (const pattern of PROHIBITED_HALLUCINATION_PATTERNS) {
        if (pattern.test(combinedText)) {
            return {
                valid: false,
                error: `Prohibited invented match telemetry detected matching ${pattern.toString()}.`
            };
        }
    }

    const cleanedBlurbs = {};
    Object.entries(blurbsObj).forEach(([key, val]) => {
        if (typeof val === 'string' && val.trim()) {
            cleanedBlurbs[key] = sanitizeText(val);
        }
    });

    return {
        valid: true,
        data: {
            headline: sanitizeText(headline),
            tagline: sanitizeText(tagline),
            seasonStory: sanitizeText(seasonStory),
            awardBlurbs: cleanedBlurbs,
            punditVerdict: sanitizeText(punditVerdict),
            lookAhead: sanitizeText(lookAhead)
        }
    };
};

// Deterministic local fallback grounded strictly in verified season numbers
export const buildDeterministicSeasonWrapped = (payload) => {
    if (!payload) return null;

    const { season, nextSeason, totals, awards, matchHighlights } = payload;
    const { mvp, goldenBoot, playmaker, goldenGlove, mostWins, motmKing, ironman, singleMatchMasterclass, dynamicDuo } = awards;

    const goalSentence =
        totals.trackedMatches > 0
            ? `${totals.activePlayers} players stepped onto the pitch across ${totals.trackedMatches} tracked Friday night fixtures, combining for ${totals.totalGoals} goals (${totals.avgGoalsPerMatch} per match).`
            : `${totals.activePlayers} players featured during the ${season} campaign, racking up ${totals.totalGoals} total goals.`;

    const leadersSentence = [
        goldenBoot ? `${goldenBoot.name} claimed the Golden Boot with ${goldenBoot.metricValue} goals` : null,
        playmaker ? `${playmaker.name} led the Playmaker charts with ${playmaker.metricValue} assists` : null,
        mostWins ? `${mostWins.name} topped the Victory column with ${mostWins.metricValue} wins` : null
    ]
        .filter(Boolean)
        .join(', ');

    const thrillerSentence = matchHighlights?.highestScoringMatch
        ? ` The wildest night of the campaign finished ${matchHighlights.highestScoringMatch.scoreline} (${matchHighlights.highestScoringMatch.dateLabel}).`
        : '';

    const awardBlurbs = {};
    if (mvp) awardBlurbs.mvp = `${mvp.name} set the consistency bar all year at ${mvp.metricValue} (${mvp.detail}).`;
    if (goldenBoot) awardBlurbs.goldenBoot = `Clinical in front of goal — ${goldenBoot.name} finished top scorer with ${goldenBoot.metricValue} (${goldenBoot.detail}).`;
    if (playmaker) awardBlurbs.playmaker = `${playmaker.name} pulled the strings all season with ${playmaker.metricValue} assists (${playmaker.detail}).`;
    if (goldenGlove) awardBlurbs.goldenGlove = `${goldenGlove.name} locked down the back with ${goldenGlove.metricValue} clean sheets (${goldenGlove.detail}).`;
    if (mostWins) awardBlurbs.mostWins = `Wherever ${mostWins.name} played, results followed: ${mostWins.metricValue} wins (${mostWins.detail}).`;
    if (motmKing) awardBlurbs.motmKing = `Voted standout performer ${motmKing.metricValue} times by the squad (${motmKing.detail}).`;
    if (ironman) awardBlurbs.ironman = `First on the team sheet — ${ironman.name} logged ${ironman.metricValue} appearances (${ironman.detail}).`;
    if (singleMatchMasterclass) {
        awardBlurbs.singleMatchMasterclass = `${singleMatchMasterclass.name} dropped a ${singleMatchMasterclass.rating.toFixed(1)}/10 masterclass (${singleMatchMasterclass.goals}G, ${singleMatchMasterclass.assists}A) in ${singleMatchMasterclass.scoreline}.`;
    }
    if (dynamicDuo) {
        awardBlurbs.dynamicDuo = `${dynamicDuo.playerAName} & ${dynamicDuo.playerBName} owned the link-up play with a ${dynamicDuo.winRate}% win rate across ${dynamicDuo.gamesTogether} games together.`;
    }

    return {
        headline: `${season} Friday Night Football Wrapped`,
        tagline:
            totals.trackedMatches > 0
                ? `${totals.trackedMatches} Matches · ${totals.totalGoals} Goals · ${totals.activePlayers} Ballers`
                : `${totals.totalGoals} Goals · ${totals.activePlayers} Ballers`,
        seasonStory: `${goalSentence}${leadersSentence ? ` ${leadersSentence}.` : ''}${thrillerSentence}`,
        awardBlurbs,
        punditVerdict: mvp
            ? `Give ${mvp.name} their flowers — finishing with ${mvp.metricValue} across the ${season} campaign makes them the benchmark everyone is chasing.`
            : `Every Friday night brought goals, banter, and bragging rights — what a ${season} campaign!`,
        lookAhead: `The slate wipes clean for ${nextSeason} — same Friday Night Lights, fresh Golden Boot race, and every goal, assist, and clean sheet back up for grabs.`
    };
};

// Build a WhatsApp / group-chat ready Season Wrapped summary
export const buildShareableWrappedText = (payload, wrapped) => {
    if (!payload || !wrapped) return '';

    const { season, nextSeason, totals, awards, matchHighlights } = payload;
    const lines = [
        `🎬 FRIDAY NIGHT FOOTBALL — ${season} WRAPPED 🏆✨`,
        wrapped.headline ? `"${wrapped.headline}"` : null,
        '',
        '📊 BY THE NUMBERS',
        totals.trackedMatches > 0
            ? `• ${totals.trackedMatches} Matches · ${totals.totalGoals} Goals (${totals.avgGoalsPerMatch}/game) · ${totals.activePlayers} Players`
            : `• ${totals.totalGoals} Goals · ${totals.activePlayers} Active Players`,
        totals.totalHatTricks > 0 ? `• 🎩 ${totals.totalHatTricks} Hat-Trick${totals.totalHatTricks === 1 ? '' : 's'}` : null,
        totals.totalPenaltyShootouts > 0 ? `• 🎯 ${totals.totalPenaltyShootouts} Penalty Shootout${totals.totalPenaltyShootouts === 1 ? '' : 's'}` : null,
        totals.bigNightsCount > 0 ? `• 🔥 ${totals.bigNightsCount} Big Night${totals.bigNightsCount === 1 ? '' : 's'} (4 Teams)` : null,
        '',
        '🏆 END-OF-SEASON AWARDS',
        awards.mvp ? `• 🏆 MVP: ${awards.mvp.name} (${awards.mvp.metricValue} — ${awards.mvp.detail})` : null,
        awards.goldenBoot ? `• 👟 Golden Boot: ${awards.goldenBoot.name} (${awards.goldenBoot.metricValue} goals)` : null,
        awards.playmaker ? `• 🎯 Playmaker: ${awards.playmaker.name} (${awards.playmaker.metricValue} assists)` : null,
        awards.goldenGlove ? `• 🧤 Golden Glove: ${awards.goldenGlove.name} (${awards.goldenGlove.metricValue} CS)` : null,
        awards.mostWins ? `• 👑 Most Wins: ${awards.mostWins.name} (${awards.mostWins.metricValue} wins)` : null,
        awards.motmKing ? `• ⭐ MOTM King: ${awards.motmKing.name} (${awards.motmKing.metricValue} MOTMs)` : null,
        awards.ironman ? `• 💪 Ironman: ${awards.ironman.name} (${awards.ironman.metricValue} apps)` : null,
        awards.dynamicDuo
            ? `• 🤝 Dynamic Duo: ${awards.dynamicDuo.playerAName} & ${awards.dynamicDuo.playerBName} (${awards.dynamicDuo.winRate}% win rate in ${awards.dynamicDuo.gamesTogether} GP)`
            : null,
        awards.singleMatchMasterclass
            ? `• 🔥 Best Single-Match Display: ${awards.singleMatchMasterclass.name} — ${awards.singleMatchMasterclass.rating.toFixed(1)}/10 (${awards.singleMatchMasterclass.goals}G ${awards.singleMatchMasterclass.assists}A, ${awards.singleMatchMasterclass.scoreline})`
            : null,
        matchHighlights?.highestScoringMatch
            ? `• 🎢 Goal Fest of the Year: ${matchHighlights.highestScoringMatch.scoreline} (${matchHighlights.highestScoringMatch.dateLabel})`
            : null,
        '',
        '📖 THE STORY',
        wrapped.seasonStory,
        '',
        '🎙️ STUDIO VERDICT',
        wrapped.punditVerdict,
        '',
        `🚀 BRING ON ${nextSeason}!`,
        wrapped.lookAhead
    ];

    return lines.filter((line) => line !== null).join('\n');
};

// Check whether a cached Firestore wrapped doc is still fresh for the current season data
export const isSeasonWrappedCachedAndValid = (cachedDoc, currentFingerprint) => {
    if (!cachedDoc || !currentFingerprint) return false;
    if (cachedDoc.fingerprint !== currentFingerprint) return false;
    return validateSeasonWrappedResponse(cachedDoc).valid;
};

// Request AI Season Wrapped from /api/season-wrapped
export const generateSeasonWrappedFromServer = async (payload, fetchImpl = fetch) => {
    if (!payload || typeof payload !== 'object') {
        throw new Error('Verified season wrapped payload is required.');
    }

    let response;
    try {
        response = await fetchImpl('/api/season-wrapped', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload })
        });
    } catch (networkErr) {
        const err = new Error(`Network error contacting Season Wrapped server: ${networkErr.message || 'Failed to fetch'}`);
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

    const candidate = body?.wrapped || body;
    const validation = validateSeasonWrappedResponse(candidate);
    if (!validation.valid) {
        const err = new Error(`AI Season Wrapped validation failed: ${validation.error}`);
        err.code = 'VALIDATION_ERROR';
        throw err;
    }

    return {
        ...validation.data,
        season: payload.season,
        fingerprint: payload.fingerprint,
        model: body?.model || WRAPPED_MODEL,
        generatedAt: body?.generatedAt || new Date().toISOString(),
        source: body?.source || 'openrouter'
    };
};
