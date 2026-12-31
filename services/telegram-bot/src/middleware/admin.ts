import type { Context } from "grammy";

export function isAdmin(chatId: string): boolean {
  const adminIds = process.env.ADMIN_CHAT_IDS?.split(",").map((s) => s.trim()) ?? [];
  return adminIds.includes(chatId);
}

export function adminOnly() {
  return async (ctx: Context, next: () => Promise<void>) => {
    const chat = ctx.chat;
    if (!chat || !isAdmin(String(chat.id))) {
      await ctx.reply("❌ Admin access required.");
      return;
    }
    await next();
  };
}