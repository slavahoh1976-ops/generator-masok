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

// ---- 1.2.0: NDI (Windows) и Spout (Windows). Модули лежат в native/ рядом с программой; нет модуля — функция недоступна,
// программа работает дальше. Кадр — RGBA из canvas программы, без копирования.
const path = require("path");
const ST = { ndi: null, spout: null, ndiErr: "", spoutErr: "", senders: new Map(), seq: 0 };
function loadSpout() {
  if (ST.spout || ST.spoutErr) return ST.spout;
  if (process.platform !== "win32") { ST.spoutErr = "Spout есть только в Windows"; return null; }
  try { ST.spout = require(path.join(__dirname, "native", "mgspout.node")); } catch (e) { ST.spoutErr = "модуль Spout не загрузился: " + (e && e.message || e); }
  return ST.spout;
}
function loadNdi() {
  if (ST.ndi || ST.ndiErr) return ST.ndi;
  try { ST.ndi = require(path.join(__dirname, "native", "ndi", "index.js")); } catch (e) { ST.ndiErr = process.platform === "win32" ? "модуль NDI не загрузился: " + (e && e.message || e) : "NDI пока есть только в версии для Windows"; }
  return ST.ndi;
}
const STREAM = {
  caps: () => { loadSpout(); loadNdi(); return { ndi: !!ST.ndi, spout: !!ST.spout, ndiErr: ST.ndiErr, spoutErr: ST.spoutErr }; },
  // открыть поток: kind — "ndi" | "spout"; вернёт номер
  async open(kind, name) {
    const id = ++ST.seq, s = { kind, name, busy: false, frames: 0, err: "", h: null };
    if (kind === "spout") { const M = loadSpout(); if (!M) throw new Error(ST.spoutErr); s.h = M.create(name); }
    else { const M = loadNdi(); if (!M) throw new Error(ST.ndiErr); s.h = await M.send({ name, clockVideo: false, clockAudio: false }); }
    ST.senders.set(id, s);
    return id;
  },
  // отправить кадр RGBA; пока прошлый кадр NDI не ушёл — кадр пропускается (без очереди и задержки).
  // 1.9.6: NDI — как RGBX (без прозрачности): маска непрозрачная, а прозрачность NDI кодирует отдельно — лишняя работа
  send(id, px, w, h, fps) {
    const s = ST.senders.get(id);
    if (!s || !s.h) return false;
    try {
      if (s.kind === "spout") { if (ST.spout.send(s.h, px, w, h)) s.frames++; return true; }
      if (s.busy) return false;
      s.busy = true;
      const M = ST.ndi;
      s.h.video({ xres: w, yres: h, frameRateN: Math.round((fps || 50) * 1000), frameRateD: 1000, fourCC: M.FOURCC_RGBX !== undefined ? M.FOURCC_RGBX : M.FOURCC_RGBA, pictureAspectRatio: w / h,
        frameFormatType: M.FORMAT_TYPE_PROGRESSIVE, lineStrideBytes: w * 4, data: Buffer.from(px.buffer, px.byteOffset, px.byteLength) })
        .then(() => { s.frames++; s.busy = false; }, (e) => { s.err = String(e && e.message || e); s.busy = false; });
      return true;
    } catch (e) { s.err = String(e && e.message || e); s.busy = false; return false; }
  },
  close(id) {
    const s = ST.senders.get(id); if (!s) return;
    ST.senders.delete(id);
    try { if (s.kind === "spout") ST.spout.release(s.h); else if (s.h && s.h.destroy) s.h.destroy(); } catch (e) { /* уже закрыт */ }
  },
  // состояние: кадров отправлено, получателей NDI, ошибка
  stats(id) {
    const s = ST.senders.get(id); if (!s) return null;
    let conn = -1; try { if (s.kind === "ndi" && s.h && s.h.connections) conn = s.h.connections(); } catch (e) { /* нет */ }
    return { kind: s.kind, name: s.name, frames: s.frames, conn, err: s.err };
  },
  all: () => [...ST.senders.keys()].map((id) => Object.assign({ id }, STREAM.stats(id)))
};
window.MG_NATIVE = {
  platform: process.platform === "darwin" ? "mac" : "windows",
  place: (name, b) => ipcRenderer.send("mg-place", String(name), { x: b.x | 0, y: b.y | 0, width: b.width | 0, height: b.height | 0 }),
  identify: () => ipcRenderer.send("mg-identify"),
  // 1.2.0: NDI и Spout — видеопотоки выходов для Resolume и других программ
  stream: STREAM,
  // 1.1.0: обновление
  updateKind: () => ipcRenderer.invoke("mg-update-kind"),
  update: (u) => ipcRenderer.invoke("mg-update", { url: String(u.url), name: String(u.name), kind: String(u.kind), sha256: String(u.sha256 || "") }),
  onUpdateProgress: (fn) => { ipcRenderer.removeAllListeners("mg-update-progress"); ipcRenderer.on("mg-update-progress", (e, p) => fn(p)); }
};
// разрешение «Управление окнами» в оболочке есть всегда — программа найдёт дисплеи сама, без кнопки
if (navigator.permissions && navigator.permissions.query) {
  const q = navigator.permissions.query.bind(navigator.permissions);
  navigator.permissions.query = (d) => d && (d.name === "window-management" || d.name === "window-placement") ? Promise.resolve({ state: "granted", onchange: null }) : q(d);
}
