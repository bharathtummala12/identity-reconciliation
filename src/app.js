/**
 * app.js — Express application wiring.
 *
 * Exported separately from server.js so the test suite can boot the app on an
 * ephemeral port without touching the production entry point.
 */
const express = require('express');
const { identify } = require('./contactService');

const app = express();
app.use(express.json());

/** Simple liveness probe. */
app.get('/health', (_req, res) => res.status(200).json({ status: 'ok' }));

/**
 * POST /identify
 * Body: { "email"?: string, "phoneNumber"?: string|number }
 *
 * At least one of the two fields must be present. phoneNumber may arrive as a
 * JSON number (e.g. 123456) and is normalised to a string, matching the
 * String? column type in the schema.
 */
app.post('/identify', (req, res, next) => {
  try {
    const body = req.body ?? {};

    // Normalise inputs: trim strings, coerce numeric phone numbers, and
    // treat empty strings the same as absent fields.
    const email =
      typeof body.email === 'string' && body.email.trim() !== ''
        ? body.email.trim().toLowerCase()
        : null;
    const phoneNumber =
      body.phoneNumber !== undefined && body.phoneNumber !== null && String(body.phoneNumber).trim() !== ''
        ? String(body.phoneNumber).trim()
        : null;

    if (!email && !phoneNumber) {
      return res
        .status(400)
        .json({ error: 'At least one of "email" or "phoneNumber" is required.' });
    }

    // Light format validation — reject obviously malformed emails early.
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Invalid request payload.' });
    }

    return res.status(200).json(identify(email, phoneNumber));
  } catch (err) {
    return next(err);
  }
});

/** Unknown routes: reveal nothing about the service's structure. */
app.use((_req, res) => res.status(404).json({ error: 'Not found.' }));

/**
 * Central error handler. Deliberately opaque: internal errors are logged
 * server-side but the client only ever sees a generic message — no stack
 * traces, no table names, nothing an attacker can use for reconnaissance.
 */
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err.type === 'entity.parse.failed') {
    // Malformed JSON body.
    return res.status(400).json({ error: 'Invalid request payload.' });
  }
  console.error(`[${new Date().toISOString()}]`, err);
  return res.status(500).json({ error: 'Something went wrong. Please try again later.' });
});

module.exports = app;
