import 'package:flutter/material.dart';

import '../../clinic.dart';
import '../../staff_api.dart';
import '../glass.dart';
import '../quick_home.dart';
import '../waiter/live_screen.dart';
import '../waiter/profile_page.dart';
import 'clinic_day.dart';
import 'clinic_settings.dart';

class ClinicHome extends StatefulWidget {
  const ClinicHome({
    super.key,
    required this.clinic,
    required this.api,
    required this.session,
    required this.onSignOut,
    required this.onProfile,
  });

  final ClinicApi clinic;
  final StaffApi api;
  final StaffSession session;
  final Future<void> Function() onSignOut;
  final ValueChanged<StaffProfile> onProfile;

  @override
  State<ClinicHome> createState() => _ClinicHomeState();
}

class _ClinicHomeState extends State<ClinicHome> {
  ClinicMenu? _menu;
  String? _error;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final menu = await widget.clinic.menu();
      if (!mounted) return;
      setState(() {
        _menu = menu;
        _error = null;
        _loading = false;
      });
    } on StaffApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _error = error.message;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = 'Could not load the clinic menu. Pull down to try again.';
        _loading = false;
      });
    }
  }

  String get _title => switch (widget.session.profile.role) {
    'doctor' => 'Doctor',
    'reception' => 'Reception',
    _ => 'Clinic admin',
  };

  List<HomeChoice> _choices(ClinicMenu menu) {
    final allowed = {for (final section in menu.sections) section.id: section.label};
    return [
      for (final entry in _catalog.entries)
        if (allowed.containsKey(entry.key))
          HomeChoice(
            id: entry.key,
            label: allowed[entry.key]!,
            hint: entry.value.hint,
            icon: entry.value.icon,
            group: entry.value.group,
            shortLabel: entry.value.shortLabel,
            spot: entry.value.spot,
            accent: entry.value.accent,
          ),
      const HomeChoice(
        id: 'profile',
        label: 'Profile',
        hint: 'Your name and password',
        icon: Icons.person_rounded,
        group: 'Account',
        spot: HomeSpot.menu,
      ),
    ];
  }

  void _open(BuildContext context, HomeChoice choice) {
    final admin = widget.session.profile.role == 'admin';
    final Widget page = switch (choice.id) {
      'profile' => ProfilePage(
          api: widget.api,
          session: widget.session,
          onUpdated: widget.onProfile,
          onBack: () => Navigator.of(context).pop(),
        ),
      'liveQueue' => ClinicDayPage(clinic: widget.clinic),
      'settings' => ClinicSettingsPage(clinic: widget.clinic),
      'patients' => ClinicSectionPage(
          clinic: widget.clinic,
          section: choice.id,
          label: choice.label,
          addLabel: 'Add patient',
          onAdd: () => _addPatient(context),
        ),
      'doctors' => ClinicSectionPage(
          clinic: widget.clinic,
          section: choice.id,
          label: choice.label,
          addLabel: admin ? 'Add doctor' : null,
          onAdd: admin ? () => _addDoctor(context) : null,
        ),
      _ => ClinicSectionPage(clinic: widget.clinic, section: choice.id, label: choice.label),
    };
    Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => Scaffold(body: AuroraBackground(child: page))));
  }

  Future<void> _addPatient(BuildContext context) async {
    final name = TextEditingController();
    final age = TextEditingController();
    final phone = TextEditingController();
    final email = TextEditingController();
    final complaint = TextEditingController();
    var gender = 'Female';
    final saved = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (context) => StatefulBuilder(
        builder: (context, setSheet) => Padding(
          padding: EdgeInsets.fromLTRB(20, 4, 20, 16 + MediaQuery.viewInsetsOf(context).bottom),
          child: SingleChildScrollView(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Text('Add patient', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
                TextField(controller: name, textCapitalization: TextCapitalization.words, decoration: const InputDecoration(labelText: 'Name')),
                TextField(controller: age, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Age')),
                DropdownButtonFormField<String>(
                  initialValue: gender,
                  decoration: const InputDecoration(labelText: 'Gender'),
                  items: const [
                    DropdownMenuItem(value: 'Female', child: Text('Female')),
                    DropdownMenuItem(value: 'Male', child: Text('Male')),
                    DropdownMenuItem(value: 'Other', child: Text('Other')),
                  ],
                  onChanged: (value) => setSheet(() => gender = value ?? 'Female'),
                ),
                TextField(controller: phone, keyboardType: TextInputType.phone, decoration: const InputDecoration(labelText: 'Phone')),
                TextField(controller: email, keyboardType: TextInputType.emailAddress, decoration: const InputDecoration(labelText: 'Email')),
                TextField(controller: complaint, decoration: const InputDecoration(labelText: 'Chief complaint')),
                const SizedBox(height: 12),
                FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Save patient')),
              ],
            ),
          ),
        ),
      ),
    );
    final payload = {
      'name': name.text.trim(),
      'age': age.text.trim(),
      'gender': gender,
      'phone': phone.text.trim(),
      'email': email.text.trim(),
      'complaint': complaint.text.trim(),
    };
    name.dispose();
    age.dispose();
    phone.dispose();
    email.dispose();
    complaint.dispose();
    if (saved != true) return;
    try {
      await widget.clinic.addPatient(payload);
    } on StaffApiException catch (error) {
      if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
    }
  }

  Future<void> _addDoctor(BuildContext context) async {
    final name = TextEditingController();
    final email = TextEditingController();
    final phone = TextEditingController();
    final qualifications = TextEditingController();
    final designation = TextEditingController();
    final saved = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (context) => Padding(
        padding: EdgeInsets.fromLTRB(20, 4, 20, 16 + MediaQuery.viewInsetsOf(context).bottom),
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text('Add doctor', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
              const Text('Monday to Saturday, 9:00 to 17:00, is set so this doctor can be booked. Change the hours on the website.', style: TextStyle(color: Palette.muted)),
              TextField(controller: name, textCapitalization: TextCapitalization.words, decoration: const InputDecoration(labelText: 'Name')),
              TextField(controller: email, keyboardType: TextInputType.emailAddress, decoration: const InputDecoration(labelText: 'Email')),
              TextField(controller: phone, keyboardType: TextInputType.phone, decoration: const InputDecoration(labelText: 'Phone')),
              TextField(controller: qualifications, decoration: const InputDecoration(labelText: 'Qualifications')),
              TextField(controller: designation, decoration: const InputDecoration(labelText: 'Designation')),
              const SizedBox(height: 12),
              FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Save doctor')),
            ],
          ),
        ),
      ),
    );
    final payload = {
      'name': name.text.trim(),
      'email': email.text.trim(),
      'phone': phone.text.trim(),
      'qualifications': qualifications.text.trim(),
      'designation': designation.text.trim(),
    };
    for (final box in [name, email, phone, qualifications, designation]) {
      box.dispose();
    }
    if (saved != true) return;
    try {
      await widget.clinic.saveDoctor(payload);
    } on StaffApiException catch (error) {
      if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
    }
  }

  @override
  Widget build(BuildContext context) {
    return QuickHome(
      title: _title,
      place: widget.session.profile.clinicName ?? '',
      personName: widget.session.profile.name,
      choices: _menu == null ? const [] : _choices(_menu!),
      bottomIds: const ['liveQueue', 'appointments', 'patients'],
      groupOrder: const ['Today', 'People', 'Clinic', 'Account'],
      busy: _loading && _menu == null,
      error: _menu == null ? _error : null,
      onRefresh: _load,
      onOpen: _open,
      onSignOut: widget.onSignOut,
    );
  }
}

class _SectionMeta {
  const _SectionMeta(this.hint, this.icon, this.group, this.spot, {this.shortLabel, this.accent = Palette.violet});

  final String hint;
  final IconData icon;
  final String group;
  final HomeSpot spot;
  final String? shortLabel;
  final Color accent;
}

const _catalog = <String, _SectionMeta>{
  'overview': _SectionMeta('How the clinic is doing', Icons.space_dashboard_rounded, 'Today', HomeSpot.small),
  'consultation': _SectionMeta('Today\'s visits and notes', Icons.medical_information_outlined, 'Today', HomeSpot.medium),
  'calendar': _SectionMeta('Who is booked this week', Icons.calendar_month_rounded, 'Today', HomeSpot.medium),
  'liveQueue': _SectionMeta('Who is waiting', Icons.format_list_numbered_rounded, 'Today', HomeSpot.big, shortLabel: 'Queue'),
  'appointments': _SectionMeta('Today\'s visits', Icons.event_note_rounded, 'Today', HomeSpot.big, shortLabel: 'Visits', accent: Palette.blue),
  'doctors': _SectionMeta('The doctors here', Icons.medical_services_outlined, 'People', HomeSpot.medium),
  'video': _SectionMeta('Video visits', Icons.video_camera_front_outlined, 'Today', HomeSpot.small),
  'subLocations': _SectionMeta('Bookings at a branch', Icons.location_on_outlined, 'People', HomeSpot.menu),
  'patients': _SectionMeta('Patient names and phones', Icons.people_alt_rounded, 'People', HomeSpot.medium, shortLabel: 'Patients'),
  'settings': _SectionMeta('Clinic name, phone and hours', Icons.settings_rounded, 'Clinic', HomeSpot.small),
  'plans': _SectionMeta('Your BookMyTime plan', Icons.workspace_premium_rounded, 'Clinic', HomeSpot.menu),
  'reviews': _SectionMeta('What patients said', Icons.star_rounded, 'Clinic', HomeSpot.small),
};

class ClinicSectionPage extends StatefulWidget {
  const ClinicSectionPage({
    super.key,
    required this.clinic,
    required this.section,
    required this.label,
    this.addLabel,
    this.onAdd,
  });

  final ClinicApi clinic;
  final String section;
  final String label;
  final String? addLabel;
  final Future<void> Function()? onAdd;

  @override
  State<ClinicSectionPage> createState() => _ClinicSectionPageState();
}

class _ClinicSectionPageState extends State<ClinicSectionPage> {
  int _reload = 0;

  Future<void> _status(ClinicItem item, String status) async {
    try {
      await widget.clinic.setStatus(item.id, status);
      if (mounted) setState(() => _reload++);
    } on StaffApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return LiveScreen<ClinicDesk>(
      title: widget.label,
      subtitle: 'BookMyTime',
      reloadToken: _reload,
      leading: IconButton(onPressed: () => Navigator.of(context).pop(), icon: const Icon(Icons.arrow_back_rounded)),
      load: () => widget.clinic.desk(widget.section),
      builder: (context, data) {
        if (data.items.isEmpty) {
          return const [
            EmptyNote(icon: Icons.inbox_outlined, title: 'Nothing here yet', message: 'New records will show up in this list.'),
          ];
        }
        return [
          if (widget.onAdd != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: FilledButton.icon(
                onPressed: () async {
                  await widget.onAdd?.call();
                  if (mounted) setState(() => _reload++);
                },
                icon: const Icon(Icons.add_rounded),
                label: Text(widget.addLabel ?? 'Add'),
              ),
            ),
          for (final item in data.items)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: GlassCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(child: Text(item.title, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
                        if (item.meta.isNotEmpty)
                          Text(item.meta, style: const TextStyle(color: Palette.violet, fontWeight: FontWeight.w700, fontSize: 12)),
                      ],
                    ),
                    if (item.subtitle.isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(item.subtitle, style: const TextStyle(color: Palette.muted)),
                    ],
                    if (item.kind == 'visit' && item.id.isNotEmpty && item.meta != 'Completed' && item.meta != 'Cancelled' && item.meta != 'No Show') ...[
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 8,
                        children: [
                          if (item.meta == 'Pending')
                            OutlinedButton(onPressed: () => _status(item, 'Confirmed'), child: const Text('Confirm')),
                          OutlinedButton(onPressed: () => _status(item, 'Completed'), child: const Text('Done')),
                          OutlinedButton(onPressed: () => _status(item, 'No Show'), child: const Text('No Show')),
                          OutlinedButton(onPressed: () => _status(item, 'Cancelled'), child: const Text('Cancel')),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
            ),
        ];
      },
    );
  }
}
