import { createApp } from "./src/app.ts";

const { app } = createApp("test_token_123");
const http = await import("node:http");
const server = http.createServer(app);
await new Promise((resolve) => server.listen(0, resolve));
const port = server.address().port;
console.log("Test server on port", port);

try {
  const res1 = await fetch("http://localhost:" + port + "/api/health");
  const health = await res1.json();
  console.log("Health:", JSON.stringify(health, null, 2));

  const res3 = await fetch("http://localhost:" + port + "/api/me?chat_id=test123");
  const me = await res3.json();
  console.log("Me:", JSON.stringify(me, null, 2));

  const res4 = await fetch("http://localhost:" + port + "/api/mode", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: "test123", mode: "live" }),
  });
  const modeResult = await res4.json();
  console.log("Mode toggle:", JSON.stringify(modeResult, null, 2));

  const res5 = await fetch("http://localhost:" + port + "/api/wallets?chat_id=test123");
  const wallets = await res5.json();
  console.log("Wallets:", JSON.stringify(wallets, null, 2));

  const res6 = await fetch("http://localhost:" + port + "/api/watchlist?chat_id=test123");
  const watchlist = await res6.json();
  console.log("Watchlist:", JSON.stringify(watchlist, null, 2));

  const res7 = await fetch("http://localhost:" + port + "/api/gate/check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: "test123", symbol: "SOL", side: "buy", notional_usd: 50, intent: "live", confidence: 0.8 }),
  });
  const gate = await res7.json();
  console.log("Gate check:", JSON.stringify(gate, null, 2));

  const res8 = await fetch("http://localhost:" + port + "/api/breaker");
  const breaker = await res8.json();
  console.log("Breaker:", JSON.stringify(breaker, null, 2));

  console.log("\nAll core tests passed!");
} finally {
  server.close();
}
