#!/usr/bin/env python3
"""Генерации «Генератора масок» = генерации «Срочного ТЗ», всегда одни и те же.

Хозяин генераций — «Срочное ТЗ» (репозиторий slavahoh1976-ops/-tz), файлы
src/web-src/js/app/20c-test-video.js … 20e-*.js (всё, что по имени между «20c» и «21»).
Здесь, в index.html, этот код стоит между метками ГЕНЕРАЦИИ … НАЧАЛО / КОНЕЦ — руками его
не править: скрипт заменяет блок целиком, склеивая файлы так же, как сборка ТЗ (build_web.py).

  python3 tools/sync-gens.py ПАПКА_ТЗ           — вставить генерации из ТЗ
  python3 tools/sync-gens.py ПАПКА_ТЗ --check   — только проверить (код 1, если различаются)

ПАПКА_ТЗ — корень клона «Срочного ТЗ» (в нём src/VERSION и src/web-src/js/app/).
Сборка генератора на GitHub делает это сама перед каждым выпуском.
"""
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HTML = os.path.join(ROOT, "index.html")
BEGIN = "// ===== ГЕНЕРАЦИИ ИЗ «СРОЧНОГО ТЗ» — НАЧАЛО. Не править здесь: tools/sync-gens.py берёт их из ТЗ целиком ====="
END = "// ===== ГЕНЕРАЦИИ ИЗ «СРОЧНОГО ТЗ» — КОНЕЦ ====="
TAG = re.compile(r"\{\{(include|includedir|b64):([^}]+)\}\}")


def gen_files(app):
    names = sorted(n for n in os.listdir(app) if n.endswith(".js") and "20c" <= n < "21")
    if not names or not names[0].startswith("20c-"):
        sys.exit("нет файлов генераций (20c…20e) в " + app)
    return names


def tz_block(tz):
    app = os.path.join(tz, "src", "web-src", "js", "app")
    with open(os.path.join(tz, "src", "VERSION"), encoding="utf-8") as fh:
        ver = fh.read().strip()
    parts = []
    for n in gen_files(app):
        with open(os.path.join(app, n), encoding="utf-8", newline="") as fh:
            parts.append(fh.read())
    code = "".join(parts)
    if TAG.search(code):  # в генерациях ТЗ пока нет вставок {{…}}; появятся — научить скрипт
        sys.exit("в генерациях ТЗ есть вставки {{…}} — скрипт их не умеет")
    head = BEGIN + "\nconst TZ_GENS_VERSION = " + '"' + ver + '"' + "; // версия «Срочного ТЗ», из которой взяты генерации\n"
    return ver, head + code + ("" if code.endswith("\n") else "\n") + END + "\n", len(parts)


def main():
    for f in (sys.stdout, sys.stderr):  # консоль Windows (cp1252) не печатает русский — пишем в UTF-8
        try:
            f.reconfigure(encoding="utf-8")
        except (AttributeError, ValueError):
            pass
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if len(args) != 1:
        sys.exit(__doc__)
    check = "--check" in sys.argv
    ver, block, n = tz_block(os.path.abspath(args[0]))
    with open(HTML, encoding="utf-8", newline="") as fh:
        s = fh.read()
    a, b = s.find(BEGIN), s.find(END)
    if a < 0 or b < a:
        sys.exit("в index.html нет меток ГЕНЕРАЦИИ ИЗ «СРОЧНОГО ТЗ»")
    b += len(END) + 1
    old = s[a:b]
    if old == block:
        print("генерации уже как в «Срочном ТЗ» " + ver)
        return
    m = re.search(r'TZ_GENS_VERSION = "([^"]*)"', old)
    was = m.group(1) if m else "?"
    if check:
        print("генерации НЕ как в «Срочном ТЗ» " + ver + " (сейчас из " + was + ")")
        sys.exit(1)
    with open(HTML, "w", encoding="utf-8", newline="") as fh:
        fh.write(s[:a] + block + s[b:])
    print("генерации взяты из «Срочного ТЗ» " + ver + " (было " + was + "): файлов " + str(n) + ", " + str(len(old)) + " → " + str(len(block)) + " знаков")


if __name__ == "__main__":
    main()
