import {jewelleryCategory,specError,type Specs} from "@/lib/jewellery";
import { useEffect, useRef, useState } from "react";
import { importVariantProblem } from "@/lib/importNumbers";
import { MAX_LISTING_FILE_BYTES, readListingFile, type ParsedProduct, type ParsedVariant } from "@/lib/listingImport";
import { supabase, friendlyError } from "@/lib/supabase";
import { useToast } from "@/contexts/ToastContext";
import { shortSlug } from "@/lib/slugs";
import { downloadJewellery, downloadListingSample } from "@/lib/listingSample";

/**
 * Bulk import from the AARAAH "Uploader.xlsx" template (see its Details sheet
 * for the full column-by-column spec). One row per SKU:
 *   - a "Parent" row groups colours together (its Item Name is the only one
 *     ever shown on the storefront; nothing else on the parent row is used)
 *   - a "Child" row is one purchasable colour, with its own images, price,
 *     bullets, description, etc.
 *
 * Columns are matched by their header text (row 1), not by position, so
 * reordering columns in the sheet won't break the import. A few headers
 * repeat (6x "Other Image URL", 5x "Bullet Point") — every occurrence is
 * read by its column position, left to right.
 */

const COLOR_HEX: Record<string, string> = {
  black: "#000000", white: "#FFFFFF", red: "#C1272D", maroon: "#800000",
  pink: "#E75480", "rani pink": "#E3006D", peach: "#FFC8A2", orange: "#F28C28",
  mustard: "#D4A017", yellow: "#F2C14E", gold: "#D4AF37", cream: "#FFFDD0",
  beige: "#E8D3B0", brown: "#7B4B2A", green: "#2E7D32", "olive green": "#556B2F",
  "bottle green": "#006A4E", teal: "#008080", "sky blue": "#87CEEB", blue: "#1F4E9C",
  navy: "#1B264F", "navy blue": "#1B264F", purple: "#6A0DAD", lavender: "#B497D6",
  wine: "#722F37", grey: "#808080", gray: "#808080", silver: "#C0C0C0", magenta: "#C2185B",
};

function hexFor(color: string): string {
  return COLOR_HEX[color.trim().toLowerCase()] || "#999999";
}

/**
 * Sheet "Product Type" values (Amazon-style: SAREE, KURTA, ...) -> our 6 category slugs.
 * Without this, importing "SAREE" would auto-create a duplicate "Saree" category next
 * to "Sarees". Anything not listed here still falls back to find-or-create below.
 */
const PRODUCT_TYPE_TO_CATEGORY_SLUG: Record<string, string> = {
  saree: "sarees",
  sarees: "sarees",
  kurti: "kurties-kurta-sets",
  kurtis: "kurties-kurta-sets",
  kurty: "kurties-kurta-sets",
  kurta: "kurties-kurta-sets",
  kurtas: "kurties-kurta-sets",
  "kurta set": "kurties-kurta-sets",
  "kurta sets": "kurties-kurta-sets",
  "kurta set with dupatta": "kurties-kurta-sets",
  "salwar suit": "kurties-kurta-sets",
  "salwar suits": "kurties-kurta-sets",
  lehenga: "lehengas",
  lehengas: "lehengas",
  "lehenga choli": "lehengas",
  dupatta: "dupattas-stoles",
  dupattas: "dupattas-stoles",
  stole: "dupattas-stoles",
  stoles: "dupattas-stoles",
  bottomwear: "bottomwear",
  "bottom wear": "bottomwear",
  palazzo: "bottomwear",
  palazzos: "bottomwear",
  legging: "bottomwear",
  leggings: "bottomwear",
  churidar: "bottomwear",
  salwar: "bottomwear",
  pant: "bottomwear",
  pants: "bottomwear",
  skirt: "bottomwear",
  blouse: "blouses",
  blouses: "blouses",
};

interface CategoryRow {
  id: string;
  name: string;
  slug: string;
}

const norm = (x: string) => x.toLowerCase().replace(/[_&-]+/g, " ").replace(/\s+/g, " ").trim();

/**
 * Match the sheet's "Product Type" (e.g. "SAREE") to a category that ALREADY exists.
 * Import never creates categories: a type that matches nothing returns null and the
 * product is skipped with a clear message (add the category in admin first).
 */
function rowProblem(v: ParsedVariant,p:{productType:string},categories:CategoryRow[]){
  const category=matchCategory(p.productType,categories);
  const jewellery=jewelleryCategory(category)||jewelleryCategory({name:p.productType});
  return importVariantProblem(v)||(jewellery?specError(v.attributes||{}):v.attributes?.jewellery_type?"Set Product Type to Jewellery":"");
}
function matchCategory(productType: string, categories: CategoryRow[]): CategoryRow | null {
  const label = norm(productType);
  if (!label) return null;
  if(jewelleryCategory({name:label}))return categories.find(jewelleryCategory)||null;
  const mappedSlug = PRODUCT_TYPE_TO_CATEGORY_SLUG[label];
  if (mappedSlug) {
    const hit = categories.find((c) => c.slug === mappedSlug);
    if (hit) return hit;
  }
  const direct = categories.find((c) => norm(c.name) === label || norm(c.slug) === label);
  if (direct) return direct;
  // plain plural / singular ("dress material" vs "dress materials")
  const alt = label.endsWith("s") ? label.slice(0, -1) : `${label}s`;
  return categories.find((c) => norm(c.name) === alt || norm(c.slug) === alt) || null;
}

export default function ImportPage() {
  const { show } = useToast();
  const [parsed, setParsed] = useState<ParsedProduct[]>([]);
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const operation = useRef(false);
  const [log, setLog] = useState<string[]>([]);
  const [categories, setCategories] = useState<CategoryRow[]>([]);

  useEffect(() => {
    supabase
      .from("categories")
      .select("id, name, slug")
      .then(({ data }) => setCategories((data || []) as CategoryRow[]));
  }, []);

  function addLog(line: string) {
    setLog((prev) => [...prev, line]);
  }

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || operation.current) return;
    operation.current = true;
    setReading(true);
    setParsed([]);
    setFileName("");
    setLog([]);
    e.target.value = "";
    try {
      if (!/\.(xlsx|xlsm|xls|csv)$/i.test(file.name)) throw new Error("Choose an XLSX, XLSM, XLS or CSV file.");
      if (file.size > MAX_LISTING_FILE_BYTES) throw new Error("File is larger than 10 MB. Split it before importing.");
      const products = readListingFile(await file.arrayBuffer());
      if (products.length === 0) {
        show("No SKUs found — check the sheet matches the AARAAH template.", "error");
      }
      setParsed(products);
      if (products.length) setFileName(file.name);
    } catch (err) {
      setParsed([]);
      show(friendlyError(err, "Could not read this file."), "error");
    } finally {
      operation.current = false;
      setReading(false);
    }
  }

  async function handleImport() {
    if (parsed.length === 0 || operation.current) return;
    operation.current = true;
    setBusy(true);
    setLog([]);
    let newPhotos = 0;
    let hadProblems = false;
    const skuCounts = new Map<string, number>();
    for (const p of parsed) for (const v of p.variants) skuCounts.set(v.sku, (skuCounts.get(v.sku) ?? 0) + 1);

    try {
    for (const p of parsed) {
      try {
        const categoryId = matchCategory(p.productType, categories)?.id ?? null;

        const goodVariants = p.variants.filter((v) => {
          const problem = rowProblem(v,p,categories) || ((skuCounts.get(v.sku) ?? 0) > 1 ? "Excel me SKU duplicate hai" : null);
          if (problem) {
            hadProblems = true;
            addLog(`⚠️ ${v.sku}: ${problem}, ye colour skip hua`);
          }
          return !problem;
        });
        if (!goodVariants.length) throw new Error("Koi valid colour nahi hai, ye product skip hua.");
        if (!categoryId) throw new Error("Product Type kisi category se match nahi hua. Ye product skip hua.");

        const { data: existing, error: findErr } = await supabase
          .from("products")
          .select("id, name, category_id")
          .eq("parent_sku", p.parentSku)
          .maybeSingle();
        if (findErr) throw findErr;
        const jewellery=jewelleryCategory(categories.find(c=>c.id===categoryId));
        if(existing && existing.category_id!==categoryId && (jewellery || jewelleryCategory(categories.find(c=>c.id===existing.category_id)))) throw new Error("Parent SKU belongs to a different category.");

        // Check SKU ownership before creating the parent.
        const candidates: { v: ParsedVariant; priorVariant: { id: string; product_id: string; attributes: Specs|null } | null }[] = [];
        for (const v of goodVariants) {
          const { data: priorVariant, error: priorError } = await supabase
            .from("product_variants").select("id, product_id, attributes").eq("sku", v.sku).maybeSingle();
          if (priorError) throw priorError;
          if (priorVariant && priorVariant.product_id !== existing?.id) {
            hadProblems = true;
            addLog(`⚠️ ${v.sku}: SKU doosre parent ka hai, import nahi kiya.`);
            continue;
          }
          candidates.push({ v, priorVariant });
        }
        if (!candidates.length) throw new Error("Koi matching SKU nahi hai, ye product skip hua.");
        let productId: string;
        if (existing) {
          productId = existing.id;
          addLog(`↳ ${existing.name} — existing group found (${p.parentSku})`);
        } else {
          if (!categoryId) {
            throw new Error(
              `Product Type "${p.productType || "(khali)"}" kisi category se match nahi hua — pehle Admin → Categories me category banao, phir import karo. Ye product skip hua.`,
            );
          }
          const { data: created, error: pErr } = await supabase
            .from("products")
            .insert({
              brand: "AARAAH",
              parent_sku: p.parentSku,
              name: p.name,
              slug: shortSlug(p.name, p.parentSku),
              category_id: categoryId,
              active: true,
            })
            .select()
            .single();
          if (pErr) throw pErr;
          productId = created.id;
        }

        const { count, error: countError } = await supabase
          .from("product_variants")
          .select("id", { count: "exact", head: true })
          .eq("product_id", productId);
        if (countError) throw countError;
        const offset = count ?? 0;

        let added = 0;
        let updated = 0;

        for (const [i, { v, priorVariant }] of candidates.entries()) {
          const patch = {
                color: v.color,
                color_hex: hexFor(v.color),
                color_group: v.colorGroup,
                price: v.price,
                sale_price: v.salePrice,
                discount_percent: v.discountPercent,
                discount_amount: v.discountAmount,
                // Stock cell filled: set it and keep "available" in step with it. Empty: an existing SKU keeps its
                // stock; a brand-new SKU starts at 0 (not available).
                ...(v.stock !== null
                  ? { stock_quantity: v.stock, is_available: v.stock > 0 }
                  : priorVariant
                    ? {}
                    : { stock_quantity: 0, is_available: false }),
                description: v.description,
                bullet_points: v.bullets,
                work_type: v.workType,
                work_pattern: v.workPattern,
                best_for: v.bestFor,
                manufacturer: v.manufacturer,
                included_components: v.includedComponents,
                fabric_type: jewellery?null:v.fabricType,
                ...(jewellery?{attributes:{...priorVariant?.attributes,...v.attributes}}:{}),
                search_keywords: v.searchKeywords,
                sort_order: priorVariant ? i : offset + i,
          };
          const { data: variant, error: vErr } = await (priorVariant
            ? supabase.from("product_variants").update(patch).eq("id", priorVariant.id).eq("product_id", productId).eq("sku", v.sku)
            : supabase.from("product_variants").insert({ ...patch, product_id: productId, sku: v.sku }))
            .select().single();
          if (vErr) throw vErr;

          priorVariant ? updated++ : added++;

          if (v.images.length > 0) {
            // Safe order: add the new photos first and remove the old ones only after that worked,
            // so a failed insert never leaves a colour without photos.
            const { data: oldImgs, error: oErr } = await supabase.from("product_images").select("id").eq("variant_id", variant.id);
            if (oErr) throw oErr;
            const { error: iErr } = await supabase.from("product_images").insert(
              v.images.map((url, idx) => ({
                variant_id: variant.id,
                storage_path: url,
                url,
                alt_text: `${p.name} - ${v.color}`,
                sort_order: idx,
              }))
            );
            if (iErr) throw iErr;
            const oldIds = (oldImgs || []).map((r: { id: string }) => r.id);
            if (oldIds.length > 0) {
              const { error: dErr } = await supabase.from("product_images").delete().in("id", oldIds);
              if (dErr) throw dErr;
            }
            newPhotos += v.images.length;
          }
        }

        addLog(`✅ ${p.name} — ${added} new colour(s), ${updated} updated`);
      } catch (err) {
        hadProblems = true;
        addLog(`❌ ${p.parentSku}: ${friendlyError(err, "import failed")}`);
      }
    }

    if (newPhotos > 0) addLog("ℹ️ Nayi photos ke thumbnail abhi nahi bane: Admin → Photo Optimizer kholo aur \"thumbnails banao\" chalao.");
    show(hadProblems ? "Import finished with skipped rows or errors. Check the log." : "Import finished. Check the log below.", hadProblems ? "info" : "success");
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  const invalidRows = parsed.reduce((n, p) => n + p.variants.filter((v) => rowProblem(v,p,categories)).length, 0);
  const totalVariants = parsed.reduce((n, p) => n + p.variants.length, 0);
  const totalImages = parsed.reduce((n, p) => n + p.variants.reduce((m, v) => m + v.images.length, 0), 0);

  return (
    <div>
      <h1 className="font-serif text-2xl font-semibold text-stone-900">Import from Excel</h1>
      <p className="mt-1 text-sm text-stone-500">
        Upload the AARAAH listing sheet (Uploader.xlsx format). Parent rows group colours together; child
        rows become variants with their own images, price, description and bullet points.
      </p>

      <div className="mt-4">
        <button
          type="button"
          onClick={downloadListingSample}
          className="rounded-full border border-rose-900 px-4 py-2 text-sm font-semibold text-rose-900 hover:bg-rose-50"
        >
          Sample Excel download (saare columns)
        </button>
        <button type="button" onClick={downloadJewellery} className="ml-2 rounded-full bg-rose-900 px-4 py-2 text-sm font-semibold text-white">Download Jewellery Excel</button>
        <p className="mt-1 text-xs text-stone-500">Isse download karke bharo aur niche upload karo. Sheet &quot;Details&quot; me har column samjhaya hai.</p>
      </div>

      <div className="mt-4 rounded-xl border border-dashed border-stone-300 bg-stone-50 p-6">
        <input
          type="file"
          accept=".xlsx,.xlsm,.xls,.csv"
          onChange={handleFile}
          disabled={busy || reading}
          className="block w-full text-sm text-stone-600 file:mr-4 file:rounded-full file:border-0 file:bg-rose-900 file:px-4 file:py-2 file:text-sm file:font-semibold file:text-white hover:file:bg-rose-800"
        />
        {reading && <p role="status" className="mt-2 text-xs text-stone-500">Reading file…</p>}
        {fileName && <p className="mt-2 text-xs text-stone-500">Loaded: {fileName}</p>}
      </div>

      {parsed.length > 0 && (
        <>
          <div className="mt-6 flex flex-wrap items-center gap-4 rounded-lg bg-white p-4 shadow-sm">
            <span className="text-sm text-stone-700">
              <strong>{parsed.length}</strong> product(s) · <strong>{totalVariants}</strong> variants ·{" "}
              <strong>{totalImages}</strong> images
            </span>
            <button
              onClick={handleImport}
              disabled={busy || reading}
              className="ml-auto rounded-full bg-rose-900 px-5 py-2 text-sm font-semibold text-white transition hover:bg-rose-800 disabled:opacity-40"
            >
              {busy ? "Importing…" : "Import to store"}
            </button>
          </div>

          {invalidRows > 0 && (
            <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm font-medium text-red-700">
              {invalidRows} invalid colour rows will be skipped. Correct the Excel values and upload again.
            </p>
          )}

          <div className="mt-6 space-y-4">
            {parsed.map((p) => (
              <div key={p.parentSku} className="rounded-lg border border-stone-200 bg-white p-4">
                <p className="text-sm font-semibold text-stone-900">{p.name}</p>
                <p className="text-xs text-stone-400">
                  Parent SKU: {p.parentSku} · Type: {p.productType || "—"}
                </p>
                {(() => {
                  const c = matchCategory(p.productType, categories);
                  return c ? (
                    <p className="text-xs text-emerald-700">Category: {c.name}</p>
                  ) : (
                    <p className="text-xs font-semibold text-red-600">
                      Category nahi mili — pehle Admin → Categories me banao, warna ye product import nahi hoga.
                    </p>
                  );
                })()}
                <div className="mt-3 flex flex-wrap gap-2">
                  {p.variants.map((v) => (
                    <div key={v.sku} className="w-24 rounded border border-stone-200 p-1">
                      {v.images[0] ? (
                        <img src={v.images[0]} alt={v.color} className="aspect-[3/4] w-full rounded object-cover" />
                      ) : (
                        <div className="aspect-[3/4] w-full rounded" style={{ backgroundColor: hexFor(v.color) }} />
                      )}
                      <p className="mt-1 truncate text-[10px] text-stone-600">{v.color}</p>
                      {rowProblem(v,p,categories) ? (
                        <p className="text-[10px] font-semibold text-red-600">{rowProblem(v,p,categories)} · skip</p>
                      ) : (
                        <p className="text-[10px] font-semibold text-stone-900">₹{v.salePrice ?? v.price} · {v.images.length} img</p>
                      )}
                      {v.stock === null && <p className="text-[10px] text-amber-700">Stock khali</p>}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {log.length > 0 && (
        <div className="mt-6 rounded-lg bg-stone-900 p-4 font-mono text-xs text-stone-100">
          {log.map((l, i) => (
            <p key={i}>{l}</p>
          ))}
        </div>
      )}
    </div>
  );
}
