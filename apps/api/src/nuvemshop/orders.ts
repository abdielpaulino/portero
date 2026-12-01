import { NuvemshopError } from "./oauth.js";
import type { StoreCredentials } from "./products.js";
import type { Period } from "../sales/repository.js";
import { cents, money } from "../sales/domain.js";

export type OnlineOrder = { id: string; storeId: string; numero: string; origem: "nuvemshop"; canal: "loja_online";
  criadoEm: string; status: string; pagamento: string; moeda: string | null; valorProdutos: string | null; totalPedido: string | null };
export type OrdersCredentials = { storeId: string; accessToken: string };

export function isOrdersAccessToken(value: string) {
  return /^[\x21-\x7e]{1,4096}$/.test(value);
}

type OrdersErrorCode = "ONLINE_ORDERS_CONFIGURATION" | "ONLINE_ORDERS_AUTHORIZATION" | "ONLINE_ORDERS_RATE_LIMITED"
  | "ONLINE_ORDERS_TIMEOUT" | "ONLINE_ORDERS_UPSTREAM" | "ONLINE_ORDERS_INVALID_RESPONSE";

export class OrdersError extends NuvemshopError {
  constructor(status: number, message: string, public code: OrdersErrorCode, public upstreamStatus?: number) {
    super(status, message);
  }
}
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
async function isEmptyOrdersList(response: Response) {
  if (response.status !== 404 || response.headers.get("x-total-count") !== "0") return false;
  const body: unknown = await response.json().catch(() => null);
  return record(body) && body.code === 404 && body.description === "Last page is 0";
}
function amount(value: unknown) { try { return money(cents(value)); } catch { return null; } }
export function summarizeOrders(items: OnlineOrder[]) {
  const groups = new Map<string, { moeda: string | null; valorPedidos: string; quantidade: number; pagamentosPendentes: number; incompletos: number }>();
  const seen = new Set<string>();
  for (const item of items) {
    const key = `${item.storeId}:${item.id}`;
    if (seen.has(key)) continue; seen.add(key);
    if (item.status === "cancelled") continue;
    const group = groups.get(item.moeda ?? "") ?? { moeda: item.moeda, valorPedidos: "0.00", quantidade: 0, pagamentosPendentes: 0, incompletos: 0 };
    group.quantidade++;
    if (["pending", "authorized", "partially_paid"].includes(item.pagamento)) group.pagamentosPendentes++;
    if (item.valorProdutos === null || item.moeda === null || !["open", "closed"].includes(item.status)) group.incompletos++;
    else group.valorPedidos = money(cents(group.valorPedidos) + cents(item.valorProdutos));
    groups.set(item.moeda ?? "", group);
  }
  return [...groups.values()];
}
export function createOrdersClient(userAgent: string, fetcher: typeof fetch = fetch, timeoutMs = 10_000) {
  return { async list(store: StoreCredentials, period: Period, page: number) {
    if (!/^[1-9]\d*$/.test(store.nuvemshopStoreId) || !isOrdersAccessToken(store.accessToken) || !userAgent.trim() || /[\r\n]/.test(userAgent)) {
      throw new OrdersError(503, "Credenciais de consulta indisponíveis.", "ONLINE_ORDERS_CONFIGURATION");
    }
    const url = new URL(`https://api.nuvemshop.com.br/2025-03/${store.nuvemshopStoreId}/orders`);
    for (const [key, value] of Object.entries({ page: String(page), per_page: "50", channels: "store", status: "any",
      created_at_min: period.inicio, created_at_max: new Date(Date.parse(period.fim) - 1).toISOString(),
      fields: "id,store_id,number,created_at,status,payment_status,currency,subtotal,discount,total" })) url.searchParams.set(key, value);
    const signal = AbortSignal.timeout(timeoutMs);
    let upstreamStatus: number | undefined;
    try {
      const response = await fetcher(url, { method: "GET", redirect: "error", signal,
        headers: { Accept: "application/json", Authorization: `Bearer ${store.accessToken}`, "User-Agent": userAgent } });
      upstreamStatus = response.status;
      if (upstreamStatus === 401 || upstreamStatus === 403) throw new OrdersError(503, "A Nuvemshop recusou o acesso aos pedidos. Confira o token e a autorização read_orders.", "ONLINE_ORDERS_AUTHORIZATION", upstreamStatus);
      if (upstreamStatus === 429) throw new OrdersError(503, "Limite de consultas da Nuvemshop atingido.", "ONLINE_ORDERS_RATE_LIMITED", upstreamStatus);
      const empty = !response.ok && await isEmptyOrdersList(response);
      if (!response.ok && !empty) throw new OrdersError(502, "Não foi possível consultar os pedidos.", "ONLINE_ORDERS_UPSTREAM", upstreamStatus);
      const value: unknown = empty ? [] : await response.json();
      if (!Array.isArray(value) || value.length > 50) throw new Error();
      const items: OnlineOrder[] = value.map<OnlineOrder>(value => {
        if (!record(value) || !/^[1-9]\d*$/.test(String(value.id)) || (typeof value.id === "number" && !Number.isSafeInteger(value.id))
          || String(value.store_id) !== store.nuvemshopStoreId || typeof value.created_at !== "string" || !Number.isFinite(Date.parse(value.created_at))
          || typeof value.status !== "string" || typeof value.payment_status !== "string") throw new Error();
        const subtotal = amount(value.subtotal), discount = amount(value.discount);
        let products: string | null = null;
        if (subtotal !== null && discount !== null) { try { products = money(cents(subtotal) - cents(discount)); } catch {} }
        return { id: String(value.id), storeId: store.nuvemshopStoreId, numero: String(value.number ?? value.id), origem: "nuvemshop", canal: "loja_online",
          criadoEm: new Date(value.created_at).toISOString(), status: value.status, pagamento: value.payment_status,
          moeda: typeof value.currency === "string" && /^[A-Z]{3}$/.test(value.currency) ? value.currency : null,
          valorProdutos: products, totalPedido: amount(value.total) };
      }).filter(item => item.criadoEm >= period.inicio && item.criadoEm < period.fim);
      const next = response.headers.get("link")?.match(/<([^>]+)>;\s*rel="next"/);
      const total = response.headers.get("x-total-count");
      let hasMore = value.length === 50;
      if (next) {
        const nextUrl = new URL(next[1]);
        if (![url.origin, "https://api.tiendanube.com"].includes(nextUrl.origin) || nextUrl.pathname !== url.pathname || nextUrl.searchParams.get("page") !== String(page + 1)) throw new Error();
        hasMore = true;
      } else if (total !== null) {
        if (!/^\d+$/.test(total) || !Number.isSafeInteger(Number(total))) throw new Error();
        hasMore = page * 50 < Number(total);
      } else if (response.headers.has("link")) hasMore = false;
      if (hasMore && !value.length) throw new Error();
      return { ...period, items, page, hasMore, totais: summarizeOrders(items), recebidoNoMes: null,
        avisoRecebimentos: "Recebido no mês indisponível: esta consulta não comprova movimentos financeiros datados e estornos." };
    } catch (error) {
      if (signal.aborted) throw new OrdersError(504, "A consulta de pedidos excedeu o tempo limite.", "ONLINE_ORDERS_TIMEOUT", upstreamStatus);
      if (error instanceof OrdersError) throw error;
      if (upstreamStatus === undefined) throw new OrdersError(502, "Não foi possível conectar à Nuvemshop.", "ONLINE_ORDERS_UPSTREAM");
      throw new OrdersError(502, "Resposta inválida da consulta de pedidos.", "ONLINE_ORDERS_INVALID_RESPONSE", upstreamStatus);
    }
  } };
}
