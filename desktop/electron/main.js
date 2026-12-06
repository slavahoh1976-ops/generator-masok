// «Генератор масок» для Windows — оболочка Electron.
// Внутри — та же программа, что в браузере (web/index.html). Оболочка добавляет то, что браузер
// делает только с оговорками:
//   • список дисплеев и их подключение/отключение (см. preload.js — window.getScreenDetails);
//   • окно выхода без рамки, во весь экран на выбранном дисплее, без щелчка пользователя;
//   • когда дисплей появился снова — окно выхода возвращается на него (команда place от страницы).
"use strict";
const { app, BrowserWindow, Menu, screen, session, shell, ipcMain, net } = require("electron");
const path = require("path");

const APP_TITLE = "Генератор масок";
const INDEX = path.join(__dirname, "web", "index.html");
const PRELOAD = path.join(__dirname, "preload.js");
const ICON = path.join(__dirname, "build", "icon.png");
const MAC = process.platform === "darwin";

// одна копия программы: второй запуск поднимает уже открытое окно (1.9.6: и сам ничего не открывает — раньше мелькало окно)
const FIRST = app.requestSingleInstanceLock();
if (!FIRST) app.quit();

let main = null;
const outs = new Map(); // имя окна выхода (maskgen_…) → BrowserWindow

function displaysForPage() {
  const prim = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d, i) => ({
    id: String(d.id),
    label: d.label || "Дисплей " + (i + 1),
    left: d.bounds.x, top: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
    availLeft: d.workArea.x, availTop: d.workArea.y, availWidth: d.workArea.width, availHeight: d.workArea.height,
    devicePixelRatio: d.scaleFactor || 1,
    isPrimary: d.id === prim,
    isInternal: !!d.internal
  }));
}
function sendDisplays() {
  if (main && !main.isDestroyed()) main.webContents.send("mg-displays", displaysForPage());
}

// окно точно на дисплее (координаты страницы — те же, что у Electron: логические пиксели системы)
function displayAt(b) {
  return screen.getAllDisplays().find((d) => d.bounds.x === b.x && d.bounds.y === b.y && d.bounds.width === b.width && d.bounds.height === b.height) || null;
}
// ВЫВОД НА ДИСПЛЕЙ, как у Resolume: окно без рамки ровно по границам дисплея, поверх всего (панели задач, меню Mac),
// не в панели задач и не в Alt+Tab, фокус не забирает. Системный «полный экран» не нужен — он и давал «просто окно».
const onDisp = new Map(); // окно выхода → id дисплея, на котором оно стоит
function placeOut(win, b) {
  if (!win || win.isDestroyed()) return;
  const d = displayAt(b) || screen.getDisplayMatching(b);
  if (win.isFullScreen()) win.setFullScreen(false);
  if (MAC && win.isSimpleFullScreen()) win.setSimpleFullScreen(false);
  win.setAlwaysOnTop(true, "screen-saver");
  if (MAC) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setBounds(d.bounds, false);
  onDisp.set(win, d.id);
  if (!win.isVisible()) win.showInactive();
  // Windows иногда подправляет окно при показе — ставим ещё раз
  setTimeout(() => { if (!win.isDestroyed()) win.setBounds(d.bounds, false); }, 150);
}
// дисплей отключили — его окно убираем сразу (иначе система «уронит» его на главный экран поверх программы)
function hideLost() {
  const ids = new Set(screen.getAllDisplays().map((d) => d.id));
  for (const [win, id] of onDisp) {
    if (win.isDestroyed()) { onDisp.delete(win); continue; }
    if (!ids.has(id)) { win.hide(); onDisp.delete(win); }
  }
}
// «Показать номера дисплеев»: крупный номер и имя на каждом дисплее на 3 секунды
function identify() {
  const prim = screen.getPrimaryDisplay().id;
  screen.getAllDisplays().forEach((d, i) => {
    const w = new BrowserWindow({ ...d.bounds, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, focusable: false, hasShadow: false, resizable: false, show: false, enableLargerThanScreen: true });
    w.setAlwaysOnTop(true, "screen-saver");
    w.setIgnoreMouseEvents(true);
    const txt = String(i + 1), sub = (d.label || "Дисплей") + " · " + Math.round(d.bounds.width * d.scaleFactor) + "×" + Math.round(d.bounds.height * d.scaleFactor) + (d.id === prim ? " · здесь программа" : "");
    const html = '<html><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.35);font-family:system-ui,sans-serif"><div style="text-align:center;color:#fff;text-shadow:0 0 30px #000"><div style="font-size:38vh;font-weight:900;line-height:1">' + txt + '</div><div style="font-size:4vh;font-weight:700;background:#0f5ef0;padding:.4em .9em;border-radius:.6em;display:inline-block">' + sub.replace(/</g, "&lt;") + "</div></div></body></html>";
    w.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
    w.once("ready-to-show", () => { w.setBounds(d.bounds, false); w.showInactive(); });
    setTimeout(() => { if (!w.isDestroyed()) w.close(); }, 3000);
  });
}

// 1.1.0: под рабочий стол — окно по рабочей области экрана (без панели задач), масштаб интерфейса — по её ширине:
// маленький рабочий стол — мельче, чтобы влезло; большой без системного масштаба (4K на 100 %) — крупнее
function fitZoom(win) {
  if (!win || win.isDestroyed()) return;
  const wa = screen.getDisplayMatching(win.getBounds()).workArea, w = wa.width;
  let z = 1;
  if (w < 1280) z = Math.max(0.75, w / 1280);
  else if (w > 2400) z = Math.min(1.6, w / 1920);
  z = Math.round(z * 20) / 20;
  if (Math.abs(win.webContents.getZoomFactor() - z) > 0.001) win.webContents.setZoomFactor(z);
}
function createMain() {
  const wa = screen.getPrimaryDisplay().workArea;
  main = new BrowserWindow({
    x: wa.x, y: wa.y, width: Math.min(wa.width, 1600), height: Math.min(wa.height, 1000), minWidth: Math.min(900, wa.width), minHeight: Math.min(560, wa.height),
    backgroundColor: "#0f1419", title: APP_TITLE, icon: ICON, show: false,
    webPreferences: {
      preload: PRELOAD,
      // страница своя и лежит внутри программы; изоляция выключена, чтобы preload дал ей
      // «живой» список дисплеев (window.getScreenDetails), а окна выходов открывались как в браузере
      contextIsolation: false, nodeIntegration: false, sandbox: false, spellcheck: false,
      backgroundThrottling: false
    }
  });
  main.once("ready-to-show", () => { main.maximize(); fitZoom(main); main.show(); });
  main.on("moved", () => fitZoom(main));
  main.webContents.on("did-finish-load", () => fitZoom(main));
  main.on("page-title-updated", (e) => { e.preventDefault(); main.setTitle(APP_TITLE); });

  // окна выходов: window.open("", "maskgen_d_<id>" — на дисплей | "maskgen_w_<id>" — окно для проверки, "popup,left,top,width,height")
  main.webContents.setWindowOpenHandler(({ url, frameName, features }) => {
    if (/^https?:/i.test(url)) { shell.openExternal(url); return { action: "deny" }; }
    const name = String(frameName || "");
    if (!name.startsWith("maskgen_")) return { action: "deny" };
    const f = {};
    String(features || "").split(",").forEach((kv) => { const [k, v] = kv.split("="); if (k) f[k.trim()] = v === undefined ? true : +v; });
    const b = { x: f.left | 0, y: f.top | 0, width: f.width || 960, height: f.height || 540 };
    const web = { backgroundThrottling: false, spellcheck: false };
    if (name.startsWith("maskgen_d_")) {
      // на дисплей: без рамки, скрыто — покажет placeOut, когда поставит ровно на дисплей
      return { action: "allow", overrideBrowserWindowOptions: {
        x: b.x, y: b.y, width: b.width, height: b.height, show: false, frame: false, resizable: false, movable: false,
        minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, focusable: false, hasShadow: false,
        enableLargerThanScreen: true, alwaysOnTop: true, backgroundColor: "#000000", title: "Выход — " + APP_TITLE, webPreferences: web } };
    }
    return { action: "allow", overrideBrowserWindowOptions: {
      x: b.x || undefined, y: b.y || undefined, width: b.width, height: b.height, frame: true, autoHideMenuBar: true,
      backgroundColor: "#000000", icon: ICON, title: "Выход — " + APP_TITLE, webPreferences: web } };
  });
  main.webContents.on("did-create-window", (win, d) => {
    const name = d.frameName;
    outs.set(name, win);
    win.setMenuBarVisibility(false);
    win.on("closed", () => { if (outs.get(name) === win) outs.delete(name); onDisp.delete(win); });
  });

  main.on("closed", () => {
    for (const w of outs.values()) try { if (!w.isDestroyed()) w.close(); } catch (e) { /* уже закрыто */ }
    main = null;
    app.quit();
  });
  main.loadFile(INDEX);
  if (process.env.MG_SELFTEST) selftest(process.env.MG_SELFTEST);
}

// самопроверка для автосборки: MG_SELFTEST=<папка> — программа загружается, открывает выход и пишет отчёт
function selftest(dir) {
  const fs = require("fs");
  const out = { ok: false, steps: [] };
  const done = () => { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "selftest.json"), JSON.stringify(out, null, 1)); } catch (e) { /* нет папки */ } app.exit(out.ok ? 0 : 1); };
  setTimeout(() => { out.steps.push("timeout"); done(); }, 150000);
  main.webContents.once("did-finish-load", async () => {
    const js = (code) => main.webContents.executeJavaScript(code, true);
    try {
      for (let i = 0; i < 240; i++) { if (await js("!!document.getElementById('boot').hidden")) break; await new Promise((r) => setTimeout(r, 500)); }
      out.boot = await js("document.getElementById('boot').hidden ? 'ok' : document.getElementById('boot').textContent");
      out.footer = await js("document.querySelector('footer').textContent");
      out.displays = displaysForPage().map((d) => d.label + " " + d.width + "x" + d.height + " @" + d.devicePixelRatio);
      out.masks = await js("[...document.querySelectorAll('#thumbs figcaption')].map(x => x.textContent)");
      // вывод на дисплей, как у Resolume: устройство «Дисплей 1» → окно без рамки ровно по дисплею, поверх всего
      await js("(() => { const t = document.querySelector('nav [data-tab=outs]'); if (t) t.click(); })()");
      await new Promise((r) => setTimeout(r, 500));
      await js("(() => { const s = document.querySelector('#tOuts tbody tr select'); s.value = 's0'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
      await new Promise((r) => setTimeout(r, 2500));
      const d0 = screen.getAllDisplays()[0];
      const w = [...outs.entries()].find(([n, x]) => n.startsWith("maskgen_d_") && !x.isDestroyed());
      out.display = w ? { visible: w[1].isVisible(), bounds: w[1].getBounds(), displayBounds: d0.bounds, onTop: w[1].isAlwaysOnTop(), frameless: true } : null;
      out.outputOnDisplay = !!(w && w[1].isVisible() && JSON.stringify(w[1].getBounds()) === JSON.stringify(d0.bounds) && w[1].isAlwaysOnTop());
      out.outState = await js("document.querySelector('#tOuts tbody tr td:nth-child(5)').textContent");
      out.outputWindows = outs.size;
      await js("document.getElementById('play').click()");
      await new Promise((r) => setTimeout(r, 5000));
      out.state = await js("document.getElementById('state').textContent");
      await js("document.getElementById('allOff').click()");
      await new Promise((r) => setTimeout(r, 1000));
      out.afterAllOff = [...outs.values()].filter((x) => !x.isDestroyed() && x.isVisible()).length;
      // 1.2.0: NDI и Spout — включить у первого выхода, запустить и посмотреть, что кадры уходят
      out.streamCaps = await js("window.MG_NATIVE.stream ? window.MG_NATIVE.stream.caps() : null");
      await js("(() => { const tr = document.querySelector('#tOuts tbody tr'); const on = tr.querySelector('.onoff'); if (on && !on.classList.contains('on')) on.click(); })()");
      await new Promise((r) => setTimeout(r, 800));
      // 1.8.0: NDI и Spout — отдельные выходы: добавить два выхода и выбрать им устройство NDI и Spout
      for (const dev of ["ndi", "spout"]) {
        await js("document.getElementById('addOut').click()");
        await new Promise((r) => setTimeout(r, 500));
        await js("(() => { const rows = document.querySelectorAll('#tOuts tbody tr'), s = rows[rows.length - 1].querySelectorAll('select')[0]; s.value = '" + dev + "'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
        await new Promise((r) => setTimeout(r, 700));
      }
      await new Promise((r) => setTimeout(r, 1500));
      await js("(() => { const p = document.getElementById('play'); if (p.classList.contains('go')) p.click(); })()");
      await new Promise((r) => setTimeout(r, 6000));
      out.streams = await js("window.MG_NATIVE.stream ? window.MG_NATIVE.stream.all() : null");
      out.streamState = await js("[...document.querySelectorAll('[data-st]')].map((x) => x.textContent).join(' | ')");
      out.state2 = await js("document.getElementById('state').textContent");
      await js("document.getElementById('play').click()");
      out.updateKind = updateKind();
      out.version = await js("document.getElementById('mgVer').textContent");
      // 1.9.5: на Windows NDI и Spout обязаны отправить кадры — иначе сборка не годится
      const C = out.streamCaps || {}, L = Array.isArray(out.streams) ? out.streams : [];
      out.streamsOk = process.platform !== "win32" || (!C.ndi || L.some((x) => x.kind === "ndi" && x.frames > 0)) && (!C.spout || L.some((x) => x.kind === "spout" && x.frames > 0));
      out.ok = out.boot === "ok" && out.outputOnDisplay && out.afterAllOff === 0 && out.streamsOk;
    } catch (e) { out.error = String(e && e.stack || e); }
    done();
  });
}

ipcMain.on("mg-place", (e, name, b) => placeOut(outs.get(name), b));
ipcMain.on("mg-identify", () => identify());

// ---- 1.1.0: ОБНОВЛЕНИЕ. Windows (установленная) — тихо ставит новый установщик поверх и перезапускается;
// без установки — новая версия рядом со старой и запускается.
// 1.5.2 (как в «Срочном ТЗ»): Mac — ZIP: распаковка, замена программы на месте и перезапуск; файл сверяется по SHA-256.
// Не получилось заменить (нет прав на папку, запуск с DMG) — новая программа открывается в Finder.
const updateKind = () => MAC ? "mac" : process.env.PORTABLE_EXECUTABLE_DIR ? "portable" : "setup";
ipcMain.handle("mg-update-kind", () => updateKind());
// 1.6.2: скачивание выпуска с GitHub. Ссылка выпуска переадресует (302) на подписанную ссылку хранилища GitHub —
// туда нельзя слать куки и лишние заголовки (ответ 400). Поэтому сначала — модуль https Node (без куки, переадресации
// вручную, имя программы в User-Agent), не вышло — сетевой модуль Electron без куки (он знает прокси системы).
function dlNode(url, tmp, onProg, hops) {
  const https = require("https"), fs = require("fs");
  return new Promise((res, rej) => {
    const rq = https.get(url, { headers: { "User-Agent": "Generator-Masok/" + app.getVersion(), Accept: "application/octet-stream" }, timeout: 30000 }, (r) => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
        r.resume();
        if ((hops || 0) > 6) return rej(new Error("слишком много переадресаций"));
        return dlNode(new URL(r.headers.location, url).toString(), tmp, onProg, (hops || 0) + 1).then(res, rej);
      }
      if (r.statusCode !== 200) { r.resume(); return rej(new Error("ответ сервера " + r.statusCode + " (" + new URL(url).host + ")")); }
      const total = +r.headers["content-length"] || 0, out = fs.createWriteStream(tmp);
      let got = 0, last = 0;
      r.on("data", (d) => { got += d.length; const now = Date.now(); if (onProg && now - last > 200) { last = now; onProg(total ? got / total : -1); } });
      r.on("error", rej); out.on("error", rej);
      out.on("finish", () => (total && got !== total ? rej(new Error("файл скачался не целиком")) : res(got)));
      r.pipe(out);
    });
    rq.on("timeout", () => rq.destroy(new Error("нет ответа от сервера")));
    rq.on("error", rej);
  });
}
async function dlElectron(url, tmp, onProg) {
  const fs = require("fs");
  const r = await net.fetch(url, { redirect: "follow", credentials: "omit", headers: { "User-Agent": "Generator-Masok/" + app.getVersion() } });
  if (!r.ok) throw new Error("ответ сервера " + r.status);
  const total = +r.headers.get("content-length") || 0, out = fs.createWriteStream(tmp), rd = r.body.getReader();
  let got = 0, last = 0;
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    if (!out.write(Buffer.from(value))) await new Promise((res) => out.once("drain", res));
    got += value.length;
    const now = Date.now();
    if (onProg && now - last > 200) { last = now; onProg(total ? got / total : -1); }
  }
  await new Promise((res, rej) => out.end((e) => (e ? rej(e) : res())));
  if (total && got !== total) throw new Error("файл скачался не целиком");
}
async function download(url, dest, onProg) {
  const fs = require("fs"), tmp = dest + ".part";
  let e1 = null;
  try { await dlNode(url, tmp, onProg); }
  catch (e) {
    e1 = e;
    try { await dlElectron(url, tmp, onProg); }
    catch (e2) { try { fs.unlinkSync(tmp); } catch (x) { /* нет файла */ } throw new Error("не скачалось: " + (e1.message || e1) + "; вторая попытка: " + (e2.message || e2)); }
  }
  fs.renameSync(tmp, dest);
  if (onProg) onProg(1);
  return dest;
}
function sha256File(f) {
  return new Promise((res, rej) => { const h = require("crypto").createHash("sha256"), s = require("fs").createReadStream(f); s.on("data", (d) => h.update(d)); s.on("end", () => res(h.digest("hex"))); s.on("error", rej); });
}
async function checkSha(f, want) {
  if (!/^[0-9a-f]{64}$/i.test(want || "")) return;
  const got = await sha256File(f);
  if (got.toLowerCase() !== want.toLowerCase()) { try { require("fs").unlinkSync(f); } catch (x) { /* уже нет */ } throw new Error("файл повреждён при скачивании (не сошлась контрольная сумма) — попробуйте ещё раз"); }
}
// Mac: программа сейчас — …/Генератор масок.app; новая из ZIP встаёт на её место после выхода, затем запускается
async function macInstallZip(zip) {
  const fs = require("fs"), os = require("os"), { execFile, spawn } = require("child_process");
  const run = (cmd, args) => new Promise((res, rej) => execFile(cmd, args, (err, so, se) => (err ? rej(new Error(String(se || err.message).trim())) : res(so))));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-upd-"));
  await run("/usr/bin/ditto", ["-x", "-k", zip, dir]);
  const neu = fs.readdirSync(dir).filter((n) => n.endsWith(".app")).map((n) => path.join(dir, n))[0];
  if (!neu) throw new Error("в архиве нет программы");
  const cur = path.resolve(app.getPath("exe"), "..", "..", "..");
  let canWrite = /\.app$/.test(cur) && !cur.startsWith("/Volumes/");
  try { fs.accessSync(path.dirname(cur), fs.constants.W_OK); fs.accessSync(cur, fs.constants.W_OK); } catch (x) { canWrite = false; }
  if (!canWrite) { shell.showItemInFolder(neu); return "mac-manual"; }
  const q = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
  const sh = path.join(dir, "install.sh");
  fs.writeFileSync(sh, [
    "#!/bin/sh",
    "while kill -0 " + process.pid + " 2>/dev/null; do sleep 0.3; done",
    "rm -rf " + q(cur + ".old"),
    "mv " + q(cur) + " " + q(cur + ".old") + " && /usr/bin/ditto " + q(neu) + " " + q(cur) + " && rm -rf " + q(cur + ".old") + " || { rm -rf " + q(cur) + "; mv " + q(cur + ".old") + " " + q(cur) + "; }",
    "/usr/bin/xattr -dr com.apple.quarantine " + q(cur) + " 2>/dev/null",
    "/usr/bin/open " + q(cur),
    "rm -rf " + q(dir)
  ].join("\n") + "\n", { mode: 0o755 });
  spawn("/bin/sh", [sh], { detached: true, stdio: "ignore" }).unref();
  setTimeout(() => app.quit(), 400);
  return "mac";
}
ipcMain.handle("mg-update", async (e, u) => {
  const { spawn } = require("child_process"), os = require("os");
  const name = String(u && u.name || "").replace(/[\\/:*?"<>|]/g, "_"), url = String(u && u.url || "");
  if (!/^https:\/\/github\.com\/slavahoh1976-ops\/generator-masok\/releases\/download\//.test(url) || !name) throw new Error("неверная ссылка обновления");
  const prog = (p) => { try { e.sender.send("mg-update-progress", p); } catch (x) { /* окно закрыто */ } };
  const kind = updateKind();
  if (kind === "mac") {
    if (/\.zip$/i.test(name)) {
      const f = await download(url, path.join(os.tmpdir(), name), prog);
      await checkSha(f, u.sha256);
      return macInstallZip(f);
    }
    const f = await download(url, path.join(app.getPath("downloads"), name), prog);
    await checkSha(f, u.sha256);
    await shell.openPath(f);
    return "mac-dmg";
  }
  if (kind === "portable") {
    const f = await download(url, path.join(process.env.PORTABLE_EXECUTABLE_DIR, name), prog);
    await checkSha(f, u.sha256);
    spawn(f, [], { detached: true, stdio: "ignore" }).unref();
    setTimeout(() => app.quit(), 500);
    return "portable";
  }
  // установленная: тихая установка поверх (в ту же папку), после неё программа запускается сама
  const f = await download(url, path.join(os.tmpdir(), name), prog);
  await checkSha(f, u.sha256);
  spawn(f, ["/S", "--updated", "--force-run"], { detached: true, stdio: "ignore" }).unref();
  setTimeout(() => app.quit(), 500);
  return "setup";
});
ipcMain.handle("mg-displays", () => displaysForPage());

app.on("second-instance", () => { if (main) { if (main.isMinimized()) main.restore(); main.focus(); } });

app.whenReady().then(() => {
  if (!FIRST) return;
  // Windows — без меню; Mac — обычное меню программы (⌘Q, правка: копировать / вставить, окно)
  // 1.5.1: «Отменить / Повторить» — шаги программы (50); в поле ввода — обычная отмена текста
  const mgUndo = (w, d) => { const wc = w && w.webContents; if (!wc) return; wc.executeJavaScript("window.MG_UNDO ? window.MG_UNDO(" + d + ") : false").then((ok) => { if (!ok) (d < 0 ? wc.undo() : wc.redo()); }).catch(() => (d < 0 ? wc.undo() : wc.redo())); };
  Menu.setApplicationMenu(MAC ? Menu.buildFromTemplate([
    { label: APP_TITLE, submenu: [{ role: "about", label: "О программе «" + APP_TITLE + "»" }, { type: "separator" }, { role: "hide", label: "Скрыть" }, { role: "hideOthers", label: "Скрыть остальные" }, { role: "unhide", label: "Показать все" }, { type: "separator" }, { role: "quit", label: "Завершить «" + APP_TITLE + "»" }] },
    { label: "Правка", submenu: [{ label: "Отменить", accelerator: "CmdOrCtrl+Z", click: (mi, w) => mgUndo(w, -1) }, { label: "Повторить", accelerator: "Shift+CmdOrCtrl+Z", click: (mi, w) => mgUndo(w, 1) }, { type: "separator" }, { role: "cut", label: "Вырезать" }, { role: "copy", label: "Копировать" }, { role: "paste", label: "Вставить" }, { role: "selectAll", label: "Выбрать всё" }] },
    { label: "Окно", submenu: [{ role: "minimize", label: "Свернуть" }, { role: "zoom", label: "Изменить масштаб" }, { role: "togglefullscreen", label: "Во весь экран" }] }
  ]) : null);
  // разрешения странице — своя программа: дисплеи, полный экран, буфер обмена
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(true));
  session.defaultSession.setPermissionCheckHandler(() => true);
  // «Сохранить в файл» без окна выбора — стандартное окно Windows «Сохранить как»
  session.defaultSession.on("will-download", (e, item) => { item.setSaveDialogOptions({ title: "Сохранить" }); });
  screen.on("display-removed", () => { hideLost(); setTimeout(sendDisplays, 300); });
  for (const ev of ["display-added", "display-metrics-changed"]) screen.on(ev, () => setTimeout(() => { sendDisplays(); fitZoom(main); }, 300));
  createMain();
});
app.on("window-all-closed", () => app.quit());
