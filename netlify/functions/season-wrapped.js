const { createNetlifyHandler } = require('./lib/netlifyAdapter');
const seasonWrappedHandler = require('../../api/season-wrapped');

// Served at /.netlify/functions/season-wrapped and mapped from /api/season-wrapped
// via the redirect rule in netlify.toml.
exports.handler = createNetlifyHandler(seasonWrappedHandler);
