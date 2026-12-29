// swift-tools-version: 5.9
import PackageDescription

let package = Package(
  name: "dudko_agent_flutter_tts",
  platforms: [
    .iOS("13.0"),
    .macOS("10.15"),
  ],
  products: [
    .library(name: "dudko-agent-flutter-tts", targets: ["dudko_agent_flutter_tts"])
  ],
  dependencies: [
    .package(name: "FlutterFramework", path: "../FlutterFramework")
  ],
  targets: [
    .target(
      name: "dudko_agent_flutter_tts",
      dependencies: [
        .product(name: "FlutterFramework", package: "FlutterFramework")
      ]
    )
  ]
)
