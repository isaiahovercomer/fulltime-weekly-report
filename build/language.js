/* 語言選擇：手動選擇優先；其餘依瀏覽器語言清單決定。 */
function chooseLanguage(saved, languages, language) {
  if (saved === 'zh' || saved === 'en') return saved;
  const list = languages && languages.length ? languages : [language || ''];
  return Array.from(list).some(value => /^zh(?:-|$)/i.test(value)) ? 'zh' : 'en';
}
if (typeof module !== 'undefined') module.exports = { chooseLanguage };
