import {specKeys,specLabels,type Specs} from "./jewellery";
import * as XLSX from "xlsx";
import { importNumber as num } from "./importNumbers";
import { normalizeMainColor } from "./mainColor";
import { EXAMPLE_SKU_PREFIX } from "./listingSample";

export interface ParsedVariant {
  attributes?:Specs;
  sku: string;
  color: string;
  colorGroup: string;
  images: string[];
  description: string;
  bullets: string[];
  price: number; // MRP
  salePrice: number | null; // Selling Price
  discountPercent: number | null;
  discountAmount: number | null;
  stock: number | null; // null = the Stock cell was empty
  workType: string;
  workPattern: string;
  bestFor: string;
  manufacturer: string;
  includedComponents: string;
  fabricType: string;
  searchKeywords: string;
}

export interface ParsedProduct {
  parentSku: string;
  name: string;
  productType: string;
  variants: ParsedVariant[];
}

/** header text -> its column indices, in sheet order (handles repeated headers). */
function buildColumnIndex(headerRow: string[]): Map<string, number[]> {
  const index = new Map<string, number[]>();
  headerRow.forEach((h, i) => {
    const key = String(h ?? "").trim();
    if (!key) return;
    const list = index.get(key) || [];
    list.push(i);
    index.set(key, list);
  });
  return index;
}

function firstValue(arr: string[], colIndex: Map<string, number[]>, header: string): string {
  const pos = colIndex.get(header)?.[0];
  return pos == null ? "" : String(arr[pos] ?? "").trim();
}

function allValues(arr: string[], colIndex: Map<string, number[]>, header: string): string[] {
  const positions = colIndex.get(header) || [];
  return positions.map((pos) => String(arr[pos] ?? "").trim()).filter((v) => v !== "");
}

export function parseWorkbook(wb: XLSX.WorkBook): ParsedProduct[] {
  const sheetName = wb.SheetNames.find((n) => n.toLowerCase() === "template") || wb.SheetNames[0];
  const sheet = wb.Sheets[sheetName];
  if (!sheet) throw new Error("Workbook is empty.");
  const range = XLSX.utils.decode_range(sheet["!ref"] || "A1");
  if (range.e.r >= 10001 || range.e.c >= 128) throw new Error("File exceeds 10,000 data rows or 128 columns. Split it into smaller sheets.");
  const grid = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, raw: false, defval: "" });

  const headerRow = (grid[0] || []).map((h) => String(h ?? "").trim());
  const colIndex = buildColumnIndex(headerRow);
  for (const required of ["SKU", "Parentage Level", "MRP", "Main Color"]) {
    if (!colIndex.has(required)) throw new Error(`Missing column: ${required}`);
  }

  const dataRows = grid.slice(1).filter((r) => (r || []).some((v) => String(v ?? "").trim() !== ""));

  const parentNames = new Map<string, string>(); // parent SKU -> Item Name
  const childRows: { sku: string; parentSku: string; arr: string[] }[] = [];

  for (const arr of dataRows) {
    const sku = firstValue(arr, colIndex, "SKU");
    if (!sku) continue;
    if (sku.toUpperCase().startsWith(EXAMPLE_SKU_PREFIX)) continue; // the sample file's example rows
    const level = firstValue(arr, colIndex, "Parentage Level").toLowerCase();
    const parentSku = firstValue(arr, colIndex, "Parent SKU");
    const itemName = firstValue(arr, colIndex, "Item Name");

    if (level === "parent") {
      parentNames.set(sku, itemName);
      continue;
    }
    childRows.push({ sku, parentSku: parentSku || sku, arr });
  }

  const childrenByParent = new Map<string, typeof childRows>();
  childRows.forEach((c) => {
    const list = childrenByParent.get(c.parentSku) || [];
    list.push(c);
    childrenByParent.set(c.parentSku, list);
  });

  const products: ParsedProduct[] = [];

  childrenByParent.forEach((children, parentSku) => {
    if (children.length === 0) return;
    const name = parentNames.get(parentSku) || firstValue(children[0].arr, colIndex, "Item Name");

    const productType=firstValue(children[0].arr,colIndex,"Product Type");
    const checkTypes=colIndex.has("Jewellery type")||children.some(c=>/^jewell?ery$/i.test(firstValue(c.arr,colIndex,"Product Type")));
    const variants: ParsedVariant[] = children.map(({ sku, arr }) => {
      const mainImg = firstValue(arr, colIndex, "Main Image URL");
      const otherImgs = allValues(arr, colIndex, "Other Image URL");
      const images = [mainImg, ...otherImgs].filter(Boolean);
      const bullets = allValues(arr, colIndex, "Bullet Point");

      const mrp = num(firstValue(arr, colIndex, "MRP")) ?? 0;
      const sellingPrice = num(firstValue(arr, colIndex, "Selling Price"));

      const attributes:Specs={};
      for(const key of specKeys){
        const value=firstValue(arr,colIndex,specLabels[key]);
        if(value) attributes[key]=value;
      }
      const size=firstValue(arr,colIndex,"Size");
      if(size) attributes.size=size;
      if(checkTypes && firstValue(arr,colIndex,"Product Type").toLowerCase()!==productType.toLowerCase())
        throw new Error("Use the same Product Type for every child of "+parentSku);
      return {
        ...(Object.keys(attributes).length?{attributes}:{}),
        sku,
        // Map Color = Second Color (variation, shown only on the product page); Main Color = filter + card colour.
        // If one of them is empty the other is used, so no colour is ever lost.
        color: firstValue(arr, colIndex, "Map Color") || firstValue(arr, colIndex, "Main Color"),
        // Main Color is MANDATORY: it is never guessed from the second colour (a colour without it is skipped).
        colorGroup: normalizeMainColor(firstValue(arr, colIndex, "Main Color")),
        images,
        description: firstValue(arr, colIndex, "Product Description"),
        bullets,
        price: mrp,
        salePrice: sellingPrice,
        discountPercent: num(firstValue(arr, colIndex, "Discount %"), "percent"),
        discountAmount: num(firstValue(arr, colIndex, "Discount Amount")),
        stock: num(firstValue(arr, colIndex, "Stock"), "stock"),
        workType: firstValue(arr, colIndex, "Work Type"),
        workPattern: firstValue(arr, colIndex, "Work Pattern"),
        bestFor: firstValue(arr, colIndex, "Best For"),
        manufacturer: firstValue(arr, colIndex, "Manufacturer"),
        includedComponents: firstValue(arr, colIndex, "Included Components"),
        fabricType: firstValue(arr, colIndex, "Fabric Type"),
        searchKeywords: firstValue(arr, colIndex, "Generic Keywords"),
      };
    });

    products.push({
      parentSku,
      name,
      productType,
      variants,
    });
  });

  return products;
}

/** Preserve existing formats and avoid accidentally opening oversized files. */
export const MAX_LISTING_FILE_BYTES = 10 * 1024 * 1024;
export function readListingFile(buffer: ArrayBuffer): ParsedProduct[] {
  if (!buffer.byteLength) throw new Error("File is empty.");
  if (buffer.byteLength > MAX_LISTING_FILE_BYTES) throw new Error("File is larger than 10 MB. Split it before importing.");
  const wb = XLSX.read(buffer, { type: "array", cellHTML: false, bookVBA: false, sheetRows: 10002 });
  return parseWorkbook(wb);
}
