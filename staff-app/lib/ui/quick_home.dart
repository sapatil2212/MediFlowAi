import 'package:flutter/material.dart';

import 'glass.dart';

enum HomeSpot { big, medium, small, menu }

class HomeChoice {
  const HomeChoice({
    required this.id,
    required this.label,
    required this.hint,
    required this.icon,
    required this.group,
    this.shortLabel,
    this.spot = HomeSpot.menu,
    this.accent = Palette.violet,
  });

  final String id;
  final String label;
  final String hint;
  final IconData icon;
  final String group;
  final String? shortLabel;
  final HomeSpot spot;
  final Color accent;

  String get bottomLabel => shortLabel ?? label;
}

/// Home used by clinic and restaurant admins.
/// Big cards for the jobs people do all day, smaller cards for the next ones,
/// a round bar for the basics, and a Menu button for everything else.
class QuickHome extends StatefulWidget {
  const QuickHome({
    super.key,
    required this.title,
    required this.place,
    required this.choices,
    required this.bottomIds,
    required this.groupOrder,
    required this.onOpen,
    required this.onSignOut,
    this.personName = '',
    this.onRefresh,
    this.busy = false,
    this.error,
  });

  final String title;
  final String place;
  final String personName;
  final List<HomeChoice> choices;
  final List<String> bottomIds;
  final List<String> groupOrder;
  final void Function(BuildContext context, HomeChoice choice) onOpen;
  final Future<void> Function() onSignOut;
  final Future<void> Function()? onRefresh;
  final bool busy;
  final String? error;

  @override
  State<QuickHome> createState() => _QuickHomeState();
}

class _QuickHomeState extends State<QuickHome> {
  final _scaffold = GlobalKey<ScaffoldState>();
  final _scroll = ScrollController();

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  HomeChoice? _byId(String id) {
    for (final choice in widget.choices) {
      if (choice.id == id) return choice;
    }
    return null;
  }

  void _openMenu() => _scaffold.currentState?.openDrawer();

  void _goHome() {
    if (_scroll.hasClients) {
      _scroll.animateTo(0, duration: const Duration(milliseconds: 280), curve: Curves.easeOut);
    }
  }

  Future<void> _signOut() async {
    final leave = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Sign out?'),
        content: const Text('You can sign in again with the same email and password.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Stay')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Sign out')),
        ],
      ),
    );
    if (leave == true) await widget.onSignOut();
  }

  @override
  Widget build(BuildContext context) {
    final big = widget.choices.where((item) => item.spot == HomeSpot.big).toList();
    final medium = widget.choices.where((item) => item.spot == HomeSpot.medium).toList();
    final small = widget.choices.where((item) => item.spot == HomeSpot.small).toList();
    final bottom = [for (final id in widget.bottomIds) _byId(id)].whereType<HomeChoice>().take(4).toList();
    final hello = widget.personName.trim().isEmpty ? null : 'Hello, ${widget.personName.trim().split(' ').first}';

    return Scaffold(
      key: _scaffold,
      backgroundColor: Colors.transparent,
      drawer: _MenuDrawer(
        title: widget.title,
        place: widget.place,
        choices: widget.choices,
        groupOrder: widget.groupOrder,
        onOpen: (choice) {
          Navigator.of(context).pop();
          widget.onOpen(context, choice);
        },
        onSignOut: () {
          Navigator.of(context).pop();
          _signOut();
        },
      ),
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 10, 16, 4),
              child: Row(
                children: [
                  Material(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(24),
                    elevation: 0,
                    child: InkWell(
                      borderRadius: BorderRadius.circular(24),
                      onTap: _openMenu,
                      child: const Padding(
                        padding: EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                        child: Row(
                          children: [
                            Icon(Icons.menu_rounded, color: Palette.violet),
                            SizedBox(width: 6),
                            Text('Menu', style: TextStyle(fontWeight: FontWeight.w800, color: Palette.violet)),
                          ],
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(widget.title, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
                        if (widget.place.isNotEmpty)
                          Text(widget.place, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Palette.muted, fontSize: 13)),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            Expanded(
              child: RefreshIndicator(
                color: Palette.violet,
                onRefresh: widget.onRefresh ?? () async {},
                child: ListView(
                  controller: _scroll,
                  physics: const AlwaysScrollableScrollPhysics(),
                  padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
                  children: [
                    if (hello != null)
                      Text(hello, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
                    const Text('Tap a card to open it.', style: TextStyle(color: Palette.muted)),
                    if (widget.busy)
                      const Padding(
                        padding: EdgeInsets.only(top: 48),
                        child: Center(child: CircularProgressIndicator(color: Palette.violet)),
                      ),
                    if (widget.error != null)
                      Padding(
                        padding: const EdgeInsets.only(top: 16),
                        child: GlassCard(
                          tint: const Color(0xFFFFE9E9),
                          child: Text(widget.error!, style: const TextStyle(color: Color(0xFF8A241C))),
                        ),
                      ),
                    if (big.isNotEmpty) ...[
                      const _SpotTitle('Start here'),
                      _BigRow(items: big, onOpen: (choice) => widget.onOpen(context, choice)),
                    ],
                    if (medium.isNotEmpty) ...[
                      const _SpotTitle('Everyday jobs'),
                      _PairGrid(items: medium, onOpen: (choice) => widget.onOpen(context, choice)),
                    ],
                    if (small.isNotEmpty) ...[
                      const _SpotTitle('Shortcuts'),
                      _PairGrid(items: small, compact: true, onOpen: (choice) => widget.onOpen(context, choice)),
                    ],
                  ],
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
              child: GlassCard(
                radius: 36,
                blur: 22,
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
                child: Row(
                  children: [
                    _RoundButton(icon: Icons.home_rounded, label: 'Home', selected: true, onTap: _goHome),
                    for (final choice in bottom)
                      _RoundButton(
                        icon: choice.icon,
                        label: choice.bottomLabel,
                        onTap: () => widget.onOpen(context, choice),
                      ),
                    _RoundButton(icon: Icons.menu_rounded, label: 'Menu', onTap: _openMenu),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _SpotTitle extends StatelessWidget {
  const _SpotTitle(this.text);

  final String text;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(top: 18, bottom: 10),
      child: Text(text, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
    );
  }
}

class _BigRow extends StatelessWidget {
  const _BigRow({required this.items, required this.onOpen});

  final List<HomeChoice> items;
  final ValueChanged<HomeChoice> onOpen;

  @override
  Widget build(BuildContext context) {
    final shown = items.take(2).toList();
    return Row(
      children: [
        for (var i = 0; i < shown.length; i++) ...[
          if (i > 0) const SizedBox(width: 12),
          Expanded(child: _BigCard(choice: shown[i], onTap: () => onOpen(shown[i]))),
        ],
      ],
    );
  }
}

class _BigCard extends StatelessWidget {
  const _BigCard({required this.choice, required this.onTap});

  final HomeChoice choice;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: '${choice.label}. ${choice.hint}',
      child: GlassCard(
        onTap: onTap,
        padding: const EdgeInsets.all(16),
        child: SizedBox(
          height: 138,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              _IconBadge(icon: choice.icon, color: choice.accent, size: 48),
              const Spacer(),
              Text(choice.label, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800, height: 1.15)),
              const SizedBox(height: 4),
              Text(choice.hint, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Palette.muted, fontSize: 13, height: 1.2)),
            ],
          ),
        ),
      ),
    );
  }
}

class _PairGrid extends StatelessWidget {
  const _PairGrid({required this.items, required this.onOpen, this.compact = false});

  final List<HomeChoice> items;
  final ValueChanged<HomeChoice> onOpen;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final rows = <Widget>[];
    for (var i = 0; i < items.length; i += 2) {
      final left = items[i];
      final right = i + 1 < items.length ? items[i + 1] : null;
      rows.add(
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Row(
            children: [
              Expanded(child: _JobCard(choice: left, compact: compact, onTap: () => onOpen(left))),
              const SizedBox(width: 10),
              Expanded(
                child: right == null
                    ? const SizedBox.shrink()
                    : _JobCard(choice: right, compact: compact, onTap: () => onOpen(right)),
              ),
            ],
          ),
        ),
      );
    }
    return Column(children: rows);
  }
}

class _JobCard extends StatelessWidget {
  const _JobCard({required this.choice, required this.compact, required this.onTap});

  final HomeChoice choice;
  final bool compact;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: '${choice.label}. ${choice.hint}',
      child: GlassCard(
        onTap: onTap,
        padding: EdgeInsets.symmetric(horizontal: 12, vertical: compact ? 12 : 14),
        child: compact
            ? Column(
                children: [
                  _IconBadge(icon: choice.icon, color: Palette.violet, size: 36),
                  const SizedBox(height: 8),
                  Text(choice.label, textAlign: TextAlign.center, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13, height: 1.15)),
                ],
              )
            : Row(
                children: [
                  _IconBadge(icon: choice.icon, color: Palette.violet, size: 40),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(choice.label, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, height: 1.15)),
                        const SizedBox(height: 2),
                        Text(choice.hint, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Palette.muted, fontSize: 12, height: 1.2)),
                      ],
                    ),
                  ),
                ],
              ),
      ),
    );
  }
}

class _IconBadge extends StatelessWidget {
  const _IconBadge({required this.icon, required this.color, required this.size});

  final IconData icon;
  final Color color;
  final double size;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(color: color.withValues(alpha: 0.12), shape: BoxShape.circle),
      child: Icon(icon, color: color, size: size * 0.5),
    );
  }
}

class _RoundButton extends StatelessWidget {
  const _RoundButton({required this.icon, required this.label, required this.onTap, this.selected = false});

  final IconData icon;
  final String label;
  final VoidCallback onTap;
  final bool selected;

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Semantics(
        button: true,
        label: label,
        child: InkWell(
          borderRadius: BorderRadius.circular(28),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 46,
                  height: 46,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: selected ? Palette.violet : Palette.violetSoft,
                  ),
                  child: Icon(icon, color: selected ? Colors.white : Palette.violet, size: 22),
                ),
                const SizedBox(height: 4),
                Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: selected ? Palette.violet : Palette.muted),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _MenuDrawer extends StatelessWidget {
  const _MenuDrawer({
    required this.title,
    required this.place,
    required this.choices,
    required this.groupOrder,
    required this.onOpen,
    required this.onSignOut,
  });

  final String title;
  final String place;
  final List<HomeChoice> choices;
  final List<String> groupOrder;
  final ValueChanged<HomeChoice> onOpen;
  final VoidCallback onSignOut;

  @override
  Widget build(BuildContext context) {
    final groups = <String, List<HomeChoice>>{};
    for (final choice in choices) {
      groups.putIfAbsent(choice.group, () => []).add(choice);
    }
    final names = [
      ...groupOrder.where(groups.containsKey),
      ...groups.keys.where((name) => !groupOrder.contains(name)),
    ];

    return Drawer(
      backgroundColor: const Color(0xFFF7F4FF),
      child: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 16, 12, 8),
              child: Row(
                children: [
                  const Expanded(
                    child: Text('BookMyTime', style: TextStyle(color: Palette.violet, fontWeight: FontWeight.w800)),
                  ),
                  IconButton(onPressed: () => Navigator.of(context).pop(), icon: const Icon(Icons.close_rounded)),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
                  if (place.isNotEmpty) Text(place, style: const TextStyle(color: Palette.muted)),
                ],
              ),
            ),
            Expanded(
              child: ListView(
                padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
                children: [
                  for (final name in names) ...[
                    Padding(
                      padding: const EdgeInsets.fromLTRB(8, 12, 8, 6),
                      child: Text(name, style: const TextStyle(fontWeight: FontWeight.w800, color: Palette.muted)),
                    ),
                    for (final choice in groups[name]!)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 6),
                        child: Material(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(16),
                          child: InkWell(
                            borderRadius: BorderRadius.circular(16),
                            onTap: () => onOpen(choice),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                              child: Row(
                                children: [
                                  _IconBadge(icon: choice.icon, color: Palette.violet, size: 36),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Text(choice.label, style: const TextStyle(fontWeight: FontWeight.w800)),
                                        Text(choice.hint, style: const TextStyle(color: Palette.muted, fontSize: 12)),
                                      ],
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ),
                  ],
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
              child: SizedBox(
                width: double.infinity,
                child: OutlinedButton.icon(
                  onPressed: onSignOut,
                  icon: const Icon(Icons.logout_rounded, color: Palette.red),
                  label: const Text('Sign out', style: TextStyle(color: Palette.red, fontWeight: FontWeight.w800)),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size.fromHeight(48),
                    side: const BorderSide(color: Color(0xFFF3C1C3)),
                    backgroundColor: const Color(0xFFFFF1F1),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
