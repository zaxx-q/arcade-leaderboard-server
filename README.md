# arCade leaderboard server

Server leaderboard online untuk game [arCade](https://github.com/zaxx-q/arCade): Cloudflare Worker + database D1. Repositori ini terpisah dari game supaya repositori game tetap berisi C saja. Klien C ada di repositori game (modul `lbnet` di `core/` dan transport libcurl di `app/`); format datanya sama dengan yang ditulis di sini.

URL yang sedang berjalan: `https://arcade-leaderboard.zaxxqgeminicli.workers.dev` (publik; subdomain `workers.dev` mengikuti akun Cloudflare).

## Protokol

Teks biasa dengan `|`, tanpa JSON. Semua jawaban berupa `text/plain`.

| Endpoint | Isi permintaan | Jawaban 200 |
|---|---|---|
| `POST /v1/register` | kosong | `ok\|<token>` (sekali per install; 32 karakter `A-Za-z0-9_-`) |
| `POST /v1/scores` | `tabel\|pemain\|skor` + header `Authorization: Bearer <token>` | `ok\|<peringkat>\|<jumlah pemain>` (peringkat skor terbaik pemain itu) |
| `GET /v1/top?board=<tabel>&limit=<n>` | - (publik, tanpa token; `tabel` di-percent-encode) | `ok\|<jumlah pemain>` lalu satu baris `peringkat\|pemain\|skor\|waktu` per pemain, paling banyak 50 |

Tabel adalah id game (`loop_lap`) atau, untuk game yang punya papan per mode, `id:papan` (`beat_dodge:Dodge / Bopeebo / hard`). Jawaban gagal berisi `err|<alasan>` dengan status HTTP yang artinya sama dengan yang dipakai klien:

| Status | Arti bagi klien |
|---|---|
| tidak ada jawaban, 408, 429, 5xx, 3xx | server tidak terjangkau atau sibuk: simpan skor, coba lagi nanti |
| 401 `unknown_token` | token tidak dikenal: daftar ulang |
| 4xx lain (`bad_table`, `bad_score`, `bad_player`, `bad_format`, 413) | ditolak untuk selamanya: klien membuang skor itu |

Karena itu sebuah bug di server **tidak boleh** menjawab permintaan yang benar dengan 4xx. Server hanya menyimpan skor **terbaik** tiap install per tabel, jadi mengirim skor yang sama dua kali tidak berbahaya (klien memang mengulang kirim kalau jaringan putus). Urutan tabel: skor tertinggi dulu; kalau sama, yang lebih dulu mencapainya.

## Menjalankan

Syarat: `bun`, `wrangler` >= 4.36 (binding `ratelimits`), dan sudah `wrangler login`.

```sh
bun install
bun test              # 67 tes: protokol, SQL asli lewat bun:sqlite, semua jalur penolakan
bun run typecheck
```

Deploy pertama kali (sudah dilakukan; `database_id` ada di `wrangler.jsonc`):

```sh
wrangler d1 create arcade-leaderboard        # salin database_id ke wrangler.jsonc
bun run db:remote                            # terapkan migrations/ ke database di Cloudflare
bun run deploy
BASE_URL=https://<worker>.workers.dev bun run e2e
```

Perubahan berikutnya: edit kode, `bun test`, lalu `bun run deploy`. Perubahan skema selalu **file migrasi baru** (`migrations/0003_...sql`), jangan mengubah yang sudah diterapkan.

**`wrangler dev` tidak jalan di bawah Bun.** Wrangler menjawab 503 ("can't forward requests to your Worker under Bun"). Kalau ingin menjalankan server lokal, `wrangler dev` perlu Node (belum dicoba di sini). Alternatifnya: `bun test` sudah menjalankan handler dan SQL asli, dan `bun run e2e` menguji server yang sudah ter-deploy.

`bun run e2e` menambahkan beberapa baris bernama `e2e-...` ke tabel `different_color` dan satu papan Beat Dodge. Hapus setelah menguji server produksi (lihat Moderasi).

## Menambah game atau lagu

- **Game baru**: tambahkan satu entri di `GAMES` (`src/protocol.ts`) berisi `id` game dan skor tertinggi yang mungkin.
- **Game dengan papan per mode** (sekarang hanya Beat Dodge & Catch): papannya `"<mode> / <judul lagu> / <kesulitan>"`, persis seperti `bd_board_name` di game. Hanya 54 papan yang sah: 9 lagu x Dodge/Catch x easy/normal/hard, dengan skor tertinggi 1000, 1500, dan 2000 sesuai pengali kesulitan. Game yang punya papan **tidak** punya tabel polos. Lagu baru di `assets/beatmaps/songs.txt` harus ditambahkan ke `BEAT_DODGE_SONGS`. Nama papan di klien adalah teks bebas, jadi menerima sembarang nama akan membiarkan satu klien membuat tabel tanpa batas.
- Selalu **deploy server dulu**, baru rilis klien yang mengirim game atau lagu itu: klien membuang skor yang ditolak server.

## Moderasi

Tidak ada endpoint admin (lebih sedikit yang bisa diserang). Semuanya lewat `wrangler`:

```sh
wrangler d1 execute arcade-leaderboard --remote --command "SELECT board, player, score, install FROM scores ORDER BY board, score DESC LIMIT 50"
wrangler d1 execute arcade-leaderboard --remote --command "DELETE FROM scores WHERE board='loop_lap' AND player='nama'"
wrangler d1 execute arcade-leaderboard --remote --command "DELETE FROM scores WHERE player LIKE 'e2e-%'"
# memblokir satu install: hapus skornya dan tokennya (kolom install = hash token)
wrangler d1 execute arcade-leaderboard --remote --command "DELETE FROM scores WHERE install='<hash>'; DELETE FROM installs WHERE token_hash='<hash>'"
wrangler d1 export arcade-leaderboard --remote --output backup.sql      # cadangan
```

## Apa yang dijaga, dan apa yang tidak

Dijaga (dihitung pasti di kode):
- tabel dikenal, skor bulat tidak negatif dan tidak lebih dari yang mungkin di tabel itu, nama 1 sampai 15 karakter ASCII yang bisa diketik, satu baris saja, isi permintaan paling banyak 512 byte;
- satu baris per install per tabel, dan skor yang lebih buruk tidak menulis apa pun;
- token tidak disimpan, hanya hash SHA-256-nya;
- install baru paling banyak `MAX_REGISTRATIONS_PER_HOUR` (300) per jam untuk seluruh server, dihitung dari tabel `installs`. Inilah batas yang pasti: setiap pemain palsu butuh satu install.

**Tidak** dijaga:
- Binding rate limit Cloudflare hanya *best effort*: penghitungnya per mesin dan disinkronkan pelan-pelan. Diukur pada server ini: tepat di satu koneksi yang dipakai ulang (59 dari 200 lolos pada batas 60), tetapi hampir tidak berpengaruh pada 20 koneksi paralel (398 dari 400 lolos). Anggap itu penghambat skrip sederhana, bukan perlindungan.
- Skor palsu yang masuk akal. Kode game publik dan file di komputer pemain bisa diubah, jadi siapa pun bisa mengirim permintaan sendiri dengan skor di bawah batas tabel. Pencegahan yang sebenarnya (server memutar ulang rekaman input) belum ada dan butuh perubahan di setiap game. Untuk sekarang: batas skor, batas pendaftaran, dan hapus manual.
- Serangan banjir permintaan. Paket gratis punya kuota harian; di atas itu Cloudflare menolak permintaan untuk semua orang sampai kuota pulih.
