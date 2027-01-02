import 'package:flutter/material.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';

import 'floor.dart';
import 'overlay_main.dart';
import 'session_store.dart';
import 'staff_api.dart';
import 'ui/glass.dart';
import 'ui/login_page.dart';
import 'ui/waiter/waiter_shell.dart';
import 'ui/welcome_page.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  FlutterForegroundTask.initCommunicationPort();
  // overlayMain is the entry point for the call-alert overlay window.
  // Keeping the reference here ensures the compiler does not tree-shake it.
  // ignore: unused_local_variable
  const overlayEntryPoint = overlayMain;
  runApp(const StaffApp());
}

class StaffApp extends StatelessWidget {
  const StaffApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'BookMyTime Staff',
      debugShowCheckedModeBanner: false,
      theme: buildStaffTheme(),
      home: StaffGate(api: StaffApi(), store: SessionStore()),
    );
  }
}

class StaffGate extends StatefulWidget {
  const StaffGate({super.key, required this.api, required this.store});

  final StaffApi api;
  final SessionStore store;

  @override
  State<StaffGate> createState() => _StaffGateState();
}

class _StaffGateState extends State<StaffGate> {
  StaffSession? _session;
  var _ready = false;

  @override
  void initState() {
    super.initState();
    _restore();
  }

  Future<void> _restore() async {
    final saved = await widget.store.read();
    if (saved == null) {
      if (mounted) setState(() => _ready = true);
      return;
    }
    try {
      final lookup = await widget.api.lookupCurrentUser(saved.token);
      if (lookup.signedOut) {
        await widget.store.clear();
        if (mounted) setState(() => _ready = true);
        return;
      }
      final session = lookup.profile == null
          ? saved
          : StaffSession(
              token: saved.token,
              expiresAt: lookup.expiresAt ?? saved.expiresAt,
              profile: saved.profile.merge(lookup.profile!),
            );
      if (lookup.profile != null) await widget.store.write(session);
      if (mounted) {
        setState(() {
          _session = session;
          _ready = true;
        });
      }
    } on StaffApiException {
      // Offline at launch: keep the saved session so alerts resume when the network returns.
      if (mounted) {
        setState(() {
          _session = saved;
          _ready = true;
        });
      }
    }
  }

  Future<void> _signedIn(StaffSession session) async {
    await widget.store.write(session);
    if (mounted) setState(() => _session = session);
  }

  Future<void> _signOut() async {
    final current = _session;
    if (current != null) await widget.api.signOut(current.token);
    await widget.store.clear();
    if (mounted) setState(() => _session = null);
  }

  /// The server no longer accepts this session (expired, switched off, or signed out elsewhere).
  Future<void> _sessionEnded() async {
    await widget.store.clear();
    if (mounted && _session != null) setState(() => _session = null);
  }

  @override
  Widget build(BuildContext context) {
    if (!_ready) {
      return const Scaffold(
        body: AuroraBackground(
          child: Center(child: CircularProgressIndicator(color: Palette.violet)),
        ),
      );
    }
    final session = _session;
    if (session == null) {
      return LoginPage(api: widget.api, onSignedIn: _signedIn);
    }
    if (isFloorRole(session.profile.role)) {
      return WaiterShell(
        key: ValueKey(session.token),
        api: widget.api,
        session: session,
        onSignOut: _signOut,
        onSessionEnded: _sessionEnded,
      );
    }
    return WelcomePage(session: session, onSignOut: _signOut);
  }
}
