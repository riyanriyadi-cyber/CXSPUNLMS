// Pengaturan course: modul berurutan, quiz wajib lulus, nilai lulus, batas percobaan (dicek di server).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setupApp} from './helpers.mjs';
import {normalize, DEFAULT_RULES} from '../server/content.mjs';

test('validasi pengaturan course', () => {
  const n = rules => normalize('course', {title: 'A', rules}, {supabaseUrl: 'https://x.supabase.co'}).rules;
  assert.deepEqual(n(undefined), DEFAULT_RULES);
  assert.deepEqual(n({sequential: true, requireQuiz: 'ya', passScore: null, maxAttempts: ''}), {...DEFAULT_RULES, sequential: true});
  assert.throws(() => n({passScore: 101}), /1–100/);
  assert.throws(() => n({passScore: 0}), /1–100/);
  assert.throws(() => n({maxAttempts: -1}), /0–50/);
});

test('Pengaturan course', async t => {
  const {pg, call, addUser} = await setupApp();
  const ADM = await addUser('admin', {name: 'Nia Admin', email: 'nia@spun.global'}), adm = ADM.token;
  await call('/api/me', {token: adm});
  await pg.query("update public.users set role='admin' where email='nia@spun.global'");
  const L = (await addUser('l', {name: 'Budi Learner', email: 'budi@spun.global'})).token;
  await call('/api/me', {token: L});
  const uid = (await pg.query("select id from public.users where email='budi@spun.global'")).rows[0].id;

  const lesson = title => ({title, duration: 5, intro: 'isi', sections: []});
  const mk = async (kind, draft) => {
    const {data} = await call(`/api/admin/content/${kind}`, {token: adm, body: {draft}});
    assert.equal((await call(`/api/admin/content/${kind}/${data.item.id}/publish`, {token: adm, body: {}})).status, 200);
    return data.item.id;
  };
  const setRules = async rules => {
    const {data: {item}} = await call(`/api/admin/content/course/${cid}`, {token: adm});
    assert.equal((await call(`/api/admin/content/course/${cid}`, {token: adm, body: {draft: {...item.draft, rules}}})).status, 200);
    assert.equal((await call(`/api/admin/content/course/${cid}/publish`, {token: adm, body: {}})).status, 200);
  };
  const base = {category: 'Uji', description: 'Deskripsi'};
  const cid = await mk('course', {...base, title: 'Aturan', lessons: ['Satu', 'Dua', 'Tiga'].map(lesson)});
  const mc = i => ({type: 'mc', q: `Soal ${i}`, options: ['benar', 'salah'], answer: 0, why: ''});
  const qid = await mk('quiz', {...base, title: 'Quiz aturan', course: cid, questions: [1, 2, 3, 4, 5].map(mc)});
  const done = i => call(`/api/courses/${cid}/lessons/${i}/complete`, {token: L, body: {}});
  const attempt = (right, id = randomUUID()) => call(`/api/quizzes/${qid}/attempts`, {token: L, body: {attemptId: id, answers: [0, 1, 2, 3, 4].map(i => i < right ? 0 : 1)}});
  const raportCourse = async () => (await call('/api/me/raport', {token: L})).data.courses.find(c => c.id === cid);
  const report = async () => (await call('/api/admin/report', {token: adm})).data;

  await t.test('course lama tanpa rules memakai default', async () => {
    await pg.query("update content_items set published = published - 'rules', draft = draft - 'rules' where id=$1 and kind='course'", [cid]);
    const cat = (await call('/api/catalog', {token: L})).data;
    assert.deepEqual(cat.courses.find(c => c.id === cid).rules, DEFAULT_RULES);
    const q = cat.quizzes.find(q => q.id === qid);
    assert.equal(q.passScore, 80); assert.equal(q.maxAttempts, 0);
  });

  await t.test('berurutan: modul dan quiz tidak bisa dilompati lewat API', async () => {
    await setRules({sequential: true, requireQuiz: true, passScore: 60, maxAttempts: 3});
    const r = await done(1);
    assert.equal(r.status, 403); assert.match(r.data.error, /"Satu"/);
    assert.equal((await attempt(5)).status, 403);
    for (const i of [0, 1, 1, 2]) assert.equal((await done(i)).status, 200);
  });

  await t.test('quiz wajib: course belum selesai sampai lulus', async () => {
    let c = await raportCourse();
    assert.equal(c.percent, 75); assert.equal(c.completedAt, null); assert.equal(c.quizRequired, 1); assert.equal(c.quizPassed, 0);
    let rc = (await report()).courses.find(x => x.id === cid);
    assert.equal(rc.completed, 0); assert.equal(rc.avgProgress, 75);
    const low = await attempt(2);
    assert.equal(low.data.result.score, 40); assert.equal(low.data.result.passed, false);
    const ok = await attempt(3);
    assert.equal(ok.data.result.score, 60); assert.equal(ok.data.result.passed, true);
    c = await raportCourse();
    assert.equal(c.percent, 100); assert.ok(c.completedAt);
    rc = (await report()).courses.find(x => x.id === cid);
    assert.equal(rc.completed, 1); assert.equal(rc.avgProgress, 100);
  });

  await t.test('nilai lulus dipakai di semua laporan', async () => {
    assert.equal((await report()).quizzes.find(q => q.id === qid).passed, 1);
    assert.equal((await call('/api/admin/scores', {token: adm})).data.quizzes.find(q => q.id === qid).passScore, 60);
    assert.equal((await call('/api/admin/users', {token: adm})).data.users.find(u => u.id === uid).quizzesPassed, 1);
    assert.equal((await call(`/api/admin/users/${uid}`, {token: adm})).data.quizzes.find(q => q.id === qid).passScore, 60);
    assert.equal((await call(`/api/quizzes/${qid}/attempts`, {token: L})).data.attempts[0].passed, true);
    assert.equal((await call('/api/me/raport', {token: L})).data.quizzes.find(q => q.id === qid).passed, true);
  });

  await t.test('batas percobaan; kirim ulang ID yang sama tidak ditolak', async () => {
    const id = randomUUID();
    assert.equal((await attempt(1, id)).status, 200);
    assert.equal((await attempt(1, id)).status, 200);
    const r = await attempt(5);
    assert.equal(r.status, 403); assert.match(r.data.error, /3 percobaan/);
    await setRules({passScore: 80, maxAttempts: 0});
    assert.equal((await attempt(1)).status, 200);
    assert.equal((await call('/api/admin/users', {token: adm})).data.users.find(u => u.id === uid).quizzesPassed, 0);
  });

  await t.test('onboarding memakai nilai lulus course', async () => {
    await setRules({passScore: 60});
    await call('/api/admin/onboarding/settings', {token: adm, body: {courses: [cid], days: 7}});
    await call(`/api/admin/users/${uid}/onboarding`, {token: adm, body: {action: 'assign'}});
    const o = (await call('/api/me', {token: L})).data.state.onboarding;
    assert.equal(o.status, 'completed'); assert.equal(o.courses[0].quizzes[0].passScore, 60);
  });

  await t.test('essay: menunggu penilaian ikut dihitung, nilai lulus tampil di Penilaian', async () => {
    const eid = await mk('quiz', {...base, title: 'Essay aturan', course: cid, questions: [{type: 'essay', q: 'Jelaskan', points: 5}]});
    await setRules({passScore: 60, maxAttempts: 1});
    const send = () => call(`/api/quizzes/${eid}/attempts`, {token: L, body: {attemptId: randomUUID(), answers: ['jawaban']}});
    assert.equal((await send()).status, 200);
    assert.equal((await send()).status, 403);
    const item = (await call('/api/admin/grading', {token: adm})).data.items[0];
    assert.equal(item.passScore, 60);
    assert.equal((await call(`/api/admin/grading/${item.userId}/${item.attemptId}`, {token: adm})).data.attempt.passScore, 60);
  });

  await t.test('pratinjau memakai pengaturan draft; ekspor-impor mempertahankannya', async () => {
    const {data: {item}} = await call(`/api/admin/content/course/${cid}`, {token: adm});
    await call(`/api/admin/content/course/${cid}`, {token: adm, body: {draft: {...item.draft, rules: {sequential: true, passScore: 90, maxAttempts: 2}}}});
    const p = (await call(`/api/admin/preview/course/${cid}`, {token: adm})).data;
    assert.equal(p.course.rules.sequential, true); assert.equal(p.quizzes[0].passScore, 90);
    const c = (await call('/api/admin/export/courses', {token: adm})).data.courses.find(c => c.id === cid);
    assert.equal((await call('/api/admin/import/courses', {token: adm, body: {courses: [c]}})).data.ok, true);
    assert.equal((await call(`/api/admin/content/course/${cid}`, {token: adm})).data.item.draft.rules.passScore, 90);
  });
});
