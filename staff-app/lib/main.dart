import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';

import 'call_alert.dart';
import 'session_store.dart';
import 'staff_api.dart';
import 'ui/clinic/clinic_shell.dart';
import 'ui/glass.dart';
import 'ui/login_page.dart';
import 'ui/manager/manager_shell.dart';
import 'ui/waiter/waiter_shell.dart';
import 'ui/welcome_page.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  FlutterForegroundTask.initCommunicationPort();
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
    StaffSession? saved;
    try {
      saved = await widget.store.read().timeout(const Duration(seconds: 4));
    } catch (_) {
      saved = null;
    }
    if (!mounted) return;
    if (saved == null) {
      setState(() => _ready = true);
      return;
    }
    try {
      final lookup = await widget.api
          .lookupCurrentUser(saved.token)
          .timeout(const Duration(seconds: 8));
      if (!mounted) return;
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
      if (lookup.profile != null) {
        unawaited(widget.store.write(session));
      }
      setState(() {
        _session = session;
        _ready = true;
      });
    } catch (_) {
      // A slow or failed check must not trap the waiter on the spinner.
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
    await stopCallWatch();
    final current = _session;
    if (current != null) await widget.api.signOut(current.token);
    await widget.store.clear();
    if (mounted) setState(() => _session = null);
  }

  /// The server no longer accepts this session (expired, switched off, or signed out elsewhere).
  Future<void> _sessionEnded() async {
    await stopCallWatch();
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
    final role = session.profile.role;
    if (role == 'resto_waiter' || role == 'resto_floor') {
      return WaiterShell(
        key: ValueKey(session.token),
        api: widget.api,
        session: session,
        onSignOut: _signOut,
        onSessionEnded: _sessionEnded,
        onProfile: _saveProfile,
      );
    }
    if (role == 'resto_manager' || role == 'resto_admin') {
      return ManagerShell(
        key: ValueKey(session.token),
        api: widget.api,
        session: session,
        sales: role == 'resto_admin',
        onSignOut: _signOut,
        onSessionEnded: _sessionEnded,
        onProfile: _saveProfile,
      );
    }
    if (role == 'admin' || role == 'doctor' || role == 'reception') {
      return ClinicShell(
        key: ValueKey(session.token),
        api: widget.api,
        session: session,
        onSignOut: _signOut,
        onProfile: _saveProfile,
      );
    }
    return WelcomePage(session: session, onSignOut: _signOut);
  }

  void _saveProfile(StaffProfile profile) {
    final current = _session;
    if (current == null) return;
    final next = StaffSession(token: current.token, expiresAt: current.expiresAt, profile: profile);
    widget.store.write(next);
    if (mounted) setState(() => _session = next);
  }
}
