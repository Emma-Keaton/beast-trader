import { Context } from "grammy";
import { Composer } from "grammy";

import { startCommand } from "./start.js";
import { walletCommand } from "./wallet.js";
import { modeCommand } from "./mode.js";
import { apikeysCommand } from "./apikeys.js";
import { scanCommand } from "./scan.js";
import { analyzeCommand } from "./analyze.js";
import { backtestCommand } from "./backtest.js";
import { dailyCommand } from "./daily.js";
import { adminCommand } from "./admin.js";
import { killCommand } from "./kill.js";
import { addSourceCommand } from "./addsource.js";
import { sourcesCommand } from "./sources.js";
import { signalsCommand } from "./signals.js";
import { whalesCommand } from "./whales.js";
import { settingsCommand } from "./settings.js";

export const commands = new Composer<Context>();

commands.use(startCommand);
commands.use(walletCommand);
commands.use(modeCommand);
commands.use(apikeysCommand);
commands.use(scanCommand);
commands.use(analyzeCommand);
commands.use(backtestCommand);
commands.use(dailyCommand);
commands.use(adminCommand);
commands.use(killCommand);
commands.use(addSourceCommand);
commands.use(sourcesCommand);
commands.use(signalsCommand);
commands.use(whalesCommand);
commands.use(settingsCommand);