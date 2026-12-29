# Building the phone app

The phone app is this same website, packed inside an iPhone and an Android project with Capacitor 8. There is one codebase. The app talks to the same backend and the same accounts as the website.

## What you need

- iPhone: a Mac with Xcode 26 or newer, and an Apple Developer account ($99 a year). A cloud build service can replace the Mac.
- Android: Android Studio on Windows, Mac or Linux, and a Google Play developer account ($25 once).
- Node 22 or newer, and bun.

## Build and run

```sh
bun install
bun run mobile:sync      # builds the website and copies it into both projects
bun run mobile:ios       # opens Xcode (Mac only)
bun run mobile:android   # opens Android Studio
```

Press Run in Xcode or Android Studio. In Xcode, first pick your team under Signing & Capabilities.

A website change reaches the app only after `mobile:sync` and a new store release. Publishing in Lovable updates the website alone. Backend changes reach both at once, so keep them compatible with older app versions.

## What differs in the app

The code asks `isNativeApp()` in `src/lib/platform.ts`. On the website it is false and nothing below applies.

- Nothing can be bought, and prices and upgrade buttons are hidden. Buy on the website; the app shows what the account already has. `create-checkout` and `customer-portal` calls are also stopped in `src/integrations/supabase/instrumented.ts`.
- There is no sign-up. The app opens on the login page, and marketing pages redirect there.
- Links in emails open the website.
- PDFs and spreadsheets open the phone's share sheet.
- Dictation is off. Voice and video recording stays on.
- LinkedIn posting is manual, and connecting LinkedIn is done on the website.
- There are no push notifications.

## Before the first store release

- [ ] Confirm the app ID `com.brainwiseenterprises.app`. It cannot change after the first upload.
- [ ] Replace the icon. `assets/icon-only.png` was enlarged from a 512 pixel logo. Put a 1024 pixel version in `assets/`, then run `npx @capacitor/assets generate --iconBackgroundColor '#021F36' --splashBackgroundColor '#021F36' --ios --android`.
- [ ] Test on a real iPhone and a real Android phone: login, two-step login, an assessment, a voice and a video answer, a photo upload, a PDF download, the keyboard on long forms, and the Android back button.
- [ ] Fill in the privacy forms in both stores.
- [ ] Give the reviewers a test login.
- [ ] Raise the version for each release: `MARKETING_VERSION` and `CURRENT_PROJECT_VERSION` in Xcode, `versionName` and `versionCode` in `android/app/build.gradle`.

## Known limits

- A practitioner with no report credit cannot order a report in the app, even if an organization contract would cover it.
- An iPhone may clear the app's saved login after a long time unused, so people may need to log in again.
