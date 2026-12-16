# Okanagan Radio – iPhone and Android app

A native Expo / React Native app for the live station at https://okanaganradio.com.

- Native audio (expo-audio / AVPlayer), not a web page in a wrapper.
- Plays in the background and when the phone is locked; lock screen and Control Center show the title, artwork and play/pause.
- Phone calls and other interruptions pause it; when it comes back it rejoins the live moment instead of playing old audio.
- Reconnects on its own if the signal drops or the stream restarts.
- Now playing (song title or host segment), host name and live listener count, refreshed every few seconds.
- Thumbs up/down, one vote per device per song (same rules as the website).
- Record a call (up to 30 s) and send it the same way the website does.

Bundle id `com.okanaganradio.app`, display name **Okanagan Radio**. Station address lives in `src/config.ts`.

The folder is separate from the website: the website's build, lint and tests ignore `mobile/`, and Render never installs it.

---

## Jeff's steps to get it on the App Store

You do these yourself because they need your Apple ID, your payment and your passwords. Nothing here costs money except Apple's US$99/year.

### 1. Join the Apple Developer Program (US$99/year)

1. On your iPhone, install the **Apple Developer** app from the App Store.
2. Open it → **Account** → sign in with your Apple ID (it needs two-factor authentication turned on).
3. Tap **Enroll Now**, enrol as an **Individual** (unless you want the app listed under a company, which needs a D-U-N-S number), scan your ID when asked, and pay the US$99.
4. Wait for the "Welcome to the Apple Developer Program" email (usually within 48 hours).

### 2. Make a free Expo account

1. Go to https://expo.dev/signup and sign up (free plan is enough; it includes a monthly allowance of cloud iOS builds).
2. Remember the username and password for the next step.

### 3. Build the app in the cloud (no Mac needed)

On any computer with Node.js 20+ installed:

```bash
git clone https://github.com/jeffreylynch42/okanagan-ai-radio.git
cd okanagan-ai-radio/mobile
npm install
npm install -g eas-cli
eas login                 # your Expo username and password
eas init                  # links this folder to a new Expo project; say yes. It adds a projectId to app.json – commit and push that change.
eas build --platform ios --profile production
```

During the first `eas build`, EAS asks to log in to your Apple Developer account. Say **yes** and let it create the distribution certificate and provisioning profile for you (it stores them on Expo's servers, so you never handle them). The build takes about 15–30 minutes and ends with a link to the finished `.ipa`.

### 4. Send it to App Store Connect and TestFlight

```bash
eas submit --platform ios --latest
```

- If the app doesn't exist in App Store Connect yet, `eas submit` offers to create it (name **Okanagan Radio**, bundle id **com.okanaganradio.app**, SKU e.g. `okanagan-radio-ios`). Say yes.
- It may ask for an **App Store Connect API key**; let EAS generate one for you.
- After it uploads, Apple processes the build (10–30 minutes). Then in App Store Connect → **TestFlight**, add yourself (and Chantelle, Niko, etc.) under **Internal Testing**. Install **TestFlight** on your iPhone and test:
  - Tune in, lock the phone, and let it run through at least two songs.
  - Play/pause from the lock screen and Control Center.
  - Call yourself from another phone mid-song, hang up, check it comes back.
  - Turn on airplane mode for 20 seconds, turn it off, check it reconnects.
  - Vote on a song; record and send a call-in.

Optional: copy the app's **Apple ID** number (App Store Connect → App Information) into `eas.json` → `submit.production.ios.ascAppId` so future submits skip the questions.

### 5. Fill in App Store Connect and submit for review

Everything to paste is in **STORE_LISTING.md** (name, subtitle, description, keywords, URLs, review notes, privacy answers). In App Store Connect → your app:

1. **App Information**: subtitle, category **Music**, privacy policy URL `https://okanaganradio.com/privacy`, age rating questionnaire.
2. **App Privacy**: answer as in STORE_LISTING.md (data not linked to you, no tracking).
3. **Pricing and Availability**: Free; pick countries (Canada and the US at least).
4. **Version 1.0**: screenshots (6.9" iPhone), promotional text, description, keywords, support URL, select the TestFlight build, App Review contact info and the review notes.
5. **Add for Review** → **Submit**. Review usually takes 1–3 days.

### 6. When it's approved

Send me (Okanagan Radio) the App Store link. I'll put it in `src/lib/app-links.ts` (`APP_STORE_URL`) so the website's **Download App** button sends iPhones straight to the App Store.

### Updating the app later

Bump nothing by hand: `eas.json` auto-increments the build number. For a new public version, change `version` in `app.json` (e.g. 1.0.1), then run `eas build --platform ios --profile production` and `eas submit --platform ios --latest` again.

### Android (later, not approved yet)

The app is Android-ready (`com.okanaganradio.app`). Google Play needs a one-time US$25 developer account and, for new personal accounts, a 14-day closed test with 12 testers before it can go public. When you want it: `eas build --platform android --profile production` then `eas submit --platform android`.

---

## For developers

```bash
cd mobile
npm install
npm run typecheck          # tsc --noEmit
npx expo-doctor            # dependency and config checks
npx expo prebuild --clean --no-install   # generates ios/ and android/ (git-ignored) to check the native config
npx expo start --web       # layout preview in a browser (talks to /api on the same origin, so run it behind a proxy)
```

Build profiles (`eas.json`):

- **development** – a simulator build for the Xcode iOS Simulator (internal).
- **preview** – a store-signed build for TestFlight.
- **production** – the App Store build.

The app follows the website's rules: never show who made a song, and never mention the tools behind the music anywhere in the app or the store listing.
