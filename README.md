# Okanagan AI Radio

A friends-only internet radio station for Jeff Lynch in Kelowna. People open one link and hear the same station, live: a host reads local headlines, Kelowna weather, and listener requests, then introduces songs from a library you fill yourself.

It is not an FM broadcast and it does not play commercial catalog music.

## Listen

```bash
npm install
npm run dev
```

Open [http://127.0.0.1:4721](http://127.0.0.1:4721). `npm start` after `npm run build` uses `PORT` when it is set, and binds `0.0.0.0`.

With no API keys, the host still runs. Scripts are written from the live feeds (not invented when a feed is down). Speech uses `espeak-ng` when that program is installed, so everyone hears the same audio. Otherwise each browser speaks the script itself. Install the local voice with:

```bash
# Debian or Ubuntu
sudo apt-get install -y espeak-ng ffmpeg
```

`ffmpeg` is only used to turn that local voice into a small MP3. Song uploads do not need it.

## Song library

Suno has no official API, and this app does not talk to Suno. On a paid Suno plan, download the MP3s you generated, then upload them at [/admin](http://127.0.0.1:4721/admin).

Each upload has:

- an MP3 (up to 20 MB, 8 seconds to 15 minutes)
- a title
- an optional artist
- an optional credit, such as `Made with Suno`
- a short description the host reads when introducing the song

You can move songs up or down and delete them. The station plays the list in that order, then loops. Before each song the host speaks the title, artist, description, and credit. Those intros use your words. They are not rewritten, so a description is what listeners hear.

A track marked **Station ID** is not in that rotation. The two "Okanagan Radio" themes play there, about once every four songs, in place of the spoken station ID. Versions alternate.

### Jeff's first ten songs

These MP3s are Jeff's, made on his paid Suno plan. They are about 38 MB, so they are **not in git**. They live only in the library directory (`data/library` locally, or `LIBRARY_DIR` on a host).

| Song | Versions | What the host says |
| --- | --- | --- |
| Lake Okanagan Summer | v1, v2 | Upbeat summer folk-pop about boat days and sunsets on Lake Okanagan. |
| Ogopogo, There You Go | v1, v2 | Playful rockabilly and surf rock about the legendary lake monster. |
| Vineyard Road | v1, v2 | Mellow country, driving the West Kelowna and Naramata Bench wineries at golden hour. |
| Big White Morning | v1, v2 | Energetic indie rock about a powder day at Big White. |
| Okanagan Radio | v1, v2 | Station theme, about a minute. Plays between segments, not as a regular song. |

Every one is credited on air as "Original song made with Suno for Okanagan Radio." The artist field is Jeff Lynch.

To load them on another machine, unzip both batches into one folder and run:

```bash
npm run seed:library -- /path/to/that/folder
```

The script matches the filenames above and skips a file it has already imported. Run it again after a deploy only if that disk is empty. On Render, copy the MP3s onto the persistent disk first (the disk is not available during the build), then run the seed from a shell on the service, or upload the same files through `/admin`.

Upload only music you have the right to play for this group. The app cannot check Suno's terms. Confirm the current licence on your Suno plan before you rely on it.

### Where the files live

Uploads and `manifest.json` are stored on disk in `LIBRARY_DIR`, or in `data/library` when that variable is unset. That folder is gitignored. Nothing you upload is committed.

The disk has to outlive a restart:

| Where it runs | What happens to uploads |
| --- | --- |
| Your computer | `data/library` stays until you delete it. |
| Render free web service | The filesystem is wiped on spin-down, restart, and redeploy. Do not use this for a real library. |
| Render paid web service with a persistent disk | Files under the disk mount path are kept. Set `LIBRARY_DIR` to a folder on that disk. |

`render.yaml` mounts a disk at `/var/data` and sets `LIBRARY_DIR=/var/data/library`. Only that directory is durable. Generated speech is cached in the temp folder and can be rebuilt.

A disk-backed service is a single instance. Do not scale it horizontally. One instance is also what the live queue needs, because "now playing" and the request line live in process memory and reset if the process restarts.

### Fallback music

When the library is empty, the station plays short excerpts of Kevin MacLeod tracks from [incompetech.com](https://incompetech.com/music/royalty-free/music.html), licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The host says they are royalty-free, and the player lists the credit. Details and the "edited for length" note are in [public/music/CREDITS.md](public/music/CREDITS.md). Those beds are the only music shipped in the repo. They stop once you upload a song.

## What everyone hears

One process keeps a clock. Listeners poll it and seek the current clip, so a phone that joins mid-song starts where the station already is. Pause only mutes that device.

The rotation is station ID, weather, a song, headlines, a song, events, a song, a short local note, a song, then back to the ID. A listener request replaces the next talk slot (not the station ID and not a song) and is read in order.

The station only builds the next segment while someone has play pressed. About 90 seconds after the last listener pauses or closes the tab, it stops spending speech and model calls. Leaving play running, including with the phone locked, keeps the station awake.

Headlines are titles and links, held in memory, from public RSS:

- Castanet Kelowna, West Kelowna, Peachland, Vernon, Penticton, and sports
- Kelowna Capital News, kept when the item is about the valley
- CBC British Columbia, kept when the item names the valley

Castanet marks its feed for personal use. This station reads the title on air and links the story. It does not republish articles. Weather is [Open-Meteo](https://open-meteo.com/) for Kelowna (49.888, -119.496), no key, non-commercial use. The host will say when a wire did not load instead of filling the gap with a made-up story.

Requests are checked against a profanity and abuse filter, a per-visitor rate limit (6 an hour, 3 minutes apart, 2 waiting), and a short research pass: matching headlines, Wikipedia, and DuckDuckGo's instant answer. If nothing solid comes back, the host says so.

## Keys and services

Copy `.env.example` to `.env.local`. Never commit real values.

| Variable | Required | What it is |
| --- | --- | --- |
| `ADMIN_PASSCODE` | For uploads | Password you invent for `/admin`. |
| `STATION_PASSCODE` | No | If set, listeners enter it once. Empty means the unlisted link is the only gate. |
| `LIBRARY_DIR` | On a host with an ephemeral disk | Absolute path on the persistent disk. |
| `LLM_API_KEY` | No | OpenAI, or any OpenAI-compatible chat API. Rewrites talk segments. Song intros stay as you wrote them. |
| `LLM_BASE_URL` | No | Default `https://api.openai.com/v1`. Point this at another host if you use one. |
| `LLM_MODEL` | No | Default `gpt-4o-mini`. |
| `TTS_API_KEY` | No | Speech API key. If you only set `LLM_API_KEY` and leave the base URL on OpenAI, speech reuses that key. |
| `TTS_BASE_URL` | No | Default OpenAI. Set this only when speech is a different host, and then set `TTS_API_KEY` too. |
| `TTS_MODEL` | No | Default `tts-1`. |
| `TTS_VOICE` | No | Default `alloy`. |
| `TTS_DISABLE` | No | `1` forces the local or browser voice even if a key is present. |

You do not need a Suno key, a weather key, or a news key.

Set `TTS_DISABLE=1` if your text model is not OpenAI (for example Groq) and you have not set a separate speech key. Otherwise a Groq key would be sent to OpenAI's speech endpoint and fail, then the app falls back to the local voice anyway.

## What it costs

Prices below were read from the vendor pages on **5 December 2026**. Check them again before you rely on the total. This app does not sign you up for anything.

### Assumptions for the speech and model estimate

- Ten friends share **one** stream. Overlapping listeners do not multiply generation.
- Someone has play pressed **2 hours a day, every day** (about 60 hours a month). Separate listening shifts add up. A tab left playing overnight does too.
- The server does **not** generate 24 hours a day.
- A cycle is roughly: ID, weather, song, news, song, events, song, booth note, song. With songs around 3 minutes, a cycle is about 15 minutes, so 2 hours is about 8 cycles.
- Each cycle has about 9 spoken pieces (the talks above, plus a short intro before each of 4 songs). Intros are a few dozen words. Other talks are under about 120 words.
- That is about **25,000 characters of speech a day**, or **750,000 characters a month**.
- Each non-intro talk may call the chat model once: about 500 input tokens and 200 output tokens. Intros do not. About **40 chat calls a day**.

### Monthly bill at that usage

| Piece | Assumption | Estimate |
| --- | --- | --- |
| Speech, OpenAI `tts-1` | $15 per 1M characters. 0.75M characters. | **about $11** |
| Chat, `gpt-4o-mini` | $0.15 / 1M input, $0.60 / 1M output. ~600k input and ~240k output tokens a month. | **about $0.25** |
| Open-Meteo | Free non-commercial tier. A few calls an hour while someone is listening, far under the published 10,000 requests a day. | **$0** |
| RSS, Wikipedia, DuckDuckGo | Public, no key. | **$0** |
| Suno | Your existing subscription. This app never calls it. | **not part of this app** |
| Fallback music | The CC files in the repo. | **$0** |
| Render free web service | $0, sleeps after 15 minutes idle, about a minute to wake, **uploads are deleted** when it sleeps. 750 free hours a month. | **$0, not for the library** |
| Render paid instance | Smallest paid web service on the pricing page: 0.5 CPU / 512 MB, plan `0.5c-512mb`, **$7/month**. | **$7** |
| Render disk | **$0.25 per GB per month** of provisioned space, from the pricing page. `render.yaml` asks for 1 GB. A 4-minute MP3 is usually under 8 MB, so 1 GB holds on the order of a hundred songs. You pay for the size you reserve, not the bytes you use. | **$0.25** for 1 GB |

A practical setup with studio speech, the small paid instance, and a 1 GB disk is about **$18 a month** under the 2-hour shared-listening assumption ($11 speech + $0.25 chat + $7 compute + $0.25 disk). Hobby workspace fee on Render is $0 plus compute.

Skip the API keys and run it on a computer that stays on, and the running cost of this app is **$0**. You still have whatever you already pay Suno.

Longer songs mean fewer intros per hour, so speech goes down. More hours with play pressed, or listeners who never overlap, push it up in a straight line.

`tts-1`, `tts-1-hd`, and `gpt-4o-mini-tts` were marked deprecated on OpenAI's docs, with a shutdown date of 6 January 2027. `tts-1` is still the simple default here. If that endpoint goes away, point `TTS_MODEL` and `TTS_BASE_URL` at whatever replaces it. The rest of the app does not care.

## Deploy

1. Push the repo to GitHub, GitLab, or Bitbucket.
2. In the Render dashboard, create a **web service** (or apply `render.yaml`).
3. Use the paid plan if you want the library to last. Attach a disk, mount it at `/var/data`, and set `LIBRARY_DIR=/var/data/library`.
4. Set `ADMIN_PASSCODE`. Set `STATION_PASSCODE` if the link should ask for one. Set `LLM_API_KEY` and `TTS_API_KEY` if you want the studio voice.
5. Health check path: `/api/health`.

Free tier is fine for a dry run of the player. Do not upload songs you care about there.

Any other Node host works the same way: `npm ci && npm run build && npm start`, bind `0.0.0.0` and `PORT`, and put `LIBRARY_DIR` on a disk that survives restarts. One instance only.

## Later

Text-in from a phone, or a request from another assistant, can call the same queue the web form uses (`POST /api/requests` with `text` and optional `name`). That hook is not built. FM, commercial music, and a Suno integration are out of scope.


## Live schedule

The station is one continuous timeline kept on the server (`schedule.json`, next to the song library on the disk). Whenever someone tunes in, the server works out what is on the air right now and how far into it we are, so everyone hears the same thing at the same moment. `GET /api/now?live=1` returns `segment`, `offsetMs`, and the `next` segments; the player starts at that offset and lines up the next clip so tracks change with no gap.

Nothing is spoken while nobody listens. Slots that go by unheard are booked on the clock (songs at their real length, host breaks as short quiet placeholders), then the segment that is airing when a listener arrives is built for real. Speech cost stays tied to listening time, and spoken clips are cached on disk by text.

Songs play in a seeded shuffle: every song once per cycle, never the same song (or another version of it) back to back. New uploads join the current cycle automatically. Songs from the library are shown and announced by title only.


## Live stream

`GET /stream` is a continuous MP3 of the live station (128 kbps, 44.1 kHz stereo). One shared encoder serves every listener, and a new connection starts at the live point. The player uses this so a locked phone or a backgrounded Safari tab keeps going when a song ends. `/api/now` still supplies the now-playing text.

Host speech clips are cached with a short leading silence so the first word is not cut off.
