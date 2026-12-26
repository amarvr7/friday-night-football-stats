const OPENROUTER_MODEL = 'anthropic/claude-haiku-5.5';
const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

const validateInputPayload = (payload) => {
    if (!payload || typeof payload !== 'object') {
        return 'Missing or invalid "payload" object in request body.';
    }
    if (!Array.isArray(payload.players) || payload.players.length < 2) {
        return 'Payload must include at least 2 players.';
    }
    if (payload.players.length > 40) {
        return 'Too many players in a single balancing request.';
    }
    const invalidPlayer = payload.players.find((p) => !p || typeof p.id !== 'string' || !p.id.trim());
    if (invalidPlayer) {
        return 'Every player must include a valid string "id".';
    }
    return null;
};

const validateStructuredOutput = (parsed, expectedIds, isQuadMode) => {
    if (!parsed || typeof parsed !== 'object') {
        return { valid: false, error: 'Model output is not a JSON object.' };
    }
    const teamKeys = isQuadMode ? ['blue', 'white', 'red', 'green'] : ['blue', 'white'];
    const teams = parsed.teams;
    if (!teams || typeof teams !== 'object') {
        return { valid: false, error: 'Missing "teams" object in model output.' };
    }

    const expectedSet = new Set(expectedIds);
    const seen = new Set();
    const cleanedTeams = { blue: [], white: [], red: [], green: [] };
    const sizes = [];

    for (const key of teamKeys) {
        const list = teams[key];
        if (!Array.isArray(list) || list.length === 0) {
            return { valid: false, error: `Team "${key}" must be a non-empty array of player IDs.` };
        }
        for (const pid of list) {
            if (typeof pid !== 'string' || !expectedSet.has(pid)) {
                return { valid: false, error: `Invalid or unknown player ID "${pid}" in "${key}".` };
            }
            if (seen.has(pid)) {
                return { valid: false, error: `Duplicate player ID "${pid}".` };
            }
            seen.add(pid);
            cleanedTeams[key].push(pid);
        }
        sizes.push(list.length);
    }

    if (seen.size !== expectedSet.size) {
        return { valid: false, error: `Expected ${expectedSet.size} players assigned, received ${seen.size}.` };
    }

    if (Math.max(...sizes) - Math.min(...sizes) > 1) {
        return { valid: false, error: `Team sizes are unbalanced (${sizes.join(', ')}).` };
    }

    const rationale =
        typeof parsed.rationale === 'string' && parsed.rationale.trim()
            ? parsed.rationale.trim()
            : 'Balanced teams evenly by rolling Power Ratings, scoring vs. defensive profiles, and chemistry.';

    return {
        valid: true,
        balance: {
            teams: cleanedTeams,
            rationale
        }
    };
};

const buildSystemPrompt = (isQuadMode) => {
    const teamList = isQuadMode ? '"blue", "white", "red", "green" (Game 1: blue vs white; Game 2: red vs green)' : '"blue" and "white"';
    const exampleTeams = isQuadMode
        ? '{"blue": ["id1"], "white": ["id2"], "red": ["id3"], "green": ["id4"]}'
        : '{"blue": ["id1", "id2"], "white": ["id3", "id4"]}';

    return [
        'You are the matchmaker for "Friday Night Football", a competitive friendly pickup soccer league.',
        `Split the provided checked-in players into fair, competitive teams: ${teamList}.`,
        'STRICT RULES:',
        '1. Assign EVERY input player ID to EXACTLY ONE team. Never omit a player, duplicate a player, or invent an ID.',
        '2. Keep team headcounts equal (differing by at most 1 if total count is not evenly divisible).',
        '3. Primary goal: make team average "powerRating" (0-10 scale) as close as possible across opposing teams.',
        '4. Secondary goals:',
        '   - Balance attacking threats (high goalsPerGame/assistsPerGame) and defensive anchors (low avgGoalsAgainst) so one side does not hoard all the scorers or all the defenders.',
        '   - Respect new/low-sample players (isNewOrLowSample: true) using their powerRating/baseTier and avoid stacking all new players onto one side.',
        '   - Consider notableChemistryPairs: avoid stacking multiple 80%+ win-rate duos on the same side so the game stays close.',
        '5. Return ONLY valid JSON with no markdown fences matching this exact schema:',
        '{',
        `  "teams": ${exampleTeams},`,
        '  "rationale": "1-2 concise sentences explaining why the matchup is balanced using only real player names and numbers provided"',
        '}'
    ].join('\n');
};

const extractJsonFromContent = (rawContent) => {
    if (typeof rawContent !== 'string') return null;
    const trimmed = rawContent.trim();
    const withoutFences = trimmed
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
    return JSON.parse(withoutFences);
};

async function callOpenRouter(apiKey, messages, customFetch) {
    return customFetch(OPENROUTER_ENDPOINT, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://fridaynightfootball.app',
            'X-Title': 'Friday Night Football Stats'
        },
        body: JSON.stringify({
            model: OPENROUTER_MODEL,
            temperature: 0.35,
            max_tokens: 1500,
            reasoning: { enabled: false },
            response_format: { type: 'json_object' },
            messages
        })
    });
}

async function handler(req, res, customFetch = fetch) {
    if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method Not Allowed. Use POST.', code: 'METHOD_NOT_ALLOWED' });
        return;
    }

    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey || !apiKey.trim()) {
        res.status(500).json({
            error: 'Server configuration error: OPENROUTER_API_KEY is missing.',
            code: 'MISSING_API_KEY'
        });
        return;
    }

    const payload = req.body?.payload;
    const inputError = validateInputPayload(payload);
    if (inputError) {
        res.status(400).json({ error: inputError, code: 'INVALID_PAYLOAD' });
        return;
    }

    const isQuadMode = payload.mode === 'quad';
    const expectedIds = payload.players.map((p) => p.id);

    const baseMessages = [
        { role: 'system', content: buildSystemPrompt(isQuadMode) },
        { role: 'user', content: JSON.stringify(payload) }
    ];

    try {
        let lastError = null;
        let lastStatus = 502;
        let lastCode = 'UPSTREAM_ERROR';

        for (let attempt = 0; attempt < 2; attempt += 1) {
            const messages =
                attempt === 0
                    ? baseMessages
                    : [
                          ...baseMessages,
                          {
                              role: 'user',
                              content: `Previous response failed validation (${lastError}). Ensure EVERY player id from input.players appears exactly once and team sizes differ by at most 1. Return ONLY valid JSON.`
                          }
                      ];

            const openRouterResponse = await callOpenRouter(apiKey, messages, customFetch);

            if (!openRouterResponse.ok) {
                let errDetail = '';
                try {
                    const errJson = await openRouterResponse.json();
                    errDetail = errJson?.error?.message || JSON.stringify(errJson);
                } catch (_) {
                    errDetail = `HTTP ${openRouterResponse.status}`;
                }

                const status = openRouterResponse.status === 429 ? 429 : 502;
                res.status(status).json({
                    error: `OpenRouter upstream error: ${errDetail}`,
                    code: openRouterResponse.status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_ERROR'
                });
                return;
            }

            const completion = await openRouterResponse.json();
            const rawContent = completion?.choices?.[0]?.message?.content;
            if (!rawContent) {
                lastError = 'OpenRouter returned an empty completion response.';
                lastStatus = 502;
                lastCode = 'EMPTY_COMPLETION';
                continue;
            }

            let parsedJson;
            try {
                parsedJson = extractJsonFromContent(rawContent);
            } catch (_) {
                lastError = 'AI model returned malformed JSON.';
                lastStatus = 502;
                lastCode = 'MALFORMED_AI_JSON';
                continue;
            }

            const validation = validateStructuredOutput(parsedJson, expectedIds, isQuadMode);
            if (!validation.valid) {
                lastError = validation.error;
                lastStatus = 422;
                lastCode = 'AI_VALIDATION_FAILED';
                continue;
            }

            res.status(200).json({
                balance: validation.balance,
                model: OPENROUTER_MODEL,
                generatedAt: new Date().toISOString(),
                source: 'openrouter'
            });
            return;
        }

        res.status(lastStatus).json({
            error: lastError || 'Failed to generate valid team balance.',
            code: lastCode
        });
    } catch (err) {
        res.status(502).json({
            error: `Failed to communicate with OpenRouter: ${err.message || 'Unknown error'}`,
            code: 'UPSTREAM_NETWORK_ERROR'
        });
    }
}

module.exports = handler;
module.exports.OPENROUTER_MODEL = OPENROUTER_MODEL;
module.exports.validateInputPayload = validateInputPayload;
module.exports.validateStructuredOutput = validateStructuredOutput;
