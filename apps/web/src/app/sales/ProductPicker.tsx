"use client";
import { useId, useState } from "react";
import Image from "next/image";
import { agruparProdutos, type Item } from "../inventory/data";
import ProductPreview from "./ProductPreview";
import styles from "../inventory/inventory.module.css";

type Props = { catalog: Item[]; added: string[]; selected: string; full: boolean; onSelect: (id: string) => void; onAdd: (item: Item) => void };

function Thumb({ item }: { item: Item }) {
  const [failed, setFailed] = useState(false);
  return <span className={styles.pickerPhoto} aria-hidden="true">
    {item.imagemUrl && !failed ? <Image src={item.imagemUrl} alt="" width={48} height={56} unoptimized onError={() => setFailed(true)} /> : <span>Sem foto</span>}
  </span>;
}

export default function ProductPicker({ catalog, added, selected, full, onSelect, onAdd }: Props) {
  const searchId = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(() => catalog.find(item => item.id === selected)?.produtoId ?? "");
  const text = query.trim().toLocaleLowerCase("pt-BR");
  const products = agruparProdutos(catalog).filter(product => !text || product.variantes.some(item =>
    [item.nome, item.variante, item.sku ?? ""].some(value => value.toLocaleLowerCase("pt-BR").includes(text))));
  const current = catalog.find(item => item.id === selected);
  return <div className={styles.picker}>
    <label htmlFor={searchId}>Buscar produto</label>
    <input id={searchId} type="search" placeholder="Nome, tamanho ou SKU" value={query} onChange={event => setQuery(event.target.value)} />
    {!products.length && <p className={styles.empty}>Nenhum produto encontrado.</p>}
    <ul className={styles.pickerList} aria-label="Produtos">
      {products.map(product => {
        const first = product.variantes[0], expanded = open === product.produtoId;
        const stock = product.variantes.reduce((sum, item) => sum + Math.max(0, item.quantidade ?? 0), 0);
        return <li key={product.produtoId} className={styles.pickerItem} data-open={expanded}>
          <button type="button" className={styles.pickerHead} data-product={product.produtoId} aria-expanded={expanded}
            onClick={() => { setOpen(expanded ? "" : product.produtoId); if (!expanded && current?.produtoId !== product.produtoId) onSelect(""); }}>
            <Thumb item={first} />
            <span className={styles.info}><strong className={styles.itemName}>{first.nome}</strong>
              <small className={styles.sku}>{product.variantes.length} {product.variantes.length === 1 ? "tamanho" : "tamanhos"} · {stock} em estoque</small></span>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
          </button>
          {expanded && <div className={styles.pickerBody}>
            <div className={styles.sizeList} role="group" aria-label={`Tamanhos de ${first.nome}`}>
              {product.variantes.map(item => {
                const done = added.includes(item.id);
                return <button key={item.id} type="button" className={styles.sizePill} data-variant={item.id} aria-pressed={selected === item.id}
                  data-empty={item.quantidade !== null && item.quantidade <= 0} disabled={done} onClick={() => onSelect(item.id)}>
                  {item.variante}<small>{done ? "Adicionado" : item.quantidade === null ? "—" : `${item.quantidade} un.`}</small>
                </button>;
              })}
            </div>
            {current?.produtoId === product.produtoId && <>
              <ProductPreview key={current.id} item={current} />
              <button className={styles.primaryButton} type="button" disabled={full || added.includes(current.id)} onClick={() => { onAdd(current); setOpen(""); }}>Adicionar item</button>
            </>}
          </div>}
        </li>;
      })}
    </ul>
  </div>;
}
