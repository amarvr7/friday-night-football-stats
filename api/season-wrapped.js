const OPENROUTER_MODEL = 'anthropic/claude-haiku-5.5';
const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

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

const validateInputPayload = (payload) => {
    if (!payload || typeof payload !== 'object') {
        return 'Missing or invalid "payload" object in request body.';
    }
    if (!payload.season || !/^\d{4}$/.test(String(payload.season))) {
        return 'Payload must include a valid 4-digit "season" year.';
    }
    if (!payload.totals || typeof payload.totals !== 'object') {
        return 'Payload must include verified season totals.';
    }
    if (!payload.awards || typeof payload.awards !== 'object') {
        return 'Payload must include verified season awards.';
    }
    return null;
};

const validateStructuredOutput = (parsed) => {
    if (!parsed || typeof parsed !== 'object') {
        return { valid: false, error: 'Model output is not a JSON object.' };
    }

    const { headline, tagline, seasonStory, awardBlurbs, punditVerdict, lookAhead } = parsed;

    if (typeof headline !== 'string' || !headline.trim()) {
        return { valid: false, error: 'Missing headline.' };
    }
    if (typeof tagline !== 'string' || !tagline.trim()) {
        return { valid: false, error: 'Missing tagline.' };
    }
    if (typeof seasonStory !== 'string' || !seasonStory.trim()) {
        return { valid: false, error: 'Missing seasonStory.' };
    }
    if (typeof punditVerdict !== 'string' || !punditVerdict.trim()) {
        return { valid: false, error: 'Missing punditVerdict.' };
    }
    if (typeof lookAhead !== 'string' || !lookAhead.trim()) {
        return { valid: false, error: 'Missing lookAhead.' };
    }

    const blurbsObj = awardBlurbs && typeof awardBlurbs === 'object' && !Array.isArray(awardBlurbs) ? awardBlurbs : {};
    const blurbValues = Object.values(blurbsObj).map((v) => String(v || ''));

    const fullText = [headline, tagline, seasonStory, punditVerdict, lookAhead, ...blurbValues].join(' ');
    for (const pattern of PROHIBITED_HALLUCINATION_PATTERNS) {
        if (pattern.test(fullText)) {
            return {
                valid: false,
                error: `Prohibited invented match event detected in AI output (${pattern.toString()}).`
            };
        }
    }

    const cleanedBlurbs = {};
    Object.entries(blurbsObj).forEach(([k, v]) => {
        if (typeof v === 'string' && v.trim()) {
            cleanedBlurbs[k] = v.trim();
        }
    });

    return {
        valid: true,
        wrapped: {
            headline: headline.trim(),
            tagline: tagline.trim(),
            seasonStory: seasonStory.trim(),
            awardBlurbs: cleanedBlurbs,
            punditVerdict: punditVerdict.trim(),
            lookAhead: lookAhead.trim()
        }
    };
};

const buildSystemPrompt = (payload) => {
    const season = payload?.season || '2026';
    const nextSeason = payload?.nextSeason || String(Number(season) + 1);

    return [
        `You are the Premier League-style Season Wrapped host for "Friday Night Football", a weekly pickup soccer league among friends.`,
        `You are creating the official ${season} Season Wrapped awards & review show.`,
        'STRICT RULES:',
        '1. Use ONLY the verified numbers, players, awards, scorelines, and dates provided in the JSON input.',
        '2. NEVER invent match events, minute timestamps (e.g. "90th minute" or "72\'"), xG, expected goals, possession %, pass completion, cards, corners, offside traps, VAR, or weather.',
        '3. All ratings (0-10 MCR and OVR) and award winners are pre-calculated in code. Never alter numbers or swap winners.',
        '4. Tone: celebratory, witty, warm group-chat banter mixed with crisp Premier League end-of-season awards energy.',
        '5. For "awardBlurbs", only include keys that are non-null in input.awards (possible keys: mvp, goldenBoot, playmaker, goldenGlove, mostWins, motmKing, ironman, singleMatchMasterclass, dynamicDuo). Keep each blurb to 1 punchy sentence referencing the real numbers.',
        '6. Return ONLY valid JSON matching this exact schema with no markdown code fences:',
        '{',
        `  "headline": "Memorable 4-8 word ${season} Season Wrapped title",`,
        '  "tagline": "Punchy one-line stat/vibe subtitle",',
        `  "seasonStory": "3-4 lively sentences summarizing the ${season} campaign: total goals, standout storylines, big nights, and title-worthy performances",`,
        '  "awardBlurbs": {',
        '    "mvp": "1 punchy sentence celebrating the MVP using verified stats",',
        '    "goldenBoot": "1 punchy sentence for the Golden Boot winner"',
        '  },',
        '  "punditVerdict": "2 bold, fun studio-pundit sentences crowning the defining storyline of the year",',
        `  "lookAhead": "1-2 hype sentences teeing up the ${nextSeason} season and who has a target on their back"`,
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
            temperature: 0.55,
            max_tokens: 1800,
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

    const baseMessages = [
        { role: 'system', content: buildSystemPrompt(payload) },
        { role: 'user', content: JSON.stringify(payload) }
    ];

    try {
        let lastError = null;
        let lastStatus = 502;
        let lastCode = 'UPSTREAM_ERROR';

        // Up to 2 attempts: retries once automatically if the model returns malformed JSON or trips a guardrail
        for (let attempt = 0; attempt < 2; attempt += 1) {
            const messages =
                attempt === 0
                    ? baseMessages
                    : [
                          ...baseMessages,
                          {
                              role: 'user',
                              content: `Previous response failed validation (${lastError}). Return ONLY valid JSON matching the exact schema using strictly verified stats without mentioning minutes, xG, possession, cards, or VAR.`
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

            const validation = validateStructuredOutput(parsedJson);
            if (!validation.valid) {
                lastError = validation.error;
                lastStatus = 422;
                lastCode = 'AI_VALIDATION_FAILED';
                continue;
            }

            res.status(200).json({
                wrapped: validation.wrapped,
                model: OPENROUTER_MODEL,
                generatedAt: new Date().toISOString(),
                source: 'openrouter'
            });
            return;
        }

        res.status(lastStatus).json({
            error: lastError || 'Failed to generate valid Season Wrapped.',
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
