import { supabase } from "@/lib/supabase";
import { buildZip, type ZipEntry } from "@/lib/zipStore";
import { PHOTO_BACKUP_SOURCES, photoAssets, backupCsv, safeBackupSegment, type BackupAsset, type BackupAssetResult } from "@/lib/photoBackupManifest";

const MAX_BYTES = 350 * 1024 * 1024;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_FILES = 50000;

/** Read every currently referenced image, including configured site artwork. Does not scan unreferenced storage objects. */
export async function downloadPhotoBackup(onProgress: (done: number, total: number) => void): Promise<{ saved: number; failed: number }> {
  const assets: BackupAsset[] = [];
  for (const source of PHOTO_BACKUP_SOURCES) {
    let after: string | boolean | null = null;
    let complete = false;
    for (let page = 0; page < 200; page++) {
      let query = supabase.from(source.table).select(source.select).order("id").limit(500);
      if (after !== null) query = query.gt("id", after);
      const { data, error } = await query;
      if (error || !Array.isArray(data)) throw new Error("Could not enumerate " + source.table + ". No complete backup created.");
      if (!data.length) { complete = true; break; }
      for (const row of data as unknown as Record<string,unknown>[]) {
        const key = row.id;
        if ((typeof key !== "string" && typeof key !== "boolean") || key === after) throw new Error("Invalid image inventory");
        after = key;
        assets.push(...photoAssets(source,row));
        if (assets.length > MAX_FILES) throw new Error("Image inventory is too large for a single browser ZIP.");
      }
      // site_settings has a boolean primary key, at most two possible rows.
      if (source.table === "site_settings") { complete = true; break; }
    }
    if (!complete) throw new Error("Image inventory exceeded the pagination limit.");
  }
  if (!assets.length) throw new Error("Koi photo nahi mili.");

  const entries: ZipEntry[] = [];
  const results: BackupAssetResult[] = new Array(assets.length);
  const enc = new TextEncoder();
  let done = 0, failed = 0, next = 0, totalBytes = 0;
  // Reuse identical public URLs. A separate manifest row records every reference.
  const downloads = new Map<string, Promise<string>>();
  onProgress(0, assets.length);

  async function fetchImage(asset: BackupAsset, index: number): Promise<string> {
    const url = new URL(asset.url, window.location.origin);
    if (url.protocol !== "https:" || url.username || url.password) throw new Error("Unsupported image URL");
    if (totalBytes >= MAX_BYTES) throw new Error("ZIP size budget reached");
    const res = await fetch(url.href, { credentials:"omit", referrerPolicy:"no-referrer", signal:AbortSignal.timeout(20000) });
    if (!res.ok || !res.body || !res.headers.get("content-type")?.toLowerCase().startsWith("image/")) throw new Error("Image unavailable");
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > MAX_FILE_BYTES || totalBytes + chunk.value.byteLength > MAX_BYTES) throw new Error("ZIP size budget reached");
        totalBytes += chunk.value.byteLength;
        chunks.push(chunk.value);
      }
      if (!bytes) throw new Error("Empty image");
    } catch (err) {
      totalBytes -= chunks.reduce((n,c)=>n+c.byteLength,0);
      await reader.cancel().catch(()=>{});
      throw err;
    } finally {
      reader.releaseLock();
    }
    const buf = new Uint8Array(bytes);
    let at=0;
    for (const chunk of chunks) { buf.set(chunk,at); at+=chunk.length; }
    const ext = url.pathname.match(/\.(jpe?g|png|webp|gif|avif|svg|ico)$/i)?.[1]?.toLowerCase() || "img";
    const name = asset.folder + "/" + safeBackupSegment(asset.rowId) + "-" + asset.field + "-" + index + "." + ext;
    entries.push({name,data:buf});
    return name;
  }
  async function worker() {
    while (next < assets.length) {
      const i = next++;
      const asset=assets[i];
      try {
        let request = downloads.get(asset.url);
        if (!request) { request=fetchImage(asset,i); downloads.set(asset.url,request); }
        const file = await request;
        results[i]={...asset,file,status:"saved",detail:""};
      } catch(err) {
        failed++;
        results[i]={...asset,file:"",status:"failed",detail:err instanceof Error && err.message === "ZIP size budget reached" ? err.message : "Download failed"};
      }
      onProgress(++done,assets.length);
    }
  }
  await Promise.all([worker(),worker(),worker()]);
  entries.push({name:"photos-list.csv",data:enc.encode(backupCsv(results))});
  entries.push({name:"backup-status.json",data:enc.encode(JSON.stringify({
    scope:"currently referenced images; excludes orphaned storage objects and historical order-only images",
    created_at:new Date().toISOString(), complete:failed===0, references:assets.length,saved:assets.length-failed,failed,
  },null,2))});
  const blob=buildZip(entries);
  const a=document.createElement("a");
  const href=URL.createObjectURL(blob);
  a.href=href;
  a.download=`aaraah-photos-${new Date().toISOString().slice(0,10)}${failed?"-INCOMPLETE":""}.zip`;
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(href),60000);
  return {saved:assets.length-failed,failed};
}
