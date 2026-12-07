"""Run from the repo root with Node 24, Chrome, Playwright and Leaflet 1.9.4."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os,subprocess,tempfile,json
dest=Path(os.environ.get('BATTLE_CHECK',tempfile.gettempdir()))/'lustday-qa'
dest.mkdir(exist_ok=True)
server=subprocess.Popen(['node','--disable-warning=MODULE_TYPELESS_PACKAGE_JSON','worker/tests/site.mjs'],stdout=subprocess.PIPE,text=True)
url=server.stdout.readline().strip()
errors=[]
try:
 with sync_playwright() as pw:
  opts={'executable_path':os.environ['CHROME']} if 'CHROME' in os.environ else {}
  browser=pw.chromium.launch(**opts)
  def session(who):
   p=browser.new_page(viewport={'width':1420,'height':860})
   p.on('pageerror',lambda e:errors.append(str(e)))
   p.on('console',lambda m:print(m.text[:110]) if m.type=='error' and 'resource' not in m.text else None)
   p.set_default_timeout(6500)
   storage=p.request.get(url+'/session?id='+who).json()
   p.add_init_script('localStorage.setItem("vpi.session",JSON.stringify('+json.dumps(storage)+'))')
   def router(route):
    link=route.request.url
    if link.startswith(url):route.continue_()
    elif 'leaflet.js' in link and 'LEAFLET' in os.environ:route.fulfill(path=os.environ['LEAFLET'],content_type='text/javascript')
    elif 'leaflet.js' in link:route.continue_()
    else:route.abort()
   p.route('**/*',router)
   p.on('dialog',lambda d:d.accept(d.default_value) if d.type=='prompt' else d.accept())
   p.goto(url);p.wait_for_timeout(440)
   return p
  def get(p,sel):return p.locator('dialog[open] '+sel)
  def click(p,k):get(p,'#'+k).click()
  def openroom(p):
   p.locator('.bar [data-invite-entry]').click()
   get(p,'[data-room]').first.click()
   get(p,'#map').wait_for()
  def shot(p,k):p.wait_for_timeout(280);p.screenshot(path=dest/(k+'.png'))
  def drag(p,dx,dy):
   pos=get(p,'#map').bounding_box()
   scale=min(pos['width']/144,pos['height']/90)
   x=pos['x']+pos['width']/2-5.7*scale;y=pos['y']+pos['height']/2-6*scale
   p.mouse.move(x,y);p.mouse.down();p.mouse.move(x+dx,y+dy,steps=10);p.mouse.up()
  a=session('admin')
  a.locator('.bar [data-invite-entry]').click();click(a,'new');get(a,'.fields button').first.wait_for()
  if os.environ.get('BATTLE_PILOT'):
   assert get(a,'.fields button').count()==1
   assert 'Угольные болота' in get(a,'.fields button').first.inner_text()
  shot(a,'atlas')
  get(a,'.fields button').first.click()
  shot(a,'room');get(a,'#member0').check();get(a,'#member1').check()
  get(a,'#force').select_option('a');click(a,'army');click(a,'troop0')
  assert get(a,'#troop0').is_disabled()
  assert get(a,'#amount1').input_value()=='40'
  assert 'Некромантия' in get(a,'#imported').inner_text()
  get(a,'#sources').get_by_text('Некромантия · 1').click()
  click(a,'troop1');assert 'Ушебти' in get(a,'#unitIcon').inner_text()
  click(a,'unitIcon');assert get(a,'[data-symbol]').count()==27
  shot(a,'icons');get(a,'[data-symbol=vampire]').click()
  assert 'Вампиры' in get(a,'#unitIcon').inner_text()
  click(a,'bestiary');assert get(a,'[data-symbol]').count()==9
  shot(a,'fauna');get(a,'[data-symbol=basilisk]').click()
  assert get(a,'#unitName').input_value()=='Василиск'
  get(a,'#force').select_option('b');click(a,'army')
  get(a,'#amount0').fill('100');click(a,'troop0')
  assert get(a,'#amount0').input_value()=='120'
  def add_army(owner,title):
   click(a,'newArmy')
   get(a,'#armyName').fill(title)
   get(a,'#armyOwner').select_option(owner)
   get(a,'#armyLord').fill('Граф')
   get(a,'.armyRow input').first.fill('Стража')
   click(a,'anotherRow')
   get(a,'.rowIcon').last.click()
   get(a,'[data-symbol=archers]').click()
   assert get(a,'.rowIcon').last.get_attribute('title')=='Лучники'
   get(a,'.armyRow input[type=number]').last.fill('44')
   click(a,'placeArmy');get(a,'#map').click(position={'x':260,'y':320})
   shot(a,'army')
   click(a,'putArmy')
   get(a,'#armyForm').wait_for(state='hidden')
  add_army('','Свободная армия')
  click(a,'keep');get(a,'#member0:checked').wait_for()
  assert 'Свободная армия' in get(a,'#units').text_content()
  assert 'Василиск' in get(a,'#units').text_content()
  get(a,'#units').locator('..').locator('summary').click()
  click(a,'unit1');assert 'Вампиры' in get(a,'#unitIcon').inner_text()
  c=session('c');assert not c.locator('[data-invite-entry]').count()
  click(a,'start');get(a,'#lock').wait_for()
  p=session('a');q=session('b');openroom(p);openroom(q)
  second=session('a');openroom(second)
  drag(p,205,85);get(p,'#orderText').fill('Проверка северной группы');click(p,'saveDraft')
  from playwright.sync_api import expect
  expect(get(second,'#orderText')).to_have_value('Проверка северной группы',timeout=11000)
  second.close()
  p.reload();openroom(p)
  assert get(p,'#orderText').input_value()=='Проверка северной группы'
  click(p,'submit');get(q,'#orderText').fill('Южная группа')
  assert not get(p,'#newArmy').count()
  add_army('b','Вторая армия')
  expect(get(q,'#units')).to_contain_text('Вторая армия',timeout=12000)
  assert get(q,'#orderText').input_value()=='Южная группа'
  expect(get(a,'#requests')).to_contain_text('Проверка северной группы')
  click(q,'submit')
  expect(get(q,'#sent')).to_have_text('Передан ведущему')
  shot(p,'order')
  click(a,'update');get(a,'#requests').get_by_text('Южная группа').wait_for()
  assert 'северной' not in get(q,'aside').inner_text()
  shot(a,'requests');click(a,'lock');click(a,'accept0')
  add_army('a','Новая армия')
  get(a,'#verdict').fill('Раунд завершён');click(a,'publish')
  get(p,'.verdict').wait_for(timeout=11000)
  assert get(p,'#orderText').input_value()==''
  assert 'Новая армия' in get(p,'#units').text_content()
  get(a,'summary').first.click();get(a,'#member0').uncheck();click(a,'grant')
  p.wait_for_selector('dialog[open]',state='detached',timeout=11000)
  assert not c.locator('[data-invite-entry]').count()
  q.set_viewport_size({'width':390,'height':844});shot(q,'mobile')
  get(a,'summary').last.click();click(a,'finish');get(a,'[data-room]').first.wait_for()
  q.wait_for_selector('dialog[open]',state='detached',timeout=11000)
  get(a,'.deleteRoom').click();click(a,'cancelDelete');get(a,'[data-room]').first.wait_for()
  get(a,'.deleteRoom').click();click(a,'confirmDelete')
  get(a,'[data-room]').first.wait_for(state='detached')
  assert not errors,errors
  print('OK: admin + two countries + outsider, import, draft reload, orders, publication, revoke, finish')
  browser.close()
except Exception:
 print(errors)
 for who,page in [('admin',locals().get('a')),('player',locals().get('p'))]:
  if page:
   try:shot(page,who+'-error')
   except Exception:pass
 raise
finally:server.terminate();server.wait()
