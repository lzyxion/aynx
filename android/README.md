# Aynx for Android

A thin Android shell for the Aynx remote window. It opens your main PC's remote access address
(`https://<name>.ts.net`, served by `tailscale serve`) in a WebView. Every screen is the web client;
the app adds the address screen, an error screen, notifications, downloads, clipboard access, optional
biometric unlock, receiving shares from other apps and an optional foreground service that keeps the connection
open for a short while after you leave the app.

Tailscale must be running on the phone.

## Requirements

- JDK 17 or newer (`JAVA_HOME` set)
- Android SDK with platform `android-36` (`ANDROID_HOME` set, or `sdk.dir` in `local.properties`)

## Build

```
cd android
./gradlew assembleDebug        # app/build/outputs/apk/debug/app-debug.apk
./gradlew testDebugUnitTest    # JVM unit tests
./gradlew assembleRelease      # app/build/outputs/apk/release/app-release-unsigned.apk
```

The version comes from the repository's root `package.json`.

## Release build

`assembleRelease` signs the APK when all four of these environment variables are set:

| Variable | Value |
|---|---|
| `AYNX_ANDROID_KEYSTORE` | path to the keystore file |
| `AYNX_ANDROID_KEYSTORE_PASSWORD` | keystore password |
| `AYNX_ANDROID_KEY_ALIAS` | key alias |
| `AYNX_ANDROID_KEY_PASSWORD` | key password |

With none of them set, the build is unsigned (`app-release-unsigned.apk`). With only some set, the build stops with an error.
A signed build writes `app-release.apk`.

The release workflow (`.github/workflows/release.yml`) builds the signed APK on a version tag and attaches it to the draft
release as `Aynx_<version>_android.apk`. It reads four repository secrets: `ANDROID_KEYSTORE_BASE64` (the keystore file,
base64-encoded), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. The tag stops before any build
if one of them is missing.

Create the keystore once with `keytool` (from the JDK) and keep it outside the repository. `*.keystore` and `*.jks` are
ignored by `android/.gitignore`, but do not keep it in the working tree either. For example:

```
mkdir -p ~/keys
keytool -genkeypair -v -keystore ~/keys/aynx-release.jks -storetype PKCS12 \
  -alias aynx -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=Example"
ls -l ~/keys/aynx-release.jks    # stop here if the file is missing: the next line would store an empty secret
base64 -w0 ~/keys/aynx-release.jks | gh secret set ANDROID_KEYSTORE_BASE64
gh secret set ANDROID_KEYSTORE_PASSWORD
gh secret set ANDROID_KEY_ALIAS --body aynx
gh secret set ANDROID_KEY_PASSWORD
```

Back up the keystore and its passwords. Android installs an update over an existing install only when it is signed with
the same key. If the key is lost or replaced, users must uninstall the app (losing its saved address and biometric
unlock) before installing the new one.

## Debug build against a dev gateway

Only the debug build (`io.github.lzyxion.aynx.dev`, "Aynx Dev") accepts a loopback address over plain
HTTP. Forward the dev gateway's port to the device, then enter the loopback address on the address screen:

```
adb reverse tcp:<port> tcp:<port>
# address: http://127.0.0.1:<port>
```

Release builds only accept `https://` addresses ending in `.ts.net`.

To test the bridge without a real gateway, run the stub (`node android/dev/stub-gateway.mjs 8787` from
the repository root), forward the port the same way and open `http://127.0.0.1:8787`. It serves the real
`polyfill.js`, `gate.js` and `gate.css`. Without a session it shows the unlock screen (master password
`aynx-test`, or the second argument: `node android/dev/stub-gateway.mjs 8787 other-pass`). After unlocking it
shows a page of test buttons, including **Lock** and a master password re-check. Restart it with a different
password to test a saved biometric password that no longer matches. Sessions live in memory, so a restart locks.

Biometric unlock needs a lock screen and an enrolled fingerprint on the emulator: `adb shell locksettings set-pin 1111`,
enroll in Settings while `adb -e emu finger touch 1` stands in for the finger, then `adb shell locksettings clear --old 1111`
when done (that also removes the fingerprints). The prompt is a secure window, so `adb exec-out screencap` shows it black;
`adb emu screenrecord screenshot <file>` captures it.

## Testing shares

The stub page has a share box: it peeks when the app announces a share (`aynx-device-share`), and **공유 확인**
does the same by hand. It reads every file and prints its size and SHA-256. **공유 버리기** discards the share.
The app copies shared files to `cache/share/<sid>/` (check with `adb shell run-as io.github.lzyxion.aynx.dev ls -R cache/share`).

`am` does not copy `EXTRA_STREAM` into the intent's ClipData the way real apps do, so pass the URI as data too or the
read grant does not apply. In Git Bash, prefix these with `MSYS_NO_PATHCONV=1`.

```
APP=io.github.lzyxion.aynx.dev/io.github.lzyxion.aynx.MainActivity
# text (quote text with spaces twice)
adb shell am start -n $APP -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT "'hello there'"
# a file: push it, let the media scanner index it, then share its content:// URI
adb push photo.png /sdcard/Pictures/
adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Pictures/photo.png
adb shell content query --uri content://media/external/images/media --projection _id:_display_name
U=content://media/external/images/media/<id>
adb shell am start -n $APP -a android.intent.action.SEND -t image/png -d $U --eu android.intent.extra.STREAM $U --grant-read-uri-permission
# refused: file:// and the app's own authorities (shown as skipped, or a toast if nothing is left)
adb shell am start -n $APP -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT x --eu android.intent.extra.STREAM file:///sdcard/Pictures/photo.png
```

`am` cannot build the `Uri` list of `SEND_MULTIPLE`. Select several files in the Files app and share them to **Aynx Dev**.
Force-stop the app first (`adb shell am force-stop io.github.lzyxion.aynx.dev`) to test a share that starts the app.

## Testing the status line

The numbers come over the alert stream (see below) as `event: status` frames, so they only show while the foreground
service runs. Set the three numbers and a delay on the stub page and press **상시 알림 수 보내기** (or send them from the PC
as below), go home and pull down the notification shade (`adb shell cmd statusbar expand-notifications`). The keep-alive notification shows
`2 running · 1 waiting for permission · 3 finished` under its title, leaves out any count that is 0, and shows nothing when all three are 0.

On Android 16 QPR1 (API 36.1) and later the notification also asks to be a Live Update, and the status bar shows a chip with
the most urgent count: `Perm 1` (waiting for permission) before `Done 3` (finished) before `Run 2` (running). The choice is
`StatusChip.kt`. When all three are 0 it stops asking, so only the icon shows. Check it with
`adb shell dumpsys notification --noredact`: the record has `android.requestPromotedOngoing=true` and
`android.shortCriticalText`, and the system adds `PROMOTED_ONGOING` to its flags when it promotes it. API 36.0 images have
no Live Updates and show the icon only.

```
curl -X POST http://127.0.0.1:8787/stub/status -d '{"running":2,"waiting":1,"finished":3,"delay":0}'
curl -X POST http://127.0.0.1:8787/stub/status -d '{}'    # unknown: the numbers are removed
```

The numbers are also removed while the stream is down. After reconnecting, the gateway sends the current numbers right
after `hello`.

## Testing alerts

While the app is in the background, the foreground service reads the gateway's alert stream (`GET /remote/alerts`) itself
and shows turn finished, permission and plan approval alerts as phone notifications. The same stream carries the numbers
for the keep-alive notification. It sends the device cookie the WebView
holds for the gateway, so it keeps receiving after the remote window locks. The page skips those three phone notifications
on this device (`__AYNX_DEVICE__.alerts`, true while **Stay connected in the background** is on).

The stub serves the same stream. Its device cookie is issued on the first unlock and survives **Lock**. A third argument
shortens the keep-alive ping for testing (`node android/dev/stub-gateway.mjs 8787 aynx-test 20`). On the stub page, pick
a kind, title, body and delay, press **알림 보내기**, then go home. Alerts can also come from the PC while the phone sleeps:

```
curl -X POST http://127.0.0.1:8787/stub/alert -d '{"kind":"stop","title":"proj · Claude Code","body":"Done","delay":0}'
```

**기기 폐기 흉내** ends the stream and invalidates the device cookie, so the next connect gets `401` and the service stops
trying. To check the wake-up alarm, force idle with `adb shell dumpsys deviceidle force-idle` and send an alert; the
service reconnects when it has heard nothing for 12 minutes and asks for missed alerts with `epoch` and `after`.

## Local server view

A Local server view address (the relay, `https://<name>:8443/` to `:8446/` for a `.ts.net` gateway) does not go to the phone's browser,
which has none of the app's cookies. Whether it comes from `window.open` (`PopupCatcher.kt`) or a main-frame navigation,
the app opens it in `RelayViewer.kt`: a second WebView under a bar with Close, the page title and Reload. It uses the app's
cookies but has no bridge, and its main frame stays on the relay origins. There is one viewer: opening a second relay
address sends it there. A link to the gateway closes it, other http(s)
links go to the phone's browser and other schemes are dropped. File choosers and downloads are ignored. It closes when the
app page starts loading again (including a lock), when the address changes and when either WebView's renderer dies.
The address check is `GateAddress.isRelay` (unit tested).

A debug build against a loopback dev gateway with no Tailscale name gets `http://127.0.0.1:<relay port>` (47824, 47826,
47828 or 47830 from `npm run tauri dev`, 47823, 47825, 47827 or 47829 from a release build) and treats that as the relay.
Forward those ports too: `adb reverse tcp:47824 tcp:47824` and the same for 47826, 47828 and 47830.

## App update

The remote window compares the app's version (`app` in the bridge's `state` reply) with the main PC's and offers an update
only when the main PC is newer. Nothing happens until the person presses **Update**: the page then sends `update-start` with
the version number, and `AppUpdater.kt` downloads
`https://github.com/lzyxion/aynx/releases/download/v<version>/Aynx_<version>_android.apk` into `cache/update/`. It follows
redirects by hand, only to `github.com` or `*.githubusercontent.com` over https, at most 5 times, and stops at 200 MB.

Before installing, it checks that the APK's package name is this app's, its `versionName` is the requested version, its
`versionCode` is higher than the installed one and its signing certificates are the same as the installed app's. Then it
installs with a `PackageInstaller` session that asks for no user action (`UPDATE_PACKAGES_WITHOUT_USER_ACTION`, API 31+).
Android may still show its confirmation once (for example the first time, to allow installing from Aynx). The app shows it
right away when it is in front, otherwise when you return to it. Android closes the app when the update is installed.
The address and checks are `AppUpdate.kt` (unit tested).

Only release builds update themselves (`update:true`). A debug build (`io.github.lzyxion.aynx.dev`) reports its version
with `update:false`, because the release APK cannot replace it.

### Rehearsing on an emulator

Debug builds can replace each other, so the download, the checks and the install can be rehearsed without a release.
Two Gradle properties exist for this and only debug builds read them:

- `-Paynx.updateTestBase=http://127.0.0.1:<port>/stub/update` downloads from that loopback address instead of GitHub
  and makes the debug build report `update:true`.
- `-Paynx.versionOverride=x.y.z` builds with that version instead of the one in `package.json`.

```
# the build to install, and a higher one to serve as Aynx_0.1.16_android.apk
./gradlew assembleDebug -Paynx.updateTestBase=http://127.0.0.1:8787/stub/update
./gradlew assembleDebug -Paynx.updateTestBase=http://127.0.0.1:8787/stub/update -Paynx.versionOverride=0.1.16

AYNX_STUB_APK_DIR=<folder with the higher APK> node android/dev/stub-gateway.mjs 8787
adb reverse tcp:8787 tcp:8787
```

Connect the installed app to `http://127.0.0.1:8787` and use the `update.start(버전)` button of the stub page.
`AYNX_STUB_APK_SLOW=1` sends the APK slowly, for the progress events and cancel. What the emulator showed (API 36):

- The first time, Android says installing from this source is not allowed. After **Settings** and "Allow from this
  source" it returns with "Do you want to update this app?".
- After that the update installs with no confirmation, also when the app went to the background during the download.
- Google Play Protect may ask to scan an app it has not seen. "Don't install app" ends as `failed` / `canceled`.
- The app is closed and not opened again.

A rehearsal does not cover the real GitHub address or APKs signed with the release key. Those need a signed release
build installed on a device and a published release with a higher version.

## Page bridge

The page and the app talk through `addWebMessageListener` under the name `AynxAndroid`, main frame and
gateway origin only. The message format is defined in the header of
`app/src/main/java/io/github/lzyxion/aynx/Bridge.kt`. Change it together with
`src-tauri/src/remote/polyfill.js` and, for the `cred-*` messages, `src-tauri/src/remote/gate/gate.js`.
