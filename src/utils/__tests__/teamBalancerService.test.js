import {
    BALANCER_MODEL,
    buildTeamBalancePayload,
    buildDeterministicBalancedTeams,
    validateTeamBalanceResponse,
    balanceTeamsFromServer
} from '../../services/teamBalancerService';
import balanceTeamsHandler from '../../../api/balance-teams';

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

describe('AI Team Balancer Service & API Route', () => {
    const confirmedPlayers = [
        { id: 'p1', name: 'Amar', baseTier: 'strong', photoUrl: 'secret-photo' },
        { id: 'p2', name: 'Nico', baseTier: 'strong' },
        { id: 'p3', name: 'JT', baseTier: 'regular' },
        { id: 'p4', name: 'NewGuest', baseTier: 'elite' }
    ];

    const baseSec = Math.floor(new Date(2026, 5, 1, 19, 0, 0).getTime() / 1000);
    const matches = [0, 1, 2].map((i) => ({
        id: `m${i}`,
        date: { seconds: baseSec + i * 86400 * 7 },
        stats: {
            p1: { team: 'blue', goals: 2, assists: 1, win: 1, cleanSheet: false, goalsFor: 4, goalsAgainst: 2, ownGoals: 0 },
            p2: { team: 'blue', goals: 1, assists: 2, win: 1, cleanSheet: false, goalsFor: 4, goalsAgainst: 2, ownGoals: 0 },
            p3: { team: 'white', goals: 1, assists: 0, win: 0, cleanSheet: false, goalsFor: 2, goalsAgainst: 4, ownGoals: 0 }
        }
    }));

    const originalEnv = process.env.OPENROUTER_API_KEY;

    afterEach(() => {
        if (originalEnv === undefined) {
            delete process.env.OPENROUTER_API_KEY;
        } else {
            process.env.OPENROUTER_API_KEY = originalEnv;
        }
    });

    test('buildTeamBalancePayload builds verified Power Rating profiles, chemistry pairs, and strips photos', () => {
        const payload = buildTeamBalancePayload({ confirmedPlayers, matches, isQuadMode: false });
        expect(payload).toBeTruthy();
        expect(payload.mode).toBe('standard');
        expect(payload.players).toHaveLength(4);

        const guest = payload.players.find((p) => p.id === 'p4');
        expect(guest.powerRating).toBe(7.5);
        expect(guest.isNewOrLowSample).toBe(true);
        expect(guest.baseTier).toBe('Elite');

        expect(payload.notableChemistryPairs).toHaveLength(1);
        expect(payload.notableChemistryPairs[0].players).toEqual(['Amar', 'Nico']);
        expect(JSON.stringify(payload)).not.toContain('secret-photo');
    });

    test('validateTeamBalanceResponse rejects missing, duplicate, invented, or lopsided team assignments', () => {
        const expectedIds = ['p1', 'p2', 'p3', 'p4'];

        expect(
            validateTeamBalanceResponse(
                { teams: { blue: ['p1', 'p3'], white: ['p2', 'p4'] }, rationale: 'Even split.' },
                expectedIds,
                false
            ).valid
        ).toBe(true);

        // Missing player
        expect(
            validateTeamBalanceResponse(
                { teams: { blue: ['p1'], white: ['p2', 'p4'] } },
                expectedIds,
                false
            ).valid
        ).toBe(false);

        // Duplicate player
        expect(
            validateTeamBalanceResponse(
                { teams: { blue: ['p1', 'p2'], white: ['p2', 'p4'] } },
                expectedIds,
                false
            ).valid
        ).toBe(false);

        // Lopsided headcount (3 vs 1)
        expect(
            validateTeamBalanceResponse(
                { teams: { blue: ['p1', 'p2', 'p3'], white: ['p4'] } },
                expectedIds,
                false
            ).valid
        ).toBe(false);
    });

    test('buildDeterministicBalancedTeams drafts all players evenly by Power Rating', () => {
        const draft = buildDeterministicBalancedTeams(confirmedPlayers, matches, {}, false);
        expect(draft.teams.blue).toHaveLength(2);
        expect(draft.teams.white).toHaveLength(2);
        const allIds = [...draft.teams.blue, ...draft.teams.white].map((p) => p.id).sort();
        expect(allIds).toEqual(['p1', 'p2', 'p3', 'p4']);
    });

    test('server route retries automatically if AI drops a player on first attempt and succeeds on second', async () => {
        process.env.OPENROUTER_API_KEY = 'test-key';
        const payload = buildTeamBalancePayload({ confirmedPlayers, matches, isQuadMode: false });

        let attempts = 0;
        const mockFetch = jest.fn().mockImplementation(async () => {
            attempts += 1;
            const content =
                attempts === 1
                    ? JSON.stringify({ teams: { blue: ['p1'], white: ['p2', 'p3'] }, rationale: 'Forgot p4' })
                    : JSON.stringify({
                          teams: { blue: ['p1', 'p3'], white: ['p2', 'p4'] },
                          rationale: 'Split the Amar-Nico pairing and balanced the Elite guest across both teams.'
                      });
            return {
                ok: true,
                status: 200,
                json: async () => ({ choices: [{ message: { content } }] })
            };
        });

        const res = createMockRes();
        await balanceTeamsHandler({ method: 'POST', body: { payload } }, res, mockFetch);
        expect(attempts).toBe(2);
        expect(res.statusCode).toBe(200);
        expect(res.body.model).toBe(BALANCER_MODEL);
        expect(res.body.balance.teams.blue).toEqual(['p1', 'p3']);
        expect(res.body.balance.teams.white).toEqual(['p2', 'p4']);
    });

    test('client balanceTeamsFromServer validates server response', async () => {
        const payload = buildTeamBalancePayload({ confirmedPlayers, matches, isQuadMode: false });
        const mockFetch = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                balance: {
                    teams: { blue: ['p1', 'p3'], white: ['p2', 'p4'] },
                    rationale: 'Evenly matched teams.'
                },
                model: BALANCER_MODEL,
                source: 'openrouter'
            })
        });

        const result = await balanceTeamsFromServer(payload, mockFetch);
        expect(result.teams.blue).toEqual(['p1', 'p3']);
        expect(result.rationale).toBe('Evenly matched teams.');
    });
});
