// Uji impor/ekspor course: buat baru, perbarui dengan modul_id (progres aman), isi tak berubah dipertahankan, validasi.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setupApp} from './helpers.mjs';
import {htmlToText} from '../server/course-import.mjs';

test('htmlToText', () => {
  assert.equal(htmlToText('<p>Halo &amp; <b>dunia</b></p><ul><li>satu</li><li>dua</li></ul><p>a<br>b</p>'), 'Halo & dunia\n\n- satu\n\n- dua\n\na\nb');
});

test('Impor & ekspor course', async t => {
  const {pg, call, addUser} = await setupApp();
  const ADM = await addUser('admin', {name: 'Nia Admin', email: 'nia@spun.global'});
  await call('/api/me', {token: ADM.token});
  await pg.query("update public.users set role='admin' where email='nia@spun.global'");
  const adm = ADM.token;
  const L = await addUser('l', {name: 'Lia', email: 'lia@spun.global'});
  await call('/api/me', {token: L.token});
  await call('/api/admin/teams', {token: adm, body: {name: 'Concierge'}});

  await t.test('validasi & pratinjau', async () => {
    const r = await call('/api/admin/import/courses', {token: adm, body: {dryRun: true, courses: [
      {row: 2, title: '', lessons: [{row: 2, title: 'x'}]},
      {row: 3, title: 'B', level: 'Ahli', teams: 'Hantu', lessons: [{row: 3, title: 'M1', duration: '0'}, {row: 4, title: '', body: 'x'}, {row: 5, title: 'M3', video: 'https://vimeo.com/1'}]},
      {row: 6, id: 'tidak-ada', lessons: [{row: 6, title: 'x'}]}
    ]}});
    assert.equal(r.data.ok, false);
    const msgs = r.data.errors.map(e => e.message).join('\n');
    for (const want of ['judul_course wajib', 'level harus', 'tim "Hantu"', 'durasi_menit', 'judul_modul wajib', 'YouTube', 'course_id "tidak-ada"']) assert.ok(msgs.includes(want), want + '\n' + msgs);
  });

  let id;
  await t.test('buat course baru sebagai draft', async () => {
    const courses = [{row: 2, title: 'Concierge Basics', category: 'Concierge', description: 'Dasar layanan VIP', level: 'dasar', teams: 'concierge', lessons: [
      {row: 2, title: 'Pengenalan', duration: 10, intro: 'Mulai di sini', body: 'Paragraf satu.\n\nParagraf dua\nbaris baru.', video: 'https://youtu.be/dQw4w9WgXcQ', docs: 'https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQ/edit\nhttps://example.org/a.pdf'},
      {row: 3, title: 'Alur kerja', duration: '7', body: 'Langkah 1 <script>alert(1)</script>', video: 'https://drive.google.com/file/d/1DriveVideoIdAbc/view?usp=sharing'}]}];
    const dry = await call('/api/admin/import/courses', {token: adm, body: {dryRun: true, courses}});
    assert.equal(dry.data.ok, true, JSON.stringify(dry.data.errors)); assert.deepEqual(dry.data.summary, {create: 1, update: 0, modules: 2, removed: 0});
    assert.equal((await call('/api/admin/content', {token: adm})).data.items.filter(i => i.title === 'Concierge Basics').length, 0, 'dry run tidak menyimpan');
    const r = await call('/api/admin/import/courses', {token: adm, body: {dryRun: false, courses}});
    assert.equal(r.data.ok, true);
    const item = (await call('/api/admin/content', {token: adm})).data.items.find(i => i.title === 'Concierge Basics');
    id = item.id; assert.equal(item.status, 'draft');
    const d = (await call(`/api/admin/content/course/${id}`, {token: adm})).data.item.draft;
    assert.equal(d.level, 'Fundamental'); assert.deepEqual(d.teams, ['concierge']);
    assert.equal(d.lessons[0].sections[0].video.youtubeId, 'dQw4w9WgXcQ');
    assert.match(d.lessons[0].sections[0].html, /<p>Paragraf satu\.<\/p>/);
    assert.equal(d.lessons[1].sections[0].video.driveId, '1DriveVideoIdAbc');
    assert.ok(!/<script/.test(d.lessons[1].sections[0].html) && /&lt;script/.test(d.lessons[1].sections[0].html));
    assert.deepEqual(d.lessons[0].docs.map(x => x.type), ['slides', 'pdf']);
    assert.equal((await call(`/api/admin/content/course/${id}/publish`, {token: adm, body: {}})).status, 200);
  });

  await t.test('ekspor → ubah → impor: modul_id menjaga progres, isi tak berubah tetap utuh', async () => {
    // beri format kaya di modul 1 lewat editor
    const it = (await call(`/api/admin/content/course/${id}`, {token: adm})).data.item;
    it.draft.lessons[0].sections[0].html = '<p>Paragraf <strong>satu</strong>.</p><p>Paragraf dua<br>baris baru.</p>';
    it.draft.lessons[0].docs[0].title = 'Deck utama';
    await call(`/api/admin/content/course/${id}`, {token: adm, body: {draft: it.draft, baseRevision: it.revision}});
    await call(`/api/admin/content/course/${id}/publish`, {token: adm, body: {}});
    await pg.query("update public.users set role='learner' where email='lia@spun.global'");
    // peserta tim concierge menyelesaikan modul 1
    const lid = (await pg.query("select id from public.users where email='lia@spun.global'")).rows[0].id;
    await call(`/api/admin/users/${lid}/teams`, {token: adm, body: {teams: ['concierge']}});
    assert.equal((await call(`/api/courses/${id}/lessons/0/complete`, {token: L.token, body: {}})).status, 200);

    const ex = (await call('/api/admin/export/courses', {token: adm})).data.courses.find(c => c.id === id);
    assert.equal(ex.lessons[0].body, 'Paragraf **satu**.\n\nParagraf dua\nbaris baru.', 'format tebal ikut diekspor');
    assert.equal(ex.lessons[0].video, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    assert.equal(ex.lessons[1].video, 'https://drive.google.com/file/d/1DriveVideoIdAbc/view');
    // urutan dibalik, modul 2 diganti judulnya, modul baru ditambah
    const courses = [{row: 2, id, lessons: [
      {row: 2, title: 'Modul baru', body: 'Baru'},
      {row: 3, id: ex.lessons[0].id, title: ex.lessons[0].title, duration: ex.lessons[0].duration, body: ex.lessons[0].body, video: ex.lessons[0].video, docs: ex.lessons[0].docs.join('\n')}
    ]}];
    const dry = (await call('/api/admin/import/courses', {token: adm, body: {dryRun: true, courses}})).data;
    assert.equal(dry.ok, true, JSON.stringify(dry.errors));
    assert.deepEqual(dry.items[0].removed, ['Alur kerja']); assert.equal(dry.items[0].newModules, 1); assert.deepEqual(dry.items[0].replaced, []);
    await call('/api/admin/import/courses', {token: adm, body: {dryRun: false, courses}});
    const d = (await call(`/api/admin/content/course/${id}`, {token: adm})).data.item.draft;
    assert.deepEqual(d.lessons.map(l => l.title), ['Modul baru', 'Pengenalan']);
    assert.equal(d.lessons[1].id, ex.lessons[0].id);
    assert.match(d.lessons[1].sections[0].html, /<strong>satu<\/strong>/, 'format dari editor dipertahankan');
    assert.equal(d.lessons[1].docs[0].title, 'Deck utama');
    await call(`/api/admin/content/course/${id}/publish`, {token: adm, body: {}});
    const st = (await call('/api/me', {token: L.token})).data.state;
    assert.deepEqual(st.progress[id], [1], 'progres modul Pengenalan tetap (kini urutan ke-2)');

    // isi diubah → bagian kaya diganti teks & diberi peringatan
    const dry2 = (await call('/api/admin/import/courses', {token: adm, body: {dryRun: true, courses: [{row: 2, id, lessons: [{row: 2, id: ex.lessons[0].id, body: 'Isi baru'}]}]}})).data;
    assert.deepEqual(dry2.items[0].replaced, ['Pengenalan']);
    assert.equal((await call('/api/admin/import/courses', {token: adm, body: {dryRun: true, courses: [{row: 2, id, lessons: [{row: 2, id: 'zzz'}]}]}})).data.errors[0].message.includes('modul_id "zzz"'), true);
    // file ekspor lama (tanpa tanda **) yang tidak diubah juga tidak menimpa format dari editor
    const lama = (await call('/api/admin/import/courses', {token: adm, body: {dryRun: true, courses: [{row: 2, id, lessons: [{row: 2, id: ex.lessons[0].id, body: 'Paragraf satu.\n\nParagraf dua\nbaris baru.', video: ex.lessons[0].video}]}]}})).data.items[0];
    assert.equal(lama.lessons[0].change, 'kept'); assert.match(lama.lessons[0].sections[0].html, /<strong>satu<\/strong>/);
  });

  await t.test('tanda format: pratinjau, judul bagian, video di atas, rapikan modul polos', async () => {
    const isi = '■ TUJUAN\n• satu\n• dua\n\n■ LANGKAH\n1. a\n2. b';
    const courses = [{row: 2, title: 'Format Rapi', category: 'Umum', description: 'd', lessons: [{row: 2, title: 'M1', body: isi, video: 'https://youtu.be/dQw4w9WgXcQ'}, {row: 3, title: 'M2', body: 'Polos saja.'}]}];
    const dry = (await call('/api/admin/import/courses', {token: adm, body: {dryRun: true, courses}})).data;
    assert.equal(dry.ok, true, JSON.stringify(dry.errors));
    assert.deepEqual(dry.items[0].lessons[0].sections.map(s => [s.heading, Boolean(s.video)]), [['', true], ['TUJUAN', false], ['LANGKAH', false]]);
    const saved = (await call('/api/admin/import/courses', {token: adm, body: {dryRun: false, courses}})).data;
    assert.equal(saved.items[0].lessons, undefined, 'pratinjau hanya dikirim sebelum menyimpan');
    const fid = (await call('/api/admin/content', {token: adm})).data.items.find(i => i.title === 'Format Rapi').id;
    assert.equal((await call(`/api/admin/content/course/${fid}/publish`, {token: adm, body: {}})).status, 200);

    // modul polos hasil impor versi lama → ekspor → impor tanpa diubah → dirapikan, judul video & id tetap
    const it = (await call(`/api/admin/content/course/${fid}`, {token: adm})).data.item;
    it.draft.lessons[0].sections = [{heading: '', html: '<p>■ TUJUAN</p><p>• satu<br />• dua</p>', video: {youtubeId: 'dQw4w9WgXcQ', title: 'Judul video'}}];
    await call(`/api/admin/content/course/${fid}`, {token: adm, body: {draft: it.draft, baseRevision: it.revision}});
    const ex = (await call('/api/admin/export/courses', {token: adm})).data.courses.find(c => c.id === fid);
    const again = [{row: 2, id: fid, lessons: ex.lessons.map((l, i) => ({row: 2 + i, ...l, docs: ''}))}];
    const r = (await call('/api/admin/import/courses', {token: adm, body: {dryRun: true, courses: again}})).data.items[0];
    assert.deepEqual(r.tidied, ['M1']); assert.deepEqual(r.replaced, []); assert.deepEqual(r.lessons.map(l => l.change), ['tidied', 'kept']);
    assert.deepEqual(r.lessons[0].sections, [{heading: '', html: '', video: {youtubeId: 'dQw4w9WgXcQ', title: 'Judul video'}}, {heading: 'TUJUAN', html: '<ul><li><p>satu</p></li><li><p>dua</p></li></ul>'}]);
    await call('/api/admin/import/courses', {token: adm, body: {dryRun: false, courses: again}});
    assert.equal((await call(`/api/admin/content/course/${fid}`, {token: adm})).data.item.draft.lessons[0].id, ex.lessons[0].id);

    // hanya memecah paragraf (baris baru) sudah dianggap perubahan
    const m2 = {row: 3, id: ex.lessons[1].id, body: 'Polos\n\nsaja.'};
    assert.equal((await call('/api/admin/import/courses', {token: adm, body: {dryRun: true, courses: [{row: 2, id: fid, lessons: [m2]}]}})).data.items[0].lessons[0].sections[0].html, '<p>Polos</p><p>saja.</p>');
  });
});
