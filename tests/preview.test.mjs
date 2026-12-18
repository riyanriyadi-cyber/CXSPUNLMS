// Pratinjau draft course sebagai peserta: khusus admin, tanpa kunci jawaban, tidak mengubah apa pun.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setupApp} from './helpers.mjs';

test('pratinjau course', async () => {
  const {pg, call, addUser} = await setupApp();
  const A = await addUser('a', {name: 'Nia', email: 'nia@spun.global'}), L = await addUser('l', {name: 'Lia', email: 'lia@spun.global'});
  await call('/api/me', {token: A.token}); await call('/api/me', {token: L.token});
  await pg.query("update public.users set role='admin' where email='nia@spun.global'");
  const post = async (p, draft) => {const r = await call(p, {token: A.token, body: {draft}}); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data.item.id;};
  // sengaja belum lengkap: kategori & deskripsi kosong, satu baris dokumen kosong
  const id = await post('/api/admin/content/course', {title: 'Draf <b>', lessons: [{title: 'M1', duration: 10, sections: [{heading: 'A & B', html: '<p>Isi <strong>tebal</strong></p>'}], docs: [{url: ''}]}, {title: 'M2', duration: 5}]});
  await post('/api/admin/content/quiz', {title: 'Kuis draf', course: id, questions: [{q: 'Ya?', options: ['a', 'b'], answer: 1, why: 'rahasia'}]});
  await post('/api/admin/content/quiz', {title: 'Kuis kosong', course: id, questions: []});

  const r = await call(`/api/admin/preview/course/${id}`, {token: A.token});
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.status, 'draft');
  const c = r.data.course;
  assert.equal(c.id, id); assert.equal(c.title, 'Draf &lt;b&gt;'); assert.equal(c.minutes, 15); assert.deepEqual(c.lessons[0].docs, []);
  assert.equal(c.lessons[0].sections[0].heading, 'A &amp; B'); assert.equal(c.lessons[0].sections[0].html, '<p>Isi <strong>tebal</strong></p>');
  assert.deepEqual(r.data.quizzes.map(q => q.title), ['Kuis draf']); assert.ok(!/rahasia|"answer"/.test(JSON.stringify(r.data)), 'kunci jawaban tidak dikirim');

  assert.equal((await call(`/api/admin/preview/course/${id}`, {token: L.token})).status, 403);
  assert.equal((await call(`/api/admin/preview/course/${id}`)).status, 401);
  assert.equal((await call('/api/admin/preview/course/tidak-ada', {token: A.token})).status, 404);
  for (const token of [A.token, L.token]) assert.ok(!(await call('/api/catalog', {token})).data.courses.some(x => x.id === id), 'draft tetap tidak ada di katalog');
});
