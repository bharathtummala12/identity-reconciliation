/**
 * contactService.js — the identity reconciliation engine.
 *
 * Core idea: contacts that share an email OR a phone number belong to the same
 * person. Each person is represented as a *cluster* of Contact rows — exactly
 * one "primary" (the oldest row) and zero or more "secondary" rows that point
 * at the primary via linkedId.
 *
 * For every /identify request we must handle four scenarios:
 *   1. No match           -> create a brand-new primary contact.
 *   2. Match, no new info -> just return the consolidated cluster.
 *   3. Match + new info   -> create a secondary contact carrying the new info.
 *   4. Request bridges two separate clusters -> the older primary keeps its
 *      rank; the newer primary (and all of its secondaries) are demoted to
 *      secondaries of the older one.
 */
const db = require('./db');

// --- Prepared statements (compiled once, reused per request) ---------------

const findByEmailOrPhone = db.prepare(`
  SELECT * FROM Contact
  WHERE deletedAt IS NULL
    AND ((email IS NOT NULL AND email = ?) OR (phoneNumber IS NOT NULL AND phoneNumber = ?))
`);

const findCluster = db.prepare(`
  SELECT * FROM Contact
  WHERE deletedAt IS NULL AND (id = ? OR linkedId = ?)
  ORDER BY createdAt ASC, id ASC
`);

const insertContact = db.prepare(`
  INSERT INTO Contact (email, phoneNumber, linkedId, linkPrecedence)
  VALUES (?, ?, ?, ?)
`);

const demoteContact = db.prepare(`
  UPDATE Contact
  SET linkPrecedence = 'secondary',
      linkedId = ?,
      updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = ?
`);

const getById = db.prepare(`SELECT * FROM Contact WHERE id = ? AND deletedAt IS NULL`);

// --- Helpers ----------------------------------------------------------------

/** Resolve any contact row to the primary row of its cluster. */
function resolvePrimary(contact) {
  if (contact.linkPrecedence === 'primary') return contact;
  return getById.get(contact.linkedId);
}

/** Older row wins primary status; tie-break on lower id. */
function olderOf(a, b) {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? a : b;
  return a.id < b.id ? a : b;
}

/**
 * Build the consolidated response payload for a cluster.
 * The primary contact's email/phone always appear first in their arrays.
 */
function buildResponse(primaryId) {
  const cluster = findCluster.all(primaryId, primaryId);
  const primary = cluster.find((c) => c.id === primaryId);

  const emails = [];
  const phoneNumbers = [];
  const secondaryContactIds = [];

  // Seed with the primary's details so they are first in the arrays.
  if (primary.email) emails.push(primary.email);
  if (primary.phoneNumber) phoneNumbers.push(primary.phoneNumber);

  for (const c of cluster) {
    if (c.id === primaryId) continue;
    secondaryContactIds.push(c.id);
    if (c.email && !emails.includes(c.email)) emails.push(c.email);
    if (c.phoneNumber && !phoneNumbers.includes(c.phoneNumber)) phoneNumbers.push(c.phoneNumber);
  }

  return {
    contact: {
      primaryContactId: primaryId,
      emails,
      phoneNumbers,
      secondaryContactIds,
    },
  };
}

// --- Main entry point --------------------------------------------------------

/**
 * Reconcile an incoming (email, phoneNumber) pair against the database and
 * return the consolidated contact payload. Runs inside a transaction so the
 * database can never be observed in a half-updated state.
 *
 * @param {string|null} email
 * @param {string|null} phoneNumber
 */
function identify(email, phoneNumber) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const matches = findByEmailOrPhone.all(email ?? null, phoneNumber ?? null);

    // Scenario 1: total stranger — create a fresh primary contact.
    if (matches.length === 0) {
      const { lastInsertRowid } = insertContact.run(
        email ?? null, phoneNumber ?? null, null, 'primary'
      );
      const result = buildResponse(Number(lastInsertRowid));
      db.exec('COMMIT');
      return result;
    }

    // Resolve every matched row to its cluster primary and dedupe.
    const primariesById = new Map();
    for (const m of matches) {
      const p = resolvePrimary(m);
      primariesById.set(p.id, p);
    }
    let primaries = [...primariesById.values()];

    // Scenario 4: the request links two previously separate people/clusters.
    // The oldest primary survives; every other primary (and its secondaries)
    // is demoted underneath it.
    let primary = primaries.reduce(olderOf);
    for (const p of primaries) {
      if (p.id === primary.id) continue;
      // Re-point the losing primary's secondaries at the winning primary...
      const losingCluster = findCluster.all(p.id, p.id);
      for (const row of losingCluster) {
        if (row.id !== primary.id) demoteContact.run(primary.id, row.id);
      }
    }

    // Scenario 3: does the request carry information the cluster doesn't have?
    const cluster = findCluster.all(primary.id, primary.id);
    const knownEmails = new Set(cluster.map((c) => c.email).filter(Boolean));
    const knownPhones = new Set(cluster.map((c) => c.phoneNumber).filter(Boolean));

    const hasNewEmail = email && !knownEmails.has(email);
    const hasNewPhone = phoneNumber && !knownPhones.has(phoneNumber);

    if (hasNewEmail || hasNewPhone) {
      insertContact.run(email ?? null, phoneNumber ?? null, primary.id, 'secondary');
    }

    const result = buildResponse(primary.id);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { identify };
