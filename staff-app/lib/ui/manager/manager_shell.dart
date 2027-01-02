import 'package:flutter/material.dart';

import '../../call_alert.dart';
import '../../floor.dart';
import '../../staff_api.dart';
import '../glass.dart';
import 'admin_home.dart';

/// Restaurant manager, or the restaurant admin when [sales] is true.
/// The home list matches the restaurant dashboard. Sales and plans are admin-only.
class ManagerShell extends StatefulWidget {
  const ManagerShell({
    super.key,
    required this.api,
    required this.session,
    required this.onSignOut,
    required this.onSessionEnded,
    required this.onProfile,
    this.sales = false,
  });

  final StaffApi api;
  final StaffSession session;
  final Future<void> Function() onSignOut;
  final VoidCallback onSessionEnded;
  final ValueChanged<StaffProfile> onProfile;
  final bool sales;

  @override
  State<ManagerShell> createState() => _ManagerShellState();
}

class _ManagerShellState extends State<ManagerShell> {
  late final FloorApi _floor = FloorApi(widget.api, widget.session.token);
  late final CallAlertController _calls = CallAlertController(
    api: widget.api,
    token: widget.session.token,
    myRole: widget.session.profile.role,
    onSessionEnded: widget.onSessionEnded,
  );

  @override
  void initState() {
    super.initState();
    _calls.start();
  }

  @override
  void dispose() {
    _calls.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: AuroraBackground(
        child: AdminHome(
          floor: _floor,
          api: widget.api,
          session: widget.session,
          sales: widget.sales,
          onSignOut: widget.onSignOut,
          onProfile: widget.onProfile,
        ),
      ),
    );
  }
}
