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

test('frontend upload tracks pending uploads, blocks submit, and discards abandoned drafts', async () => {
  const src = fs.readFileSync('build/app.js', 'utf8').replace(/\nmain\(\);\s*$/, '\n');
  const elements = {};
  const listeners = {};
  const apiCalls = [];
  const beacons = [];
  const toasts = [];

  const mkEl = (id) => ({
    id,
    innerHTML: '',
    textContent: '',
    disabled: false,
    hidden: false,
    classList: { add() {}, remove() {}, contains: () => false },
    addEventListener() {},
    setAttribute() {},
    closest: () => null,
  });

  elements.app = mkEl('app');
  elements.toast = mkEl('toast');

  const ctx = vm.createContext({
    console,
    Date,
    Set,
    Map,
    Array,
    Object,
    Promise,
    JSON,
    URLSearchParams,
    Blob: class Blob { constructor(parts, opts) { this.parts = parts; this.opts = opts; } },
    setTimeout,
    clearTimeout,
    location: { search: '', origin: 'https://example.com', pathname: '/', protocol: 'https:', href: 'https://example.com/' },
    navigator: {
      userAgent: 'Test',
      sendBeacon: (url, blob) => { beacons.push({ url, body: JSON.parse(blob.parts[0]) }); return true; },
    },
    localStorage: {
      _m: { 'report.session': JSON.stringify({ token: 'tok123', expires: Date.now() + 3600e3 }) },
      getItem(k) { return this._m[k] || null; },
      setItem(k, v) { this._m[k] = String(v); },
      removeItem(k) { delete this._m[k]; },
    },
    scrollTo() {},
    document: {
      title: '',
      head: { append() {} },
      body: { append() {} },
      getElementById: id => elements[id] || null,
      querySelectorAll: () => [],
      querySelector: () => null,
    },
    matchMedia: () => ({ matches: false }),
    addEventListener: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
    removeEventListener() {},
    requestAnimationFrame: fn => fn(),
  });
  ctx.window = ctx;
  vm.runInContext(src, ctx);

  let resolveUpload, onUploadStarted;
  ctx.shrinkImage = async () => 'data:image/jpeg;base64,AAA';
  ctx.toast = msg => toasts.push(msg);
  ctx.api = (action, data) => {
    apiCalls.push({ action, data });
    if (action === 'uploadImage') {
      return new Promise(r => {
        resolveUpload = r;
        if (onUploadStarted) { const cb = onUploadStarted; onUploadStarted = null; cb(); }
      });
    }
    if (action === 'submit') {
      return Promise.resolve({ report: { id: 'R1', week: '2026-11-23', name: 'Alice', data: data.data }, updated: false, submitted: 1, memberCount: 1 });
    }
    return Promise.resolve({ ok: true });
  };
  ctx.resultView = () => { vm.runInContext("view('<div>done</div>')", ctx); };

  elements.rform = mkEl('rform');
  elements.submit = mkEl('submit');
  elements['ph-status-f9'] = mkEl('ph-status-f9');

  const form = {
    project: { id: 'P1', fields: [{ id: 'f9', type: 'photo', label: '照片' }] },
    week: '2026-11-23',
    mine: null,
    data: { f9: [] },
    pendingUploads: 0,
    uploadingFields: {},
    uploadStatus: {},
    draftPhotos: new Set(),
    submitting: false,
  };
  ctx.__setForm = f => {
    ctx.__tmpForm = f;
    vm.runInContext('R = __tmpForm; ACTIVE_DRAFT_FORM = R;', ctx);
  };
  ctx.drawFields = () => { vm.runInContext('syncUploadUi(R);', ctx); };
  ctx.__setForm(form);

  // Start upload
  let uploadStarted = new Promise(r => { onUploadStarted = r; });
  const uploadPromise = ctx.uploadPhotos({ dataset: { photo: 'f9' }, files: [{}], value: 'a.jpg' });
  await uploadStarted;
  assert.equal(elements.submit.disabled, true);
  assert.equal(elements.submit.textContent, '照片上傳中…');
  assert.equal(elements['ph-status-f9'].textContent, '上傳中…');

  // Attempt submit during upload -> blocked
  await ctx.submitReport();
  assert.equal(apiCalls.filter(c => c.action === 'submit').length, 0);
  assert.ok(toasts.some(t => /請等照片上傳完成/.test(t)));

  // beforeunload warns while uploading
  let prevented = false;
  listeners.beforeunload.forEach(fn => fn({ preventDefault: () => { prevented = true; } }));
  assert.equal(prevented, true);

  // Finish upload while still on form
  resolveUpload({ url: 'https://lh3.googleusercontent.com/d/u1' });
  await uploadPromise;
  assert.deepEqual(form.data.f9, ['https://lh3.googleusercontent.com/d/u1']);
  assert.equal(form.draftPhotos.has('https://lh3.googleusercontent.com/d/u1'), true);
  assert.equal(elements.submit.disabled, false);
  assert.equal(elements.submit.textContent, '送出回報');
  assert.equal(elements['ph-status-f9'].textContent, '');

  // pagehide (non-persisted) sends beacon to discard draft
  listeners.pagehide.forEach(fn => fn({ persisted: false }));
  assert.equal(beacons.length, 1);
  assert.equal(beacons[0].body.action, 'discardImage');
  assert.equal(beacons[0].body.url, 'https://lh3.googleusercontent.com/d/u1');

  // Upload another photo and leave via view() while upload is in-flight -> auto discarded
  uploadStarted = new Promise(r => { onUploadStarted = r; });
  const p2 = ctx.uploadPhotos({ dataset: { photo: 'f9' }, files: [{}], value: 'b.jpg' });
  await uploadStarted;
  vm.runInContext("view('<div>other page</div>')", ctx);
  delete elements.rform;
  resolveUpload({ url: 'https://lh3.googleusercontent.com/d/u2' });
  await p2;
  assert.ok(apiCalls.some(c => c.action === 'discardImage' && c.data.url === 'https://lh3.googleusercontent.com/d/u2'));

  // Successful submit clears draftPhotos so transitioning to resultView does NOT discard submitted photo
  elements.rform = mkEl('rform');
  const form2 = {
    project: { id: 'P1', fields: [{ id: 'f9', type: 'photo', label: '照片' }] },
    week: '2026-11-23',
    mine: null,
    data: { f9: ['https://lh3.googleusercontent.com/d/u3'] },
    pendingUploads: 0,
    uploadingFields: {},
    uploadStatus: {},
    draftPhotos: new Set(['https://lh3.googleusercontent.com/d/u3']),
    submitting: false,
  };
  ctx.__setForm(form2);
  const discardsBefore = apiCalls.filter(c => c.action === 'discardImage').length;
  await ctx.submitReport();
  const discardsAfter = apiCalls.filter(c => c.action === 'discardImage').length;
  assert.equal(discardsAfter, discardsBefore);
  assert.equal(form2.draftPhotos.size, 0);
});
