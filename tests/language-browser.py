from playwright.sync_api import sync_playwright
from pathlib import Path

BASE = 'http://127.0.0.1:8765/'
SHOTS = Path('/workspace/ui-polish-2026-12/shots/fwr')
SHOTS.mkdir(parents=True, exist_ok=True)
SCRUB = r'''(function clean(o){if (!o || typeof o !== 'object') return; for (const k of Object.keys(o)) {if (typeof o[k] === 'string' && /[\u3400-\u9fff]/.test(o[k])) o[k]='Example data'; else clean(o[k]);}})(demo); demo.projects[0].title='測試資料'; main();'''

def safe_demo(route):
    response = route.fetch()
    body = response.text().replace('main();\n</script>', SCRUB + '\n</script>')
    route.fulfill(response=response, body=body)

def inspect(page):
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'horizontal overflow'
    control = page.locator('#lang-toggle')
    box = control.bounding_box()
    assert box and box['width'] >= 44 and box['height'] >= 44
    assert page.evaluate('''() => { const b=document.querySelector('#lang-toggle').getBoundingClientRect(); return [...document.querySelectorAll('button, a, input, select')].filter(e=>e.id!=='lang-toggle' && e.getClientRects().length).every(e=>{const r=e.getBoundingClientRect();return !(r.left<b.right && r.right>b.left && r.top<b.bottom && r.bottom>b.top)}); }'''), 'language control overlaps another control'

def scan(page):
    return page.evaluate('''() => {const w=document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n, count=0; while(n=w.nextNode()){const e=n.parentElement;if(!e||e.closest('#lang-toggle,script,style,.rtext')||!e.getClientRects().length)continue; const x=n.textContent.trim().replaceAll('測試資料',''); if(/[\\u3400-\\u9fff]/.test(x))count++;}return count}''')

with sync_playwright() as p:
    browser=p.chromium.launch()
    for locale, expected, text in [('zh-TW','zh-Hant','我的回報'),('en-US','en','My reports'),('ja-JP','en','My reports')]:
        context=browser.new_context(locale=locale, viewport={'width':390,'height':844}, service_workers='block')
        page=context.new_page(); errors=[]
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/?demo*',safe_demo)
        page.goto(BASE+'?demo&notour',wait_until='domcontentloaded')
        page.locator('[data-tab="mine"]').wait_for()
        assert page.locator('html').get_attribute('lang') == expected
        assert page.locator('[data-tab="mine"]').inner_text() == text
        assert page.get_by_text('測試資料').count() == 1
        inspect(page)
        if expected == 'en': assert scan(page) == 0, 'untranslated home interface'
        page.screenshot(path=str(SHOTS / ('lang-'+locale+'.png')),full_page=True)
        page.locator('#lang-toggle').click();page.locator('[data-tab="mine"]').wait_for()
        assert page.locator('html').get_attribute('lang') == ('en' if expected=='zh-Hant' else 'zh-Hant')
        page.reload();page.locator('[data-tab="mine"]').wait_for()
        assert page.locator('html').get_attribute('lang') == ('en' if expected=='zh-Hant' else 'zh-Hant')
        assert not errors, 'JavaScript exception'
        context.close()
    context=browser.new_context(locale='en-US',viewport={'width':390,'height':844}, service_workers='block');page=context.new_page();errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)));page.route('**/?demo*',safe_demo)
    for mode, selector in [('report','#submit'),('first','#f-go'),('done','#post-again'),('admin','[data-ptab="week"]')]:
        page.goto(BASE+'?demo='+mode+'&notour');page.locator(selector).wait_for(); page.wait_for_timeout(600); inspect(page)
        assert scan(page)==0, 'untranslated '+mode+' interface'
        page.screenshot(path=str(SHOTS / ('lang-'+mode+'.png')),full_page=True)
        if mode=='admin':
            for tab in ('agg','members','settings'):
                page.locator('[data-ptab="'+tab+'"]').click();page.wait_for_timeout(100); inspect(page)
                assert scan(page)==0, 'untranslated '+tab+' interface'
    page.goto(BASE+'?demo&notour'); page.locator('[data-tab="admin"]').wait_for(); page.locator('[data-tab="admin"]').click()
    page.locator('#sel-toggle').click(); assert scan(page)==0, 'untranslated project selection'
    page.goto(BASE+'?demo&notour'); page.locator('#install-link').wait_for(); page.locator('#install-link').click()
    page.locator('#go-platform').wait_for(); assert scan(page)==0, 'untranslated install instructions'
    page.goto(BASE+'?demo=report&notour'); page.locator('#submit').wait_for()
    for field in page.locator('[data-info]').all(): field.fill('Example')
    if page.locator('[data-add]').count():
        before = page.locator('[data-list]').count()
        page.locator('[data-add]').first.click()
        assert page.locator('[data-list]').count() == before + 1
    if page.locator('[data-tag]').count():
        tag = page.locator('[data-tag]').first
        old = tag.get_attribute('aria-pressed'); tag.click()
        assert tag.get_attribute('aria-pressed') != old
    page.locator('#submit').click(); page.locator('#post-again').wait_for()
    page.goto(BASE+'?demo&notour'); page.locator('#help').wait_for(); page.locator('#help').click()
    page.locator('#tour-title').wait_for(); assert scan(page)==0, 'untranslated guide'
    page.locator('.tour-next').click(); page.wait_for_timeout(500)
    assert scan(page)==0, 'untranslated guide step'
    assert not errors, 'JavaScript exception in demo flows'
    context.close();browser.close()
print('Browser language, persistence, demo flows, user data and mobile layout checks passed')
