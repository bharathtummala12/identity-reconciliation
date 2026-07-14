/**
 * server.js — production entry point.
 */
const app = require('./app');

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Identity reconciliation service listening on port ${PORT}`);
});
