/**
 * db.js — SQLite database layer.
 *
 * Uses Node's built-in `node:sqlite` module (stable since Node 22.5+), so the
 * service has zero native dependencies and the database lives in a single file.
 * Set DB_PATH=":memory:" (used by the test suite) for an ephemeral database.
 */
const { DatabaseSync } = require('node:sqlite');
const path = require('path');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'contacts.db');

const db = new DatabaseSync(DB_PATH);

// WAL mode gives better concurrent read performance for a file-backed DB.
if (DB_PATH !== ':memory:') {
  db.exec('PRAGMA journal_mode = WAL;');
}

/**
 * Contact schema (mirrors the schema reference in the assignment):
 *   id             Int (PK)
 *   phoneNumber    String?
 *   email          String?
 *   linkedId       Int?      -- the ID of another Contact linked to this one
 *   linkPrecedence "primary" | "secondary"  -- "primary" if it's the first Contact in the link
 *   createdAt      DateTime
 *   updatedAt      DateTime
 *   deletedAt      DateTime? -- soft delete; all queries filter it out
 */
db.exec(`
  CREATE TABLE IF NOT EXISTS Contact (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    phoneNumber    TEXT,
    email          TEXT,
    linkedId       INTEGER REFERENCES Contact(id),
    linkPrecedence TEXT NOT NULL CHECK (linkPrecedence IN ('primary', 'secondary')),
    createdAt      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updatedAt      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    deletedAt      TEXT
  );

  -- Covert optimization: the /identify hot path looks contacts up by email or
  -- phoneNumber and resolves clusters via linkedId, so each gets an index.
  CREATE INDEX IF NOT EXISTS idx_contact_email  ON Contact(email);
  CREATE INDEX IF NOT EXISTS idx_contact_phone  ON Contact(phoneNumber);
  CREATE INDEX IF NOT EXISTS idx_contact_linked ON Contact(linkedId);
`);

module.exports = db;
