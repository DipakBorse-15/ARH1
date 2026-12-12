import { useEffect, useState } from "react";
import { choices, matchesWords, words } from "@/lib/discovery";
import { loadCardFeed } from "@/services/products";

export function SearchSuggestions({query}: {query: string}) {
  const [items,setItems] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    const tokens = words(query);
    if (!tokens.length || query.trim().length < 2) { setItems([]); return; }
    const timer = window.setTimeout(() => {
      loadCardFeed().then(products => {
        if (!alive) return;
        const names = new Set<string>();
        for (const product of products) {
          if (!product.active) continue;
          const available = product.variants.filter(v => v.active && v.is_available && v.stock_quantity > 0);
          if (!available.length) continue;
          const labels = [product.name, ...choices(available.flatMap(v => [v.fabric_type,v.best_for])), ...available.map(v=>v.sku)];
          for (const label of labels) {
            if (label && label.length <= 80 && matchesWords(tokens,label)) names.add(label);
          }
          if (names.size >= 6) break;
        }
        setItems([...names].slice(0,6));
      }).catch(() => { if (alive) setItems([]); });
    }, 140);
    return () => { alive = false; window.clearTimeout(timer); };
  },[query]);
  return <datalist id="catalogue-suggestions">{items.map(item => <option key={item} value={item}/>)}</datalist>;
}
