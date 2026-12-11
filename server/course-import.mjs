// Impor / ekspor course lewat Excel/CSV (satu baris = satu modul).
// Modul lama dikenali lewat modul_id sehingga progres peserta tetap tersimpan.
// Isi yang tidak diubah di file (dibandingkan dengan teks hasil ekspor) dipertahankan apa adanya,
// termasuk format, gambar, dan video yang diatur lewat editor.
import {sql, fail} from './http.mjs';
import {normalize, forPublish, slugify, LEVELS, videoLink, youtubeId, driveVideoId} from './content.mjs';

const parse = v => typeof v === 'string' ? JSON.parse(v) : v;
const blank = v => v === undefined || v === null || String(v).trim() === '';
const ENT = {amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' '};

export function htmlToText(html = '') {
  return String(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|ul|ol|table)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, k) => ENT[k])
    .split('\n').map(l => l.replace(/[ \t]+/g, ' ').trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n').trim();
}
// Teks modul seperti yang ditulis ke kolom "isi" saat ekspor.
export function sectionsText(sections = []) {
  return sections.map(s => [s.heading, htmlToText(s.html)].filter(Boolean).join('\n\n')).filter(Boolean).join('\n\n');
}
const same = (a, b) => String(a || '').replace(/\s+/g, ' ').trim() === String(b || '').replace(/\s+/g, ' ').trim();
const firstVideo = sections => videoLink(sections.find(s => s.video)?.video);
// Video dianggap sama bila menunjuk video yang sama (format link boleh berbeda).
const sameVideo = (a, b) => {const key = v => {const y = youtubeId(v); if (y) return 'yt:' + y; const d = driveVideoId(v); return d ? 'dr:' + d : String(v || '').trim();}; return key(a) === key(b);};
const docLinks = docs => (docs || []).filter(d => d.url).map(d => d.url);

export async function exportCourses(db) {
  const rows = (await sql(db, "SELECT id,draft,published_at FROM content_items WHERE kind='course' ORDER BY sort_order, created_at, id").all()).results;
  return rows.map(r => {
    const d = parse(r.draft);
    return {
      id: r.id, published: Boolean(r.published_at), title: d.title, category: d.category, description: d.description, level: d.level, teams: d.teams || [],
      lessons: (d.lessons || []).map(l => ({id: l.id, title: l.title, duration: l.duration, intro: l.intro, body: sectionsText(l.sections), video: firstVideo(l.sections || []), docs: docLinks(l.docs)}))
    };
  });
}

const LEVEL_ALIAS = {dasar: 'Fundamental', fundamental: 'Fundamental', menengah: 'Intermediate', intermediate: 'Intermediate', lanjutan: 'Advanced', mahir: 'Advanced', advanced: 'Advanced'};

export async function importCourses(db, body, {ctx, userId}) {
  if (!Array.isArray(body.courses) || !body.courses.length) fail(422, 'File tidak berisi course.');
  if (body.courses.length > 50) fail(422, 'Maksimal 50 course per file.');
  const teams = (await sql(db, 'SELECT id,name FROM teams').all()).results;
  const teamOf = t => teams.find(x => x.id === t.toLowerCase() || x.name.toLowerCase() === t.toLowerCase());
  const errors = [], items = [], plans = [], seen = new Set();

  for (const c of body.courses) {
    const where = c.row ? `Baris ${c.row}` : `Course "${c.title || c.id}"`;
    let existing = null;
    if (!blank(c.id)) {
      existing = await sql(db, "SELECT id,draft,published_at FROM content_items WHERE kind='course' AND id=?", String(c.id).trim()).first();
      if (!existing) {errors.push({row: c.row, message: `${where}: course_id "${c.id}" tidak ditemukan. Kosongkan course_id untuk membuat course baru.`}); continue;}
      if (seen.has(existing.id)) {errors.push({row: c.row, message: `${where}: course_id "${existing.id}" muncul lebih dari sekali. Satukan semua modulnya dalam baris berurutan.`}); continue;}
      seen.add(existing.id);
    }
    const base = existing ? parse(existing.draft) : {title: '', category: '', description: '', level: 'Fundamental', color: 'peach', art: 'conversation', teams: [], lessons: []};
    const draftIn = {...base};
    for (const [k, v] of [['title', c.title], ['category', c.category], ['description', c.description]]) if (!blank(v)) draftIn[k] = String(v).trim();
    if (!draftIn.title) {errors.push({row: c.row, message: `${where}: judul_course wajib diisi untuk course baru.`}); continue;}
    if (!blank(c.level)) {
      const lv = LEVEL_ALIAS[String(c.level).trim().toLowerCase()];
      if (!lv) errors.push({row: c.row, message: `${where}: level harus ${LEVELS.join(' / ')}.`}); else draftIn.level = lv;
    }
    if (!blank(c.teams)) {
      const names = String(c.teams).split(/[,;\n]/).map(s => s.trim()).filter(Boolean);
      if (names.length === 1 && /^semua( tim)?$/i.test(names[0])) draftIn.teams = [];
      else {
        const ids = [];
        for (const n of names) {const t = teamOf(n); if (t) ids.push(t.id); else errors.push({row: c.row, message: `${where}: tim "${n}" tidak ditemukan. Buat dulu di menu Tim, atau kosongkan untuk semua tim.`});}
        draftIn.teams = [...new Set(ids)];
      }
    }
    if (!Array.isArray(c.lessons) || !c.lessons.length) {errors.push({row: c.row, message: `${where}: course "${draftIn.title}" tidak punya modul.`}); continue;}
    const old = new Map((base.lessons || []).map(l => [l.id, l])), used = new Set(), replaced = [];
    draftIn.lessons = [];
    for (const l of c.lessons) {
      const at = `Baris ${l.row ?? '?'}`;
      let prev = null;
      if (!blank(l.id)) {
        prev = old.get(String(l.id).trim());
        if (!prev) {errors.push({row: l.row, message: `${at}: modul_id "${l.id}" tidak ada di course ini. Kosongkan modul_id untuk modul baru.`}); continue;}
        if (used.has(prev.id)) {errors.push({row: l.row, message: `${at}: modul_id "${prev.id}" dipakai dua kali.`}); continue;}
        used.add(prev.id);
      }
      const title = blank(l.title) ? prev?.title || '' : String(l.title).trim();
      if (!title) {errors.push({row: l.row, message: `${at}: judul_modul wajib diisi.`}); continue;}
      let duration = prev?.duration ?? 5;
      if (!blank(l.duration)) {
        const n = Number(String(l.duration).replace(',', '.'));
        if (!Number.isInteger(n) || n < 1 || n > 600) {errors.push({row: l.row, message: `${at}: durasi_menit harus angka bulat 1–600.`}); continue;}
        duration = n;
      }
      const intro = blank(l.intro) ? '' : String(l.intro).trim();
      const text = blank(l.body) ? '' : String(l.body).replace(/\r\n?/g, '\n').trim();
      const video = blank(l.video) ? '' : String(l.video).trim();
      const links = (Array.isArray(l.docs) ? l.docs : String(l.docs ?? '').split(/\n|\s+(?=https?:)/)).map(s => String(s).trim()).filter(Boolean);
      // Isi & video sama dengan versi editor → pertahankan bagian aslinya (format, gambar, video tetap utuh).
      let sections;
      if (prev && same(text, sectionsText(prev.sections || [])) && sameVideo(video, firstVideo(prev.sections || []))) sections = prev.sections || [];
      else {
        if (prev && (prev.sections || []).some(s => s.image || /<(img|table|iframe|ul|ol|strong|em|h\d)/i.test(s.html || ''))) replaced.push(title);
        sections = text || video ? [{heading: '', body: text, videoUrl: video}] : [];
      }
      const prevDocs = prev?.docs || [];
      const docs = links.map(u => prevDocs.find(d => d.url === u) || {title: '', url: u});
      if (prev) for (const d of prevDocs) if (d.ref) docs.push(d); // link artikel/course LMS tidak ada di file, tetap disimpan
      draftIn.lessons.push({id: prev?.id, title, duration, intro: blank(l.intro) ? prev?.intro || '' : intro, sections, docs});
    }
    const removed = [...old.values()].filter(l => !used.has(l.id)).map(l => l.title);
    let draft;
    try {draft = normalize('course', draftIn, ctx);} catch (e) {errors.push({row: c.row, message: `${where}: ${e.message}`}); continue;}
    let warning = '';
    try {forPublish('course', structuredClone(draft));} catch (e) {warning = e.message;}
    items.push({id: existing?.id || null, title: draft.title, action: existing ? 'update' : 'create', modules: draft.lessons.length,
      newModules: draft.lessons.filter(l => !old.has(l.id)).length, removed, replaced, published: Boolean(existing?.published_at), teams: draft.teams, warning});
    plans.push({existing, draft});
  }
  const summary = {create: items.filter(i => i.action === 'create').length, update: items.filter(i => i.action === 'update').length, modules: items.reduce((s, i) => s + i.modules, 0), removed: items.reduce((s, i) => s + i.removed.length, 0)};
  if (errors.length || body.dryRun) return {dryRun: true, ok: !errors.length, errors, items, summary};
  for (const {existing, draft} of plans) {
    if (existing) await sql(db, "UPDATE content_items SET draft=?::jsonb, revision=revision+1, updated_at=now(), updated_by=? WHERE kind='course' AND id=?", JSON.stringify(draft), userId, existing.id).run();
    else {
      const base = slugify(draft.title) || 'course'; let id = base;
      for (let n = 2; await sql(db, "SELECT 1 AS x FROM content_items WHERE kind='course' AND id=?", id).first(); n++) id = `${base.slice(0, 54)}-${n}`;
      const order = await sql(db, "SELECT COALESCE(max(sort_order),0)+10 AS n FROM content_items WHERE kind='course'").first();
      await sql(db, "INSERT INTO content_items(kind,id,draft,sort_order,updated_by) VALUES('course',?,?::jsonb,?,?)", id, JSON.stringify(draft), Number(order.n), userId).run();
    }
  }
  return {dryRun: false, ok: true, errors: [], items, summary};
}
