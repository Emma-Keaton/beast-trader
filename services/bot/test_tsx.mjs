import { getDb, saveDb } from "./dist/storage/db.js";
getDb().then(db => {
  console.log("DB_OK");
  return saveDb();
}).then(() => {
  console.log("SAVE_OK");
}).catch(e => {
  console.error("ERR:", e.message);
  process.exit(1);
});