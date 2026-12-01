/**
 * 全時間工作重點回報 — Google Apps Script 後端
 * 貼到 Google 試算表的「擴充功能 → Apps Script」。第一次和每次更新程式後執行一次 setup()，再「部署 → 管理部署作業 → 建立新版本」。
 */

const CONFIG = {
  CHANNEL_ID: '2012412693',        // LINE Developers → LINE Login channel → Basic settings 的 Channel ID
  LIFF_ID: '2012412693-oJoL0N7l',      // 提醒信裡的連結會用到
  TZ: 'Asia/Taipei',
  PHOTO_FOLDER: '全時間回報照片',   // 上傳的照片存在雲端硬碟這個資料夾
};

const SH = { PROJECTS: '項目', PEOPLE: '名單', MEMBERS: '項目成員', REPORTS: '回報', ADMINS: '管理員' };
const HEADERS = {
  '項目': ['項目代碼', '名稱', '說明', '開始週', '結束週', '提醒星期', '提醒時間', '截止時間', '欄位', '色調', '開放', '建立者', '建立時間', '提醒信 Email'],
  '名單': ['LINE userId', '姓名', 'LINE名稱', '記住的資料', '更新時間'],
  '項目成員': ['項目代碼', 'LINE userId', '加入時間'],
  '回報': ['回報代碼', '回報時間', '項目代碼', '週次', '姓名', 'LINE userId', '內容', '資料', '逾期', '修改時間'],
  '管理員': ['LINE userId', '名稱', 'Email（收提醒信，可留白）'],
};
const PJ = { ID: 0, TITLE: 1, DESC: 2, START: 3, END: 4, RDAY: 5, RTIME: 6, DUE: 7, FIELDS: 8, THEME: 9, OPEN: 10, CREATOR: 11, CREATED: 12, EMAIL: 13 };
const RP = { ID: 0, TIME: 1, PID: 2, WEEK: 3, NAME: 4, UID: 5, TEXT: 6, DATA: 7, LATE: 8, EDITED: 9 };

/** 建立工作表、補齊標題列、安裝每小時檢查提醒的排程。更新程式後再執行一次也安全 */
function setup() {
  const ss = SpreadsheetApp.getActive();
  ss.setSpreadsheetTimeZone(CONFIG.TZ);
  Object.keys(HEADERS).forEach(name => {
    const sh = ss.getSheetByName(name) || ss.insertSheet(name);
    const h = HEADERS[name];
    sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  ['D:D', 'E:E', 'G:G', 'H:H'].forEach(c => sheet(SH.PROJECTS).getRange(c).setNumberFormat('@'));
  sheet(SH.REPORTS).getRange('D:D').setNumberFormat('@');
  sessionSheet();
  photoFolder();
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'remindTick')) {
    ScriptApp.newTrigger('remindTick').timeBased().everyHours(1).create();
  }
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'cleanupTempPhotos')) {
    ScriptApp.newTrigger('cleanupTempPhotos').timeBased().everyDays(1).create();
  }
  try { addFirstAdmin(); } catch (e) { Logger.log(e.message); } // 還沒有管理員時，把第一個登入平台的人設為管理員
}

function doGet() { return json({ ok: true, msg: '全時間工作重點回報系統運作中' }); }

function doPost(e) {
  let out;
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const user = req.session && req.action !== 'session' ? userFromSession(req.session) : verifyIdToken(req.idToken);
    const own = () => requireOwner(user, req.projectId);
    switch (req.action) {
      case 'session':       out = { ok: true, ...createSession(user) }; break;
      case 'me':            out = { ok: true, userId: user.userId, displayName: user.displayName, isAdmin: isAdmin(user.userId), profile: profileOf(user.userId) }; break;
      case 'saveProfile':   out = { ok: true, profile: saveProfile(user, req.name, req.info) }; break;
      case 'listProjects':  out = { ok: true, projects: listProjects(user) }; break;
      case 'home':          out = { ok: true, me: { userId: user.userId, displayName: user.displayName, isAdmin: isAdmin(user.userId), profile: profileOf(user.userId) }, projects: listProjects(user) }; break;
      case 'project':       out = { ok: true, ...projectForUser(user, req.projectId, req.week) }; break;
      case 'submit':        out = { ok: true, ...submit(user, req.projectId, req.week, req.data, req.version) }; break;
      case 'myReports':     out = { ok: true, project: publicProject(req.projectId), reports: reportsOf(req.projectId).filter(r => r.userId === user.userId).sort(byWeekDesc) }; break;
      case 'weekReports':   requireWeekAccess(user, req.projectId); out = { ok: true, project: publicProject(req.projectId), week: req.week, reports: reportsOf(req.projectId).filter(r => r.week === req.week).map(r => { r.mine = r.userId === user.userId; delete r.userId; delete r.version; return r; }) }; break;
      case 'deleteReport':  out = { ok: true, ...deleteReport(user, req.reportId) }; break;
      case 'uploadImage':   out = { ok: true, url: uploadImage(user, req.data, req.mime) }; break;
      case 'discardImage':  out = { ok: true, ...discardImage(user, req.url, req.urls) }; break;
      case 'myData':        out = { ok: true, ...myData(user) }; break;
      case 'deleteMyData':  out = { ok: true, ...deleteMyData(user) }; break;
      // 任何人都能建立項目，成為該項目的負責人；負責人和總管理人才能管理項目
      case 'createProject': out = { ok: true, project: createProject(user, req.project || {}) }; break;
      case 'projectStats':  own(); out = { ok: true, ...projectStats(req.projectId) }; break;
      case 'updateProject': own(); out = { ok: true, project: updateProject(req.projectId, req.project || {}) }; break;
      case 'setOpen':       own(); out = { ok: true, project: setOpen(req.projectId, !!req.open) }; break;
      case 'deleteProject': own(); deleteProject(req.projectId); out = { ok: true }; break;
      case 'removeMember':  own(); removeMember(req.projectId, req.userId); out = { ok: true, ...projectStats(req.projectId) }; break;
      default: throw new Error('未知的動作');
    }
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  }
  return json(out);
}

function json(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/* ---------- 平台通行證：登入一次，60 天內不用再登入（存在隱藏的「登入」工作表） ---------- */
const SESSION_SHEET = '登入';
const SESSION_DAYS = 60;
function sessionSheet() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(SESSION_SHEET);
  if (!sh) { sh = ss.insertSheet(SESSION_SHEET); sh.appendRow(['通行證', 'LINE userId', 'LINE名稱', '到期', '建立']); sh.setFrozenRows(1); sh.hideSheet(); }
  return sh;
}
function createSession(user) {
  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  const now = new Date(), exp = new Date(now.getTime() + SESSION_DAYS * 864e5);
  withLock(() => {
    const sh = sessionSheet(), data = sh.getDataRange().getValues();
    for (let i = data.length - 1; i >= 1; i--) if (data[i][3] instanceof Date && data[i][3] < now) sh.deleteRow(i + 1);
    sh.appendRow([token, user.userId, sheetText(user.displayName), exp, now]);
  });
  return { token, expires: exp.getTime() };
}
/** 通行證查詢先找快取（6 小時），找不到才讀「登入」工作表，省下每次讀表的時間 */
function userFromSession(token) {
  const cache = CacheService.getScriptCache(), key = 'ss:' + String(token).slice(0, 60);
  const hit = cache.get(key);
  if (hit) { const u = JSON.parse(hit); if (u.exp > Date.now()) return { userId: u.userId, displayName: u.displayName }; }
  const data = sessionSheet().getDataRange().getValues(), now = new Date();
  for (let i = 1; i < data.length; i++) if (data[i][0] === token && data[i][3] instanceof Date && data[i][3] > now) {
    const u = { userId: String(data[i][1]), displayName: String(data[i][2]) };
    cache.put(key, JSON.stringify(Object.assign({ exp: data[i][3].getTime() }, u)), 21600);
    return u;
  }
  throw new Error('SESSION_EXPIRED');
}
function deleteSessionsOf(uid) {
  const sh = sessionSheet(), data = sh.getDataRange().getValues(), cache = CacheService.getScriptCache();
  for (let i = data.length - 1; i >= 1; i--) if (String(data[i][1]) === uid) { cache.remove('ss:' + String(data[i][0]).slice(0, 60)); sh.deleteRow(i + 1); }
}
/** 向 LINE 驗證 ID token，防止有人偽造身分 */
function verifyIdToken(idToken) {
  if (!idToken) throw new Error('缺少登入資訊，請在 LINE 中重新開啟');
  const res = UrlFetchApp.fetch('https://api.line.me/oauth2/v2.1/verify', { method: 'post', payload: { id_token: idToken, client_id: CONFIG.CHANNEL_ID }, muteHttpExceptions: true });
  const d = JSON.parse(res.getContentText());
  if (res.getResponseCode() !== 200) {
    const m = d.error_description || '驗證失敗';
    throw new Error(/expired/i.test(m) ? 'TOKEN_EXPIRED' : 'LINE 身分驗證失敗：' + m);
  }
  return { userId: d.sub, displayName: d.name || '' };
}

/* ---------- 工具 ---------- */
function sheet(name) { return SpreadsheetApp.getActive().getSheetByName(name); }
function rows(name) { const v = sheet(name).getDataRange().getValues(); v.shift(); return v; }
/** 管理員名單一次請求只讀一次 */
let ADMIN_IDS = null;
function fmt(d, p) { return Utilities.formatDate(d, CONFIG.TZ, p || 'yyyy/MM/dd HH:mm'); }
function parseJson(s, fb) { try { return JSON.parse(s); } catch (e) { return fb; } }
function isTrue(v) { return v === true || String(v).toUpperCase() === 'TRUE'; }
function withLock(fn) { const l = LockService.getScriptLock(); l.waitLock(15000); try { return fn(); } finally { l.releaseLock(); } }
function str(v, n) { return String(v == null ? '' : v).trim().slice(0, n || 200); }
function sheetText(v) { return typeof v === 'string' && /^[=+@-]/.test(v) ? "'" + v : v; }
function hhmm(v, fb) { const s = v instanceof Date ? fmt(v, 'HH:mm') : str(v, 5); return /^\d{2}:\d{2}$/.test(s) ? s : fb; }
const byWeekDesc = (a, b) => b.week.localeCompare(a.week);

/* ---------- 週次：週一～週日，以該週一「yyyy-MM-dd」表示 ---------- */
const DAY = 864e5;
function dateOf(ymd) { return Utilities.parseDate(String(ymd) + ' 00:00', CONFIG.TZ, 'yyyy-MM-dd HH:mm'); }
function ymdOf(v) { if (v instanceof Date) return fmt(v, 'yyyy-MM-dd'); const s = str(v, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''; }
function mondayOf(d) { const wd = Number(fmt(d, 'u')); return fmt(new Date(d.getTime() - (wd - 1) * DAY), 'yyyy-MM-dd'); }
function addWeeks(wk, n) { return fmt(new Date(dateOf(wk).getTime() + n * 7 * DAY + 12 * 3600e3), 'yyyy-MM-dd'); }
function weekLabel(wk) { const a = dateOf(wk), b = new Date(a.getTime() + 6 * DAY); return fmt(a, 'M/d') + '～' + fmt(b, 'M/d'); }
/** 截止＝該週結束後的週一 HH:mm */
function dueOf(p, wk) { return Utilities.parseDate(addWeeks(wk, 1) + ' ' + p.dueTime, CONFIG.TZ, 'yyyy-MM-dd HH:mm'); }
function dueLabel(p, wk) { const d = dueOf(p, wk); return fmt(d, 'M/d') + '（' + '一二三四五六日'.charAt(Number(fmt(d, 'u')) - 1) + '）' + p.dueTime; }
/** 這次要回報的週：週六、週日填本週；週一到週五填上一週。限制在項目期間內 */
function defaultWeek(p, now) {
  now = now || new Date();
  const wd = Number(fmt(now, 'u'));
  let wk = mondayOf(now);
  if (wd < 6) wk = addWeeks(wk, -1);
  const s = mondayOf(dateOf(p.start));
  if (wk < s) wk = s;
  if (p.end) { const e = mondayOf(dateOf(p.end)); if (wk > e) wk = e; }
  return wk;
}
function weeksOf(p) {
  const out = [], last = defaultWeek(p);
  for (let w = mondayOf(dateOf(p.start)); w <= last && out.length < 520; w = addWeeks(w, 1)) out.unshift(w);
  return out;
}

/* ---------- 管理員 ---------- */
function isAdmin(uid) { if (!ADMIN_IDS) ADMIN_IDS = rows(SH.ADMINS).map(r => String(r[0]).trim()); return ADMIN_IDS.indexOf(uid) >= 0; }
/** 「建立者」欄存「LINE名稱 (userId)」 */
function ownerOf(r) { const m = /\((U[0-9a-f]+)\)\s*$/.exec(String(r[PJ.CREATOR] || '')); return m ? m[1] : ''; }
function canManage(uid, pid) { return isAdmin(uid) || ownerOf(findProjectRow(pid).r) === uid; }
function requireOwner(user, pid) { if (!canManage(user.userId, pid)) throw new Error('只有這個項目的負責人可以管理'); }

/* ---------- 個人資料（姓名＋記住的資料） ---------- */
function findPerson(uid) {
  const data = sheet(SH.PEOPLE).getDataRange().getValues();
  for (let i = 1; i < data.length; i++) if (String(data[i][0]) === uid) return { row: i + 1, r: data[i] };
  return null;
}
function profileOf(uid) {
  const f = findPerson(uid);
  return f ? { name: String(f.r[1]), info: parseJson(f.r[3], {}) || {} } : { name: '', info: {} };
}
function saveProfile(user, name, info) {
  return withLock(() => {
    const f = findPerson(user.userId);
    const cur = f ? { name: String(f.r[1]), info: parseJson(f.r[3], {}) || {} } : { name: '', info: {} };
    const nm = name == null ? cur.name : str(name, 20);
    if (!nm) throw new Error('請填寫姓名');
    const merged = Object.assign({}, cur.info);
    Object.keys(info || {}).forEach(k => { merged[str(k, 30)] = str(info[k], 30); });
    const row = [user.userId, sheetText(nm), sheetText(user.displayName), JSON.stringify(merged), new Date()];
    if (f) sheet(SH.PEOPLE).getRange(f.row, 1, 1, row.length).setValues([row]);
    else sheet(SH.PEOPLE).appendRow(row);
    return { name: nm, info: merged };
  });
}

/* ---------- 項目 ---------- */
const THEMES = ['classic', 'feast', 'prayer', 'gospel', 'youth', 'kids', 'study', 'service'];
const FIELD_TYPES = ['info', 'number', 'list', 'text', 'photo'];
function cleanFields(list) {
  const seen = {};
  return (Array.isArray(list) ? list : []).map(f => {
    const type = FIELD_TYPES.indexOf(f && f.type) >= 0 ? f.type : 'text';
    let id = str(f && f.id, 24).replace(/[^\w]/g, '') || 'f' + Utilities.getUuid().slice(0, 6);
    while (seen[id]) id += 'x';
    seen[id] = 1;
    const out = { id, type, label: str(f && f.label, 30) };
    if (type === 'list') {
      out.slots = Math.min(30, Math.max(1, parseInt(f.slots, 10) || 1));
      out.more = f.more !== false; // 填寫者可以再加一格
      out.tags = (Array.isArray(f.tags) ? f.tags : []).map(t => str(t, 12)).filter(Boolean).slice(0, 6);
    }
    return out;
  }).filter(f => f.label).slice(0, 30);
}
function rowToProject(r) {
  return {
    id: String(r[PJ.ID]), title: String(r[PJ.TITLE]), desc: String(r[PJ.DESC] || ''),
    start: ymdOf(r[PJ.START]), end: ymdOf(r[PJ.END]),
    remindDay: Number(r[PJ.RDAY]) || 0, remindTime: hhmm(r[PJ.RTIME], '20:00'), dueTime: hhmm(r[PJ.DUE], '12:00'),
    fields: parseJson(r[PJ.FIELDS], []) || [], theme: THEMES.indexOf(String(r[PJ.THEME])) >= 0 ? String(r[PJ.THEME]) : 'classic',
    open: isTrue(r[PJ.OPEN]), created: r[PJ.CREATED] instanceof Date ? fmt(r[PJ.CREATED], 'yyyy/M/d') : '',
    ownerId: ownerOf(r), owner: String(r[PJ.CREATOR] || '').replace(/\s*\(U[0-9a-f]+\)\s*$/, ''), email: str(r[PJ.EMAIL], 200),
  };
}
function findProjectRow(id) {
  const data = sheet(SH.PROJECTS).getDataRange().getValues();
  const matches = [];
  for (let i = 1; i < data.length; i++) if (String(data[i][PJ.ID]) === String(id)) matches.push({ row: i + 1, r: data[i] });
  if (matches.length > 1) throw new Error('項目代碼重複，請聯絡管理員檢查試算表');
  if (matches.length) return matches[0];
  throw new Error('找不到這個回報項目，可能已經被刪除');
}
function getProject(id) { return rowToProject(findProjectRow(id).r); }
/** 給一般填寫者看的項目：不含負責人的 userId 和提醒信 Email */
function publicProject(id) { const p = getProject(id); delete p.ownerId; p.email = ''; return p; }
function projectValues(input) {
  const title = str(input.title, 40), start = ymdOf(input.start), fields = cleanFields(input.fields);
  if (!title) throw new Error('請填寫項目名稱');
  if (!start) throw new Error('請選擇開始的週');
  if (!fields.length) throw new Error('至少要有一個回報欄位');
  const rday = [0, 1, 6].indexOf(Number(input.remindDay)) >= 0 ? Number(input.remindDay) : 0;
  return [sheetText(title), sheetText(str(input.desc, 200)), start, ymdOf(input.end), rday, hhmm(input.remindTime, '20:00'), hhmm(input.dueTime, '12:00'),
    JSON.stringify(fields), THEMES.indexOf(input.theme) >= 0 ? input.theme : 'classic'];
}
function cleanEmails(v) { return String(v || '').split(/[,，;；\s]+/).map(e => e.trim()).filter(e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)).slice(0, 5).join(', '); }
function createProject(user, input) {
  const v = projectValues(input);
  return withLock(() => {
    const ids = rows(SH.PROJECTS).map(r => String(r[PJ.ID]));
    let id;
    do { id = 'P' + Utilities.getUuid().replace(/-/g, ''); } while (ids.indexOf(id) >= 0);
    const owner = (profileOf(user.userId).name || user.displayName) + ' (' + user.userId + ')';
    sheet(SH.PROJECTS).appendRow([id].concat(v, [true, sheetText(owner), new Date(), sheetText(cleanEmails(input.email))]));
    return getProject(id);
  });
}
function updateProject(id, input) {
  const v = projectValues(input), f = findProjectRow(id);
  sheet(SH.PROJECTS).getRange(f.row, 2, 1, v.length).setValues([v]);
  sheet(SH.PROJECTS).getRange(f.row, PJ.EMAIL + 1).setValue(sheetText(cleanEmails(input.email)));
  return getProject(id);
}
function setOpen(id, open) { const f = findProjectRow(id); sheet(SH.PROJECTS).getRange(f.row, PJ.OPEN + 1).setValue(open); return getProject(id); }
function deleteProject(id) {
  withLock(() => {
    const f = findProjectRow(id);
    cleanupReportPhotos(rows(SH.REPORTS).filter(r => String(r[RP.PID]) === String(id)));
    sheet(SH.PROJECTS).deleteRow(f.row);
    deleteRowsWhere(SH.REPORTS, r => String(r[RP.PID]) === id);
    deleteRowsWhere(SH.MEMBERS, r => String(r[0]) === id);
  });
}
function deleteRowsWhere(name, test) {
  const sh = sheet(name), data = sh.getDataRange().getValues();
  let n = 0;
  for (let i = data.length - 1; i >= 1; i--) if (test(data[i])) { sh.deleteRow(i + 1); n++; }
  return n;
}

/* ---------- 成員：回報過一次就加入項目 ---------- */
function memberIds(pid) { return rows(SH.MEMBERS).filter(r => String(r[0]) === pid).map(r => String(r[1])); }
function ensureMember(pid, uid) { if (memberIds(pid).indexOf(uid) < 0) sheet(SH.MEMBERS).appendRow([pid, uid, new Date()]); }
function removeMember(pid, uid) { withLock(() => deleteRowsWhere(SH.MEMBERS, r => String(r[0]) === pid && String(r[1]) === uid)); }

/* ---------- 回報 ---------- */
function requireWeekAccess(user, pid) {
  const p = getProject(pid);
  if (!canManage(user.userId, pid) && (!p.open || memberIds(pid).indexOf(user.userId) < 0)) throw new Error('沒有權限查看這個項目的每週回報');
}
function reportVersion(r) { const d = r[RP.EDITED] || r[RP.TIME]; return d instanceof Date ? String(r[RP.ID]) + ':' + d.getTime() : String(r[RP.ID]) + ':legacy'; }
function nextReportEditTime(r, now) { const d = r[RP.EDITED] || r[RP.TIME]; return new Date(Math.max(now, d instanceof Date ? d.getTime() + 1 : now)); }
function rowToReport(r) {
  return { version: reportVersion(r), id: String(r[RP.ID]), week: ymdOf(r[RP.WEEK]), userId: String(r[RP.UID]), name: String(r[RP.NAME]),
    time: r[RP.TIME] instanceof Date ? fmt(r[RP.TIME], 'M/d HH:mm') : String(r[RP.TIME] || ''),
    edited: r[RP.EDITED] instanceof Date ? fmt(r[RP.EDITED], 'M/d HH:mm') : '', late: isTrue(r[RP.LATE]), data: parseJson(r[RP.DATA], {}) || {} };
}
function reportsOf(pid) { return rows(SH.REPORTS).filter(r => String(r[RP.PID]) === String(pid)).map(rowToReport); }

/** 存進試算表的可讀文字，格式跟大家原本在群組貼的一樣 */
function listItems(v) { return (Array.isArray(v) ? v : []).filter(x => x && str(x.n, 40)); }
function tagCode(t) { return /^[A-Za-z0-9]/.test(t) ? t.charAt(0) : t; }
function reportText(p, wk, name, data) {
  const L = [weekLabel(wk), '【' + name + '】'];
  let after = false;
  p.fields.forEach(f => {
    const v = data[f.id];
    if (f.type === 'info' || f.type === 'number') { if (after) { L.push(''); after = false; } L.push(f.label + '：' + (v == null ? '' : v)); }
    else if (f.type === 'list') {
      const it = listItems(v);
      L.push('', (f.tags && f.tags.length ? f.label + '（' + f.tags.join('/') + '）' : f.label) + '：');
      (it.length ? it : [{ n: '' }]).forEach((x, i) => L.push((i + 1) + '.' + x.n + (x.t || []).map(tagCode).join('')));
      after = true;
    } else if (f.type === 'text' && str(v, 1000)) { L.push('', f.label.replace(/（選填）$/, '') + '：', str(v, 1000)); after = true; }
  });
  return L.join('\n');
}
function cleanData(p, data) {
  data = data || {};
  const out = {};
  p.fields.forEach(f => {
    const v = data[f.id];
    if (f.type === 'list') out[f.id] = listItems(v).slice(0, f.more === false ? f.slots : 60).map(x => ({ n: str(x.n, 20), t: (Array.isArray(x.t) ? x.t : []).filter(t => (f.tags || []).indexOf(t) >= 0) }));
    else if (f.type === 'number') out[f.id] = String(v == null ? '' : v).trim() === '' ? '' : Math.max(0, Number(v) || 0);
    else if (f.type === 'photo') out[f.id] = (Array.isArray(v) ? v : []).filter(u => !!photoId(u)).slice(0, 4);
    else if (f.type === 'text') out[f.id] = str(v, 1000);
    else out[f.id] = str(v, 30);
  });
  return out;
}

function projectForUser(user, pid, week) {
  const p = publicProject(pid), weeks = weeksOf(p);
  const wk = week && weeks.indexOf(week) >= 0 ? week : defaultWeek(p);
  const mine = reportsOf(pid).filter(r => r.userId === user.userId);
  const done = {}; mine.forEach(r => { done[r.week] = true; });
  return {
    project: p, week: wk, weeks: weeks.map(w => ({ week: w, done: !!done[w] })),
    mine: mine.filter(r => r.week === wk)[0] || null,
    last: mine.filter(r => r.week < wk).sort(byWeekDesc)[0] || null,
    profile: profileOf(user.userId),
    canManage: canManage(user.userId, pid),
  };
}

function submit(user, pid, week, data, version) {
  const p = getProject(pid);
  if (!p.open) throw new Error('這個項目已經停止回報');
  if (weeksOf(p).indexOf(week) < 0) throw new Error('這一週不在回報期間內');
  const prof = profileOf(user.userId);
  if (!prof.name) throw new Error('請先填寫姓名');
  const clean = cleanData(p, data);
  // 「記住的資料」存回個人資料，下次自動帶入
  const info = {};
  p.fields.filter(f => f.type === 'info').forEach(f => { info[f.label] = clean[f.id]; });
  const result = withLock(() => {
    const sh = sheet(SH.REPORTS), all = sh.getDataRange().getValues(), now = new Date();
    const text = reportText(p, week, prof.name, clean);
    const existing = all.slice(1).find(r => String(r[RP.PID]) === pid && ymdOf(r[RP.WEEK]) === week && String(r[RP.UID]) === user.userId);
    if ((existing ? reportVersion(existing) : '') !== String(version || '')) throw new Error('回報已在其他地方修改，請保留輸入並重新載入確認');
    const photoFiles = validatePhotos(user, clean);
    ensureMember(pid, user.userId);
    let updated = false, id = '';
    for (let i = 1; i < all.length; i++) {
      if (String(all[i][RP.PID]) === pid && ymdOf(all[i][RP.WEEK]) === week && String(all[i][RP.UID]) === user.userId) {
        id = String(all[i][RP.ID]);
        sh.getRange(i + 1, RP.NAME + 1, 1, 4).setValues([[sheetText(prof.name), user.userId, sheetText(text), JSON.stringify(clean)]]);
        sh.getRange(i + 1, RP.EDITED + 1).setValue(nextReportEditTime(existing, now.getTime()));
        updated = true; break;
      }
    }
    if (!updated) {
      id = 'R' + Utilities.getUuid().replace(/-/g, '');
      sh.appendRow([id, now, pid, week, sheetText(prof.name), user.userId, sheetText(text), JSON.stringify(clean), now > dueOf(p, week), '']);
    }
    promotePhotos(photoFiles);
    if (existing) cleanupReportPhotos([existing], clean);
    const reps = reportsOf(pid);
    return { report: reps.filter(r => r.id === id)[0], updated, submitted: reps.filter(r => r.week === week).length, memberCount: memberIds(pid).length };
  });
  saveProfile(user, null, info);
  return result;
}

function listProjects(user) {
  const admin = isAdmin(user.userId);
  const reps = rows(SH.REPORTS), mem = rows(SH.MEMBERS);
  // 大家看得到進行中的項目；自己負責的（含已停止的）和總管理人看得到全部
  return rows(SH.PROJECTS).map(rowToProject).filter(p => admin || p.open || p.ownerId === user.userId).map(p => {
    const wk = defaultWeek(p);
    const got = reps.filter(r => String(r[RP.PID]) === p.id && ymdOf(r[RP.WEEK]) === wk);
    const ids = mem.filter(r => String(r[0]) === p.id).map(r => String(r[1]));
    return Object.assign(p, { defaultWeek: wk, submitted: got.length, memberCount: ids.length,
      mineDone: got.some(r => String(r[RP.UID]) === user.userId), isMember: ids.indexOf(user.userId) >= 0,
      canManage: admin || p.ownerId === user.userId, email: admin || p.ownerId === user.userId ? p.email : '', ownerId: undefined });
  }).reverse();
}

function projectStats(pid) {
  const p = getProject(pid), people = {};
  rows(SH.PEOPLE).forEach(r => { people[String(r[0])] = { name: String(r[1]), info: parseJson(r[3], {}) || {} }; });
  return { project: p, weeks: weeksOf(p), defaultWeek: defaultWeek(p),
    members: memberIds(pid).filter(u => people[u]).map(u => ({ userId: u, name: people[u].name, info: people[u].info })),
    reports: reportsOf(pid) };
}

/** 刪除一則回報：本人或管理員 */
function deleteReport(user, id) {
  return withLock(() => {
    const sh = sheet(SH.REPORTS), data = sh.getDataRange().getValues();
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][RP.ID]) !== String(id)) continue;
      if (String(data[i][RP.UID]) !== user.userId && !canManage(user.userId, String(data[i][RP.PID]))) throw new Error('只能刪除自己的回報');
      cleanupReportPhotos([data[i]]);
      sh.deleteRow(i + 1);
      return { week: ymdOf(data[i][RP.WEEK]) };
    }
    throw new Error('找不到這則回報，可能已經刪除了');
  });
}

/* ---------- 照片 ---------- */
const PHOTO_TEMP_PREFIX = '[暫存] ';
const TEMP_PHOTO_TTL_MS = 2 * 864e5; // 48 小時
function photoFolder() { const it = DriveApp.getFoldersByName(CONFIG.PHOTO_FOLDER); return it.hasNext() ? it.next() : DriveApp.createFolder(CONFIG.PHOTO_FOLDER); }
function photoId(url) {
  const m = /^https:\/\/lh3\.googleusercontent\.com\/d\/([A-Za-z0-9_-]+)$/.exec(String(url || ''));
  return m ? m[1] : '';
}
function photoIds(data) {
  const ids = [];
  Object.keys(data || {}).forEach(k => { if (Array.isArray(data[k])) data[k].forEach(u => { const id = photoId(u); if (id) ids.push(id); }); });
  return ids;
}
function referencedPhotoIds() {
  const referenced = new Set();
  rows(SH.REPORTS).forEach(r => photoIds(parseJson(r[RP.DATA], {})).forEach(id => referenced.add(id)));
  return referenced;
}
function photoDesc(user, temp) {
  const name = str(user && user.displayName, 100).replace(/[\r\n]+/g, ' ');
  return (temp ? PHOTO_TEMP_PREFIX : '') + '上傳者：' + name + ' (' + String(user.userId) + ')';
}
function isTempPhotoDesc(desc) { return String(desc || '').indexOf(PHOTO_TEMP_PREFIX) === 0; }
function photoOwnerUid(desc) {
  const m = /^(?:\[暫存\] )?上傳者：[\s\S]* \(([^()\s]+)\)$/.exec(String(desc || ''));
  return m ? m[1] : '';
}
function isPlatformPhotoDesc(desc) { return /^U[0-9a-f]+$/.test(photoOwnerUid(desc)); }
function trashPhotoFile(file) {
  if (!file) return;
  if (typeof file.isTrashed === 'function' && file.isTrashed()) return;
  try {
    if (typeof file.setSharing === 'function' && typeof DriveApp !== 'undefined' && DriveApp.Access && DriveApp.Permission) {
      file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    }
  } catch (e) {}
  file.setTrashed(true);
}
function ownedPhoto(id, uid, opts) {
  const file = DriveApp.getFileById(id), parents = file.getParents(), folderId = photoFolder().getId();
  let inFolder = false;
  while (parents.hasNext()) if (parents.next().getId() === folderId) inFolder = true;
  if (!inFolder || photoOwnerUid(file.getDescription()) !== String(uid)) throw new Error('照片不屬於這位使用者');
  if (!(opts && opts.allowTrashed) && typeof file.isTrashed === 'function' && file.isTrashed()) throw new Error('照片已失效或已移除，請重新上傳');
  return file;
}
function validatePhotos(user, data) { return photoIds(data).map(id => ownedPhoto(id, user.userId)); }
function promotePhotos(files) {
  (files || []).forEach(file => {
    const desc = String(file.getDescription() || '');
    if (isTempPhotoDesc(desc)) file.setDescription(desc.slice(PHOTO_TEMP_PREFIX.length));
  });
}
function cleanupReportPhotos(removed, replacement) {
  const removedIds = removed.map(r => String(r[RP.ID]));
  const retained = new Set(photoIds(replacement || {}));
  rows(SH.REPORTS).filter(r => removedIds.indexOf(String(r[RP.ID])) < 0).forEach(r => photoIds(parseJson(r[RP.DATA], {})).forEach(id => retained.add(id)));
  const done = {};
  removed.forEach(r => photoIds(parseJson(r[RP.DATA], {})).forEach(id => {
    if (retained.has(id) || done[id]) return;
    done[id] = true;
    try {
      trashPhotoFile(ownedPhoto(id, String(r[RP.UID]), { allowTrashed: true }));
    } catch (e) {
      if (typeof Logger !== 'undefined' && Logger.log) Logger.log('略過照片清理 id=' + id + '：' + e.message);
    }
  }));
}
function discardImage(user, url, urls) {
  const list = Array.isArray(urls) ? urls.slice(0, 10) : (url ? [url] : []);
  if (!list.length) throw new Error('照片網址無效');
  const ids = list.map(u => {
    const id = photoId(u);
    if (!id) throw new Error('照片網址無效');
    return id;
  });
  return withLock(() => {
    const referenced = referencedPhotoIds();
    let trashed = 0;
    ids.forEach(id => {
      if (referenced.has(id)) return;
      const file = ownedPhoto(id, user.userId, { allowTrashed: true });
      if (typeof file.isTrashed === 'function' && file.isTrashed()) return;
      trashPhotoFile(file);
      trashed++;
    });
    return { trashed };
  });
}
/** 定時清理逾時且未被任何回報引用的暫存照片（移至垃圾桶，不永久刪除；不自動清理既有的非暫存照片）。 */
function cleanupTempPhotos(maxAgeMs) {
  const ttl = typeof maxAgeMs === 'number' && maxAgeMs >= 0 ? maxAgeMs : TEMP_PHOTO_TTL_MS;
  return withLock(() => {
    const referenced = referencedPhotoIds();
    const files = photoFolder().getFiles(), cutoff = Date.now() - ttl;
    let trashed = 0, promoted = 0;
    while (files.hasNext()) {
      const file = files.next();
      if (typeof file.isTrashed === 'function' && file.isTrashed()) continue;
      const desc = String(file.getDescription() || '');
      if (!isTempPhotoDesc(desc) || !isPlatformPhotoDesc(desc)) continue;
      if (referenced.has(file.getId())) {
        file.setDescription(desc.slice(PHOTO_TEMP_PREFIX.length));
        promoted++;
        continue;
      }
      if (file.getDateCreated().getTime() < cutoff) {
        trashPhotoFile(file);
        trashed++;
      }
    }
    if ((trashed || promoted) && typeof Logger !== 'undefined' && Logger.log) {
      Logger.log('暫存照片清理：移至垃圾桶 ' + trashed + ' 張，補轉正式 ' + promoted + ' 張');
    }
    return { trashed, promoted };
  });
}
function cleanupUserDraftPhotos(uid) {
  const referenced = referencedPhotoIds();
  const files = photoFolder().getFiles();
  let trashed = 0;
  while (files.hasNext()) {
    const file = files.next();
    if (typeof file.isTrashed === 'function' && file.isTrashed()) continue;
    if (photoOwnerUid(file.getDescription()) === String(uid) && !referenced.has(file.getId())) {
      trashPhotoFile(file);
      trashed++;
    }
  }
  return trashed;
}
function uploadImage(user, data, mime) {
  if (!/^image\/(jpeg|png)$/.test(mime)) throw new Error('照片格式無效');
  const b64 = String(data || '').replace(/^data:[^,]+,/, '');
  if (!b64) throw new Error('沒有收到照片');
  if (b64.length > 7000000) throw new Error('照片太大，請換一張小一點的');
  const ext = mime === 'image/png' ? '.png' : '.jpg';
  return withLock(() => {
    const file = photoFolder().createFile(Utilities.newBlob(Utilities.base64Decode(b64), mime, 'report-' + fmt(new Date(), 'yyyyMMdd-HHmmss') + ext));
    try {
      file.setDescription(photoDesc(user, true));
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      return 'https://lh3.googleusercontent.com/d/' + file.getId();
    } catch (e) { trashPhotoFile(file); throw e; }
  });
}

/* ---------- 我的資料 ---------- */
function myData(user) {
  const f = findPerson(user.userId);
  const n = rows(SH.REPORTS).filter(r => String(r[RP.UID]) === user.userId).length;
  if (!f) return { found: false };
  return { found: true, name: String(f.r[1]), info: parseJson(f.r[3], {}) || {}, lineName: user.displayName, reports: n };
}
function deleteMyData(user) {
  return withLock(() => {
    cleanupReportPhotos(rows(SH.REPORTS).filter(r => String(r[RP.UID]) === user.userId));
    const reports = deleteRowsWhere(SH.REPORTS, r => String(r[RP.UID]) === user.userId);
    cleanupUserDraftPhotos(user.userId);
    deleteRowsWhere(SH.MEMBERS, r => String(r[1]) === user.userId);
    deleteRowsWhere(SH.PEOPLE, r => String(r[0]) === user.userId);
    deleteSessionsOf(user.userId);
    return { reports };
  });
}

/* ---------- 每小時檢查：到了提醒時間就寄信給管理員 ---------- */
function remindTick() {
  const now = new Date();
  const dow = Number(fmt(now, 'u')) % 7; // 0＝週日
  const hour = fmt(now, 'HH');
  const props = PropertiesService.getScriptProperties();
  rows(SH.PROJECTS).map(rowToProject).filter(p => p.open).forEach(p => {
    if (p.remindDay !== dow || p.remindTime.slice(0, 2) !== hour) return;
    if (dateOf(p.start).getTime() > now.getTime() + 2 * DAY) return; // 還沒開始
    const wk = defaultWeek(p, now);
    const key = 'sent:' + p.id + ':' + wk;
    if (props.getProperty(key)) return;
    sendRemindMail(p, wk);
    props.setProperty(key, fmt(now));
  });
}

function sendRemindMail(p, wk) {
  const st = projectStats(p.id);
  const got = {}; st.reports.filter(r => r.week === wk).forEach(r => { got[r.userId] = true; });
  const missing = st.members.filter(m => !got[m.userId]).map(m => m.name);
  const link = 'https://liff.line.me/' + CONFIG.LIFF_ID + '?remind=' + encodeURIComponent(p.id);
  // 寄給項目設定的 Email；沒有設定就寄給總管理人
  const to = p.email ? p.email.split(/,\s*/) : rows(SH.ADMINS).map(r => str(r[2], 100)).filter(e => /@/.test(e));
  if (!to.length) to.push(Session.getEffectiveUser().getEmail());
  const subject = '【回報提醒】' + p.title + ' ' + weekLabel(wk) + '，截止 ' + dueLabel(p, wk);
  const html = '<div style="font-family:sans-serif;line-height:1.7;color:#2F3343">'
    + '<p>「' + p.title + '」' + weekLabel(wk) + ' 的回報，截止時間是 <b>' + dueLabel(p, wk) + '</b>。</p>'
    + '<p>目前已交 ' + Object.keys(got).length + '／' + st.members.length + ' 人' + (missing.length ? '，還沒交：' + missing.join('、') : '') + '。</p>'
    + '<p><a href="' + link + '" style="display:inline-block;background:#2F3343;color:#F7F1E4;padding:10px 18px;border-radius:10px;text-decoration:none;font-weight:bold">打開平台，把提醒貼到群組</a></p>'
    + '<p style="color:#67645F;font-size:13px">請在手機上點這個連結（會用 LINE 打開），按「發提醒到群組」，選擇群組就完成了。</p></div>';
  MailApp.sendEmail({ to: to.join(','), subject, htmlBody: html, name: '全時間工作重點回報' });
}

/** 手動測試提醒信：在 Apps Script 選這個函式執行，會寄出第一個進行中項目的提醒 */
function testRemindMail() {
  const p = rows(SH.PROJECTS).map(rowToProject).filter(x => x.open)[0];
  if (!p) throw new Error('還沒有進行中的項目');
  sendRemindMail(p, defaultWeek(p));
}

/** 第一次設定用：管理員還沒有人時，把最早從 LINE 登入平台的人（「登入」工作表第一筆）設為管理員。只有試算表擁有者能在 Apps Script 執行 */
function addFirstAdmin() {
  const adm = sheet(SH.ADMINS);
  if (adm.getLastRow() > 1) { Logger.log('已經有管理員了：' + adm.getRange(2, 1, adm.getLastRow() - 1, 2).getValues().map(r => r.join(' ')).join('、')); return; }
  const s = rows(SESSION_SHEET)[0];
  if (!s) throw new Error('還沒有人登入過平台，請先從 LINE 打開平台一次');
  const uid = String(s[1]), prof = profileOf(uid);
  adm.appendRow([uid, sheetText(prof.name || String(s[2])), sheetText(Session.getEffectiveUser().getEmail())]);
  Logger.log('已設為管理員：' + (prof.name || s[2]) + ' ' + uid);
}

/** 管理員在 Apps Script 編輯器手動執行；只記錄重複代碼的列號及公式儲存格位置，不記錄內容。 */
function auditExistingData() {
  const sh = sheet(SH.PROJECTS), values = sh.getDataRange().getValues(), seen = {};
  for (let i = 1; i < values.length; i++) {
    const id = String(values[i][PJ.ID]);
    if (!id) continue;
    if (!seen[id]) seen[id] = [];
    seen[id].push(i + 1);
  }
  Object.keys(seen).forEach(id => { if (seen[id].length > 1) Logger.log('項目代碼重複，列號：' + seen[id].join(', ')); });
  Object.keys(HEADERS).concat([SESSION_SHEET]).forEach(name => {
    const target = sheet(name);
    if (!target) return;
    const formulas = target.getDataRange().getFormulas();
    formulas.forEach((row, i) => row.forEach((formula, j) => {
      if (formula) Logger.log('公式位置：' + name + ' 第 ' + (i + 1) + ' 列，第 ' + (j + 1) + ' 欄');
    }));
  });
}

/** 唯讀盤點照片資料夾中未被任何回報引用的檔案（只列清單，不自動刪除或修改）。 */
function auditOrphanPhotos() {
  const referenced = referencedPhotoIds();
  const files = photoFolder().getFiles();
  const orphans = [];
  let total = 0;
  while (files.hasNext()) {
    const file = files.next();
    if (typeof file.isTrashed === 'function' && file.isTrashed()) continue;
    total++;
    const id = file.getId();
    if (referenced.has(id)) continue;
    const desc = String(file.getDescription() || '');
    const status = isTempPhotoDesc(desc) && isPlatformPhotoDesc(desc) ? 'temp'
      : isPlatformPhotoDesc(desc) ? 'legacy_orphan' : 'other';
    const d = typeof file.getDateCreated === 'function' ? file.getDateCreated() : null;
    const created = d ? (typeof Utilities !== 'undefined' ? fmt(d, 'yyyy/MM/dd HH:mm') : d.toISOString()) : '';
    orphans.push({ id, name: String(typeof file.getName === 'function' ? file.getName() : ''), created, status });
  }
  if (typeof Logger !== 'undefined' && Logger.log) {
    Logger.log('照片盤點：資料夾共 ' + total + ' 個檔案，回報引用 ' + referenced.size + ' 張，未引用 ' + orphans.length + ' 個（不自動刪除）');
    orphans.forEach(o => Logger.log('未引用照片：[' + o.status + '] id=' + o.id + ' 建立=' + o.created));
  }
  return { total, referencedCount: referenced.size, orphans };
}
