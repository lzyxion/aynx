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
```

The version comes from the repository's root `package.json`. There is no release signing yet.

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

Set the two numbers on the stub page and press **상시 알림 수 보내기**, then go home and pull down the notification shade
(`adb shell cmd statusbar expand-notifications`). The keep-alive notification shows `2 running · 1 waiting for permission`
under its title, and nothing when both are 0. The numbers are removed three to five minutes after the page last sent them
(`STALE_AFTER_MS` in `KeepAliveService.kt`), because a WebView in the background stops running soon after.

## Page bridge

The page and the app talk through `addWebMessageListener` under the name `AynxAndroid`, main frame and
gateway origin only. The message format is defined in the header of
`app/src/main/java/io/github/lzyxion/aynx/Bridge.kt`. Change it together with
`src-tauri/src/remote/polyfill.js` and, for the `cred-*` messages, `src-tauri/src/remote/gate/gate.js`.
