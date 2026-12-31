declare module "@libsql/client" {
  export function createClient(opts: { url: string; authToken?: string }): any;
}