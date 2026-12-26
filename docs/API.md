# API SPUN Learning Hub

Base URL: domain Vercel (lokal `http://localhost:4173`). Semua respons berupa JSON dengan Cache-Control: no-store. Error berbentuk `{"error":"pesan"}`.

Autentikasi memakai Supabase Auth. Setiap request (kecuali `/api/auth/config`) wajib membawa `Authorization: Bearer <access_token>` dari sesi Supabase. Login, daftar, undangan, reset password, dan logout dilakukan langsung ke Supabase Auth oleh `client/auth.js`, bukan lewat API ini. Profil (`users`) dibuat/diperbarui otomatis dari token pada request pertama.

Mutasi juga membutuhkan Content-Type: application/json, X-Learning-Hub: 1, dan Origin yang sama dengan aplikasi. Maksimum body JSON: 16 KiB.

| Method | Endpoint | Fungsi |
| --- | --- | --- |
| GET | /api/auth/config | Publik: URL Supabase, publishable key, status tombol daftar |
| GET | /api/me | Profil dan state pembelajaran |
| GET | /api/catalog | Materi dan soal, tanpa kunci jawaban |
| POST | /api/courses/:id/enroll | Mengikuti course |
| POST | /api/courses/:id/lessons/:index/complete | Selesai modul; indeks mulai 0 |
| POST | /api/bookmarks | Simpan/hapus simpanan |
| POST | /api/articles/:id/read | Tandai dibaca |
| POST | /api/quizzes/:id/attempts | Kumpulkan jawaban |
| GET | /api/quizzes/:id/attempts | Maksimal 50 percobaan terakhir milik akun aktif |
| GET | /api/me/raport?from=YYYY-MM-DD&to=YYYY-MM-DD | Raport akun sendiri (parameter opsional; tanpa parameter = seluruh waktu, zona WIB) |

## Body request

Enroll, complete, dan read menggunakan `{}`.

Bookmark:

```json
{"kind":"article","id":"empathy","saved":true}
```

kind: article atau course. saved:false menghapus simpanan. ID harus ada dalam katalog.

Submit quiz:

```javascript
const attemptId = crypto.randomUUID();
const response = await fetch('/api/quizzes/cx-quiz/attempts', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Learning-Hub': '1', Authorization: `Bearer ${accessToken}` },
  body: JSON.stringify({ attemptId, answers: [0, 2, 1, 2, 1] })
});
const data = await response.json();
```

Jawaban adalah indeks opsi mulai 0; untuk soal essay berupa teks 1–5.000 karakter (contoh `[0, 2, "jawaban essay…"]`). Body quiz maksimal 256 KiB. Pertahankan attemptId saat mengulang request akibat gangguan jaringan. ID dan jawaban sama tidak menambah percobaan; ID sama dengan jawaban/quiz berbeda menghasilkan 409. Percobaan baru memakai UUID baru. Nilai dari klien diabaikan; server menghitungnya sendiri.

Respons quiz: `{result,state}`. Jika ada essay, `result.status = "pending"`, `score = null`, `earnedPoints` = poin pilihan ganda, dan rubrik belum dikirim; setelah dinilai `status = "graded"`, setiap item essay berisi `earned`, `feedback`, dan `why` (rubrik). Field lain: `maxPoints`, `mcTotal`, `essays`, `gradedAt`. `state.pending[quizId]` = jumlah percobaan yang menunggu penilaian. result berisi score, correct, total, passed, answers, review. Endpoint mutasi lainnya mengembalikan `{state}`. Skor terbaik berasal dari seluruh percobaan pengguna. Batas lulus latihan 80. Semua query data pembelajaran dibatasi ke identitas pengguna aktif; user ID dari body tidak digunakan.

| Status | Arti |
| --- | --- |
| 400 | JSON/request salah |
| 401 | Token tidak ada, tidak valid, atau kedaluwarsa |
| 403 | Origin/header mutasi tidak sesuai, materi masih terkunci (onboarding atau course berurutan), atau batas percobaan quiz habis |
| 404 | Endpoint atau materi tidak tersedia |
| 409 | Konflik ID percobaan |
| 413 | Body terlalu besar |
| 415 | Content-Type salah |
| 422 | Input tidak valid |
| 500/503 | Kendala server/database atau konfigurasi Supabase belum lengkap |

## Pengaturan course (`rules`)

Course di katalog membawa `rules: {sequential, requireQuiz, passScore, maxAttempts}` (default `false, false, 80, 0`; `maxAttempts` 0 = tanpa batas). Setiap quiz membawa `passScore` dan `maxAttempts` dari course yang ditautkan. Pada draft course, `rules` dikirim lewat endpoint simpan draft (`passScore` 1–100, `maxAttempts` 0–50).

## API admin

Semua endpoint `/api/admin/*` butuh akun dengan `role = 'admin'` (dicek di database setiap request; selain admin → 403). Akun berstatus `disabled` ditolak di semua endpoint (403, `code: "disabled"`). `kind` = `course` | `quiz` | `article`.

| Method | Endpoint | Fungsi |
| --- | --- | --- |
| GET | /api/admin/content | Ringkasan semua materi + status (`draft`, `published`, `changed`) |
| GET | /api/admin/content/:kind/:id | Draft lengkap untuk editor |
| POST | /api/admin/content/:kind | Buat materi baru `{draft}` (ID dibuat dari judul) |
| POST | /api/admin/content/:kind/:id | Simpan draft `{draft, baseRevision}`; 409 jika sudah diubah admin lain |
| POST | /api/admin/content/:kind/:id/publish | Tayangkan draft (validasi ketat) |
| POST | /api/admin/content/:kind/:id/unpublish | Sembunyikan dari peserta |
| POST | /api/admin/content/:kind/:id/delete | Hapus permanen (hanya jika tidak tayang) |
| POST | /api/admin/content/:kind/reorder | `{ids: [...]}` urutan tampil |
| POST | /api/admin/media/upload-url | `{contentType, size}` → `{uploadUrl, publicUrl}` (PNG/JPG/WEBP/GIF, ≤ 5 MB) |
| GET | /api/admin/users | Semua akun (termasuk yang belum aktivasi) + ringkasan progres |
| POST | /api/admin/users/invite | `{name, email, role}` kirim undangan |
| GET | /api/admin/users/:id | Progres per course & quiz |
| GET | /api/admin/users/:id/raport?from&to | Raport peserta mana pun (format sama dengan /api/me/raport) |
| POST | /api/admin/users/:id/role | `{role: "admin" | "learner"}` |
| POST | /api/admin/users/:id/status | `{status: "active" | "disabled"}` (juga ban/unban di Supabase Auth) |
| POST | /api/admin/users/:id/resend | Kirim ulang undangan (hanya untuk yang belum pernah masuk) |
| GET | /api/admin/report | Statistik per course & quiz + daftar peserta |
| GET | /api/admin/scores?from&to | Matriks nilai: `quizzes`, `users`, `cells[userId][quizId] = {best, last, attempts, pending, lastAt}` (hanya quiz tayang; percobaan dalam periode; `best` null jika semua percobaan masih menunggu penilaian) |
| GET | /api/admin/grading/count | `{pending}` jumlah percobaan essay yang belum dinilai |
| GET | /api/admin/grading?status=pending\|graded | Antrean penilaian (maks. 200) |
| GET | /api/admin/grading/:userId/:attemptId | Detail percobaan termasuk jawaban & rubrik |
| POST | /api/admin/grading/:userId/:attemptId | `{grades: [{index, earned, feedback}]}` nilai 0–poin (kelipatan 0,5) untuk setiap essay; bisa diulang untuk mengubah nilai → `{score, pending}` |
| GET | /api/admin/export/quizzes | Semua quiz (draft) untuk ekspor |
| POST | /api/admin/import/quizzes | `{dryRun, quizzes: [{row, id?, title, category, description, minutes, course, questions: [{row, type: "PG"\|"Essay", q, options[], answer: "A"–"F", explanation, points}]}]}` → `{ok, errors[{row,message}], items, summary}`; tanpa error & `dryRun:false` → disimpan sebagai draft (quiz yang ada: seluruh pertanyaan diganti). Maks. 100 quiz, body 4 MiB |

| GET | /api/admin/onboarding | `{settings: {courses, days}, courses, people, programTotal}`; status peserta: `not_started` (belum login), `active`, `overdue`, `completed` |
| POST | /api/admin/onboarding/settings | `{courses: [courseId...], days: 1–90}` |
| POST | /api/admin/users/:id/onboarding | `{action: "assign" \| "cancel" \| "extend" \| "unlock", days?}` (extend 1–60 hari, dari tenggat atau hari ini jika sudah lewat) |

Onboarding (peserta): `state.onboarding = {required, status, active, startedAt, dueAt, daysLeft, completedAt, manual, done, total, courses: [{id, title, lessonsDone, lessonsTotal, quizzes: [{id, best, passed, pending}], done}]}`. Saat `active`, `/api/catalog` menandai materi lain `locked: true` tanpa isi, dan enroll/selesai modul/baca artikel/kirim quiz di luar onboarding ditolak 403. Undangan: `POST /api/admin/users/invite` menerima `onboarding` (default true untuk peserta).

| GET | /api/admin/teams | `{teams: [{id, name, members, content}]}` |
| POST | /api/admin/teams | `{name}` → tim baru (id dari nama) |
| POST | /api/admin/teams/:id | `{name}` ubah nama |
| POST | /api/admin/teams/:id/delete | hapus (ditolak 409 bila masih dipakai audiens materi atau onboarding) |
| POST | /api/admin/users/:id/teams | `{teams: [teamId...]}` |
| GET | /api/admin/report?team=<id> | laporan hanya untuk anggota & materi tim itu |

| GET | /api/admin/export/courses | Semua course (draft) dengan modul: `{id, title, category, description, level, teams, lessons: [{id, title, duration, intro, body (teks), video, docs: [url]}]}` |
| GET | /api/admin/preview/course/:id | Draft course dalam bentuk yang dilihat peserta + quiz yang ditautkan (termasuk draft, tanpa kunci jawaban) → `{status, course, quizzes}`. Dipakai `/?preview=ID#course/ID`; hanya membaca |
| POST | /api/admin/import/courses | `{dryRun, courses: [{row, id?, title, category, description, level, teams ("Concierge, Visa Ops" / "Semua tim"), lessons: [{row, id?, title, duration, intro, body, video, docs}]}]}` → `{ok, errors, items: [{id, title, category, action, modules, newModules, removed, replaced, tidied, published, teams, warning, lessons?}], summary}`; `lessons` (isi modul + `change`: new/kept/tidied/changed) hanya dikirim saat pratinjau; maks. 50 course, body 8 MiB |

SOP: jenis konten `sop` di semua endpoint `/api/admin/content/...`; draft `{title, category, description?, active, teams, docs, sections}`; publish butuh minimal 1 dokumen atau 1 bagian. `/api/catalog` mengembalikan `sops` (disaring per tim, tidak terkunci onboarding).

Tim: setiap materi punya `teams` (kosong = semua tim; quiz dengan `course` mengikuti course). Peserta hanya menerima materi yang cocok; admin menerima semua. Undangan menerima `teams`. Onboarding: `{courses, byTeam: {teamId: [courseId]}, days}`.

Dokumen terkait (artikel `docs`, modul `lessons[].docs`, maks. 20): kirim `{title, url}` atau `{title, ref: "article:<id>" | "course:<id>"}`; server menyimpan `type` (`doc`, `sheet`, `slides`, `form`, `drive`, `folder`, `pdf`, `link`, `article`, `course`) dan `preview` (URL pratinjau, hanya untuk docs.google.com/drive.google.com). Baris tanpa link tidak ikut tayang.

Format soal quiz: pilihan ganda `{type:"mc", q, options[2–6], answer, why, points=1}`, essay `{type:"essay", q, points=5, rubric}`.

Format bagian (section) modul/artikel: `{heading, html, image?: {url, alt, caption}, video?: {youtubeId, title}}`. `html` disaring server (tag: p, br, strong, em, u, s, span, a, ul, ol, li, blockquote, hr, table, img; style: text-align, font-family terbatas, font-size 13/18/22px, color, background-color). Format lama `body` (teks biasa) tetap diterima dan dikonversi otomatis. Saat menyimpan, `video` boleh dikirim sebagai `{url: "<link YouTube>"}`. URL gambar harus dari bucket `lms-media` proyek ini.

Endpoint peserta `POST /api/courses/:id/lessons/:index/complete` menerima `{lessonId}` (disarankan) agar progres tetap tepat walau modul diurutkan ulang.
