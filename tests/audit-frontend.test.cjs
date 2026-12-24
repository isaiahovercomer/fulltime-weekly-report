const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// 照片上傳中斷處理（前端）：上傳中不能送出、離開時清掉沒送出的照片、送出成功不誤刪
test('frontend upload tracks pending uploads, blocks submit, and discards abandoned drafts', async () => {
  const translations = fs.readFileSync('build/translations.json', 'utf8');
  const src = 'const TRANSLATIONS = ' + translations + ';\nconst TRANSLATION_PATTERN = /$^/g;\n' +
    fs.readFileSync('build/language.js', 'utf8').replace(/^if \(typeof module[^\n]*\n/m, '') + '\n' +
    fs.readFileSync('build/app.js', 'utf8').replace(/\nmain\(\);\s*$/, '\n');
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
  elements['lang-toggle'] = mkEl('lang-toggle');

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
      languages: ['zh-TW'],
      language: 'zh-TW',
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
      documentElement: { lang: '' },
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

  // 修改既有回報時帶上讀到的版本，後端才能擋掉過時的覆寫
  elements.rform = mkEl('rform');
  const form3 = { ...form2, mine: { id: 'R1', version: 'R1:5' }, data: { f9: [] }, draftPhotos: new Set(), submitting: false };
  ctx.__setForm(form3);
  await ctx.submitReport();
  assert.equal(apiCalls.filter(c => c.action === 'submit').pop().data.version, 'R1:5');

  // 每週回報不再帶 userId，用 mine 判斷能不能刪自己的
  vm.runInContext("ME = { userId: 'U1', isAdmin: false }; MANAGING = false;", ctx);
  assert.equal(vm.runInContext('!!canDelete({ mine: true })', ctx), true);
  assert.equal(vm.runInContext("!!canDelete({ mine: false, name: 'B' })", ctx), false);

  // 清掉暫存之前就送出的讀取，回來後不能把舊資料寫回暫存
  let resolveRead;
  ctx.api = () => new Promise(r => { resolveRead = r; });
  const read = ctx.apiCached('home', {});
  ctx.clearCache();
  resolveRead({ ok: true, stale: true });
  assert.deepEqual({ ...(await read) }, { ok: true, stale: true });
  assert.equal(vm.runInContext("CACHE[ckey('home', {})]", ctx), undefined);
});
