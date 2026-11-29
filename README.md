# Evo75-KeyLab

Application Windows en français pour piloter et enregistrer les profils d’éclairage de l’Evo75 via VIA V3, avec une interface en verre dépoli Tauri inspirée de Recompia et un diagnostic HID en Rust.

## Ouvrir l’application

Télécharge l’archive **evo75-keylab-windows-x64** depuis une [compilation Windows réussie](https://github.com/ERICAntoine/Evo75-KeyLab/actions/workflows/windows.yml). Extrais le ZIP et double-clique sur **evo75-keylab.exe**. La fenêtre utilise le [runtime Microsoft Edge WebView2](https://developer.microsoft.com/microsoft-edge/webview2/).

- **Éclairage** affiche un aperçu interactif des touches et du bandeau, 3 thèmes d’ambiance (*Dusk*, *Sunrise*, *Meadow*) et les contrôles complets (effet, couleur, luminosité, vitesse). **Appliquer au clavier** envoie les réglages au firmware VIA V3 et les enregistre en EEPROM ; **Lire le clavier (VIA)** synchronise l’état réel du clavier dans le profil actif.
- **Profils** gère les profils locaux (*Bureau*, *Crépuscule*, *Nuit*) enregistrés sur ce PC.
- **Diagnostic** inspecte tous les périphériques Evoworks (`VID 36B0`) — USB filaire et récepteur 2,4 GHz `36B0:3002` — ainsi que l’interface Raw HID `0xFF60:0x0061` et le handshake VIA V3.

> **Important (USB vs 2,4 GHz) :** le récepteur 2,4 GHz (`36B0:3002`) est détecté pour le diagnostic, mais ne relaie pas les écritures VIA. Branche l’Evo75 en câble **USB-C** et bascule le commutateur en mode filaire pour lire ou appliquer l’éclairage.

## Développement

Sur Windows x64 avec Rust stable MSVC, les outils de compilation Visual Studio et WebView2, lance `cargo run` depuis le dépôt. La commande `cargo run --bin diagnostic` ouvre le diagnostic HID en console.

La compilation Windows vérifie le format Rust (`cargo fmt --check`), compile les binaires release, exécute `diagnostic.exe` puis valide la fenêtre native et les interactions UI dans Edge.
