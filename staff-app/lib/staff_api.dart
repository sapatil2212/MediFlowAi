import 'dart:async';
import 'dart:convert';
import 'dart:io';

const bookMyTimeOrigin = 'https://bookmytime.tech';

/// Accounts this app accepts.
const signedInRoles = {
  'resto_waiter',
  'resto_manager',
  'resto_floor',
  'resto_admin',
  'admin',
  'doctor',
  'reception',
};

class StaffProfile {
  const StaffProfile({
    required this.id,
    required this.name,
    required this.email,
    required this.role,
    this.phone,
    this.clinicName,
    this.profession,
    this.plan,
    this.photo,
  });

  final String id;
  final String name;
  final String email;
  final String role;
  final String? phone;
  final String? clinicName;
  final String? profession;
  final String? plan;
  final String? photo;

  String get roleLabel => switch (role) {
    'reception' => 'Reception',
    'doctor' => 'Doctor',
    'location' => 'Branch',
    'admin' => 'Clinic admin',
    _ => 'Staff',
  };

  String welcomeLine(String clinic) => switch (role) {
    'doctor' => "You're signed in as a doctor at $clinic.",
    'reception' => "You're signed in as reception at $clinic.",
    'location' => "You're signed in for the $clinic branch.",
    _ => "You're signed in to $clinic.",
  };

  StaffProfile merge(StaffProfile other) {
    return StaffProfile(
      id: other.id.isNotEmpty ? other.id : id,
      name: other.name.isNotEmpty ? other.name : name,
      email: other.email.isNotEmpty ? other.email : email,
      role: other.role.isNotEmpty ? other.role : role,
      phone: _filled(other.phone) ?? phone,
      clinicName: _filled(other.clinicName) ?? clinicName,
      profession: _filled(other.profession) ?? profession,
      plan: _filled(other.plan) ?? plan,
      photo: other.photo ?? photo,
    );
  }

  Map<String, Object?> toJson() => {
    'id': id,
    'name': name,
    'email': email,
    'role': role,
    'phone': phone,
    'clinicName': clinicName,
    'profession': profession,
    'plan': plan,
    'photo': photo,
  };

  static StaffProfile fromJson(Map<String, Object?> json) {
    return StaffProfile(
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      email: json['email']?.toString() ?? '',
      role: json['role']?.toString() ?? '',
      phone: _filled(json['phone']?.toString()),
      clinicName: _filled(json['clinicName']?.toString()),
      profession: _filled(json['profession']?.toString()),
      plan: _filled(json['plan']?.toString() ?? json['subscriptionPlan']?.toString()),
      photo: _filled(json['photo']?.toString()),
    );
  }
}

String? _filled(String? value) {
  final trimmed = value?.trim();
  if (trimmed == null || trimmed.isEmpty) return null;
  return trimmed;
}

class StaffSession {
  const StaffSession({required this.token, required this.expiresAt, required this.profile});

  final String token;
  final DateTime expiresAt;
  final StaffProfile profile;

  bool get isExpired => !expiresAt.isAfter(DateTime.now());

  Map<String, Object?> toJson() => {
    'token': token,
    'expiresAt': expiresAt.toUtc().toIso8601String(),
    'profile': profile.toJson(),
  };

  static StaffSession fromJson(Map<String, Object?> json) {
    final profileJson = json['profile'];
    return StaffSession(
      token: json['token']?.toString() ?? '',
      expiresAt: DateTime.parse(json['expiresAt'].toString()),
      profile: StaffProfile.fromJson(
        profileJson is Map ? Map<String, Object?>.from(profileJson) : const {},
      ),
    );
  }
}

class StaffApiException implements Exception {
  StaffApiException(this.message);
  final String message;

  @override
  String toString() => message;
}

class CurrentUserLookup {
  const CurrentUserLookup._({required this.signedOut, this.profile, this.expiresAt});

  const CurrentUserLookup.signedOut() : this._(signedOut: true);

  const CurrentUserLookup.active(StaffProfile profile, {DateTime? expiresAt})
    : this._(signedOut: false, profile: profile, expiresAt: expiresAt);

  final bool signedOut;
  final StaffProfile? profile;
  final DateTime? expiresAt;
}

typedef HttpClientFactory = HttpClient Function();

class StaffApi {
  StaffApi({this.origin = bookMyTimeOrigin, HttpClientFactory? clientFactory})
    : _clientFactory = clientFactory ?? HttpClient.new;

  final String origin;
  final HttpClientFactory _clientFactory;

  Future<StaffSession> signIn({required String username, required String password}) async {
    final response = await _send(
      method: 'POST',
      path: '/api/staff/login',
      body: {'username': username.trim(), 'password': password},
    );
    final user = response['user'];
    final token = response['token']?.toString() ?? '';
    if (user is! Map || token.isEmpty) {
      throw StaffApiException('Sign-in did not return an account.');
    }
    final profile = StaffProfile.fromJson(Map<String, Object?>.from(user));
    if (!signedInRoles.contains(profile.role)) {
      throw StaffApiException(
        'This app is for restaurant and clinic teams. This login is not one of those.',
      );
    }
    return StaffSession(
      token: token,
      expiresAt: _expiry(response['expiresAt']),
      profile: profile,
    );
  }

  Future<CurrentUserLookup> lookupCurrentUser(String token) async {
    try {
      final response = await _send(method: 'GET', path: '/api/staff/session', token: token);
      final user = response['user'];
      if (user is! Map) return const CurrentUserLookup.signedOut();
      final profile = StaffProfile.fromJson(Map<String, Object?>.from(user));
      if (!signedInRoles.contains(profile.role)) return const CurrentUserLookup.signedOut();
      return CurrentUserLookup.active(profile, expiresAt: _tryExpiry(response['expiresAt']));
    } on StaffApiException catch (error) {
      if (error.message == 'Sign in again.') return const CurrentUserLookup.signedOut();
      rethrow;
    }
  }

  Future<void> signOut(String token) async {
    try {
      await _send(method: 'POST', path: '/api/staff/logout', token: token);
    } on StaffApiException {
      // The phone still forgets the session. The server token expires on its own.
    }
  }

  Future<StaffProfile> saveProfile({required String token, required String name}) async {
    final response = await _send(
      method: 'POST',
      path: '/api/staff/profile',
      token: token,
      body: {'name': name},
    );
    return _profileFrom(response);
  }

  Future<StaffProfile> savePhoto({
    required String token,
    String? dataUri,
    bool remove = false,
  }) async {
    final response = await _send(
      method: 'POST',
      path: '/api/staff/profile/photo',
      token: token,
      body: remove ? {'remove': true} : {'base64': dataUri ?? ''},
    );
    return _profileFrom(response);
  }

  Future<void> changePassword({
    required String token,
    required String currentPassword,
    required String newPassword,
    required String confirmation,
  }) async {
    await _send(
      method: 'POST',
      path: '/api/staff/profile/password',
      token: token,
      body: {
        'currentPassword': currentPassword,
        'newPassword': newPassword,
        'confirmation': confirmation,
      },
    );
  }

  StaffProfile _profileFrom(Map<String, Object?> response) {
    final user = response['user'];
    if (user is! Map) throw StaffApiException('The profile did not come back. Try again.');
    return StaffProfile.fromJson(Map<String, Object?>.from(user));
  }

  /// Authenticated JSON call for the waiter screens.
  Future<Map<String, Object?>> call(
    String method,
    String path, {
    required String token,
    Map<String, Object?>? body,
  }) => _send(method: method, path: path, token: token, body: body);

  Future<Map<String, Object?>> _send({
    required String method,
    required String path,
    String? token,
    Map<String, Object?>? body,
  }) async {
    final client = _clientFactory();
    final payload = body == null ? null : utf8.encode(jsonEncode(body));
    final slow = payload != null && payload.length > 50000;
    final limit = Duration(seconds: slow ? 45 : 12);
    client.connectionTimeout = limit;
    try {
      final uri = Uri.parse('$origin$path');
      final request = method == 'GET' ? await client.getUrl(uri) : await client.postUrl(uri);
      request.headers.set(HttpHeaders.acceptHeader, 'application/json');
      if (token != null && token.isNotEmpty) {
        request.headers.set(HttpHeaders.authorizationHeader, 'Bearer $token');
      }
      if (body != null) {
        request.headers.set(HttpHeaders.contentTypeHeader, 'application/json');
        request.add(payload!);
      }
      final response = await request.close().timeout(limit);
      final text = await response.transform(utf8.decoder).join().timeout(limit);
      return _read(response.statusCode, text, path);
    } on StaffApiException {
      rethrow;
    } on TimeoutException {
      throw StaffApiException("We couldn't reach BookMyTime. Check the internet connection and try again.");
    } on SocketException {
      throw StaffApiException("We couldn't reach BookMyTime. Check the internet connection and try again.");
    } on HandshakeException {
      throw StaffApiException("BookMyTime's secure connection failed. Try again.");
    } on HttpException {
      throw StaffApiException("We couldn't reach BookMyTime. Try again.");
    } finally {
      client.close(force: true);
    }
  }

  Map<String, Object?> _read(int status, String text, String path) {
    if (text.trimLeft().startsWith('<')) {
      throw StaffApiException(
        path.contains('/profile')
            ? 'Profile saving is not on the server yet. The website needs the latest update.'
            : 'BookMyTime is still missing the staff sign-in service. Update the server, then try again.',
      );
    }
    Object? decoded;
    try {
      decoded = text.isEmpty ? null : jsonDecode(text);
    } on FormatException {
      decoded = null;
    }
    final json = decoded is Map ? Map<String, Object?>.from(decoded) : null;
    final message = json?['message']?.toString();
    if (status == 401 && (message == null || message == 'Sign in again.')) {
      throw StaffApiException('Sign in again.');
    }
    if (status >= 400 || json == null || json['ok'] != true) {
      throw StaffApiException(message ?? 'Sign-in could not be completed. Try again.');
    }
    return json;
  }

  DateTime _expiry(Object? value) {
    return _tryExpiry(value) ?? DateTime.now().toUtc().add(const Duration(days: 30));
  }

  DateTime? _tryExpiry(Object? value) {
    if (value == null) return null;
    final parsed = DateTime.tryParse(value.toString());
    return parsed?.toUtc();
  }
}
