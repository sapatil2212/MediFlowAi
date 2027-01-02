import 'package:flutter/material.dart';

import '../../clinic.dart';
import '../../staff_api.dart';
import '../glass.dart';
import '../quick_home.dart';
import '../waiter/live_screen.dart';
import '../waiter/profile_page.dart';
import 'clinic_day.dart';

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
    final Widget page = switch (choice.id) {
      'profile' => ProfilePage(
          api: widget.api,
          session: widget.session,
          onUpdated: widget.onProfile,
          onBack: () => Navigator.of(context).pop(),
        ),
      'liveQueue' => ClinicDayPage(clinic: widget.clinic),
      _ => ClinicSectionPage(clinic: widget.clinic, section: choice.id, label: choice.label),
    };
    Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => Scaffold(body: AuroraBackground(child: page))));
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
  const ClinicSectionPage({super.key, required this.clinic, required this.section, required this.label});

  final ClinicApi clinic;
  final String section;
  final String label;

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
                    if (item.kind == 'visit' && item.id.isNotEmpty && item.meta != 'Completed' && item.meta != 'Cancelled') ...[
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 8,
                        children: [
                          if (item.meta == 'Pending')
                            OutlinedButton(onPressed: () => _status(item, 'Confirmed'), child: const Text('Confirm')),
                          OutlinedButton(onPressed: () => _status(item, 'Completed'), child: const Text('Done')),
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
