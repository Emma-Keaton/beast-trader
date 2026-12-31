declare module "sql.js" {
  export function initSqlJs(opts?: { locateFile?: (filename: string) => string }): Promise<{
    Database: new (data?: Uint8Array) => Database;
  }>;
  export class Database {
    constructor(data?: Uint8Array);
    exec(sql: string): void;
    prepare(sql: string): Statement;
    export(): Uint8Array;
  }
  export class Statement {
    all(params?: any[]): any[];
    get(params?: any[]): any;
    run(params?: any[]): any;
    free(): void;
  }
}
