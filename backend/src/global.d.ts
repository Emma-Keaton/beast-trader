declare module "express" {
  import { Request, Response, NextFunction } from "http";
  export default function express(): any;
  export function Router(): any;
  export interface Express {
    disable(name: string): Express;
    use(path: string, handler: any): Express;
    get(path: string, handler: any): Express;
    post(path: string, handler: any): Express;
    put(path: string, handler: any): Express;
    delete(path: string, handler: any): Express;
  }
  export interface Request {
    method: string;
    body: any;
    query: any;
    params: any;
    get(header: string): string | undefined;
  }
  export interface Response {
    status(code: number): Response;
    json(body: any): Response;
  }
}

declare module "cors" {
  export default function cors(options?: any): any;
}

declare module "@supabase/supabase-js" {
  export function createClient(url: string, key: string): any;
}

declare module "../config.js" {
  export const vercelWorkerUrl: string;
  export const tradingMode: string;
  export const network: string;
  export function liveTradingEnabled(): boolean;
  export function usingSupabase(): boolean;
}

declare module "../telegram-bot/src/index.js" {
  export function createBot(token: string): any;
}

declare global {
  namespace NodeJS {
    interface ProcessEnv {
      BOT_TOKEN?: string;
      VERCEL_WORKER_URL?: string;
      SUPABASE_URL?: string;
      SUPABASE_ANON_KEY?: string;
      NETWORK?: string;
      LIVE_TRADING_ENABLED?: string;
      ADMIN_CHAT_IDS?: string;
      MAX_DAILY_LOSS_USD?: string;
      MAX_LOSS_STREAK?: string;
      WHALE_MIN_USD?: string;
      VERCEL_WORKER_KEY?: string;
    }
  }
  var process: NodeJS.ProcessEnv & { env: Record<string, string> };
}

export {};