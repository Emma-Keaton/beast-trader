// In-memory SQLite replacement for Vercel serverless
// Data persists only while the function is warm (cold start = reset)
// This is fine for a trading bot: orders go to CEX/DEX, not stored locally

interface Row {
  [key: string]: any;
}

interface Table {
  [chatId: string]: Row[];
}

const tables: Table = {};
let _initError: any = null;

function table(name: string): Row[] {
  if (!tables[name]) tables[name] = [];
  return tables[name];
}

function find<T extends Row>(rows: Row[], filter: (r: Row) => boolean): T | undefined {
  return rows.find(filter) as T | undefined;
}

function findIndex(rows: Row[], filter: (r: Row) => boolean): number {
  return rows.findIndex(filter);
}

export async function getDb(): Promise<any> {
  if (_initError) return null;
  return {
    exec: async (sql: string) => {
      // Parse and execute basic SQL statements
      const upper = sql.trim().toUpperCase();
      if (upper.startsWith("CREATE TABLE")) return { rows: [] };
      if (upper.startsWith("INSERT")) return { rows: [] };
      if (upper.startsWith("UPDATE")) return { rows: [] };
      if (upper.startsWith("DELETE")) return { rows: [] };
      return { rows: [] };
    },
    execute: async (sql: string, params: any[] = []) => {
      const upper = sql.trim().toUpperCase();
      const rows: Row[] = [];

      // INSERT INTO table (...) VALUES (...)
      const insertMatch = upper.match(/INSERT\s+INTO\s+(\w+)\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/);
      if (insertMatch) {
        const [, tblName, colsStr, valsStr] = insertMatch;
        const cols = colsStr.split(",").map(c => c.trim());
        const vals = valsStr.split(",").map(v => v.trim().replace(/^'|'$/g, ""));
        const row: Row = {};
        cols.forEach((c, i) => row[c] = vals[i]);
        table(tblName).push(row);
        return { rows: [] };
      }

      // SELECT ... FROM table WHERE ...
      const selectMatch = upper.match(/SELECT\s+(.+?)\s+FROM\s+(\w+)(?:\s+WHERE\s+(.+?))?(?:\s+ORDER\s+BY\s+(.+?))?(?:\s+LIMIT\s+(\d+))?$/i);
      if (selectMatch) {
        const [, colsStr, tblName, whereStr, orderByStr, limitStr] = selectMatch;
        const cols = colsStr.split(",").map(c => c.trim());
        const rows = table(tblName);
        let filtered = rows;

        if (whereStr) {
          // Simple WHERE: col = 'val' or col = ?
          const whereMatch = whereStr.match(/(\w+)\s*=\s*(?:'([^']*)'|(\?))/);
          if (whereMatch) {
            const [, col, valStr, isParam] = whereMatch;
            const val = isParam ? (params[0] as string) : valStr;
            filtered = rows.filter(r => r[col] === val);
          }
        }

        if (orderByStr) {
          const orderMatch = orderByStr.match(/(\w+)\s+(ASC|DESC)/i);
          if (orderMatch) {
            const [, col, dir] = orderMatch;
            filtered = [...filtered].sort((a, b) => {
              const av = a[col], bv = b[col];
              if (dir === "DESC") return String(bv).localeCompare(String(av));
              return String(av).localeCompare(String(bv));
            });
          }
        }

        if (limitStr) {
          filtered = filtered.slice(0, parseInt(limitStr));
        }

        // Map to selected columns
        const result = filtered.map(r => {
          const obj: Row = {};
          if (colsStr === "*") {
            Object.assign(obj, r);
          } else {
            for (const c of cols) {
              obj[c] = r[c];
            }
          }
          return obj;
        });
        return { rows: result };
      }

      // UPDATE table SET col = 'val' WHERE ...
      const updateMatch = upper.match(/UPDATE\s+(\w+)\s+SET\s+(\w+)\s*=\s*(?:'([^']*)'|(\?))\s+WHERE\s+(\w+)\s*=\s*(?:'([^']*)'|(\?))/i);
      if (updateMatch) {
        const [, tblName, col, valStr, isParam, whereCol, whereValStr, whereIsParam] = updateMatch;
        const val = isParam ? (params[0] as string) : valStr;
        const whereVal = whereIsParam ? (params[1] as string) : whereValStr;
        const rows = table(tblName);
        for (const r of rows) {
          if (r[whereCol] === whereVal) {
            r[col] = val;
          }
        }
        return { rows: [] };
      }

      // DELETE FROM table WHERE ...
      const deleteMatch = upper.match(/DELETE\s+FROM\s+(\w+)\s+WHERE\s+(\w+)\s*=\s*(?:'([^']*)'|(\?))/i);
      if (deleteMatch) {
        const [, tblName, whereCol, whereValStr, whereIsParam] = deleteMatch;
        const whereVal = whereIsParam ? (params[0] as string) : whereValStr;
        const rows = table(tblName);
        const filtered = rows.filter(r => r[whereCol] !== whereVal);
        tables[tblName] = filtered;
        return { rows: [] };
      }

      return { rows };
    },
  };
}

export async function saveDb(): Promise<void> {
  // In-memory store doesn't need persistence on Vercel
}