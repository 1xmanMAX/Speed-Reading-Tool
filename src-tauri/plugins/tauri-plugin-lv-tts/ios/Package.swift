// swift-tools-version:5.3
import PackageDescription

let package = Package(
  // El nombre del paquete y de la biblioteca tienen que ser los del crate: así los enlaza tauri-plugin.
  name: "tauri-plugin-lv-tts",
  platforms: [
    .macOS(.v10_13),
    // La app exige 16.4 (tauri.conf); aquí se deja el mínimo de Tauri porque un
    // `cargo build` sin Xcode compila para iOS 13 y lo más nuevo va tras `#available`.
    .iOS(.v13),
  ],
  products: [
    .library(
      name: "tauri-plugin-lv-tts",
      type: .static,
      targets: ["tauri-plugin-lv-tts"])
  ],
  dependencies: [
    // Copia de la API de Tauri que se genera al compilar (ver .gitignore)
    .package(name: "Tauri", path: "../.tauri/tauri-api")
  ],
  targets: [
    .target(
      name: "tauri-plugin-lv-tts",
      dependencies: [
        .byName(name: "Tauri")
      ],
      path: "Sources")
  ]
)
