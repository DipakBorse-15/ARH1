import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
function load(name) {
 const source=readFileSync(new URL("../src/lib/"+name+".ts",import.meta.url),"utf8");
 const out=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};new Function("exports","require",out)(exports,()=>{throw Error("Unexpected import")});return exports;
}
test("new password policy and privacy-safe signup outcomes",()=>{
 const a=load("authPolicy");
 assert.equal(a.MIN_NEW_PASSWORD_LENGTH,8);
 assert.equal(a.MIN_ADMIN_PASSWORD_LENGTH,15);
 assert.equal(a.newPasswordError("12345678"),undefined);
 assert.ok(a.newPasswordError("12345678",true));
 assert.ok(a.newPasswordError("12345678901234",true));
 assert.equal(a.newPasswordError("123456789012345",true),undefined);
 assert.ok(a.newPasswordError("short"));
 assert.equal(a.newPasswordError("a-long-unique-passphrase"),undefined);
 assert.ok(a.isPrivateSignupOutcome({code:"user_already_exists"}));
 assert.ok(a.isPrivateSignupOutcome({code:"email_exists"}));
 assert.ok(!a.isPrivateSignupOutcome({code:"over_request_rate_limit"}));
});
test("photo backup sources include original, thumbnail and configured artwork",()=>{
 const a=load("photoBackupManifest");
 const source=a.PHOTO_BACKUP_SOURCES.find(x=>x.table==="product_images");
 const rows=a.photoAssets(source,{id:"i",url:"https://example.test/1.jpg",storage_path:"original/1",thumb_url:"https://example.test/t.jpg",thumb_path:"thumb/1",variant:{sku:".."}});
 assert.equal(rows.length,2);assert.equal(rows[1].storagePath,"thumb/1");assert.equal(rows[0].folder,"products/unknown");
 assert.ok(a.PHOTO_BACKUP_SOURCES.some(x=>x.table==="site_settings"&&x.fields.includes("og_image_url")));
 assert.ok(a.PHOTO_BACKUP_SOURCES.some(x=>x.table==="hero_slides"&&x.fields.includes("mobile_image")));
 assert.match(a.backupCsv([{...rows[0],url:"=formula",file:"",status:"failed",detail:"Download failed"}]),/"'=formula"/);
});
test("ZIP rejects overflow rather than silently wrapping entry count",()=>{
 const {buildZip}=load("zipStore");
 assert.throws(()=>buildZip(Array(65536).fill({name:"x",data:new Uint8Array()})),/entry limit/);
});
