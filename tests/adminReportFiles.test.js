const assert = require('node:assert/strict');
const { test } = require('node:test');
const XLSX = require('xlsx');
const { csv, xlsx } = require('../src/utils/reportFiles');
const { parseFilters } = require('../src/services/adminReports.service');

const columns = ['nama', 'no_hp', 'total_score', 'created_at', 'notes'];
const row = {
  nama: 'Bahasa Indonesia, “Élan” \n baris "dua"',
  no_hp: '08123456789',
  total_score: '550.25',
  created_at: new Date('2026-11-30T04:00:00Z'),
  notes: '=1+1',
};

test('CSV UTF-8 mempertahankan kolom dan mengamankan formula', () => {
  const text = csv(columns, [row, { ...row, notes: '  ＝1+1' }]);
  assert.equal(text.charCodeAt(0), 0xfeff);
  const parsed = XLSX.read(Buffer.from(text), { type: 'buffer', raw: true });
  const values = XLSX.utils.sheet_to_json(parsed.Sheets[parsed.SheetNames[0]], { header: 1 });
  assert.deepEqual(values[0], columns);
  assert.equal(values[1][0], row.nama);
  assert.equal(values[1][1], row.no_hp);
  assert.equal(values[1][4], "'=1+1");
  assert.equal(values[2][4], "'  ＝1+1");
});

test('XLSX memakai ZIP tanpa data descriptor, sel teks, angka, tanggal, dan header kosong', () => {
  const bytes = xlsx(columns, [row], 'Rekap Tryout');
  assert.equal(bytes.readUInt16LE(6) & 8, 0);
  const book = XLSX.read(bytes, { type: 'buffer', cellDates: true });
  assert.deepEqual(book.SheetNames, ['Rekap Tryout']);
  const sheet = book.Sheets['Rekap Tryout'];
  assert.equal(sheet.A2.v, row.nama);
  assert.equal(sheet.B2.v, row.no_hp);
  assert.equal(sheet.B2.t, 's');
  assert.equal(sheet.C2.v, 550.25);
  assert.equal(sheet.C2.t, 'n');
  assert.equal(sheet.D2.t, 'd');
  assert.equal(sheet.E2.v, '=1+1');
  assert.equal(sheet.E2.f, undefined);
  assert.equal(sheet['!autofilter'].ref, 'A1:E2');
  const empty = XLSX.read(xlsx(columns, []), { type: 'buffer' }).Sheets.Laporan;
  assert.deepEqual(XLSX.utils.sheet_to_json(empty, { header: 1 }), [columns]);
});

test('serialisasi laporan besar mempertahankan baris terakhir', () => {
  const rows = Array.from({ length: 10001 }, (_, i) => ({ ...row, no_hp: String(i).padStart(7, '0') }));
  const book = XLSX.read(xlsx(columns, rows), { type: 'buffer' });
  assert.equal(book.Sheets.Laporan.B10002.v, '0010000');
  assert.equal(csv(columns, rows).match(/"0010000"/g).length, 1);
});

test('filter tanggal tidak nyata dan ID kampus pecahan ditolak sebelum menyentuh database', () => {
  assert.throws(() => parseFilters('users', { date_from: '2026-02-30' }), { status: 400 });
  assert.throws(() => parseFilters('users', { campus_id: '1.5' }), { status: 400 });
  assert.equal(parseFilters('users', { date_from: '2024-02-29', campus_id: '1' }).campus_id, 1);
});
