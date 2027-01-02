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
    return SafeArea(
      bottom: false,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(20, 14, 20, 120),
        children: [
          const Text(
            'More',
            style: TextStyle(fontSize: 28, fontWeight: FontWeight.w700, letterSpacing: -0.4, height: 1.1),
          ),
          const SizedBox(height: 4),
          const Text('Menu, QR codes and your account', style: TextStyle(color: Palette.muted)),
          const SizedBox(height: 18),
          Material(
            color: Colors.white,
            clipBehavior: Clip.antiAlias,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(18),
              side: const BorderSide(color: Color(0xFFE8E4F2)),
            ),
            child: Column(
              children: [
                _Row(
                  icon: Icons.person_rounded,
                  color: Palette.violet,
                  title: 'Profile',
                  subtitle: session.profile.name.isEmpty ? 'Photo, name and password' : session.profile.name,
                  onTap: () => onOpen('profile'),
                ),
                const Divider(height: 1, indent: 68, endIndent: 16),
                _Row(
                  icon: Icons.restaurant_menu_rounded,
                  color: Palette.green,
                  title: 'Menu',
                  subtitle: 'Dishes, prices and availability',
                  onTap: () => onOpen('menu'),
                ),
                const Divider(height: 1, indent: 68, endIndent: 16),
                _Row(
                  icon: Icons.qr_code_2_rounded,
                  color: Palette.blue,
                  title: 'QR codes',
                  subtitle: 'Table codes and guest Wi-Fi',
                  onTap: () => onOpen('qr'),
                ),
                const Divider(height: 1, indent: 68, endIndent: 16),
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
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
          child: Row(
            children: [
              IconBadge(icon: icon, color: color, size: 42),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
                    Text(subtitle, style: const TextStyle(color: Palette.muted, fontSize: 13)),
                  ],
                ),
              ),
              const Icon(Icons.chevron_right_rounded, color: Palette.muted),
            ],
          ),
        ),
      ),
    );
  }
}

