import { JewelleryFields } from "@/components/admin/JewelleryFields";
import { jewelleryCategory, specError, type Specs } from "@/lib/jewellery";
import { StoreProductLink } from "@/components/product/StoreProductLink";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { SEO } from "@/components/ui/SEO";
import { LoadingState } from "@/components/ui/States";
import { useToast } from "@/contexts/ToastContext";
import { fetchCategories } from "@/services/categories";
import { fetchCollections } from "@/services/collections";
import {
  fetchProductByIdAdmin,
  upsertProduct,
  upsertVariant,
  updateVariantFromForm,
  VariantConflictError,
  deleteVariant,
  addVariantImage,
  deleteVariantImage,
  reorderVariantImages,
  uploadProductImage,
} from "@/services/products";
import { friendlyError } from "@/lib/supabase";
import { COMMON_MAIN_COLORS, normalizeMainColor } from "@/lib/mainColor";
import { formatINR } from "@/components/product/PriceDisplay";
import type { Category, Collection, Product, ProductVariant } from "@/types";

function slugify(v: string) {
  return v.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

const EMPTY_PRODUCT: Partial<Product> = {
  brand: "AARAAH",
  name: "",
  slug: "",
  description: "",
  bullet_points: [],
  category_id: null,
  collection_id: null,
  active: true,
};

const EMPTY_VARIANT = { attributes:{} as Specs,best_for:"",included_components:"", color: "", color_group: "", color_hex: "#7a1730", size: "", sku: "", price: 0, sale_price: "", stock_quantity: 0 };

export default function ProductFormPage() {
  const { id } = useParams();
  const isNew = !id || id === "new";
  const navigate = useNavigate();
  const { show } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  // Deep link from the admin SKU search: /admin/products/:id?variant=<variantId>
  // opens straight to that one colour instead of the whole design.
  const focusedVariantId = searchParams.get("variant");

  const [categories, setCategories] = useState<Category[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [product, setProduct] = useState<Partial<Product> & { id?: string }>(EMPTY_PRODUCT);
  const [bulletsText, setBulletsText] = useState("");
  const [variants, setVariants] = useState<ProductVariant[]>([]);
  const isJewel=jewelleryCategory(categories.find(c=>c.id===product.category_id));
  const [newVariant, setNewVariant] = useState(EMPTY_VARIANT);
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  // The web address the product had when it was opened: if it is changed, the old one keeps redirecting.
  const savedSlug = useRef<string | null>(null);

  useEffect(() => {
    fetchCategories().then(setCategories).catch(() => {});
    fetchCollections().then(setCollections).catch(() => {});
    if (!isNew && id) load(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // silent=true: refresh data after an edit WITHOUT swapping the page for the
  // loading spinner — that remount is what threw the admin back to the top.
  async function load(productId: string, silent = false) {
    if (!silent) setLoading(true);
    try {
      const data = await fetchProductByIdAdmin(productId);
      if (data) {
        setProduct(data);
        savedSlug.current = data.slug;
        setBulletsText((data.bullet_points || []).join("\n"));
        setVariants(data.variants);
      }
    } catch (err) {
      show(friendlyError(err), "error");
    } finally {
      if (!silent) setLoading(false);
    }
  }

  async function handleSaveProduct(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload: Partial<Product> = {
        ...product,
        slug: product.slug || slugify(product.name || ""),
        bullet_points: bulletsText.split("\n").map((s) => s.trim()).filter(Boolean),
      };
      if (savedSlug.current && payload.slug !== savedSlug.current) {
        payload.old_slugs = Array.from(new Set([...(product.old_slugs || []), savedSlug.current]));
      }
      const saved = await upsertProduct(payload);
      savedSlug.current = saved.slug;
      show("Product saved", "success");
      if (isNew) {
        navigate(`/admin/products/${saved.id}`, { replace: true });
      } else {
        setProduct(saved);
      }
    } catch (err) {
      show(friendlyError(err, "Could not save product. Slug and SKU must be unique."), "error");
    } finally {
      setSaving(false);
    }
  }

  /** Returns a message if the price/stock numbers don't make sense, otherwise null. */
  function checkNumbers(price: unknown, sale: unknown, stock: unknown): string | null {
    const p = Number(price);
    const s = sale === null || sale === "" || sale === undefined ? null : Number(sale);
    const st = Number(stock);
    const money = (n: number) => Number.isFinite(n) && n > 0 && n < 100_000_000 && Math.abs(n * 100 - Math.round(n * 100)) < 0.000001;
    if (!money(p)) return "MRP must be positive, up to 2 decimals";
    if (s !== null && !money(s)) return "Selling price must be positive, up to 2 decimals (or leave it empty)";
    if (s !== null && s > p) return "Sale price cannot be higher than the price";
    if (!Number.isInteger(st) || st < 0 || st > 999999) return "Stock must be a whole number from 0 to 999999";
    return null;
  }

  async function handleAddVariant(e: React.FormEvent) {
    e.preventDefault();
    if (!product.id) return;
    if(isJewel && specError(newVariant.attributes)){show(specError(newVariant.attributes),"error");return}
    const numberProblem = checkNumbers(newVariant.price, newVariant.sale_price, newVariant.stock_quantity);
    if (numberProblem) {
      show(numberProblem, "error");
      return;
    }
    if (!normalizeMainColor(newVariant.color_group)) {
      show("Main Color likhna zaroori hai (jaise Red, Blue).", "error");
      return;
    }
    try {
      await upsertVariant({
        product_id: product.id,
        color: newVariant.color.trim(),
        color_group: normalizeMainColor(newVariant.color_group),
        color_hex: newVariant.color_hex,
        attributes: {...(isJewel?newVariant.attributes:{}),size:newVariant.size.trim()||undefined},
        ...(isJewel?{best_for:newVariant.best_for||null,included_components:newVariant.included_components||null}:{}),
        sku: newVariant.sku,
        price: Number(newVariant.price),
        sale_price: newVariant.sale_price && Number(newVariant.sale_price) < Number(newVariant.price) ? Number(newVariant.sale_price) : null,
        stock_quantity: Number(newVariant.stock_quantity),
        is_available: Number(newVariant.stock_quantity) > 0,
        active: true,
        sort_order: variants.length,
      });
      setNewVariant(EMPTY_VARIANT);
      show("Variant added", "success");
      load(product.id, true);
    } catch (err) {
      show(friendlyError(err, "Could not add variant. SKU must be unique."), "error");
    }
  }

  async function handleUpdateVariant(v: ProductVariant, original: ProductVariant): Promise<ProductVariant | null> {
    const numberProblem = checkNumbers(v.price, v.sale_price, v.stock_quantity);
    if (numberProblem) {
      show(numberProblem, "error");
      return null;
    }
    try {
      const edited = { ...v, color_group: normalizeMainColor(v.color_group),
        sale_price: v.sale_price === v.price ? null : v.sale_price };
      if (!edited.color_group) {
        show("Main Color likhna zaroori hai (jaise Red, Blue).", "error");
        return null;
      }
      const saved = await updateVariantFromForm(original, edited);
      show("Variant updated", "success");
      if (product.id) await load(product.id, true);
      return saved;
    } catch (err) {
      show(err instanceof VariantConflictError ? err.message : friendlyError(err), "error");
      if (product.id) await load(product.id, true);
      return null;
    }
  }

  async function handleDeleteVariant(vid: string) {
    if (!confirm("Delete this variant?")) return;
    try {
      await deleteVariant(vid);
      if (product.id) load(product.id, true);
    } catch (err) {
      show(friendlyError(err), "error");
    }
  }

  async function handleUploadImages(variantId: string, files: FileList) {
    try {
      const variant = variants.find((v) => v.id === variantId);
      // New photos go to the end of the order, not sort_order 0 — otherwise
      // every upload competes for "first" and the order becomes arbitrary.
      let nextOrder = (variant?.images || []).length;
      for (const file of Array.from(files)) {
        const { path, url, thumb_path, thumb_url } = await uploadProductImage(file, variantId);
        await addVariantImage({ variant_id: variantId, storage_path: path, url, thumb_path, thumb_url, alt_text: product.name, sort_order: nextOrder });
        nextOrder += 1;
      }
      show("Image(s) uploaded", "success");
      if (product.id) load(product.id, true);
    } catch (err) {
      show(friendlyError(err, "Image upload failed."), "error");
    }
  }

  async function handleDeleteImage(imageId: string) {
    try {
      await deleteVariantImage(imageId);
      if (product.id) load(product.id, true);
    } catch (err) {
      show(friendlyError(err), "error");
    }
  }

  async function handleReorderImages(_variantId: string, orderedImageIds: string[]) {
    try {
      await reorderVariantImages(orderedImageIds);
    } catch (err) {
      show(friendlyError(err), "error");
    } finally {
      if (product.id) await load(product.id, true);
    }
  }

  if (loading) return <LoadingState />;

  const focusedVariant = focusedVariantId ? variants.find((v) => v.id === focusedVariantId) : null;

  // Single-SKU view: came here from the admin SKU search "Edit" link. Show
  // just that one colour's editor, not the whole design's form + every
  // other colour — a "full design" link escapes back to the normal view.
  if (!isNew && focusedVariant) {
    return (
      <div className="max-w-2xl">
        <SEO title={`Edit ${focusedVariant.sku}`} canonicalPath="/admin/products" />
        <div className="mb-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-stone-400">{product.name}</p>
            <h1 className="font-serif text-2xl font-semibold text-stone-900">{focusedVariant.sku}</h1>
            <StoreProductLink slug={savedSlug.current} sku={focusedVariant.sku} active={product.active && focusedVariant.active} />
          </div>
          <button
            onClick={() => setSearchParams({})}
            className="text-sm text-rose-900 hover:underline"
          >
            Edit full design ({variants.length} colours) →
          </button>
        </div>
        <VariantCard isJewel={isJewel}
          key={focusedVariant.id}
          variant={focusedVariant}
          onUpdate={handleUpdateVariant}
          onDelete={handleDeleteVariant}
          onUpload={handleUploadImages}
          onDeleteImage={handleDeleteImage}
          onReorderImages={handleReorderImages}
        />
      </div>
    );
  }

  return (
    <div className="max-w-4xl">
      <SEO title={isNew ? "New Product" : "Edit Product"} canonicalPath="/admin/products" />
      <h1 className="mb-6 font-serif text-2xl font-semibold text-stone-900">{isNew ? "New Product Design" : "Edit Product Design"}</h1>
      {!isNew && <StoreProductLink slug={savedSlug.current} active={product.active && variants.some((v) => v.active)} />}

      <form onSubmit={handleSaveProduct} className="mb-10 grid gap-3 rounded-2xl border border-stone-200 bg-white p-5 sm:grid-cols-2">
        <input
          placeholder="Brand"
          value={product.brand}
          onChange={(e) => setProduct({ ...product, brand: e.target.value })}
          className={inputClass}
        />
        <input
          placeholder="Design name (e.g. Saree Design A)"
          required
          value={product.name}
          onChange={(e) => setProduct({ ...product, name: e.target.value, slug: product.slug || slugify(e.target.value) })}
          className={inputClass}
        />
        <input placeholder="Slug" value={product.slug} onChange={(e) => setProduct({ ...product, slug: e.target.value })} className={inputClass} />
        <select
          value={product.category_id || ""}
          onChange={(e) => setProduct({ ...product, category_id: e.target.value || null })}
          className={inputClass}
        >
          <option value="">Select category</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          value={product.collection_id || ""}
          onChange={(e) => setProduct({ ...product, collection_id: e.target.value || null })}
          className={inputClass}
        >
          <option value="">Select collection</option>
          {collections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={!!product.active} onChange={(e) => setProduct({ ...product, active: e.target.checked })} />
          Published (visible to customers)
        </label>
        <textarea
          placeholder="Description"
          value={product.description ?? ""}
          onChange={(e) => setProduct({ ...product, description: e.target.value })}
          className={`${inputClass} sm:col-span-2`}
          rows={3}
        />
        <textarea
          placeholder="Bullet points — one feature per line"
          value={bulletsText}
          onChange={(e) => setBulletsText(e.target.value)}
          className={`${inputClass} sm:col-span-2`}
          rows={4}
        />
        <div className="sm:col-span-2">
          <button type="submit" disabled={saving} className="rounded-full bg-rose-900 px-5 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {saving ? "Saving…" : isNew ? "Create product" : "Save changes"}
          </button>
        </div>
      </form>

      {!isNew && product.id && (
        <section>
          <h2 className="mb-4 font-serif text-xl font-semibold text-stone-900">Variants ({variants.length})</h2>

          <div className="mb-6 space-y-4">
            {variants.map((v) => (
              <VariantCard isJewel={isJewel}
                key={v.id}
                variant={v}
                onUpdate={handleUpdateVariant}
                onDelete={handleDeleteVariant}
                onUpload={handleUploadImages}
                onDeleteImage={handleDeleteImage}
                onReorderImages={handleReorderImages}
              />
            ))}
          </div>

          <datalist id="main-color-suggestions">
            {Array.from(new Set([...COMMON_MAIN_COLORS, ...variants.map((x) => normalizeMainColor(x.color_group)).filter(Boolean)])).map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>

          <form onSubmit={handleAddVariant} className="grid gap-3 rounded-2xl border border-dashed border-stone-300 bg-stone-50 p-5 sm:grid-cols-3">
            <p className="text-sm font-medium text-stone-700 sm:col-span-3">+ Add new colour variant</p>
            <input list="main-color-suggestions" placeholder="Main Color * (filter + card, e.g. Red)" required value={newVariant.color_group} onChange={(e) => setNewVariant({ ...newVariant, color_group: e.target.value })} className={inputClass} />
            <input placeholder="Second Color * (variation, e.g. Maroon)" required value={newVariant.color} onChange={(e) => setNewVariant({ ...newVariant, color: e.target.value })} className={inputClass} />
            <input type="color" value={newVariant.color_hex} onChange={(e) => setNewVariant({ ...newVariant, color_hex: e.target.value })} className="h-10 w-full rounded-lg border border-stone-300" />
            {isJewel && <div className="col-span-full grid gap-3 sm:grid-cols-2">
 <JewelleryFields value={newVariant.attributes||{}} onChange={attributes=>setNewVariant({...newVariant,attributes})}/>
 <label className="text-sm">Occasion<input className={inputClass} value={newVariant.best_for||""} onChange={e=>setNewVariant({...newVariant,best_for:e.target.value})}/></label>
 <label className="text-sm">Included components<input className={inputClass} value={newVariant.included_components||""} onChange={e=>setNewVariant({...newVariant,included_components:e.target.value})}/></label>
 </div>}
 <input placeholder="Sizes (optional, e.g. S, M, L, XL)" value={newVariant.size} onChange={(e) => setNewVariant({ ...newVariant, size: e.target.value })} className={inputClass} />
            <input placeholder="SKU (unique)" required value={newVariant.sku} onChange={(e) => setNewVariant({ ...newVariant, sku: e.target.value })} className={inputClass} />
            <input type="number" placeholder="Price" required min="0.01" step="0.01" value={Number.isNaN(newVariant.price) ? "" : newVariant.price} onChange={(e) => setNewVariant({ ...newVariant, price: e.target.value === "" ? NaN : Number(e.target.value) })} className={inputClass} />
            <input type="number" min="0.01" step="0.01" placeholder="Sale price (optional)" value={newVariant.sale_price} onChange={(e) => setNewVariant({ ...newVariant, sale_price: e.target.value })} className={inputClass} />
            <input type="number" placeholder="Stock quantity" required min="0" step="1" value={Number.isNaN(newVariant.stock_quantity) ? "" : newVariant.stock_quantity} onChange={(e) => setNewVariant({ ...newVariant, stock_quantity: e.target.value === "" ? NaN : Number(e.target.value) })} className={inputClass} />
            <button type="submit" className="rounded-full bg-rose-900 px-5 py-2 text-sm font-semibold text-white sm:col-span-3 sm:w-fit">
              Add variant
            </button>
          </form>
        </section>
      )}
    </div>
  );
}

function VariantCard({
  isJewel,
  variant,
  onUpdate,
  onDelete,
  onUpload,
  onDeleteImage,
  onReorderImages,
}: {
  isJewel:boolean;
  variant: ProductVariant;
  onUpdate: (v: ProductVariant, original: ProductVariant) => Promise<ProductVariant | null>;
  onDelete: (id: string) => void;
  onUpload: (variantId: string, files: FileList) => void;
  onDeleteImage: (imageId: string) => void;
  onReorderImages: (variantId: string, orderedImageIds: string[]) => Promise<void>;
}) {
  const {show}=useToast();
  const [local, setLocal] = useState(variant);
  const [base, setBase] = useState(variant);
  const [savingVariant, setSavingVariant] = useState(false);
  const [reordering, setReordering] = useState(false);
  const reorderLock = useRef(false);
  const stale = base.updated_at !== variant.updated_at;
  function loadLatest() { setBase(variant); setLocal(variant); }
  async function saveLocal() {
    if (stale || savingVariant) return;
    if(isJewel && specError(local.attributes||{})){show(specError(local.attributes||{}),"error");return}
    setSavingVariant(true);
    try {
      const saved = await onUpdate(local, base);
      if (saved) { setBase(saved); setLocal(saved); }
    } finally { setSavingVariant(false); }
  }
  async function submitReorder(ids: string[]) {
    if (reorderLock.current) return;
    reorderLock.current = true;
    setReordering(true);
    try { await onReorderImages(variant.id, ids); }
    finally { reorderLock.current = false; setReordering(false); }
  }
  function moveImage(index: number, dir: -1 | 1) {
    const ids = (variant.images || []).map((i) => i.id);
    const to = index + dir;
    if (to < 0 || to >= ids.length) return;
    [ids[index], ids[to]] = [ids[to], ids[index]];
    void submitReorder(ids);
  }
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);

  function handleDrop(targetId: string) {
    if (!dragId || dragId === targetId) {
      setDragId(null);
      setOverId(null);
      return;
    }
    const ids = (variant.images || []).map((i) => i.id);
    const from = ids.indexOf(dragId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0) { setDragId(null); setOverId(null); return; }
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    void submitReorder(ids);
    setDragId(null);
    setOverId(null);
  }

  return (
    <div className="rounded-2xl border border-stone-200 bg-white p-5">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="h-4 w-4 rounded-full border" style={{ backgroundColor: local.color_hex || "#ccc" }} />
          <p className="font-medium text-stone-900">
            {local.color} · {local.sku}
          </p>
        </div>
        <button onClick={() => onDelete(variant.id)} className="text-xs font-medium text-rose-700 hover:underline">
          Delete variant
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Labeled label="Main Color (customer filter + card par dikhta hai)">
          <input
            list="main-color-suggestions"
            placeholder={local.color ?? "e.g. Red"}
            value={local.color_group ?? ""}
            onChange={(e) => setLocal({ ...local, color_group: e.target.value })}
            className={inputClass}
          />
        </Labeled>
        <Labeled label="Second Color (variation, sirf product page par dikhta hai)">
          <input value={local.color ?? ""} onChange={(e) => setLocal({ ...local, color: e.target.value })} className={inputClass} />
        </Labeled>
        <Labeled label="Colour hex">
          <input type="color" value={local.color_hex ?? "#7a1730"} onChange={(e) => setLocal({ ...local, color_hex: e.target.value })} className="h-10 w-full rounded-lg border border-stone-300" />
        </Labeled>
        <Labeled label="Sizes (comma separated, optional)">
          <input
            placeholder="S, M, L, XL"
            value={local.attributes?.size ?? ""}
            onChange={(e) => setLocal({ ...local, attributes: { ...(local.attributes || {}), size: e.target.value } })}
            className={inputClass}
          />
        </Labeled>
        <Labeled label="SKU">
          <input value={local.sku} onChange={(e) => setLocal({ ...local, sku: e.target.value })} className={inputClass} />
        </Labeled>
        <Labeled label="Price">
          <input type="number" min="0.01" step="0.01" value={Number.isNaN(local.price) ? "" : local.price} onChange={(e) => setLocal({ ...local, price: e.target.value === "" ? NaN : Number(e.target.value) })} className={inputClass} />
        </Labeled>
        <Labeled label="Sale price">
          <input
            type="number"
            min="0.01"
            step="0.01"
            value={local.sale_price ?? ""}
            onChange={(e) => setLocal({ ...local, sale_price: e.target.value ? Number(e.target.value) : null })}
            className={inputClass}
          />
        </Labeled>
        <Labeled label="Stock">
          <input type="number" min="0" step="1" value={Number.isNaN(local.stock_quantity) ? "" : local.stock_quantity} onChange={(e) => setLocal({ ...local, stock_quantity: e.target.value === "" ? NaN : Number(e.target.value) })} className={inputClass} />
        </Labeled>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-4 text-sm">
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-medium ${
            local.stock_quantity > 0 ? "bg-emerald-50 text-emerald-700" : "bg-stone-100 text-stone-500"
          }`}
        >
          {local.stock_quantity > 0 ? "In stock — shows on site" : "Out of stock — shows automatically"}
        </span>
        <p className="text-stone-400">MRP preview: {formatINR(local.price)}</p>
      </div>

      {isJewel && <div className="col-span-full grid gap-3 sm:grid-cols-2">
 <JewelleryFields value={local.attributes||{}} onChange={attributes=>setLocal({...local,attributes})}/>
 <label className="text-sm">Occasion<input className={inputClass} value={local.best_for||""} onChange={e=>setLocal({...local,best_for:e.target.value})}/></label>
 <label className="text-sm">Included components<input className={inputClass} value={local.included_components||""} onChange={e=>setLocal({...local,included_components:e.target.value})}/></label>
 </div>}
 <textarea
        placeholder="Variant-specific info"
        value={local.variant_info ?? ""}
        onChange={(e) => setLocal({ ...local, variant_info: e.target.value })}
        className={`${inputClass} mt-3 w-full`}
        rows={2}
      />

      <div className="mt-3 flex items-center gap-2">
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={local.active} onChange={(e) => setLocal({ ...local, active: e.target.checked })} /> Published</label>
        <button type="button" onClick={() => void saveLocal()} disabled={stale || savingVariant} className="rounded-full bg-stone-900 px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
          {savingVariant ? "Saving…" : "Save variant"}
        </button>
        {stale && <div role="alert" className="text-xs text-rose-700">This variant changed elsewhere. <button type="button" onClick={loadLatest} className="underline">Load latest values</button> before editing again.</div>}
      </div>

      <div className="mt-4 border-t border-stone-100 pt-4">
        <p className="mb-2 text-xs font-medium text-stone-500">
          Images <span className="font-normal text-stone-400">— drag or use arrows to reorder; first photo shows on the site</span>
        </p>
        <div className="flex flex-wrap gap-2">
          {(variant.images || []).map((img, i) => (
            <div key={img.id} className="space-y-1">
            <div
              draggable={!reordering}
              onDragStart={() => setDragId(img.id)}
              onDragOver={(e) => {
                e.preventDefault();
                setOverId(img.id);
              }}
              onDragLeave={() => setOverId((cur) => (cur === img.id ? null : cur))}
              onDrop={() => handleDrop(img.id)}
              onDragEnd={() => {
                setDragId(null);
                setOverId(null);
              }}
              className={`group relative h-24 w-16 cursor-grab overflow-hidden rounded-lg border-2 active:cursor-grabbing ${
                overId === img.id && dragId !== img.id ? "border-rose-900" : "border-stone-200"
              } ${dragId === img.id ? "opacity-40" : ""}`}
            >
              <img src={img.url} alt={img.alt_text || ""} className="h-full w-full object-cover" draggable={false} />
              {i === 0 && (
                <span className="absolute left-0.5 top-0.5 rounded bg-emerald-700 px-1 py-0.5 text-[9px] font-semibold text-white">
                  Cover
                </span>
              )}
              <button
                onClick={() => onDeleteImage(img.id)}
                className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-xs text-white"
                aria-label="Remove image"
              >
                ×
              </button>
            </div>
            <div className="flex justify-between gap-1">
              <button type="button" disabled={reordering || i === 0} aria-label={`Move photo ${i + 1} earlier`} onClick={() => moveImage(i, -1)} className="min-h-8 min-w-7 rounded border border-stone-300 disabled:opacity-30">←</button>
              <button type="button" disabled={reordering || i === (variant.images?.length ?? 0) - 1} aria-label={`Move photo ${i + 1} later`} onClick={() => moveImage(i, 1)} className="min-h-8 min-w-7 rounded border border-stone-300 disabled:opacity-30">→</button>
            </div>
            </div>
          ))}
          <label className="flex h-24 w-16 cursor-pointer items-center justify-center rounded-lg border border-dashed border-stone-300 text-xs text-stone-400">
            + Add
            <input
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => e.target.files && onUpload(variant.id, e.target.files)}
            />
          </label>
        </div>
      </div>
    </div>
  );
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-stone-500">{label}</label>
      {children}
    </div>
  );
}

const inputClass = "w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-rose-900 focus:outline-none";
