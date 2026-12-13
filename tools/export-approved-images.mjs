// Run from the repository with Node 22.18+ and a newline-delimited list of approved Shopify image URLs.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import sharp from "sharp";
import { backupPath } from "../lib/image-backup.ts";

const [, , list, destination, flag] = process.argv;
if (!list || !destination || (flag && flag !== "--copy")) throw Error("Expected list file and output directory, optionally --copy");
const urls = new Set((await readFile(list,"utf8")).split(/\r?\n/).map(x => x.trim()).filter(Boolean));
let rejected = 0, copied = 0, existing = 0, failed = 0;
for (const url of urls) {
  const path = backupPath(url);
  if (!path) { rejected++; continue; }
  if (flag !== "--copy") continue;
  const output = join(resolve(destination),path);
  try {
    const res = await fetch(url, {redirect:"error", signal:AbortSignal.timeout(20000)});
    if (!res.ok || !res.body || !/^image\/(jpeg|png|webp|avif)\b/i.test(res.headers.get("content-type") ?? "")) throw Error();
    let size = 0;
    const parts = [];
    for await (const part of res.body) {
      size += part.length;
      if (size > 20000000) throw Error();
      parts.push(part);
    }
    const webp = await sharp(Buffer.concat(parts), {limitInputPixels:40000000}).rotate()
      .resize({width:2000,height:2000,fit:"inside",withoutEnlargement:true}).webp({quality:85}).toBuffer();
    await mkdir(dirname(output),{recursive:true});
    await writeFile(output,webp,{flag:"wx"});
    copied++;
  } catch(e) {
    if (e.code === "EEXIST") existing++;
    else { failed++; console.error("Failed image",path); }
  }
}
console.log({dryRun:flag !== "--copy", total:urls.size, rejected, copied, existing, failed});
if (failed || rejected) process.exitCode=1;
