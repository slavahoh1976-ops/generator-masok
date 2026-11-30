// «Генератор масок» для Windows — оболочка Electron.
// Внутри — та же программа, что в браузере (web/index.html). Оболочка добавляет то, что браузер
// делает только с оговорками:
//   • список дисплеев и их подключение/отключение (см. preload.js — window.getScreenDetails);
//   • окно выхода без рамки, во весь экран на выбранном дисплее, без щелчка пользователя;
//   • когда дисплей появился снова — окно выхода возвращается на него (команда place от страницы).
"use strict";
const { app, BrowserWindow, Menu, screen, session, shell, ipcMain } = require("electron");
const path = require("path");

const APP_TITLE = "Генератор масок";
const INDEX = path.join(__dirname, "web", "index.html");
const PRELOAD = path.join(__dirname, "preload.js");
const ICON = path.join(__dirname, "build", "icon.png");
const MAC = process.platform === "darwin";

// одна копия программы: второй запуск поднимает уже открытое окно
if (!app.requestSingleInstanceLock()) { app.quit(); }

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

// окно точно на дисплее (координаты страницы — те же, что у Electron: логические пиксели Windows)
function displayAt(b) {
  return screen.getAllDisplays().find((d) => d.bounds.x === b.x && d.bounds.y === b.y && d.bounds.width === b.width && d.bounds.height === b.height) || null;
}
function placeOut(win, b) {
  if (!win || win.isDestroyed()) return;
  const d = displayAt(b) || screen.getDisplayMatching(b);
  if (MAC) {
    // Mac: «простой» полный экран — без отдельного рабочего стола (Space) и анимации; меню и Dock прячутся
    if (win.isSimpleFullScreen()) win.setSimpleFullScreen(false);
    win.setBounds(d.bounds);
    win.setSimpleFullScreen(true);
  } else {
    if (win.isFullScreen()) win.setFullScreen(false);
    win.setBounds(d.bounds);
    win.setFullScreen(true);
  }
  win.show();
}

function createMain() {
  main = new BrowserWindow({
    width: 1500, height: 950, minWidth: 900, minHeight: 600,
    backgroundColor: "#0f1419", title: APP_TITLE, icon: ICON, show: false,
    webPreferences: {
      preload: PRELOAD,
      // страница своя и лежит внутри программы; изоляция выключена, чтобы preload дал ей
      // «живой» список дисплеев (window.getScreenDetails), а окна выходов открывались как в браузере
      contextIsolation: false, nodeIntegration: false, sandbox: false, spellcheck: false,
      backgroundThrottling: false
    }
  });
  main.once("ready-to-show", () => { main.maximize(); main.show(); });
  main.on("page-title-updated", (e) => { e.preventDefault(); main.setTitle(APP_TITLE); });

  // окна выходов: window.open("", "maskgen_<id>", "popup,left,top,width,height")
  main.webContents.setWindowOpenHandler(({ url, frameName, features }) => {
    if (/^https?:/i.test(url)) { shell.openExternal(url); return { action: "deny" }; }
    if (!String(frameName || "").startsWith("maskgen_")) return { action: "deny" };
    const f = {};
    String(features || "").split(",").forEach((kv) => { const [k, v] = kv.split("="); if (k) f[k.trim()] = v === undefined ? true : +v; });
    const b = { x: f.left | 0, y: f.top | 0, width: f.width || 960, height: f.height || 540 };
    const onDisplay = !!displayAt(b);
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        x: b.x, y: b.y, width: b.width, height: b.height,
        frame: !onDisplay, fullscreen: onDisplay && !MAC, simpleFullscreen: onDisplay && MAC, autoHideMenuBar: true,
        backgroundColor: "#000000", icon: ICON, title: "Выход — " + APP_TITLE,
        webPreferences: { backgroundThrottling: false, spellcheck: false }
      }
    };
  });
  main.webContents.on("did-create-window", (win, d) => {
    const name = d.frameName;
    outs.set(name, win);
    win.setMenuBarVisibility(false);
    win.on("closed", () => { if (outs.get(name) === win) outs.delete(name); });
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
      await js("document.getElementById('openAll').click()");
      await new Promise((r) => setTimeout(r, 2500));
      out.outputWindows = outs.size;
      await js("document.getElementById('play').click()");
      await new Promise((r) => setTimeout(r, 5000));
      out.state = await js("document.getElementById('state').textContent");
      out.ok = out.boot === "ok" && out.outputWindows > 0;
    } catch (e) { out.error = String(e && e.stack || e); }
    done();
  });
}

ipcMain.on("mg-place", (e, name, b) => placeOut(outs.get(name), b));
ipcMain.handle("mg-displays", () => displaysForPage());

app.on("second-instance", () => { if (main) { if (main.isMinimized()) main.restore(); main.focus(); } });

app.whenReady().then(() => {
  // Windows — без меню; Mac — обычное меню программы (⌘Q, правка: копировать / вставить, окно)
  Menu.setApplicationMenu(MAC ? Menu.buildFromTemplate([
    { label: APP_TITLE, submenu: [{ role: "about", label: "О программе «" + APP_TITLE + "»" }, { type: "separator" }, { role: "hide", label: "Скрыть" }, { role: "hideOthers", label: "Скрыть остальные" }, { role: "unhide", label: "Показать все" }, { type: "separator" }, { role: "quit", label: "Завершить «" + APP_TITLE + "»" }] },
    { label: "Правка", submenu: [{ role: "undo", label: "Отменить" }, { role: "redo", label: "Повторить" }, { type: "separator" }, { role: "cut", label: "Вырезать" }, { role: "copy", label: "Копировать" }, { role: "paste", label: "Вставить" }, { role: "selectAll", label: "Выбрать всё" }] },
    { label: "Окно", submenu: [{ role: "minimize", label: "Свернуть" }, { role: "zoom", label: "Изменить масштаб" }, { role: "togglefullscreen", label: "Во весь экран" }] }
  ]) : null);
  // разрешения странице — своя программа: дисплеи, полный экран, буфер обмена
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(true));
  session.defaultSession.setPermissionCheckHandler(() => true);
  // «Сохранить в файл» без окна выбора — стандартное окно Windows «Сохранить как»
  session.defaultSession.on("will-download", (e, item) => { item.setSaveDialogOptions({ title: "Сохранить" }); });
  for (const ev of ["display-added", "display-removed", "display-metrics-changed"]) screen.on(ev, () => setTimeout(sendDisplays, 300));
  createMain();
});
app.on("window-all-closed", () => app.quit());
