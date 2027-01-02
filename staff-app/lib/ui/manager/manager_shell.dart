import 'package:flutter/material.dart';

import '../../call_alert.dart';
import '../../floor.dart';
import '../../staff_api.dart';
import '../glass.dart';
import '../waiter/kitchen_page.dart';
import '../waiter/live_screen.dart';
import '../waiter/menu_page.dart';
import '../waiter/profile_page.dart';
import '../waiter/qr_page.dart';
import '../waiter/tables_page.dart';
import '../waiter/waiting_page.dart';
import 'bills_page.dart';

/// Restaurant manager, or the restaurant admin when [sales] is true.
/// Bills are the home screen. Plans and the owner's login are not here.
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
  int _index = 0;
  int _floorTab = 0;
  final List<int> _history = [0];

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

  void _select(int index) {
    if (index == _index) return;
    setState(() {
      _history.add(index);
      _index = index;
    });
  }

  void _open(String destination) {
    final page = switch (destination) {
      'menu' => MenuPage(api: _floor, onBack: () => Navigator.of(context).pop()),
      _ => QrPage(api: _floor, onBack: () => Navigator.of(context).pop()),
    };
    Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => Scaffold(body: page)));
  }

  @override
  Widget build(BuildContext context) {
    final tabs = widget.sales ? 4 : 3;
    return PopScope(
      canPop: _index == 0,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop) return;
        if (_history.length < 2) return;
        setState(() {
          _history.removeLast();
          _index = _history.last;
        });
      },
      child: Scaffold(
        extendBody: true,
        body: AuroraBackground(
          child: IndexedStack(
            index: _index,
            children: [
              BillsPage(api: _floor, title: widget.sales ? 'Admin' : 'Manager'),
              _FloorPager(
                index: _floorTab,
                onChanged: (value) => setState(() => _floorTab = value),
                active: _index == 1,
                floor: _floor,
              ),
              _DeskMore(
                session: widget.session,
                sales: widget.sales,
                api: widget.api,
                onProfile: widget.onProfile,
                onOpen: _open,
                onSignOut: widget.onSignOut,
              ),
              if (widget.sales) SalesPage(api: _floor, session: widget.session),
            ],
          ),
        ),
        bottomNavigationBar: _Bar(
          index: _index,
          sales: widget.sales,
          onSelected: (value) {
            if (value < tabs) _select(value);
          },
        ),
      ),
    );
  }
}

class _FloorPager extends StatelessWidget {
  const _FloorPager({
    required this.index,
    required this.onChanged,
    required this.active,
    required this.floor,
  });

  final int index;
  final ValueChanged<int> onChanged;
  final bool active;
  final FloorApi floor;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        const SizedBox(height: 8),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: FilterChips(
            labels: const ['Tables', 'Kitchen', 'Waiting'],
            selected: index,
            onSelected: onChanged,
          ),
        ),
        Expanded(
          child: IndexedStack(
            index: index,
            children: [
              TablesPage(api: floor, active: active && index == 0),
              KitchenPage(api: floor, active: active && index == 1),
              WaitingPage(api: floor, active: active && index == 2),
            ],
          ),
        ),
      ],
    );
  }
}

class _DeskMore extends StatelessWidget {
  const _DeskMore({
    required this.session,
    required this.sales,
    required this.api,
    required this.onProfile,
    required this.onOpen,
    required this.onSignOut,
  });

  final StaffSession session;
  final bool sales;
  final StaffApi api;
  final ValueChanged<StaffProfile> onProfile;
  final void Function(String destination) onOpen;
  final Future<void> Function() onSignOut;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: ListView(
        padding: const EdgeInsets.fromLTRB(20, 18, 20, 120),
        children: [
          Text(sales ? 'Restaurant admin' : 'Manager', style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w800)),
          const SizedBox(height: 4),
          Text(
            sales
                ? 'Bills, the floor, and today\'s sales. Plan changes stay on the website.'
                : 'Bills and the floor. Sales, plans, and the owner login stay with the admin.',
            style: const TextStyle(color: Palette.muted, height: 1.35),
          ),
          const SizedBox(height: 16),
          _Link(
            icon: Icons.person_rounded,
            title: 'Profile',
            onTap: () {
              Navigator.of(context).push(
                MaterialPageRoute<void>(
                  builder: (_) => Scaffold(
                    body: ProfilePage(
                      api: api,
                      session: session,
                      onUpdated: onProfile,
                      onBack: () => Navigator.of(context).pop(),
                    ),
                  ),
                ),
              );
            },
          ),
          _Link(icon: Icons.restaurant_menu_rounded, title: 'Menu', onTap: () => onOpen('menu')),
          _Link(icon: Icons.qr_code_2_rounded, title: 'QR codes', onTap: () => onOpen('qr')),
          const SizedBox(height: 18),
          GradientButton(
            label: 'Sign out',
            icon: Icons.logout_rounded,
            colors: const [Color(0xFFE5484D), Color(0xFFB4262B)],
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
              if (leave == true) await onSignOut();
            },
          ),
        ],
      ),
    );
  }
}

class _Link extends StatelessWidget {
  const _Link({required this.icon, required this.title, required this.onTap});

  final IconData icon;
  final String title;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: GlassCard(
        onTap: onTap,
        child: Row(
          children: [
            Icon(icon, color: Palette.violet),
            const SizedBox(width: 12),
            Expanded(child: Text(title, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
            const Icon(Icons.chevron_right_rounded, color: Palette.muted),
          ],
        ),
      ),
    );
  }
}

class _Bar extends StatelessWidget {
  const _Bar({required this.index, required this.sales, required this.onSelected});

  final int index;
  final bool sales;
  final ValueChanged<int> onSelected;

  @override
  Widget build(BuildContext context) {
    final items = [
      (Icons.receipt_long_rounded, 'Bills'),
      (Icons.table_restaurant_rounded, 'Floor'),
      (Icons.grid_view_rounded, 'More'),
      if (sales) (Icons.payments_rounded, 'Sales'),
    ];
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
        child: GlassCard(
          radius: 28,
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
          child: Row(
            children: [
              for (var i = 0; i < items.length; i++)
                Expanded(
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: () => onSelected(i),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(items[i].$1, color: i == index ? Palette.violet : Palette.muted),
                        const SizedBox(height: 3),
                        Text(
                          items[i].$2,
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w700,
                            color: i == index ? Palette.violet : Palette.muted,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
