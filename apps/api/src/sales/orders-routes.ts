import { Router } from "express";
import { createSessionService, type AuthContext } from "../auth/session.js";
import { NuvemshopError } from "../nuvemshop/oauth.js";
import { OrdersError, type createOrdersClient, type OrdersCredentials } from "../nuvemshop/orders.js";
import type { SalesRepository } from "./repository.js";
import { currentMonth } from "./routes.js";

export type OrdersOptions = {
  repository: Pick<SalesRepository, "store" | "period">;
  client: ReturnType<typeof createOrdersClient>;
  // undefined usa a credencial da loja, null indica configuração dedicada inválida.
  credentials?: OrdersCredentials | null;
};
export function createOrdersRouter(secret: string, options?: OrdersOptions) {
  const router = Router();
  router.use((_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
  router.get("/", createSessionService(secret).authenticate, async (req, res) => {
    if (!options) {
      res.status(503).json({ code: "ONLINE_ORDERS_DISABLED", message: "Consulta de pedidos online desativada." });
      return;
    }
    try {
      const page = req.query.page ?? "1", month = req.query.periodo ?? currentMonth();
      if (Object.keys(req.query).some(key => !["page", "periodo"].includes(key)) || typeof page !== "string" || !/^[1-9]\d{0,5}$/.test(page) || typeof month !== "string") throw new NuvemshopError(400, "Página ou período inválido.");
      const auth = res.locals.auth as AuthContext;
      const store = await options.repository.store(auth);
      const credentials = options.credentials;
      if (credentials === null) throw new OrdersError(503, "Confira a configuração da credencial de pedidos.", "ONLINE_ORDERS_CONFIGURATION");
      if (credentials && (credentials.storeId !== store.nuvemshopStoreId || store.id !== auth.lojaId)) {
        throw new NuvemshopError(403, "Pedidos indisponíveis para esta conta e loja.");
      }
      const period = await options.repository.period(month);
      const ordersStore = credentials ? { ...store, accessToken: credentials.accessToken } : store;
      res.json(await options.client.list(ordersStore, period, Number(page)));
    } catch (error) {
      if (error instanceof OrdersError) {
        console.warn("GET /sales/online-orders", { code: error.code, upstreamStatus: error.upstreamStatus });
        res.status(error.status).json({ code: error.code, message: error.message });
      } else if (error instanceof NuvemshopError) {
        res.status(error.status).json({ message: error.message });
      } else {
        console.warn("GET /sales/online-orders", { code: "ONLINE_ORDERS_UNAVAILABLE" });
        res.status(503).json({ code: "ONLINE_ORDERS_UNAVAILABLE", message: "Consulta de pedidos indisponível no momento." });
      }
    }
  });
  return router;
}
