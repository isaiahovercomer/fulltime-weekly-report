const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadGasContext(extra = {}) {
  const source = fs.readFileSync('Code.gs', 'utf8');
  const ctx = vm.createContext({
    Date,
    Set,
    Logger: { log() {} },
    DriveApp: {
      Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK', PRIVATE: 'PRIVATE' },
      Permission: { VIEW: 'VIEW', NONE: 'NONE' },
    },
    ...extra,
  });
  vm.runInContext(source, ctx);
  return ctx;
}

function makeMockFile({ id, name = 'report.jpg', desc = '', created = Date.now(), folderId = 'folder1', trashed = false }) {
  let description = desc;
  let isTrashedFlag = trashed;
  const sharingCalls = [];
  return {
    getId: () => id,
    getName: () => name,
    getDescription: () => description,
    setDescription: d => { description = d; },
    getDateCreated: () => new Date(created),
    isTrashed: () => isTrashedFlag,
    setTrashed: v => { isTrashedFlag = !!v; },
    setSharing: (a, p) => { sharingCalls.push([a, p]); },
    getParents: () => {
      let yielded = false;
      return {
        hasNext: () => !yielded && !!folderId,
        next: () => { yielded = true; return { getId: () => folderId }; },
      };
    },
    _sharingCalls: sharingCalls,
  };
}

function iter(arr) {
  let i = 0;
  return { hasNext: () => i < arr.length, next: () => arr[i++] };
}

test('sheet text escapes formula prefixes', () => {
  const ctx = loadGasContext();
  for (const s of ['=1+1', '+1', '-1', '@x']) assert.equal(ctx.sheetText(s), "'" + s);
  assert.equal(ctx.sheetText('hello'), 'hello');
});

test('duplicate project IDs are rejected', () => {
  const ctx = loadGasContext();
  ctx.sheet = () => ({ getDataRange: () => ({ getValues: () => [['id'], ['P1'], ['P1']] }) });
  assert.throws(() => ctx.findProjectRow('P1'), /重複/);
});

test('week reports require project membership or management', () => {
  const ctx = loadGasContext();
  ctx.getProject = () => ({ open: true }); ctx.canManage = () => false; ctx.memberIds = () => [];
  assert.throws(() => ctx.requireWeekAccess({ userId: 'U1' }, 'P1'), /權限/);
});

test('photo references only accept the application Drive URL format', () => {
  const ctx = loadGasContext();
  assert.equal(ctx.photoId('https://lh3.googleusercontent.com/d/abc_123-DEF'), 'abc_123-DEF');
  assert.equal(ctx.photoId('https://evil.example/d/abc'), '');
  assert.equal(ctx.photoId('https://lh3.googleusercontent.com/d/abc?x=1'), '');
});

test('report version changes when a report is edited', () => {
  const ctx = loadGasContext();
  const row = Array(10).fill(''); row[1] = new Date(1000);
  assert.equal(ctx.reportVersion(row), ':1000');
  row[9] = new Date(2000); assert.equal(ctx.reportVersion(row), ':2000');
});

test('week access permits members of open projects and managers of stopped projects', () => {
  const ctx = loadGasContext();
  ctx.getProject = () => ({ open: true }); ctx.memberIds = () => ['U1']; ctx.canManage = () => false;
  assert.doesNotThrow(() => ctx.requireWeekAccess({ userId: 'U1' }, 'P1'));
  ctx.getProject = () => ({ open: false });
  assert.throws(() => ctx.requireWeekAccess({ userId: 'U1' }, 'P1'), /權限/);
  ctx.canManage = () => true;
  assert.doesNotThrow(() => ctx.requireWeekAccess({ userId: 'U1' }, 'P1'));
});

test('cleanup retains photos referenced by another report and revokes sharing when trashing', () => {
  const ctx = loadGasContext();
  const file = makeMockFile({ id: 'file1', desc: '上傳者：name (U1)' });
  ctx.rows = () => [['R2', '', '', '', '', 'U1', '', JSON.stringify({ photo: ['https://lh3.googleusercontent.com/d/file1'] })]];
  ctx.ownedPhoto = () => file;
  const removed = ['R1', '', '', '', '', 'U1', '', JSON.stringify({ photo: ['https://lh3.googleusercontent.com/d/file1'] })];
  ctx.cleanupReportPhotos([removed]);
  assert.equal(file.isTrashed(), false);
  ctx.rows = () => [];
  ctx.cleanupReportPhotos([removed]);
  assert.equal(file.isTrashed(), true);
  assert.deepEqual(file._sharingCalls, [['PRIVATE', 'NONE']]);
});

test('report version identifies the report as well as its modification', () => {
  const ctx = loadGasContext();
  const a = Array(10).fill(''); a[0] = 'R1'; a[1] = new Date(1000);
  const b = a.slice(); b[0] = 'R2';
  assert.notEqual(ctx.reportVersion(a), ctx.reportVersion(b));
});

test('legacy reports without a date still have a stable version', () => {
  const ctx = loadGasContext();
  const row = Array(10).fill(''); row[0] = 'Rlegacy';
  assert.equal(ctx.reportVersion(row), 'Rlegacy:legacy');
  assert.equal(ctx.nextReportEditTime(row, 1000).getTime(), 1000);
});

test('uploadImage marks new photo as temp and submit promotes it to permanent', () => {
  const ctx = loadGasContext();
  const created = makeMockFile({ id: 'img1' });
  ctx.withLock = fn => fn();
  ctx.photoFolder = () => ({ getId: () => 'folder1', createFile: () => created });
  ctx.Utilities = {
    newBlob: () => ({}),
    base64Decode: () => [],
    formatDate: () => '20261201-120000',
  };
  const url = ctx.uploadImage({ userId: 'U123', displayName: 'Alice' }, 'data:image/jpeg;base64,AAAA', 'image/jpeg');
  assert.equal(url, 'https://lh3.googleusercontent.com/d/img1');
  assert.equal(created.getDescription(), '[暫存] 上傳者：Alice (U123)');
  assert.deepEqual(created._sharingCalls, [['ANYONE_WITH_LINK', 'VIEW']]);

  ctx.DriveApp.getFileById = () => created;
  const files = ctx.validatePhotos({ userId: 'U123' }, { f9: [url] });
  assert.equal(files.length, 1);
  ctx.promotePhotos(files);
  assert.equal(created.getDescription(), '上傳者：Alice (U123)');
});

test('validatePhotos rejects trashed or unowned photos', () => {
  const ctx = loadGasContext();
  ctx.photoFolder = () => ({ getId: () => 'folder1' });
  const trashed = makeMockFile({ id: 't1', desc: '[暫存] 上傳者：Alice (U123)', trashed: true });
  const other = makeMockFile({ id: 'o1', desc: '[暫存] 上傳者：Bob (U456)' });
  ctx.DriveApp.getFileById = id => (id === 't1' ? trashed : other);
  assert.throws(() => ctx.validatePhotos({ userId: 'U123' }, { p: ['https://lh3.googleusercontent.com/d/t1'] }), /已失效/);
  assert.throws(() => ctx.validatePhotos({ userId: 'U123' }, { p: ['https://lh3.googleusercontent.com/d/o1'] }), /不屬於/);
});

test('cleanupTempPhotos only trashes expired unreferenced temp photos and preserves legacy orphans', () => {
  const ctx = loadGasContext();
  const now = Date.now();
  const expiredTemp = makeMockFile({ id: 'oldTemp', desc: '[暫存] 上傳者：A (U123)', created: now - 3 * 864e5 });
  const recentTemp = makeMockFile({ id: 'newTemp', desc: '[暫存] 上傳者：A (U123)', created: now - 3600e3 });
  const usedTemp = makeMockFile({ id: 'usedTemp', desc: '[暫存] 上傳者：A (U123)', created: now - 3 * 864e5 });
  const legacyOrphan = makeMockFile({ id: 'legacy', desc: '上傳者：A (U123)', created: now - 10 * 864e5 });
  const otherFile = makeMockFile({ id: 'other', desc: 'manual note', created: now - 10 * 864e5 });
  const all = [expiredTemp, recentTemp, usedTemp, legacyOrphan, otherFile];

  ctx.photoFolder = () => ({ getFiles: () => iter(all) });
  ctx.rows = () => [['R1', '', '', '', '', 'U123', '', JSON.stringify({ p: ['https://lh3.googleusercontent.com/d/usedTemp'] })]];
  ctx.withLock = fn => fn();

  const res = ctx.cleanupTempPhotos();
  assert.deepEqual({ ...res }, { trashed: 1, promoted: 1 });
  assert.equal(expiredTemp.isTrashed(), true);
  assert.deepEqual(expiredTemp._sharingCalls, [['PRIVATE', 'NONE']]);
  assert.equal(recentTemp.isTrashed(), false);
  assert.equal(usedTemp.isTrashed(), false);
  assert.equal(usedTemp.getDescription(), '上傳者：A (U123)');
  assert.equal(legacyOrphan.isTrashed(), false);
  assert.equal(otherFile.isTrashed(), false);
});

test('auditOrphanPhotos lists unreferenced photos read-only without deleting any file', () => {
  const ctx = loadGasContext();
  const now = Date.now();
  const used = makeMockFile({ id: 'used1', desc: '上傳者：A (U123)', created: now });
  const legacy = makeMockFile({ id: 'legacy1', desc: '上傳者：A (U123)', created: now - 5 * 864e5 });
  const temp = makeMockFile({ id: 'temp1', desc: '[暫存] 上傳者：A (U123)', created: now - 864e5 });
  const other = makeMockFile({ id: 'other1', desc: 'misc', created: now - 864e5 });
  const all = [used, legacy, temp, other];

  ctx.photoFolder = () => ({ getFiles: () => iter(all) });
  ctx.rows = () => [['R1', '', '', '', '', 'U123', '', JSON.stringify({ p: ['https://lh3.googleusercontent.com/d/used1'] })]];

  const res = ctx.auditOrphanPhotos();
  assert.equal(res.total, 4);
  assert.equal(res.referencedCount, 1);
  assert.deepEqual(Array.from(res.orphans, o => [o.id, o.status]), [
    ['legacy1', 'legacy_orphan'],
    ['temp1', 'temp'],
    ['other1', 'other'],
  ]);
  for (const f of all) {
    assert.equal(f.isTrashed(), false);
    assert.equal(f._sharingCalls.length, 0);
  }
});

test('discardImage supports batch urls, keeps referenced photos, and verifies owner', () => {
  const ctx = loadGasContext();
  const draft1 = makeMockFile({ id: 'd1', desc: '[暫存] 上傳者：A (U123)' });
  const saved1 = makeMockFile({ id: 's1', desc: '上傳者：A (U123)' });
  const other1 = makeMockFile({ id: 'x1', desc: '[暫存] 上傳者：B (U456)' });
  const map = { d1: draft1, s1: saved1, x1: other1 };

  ctx.withLock = fn => fn();
  ctx.photoFolder = () => ({ getId: () => 'folder1' });
  ctx.DriveApp.getFileById = id => map[id];
  ctx.rows = () => [['R1', '', '', '', '', 'U123', '', JSON.stringify({ p: ['https://lh3.googleusercontent.com/d/s1'] })]];

  const res = ctx.discardImage({ userId: 'U123' }, null, [
    'https://lh3.googleusercontent.com/d/d1',
    'https://lh3.googleusercontent.com/d/s1',
  ]);
  assert.deepEqual({ ...res }, { trashed: 1 });
  assert.equal(draft1.isTrashed(), true);
  assert.equal(saved1.isTrashed(), false);

  assert.throws(() => ctx.discardImage({ userId: 'U123' }, 'https://lh3.googleusercontent.com/d/x1'), /不屬於/);
  assert.throws(() => ctx.discardImage({ userId: 'U123' }, 'https://evil.example/d/d1'), /無效/);
});

test('user deletion removes both temp and legacy unreferenced uploads while keeping shared photos', () => {
  const ctx = loadGasContext();
  const draft = makeMockFile({ id: 'draft', desc: '[暫存] 上傳者：name (U123)' });
  const legacy = makeMockFile({ id: 'legacy', desc: '上傳者：name (U123)' });
  const shared = makeMockFile({ id: 'shared', desc: '上傳者：name (U123)' });
  const other = makeMockFile({ id: 'other', desc: '上傳者：other (U456)' });
  const all = [draft, legacy, shared, other];

  ctx.photoFolder = () => ({ getFiles: () => iter(all) });
  ctx.rows = () => [['R2', '', '', '', '', 'U456', '', JSON.stringify({ p: ['https://lh3.googleusercontent.com/d/shared'] })]];

  const count = ctx.cleanupUserDraftPhotos('U123');
  assert.equal(count, 2);
  assert.equal(draft.isTrashed(), true);
  assert.equal(legacy.isTrashed(), true);
  assert.equal(shared.isTrashed(), false);
  assert.equal(other.isTrashed(), false);
});

test('weekReports action checks access and hides LINE userId', () => {
  const ctx = loadGasContext();
  ctx.verifyIdToken = () => ({ userId: 'U1', displayName: 'A' });
  ctx.json = o => o;
  ctx.publicProject = () => ({ id: 'P1' });
  ctx.reportsOf = () => [
    { id: 'R1', week: '2026-11-23', userId: 'U1', version: 'R1:1', name: 'A', data: {} },
    { id: 'R2', week: '2026-11-23', userId: 'U2', version: 'R2:1', name: 'B', data: {} },
  ];
  const call = () => ctx.doPost({ postData: { contents: JSON.stringify({ action: 'weekReports', projectId: 'P1', week: '2026-11-23', idToken: 'x' }) } });
  ctx.getProject = () => ({ open: true }); ctx.canManage = () => false; ctx.memberIds = () => [];
  const denied = call();
  assert.equal(denied.ok, false);
  assert.match(denied.error, /權限/);
  ctx.memberIds = () => ['U1'];
  const out = call();
  assert.equal(out.ok, true);
  assert.deepEqual(out.reports.map(r => [r.id, r.mine, 'userId' in r, 'version' in r]), [['R1', true, false, false], ['R2', false, false, false]]);
});

test('submit rejects a stale version instead of overwriting another edit', () => {
  const ctx = loadGasContext();
  const row = ['R1', new Date(1000), 'P1', '2026-11-23', 'A', 'U1', '', '{}', false, new Date(2000)];
  ctx.getProject = () => ({ id: 'P1', open: true, fields: [] });
  ctx.weeksOf = () => ['2026-11-23'];
  ctx.profileOf = () => ({ name: 'A', info: {} });
  ctx.withLock = fn => fn();
  ctx.ymdOf = v => String(v);
  ctx.reportText = () => '';
  ctx.saveProfile = () => {};
  ctx.sheet = () => ({ getDataRange: () => ({ getValues: () => [['h'], row] }) });
  assert.throws(() => ctx.submit({ userId: 'U1' }, 'P1', '2026-11-23', {}, ''), /其他地方修改/);
  assert.throws(() => ctx.submit({ userId: 'U1' }, 'P1', '2026-11-23', {}, 'R1:1000'), /其他地方修改/);
});

test('new backend error messages have English translations', () => {
  const tr = JSON.parse(fs.readFileSync('build/translations.json', 'utf8'));
  for (const k of ['沒有權限查看這個項目的每週回報', '項目代碼重複，請聯絡管理員檢查試算表', '回報已在其他地方修改，請保留輸入並重新載入確認',
    '照片不屬於這位使用者', '照片已失效或已移除，請重新上傳', '照片網址無效', '照片格式無效', '照片上傳中…', '請等照片上傳完成', '清理照片失敗：']) {
    assert.ok(tr[k], k);
  }
  const app = fs.readFileSync('build/app.js', 'utf8');
  for (const m of app.matchAll(/tr\('([^'$`]+)'\)/g)) {
    if (/[\u3400-\u9fff]/.test(m[1]) && !tr[m[1]]) console.log('untranslated (pre-existing ok):', m[1]);
  }
});

