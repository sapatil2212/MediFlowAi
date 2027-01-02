import 'package:flutter/material.dart';

import '../../floor.dart';
import '../../staff_api.dart';
import '../glass.dart';
import 'live_screen.dart';

Color tableColor(String status) => switch (status) {
  'available' => Palette.green,
  'occupied' => Palette.violet,
  'reserved' => Palette.blue,
  'cleaning' => Palette.amber,
  _ => Palette.muted,
};

String tableLabelFor(String status) =>
    status.isEmpty ? 'Unknown' : '${status[0].toUpperCase()}${status.substring(1)}';

class TablesPage extends StatefulWidget {
  const TablesPage({super.key, required this.api, required this.active});

  final FloorApi api;
  final bool active;

  @override
  State<TablesPage> createState() => _TablesPageState();
}

class _TablesPageState extends State<TablesPage> {
  static const _statuses = ['all', 'available', 'occupied', 'reserved', 'cleaning'];
  int _status = 0;
  int _area = 0;
  int _reload = 0;
  String? _busy;

  Future<void> _run(String key, Future<void> Function() task) async {
    if (_busy != null) return;
    setState(() => _busy = key);
    try {
      await task();
      if (mounted) setState(() => _reload++);
    } on StaffApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
      }
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Future<void> _pickStatus(FloorTable table) async {
    const choices = ['available', 'occupied', 'reserved', 'cleaning'];
    final next = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Padding(
              padding: EdgeInsets.fromLTRB(20, 4, 20, 8),
              child: Align(
                alignment: Alignment.centerLeft,
                child: Text('Table status', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
              ),
            ),
            for (final status in choices)
              ListTile(
                title: Text(tableLabelFor(status)),
                trailing: table.status == status ? const Icon(Icons.check_rounded, color: Palette.violet) : null,
                onTap: () => Navigator.pop(context, status),
              ),
          ],
        ),
      ),
    );
    if (next == null || next == table.status) return;
    await _run(table.id, () => widget.api.setTableStatus(table.id, next));
  }

  Future<void> _addTable() async {
    final name = TextEditingController();
    final area = TextEditingController(text: 'Main');
    final seats = TextEditingController(text: '4');
    final saved = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Add a table'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(controller: name, textCapitalization: TextCapitalization.words, decoration: const InputDecoration(labelText: 'Name')),
            TextField(controller: area, decoration: const InputDecoration(labelText: 'Area')),
            TextField(
              controller: seats,
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(labelText: 'Seats'),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Add')),
        ],
      ),
    );
    final tableName = name.text.trim();
    final tableArea = area.text.trim();
    final tableSeats = int.tryParse(seats.text.trim()) ?? 0;
    name.dispose();
    area.dispose();
    seats.dispose();
    if (saved != true) return;
    await _run('add', () => widget.api.addTable(name: tableName, seats: tableSeats, area: tableArea));
  }

  Future<void> _delete(FloorTable table) async {
    final yes = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Delete ${table.name}?'),
        content: const Text('This cannot be undone. A table with an open order or a booking stays.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Keep')),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            style: FilledButton.styleFrom(backgroundColor: Palette.red),
            child: const Text('Delete'),
          ),
        ],
      ),
    );
    if (yes != true) return;
    await _run(table.id, () => widget.api.deleteTable(table.id));
  }

  @override
  Widget build(BuildContext context) {
    return LiveScreen<TablesData>(
      title: 'Tables',
      subtitle: 'Live floor status',
      active: widget.active,
      reloadToken: _reload,
      load: widget.api.tables,
      trailing: IconButton(
        onPressed: _busy == null ? _addTable : null,
        icon: const Icon(Icons.add_rounded, color: Palette.violet),
        tooltip: 'Add a table',
      ),
      builder: (context, data) {
        final tables = data.tables;
        final areas = <String>{
          for (final table in tables)
            if (table.area.isNotEmpty) table.area,
        }.toList()..sort();
        final areaIndex = _area < areas.length + 1 ? _area : 0;
        final inArea = tables
            .where((table) => areaIndex == 0 || table.area == areas[areaIndex - 1])
            .toList();
        final shown = inArea
            .where((table) => _status == 0 || table.status == _statuses[_status])
            .toList();
        final counts = [
          for (final status in _statuses)
            status == 'all' ? inArea.length : inArea.where((t) => t.status == status).length,
        ];

        return [
          FilterChips(
            labels: const ['All', 'Available', 'Occupied', 'Reserved', 'Cleaning'],
            counts: counts,
            selected: _status,
            onSelected: (value) => setState(() => _status = value),
          ),
          if (areas.length > 1) ...[
            const SizedBox(height: 10),
            FilterChips(
              labels: ['Everywhere', ...areas],
              selected: areaIndex,
              onSelected: (value) => setState(() => _area = value),
            ),
          ],
          const SizedBox(height: 16),
          if (shown.isEmpty)
            const EmptyNote(
              icon: Icons.table_restaurant_outlined,
              title: 'No tables here',
              message: 'Nothing matches this filter right now.',
            )
          else
            GridView.count(
              crossAxisCount: 2,
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              mainAxisSpacing: 12,
              crossAxisSpacing: 12,
              childAspectRatio: 0.78,
              children: [
                for (final table in shown)
                  _TableCard(
                    table: table,
                    currency: data.currency,
                    busy: _busy == table.id,
                    onStatus: () => _pickStatus(table),
                    onPower: () => _run(table.id, () => widget.api.setTableEnabled(table.id, !table.enabled)),
                    onDelete: () => _delete(table),
                  ),
              ],
            ),
        ];
      },
    );
  }
}

class _TableCard extends StatelessWidget {
  const _TableCard({
    required this.table,
    required this.currency,
    required this.busy,
    required this.onStatus,
    required this.onPower,
    required this.onDelete,
  });

  final FloorTable table;
  final String currency;
  final bool busy;
  final VoidCallback onStatus;
  final VoidCallback onPower;
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    final color = table.enabled ? tableColor(table.status) : Palette.muted;
    return Opacity(
      opacity: table.enabled ? 1 : 0.72,
      child: GlassCard(
        padding: const EdgeInsets.all(14),
        radius: 22,
        tint: Color.lerp(Colors.white, color, 0.06),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    table.name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800),
                  ),
                ),
                Container(
                  width: 10,
                  height: 10,
                  decoration: BoxDecoration(
                    color: color,
                    shape: BoxShape.circle,
                    boxShadow: [BoxShadow(color: color.withValues(alpha: 0.6), blurRadius: 8)],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 4),
            Text(
              '${table.seats} seats${table.area.isEmpty ? '' : ' · ${table.area}'}',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(color: Palette.muted, fontSize: 12.5),
            ),
            const Spacer(),
            if (!table.enabled)
              const Padding(
                padding: EdgeInsets.only(bottom: 6),
                child: StatusPill(label: 'Off', color: Palette.muted),
              ),
            InkWell(
              onTap: busy ? null : onStatus,
              borderRadius: BorderRadius.circular(20),
              child: StatusPill(label: tableLabelFor(table.status), color: color),
            ),
            if (table.openMinor > 0) ...[
              const SizedBox(height: 6),
              Text(
                '${money(table.openMinor, currency)} open',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
              ),
            ],
            const SizedBox(height: 8),
            Row(
              children: [
                _IconAction(
                  busy: busy,
                  icon: table.enabled ? Icons.power_settings_new_rounded : Icons.power_off_rounded,
                  color: table.enabled ? Palette.green : Palette.muted,
                  tooltip: table.enabled ? 'Turn off' : 'Turn on',
                  onPressed: onPower,
                ),
                const Spacer(),
                _IconAction(
                  busy: busy,
                  icon: Icons.delete_outline_rounded,
                  color: Palette.red,
                  tooltip: 'Delete',
                  onPressed: onDelete,
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _IconAction extends StatelessWidget {
  const _IconAction({
    required this.busy,
    required this.icon,
    required this.color,
    required this.tooltip,
    required this.onPressed,
  });

  final bool busy;
  final IconData icon;
  final Color color;
  final String tooltip;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    return IconButton(
      tooltip: tooltip,
      visualDensity: VisualDensity.compact,
      onPressed: busy ? null : onPressed,
      icon: busy
          ? SizedBox(
              width: 18,
              height: 18,
              child: CircularProgressIndicator(strokeWidth: 2, color: color),
            )
          : Icon(icon, color: color, size: 22),
    );
  }
}
