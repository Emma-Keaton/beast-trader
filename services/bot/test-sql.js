const sqlJsModule = require("sql.js");
const initSqlJs = sqlJsModule.default || sqlJsModule;
const path = require("node:path");

console.log("initSqlJs type:", typeof initSqlJs);

initSqlJs({ locateFile: () => path.join(__dirname, "node_modules", "sql.js", "dist", "sql-wasm.wasm") })
  .then((SQL) => {
    console.log("SQL loaded");
    const db = new SQL.Database();
    console.log("db created:", typeof db);
    db.exec("CREATE TABLE IF NOT EXISTS test (id INTEGER PRIMARY KEY, name TEXT)");
    console.log("table created");
    db.exec("INSERT INTO test (name) VALUES ('hello')");
    const rows = db.exec("SELECT * FROM test");
    console.log("rows:", JSON.stringify(rows));
    console.log("SQL_TEST_PASSED");
  })
  .catch((err) => {
    console.error("initSqlJs failed:", err.message);
    console.error(err.stack);
    process.exit(1);
  });
