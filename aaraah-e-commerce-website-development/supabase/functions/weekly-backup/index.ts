// Supabase Edge Function: weekly-backup
//
// Every Sunday 03:00 IST a database cron job calls this function. It reads the shop's data and EMAILS it
// to the shop mailbox aaraah.in@gmail.com (only that address), so a copy always lives outside Supabase,
// in Gmail. Nothing is stored in Supabase (no extra storage), nothing is shown on the
// website, and nobody has to remember anything.
//
// The email has 3 attachments:
//   1. aaraah-backup-DATE.json.gz  - logical shop snapshot; excludes credentials and files
//   2. orders-DATE.csv             - all orders, opens in Excel
//   3. stock-and-prices-DATE.csv   - every colour/SKU: price, selling price, stock, active (opens in Excel)
//
// NOT included: the photo files themselves (they stay in Supabase Storage; only their addresses are
// saved) and customers' passwords (Supabase never hands those out). Customer emails + names ARE included.
//
// Only the cron job can start it: it must send the header  x-cron-key  with the same value as the
// secret BACKUP_CRON_KEY. So nobody else can trigger it.
//
// Deploy:  Supabase Dashboard -> Edge Functions -> Deploy a new function -> Via Editor -> name `weekly-backup`
//          paste this file, Deploy. Then open the function's settings and turn OFF "Enforce JWT verification"
//          (the cron job authenticates with x-cron-key instead).
// Secrets: BACKUP_CRON_KEY (new), RESEND_API_KEY and RESEND_FROM (already set for the other email functions)

import { createClient } from "npm:@supabase/supabase-js@2";

// Compares two secrets without stopping at the first different character.
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}


// Tables that make up the shop. A missing/unreadable table is noted in the email, it never stops the backup.
const TABLES = [
  "products",
  "product_variants",
  "product_images",
  "categories",
  "collections",
  "category_collections",
  "hero_slides",
  "site_settings",
  "profiles",
  "addresses",
  "orders",
  "order_items",
  "coupons",
  "coupon_redemptions",
  "reviews",
  "wishlist_items",
  "cart_items",
  "payment_refund_intents",
];

// Conservative combined encoded attachment budget, not a provider maximum.
const MAX_ENCODED_BYTES = 20 * 1024 * 1024;

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

Deno.serve(async (req) => {
  try {
    if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
    const expected = Deno.env.get("BACKUP_CRON_KEY");
    if (!expected || !safeEqual(req.headers.get("x-cron-key") ?? "", expected)) return json({ error: "Not allowed" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    if (!resendApiKey) return json({ error: "RESEND_API_KEY is not set" }, 500);
    const from = Deno.env.get("RESEND_FROM") || "AARAAH <onboarding@resend.dev>";
    const resendUrl = "https://api.resend.com/emails";

    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

    // Prefer one consistent database snapshot. If unavailable, retain the older export as explicitly incomplete.
    let data: Record<string, Row[]> = {};
    const problems: string[] = [];
    const startedAt = new Date().toISOString();
    let snapshotAt: string | null = null;
    const required = [...TABLES, "auth_users"];
    try {
      const { data: snapshot, error } = await admin.rpc("shop_backup_snapshot");
      if (error || snapshot?.state !== "complete" || typeof snapshot.snapshot_at !== "string" ||
          !required.every(t => Array.isArray(snapshot.tables?.[t]))) throw new Error("Snapshot unavailable");
      // Use only the existing allowlist, even if the RPC changes in the future.
      data = Object.fromEntries(required.map(t => [t,snapshot.tables[t]]));
      snapshotAt = snapshot.snapshot_at;
    } catch {
      problems.push("Consistent snapshot unavailable; fallback export is not a point-in-time snapshot");
    }
    if (!snapshotAt) {
    for (const table of TABLES) {
      try {
        data[table] = await readTable(admin, table);
      } catch (err) {
        data[table] = [];
        problems.push(`${table}: read incomplete`);
      }
    }

    // 2) Customer logins (email + dates only; Supabase never exposes passwords).
    const authUsers: Row[] = [];
    try {
      let complete = false;
      const seen = new Set<string>();
      for (let page = 1; page <= 50; page++) {
        const { data: res, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
        if (error) throw error;
        if (!Array.isArray(res?.users)) throw new Error("Missing users");
        const users = res.users;
        for (const u of users) {
          if (!u.id || seen.has(u.id)) throw new Error("Unstable auth pagination");
          seen.add(u.id);
        }
        users.forEach((u) =>
          authUsers.push({ id: u.id, email: u.email, created_at: u.created_at, last_sign_in_at: u.last_sign_in_at, email_confirmed_at: u.email_confirmed_at })
        );
        if (users.length < 1000) { complete = true; break; }
      }
      if (!complete) throw new Error("Auth pagination limit reached");
    } catch (err) {
      problems.push("auth users: read incomplete");
    }
    data["auth_users"] = authUsers;
    }

    // 3) Who receives it: ONLY the shop mailbox (aaraah.in@gmail.com). Optional secret BACKUP_NOTIFY_EMAIL overrides it.
    const recipients: string[] = [Deno.env.get("BACKUP_NOTIFY_EMAIL") || "aaraah.in@gmail.com"];

    // 4) Build the 3 files.
    const day = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10); // IST date
    const jsonBytes = new TextEncoder().encode(JSON.stringify({ made_at: new Date().toISOString(), started_at: startedAt, complete: problems.length === 0, snapshot_at: snapshotAt, consistency: snapshotAt ? "single-statement-logical-snapshot" : "multi-query-logical-export", problems, tables: data }));
    const gz = await gzip(jsonBytes);
    const ordersCsv = toCsv(
      data["orders"].map((o) => ({
        order_number: o.order_number,
        created_at: o.created_at,
        name: o.full_name,
        mobile: o.mobile,
        email: o.email,
        status: o.status,
        payment_status: o.payment_status,
        total: o.total,
        utr: o.payment_reference,
        courier: o.courier_name,
        tracking: o.tracking_number,
        city: o.city,
        state: o.state,
        pincode: o.pincode,
      }))
    );
    const nameOf = new Map<string, string>(data["products"].map((p) => [p.id, p.name]));
    const stockCsv = toCsv(
      data["product_variants"].map((v) => ({
        design: nameOf.get(v.product_id) ?? "",
        sku: v.sku,
        colour: v.color,
        mrp: v.price,
        selling_price: v.sale_price,
        stock: v.stock_quantity,
        active: v.active,
      }))
    );

    const attachments: { filename: string; content: string }[] = [];
    let encodedBytes = 0;
    const attach = (filename: string, bytes: Uint8Array) => {
      const size = Math.ceil(bytes.length / 3) * 4;
      if (encodedBytes + size > MAX_ENCODED_BYTES) {
        problems.push(filename + ": attachment omitted (size budget exceeded)");
        return;
      }
      attachments.push({ filename, content: toBase64(bytes) });
      encodedBytes += size;
    };
    // Prioritize the recoverable JSON archive, then optional CSVs.
    attach(`aaraah-backup-${day}.json.gz`, gz);
    attach(`orders-${day}.csv`, new TextEncoder().encode("\uFEFF" + ordersCsv));
    attach(`stock-and-prices-${day}.csv`, new TextEncoder().encode("\uFEFF" + stockCsv));
    const complete = problems.length === 0;
    const subject = `AARAAH ${complete ? "weekly logical backup" : "INCOMPLETE backup — action needed"} — ${day}`;

    // 5) Email it.
    const counts = [...Object.entries(data)]
      .map(([t, rows]) => `<tr><td style="padding:2px 12px 2px 0">${t}</td><td style="text-align:right">${rows.length}</td></tr>`)
      .join("");
    const html = `
      <div style="font-family:sans-serif;max-width:520px;margin:0 auto">
        <h2 style="color:#7a1730">${esc(subject)}</h2>
        <p>Ye aapki site ka is hafte ka backup hai. Is mail ko <b>delete mat kariye</b> (Gmail me star ya label laga dijiye).</p>
        <ul>
          <li><b>aaraah-backup-${day}.json.gz</b> — Logical data export. Keep it private and use a verified restore process.</li>
          <li><b>orders-${day}.csv</b> — saare orders (Excel me khulta hai).</li>
          <li><b>stock-and-prices-${day}.csv</b> — har colour/SKU ka price aur stock (Excel me khulta hai).</li>
        </ul>
        <p style="color:#78716c;font-size:13px">Isme product photos ki files aur customers ke passwords nahi hote (photos Supabase Storage me rehti hain).</p>
        <p>${snapshotAt ? "Shop tables and limited Auth identity metadata share one logical database snapshot." : "Not a point-in-time database snapshot."} This is not a full database or platform backup. Photo files, password hashes and MFA credentials are not included. Keep this backup private.</p>
        ${problems.length ? `<p style="color:#b91c1c"><b>Incomplete export:</b><br>${problems.map(esc).join("<br>")}</p>` : ""}
        <table style="font-size:13px;color:#57534e;border-collapse:collapse">${counts}</table>
      </div>`;

    const res = await fetch(resendUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${resendApiKey}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({ from, to: recipients, subject, html, attachments }),
    });
    if (!res.ok) {
      console.error("Backup email failed", res.status);
      return json({ error: "Email could not be sent" }, 502);
    }
    return json({ sent: true, complete, tables: Object.fromEntries(Object.entries(data).map(([t, r]) => [t, r.length])), problems }, complete ? 200 : 503);
  } catch (err) {
    console.error(err);
    return json({ error: "Unexpected server error" }, 500);
  }
});

async function readTable(admin: ReturnType<typeof createClient>, table: string): Promise<Row[]> {
  const out: Row[] = [];
  const key = table === "payment_refund_intents" ? "payment_id" : "id";
  let after: string | boolean | null = null;
  for (let page = 0; page < 200; page++) {
    let q = admin.from(table).select("*").order(key, { ascending: true }).limit(1000);
    if (after !== null) q = q.gt(key, after);
    const { data, error } = await q;
    if (error || !Array.isArray(data)) throw new Error("Table read failed");
    const rows = data as Row[];
    if (!rows.length) return out;
    for (const row of rows) {
      const next = row[key];
      if ((typeof next !== "string" && typeof next !== "boolean") || next === after) throw new Error("Invalid pagination key");
      out.push(row);
      after = next;
    }
    // Do not assume server's row cap is 1000. Fetch until a truly empty page.
  }
  throw new Error("Table pagination limit reached");
}

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

function toCsv(rows: Row[]): string {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  const cell = (v: unknown) => {
    // A leading = @ (or + / - followed by a non-number) would make Excel run the cell as a formula, so those get a quote in front.
    let s = v == null ? "" : String(v);
    if (typeof v === "string" && /^[\s\u0000-\u001f]*[=+\-@]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\r\n");
}

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}