// Checks everything in this repo against Solana. No install needed, Node 18 or newer:
//   node verify.mjs           check
//   node verify.mjs --save    check and save the 31 images from Solana into ./from-solana
import fs from 'node:fs';
import { createHash } from 'node:crypto';

const RPC = process.env.RPC || 'https://api.mainnet-beta.solana.com';
const here = new URL('./', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, here));
const sha = (x) => createHash('sha256').update(x);
const book = JSON.parse(read('proof/addresses.json'));
const listFile = read('proof/names.json');
const list = JSON.parse(listFile);
let failed = 0;
const check = (ok, text) => { console.log(`${ok ? 'ok  ' : 'FAIL'}  ${text}`); if (!ok) failed++; };

async function rpc(method, params) {
  for (let i = 0; i < 10; i++) {
    try {
      const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      if (r.status !== 429 && r.status < 500) {
        const j = await r.json();
        if (j.error) throw new Error(`${method}: ${j.error.message}`);
        return j.result;
      }
    } catch (e) { if (String(e.message).startsWith(method)) throw e; }
    await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
  }
  throw new Error(`${method}: no answer from ${RPC}`);
}
const bytes = (uri) => Buffer.from(uri.split('base64,')[1], 'base64');

// 1. the images
const accounts = (await rpc('getMultipleAccounts', [book.images.map((i) => i.address), { encoding: 'jsonParsed' }])).value;
const save = process.argv.includes('--save');
if (save) fs.mkdirSync(new URL('from-solana/', here), { recursive: true });
for (const [k, img] of book.images.entries()) {
  const info = accounts[k]?.data?.parsed?.info;
  const ext = (n) => info?.extensions?.find((e) => e.extension === n)?.state;
  const meta = ext('tokenMetadata');
  if (!meta) { check(false, `${img.n} ${img.name}: not found`); continue; }
  const extra = Object.fromEntries(meta.additionalMetadata);
  const picture = bytes(JSON.parse(meta.uri.replace('data:application/json,', '')).image);
  let good = meta.name === img.name && sha(picture).digest('hex') === img.sha256;
  if (img.parents) good &&= extra.parent_1 === img.parents[0] && extra.parent_2 === img.parents[1];
  const locked = !meta.updateAuthority && !info.mintAuthority && !info.freezeAuthority && !ext('metadataPointer').authority && info.supply === '0';
  let large;
  if (img.sha256_large) {
    const parts = Object.keys(extra).filter((x) => x.startsWith('hd_')).sort((a, b) => a.split('_')[1] - b.split('_')[1]);
    large = bytes(parts.map((x) => extra[x]).join(''));
    good &&= sha(large).digest('hex') === img.sha256_large;
  }
  check(good && locked, `${String(img.n).padStart(2)} ${img.name}: image${img.parents ? ', parents' : ''} and lock`);
  if (save) fs.writeFileSync(new URL(`from-solana/${String(img.n).padStart(2, '0')}.webp`, here), large ?? picture);
}

// 2. the name list was posted before the first image
const tx = (s) => rpc('getTransaction', [s, { encoding: 'json', maxSupportedTransactionVersion: 1 }]);
const listHash = sha(listFile).digest('hex');
const memo = await tx(book.name_list_transaction);
check(listHash === book.name_list_sha256 && memo.meta.logMessages.some((l) => l.includes(listHash)), 'name list matches the fingerprint on Solana');

// 3. the 16 signatures belong to the 16 memes and give the name
const first = book.images.slice(0, 16);
let linked = true, before = true;
for (const img of first) {
  const t = await tx(img.signature);
  linked &&= !t.meta.err && t.transaction.signatures[0] === img.signature && t.transaction.message.accountKeys.includes(img.address);
  before &&= memo.slot < t.slot;
}
check(linked, 'the 16 signatures created the 16 memes');
check(before, 'the name list came before all of them');
const h = sha(first.map((i) => i.signature).join('\n')).digest();
const s = h[0] % 16;
let e = h[1] % 16;
if (e === s) e = (e + 1) % 16;
const name = list.memes[s].start + list.memes[e].end;
check(name === book.name, `name: ${list.memes[s].meme} + ${list.memes[e].meme} = ${name}`);

console.log(failed ? `\n${failed} checks failed` : '\nAll checks passed');
process.exitCode = failed ? 1 : 0;
