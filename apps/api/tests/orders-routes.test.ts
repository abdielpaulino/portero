import assert from "node:assert/strict";
import { once } from "node:events";
import { it } from "node:test";
import { createApp } from "../src/app.js";
import { createSessionService } from "../src/auth/session.js";
import { createOrdersClient } from "../src/nuvemshop/orders.js";
import { createProductsClient, type StoreCredentials } from "../src/nuvemshop/products.js";
import type { OrdersOptions } from "../src/sales/orders-routes.js";

it("consulta online exige sessão, deriva a loja no servidor e não oferece operações de escrita", async () => {
  const secret = "segredo-pedidos-simulados-com-mais-de-32-bytes"; let calls = 0;
  const server = createApp({ jwtSecret: secret, repository: { async buscarUsuariosPorEmail() { return []; }, async listarLojas() { return []; } }, orders: {
    repository: {
      async store(auth) { assert.deepEqual(auth, { usuarioId: 1, lojaId: 10 }); return { id: 10, nuvemshopStoreId: "123", accessToken: "token-ficticio" }; },
      async period(month) { assert.equal(month, "2026-11"); return { periodo: month, fuso: "America/Sao_Paulo", inicio: "2026-11-01T03:00:00Z", fim: "2026-12-01T03:00:00Z" }; },
    },
    client: { async list(store, period, page) { calls++; assert.equal(store.nuvemshopStoreId, "123"); assert.equal(store.accessToken, "token-ficticio"); return { ...period, page, items: [], totais: [], hasMore: false, recebidoNoMes: null, avisoRecebimentos: "Sem movimentos datados" }; } },
  } }).listen(0, "127.0.0.1");
  await once(server, "listening"); const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/sales/online-orders`;
  const cookie = `portero_session=${await createSessionService(secret).issue({ usuarioId: 1, lojaId: 10 })}`;
  try {
    assert.equal((await fetch(base)).status, 401);
    assert.equal((await fetch(base + "?periodo=2026-11&token=outro", { headers: { Cookie: cookie } })).status, 400);
    assert.equal(calls, 0);
    const result = await fetch(base + "?periodo=2026-11", { headers: { Cookie: cookie } }); assert.equal(result.status, 200);
    assert.ok(!(await result.text()).includes("token-ficticio")); assert.equal(calls, 1);
    assert.equal((await fetch(base, { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: "{}" })).status, 404);
    assert.equal(calls, 1);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

it("credencial dedicada fica restrita aos pedidos da loja autenticada e não tenta o token do banco após recusa", async t => {
  const secret = "segredo-pedidos-dedicados-com-mais-de-32-bytes";
  const ordersToken = "token-ficticio-de-pedidos";
  const store = Object.freeze({ id: 10, nuvemshopStoreId: "123", accessToken: "token-ficticio-do-banco" });
  const userAgent = "PORTERO (test@example.test)";
  const calls: { path: string; authorization: string | null }[] = [];
  const warn = t.mock.method(console, "warn", () => {});
  let sessionStore: StoreCredentials = store;
  let orderStatus = 200;
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    assert.equal(url.origin, "https://api.nuvemshop.com.br");
    assert.equal(init?.method, "GET");
    assert.equal(headers.get("user-agent"), userAgent);
    calls.push({ path: url.pathname, authorization: headers.get("authorization") });
    if (url.pathname.endsWith("/products")) return Response.json([]);
    if (orderStatus !== 200) return Response.json({ message: ordersToken }, { status: orderStatus });
    return Response.json([{ id: 1, store_id: 123, number: 7, created_at: "2026-11-03T12:00:00Z", status: "open",
      payment_status: "paid", currency: "BRL", subtotal: "10.00", discount: "0.00", total: "10.00" }]);
  };
  const orders: OrdersOptions = {
    credentials: { storeId: "123", accessToken: ordersToken },
    repository: {
      async store() { return sessionStore; },
      async period(month) { return { periodo: month, fuso: "America/Sao_Paulo", inicio: "2026-11-01T03:00:00Z", fim: "2026-12-01T03:00:00Z" }; },
    },
    client: createOrdersClient(userAgent, fetcher),
  };
  const server = createApp({ jwtSecret: secret, repository: { async buscarUsuariosPorEmail() { return []; }, async listarLojas() { return []; } },
    orders, inventory: { repository: { async listarLojas() { return [store]; } }, client: createProductsClient(userAgent, fetcher) },
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const jwt = createSessionService(secret);
  const request = async (path: string, lojaId = 10) => fetch(base + path, { headers: { Cookie: `portero_session=${await jwt.issue({ usuarioId: 1, lojaId })}` } });
  const ordersPath = "/sales/online-orders?periodo=2026-11";
  const orderCall = { path: "/2025-03/123/orders", authorization: `Bearer ${ordersToken}` };
  const inventoryCall = { path: "/2025-03/123/products", authorization: `Bearer ${store.accessToken}` };
  try {
    const result = await request(ordersPath);
    assert.equal(result.status, 200);
    const data = await result.text();
    assert.ok(!data.includes(ordersToken) && !data.includes(store.accessToken));
    assert.equal(JSON.parse(data).items[0].numero, "7");
    assert.equal((await request("/inventory")).status, 200);
    assert.deepEqual(calls, [orderCall, inventoryCall]);

    sessionStore = { ...store, nuvemshopStoreId: "456" };
    assert.equal((await request(ordersPath)).status, 403);
    sessionStore = store;
    assert.equal((await request(ordersPath, 20)).status, 403);
    assert.equal(calls.length, 2);

    for (const status of [401, 403]) {
      orderStatus = status;
      const rejected = await request(ordersPath);
      assert.equal(rejected.status, 503);
      const body = await rejected.text();
      assert.ok(!body.includes(ordersToken) && !body.includes(store.accessToken));
      assert.equal(JSON.parse(body).code, "ONLINE_ORDERS_AUTHORIZATION");
      assert.deepEqual(warn.mock.calls.at(-1)?.arguments, ["GET /sales/online-orders", { code: "ONLINE_ORDERS_AUTHORIZATION", upstreamStatus: status }]);
    }
    assert.deepEqual(calls, [orderCall, inventoryCall, orderCall, orderCall]);

    orders.credentials = null;
    const invalid = await request(ordersPath);
    assert.equal(invalid.status, 503);
    assert.equal((await invalid.json()).code, "ONLINE_ORDERS_CONFIGURATION");
    assert.equal((await request("/inventory")).status, 200);
    assert.deepEqual(calls, [orderCall, inventoryCall, orderCall, orderCall, inventoryCall]);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
