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

  String _greeting() {
    final hour = DateTime.now().hour;
    final part = hour < 12
        ? 'Good morning'
        : hour < 17
        ? 'Good afternoon'
        : 'Good evening';
    final name = widget.personName.trim();
    if (name.isEmpty) return part;
    return '$part, ${name.split(' ').first}';
  }

  String _today() {
    final now = DateTime.now();
    const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    return '${days[now.weekday - 1]}, ${now.day} ${months[now.month - 1]}'.toUpperCase();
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
    final hello = _greeting();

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
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
              child: Row(
                children: [
                  _MenuButton(onTap: _openMenu),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          widget.title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700, letterSpacing: -0.2),
                        ),
                        if (widget.place.isNotEmpty)
                          Text(
                            widget.place,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(color: Palette.muted, fontSize: 13),
                          ),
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
                    Text(_today(), style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, letterSpacing: 0.6, color: Palette.muted)),
                    const SizedBox(height: 2),
                    Text(hello, style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w700, height: 1.12, letterSpacing: -0.5)),
                    const SizedBox(height: 4),
                    const Text(
                      'Tap a card, or open Menu for every option.',
                      style: TextStyle(color: Palette.muted, fontSize: 14, height: 1.3),
                    ),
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
              padding: const EdgeInsets.fromLTRB(18, 0, 18, 12),
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(32),
                  border: Border.all(color: const Color(0xFFE8E4F2)),
                  boxShadow: [
                    BoxShadow(color: Palette.ink.withValues(alpha: 0.07), blurRadius: 22, offset: const Offset(0, 8)),
                  ],
                ),
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
                  child: Row(
                    children: [
                      _RoundButton(icon: Icons.home_rounded, label: 'Home', selected: true, onTap: _goHome),
                      for (final choice in bottom)
                        _RoundButton(
                          icon: choice.icon,
                          label: choice.bottomLabel,
                          onTap: () => widget.onOpen(context, choice),
                        ),
                      _RoundButton(icon: Icons.apps_rounded, label: 'Menu', onTap: _openMenu),
                    ],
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

class _MenuButton extends StatelessWidget {
  const _MenuButton({required this.onTap});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(24),
      child: InkWell(
        borderRadius: BorderRadius.circular(24),
        onTap: onTap,
        child: Container(
          height: 46,
          padding: const EdgeInsets.symmetric(horizontal: 14),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(24),
            border: Border.all(color: const Color(0xFFE8E4F2)),
          ),
          child: const Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.menu_rounded, color: Palette.ink, size: 20),
              SizedBox(width: 6),
              Text('Menu', style: TextStyle(fontWeight: FontWeight.w700, color: Palette.ink)),
            ],
          ),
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
      child: Text(
        text.toUpperCase(),
        style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800, letterSpacing: 0.8, color: Palette.muted),
      ),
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
        padding: EdgeInsets.zero,
        child: SizedBox(
          height: 148,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Container(
                height: 58,
                padding: const EdgeInsets.symmetric(horizontal: 14),
                color: choice.accent.withValues(alpha: 0.10),
                child: Row(
                  children: [
                    _IconBadge(icon: choice.icon, color: choice.accent, size: 36),
                    const Spacer(),
                    Icon(Icons.arrow_forward_rounded, size: 18, color: choice.accent),
                  ],
                ),
              ),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(14, 10, 14, 12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        choice.label,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700, height: 1.15, letterSpacing: -0.2),
                      ),
                      const SizedBox(height: 3),
                      Text(
                        choice.hint,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(color: Palette.muted, fontSize: 12.5, height: 1.25),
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
                  _IconBadge(icon: choice.icon, color: choice.accent, size: 36),
                  const SizedBox(height: 8),
                  Text(choice.label, textAlign: TextAlign.center, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13, height: 1.2)),
                ],
              )
            : Row(
                children: [
                  _IconBadge(icon: choice.icon, color: choice.accent, size: 40),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(choice.label, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700, height: 1.2)),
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
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.10),
        borderRadius: BorderRadius.circular(size * 0.30),
      ),
      child: Icon(icon, color: color, size: size * 0.48),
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
                AnimatedContainer(
                  duration: const Duration(milliseconds: 180),
                  width: 40,
                  height: 40,
                  decoration: BoxDecoration(
                    color: selected ? Palette.ink : Colors.transparent,
                    shape: BoxShape.circle,
                  ),
                  child: Icon(icon, color: selected ? Colors.white : Palette.muted, size: 20),
                ),
                const SizedBox(height: 4),
                Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: selected ? Palette.ink : Palette.muted),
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
      backgroundColor: const Color(0xFFF7F6FB),
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.horizontal(right: Radius.circular(28))),
      child: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 8, 4),
              child: Row(
                children: [
                  const Expanded(
                    child: Text(
                      'BookMyTime',
                      style: TextStyle(color: Palette.violet, fontWeight: FontWeight.w700, letterSpacing: -0.2),
                    ),
                  ),
                  IconButton(
                    onPressed: () => Navigator.of(context).pop(),
                    icon: const Icon(Icons.close_rounded),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
              child: Container(
                width: double.infinity,
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(18),
                  border: Border.all(color: const Color(0xFFE8E4F2)),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w700, letterSpacing: -0.3)),
                    if (place.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 2),
                        child: Text(place, style: const TextStyle(color: Palette.muted)),
                      ),
                  ],
                ),
              ),
            ),
            Expanded(
              child: ListView(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
                children: [
                  for (final name in names) ...[
                    Padding(
                      padding: const EdgeInsets.fromLTRB(4, 14, 4, 8),
                      child: Text(
                        name.toUpperCase(),
                        style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700, letterSpacing: 0.9, color: Palette.muted),
                      ),
                    ),
                    Container(
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(18),
                        border: Border.all(color: const Color(0xFFE8E4F2)),
                      ),
                      child: Column(
                        children: [
                          for (var i = 0; i < groups[name]!.length; i++) ...[
                            if (i > 0) const Divider(height: 1, indent: 58, endIndent: 12),
                            _DrawerRow(choice: groups[name]![i], onTap: () => onOpen(groups[name]![i])),
                          ],
                        ],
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
                  icon: const Icon(Icons.logout_rounded, color: Palette.red, size: 18),
                  label: const Text('Sign out', style: TextStyle(color: Palette.red, fontWeight: FontWeight.w700)),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size.fromHeight(48),
                    side: const BorderSide(color: Color(0xFFF3C1C3)),
                    backgroundColor: Colors.white,
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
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

class _DrawerRow extends StatelessWidget {
  const _DrawerRow({required this.choice, required this.onTap});

  final HomeChoice choice;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
          child: Row(
            children: [
              _IconBadge(icon: choice.icon, color: choice.accent, size: 36),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(choice.label, style: const TextStyle(fontWeight: FontWeight.w700, height: 1.15)),
                    Text(
                      choice.hint,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(color: Palette.muted, fontSize: 12),
                    ),
                  ],
                ),
              ),
              const Icon(Icons.chevron_right_rounded, color: Palette.muted, size: 20),
            ],
          ),
        ),
      ),
    );
  }
}
