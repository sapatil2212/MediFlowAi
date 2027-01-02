import 'package:flutter/material.dart';

import '../../floor.dart';
import '../../staff_api.dart';
import '../glass.dart';

Map<String, Object?> _map(Object? value) => value is Map ? Map<String, Object?>.from(value) : <String, Object?>{};
List<Map<String, Object?>> _rows(Object? value) => value is List
    ? value.whereType<Map>().map((item) => Map<String, Object?>.from(item)).toList()
    : <Map<String, Object?>>[];
String _text(Object? value) => value == null ? '' : value.toString();
bool _on(Object? value) => value == true;
double _num(Object? value) => value is num ? value.toDouble() : double.tryParse('$value') ?? 0;

class _SetupLoader extends StatefulWidget {
  const _SetupLoader({required this.api, required this.title, required this.builder});

  final FloorApi api;
  final String title;
  final Widget Function(BuildContext context, Map<String, Object?> data, VoidCallback reload) builder;

  @override
  State<_SetupLoader> createState() => _SetupLoaderState();
}

class _SetupLoaderState extends State<_SetupLoader> {
  Map<String, Object?>? _data;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final data = await widget.api.setup();
      if (!mounted) return;
      setState(() {
        _data = data;
        _error = null;
      });
    } on StaffApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final data = _data;
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: SafeArea(
        child: data == null
            ? Center(child: _error == null ? const CircularProgressIndicator(color: Palette.violet) : Text(_error!))
            : widget.builder(context, data, _load),
      ),
    );
  }
}

class BillingSetupPage extends StatelessWidget {
  const BillingSetupPage({super.key, required this.api});

  final FloorApi api;

  @override
  Widget build(BuildContext context) {
    return AuroraBackground(
      child: _SetupLoader(
        api: api,
        title: 'Billing Setup',
        builder: (context, data, reload) => _BillForm(api: api, data: data, onSaved: reload),
      ),
    );
  }
}

class _BillForm extends StatefulWidget {
  const _BillForm({required this.api, required this.data, required this.onSaved});

  final FloorApi api;
  final Map<String, Object?> data;
  final VoidCallback onSaved;

  @override
  State<_BillForm> createState() => _BillFormState();
}

class _BillFormState extends State<_BillForm> {
  late final bill = _map(widget.data['bill']);
  late final ops = _map(widget.data['ops']);
  late final _name = TextEditingController(text: _text(bill['businessName']));
  late final _address = TextEditingController(text: _text(bill['address']));
  late final _contact = TextEditingController(text: _text(bill['contact']));
  late final _taxId = TextEditingController(text: _text(bill['taxId']));
  late final _terms = TextEditingController(text: _text(bill['terms']));
  late final _upi = TextEditingController(text: _text(ops['upiId']));
  late final _upiName = TextEditingController(text: _text(ops['upiName']));
  late List<Map<String, String>> _taxes = _rows(bill['taxes'])
      .map((line) => {'name': _text(line['name']), 'percent': _text(line['percent'])})
      .toList();
  bool _busy = false;

  @override
  void dispose() {
    for (final box in [_name, _address, _contact, _taxId, _terms, _upi, _upiName]) {
      box.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    setState(() => _busy = true);
    try {
      await widget.api.saveSetup({
        'action': 'save-bill',
        'businessName': _name.text.trim(),
        'address': _address.text.trim(),
        'contact': _contact.text.trim(),
        'taxId': _taxId.text.trim(),
        'terms': _terms.text.trim(),
        'upiId': _upi.text.trim(),
        'upiName': _upiName.text.trim(),
        'taxes': [
          for (final line in _taxes)
            if (line['name']!.trim().isNotEmpty)
              {'name': line['name']!.trim(), 'hundredths': ((_num(line['percent'])) * 100).round()},
        ],
      });
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Billing setup saved')));
      widget.onSaved();
    } on StaffApiException catch (error) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListView(
      padding: const EdgeInsets.fromLTRB(20, 12, 20, 32),
      children: [
        Row(
          children: [
            IconButton(onPressed: () => Navigator.pop(context), icon: const Icon(Icons.arrow_back_rounded)),
            const Expanded(child: Text('Billing Setup', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800))),
          ],
        ),
        const Text('This is the name and tax printed on the bill.', style: TextStyle(color: Palette.muted)),
        const SizedBox(height: 12),
        TextField(controller: _name, decoration: const InputDecoration(labelText: 'Business name')),
        TextField(controller: _address, decoration: const InputDecoration(labelText: 'Address')),
        TextField(controller: _contact, decoration: const InputDecoration(labelText: 'Contact')),
        TextField(controller: _taxId, decoration: const InputDecoration(labelText: 'GST / tax ID')),
        TextField(controller: _upi, decoration: const InputDecoration(labelText: 'UPI ID')),
        TextField(controller: _upiName, decoration: const InputDecoration(labelText: 'UPI name')),
        TextField(controller: _terms, maxLines: 3, decoration: const InputDecoration(labelText: 'Terms on the bill')),
        const SizedBox(height: 12),
        const Text('Taxes', style: TextStyle(fontWeight: FontWeight.w800)),
        for (final line in _taxes)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text('${line['name']} · ${line['percent']}%'),
            trailing: IconButton(
              onPressed: () => setState(() => _taxes = _taxes.where((item) => item != line).toList()),
              icon: const Icon(Icons.close_rounded),
            ),
          ),
        _TaxAdder(onAdd: (name, percent) => setState(() => _taxes = [..._taxes, {'name': name, 'percent': percent}])),
        const SizedBox(height: 8),
        FilledButton(onPressed: _busy ? null : _save, child: Text(_busy ? 'Saving…' : 'Save billing setup')),
      ],
    );
  }
}

class _TaxAdder extends StatefulWidget {
  const _TaxAdder({required this.onAdd});

  final void Function(String name, String percent) onAdd;

  @override
  State<_TaxAdder> createState() => _TaxAdderState();
}

class _TaxAdderState extends State<_TaxAdder> {
  final _name = TextEditingController();
  final _percent = TextEditingController();

  @override
  void dispose() {
    _name.dispose();
    _percent.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Expanded(child: TextField(controller: _name, decoration: const InputDecoration(labelText: 'Tax name'))),
        const SizedBox(width: 8),
        SizedBox(width: 80, child: TextField(controller: _percent, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(labelText: '%'))),
        IconButton(
          onPressed: () {
            if (_name.text.trim().isEmpty) return;
            widget.onAdd(_name.text.trim(), _percent.text.trim());
            _name.clear();
            _percent.clear();
          },
          icon: const Icon(Icons.add_rounded),
        ),
      ],
    );
  }
}

class QrSettingsPage extends StatelessWidget {
  const QrSettingsPage({super.key, required this.api});

  final FloorApi api;

  @override
  Widget build(BuildContext context) {
    return AuroraBackground(
      child: _SetupLoader(
        api: api,
        title: 'QR Settings',
        builder: (context, data, reload) => _QrForm(api: api, ops: _map(data['ops']), onSaved: reload),
      ),
    );
  }
}

class _QrForm extends StatefulWidget {
  const _QrForm({required this.api, required this.ops, required this.onSaved});

  final FloorApi api;
  final Map<String, Object?> ops;
  final VoidCallback onSaved;

  @override
  State<_QrForm> createState() => _QrFormState();
}

class _QrFormState extends State<_QrForm> {
  late final _welcome = TextEditingController(text: _text(widget.ops['welcomeMessage']));
  late final _currency = TextEditingController(text: _text(widget.ops['currency']).isEmpty ? 'INR' : _text(widget.ops['currency']));
  late final _tax = TextEditingController(text: _text(widget.ops['taxPercent']));
  late final _service = TextEditingController(text: _text(widget.ops['servicePercent']));
  late final _upi = TextEditingController(text: _text(widget.ops['upiId']));
  late final _upiName = TextEditingController(text: _text(widget.ops['upiName']));
  late final _ssid = TextEditingController(text: _text(widget.ops['wifiSsid']));
  late final _wifiPassword = TextEditingController(text: _text(widget.ops['wifiPassword']));
  late final _google = TextEditingController(text: _text(widget.ops['googleReviewUrl']));
  late final _phones = TextEditingController(text: _text(widget.ops['staffPhones']));
  late var _ordering = _on(widget.ops['orderingEnabled']);
  late var _auto = _on(widget.ops['autoAccept']);
  late var _phone = _on(widget.ops['requirePhone']);
  late var _guest = _on(widget.ops['guestNotify']);
  late var _staff = _on(widget.ops['staffNotify']);
  late var _feedback = _on(widget.ops['feedbackEnabled']);
  late var _wifi = _on(widget.ops['wifiEnabled']);
  late var _openWifi = _text(widget.ops['wifiSecurity']) == 'open';
  late final Set<String> _methods = {
    for (final method in (widget.ops['methods'] is List ? widget.ops['methods'] as List : const [])) method.toString(),
  };
  bool _busy = false;

  Future<void> _save() async {
    if (_methods.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Keep at least one payment method')));
      return;
    }
    setState(() => _busy = true);
    try {
      await widget.api.saveSetup({
        'action': 'save-ops',
        'orderingEnabled': _ordering,
        'autoAccept': _auto,
        'requirePhone': _phone,
        'welcomeMessage': _welcome.text,
        'currency': _currency.text.trim(),
        'taxHundredths': (_num(_tax.text) * 100).round(),
        'serviceHundredths': (_num(_service.text) * 100).round(),
        'methods': _methods.toList(),
        'upiId': _upi.text.trim(),
        'upiName': _upiName.text.trim(),
        'wifiEnabled': _wifi,
        'wifiSsid': _ssid.text.trim(),
        'wifiSecurity': _openWifi ? 'open' : 'wpa',
        'wifiPassword': _wifiPassword.text,
        'guestNotify': _guest,
        'staffNotify': _staff,
        'staffPhones': _phones.text.trim(),
        'feedbackEnabled': _feedback,
        'googleReviewUrl': _google.text.trim(),
      });
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('QR settings saved')));
      widget.onSaved();
    } on StaffApiException catch (error) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListView(
      padding: const EdgeInsets.fromLTRB(20, 12, 20, 32),
      children: [
        Row(children: [
          IconButton(onPressed: () => Navigator.pop(context), icon: const Icon(Icons.arrow_back_rounded)),
          const Expanded(child: Text('QR Settings', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800))),
        ]),
        SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('Guests can order'), value: _ordering, onChanged: (value) => setState(() => _ordering = value)),
        SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('Accept orders automatically'), value: _auto, onChanged: (value) => setState(() => _auto = value)),
        SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('Phone number required'), value: _phone, onChanged: (value) => setState(() => _phone = value)),
        SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('Guest WhatsApp'), value: _guest, onChanged: (value) => setState(() => _guest = value)),
        SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('Staff WhatsApp alerts'), value: _staff, onChanged: (value) => setState(() => _staff = value)),
        SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('Ask for a review'), value: _feedback, onChanged: (value) => setState(() => _feedback = value)),
        TextField(controller: _welcome, maxLines: 2, decoration: const InputDecoration(labelText: 'Welcome message')),
        TextField(controller: _currency, decoration: const InputDecoration(labelText: 'Currency')),
        TextField(controller: _tax, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(labelText: 'Tax %')),
        TextField(controller: _service, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(labelText: 'Service charge %')),
        const SizedBox(height: 8),
        const Text('Payment methods', style: TextStyle(fontWeight: FontWeight.w800)),
        Wrap(
          spacing: 8,
          children: [
            for (final method in const ['cash', 'upi', 'card', 'online', 'other'])
              FilterChip(
                label: Text(method),
                selected: _methods.contains(method),
                onSelected: (selected) => setState(() => selected ? _methods.add(method) : _methods.remove(method)),
              ),
          ],
        ),
        TextField(controller: _upi, decoration: const InputDecoration(labelText: 'UPI ID')),
        TextField(controller: _upiName, decoration: const InputDecoration(labelText: 'UPI name')),
        SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('Show Wi-Fi'), value: _wifi, onChanged: (value) => setState(() => _wifi = value)),
        TextField(controller: _ssid, decoration: const InputDecoration(labelText: 'Wi-Fi name')),
        SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('Open network'), value: _openWifi, onChanged: (value) => setState(() => _openWifi = value)),
        if (!_openWifi) TextField(controller: _wifiPassword, decoration: const InputDecoration(labelText: 'Wi-Fi password')),
        TextField(controller: _google, decoration: const InputDecoration(labelText: 'Google review link')),
        TextField(controller: _phones, decoration: const InputDecoration(labelText: 'Staff mobile numbers')),
        const SizedBox(height: 12),
        FilledButton(onPressed: _busy ? null : _save, child: Text(_busy ? 'Saving…' : 'Save QR settings')),
      ],
    );
  }
}

class RestaurantSettingsPage extends StatelessWidget {
  const RestaurantSettingsPage({super.key, required this.api, required this.canEdit});

  final FloorApi api;
  final bool canEdit;

  @override
  Widget build(BuildContext context) {
    return AuroraBackground(
      child: _SetupLoader(
        api: api,
        title: 'Settings',
        builder: (context, data, reload) => _RestaurantForm(api: api, restaurant: _map(data['restaurant']), canEdit: canEdit, onSaved: reload),
      ),
    );
  }
}

class _RestaurantForm extends StatefulWidget {
  const _RestaurantForm({required this.api, required this.restaurant, required this.canEdit, required this.onSaved});

  final FloorApi api;
  final Map<String, Object?> restaurant;
  final bool canEdit;
  final VoidCallback onSaved;

  @override
  State<_RestaurantForm> createState() => _RestaurantFormState();
}

class _RestaurantFormState extends State<_RestaurantForm> {
  late final _name = TextEditingController(text: _text(widget.restaurant['name']));
  late final _owner = TextEditingController(text: _text(widget.restaurant['owner']));
  late final _phone = TextEditingController(text: _text(widget.restaurant['phone']));
  late final _email = TextEditingController(text: _text(widget.restaurant['email']));
  late final _address = TextEditingController(text: _text(widget.restaurant['address']));
  late final _whatsapp = TextEditingController(text: _text(widget.restaurant['whatsapp']));
  late final _services = TextEditingController(text: _text(widget.restaurant['services']));
  bool _busy = false;

  Future<void> _save() async {
    setState(() => _busy = true);
    try {
      await widget.api.saveSetup({
        'action': 'save-restaurant',
        'name': _name.text.trim(),
        'owner': _owner.text.trim(),
        'phone': _phone.text.trim(),
        'email': _email.text.trim(),
        'address': _address.text.trim(),
        'whatsapp': _whatsapp.text.trim(),
        'services': _services.text.trim(),
      });
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Restaurant details saved')));
      widget.onSaved();
    } on StaffApiException catch (error) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListView(
      padding: const EdgeInsets.fromLTRB(20, 12, 20, 32),
      children: [
        Row(children: [
          IconButton(onPressed: () => Navigator.pop(context), icon: const Icon(Icons.arrow_back_rounded)),
          const Expanded(child: Text('Settings', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800))),
        ]),
        if (!widget.canEdit)
          const Text('The owner login is the only one that can change these details.', style: TextStyle(color: Palette.muted)),
        TextField(controller: _name, enabled: widget.canEdit, decoration: const InputDecoration(labelText: 'Restaurant name')),
        TextField(controller: _owner, enabled: widget.canEdit, decoration: const InputDecoration(labelText: 'Owner / manager name')),
        TextField(controller: _phone, enabled: widget.canEdit, decoration: const InputDecoration(labelText: 'Phone')),
        TextField(controller: _email, enabled: widget.canEdit, decoration: const InputDecoration(labelText: 'Public email')),
        TextField(controller: _whatsapp, enabled: widget.canEdit, decoration: const InputDecoration(labelText: 'WhatsApp number')),
        TextField(controller: _address, enabled: widget.canEdit, decoration: const InputDecoration(labelText: 'Address')),
        TextField(controller: _services, enabled: widget.canEdit, maxLines: 2, decoration: const InputDecoration(labelText: 'Cuisine / services')),
        const SizedBox(height: 8),
        const Text('Opening hours, booking rules and branches stay on bookmytime.tech.', style: TextStyle(color: Palette.muted)),
        if (widget.canEdit) ...[
          const SizedBox(height: 12),
          FilledButton(onPressed: _busy ? null : _save, child: Text(_busy ? 'Saving…' : 'Save settings')),
        ],
      ],
    );
  }
}

class StaffPage extends StatelessWidget {
  const StaffPage({super.key, required this.api});

  final FloorApi api;

  @override
  Widget build(BuildContext context) {
    return AuroraBackground(
      child: _SetupLoader(
        api: api,
        title: 'Staff',
        builder: (context, data, reload) => _StaffList(api: api, data: data),
      ),
    );
  }
}

class _StaffList extends StatelessWidget {
  const _StaffList({required this.api, required this.data});

  final FloorApi api;
  final Map<String, Object?> data;

  Future<void> _edit(BuildContext context, Map<String, Object?>? person) async {
    final saved = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (context) => _StaffForm(api: api, person: person, tables: _rows(data['tables'])),
    );
    if (saved == true && context.mounted) {
      Navigator.pushReplacement(context, MaterialPageRoute<void>(builder: (_) => Scaffold(body: AuroraBackground(child: StaffPage(api: api)))));
    }
  }

  @override
  Widget build(BuildContext context) {
    final team = _rows(data['team']);
    return ListView(
      padding: const EdgeInsets.fromLTRB(20, 12, 20, 32),
      children: [
        Row(children: [
          IconButton(onPressed: () => Navigator.pop(context), icon: const Icon(Icons.arrow_back_rounded)),
          const Expanded(child: Text('Staff', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800))),
        ]),
        const Text('Add a login. They only see the job you choose.', style: TextStyle(color: Palette.muted)),
        const SizedBox(height: 12),
        FilledButton.icon(onPressed: () => _edit(context, null), icon: const Icon(Icons.add_rounded), label: const Text('Add staff')),
        const SizedBox(height: 12),
        for (final person in team)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: GlassCard(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(_text(person['name']), style: const TextStyle(fontWeight: FontWeight.w800)),
                        Text('${_text(person['role'])} · ${_text(person['email'])}', style: const TextStyle(color: Palette.muted, fontSize: 12)),
                      ],
                    ),
                  ),
                  Switch(
                    value: _on(person['active']),
                    onChanged: (value) async {
                      try {
                        await api.saveSetup({'action': 'staff-active', 'id': person['id'], 'active': value});
                      } on StaffApiException catch (error) {
                        if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
                      }
                    },
                  ),
                  IconButton(
                    onPressed: () => _edit(context, person),
                    icon: const Icon(Icons.edit_outlined),
                  ),
                ],
              ),
            ),
          ),
      ],
    );
  }
}

class _StaffForm extends StatefulWidget {
  const _StaffForm({required this.api, required this.person, required this.tables});

  final FloorApi api;
  final Map<String, Object?>? person;
  final List<Map<String, Object?>> tables;

  @override
  State<_StaffForm> createState() => _StaffFormState();
}

class _StaffFormState extends State<_StaffForm> {
  late final _name = TextEditingController(text: _text(widget.person?['name']));
  late final _email = TextEditingController(text: _text(widget.person?['email']));
  final _password = TextEditingController();
  late String _role = _text(widget.person?['role']).isEmpty ? 'resto_waiter' : _text(widget.person?['role']);
  late final Set<String> _tables = {
    for (final table in widget.tables)
      if (_text(table['staffId']) == _text(widget.person?['id']) && _text(widget.person?['id']).isNotEmpty) _text(table['id']),
  };
  bool _busy = false;
  String? _error;

  Future<void> _save() async {
    setState(() { _busy = true; _error = null; });
    try {
      await widget.api.saveSetup({
        'action': 'save-staff',
        if (widget.person != null) 'id': widget.person!['id'],
        'name': _name.text.trim(),
        'email': _email.text.trim(),
        'role': _role,
        'password': _password.text,
        'tableIds': _tables.toList(),
      });
      if (mounted) Navigator.pop(context, true);
    } on StaffApiException catch (error) {
      setState(() => _error = error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _delete() async {
    final person = widget.person;
    if (person == null) return;
    try {
      await widget.api.saveSetup({'action': 'delete-staff', 'id': person['id']});
      if (mounted) Navigator.pop(context, true);
    } on StaffApiException catch (error) {
      setState(() => _error = error.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 4, 20, 16 + MediaQuery.viewInsetsOf(context).bottom),
      child: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(widget.person == null ? 'Add staff' : 'Edit staff', style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
            TextField(controller: _name, decoration: const InputDecoration(labelText: 'Name')),
            TextField(controller: _email, decoration: const InputDecoration(labelText: 'Email')),
            DropdownButtonFormField<String>(
              initialValue: _role,
              decoration: const InputDecoration(labelText: 'Job'),
              items: const [
                DropdownMenuItem(value: 'resto_manager', child: Text('Manager')),
                DropdownMenuItem(value: 'resto_waiter', child: Text('Waiter')),
                DropdownMenuItem(value: 'resto_floor', child: Text('Floor')),
              ],
              onChanged: (value) => setState(() => _role = value ?? 'resto_waiter'),
            ),
            TextField(
              controller: _password,
              obscureText: true,
              decoration: InputDecoration(labelText: widget.person == null ? 'Password' : 'New password, optional'),
            ),
            const SizedBox(height: 8),
            const Text('Tables this person covers', style: TextStyle(fontWeight: FontWeight.w800)),
            for (final table in widget.tables)
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                title: Text('${_text(table['name'])}${_text(table['area']).isEmpty ? '' : ' · ${_text(table['area'])}'}'),
                value: _tables.contains(_text(table['id'])),
                onChanged: (value) => setState(() => value == true ? _tables.add(_text(table['id'])) : _tables.remove(_text(table['id']))),
              ),
            if (_error != null) Text(_error!, style: const TextStyle(color: Palette.red)),
            FilledButton(onPressed: _busy ? null : _save, child: Text(_busy ? 'Saving…' : 'Save staff')),
            if (widget.person != null)
              TextButton(onPressed: _busy ? null : _delete, child: const Text('Delete login', style: TextStyle(color: Palette.red))),
          ],
        ),
      ),
    );
  }
}
