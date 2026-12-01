// Мост между программой (web/index.html) и Windows.
// window.getScreenDetails — как Window Management API в Chrome, но без запроса разрешения
// и с «живым» списком: подключили или отключили дисплей — список обновился и пришло событие screenschange.
// window.MG_NATIVE.place(имя окна, {x, y, width, height}) — окно выхода во весь экран на этом дисплее.
"use strict";
const { ipcRenderer } = require("electron");

const details = { screens: [], currentScreen: null, _h: [] };
details.addEventListener = (type, fn) => { if (type === "screenschange" && typeof fn === "function") details._h.push(fn); };
details.removeEventListener = (type, fn) => { details._h = details._h.filter((f) => f !== fn); };
function setList(list) {
  details.screens.length = 0;
  for (const s of list || []) details.screens.push(s);
  details.currentScreen = details.screens.find((s) => s.isPrimary) || details.screens[0] || null;
}
let ready = ipcRenderer.invoke("mg-displays").then(setList);
ipcRenderer.on("mg-displays", (e, list) => {
  setList(list);
  const ev = { type: "screenschange", target: details };
  for (const fn of details._h.slice()) try { fn(ev); } catch (x) { console.error(x); }
});

window.getScreenDetails = async () => { await ready; return details; };
window.MG_NATIVE = {
  platform: "windows",
  place: (name, b) => ipcRenderer.send("mg-place", String(name), { x: b.x | 0, y: b.y | 0, width: b.width | 0, height: b.height | 0 }),
  identify: () => ipcRenderer.send("mg-identify"),
  // 1.1.0: обновление
  updateKind: () => ipcRenderer.invoke("mg-update-kind"),
  update: (u) => ipcRenderer.invoke("mg-update", { url: String(u.url), name: String(u.name), kind: String(u.kind) }),
  onUpdateProgress: (fn) => { ipcRenderer.removeAllListeners("mg-update-progress"); ipcRenderer.on("mg-update-progress", (e, p) => fn(p)); }
};
// разрешение «Управление окнами» в оболочке есть всегда — программа найдёт дисплеи сама, без кнопки
if (navigator.permissions && navigator.permissions.query) {
  const q = navigator.permissions.query.bind(navigator.permissions);
  navigator.permissions.query = (d) => d && (d.name === "window-management" || d.name === "window-placement") ? Promise.resolve({ state: "granted", onchange: null }) : q(d);
}
