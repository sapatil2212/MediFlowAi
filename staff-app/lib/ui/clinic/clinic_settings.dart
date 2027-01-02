import 'package:flutter/material.dart';

import '../../clinic.dart';
import '../../staff_api.dart';
import '../glass.dart';

const _days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

class ClinicSettingsPage extends StatefulWidget {
  const ClinicSettingsPage({super.key, required this.clinic});

  final ClinicApi clinic;

  @override
  State<ClinicSettingsPage> createState() => _ClinicSettingsPageState();
}

class _ClinicSettingsPageState extends State<ClinicSettingsPage> {
  final _name = TextEditingController();
  final _owner = TextEditingController();
  final _phone = TextEditingController();
  final _email = TextEditingController();
  final _whatsapp = TextEditingController();
  final _address = TextEditingController();
  final _services = TextEditingController();
  final List<_DayHours> _hours = [
    for (var day = 0; day < 7; day++)
      _DayHours(day, day == 0, '09:00', '17:00'),
  ];
  bool _canEdit = false;
  bool _loading = true;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    for (final box in [_name, _owner, _phone, _email, _whatsapp, _address, _services]) {
      box.dispose();
    }
    for (final day in _hours) {
      day.open.dispose();
      day.close.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final data = await widget.clinic.profile();
      final clinic = data['clinic'] is Map ? Map<String, Object?>.from(data['clinic'] as Map) : <String, Object?>{};
      _name.text = '${clinic['name'] ?? ''}';
      _owner.text = '${clinic['owner'] ?? ''}';
      _phone.text = '${clinic['phone'] ?? ''}';
      _email.text = '${clinic['email'] ?? ''}';
      _whatsapp.text = '${clinic['whatsapp'] ?? ''}';
      _address.text = '${clinic['address'] ?? ''}';
      _services.text = '${clinic['services'] ?? ''}';
      if (data['hours'] is List) {
        for (final row in data['hours'] as List) {
          if (row is! Map) continue;
          final day = int.tryParse('${row['day']}') ?? -1;
          if (day < 0 || day > 6) continue;
          _hours[day].closed = row['closed'] == true;
          _hours[day].open.text = '${row['open'] ?? '09:00'}';
          _hours[day].close.text = '${row['close'] ?? '17:00'}';
        }
      }
      if (!mounted) return;
      setState(() {
        _canEdit = data['canEdit'] == true;
        _loading = false;
      });
    } on StaffApiException catch (error) {
      if (mounted) setState(() { _error = error.message; _loading = false; });
    }
  }

  Future<void> _save() async {
    setState(() => _busy = true);
    try {
      await widget.clinic.saveProfile({
        'name': _name.text.trim(),
        'owner': _owner.text.trim(),
        'phone': _phone.text.trim(),
        'email': _email.text.trim(),
        'whatsapp': _whatsapp.text.trim(),
        'address': _address.text.trim(),
        'services': _services.text.trim(),
        'hours': [
          for (final day in _hours)
            {'day': day.day, 'open': day.open.text.trim(), 'close': day.close.text.trim(), 'closed': day.closed},
        ],
      });
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Clinic settings saved')));
    } on StaffApiException catch (error) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: SafeArea(
        child: _loading
            ? const Center(child: CircularProgressIndicator(color: Palette.violet))
            : ListView(
                padding: const EdgeInsets.fromLTRB(20, 12, 20, 32),
                children: [
                  Row(children: [
                    IconButton(onPressed: () => Navigator.pop(context), icon: const Icon(Icons.arrow_back_rounded)),
                    const Expanded(child: Text('Settings', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800))),
                  ]),
                  if (_error != null) Text(_error!, style: const TextStyle(color: Palette.red)),
                  if (!_canEdit)
                    const Text('Only the clinic admin can change these details.', style: TextStyle(color: Palette.muted)),
                  TextField(controller: _name, enabled: _canEdit, decoration: const InputDecoration(labelText: 'Clinic name')),
                  TextField(controller: _owner, enabled: _canEdit, decoration: const InputDecoration(labelText: 'Doctor / owner name')),
                  TextField(controller: _phone, enabled: _canEdit, decoration: const InputDecoration(labelText: 'Phone')),
                  TextField(controller: _email, enabled: _canEdit, decoration: const InputDecoration(labelText: 'Email')),
                  TextField(controller: _whatsapp, enabled: _canEdit, decoration: const InputDecoration(labelText: 'WhatsApp')),
                  TextField(controller: _address, enabled: _canEdit, decoration: const InputDecoration(labelText: 'Address')),
                  TextField(controller: _services, enabled: _canEdit, maxLines: 2, decoration: const InputDecoration(labelText: 'Services')),
                  const SizedBox(height: 16),
                  const Text('Opening hours', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                  for (final day in _hours)
                    SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text(_days[day.day]),
                      subtitle: day.closed
                          ? const Text('Closed')
                          : Row(
                              children: [
                                SizedBox(width: 80, child: TextField(controller: day.open, enabled: _canEdit, decoration: const InputDecoration(labelText: 'Open'))),
                                const SizedBox(width: 8),
                                SizedBox(width: 80, child: TextField(controller: day.close, enabled: _canEdit, decoration: const InputDecoration(labelText: 'Close'))),
                              ],
                            ),
                      value: !day.closed,
                      onChanged: _canEdit ? (open) => setState(() => day.closed = !open) : null,
                    ),
                  const SizedBox(height: 8),
                  const Text('Weekly doctor schedules, leaves and departments stay on bookmytime.tech.', style: TextStyle(color: Palette.muted)),
                  if (_canEdit) ...[
                    const SizedBox(height: 12),
                    FilledButton(onPressed: _busy ? null : _save, child: Text(_busy ? 'Saving…' : 'Save settings')),
                  ],
                ],
              ),
      ),
    );
  }
}

class _DayHours {
  _DayHours(this.day, this.closed, String open, String close)
    : open = TextEditingController(text: open),
      close = TextEditingController(text: close);

  final int day;
  bool closed;
  final TextEditingController open;
  final TextEditingController close;
}
