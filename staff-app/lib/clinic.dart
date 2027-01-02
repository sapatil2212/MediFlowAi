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
}
