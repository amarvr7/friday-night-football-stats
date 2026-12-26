import {
    WRAPPED_MODEL,
    buildSeasonWrappedPayload,
    buildDeterministicSeasonWrapped,
    buildShareableWrappedText,
    validateSeasonWrappedResponse,
    isSeasonWrappedCachedAndValid,
    generateSeasonWrappedFromServer
} from '../../services/seasonWrappedService';
import seasonWrappedHandler from '../../../api/season-wrapped';

const createMockRes = () => {
    const res = {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        }
    };
    return res;
};

describe('Season Wrapped Service & API Route', () => {
    const players = [
        { id: 'p1', name: 'Amar', photoUrl: 'data:image/jpeg;base64,SECRET_PHOTO', email: 'amar@example.com' },
        { id: 'p2', name: 'Nico' },
        { id: 'p3', name: 'JT' },
        { id: 'p4', name: 'Johann' }
    ];

    const day1 = Math.floor(new Date(2026, 4, 1, 19, 0, 0).getTime() / 1000);
    const day2 = Math.floor(new Date(2026, 4, 8, 19, 0, 0).getTime() / 1000);

    const matches = [
        {
            id: 'm1',
            date: { seconds: day1 },
            motm: 'p1',
            stats: {
                p1: { team: 'blue', goals: 3, assists: 1, win: 1, cleanSheet: true, goalsFor: 5, goalsAgainst: 0, ownGoals: 0 },
                p2: { team: 'blue', goals: 2, assists: 2, win: 1, cleanSheet: true, goalsFor: 5, goalsAgainst: 0, ownGoals: 0 },
                p3: { team: 'white', goals: 0, assists: 0, win: 0, cleanSheet: false, goalsFor: 0, goalsAgainst: 5, ownGoals: 0 },
                p4: { team: 'white', goals: 0, assists: 0, win: 0, cleanSheet: false, goalsFor: 0, goalsAgainst: 5, ownGoals: 0 }
            }
        },
        {
            id: 'm2',
            date: { seconds: day2 },
            motm: 'p2',
            pkWinner: 'blue',
            stats: {
                p1: { team: 'blue', goals: 1, assists: 1, win: 1, cleanSheet: false, goalsFor: 3, goalsAgainst: 3, ownGoals: 0 },
                p2: { team: 'blue', goals: 2, assists: 2, win: 1, cleanSheet: false, goalsFor: 3, goalsAgainst: 3, ownGoals: 0 },
                p3: { team: 'white', goals: 2, assists: 0, win: 0, cleanSheet: false, goalsFor: 3, goalsAgainst: 3, ownGoals: 0 },
                p4: { team: 'white', goals: 1, assists: 1, win: 0, cleanSheet: false, goalsFor: 3, goalsAgainst: 3, ownGoals: 0 }
            }
        },
        {
            id: 'm3',
            date: { seconds: day2 + 3600 }, // Big Night Game 2 same calendar day
            motm: 'p1',
            stats: {
                p1: { team: 'blue', goals: 2, assists: 0, win: 1, cleanSheet: false, goalsFor: 4, goalsAgainst: 2, ownGoals: 0 },
                p2: { team: 'blue', goals: 2, assists: 1, win: 1, cleanSheet: false, goalsFor: 4, goalsAgainst: 2, ownGoals: 0 },
                p3: { team: 'white', goals: 1, assists: 1, win: 0, cleanSheet: false, goalsFor: 2, goalsAgainst: 4, ownGoals: 0 },
                p4: { team: 'white', goals: 1, assists: 0, win: 0, cleanSheet: false, goalsFor: 2, goalsAgainst: 4, ownGoals: 0 }
            }
        }
    ];

    const validAiWrapped = {
        headline: '2026: The Amar & Nico Show',
        tagline: '3 Matches · 17 Goals · Pure Friday Night Chaos',
        seasonStory: 'Across 3 matches and 17 goals, Blue dominated with Amar and Nico leading the charge. One Big Night and a penalty shootout capped off a memorable 2026 campaign.',
        awardBlurbs: {
            mvp: 'Amar set the pace all year with relentless goal contributions.',
            goldenBoot: 'Both Amar and Nico bagged 6 goals apiece, with Amar edging the tie-breaker.',
            playmaker: 'Nico racked up 5 assists to lead the Playmaker race.',
            dynamicDuo: 'Amar & Nico went undefeated together across all 3 games.'
        },
        punditVerdict: 'If you let Amar and Nico onto the same team in 2026, you were already chasing shadows.',
        lookAhead: '2027 resets the board — time to split up the Dynamic Duo and see who steps up!'
    };

    const originalEnv = process.env.OPENROUTER_API_KEY;

    afterEach(() => {
        if (originalEnv === undefined) {
            delete process.env.OPENROUTER_API_KEY;
        } else {
            process.env.OPENROUTER_API_KEY = originalEnv;
        }
    });

    test('buildSeasonWrappedPayload computes verified totals, awards, Dynamic Duo, Big Nights, and strips PII', () => {
        const payload = buildSeasonWrappedPayload('2026', players, matches);
        expect(payload).toBeTruthy();
        expect(payload.season).toBe('2026');
        expect(payload.nextSeason).toBe('2027');
        expect(payload.totals.trackedMatches).toBe(3);
        expect(payload.totals.totalGoals).toBe(17);
        expect(payload.totals.totalPenaltyShootouts).toBe(1);
        expect(payload.totals.bigNightsCount).toBe(1);
        expect(payload.totals.totalHatTricks).toBe(1);

        expect(payload.awards.goldenBoot.metricValue).toBe('6');
        expect(payload.awards.playmaker.name).toBe('Nico');
        expect(payload.awards.playmaker.metricValue).toBe('5');
        expect(payload.awards.motmKing.name).toBe('Amar');
        expect(payload.awards.dynamicDuo).toMatchObject({
            playerAName: 'Amar',
            playerBName: 'Nico',
            gamesTogether: 3,
            winRate: 100
        });
        expect(payload.awards.singleMatchMasterclass.name).toBe('Amar');

        const serialized = JSON.stringify(payload);
        expect(serialized).not.toContain('SECRET_PHOTO');
        expect(serialized).not.toContain('amar@example.com');

        // Empty season returns null
        expect(buildSeasonWrappedPayload('2027', players, matches)).toBeNull();
    });

    test('Player of the Season (MVP) requires 40% of season match nights so short hot streaks cannot steal MVP', () => {
        const seasonPlayers = [
            { id: 'carlos', name: 'Carlos' },
            { id: 'figo', name: 'Figo' },
            { id: 'other', name: 'Other' }
        ];
        const seasonMatches = Array.from({ length: 15 }).map((_, idx) => ({
            id: `sm_${idx}`,
            date: { seconds: day1 + idx * 7 * 86400 },
            motm: idx < 3 ? 'figo' : 'carlos',
            stats: {
                ...(idx < 12 ? { carlos: { team: 'blue', goals: 1, assists: 1, win: 1, cleanSheet: false, goalsFor: 3, goalsAgainst: 1, ownGoals: 0 } } : {}),
                ...(idx < 3 ? { figo: { team: 'blue', goals: 3, assists: 2, win: 1, cleanSheet: true, goalsFor: 5, goalsAgainst: 0, ownGoals: 0 } } : {}),
                other: { team: 'white', goals: 0, assists: 0, win: 0, cleanSheet: false, goalsFor: 1, goalsAgainst: 3, ownGoals: 0 }
            }
        }));

        const wrappedPayload = buildSeasonWrappedPayload('2026', seasonPlayers, seasonMatches);
        // 15 unique nights => min 6 games required (40%); Carlos (12 GP) wins MVP over Figo (3 GP)
        expect(wrappedPayload.awards.mvp.name).toBe('Carlos');
        expect(wrappedPayload.awards.mvp.detail).toContain('min 6');
    });

    test('validateSeasonWrappedResponse rejects invented telemetry and accepts valid responses', () => {
        expect(validateSeasonWrappedResponse(validAiWrapped).valid).toBe(true);

        const hallucinated = {
            ...validAiWrapped,
            seasonStory: 'Amar scored a screamer in the 88th minute with 2.5 xG and a VAR check.'
        };
        expect(validateSeasonWrappedResponse(hallucinated).valid).toBe(false);
    });

    test('deterministic fallback and shareable WhatsApp text include verified awards and next season hype', () => {
        const payload = buildSeasonWrappedPayload('2026', players, matches);
        const fallback = buildDeterministicSeasonWrapped(payload);
        expect(validateSeasonWrappedResponse(fallback).valid).toBe(true);

        const shareText = buildShareableWrappedText(payload, fallback);
        expect(shareText).toContain('2026 WRAPPED');
        expect(shareText).toContain('Golden Boot');
        expect(shareText).toContain('Dynamic Duo: Amar & Nico');
        expect(shareText).toContain('BRING ON 2027');

        expect(
            isSeasonWrappedCachedAndValid({ ...validAiWrapped, fingerprint: payload.fingerprint }, payload.fingerprint)
        ).toBe(true);
        expect(
            isSeasonWrappedCachedAndValid({ ...validAiWrapped, fingerprint: 'stale-fp' }, payload.fingerprint)
        ).toBe(false);
    });

    test('server route handles validation, retries once on hallucination, and succeeds with Claude Haiku 5.5', async () => {
        const payload = buildSeasonWrappedPayload('2026', players, matches);

        // 405 on GET
        const resGet = createMockRes();
        await seasonWrappedHandler({ method: 'GET', body: {} }, resGet);
        expect(resGet.statusCode).toBe(405);

        // 500 when key missing
        delete process.env.OPENROUTER_API_KEY;
        const resNoKey = createMockRes();
        await seasonWrappedHandler({ method: 'POST', body: { payload } }, resNoKey);
        expect(resNoKey.statusCode).toBe(500);

        // Automatic retry when attempt 1 hallucinates a minute timestamp, attempt 2 succeeds
        process.env.OPENROUTER_API_KEY = 'test-key';
        let callCount = 0;
        const mockRetryFetch = jest.fn().mockImplementation(async () => {
            callCount += 1;
            const content =
                callCount === 1
                    ? JSON.stringify({ ...validAiWrapped, punditVerdict: 'Won in the 90th minute!' })
                    : JSON.stringify(validAiWrapped);
            return {
                ok: true,
                status: 200,
                json: async () => ({ choices: [{ message: { content } }] })
            };
        });

        const resRetry = createMockRes();
        await seasonWrappedHandler({ method: 'POST', body: { payload } }, resRetry, mockRetryFetch);
        expect(callCount).toBe(2);
        expect(resRetry.statusCode).toBe(200);
        expect(resRetry.body.model).toBe(WRAPPED_MODEL);
        expect(resRetry.body.wrapped.headline).toBe(validAiWrapped.headline);
    });

    test('client generateSeasonWrappedFromServer returns validated wrapped payload', async () => {
        const payload = buildSeasonWrappedPayload('2026', players, matches);
        const mockFetch = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                wrapped: validAiWrapped,
                model: WRAPPED_MODEL,
                source: 'openrouter',
                generatedAt: '2026-12-26T19:00:00Z'
            })
        });

        const result = await generateSeasonWrappedFromServer(payload, mockFetch);
        expect(result.headline).toBe(validAiWrapped.headline);
        expect(result.fingerprint).toBe(payload.fingerprint);
        expect(result.season).toBe('2026');
    });
});
