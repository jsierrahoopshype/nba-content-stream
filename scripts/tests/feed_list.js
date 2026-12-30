// The list of stories in a real browser at 390px: 20 show, the rest wait behind
// "Show 20 more of N", a source filter works on the whole list (stories that
// start hidden included), and Back returns to the same story.
//
//   node scripts/tests/feed_list.js      (needs Playwright)
const fs = require("fs");
const http = require("http");
const path = require("path");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, "..", "..");
const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json" };
let failed = 0;
function ok(name, pass, detail) {
  console.log((pass ? "ok    " : "FAIL  ") + name + (pass ? "" : "  " + JSON.stringify(detail)));
  if (!pass) failed++;
}

(async () => {
  const server = http.createServer((req, res) => {
    let rel = decodeURIComponent(req.url.split("?")[0]).replace(/^\/content-stream/, "");
    const file = path.join(ROOT, rel === "" || rel === "/" ? "index.html" : rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(fs.readFileSync(file));
  });
  await new Promise((done) => server.listen(0, done));
  const base = `http://localhost:${server.address().port}/content-stream/`;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.route(/^https:/, (r) => r.abort()); // the archive only, no live sources
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const list = () => page.evaluate(() => {
    const cards = [...document.querySelectorAll("#feed .card")];
    const shown = cards.filter((c) => !c.hidden);
    const top = shown.find((c) => c.getBoundingClientRect().bottom > 0);
    const btn = document.querySelector(".more-stories");
    return { all: cards.length, shown: shown.length, button: btn.hidden ? "" : btn.textContent, top: top && top.dataset.id,
      total: Number(document.querySelector("#summary strong").textContent), sources: [...new Set(shown.map((c) => c.dataset.source))] };
  });
  const ready = () => page.waitForFunction(() => document.querySelectorAll("#feed .card").length > 100);

  const items = JSON.parse(fs.readFileSync(path.join(ROOT, "data/index/feed.json"), "utf8")).items;
  await page.goto(base);
  await ready();
  await page.waitForTimeout(1500);
  let now = await list();
  ok("20 stories show, the next ones are in the page", now.shown === 20 && now.all === Math.min(500, now.total), now);
  ok("the button says how many there are", now.button === `Show 20 more of ${now.total.toLocaleString("en-US")}`, now);

  // a source whose first story starts below the first 20
  const late = [...new Set(items.map((i) => i.source))].map((s) => [s, items.findIndex((i) => i.source === s)])
    .sort((a, b) => b[1] - a[1])[0][0];
  await page.click(`.pill[data-kind="${late}"]`);
  now = await list();
  ok("the filter works on the whole list", now.total === items.filter((i) => i.source === late).length && now.sources.join() === late, [late, now]);
  await page.click('.pill[data-kind="google-news"]');
  await page.click(".more-stories");
  now = await list();
  ok("one tap shows 20 more", now.shown === Math.min(40, now.total), now);
  const tag = page.locator(".card:not([hidden]) a.tag").last();
  await tag.scrollIntoViewIfNeeded();
  const before = await list();
  await tag.click();
  await page.waitForURL(/(players|teams)\/.+\.html/);
  await ready().catch(() => {});
  await page.goBack();
  await ready();
  await page.waitForTimeout(1500);
  const after = await list();
  ok("Back: same source, same rows, same story", after.top === before.top && after.shown === before.shown && after.total === before.total, [before, after]);
  ok("no sideways scrolling", (await page.evaluate(() => document.documentElement.scrollWidth)) === 390);

  // Google News: the headline is not said twice
  const twice = await page.evaluate(() => [...document.querySelectorAll(".card-google-news")].filter((c) => {
    const e = c.querySelector(".excerpt");
    return e && e.textContent.startsWith(c.querySelector(".title").textContent.trim());
  }).length);
  ok("no Google News story repeats its headline", twice === 0, twice);

  // nothing scrolls sideways inside a page, and the hidden trending ones are one tap away
  const strips = () => page.evaluate(() => [...document.querySelectorAll("body *")]
    .filter((e) => e.scrollWidth > e.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(e).overflowX)).map((e) => e.className));
  const see = (sel) => page.evaluate((q) => [...document.querySelectorAll(q)].filter((e) => e.offsetParent).length, sel);
  for (const [at, sel] of [["", ".trend-card"], ["players/lebron-james.html", ".rail-pill"]]) {
    await page.goto("about:blank"); await page.goto(base + at); await ready();
    const all = await page.evaluate((q) => document.querySelectorAll(q).length, sel);
    const first = await see(sel);
    await page.click(".more-trending");
    ok(`${at || "home"}: 4 trending, one tap shows all ${all}`, first === 4 && all > 4 && (await see(sel)) === all, [first, all]);
    ok(`${at || "home"}: no strip scrolls sideways`, (await strips()).length === 0, await strips());
  }

  // the Players list: 50 rows, the filter reads all of them, Back returns to the place
  const people = JSON.parse(fs.readFileSync(path.join(ROOT, "data/index/manifest.json"), "utf8")).players;
  const rows = () => page.waitForSelector(".lb-row");
  await page.goto(base + "players.html"); await rows();
  const label = await page.textContent(".more-stories");
  ok("players: all in the page, 50 show, the button says how many", (await page.locator(".lb-row").count()) === people.length
    && (await see(".lb-row")) === 50 && label === `Show 50 more of ${people.length.toLocaleString("en-US")}`, label);
  await page.click(".more-stories");
  ok("players: one tap shows 50 more", (await see(".lb-row")) === 100, await see(".lb-row"));
  await page.locator(".lb-row").nth(80).scrollIntoViewIfNeeded();
  const y = await page.evaluate(() => scrollY);
  await page.locator(".lb-row").nth(80).click(); await page.waitForURL(/players\/.+\.html/); await page.goBack(); await rows();
  await page.waitForTimeout(500);
  ok("players: Back, same rows and place", (await see(".lb-row")) === 100 && Math.abs((await page.evaluate(() => scrollY)) - y) < 3, y);
  const lastOne = people[people.length - 1].name;
  await page.fill("#q", lastOne);
  ok("players: the filter finds one that starts hidden", (await page.locator(".lb-row:visible").allTextContents()).join().includes(lastOne), lastOne);
  await page.locator(".lb-row:visible").first().click(); await page.waitForURL(/players\/.+\.html/); await page.goBack(); await rows();
  await page.waitForTimeout(500);
  ok("players: Back keeps the filter", (await page.inputValue("#q")) === lastOne && (await see(".lb-row")) < 50, await page.inputValue("#q"));
  ok("no script errors", errors.length === 0, errors);
  await browser.close();
  server.close();
  process.exit(failed ? 1 : 0);
})();
