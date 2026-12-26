/* ======== 只需要改這兩行 ======== */
const LIFF_ID = '2012412693-oJoL0N7l';
const GAS_URL = 'https://script.google.com/macros/s/AKfycby0_P6aL5zURgr1j8a9aPbcSqda-2t5mvRTO0YQwj2ACHe-QIybW18Uy8bLx78DmQf8iQ/exec';
/* ================================ */

let PARAMS = new URLSearchParams(location.search);
// LIFF 還沒設定，或網址帶 ?demo 時，用範例資料預覽畫面
const DEMO = LIFF_ID.startsWith('請填') || PARAMS.has('demo');
const DEMO_MODE = PARAMS.get('demo') || '';

const $app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let NAV = 0; // 每換一次畫面加 1；背景抓到新資料時，只在使用者還停在同一個畫面才重畫
let ACTIVE_DRAFT_FORM = null;
const view = html => { cleanupActiveDrafts(); NAV++; $app.innerHTML = html; window.scrollTo(0, 0); };
const $ = id => document.getElementById(id);
const $$ = sel => Array.from(document.querySelectorAll(sel));
/** 載入中的骨架畫面：先把版面排出來，資料到了再填進去 */
const skeleton = kind => {
  const bar = (w, h = 14, mt = 10) => `<i class="sk" style="width:${w};height:${h}px;margin-top:${mt}px"></i>`;
  const card = () => `<div class="sk-card">${bar('60%', 18, 0)}${bar('85%')}${bar('30%', 20)}</div>`;
  if (kind === 'home') return `${header(tr('全時間工作重點回報'))}<nav class="tabs"><button aria-selected="true">${tr("我的回報")}</button><button>…</button></nav><div class="sk-wrap">${card()}${card()}</div>`;
  if (kind === 'form') return `<div class="subbar"><button class="back" onclick="goHome()">‹ ${tr("首頁")}</button><span></span></div><div class="sk-wrap">${bar('45%', 44, 0)}<div class="sk-card" style="margin-top:14px;border-top:6px solid var(--rule)">${bar('35%', 26, 0)}${bar('70%')}${bar('100%', 48, 18)}${bar('100%', 48)}${bar('40%', 18, 22)}${bar('100%', 44)}${bar('100%', 44)}${bar('100%', 44)}</div></div>`;
  return `<div class="subbar"><button class="back" onclick="TAB='admin';homeFlow()">‹ ${tr('所有項目')}</button><span></span></div><div class="sk-wrap">${bar('70%', 30, 0)}${bar('100%', 40, 16)}${bar('100%', 48, 16)}<div class="facts three" style="margin-top:12px">${card()}${card()}${card()}</div>${bar('100%', 52, 14)}</div>`;
};
const loading = () => `<div class="loading" role="status"><span class="dot"></span><span class="dot"></span><span class="dot"></span></div>`;
const isHttps = u => /^https:\/\//.test(u || '');
const sleep = ms => new Promise(r => setTimeout(r, ms));

let toastTimer;
function toast(msg) {
  msg = tr(msg);
  const t = $('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}
function copyText(text, done) {
  navigator.clipboard.writeText(text).then(() => toast(done), () => toast('無法複製，請長按文字自行複製'));
}
/** 危險動作按兩下確認 */
function armThen(btn, label, fn) {
  if (!btn.classList.contains('armed')) {
    const old = btn.textContent;
    btn.classList.add('armed'); btn.textContent = label;
    setTimeout(() => { if (btn.isConnected && !btn.disabled) { btn.classList.remove('armed'); btn.textContent = old; } }, 3500);
    return;
  }
  btn.disabled = true;
  Promise.resolve(fn()).catch(e => { toast(tr(e.message)); btn.disabled = false; });
}

/* ================= 週次 ================= */
// 一週＝週一～週日，週次用該週一的日期「yyyy-MM-dd」表示
const WD = '日一二三四五六';
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const mondayOf = d => addDays(d, -((d.getDay() + 6) % 7));
const md = d => `${d.getMonth() + 1}/${d.getDate()}`;
const weekLabel = wk => { const a = parseYmd(wk); return a ? `${md(a)}～${md(addDays(a, 6))}` : ''; };
/** 截止：該週結束後的週一，例如「11/2（一）12:00」 */
const dueLabel = (wk, time) => { const a = parseYmd(wk); if (!a) return ''; const d = addDays(a, 7); return currentLanguage === 'en' ? `${md(d)} (Mon) ${time || '12:00'}` : `${md(d)}（${WD[d.getDay()]}）${time || '12:00'}`; };
const REMIND_DAYS = { 6: '週六', 0: '週日', 1: '週一' };

/* ================= 回報欄位 =================
   每個項目有自己的欄位，管理員可以增刪、調整順序：
   info＝記住的資料（專區、校園…填一次之後自動帶入）、number＝數字、list＝名單（可加代號，例如 A追求/B禱告/C出訪）、text＝文字、photo＝照片 */
const FIELD_TYPES = { info: '記住的資料', number: '數字', list: '名單', text: '文字', photo: '照片' };
const newId = () => 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const DEFAULT_FIELDS = () => [
  { id: 'f1', type: 'info', label: '專區' },
  { id: 'f2', type: 'info', label: '校園' },
  { id: 'f3', type: 'number', label: '青少年家聚會數' },
  { id: 'f4', type: 'list', label: '陪排成員', slots: 5, tags: ['A追求', 'B禱告', 'C出訪'] },
  { id: 'f5', type: 'list', label: '邀約人入排', slots: 1, tags: [] },
  { id: 'f6', type: 'list', label: '與牧養者/得少聯絡', slots: 5, tags: [] },
  { id: 'f7', type: 'list', label: '邀約主日', slots: 3, tags: [] },
  { id: 'f8', type: 'text', label: '本週重點（選填）' },
  { id: 'f9', type: 'photo', label: '照片（選填）' },
];
/** 代號「A追求」在名單上只顯示「A」 */
const tagCode = t => /^[A-Za-z0-9]/.test(t) ? t[0] : t;
const fieldTitle = f => f.type === 'list' && (f.tags || []).length ? `${f.label}（${f.tags.join('/')}）` : f.label;
const plainLabel = f => f.label.replace(/（選填）$/, '');
const listItems = v => (Array.isArray(v) ? v : []).filter(x => x && String(x.n || '').trim());
const MAX_PHOTOS = 4;

/** 回報轉成文字，格式跟大家原本在群組貼的一樣 */
function reportText(p, r) {
  const L = [weekLabel(r.week), `【${r.name}】`];
  let afterBlock = false;
  p.fields.forEach(f => {
    const v = (r.data || {})[f.id];
    if (f.type === 'info' || f.type === 'number') {
      if (afterBlock) { L.push(''); afterBlock = false; }
      L.push(`${f.label}：${v ?? ''}`);
    } else if (f.type === 'list') {
      const it = listItems(v);
      L.push('', `${fieldTitle(f)}：`);
      (it.length ? it : [{ n: '' }]).forEach((x, i) => L.push(`${i + 1}.${x.n}${(x.t || []).map(tagCode).join('')}`));
      afterBlock = true;
    } else if (f.type === 'text' && String(v || '').trim()) {
      L.push('', `${plainLabel(f)}：`, String(v).trim());
      afterBlock = true;
    }
  });
  return L.join('\n');
}

/** 統計用的指標：回報人數、每個數字欄位的總和、每個名單的人數與各代號人數 */
function metricsOf(p) {
  const out = [{ key: '_n', label: '回報人數', get: () => 1 }];
  p.fields.forEach(f => {
    if (f.type === 'number') out.push({ key: f.id, label: f.label, get: r => +((r.data || {})[f.id]) || 0 });
    if (f.type === 'list') {
      out.push({ key: f.id, label: `${f.label}（人）`, get: r => listItems((r.data || {})[f.id]).length });
      (f.tags || []).forEach(t => out.push({ key: `${f.id}:${t}`, label: `${f.label}・${t}`, sub: true,
        get: r => listItems((r.data || {})[f.id]).filter(x => (x.t || []).includes(t)).length }));
    }
  });
  return out;
}
const metricLabel = label => currentLanguage === 'en' ? (label === '回報人數' ? 'Reports submitted' : label.replace(/（人）$/, ' (people)')) : label;
const sumOf = (m, reps) => reps.reduce((n, r) => n + m.get(r), 0);

/* ================= 圖卡色調（沿用活動登記平台） ================= */
const THEMES = {
  classic: { name: '經典',     btn: '#2F3343', notch: '#C49356', paper: '#FFFDF8', ink: '#2F3343', muted: '#67645F', line: '#E4DCCC' },
  feast:   { name: '愛筵聚餐', btn: '#9A3B26', notch: '#E0A458', paper: '#FFF8F1', ink: '#3A2A22', muted: '#7A6457', line: '#EEDCCB' },
  prayer:  { name: '禱告',     btn: '#2B4C7E', notch: '#9DB4D3', paper: '#F6F8FC', ink: '#1F2D44', muted: '#5D6B80', line: '#D9E1EE' },
  gospel:  { name: '福音開展', btn: '#2E6B4F', notch: '#A8C686', paper: '#F6FAF4', ink: '#1F3A2D', muted: '#5B6E62', line: '#D7E5D4' },
  youth:   { name: '青年',     btn: '#6B3FA0', notch: '#F2B84B', paper: '#FBF8FF', ink: '#2E2240', muted: '#6C6280', line: '#E4DCF0' },
  kids:    { name: '兒童',     btn: '#B4470F', notch: '#F4C542', paper: '#FFFBEF', ink: '#3B2A12', muted: '#7A6A50', line: '#F0E2C2' },
  study:   { name: '讀經成全', btn: '#5B4636', notch: '#C9A66B', paper: '#FAF6EF', ink: '#33281F', muted: '#6F6255', line: '#E6DCCB' },
  service: { name: '服事',     btn: '#1F6F78', notch: '#8FC1C7', paper: '#F4FAFA', ink: '#173B40', muted: '#587073', line: '#D3E6E8' },
};
const themeOf = p => THEMES[p && p.theme] || THEMES.classic;
const themeVars = t => `--paper:${t.paper};--line:${t.btn};--marigold:${t.notch};--ink:${t.ink};--ink-2:${t.muted};--rule:${t.line}`;

function ticket(p, stubHtml, extra = '') {
  return `<article class="ticket" style="${themeVars(themeOf(p))}">
    ${extra}
    <div class="main">
      <h2 class="title">${esc(p.title || '')}</h2>
      ${p.desc ? `<p class="desc">${esc(p.desc)}</p>` : ''}
    </div>
    <div class="perf" aria-hidden="true"></div>
    ${stubHtml}
  </article>`;
}

/* ================= 預覽模式用的假資料 ================= */
const DEMO_NOW = new Date(2026, 10, 2, 9, 0); // 11/2（一）早上：要回報 10/26～11/1
const demo = (() => {
  const people = {
    U1: { name: '孫學暐', info: { 專區: '復興', 校園: '台中高工' } },
    U2: { name: '簡晨光', info: { 專區: '復興', 校園: '台中一中' } },
    U3: { name: '王小明', info: { 專區: '北屯', 校園: '東山高中' } },
    U4: { name: '陳怡君', info: { 專區: '北屯', 校園: '文華高中' } },
    U5: { name: '林志豪', info: { 專區: '西屯', 校園: '西苑高中' } },
  };
  const pool = ['甘樂與', '許祐耘', '劉冠佑', '陳延鑫', '尤昶景', '黃柏翰', '吳承恩', '張家瑜', '李品睿', '蔡宜庭', '鄭宇翔', '周芷安', '郭琳婷', '何俊廷', '謝語彤'];
  let seed = 11; const rnd = n => { seed = (seed * 9301 + 49297) % 233280; return Math.floor(seed / 233280 * n); };
  const pick = (k, tags) => Array.from({ length: k }, () => ({ n: pool[rnd(pool.length)], t: tags ? [tags[rnd(tags.length)]] : [] }));
  const reports = [];
  let w = parseYmd('2026-09-07');
  for (let i = 0; i < 8; i++, w = addDays(w, 7)) {
    const wk = ymd(w);
    Object.keys(people).forEach(uid => {
      if (wk === '2026-10-26' && (uid === 'U2' || uid === 'U5')) return; // 這週還沒交
      if (rnd(10) === 0) return;
      const pp = people[uid];
      reports.push({ id: `R${reports.length + 1}`, week: wk, userId: uid, name: pp.name, time: `${md(addDays(w, 7))} ${pad(8 + rnd(4))}:${pad(rnd(60))}`, late: rnd(8) === 0,
        data: { f1: pp.info.專區, f2: pp.info.校園, f3: 4 + rnd(9), f4: pick(2 + rnd(4), ['A追求', 'B禱告', 'C出訪']), f5: pick(rnd(2)), f6: pick(1 + rnd(3)), f7: pick(rnd(3)), f8: rnd(3) ? '' : '這週帶兩位新朋友參加家聚會，請為他們禱告。', f9: [] } });
    });
  }
  const ex = reports.find(r => r.week === '2026-10-26' && r.userId === 'U1');
  if (ex) Object.assign(ex, { late: false, data: { f1: '復興', f2: '台中高工', f3: 10,
    f4: [{ n: '甘樂與', t: ['A追求'] }, { n: '許祐耘', t: ['A追求'] }, { n: '劉冠佑', t: ['A追求'] }, { n: '陳延鑫', t: ['B禱告'] }, { n: '尤昶景', t: ['A追求'] }],
    f5: [], f6: [{ n: '郭琳婷', t: [] }], f7: [], f8: '', f9: [] } });
  if (DEMO_MODE === 'first') delete people.U2;
  return {
    me: { userId: 'U2', displayName: '晨光', isAdmin: true },
    people, reports,
    projects: [{ id: 'P1', title: '全時間工作重點回報', desc: '每週一中午前，回報上一週（週一～週日）的重點。', start: '2026-09-07', end: '', remindDay: 0, remindTime: '20:00', dueTime: '12:00', open: true, theme: 'youth', fields: DEFAULT_FIELDS(), created: '2026/9/1', owner: '簡晨光', ownerId: 'U2', email: '' },
      { id: 'P2', title: '北屯專區禱告回報', desc: '', start: '2026-10-05', end: '', remindDay: 6, remindTime: '21:00', dueTime: '12:00', open: true, theme: 'prayer', fields: [{ id: 'g1', type: 'number', label: '禱告次數' }, { id: 'g2', type: 'text', label: '禱告重點' }], created: '2026/10/1', owner: '王小明', ownerId: 'U3', email: '' }],
    members: { P1: ['U1', 'U2', 'U3', 'U4', 'U5'].filter(u => people[u]) },
  };
})();

/** 預設要回報的週：週六、週日填本週；週一到週五填上一週 */
function demoDefaultWeek(p) {
  const wd = DEMO_NOW.getDay();
  let w = mondayOf(DEMO_NOW);
  if (!(wd === 6 || wd === 0)) w = addDays(w, -7);
  const s = mondayOf(parseYmd(p.start));
  if (w < s) w = s;
  if (p.end && w > mondayOf(parseYmd(p.end))) w = mondayOf(parseYmd(p.end));
  return ymd(w);
}
function demoWeeks(p) {
  const out = [], last = parseYmd(demoDefaultWeek(p));
  for (let w = mondayOf(parseYmd(p.start)); w <= last; w = addDays(w, 7)) out.unshift(ymd(w));
  return out;
}
if (DEMO) window.liff = { isInClient: () => false, closeWindow() {}, isApiAvailable: () => false, getContext: () => null, isLoggedIn: () => true };

/* ---------- LINE 程式庫在背景載入、初始化：有 60 天通行證時，畫面不用等它 ---------- */
let LIFF_OK = DEMO;
const LIFF_READY = DEMO ? Promise.resolve() : new Promise((ok, bad) => {
  if (window.liff) return ok();
  const sc = document.createElement('script');
  sc.src = 'https://static.line-scdn.net/liff/edge/2/sdk.js';
  sc.onload = ok; sc.onerror = () => bad(new Error('LINE 程式庫載入失敗，請檢查網路'));
  document.head.append(sc);
}).then(() => liff.init({ liffId: LIFF_ID })).then(() => { LIFF_OK = true; });
LIFF_READY.catch(() => {});
/** 是否在 LINE 裏面打開（LINE 程式庫還沒好時先看瀏覽器資訊） */
const inClient = () => DEMO ? false : LIFF_OK ? liff.isInClient() : /\bLine\//i.test(navigator.userAgent);
async function closeLine() { await LIFF_READY.catch(() => {}); if (LIFF_OK) liff.closeWindow(); }

async function demoApi(action, d) {
  await sleep(PARAMS.has('slow') && action !== 'listProjects' ? 1800 : 250); // ?slow 模擬真實後端的速度
  const me = demo.me.userId;
  const P = id => demo.projects.find(p => p.id === id);
  const prof = () => demo.people[me] || { name: '', info: {} };
  const statsOf = p => ({ project: p, weeks: demoWeeks(p), defaultWeek: demoDefaultWeek(p),
    members: (demo.members[p.id] || []).map(u => ({ userId: u, name: demo.people[u].name, info: demo.people[u].info })),
    reports: demo.reports.filter(r => (r.project || 'P1') === p.id) });
  switch (action) {
    case 'me': return { ok: true, ...demo.me, profile: prof() };
    case 'home': return { ok: true, me: { ...demo.me, profile: prof() }, projects: (await demoApi('listProjects')).projects };
    case 'listProjects': return { ok: true, projects: demo.projects.map(p => {
      const wk = demoDefaultWeek(p), got = demo.reports.filter(r => r.week === wk);
      return { ...p, canManage: demo.me.isAdmin || p.ownerId === me, defaultWeek: wk, submitted: got.length, memberCount: (demo.members[p.id] || []).length, mineDone: got.some(r => r.userId === me), isMember: (demo.members[p.id] || []).includes(me) };
    }) };
    case 'project': {
      const p = P(d.projectId); if (!p) throw new Error('找不到這個回報項目');
      const weeks = demoWeeks(p), wk = d.week && weeks.includes(d.week) ? d.week : demoDefaultWeek(p);
      const mineAll = demo.reports.filter(r => r.userId === me);
      if (DEMO_MODE === 'done' && !mineAll.some(r => r.week === wk)) demo.reports.push({ id: 'Rme', week: wk, userId: me, name: prof().name, time: '11/2 09:12', late: false, data: { f1: '復興', f2: '台中一中', f3: 6, f4: [{ n: '黃柏翰', t: ['A追求', 'C出訪'] }, { n: '李品睿', t: ['B禱告'] }], f5: [{ n: '蔡宜庭', t: [] }], f6: [], f7: [{ n: '黃柏翰', t: [] }], f8: '', f9: [] } });
      const mine = demo.reports.find(r => r.userId === me && r.week === wk) || null;
      const last = demo.reports.filter(r => r.userId === me && r.week < wk).sort((a, b) => b.week.localeCompare(a.week))[0] || null;
      return { ok: true, canManage: demo.me.isAdmin || p.ownerId === me, project: p, week: wk, weeks: weeks.map(w => ({ week: w, done: mineAll.some(r => r.week === w) || (mine && w === wk) })), mine, last, profile: prof() };
    }
    case 'saveProfile': demo.people[me] = { name: String(d.name || '').trim(), info: { ...prof().info, ...(d.info || {}) } }; if (!demo.people[me].name) throw new Error('請填寫姓名'); return { ok: true, profile: demo.people[me] };
    case 'submit': {
      const p = P(d.projectId);
      if (!prof().name) throw new Error('請先填寫姓名');
      const info = {}; p.fields.filter(f => f.type === 'info').forEach(f => { info[f.label] = d.data[f.id] || ''; });
      demo.people[me].info = { ...demo.people[me].info, ...info };
      if (!(demo.members[p.id] || []).includes(me)) (demo.members[p.id] = demo.members[p.id] || []).push(me);
      let r = demo.reports.find(x => x.userId === me && x.week === d.week);
      const now = `${md(DEMO_NOW)} ${pad(DEMO_NOW.getHours())}:${pad(DEMO_NOW.getMinutes())}`;
      if (r) Object.assign(r, { data: d.data, name: prof().name, edited: now });
      else demo.reports.push(r = { id: 'R' + Date.now(), week: d.week, userId: me, name: prof().name, time: now, late: false, data: d.data });
      return { ok: true, report: r, updated: !!r.edited, submitted: demo.reports.filter(x => x.week === d.week).length, memberCount: demo.members[p.id].length };
    }
    case 'myReports': return { ok: true, project: P(d.projectId), reports: demo.reports.filter(r => r.userId === me).sort((a, b) => b.week.localeCompare(a.week)) };
    case 'weekReports': return { ok: true, project: P(d.projectId), week: d.week, reports: demo.reports.filter(r => r.week === d.week) };
    case 'projectStats': return { ok: true, ...statsOf(P(d.projectId)) };
    case 'createProject': { const p = { ...d.project, id: 'P' + Date.now(), open: true, created: md(DEMO_NOW), owner: prof().name, ownerId: me }; demo.projects.unshift(p); demo.members[p.id] = []; return { ok: true, project: p }; }
    case 'updateProject': { const p = P(d.projectId); Object.assign(p, d.project); return { ok: true, project: p }; }
    case 'setOpen': { const p = P(d.projectId); p.open = d.open; return { ok: true, project: p }; }
    case 'deleteProject': demo.projects = demo.projects.filter(p => p.id !== d.projectId); return { ok: true };
    case 'removeMember': demo.members[d.projectId] = demo.members[d.projectId].filter(u => u !== d.userId); return { ok: true, ...statsOf(P(d.projectId)) };
    case 'uploadImage': return { ok: true, url: d.data };
    case 'discardImage': return { ok: true };
    case 'myData': return { ok: true, found: !!demo.people[me], name: prof().name, info: prof().info, lineName: '簡晨光 Isaiah Chien', reports: demo.reports.filter(r => r.userId === me).length, projects: 1 };
    case 'deleteReport': { const r = demo.reports.find(x => x.id === d.reportId); if (!r) throw new Error('找不到這則回報'); if (r.userId !== me && !demo.me.isAdmin) throw new Error('只能刪除自己的回報'); demo.reports = demo.reports.filter(x => x !== r); return { ok: true, week: r.week }; }
    case 'deleteMyData': return { ok: true, reports: demo.reports.filter(r => r.userId === me).length };
  }
  throw new Error('預覽模式不支援：' + action);
}

/* ---------- 平台通行證：登入一次，60 天內不用再登入 ---------- */
const SESSION_KEY = 'report.session';
const getSession = () => { try { const s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); return s && s.expires > Date.now() + 60000 ? s : null; } catch (e) { return null; } };
const setSession = s => { try { s ? localStorage.setItem(SESSION_KEY, JSON.stringify({ token: s.token, expires: s.expires })) : localStorage.removeItem(SESSION_KEY); } catch (e) {} };

async function api(action, data = {}) {
  if (action === 'home' && !DEMO) {
    // 後端還沒更新到有 home 的版本時，改成同時發 me 和 listProjects（並行，仍比依序快）
    try { return await apiRaw('home', data); }
    catch (e) {
      if (!/未知的動作/.test(e.message)) throw e;
      const [me, lp] = await Promise.all([apiRaw('me'), apiRaw('listProjects')]);
      return { ok: true, me, projects: lp.projects };
    }
  }
  return apiRaw(action, data);
}
async function apiRaw(action, data = {}) {
  if (DEMO) { const r = await demoApi(action, data); if (!READS.has(action) && action !== 'uploadImage' && action !== 'discardImage') afterWrite(data); return JSON.parse(JSON.stringify(r)); }
  const body = { action, ...data };
  const s = action === 'session' ? null : getSession();
  if (s) body.session = s.token; else { await LIFF_READY; body.idToken = liff.getIDToken(); }
  const r = await fetch(GAS_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!j.ok) {
    if (j.error === 'SESSION_EXPIRED') {
      setSession(null);
      await LIFF_READY;
      if (liff.isLoggedIn()) return apiRaw(action, data);
      liff.login({ redirectUri: location.href }); throw new Error('登入已過期，正在重新登入');
    }
    if (j.error === 'TOKEN_EXPIRED') { await LIFF_READY; liff.logout(); liff.login({ redirectUri: location.href }); throw new Error('登入已過期，正在重新登入'); }
    throw new Error(j.error);
  }
  if (!READS.has(action) && action !== 'session' && action !== 'uploadImage' && action !== 'discardImage') afterWrite(data);
  return j;
}

/* ---------- 加速：先用上次的資料馬上顯示，背景再向後端拿最新的 ----------
   後端（Google Apps Script）每次要 1～2 秒，所以讀取的結果存在手機裏；
   打開畫面時先顯示上次的內容，新資料回來若有不同再更新畫面。送出、修改、刪除後清掉暫存。 */
const READS = new Set(['home', 'project', 'projectStats', 'weekReports', 'myReports', 'myData']);
const CACHE_KEY = 'report.cache.v2'; // v2：回報加上版本；舊暫存（含別人的每週回報）一併清掉
try { localStorage.removeItem('report.cache.v1'); } catch (e) {}
let CACHE = {};
try { const c = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); const tk = (getSession() || {}).token || ''; CACHE = c.owner === tk.slice(0, 12) ? c.data || {} : {}; } catch (e) { CACHE = {}; }
let cacheTimer;
function saveCache() {
  clearTimeout(cacheTimer);
  cacheTimer = setTimeout(() => {
    try {
      const keys = Object.keys(CACHE); while (keys.length > 40) delete CACHE[keys.shift()];
      const str = JSON.stringify({ owner: ((getSession() || {}).token || '').slice(0, 12), data: CACHE });
      if (str.length < 3e6) localStorage.setItem(CACHE_KEY, str); else localStorage.removeItem(CACHE_KEY);
    } catch (e) {}
  }, 300);
}
let cacheGeneration = 0; // 清掉暫存後，清之前就送出的讀取結果不再寫回暫存
function clearCache() { cacheGeneration++; CACHE = {}; INFLIGHT.clear(); saveCache(); }
/** 送出、修改、刪除之後：清掉暫存，並馬上在背景重抓首頁和這個項目，回去時就不用等 */
function afterWrite(data) {
  clearCache();
  const pid = data && data.projectId;
  setTimeout(() => prefetch([['home', {}], ...(pid ? [['project', { projectId: pid, week: '' }]] : [])]), 0);
}
const INFLIGHT = new Map();
const ckey = (action, data) => action + ':' + JSON.stringify(data || {});
/** 讀取：有暫存就馬上回傳暫存，背景更新；onFresh(新資料) 只在內容真的變了才呼叫 */
function apiCached(action, data = {}, onFresh) {
  const k = ckey(action, data), old = CACHE[k];
  let p = INFLIGHT.get(k);
  if (!p) {
    const generation = cacheGeneration;
    p = api(action, data).then(r => { if (generation === cacheGeneration) { CACHE[k] = r; saveCache(); } return r; }).finally(() => { if (INFLIGHT.get(k) === p) INFLIGHT.delete(k); });
    INFLIGHT.set(k, p);
  }
  if (old === undefined) return p;
  p.then(r => { if (onFresh && JSON.stringify(r) !== JSON.stringify(old)) onFresh(r); }).catch(() => {});
  return Promise.resolve(old);
}
/** 背景先抓好，點進去時就不用等 */
function prefetch(list) {
  let i = 0;
  const next = () => { if (i >= list.length) return; const [a, d] = list[i++]; if (CACHE[ckey(a, d)] === undefined) apiCached(a, d).catch(() => {}).finally(next); else next(); };
  next(); next();
}
/** 背景新資料回來時，使用者還在同一個畫面才重畫 */
const stillHere = nav => nav === NAV;

/* ================= 入口 ================= */
let ME = null;
async function main() {
  try {
    if (PARAMS.has('install')) return installFlow();
    // 從 liff.line.me 進來時，參數包在 liff.state 裏：自己先拆開，不用等 LINE 初始化
    const st = PARAMS.get('liff.state');
    if (st) { const q = st.includes('?') ? st.slice(st.indexOf('?') + 1) : ''; new URLSearchParams(q).forEach((v, k) => PARAMS.set(k, v)); }
    if (!DEMO && !getSession()) {
      // 第一次（或通行證過期）才需要等 LINE 登入
      if (!ME) view(skeleton('home'));
      await LIFF_READY;
      new URLSearchParams(location.search).forEach((v, k) => PARAMS.set(k, v));
      if (!liff.isLoggedIn()) { liff.login({ redirectUri: location.href }); return; }
      api('session').then(setSession).catch(() => {}); // 不用等，背景建立 60 天通行證
    }
    if (PARAMS.has('mydata')) return myDataFlow();
    if (PARAMS.get('all') && PARAMS.get('p')) { loadMe(); return weekAllFlow(PARAMS.get('p'), PARAMS.get('w')); }
    if (PARAMS.get('fwd')) return forwardFlow(PARAMS.get('fwd'), PARAMS.get('p'), PARAMS.get('w'), PARAMS.get('r'));
    const pid = PARAMS.get('p');
    if (pid || ['report', 'first', 'done'].includes(DEMO_MODE)) { loadMe(); return reportFlow(pid || 'P1', PARAMS.get('w')); }
    await homeFlow();
    const rid = PARAMS.get('remind') || (DEMO_MODE === 'admin' ? 'P1' : '');
    if (rid) openProject(rid, 'week');
  } catch (e) {
    view(`<section class="solo">${ticket({ title: tr('無法開啟') }, `<div class="result-msg"><p>${esc(tr(e.message))}</p><p class="muted">${tr("請關閉後從 LINE 重新開啟一次。")}</p></div>`)}</section>`);
  }
}

const header = title => `<header class="top"><div class="brand"><img class="logo" src="img/in-christ.svg" alt="${tr("IN CHRIST 標誌")}" width="44" height="44"><h1>${esc(title)}</h1></div><button class="help" id="help" type="button" aria-label="${tr("使用教學")}">?</button></header>
  ${DEMO ? `<p class="demo-note">${tr("預覽模式：目前使用範例資料。")}</p>` : ''}`;
const subbar = (label, title) => `<div class="subbar"><button class="back" id="back">‹ ${esc(label)}</button>${title ? `<h1>${esc(title)}</h1>` : '<span></span>'}</div>`;

/* ================= 填寫回報 ================= */
let R = null; // 目前的回報表單 { project, week, weeks, mine, last, profile, data }

async function reportFlow(pid, wk) {
  MANAGING = false;
  const key = { projectId: pid, week: wk || '' };
  if (CACHE[ckey('project', key)] === undefined) view(skeleton('form'));
  let nav; const start = NAV;
  const show = r => {
    R = r;
    document.title = r.project.title;
    if (!r.profile || !r.profile.name) return nameForm();
    if (DEMO_MODE === 'done' && r.mine) return resultView(r.mine, false, false);
    reportForm();
  };
  const r = await apiCached('project', key, fresh => { if (stillHere(nav) && !(R && R.dirty)) { show(fresh); nav = NAV; } });
  if (NAV !== start) return; // 等待時使用者已經去了別頁
  show(r); nav = NAV;
}

/** 第一次使用：留下姓名（之後都記得，可以在「我的資料」修改） */
function nameForm() {
  const p = R.project;
  view(`<section class="solo">
    ${ticket(p, `<div class="result-msg">
      <p><b>${tr("第一次回報，請留下你的姓名")}</b></p>
      <p class="muted" style="margin-bottom:14px">${tr("只要填這一次，之後打開就直接填回報。回報圖卡上會顯示這個名字。")}</p>
      <label class="field"><span>${tr("姓名")}</span><input id="f-name" autocomplete="name" value="${esc(DEMO ? '' : (ME && ME.displayName) || '')}" maxlength="20"></label>
      <button id="f-go" class="btn send" style="margin-top:6px">${tr("下一步：填寫回報")}</button>
    </div>`)}
  </section>`);
  const btn = $('f-go');
  btn.onclick = async () => {
    const name = $('f-name').value.trim();
    if (!name) { toast(tr('請填寫姓名')); return; }
    btn.disabled = true; btn.textContent = tr('儲存中');
    try { R.profile = (await api('saveProfile', { name })).profile; reportForm(); }
    catch (e) { toast(tr(e.message)); btn.disabled = false; btn.textContent = tr('下一步：填寫回報'); }
  };
}

function blankData(p, profile) {
  const d = {};
  p.fields.forEach(f => {
    if (f.type === 'info') d[f.id] = (profile.info || {})[f.label] || '';
    else if (f.type === 'number') d[f.id] = '';
    else if (f.type === 'list') d[f.id] = Array.from({ length: Math.max(1, +f.slots || 1) }, () => ({ n: '', t: [] }));
    else if (f.type === 'text') d[f.id] = '';
    else if (f.type === 'photo') d[f.id] = [];
  });
  return d;
}
/** 名單至少保留設定的空格數 */
const canAdd = f => f.more !== false; // 填寫者可以「再加一格」（預設可以）
function padList(f, list) {
  let it = listItems(list).map(x => ({ n: x.n, t: [...(x.t || [])] }));
  if (!canAdd(f)) it = it.slice(0, +f.slots || 1);
  while (it.length < (+f.slots || 1)) it.push({ n: '', t: [] });
  return it;
}
function dataFrom(p, src, profile) {
  const d = blankData(p, profile);
  if (!src) return d;
  p.fields.forEach(f => {
    const v = src[f.id];
    if (v == null) return;
    if (f.type === 'list') d[f.id] = padList(f, v);
    else if (f.type === 'photo') d[f.id] = Array.isArray(v) ? v.slice(0, MAX_PHOTOS) : [];
    else d[f.id] = v;
  });
  return d;
}

function reportForm() {
  const p = R.project, t = themeOf(p);
  if (!p.open) {
    view(`<section class="solo">${ticket(p, `<div class="result-msg"><p>${tr("這個回報項目已經停止回報。")}</p><p class="muted">${tr("有問題請聯絡管理員。")}</p></div>`)}${myDataLink()}</section>`);
    return;
  }
  R.data = dataFrom(p, R.mine && R.mine.data, R.profile);
  const hasLastList = R.last && p.fields.some(f => f.type === 'list' && listItems((R.last.data || {})[f.id]).length);
  view(`${subbar(tr('首頁'), '')}${R.canManage ? `<button class="btn plain small" id="manage" style="margin:-6px 0 12px">${tr("管理這個項目（每週、彙整、提醒）")}›</button>` : ''}<section class="solo" style="padding-top:0">
    <div class="week-bar"><select class="inp" id="wk" aria-label="${tr("回報哪一週")}">${R.weeks.map(w => `<option value="${w.week}" ${w.week === R.week ? 'selected' : ''}>${weekLabel(w.week)}${w.done ? '　✓ 已回報' : ''}</option>`).join('')}</select></div>
    <p class="due">${tr("截止：")}<b>${dueLabel(R.week, p.dueTime)}</b></p>
    ${R.mine ? `<p class="note-ok">${tr("你已經回報過這一週，修改後再按一次送出即可。")}</p>` : ''}
    <form class="rform" id="rform" style="${themeVars(t)}" novalidate>
      <p class="who">【${esc(R.profile.name)}】</p>
      <p class="proj">${esc(p.title)}・${weekLabel(R.week)}</p>
      ${p.desc ? `<p class="proj" style="margin-top:-8px">${esc(p.desc)}</p>` : ''}
      ${hasLastList && !R.mine ? `<button type="button" class="btn plain small carry" id="carry">${tr("帶入上週（")}${weekLabel(R.last.week)}${tr("）的名單")}</button>` : ''}
      <div id="fields"></div>
    </form>
    <div class="dock"><div class="inner"><button class="btn send" id="submit">${R.mine ? tr('儲存修改並發到群組') : tr('送出回報')}</button></div></div>
    ${R.mine ? `<button class="btn cancel" id="del-mine" style="margin-top:16px">${tr("刪除這週的回報")}</button>` : ''}
    <footer class="page-foot"><a class="mydata-link" href="#" id="my-hist">${tr("我的回報紀錄")}</a><a class="mydata-link" href="#" id="week-all">${tr("本週大家的回報")}</a>${myDataLinkInline()}</footer>
  </section>`);
  R.pendingUploads = 0;
  R.uploadingFields = {};
  R.uploadStatus = {};
  R.draftPhotos = new Set(); // 這次表單新上傳、還沒送出的照片；離開沒送出就請後端清掉
  R.submitting = false;
  ACTIVE_DRAFT_FORM = R;
  drawFields();
  R.dirty = false;
  ['input', 'click'].forEach(ev => $('rform').addEventListener(ev, e => { if (e.target.closest('input,textarea,select,button,label')) R.dirty = true; }));
  $('back').onclick = goHome;
  if ($('manage')) $('manage').onclick = () => openProject(p.id, 'week');
  if ($('del-mine')) $('del-mine').onclick = () => deleteMine($('del-mine'), R.mine);
  $('wk').onchange = () => reportFlow(p.id, $('wk').value);
  if ($('carry')) $('carry').onclick = () => {
    p.fields.forEach(f => { if (f.type === 'list' && listItems(R.last.data[f.id]).length) R.data[f.id] = padList(f, R.last.data[f.id]); });
    drawFields(); toast(tr('已帶入上週的名單，有變動再修改'));
  };
  $('submit').onclick = submitReport;
  $('my-hist').onclick = e => { e.preventDefault(); historyFlow(p.id); };
  $('week-all').onclick = e => { e.preventDefault(); weekAllFlow(p.id, R.week); };
}

function drawFields() {
  const p = R.project, d = R.data;
  const infos = p.fields.filter(f => f.type === 'info');
  let html = '';
  if (infos.length) {
    html += `<div class="group"><div class="info-row" style="${infos.length === 1 ? 'grid-template-columns:1fr' : ''}">${infos.map(f =>
      `<label class="field"><span>${esc(f.label)}</span><input class="inp" data-info="${esc(f.id)}" value="${esc(d[f.id])}" maxlength="30"></label>`).join('')}</div>
      <p class="remember">${tr("這些會記住，下次自動帶入，也可以隨時改。")}</p></div>`;
  }
  p.fields.forEach(f => {
    if (f.type === 'info') return;
    if (f.type === 'number') {
      html += `<div class="group"><label class="field"><span style="font-weight:700;color:var(--ink);font-size:15px">${esc(f.label)}</span><input class="inp num" type="number" inputmode="numeric" min="0" data-num="${esc(f.id)}" value="${esc(d[f.id])}" placeholder="0"></label></div>`;
    } else if (f.type === 'list') {
      const tags = f.tags || [];
      html += `<div class="group"><h2>${esc(f.label)}<small>${listItems(d[f.id]).length}${currentLanguage === "en" ? " people" : " 人"}</small></h2>
        ${tags.length ? `<p class="legend">${tags.map(esc).join('／')}${tr("（可複選）")}</p>` : ''}
        ${d[f.id].map((x, i) => `<div class="li"><span class="no">${i + 1}.</span><input data-list="${esc(f.id)}" data-i="${i}" value="${esc(x.n)}" maxlength="20" aria-label="${esc(f.label)} ${currentLanguage === "en" ? "entry" : "第"} ${i + 1}${currentLanguage === "en" ? "" : " 位"}">
          ${tags.length ? `<span class="tagset">${tags.map(tg => `<button type="button" data-tag="${esc(f.id)}" data-i="${i}" data-t="${esc(tg)}" aria-pressed="${(x.t || []).includes(tg)}" title="${esc(tg)}">${esc(tagCode(tg))}</button>`).join('')}</span>` : '<span></span>'}</div>`).join('')}
        ${canAdd(f) ? `<button type="button" class="add-slot" data-add="${esc(f.id)}">＋ ${tr("再加一格")}</button>` : ''}</div>`;
    } else if (f.type === 'text') {
      html += `<div class="group"><label class="field"><span style="font-weight:700;color:var(--ink);font-size:15px">${esc(f.label)}</span><textarea class="inp" data-text="${esc(f.id)}" maxlength="1000" rows="4">${esc(d[f.id])}</textarea></label></div>`;
    } else if (f.type === 'photo') {
      html += `<div class="group"><h2>${esc(f.label)}<small>${tr("最多 ")}${MAX_PHOTOS}${tr(" 張")}</small></h2>
        <div class="photos">${d[f.id].map((u, i) => `<div class="ph"><img src="${esc(u)}" alt=""><button type="button" data-delph="${esc(f.id)}" data-i="${i}" aria-label="${tr("移除照片")}">×</button></div>`).join('')}</div>
        ${d[f.id].length < MAX_PHOTOS ? `<label class="btn plain small" style="cursor:pointer">${tr("上傳照片")}<input type="file" accept="image/*" multiple data-photo="${esc(f.id)}" hidden></label> <span class="legend" id="ph-status-${esc(f.id)}"></span>` : ''}</div>`;
    }
  });
  $('fields').innerHTML = html;
  $$('[data-info]').forEach(el => el.oninput = () => { d[el.dataset.info] = el.value; });
  $$('[data-num]').forEach(el => el.oninput = () => { d[el.dataset.num] = el.value; });
  $$('[data-text]').forEach(el => el.oninput = () => { d[el.dataset.text] = el.value; });
  $$('[data-list]').forEach(el => el.oninput = () => {
    d[el.dataset.list][+el.dataset.i].n = el.value;
    const h = el.closest('.group').querySelector('h2 small'); if (h) h.textContent = `${listItems(d[el.dataset.list]).length}${currentLanguage === "en" ? " people" : " 人"}`;
  });
  $$('[data-tag]').forEach(b => b.onclick = () => {
    const x = d[b.dataset.tag][+b.dataset.i], tg = b.dataset.t;
    x.t = x.t.includes(tg) ? x.t.filter(y => y !== tg) : x.t.concat(tg);
    b.setAttribute('aria-pressed', x.t.includes(tg));
  });
  $$('[data-add]').forEach(b => b.onclick = () => {
    d[b.dataset.add].push({ n: '', t: [] }); drawFields();
    const ins = $$(`[data-list="${b.dataset.add}"]`); ins[ins.length - 1].focus();
  });
  $$('[data-delph]').forEach(b => b.onclick = () => {
    const url = d[b.dataset.delph].splice(+b.dataset.i, 1)[0];
    R.dirty = true;
    drawFields();
    if (R.draftPhotos && R.draftPhotos.has(url)) {
      R.draftPhotos.delete(url);
      api('discardImage', { url }).catch(e => toast(tr('清理照片失敗：') + tr(e.message)));
    }
  });
  $$('[data-photo]').forEach(inp => inp.onchange = () => uploadPhotos(inp));
  syncUploadUi(R);
}

/** 照片上傳中或送出中：送出按鈕暫停，顯示進度 */
function syncUploadUi(form) {
  if (!form || R !== form || !$('rform')) return;
  (form.project.fields || []).forEach(f => {
    if (f.type !== 'photo') return;
    const st = $(`ph-status-${f.id}`);
    if (st) st.textContent = (form.uploadStatus && form.uploadStatus[f.id]) || '';
  });
  const btn = $('submit');
  if (!btn) return;
  if (form.submitting) { btn.disabled = true; btn.textContent = tr('送出中'); }
  else if (form.pendingUploads > 0) { btn.disabled = true; btn.textContent = tr('照片上傳中…'); }
  else { btn.disabled = false; btn.textContent = form.mine ? tr('儲存修改並發到群組') : tr('送出回報'); }
}

/** 請後端把沒送出的照片移到垃圾桶；關閉網頁時用 sendBeacon，才送得出去 */
function discardDraftPhotos(urls, useBeacon) {
  const list = [...new Set((urls || []).filter(Boolean))];
  if (!list.length || DEMO) return;
  const payloadData = list.length === 1 ? { url: list[0] } : { urls: list };
  if (useBeacon) {
    const s = getSession();
    const body = { action: 'discardImage', ...payloadData };
    if (s) body.session = s.token;
    else if (LIFF_OK && window.liff && liff.isLoggedIn()) body.idToken = liff.getIDToken();
    else return;
    const payload = JSON.stringify(body);
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(GAS_URL, new Blob([payload], { type: 'text/plain;charset=utf-8' }))) return;
    } catch (e) {}
    try { fetch(GAS_URL, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: payload }).catch(() => {}); } catch (e) {}
    return;
  }
  api('discardImage', payloadData).catch(() => {});
}

function cleanupActiveDrafts(useBeacon) {
  const form = ACTIVE_DRAFT_FORM;
  if (!form) return;
  if (!useBeacon) ACTIVE_DRAFT_FORM = null;
  if (form.submitting) return;
  const urls = form.draftPhotos ? [...form.draftPhotos] : [];
  if (form.draftPhotos) form.draftPhotos.clear();
  if (urls.length) discardDraftPhotos(urls, useBeacon);
}

function hasUnsavedUploadOrDraft() {
  return !!(ACTIVE_DRAFT_FORM && R === ACTIVE_DRAFT_FORM && $('rform') &&
    (ACTIVE_DRAFT_FORM.submitting || ACTIVE_DRAFT_FORM.pendingUploads > 0 || (ACTIVE_DRAFT_FORM.draftPhotos && ACTIVE_DRAFT_FORM.draftPhotos.size > 0)));
}
addEventListener('beforeunload', e => {
  if (hasUnsavedUploadOrDraft()) { e.preventDefault(); e.returnValue = ''; }
});
addEventListener('pagehide', e => {
  if (!e.persisted) cleanupActiveDrafts(true);
});

async function uploadPhotos(inp) {
  const form = R, fid = inp.dataset.photo, files = Array.from(inp.files || []);
  inp.value = '';
  if (!form || !files.length || form.submitting) return;
  form.dirty = true;
  form.pendingUploads = (form.pendingUploads || 0) + 1;
  form.uploadingFields = form.uploadingFields || {};
  form.uploadStatus = form.uploadStatus || {};
  form.draftPhotos = form.draftPhotos || new Set();
  form.uploadingFields[fid] = (form.uploadingFields[fid] || 0) + 1;
  syncUploadUi(form);
  try {
    const total = files.length;
    for (let idx = 0; idx < total; idx++) {
      if (form !== ACTIVE_DRAFT_FORM || R !== form || !$('rform')) break;
      if (form.data[fid].length >= MAX_PHOTOS) { toast(`${tr("最多 ")}${MAX_PHOTOS}${tr(" 張")}`); break; }
      form.uploadStatus[fid] = total > 1 ? `${tr('上傳中…')} (${idx + 1}/${total})` : tr('上傳中…');
      syncUploadUi(form);
      try {
        const dataUrl = await shrinkImage(files[idx], 1200, 0.82);
        const url = (await api('uploadImage', { data: dataUrl, mime: 'image/jpeg' })).url;
        if (form !== ACTIVE_DRAFT_FORM || R !== form || !$('rform') || form.data[fid].length >= MAX_PHOTOS) {
          discardDraftPhotos([url]); // 上傳途中已離開表單或已滿，這張不用了
        } else {
          form.data[fid].push(url);
          form.draftPhotos.add(url);
          drawFields();
        }
      } catch (e) { toast(tr('上傳失敗：') + tr(e.message)); }
    }
  } finally {
    form.pendingUploads = Math.max(0, (form.pendingUploads || 1) - 1);
    form.uploadingFields[fid] = Math.max(0, (form.uploadingFields[fid] || 1) - 1);
    if (!form.uploadingFields[fid]) form.uploadStatus[fid] = '';
    if (R === form && $('rform')) drawFields();
  }
}

function shrinkImage(file, maxW, quality) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxW / img.naturalWidth);
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => reject(new Error('無法讀取這張圖片'));
    img.src = URL.createObjectURL(file);
  });
}

/** 送出前整理：名單去掉空格、數字轉成數字 */
function cleanData(p, d) {
  const out = {};
  p.fields.forEach(f => {
    const v = d[f.id];
    if (f.type === 'list') out[f.id] = listItems(v).slice(0, canAdd(f) ? 60 : (+f.slots || 1)).map(x => ({ n: String(x.n).trim(), t: (x.t || []).filter(t => (f.tags || []).includes(t)) }));
    else if (f.type === 'number') out[f.id] = String(v).trim() === '' ? '' : Math.max(0, Number(v) || 0);
    else if (f.type === 'photo') out[f.id] = (v || []).slice(0, MAX_PHOTOS);
    else out[f.id] = String(v || '').trim();
  });
  return out;
}

async function submitReport() {
  const form = R;
  if (!form || form.submitting) return;
  if (form.pendingUploads > 0) { toast(tr('請等照片上傳完成')); return; }
  const p = form.project;
  const data = cleanData(p, form.data);
  const missingInfo = p.fields.filter(f => f.type === 'info' && !data[f.id]).map(f => f.label);
  if (missingInfo.length) { toast(`${tr("請填寫")}${missingInfo.join('、')}`); return; }
  form.submitting = true;
  syncUploadUi(form);
  try {
    // version：這份回報上次讀到的版本；別處已修改過就不覆蓋
    const r = await api('submit', { projectId: p.id, week: form.week, data, version: form.mine ? form.mine.version || '' : '' });
    form.submitting = false;
    if (form.draftPhotos) form.draftPhotos.clear();
    if (ACTIVE_DRAFT_FORM === form) ACTIVE_DRAFT_FORM = null;
    if (R === form && $('rform')) resultView(r.report, true, r.updated, r);
  } catch (e) {
    toast(tr(e.message));
    form.submitting = false;
    if (ACTIVE_DRAFT_FORM !== form) {
      const urls = form.draftPhotos ? [...form.draftPhotos] : [];
      if (form.draftPhotos) form.draftPhotos.clear();
      if (urls.length) discardDraftPhotos(urls);
    } else syncUploadUi(form);
  }
}

/** 送出後：蓋章、顯示回報內容、自動在群組貼出回報圖卡 */
function resultView(rep, justSent, updated, extra = {}) {
  const p = R.project;
  view(`${subbar(tr('首頁'), '')}<section class="solo" style="padding-top:8px">
    ${ticket({ ...p, desc: '' }, `<div class="result-msg">
      <p>${esc(rep.name)}，${weekLabel(rep.week)} ${updated ? tr('的回報已更新') : justSent ? tr('回報完成') : tr('已經回報了')}。</p>
      ${extra.memberCount ? `<p class="muted">${tr("這週已有 ")}${extra.submitted}／${extra.memberCount}${tr(" 人回報。")}</p>` : ''}
      <p class="posted" id="posted" hidden></p>
      <details class="rep" style="margin-top:12px;padding:10px 0 0;background:none" open><summary><span class="nm">${tr("回報內容")}</span></summary><div class="body"><pre class="rtext">${esc(reportText(p, rep))}</pre>${photosHtml(p, rep)}</div></details>
    </div>`, `<div class="stamp land" aria-hidden="true">${tr("已回報")}</div>`)}
    <button class="btn send" style="margin-top:18px" id="post-again">${tr("發到群組")}</button>
    <div class="btn-row"><button class="btn plain" id="copy">${tr("複製成文字")}</button><button class="btn plain" id="edit">${tr("修改回報")}</button></div>
    ${inClient() ? `<button class="btn plain" style="margin-top:10px" onclick="closeLine()">${tr("回到聊天室")}</button>` : ''}
    <button class="btn cancel" id="del-mine" style="margin-top:10px">${tr("刪除這週的回報")}</button>
    <footer class="page-foot"><a class="mydata-link" href="#" id="my-hist">${tr("我的回報紀錄")}</a><a class="mydata-link" href="#" id="week-all">${tr("本週大家的回報")}</a></footer>
  </section>`);
  $('back').onclick = goHome;
  $('del-mine').onclick = () => deleteMine($('del-mine'), rep);
  $('copy').onclick = () => copyText(reportText(p, rep), tr('已複製，可以貼到任何地方'));
  $('edit').onclick = () => { R.mine = rep; R.week = rep.week; reportForm(); };
  $('my-hist').onclick = e => { e.preventDefault(); historyFlow(p.id); };
  $('week-all').onclick = e => { e.preventDefault(); weekAllFlow(p.id, rep.week); };
  const again = $('post-again');
  again.onclick = async () => { again.disabled = true; const ok = await postReport(p, rep, true); again.disabled = false; if (ok) again.textContent = tr('再發一次到群組'); };
  if (justSent) postReport(p, rep, false).then(ok => { if (ok) again.textContent = tr('再發一次到群組'); });
}

const photosHtml = (p, rep) => {
  const urls = p.fields.filter(f => f.type === 'photo').flatMap(f => (rep.data || {})[f.id] || []);
  return urls.length ? `<div class="rphotos">${urls.map(u => `<img src="${esc(u)}" alt="" loading="lazy" decoding="async">`).join('')}</div>` : '';
};

/** 從群組裏打開的就直接以本人名義貼到那個群組；不是的話用 LINE 的選單選群組 */
async function postReport(p, rep, viaPicker) {
  const note = $('posted');
  const say = text => { if (note) { note.hidden = false; note.textContent = tr(text); } };
  const msg = reportFlex(p, rep);
  if (DEMO) { say('預覽模式：正式版會在群組貼出你的回報圖卡'); return false; }
  await LIFF_READY.catch(() => {});
  const ctx = LIFF_OK && liff.isInClient() ? liff.getContext() : null;
  const inChat = ctx && ['group', 'room', 'utou'].includes(ctx.type);
  if (inChat && !viaPicker) {
    try {
      if (liff.permission) {
        const q = await liff.permission.query('chat_message.write').catch(() => null);
        if (q && q.state === 'prompt') await liff.permission.requestAll().catch(() => {});
      }
      await liff.sendMessages([msg]);
      say('已在群組貼出你的回報'); return true;
    } catch (e) { say(currentLanguage === "en" ? `Could not post to the group (${e.message}). Try Share to group below.` : `沒有貼到群組（${e.message}），可以按下面「發到群組」再試一次。`); return false; }
  }
  if (!viaPicker) { say('按「發到群組」選擇要貼到哪個群組。'); return false; }
  return pickAndSend(msg, '已發到群組');
}

async function pickAndSend(msg, done) {
  if (DEMO) { toast(tr('預覽模式：正式版會在這裏跳出群組選單')); return false; }
  try { await LIFF_READY; } catch (e) { toast(tr(e.message)); return false; }
  if (!liff.isLoggedIn()) { toast('發到群組前需要登入 LINE 一次'); setTimeout(() => liff.login({ redirectUri: location.href }), 600); return false; }
  if (!liff.isApiAvailable('shareTargetPicker')) { toast('無法開啟群組選單，請確認 LIFF 已開啟 Share target picker'); return false; }
  try {
    const res = await liff.shareTargetPicker([msg], { isMultiple: true });
    toast(res ? done : '已取消'); return !!res;
  } catch (e) { toast(tr('發送失敗：') + tr(e.message)); return false; }
}

/** 自己的歷史回報 */
async function historyFlow(pid) {
  if (CACHE[ckey('myReports', { projectId: pid })] === undefined) view(loading());
  let nav; const start = NAV;
  const r = await apiCached('myReports', { projectId: pid }, () => { if (stillHere(nav)) historyFlow(pid); });
  if (NAV !== start) return;
  const p = r.project;
  view(`${subbar(tr('返回'), tr('我的回報紀錄'))}
    <p class="summary">${esc(p.title)}・${currentLanguage === "en" ? "" : "共 "}${r.reports.length}${currentLanguage === "en" ? " weeks" : " 週"}</p>
    ${r.reports.length ? r.reports.map((x, i) => repCard(p, x, i === 0, true)).join('') : tHTML('<p class="empty">還沒有回報紀錄。</p>')}`);
  nav = NAV;
  $('back').onclick = () => reportFlow(pid, R && R.week);
  bindRepCards(p, r.reports, () => historyFlow(pid));
}

/** 本週大家的回報（每週的文字大家都看得到） */
async function weekAllFlow(pid, wk) {
  // 別人的回報不存在手機裏，每次向後端拿（後端會檢查是不是這個項目的成員）
  view(loading());
  const start = NAV;
  let r;
  try { r = await api('weekReports', { projectId: pid, week: wk }); }
  catch (e) {
    if (NAV !== start) return;
    view(`${subbar(tr('填寫我的回報'), '')}<section class="solo">${ticket({ title: tr('無法開啟') }, `<div class="result-msg"><p>${esc(tr(e.message))}</p></div>`)}</section>`);
    $('back').onclick = () => reportFlow(pid, wk);
    return;
  }
  if (NAV !== start) return;
  const p = r.project;
  MANAGING = false;
  const reps = r.reports.slice().sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-Hant'));
  const ms = metricsOf(p).filter(m => m.key !== '_n');
  view(`${subbar(tr('填寫我的回報'), '')}
    <h1 class="form-title" style="margin-top:0">${weekLabel(wk)} ${tr("大家的回報")}</h1>
    <p class="summary">${esc(p.title)}・${reps.length} ${tr("人已回報")}</p>
    ${reps.length && ms.length ? `<div class="sec-h" style="margin-top:6px"><h2>${tr("這週合計")}</h2></div>
      <div class="stat" style="margin-bottom:6px">${ms.map(m => `<div class="metric"><span>${esc(metricLabel(m.label))}</span><span class="v">${sumOf(m, reps)}</span></div>`).join('')}</div>` : ''}
    <div class="sec-h"><h2>${tr("每個人的回報")}</h2>${reps.length ? tHTML('<button class="btn plain small" id="copy-all">全部複製</button>') : ''}</div>
    ${reps.length ? reps.map(x => repCard(p, x, false, false)).join('') : tHTML('<p class="empty">這週還沒有人回報。</p>')}`);
  if ($('copy-all')) $('copy-all').onclick = () => copyText(reps.map(x => reportText(p, x)).join('\n\n'), `${tr("已複製")} ${reps.length} ${tr("則回報")}`);
  $('back').onclick = () => reportFlow(pid, wk);
  bindRepCards(p, reps, () => weekAllFlow(pid, wk));
}

/** 回到首頁的「我的回報」 */
function goHome() { TAB = 'mine'; homeFlow(); }

/** 刪除自己這週的回報：按兩次確認；群組裏已經貼出的圖卡無法收回 */
function deleteMine(btn, rep) {
  armThen(btn, tr('確定刪除？群組裏的圖卡無法收回，再按一次'), async () => {
    await api('deleteReport', { reportId: rep.id });
    toast(currentLanguage === "en" ? `Deleted report for ${weekLabel(rep.week)}` : `已刪除 ${weekLabel(rep.week)} 的回報`);
    R.mine = null;
    reportFlow(R.project.id, rep.week);
  });
}
let MANAGING = false; // 正在看自己負責的項目（每週、個人紀錄）
const canDelete = x => ME && ((x.mine || x.userId === ME.userId) || ME.isAdmin || MANAGING);

/** 一則回報（可展開）；自己的回報或管理員可以刪除 */
function repCard(p, x, open, showWeek) {
  return `<details class="rep" ${open ? 'open' : ''}>
    <summary><span class="nm">${showWeek ? weekLabel(x.week) : esc(x.name)}${x.late ? tHTML('<span class="late">逾期</span>') : ''}</span><span class="mt">${esc(x.time || '')}</span></summary>
    <div class="body"><pre class="rtext">${esc(reportText(p, x))}</pre>${photosHtml(p, x)}
      <div class="rep-acts"><button class="btn plain small" data-copy="${esc(x.id)}">${tr("複製文字")}</button>${canDelete(x) ? `<button class="btn cancel small" data-delrep="${esc(x.id)}">${tr("刪除")}</button>` : ''}</div></div>
  </details>`;
}
function bindRepCards(p, list, after) {
  $$('[data-copy]').forEach(b => b.onclick = () => { const x = list.find(y => y.id === b.dataset.copy); copyText(reportText(p, x), tr('已複製')); });
  $$('[data-delrep]').forEach(b => b.onclick = () => armThen(b, tr('確定刪除？'), async () => {
    const x = list.find(y => y.id === b.dataset.delrep);
    await api('deleteReport', { reportId: x.id });
    toast(currentLanguage === "en" ? `Deleted ${x.name} ${weekLabel(x.week)} report` : `已刪除 ${x.name} ${weekLabel(x.week)} 的回報`);
    if (after) after(x); else b.closest('details').remove();
  }));
}

/* ================= 首頁 ================= */
let PROJECTS = [], TAB = 'mine';
/** 我是誰＋項目列表，一次向後端拿（少等一次） */
function loadMe(onFresh) {
  return apiCached('home', {}, h => { ME = h.me; PROJECTS = h.projects; if (onFresh) onFresh(h); }).then(h => { ME = h.me; PROJECTS = h.projects; return h; });
}
async function homeFlow() {
  if (CACHE[ckey('home', {})] === undefined) view(skeleton('home'));
  document.title = tr('全時間工作重點回報');
  let nav; const start = NAV;
  await loadMe(() => { if (stillHere(nav) && !TOUR) { renderHome(); nav = NAV; } });
  if (NAV !== start) return;
  renderHome(); nav = NAV;
  if (!PARAMS.has('notour') && !PARAMS.get('remind') && DEMO_MODE !== 'admin') maybeStartTour();
  // 背景先抓進行中項目的填寫頁，以及自己負責項目的統計
  prefetch([...PROJECTS.filter(p => p.open).slice(0, 6).map(p => ['project', { projectId: p.id, week: '' }]),
    ...PROJECTS.filter(p => p.canManage).slice(0, 3).map(p => ['projectStats', { projectId: p.id }])]);
}

function renderHome() {
  MANAGING = false;
  view(`${header(tr('全時間工作重點回報'))}
    <nav class="tabs" role="tablist">
      <button role="tab" aria-selected="${TAB === 'mine'}" data-tab="mine">${tr("我的回報")}</button>
      <button role="tab" aria-selected="${TAB === 'admin'}" data-tab="admin">${ME.isAdmin ? tr('管理全部項目') : tr('我負責的項目')}<span class="n">${PROJECTS.filter(p => p.canManage).length}</span></button>
    </nav>
    <div id="panel"></div>
    <footer class="page-foot">${isStandalone() ? '' : tHTML('<a class="mydata-link" href="#" id="install-link">安裝到手機桌面</a>')}${myDataLinkInline()}</footer>`);
  $$('[data-tab]').forEach(b => b.onclick = () => { TAB = b.dataset.tab; SELECTING = false; SELECTED.clear(); renderHome(); });
  $('help').onclick = () => startTour(TOUR_STEPS);
  if ($('install-link')) $('install-link').onclick = e => { e.preventDefault(); startInstall(); };
  TAB === 'admin' ? renderAdminList() : renderMine();
}

function renderMine() {
  const list = PROJECTS.filter(p => p.open);
  $('panel').innerHTML = list.length ? `<div class="stubs">${list.map(p => `
    <button class="stub-card proj-card" data-open="${esc(p.id)}" style="${themeVars(themeOf(p))};border-left:6px solid var(--line)">
      <div class="info"><div class="t">${esc(p.title)}</div>
        <div class="d">${weekLabel(p.defaultWeek)}・${tr("截止")} <b>${dueLabel(p.defaultWeek, p.dueTime)}</b>${p.owner ? `・${tr("負責人")} ${esc(p.owner)}` : ''}</div>
        ${p.mineDone ? tHTML('<span class="pill ok">已回報</span>') : tHTML('<span class="pill todo">還沒回報</span>')}${p.canManage ? ` <span class="pill manage" data-manage="${esc(p.id)}" role="button" tabindex="0">${tr("管理")} ›</span>` : ''}</div>
      <div class="count"><b>${p.submitted}</b><small>／${p.memberCount} ${tr("人已交")}</small></div>
    </button>`).join('')}</div>`
    : `<div class="empty"><p>${tr("目前沒有進行中的回報項目。")}</p><p class="muted">${tr("項目負責人會在群組貼出提醒，點提醒就能填寫。也可以到「我負責的項目」自己建立一個。")}</p></div>`;
  $$('[data-open]').forEach(b => b.onclick = e => { const m = e.target.closest('[data-manage]'); m ? openProject(m.dataset.manage, 'week') : reportFlow(b.dataset.open); });
}

/** 我負責的項目：點進去管理；按「選取」可以勾選好幾個一次刪除 */
let SELECTING = false;
const SELECTED = new Set();
function renderAdminList() {
  const list = PROJECTS.filter(p => p.canManage);
  [...SELECTED].forEach(id => { if (!list.some(p => p.id === id)) SELECTED.delete(id); });
  $('panel').innerHTML = `${SELECTING ? '' : `<button class="btn send" id="new-proj" style="margin-bottom:8px">＋ ${tr("建立新的回報項目")}</button>
    <p class="caption" style="margin:0 0 16px">${ME.isAdmin ? tr('你是總管理人，可以管理所有人建立的項目。') : tr('每個人都能建立回報項目，成為該項目的負責人。')}</p>`}
    ${list.length ? `<div class="list-head"><span>${SELECTING ? `${tr("已選 ")}${SELECTED.size}${currentLanguage === "en" ? "" : " 個"}` : `${currentLanguage === "en" ? "" : "共 "}${list.length}${tr(" 個項目")}`}</span>
      <span class="list-acts">${SELECTING ? `<button class="btn plain small" id="sel-all">${SELECTED.size === list.length ? tr('全不選') : tr('全選')}</button>` : ''}<button class="btn plain small" id="sel-toggle">${SELECTING ? tr('完成') : tr('選取')}</button></span></div>
    <div class="stubs ${SELECTING ? 'selecting' : ''}">${list.map(p => `
      <button class="stub-card proj-card ${p.open ? '' : 'past'}" data-proj="${esc(p.id)}" ${SELECTING ? `role="checkbox" aria-checked="${SELECTED.has(p.id)}"` : ''} style="${themeVars(themeOf(p))};border-left:6px solid var(--line)">
        <div class="info">${SELECTING ? '<span class="check" aria-hidden="true"></span>' : ''}<div class="t">${esc(p.title)}</div>
          <div class="d">${tr("每週")}${currentLanguage === 'en' ? tr(REMIND_DAYS[p.remindDay] || '週日') : (REMIND_DAYS[p.remindDay] ? REMIND_DAYS[p.remindDay].slice(1) : '日')} ${esc(p.remindTime)} ${tr("提醒")}・${tr("週一")} ${esc(p.dueTime)} ${tr("截止")}${ME.isAdmin && p.owner ? `<br>${tr("負責人")} ${esc(p.owner)}` : ''}</div>
          ${p.open ? `<span class="pill ok">${tr("回報中")}</span>` : tHTML('<span class="pill off">已停止</span>')}</div>
        <div class="count"><b>${p.submitted}</b><small>／${p.memberCount}<br>${weekLabel(p.defaultWeek)}</small></div>
      </button>`).join('')}</div>
    ${SELECTING ? `<p class="caption">${tr("刪除項目會連同它所有的回報紀錄一起刪除，無法復原。只想暫停請進項目的「設定」按「停止回報」。")}</p>
      <div class="dock"><div class="inner"><button class="btn danger-fill" id="del-sel" ${SELECTED.size ? '' : 'disabled'}>${tr("刪除所選項目")}${SELECTED.size ? `（${SELECTED.size}）` : ''}</button></div></div>` : ''}`
    : tHTML('<p class="empty">你還沒有負責的回報項目，按上面的按鈕建立第一個。</p>')}`;
  if ($('new-proj')) $('new-proj').onclick = () => editProject(null);
  if ($('sel-toggle')) $('sel-toggle').onclick = () => { SELECTING = !SELECTING; SELECTED.clear(); renderAdminList(); };
  if ($('sel-all')) $('sel-all').onclick = () => { if (SELECTED.size === list.length) SELECTED.clear(); else list.forEach(p => SELECTED.add(p.id)); renderAdminList(); };
  $$('[data-proj]').forEach(b => b.onclick = () => {
    if (!SELECTING) return openProject(b.dataset.proj, 'week');
    const id = b.dataset.proj; SELECTED.has(id) ? SELECTED.delete(id) : SELECTED.add(id); renderAdminList();
  });
  if ($('del-sel')) $('del-sel').onclick = () => armThen($('del-sel'), (currentLanguage === "en" ? `Delete ${SELECTED.size} projects and all reports? Press again to confirm.` : `確定刪除 ${SELECTED.size} 個項目和所有回報？再按一次`), async () => {
    const ids = [...SELECTED];
    $('del-sel').textContent = tr('刪除中…');
    let ok = 0;
    for (const id of ids) { try { await api('deleteProject', { projectId: id }); ok++; } catch (e) { toast(tr(e.message)); } }
    SELECTED.clear(); SELECTING = false;
    await reloadProjects();
    toast(`${tr("已刪除")} ${ok}${tr(" 個項目")}`);
    renderHome();
  });
}

/* ================= 建立／編輯回報項目 ================= */
let PD = null; // 編輯中的項目
function editProject(p) {
  const isNew = !p;
  PD = p ? JSON.parse(JSON.stringify(p)) : { title: '全時間工作重點回報', desc: '每週一中午前，回報上一週（週一～週日）的重點。', start: ymd(mondayOf(new Date())), end: '', remindDay: 0, remindTime: '20:00', dueTime: '12:00', theme: 'youth', fields: DEFAULT_FIELDS() };
  view(`${subbar(isNew ? tr('返回') : tr('返回項目'), isNew ? tr('建立回報項目') : tr('編輯項目'))}
    <section class="pv-panel" id="pj-pv-wrap">
      <div class="pv-label"><span class="tag">${tr("預覽")}</span><small>${tr("下面每改一個地方，這裏會跟著更新")}</small></div>
      <div class="pv-tabs" role="tablist"><button type="button" role="tab" data-pv="form" aria-selected="${PV === 'form'}">${tr("填寫頁")}</button><button type="button" role="tab" data-pv="remind" aria-selected="${PV === 'remind'}">${tr("群組提醒卡")}</button></div>
      <div id="pj-pv"></div>
    </section>
    <div class="group"><label class="field"><span>${tr("項目名稱")}</span><input class="inp" id="pj-title" maxlength="40" value="${esc(PD.title)}"></label>
      <label class="field"><span>${tr("說明（顯示在填寫頁）")}</span><textarea class="inp" id="pj-desc" rows="2" maxlength="200">${esc(PD.desc)}</textarea></label></div>
    <div class="group"><h2>${tr("期間")}</h2><div class="row2">
      <label class="field"><span>${tr("從哪一週開始")}</span><input class="inp" type="date" id="pj-start" value="${esc(PD.start)}"></label>
      <label class="field"><span>${tr("到哪一週結束（選填）")}</span><input class="inp" type="date" id="pj-end" value="${esc(PD.end)}"></label></div>
      <p class="help" style="font-size:12px;color:var(--ink-2);margin:0">${tr("一週是週一～週日；選任何一天都會算那一整週。沒填結束就一直進行到你按「停止回報」。")}</p></div>
    <div class="group"><h2>${tr("提醒與截止")}</h2><div class="row2">
      <label class="field"><span>${tr("提醒負責人")}</span><select class="inp" id="pj-rday">${Object.entries(REMIND_DAYS).map(([k, v]) => `<option value="${k}" ${+k === +PD.remindDay ? 'selected' : ''}>${tr(v)}</option>`).join('')}</select></label>
      <label class="field"><span>${tr("提醒時間")}</span><input class="inp" type="time" id="pj-rtime" value="${esc(PD.remindTime)}"></label></div>
      <label class="field"><span>${tr("截止：該週結束後的週一幾點")}</span><input class="inp" type="time" id="pj-due" value="${esc(PD.dueTime)}" style="max-width:12em"></label>
      <label class="field"><span>${tr("提醒信寄到哪個 Email（選填，多個用逗號分開）")}</span><input class="inp" type="email" id="pj-email" value="${esc(PD.email || '')}" placeholder="${tr("例如 name@gmail.com")}" autocomplete="email"></label>
      <p class="help" style="font-size:12px;color:var(--ink-2);margin:0">${tr("時間到了會寄 Email，信裏有連結，點一下就能把提醒卡貼到群組。沒填 Email 就寄給總管理人；也可以不等信，隨時打開項目按「發提醒到群組」。")}</p></div>
    <div class="group"><h2>${tr("圖卡色調")}</h2><div class="tones" role="radiogroup">${Object.entries(THEMES).map(([k, t]) => `<button type="button" role="radio" aria-checked="${PD.theme === k}" data-theme="${k}" style="--sw:${t.btn};--sw2:${t.notch}"><i></i>${tr(t.name)}</button>`).join('')}</div></div>
    <div class="group"><h2>${tr("回報欄位")}</h2><p style="font-size:13px;color:var(--ink-2);margin:-4px 0 10px">${tr("照順序顯示在填寫頁和群組圖卡上。名單可以設定格數、是否開放填寫者再加一格，和可複選的代號。")}</p>
      <div id="pj-fields"></div>
      <div class="add-field">${Object.entries(FIELD_TYPES).map(([k, v]) => `<button type="button" class="chip" data-addf="${k}">＋ ${tr(v)}</button>`).join('')}</div>
      <a class="mydata-link" href="#pj-pv-wrap" id="to-pv" style="margin-top:6px">↑ ${tr("回到上面看預覽")}</a></div>
    ${isNew ? '' : `<div class="group"><h2>${tr("停止或刪除")}</h2>
      <button class="btn plain" id="pj-open">${PD.open ? tr('停止回報') : tr('重新開放回報')}</button>
      <button class="btn cancel" id="pj-del" style="margin-top:10px">${tr("刪除這個項目")}</button>
      <p style="font-size:12px;color:var(--ink-2)">${tr("刪除項目時，所有回報紀錄也會一起刪除，無法復原。只想暫停請用「停止回報」。")}</p></div>`}
    <div class="dock"><div class="inner"><button class="btn send" id="pj-save">${isNew ? tr('建立項目') : tr('儲存')}</button></div></div>`);
  drawFieldEditor();
  $$('[data-pv]').forEach(b => b.onclick = () => { PV = b.dataset.pv; $$('[data-pv]').forEach(x => x.setAttribute('aria-selected', x === b)); drawPreview(); });
  ['pj-title', 'pj-desc', 'pj-due'].forEach(id => $(id).addEventListener('input', () => { PD.title = $('pj-title').value; PD.desc = $('pj-desc').value; PD.dueTime = $('pj-due').value || '12:00'; drawPreview(); }));
  $('back').onclick = () => isNew ? renderHome() : openProject(p.id, 'week');
  $$('[data-theme]').forEach(b => b.onclick = () => { PD.theme = b.dataset.theme; $$('[data-theme]').forEach(x => x.setAttribute('aria-checked', x === b)); drawPreview(); });
  $$('[data-addf]').forEach(b => b.onclick = () => {
    const type = b.dataset.addf;
    PD.fields.push({ id: newId(), type, label: '', slots: type === 'list' ? 3 : undefined, tags: type === 'list' ? [] : undefined, more: type === 'list' ? true : undefined });
    drawFieldEditor(); const ins = $$('[data-flabel]'); ins[ins.length - 1].focus();
  });
  if ($('pj-open')) $('pj-open').onclick = async () => {
    const r = await api('setOpen', { projectId: p.id, open: !PD.open }); toast(r.project.open ? '已重新開放回報' : '已停止回報');
    openProject(p.id, 'week'); // 首頁列表已在背景重抓
  };
  if ($('pj-del')) $('pj-del').onclick = () => armThen($('pj-del'), tr('確定刪除？所有回報都會刪除，再按一次'), async () => {
    await api('deleteProject', { projectId: p.id }); toast(tr('已刪除')); await reloadProjects(); TAB = 'admin'; renderHome();
  });
  $('to-pv').onclick = e => { e.preventDefault(); $('pj-pv-wrap').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth' }); };
  $('pj-save').onclick = () => saveProject(isNew, p);
}

/** 建立項目時的預覽：填寫頁或群組提醒卡 */
let PV = 'form';
function previewWeek() { const n = new Date(), wd = n.getDay(); let w = mondayOf(n); if (!(wd === 6 || wd === 0)) w = addDays(w, -7); return ymd(w); }
function drawPreview() {
  const box = $('pj-pv');
  if (!box || !PD) return;
  const p = { ...PD, title: PD.title || '回報項目名稱', fields: PD.fields.filter(f => String(f.label || '').trim()) };
  const wk = previewWeek();
  box.innerHTML = PV === 'remind' ? remindPreview(p, wk, [], [], 0) : formPreview(p, wk);
}
/** 填寫頁的樣子（不能輸入，只是看） */
function formPreview(p, wk) {
  const infos = p.fields.filter(f => f.type === 'info');
  const lab = t => `<span style="font-weight:700;color:var(--ink);font-size:15px">${esc(t)}</span>`;
  let h = '';
  if (infos.length) h += `<div class="group"><div class="info-row" style="${infos.length === 1 ? 'grid-template-columns:1fr' : ''}">${infos.map(f => `<label class="field"><span>${esc(f.label)}</span><input class="inp" disabled placeholder="${esc(f.label)}"></label>`).join('')}</div><p class="remember">${tr("這些會記住，下次自動帶入，也可以隨時改。")}</p></div>`;
  p.fields.forEach(f => {
    if (f.type === 'number') h += `<div class="group"><label class="field">${lab(f.label)}<input class="inp num" disabled placeholder="0"></label></div>`;
    else if (f.type === 'list') {
      const tags = f.tags || [];
      h += `<div class="group"><h2>${esc(f.label)}<small>${canAdd(f) ? (currentLanguage === "en" ? `${+f.slots || 1} slots, more can be added` : `預設 ${+f.slots || 1} 格，可再加`) : (currentLanguage === "en" ? `${+f.slots || 1} fixed slots` : `固定 ${+f.slots || 1} 格`)}</small></h2>${tags.length ? `<p class="legend">${tags.map(esc).join('／')}${tr("（可複選）")}</p>` : ''}
        ${Array.from({ length: Math.min(+f.slots || 1, 30) }, (_, i) => `<div class="li"><span class="no">${i + 1}.</span><input disabled>${tags.length ? `<span class="tagset">${tags.map(t => `<button type="button" tabindex="-1" aria-pressed="false">${esc(tagCode(t))}</button>`).join('')}</span>` : '<span></span>'}</div>`).join('')}
        ${canAdd(f) ? tHTML('<div class="add-slot" style="text-align:center">＋ 再加一格</div>') : ''}</div>`;
    } else if (f.type === 'text') h += `<div class="group"><label class="field">${lab(f.label)}<textarea class="inp" disabled rows="2"></textarea></label></div>`;
    else if (f.type === 'photo') h += `<div class="group"><h2>${esc(f.label)}<small>${tr("最多 ")}${MAX_PHOTOS}${tr(" 張")}</small></h2><span class="btn plain small">${tr("上傳照片")}</span></div>`;
  });
  return `<p class="due" style="margin:0 0 8px">${weekLabel(wk)}・${tr("截止：")}<b>${dueLabel(wk, p.dueTime)}</b></p>
    <div class="rform" style="${themeVars(themeOf(p))};box-shadow:none">
      <p class="who">【${tr("你的名字")}】</p><p class="proj">${esc(p.title)}・${weekLabel(wk)}</p>
      ${p.desc ? `<p class="proj" style="margin-top:-8px">${esc(p.desc)}</p>` : ''}
      ${h || tHTML('<p class="empty" style="padding:20px 0">還沒有欄位</p>')}
      <span class="btn send" style="display:block;text-align:center;margin:4px 0 12px;background:var(--line)">${tr("送出回報")}</span>
    </div>`;
}

function drawFieldEditor() {
  $('pj-fields').innerHTML = PD.fields.map((f, i) => `<div class="fcard" data-fi="${i}">
    <div class="head"><span class="no">${currentLanguage === "en" ? "Field" : "第"} ${i + 1}${currentLanguage === "en" ? "" : " 項"}</span>
      <span class="ctl"><button type="button" data-up="${i}" aria-label="${tr("上移")}" ${i === 0 ? 'disabled' : ''}>↑</button><button type="button" data-down="${i}" aria-label="${tr("下移")}" ${i === PD.fields.length - 1 ? 'disabled' : ''}>↓</button><button type="button" data-delf="${i}" aria-label="${tr("刪除欄位")}">${tr("刪除")}</button></span></div>
    <label class="field"><span>${tr("欄位名稱")}</span><input class="inp" data-flabel="${i}" value="${esc(f.label)}" placeholder="${tr("例如 青少年家聚會數")}" maxlength="30"></label>
    <label class="field"><span>${tr("類型")}</span><select class="inp" data-ftype="${i}">${Object.entries(FIELD_TYPES).map(([k, v]) => `<option value="${k}" ${f.type === k ? 'selected' : ''}>${tr(v)}</option>`).join('')}</select></label>
    ${f.type === 'list' ? `<label class="field"><span>${tr("格數（可下拉選或直接打數字）")}</span><input class="inp" type="number" inputmode="numeric" min="1" max="30" list="slot-opts" data-slots="${i}" value="${+f.slots || 1}" style="max-width:9em"></label>
      <label class="check"><input type="checkbox" data-more="${i}" ${canAdd(f) ? 'checked' : ''}><span>${tr("開放填寫者「再加一格」")}</span></label>
      <label class="field"><span>${tr("代號（選填，可複選）")}</span><input class="inp" data-tags="${i}" value="${esc((f.tags || []).join('/'))}" placeholder="${tr("例如 A追求/B禱告/C出訪")}"></label>
      <p class="hint">${tr("代號用「/」分開；名單上只顯示第一個字母，例如「甘樂與A」。")}</p>` : ''}
    ${f.type === 'info' ? tHTML('<p class="hint">每個人填一次就記住，下週自動帶入，例如專區、校園。</p>') : ''}
  </div>`).join('') + `<datalist id="slot-opts">${[1, 2, 3, 4, 5, 6, 8, 10].map(n => `<option value="${n}">`).join('')}</datalist>`;
  const F = i => PD.fields[+i];
  $$('[data-ftype]').forEach(el => el.onchange = () => { const f = F(el.dataset.ftype); f.type = el.value; if (f.type === 'list') { f.slots = f.slots || 3; f.tags = f.tags || []; } drawFieldEditor(); });
  $$('[data-flabel]').forEach(el => el.oninput = () => { F(el.dataset.flabel).label = el.value; drawPreview(); });
  $$('[data-more]').forEach(el => el.onchange = () => { F(el.dataset.more).more = el.checked; drawPreview(); });
  $$('[data-slots]').forEach(el => el.oninput = () => { F(el.dataset.slots).slots = Math.min(30, Math.max(1, parseInt(el.value, 10) || 1)); drawPreview(); });
  $$('[data-tags]').forEach(el => el.oninput = () => { F(el.dataset.tags).tags = el.value.split(/[\/／,，、]/).map(s => s.trim()).filter(Boolean).slice(0, 6); drawPreview(); });
  drawPreview();
  const move = (i, d) => { const a = PD.fields; [a[i], a[i + d]] = [a[i + d], a[i]]; drawFieldEditor(); };
  $$('[data-up]').forEach(b => b.onclick = () => move(+b.dataset.up, -1));
  $$('[data-down]').forEach(b => b.onclick = () => move(+b.dataset.down, 1));
  $$('[data-delf]').forEach(b => b.onclick = () => {
    if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = tr('確定？'); setTimeout(() => { if (b.isConnected) { b.classList.remove('armed'); b.textContent = tr('刪除'); } }, 3000); return; }
    PD.fields.splice(+b.dataset.delf, 1); drawFieldEditor();
  });
}

async function saveProject(isNew, old) {
  const btn = $('pj-save'), label = btn.textContent;
  const proj = { title: $('pj-title').value.trim(), desc: $('pj-desc').value.trim(), start: $('pj-start').value, end: $('pj-end').value,
    remindDay: +$('pj-rday').value, remindTime: $('pj-rtime').value || '20:00', dueTime: $('pj-due').value || '12:00', theme: PD.theme, email: $('pj-email').value.trim(),
    fields: PD.fields.map(f => ({ ...f, label: String(f.label || '').trim() })).filter(f => f.label) };
  if (!proj.title) { toast(tr('請填寫項目名稱')); return; }
  if (!proj.start) { toast(tr('請選擇開始的週')); return; }
  if (!proj.fields.length) { toast(tr('至少要有一個回報欄位')); return; }
  if (PD.fields.some(f => !String(f.label || '').trim())) { toast(tr('有欄位沒有名稱，請填寫或刪除')); return; }
  btn.disabled = true; btn.textContent = tr('儲存中');
  try {
    const r = isNew ? await api('createProject', { project: proj }) : await api('updateProject', { projectId: old.id, project: proj });
    toast(isNew ? '已建立，可以把填寫連結或提醒卡發到群組' : '已儲存');
    // 首頁列表已在背景重抓（afterWrite），不用等
    openProject(r.project.id, 'week');
  } catch (e) { toast(tr(e.message)); btn.disabled = false; btn.textContent = label; }
}

async function reloadProjects() { try { await loadMe(); } catch (e) {} }

/* ================= 管理員：項目詳情 ================= */
let S = null, PTAB = 'week', SWEEK = null, GROUPBY = '', RANGE = 'all', TREND = '_n';

async function openProject(pid, tab) {
  if (CACHE[ckey('projectStats', { projectId: pid })] === undefined) view(skeleton('project'));
  let nav; const start = NAV;
  const got = await apiCached('projectStats', { projectId: pid }, fresh => { if (S && S.project.id === pid) S = fresh; if (stillHere(nav)) { renderProject(); nav = NAV; } });
  if (NAV !== start) return;
  S = got;
  PTAB = tab || 'week';
  if (!SWEEK || !S.weeks.includes(SWEEK)) SWEEK = S.defaultWeek;
  const infos = S.project.fields.filter(f => f.type === 'info');
  if (!infos.some(f => f.id === GROUPBY)) GROUPBY = infos[0] ? infos[0].id : '';
  renderProject(); nav = NAV;
}

function renderProject() {
  MANAGING = true;
  const p = S.project;
  document.title = p.title;
  view(`${subbar(tr('所有項目'), '')}
    <h1 class="form-title" style="margin-top:0">${esc(p.title)} ${p.open ? '' : tHTML('<span class="pill off">已停止</span>')}</h1>
    <nav class="tabs" role="tablist">
      ${[['week', tr('每週')], ['agg', tr('彙整')], ['members', `${tr("成員")}<span class="n">${S.members.length}</span>`], ['settings', tr('設定')]].map(([k, v]) => `<button role="tab" aria-selected="${PTAB === k}" data-ptab="${k}">${v}</button>`).join('')}
    </nav>
    <div id="ppanel"></div>`);
  $('back').onclick = () => { TAB = 'admin'; renderHome(); };
  // 「設定」直接打開編輯頁；編輯頁按返回或儲存後回到項目的「每週」
  $$('[data-ptab]').forEach(b => b.onclick = () => { if (b.dataset.ptab === 'settings') return editProject(S.project); PTAB = b.dataset.ptab; renderProject(); });
  if (PTAB === 'week') renderWeekTab();
  else if (PTAB === 'agg') renderAggTab();
  else if (PTAB === 'members') renderMembersTab();
  else { PTAB = 'week'; renderWeekTab(); }
}

const weekReps = wk => S.reports.filter(r => r.week === wk).sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-Hant'));

function renderWeekTab() {
  const p = S.project, wk = SWEEK, reps = weekReps(wk);
  const got = new Set(reps.map(r => r.userId));
  const missing = S.members.filter(m => !got.has(m.userId));
  const late = reps.filter(r => r.late).length;
  const ms = metricsOf(p).filter(m => m.key !== '_n');
  $('ppanel').innerHTML = `
    <h2 class="print-title">${esc(p.title)}・${weekLabel(wk)}</h2>
    <div class="week-bar"><select class="inp" id="swk">${S.weeks.map(w => `<option value="${esc(w)}" ${w === wk ? 'selected' : ''}>${weekLabel(w)}${w === S.defaultWeek ? tr('（本次）') : ''}</option>`).join('')}</select></div>
    <p class="due">${tr("截止：")}<b>${dueLabel(wk, p.dueTime)}</b></p>
    <div class="facts three"><div class="fact"><small>${tr("已回報")}</small><b>${reps.length}</b></div><div class="fact"><small>${tr("未回報")}</small><b>${missing.length}</b></div><div class="fact"><small>${tr("逾期")}</small><b>${late}</b></div></div>
    <details class="rep" style="margin-top:12px"><summary><span class="nm">${tr("提醒卡預覽")}</span><span class="mt">${tr("群組裏看到的樣子")}</span></summary><div class="body">${remindPreview(p, wk, reps, missing, S.members.length)}</div></details>
    <button class="btn send" id="remind" style="margin-top:12px">${missing.length ? `${tr("發提醒到群組")}${currentLanguage === "en" ? ` (${missing.length} missing)` : `（${missing.length} 人未交）`}` : tr('發提醒到群組')}</button>
    <div class="btn-row"><button class="btn plain" id="copy-link">${tr("複製填寫連結")}</button><button class="btn plain" id="print">${tr("列印／存 PDF")}</button></div>
    ${missing.length ? `<div class="sec-h"><h2>${tr("未回報")}</h2></div><div class="miss">${missing.map(m => `<span>${esc(m.name)}</span>`).join('')}</div>` : (reps.length ? tHTML('<p class="posted" style="margin-top:14px">這週全部都回報了。</p>') : '')}
    ${reps.length ? `<div class="sec-h"><h2>${tr("本週合計")}</h2></div>
      <div class="stat">${ms.map(m => `<div class="metric"><span>${esc(metricLabel(m.label))}</span><span class="v">${sumOf(m, reps)}</span></div>`).join('')}</div>` : ''}
    <div class="sec-h"><h2>${tr("回報內容")}</h2>${reps.length ? tHTML('<button class="btn plain small" id="copy-all">全部複製</button>') : ''}</div>
    ${reps.length ? reps.map(x => repCard(p, x, false, false)).join('') : tHTML('<p class="empty">這週還沒有人回報。</p>')}`;
  $('swk').onchange = () => { SWEEK = $('swk').value; renderWeekTab(); };
  $('remind').onclick = () => pickAndSend(remindFlex(p, wk, reps, missing, S.members.length), '已把提醒貼到群組');
  $('copy-link').onclick = () => copyText(reportUrl(p.id), tr('已複製填寫連結'));
  $('print').onclick = () => { $$('details.rep').forEach(d => d.open = true); setTimeout(() => window.print(), 100); if (inClient()) toast(tr('LINE 裏面可能無法列印，可改用電腦或手機瀏覽器開啟平台')); };
  if ($('copy-all')) $('copy-all').onclick = () => copyText(reps.map(x => reportText(p, x)).join('\n\n'), `${tr("已複製")} ${reps.length} ${tr("則回報")}`);
  bindRepCards(p, reps, () => openProject(p.id, 'week'));
}

const reportUrl = (pid, wk) => DEMO ? `${location.origin}${location.pathname}?demo=report` : `https://liff.line.me/${LIFF_ID}?p=${encodeURIComponent(pid)}${wk ? `&w=${wk}` : ''}`;

/** 彙整：依專區／校園分組、每週趨勢、每個人的累計，可匯出 Excel */
function renderAggTab() {
  const p = S.project, ms = metricsOf(p), infos = p.fields.filter(f => f.type === 'info');
  const weeksInRange = RANGE === 'all' ? S.weeks : S.weeks.slice(0, +RANGE);
  const reps = S.reports.filter(r => weeksInRange.includes(r.week));
  const gf = infos.find(f => f.id === GROUPBY);
  const memberInfo = uid => { const m = S.members.find(x => x.userId === uid); return m ? m.info || {} : {}; };
  const gval = r => gf ? (String((r.data || {})[gf.id] || memberInfo(r.userId)[gf.label] || '').trim() || '（未填）') : '全部';
  const groups = {};
  reps.forEach(r => { (groups[gval(r)] = groups[gval(r)] || []).push(r); });
  const gkeys = Object.keys(groups).sort((a, b) => a.localeCompare(b, 'zh-Hant'));
  const cols = ms;
  const trendM = ms.find(m => m.key === TREND) || ms[0];
  const trend = [...weeksInRange].reverse().map(w => ({ w, v: sumOf(trendM, S.reports.filter(r => r.week === w)) }));
  const maxV = Math.max(1, ...trend.map(x => x.v));
  // 每個人
  const people = S.members.map(m => {
    const rs = reps.filter(r => r.userId === m.userId);
    return { m, rs, n: rs.length };
  }).sort((a, b) => b.n - a.n || String(a.m.name).localeCompare(String(b.m.name), 'zh-Hant'));
  const numCols = ms.filter(m => m.key !== '_n' && !m.sub);

  $('ppanel').innerHTML = `
    <div class="sec-h" style="margin-top:0"><h2>${tr("範圍")}</h2><select class="inp" id="range">${[['4', tr('近 4 週')], ['8', tr('近 8 週')], ['13', tr('近 3 個月')], ['all', `${tr("全部")}${currentLanguage === "en" ? ` (${S.weeks.length} weeks)` : `（${S.weeks.length} 週）`}`]].map(([k, v]) => `<option value="${k}" ${RANGE === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
    <div class="btn-row" style="margin-top:0"><button class="btn send" id="xlsx">${tr("匯出 Excel")}</button><button class="btn plain" id="print">${tr("列印／存 PDF")}</button></div>
    <h2 class="print-title">${esc(p.title)}・${tr("彙整")}（${weeksInRange.length ? `${weekLabel(weeksInRange[weeksInRange.length - 1]).split('～')[0]}～${weekLabel(weeksInRange[0]).split('～')[1]}` : ''}）</h2>

    <div class="sec-h"><h2>${currentLanguage === "en" ? "By " : "依"}${gf ? esc(gf.label) : tr('全部')}${tr("彙整")}</h2>${infos.length ? `<select class="inp" id="groupby">${infos.map(f => `<option value="${esc(f.id)}" ${f.id === GROUPBY ? 'selected' : ''}>${currentLanguage === "en" ? "By " : "依"}${esc(f.label)}</option>`).join('')}<option value="" ${!GROUPBY ? 'selected' : ''}>${tr("不分組")}</option></select>` : ''}</div>
    <div class="agg-wrap"><table class="agg"><thead><tr><th>${gf ? esc(gf.label) : ''}</th>${cols.map(m => `<th>${esc(metricLabel(m.label))}</th>`).join('')}</tr></thead><tbody>
      ${gkeys.map(g => `<tr><td>${esc(g)}</td>${cols.map(m => `<td>${sumOf(m, groups[g])}</td>`).join('')}</tr>`).join('')}
      <tr class="total"><td>${tr("合計")}</td>${cols.map(m => `<td>${sumOf(m, reps)}</td>`).join('')}</tr>
    </tbody></table></div>
    <p class="caption" style="text-align:left;margin:6px 0 0">${tr("「回報人數」是回報的人次；名單人數是每週加總，同一個人連續幾週都有算幾次。")}</p>

    <div class="sec-h"><h2>${tr("每週趨勢")}</h2><select class="inp" id="trend">${ms.map(m => `<option value="${esc(m.key)}" ${m.key === trendM.key ? 'selected' : ''}>${esc(metricLabel(m.label))}</option>`).join('')}</select></div>
    <div class="stat"><div class="chart">${trend.map(x => `<div class="col"><div class="track"><span class="n">${x.v}</span><i style="height:${Math.round(x.v / maxV * 100)}%"></i></div><span class="d">${weekLabel(x.w).split('～')[0]}</span></div>`).join('')}</div></div>

    <div class="sec-h"><h2>${tr("每個人")}</h2></div>
    <div class="agg-wrap"><table class="agg"><thead><tr><th>${tr("姓名")}</th><th>${tr("回報週數")}</th>${numCols.map(m => `<th>${esc(metricLabel(m.label))}</th>`).join('')}</tr></thead><tbody>
      ${people.map(x => `<tr><td class="link" data-person="${esc(x.m.userId)}">${esc(x.m.name)}</td><td>${x.n}／${weeksInRange.length}</td>${numCols.map(m => `<td>${sumOf(m, x.rs)}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div>
    <p class="caption" style="text-align:left;margin:6px 0 0">${tr("點名字可以看這個人每一週的回報。")}</p>`;
  $('range').onchange = () => { RANGE = $('range').value; renderAggTab(); };
  if ($('groupby')) $('groupby').onchange = () => { GROUPBY = $('groupby').value; renderAggTab(); };
  $('trend').onchange = () => { TREND = $('trend').value; renderAggTab(); };
  $('xlsx').onclick = () => exportXlsx(weeksInRange);
  $('print').onclick = () => window.print();
  $$('[data-person]').forEach(td => td.onclick = () => personView(td.dataset.person));
}

function personView(uid) {
  const p = S.project, m = S.members.find(x => x.userId === uid) || { name: '' };
  const rs = S.reports.filter(r => r.userId === uid).sort((a, b) => b.week.localeCompare(a.week));
  const done = new Set(rs.map(r => r.week));
  const missed = S.weeks.filter(w => !done.has(w));
  view(`${subbar(tr('返回彙整'), m.name)}
    <p class="summary">${esc(p.title)}・${currentLanguage === "en" ? "Reports " : "回報 "}${rs.length}／${S.weeks.length}${currentLanguage === "en" ? " weeks" : " 週"}${Object.values(m.info || {}).filter(Boolean).length ? `・${Object.values(m.info).filter(Boolean).map(esc).join('・')}` : ''}</p>
    ${missed.length ? `<div class="stat" style="margin-bottom:12px"><h3>${tr("沒有回報的週")}</h3><div class="miss">${missed.map(w => `<span>${weekLabel(w)}</span>`).join('')}</div></div>` : ''}
    ${rs.map((x, i) => repCard(p, x, i === 0, true)).join('') || tHTML('<p class="empty">還沒有回報。</p>')}`);
  $('back').onclick = () => { PTAB = 'agg'; renderProject(); };
  bindRepCards(p, rs, async () => { S = await apiCached('projectStats', { projectId: p.id }); personView(uid); });
}

function renderMembersTab() {
  const p = S.project;
  const cnt = uid => S.reports.filter(r => r.userId === uid).length;
  $('ppanel').innerHTML = `<p class="summary">${tr("打開填寫連結並回報過一次的人，就會加入這裏；未回報名單以這份成員為準。離開的人可以移除（他的回報紀錄會保留）。")}</p>
    ${S.members.length ? `<ul class="members">${S.members.map(m => `<li><div class="line1"><span class="nm">${esc(m.name)}</span><span class="ph">${cnt(m.userId)}${currentLanguage === "en" ? " weeks" : " 週"}</span></div>
      <div class="line2"><span>${Object.entries(m.info || {}).filter(([k, v]) => v && p.fields.some(f => f.type === 'info' && f.label === k)).map(([k, v]) => `${esc(k)}：${esc(v)}`).join('　') || '&nbsp;'}</span>
      <span class="acts"><button data-hist="${esc(m.userId)}">${tr("紀錄")}</button><button class="danger" data-rm="${esc(m.userId)}">${tr("移除")}</button></span></div></li>`).join('')}</ul>`
      : tHTML('<p class="empty">還沒有成員。把填寫連結或提醒卡發到群組，大家回報後就會出現在這裏。</p>')}`;
  $$('[data-hist]').forEach(b => b.onclick = () => personView(b.dataset.hist));
  $$('[data-rm]').forEach(b => b.onclick = () => armThen(b, tr('確定？'), async () => {
    S = await api('removeMember', { projectId: p.id, userId: b.dataset.rm }); toast(tr('已移除')); renderProject();
  }));
}

function editProjectInline() { editProject(S.project); }

/* ================= 匯出 Excel ================= */
function loadScript(src) {
  return new Promise((ok, bad) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => bad(new Error('載入失敗，請檢查網路')); document.head.append(s); });
}
async function exportXlsx(weeks) {
  try {
    toast('正在產生 Excel…');
    if (!window.XLSX) await loadScript('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
    const p = S.project, ms = metricsOf(p);
    const reps = S.reports.filter(r => weeks.includes(r.week)).sort((a, b) => b.week.localeCompare(a.week) || String(a.name).localeCompare(String(b.name), 'zh-Hant'));
    // 1. 回報明細：一列一則回報
    const head = ['週次', '姓名', '回報時間', '逾期'];
    p.fields.forEach(f => {
      if (f.type === 'list') { head.push(`${f.label}（人）`, fieldTitle(f)); (f.tags || []).forEach(t => head.push(`${f.label}・${t}`)); }
      else if (f.type === 'photo') head.push(`${plainLabel(f)}（網址）`);
      else head.push(plainLabel(f));
    });
    const rows = reps.map(r => {
      const row = [weekLabel(r.week), r.name, r.time || '', r.late ? '是' : ''];
      p.fields.forEach(f => {
        const v = (r.data || {})[f.id];
        if (f.type === 'list') { const it = listItems(v); row.push(it.length, it.map(x => x.n + (x.t || []).map(tagCode).join('')).join('、')); (f.tags || []).forEach(t => row.push(it.filter(x => (x.t || []).includes(t)).length)); }
        else if (f.type === 'photo') row.push((v || []).join('\n'));
        else if (f.type === 'number') row.push(v === '' || v == null ? '' : +v);
        else row.push(v || '');
      });
      return row;
    });
    // 2. 每週彙整
    const wHead = ['週次', '應回報', '未回報'].concat(ms.map(m => m.label));
    const wRows = weeks.map(w => { const rs = S.reports.filter(r => r.week === w); return [weekLabel(w), S.members.length, Math.max(0, S.members.length - rs.length)].concat(ms.map(m => sumOf(m, rs))); });
    const wb = XLSX.utils.book_new();
    const add = (name, aoa, widths) => { const ws = XLSX.utils.aoa_to_sheet(aoa); ws['!cols'] = widths; XLSX.utils.book_append_sheet(wb, ws, name); };
    add('回報明細', [head].concat(rows), head.map(h => ({ wch: Math.max(8, Math.min(40, h.length * 2 + 2)) })));
    add('每週彙整', [wHead].concat(wRows), wHead.map(h => ({ wch: Math.max(8, h.length * 2) })));
    // 3. 依每個記住的資料分組
    p.fields.filter(f => f.type === 'info').forEach(f => {
      const g = {};
      S.reports.filter(r => weeks.includes(r.week)).forEach(r => { const k = String((r.data || {})[f.id] || '').trim() || '（未填）'; (g[k] = g[k] || []).push(r); });
      add(`依${f.label}`.slice(0, 31), [[f.label].concat(ms.map(m => m.label))].concat(Object.keys(g).sort().map(k => [k].concat(ms.map(m => sumOf(m, g[k]))))), [{ wch: 14 }].concat(ms.map(() => ({ wch: 12 }))));
    });
    XLSX.writeFile(wb, `${p.title}_${ymd(new Date())}.xlsx`);
  } catch (e) { toast(tr('匯出失敗：') + tr(e.message)); }
}

/* ================= 群組裏的圖卡（Flex Message） ================= */
const flexInfo = (k, v, t) => ({ type: 'box', layout: 'baseline', spacing: 'md', contents: [
  { type: 'text', text: String(k), color: t.muted, size: 'sm', flex: 0 },
  { type: 'text', text: String(v === '' || v == null ? '—' : v), wrap: true, color: t.ink, size: 'sm', flex: 1, weight: 'bold' } ] });
/** 圖卡下方：主要按鈕＋「轉傳給其他群組或朋友」（LINE 不一定能長按轉傳程式產生的圖卡） */
const flexBtn = (label, uri, t, shareUri, allUri) => ({ type: 'box', layout: 'vertical', paddingAll: '16px', paddingBottom: shareUri || allUri ? '8px' : '16px', contents: [
  { type: 'box', layout: 'horizontal', spacing: 'md', contents: [
    { type: 'box', layout: 'vertical', width: '6px', cornerRadius: '3px', backgroundColor: t.notch, contents: [] },
    { type: 'button', style: 'primary', color: t.btn, height: 'sm', flex: 1, action: { type: 'uri', label: String(label).slice(0, 20), uri } } ] },
  ...(allUri ? [{ type: 'button', style: 'link', height: 'sm', color: t.btn, margin: 'sm', action: { type: 'uri', label: '看這週大家的回報', uri: allUri } }] : []),
  ...(shareUri ? [{ type: 'button', style: 'link', height: 'sm', color: t.muted, action: { type: 'uri', label: '轉傳給其他群組或朋友', uri: shareUri } }] : []) ] });
const allUrl = (pid, wk) => DEMO ? `${location.origin}${location.pathname}?demo&all=1&p=${pid}&w=${wk}` : fwdUrl(`all=1&p=${encodeURIComponent(pid)}&w=${wk}`);
const fwdUrl = q => `https://liff.line.me/${LIFF_ID}?${q}`;

/** 個人回報圖卡：版面跟大家原本貼的文字一樣，名單一人一行、代號靠右 */
function reportFlex(p, r) {
  const t = themeOf(p);
  const body = [
    { type: 'text', text: `${weekLabel(r.week)}・${p.title}`, size: 'xs', color: t.muted, wrap: true },
    { type: 'text', text: `【${r.name}】`, weight: 'bold', size: 'xl', color: t.ink, margin: 'sm', wrap: true },
  ];
  const facts = p.fields.filter(f => f.type === 'info' || f.type === 'number').map(f => flexInfo(f.label, (r.data || {})[f.id], t));
  if (facts.length) body.push({ type: 'box', layout: 'vertical', margin: 'md', spacing: 'sm', contents: facts });
  p.fields.forEach(f => {
    const v = (r.data || {})[f.id];
    if (f.type === 'list') {
      const it = listItems(v), tags = (f.tags || []).length > 0;
      body.push({ type: 'separator', margin: 'lg', color: t.line });
      body.push({ type: 'box', layout: 'baseline', margin: 'lg', contents: [
        { type: 'text', text: fieldTitle(f), size: 'sm', weight: 'bold', color: t.ink, wrap: true, flex: 1 },
        { type: 'text', text: `${it.length} 人`, size: 'xs', color: t.muted, flex: 0 } ] });
      if (it.length) body.push({ type: 'box', layout: 'vertical', margin: 'sm', spacing: 'xs', contents: it.slice(0, 30).map((x, i) => ({ type: 'box', layout: 'baseline', spacing: 'sm', contents: [
        { type: 'text', text: `${i + 1}.`, size: 'sm', color: t.btn, weight: 'bold', flex: 1, align: 'end' },
        { type: 'text', text: String(x.n).slice(0, 30), size: 'sm', color: t.ink, flex: 7, wrap: true },
        ...(tags ? [{ type: 'text', text: (x.t || []).map(tagCode).join(' ') || '－', size: 'sm', color: t.btn, weight: 'bold', flex: 2, align: 'end' }] : []) ] })) });
    } else if (f.type === 'text' && String(v || '').trim()) {
      body.push({ type: 'separator', margin: 'lg', color: t.line });
      body.push({ type: 'text', text: plainLabel(f), size: 'sm', weight: 'bold', color: t.ink, margin: 'lg' });
      body.push({ type: 'text', text: String(v).trim().slice(0, 800), size: 'sm', color: t.ink, wrap: true, margin: 'sm' });
    }
  });
  const bubble = { type: 'bubble', size: 'mega', styles: { body: { backgroundColor: t.paper }, footer: { backgroundColor: t.paper } },
    body: { type: 'box', layout: 'vertical', paddingAll: '20px', contents: body },
    footer: flexBtn('我也要回報', reportUrl(p.id, r.week), t, fwdUrl(`fwd=r&p=${encodeURIComponent(p.id)}&w=${r.week}&r=${encodeURIComponent(r.id)}`), allUrl(p.id, r.week)) };
  const photo = p.fields.filter(f => f.type === 'photo').flatMap(f => (r.data || {})[f.id] || []).find(isHttps);
  if (photo) bubble.hero = { type: 'image', url: photo, size: 'full', aspectRatio: '20:13', aspectMode: 'cover' };
  return { type: 'flex', altText: `${r.name} 回報了 ${weekLabel(r.week)}「${p.title}」`.slice(0, 400), contents: bubble };
}

/** 要回報的項目，一行一項：記住的資料併成一行、名單附代號、選填的照原名 */
function reportItems(p) {
  const out = [], infos = p.fields.filter(f => f.type === 'info');
  p.fields.forEach(f => {
    if (f.type === 'info') { if (f === infos[0]) out.push(`${infos.map(x => x.label).join('、')}${currentLanguage === 'en' ? ' (saved for next time)' : '（填過會記住）'}`); }
    else out.push(fieldTitle(f));
  });
  return out;
}

/** 提醒卡：哪一週、截止時間、已交人數、要回報的項目和還沒交的名單 */
function remindFlex(p, wk, reps, missing, total) {
  const t = themeOf(p);
  const body = [
    { type: 'text', text: currentLanguage === 'en' ? 'Report reminder' : '回報提醒', size: 'xs', color: t.btn, weight: 'bold' },
    { type: 'text', text: p.title, weight: 'bold', size: 'xl', color: t.ink, wrap: true, margin: 'sm' },
    { type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm', contents: [
      flexInfo(currentLanguage === 'en' ? 'Week' : '週次', weekLabel(wk), t), flexInfo(tr('截止'), dueLabel(wk, p.dueTime), t), flexInfo(currentLanguage === 'en' ? 'Submitted' : '已交', total ? `${reps.length}／${total}${currentLanguage === "en" ? " people" : " 人"}` : `${reps.length}${currentLanguage === "en" ? " people" : " 人"}`, t) ] },
  ];
  const items = reportItems(p);
  if (items.length) {
    body.push({ type: 'separator', margin: 'lg', color: t.line });
    body.push({ type: 'text', text: currentLanguage === 'en' ? 'Report fields' : '要回報的項目', size: 'sm', weight: 'bold', color: t.ink, margin: 'lg' });
    body.push({ type: 'box', layout: 'vertical', margin: 'sm', spacing: 'xs', contents: items.map((x, i) => ({ type: 'box', layout: 'baseline', spacing: 'sm', contents: [
      { type: 'text', text: `${i + 1}.`, size: 'sm', color: t.btn, weight: 'bold', flex: 0 },
      { type: 'text', text: x, size: 'sm', color: t.ink, wrap: true, flex: 1 } ] })) });
  }
  if (missing.length) {
    body.push({ type: 'separator', margin: 'lg', color: t.line });
    body.push({ type: 'text', text: (currentLanguage === "en" ? `Not submitted (${missing.length})` : `還沒回報（${missing.length}）`), size: 'sm', weight: 'bold', color: t.ink, margin: 'lg' });
    body.push({ type: 'text', text: missing.slice(0, 60).map(m => m.name).join('、') + (missing.length > 60 ? `…等 ${missing.length}${currentLanguage === "en" ? " people" : " 人"}` : ''), size: 'sm', color: t.muted, wrap: true, margin: 'sm' });
  }
  return { type: 'flex', altText: `【回報提醒】${p.title} ${weekLabel(wk)}，截止 ${dueLabel(wk, p.dueTime)}`.slice(0, 400),
    contents: { type: 'bubble', styles: { body: { backgroundColor: t.paper }, footer: { backgroundColor: t.paper } },
      body: { type: 'box', layout: 'vertical', paddingAll: '20px', contents: body }, footer: flexBtn(currentLanguage === 'en' ? 'Complete report' : '填寫回報', reportUrl(p.id, wk), t, fwdUrl(`fwd=m&p=${encodeURIComponent(p.id)}&w=${wk}`), allUrl(p.id, wk)) } };
}

/** 提醒卡的網頁預覽（內容與 remindFlex 相同） */
function remindPreview(p, wk, reps, missing, total) {
  const t = themeOf(p);
  return `<div class="ticket" style="${themeVars(t)};box-shadow:none;border:1.5px solid var(--rule)"><div class="main" style="padding:16px 18px 12px">
    <p style="margin:0;font-size:12px;font-weight:700;color:var(--line)">${currentLanguage === "en" ? "Report reminder" : "回報提醒"}</p>
    <h2 class="title" style="font-size:20px;margin:2px 0 10px">${esc(p.title)}</h2>
    <dl><dt>${currentLanguage === "en" ? "Week" : "週次"}</dt><dd><b>${weekLabel(wk)}</b></dd><dt>${tr("截止")}</dt><dd><b>${dueLabel(wk, p.dueTime)}</b></dd><dt>${currentLanguage === "en" ? "Submitted" : "已交"}</dt><dd><b>${reps.length}／${total}${currentLanguage === "en" ? " people" : " 人"}</b></dd></dl>
    <p style="margin:12px 0 4px;font-size:14px;font-weight:700;border-top:1px solid var(--rule);padding-top:10px">${currentLanguage === "en" ? "Report fields" : "要回報的項目"}</p>
    <ol style="margin:0;padding-left:1.6em;font-size:14px;line-height:1.7">${reportItems(p).map(x => `<li>${esc(x)}</li>`).join('')}</ol>
    ${missing.length ? `<p style="margin:12px 0 4px;font-size:14px;font-weight:700;border-top:1px solid var(--rule);padding-top:10px">${currentLanguage === "en" ? `Not submitted (${missing.length})` : `還沒回報（${missing.length}）`}</p><p style="margin:0;font-size:14px;color:var(--ink-2)">${missing.map(m => esc(m.name)).join('、')}</p>` : ''}
  </div><div class="stub" style="padding:10px 18px 16px"><span class="notch"></span><span class="fake-btn">${currentLanguage === "en" ? "Complete report" : "填寫回報"}</span></div></div>`;
}

/* ================= 轉傳圖卡給其他群組或朋友 =================
   從圖卡上的「轉傳給其他群組或朋友」進來：重新做一張同樣的圖卡，用 LINE 的選單選群組或朋友 */
async function forwardFlow(kind, pid, wk, rid) {
  view(loading());
  const r = await api('weekReports', { projectId: pid, week: wk });
  const p = r.project;
  let msg, html, title;
  if (kind === 'r') {
    const rep = r.reports.find(x => x.id === rid);
    if (!rep) throw new Error('找不到這則回報，可能已經被刪除');
    msg = reportFlex(p, rep); title = currentLanguage === 'en' ? `${rep.name}'s report` : `${rep.name} 的回報`;
    html = `<pre class="rtext">${esc(reportText(p, rep))}</pre>`;
  } else {
    msg = remindFlex(p, wk, r.reports, [], 0); title = tr('回報提醒');
    html = `<p>${weekLabel(wk)}・${tr("截止")} <b>${dueLabel(wk, p.dueTime)}</b></p><p class="muted">${currentLanguage === "en" ? `${r.reports.length} people have reported.` : `目前 ${r.reports.length} 人已回報。`}</p>`;
  }
  document.title = title;
  view(`<section class="solo">
    ${ticket({ ...p, title: `${title}`, desc: `${p.title}・${weekLabel(wk)}` }, `<div class="result-msg"><p style="margin-bottom:10px">${tr("把這張圖卡轉傳給其他群組或朋友，可以一次勾選好幾個。")}</p>${html}</div>`)}
    <button class="btn send" style="margin-top:18px" id="go">${currentLanguage === "en" ? "Choose groups or friends" : "選擇群組或朋友"}</button>
    ${inClient() ? `<button class="btn plain" style="margin-top:10px" onclick="closeLine()">${tr("回到聊天室")}</button>` : ''}
  </section>`);
  $('go').onclick = async () => { if (await pickAndSend(msg, '已轉傳') && inClient()) closeLine(); };
}

/* ================= 我的資料：查看、修改、刪除 ================= */
const myDataLink = () => `<a class="mydata-link" href="#" onclick="myDataFlow(); return false;">${tr("我的資料")}</a>`;
const myDataLinkInline = () => `<a class="mydata-link" href="#" onclick="myDataFlow(); return false;">${tr("我的資料")}</a>`;

async function myDataFlow() {
  view(loading());
  document.title = tr('我的資料');
  const d = await api('myData');
  const back = () => { if (R && R.project) reportFlow(R.project.id, R.week); else homeFlow(); };
  if (!d.found) {
    view(`${subbar(tr('返回'), tr('我的資料'))}${ticket({ title: tr('我的資料') }, `<div class="result-msg"><p>${tr("系統裏沒有你的資料。")}</p><p class="muted">${tr("回報一次之後，這裏會顯示你的姓名和記住的資料。")}</p></div>`)}`);
    $('back').onclick = back; return;
  }
  const info = Object.entries(d.info || {});
  view(`${subbar(tr('返回'), tr('我的資料'))}
    ${ticket({ title: tr('我的資料') }, `<div class="result-msg">
      <label class="field"><span>${tr("姓名（顯示在回報上）")}</span><input class="inp" id="md-name" value="${esc(d.name)}" maxlength="20"></label>
      ${info.map(([k, v], i) => `<label class="field"><span>${esc(k)}</span><input class="inp" data-mdk="${esc(k)}" value="${esc(v)}" maxlength="30"></label>`).join('')}
      <button class="btn send" id="md-save" style="margin-top:4px">${tr("儲存")}</button>
      <p class="muted" style="margin-top:14px">LINE：${esc(d.lineName || '')}・${tr("已回報")} ${d.reports}${currentLanguage === "en" ? " times" : " 次"}</p>
      <p class="muted" style="margin-top:14px">${tr("刪除後，你的姓名、記住的資料和所有回報紀錄都會移除。照片會移至雲端硬碟垃圾桶；已經貼在群組裏的圖卡無法收回，LINE 可能保留快取。")}</p>
      <button class="btn cancel" id="md-del" style="margin-top:10px">${tr("刪除我的資料")}</button>
    </div>`)}`);
  $('back').onclick = back;
  $('md-save').onclick = async () => {
    const info2 = {}; $$('[data-mdk]').forEach(el => { info2[el.dataset.mdk] = el.value.trim(); });
    try { const r = await api('saveProfile', { name: $('md-name').value.trim(), info: info2 }); if (R) R.profile = r.profile; toast(tr('已儲存')); } catch (e) { toast(tr(e.message)); }
  };
  $('md-del').onclick = () => armThen($('md-del'), tr('確定刪除？無法復原，再按一次'), async () => {
    const r = await api('deleteMyData');
    setSession(null);
    view(`<section class="solo">${ticket({ title: tr('已刪除你的資料') }, `<div class="result-msg"><p>${tr("已移除你的資料")}${r.reports ? `${currentLanguage === 'en' ? ' and ' : '和 '}${r.reports} ${tr("則回報")}` : ''}。</p></div>`, `<div class="stamp land ink" aria-hidden="true">${tr("已刪除")}</div>`)}
      ${inClient() ? `<button class="btn plain" style="margin-top:18px" onclick="closeLine()">${tr("關閉")}</button>` : ''}</section>`);
  });
}

/* ================= 安裝到手機桌面（PWA） ================= */
let installPrompt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; });
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installUrl = () => `${location.origin}${location.pathname}?install=1`;
async function startInstall() {
  if (inClient()) { await LIFF_READY; liff.openWindow({ url: installUrl(), external: true }); return; }
  installFlow();
}
function installFlow() {
  document.title = tr('安裝「工作回報」');
  const steps = currentLanguage === 'en' ? (isIOS()
    ? `<ol class="install-steps"><li>Open this page in <b>Safari</b></li><li>Tap the Share button <span aria-hidden="true">⬆︎</span></li><li>Scroll down and tap <b>Add to Home Screen</b></li><li>Tap Add in the upper right</li></ol>`
    : `<ol class="install-steps"><li>Tap Install on home screen above</li><li>If nothing happens, open the browser menu at the top right</li><li>Choose <b>Install app</b> or <b>Add to home screen</b></li></ol>`) : isIOS()
    ? `<ol class="install-steps"><li>用 <b>Safari</b> ${tr("開啟這個頁面")}</li><li>${tr("點下方的「分享」按鈕")} <span aria-hidden="true">⬆︎</span></li><li>${tr("往下滑，點「")}<b>${tr("加入主畫面")}</b>」</li><li>${tr("按右上角「新增」")}</li></ol>`
    : `<ol class="install-steps"><li>${tr("點上面的「安裝到手機桌面」")}</li><li>${tr("如果沒有反應：點瀏覽器右上角「⋮」選單")}</li><li>選「<b>${tr("安裝應用程式")}</b>」或「<b>${tr("加到主畫面")}</b>」</li></ol>`;
  view(`<section class="solo install">
    <img class="app-icon" src="icons/icon-192.png" alt="" width="96" height="96" loading="lazy" decoding="async">
    <h1>${tr("工作回報")}</h1>
    <p class="muted">${tr("把「全時間工作重點回報」放到手機桌面，像 App 一樣一點就開。")}</p>
    ${isStandalone() ? tHTML('<p class="posted">已經安裝好了，從桌面的圖示打開即可。</p>') : `<button class="btn send" id="do-install" ${isIOS() ? 'hidden' : ''}>${tr("安裝到手機桌面")}</button>${steps}`}
    <p class="muted small">${tr("第一次從桌面打開時，會請你用 LINE 帳號登入一次。")}</p>
    <button class="btn plain" id="go-platform" style="margin-top:14px">${tr("前往平台")}</button>
  </section>`);
  const btn = $('do-install');
  if (btn) btn.onclick = async () => {
    if (!installPrompt) { toast(tr('請依照下面的步驟，從瀏覽器選單安裝')); return; }
    installPrompt.prompt();
    const r = await installPrompt.userChoice.catch(() => null);
    installPrompt = null;
    toast(r && r.outcome === 'accepted' ? '安裝完成，可以從桌面打開了' : '已取消安裝');
  };
  $('go-platform').onclick = () => { location.href = `${location.origin}${location.pathname}?pwa=1`; };
}
if ('serviceWorker' in navigator && location.protocol === 'https:') addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
/* 網頁先用手機裡存的版本打開（比較快）；背景發現有新版時，畫面下方提示「有新版本・更新」 */
(function () {
  if (!('serviceWorker' in navigator) || location.protocol !== 'https:') return;
  const had = !!navigator.serviceWorker.controller; let shown = false;
  const ask = () => {
    if (shown || document.getElementById('upd-bar')) return; shown = true;
    const en = /^en/i.test(document.documentElement.lang || '') || (/^en/i.test(navigator.language || '') && !/^zh/i.test(document.documentElement.lang || ''));
    const bar = document.createElement('div');
    bar.id = 'upd-bar'; bar.setAttribute('role', 'status');
    bar.style.cssText = 'position:fixed;left:50%;bottom:calc(16px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:9999;display:flex;align-items:center;gap:10px;max-width:calc(100% - 24px);padding:8px 8px 8px 16px;border-radius:14px;background:#2F3343;color:#fff;font-size:15px;box-shadow:0 6px 24px rgba(0,0,0,.25)';
    bar.innerHTML = `<span>${en ? 'A new version is available' : '有新版本'}</span><button type="button" style="border:0;border-radius:10px;padding:8px 14px;background:#C49356;color:#fff;font-weight:700;font-size:15px">${en ? 'Update' : '更新'}</button><button type="button" aria-label="${en ? 'Close' : '關閉'}" style="border:0;background:none;color:#fff;font-size:20px;padding:4px 8px">×</button>`;
    const [go, x] = bar.querySelectorAll('button');
    go.onclick = () => location.reload(); x.onclick = () => bar.remove();
    document.body.appendChild(bar);
  };
  navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.type === 'page-updated') ask(); });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) ask(); });
})();


/* ================= 使用教學（金框導覽，沿用活動登記平台） =================
   之後加功能時：新步驟標上 since: 新版本號，並把 TOUR_VERSION 加 1 */
const TOUR_KEY = 'report.tour';
const TOUR_VERSION = 1;
const q1 = sel => document.querySelector(sel);
const TOUR_STEPS = [
  { since: 1, tab: 'mine', target: () => q1('.proj-card') || q1('#panel .empty'), title: '我的回報',
    text: '進行中的回報項目都在這裏，顯示這次要回報哪一週、截止時間、你交了沒。點一下就能填寫。' },
  { since: 1, tab: 'mine', target: () => q1('.page-foot .mydata-link:last-child'), title: '我的資料',
    text: '姓名、專區、校園等資料填一次就記住。想改名字或資料、或刪除自己的資料，都在這裏。' },
  { since: 1, tab: 'admin', target: () => q1('#new-proj'), title: '建立回報項目',
    text: '每個人都能建立持續數週的回報項目，成為負責人：期間、提醒與截止時間、要回報哪些欄位（名單格數、代號）都可以設定。' },
  { since: 1, tab: 'admin', target: () => q1('[data-proj]'), title: '每週提醒與統計',
    text: '點進項目可以看每週誰交了、誰還沒交，一鍵把提醒卡貼到群組；還有依專區、校園的彙整、趨勢圖和匯出 Excel。' },
  { since: 1, tab: 'mine', target: () => q1('#help'), title: '隨時重看教學',
    text: '填好的回報會以你的名義貼到群組，大家都看得到。忘記怎麼用時，按這個「?」再看一次。' },
];
const tourSeen = () => { try { return parseInt(localStorage.getItem(TOUR_KEY) || '0', 10) || 0; } catch (e) { return TOUR_VERSION; } };
const markTour = () => { try { localStorage.setItem(TOUR_KEY, String(TOUR_VERSION)); } catch (e) {} };
function maybeStartTour() {
  const seen = tourSeen();
  if (!seen) return startTour(TOUR_STEPS);
  if (seen >= TOUR_VERSION) return;
  markTour();
  const fresh = TOUR_STEPS.filter(s => s.since > seen && (!s.admin || ME.isAdmin));
  if (fresh.length) notice(`${currentLanguage === 'en' ? 'New: ' : '新功能：'}${fresh.map(s => tr(s.title)).join(currentLanguage === 'en' ? ', ' : '、')}`, tr('看介紹'), () => startTour(fresh));
}
function notice(text, action, fn) {
  const n = $('notice');
  $('notice-text').textContent = text; $('notice-go').textContent = action; n.hidden = false;
  const close = () => { n.hidden = true; };
  $('notice-go').onclick = () => { close(); fn(); };
  $('notice-x').onclick = close;
  setTimeout(close, 15000);
}
let TOUR = null;
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function startTour(steps) {
  if (TOUR) return;
  markTour();
  steps = steps.filter(s => !s.admin || ME.isAdmin);
  if (!steps.length) return;
  const el = document.createElement('div');
  el.className = 'tour';
  el.innerHTML = `<div class="tour-catch"></div><div class="tour-hole" aria-hidden="true"></div>
    <div class="tour-bubble" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-text">
      <div class="tour-head"><h2 id="tour-title"></h2><span class="tour-count"></span></div>
      <p id="tour-text"></p>
      <div class="tour-btns"><button type="button" class="tour-skip">${tr("跳過")}</button><button type="button" class="tour-prev">${tr("上一步")}</button><button type="button" class="tour-next">${tr("下一步")}</button></div>
    </div>`;
  document.body.append(el);
  TOUR = { el, steps, i: -1, from: TAB };
  el.querySelector('.tour-catch').addEventListener('click', e => e.stopPropagation());
  el.querySelector('.tour-skip').onclick = endTour;
  el.querySelector('.tour-prev').onclick = () => tourGo(TOUR.i - 1, -1);
  el.querySelector('.tour-next').onclick = () => tourGo(TOUR.i + 1, 1);
  addEventListener('keydown', tourKey, true);
  addEventListener('resize', placeTour);
  addEventListener('scroll', placeTour, true);
  requestAnimationFrame(() => el.classList.add('on'));
  tourGo(0, 1);
}
function tourKey(e) { if (TOUR && e.key === 'Escape') { e.preventDefault(); endTour(); } }
async function tourGo(i, dir) {
  const t = TOUR;
  if (!t || t.busy || i < 0) return;
  if (i >= t.steps.length) return endTour();
  const s = t.steps[i];
  t.busy = true;
  if (s.tab && TAB !== s.tab) { TAB = s.tab; renderHome(); }
  let el = null;
  for (let n = 0; n < 40 && !el; n++) { el = s.target(); if (!el) await sleep(50); }
  t.busy = false;
  if (TOUR !== t) return;
  if (!el) return tourGo(i + dir, dir);
  t.i = i; t.target = el;
  el.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
  t.el.querySelector('#tour-title').textContent = tr(s.title);
  t.el.querySelector('#tour-text').textContent = tr(s.text);
  t.el.querySelector('.tour-count').textContent = `${i + 1} / ${t.steps.length}`;
  t.el.querySelector('.tour-prev').disabled = i === 0;
  t.el.querySelector('.tour-next').textContent = tr(i === t.steps.length - 1 ? '完成' : '下一步');
  placeTour();
  await sleep(reducedMotion() ? 0 : 380);
  placeTour();
  t.el.querySelector('.tour-next').focus({ preventScroll: true });
}
function placeTour() {
  const t = TOUR;
  if (!t || !t.target) return;
  const PAD = 6, GAP = 14, EDGE = 12;
  const r = t.target.getBoundingClientRect();
  const x = Math.max(r.left - PAD, 4), y = Math.max(r.top - PAD, 4);
  const w = Math.min(r.right + PAD, innerWidth - 4) - x, h = Math.min(r.bottom + PAD, innerHeight - 4) - y;
  const hole = t.el.querySelector('.tour-hole');
  hole.style.width = `${Math.max(0, w)}px`; hole.style.height = `${Math.max(0, h)}px`;
  hole.style.transform = `translate(${x}px, ${y}px)`;
  const b = t.el.querySelector('.tour-bubble');
  const bw = b.offsetWidth, bh = b.offsetHeight;
  let by;
  if (innerHeight - (y + h) - GAP - EDGE >= bh) by = y + h + GAP;
  else if (y - GAP - EDGE >= bh) by = y - GAP - bh;
  else by = innerHeight - EDGE - bh;
  const bx = Math.min(Math.max(x + w / 2 - bw / 2, EDGE), innerWidth - EDGE - bw);
  b.style.transform = `translate(${bx}px, ${Math.max(EDGE, by)}px)`;
}
function endTour() {
  const t = TOUR;
  if (!t) return;
  TOUR = null;
  removeEventListener('keydown', tourKey, true);
  removeEventListener('resize', placeTour);
  removeEventListener('scroll', placeTour, true);
  t.el.classList.remove('on');
  setTimeout(() => t.el.remove(), 220);
  TAB = t.from; renderHome();
}

main();
