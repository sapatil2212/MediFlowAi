# BookMyTime Staff

Android app for clinic staff and the clinic account. Sign-in uses the same email or phone and password as the BookMyTime website, checked against the live database through `POST /api/staff/login`.

The session token stays on the phone for 30 days, or until Sign out. The password is not stored.

## Build

```powershell
cd staff-app
flutter pub get
flutter build apk --release
```

The APK is written to `build/app/outputs/flutter-apk/app-release.apk`.

The phone can sign in only after this server change is deployed to https://bookmytime.tech.
