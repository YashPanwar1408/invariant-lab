// Exercise the portable deliverable itself, with network access disabled.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
import { mkdir } from 'node:fs/promises';
const [file, screenshots] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: process.env.INVARIANTLAB_BROWSER || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome') });
try {
  const page = await browser.newPage({ viewport: {width: 1340,height: 960}, offline:true });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(pathToFileURL(resolve(file)).href);
  const runs = await page.locator('#catalog').evaluate(el => JSON.parse(el.textContent).runs);
  assert.equal(runs.length,2);
  const bad = runs.find(r=>r.status==='FAIL'), good=runs.find(r=>r.status==='PASS');
  assert.match(await page.locator('#source').textContent(),/Public examples|runs/);
  for(const status of ['FAIL','PASS','INCONCLUSIVE','ALL']) {
    await page.locator('#status').selectOption(status);
    assert.equal(await page.locator('#rows tbody tr').count(), status==='ALL'?2:status==='INCONCLUSIVE'?0:1);
  }
  await page.locator('#search').fill('local-incorrect');
  assert.equal(await page.locator('#rows tbody tr').count(),1);
  await page.locator('#status').selectOption('PASS');
  await page.getByText(/No matching runs/).waitFor();
  await page.getByRole('link',{name:'Rule quality'}).click();
  const opt = await page.locator('#suite option').filter({hasText:'Content ingestion'}).getAttribute('value');
  await page.locator('#suite').selectOption(opt);
  for(const cell of await page.locator('[data-cell]').all()) {
    const id=await cell.getAttribute('data-cell');
    await page.locator('[data-cell="'+id+'"]').focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('[data-cell="'+id+'"]').getAttribute('aria-pressed'),'true');
  }
  await page.getByRole('button',{name:'Retry double-counted, content.completed-once: Failed'}).click();
  if(screenshots){await mkdir(screenshots,{recursive:true}); await page.screenshot({path:join(screenshots,'quality.png'),fullPage:true});}
  await page.getByRole('link',{name:'Run inspector'}).click();
  await page.locator('#pick').selectOption(bad.id);
  await page.getByRole('button',{name:'Business rules',exact:true}).click();
  assert.equal(await page.locator('#evidence tbody tr').count(),bad.findings.length);
  await page.getByRole('button',{name:'Execution trace',exact:true}).click();
  await page.getByText(/No execution trace was supplied/).waitFor();
  await page.getByRole('button',{name:'Observations & provenance'}).click();
  await page.getByText('Application observations',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Minimal failure'}).click();
  await page.getByRole('paragraph').filter({hasText:/jobsCompleted=3; expected/}).waitFor();
  if(screenshots) await page.screenshot({path:join(screenshots,'minimal.png'),fullPage:true});
  await page.getByRole('button',{name:'Compare this run'}).click();
  await page.locator('#after').selectOption(good.id);
  assert.equal(await page.locator('.fact').first().locator('b').textContent(),'1');
  await page.locator('#before').selectOption(good.id);
  assert.equal(await page.locator('.fact').nth(1).locator('b').textContent(),'1');
  await page.getByRole('link',{name:'Run history'}).click();
  await page.locator('#search').fill('');
  await page.locator('#status').selectOption('ALL');
  assert.match(await page.locator('h1 + p').textContent(),/2 recorded runs.*1 scenario/);
  await page.setViewportSize({width:390,height:780});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2));
  assert.deepEqual(errors,[]);
  console.log('Offline file:// snapshot verified: two builds, filters, matrix, provenance, reduction and one resolved failure.');
} finally {await browser.close();}
