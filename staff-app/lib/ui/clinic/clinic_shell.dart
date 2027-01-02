import 'package:flutter/material.dart';

import '../../clinic.dart';
import '../../staff_api.dart';
import '../glass.dart';
import 'clinic_home.dart';

/// Healthcare admin, doctor, or reception. The home list matches the medical
/// dashboard. The server hides Consultation, Video Consult, Manage Plans and
/// Sub Dep. Bookings when that account cannot open them.
class ClinicShell extends StatefulWidget {
  const ClinicShell({
    super.key,
    required this.api,
    required this.session,
    required this.onSignOut,
    required this.onProfile,
  });

  final StaffApi api;
  final StaffSession session;
  final Future<void> Function() onSignOut;
  final ValueChanged<StaffProfile> onProfile;

  @override
  State<ClinicShell> createState() => _ClinicShellState();
}

class _ClinicShellState extends State<ClinicShell> {
  late final ClinicApi _clinic = ClinicApi(widget.api, widget.session.token);

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: AuroraBackground(
        child: ClinicHome(
          clinic: _clinic,
          api: widget.api,
          session: widget.session,
          onSignOut: widget.onSignOut,
          onProfile: widget.onProfile,
        ),
      ),
    );
  }
}
