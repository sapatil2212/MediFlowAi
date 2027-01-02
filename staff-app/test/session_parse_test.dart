import 'package:bookmytime_staff/staff_api.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('keeps the account returned by the staff sign-in API', () {
    final session = StaffSession.fromJson({
      'token': 'abc',
      'expiresAt': '2026-02-01T00:00:00.000Z',
      'profile': {
        'id': '1',
        'name': 'Priya Desk',
        'email': 'priya@clinic.test',
        'role': 'reception',
        'clinicName': 'City Clinic',
        'plan': 'Premium',
      },
    });
    expect(session.profile.roleLabel, 'Reception');
    expect(session.profile.clinicName, 'City Clinic');
    expect(session.profile.welcomeLine('City Clinic'), "You're signed in as reception at City Clinic.");
    expect(signedInRoles.contains('resto_waiter'), isTrue);
    expect(signedInRoles.contains('admin'), isFalse);
    expect(signedInRoles.contains('doctor'), isFalse);
  });
}
