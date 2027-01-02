import 'package:flutter/material.dart';

import '../staff_api.dart';
import 'glass.dart';

class WelcomePage extends StatelessWidget {
  const WelcomePage({super.key, required this.session, required this.onSignOut});

  final StaffSession session;
  final Future<void> Function() onSignOut;

  @override
  Widget build(BuildContext context) {
    final profile = session.profile;
    final first = profile.name.trim().split(RegExp(r'\s+')).first;
    final clinic = profile.clinicName ?? 'Your clinic';

    return Scaffold(
      body: AuroraBackground(
        child: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 12, 8, 0),
              child: Row(
                children: [
                  Image.asset('assets/bmt-logo.png', height: 36),
                  const SizedBox(width: 10),
                  const Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'BookMyTime',
                          style: TextStyle(
                            fontWeight: FontWeight.w700,
                            color: Palette.ink,
                            fontSize: 16,
                          ),
                        ),
                        Text(
                          'Staff',
                          style: TextStyle(color: Palette.muted, fontSize: 12),
                        ),
                      ],
                    ),
                  ),
                  TextButton(onPressed: () => _confirmSignOut(context), child: const Text('Sign out')),
                ],
              ),
            ),
            Expanded(
              child: ListView(
                padding: const EdgeInsets.fromLTRB(20, 18, 20, 28),
                children: [
                  Text(
                    '${_greeting()}, ${first.isEmpty ? 'there' : first}',
                    style: const TextStyle(
                      fontSize: 30,
                      height: 1.15,
                      fontWeight: FontWeight.w700,
                      color: Palette.ink,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    profile.welcomeLine(clinic),
                    style: const TextStyle(fontSize: 16, height: 1.4, color: Palette.ink),
                  ),
                  const SizedBox(height: 18),
                  _RoleBanner(profile: profile),
                  const SizedBox(height: 14),
                  Row(
                    children: [
                      Expanded(
                        child: _StatCard(
                          label: 'Session',
                          value: 'Until ${_clock(session.expiresAt)}',
                          detail: 'Stays on this phone',
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: _StatCard(
                          label: 'Workspace',
                          value: profile.plan ?? 'Active',
                          detail: profile.profession ?? 'BookMyTime',
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 18),
                  const _SectionTitle('Your account'),
                  _DetailCard(
                    rows: [
                      _Detail('Name', profile.name.isEmpty ? '—' : profile.name),
                      _Detail('Role', profile.roleLabel),
                      _Detail('Email', profile.email.isEmpty ? '—' : profile.email),
                      if (profile.phone != null) _Detail('Phone', profile.phone!),
                      _Detail('Clinic', clinic),
                    ],
                  ),
                  const SizedBox(height: 18),
                  const _SectionTitle('On this phone'),
                  const _DetailCard(
                    rows: [
                      _Detail(
                        'Sign-in',
                        'One session, using the same staff email or phone and password as the clinic dashboard.',
                      ),
                      _Detail(
                        'Password',
                        'Not stored on the phone. Sign out leaves this app, and the session ends when it expires.',
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ],
        ),
        ),
      ),
    );
  }

  Future<void> _confirmSignOut(BuildContext context) async {
    final leave = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Sign out?'),
        content: const Text('This phone will ask for the staff password again next time.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Stay')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Sign out')),
        ],
      ),
    );
    if (leave == true) await onSignOut();
  }
}

class _RoleBanner extends StatelessWidget {
  const _RoleBanner({required this.profile});

  final StaffProfile profile;

  @override
  Widget build(BuildContext context) {
    final doctor = profile.role == 'doctor';
    final reception = profile.role == 'reception';
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Palette.violet,
        borderRadius: BorderRadius.circular(18),
      ),
      child: Row(
        children: [
          Icon(
            doctor
                ? Icons.medical_services_outlined
                : reception
                ? Icons.desk_outlined
                : Icons.apartment_outlined,
            color: Colors.white,
            size: 28,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  profile.roleLabel,
                  style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 2),
                Text(
                  doctor
                      ? 'Clinical staff access for your clinic workspace.'
                      : reception
                      ? 'Front desk access for your clinic workspace.'
                      : 'Signed in with your BookMyTime account.',
                  style: const TextStyle(color: Color(0xFFE8DEFF), height: 1.3),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _StatCard extends StatelessWidget {
  const _StatCard({required this.label, required this.value, required this.detail});

  final String label;
  final String value;
  final String detail;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0xFFE7E4F0)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: const TextStyle(color: Palette.muted, fontSize: 12)),
          const SizedBox(height: 6),
          Text(
            value,
            style: const TextStyle(fontWeight: FontWeight.w700, color: Palette.ink, fontSize: 15),
          ),
          const SizedBox(height: 2),
          Text(detail, style: const TextStyle(color: Palette.muted, fontSize: 12)),
        ],
      ),
    );
  }
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle(this.text);

  final String text;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Text(
        text,
        style: const TextStyle(fontWeight: FontWeight.w700, color: Palette.ink),
      ),
    );
  }
}

class _Detail {
  const _Detail(this.label, this.value);

  final String label;
  final String value;
}

class _DetailCard extends StatelessWidget {
  const _DetailCard({required this.rows});

  final List<_Detail> rows;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0xFFE7E4F0)),
      ),
      child: Column(
        children: [
          for (var i = 0; i < rows.length; i++) ...[
            if (i > 0) const Divider(height: 1, color: Color(0xFFE7E4F0)),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SizedBox(
                    width: 88,
                    child: Text(rows[i].label, style: const TextStyle(color: Palette.muted)),
                  ),
                  Expanded(
                    child: Text(
                      rows[i].value,
                      style: const TextStyle(color: Palette.ink, height: 1.35),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

String _greeting() {
  final hour = DateTime.now().hour;
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

String _clock(DateTime when) {
  final local = when.toLocal();
  final hour = local.hour % 12 == 0 ? 12 : local.hour % 12;
  final minute = local.minute.toString().padLeft(2, '0');
  final suffix = local.hour >= 12 ? 'pm' : 'am';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return '${local.day} ${months[local.month - 1]}, $hour:$minute $suffix';
}
