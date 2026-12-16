<div align="center">
  <img src="assets/images/cloche-icon.png" alt="QuickMess Icon" width="112" />
  <h1>QuickMess</h1>
  <p><strong>A fast, modern Android client for VIT Chennai's Proodle Foodpark</strong></p>
  <p>Slot-sorted menus, leave-aware daily allowance tracking, spend insights, home screen widgets, and instant offline QR passes.</p>

  <p>
    <a href="https://github.com/rinolj-12/QuickMess/releases"><img src="https://img.shields.io/badge/Platform-Android-3DDC84?style=for-the-badge&logo=android&logoColor=white" alt="Android" /></a>
    <a href="https://github.com/rinolj-12/QuickMess/releases"><img src="https://img.shields.io/badge/Release-Beta-F97316?style=for-the-badge" alt="Beta" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-3B82F6?style=for-the-badge" alt="MIT License" /></a>
  </p>

  <p>
    <a href="#screenshots">Screenshots</a> •
    <a href="#features">Features</a> •
    <a href="#download-beta">Download</a> •
    <a href="#privacy--security">Privacy</a> •
    <a href="#local-build">Build</a>
  </p>
</div>

---

## Screenshots

<div align="center">
  <table>
    <tr>
      <td align="center"><strong>Menu &amp; Slot Tabs</strong></td>
      <td align="center"><strong>Instant QR Pass</strong></td>
      <td align="center"><strong>Spend Insights</strong></td>
    </tr>
    <tr>
      <td align="center"><img src="docs/screenshots/home.png" alt="Home Menu" width="240" /></td>
      <td align="center"><img src="docs/screenshots/qr-pass.png" alt="QR Pass" width="240" /></td>
      <td align="center"><img src="docs/screenshots/insights.png" alt="Spend Insights" width="240" /></td>
    </tr>
    <tr>
      <td align="center"><strong>Order History</strong></td>
      <td align="center"><strong>Themes &amp; Accents</strong></td>
      <td align="center"></td>
    </tr>
    <tr>
      <td align="center"><img src="docs/screenshots/history.png" alt="Order History" width="240" /></td>
      <td align="center"><img src="docs/screenshots/appearance.png" alt="Appearance & Display" width="240" /></td>
      <td></td>
    </tr>
  </table>
</div>

---

## Features

- **Slot-Sorted Menus & Live IST Countdowns**
  - Cleanly organized **Breakfast**, **Lunch**, **Snacks**, and **Dinner** tabs with live open/close countdown pills and automatic weekend schedule adjustments.
  - Instant search, **Veg / Non-Veg** dietary filters, **Favorites**, and customizable **Home Filter Chips**.
  - **Smart Reorder Card** that surfaces your most recent successful order for the open slot with live stock checks.

- **Leave-Aware Daily Allowance Tracker**
  - Pick your campus leave / end date using the inline **Daily Allowance Planner** calendar to recalculate your remaining daily wallet credit accurately across the days you will actually be on campus.
  - One-tap **Privacy Mode** to mask your wallet balance and daily allowance in public.

- **Spend Insights & Order History**
  - Interactive weekly and monthly spend breakdowns, daily pace vs. budget bar chart, and per-slot spending distribution.
  - Active order tickets and full IST date-grouped order history with item details.

- **Instant Offline QR Passes & Home Widget**
  - Cached wallet balance, order history, and QR passes for fast access at the counter, complete with optional **Smart QR Auto-Brightness**.
  - **Android Home Screen Widget** showing daily allowance, wallet balance, and quick **Latest QR** / **Menu** shortcuts, plus app icon long-press shortcuts.

- **Multi-Account Switcher & Demo Mode**
  - Save and switch between multiple accounts seamlessly with isolated per-account storage and quick swipe gestures.
  - Built-in **Demo Mode** to explore the full UI offline without signing in.

- **Native Android Polish & Personalization**
  - **Light**, **Dark**, and **AMOLED Pure Black** themes with **6 selectable launcher icon accents** (Orange, Blue, Emerald, Rose, Violet, Mono) plus **Material You** dynamic icon support on Android 12+.
  - Custom native **Haptic Feedback** with adjustable intensity and a **Reduce Motion** accessibility option.
  - **JSON Backup & Restore** for preferences, favorites, and custom filter chips (never exports credentials).
  - **On-Demand Beta Updater** that checks GitHub Releases only when you tap *Check for Updates*—with in-app APK download & install support.

---

## Download (Beta)

Download the latest signed APK from [**GitHub Releases**](https://github.com/rinolj-12/QuickMess/releases).

---

## Privacy & Security

- Your Login ID and PIN are stored **locally on your device only** using `expo-secure-store`.
- `android:allowBackup="false"` is enforced in the Android manifest.
- **Zero analytics, tracking, or background telemetry**—update checks run strictly on demand.

---

## Local Build

```bash
# Install dependencies
npm install

# Generate Android project & native QuickMess module
npx expo prebuild --platform android

# TypeScript check
npx tsc --noEmit

# Build standalone Android release APK
cd android
./gradlew assembleRelease --no-daemon --max-workers=1 -PreactNativeArchitectures=arm64-v8a
```

---

## Credits & License

Open-sourced under the **MIT License** ([LICENSE](./LICENSE)):
- Built upon [FoodParkCC](https://github.com/Sarvesh-K-E/FoodParkCC) by `Sarvesh-K-E` (MIT License)
