const express = require('express');
const matchReportHandler = require('../api/match-report');
const teamPreviewHandler = require('../api/team-preview');
const seasonWrappedHandler = require('../api/season-wrapped');
const balanceTeamsHandler = require('../api/balance-teams');

module.exports = function setupProxy(app) {
    app.use('/api/match-report', express.json(), (req, res) => {
        return matchReportHandler(req, res);
    });

    app.use('/api/team-preview', express.json(), (req, res) => {
        return teamPreviewHandler(req, res);
    });

    app.use('/api/season-wrapped', express.json(), (req, res) => {
        return seasonWrappedHandler(req, res);
    });

    app.use('/api/balance-teams', express.json(), (req, res) => {
        return balanceTeamsHandler(req, res);
    });
};
