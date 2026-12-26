// Plays a recorded fight into the page as its microphone and presses Next turn on time.
// node check.cjs <recording.wav> <fights.json> <fight name> [screenshot folder]
// The app must already be running (python app.py --no-browser).
const { chromium } = require('playwright'), fs = require('fs');
const [, , wav, fightsFile, name, shots] = process.argv;
(async () => {
  const fight = JSON.parse(fs.readFileSync(fightsFile)).find(f => f.name === name);
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}%noloop`, '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.on('pageerror', e => { console.log('PAGE ERROR', e.message); process.exitCode = 1; });
  await page.goto('http://127.0.0.1:' + (process.env.VOICE_TEST_PORT || 8765));
  await page.waitForSelector('#listen:not([disabled])', { timeout: 60000 });
  await page.click('summary');
  await page.fill('#party', fight.party.join(', ')); await page.fill('#enemies', fight.enemies.join(', ')); await page.click('#use');
  await page.click('summary');
  await page.waitForTimeout(6000);
  await page.click('#listen');
  const began = Date.now(), want = [];
  let shown = 0;
  const answer = async () => {
    const card = page.locator('.guess').first();
    if (!(await card.count())) return;
    const text = (await card.locator('p').first().textContent());
    // A DM takes a moment to read before pressing.
    if (answer.text !== text) { answer.text = text; answer.at = Date.now(); if (shots && shown++ < 3) await page.screenshot({ path: `${shots}/guess-${shown}.png` }); return; }
    if (Date.now() - answer.at < 900) return;
    const button = card.locator('button').first();
    console.log(((Date.now() - began) / 1000).toFixed(1), 's', text, '| pressed', await button.textContent());
    await button.click(); answer.text = null;
  };
  for (const item of fight.items) {
    if (item.hit) { if (item.fix) want.pop(); want.push(item.hit.filter(Boolean).join(' ')); }
    if (!item.turn) continue;
    while ((Date.now() - began) / 1000 < item.t) { await answer(); await page.waitForTimeout(150); }
    while ((await page.locator('#turns li.now b').textContent()) !== item.turn) await page.click('#next');
  }
  while ((Date.now() - began) / 1000 < fight.len + 1) { await answer(); await page.waitForTimeout(150); }
  console.log('said:', want.join(' / '));
  console.log('dealt:', (await page.locator('#log li').allTextContents()).reverse().join(' / '));
  await page.click('#all summary'); console.log(await page.locator('#everything').textContent());
  await page.click('#save'); await page.waitForFunction(() => /Saved/.test(document.querySelector('#notice').textContent));
  if (shots) await page.screenshot({ path: `${shots}/end.png` });
  // The keyboard: N moves on, and a stray Enter with no guess does nothing.
  const before = await page.locator('#turns li.now b').textContent();
  await page.locator('h1').click(); await page.keyboard.press('Enter'); await page.keyboard.press('n');
  console.log('N key:', before, '->', await page.locator('#turns li.now b').textContent(), '| microphones offered:', await page.locator('#mic option').count());
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
