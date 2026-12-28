# TextLens

اپ سادهٔ مک برای دانلود یک ویدیوی یوتیوب در هر بار اجرا. شامل پیش‌نمایش خودکار عکس و عنوان، انتخاب کیفیت از فرمت‌های موجود ویدیو، انتخاب پوشه، نمایش پیشرفت، گزارش خطا و لغو دانلود است.

## اجرا

```sh
brew install yt-dlp ffmpeg deno
npm install
npm start
```

## ساخت اپ مک (Apple Silicon)

```sh
npm run build:mac
```

اپ در پوشهٔ `dist` ساخته می‌شود. پیش‌نیازهای yt-dlp و FFmpeg باید روی مک مقصد نیز نصب باشند. خروجی امضای Developer ID ندارد.

فایل‌ها به‌صورت پیش‌فرض در `~/Downloads/TextLens` ذخیره می‌شوند. بالاترین کیفیت موجود به‌صورت پیش‌فرض انتخاب می‌شود و می‌توانید کیفیت دیگری انتخاب کنید. کیفیت انتخاب‌شده رعایت می‌شود؛ MP4 اولویت دارد و در نبود آن، فرمت موجود در همان کیفیت دانلود و با FFmpeg ادغام می‌شود. نام فایل شامل کیفیت است. دانلود پلی‌لیست غیرفعال است. دانلود لغوشده ممکن است فایل موقت باقی بگذارد که برای ادامهٔ دانلود بعدی کاربرد دارد.

فقط محتوایی را دانلود کنید که اجازهٔ دانلودش را دارید. برای ترجمهٔ تدریجی روی یوتیوب، اپ را باز نگه دارید و روی Translate در افزونهٔ TextLens کلیک کنید. فایل نهایی از طریق Subtitle files در دسترس است. این قابلیت به زیرنویس موجود در یوتیوب نیاز دارد.


## YouTube session

Chrome is selected by default. Preview and download use the same browser session and an explicitly located Deno runtime. If YouTube requires verification, use **Open in browser**, sign in and complete verification yourself, then **Retry preview**. Pick the correct Chrome profile if you use several accounts. Safari, Firefox, Brave and Edge are also supported; **No browser session** disables cookie use.

Browser cookies are read locally by yt-dlp; TextLens stores only the browser/profile preference, not cookie values. A macOS Keychain prompt may appear for Chromium browsers. Approve it yourself if you want yt-dlp to read the selected session. Browser verification and account access requirements must be completed by the user; an expired or blocked session can still fail.

References: [yt-dlp cookies](https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp), [JavaScript runtime setup](https://github.com/yt-dlp/yt-dlp/wiki/EJS).


## YouTube subtitles

After loading a preview, choose **YouTube subtitles** below the quality selector. Manual and YouTube automatic tracks are labeled separately; only languages available on that video are offered. **No subtitles** keeps video-only downloading. The selected track is downloaded from YouTube and converted to SRT with FFmpeg, beside the video with the same base name and language suffix, for example `Title [id] 720p.en.srt`. No translation or transcription is performed by TextLens.

If a requested subtitle fails or the SRT file is missing/empty, the app reports an error rather than claiming success; retrying can reuse an already downloaded video. A video without captions shows an explicit unavailable message and remains downloadable without subtitles.


## Download modes and completion

Choose **Audio only · MP3** at the end of the quality menu to download the best available audio and save it as MP3. Subtitle controls are disabled in this mode. Audio downloads support the same progress metrics, completion validation and restart/resume flow. Files use `Title [id] audio.mp3`; the original video is not downloaded when an audio-only stream is available.

Choose **Download subtitles only** after selecting a subtitle language to save only the SRT, without downloading video/audio. The progress bar tracks overall video/audio progress monotonically and reserves completion for output validation. A completion dialog lists the saved files; **Done** resets the form for the next download. Errors and cancellation keep the current form for retrying.


## Subtitle verification runtime

Run `npm run setup:youtube` after installing Python 3, Git and Deno to set up an isolated yt-dlp plus the BgUtils token provider in `~/Library/Application Support/textlens-downloader/runtime`. TextLens uses this backend for both preview and downloading; it generates per-video verification tokens locally on demand. The existing system yt-dlp remains available as a fallback. No network service is exposed.

If verification is blocked or YouTube returns an empty caption list, the UI says that captions could not be verified/returned, rather than asserting that the video has no subtitles. Full extraction warnings remain in Download activity. Token generation does not grant access to private or unauthorized videos.

Provider: https://github.com/Brainicism/bgutil-ytdlp-pot-provider (version 2.0.2); guide: https://github.com/yt-dlp/yt-dlp/wiki/PO-Token-Guide.


## Settings → Updates

Check installed/latest versions, install or update an individual component, or use **Update all**. Components include yt-dlp with its matching EJS scripts, curl-cffi browser compatibility, the subtitle token provider and matching scripts, Python networking/certificate libraries, Deno, and FFmpeg/FFprobe. curl-cffi versions are selected according to yt-dlp compatibility requirements.

Python updates are built and validated in a separate environment; the active pointer changes only after validation succeeds. A failed Python update leaves the previous environment intact. Deno and FFmpeg updates use the existing Homebrew installation. Update operations are blocked while a download or metadata lookup is active, and new downloads/previews are blocked during updates. Installed Python environments are retained so an existing process can finish using its original files.

Electron and the app UI ship together in the built app; they are updated by installing a new app build rather than changing bundled packages at runtime.


## Resume unfinished downloads

The app saves the active URL, format, subtitle selection, output folder and progress atomically. If it closes during a download, the next launch asks whether to **Resume download** or **Not now**. Resuming uses yt-dlp’s continuation support and the existing `.part` / `.ytdl` files; keep these files in the original folder. Completed downloads clear the recovery record. Manually cancelling clears the automatic restart prompt, while keeping partial files for a later manual retry. The most recent download is tracked.

The progress details show current transfer speed, downloaded bytes, the total (marked estimated when necessary), elapsed active time and estimated remaining transfer time. Unknown values are shown as a dash; remaining time can change with connection speed.


## Persian subtitle translation with Codex CLI

Open **Persian subtitles** in the top bar, choose a UTF-8 SRT and click **Translate / resume in Persian**. After a subtitle download, the completion dialog also offers **Translate subtitle to Persian**. The source subtitle is preserved and the edited Persian result is written as `.fa.srt` beside it. Existing outputs use the native save/overwrite dialog.

Codex CLI must be installed and signed in (`codex login`). This Mac uses the CLI bundled with ChatGPT; update ChatGPT to update that CLI. The default model is `gpt-6.1-sol`, configurable on the translation screen. The CLI runs non-interactively with structured JSON output in a read-only sandbox. Subtitle text is sent to the signed-in Codex service and uses that account’s available limits.

The translation instruction explicitly requires faithful, complete and fluent Persian, followed by editorial review for meaning, natural phrasing, spelling, Persian punctuation, half-spaces, and consistent names and terminology. Literary/theatrical tone should remain readable. No dialogue may be omitted, summarized or invented. Context on both sides of each batch and a continuing glossary support continuity. These are model instructions, not a guarantee of perfect translation; review important translations before sharing them.

The app preserves cue start times and corrects overlapping end times before exporting Persian SRT and rejects missing/duplicate IDs, empty translations and responses with no Persian text. Completed batches and measured CLI usage are cached under the app’s `translations` folder, keyed by source contents, model and prompt version. **Pause translation** or closing the app stops the worker; choosing the same source/model and pressing Translate / resume continues from saved batches. The final SRT is exported only after all cues validate. Overlapping or touching end times are capped one millisecond before the next distinct cue starts; simultaneous cues are combined without dropping dialogue. The original source file is never modified. This export cleanup also applies when cached translations are reused.

Reference: [Codex non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode).
