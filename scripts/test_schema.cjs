const { readFileSync } = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const sql = readFileSync("server/src/db/migrations/001_init.sql", "utf8");
const db = new DatabaseSync(":memory:");
try {
  db.exec(sql);
  console.log("FULL EXEC OK");
  const ms = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  console.log("tables:", JSON.stringify(ms.map((r) => r.name)));
} catch (e) {
  console.log("EXEC ERROR:", e.message);
  console.log(e.stack);
}
