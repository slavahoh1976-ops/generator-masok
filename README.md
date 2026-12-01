# Генератор масок

Живая анимированная маска LED-экрана на выход 1:1 — в своей позиции на поле выхода. Выходы — как Advanced Output в Resolume: у выхода выбирается устройство (виртуальный, окно для проверки или дисплей). Дисплей выход занимает целиком — без рамки, поверх всего, разрешение от дисплея; один дисплей — один выход. Дисплей подключили — выход выводится сам, отключили — окно убирается. Ctrl+Shift+D (⌘+Shift+D) — выключить все выходы. Маски рисует движок «Срочного ТЗ» (LED Pixel Mask Generator).

Разделы: **Данные** (кабинеты, свои пиксели, размер в метрах, «Реальный пиксель» для сеток) · **Выходы** (стандартные разрешения, привязка к дисплею) · **Раскладка** · **Генерация**.

## Сайт

- Веб-версия (Chrome / Edge): https://slavahoh1976-ops.github.io/generator-masok/
- Скачать для Windows и Mac: https://slavahoh1976-ops.github.io/generator-masok/download/

## Скачать

Releases → последняя версия:

- `Generator-Masok-Setup-<версия>.exe` — установщик для Windows 10/11 (для текущего пользователя, без прав администратора)
- `Generator-Masok-Portable-<версия>.exe` — переносная версия, без установки
- `Generator-Masok-Mac-<версия>.dmg` — Mac: macOS 10.14 Mojave и новее, Intel и Apple Silicon (первый запуск — правый клик → «Открыть»); то же архивом — `.zip`
- `Generator-Masok-Web-<версия>.html` — версия для Chrome / Edge
- `Generator-Masok-<версия>-all.zip` — всё вместе и исходники

## Устройство

- `index.html` — программа целиком (один файл, работает и в браузере)
- `VERSION` — номер версии
- `download/index.html` — страница «Скачать» (кнопки сами ведут на последний выпуск)
- `desktop/electron/` — оболочка Windows и Mac (Electron): окна выходов без рамки во весь экран на нужном дисплее, отслеживание подключения дисплеев. Windows — Electron 33; Mac — Electron 26, последний, что работает на macOS 10.14 Mojave
- `.github/workflows/build.yml` — автосборка Windows и Mac: самотест на каждой платформе, публикация одним выпуском в Releases

Сборка запускается сама при изменении `index.html`, `VERSION` или оболочки; вручную — Actions → Windows → Run workflow.

© 2026 Khokhryakov Viatcheslav, Nikonov Konstantin
