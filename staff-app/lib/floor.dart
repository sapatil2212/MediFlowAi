import 'staff_api.dart';

int _int(Object? value) => value is num ? value.toInt() : int.tryParse('$value') ?? 0;
String _str(Object? value) => value == null ? '' : value.toString();
List<Map<String, Object?>> _list(Object? value) => value is List
    ? value.whereType<Map>().map((item) => Map<String, Object?>.from(item)).toList()
    : <Map<String, Object?>>[];

bool isFloorRole(String role) => role == 'resto_waiter' || role == 'resto_manager' || role == 'resto_floor';

class FloorTable {
  FloorTable(Map<String, Object?> json)
    : id = _str(json['id']),
      name = _str(json['name']),
      area = _str(json['area']),
      seats = _int(json['seats']),
      enabled = json['enabled'] != false,
      status = _str(json['status']),
      activeOrders = _int(json['activeOrders']),
      openMinor = _int(json['openMinor']);

  final String id;
  final String name;
  final String area;
  final int seats;
  final bool enabled;
  final String status;
  final int activeOrders;
  final int openMinor;
}

class TablesData {
  TablesData(Map<String, Object?> json)
    : currency = _str(json['currency']).isEmpty ? 'INR' : _str(json['currency']),
      tables = _list(json['tables']).map(FloorTable.new).toList();

  final String currency;
  final List<FloorTable> tables;
}

class KitchenItem {
  KitchenItem(Map<String, Object?> json)
    : name = _str(json['name']),
      quantity = _int(json['quantity']),
      note = _str(json['note']),
      diet = _str(json['diet']);

  final String name;
  final int quantity;
  final String note;
  final String diet;
}

class KitchenTicket {
  KitchenTicket(Map<String, Object?> json)
    : id = _str(json['id']),
      orderNo = _int(json['orderNo']),
      table = _str(json['table']),
      status = _str(json['status']),
      lane = _str(json['lane']),
      note = _str(json['note']),
      ageMinutes = _int(json['ageMinutes']),
      delayMinutes = json['delayMinutes'] == null ? null : _int(json['delayMinutes']),
      items = _list(json['items']).map(KitchenItem.new).toList();

  final String id;
  final int orderNo;
  final String table;
  final String status;
  final String lane;
  final String note;
  final int ageMinutes;
  final int? delayMinutes;
  final List<KitchenItem> items;
}

class WaitTicket {
  WaitTicket(Map<String, Object?> json)
    : id = _str(json['id']),
      tokenNo = _int(json['tokenNo']),
      name = _str(json['name']),
      phone = _str(json['phone']),
      status = _str(json['status']),
      partySize = _int(json['partySize']),
      tableName = _str(json['tableName']),
      tableId = _str(json['tableId']),
      whatsapp = _str(json['whatsapp']),
      createdAt = DateTime.tryParse(_str(json['createdAt'])),
      calledAt = DateTime.tryParse(_str(json['calledAt']));

  final String id;
  final int tokenNo;
  final String name;
  final String phone;
  final String status;
  final int partySize;
  final String tableName;
  final String tableId;
  final String whatsapp;
  final DateTime? createdAt;
  final DateTime? calledAt;
}

class WaitTable {
  WaitTable(Map<String, Object?> json)
    : id = _str(json['id']),
      name = _str(json['name']),
      seats = _int(json['seats']),
      status = _str(json['status']);

  final String id;
  final String name;
  final int seats;
  final String status;
}

class WaitingData {
  WaitingData(Map<String, Object?> json)
    : joinUrl = _str(json['joinUrl']),
      tables = _list(json['tables']).map(WaitTable.new).toList(),
      tickets = _list(json['tickets']).map(WaitTicket.new).toList();

  final String joinUrl;
  final List<WaitTable> tables;
  final List<WaitTicket> tickets;
}

class Dish {
  Dish(Map<String, Object?> json)
    : id = _str(json['id']),
      name = _str(json['name']),
      description = _str(json['description']),
      priceMinor = _int(json['priceMinor']),
      diet = _str(json['diet']),
      prepMinutes = json['prepMinutes'] == null ? null : _int(json['prepMinutes']),
      photoUrl = _str(json['photoUrl']).isEmpty ? null : _str(json['photoUrl']),
      available = json['available'] != false,
      chefsPick = json['chefsPick'] == true,
      categoryId = json['categoryId'] == null ? null : _str(json['categoryId']),
      sort = _int(json['sort']);

  final String id;
  final String name;
  final String description;
  final int priceMinor;
  final String diet;
  final int? prepMinutes;
  final String? photoUrl;
  final bool available;
  final bool chefsPick;
  final String? categoryId;
  final int sort;
}

class MenuCategory {
  MenuCategory(Map<String, Object?> json)
    : id = _str(json['id']),
      name = _str(json['name']),
      description = _str(json['description']),
      sort = _int(json['sort']),
      showOnQr = json['showOnQr'] != false;

  final String id;
  final String name;
  final String description;
  final int sort;
  final bool showOnQr;
}

class MenuData {
  MenuData(Map<String, Object?> json)
    : currency = _str(json['currency']).isEmpty ? 'INR' : _str(json['currency']),
      categories = _list(json['categories']).map(MenuCategory.new).toList(),
      dishes = _list(json['dishes']).map(Dish.new).toList(),
      canEdit = json['canEdit'] == true;

  final String currency;
  final List<MenuCategory> categories;
  final List<Dish> dishes;
  final bool canEdit;
}

class TableQr {
  TableQr(Map<String, Object?> json)
    : id = _str(json['id']),
      name = _str(json['name']),
      area = _str(json['area']),
      url = _str(json['url']);

  final String id;
  final String name;
  final String area;
  final String url;
}

class QrData {
  QrData(Map<String, Object?> json)
    : restaurantName = _str(json['restaurantName']),
      codes = _list(json['codes']).map(TableQr.new).toList(),
      wifiName = json['wifi'] is Map ? _str((json['wifi'] as Map)['ssid']) : '',
      wifiPassword = json['wifi'] is Map ? _str((json['wifi'] as Map)['password']) : '';

  final String restaurantName;
  final List<TableQr> codes;
  final String wifiName;
  final String wifiPassword;
}

class CallRequest {
  CallRequest(Map<String, Object?> json)
    : id = _str(json['id']),
      table = _str(json['table']),
      type = _str(json['type']),
      note = _str(json['note']),
      status = _str(json['status']),
      createdAt = DateTime.tryParse(_str(json['createdAt'])),
      assigneeName = _str(json['assigneeName']),
      alert = json['alert'] == true;

  final String id;
  final String table;
  final String type;
  final String note;
  final String status;
  final DateTime? createdAt;
  final String assigneeName;
  final bool alert;

  String get label => switch (type) {
    'waiter' => 'Calling the waiter',
    'bill' => 'Asking for the bill',
    'water' => 'Needs water',
    'cleaning' => 'Table cleaning',
    _ => 'Needs help',
  };
}

class HomeData {
  HomeData(Map<String, Object?> json)
    : restaurantName = _str(json['restaurantName']),
      openCalls = _int(json['openCalls']),
      tablesTotal = _int((json['tables'] as Map?)?['total']),
      tablesOccupied = _int((json['tables'] as Map?)?['occupied']),
      tablesAvailable = _int((json['tables'] as Map?)?['available']),
      kitchenNew = _int((json['kitchen'] as Map?)?['new']),
      kitchenPreparing = _int((json['kitchen'] as Map?)?['preparing']),
      kitchenReady = _int((json['kitchen'] as Map?)?['ready']);

  final String restaurantName;
  final int openCalls;
  final int tablesTotal;
  final int tablesOccupied;
  final int tablesAvailable;
  final int kitchenNew;
  final int kitchenPreparing;
  final int kitchenReady;
}

/// Thin typed wrapper over the waiter endpoints.
class FloorApi {
  FloorApi(this.api, this.token);

  final StaffApi api;
  final String token;

  static const _base = '/api/staff/restaurant';

  Future<Map<String, Object?>> _get(String route) => api.call('GET', '$_base/$route', token: token);

  Future<HomeData> home() async => HomeData(await _get('home'));
  Future<TablesData> tables() async => TablesData(await _get('tables'));
  Future<List<KitchenTicket>> kitchen() async =>
      _list((await _get('kitchen'))['tickets']).map(KitchenTicket.new).toList();
  Future<WaitingData> waiting() async => WaitingData(await _get('waiting'));
  Future<MenuData> menu() async => MenuData(await _get('menu'));

  Future<void> saveDish(Map<String, Object?> body) async {
    await api.call('POST', '$_base/menu', token: token, body: {'action': 'save-dish', ...body});
  }

  Future<void> deleteDish(String id) async {
    await api.call('POST', '$_base/menu', token: token, body: {'action': 'delete-dish', 'id': id});
  }

  Future<void> setDishAvailable(String id, bool available) async {
    await api.call('POST', '$_base/menu', token: token, body: {'action': 'available', 'id': id, 'available': available});
  }

  Future<void> saveCategory(Map<String, Object?> body) async {
    await api.call('POST', '$_base/menu', token: token, body: {'action': 'save-category', ...body});
  }

  Future<void> deleteCategory(String id) async {
    await api.call('POST', '$_base/menu', token: token, body: {'action': 'delete-category', 'id': id});
  }
  Future<QrData> qr() async => QrData(await _get('qr'));
  Future<List<CallRequest>> calls() async =>
      _list((await _get('calls'))['requests']).map(CallRequest.new).toList();

  Future<void> setCall(String id, String status) async {
    await api.call(
      'POST',
      '$_base/calls',
      token: token,
      body: {'id': id, 'status': status},
    );
  }

  Future<void> _post(String route, Map<String, Object?> body) async {
    await api.call('POST', '$_base/$route', token: token, body: body);
  }

  Future<String> _postNote(String route, Map<String, Object?> body) async {
    final response = await api.call('POST', '$_base/$route', token: token, body: body);
    return _str(response['message']);
  }

  Future<void> setTableStatus(String id, String status) =>
      _post('tables', {'action': 'status', 'id': id, 'status': status});

  Future<void> setTableEnabled(String id, bool enabled) =>
      _post('tables', {'action': 'enabled', 'id': id, 'enabled': enabled});

  Future<void> deleteTable(String id) => _post('tables', {'action': 'delete', 'id': id});

  Future<void> addTable({required String name, required int seats, required String area}) =>
      _post('tables', {'action': 'add', 'name': name, 'seats': seats, 'area': area});

  Future<void> setOrderStatus(String id, String status, {String reason = ''}) =>
      _post('kitchen', {'id': id, 'status': status, 'reason': reason});

  Future<String> callNextGuest() => _postNote('waiting', {'action': 'next'});

  Future<String> updateGuest({
    required String id,
    String? name,
    String? phone,
    int? partySize,
    String? status,
    String? tableId,
  }) {
    final body = <String, Object?>{'action': 'update', 'id': id};
    if (name != null) body['name'] = name;
    if (phone != null) body['phone'] = phone;
    if (partySize != null) body['partySize'] = partySize;
    if (status != null) body['status'] = status;
    if (tableId != null) body['tableId'] = tableId;
    return _postNote('waiting', body);
  }

  Future<String> deleteGuest(String id) => _postNote('waiting', {'action': 'delete', 'id': id});

  Future<String> resendGuestWhatsApp(String id, {required bool joined}) => _postNote('waiting', {
    'action': 'resend',
    'id': id,
    'kind': joined ? 'joined' : 'called',
  });

  Future<BillsData> bills() async => BillsData(await _get('bills'));

  Future<BillResult> generateBill(String tableId) async =>
      BillResult(await api.call('POST', '$_base/bills', token: token, body: {'tableId': tableId}));

  Future<BillResult> quickBill({required String name, required String phone, required num amount}) async =>
      BillResult(
        await api.call('POST', '$_base/bills', token: token, body: {
          'action': 'quick',
          'name': name,
          'phone': phone,
          'amount': amount,
        }),
      );

  Future<void> collectPayment({
    required String id,
    required String method,
    required num amount,
    String reference = '',
  }) async {
    await api.call('POST', '$_base/bills', token: token, body: {
      'action': 'collect',
      'id': id,
      'method': method,
      'amount': amount,
      'reference': reference,
    });
  }

  Future<SalesData> sales() async => SalesData(await _get('sales'));

  Future<DeskSection> admin(String section) async =>
      DeskSection(await api.call('GET', '$_base/admin?section=$section', token: token));

  Future<Map<String, Object?>> setup() async => api.call('GET', '$_base/setup', token: token);

  Future<void> saveSetup(Map<String, Object?> body) async {
    await api.call('POST', '$_base/setup', token: token, body: body);
  }

  Future<void> setBookingStatus(String id, String status) async {
    await api.call('POST', '$_base/admin', token: token, body: {'id': id, 'status': status});
  }
}

class OpenBill {
  OpenBill(Map<String, Object?> json)
    : tableId = _str(json['tableId']),
      table = _str(json['table']),
      area = _str(json['area']),
      guest = _str(json['guest']),
      orders = _int(json['orders']),
      totalMinor = _int(json['totalMinor']),
      dueMinor = _int(json['dueMinor']);

  final String tableId;
  final String table;
  final String area;
  final String guest;
  final int orders;
  final int totalMinor;
  final int dueMinor;
}

class BillLine {
  BillLine(Map<String, Object?> json)
    : name = _str(json['name']),
      quantity = _int(json['quantity']),
      lineTotalMinor = _int(json['lineTotalMinor']);

  final String name;
  final int quantity;
  final int lineTotalMinor;
}

class PayOrder {
  PayOrder(Map<String, Object?> json)
    : id = _str(json['id']),
      orderNo = _int(json['orderNo']),
      tableId = _str(json['tableId']),
      table = _str(json['table']),
      area = _str(json['area']),
      guest = _str(json['guest']),
      phone = _str(json['phone']),
      status = _str(json['status']),
      paymentStatus = _str(json['paymentStatus']),
      totalMinor = _int(json['totalMinor']),
      paidMinor = _int(json['paidMinor']),
      dueMinor = _int(json['dueMinor']),
      claimRef = _str(json['claimRef']),
      claimed = json['claimed'] == true,
      lines = _list(json['lines']).map(BillLine.new).toList();

  final String id;
  final int orderNo;
  final String tableId;
  final String table;
  final String area;
  final String guest;
  final String phone;
  final String status;
  final String paymentStatus;
  final int totalMinor;
  final int paidMinor;
  final int dueMinor;
  final String claimRef;
  final bool claimed;
  final List<BillLine> lines;
}

class RecentPayment {
  RecentPayment(Map<String, Object?> json)
    : id = _str(json['id']),
      orderNo = _int(json['orderNo']),
      table = _str(json['table']),
      guest = _str(json['guest']),
      phone = _str(json['phone']),
      method = _str(json['method']),
      amountMinor = _int(json['amountMinor']),
      reference = _str(json['reference']),
      refunded = json['refunded'] == true,
      orderTotalMinor = _int(json['orderTotalMinor']),
      orderPaidMinor = _int(json['orderPaidMinor']);

  final String id;
  final int orderNo;
  final String table;
  final String guest;
  final String phone;
  final String method;
  final int amountMinor;
  final String reference;
  final bool refunded;
  final int orderTotalMinor;
  final int orderPaidMinor;
}

class BillsData {
  BillsData(Map<String, Object?> json)
    : currency = _str(json['currency']).isEmpty ? 'INR' : _str(json['currency']),
      methods = json['methods'] is List
          ? (json['methods'] as List).map((item) => item.toString()).where((item) => item.isNotEmpty).toList()
          : const <String>['cash', 'upi', 'card', 'online', 'other'],
      bills = _list(json['bills']).map(OpenBill.new).toList(),
      openOrders = _list(json['openOrders']).map(PayOrder.new).toList(),
      payments = _list(json['payments']).map(RecentPayment.new).toList();

  final String currency;
  final List<String> methods;
  final List<OpenBill> bills;
  final List<PayOrder> openOrders;
  final List<RecentPayment> payments;
}

class BillResult {
  BillResult(Map<String, Object?> json)
    : table = _str(json['table']),
      guest = _str(json['guest']),
      orderNo = _int(json['orderNo']),
      totalMinor = _int(json['totalMinor']),
      currency = _str(json['currency']).isEmpty ? 'INR' : _str(json['currency']),
      whatsapp = _str(json['whatsapp']);

  final String table;
  final String guest;
  final int orderNo;
  final int totalMinor;
  final String currency;
  final String whatsapp;
}

class SalesData {
  SalesData(Map<String, Object?> json)
    : currency = _str(json['currency']).isEmpty ? 'INR' : _str(json['currency']),
      collectedMinor = _int(json['collectedMinor']),
      payments = _int(json['payments']);

  final String currency;
  final int collectedMinor;
  final int payments;
}

class DeskItem {
  DeskItem(Map<String, Object?> json)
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

class DeskSection {
  DeskSection(Map<String, Object?> json)
    : title = _str(json['title']),
      items = _list(json['items']).map(DeskItem.new).toList();

  final String title;
  final List<DeskItem> items;
}
