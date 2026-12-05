export interface BackupAsset {
  table: string;
  rowId: string;
  field: string;
  url: string;
  storagePath: string;
  folder: string;
}
export interface BackupAssetResult extends BackupAsset {
  file: string;
  status: "saved" | "failed";
  detail: string;
}
const safeSegment = (value: unknown) => {
  const s = String(value ?? "").replace(/[^A-Za-z0-9._-]+/g, "_").slice(0,80);
  return !s || s === "." || s === ".." ? "unknown" : s;
};
export const safeBackupSegment = safeSegment;
export function backupCsv(results: BackupAssetResult[]): string {
  const cell = (v: string) => {
    const s = /^[\s\u0000-\u001f]*[=+\-@]/.test(v) ? "'" + v : v;
    return '"' + s.replace(/"/g,'""') + '"';
  };
  return ["table,row_id,field,original_url,storage_path,file_in_zip,status,detail",
    ...results.map(r => [r.table,r.rowId,r.field,r.url,r.storagePath,r.file,r.status,r.detail].map(cell).join(","))].join("\r\n");
}
export const PHOTO_BACKUP_SOURCES = [
  { table: "product_images", select: "id,url,storage_path,thumb_url,thumb_path,variant:product_variants(sku)", fields: ["url","thumb_url"] },
  { table: "categories", select: "id,image", fields: ["image"] },
  { table: "collections", select: "id,image,mobile_image", fields: ["image","mobile_image"] },
  { table: "category_collections", select: "id,image,mobile_image", fields: ["image","mobile_image"] },
  { table: "hero_slides", select: "id,image,mobile_image", fields: ["image","mobile_image"] },
  { table: "site_settings", select: "id,logo_url,og_image_url", fields: ["logo_url","og_image_url"] },
] as const;
type Row = Record<string, unknown>;
export function photoAssets(source: typeof PHOTO_BACKUP_SOURCES[number], row: Row): BackupAsset[] {
  const rowId = String(row.id);
  const variant = (Array.isArray(row.variant) ? row.variant[0] : row.variant) as {sku?: string} | null;
  const folder = source.table === "product_images" ? "products/" + safeSegment(variant?.sku) : source.table;
  return source.fields.flatMap(field => {
    const url = row[field];
    if (typeof url !== "string" || !url.trim()) return [];
    const storagePath = field === "url" ? row.storage_path : field === "thumb_url" ? row.thumb_path : "";
    return [{table:source.table,rowId,field,url,storagePath:typeof storagePath==="string"?storagePath:"",folder}];
  });
}
