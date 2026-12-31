const { getDb, saveDb } = require('./dist/storage/db.js');

getDb()
  .then((db) => {
    console.log("DB_INIT_OK");
    console.log("DB_TYPE=" + typeof db);
    console.log("DB_PREPARE=" + typeof db.prepare);
    return saveDb();
  })
  .then(() => {
    console.log("SAVE_DB_OK");
  })
  .catch((err) => {
    console.error("DB_ERROR:", err.message);
    console.error(err.stack);
    process.exit(1);
  });
