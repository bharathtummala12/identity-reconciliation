# Identity Reconciliation Service

A web service that consolidates customer contact information across purchases.
Customers (like the elusive Doc) may use a different email address and phone
number on every order — this service links those identities together so that
contacts sharing **either** an email **or** a phone number are treated as one
person.

## How linking works

- Every person is a **cluster** of `Contact` rows: exactly one `primary`
  (the oldest row) plus zero or more `secondary` rows pointing at it via
  `linkedId`.
- A request that matches nothing creates a **new primary** contact.
- A request that matches an existing cluster **and carries new information**
  (a previously unseen email or phone) creates a **secondary** contact.
- A request whose email and phone match **two different clusters** merges
  them: the **older primary keeps its rank**, and the newer primary — along
  with all of its secondaries — is demoted to secondary.

## Tech stack

| Layer     | Choice                                               |
| --------- | ---------------------------------------------------- |
| Runtime   | Node.js ≥ 22.5                                       |
| Framework | Express                                              |
| Database  | SQLite via the built-in `node:sqlite` (zero native deps) |
| Tests     | Built-in `node --test` runner (zero test deps)       |

## Getting started

```bash
# 1. Install dependencies
npm install

# 2. Run the test suite
npm test

# 3. Start the server (default port 3000)
npm start
```

Environment variables:

| Variable  | Default        | Purpose                                  |
| --------- | -------------- | ---------------------------------------- |
| `PORT`    | `3000`         | HTTP port                                |
| `DB_PATH` | `contacts.db`  | SQLite file path (`:memory:` for tests)  |

## API

### `POST /identify`

Request body (at least one field required):

```json
{ "email": "mcfly@hillvalley.edu", "phoneNumber": "123456" }
```

Response — `200 OK`:

```json
{
  "contact": {
    "primaryContactId": 1,
    "emails": ["lorraine@hillvalley.edu", "mcfly@hillvalley.edu"],
    "phoneNumbers": ["123456"],
    "secondaryContactIds": [2]
  }
}
```

The primary contact's email and phone number always appear **first** in their
arrays.

Errors are deliberately vague (`400 { "error": "Invalid request payload." }`,
`500 { "error": "Something went wrong. Please try again later." }`) so the
service never leaks internals to a probing client.

### `GET /health`

Liveness probe returning `200 { "status": "ok" }`.

## Try it

```bash
curl -X POST http://localhost:3000/identify \
  -H 'Content-Type: application/json' \
  -d '{"email":"lorraine@hillvalley.edu","phoneNumber":"123456"}'

curl -X POST http://localhost:3000/identify \
  -H 'Content-Type: application/json' \
  -d '{"email":"mcfly@hillvalley.edu","phoneNumber":"123456"}'
```

## Project layout

```
src/
  server.js          # entry point
  app.js             # Express wiring, validation, opaque error handling
  contactService.js  # reconciliation engine (the interesting part)
  db.js              # SQLite schema + indexes
tests/
  identify.test.js   # end-to-end tests for every scenario + edge cases
```

## Design notes (bonus points)

- **Misdirecting error handling**: clients only ever see generic error
  strings; stack traces and internals are logged server-side only. Unknown
  routes return a bare 404.
- **Query optimization**: prepared statements compiled once at boot; indexes
  on `email`, `phoneNumber`, and `linkedId`; WAL journal mode.
- **Correctness under concurrency**: every reconciliation runs inside an
  `IMMEDIATE` transaction, so the database can never be observed half-merged.
- **Edge cases covered by tests**: empty payloads, malformed emails,
  numeric phone numbers, case-insensitive emails, repeated known info (no
  duplicate rows), SQL-injection-shaped input, malformed JSON, and
  primary→secondary demotion on cluster merges.
