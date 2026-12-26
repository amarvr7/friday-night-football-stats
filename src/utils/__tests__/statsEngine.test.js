import {
    DEFAULT_RATING_WEIGHTS,
    BASE_TIERS,
    computeMatchFingerprint,
    deduplicateMatches,
    calculateMatchContributionRating,
    calculateAllMatchRatings,
    calculatePowerRating,
    getLastFiveForm,
    getPremierLeagueLeaderboards,
    getSeasonMinMatchesForQualification
} from '../statsEngine';
import {
    getPlayerStats,
    calculateStatsFromMatches,
    calculateStreaks,
    getMatchSeason,
    getAvailableSeasons,
    getDefaultSeason
} from '../helpers';
import {
    formatDateInputValue,
    parseDateInputValue
} from '../matchHelpers';

describe('Statistical Calculations & Edge Cases (statsEngine & helpers)', () => {
    const samplePlayers = [
        {
            id: 'p1',
            name: 'Amar',
            historical: { gamesPlayed: 100, goals: 50, wins: 55, assists: 20, cleanSheets: 10 },
            season2026: { games: 2, goals: 3, wins: 2, assists: 1, cleanSheets: 1 }
        },
        {
            id: 'p2',
            name: 'JT',
            historical: { gamesPlayed: 60, goals: 40, wins: 30, assists: 15, cleanSheets: 5 },
            season2026: { games: 0, goals: 0, wins: 0, assists: 0, cleanSheets: 0 }
        },
        {
            id: 'p3',
            name: 'ZeroAppsPlayer',
            historical: { gamesPlayed: 0, goals: 0, wins: 0, assists: 0, cleanSheets: 0 }
        }
    ];

    const baseDate2026 = Math.floor(new Date('2026-05-01T20:00:00Z').getTime() / 1000);

    const sampleMatches = [
        {
            id: 'm1',
            date: { seconds: baseDate2026 },
            motm: 'p1',
            stats: {
                p1: { team: 'blue', goals: 2, assists: 1, win: 1, cleanSheet: true, goalsFor: 4, goalsAgainst: 0, ownGoals: 0 },
                p2: { team: 'white', goals: 0, assists: 0, win: 0, cleanSheet: false, goalsFor: 0, goalsAgainst: 4, ownGoals: 1 }
            }
        },
        {
            id: 'm2',
            date: { seconds: baseDate2026 + 3600 }, // Big Night Game 2 (repeat appearance same night)
            motm: 'p2',
            stats: {
                p1: { team: 'blue', goals: 1, assists: 2, win: 0.5, cleanSheet: false, goalsFor: 3, goalsAgainst: 3, ownGoals: 0 },
                p2: { team: 'white', goals: 3, assists: 0, win: 0.5, cleanSheet: false, goalsFor: 3, goalsAgainst: 3, ownGoals: 0 }
            }
        }
    ];

    test('calculates accurate career totals, season totals, games played, GPG, APA, G+A, and win percentage', () => {
        const amarCareer = getPlayerStats(samplePlayers[0], sampleMatches, 'all');
        // Historical (100 GP, 50 G, 55 W, 20 A, 10 CS) + Matches (2 GP, 3 G, 1.5 W, 3 A, 1 CS) + season2026 manual (2 GP, 3 G, 2 W, 1 A, 1 CS)
        expect(amarCareer.gamesPlayed).toBe(104);
        expect(amarCareer.goals).toBe(56);
        expect(amarCareer.assists).toBe(24);
        expect(amarCareer.goalContrib).toBe(80);
        expect(amarCareer.wins).toBe(58.5);
        expect(amarCareer.cleanSheets).toBe(12);
        expect(amarCareer.goalsPerGame).toBeCloseTo(56 / 104, 4);
        expect(amarCareer.assistsPerGame).toBeCloseTo(24 / 104, 4);
        expect(amarCareer.winRate).toBeCloseTo((58.5 / 104) * 100, 4);

        const amar2026 = getPlayerStats(samplePlayers[0], sampleMatches, '2026');
        // Matches (2 GP, 3 G, 1.5 W, 3 A, 1 CS) + season2026 manual (2 GP, 3 G, 2 W, 1 A, 1 CS)
        expect(amar2026.gamesPlayed).toBe(4);
        expect(amar2026.goals).toBe(6);
        expect(amar2026.assists).toBe(4);
        expect(amar2026.goalContrib).toBe(10);
        expect(amar2026.wins).toBe(3.5);
        expect(amar2026.cleanSheets).toBe(2);
        expect(amar2026.goalsPerGame).toBeCloseTo(1.5, 4);
        expect(amar2026.assistsPerGame).toBeCloseTo(1.0, 4);
        expect(amar2026.winRate).toBeCloseTo(87.5, 4);
    });

    test('handles division by zero safely when player has 0 appearances', () => {
        const zeroStats = getPlayerStats(samplePlayers[2], [], '2026');
        expect(zeroStats.gamesPlayed).toBe(0);
        expect(zeroStats.goalsPerGame).toBe(0);
        expect(zeroStats.assistsPerGame).toBe(0);
        expect(zeroStats.winRate).toBe(0);
        expect(zeroStats.goalContrib).toBe(0);
        expect(zeroStats.avgMatchRating).toBe(0);
        expect(Number.isNaN(zeroStats.goalsPerGame)).toBe(false);
        expect(Number.isNaN(zeroStats.assistsPerGame)).toBe(false);
        expect(Number.isNaN(zeroStats.winRate)).toBe(false);
    });

    test('handles incomplete, null, undefined, or malformed records gracefully', () => {
        const nullPlayerStats = getPlayerStats(null, sampleMatches, '2026');
        expect(nullPlayerStats.gamesPlayed).toBe(0);
        expect(nullPlayerStats.goalsPerGame).toBe(0);

        const malformedMatches = [
            null,
            undefined,
            {},
            { id: 'empty', stats: {} },
            {
                id: 'partial',
                date: { seconds: baseDate2026 },
                stats: {
                    p1: { team: 'blue', goals: 'invalid', assists: null, win: undefined, cleanSheet: 0 }
                }
            }
        ];

        const p1Stats = calculateStatsFromMatches({ id: 'p1', name: 'Amar' }, malformedMatches);
        expect(p1Stats.gamesPlayed).toBe(1);
        expect(p1Stats.goals).toBe(0);
        expect(p1Stats.assists).toBe(0);
        expect(p1Stats.wins).toBe(0);
        expect(p1Stats.avgMatchRating).toBeGreaterThan(0);
    });

    test('deduplicates rapid duplicate match submissions and identical match IDs', () => {
        const matchOriginal = {
            id: 'm100',
            date: { seconds: baseDate2026 },
            motm: 'p1',
            stats: {
                p1: { team: 'blue', goals: 2, assists: 1, win: 1, cleanSheet: true, goalsFor: 2, goalsAgainst: 0 }
            }
        };
        // Same ID duplicate
        const matchSameId = { ...matchOriginal };
        // Different ID but identical payload submitted 15 seconds later (accidental double-tap)
        const matchDoubleSubmit = {
            ...matchOriginal,
            id: 'm101',
            date: { seconds: baseDate2026 + 15 }
        };
        // Distinct match a week later with same stats (legitimate separate game)
        const matchNextWeek = {
            ...matchOriginal,
            id: 'm102',
            date: { seconds: baseDate2026 + 7 * 86400 }
        };

        const deduped = deduplicateMatches([matchOriginal, matchSameId, matchDoubleSubmit, matchNextWeek]);
        expect(deduped).toHaveLength(2);
        expect(deduped.map(m => m.id)).toEqual(['m102', 'm100']);
    });

    test('handles match corrections by changing fingerprint and recalculating stats accurately', () => {
        const beforeCorrection = sampleMatches[0];
        const afterCorrection = {
            ...beforeCorrection,
            stats: {
                ...beforeCorrection.stats,
                p1: { ...beforeCorrection.stats.p1, goals: 4 } // Corrected from 2 goals to 4 goals
            }
        };

        const fpBefore = computeMatchFingerprint(beforeCorrection);
        const fpAfter = computeMatchFingerprint(afterCorrection);
        expect(fpBefore).not.toBe(fpAfter);

        const statsBefore = calculateStatsFromMatches({ id: 'p1' }, [beforeCorrection]);
        const statsAfter = calculateStatsFromMatches({ id: 'p1' }, [afterCorrection]);
        expect(statsBefore.goals).toBe(2);
        expect(statsAfter.goals).toBe(4);
        expect(statsAfter.hatTricks).toBe(1);
    });

    test('calculates last-five-match form in newest-first order and caps at 5 matches', () => {
        const sixMatches = [1, 2, 3, 4, 5, 6].map(idx => ({
            id: `m_${idx}`,
            date: { seconds: baseDate2026 + idx * 86400 },
            stats: {
                p1: {
                    team: 'blue',
                    goals: idx % 2,
                    assists: 1,
                    win: idx === 6 ? 1 : idx === 5 ? 0.5 : idx === 4 ? 0 : 1,
                    cleanSheet: idx === 6,
                    goalsFor: 3,
                    goalsAgainst: 1
                }
            }
        }));

        const form = getLastFiveForm({ id: 'p1' }, sixMatches, '2026');
        expect(form.results).toHaveLength(5);
        // Newest is idx=6 (W), idx=5 (D), idx=4 (L), idx=3 (W), idx=2 (W)
        expect(form.results).toEqual(['W', 'D', 'L', 'W', 'W']);
        expect(form.summary).toBe('W-D-L-W-W');

        const streaks = calculateStreaks({ id: 'p1' }, sixMatches);
        expect(streaks.last5).toEqual(['W', 'D', 'L', 'W', 'W']);
    });

    test('calculates calibrated 0-10 Match Rating with diminishing returns, defensive credit, sign-safe penalties, and clamping', () => {
        // Rare all-timer masterclass hits 10.0
        const allTimerPerf = {
            goals: 4,
            assists: 2,
            win: 1,
            cleanSheet: true,
            goalsFor: 6,
            goalsAgainst: 0,
            ownGoals: 0
        };
        expect(calculateMatchContributionRating(allTimerPerf, true, DEFAULT_RATING_WEIGHTS)).toBe(10.0);

        // Lockdown defender in tight 2-1 win (0G, 0A) outrates both an 8-7 passenger and an 8-2 blowout stat-padder
        const lockdownDefender = calculateMatchContributionRating(
            { goals: 0, assists: 0, win: 1, cleanSheet: false, goalsFor: 2, goalsAgainst: 1, ownGoals: 0 },
            false
        );
        const trackMeetPassenger = calculateMatchContributionRating(
            { goals: 0, assists: 0, win: 1, cleanSheet: false, goalsFor: 8, goalsAgainst: 7, ownGoals: 0 },
            false
        );
        const blowoutStatPadder = calculateMatchContributionRating(
            { goals: 2, assists: 0, win: 0, cleanSheet: false, goalsFor: 2, goalsAgainst: 8, ownGoals: 0 },
            false
        );
        expect(lockdownDefender).toBeGreaterThan(trackMeetPassenger);
        expect(lockdownDefender).toBeGreaterThan(blowoutStatPadder);

        // Diminishing returns: 3 goals in a 5-3 win shouldn't cap at 10.0
        const hatTrickWin = calculateMatchContributionRating(
            { goals: 3, assists: 0, win: 1, cleanSheet: false, goalsFor: 5, goalsAgainst: 3, ownGoals: 0 },
            false
        );
        expect(hatTrickWin).toBeGreaterThan(8.5);
        expect(hatTrickWin).toBeLessThan(9.8);

        // Nightmare performance clamps safely to 0.0
        const nightmarePerf = {
            goals: 0,
            assists: 0,
            win: 0,
            cleanSheet: false,
            goalsFor: 0,
            goalsAgainst: 8,
            ownGoals: 10
        };
        expect(calculateMatchContributionRating(nightmarePerf, false, DEFAULT_RATING_WEIGHTS)).toBe(0.0);

        // Sign-safety: even if an admin enters positive numbers for lossPenalty/ownGoalPenalty, they still penalize
        const signSafeLoss = calculateMatchContributionRating(
            { goals: 0, assists: 0, win: 0, cleanSheet: false, goalsFor: 1, goalsAgainst: 3, ownGoals: 1 },
            false,
            { ...DEFAULT_RATING_WEIGHTS, lossPenalty: 0.4, ownGoalPenalty: 0.7 }
        );
        const negativeSignLoss = calculateMatchContributionRating(
            { goals: 0, assists: 0, win: 0, cleanSheet: false, goalsFor: 1, goalsAgainst: 3, ownGoals: 1 },
            false,
            { ...DEFAULT_RATING_WEIGHTS, lossPenalty: -0.4, ownGoalPenalty: -0.7 }
        );
        expect(signSafeLoss).toBe(negativeSignLoss);

        // Custom weights scaling check
        const customRating = calculateMatchContributionRating(
            { goals: 1, assists: 0, win: 1, cleanSheet: false, goalsFor: 4, goalsAgainst: 3, ownGoals: 0 },
            false,
            { ...DEFAULT_RATING_WEIGHTS, baseline: 5.0, goalWeight: 2.0, winBonus: 1.0, goalDiffMultiplier: 0, goalShareCap: 0 }
        );
        expect(customRating).toBe(8.0);

        const matchRatings = calculateAllMatchRatings(sampleMatches[0], samplePlayers);
        expect(matchRatings.p1.rating).toBeGreaterThan(matchRatings.p2.rating);
    });

    test('calculatePowerRating blends Base Tier with last 12 tracked matches across seasons', () => {
        // Brand-new Elite ringer with 0 tracked matches starts at Elite base tier (7.5)
        const newRinger = { id: 'new1', name: 'NewRinger', baseTier: 'elite' };
        const ringerPower = calculatePowerRating(newRinger, sampleMatches);
        expect(ringerPower.powerRating).toBe(BASE_TIERS.elite.rating);
        expect(ringerPower.recentCount).toBe(0);

        // Default tier for player without baseTier is Regular (6.3)
        const newRegular = { id: 'new2', name: 'NewRegular' };
        expect(calculatePowerRating(newRegular, []).powerRating).toBe(BASE_TIERS.regular.rating);

        // Experienced player with 12 strong tracked matches is driven primarily by real match ratings
        const twelveStrongMatches = Array.from({ length: 12 }).map((_, idx) => ({
            id: `strong_${idx}`,
            date: { seconds: baseDate2026 + idx * 86400 },
            motm: idx % 3 === 0 ? 'p1' : null,
            stats: {
                p1: { team: 'blue', goals: 2, assists: 1, win: 1, cleanSheet: false, goalsFor: 4, goalsAgainst: 2, ownGoals: 0 }
            }
        }));
        const vetPower = calculatePowerRating({ id: 'p1', name: 'Amar', baseTier: 'developing' }, twelveStrongMatches);
        expect(vetPower.recentCount).toBe(12);
        expect(vetPower.powerRating).toBeGreaterThan(7.8);
    });

    test('40% match-night qualification prevents short hot streaks from beating season regulars on MVP & Standings', () => {
        const regular = { id: 'carlos', name: 'Carlos' };
        const partTimer = { id: 'figo', name: 'Figo' };
        const other = { id: 'other', name: 'Other' };

        // 20 unique Friday nights (plus 2 extra Big Night Game 2s on existing nights => still 20 unique nights, 40% = 8 min GP)
        const twentyNightMatches = Array.from({ length: 20 }).map((_, idx) => {
            const stats = {
                other: { team: 'white', goals: 0, assists: 0, win: 0, cleanSheet: false, goalsFor: 1, goalsAgainst: 3, ownGoals: 0 }
            };
            // Carlos plays 16 of 20 nights with consistently strong performances (~7.8-8.2)
            if (idx < 16) {
                stats.carlos = { team: 'blue', goals: 1, assists: 1, win: 1, cleanSheet: false, goalsFor: 3, goalsAgainst: 1, ownGoals: 0 };
            }
            // Figo plays only 4 nights with explosive 3G+1A MOTM performances (~9.8+)
            if (idx < 4) {
                stats.figo = { team: 'blue', goals: 3, assists: 1, win: 1, cleanSheet: false, goalsFor: 5, goalsAgainst: 1, ownGoals: 0 };
            }
            return {
                id: `night_${idx}`,
                date: { seconds: baseDate2026 + idx * 7 * 86400 },
                motm: idx < 4 ? 'figo' : 'carlos',
                stats
            };
        });

        // Add 2 Big Night Game 2s on the same calendar days as night 0 and night 1
        twentyNightMatches.push(
            {
                id: 'bignight_0',
                date: { seconds: baseDate2026 + 3600 },
                stats: { other: { team: 'white', goals: 1, assists: 0, win: 1, cleanSheet: false, goalsFor: 2, goalsAgainst: 1, ownGoals: 0 } }
            },
            {
                id: 'bignight_1',
                date: { seconds: baseDate2026 + 7 * 86400 + 3600 },
                stats: { other: { team: 'white', goals: 1, assists: 0, win: 1, cleanSheet: false, goalsFor: 2, goalsAgainst: 1, ownGoals: 0 } }
            }
        );

        // 20 unique nights => 40% = 8 games required (Big Nights don't inflate the night count)
        expect(getSeasonMinMatchesForQualification(twentyNightMatches, '2026', 0.4)).toBe(8);

        const boards = getPremierLeagueLeaderboards([regular, partTimer, other], twentyNightMatches, '2026', DEFAULT_RATING_WEIGHTS, getPlayerStats);
        expect(boards.minRatingMatches).toBe(8);
        // Carlos qualifies (16 >= 8) and leads Match Rating; Figo (4 < 8) does not displace him
        expect(boards.matchRating[0].name).toBe('Carlos');
        expect(boards.matchRating.find(p => p.name === 'Figo')).toBeUndefined();

        // Standings smoothing (6-game prior) also ranks 16-game Carlos ahead of 4-game Figo
        const carlosStats = getPlayerStats(regular, twentyNightMatches, '2026');
        const figoStats = getPlayerStats(partTimer, twentyNightMatches, '2026');
        expect(figoStats.avgMatchRating).toBeGreaterThan(carlosStats.avgMatchRating);
        expect(carlosStats.standingsRating).toBeGreaterThan(figoStats.standingsRating);
    });

    test('builds Golden Boot, Playmaker, Most Wins, and Clean Sheet leaderboards accurately', () => {
        const boards = getPremierLeagueLeaderboards(samplePlayers, sampleMatches, '2026', DEFAULT_RATING_WEIGHTS, getPlayerStats);

        // Amar has 6 goals in 2026 (3 match + 3 manual), JT has 3 goals (3 match)
        expect(boards.goldenBoot[0].name).toBe('Amar');
        expect(boards.goldenBoot[0].goals).toBe(6);
        expect(boards.goldenBoot[1].name).toBe('JT');
        expect(boards.goldenBoot[1].goals).toBe(3);

        // Playmaker: Amar has 4 assists in 2026
        expect(boards.playmaker[0].name).toBe('Amar');
        expect(boards.playmaker[0].assists).toBe(4);

        // Most Wins: Amar has 3.5 wins in 2026
        expect(boards.mostWins[0].name).toBe('Amar');
        expect(boards.mostWins[0].wins).toBe(3.5);

        // Clean Sheets: Amar has 2 CS in 2026
        expect(boards.cleanSheets[0].name).toBe('Amar');
        expect(boards.cleanSheets[0].cleanSheets).toBe(2);
    });

    test('does not double-count season2026 manual stats in All-Time when player.historical is missing', () => {
        // Player doc without explicit historical object:
        // Original pre-2026 legacy baseline: 10 GP, 5 G, 6 W
        // Plus 1 logged match (m1): +1 GP, +2 G, +1 W
        // Plus manual season2026 adjustment: +2 GP, +3 G, +2 W (also incremented top-level fields)
        const legacyPlayer = {
            id: 'p1',
            name: 'UnseededLegacyPlayer',
            gamesPlayed: 13,
            goals: 10,
            wins: 9,
            assists: 2,
            cleanSheets: 2,
            season2026: { games: 2, goals: 3, wins: 2, assists: 1, cleanSheets: 1 }
        };

        const career = getPlayerStats(legacyPlayer, [sampleMatches[0]], 'all');
        expect(career.gamesPlayed).toBe(13);
        expect(career.goals).toBe(10);
        expect(career.wins).toBe(9);
        expect(career.assists).toBe(2);
        expect(career.cleanSheets).toBe(2);

        const season2026 = getPlayerStats(legacyPlayer, [sampleMatches[0]], '2026');
        expect(season2026.gamesPlayed).toBe(3);
        expect(season2026.goals).toBe(5);
        expect(season2026.wins).toBe(3);
    });

    test('calculateStreaks handles Date/ISO match dates and counts Big Night as one match night for playedStreak', () => {
        const week1 = new Date('2026-05-01T20:00:00Z');
        const week2Game1 = new Date('2026-05-08T19:00:00Z');
        const week2Game2 = new Date('2026-05-08T21:00:00Z');

        const matchesWithMixedDates = [
            {
                id: 'w1',
                date: week1.toISOString(),
                stats: {
                    p1: { team: 'blue', goals: 1, assists: 0, win: 1, cleanSheet: false, goalsFor: 2, goalsAgainst: 1 }
                }
            },
            {
                id: 'w2_g1',
                date: week2Game1,
                stats: {
                    p1: { team: 'blue', goals: 2, assists: 0, win: 1, cleanSheet: true, goalsFor: 3, goalsAgainst: 0 }
                }
            },
            {
                id: 'w2_g2',
                date: week2Game2,
                stats: {
                    // p1 did not play Game 2 on the same Big Night
                    p2: { team: 'white', goals: 1, assists: 0, win: 1, cleanSheet: false, goalsFor: 2, goalsAgainst: 1 }
                }
            }
        ];

        const streaksP1 = calculateStreaks({ id: 'p1' }, matchesWithMixedDates);
        expect(Number.isNaN(streaksP1.weeksSinceLastPlayed)).toBe(false);
        expect(streaksP1.weeksSinceLastPlayed).toBe(0);
        expect(streaksP1.playedStreak).toBe(2);
        expect(streaksP1.winStreak).toBe(2);
        expect(streaksP1.goalStreak).toBe(2);
    });

    test('formatDateInputValue and parseDateInputValue preserve local calendar dates without UTC day-shift bugs', () => {
        // Jan 1, 2027 selected in date picker must stay Jan 1, 2027 in local time (never shift to Dec 31, 2026)
        const now = new Date(2026, 11, 26, 14, 0, 0);
        const jan1 = parseDateInputValue('2027-01-01', null, now);
        expect(jan1.getFullYear()).toBe(2027);
        expect(jan1.getMonth()).toBe(0);
        expect(jan1.getDate()).toBe(1);
        expect(jan1.getHours()).toBe(19);
        expect(formatDateInputValue(jan1)).toBe('2027-01-01');

        // Editing an existing match on the same calendar day preserves its exact original timestamp
        const existing = new Date(2026, 11, 18, 20, 42, 15);
        const sameDay = parseDateInputValue('2026-12-18', existing, now);
        expect(sameDay.getTime()).toBe(existing.getTime());

        // Moving an existing match to a new day preserves time-of-day
        const moved = parseDateInputValue('2027-01-08', existing, now);
        expect(moved.getFullYear()).toBe(2027);
        expect(moved.getMonth()).toBe(0);
        expect(moved.getDate()).toBe(8);
        expect(moved.getHours()).toBe(20);
        expect(moved.getMinutes()).toBe(42);

        // Firestore timestamp-shaped match objects format cleanly to local YYYY-MM-DD
        const firestoreMatch = { date: { seconds: Math.floor(existing.getTime() / 1000) } };
        expect(formatDateInputValue(firestoreMatch)).toBe('2026-12-18');
    });

    test('automatically tags Jan 1, 2027 matches as 2027, switches defaultSeason to 2027, and isolates 2026 vs 2027 stats cleanly', () => {
        // Before any 2027 match exists, defaultSeason stays 2026 while 2027 is available
        expect(getDefaultSeason(sampleMatches)).toBe('2026');
        expect(getAvailableSeasons(sampleMatches, samplePlayers)).toEqual(['2026', '2027']);

        // Add a match on Jan 1, 2027 (local time)
        const jan1_2027 = parseDateInputValue('2027-01-01', null, new Date(2026, 11, 26, 12, 0, 0));
        const match2027 = {
            id: 'm_2027_1',
            date: { seconds: Math.floor(jan1_2027.getTime() / 1000) },
            motm: 'p2',
            stats: {
                p1: { team: 'blue', goals: 1, assists: 0, win: 0, cleanSheet: false, goalsFor: 1, goalsAgainst: 3, ownGoals: 0 },
                p2: { team: 'white', goals: 3, assists: 1, win: 1, cleanSheet: false, goalsFor: 3, goalsAgainst: 1, ownGoals: 0 }
            }
        };

        expect(getMatchSeason(match2027)).toBe('2027');

        const allMatches = [...sampleMatches, match2027];
        // Once a 2027 game exists, defaultSeason automatically becomes '2027'
        expect(getDefaultSeason(allMatches)).toBe('2027');

        const playerWithBothSeasons = {
            ...samplePlayers[0],
            season2027: { games: 1, goals: 2, wins: 1, assists: 1, cleanSheets: 0 }
        };

        // 2026 stays completely untouched by 2027 matches or season2027 adjustments
        const stats2026 = getPlayerStats(playerWithBothSeasons, allMatches, '2026');
        expect(stats2026.gamesPlayed).toBe(4);
        expect(stats2026.goals).toBe(6);

        // 2027 includes only the 2027 match + season2027 manual adjustment
        const stats2027 = getPlayerStats(playerWithBothSeasons, allMatches, '2027');
        expect(stats2027.gamesPlayed).toBe(2);
        expect(stats2027.goals).toBe(3);
        expect(stats2027.assists).toBe(1);
        expect(stats2027.wins).toBe(1);

        // All-Time combines historical + 2026 + 2027 accurately
        const statsAll = getPlayerStats(playerWithBothSeasons, allMatches, 'all');
        expect(statsAll.gamesPlayed).toBe(106); // 100 hist + 3 matches + 2 s2026 + 1 s2027
        expect(statsAll.goals).toBe(59);        // 50 hist + 4 matches + 3 s2026 + 2 s2027

        // Leaderboards for 2027 rank JT #1 in Golden Boot from tracked 2027 match (3G) vs Amar (3G: 1 match + 2 manual)
        const boards2027 = getPremierLeagueLeaderboards([playerWithBothSeasons, samplePlayers[1]], allMatches, '2027', DEFAULT_RATING_WEIGHTS, getPlayerStats);
        expect(boards2027.goldenBoot[0].name).toBe('JT'); // Tiebreaker: 3.0 G/App > 1.5 G/App
        expect(boards2027.goldenBoot[0].goals).toBe(3);
        expect(boards2027.goldenBoot[1].name).toBe('Amar');
    });
});
