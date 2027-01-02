import 'package:flutter/material.dart';

import '../../clinic.dart';
import '../../staff_api.dart';
import '../glass.dart';
import '../waiter/live_screen.dart';

/// Today's clinic list. Doctors see their own patients. Reception and the
/// clinic admin see the whole day and can move a visit along.
class ClinicShell extends StatefulWidget {
  const ClinicShell({
    super.key,
    required this.api,
    required this.session,
    required this.onSignOut,
  });

  final StaffApi api;
  final StaffSession session;
  final Future<void> Function() onSignOut;

  @override
  State<ClinicShell> createState() => _ClinicShellState();
}

class _ClinicShellState extends State<ClinicShell> {
  late final ClinicApi _clinic = ClinicApi(widget.api, widget.session.token);
  int _reload = 0;
  String? _busy;

  String get _title => switch (widget.session.profile.role) {
    'doctor' => 'Doctor',
    'reception' => 'Reception',
    _ => 'Clinic',
  };

  Future<void> _move(ClinicVisit visit, String status) async {
    setState(() => _busy = visit.id);
    try {
      await _clinic.setStatus(visit.id, status);
      if (mounted) setState(() => _reload++);
    } on StaffApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
      }
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: AuroraBackground(
        child: LiveScreen<ClinicDay>(
          title: _title,
          subtitle: widget.session.profile.clinicName ?? 'Today',
          reloadToken: _reload,
          load: _clinic.today,
          builder: (context, day) => [
            Row(
              children: [
                Expanded(child: _Count('Waiting', day.waiting, Palette.amber)),
                const SizedBox(width: 10),
                Expanded(child: _Count('Done', day.completed, Palette.green)),
                const SizedBox(width: 10),
                Expanded(child: _Count('Cancelled', day.cancelled, Palette.red)),
              ],
            ),
            const SizedBox(height: 14),
            if (day.visits.isEmpty)
              const EmptyNote(
                icon: Icons.event_available_outlined,
                title: 'No one booked today',
                message: 'Appointments for today will show up here.',
              )
            else
              for (final visit in day.visits)
                Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: GlassCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Text(visit.name, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
                            ),
                            StatusPill(label: visit.status, color: _tone(visit.status)),
                          ],
                        ),
                        const SizedBox(height: 4),
                        Text(
                          [
                            if (visit.tokenNo > 0) '#${visit.tokenNo}',
                            if (visit.time.isNotEmpty) visit.time,
                            if (visit.doctor.isNotEmpty) visit.doctor,
                          ].join(' · '),
                          style: const TextStyle(color: Palette.muted),
                        ),
                        if (visit.reason.isNotEmpty)
                          Padding(
                            padding: const EdgeInsets.only(top: 4),
                            child: Text(visit.reason),
                          ),
                        if (visit.status != 'Completed' && visit.status != 'Cancelled') ...[
                          const SizedBox(height: 10),
                          Wrap(
                            spacing: 8,
                            children: [
                              if (visit.status == 'Pending')
                                _Action('Confirm', () => _move(visit, 'Confirmed'), busy: _busy == visit.id),
                              _Action('Done', () => _move(visit, 'Completed'), busy: _busy == visit.id),
                              _Action('Cancel', () => _move(visit, 'Cancelled'), busy: _busy == visit.id),
                            ],
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
            const SizedBox(height: 8),
            TextButton(
              onPressed: () async {
                final leave = await showDialog<bool>(
                  context: context,
                  builder: (context) => AlertDialog(
                    title: const Text('Sign out?'),
                    actions: [
                      TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Stay')),
                      FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Sign out')),
                    ],
                  ),
                );
                if (leave == true) await widget.onSignOut();
              },
              child: const Text('Sign out'),
            ),
          ],
        ),
      ),
    );
  }

  Color _tone(String status) => switch (status) {
    'Confirmed' => Palette.blue,
    'Completed' => Palette.green,
    'Cancelled' => Palette.red,
    _ => Palette.amber,
  };
}

class _Count extends StatelessWidget {
  const _Count(this.label, this.value, this.color);

  final String label;
  final int value;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return GlassCard(
      padding: const EdgeInsets.symmetric(vertical: 14, horizontal: 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('$value', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w800, color: color)),
          Text(label, style: const TextStyle(color: Palette.muted, fontSize: 12)),
        ],
      ),
    );
  }
}

class _Action extends StatelessWidget {
  const _Action(this.label, this.onPressed, {required this.busy});

  final String label;
  final VoidCallback onPressed;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    return OutlinedButton(onPressed: busy ? null : onPressed, child: Text(label));
  }
}
