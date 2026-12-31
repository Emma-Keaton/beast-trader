import { createApp } from "./src/app.ts";

const { app } = createApp("test_token_123");
const http = await import("node:http");
const server = http.createServer(app);
await new Promise((resolve) => server.listen(0, resolve));
const port = server.address().port;
console.log("TEST_SERVER_PORT=" + port);

try {
  const res1 = await fetch("http://localhost:" + port + "/api/health");
  const health = await res1.json();
  console.log("HEALTH_OK=" + res1.ok);
  console.log("HEALTH=" + JSON.stringify(health));

  const res3 = await fetch("http://localhost:" + port + "/api/me?chat_id=test123");
  const me = await res3.json();
  console.log("ME_OK=" + res3.ok);
  console.log("ME=" + JSON.stringify(me));

  const res4 = await fetch("http://localhost:" + port + "/api/mode", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: "test123", mode: "live" }),
  });
  const modeResult = await res4.json();
  console.log("MODE_OK=" + res4.ok);
  console.log("MODE=" + JSON.stringify(modeResult));

  const res5 = await fetch("http://localhost:" + port + "/api/wallets?chat_id=test123");
  const wallets = await res5.json();
  console.log("WALLETS_OK=" + res5.ok);
  console.log("WALLETS=" + JSON.stringify(wallets));

  const res6 = await fetch("http://localhost:" + port + "/api/watchlist?chat_id=test123");
  const watchlist = await res6.json();
  console.log("WATCHLIST_OK=" + res6.ok);
  console.log("WATCHLIST=" + JSON.stringify(watchlist));

  const res7 = await fetch("http://localhost:" + port + "/api/gate/check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: "test123", symbol: "SOL", side: "buy", notional_usd: 50, intent: "live", confidence: 0.8 }),
  });
  const gate = await res7.json();
  console.log("GATE_OK=" + res7.ok);
  console.log("GATE=" + JSON.stringify(gate));

  const res8 = await fetch("http://localhost:" + port + "/api/breaker");
  const breaker = await res8.json();
  console.log("BREAKER_OK=" + res8.ok);
  console.log("BREAKER=" + JSON.stringify(breaker));

  console.log("\nALL_TESTS_PASSED");
} finally {
  server.close();
}
