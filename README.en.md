<p align="center">
  <img src="assets/icon.png" width="96" alt="Wenlong File Transfer icon" />
</p>

<h1 align="center">Wenlong File Transfer</h1>

<p align="center">
  LAN transfer tool · Open source & free · Peer-to-peer · No sign-up required
</p>

<p align="center">
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-2f6fed" /></a>
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%20%7C%20Android-4c9aff" />
</p>

<p align="center">
  <a href="README.md">简体中文</a> · English
</p>

---

Devices on the same Wi-Fi are discovered automatically. Files, photos, videos and messages are transferred directly between Windows and Android — never through the cloud.

## Table of Contents

- [Features](#features)
- [Supported Platforms](#supported-platforms)
- [Download and Install](#download-and-install)
- [Quick Start](#quick-start)
- [Auto Update](#auto-update)
- [FAQ](#faq)
- [Contributing](#contributing)
- [License](#license)

## Features

**Discovery and Connection**

- Works out of the box — no registration, login or server configuration
- Automatically discovers devices on the same LAN, with real-time online/offline status
- Supports multiple network interfaces and adapts to network changes

**Cross-Platform Transfer**

- Bidirectional transfer of text, photos, videos and any file type between Windows ↔ Android
- Large files show live progress; the desktop app supports pause / resume and displays transfer speed separately
- Open the received file or its folder directly after the transfer completes

**Chat Experience**

- QQ / WeChat-style conversation UI, with messages stored locally
- Rich text messages, important-message marking and message recall; the desktop app can forward messages to other devices
- Text messages are queued when the peer is offline and sent in order once it comes online (file queueing is not supported)
- The desktop app supports dragging photos or files from WeChat, QQ, browsers and other apps directly into the chat window
- The desktop app supports dragging images out to external apps as native files

**Privacy and Open Source**

- Peer-to-peer connections with no relay server and no internet dependency
- Chat history and profile settings are stored only on the local device
- Source code is public, the protocol is transparent, and you can audit or extend it yourself

**System Integration**

- System tray, launch at startup, automatic update checks

## Supported Platforms

| Platform | Minimum Version | Notes |
| --- | --- | --- |
| Windows | Windows 10 | Portable executable, double-click to run |
| Android | Android 7.0 | Install via APK, dark mode supported |

## Download and Install

- **Windows**: use the portable executable and double-click to run; allow it through the firewall on first launch.
- **Android**: download and install the APK.
- **LAN update**: once any device is running, it automatically serves the latest version to other devices on the LAN. See [Auto Update](#auto-update).

> Allow the app through Windows Firewall on first launch, otherwise device discovery or file transfer may fail.

## Quick Start

1. Install and open the app on both your Windows and Android devices
2. Make sure both devices are on the same Wi-Fi or LAN
3. Select the other device from the device list to send text, photos, videos or any file
4. Received files are saved by default to the "Wenlong File Transfer" folder inside the system's Downloads directory

## Auto Update

- The app checks for new versions automatically after launch
- Once any device on the LAN is running, it can serve updates to other devices
- The Android app can download and install new versions directly after detecting them

## FAQ

**No devices found on the LAN?**

Make sure the devices are on the same subnet and that the router has "AP isolation / guest network isolation" disabled; check whether the system firewall allows the app; some corporate networks block device discovery, in which case try a wired connection.

**Does transferring require internet access?**

No. Both devices only need to be on the same LAN; transfers work even with the internet disconnected.

**Where are received files saved?**

By default in the "Wenlong File Transfer" folder inside the system's Downloads directory. You can change the destination folder in the desktop app settings.

## Contributing

Issues and feature suggestions are welcome, and pull requests are appreciated. Please keep each change focused on a single problem and include reproduction steps or screenshots.

## License

This project is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE):

- Individuals and non-commercial organizations may use, modify and distribute it freely for any non-commercial purpose
- Any commercial use (including internal company use, providing it as a service, or bundling it with commercial products) requires prior written commercial authorization
- Commercial licensing inquiries: <https://github.com/in-git/wl-lan-transfer/issues>
