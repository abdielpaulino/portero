"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { Session } from "../auth/session";
import { CommercialError, fetchOrders, fetchSummary, formatMoney, monthNow, type OnlineOrder, type DashboardSummary } from "../sales/data";
import { countLabel, paymentLabel } from "../components/presentation";
import type { DashboardData } from "./data";
import DailyCommercialChart from "./DailyCommercialChart";
import ManagementCharts from "./ManagementCharts";
import { dashboardFigures, formatUnits, periodLabel } from "./management";
import styles from "./dashboard.module.css";

type Props = { session: Session | null; revision?: number; inventory?: DashboardData | null; stockLoading?: boolean; stockError?: string; limit?: number | null };

function orderFailure(error: unknown, pagination = false) {
  const code = error instanceof CommercialError ? error.code : undefined;
  if (code === "ONLINE_ORDERS_DISABLED") return { blocked: true, message: "Pedidos online desativados para esta loja." };
  if (code === "ONLINE_ORDERS_AUTHORIZATION" || code === "ONLINE_ORDERS_CONFIGURATION") {
    return { blocked: true, message: "Acesso aos pedidos online indisponível. Solicite uma revisão à administração." };
  }
  return { blocked: false, message: pagination ? "Não foi possível carregar mais pedidos. Dados incompletos." : "Pedidos online indisponíveis no momento." };
}

export default function CommercialDashboard({ session, revision = 0, inventory, stockLoading = false, stockError = "", limit = 0 }: Props) {
  const externalEnabled = session?.vendasExternasHabilitadas === true;
  const onlineEnabled = session?.pedidosOnlineHabilitados === true;
  const [period, setPeriod] = useState(monthNow), [currency, setCurrency] = useState("BRL");
  const [external, setExternal] = useState<DashboardSummary | null>(null), [orders, setOrders] = useState<OnlineOrder[]>([]);
  const [externalError, setExternalError] = useState("");
  const [onlineError, setOnlineError] = useState<ReturnType<typeof orderFailure> | null>(null);
  const [page, setPage] = useState(0), [more, setMore] = useState(false), [busy, setBusy] = useState(false);
  const ordersRequest = useRef<AbortController | null>(null);
  const onlineBlocked = onlineError?.blocked === true;
  useEffect(() => {
    if (!externalEnabled) return;
    const controller = new AbortController();
    void fetchSummary(period, controller.signal).then(value => {
      if (!controller.signal.aborted) { setExternal(value); setExternalError(""); }
    }).catch(() => { if (!controller.signal.aborted) { setExternal(null); setExternalError("Vendas externas ainda não disponíveis."); } });
    return () => controller.abort();
  }, [externalEnabled, period, revision]);
  useEffect(() => {
    if (!onlineEnabled || onlineBlocked) return;
    const controller = new AbortController();
    ordersRequest.current = controller;
    void fetchOrders(period, 1, controller.signal).then(value => {
      if (!controller.signal.aborted) { setOrders(value.items); setPage(1); setMore(value.hasMore); setOnlineError(null); setBusy(false); }
    }).catch(error => {
      if (!controller.signal.aborted) { setOrders([]); setPage(0); setMore(false); setBusy(false); setOnlineError(orderFailure(error)); }
    });
    return () => controller.abort();
  }, [onlineEnabled, onlineBlocked, period, revision]);
  function changePeriod(value: string) {
    if (!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value) || value === period || busy) return;
    setExternal(null); setOrders([]); setPage(0); setMore(false); setExternalError("");
    if (!onlineBlocked) setOnlineError(null);
    setPeriod(value);
  }
  async function next() {
    const signal = ordersRequest.current?.signal;
    if (busy || onlineBlocked || !signal || signal.aborted) return;
    setBusy(true); setOnlineError(null);
    try {
      const result = await fetchOrders(period, page + 1, signal);
      if (signal.aborted) return;
      setOrders(previous => [...new Map([...previous, ...result.items].map(order => [`${order.storeId}:${order.id}`, order])).values()]);
      setPage(result.page); setMore(result.hasMore);
    } catch (error) { if (!signal.aborted) setOnlineError(orderFailure(error, true)); }
    finally { if (!signal.aborted) setBusy(false); }
  }
  if (!externalEnabled && !onlineEnabled && inventory === undefined) return null;
  const currentExternal = externalEnabled && external?.periodo === period ? external : null;
  const currencies = [...new Set([...(currentExternal?.totais.map(row => row.moeda) ?? []), ...orders.map(row => row.moeda).filter((value): value is string => !!value && /^[A-Z]{3}$/.test(value))])].sort();
  if (!currencies.length) currencies.push("BRL");
  const selectedCurrency = currencies.includes(currency) ? currency : currencies[0];
  const figures = dashboardFigures(currentExternal, orders, page > 0, selectedCurrency, period, more);
  const partial = figures.incomplete || more || !!onlineError && page > 0;
  const loadingSales = externalEnabled && !currentExternal && !externalError || onlineEnabled && !page && !onlineError;
  const money = (value: string | null) => value === null ? loadingSales ? "Carregando..." : "Indisponível" : formatMoney(value, selectedCurrency);
  const scope = figures.externalValue !== null && figures.onlineValue !== null ? "Vendas externas + pedidos online" : figures.externalValue !== null ? "Somente vendas externas" : figures.onlineValue !== null ? "Somente pedidos online" : "";
  const attentionCount = currentExternal?.gestao?.vendasComPendencia;
  const lowStock = limit === null ? null : inventory;
  const lowProducts = inventory && limit !== null ? [...new Map(inventory.catalogo.filter(row => row.quantidade !== null && row.quantidade <= limit).map(row => [row.produtoId, row])).values()] : [];
  return <div className={styles.overview}>
    <section className={styles.filters} aria-label="Período e moeda">
      <label>Período<input type="month" min="0001-01" value={period} disabled={busy} onChange={event => changePeriod(event.target.value)} /></label>
      <button type="button" aria-pressed={period === monthNow()} disabled={busy} onClick={() => changePeriod(monthNow())}>Este mês</button>
      <label>Moeda<select value={selectedCurrency} onChange={event => setCurrency(event.target.value)}>{currencies.map(value => <option key={value}>{value}</option>)}</select></label>
    </section>
    <p className={styles.periodTitle}>{periodLabel(period)}</p>
    {externalError && <p role="alert">{externalError}</p>}
    {!externalEnabled && <p className={styles.scope}>Vendas externas ainda não disponíveis.</p>}
    {onlineEnabled && onlineError && <p role="alert">{onlineError.message}</p>}
    {!onlineEnabled && <p className={styles.scope}>Pedidos online desativados para esta loja.</p>}
    {partial && <p role="alert">Dados incompletos. {more ? "Há mais pedidos online para carregar." : "Alguns pedidos ficaram fora dos valores."}</p>}
    {more && !onlineBlocked && <button className={styles.refreshButton} disabled={busy} onClick={() => void next()}>{busy ? "Carregando..." : "Carregar mais pedidos"}</button>}
    <section className={styles.indicatorGrid} aria-label="Principais indicadores">
      <article className={styles.statCard}><h2>Valor vendido</h2><strong>{money(figures.sold)}</strong><span>{scope}{partial && " · Parcial"}</span><small>Sem frete · não é valor recebido</small></article>
      <article className={styles.statCard}><h2>Recebido nas vendas externas</h2><strong>{money(figures.received)}</strong><span>Recebimentos menos estornos no período</span></article>
      <article className={styles.statCard}><h2>A receber nas vendas externas</h2><strong>{money(figures.outstanding)}</strong><span>Vendas do período · saldo atual</span></article>
      <article className={styles.statCard}><h2>Vendas e pedidos</h2><strong>{figures.count === null ? loadingSales ? "Carregando..." : "Indisponível" : figures.count.toLocaleString("pt-BR")}</strong>
        <span>Vendas externas: {figures.externalSales ?? "indisponível"}</span><span>Pedidos online: {figures.onlineOrders ?? "indisponível"}{partial && " · Parcial"}</span></article>
      <article className={styles.statCard}><h2>Unidades vendidas</h2><strong>{formatUnits(figures.units)}</strong><span>Somente vendas externas</span></article>
      <article className={styles.statCard}><h2>Produtos com estoque baixo</h2><strong>{stockLoading ? "Carregando..." : lowStock ? lowStock.produtosBaixos : "Indisponível"}</strong>
        <span>Estoque atual · inclui esgotados</span>{lowStock && <small>{countLabel(lowStock.emRuptura, "variante com saldo baixo", "variantes com saldo baixo")}</small>}</article>
    </section>
    {stockError && <p role="alert">Estoque ainda não disponível.</p>}
    <section className={styles.card} aria-label="Vendas no período">
      <DailyCommercialChart period={period} external={currentExternal} orders={orders} onlineLoaded={page > 0} onlinePartial={partial} onlineHasMore={more}
        externalEnabled={externalEnabled} onlineEnabled={onlineEnabled} page={page} currency={selectedCurrency} />
    </section>
    <ManagementCharts figures={figures} currency={selectedCurrency} inventory={inventory} />
    {page > 0 && <details className={styles.card}><summary>Ver pedidos online</summary>{orders.map(order => <p key={`${order.storeId}:${order.id}`}>Pedido #{order.numero} · {new Date(order.criadoEm).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })} · {order.status === "cancelled" ? "Cancelado" : paymentLabel(order.pagamento)} · {order.valorProdutos !== null && order.moeda ? formatMoney(order.valorProdutos, order.moeda) : "Valor indisponível"}</p>)}</details>}
    <section className={styles.card} aria-label="Precisa de atenção"><h2>Precisa de atenção</h2>
      {!currentExternal && !inventory && <p>As pendências ainda não estão disponíveis.</p>}
      {attentionCount !== undefined ? attentionCount > 0 ? <div className={styles.attention}><strong>{countLabel(attentionCount, "venda precisa de atenção", "vendas precisam de atenção")}</strong><span>Vendas externas · todas as moedas · {periodLabel(period)}</span><Link href="/sales">Conferir vendas</Link></div> : <p>Nenhuma pendência nas vendas externas deste período.</p>
        : currentExternal && (currentExternal.estoque.pendentes > 0 || currentExternal.totais.some(row => row.pagamentosPendentes > 0)) ? <div className={styles.attention}><p>Há vendas externas a conferir.</p><Link href="/sales">Conferir vendas</Link></div> : null}
      {lowStock && lowStock.produtosBaixos > 0 && <div className={styles.attention}><strong>{countLabel(lowStock.produtosBaixos, "produto com estoque baixo", "produtos com estoque baixo")}</strong>
        {lowProducts.slice(0, 3).map(row => <Link key={row.produtoId} href={`/productDetails/${row.produtoId}?varianteId=${row.varianteId}`}>{row.nome}</Link>)}
        <Link href="/inventory">Ver estoque</Link></div>}
      {inventory && inventory.negativas > 0 && <p>{countLabel(inventory.negativas, "variante com saldo negativo", "variantes com saldo negativo")}. Confira o estoque.</p>}
      {lowStock && lowStock.produtosBaixos === 0 && <p>Nenhum produto com estoque baixo.</p>}
    </section>
  </div>;
}
