const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
 const browser = await chromium.launch({headless:true});
 for (const [locale,lang,heading] of [['zh-TW','zh-Hant','我的回報'],['en-US','en','My reports'],['ja-JP','en','My reports']]) {
  const context = await browser.newContext({locale, viewport:{width:390,height:844}});
  const page = await context.newPage();
  await page.goto('http://127.0.0.1:8765/?demo&notour', {waitUntil:'domcontentloaded'});
  await page.waitForSelector('[data-tab="mine"]');
  assert.equal(await page.locator('html').getAttribute('lang'),lang,locale);
  assert.equal((await page.locator('[data-tab="mine"]').innerText()).trim(),heading,locale);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),locale);
  await page.locator('#lang-toggle').click();
  const chosen = lang === 'en' ? 'zh-Hant' : 'en';
  await page.reload(); await page.waitForSelector('[data-tab="mine"]');
  assert.equal(await page.locator('html').getAttribute('lang'),chosen,locale+' persistence');
  await context.close();
 }
 await browser.close(); console.log('language checks passed');
})().catch(e => { console.error(e); process.exit(1); });
