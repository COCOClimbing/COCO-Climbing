# Video support (1.1.7) — plan and status

Last updated: 2026-11-12. Work lives on the **`video-1.1.7`** branch (uncommitted at the
time of writing — see "Before you start").

## What we decided

- **Feed:** videos autoplay **muted and looping** once mostly on screen, on any connection.
  Only the most visible video plays; it pauses when scrolled away, when the full-screen
  viewer opens, or when the app is backgrounded. Small mute button + length badge ("0:24").
- **Tap:** opens the existing full-screen viewer with **sound** and iOS's native scrubber.
  Swiping between photos and videos works as before.
- **Setting:** Settings → Videos → **Autoplay Videos**, **on by default**, stored per device.
  Off = thumbnail with ▶, nothing plays until tapped. (Optional idea, not built: also pause
  autoplay in iOS Low Power / Low Data Mode.)
- **Uploads:** pick or record up to **60 seconds**, compressed to ~720p
  (a 6s test clip came out at 1.8 MB; expect ~5–10 MB for 30s).
- **Release path:** the video player is native code, so this needs a **new App Store build
  (1.1.7, runtime 1.1.7)** — it can't go out as an OTA update alone.

## Before you start (state of the branch)

- Branch `video-1.1.7` has `app.json` version **1.1.7** and runtimeVersion **1.1.7**, plus
  `expo-video` installed. **Nothing is committed yet** — commit to the branch first.
- **Keep `main` for 1.1.5/1.1.6 OTA fixes.** An `eas update` from this branch only reaches
  runtime 1.1.7 builds. Switch to `main` (`git stash -u` first) for any fix to current users.
- **Temporary debug logging to remove before committing:** `[dbgv]` in `app/friends.tsx`,
  `[dbgs]` in `app/sessions.tsx`, `[dbgu]` in `utils/mediaUpload.ts`
  (`grep -rn "\[dbg" app components utils`).
- Simulator builds need CocoaPods, installed per-user in `~/.gem`. Build with:
  `LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 PATH="$HOME/.gem/ruby/2.6.0/bin:$PATH" npx expo run:ios --device <sim> --no-bundler`

## Done (on the branch)

| Piece | Where |
|---|---|
| Video check (by URL extension) + Autoplay setting | `utils/media.ts` |
| Feed video tile: autoplay, one-at-a-time, mute, length badge | `components/FeedVideo.tsx` |
| Videos in feed strips (shared card + the feed's own cards) | `components/ActivityCard.tsx`, `app/friends.tsx`, `components/SessionCard.tsx` |
| Full-screen viewer video pages (sound, native controls) | `components/PhotoViewer.tsx` |
| First-frame thumbnails with ▶ badge | `components/MediaThumb.tsx` (used in sessions, Log Climb, climb detail, training) |
| Autoplay Videos switch | `app/settings.tsx` |
| Pickers allow video, 60s cap, "too long" alert, compression, `.mp4` upload | `utils/mediaUpload.ts`, `app/sessions.tsx`, `components/LogClimbModal.tsx` |
| Labels: "Add Photo or Video", "Camera" | sessions + Log Climb |

**Already live (on `main` and deployed):** upload worker serves `.mp4` as `video/mp4` and
rejects files over 50 MB (`worker/src/index.ts`, worker version `a8fbcc08`).

## To do

### 1. Fix the upload stall (blocking)
Videos compress fine but the upload never finishes in the simulator (only 1 has ever
succeeded). Ruled out: the worker, bandwidth, compression, stale clips, `fetch` vs Expo's
`uploadAsync`, background vs foreground session.
- **Next test:** a **Release** simulator build (`--configuration Release`), which has no
  Metro/debug network tools. Suspect: Expo's debug network inspector
  (`expo-modules-core/ios/DevTools`) reading the upload body. If Release works, it's
  debug-only and won't affect real users.
- If Release also stalls, keep digging in `utils/mediaUpload.ts` (`uploadVideoFile`).

### 2. Stop duplicate uploads (bug)
The same clip was compressed/uploaded 6 times at once — the session's own upload plus
`reuploadMissingMedia` (`utils/cloudSync.ts:565`) running again before the last run finishes.
Add an in-flight guard (skip a run while one is active; skip uris already uploading).

### 3. Small polish
- "Remove Photo / Remove this photo?" prompts should say video for videos (`app/sessions.tsx`, `components/LogClimbModal.tsx`).
- Optional: Low Power / Low Data Mode pauses autoplay.

### 4. Older app versions
On 1.1.5/1.1.6, feed cards quietly skip videos, but climb detail / training views would show a
broken image. Push a small **OTA from `main`**: show a thumbnail + "Update to watch" for
`.mp4` links. Do this before 1.1.7 is released.

### 5. Own domain for media (instead of `r2.dev`)
`r2.dev` is rate-limited and not meant for production video.
1. **Buy a domain** — Cloudflare dashboard → Domain Registration → Register Domains
   (e.g. `cococlimbing.app` or `.com`, ~$10–15/yr, at cost; no DNS setup needed).
2. **Connect it to the bucket** — R2 → `coco-media` → Settings → Custom Domains →
   Connect Domain → e.g. `media.cococlimbing.app`; wait for **Active**.
   **Leave the r2.dev URL enabled** (all existing links use it).
3. **OTA from `main` first:** the R2 orphan cleanup (`utils/cloudSync.ts:728`, and `:330`)
   only recognises the `r2.dev` prefix — files on a new domain would be treated as unused and
   **deleted**. Teach it both prefixes. Then wait a few days for phones to update.
4. **Switch new uploads:** change `R2_PUBLIC_BASE_URL` in `worker/wrangler.toml` and
   `utils/cloudSync.ts:9`, redeploy the worker (`npx wrangler deploy` in `worker/`; you're logged in).
5. Optional: SQL to rewrite old `r2.dev` links in sessions/climbs/profiles, then disable r2.dev.

### 6. Test on a real phone, then ship
- Commit, then an EAS build of 1.1.7 to **TestFlight** — check sound, camera recording
  (simulator has no camera), scroll performance, data use.
- Retake App Store screenshots if you want one showing video.
- Submit 1.1.7 once 1.1.6 has cleared review.

## Cleanup of test data
- The Test account has a new session with an un-uploaded test clip (a screen recording of
  the COCO feed) — delete it in the app.
- R2 still holds `22720304-…/session_mwas186uix942np8uh8_0.mp4` from the first test
  (removed from the session; the app's orphan cleanup should delete it later).

## Costs (for reference)
R2 free tier: 10 GB storage, 1M writes, 10M reads/month, free downloads. Currently
152 MB / 161 files. ~1,600 compressed 30s clips fit in 10 GB; beyond that ~$0.015/GB/month.
The 5-minute session job and autoplay don't add cost.
