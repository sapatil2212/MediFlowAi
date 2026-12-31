import 'package:flutter/material.dart';

import '../../call_alert.dart';
import '../../floor.dart';
import '../../staff_api.dart';
import '../glass.dart';
import 'calls_sheet.dart';
import 'live_screen.dart';

class HomePage extends StatelessWidget {
  const HomePage({
    super.key,
    required this.session,
    required this.api,
    required this.calls,
    required this.active,
    required this.onOpen,
  });

  final StaffSession session;
  final FloorApi api;
  final CallAlertController calls;
  final bool active;
  final void Function(String destination) onOpen;

  @override
  Widget build(BuildContext context) {
    final profile = session.profile;
    return LiveScreen<HomeData>(
      title: '',
      subtitle: '',
      active: active,
      interval: const Duration(seconds: 8),
      load: api.home,
      header: _Header(session: session, calls: calls),
      builder: (context, data) {
        return [
          GlassCard(
            padding: const EdgeInsets.symmetric(vertical: 16, horizontal: 8),
            child: Row(
              children: [
                _Tile(icon: Icons.table_restaurant_rounded, label: 'Tables', onTap: () => onOpen('tables')),
                _Tile(
                  icon: Icons.groups_2_rounded,
                  label: 'Waiting',
                  color: Palette.amber,
                  onTap: () => onOpen('waiting'),
                ),
                _Tile(
                  icon: Icons.soup_kitchen_rounded,
                  label: 'Kitchen',
                  color: Palette.red,
                  onTap: () => onOpen('kitchen'),
                ),
                _Tile(
                  icon: Icons.restaurant_menu_rounded,
                  label: 'Menu',
                  color: Palette.green,
                  onTap: () => onOpen('menu'),
                ),
                _Tile(
                  icon: Icons.qr_code_2_rounded,
                  label: 'QR codes',
                  color: Palette.blue,
                  onTap: () => onOpen('qr'),
                ),
              ],
            ),
          ),
          SectionTitle(
            'Customer calls',
            trailing: TextButton(
              onPressed: () => showCallsSheet(context, calls),
              child: const Text('View all  ›', style: TextStyle(fontWeight: FontWeight.w700)),
            ),
          ),
          ListenableBuilder(
            listenable: calls,
            builder: (context, _) => _CallsCard(calls: calls),
          ),
          const SectionTitle('Floor at a glance'),
          Row(
            children: [
              Expanded(child: _TablesGlance(data: data, onTap: () => onOpen('tables'))),
              const SizedBox(width: 12),
              Expanded(child: _KitchenGlance(data: data, onTap: () => onOpen('kitchen'))),
            ],
          ),
          const SizedBox(height: 14),
          GlassCard(
            onTap: () => onOpen('waiting'),
            child: Row(
              children: [
                const IconBadge(icon: Icons.groups_2_rounded, color: Palette.amber),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        'Waiting area',
                        style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5),
                      ),
                      Text(
                        data.tablesAvailable > 0
                            ? '${data.tablesAvailable} tables free right now'
                            : 'No free tables at the moment',
                        style: const TextStyle(color: Palette.muted, fontSize: 13),
                      ),
                    ],
                  ),
                ),
                const Icon(Icons.chevron_right_rounded, color: Palette.muted),
              ],
            ),
          ),
          if (profile.clinicName != null) const SizedBox(height: 4),
        ];
      },
    );
  }
}

class _Header extends StatelessWidget {
  const _Header({required this.session, required this.calls});

  final StaffSession session;
  final CallAlertController calls;

  String get _initials {
    final parts = session.profile.name.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty);
    final letters = parts.take(2).map((part) => part[0].toUpperCase()).join();
    return letters.isEmpty ? 'B' : letters;
  }

  @override
  Widget build(BuildContext context) {
    final profile = session.profile;
    final role = switch (profile.role) {
      'resto_waiter' => 'Waiter',
      'resto_manager' => 'Manager',
      'resto_floor' => 'Floor staff',
      _ => profile.roleLabel,
    };
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 14, 12, 14),
      child: Row(
        children: [
          Container(
            width: 64,
            height: 64,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              gradient: const LinearGradient(
                colors: [Palette.violet, Color(0xFF8B5CF6)],
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
              ),
              border: Border.all(color: Colors.white, width: 3),
              boxShadow: [
                BoxShadow(
                  color: Palette.violet.withValues(alpha: 0.30),
                  blurRadius: 16,
                  offset: const Offset(0, 6),
                ),
              ],
            ),
            child: Text(
              _initials,
              style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w800),
            ),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('Welcome back,', style: TextStyle(color: Palette.ink, fontSize: 14)),
                Row(
                  children: [
                    Flexible(
                      child: Text(
                        profile.name.isEmpty ? 'there' : profile.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w900, height: 1.15),
                      ),
                    ),
                    const SizedBox(width: 6),
                    const Icon(Icons.verified_rounded, color: Palette.amber, size: 20),
                  ],
                ),
                Text(
                  '$role · ${profile.clinicName ?? 'Your restaurant'}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(color: Palette.muted, fontSize: 13),
                ),
              ],
            ),
          ),
          ListenableBuilder(
            listenable: calls,
            builder: (context, _) {
              final count = calls.openCalls.length;
              return IconButton(
                onPressed: () => showCallsSheet(context, calls),
                icon: Badge(
                  isLabelVisible: count > 0,
                  label: Text('$count'),
                  backgroundColor: Palette.amber,
                  textColor: Colors.white,
                  child: Icon(
                    count > 0 ? Icons.notifications_active_rounded : Icons.notifications_none_rounded,
                    size: 28,
                    color: Palette.violetDeep,
                  ),
                ),
              );
            },
          ),
        ],
      ),
    );
  }
}

class _Tile extends StatelessWidget {
  const _Tile({
    required this.icon,
    required this.label,
    required this.onTap,
    this.color = Palette.violet,
  });

  final IconData icon;
  final String label;
  final VoidCallback onTap;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Column(
            children: [
              IconBadge(icon: icon, color: color, size: 48),
              const SizedBox(height: 8),
              Text(
                label,
                maxLines: 1,
                style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _CallsCard extends StatelessWidget {
  const _CallsCard({required this.calls});

  final CallAlertController calls;

  @override
  Widget build(BuildContext context) {
    final items = calls.activeCalls;
    if (items.isEmpty) {
      return const GlassCard(
        child: Row(
          children: [
            IconBadge(icon: Icons.check_circle_rounded, color: Palette.green),
            SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('All calm', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5)),
                  Text(
                    'No customer is calling right now.',
                    style: TextStyle(color: Palette.muted, fontSize: 13),
                  ),
                ],
              ),
            ),
          ],
        ),
      );
    }
    return GlassCard(
      padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 14),
      child: Column(
        children: [
          for (final call in items.take(3)) CallRow(call: call, controller: calls),
        ],
      ),
    );
  }
}

class _TablesGlance extends StatelessWidget {
  const _TablesGlance({required this.data, required this.onTap});

  final HomeData data;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final progress = data.tablesTotal == 0 ? 0.0 : data.tablesOccupied / data.tablesTotal;
    return GlassCard(
      onTap: onTap,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const IconBadge(icon: Icons.table_restaurant_rounded, size: 40),
          const SizedBox(height: 12),
          const Text('Tables', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5)),
          Text(
            '${data.tablesOccupied} of ${data.tablesTotal} in use',
            style: const TextStyle(color: Palette.muted, fontSize: 12.5),
          ),
          const SizedBox(height: 12),
          ClipRRect(
            borderRadius: BorderRadius.circular(99),
            child: LinearProgressIndicator(
              value: progress,
              minHeight: 8,
              backgroundColor: Palette.violetSoft,
              valueColor: const AlwaysStoppedAnimation(Palette.violet),
            ),
          ),
          const SizedBox(height: 6),
          Align(
            alignment: Alignment.centerRight,
            child: Text(
              '${(progress * 100).round()}%',
              style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5),
            ),
          ),
        ],
      ),
    );
  }
}

class _KitchenGlance extends StatelessWidget {
  const _KitchenGlance({required this.data, required this.onTap});

  final HomeData data;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    Widget stat(String label, int value, Color color) => Expanded(
      child: Column(
        children: [
          Text(
            '$value',
            style: TextStyle(fontSize: 22, fontWeight: FontWeight.w900, color: color),
          ),
          Text(label, style: const TextStyle(color: Palette.muted, fontSize: 11.5)),
        ],
      ),
    );
    return GlassCard(
      onTap: onTap,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const IconBadge(icon: Icons.soup_kitchen_rounded, color: Palette.red, size: 40),
          const SizedBox(height: 12),
          const Text('Kitchen', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5)),
          const Text('Orders right now', style: TextStyle(color: Palette.muted, fontSize: 12.5)),
          const SizedBox(height: 10),
          Row(
            children: [
              stat('New', data.kitchenNew, Palette.amber),
              stat('Cooking', data.kitchenPreparing, Palette.violet),
              stat('Ready', data.kitchenReady, Palette.green),
            ],
          ),
        ],
      ),
    );
  }
}
