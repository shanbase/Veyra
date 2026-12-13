# Veyra Releases

GitHub Releases are the public update source (`latest.json` is what the
desktop/Android updaters poll). Pushing a `vMAJOR.MINOR.PATCH` tag runs
`.github/workflows/release.yml`: it builds the Windows installer and the
signed Android APK, generates `latest.json`, extracts this version's
section from this file as the release notes, and publishes the GitHub
release.

Only the **current** release section is kept in this file. Full history
lives on the GitHub Releases page:
https://github.com/shanbase/Veyra/releases

## How to cut a release

1. **Pick the version bump.** In `package.json`:
   - Web-only change → bump `version` only (use `npm version X.Y.Z --no-git-tag-version`, which syncs `package-lock.json`).
   - Native shell changed (Android plugins/permissions/icons, Electron shell, updater) → bump `version` **and** `minAppVersion` to the same value. `min_app_version` in `latest.json` is the floor below which installed shells are prompted to update; without a bump, existing installs never prompt even though a new APK exists.
2. **Write the changelog section.** Add a `## Veyra X.Y.Z` section at the top of the version sections below (immediately under this process). The heading must match exactly — the workflow extracts everything from that heading to the next `## ` heading as the GitHub release notes and fails the publish if the section is missing. Group changes by user-facing theme; skip internal refactors.
3. **Verify locally.** `npm run lint`, `npm test`, `npm run build`, and the direct-binary typecheck (`node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json`) must pass. Native Java changes are **not** compiled by these — the Android workflow is their compile check, so do not tag until a CI run on the branch commit has gone green.
4. **Commit, tag, push.** One release commit with the version bump + changelog, then:

   ```bash
   git tag vX.Y.Z
   git push origin main vX.Y.Z
   ```

5. **Watch the workflow.** `gh run list` shows the Publish run for the tag; `gh run watch <id>` follows it. Jobs: `build-windows` (Electron NSIS → `VeyraX.Y.Z.exe`), `build-android` (`cap sync` + configure scripts for deeplink/icons/permissions/FCM/calls/updater, then signed APK → `AndroidVeyraX.Y.Z.apk`), `publish` (metadata, notes extraction, `gh release create`).
6. **Verify before announcing.** `gh release view vX.Y.Z` must show all three assets uploaded (`VeyraX.Y.Z.exe`, `AndroidVeyraX.Y.Z.apk`, `latest.json`), and the downloaded `latest.json` must carry the new `version`, correct `min_app_version`, and download URLs/sha256 matching the assets. Do not tell users to update until this passes.

Troubleshooting:

- **Publish fails at "Extract changelog"** — the `## Veyra X.Y.Z` heading in this file is missing or doesn't match the tag exactly.
- **Android build fails on a dependency fetch (HTTP 429)** — transient Maven rate limiting; rerun the workflow.
- **Users not prompted to update** — usually a forgotten `minAppVersion` bump despite a native-shell change (step 1), or the release assets never published (step 6).
- **Hotfix after release:** bump patch version again, repeat the same steps. Never move a published tag.

## Veyra 1.3.10

**Calls**

- Declining a ringing **group** call no longer ends it for everyone —
  the decliner is recorded as a left participant, only their devices are
  told to stop ringing, and the call finalizes once all non-caller
  members decline. 1:1 decline behavior is unchanged.
- Ring surfaces now stop **synchronously** on decline/accept/expire in
  both the native app and on web — previously vibration and the
  full-screen activity could keep running for seconds after the tap.
- Ring TTL aligned end to end at 45s (server, FCM payload, native, web),
  and call-update pushes share the ring's FCM collapse key so a queued
  ring can't resurrect after a terminal update. Ringtone/ringback are
  capped at 50s as a backstop.

**Performance**

- Redis network egress reduced across the board to stay under the
  hosting bandwidth cap: cached API reads over 2 KB are gzip-compressed,
  live-update events no longer travel twice (pub/sub is fallback-only),
  the broadcast retry outbox drains in pages, and conversation member
  lookups are served from a short in-memory layer.

**Chat**

- GIF picker can select and send multiple GIFs in one message.
- Chat videos only mount their player when near the viewport.
- Link previews for klipy.com GIFs now render (Discordbot user agent —
  generic bots get a 403).

Download once published: `Veyra1.3.10.exe`, `AndroidVeyra1.3.10.apk`,
`latest.json` from the GitHub release.

## Veyra 1.3.9

On-device crash logs from 1.3.8 identified the intermittent closed-app
ring crash as `ForegroundServiceDidNotStartInTimeException`: on cold
wakes the service sometimes missed Android's ~5-second `startForeground()`
deadline because main-thread binder work (Telecom invite, phone-account
registration) queued ahead of it — hence "sometimes works closed,
sometimes crashes."

Fixed in 1.3.9: the incoming-call service posts a bare typed
`mediaPlayback` foreground notification as its very first action and
replaces it with the full CallStyle notification moments later; Telecom
presentation and phone-account registration moved off the main thread;
the emergency fallback uses the same bare typed notification (the
untyped overload throws on Android 14+); the stray dismiss backstop that
created a racing service instance is gone. Web-only follow-ups (call
quality defaults and Messenger-style chrome behavior) shipped to `main`
without a version bump, since they deploy through the web app.

Download once published: `Veyra1.3.9.exe`, `AndroidVeyra1.3.9.apk`,
`latest.json` from the GitHub release.
