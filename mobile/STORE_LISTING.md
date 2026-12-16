# App Store listing (draft)

Paste these into App Store Connect → your app → the version page (and App Information). Character limits are Apple's.

| Field | Text |
|---|---|
| **Name** (30) | Okanagan Radio |
| **Subtitle** (30) | Smooth country from Kelowna |
| **Primary category** | Music |
| **Secondary category** (optional) | Entertainment |
| **Keywords** (100, commas, no spaces needed) | kelowna,okanagan,country,radio,live radio,music,bc,penticton,vernon,lake country,local,weather |
| **Support URL** | https://okanaganradio.com |
| **Marketing URL** (optional) | https://okanaganradio.com |
| **Privacy Policy URL** | https://okanaganradio.com/privacy |
| **Copyright** | 2026 Jeff Lynch |
| **Age rating** | Answer the questionnaire honestly; see notes below. Expect 12+ because listeners can send call-ins that play on air (user-generated content). |

## Promotional text (170, can be changed any time without review)

Live from Kelowna, around the clock. Tune in, give the song a thumbs up or down, and call in to say hi on the air.

## Description (4000)

Okanagan Radio is a live internet radio station from Kelowna, BC, playing smooth, easy modern country around the clock.

It's real live radio: everyone listening hears the same song at the same moment, wherever they are. Tap Tune in and you're on the air with the rest of the valley.

• Live 24/7 – smooth country with clear, upfront vocals, plus local weather, headlines, and what's happening around the Okanagan.
• Keeps playing in the background – lock your phone or switch apps and the station keeps going, with play and pause on your lock screen and in Control Center.
• Like or dislike the song – one tap on the thumbs. The station listens: songs people like come around a bit more often.
• Call the station – record a quick message, up to 30 seconds, and it can play on the air at the next host break. Shout out a friend, answer the question of the day, or tell us what you're up to.
• See who's listening – a live count of listeners tuned in right now.
• Songs about real Okanagan life – orchards, vineyards, the lake, the people who keep the valley running.

No account, no sign-up, no ads. Just tune in.

## What's New (version 1.0)

The first version of Okanagan Radio for iPhone. Tune in, vote on songs, and call the station.

## App Review notes (App Store Connect → App Review Information → Notes)

Okanagan Radio is a live internet radio station (https://okanaganradio.com). No login is required.

- Tap the round "Tune in" button to start the live stream. Audio continues in the background and from the lock screen (UIBackgroundModes audio).
- Thumbs up/down vote on the current song (shown only while a station-library song is playing).
- "Record a call" uses the microphone only when tapped: it records up to 30 seconds, lets the listener play it back, and sends it to the station. Each call is converted to text and automatically screened for profanity and abuse before it can air; anything that fails is skipped, and the station owner can remove any call from the admin console. The app tells the listener this before sending.
- The station does not use tracking, ads, or accounts.

Contact: Jeff Lynch (fill in phone and email in the App Review contact fields).

## App Privacy ("nutrition label") answers

Data collection: **Yes**.

| Data type | Collected for | Linked to the user? | Used for tracking? |
|---|---|---|---|
| Audio Data (call-in recordings, only when sent) | App Functionality | No | No |
| Name (optional first name on a call-in) | App Functionality | No | No |
| Device ID (random ID the app makes; not the advertising ID) | App Functionality, Analytics (listener count) | No | No |
| Other User Content (song votes) | App Functionality | No | No |

Tracking: **No**. No third-party advertising or analytics SDKs.

## Screenshots needed

- iPhone 6.9" display: 1320 × 2868 (or 1290 × 2796), 3 to 10 images. Take them in TestFlight on an iPhone 15/16 Pro Max, or on the Xcode simulator with the "development" build. Suggested shots: the player while a song is on (thumbs visible), the lock screen with the station playing, the Record a call card.
- The app is iPhone-only (`supportsTablet: false`), so no iPad screenshots are needed.

Never show who made a song, and never mention the tools used to make the music, in any of the text or screenshots above.
