# Monthly Grocery Planner

Android app for the monthly cycle: check stock, build the shopping list, estimate cost, shop, update stock.
Based on the `monthly-grocery-planner` skill. One home (Kanjirapally) for now. Bangalore is paused; add it back to HOMES in www/app.js.
All questions are tap choices (Enough / Low / Out, Bought / Not bought, category and unit chips).
Data stays on the phone. Use More > Save backup file now and then.

## Install on Android (no build needed)
Host the `www` folder on any HTTPS site (GitHub Pages works), open it in Chrome on the phone,
then menu > Install app. It runs full screen and offline.

## Build an APK
Push to GitHub. The "Build Android APK" workflow produces `grocery-planner-apk`
(debug APK) under Actions > Artifacts. Or locally, with Android Studio installed:

```bash
npm install && npx cap add android && npx cap sync android && cd android && ./gradlew assembleDebug
```

## Try it on a computer
```bash
npm run serve
```
Then open http://localhost:8123.
