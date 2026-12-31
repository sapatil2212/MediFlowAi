import 'package:flutter/material.dart';

import '../../call_alert.dart';
import '../../staff_api.dart';
import '../glass.dart';
import 'calls_sheet.dart';

class MorePage extends StatelessWidget {
  const MorePage({
    super.key,
    required this.session,
    required this.calls,
    required this.onOpen,
    required this.onSignOut,
  });

  final StaffSession session;
  final CallAlertController calls;
  final void Function(String destination) onOpen;
  final Future<void> Function() onSignOut;

  @override
  Widget build(BuildContext context) {
    final profile = session.profile;
    return SafeArea(
      bottom: false,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(20, 14, 20, 120),
        children: [
          const Text(
            'More',
            style: TextStyle(fontSize: 28, fontWeight: FontWeight.w800, height: 1.1),
          ),
          const SizedBox(height: 4),
          const Text('Menu, QR codes and your account', style: TextStyle(color: Palette.muted)),
          const SizedBox(height: 18),
          _Row(
            icon: Icons.restaurant_menu_rounded,
            color: Palette.green,
            title: 'Menu',
            subtitle: 'Dishes, prices and availability',
            onTap: () => onOpen('menu'),
          ),
          const SizedBox(height: 12),
          _Row(
            icon: Icons.qr_code_2_rounded,
            color: Palette.blue,
            title: 'QR codes',
            subtitle: 'Table codes and guest Wi-Fi',
            onTap: () => onOpen('qr'),
          ),
          const SizedBox(height: 12),
          ListenableBuilder(
            listenable: calls,
            builder: (context, _) => _Row(
              icon: Icons.notifications_active_rounded,
              color: Palette.amber,
              title: 'Customer calls',
              subtitle: calls.activeCalls.isEmpty
                  ? 'No one is calling'
                  : '${calls.activeCalls.length} active',
              onTap: () => showCallsSheet(context, calls),
            ),
          ),
          const SectionTitle('Your account'),
          GlassCard(
            child: Column(
              children: [
                _Info('Name', profile.name.isEmpty ? '—' : profile.name),
                _Info('Role', switch (profile.role) {
                  'resto_waiter' => 'Waiter',
                  'resto_manager' => 'Manager',
                  'resto_floor' => 'Floor staff',
                  _ => profile.roleLabel,
                }),
                _Info('Email', profile.email.isEmpty ? '—' : profile.email),
                _Info('Restaurant', profile.clinicName ?? '—'),
                _Info('Session until', _when(session.expiresAt), last: true),
              ],
            ),
          ),
          const SizedBox(height: 22),
          GradientButton(
            label: 'Sign out',
            icon: Icons.logout_rounded,
            colors: const [Color(0xFFE5484D), Color(0xFFB4262B)],
            onPressed: () => _confirm(context),
          ),
          const SizedBox(height: 12),
          const Text(
            'Alerts for customer calls keep running while you are signed in, even with the screen locked.',
            textAlign: TextAlign.center,
            style: TextStyle(color: Palette.muted, fontSize: 12.5, height: 1.4),
          ),
        ],
      ),
    );
  }

  Future<void> _confirm(BuildContext context) async {
    final leave = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Sign out?'),
        content: const Text(
          'You will stop getting customer call alerts on this phone until you sign in again.',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Stay')),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            style: FilledButton.styleFrom(backgroundColor: Palette.red),
            child: const Text('Sign out'),
          ),
        ],
      ),
    );
    if (leave == true) await onSignOut();
  }

  String _when(DateTime value) {
    final local = value.toLocal();
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    final hour = local.hour % 12 == 0 ? 12 : local.hour % 12;
    final minute = local.minute.toString().padLeft(2, '0');
    return '${local.day} ${months[local.month - 1]}, $hour:$minute ${local.hour >= 12 ? 'pm' : 'am'}';
  }
}

class _Row extends StatelessWidget {
  const _Row({
    required this.icon,
    required this.color,
    required this.title,
    required this.subtitle,
    required this.onTap,
  });

  final IconData icon;
  final Color color;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return GlassCard(
      onTap: onTap,
      child: Row(
        children: [
          IconBadge(icon: icon, color: color),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                Text(subtitle, style: const TextStyle(color: Palette.muted, fontSize: 13)),
              ],
            ),
          ),
          const Icon(Icons.chevron_right_rounded, color: Palette.muted),
        ],
      ),
    );
  }
}

class _Info extends StatelessWidget {
  const _Info(this.label, this.value, {this.last = false});

  final String label;
  final String value;
  final bool last;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.only(bottom: last ? 0 : 12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 108,
            child: Text(label, style: const TextStyle(color: Palette.muted)),
          ),
          Expanded(
            child: Text(value, style: const TextStyle(fontWeight: FontWeight.w600, height: 1.3)),
          ),
        ],
      ),
    );
  }
}
