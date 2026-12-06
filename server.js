// Backend: Node.js murni (tanpa library). Jalankan: node server.js
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = process.env.PORT || 3000, DB = path.join(__dirname, 'data.json'), PUB = path.join(__dirname, 'public');

const FAC = {
  basket:    { name: 'Bola Basket',  type: 'Indoor Parquet', courts: ['Lapangan 1', 'Lapangan 2'] },
  futsal:    { name: 'Futsal',       type: 'Vinyl Sintetis', courts: ['Lapangan 1', 'Lapangan 2'] },
  voli:      { name: 'Bola Voli',    type: 'Indoor Court',   courts: ['Lapangan 1', 'Lapangan 2'] },
  badminton: { name: 'Bulu Tangkis', type: 'Karpet Karet',   courts: ['Lapangan 1', 'Lapangan 2', 'Lapangan 3'] }
};
const UNITS = ['Academic Services', 'Student Affairs', 'IT & Infrastructure', 'Finance', 'Human Capital', 'Marketing & Admission', 'Library', 'Facility & Security'];
const OPEN = 6, CLOSE = 19; // jam operasional 06.00 - 19.00, slot 1 jam

let db = { users: [], bookings: [], complaints: [] };
try { db = JSON.parse(fs.readFileSync(DB, 'utf8')); } catch {}
const save = () => fs.writeFileSync(DB, JSON.stringify(db, null, 1));
const fail = (code, error) => Object.assign(new Error(error), { code });
const startOf = b => new Date(`${b.date}T${String(b.hour).padStart(2, '0')}:00:00`);

function validateUser(u) {
  const clean = s => String(s || '').trim();
  if (!/^[\p{L} .'-]{3,}$/u.test(clean(u.name))) throw fail(422, 'Nama lengkap tidak valid.');
  const base = { id: crypto.randomUUID(), role: u.role, name: clean(u.name) };
  if (u.role === 'student') {
    if (!/^\d{10}$/.test(clean(u.nim))) throw fail(422, 'NIM harus 10 digit angka.');
    if (!clean(u.major)) throw fail(422, 'Jurusan wajib diisi.');
    if (!/^[^\s@]+@binus\.ac\.id$/i.test(clean(u.email))) throw fail(422, 'Mahasiswa harus memakai email @binus.ac.id.');
    return { ...base, nim: clean(u.nim), major: clean(u.major), email: clean(u.email) };
  }
  if (u.role === 'lecturer') {
    if (!/^\d{10}$/.test(clean(u.nidn))) throw fail(422, 'NIDN harus 10 digit angka.');
    return { ...base, nidn: clean(u.nidn) };
  }
  if (u.role === 'staff') {
    if (!/^\d{6,12}$/.test(clean(u.nip))) throw fail(422, 'NIP harus 6-12 digit angka.');
    if (!UNITS.includes(u.unit)) throw fail(422, 'Pilih unit kerja.');
    return { ...base, nip: clean(u.nip), unit: u.unit };
  }
  throw fail(422, 'Peran tidak dikenal.');
}

const view = b => ({ ...b, sportName: FAC[b.sport].name, type: FAC[b.sport].type, userName: (db.users.find(u => u.id === b.userId) || {}).name });

const routes = {
  'GET /api/facilities': () => ({ fac: FAC, units: UNITS, open: OPEN, close: CLOSE }),
  'POST /api/register': ({ body }) => { const u = validateUser(body); db.users.push(u); save(); return u; },
  'GET /api/availability': ({ q }) => db.bookings.filter(b => b.sport === q.get('sport') && b.date === q.get('date')).map(b => ({ court: b.court, hour: b.hour })),
  'GET /api/bookings': ({ q }) => db.bookings.filter(b => b.userId === q.get('userId')).map(view),
  'POST /api/bookings': ({ body: b }) => {
    if (!db.users.some(u => u.id === b.userId)) throw fail(403, 'Hanya pengguna terdaftar yang dapat memesan.');
    const f = FAC[b.sport];
    if (!f || !f.courts.includes(b.court) || !/^\d{4}-\d{2}-\d{2}$/.test(b.date)) throw fail(422, 'Data pesanan tidak valid.');
    if (!Number.isInteger(b.hour) || b.hour < OPEN || b.hour >= CLOSE) throw fail(422, 'Di luar jam operasional (06.00-19.00).');
    const nb = { id: crypto.randomUUID(), userId: b.userId, sport: b.sport, court: b.court, date: b.date, hour: b.hour, createdAt: new Date().toISOString() };
    if (startOf(nb) <= new Date()) throw fail(422, 'Slot ini sudah lewat.');
    if (db.bookings.some(x => x.sport === nb.sport && x.court === nb.court && x.date === nb.date && x.hour === nb.hour)) throw fail(409, 'Slot sudah dipesan pengguna lain.');
    if (db.bookings.some(x => x.userId === nb.userId && x.date === nb.date && x.hour === nb.hour)) throw fail(409, 'Kamu sudah memesan fasilitas lain di jam yang sama.');
    db.bookings.push(nb); save(); return view(nb);
  },
  'DELETE /api/bookings': ({ q, id }) => {
    const i = db.bookings.findIndex(b => b.id === id && b.userId === q.get('userId'));
    if (i < 0) throw fail(404, 'Pesanan tidak ditemukan.');
    if (startOf(db.bookings[i]) <= new Date()) throw fail(422, 'Pesanan tidak bisa dibatalkan setelah waktu penggunaan dimulai.');
    db.bookings.splice(i, 1); save(); return { ok: true };
  },
  'POST /api/complaints': ({ body }) => {
    const text = String(body.text || '').trim();
    if (!text || !db.users.some(u => u.id === body.userId)) throw fail(422, 'Keluhan tidak boleh kosong.');
    db.complaints.push({ id: crypto.randomUUID(), userId: body.userId, text, at: new Date().toISOString() }); save(); return { ok: true };
  },
  // Laporan harian (?type=daily&date=2026-12-07) atau bulanan (?type=monthly&date=2026-12)
  'GET /api/reports': ({ q }) => {
    const d = q.get('date') || '', rows = db.bookings.filter(b => b.date.startsWith(d)).map(view);
    const bySport = {}; rows.forEach(r => bySport[r.sportName] = (bySport[r.sportName] || 0) + 1);
    return { type: q.get('type'), period: d, total: rows.length, bySport, bookings: rows };
  }
};

const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  if (url.pathname.startsWith('/api/')) {
    try {
      let raw = ''; for await (const c of req) raw += c;
      const parts = url.pathname.split('/'), id = parts[3];
      const handler = routes[`${req.method} ${id ? '/' + parts.slice(1, 3).join('/') : url.pathname}`];
      if (!handler) throw fail(404, 'Endpoint tidak ditemukan.');
      send(200, handler({ body: raw ? JSON.parse(raw) : {}, q: url.searchParams, id }));
    } catch (e) { send(e.code || 500, { error: e.code ? e.message : 'Kesalahan server.' }); }
    return;
  }
  const file = path.join(PUB, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
  if (!file.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' }); res.end(buf);
  });
}).listen(PORT, () => console.log(`Server jalan di http://localhost:${PORT}`));