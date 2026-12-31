import { Bot, Context } from "grammy";
import { commands } from "./commands";

export function createBot(token: string) {
  const bot = new Bot<Context>(token);
  
  // Register all commands
  bot.use(commands);
  
  return bot;
}

export async function handleUpdate(bot: any, update: any) {
  return await bot.handleUpdate(update);
}

export function botInit(bot: any) {
  return bot.init();
}