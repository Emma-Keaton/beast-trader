/**
 * Admin middleware — restricts access to admin-only endpoints.
 *
 * Admin chat IDs are configured via ADMIN_CHAT_IDS env var (comma-separated).
 * Telegram is the sole auth layer; chat_id from ctx.chat.id is the identity.
 */

import type { Context } from "grammy";

export function isAdmin(chatId: string): boolean {
  const adminIds = process.env.ADMIN_CHAT_IDS?.split(",").map((s) => s.trim()) ?? [];
  return adminIds.includes(chatId);
}

/** Middleware: only allow admins. Replies with 403 if not admin. */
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
