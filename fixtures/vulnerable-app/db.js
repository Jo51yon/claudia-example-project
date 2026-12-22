// E2E FIXTURE, NOT REAL: planted issue P1 (SQL built by string concatenation from request input).
const mysql = require("mysql");
const conn = mysql.createConnection({ host: "localhost", user: "app", database: "app" });

function getUser(req, res) {
  const sql = "SELECT * FROM users WHERE id = '" + req.query.id + "'";
  conn.query(sql, (err, rows) => res.json(rows));
}

module.exports = { getUser };
