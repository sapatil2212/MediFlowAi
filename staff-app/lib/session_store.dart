import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'staff_api.dart';

/// One staff session on this phone. The password is never stored.
class SessionStore {
  SessionStore({FlutterSecureStorage? storage})
    : _storage = storage ?? const FlutterSecureStorage();

  static const _key = 'bookmytime_staff_session';
  final FlutterSecureStorage _storage;

  Future<StaffSession?> read() async {
    final raw = await _storage.read(key: _key);
    if (raw == null || raw.isEmpty) return null;
    try {
      final json = jsonDecode(raw);
      if (json is! Map) return null;
      final session = StaffSession.fromJson(Map<String, Object?>.from(json));
      if (session.token.isEmpty || session.isExpired) {
        await clear();
        return null;
      }
      if (!signedInRoles.contains(session.profile.role)) {
        await clear();
        return null;
      }
      return session;
    } on FormatException {
      await clear();
      return null;
    }
  }

  Future<void> write(StaffSession session) {
    return _storage.write(key: _key, value: jsonEncode(session.toJson()));
  }

  Future<void> clear() => _storage.delete(key: _key);
}
