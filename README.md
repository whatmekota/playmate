# playmate

**18+ only.** An AI partner plugin for [playhound](https://github.com/whatmekota/playhound). She talks to you in a voice, drives your stroker through the conversation, and can run a whole session by herself: putting on scripted videos from your library, talking over them, and taking the motion back when they end.

Needs playhound **2.2.8** or newer (the desktop app; some parts need it to reach local servers).

## Install

In playhound: **Settings → Plugins**. playmate is in the plugin list there: click **Install**, then switch it on. To install by hand, download `playmate-<version>.zip` from [Releases](https://github.com/whatmekota/playmate/releases) and drop it on that page.

Then open its panel (the Plugins drawer on the right), and set it up in Settings → Plugins → playmate.

It asks to move your device (the stroke generator), see what plays (the video, its script, and a snapshot when you let her see it), play and pause videos and read your library (for **Let her pick videos**), connect to servers (the brain, the voice and the speech input you set up), and show its own page (her 3D model).

## What it needs

- **A brain:** any OpenAI-compatible `chat/completions` endpoint.
  - A local model in **LM Studio** (default `http://127.0.0.1:1234/v1`). Nothing leaves your PC.
  - Or a cloud API with your key. There are presets for abliteration.ai, Venice, OpenRouter, DeepSeek, Groq, Together, Mistral and xAI, or you can enter a custom URL.
- **A voice** (optional): [Fish Audio](https://fish.audio) with your Fish API key. The free `s2.1-pro-free` model works. Voices are public Fish library voices, picked by id, link or search. Without a voice, replies show as text and the movement still happens.
- **Speech input** (optional): hold **T** (or the mic button) and talk. The speech can go to Venice, an OpenAI-compatible transcription API (Groq, OpenAI…), Fish Audio (needs paid credit), a whisper server with `/asr`, or whisper running inside playhound on your GPU. That last option is a one-time model download; after it, nothing leaves your PC.

## How she moves you

Her replies carry small tags that playhound turns into motion when the sentence they're in starts playing. They're shown as pills in the log:

| Tag | Does |
|---|---|
| `[speed N]`, `[depth N]`, `[move S D]` | strokes per minute, stroke length in % |
| `[pos low\|mid\|high]` | where the stroke sits |
| `[shape sine\|ease\|pulse\|saw\|sharp]` | the stroke's shape |
| `[edge]` / `[stop]` | a sudden stop and hold, or just hold still |
| `[more N]` | make the session N minutes longer (when you ask her to) |
| `[play WHAT]` | put on a video (see below) |
| `[end]` | end the session |

With **Extra axes** on, she has more tags for the other axes (see [Extra axes](#extra-axes-off-by-default)).

Everything stays inside your limits: her own movement limits in the settings, and playhound's speed ceiling on top of them. **Esc** (panic) stops everything, and the safe word (`red` by default) makes her stop and check in.

**Lead mode** lets her run the session: she speaks up when you're quiet, builds it up and winds it down. You can ask her for more time.

## Extra axes (off by default)

By default she moves only the stroke (up and down). With **Extra axes** switched on in Settings, she can also move twist, roll, pitch, surge and sway, on a device that has them.

It is off twice. The master switch is in Settings, and each axis has its own switch in the panel's **Axes** view. She can't see which axes your device has, so you tell her: **Your device**, at the top of the Axes view, is **SR6** (all axes, the default) or **OSR2** (stroke, twist, roll, pitch). OSR2 has no surge and sway, so those two cards are folded and unavailable ("Not on OSR2"): she is not told about them, nothing is sent to them and they can't be tested. Your limits for them are kept and come back when you switch to SR6.

For each axis you set limits in the Axes view: the fastest speed (cycles per minute, 30 by default), and the smallest and largest swing in percent (10 and 50 by default). They are enforced in the app, whatever she asks for, and playhound's own range and speed ceiling still apply. A **Test** button moves just that axis within its limits. An axis that is off folds to one row; switch it on and it opens (or open it yourself to set its limits first).

Below the cards, **Preview** shows playhound's 3D emulator for your device, moving the axis you touched last at the most she could ever do with your limits: her fastest speed and widest swing. Under it, one sentence per open axis says the same in words (for example "Twist: swings between 10% and 50% of its range, up to 30 cycles a minute."). **Pause** sits beside it. The 3D view loads only when you open an axis; if it can't load, a short note says so and the sentences stay. The preview is only a picture of your own settings: it never reads what the device is doing, never moves it, and works while something plays. It stays still if your system asks for less motion.

She uses the axes you switch on without being asked, gently and inside your limits, and she is told when you switch one on or off, so she picks it up in her next reply.

- `[twist speed 20 depth 40]` sets one axis. `[roll speed x0.5 phase 25]` makes it follow the stroke at half its speed (`x0.5`), with a phase offset.
- `[twist still]` holds that axis still.
- `[pattern circle]` moves several axes together as a named pattern (also `figure8`, `rock`, `swirl`, `off`). `[axes off]` brings every extra axis to the centre and keeps it still.

The tags are never spoken.

**Safety:** **Esc**, the safe word and `[stop]` bring every extra axis to the centre and keep it still. `[edge]` holds them at the centre. Her scripted videos play as they are, and axis tags are ignored while one plays. Ending the session or losing the device eases them to the centre.

It needs playhound 2.4.3 or newer (plugin API 13), a connected device, and the axes switched on in playhound's own device settings. While the axes are on, a line under the status says whether they can move and, if not, why (no device, off in playhound or here, a Stop, a script video); clicking it opens the Axes view. The preview works either way. An axis you switched on here but playhound has off says so on its card.

A Stop in playhound (its Stop button, the gamepad, the phone remote, a cool-down or the idle cut-off) takes the stroke and the axes from her. She moves nothing until you press Start or Allow there, or start a mood; then press **Take back** here. If playhound refuses your Start or Take back, you need not press it again: allow it there within a minute and she takes the device by herself. A script on a playing video still moves the device, and panic stops everything.

**Privacy:** the only new thing sent anywhere is a few more lines in the prompt that already goes to the brain you chose. Nothing else leaves the app.

## Your library (off by default)

With **Let her pick videos** on, she can put on scripted videos from your library: `[play intense]`, `[play came]` (what you finished to before), `[play new]`, `[play maplestar gentle]`… Matching uses the whole library, whatever its size. While a video plays, its script drives the device and she talks over it: when a hard part is coming, when it eases off. While the video's own sound plays, she waits twice as long before breaking a silence.

**Let her see the video** (experimental, off by default) lets you show her the screen with the camera button, or let her turns carry a snapshot. It needs a brain that takes images (abliteration's `abliterated-model-large-flash` does).

**Privacy:** with a cloud brain, what you write, her character, the library overview and the titles she puts on, and any snapshots all go to that service. With a local brain they stay on your PC.

## Her page: a 3D model (new in 0.4.0)

playmate has its own page in playhound's left nav (the figure icon, or **See her** in the panel). It shows a VRM model that moves with every stroke the device is sent: from playmate, a script, a mood, anything. Her lips move with her voice.

- **Standing, toy in hand** (the default): she stands facing you and breathes. Her right hand holds the toy (a sleeve in a case, drawn by playmate: no model file) and goes up and down with the stroke. The toy can stand upright, point towards you, or be hidden. Twist, roll, pitch, surge and sway turn and move it. This works with any VRM model and needs no animation files.
- **A clip:** pick a BVH animation instead. playmate finds the stroke in it (the hips' rhythm) and sets the clip's time from the stroke position, so her body moves with the device instead of the clock. About half of the spicy clips have a stroke it can follow. When her hips don't stroke but a hand does (sitting and stroking), the toy goes in that hand, opening first, and the hand follows the stroke. You can put the toy in either hand or take it away, per clip. The rest (kisses, idles) just play. **Flip** turns a clip's stroke the other way round when it looks backwards. **☆ Star** the clips that look good: they come first in the list, and a switch hides the rest. Many of the clips don't suit this (half of a couple with no one there, idles), so finding the good ones is up to you: **Copy the starred list** (under **Models & clips**) and share it, and good lists can become the built-in picks everyone sees first.
- **Looks at you:** her head and eyes follow the camera, standing or in a clip, as far as a neck turns. Switch it off to see a clip's own head movement.
- **Lip sync** reads her voice as it plays: how loud, and roughly which vowel. Nothing extra is sent anywhere.
- **Her volume** (the slider in her panel, also in her settings): her voice only, 0–150%. The video and playhound keep their own volume, and her lips still move when she's turned down.
- **Models:** add your own `.vrm` files (VRM 0.x or 1.0, from VRoid Hub, Booth and the like). They're kept in playhound's storage on this computer. A VRM file carries its own usage terms. When a model's terms say sexual use isn't allowed, the page says so; it still works, and it's your call.
- **Clips and models from test157t:** the page lists the [Spicy VRM Animations](https://github.com/test157t/Spicy-VRM-Animations) and the [VRM Assets Pack](https://github.com/test157t/VRM-Assets-Pack-For-Silly-Tavern) by [test157t](https://github.com/test157t), made for SillyTavern's VRM extension, plus the pack's six example models. **playmate doesn't include them.** Each clip is downloaded from GitHub the first time you pick it, then kept. A model is downloaded when you press Get. All credit for them goes to their authors. You can also add your own `.bvh` clips (VRM bone names, as SillyTavern's VRM extension uses).

The 3D part (three.js and three-vrm, about 800 KB) is loaded only when the page first opens.

## Characters

Two out of the box, the same character in two languages: **Maki (EN)** and **Маки** (Russian). Edit them in the panel under **Prompts**, add your own, and give each a voice and a language. The main prompt (shared by all characters) is editable too. The technical rules (tags, format) are separate and fixed, so editing the text can't break them.

## Achievements

A few of her own, in playhound's **Stats → Achievements**: your first session, talking to her out loud, her first pick from your library, ten edges, and a session she leads to the end.

## Build

    npm install
    npm run build          # dist/ (a plugin folder) and playmate.zip, for your own use
    npm run dev            # dist/ again on every save: load it in playhound with Settings → Plugins → Load from folder…
    npm run build:public   # release/playmate-<version>.zip and release/manifest.json
    npm test
    npm run typecheck

`npm run build` and `npm run dev` bake any keys in a local `.env` (`VENICE_API_KEY`, `ABLITERATION_API_KEY`, `FISH_API_KEY`) into `playmate.zip` and `dist/` as built-in keys, which is handy for your own copy. **Never share that zip or `dist/`.** `build:public` ignores `.env`.

## Licence

MIT. Use and share it at your own risk; it's adult software that moves a device.

The Axes preview includes the OSR emulator, [osr-emu](https://github.com/ayvasoftware/osr-emu) (MIT, its licence is in the zip as `osr-emu.LICENSE.txt`). Her page includes [three.js](https://threejs.org) (MIT, `three.LICENSE.txt`) and [three-vrm](https://github.com/pixiv/three-vrm) by pixiv (MIT, `three-vrm.LICENSE.txt`). The animations and models it can download from test157t's repositories are not part of playmate and keep their authors' terms.
