// Teks kolom "isi" di Excel ⇄ bagian modul (judul bagian + HTML). Dipakai impor & ekspor course.
//   ■ Judul / # Judul   → bagian baru dengan judul      ## Sub / HURUF BESAR SEMUA → subjudul tebal
//   • teks / - teks     → daftar poin (menjorok 2 spasi = sub-poin)      1. teks   → daftar bernomor
//   **teks**            → tebal                                         > teks   → kotak sorotan
// Selain itu: baris baru = baris baru, baris kosong = paragraf baru.
const esc = s => s.replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const inline = s => esc(s.trim()).replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<strong>$1</strong>');

const HEADING = /^(?:[■◼⬛]\uFE0F?\s*|#\s+)(.+)$/u;
const SUBHEADING = /^#{2,4}\s+(.+)$/;
const BULLET = /^(?:[•●▪◦‣·]\s*|[-–*]\s+)(.+)$/u;
const NUMBER = /^(\d{1,3})[.)]\s+(.+)$/;
const QUOTE = /^>\s?(.*)$/;
const MAX_HEADING = 160; // sama dengan batas judul bagian di content.mjs

// Baris pendek yang seluruhnya huruf besar, mis. "TANTANGAN" atau "EMPATHY & SYMPATHY".
export function isCapsLine(line) {
  const t = String(line).trim();
  if (!t || t.length > 80 || /[.!?…,;]$/.test(t) || [HEADING, SUBHEADING, BULLET, NUMBER, QUOTE].some(re => re.test(t))) return false;
  return (t.match(/\p{L}/gu) || []).length >= 3 && t === t.toUpperCase() && t !== t.toLowerCase();
}

const listHtml = l => `<${l.type}${l.type === 'ol' && l.start !== 1 ? ` start="${l.start}"` : ''}>${l.items.map(i => `<li><p>${i.lines.map(inline).join('<br>')}</p>${i.subs.map(listHtml).join('')}</li>`).join('')}</${l.type}>`;
const continues = (list, type, n) => list.type === type && (type === 'ul' || n === list.start + list.items.length);

export function textToSections(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').replace(/\t/g, '    ').split('\n');
  const sections = [];
  let para = [], quote = [], lists = [], gap = false; // lists = daftar yang sedang terbuka, terluar lebih dulu
  const add = html => {if (!sections.length) sections.push({heading: '', html: ''}); sections.at(-1).html += html;};
  const flush = () => {
    if (para.length) add(`<p>${para.map(inline).join('<br>')}</p>`);
    if (quote.some(Boolean)) add(`<blockquote>${quote.join('\n').split(/\n{2,}/).filter(p => p.trim()).map(p => `<p>${p.trim().split('\n').map(inline).join('<br>')}</p>`).join('')}</blockquote>`);
    if (lists.length) add(listHtml(lists[0]));
    para = []; quote = []; lists = [];
  };
  const addItem = (type, n, indent, content) => {
    const item = {lines: [content], subs: []};
    while (lists.length > 1 && indent < lists.at(-1).indent) lists.pop();
    const top = lists.at(-1);
    // Poin tepat di bawah langkah bernomor (tanpa baris kosong) dianggap rincian langkah itu.
    const nested = top && (indent >= top.indent + 2 || (type === 'ul' && top.type === 'ol' && !gap));
    if (top && !nested && continues(top, type, n)) {top.items.push(item); return;}
    let parent = nested ? top.items.at(-1) : null;
    if (top && !nested && lists.length > 1) {lists.pop(); parent = lists.at(-1).items.at(-1);}
    if (!parent) {flush(); lists = [{type, start: n, indent, items: [item]}]; return;}
    let sub = parent.subs.at(-1);
    if (sub && continues(sub, type, n)) sub.items.push(item);
    else {sub = {type, start: n, indent: Math.max(indent, lists.at(-1).indent + 2), items: [item]}; parent.subs.push(sub);}
    lists.push(sub);
  };

  lines.forEach((raw, i) => {
    const line = raw.trim(), indent = raw.length - raw.trimStart().length;
    let m;
    if (!line) {
      if (para.length || quote.length) flush();
      gap = true; return; // daftar tetap terbuka: poin yang dipisah baris kosong masih satu daftar
    }
    if ((m = line.match(QUOTE))) {if (para.length || lists.length) flush(); quote.push(m[1].trim());}
    else {
      if (quote.length) flush();
      if ((m = line.match(HEADING)) && m[1].replace(/\*\*/g, '').trim().length <= MAX_HEADING) {flush(); sections.push({heading: m[1].replace(/\*\*/g, '').trim(), html: ''});}
      else if (m || (m = line.match(SUBHEADING))) {flush(); add(`<p><strong>${inline(m[1].replace(/\*\*/g, ''))}</strong></p>`);}
      else if ((m = line.match(BULLET))) {if (para.length) flush(); addItem('ul', 1, indent, m[1]);}
      else if ((m = line.match(NUMBER))) {if (para.length) flush(); addItem('ol', Number(m[1]), indent, m[2]);}
      // Beberapa baris huruf besar berurutan (mis. daftar singkatan) bukan subjudul.
      else if (isCapsLine(line) && !isCapsLine(lines[i - 1] ?? '') && !isCapsLine(lines[i + 1] ?? '')) {flush(); add(`<p><strong>${inline(line.replace(/\*\*/g, ''))}</strong></p>`);}
      else if (lists.length && !gap && indent >= lists.at(-1).indent + 2) lists.at(-1).items.at(-1).lines.push(line); // sambungan poin
      else {if (lists.length) flush(); para.push(line);}
    }
    gap = false;
  });
  flush();
  return sections.filter(s => s.heading || s.html);
}

// Ada judul bagian, daftar, teks tebal, atau sorotan?
export const hasStructure = sections => sections.length > 1 || sections.some(s => s.heading || /<(ul|ol|strong|blockquote)\b/.test(s.html));

// ---------- HTML → teks bertanda ----------
const ENT = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '};
const decode = s => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (all, d, x, name) => d || x ? String.fromCodePoint(Math.min(0x10ffff, d ? Number(d) : parseInt(x, 16))) : ENT[name.toLowerCase()] ?? all);
const VOID = new Set(['br', 'hr', 'img', 'col']);

// HTML di sini selalu keluaran sanitizeRich (tag berpasangan rapi), jadi pembaca tag sederhana sudah cukup.
function parse(html) {
  const root = {tag: '', kids: []}, stack = [root];
  for (const [, close, tag, attrs, text] of String(html || '').matchAll(/<(\/?)([a-z][a-z0-9]*)([^>]*)>|([^<]+)/gi)) {
    const name = tag?.toLowerCase();
    if (text !== undefined) stack.at(-1).kids.push({text: decode(text).replace(/\s+/g, ' ')});
    else if (close) {const at = stack.findLastIndex(n => n.tag === name); if (at > 0) stack.length = at;}
    else {const node = {tag: name, kids: [], start: Number(/\bstart="(\d+)"/.exec(attrs)?.[1]) || 1}; stack.at(-1).kids.push(node); if (!VOID.has(name)) stack.push(node);}
  }
  return root;
}
const BLOCK = new Set(['p', 'div', 'ul', 'ol', 'blockquote', 'table', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

function inlineText(nodes, bold = false) {
  return nodes.map(n => {
    if (n.text !== undefined) return n.text;
    if (n.tag === 'br') return '\n';
    if (!bold && (n.tag === 'strong' || n.tag === 'b')) return inlineText(n.kids, true).split('\n').map(l => l.trim() ? l.replace(/^(\s*)(.*?)(\s*)$/, '$1**$2**$3') : l).join('\n');
    return inlineText(n.kids, bold);
  }).join('');
}
const tidy = s => s.split('\n').map(l => l.replace(/ {2,}/g, ' ').trim()).join('\n').trim();

function paragraph(nodes) {
  const t = tidy(inlineText(nodes)), m = t.match(/^\*\*([^*\n]+)\*\*$/);
  return m && isCapsLine(m[1]) ? m[1] : t; // subjudul HURUF BESAR tidak perlu tanda **
}
function listLines(node, start, indent) {
  let n = start;
  return node.kids.filter(k => k.tag === 'li').flatMap(li => {
    const isList = k => k.tag === 'ul' || k.tag === 'ol';
    const text = blocks(li.kids.filter(k => !isList(k))).join(' ').replace(/\s*\n\s*/g, ' ');
    const subs = li.kids.filter(isList);
    return [`${' '.repeat(indent)}${node.tag === 'ol' ? `${n++}.` : '•'} ${text}`, ...subs.flatMap(s => listLines(s, s.start, indent + 2))];
  });
}
const cells = row => row.kids.filter(k => k.tag === 'td' || k.tag === 'th').map(c => blocks(c.kids).join(' ').replace(/\s*\n\s*/g, ' ')).join(' | ');
const rows = node => node.kids.flatMap(k => k.tag === 'tr' ? [cells(k)] : k.kids ? rows(k) : []);

function blocks(nodes) {
  const out = []; let run = [];
  const end = () => {const t = paragraph(run); if (t) out.push(t); run = [];};
  for (const n of nodes) {
    if (!BLOCK.has(n.tag)) {run.push(n); continue;}
    end();
    if (n.tag === 'ul' || n.tag === 'ol') out.push(listLines(n, n.start, 0).join('\n'));
    else if (n.tag === 'blockquote') out.push(blocks(n.kids).join('\n\n').split('\n').map(l => l ? `> ${l}` : '>').join('\n'));
    else if (n.tag === 'table') out.push(rows(n).join('\n'));
    else if (n.tag !== 'hr') {const t = n.tag === 'div' ? blocks(n.kids).join('\n\n') : paragraph(n.kids); if (t) out.push(t);}
  }
  end();
  return out.filter(t => t.trim());
}

// Isi modul seperti yang ditulis ke kolom "isi" saat ekspor.
export const sectionsToText = (sections = []) => sections.map(s => [s.heading ? `■ ${s.heading}` : '', ...blocks(parse(s.html).kids)].filter(Boolean).join('\n\n')).filter(Boolean).join('\n\n');
