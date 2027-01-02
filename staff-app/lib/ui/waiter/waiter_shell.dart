import 'package:flutter/material.dart';

import '../../call_alert.dart';
import '../../floor.dart';
import '../../staff_api.dart';
import '../glass.dart';
import 'home_page.dart';
import 'kitchen_page.dart';
import 'menu_page.dart';
import 'more_page.dart';
import 'profile_page.dart';
import 'qr_page.dart';
import 'tables_page.dart';
import 'waiting_page.dart';

/// The restaurant floor app: five tabs, plus the call pop-up above everything.
class WaiterShell extends StatefulWidget {
  const WaiterShell({
    super.key,
    required this.api,
    required this.session,
    required this.onSignOut,
    required this.onSessionEnded,
    required this.onProfile,
  });

  final StaffApi api;
  final StaffSession session;
  final Future<void> Function() onSignOut;
  final VoidCallback onSessionEnded;
  final ValueChanged<StaffProfile> onProfile;

  @override
  State<WaiterShell> createState() => _WaiterShellState();
}

class _WaiterShellState extends State<WaiterShell> {
  static const _tabs = ['home', 'tables', 'kitchen', 'waiting', 'more'];

  late final FloorApi _floor = FloorApi(widget.api, widget.session.token);
  late final CallAlertController _calls = CallAlertController(
    api: widget.api,
    token: widget.session.token,
    myRole: widget.session.profile.role,
    onSessionEnded: widget.onSessionEnded,
  );
  int _index = 0;
  final List<int> _history = [0];

  void _selectTab(int index) {
    if (index == _index) return;
    setState(() {
      _history.add(index);
      _index = index;
    });
  }

  void _backTab() {
    if (_history.length < 2) return;
    setState(() {
      _history.removeLast();
      _index = _history.last;
    });
  }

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

  void _open(String destination) {
    final tab = _tabs.indexOf(destination);
    if (tab >= 0) {
      _selectTab(tab);
      return;
    }
    final Widget page = switch (destination) {
      'menu' => MenuPage(api: _floor, onBack: () => Navigator.of(context).pop()),
      'profile' => ProfilePage(
        api: widget.api,
        session: widget.session,
        onUpdated: widget.onProfile,
        onBack: () => Navigator.of(context).pop(),
      ),
      _ => QrPage(api: _floor, onBack: () => Navigator.of(context).pop()),
    };
    Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => Scaffold(body: page)));
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: _index == 0,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop) return;
        _backTab();
      },
      child: Scaffold(
          extendBody: true,
          body: AuroraBackground(
            child: IndexedStack(
              index: _index,
              children: [
                HomePage(
                  session: widget.session,
                  api: _floor,
                  calls: _calls,
                  active: _index == 0,
                  onOpen: _open,
                ),
                SafeArea(child: TablesPage(api: _floor, active: _index == 1)),
                SafeArea(child: KitchenPage(api: _floor, active: _index == 2)),
                SafeArea(child: WaitingPage(api: _floor, active: _index == 3)),
                MorePage(
                  session: widget.session,
                  calls: _calls,
                  onOpen: _open,
                  onSignOut: widget.onSignOut,
                ),
              ],
            ),
          ),
          bottomNavigationBar: _NavBar(
            index: _index,
            onSelected: _selectTab,
            badge: ListenableBuilder(
              listenable: _calls,
              builder: (context, _) => _calls.openCalls.isEmpty
                  ? const SizedBox.shrink()
                  : Container(
                      width: 9,
                      height: 9,
                      decoration: const BoxDecoration(color: Palette.amber, shape: BoxShape.circle),
                    ),
            ),
          ),
        ),
    );
  }
}

class _NavBar extends StatelessWidget {
  const _NavBar({required this.index, required this.onSelected, required this.badge});

  final int index;
  final ValueChanged<int> onSelected;
  final Widget badge;

  static const _items = [
    (Icons.home_outlined, Icons.home_rounded, 'Home'),
    (Icons.table_restaurant_outlined, Icons.table_restaurant_rounded, 'Tables'),
    (Icons.soup_kitchen_outlined, Icons.soup_kitchen_rounded, 'Kitchen'),
    (Icons.groups_2_outlined, Icons.groups_2_rounded, 'Waiting'),
    (Icons.grid_view_outlined, Icons.grid_view_rounded, 'More'),
  ];

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
        child: GlassCard(
          radius: 28,
          blur: 22,
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
          child: Row(
            children: [
              for (var i = 0; i < _items.length; i++)
                Expanded(
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: () => onSelected(i),
                    child: AnimatedContainer(
                      duration: const Duration(milliseconds: 200),
                      padding: const EdgeInsets.symmetric(vertical: 8),
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(20),
                        color: Colors.transparent,
                      ),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Stack(
                            clipBehavior: Clip.none,
                            children: [
                              AnimatedContainer(
                                duration: const Duration(milliseconds: 200),
                                width: 42,
                                height: 30,
                                decoration: BoxDecoration(
                                  color: i == index ? Palette.ink : Colors.transparent,
                                  borderRadius: BorderRadius.circular(15),
                                ),
                                child: Icon(
                                  i == index ? _items[i].$2 : _items[i].$1,
                                  color: i == index ? Colors.white : Palette.muted,
                                  size: 20,
                                ),
                              ),
                              if (i == 0) Positioned(right: -2, top: -1, child: badge),
                            ],
                          ),
                          const SizedBox(height: 3),
                          Text(
                            _items[i].$3,
                            style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w700,
                              color: i == index ? Palette.ink : Palette.muted,
                            ),
                          ),
                        ],
                      ),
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

/// Used by main.dart to decide between this shell and the plain welcome screen.
bool opensWaiterApp(StaffSession session) => isFloorRole(session.profile.role);
