import 'staff_api.dart';

int _int(Object? value) => value is num ? value.toInt() : int.tryParse('$value') ?? 0;
String _str(Object? value) => value == null ? '' : value.toString();
List<Map<String, Object?>> _list(Object? value) => value is List
    ? value.whereType<Map>().map((item) => Map<String, Object?>.from(item)).toList()
    : <Map<String, Object?>>[];

class ClinicVisit {
  ClinicVisit(Map<String, Object?> json)
    : id = _str(json['id']),
      name = _str(json['name']),
      phone = _str(json['phone']),
      time = _str(json['time']),
      status = _str(json['status']),
      tokenNo = _int(json['tokenNo']),
      reason = _str(json['reason']),
      doctor = _str(json['doctor']);

  final String id;
  final String name;
  final String phone;
  final String time;
  final String status;
  final int tokenNo;
  final String reason;
  final String doctor;
}

class ClinicDay {
  ClinicDay(Map<String, Object?> json)
    : waiting = _int(json['waiting']),
      completed = _int(json['completed']),
      cancelled = _int(json['cancelled']),
      visits = _list(json['appointments']).map(ClinicVisit.new).toList();

  final int waiting;
  final int completed;
  final int cancelled;
  final List<ClinicVisit> visits;
}

class ClinicApi {
  ClinicApi(this.api, this.token);

  final StaffApi api;
  final String token;

  Future<ClinicDay> today() async {
    final body = await api.call('GET', '/api/staff/clinic/today', token: token);
    return ClinicDay(body);
  }

  Future<ClinicDay> setStatus(String id, String status) async {
    final body = await api.call(
      'POST',
      '/api/staff/clinic/appointments',
      token: token,
      body: {'id': id, 'status': status},
    );
    return ClinicDay(body);
  }

  Future<ClinicMenu> menu() async {
    try {
      final body = await api.call('GET', '/api/staff/clinic/menu', token: token);
      return ClinicMenu(body);
    } on StaffApiException catch (error) {
      if (error.message == 'Not found') {
        throw StaffApiException('The clinic menu is not on the server yet. Update bookmytime.tech, then pull to refresh.');
      }
      rethrow;
    }
  }

  Future<ClinicDesk> desk(String section) async {
    final body = await api.call('GET', '/api/staff/clinic/desk?section=$section', token: token);
    return ClinicDesk(body);
  }

  Future<Map<String, Object?>> profile() async => api.call('GET', '/api/staff/clinic/profile', token: token);

  Future<void> saveProfile(Map<String, Object?> body) async {
    await api.call('POST', '/api/staff/clinic/profile', token: token, body: body);
  }

  Future<void> addPatient(Map<String, Object?> body) async {
    await api.call('POST', '/api/staff/clinic/patients', token: token, body: body);
  }

  Future<void> saveDoctor(Map<String, Object?> body) async {
    await api.call('POST', '/api/staff/clinic/doctors', token: token, body: body);
  }
}

class ClinicSection {
  ClinicSection(Map<String, Object?> json)
    : id = _str(json['id']),
      label = _str(json['label']);

  final String id;
  final String label;
}

class ClinicMenu {
  ClinicMenu(Map<String, Object?> json)
    : role = _str(json['role']),
      title = _str(json['title']),
      sections = _list(json['sections']).map(ClinicSection.new).toList();

  final String role;
  final String title;
  final List<ClinicSection> sections;
}

class ClinicItem {
  ClinicItem(Map<String, Object?> json)
    : id = _str(json['id']),
      title = _str(json['title']),
      subtitle = _str(json['subtitle']),
      meta = _str(json['meta']),
      kind = _str(json['kind']);

  final String id;
  final String title;
  final String subtitle;
  final String meta;
  final String kind;
}

class ClinicDesk {
  ClinicDesk(Map<String, Object?> json) : items = _list(json['items']).map(ClinicItem.new).toList();

  final List<ClinicItem> items;
}
