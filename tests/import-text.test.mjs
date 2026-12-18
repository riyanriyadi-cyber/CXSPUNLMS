// Uji tanda format di kolom "isi" Excel: teks → bagian modul, dan kebalikannya saat ekspor.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {textToSections, sectionsToText, hasStructure, isCapsLine} from '../server/import-text.mjs';
import {sanitizeRich} from '../server/rich.mjs';

const one = t => {const s = textToSections(t); assert.equal(s.length, 1, JSON.stringify(s)); assert.equal(s[0].heading, ''); return s[0].html;};

test('teks biasa tetap paragraf', () => {
  assert.equal(one('Paragraf satu.\n\nParagraf dua\nbaris baru.'), '<p>Paragraf satu.</p><p>Paragraf dua<br>baris baru.</p>');
  assert.equal(hasStructure(textToSections('Halo.\n\nDunia.')), false);
  assert.deepEqual(textToSections('  \n\n '), []); assert.deepEqual(textToSections(undefined), []);
  assert.equal(one('a <script>x</script> & "b"'), '<p>a &lt;script&gt;x&lt;/script&gt; &amp; &quot;b&quot;</p>');
});

test('judul bagian & subjudul', () => {
  assert.deepEqual(textToSections('Pembuka\n■ LEARNING OBJECTIVES\nIsi A\n\n# Kedua\nIsi B'), [
    {heading: '', html: '<p>Pembuka</p>'}, {heading: 'LEARNING OBJECTIVES', html: '<p>Isi A</p>'}, {heading: 'Kedua', html: '<p>Isi B</p>'}]);
  assert.deepEqual(textToSections('■ **Tebal**'), [{heading: 'Tebal', html: ''}]);
  assert.equal(one('TANTANGAN\nTeks.\n\n## Sub kecil\nTeks.'), '<p><strong>TANTANGAN</strong></p><p>Teks.</p><p><strong>Sub kecil</strong></p><p>Teks.</p>');
  assert.equal(one('#1 prioritas kita'), '<p>#1 prioritas kita</p>');
  assert.ok(one('■ ' + 'x'.repeat(161)).startsWith('<p><strong>x'), 'judul terlalu panjang jadi teks tebal, bukan gagal impor');
});

test('huruf besar yang bukan subjudul', () => {
  for (const t of ['C2–C5', 'OK', '2026', 'JANGAN TERLAMBAT!', 'Visa UK', '• KTP', '1. KTP', 'A'.repeat(81)]) assert.equal(isCapsLine(t), false, t);
  for (const t of ['SENT ≠ UNDERSTOOD', 'EMPATHY & SYMPATHY', 'IMPLIKASI:', 'LISTEN • ACKNOWLEDGE • CLARIFY']) assert.equal(isCapsLine(t), true, t);
  assert.equal(one('PASPOR\nKTP ASLI\nFOTO'), '<p>PASPOR<br>KTP ASLI<br>FOTO</p>', 'deretan singkatan bukan subjudul');
});

test('daftar poin & bernomor', () => {
  assert.equal(one('Teks:\n• a\n- b\n\n• c\nPenutup'), '<p>Teks:</p><ul><li><p>a</p></li><li><p>b</p></li><li><p>c</p></li></ul><p>Penutup</p>');
  assert.equal(one('• a\n  • a1\n  • a2\n• b'), '<ul><li><p>a</p><ul><li><p>a1</p></li><li><p>a2</p></li></ul></li><li><p>b</p></li></ul>');
  assert.equal(one('  • a\n  • b'), '<ul><li><p>a</p></li><li><p>b</p></li></ul>', 'daftar yang menjorok rata tetap satu tingkat');
  assert.equal(one('1. Satu\n- rinci a\n- rinci b\n2) Dua'), '<ol><li><p>Satu</p><ul><li><p>rinci a</p></li><li><p>rinci b</p></li></ul></li><li><p>Dua</p></li></ol>');
  assert.equal(one('1. Satu\n\nPenjelasan.\n\n2. Dua'), '<ol><li><p>Satu</p></li></ol><p>Penjelasan.</p><ol start="2"><li><p>Dua</p></li></ol>', 'nomor tetap seperti yang ditulis');
  assert.equal(one('1. a\n1. b'), '<ol><li><p>a</p></li></ol><ol><li><p>b</p></li></ol>');
  assert.equal(one('1. a\n\n• b'), '<ol><li><p>a</p></li></ol><ul><li><p>b</p></li></ul>');
  assert.equal(one('• a\n  lanjutan a\n• b'), '<ul><li><p>a<br>lanjutan a</p></li><li><p>b</p></li></ul>');
  assert.equal(one('-5 derajat\n2026. Tahun'), '<p>-5 derajat<br>2026. Tahun</p>');
});

test('tebal & sorotan', () => {
  assert.equal(one('Kirim **sebelum jam 17.00** ya, 2 ** 3'), '<p>Kirim <strong>sebelum jam 17.00</strong> ya, 2 ** 3</p>');
  assert.equal(one('**Catatan:** isi'), '<p><strong>Catatan:</strong> isi</p>');
  assert.equal(one('> Baris 1\n> Baris 2\n>\n> Baru\nBiasa'), '<blockquote><p>Baris 1<br>Baris 2</p><p>Baru</p></blockquote><p>Biasa</p>');
});

test('ekspor lalu impor menghasilkan tampilan yang sama', () => {
  for (const t of ['Pembuka.\n\n■ Satu\nTANTANGAN\n• **Direct**: status\n• Detail\n  • rinci\n  • rinci 2\n\n1. a\n2. b\n\n> Pokok\n> baris\n>\n> dua\n\n■ Dua\n\n3. tiga\n4. empat',
    '1. Satu\n- x\n- y\n2. Dua', '## Sub kecil\nTeks & <b>', 'A\nB\n\nC']) {
    const s = textToSections(t), back = textToSections(sectionsToText(s));
    assert.deepEqual(back, s, sectionsToText(s));
    assert.equal(sectionsToText(back), sectionsToText(s));
    for (const x of s) assert.equal(sanitizeRich(x.html, {mediaPrefix: 'https://x/'}).replace(/<br \/>/g, '<br>'), x.html, 'semua tag lolos penyaring');
  }
});

test('HTML dari editor → teks bertanda', () => {
  assert.equal(sectionsToText([{heading: 'Judul', html: '<p>Halo&nbsp;<strong>dunia </strong>&amp; <em>kawan</em></p><ul><li><p>satu</p><ol start="3"><li><p>tiga</p></li></ol></li></ul><table><tbody><tr><th><p>A</p></th><td>B</td></tr><tr><td>1</td><td>2</td></tr></tbody></table><hr /><img src="x" alt="" />'}, {heading: '', html: 'tanpa p'}]),
    '■ Judul\n\nHalo **dunia** & kawan\n\n• satu\n  3. tiga\n\nA | B\n1 | 2\n\ntanpa p');
});
