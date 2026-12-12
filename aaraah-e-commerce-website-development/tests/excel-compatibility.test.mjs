import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import * as XLSX from "xlsx";

const require = createRequire(import.meta.url);
const modules = new Map();
function load(file) {
  const path = resolve(dirname(fileURLToPath(import.meta.url)), "../src/lib", file);
  if (modules.has(path)) return modules.get(path);
  const source = readFileSync(path, "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  modules.set(path,exports);
  new Function("exports", "require", code)(exports, name => name.startsWith(".") ? load(resolve(dirname(path), name + ".ts")) : require(name));
  return exports;
}
const { buildListingSampleWorkbook, LISTING_HEADERS } = load("listingSample.ts");
const { readListingFile, parseWorkbook, MAX_LISTING_FILE_BYTES } = load("listingImport.ts");
const { importVariantProblem } = load("importNumbers.ts");
function buffer(wb, bookType) {
  const out=XLSX.write(wb,{bookType,type:"array"});
  return out instanceof ArrayBuffer ? out : Uint8Array.from(out).buffer;
}
function fixture() {
  const wb=XLSX.utils.book_new();
  const header=[...LISTING_HEADERS];
  const row=(entries)=>{
    const seen={};
    return header.map(h=>{
      const val=entries[h];
      if(Array.isArray(val)){const i=seen[h]??0;seen[h]=i+1;return val[i]??"";}
      return val??"";
    });
  };
  const parent=row({SKU:"P001","Parentage Level":"Parent","Item Name":"Silk saree"});
  const child=row({SKU:"P001-R","Parentage Level":"Child","Parent SKU":"P001","Product Type":"SAREE","Main Color":"Red","Map Color":"Maroon",MRP:1000,"Selling Price":799,Stock:0,"Discount %":"20%","Other Image URL":["https://example.com/2.jpg","https://example.com/3.jpg"],"Main Image URL":"https://example.com/1.jpg","Bullet Point":["One","Two"]});
  const blankStock=row({SKU:"P001-B","Parentage Level":"Child","Parent SKU":"P001","Product Type":"SAREE","Main Color":"Blue",MRP:1200});
  // Details first confirms the explicit Template selection.
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([["Not the import sheet"]]),"Details");
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([header,parent,child,blankStock]),"Template");
  return wb;
}
test("installed SheetJS is the pinned patched version",()=>assert.equal(XLSX.version,"0.20.3"));
test("sample workbook round-trip keeps repeated headers and skips example SKUs",()=>{
  const wb=buildListingSampleWorkbook();
  const read=XLSX.read(buffer(wb,"xlsx"),{type:"array"});
  assert.deepEqual(read.SheetNames,["Template","Details"]);
  const headers=XLSX.utils.sheet_to_json(read.Sheets.Template,{header:1})[0];
  assert.equal(headers.filter(h=>h==="Other Image URL").length,6);
  assert.equal(headers.filter(h=>h==="Bullet Point").length,5);
  assert.deepEqual(parseWorkbook(read),[]);
});
for(const bookType of ["xlsx","xlsm","biff8"]){
  test(bookType+" import keeps parent/child, duplicate columns, zero and blank stock",()=>{
    const result=readListingFile(buffer(fixture(),bookType));
    assert.equal(result.length,1);
    const [p]=result;
    assert.equal(p.parentSku,"P001");
    assert.equal(p.name,"Silk saree");
    assert.equal(p.variants.length,2);
    const [a,b]=p.variants;
    assert.equal(a.stock,0);assert.equal(b.stock,null);
    assert.equal(a.salePrice,799);assert.equal(a.discountPercent,.2);
    assert.deepEqual(a.images,["https://example.com/1.jpg","https://example.com/2.jpg","https://example.com/3.jpg"]);
    assert.deepEqual(a.bullets,["One","Two"]);
    assert.equal(importVariantProblem(a),null);
  });
}
test("CSV import preserves quoted commas and repeated headers",()=>{
  const csv='SKU,Parentage Level,Parent SKU,Item Name,Product Type,MRP,Main Color,Other Image URL,Other Image URL,Stock\nC001,Child,,"Silk, zari saree",SAREE,1000,Red,https://example.com/a.jpg,https://example.com/b.jpg,0';
  const out=readListingFile(new TextEncoder().encode(csv).buffer);
  assert.equal(out[0].name,"Silk, zari saree");
  assert.equal(out[0].variants[0].stock,0);
  assert.equal(out[0].variants[0].images.length,2);
});
test("file and worksheet bounds reject invalid files",()=>{
  assert.throws(()=>readListingFile(new ArrayBuffer(0)),/empty/);
  assert.throws(()=>readListingFile(new ArrayBuffer(MAX_LISTING_FILE_BYTES+1)),/10 MB/);
  const wb=fixture();
  wb.Sheets.Template["!ref"]="A1:DX10002";
  assert.throws(()=>parseWorkbook(wb),/10,000/);
  const bad=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(bad,XLSX.utils.aoa_to_sheet([["SKU"]]),"Template");
  assert.throws(()=>parseWorkbook(bad),/Missing column/);
});

test("jewellery sample ignores example rows and round trips real specs",()=>{
 const wb=load("listingSample.ts").jewelleryWorkbook();
 assert.deepEqual(parseWorkbook(wb),[]);
 for(const cell of Object.values(wb.Sheets.Template))if(cell?.v?.startsWith?.("EXAMPLE-"))cell.v=cell.v.slice(8);
 const [item]=parseWorkbook(XLSX.read(buffer(wb,"xlsx"),{type:"array"}));
 assert.equal(item.productType,"Jewellery");
 assert.equal(item.parentSku,"J01");
 const v=item.variants[0];
 assert.equal(v.attributes.jewellery_type,"Earrings");
 assert.equal(v.attributes.base_metal,"Brass");
 assert.equal(v.fabricType,"");
 assert.equal(importVariantProblem(v),null);
 const {specError}=load("jewellery.ts");
 assert.equal(specError(v.attributes),"");
 for(const patch of [{weight_g:"0"},{length_cm:"-1"},{adjustable:"maybe"},{jewellery_type:""}])assert.ok(specError({...v.attributes,...patch}));
});
