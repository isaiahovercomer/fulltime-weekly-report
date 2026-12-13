/* 語言選擇：手動選擇優先；其餘依瀏覽器語言清單決定。 */
function chooseLanguage(saved, languages, language) {
  if (saved === 'en') return 'en';
  if (saved && /^zh(?:-|$)/i.test(saved)) return 'zh';
  const list = languages && languages.length ? languages : [language || ''];
  return Array.from(list).some(value => /^zh(?:-|$)/i.test(value)) ? 'zh' : 'en';
}
if (typeof module !== 'undefined') module.exports = { chooseLanguage };

let currentLanguage = 'zh';
if (typeof document !== 'undefined') {
  let savedLanguage = null;
  try { savedLanguage = localStorage.getItem('lang'); } catch (_) {}
  currentLanguage = chooseLanguage(savedLanguage, navigator.languages, navigator.language);
  document.documentElement.lang = currentLanguage === 'zh' ? 'zh-Hant' : 'en';
  const toggle = document.getElementById('lang-toggle');
  if (currentLanguage === 'en') { document.title = 'Full-time Service Weekly Report'; const footer = document.getElementById('app-ver-text'); footer.textContent = footer.textContent.replace('全時間工作重點回報', 'Full-time Service Weekly Report').replace('（', ' (').replace('）', ')'); document.getElementById('app-ver-home').textContent = 'Website Overview'; }
  toggle.addEventListener('click', () => {
    try { localStorage.setItem('lang', currentLanguage === 'zh' ? 'en' : 'zh'); } catch (_) {}
    location.reload();
  });
}

function tr(key) { return currentLanguage === 'en' ? (TRANSLATIONS[key] || key) : key; }
function tHTML(text) {
  if (currentLanguage !== 'en') return text;
  return text.replace(TRANSLATION_PATTERN, key => TRANSLATIONS[key]);
}
