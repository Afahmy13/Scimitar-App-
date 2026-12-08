/* =====================================================================
 * Runs on GitHub Actions (not on the phone).
 * 1) Downloads Production DB from Google Drive (link in js/config.js)
 * 2) If the file changed since the last deploy → splits it into small
 *    files: data/meta.json + data/wells/<WELL>.json
 * The app then downloads only the well the user asks for (~30–60 KB).
 *
 * Local test:  LOCAL_FILE="Production DB.xlsm" node tools/build-data.mjs
 * ===================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { parseWorkbook } = require('./parser-core.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'data');

const setOutput = (k, v) => { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); };

function driveId() {
  const cfg = fs.readFileSync(path.join(ROOT, 'js/config.js'), 'utf8');
  const link = (cfg.match(/driveLink:\s*["']([^"']+)["']/) || [])[1] || '';
  const m = link.match(/\/d\/([\w-]{10,})/) || link.match(/[?&]id=([\w-]{10,})/);
  if (!m) throw new Error('driveLink in js/config.js is missing or invalid.');
  return m[1];
}

async function downloadFromDrive(id) {
  const urls = [
    `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`,
    `https://drive.google.com/uc?export=download&id=${id}&confirm=t`
  ];
  let last;
  for (const u of urls) {
    try {
      const r = await fetch(u, { redirect: 'follow' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf[0] !== 0x50 || buf[1] !== 0x4b)   // not "PK" (zip) → Google sent an HTML page
        throw new Error('Google Drive did not return the Excel file – make sure it is shared as "Anyone with the link".');
      return buf;
    } catch (e) { last = e; console.warn('download attempt failed:', u, e.message); }
  }
  throw last;
}

async function deployedHash() {
  const site = process.env.SITE_URL;
  if (!site) return null;
  try {
    const r = await fetch(site.replace(/\/$/, '') + '/data/meta.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return null;
    return (await r.json()).hash || null;
  } catch { return null; }
}

const safeName = k => k.replace(/[^A-Z0-9._-]/gi, '_');
const clean = o => { if (!o) return null; const c = { ...o }; delete c.dateSerial; return c; };

const buf = process.env.LOCAL_FILE ? fs.readFileSync(process.env.LOCAL_FILE) : await downloadFromDrive(driveId());
const hash = crypto.createHash('sha256').update(buf).digest('hex');
console.log(`DB file: ${(buf.length / 1048576).toFixed(1)} MB, sha256 ${hash.slice(0, 12)}…`);

if (process.env.FORCE !== 'true' && (await deployedHash()) === hash) {
  console.log('Database unchanged since last deploy – nothing to do.');
  setOutput('changed', 'false');
  process.exit(0);
}

const t0 = Date.now();
const db = await parseWorkbook(new Blob([buf]));
console.log(`Parsed ${db.rows} rows / ${Object.keys(db.wells).length} wells in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'wells'), { recursive: true });

const list = [];
for (const [key, W] of Object.entries(db.wells)) {
  const file = safeName(key) + '.json';
  const T = db.today[key] ? { ...db.today[key], _date: db.todayDate } : (W.last ? { ...clean(W.last), _date: W.last.date } : null);
  const Y = db.yesterday[key] ? { ...db.yesterday[key], _date: db.yesterdayDate } : (W.prev ? { ...clean(W.prev), _date: W.prev.date } : null);
  fs.writeFileSync(path.join(OUT, 'wells', file), JSON.stringify({
    name: W.name, today: T, yesterday: Y,
    cum: { oil: W.cumO, water: W.cumW, steam: W.cumS },
    t: W.t, g: W.g, o: W.o, wc: W.wc, wht: W.wht, dfl: W.dfl, sal: W.sal
  }));
  list.push([W.name, file]);
}
list.sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true }));
fs.writeFileSync(path.join(OUT, 'meta.json'), JSON.stringify({
  lastUpdate: db.lastUpdate, todayDate: db.todayDate, yesterdayDate: db.yesterdayDate,
  hash, builtAt: new Date().toISOString(), wells: list
}));
// ---- TOP 30 wells by BOPD on the latest day of the database ----
let topSrc = Object.values(db.today), topDate = db.todayDate;
if (!topSrc.some(r => typeof r.bopd === 'number' && r.bopd > 0)) {
  // fallback: latest date found in the Data sheet
  let maxD = 0; for (const W of Object.values(db.wells)) if (W.last && W.last.dateSerial > maxD) maxD = W.last.dateSerial;
  topSrc = Object.values(db.wells).filter(W => W.last && W.last.dateSerial === maxD).map(W => clean(W.last));
  topDate = topSrc[0] ? topSrc[0].date : null;
}
const top = topSrc
  .filter(r => r.well && typeof r.bopd === 'number' && r.bopd > 0)
  .sort((a, b) => b.bopd - a.bopd).slice(0, 30)
  .map(r => ({ well: String(r.well).trim(), bopd: r.bopd, bfpd: r.bfpd, wc: r.wc, block: r.block, formation: r.formation, status: r.status }));
fs.writeFileSync(path.join(OUT, 'top30.json'), JSON.stringify({ date: topDate, wells: top }));
console.log(`Wrote data/top30.json (${top.length} wells, ${topDate}).`);
console.log(`Wrote data/meta.json + ${list.length} well files.`);
setOutput('changed', 'true');
