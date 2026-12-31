import 'package:flutter/material.dart';

import 'session_store.dart';
import 'staff_api.dart';
import 'ui/login_page.dart';
import 'ui/welcome_page.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const StaffApp());
}

class StaffApp extends StatelessWidget {
  const StaffApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'BookMyTime Staff',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF0059C6),
          primary: const Color(0xFF0059C6),
          surface: const Color(0xFFF4F7FB),
        ),
        scaffoldBackgroundColor: const Color(0xFFF4F7FB),
        inputDecorationTheme: InputDecorationTheme(
          filled: true,
          fillColor: Colors.white,
          border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
        ),
      ),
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

  @override
  Widget build(BuildContext context) {
    if (!_ready) {
      return const Scaffold(
        body: Center(child: CircularProgressIndicator(color: Color(0xFF0059C6))),
      );
    }
    final session = _session;
    if (session == null) {
      return LoginPage(api: widget.api, onSignedIn: _signedIn);
    }
    return WelcomePage(session: session, onSignOut: _signOut);
  }
}
