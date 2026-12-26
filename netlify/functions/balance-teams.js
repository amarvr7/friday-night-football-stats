const { createNetlifyHandler } = require('./lib/netlifyAdapter');
const balanceTeamsHandler = require('../../api/balance-teams');

// Served at /.netlify/functions/balance-teams and mapped from /api/balance-teams
// via the redirect rule in netlify.toml.
exports.handler = createNetlifyHandler(balanceTeamsHandler);
