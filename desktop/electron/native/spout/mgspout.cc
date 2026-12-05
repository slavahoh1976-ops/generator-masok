// mgspout — Spout-отправитель для «Генератора масок» (Windows).
// Кадр RGBA из программы уходит в общий DirectX 11-текстур Spout (SpoutDX::SendImage) — Resolume, TouchDesigner,
// OBS и другие видят его как источник Spout. Модуль на N-API: работает в любой версии Electron без пересборки.
#define NAPI_VERSION 6
#include <node_api.h>
#include <string>
#include "SpoutDX.h"

struct Sender {
  spoutDX dx;
  bool open = false;
  std::string name;
};

static void Close(Sender* s) {
  if (s && s->open) { s->dx.ReleaseSender(); s->dx.CloseDirectX11(); s->open = false; }
}
static void Finalize(napi_env, void* data, void*) { Sender* s = static_cast<Sender*>(data); Close(s); delete s; }

static std::string Str(napi_env env, napi_value v) {
  size_t n = 0;
  napi_get_value_string_utf8(env, v, nullptr, 0, &n);
  std::string s(n, '\0');
  napi_get_value_string_utf8(env, v, &s[0], n + 1, &n);
  return s;
}
static Sender* Get(napi_env env, napi_value v) {
  void* p = nullptr;
  if (napi_get_value_external(env, v, &p) != napi_ok) return nullptr;
  return static_cast<Sender*>(p);
}
static napi_value Bool(napi_env env, bool b) { napi_value r; napi_get_boolean(env, b, &r); return r; }

// create(name) → дескриптор отправителя
static napi_value Create(napi_env env, napi_callback_info info) {
  size_t argc = 1; napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  Sender* s = new Sender();
  s->name = argc > 0 ? Str(env, argv[0]) : std::string("Generator Masok");
  if (!s->dx.OpenDirectX11()) { delete s; napi_throw_error(env, nullptr, "DirectX 11 недоступен"); return nullptr; }
  s->dx.SetSenderName(s->name.c_str());
  s->dx.SetSenderFormat(DXGI_FORMAT_R8G8B8A8_UNORM); // кадр из canvas — RGBA
  s->open = true;
  napi_value ext;
  napi_create_external(env, s, Finalize, nullptr, &ext);
  return ext;
}

// send(дескриптор, пиксели RGBA (Uint8Array / Uint8ClampedArray / Buffer), ширина, высота) → true / false
static napi_value Send(napi_env env, napi_callback_info info) {
  size_t argc = 4; napi_value argv[4];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 4) return Bool(env, false);
  Sender* s = Get(env, argv[0]);
  if (!s || !s->open) return Bool(env, false);
  napi_typedarray_type t; size_t len = 0; void* data = nullptr; napi_value ab; size_t off = 0;
  if (napi_get_typedarray_info(env, argv[1], &t, &len, &data, &ab, &off) != napi_ok || !data) return Bool(env, false);
  uint32_t w = 0, h = 0;
  napi_get_value_uint32(env, argv[2], &w);
  napi_get_value_uint32(env, argv[3], &h);
  if (!w || !h || (size_t)w * h * 4 > len) return Bool(env, false);
  return Bool(env, s->dx.SendImage(static_cast<const unsigned char*>(data), w, h));
}

static napi_value Release(napi_env env, napi_callback_info info) {
  size_t argc = 1; napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc > 0) Close(Get(env, argv[0]));
  return nullptr;
}

static napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor d[] = {
    { "create", nullptr, Create, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "send", nullptr, Send, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "release", nullptr, Release, nullptr, nullptr, nullptr, napi_default, nullptr },
  };
  napi_define_properties(env, exports, 3, d);
  return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
