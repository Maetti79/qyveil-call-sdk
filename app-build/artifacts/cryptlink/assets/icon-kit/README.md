# CryptLink eye icon

An open eye with a keyhole pupil. Exact app colors: green `#5BFF45` on black `#000000`.

- `cryptlink-eye.svg`: editable, square vector master.
- `cryptlink-eye-transparent.svg`: transparent symbol for other backgrounds.
- `cryptlink-eye-{size}.png`: opaque RGB PNG exports from 16 to 1024 pixels.
- `ios-app-icon-1024.png`: opaque 1024px iOS source, no baked-in rounded corners. Expo generates the required native sizes during an iOS build.
- `expo-project-icon-1024.png`: same source for Expo's project icon. It does not replace the Expo Go application's own home-screen icon.
- `adaptive-icon.png`: transparent Android foreground with mask-safe padding.
- `monochrome-icon.png`: white alpha silhouette for Android themed icons.
- `apple-touch-icon.png`: 180px web home-screen export.
- `favicon.png`: 48px web icon.

Configured assets are in `../images/` and referenced by `app.json`. Rebuild using `node artifacts/cryptlink/scripts/export-icons.mjs` from the workspace root (ImageMagick required).

iOS/Android launcher icons and native splash screens require a new native build/install. Expo Go can preview project metadata but retains its own launcher icon. Clear browser favicon caches if an old favicon remains visible.