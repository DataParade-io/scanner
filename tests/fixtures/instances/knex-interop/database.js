const knex = require("knex");

let database = null;

function getDatabase(config) {
  if (database) return database;
  database = knex.default(config);
  return database;
}

module.exports = { getDatabase };
