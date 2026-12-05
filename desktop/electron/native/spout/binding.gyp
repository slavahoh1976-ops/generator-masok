{
  "targets": [{
    "target_name": "mgspout",
    "variables": { "sp": "Spout2/SPOUTSDK" },
    "sources": [
      "mgspout.cc",
      "<(sp)/SpoutDirectX/SpoutDX/SpoutDX.cpp",
      "<(sp)/SpoutGL/SpoutCopy.cpp",
      "<(sp)/SpoutGL/SpoutDirectX.cpp",
      "<(sp)/SpoutGL/SpoutFrameCount.cpp",
      "<(sp)/SpoutGL/SpoutSenderNames.cpp",
      "<(sp)/SpoutGL/SpoutSharedMemory.cpp",
      "<(sp)/SpoutGL/SpoutUtils.cpp"
    ],
    "include_dirs": ["<(sp)/SpoutDirectX/SpoutDX", "<(sp)/SpoutGL"],
    "defines": ["SPOUT_BUILD_STATIC", "NAPI_VERSION=6", "_CRT_SECURE_NO_WARNINGS"],
    "libraries": ["d3d11.lib", "dxgi.lib", "winmm.lib", "psapi.lib", "shell32.lib", "advapi32.lib", "version.lib", "comctl32.lib", "user32.lib", "ole32.lib"],
    "msvs_settings": {
      "VCCLCompilerTool": { "ExceptionHandling": 1, "AdditionalOptions": ["/std:c++17", "/utf-8"] }
    }
  }]
}
