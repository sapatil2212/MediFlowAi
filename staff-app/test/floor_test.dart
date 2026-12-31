import 'package:bookmytime_staff/floor.dart';
import 'package:bookmytime_staff/ui/glass.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('only restaurant floor roles open the waiter app', () {
    expect(isFloorRole('resto_waiter'), isTrue);
    expect(isFloorRole('resto_manager'), isTrue);
    expect(isFloorRole('reception'), isFalse);
    expect(isFloorRole('admin'), isFalse);
  });

  test('call requests keep the server alert flag and a readable label', () {
    final call = CallRequest({
      'id': 'r1',
      'table': 'T4',
      'type': 'waiter',
      'status': 'open',
      'alert': true,
    });
    expect(call.alert, isTrue);
    expect(call.label, 'Calling the waiter');
    final bill = CallRequest({'id': 'r2', 'table': 'T5', 'type': 'bill', 'status': 'open'});
    expect(bill.alert, isFalse);
  });

  test('kitchen tickets and tables parse', () {
    final ticket = KitchenTicket({
      'id': 'o1',
      'orderNo': 12,
      'table': 'T1',
      'lane': 'new',
      'ageMinutes': 12,
      'items': [
        {'name': 'Paneer Tikka', 'quantity': 2, 'diet': 'veg'},
      ],
    });
    expect(ticket.items.single.name, 'Paneer Tikka');
    expect(ticket.ageMinutes, 12);
    final tables = TablesData({
      'currency': 'INR',
      'tables': [
        {'id': 't1', 'name': 'T1', 'seats': 4, 'status': 'occupied', 'openMinor': 25000},
      ],
    });
    expect(tables.tables.single.openMinor, 25000);
  });

  test('money uses Indian grouping for rupees', () {
    expect(money(25000, 'INR'), '₹250');
    expect(money(123456789, 'INR'), '₹12,34,567.89');
    expect(money(150000, 'USD'), r'$1,500');
  });
}
