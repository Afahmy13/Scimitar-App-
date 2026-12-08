/* =====================================================================
 * SCIMITAR Production DB parser – used by tools/build-data.mjs (GitHub Action)
 * Streams the .xlsm/.xlsx (zip) directly – no external libraries.
 * ===================================================================== */
'use strict';

function decodeXml(s) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, function (m, e) {
    if (e === 'lt') return '<'; if (e === 'gt') return '>'; if (e === 'amp') return '&';
    if (e === 'quot') return '"'; if (e === 'apos') return "'";
    if (e[1] === 'x') return String.fromCharCode(parseInt(e.slice(2), 16));
    return String.fromCharCode(parseInt(e.slice(1), 10));
  });
}
function colIndex(letters) {
  var n = 0;
  for (var i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
  return n - 1;
}
function num(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  var t = String(v).trim(); if (t === '') return null;
  var x = Number(t); return isFinite(x) ? x : null;
}
function r2(x) { return x === null ? null : Math.round(x * 100) / 100; }

async function readZipDirectory(blob) {
  var tailLen = Math.min(blob.size, 65557);
  var tail = new DataView(await blob.slice(blob.size - tailLen).arrayBuffer());
  var eocd = -1;
  for (var i = tailLen - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('File is not a valid Excel file.');
  var count = tail.getUint16(eocd + 10, true);
  var cdSize = tail.getUint32(eocd + 12, true);
  var cdOff = tail.getUint32(eocd + 16, true);
  var cd = new DataView(await blob.slice(cdOff, cdOff + cdSize).arrayBuffer());
  var dec = new TextDecoder(), entries = {}, p = 0;
  for (var k = 0; k < count; k++) {
    if (cd.getUint32(p, true) !== 0x02014b50) break;
    var nlen = cd.getUint16(p + 28, true), elen = cd.getUint16(p + 30, true), clen = cd.getUint16(p + 32, true);
    var name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nlen));
    entries[name] = { name: name, method: cd.getUint16(p + 10, true), csize: cd.getUint32(p + 20, true),
                      usize: cd.getUint32(p + 24, true), lho: cd.getUint32(p + 42, true) };
    p += 46 + nlen + elen + clen;
  }
  return entries;
}

async function entryTextStream(blob, entry) {
  var lh = new DataView(await blob.slice(entry.lho, entry.lho + 30).arrayBuffer());
  var start = entry.lho + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
  var raw = blob.slice(start, start + entry.csize).stream();
  if (entry.method === 8) raw = raw.pipeThrough(new DecompressionStream('deflate-raw'));
  return raw.pipeThrough(new TextDecoderStream());
}
async function entryText(blob, entry) {
  var reader = (await entryTextStream(blob, entry)).getReader(), parts = [];
  for (;;) { var r = await reader.read(); if (r.done) break; parts.push(r.value); }
  return parts.join('');
}

var CELL_RE = /<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
function parseCells(xml, sst, maxCol, state, onRow) {
  CELL_RE.lastIndex = 0;
  var m;
  while ((m = CELL_RE.exec(xml)) !== null) {
    var rowNo = +m[2];
    if (rowNo !== state.row) {
      if (state.row > 0) onRow(state.row, state.cells);
      state.row = rowNo; state.cells = {};
    }
    if (m[1].length > 2) continue;
    var c = colIndex(m[1]);
    if (c > maxCol) continue;
    var inner = m[4]; if (!inner) continue;
    var attrs = m[3], tIdx = attrs.indexOf(' t="');
    var t = tIdx >= 0 ? attrs.substring(tIdx + 4, attrs.indexOf('"', tIdx + 4)) : 'n';
    var val;
    if (t === 'inlineStr') {
      var ti = inner.match(/<t[^>]*>([\s\S]*?)<\/t>/); val = ti ? decodeXml(ti[1]) : '';
    } else {
      var vs = inner.indexOf('<v>'); if (vs < 0) continue;
      var raw = inner.substring(vs + 3, inner.indexOf('</v>', vs));
      if (t === 's') val = sst[+raw];
      else if (t === 'str' || t === 'e') val = decodeXml(raw);
      else if (t === 'b') val = raw === '1';
      else val = +raw;
    }
    state.cells[c] = val;
  }
}
async function streamSheet(blob, entry, sst, maxCol, onRow, onProgress) {
  var reader = (await entryTextStream(blob, entry)).getReader();
  var buf = '', done = 0, state = { row: 0, cells: {} };
  for (;;) {
    var r = await reader.read(); if (r.done) break;
    done += r.value.length; buf += r.value;
    var cut = buf.lastIndexOf('</row>'); if (cut < 0) continue;
    parseCells(buf.substring(0, cut + 6), sst, maxCol, state, onRow);
    buf = buf.substring(cut + 6);
    if (onProgress) onProgress(Math.min(1, done / (entry.usize || 1)));
  }
  if (buf) parseCells(buf, sst, maxCol, state, onRow);
  if (state.row > 0) onRow(state.row, state.cells);
}
function parseSharedStrings(xml) {
  var out = [], si = /<si>([\s\S]*?)<\/si>/g, m;
  while ((m = si.exec(xml)) !== null) {
    var t = /<t[^>]*>([\s\S]*?)<\/t>/g, tm, s = '';
    while ((tm = t.exec(m[1])) !== null) s += tm[1];
    out.push(decodeXml(s));
  }
  return out;
}
async function sheetPaths(blob, entries) {
  var wb = await entryText(blob, entries['xl/workbook.xml']);
  var rels = await entryText(blob, entries['xl/_rels/workbook.xml.rels']);
  var relMap = {}, map = {};
  rels.replace(/<Relationship ([^>]*)\/?>/g, function (_, a) {
    var id = (a.match(/Id="([^"]+)"/) || [])[1], tg = (a.match(/Target="([^"]+)"/) || [])[1];
    if (id && tg) relMap[id] = tg.replace(/^\/?xl\//, '').replace(/^\//, '');
    return '';
  });
  wb.replace(/<sheet ([^>]*)\/>/g, function (_, a) {
    var name = decodeXml((a.match(/name="([^"]+)"/) || [])[1] || ''), rid = (a.match(/r:id="([^"]+)"/) || [])[1];
    if (rid && relMap[rid]) map[name] = 'xl/' + relMap[rid];
    return '';
  });
  return map;
}
function excelDateToISO(serial) {
  if (typeof serial !== 'number') return null;
  return new Date(Math.round((serial - 25569) * 86400000)).toISOString().slice(0, 10);
}

async function parseWorkbook(blob, progress) {
  progress = progress || function () {};
  var entries = await readZipDirectory(blob);
  var paths = await sheetPaths(blob, entries);
  ['Data', 'Production', 'Cum', 'Today Data'].forEach(function (n) {
    if (!paths[n] || !entries[paths[n]]) throw new Error('Sheet "' + n + '" was not found in the database file.');
  });
  var sst = entries['xl/sharedStrings.xml'] ? parseSharedStrings(await entryText(blob, entries['xl/sharedStrings.xml'])) : [];

  // Production!AA1 = Last Update
  var lastUpdate = null;
  var prodXml = await entryText(blob, entries[paths['Production']]);
  var aa1 = prodXml.match(/<c r="AA1"[^>]*?(?:\/>|>([\s\S]*?)<\/c>)/);
  if (aa1 && aa1[1]) { var v = aa1[1].match(/<v>([^<]*)<\/v>/); if (v) lastUpdate = excelDateToISO(+v[1]); }
  prodXml = null;

  var cumBase = {};
  await streamSheet(blob, entries[paths['Cum']], sst, 3, function (row, c) {
    if (row < 2 || c[0] === undefined || c[0] === null) return;
    cumBase[String(c[0]).trim().toUpperCase()] = { oil: num(c[1]) || 0, water: num(c[2]) || 0, steam: num(c[3]) || 0 };
  });

  var today = {}, yesterday = {}, todayDate = null, yesterdayDate = null;
  var FIELDS = ['date', 'well', 'hrs', 'bfpd', 'wc', 'bopd', 'bwpd', 'whp', 'wht', 'dfl', 'pump', 'unit', 'amp', 'slspm', 'hp', 'formation', 'block', 'status', 'salinity', 'type', 'injRate', 'injP'];
  function rowObj(c, off) {
    var o = {};
    for (var i = 0; i < FIELDS.length; i++) o[FIELDS[i]] = c[i + off] === undefined ? null : c[i + off];
    o.date = excelDateToISO(o.date);
    return o;
  }
  await streamSheet(blob, entries[paths['Today Data']], sst, 47, function (row, c) {
    if (row === 1) { todayDate = excelDateToISO(c[3]); yesterdayDate = excelDateToISO(c[28]); return; }
    if (row < 3) return;
    if (c[1]) today[String(c[1]).trim().toUpperCase()] = rowObj(c, 0);
    if (c[26]) yesterday[String(c[26]).trim().toUpperCase()] = rowObj(c, 25);
  });

  var wells = {}, rows = 0;
  await streamSheet(blob, entries[paths['Data']], sst, 21, function (row, c) {
    if (row < 2) return;
    var d = c[0], w = c[1];
    if (typeof d !== 'number' || w === undefined || w === null || w === '') return;
    var key = String(w).trim().toUpperCase();
    var W = wells[key];
    if (!W) W = wells[key] = { name: String(w).trim(), t: [], g: [], o: [], wc: [], wht: [], dfl: [], sal: [], cumO: 0, cumW: 0, cumS: 0, last: null, prev: null };
    var bf = num(c[3]), wc = num(c[4]), bo = num(c[5]);
    W.t.push(d); W.g.push(r2(bf)); W.o.push(r2(bo));
    W.wc.push(wc === null || wc === 0 ? null : r2(wc * 100));
    W.wht.push(r2(num(c[8]))); W.dfl.push(r2(num(c[9]))); W.sal.push(num(c[18]));
    W.cumO += bo || 0; W.cumW += num(c[6]) || 0; W.cumS += num(c[20]) || 0;
    if (!W.last || d >= W.last.dateSerial) { W.prev = W.last; W.last = rowObj(c, 0); W.last.dateSerial = d; }
    else if (!W.prev || d >= W.prev.dateSerial) { W.prev = rowObj(c, 0); W.prev.dateSerial = d; }
    rows++;
  }, function (p) { progress(p); });

  Object.keys(wells).forEach(function (k) {
    var W = wells[k], sorted = true;
    for (var i = 1; i < W.t.length; i++) if (W.t[i] < W.t[i - 1]) { sorted = false; break; }
    if (!sorted) {
      var idx = W.t.map(function (_, i) { return i; }).sort(function (a, b) { return W.t[a] - W.t[b]; });
      ['t', 'g', 'o', 'wc', 'wht', 'dfl', 'sal'].forEach(function (f) { var a = W[f]; W[f] = idx.map(function (i) { return a[i]; }); });
    }
    var base = cumBase[k] || { oil: 0, water: 0, steam: 0 };
    W.cumO += base.oil; W.cumW += base.water; W.cumS += base.steam;
  });

  return { lastUpdate: lastUpdate, todayDate: todayDate, yesterdayDate: yesterdayDate,
           today: today, yesterday: yesterday, wells: wells, rows: rows };
}

module.exports = { parseWorkbook: parseWorkbook };
