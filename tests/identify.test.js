/**
 * identify.test.js — end-to-end tests for the /identify endpoint.
 *
 * Uses Node's built-in test runner (`node --test`) and the built-in fetch,
 * so there are no test-only dependencies. The app boots on an ephemeral port
 * against an in-memory SQLite database (DB_PATH=:memory:).
 */
process.env.DB_PATH = ':memory:';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');

let server;
let baseUrl;

before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

after(() => server.close());

/** POST helper returning { status, body }. */
async function identify(payload) {
  const res = await fetch(`${baseUrl}/identify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return { status: res.status, body: await res.json() };
}

// ---------------------------------------------------------------------------
// The tests below intentionally run in order: each one builds on the database
// state produced by the previous ones, mirroring the assignment's worked
// examples (Doc's successive Zamazon purchases).
// ---------------------------------------------------------------------------

test('creates a new primary contact when nothing matches', async () => {
  const { status, body } = await identify({
    email: 'lorraine@hillvalley.edu',
    phoneNumber: '123456',
  });
  assert.equal(status, 200);
  assert.deepEqual(body, {
    contact: {
      primaryContactId: 1,
      emails: ['lorraine@hillvalley.edu'],
      phoneNumbers: ['123456'],
      secondaryContactIds: [],
    },
  });
});

test('creates a secondary contact when new email shares an existing phone', async () => {
  const { status, body } = await identify({
    email: 'mcfly@hillvalley.edu',
    phoneNumber: '123456',
  });
  assert.equal(status, 200);
  assert.deepEqual(body, {
    contact: {
      primaryContactId: 1,
      emails: ['lorraine@hillvalley.edu', 'mcfly@hillvalley.edu'],
      phoneNumbers: ['123456'],
      secondaryContactIds: [2],
    },
  });
});

test('repeating known information does NOT create new rows', async () => {
  const { body } = await identify({ email: 'mcfly@hillvalley.edu', phoneNumber: '123456' });
  assert.deepEqual(body.contact.secondaryContactIds, [2]); // still just one secondary
});

test('querying with only an email returns the full consolidated cluster', async () => {
  const { body } = await identify({ email: 'mcfly@hillvalley.edu' });
  assert.equal(body.contact.primaryContactId, 1);
  assert.deepEqual(body.contact.emails, ['lorraine@hillvalley.edu', 'mcfly@hillvalley.edu']);
  assert.deepEqual(body.contact.phoneNumbers, ['123456']);
});

test('querying with only a phone number returns the full consolidated cluster', async () => {
  const { body } = await identify({ phoneNumber: '123456' });
  assert.equal(body.contact.primaryContactId, 1);
  assert.deepEqual(body.contact.secondaryContactIds, [2]);
});

test('a request bridging two primaries demotes the newer one to secondary', async () => {
  // Create a second, unrelated person...
  const first = await identify({ email: 'george@hillvalley.edu', phoneNumber: '919191' });
  assert.equal(first.body.contact.primaryContactId, 3);

  const second = await identify({ email: 'biffsucks@hillvalley.edu', phoneNumber: '717171' });
  assert.equal(second.body.contact.primaryContactId, 4);

  // ...then a request that links them: george's email + biff's phone.
  const { body } = await identify({
    email: 'george@hillvalley.edu',
    phoneNumber: '717171',
  });
  assert.deepEqual(body, {
    contact: {
      primaryContactId: 3, // the older primary wins
      emails: ['george@hillvalley.edu', 'biffsucks@hillvalley.edu'],
      phoneNumbers: ['919191', '717171'],
      secondaryContactIds: [4], // contact 4 was demoted to secondary
    },
  });
});

test('phone number sent as a JSON number is normalised to a string', async () => {
  const { body } = await identify({ phoneNumber: 123456 });
  assert.equal(body.contact.primaryContactId, 1);
});

test('email matching is case-insensitive', async () => {
  const { body } = await identify({ email: 'MCFLY@HillValley.edu' });
  assert.equal(body.contact.primaryContactId, 1);
});

// --- Edge cases and hostile input -----------------------------------------

test('rejects an empty payload with 400', async () => {
  const { status } = await identify({});
  assert.equal(status, 400);
});

test('rejects null email + null phoneNumber with 400', async () => {
  const { status } = await identify({ email: null, phoneNumber: null });
  assert.equal(status, 400);
});

test('rejects a malformed email with a vague 400 (no internals leaked)', async () => {
  const { status, body } = await identify({ email: 'not-an-email' });
  assert.equal(status, 400);
  assert.equal(body.error, 'Invalid request payload.');
});

test('rejects malformed JSON bodies with 400', async () => {
  const res = await fetch(`${baseUrl}/identify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{not json',
  });
  assert.equal(res.status, 400);
});

test('SQL-injection-shaped input is treated as plain data', async () => {
  const { status, body } = await identify({
    email: "x'; DROP TABLE Contact;--@evil.com",
    phoneNumber: '999000',
  });
  // Malformed email -> rejected. Either way, the table must survive.
  assert.equal(status, 400);
  assert.equal(body.error, 'Invalid request payload.');
  const check = await identify({ phoneNumber: '123456' });
  assert.equal(check.status, 200); // table still intact
});

test('unknown routes return an uninformative 404', async () => {
  const res = await fetch(`${baseUrl}/admin`);
  assert.equal(res.status, 404);
});
