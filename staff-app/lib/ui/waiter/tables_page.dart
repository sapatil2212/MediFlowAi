import 'package:flutter/material.dart';

import '../../floor.dart';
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

  @override
  Widget build(BuildContext context) {
    return LiveScreen<TablesData>(
      title: 'Tables',
      subtitle: 'Live floor status',
      active: widget.active,
      load: widget.api.tables,
      builder: (context, data) {
        final tables = data.tables.where((table) => table.enabled).toList();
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
              childAspectRatio: 1.18,
              children: [for (final table in shown) _TableCard(table: table, currency: data.currency)],
            ),
        ];
      },
    );
  }
}

class _TableCard extends StatelessWidget {
  const _TableCard({required this.table, required this.currency});

  final FloorTable table;
  final String currency;

  @override
  Widget build(BuildContext context) {
    final color = tableColor(table.status);
    return GlassCard(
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
          Row(
            children: [
              const Icon(Icons.event_seat_outlined, size: 15, color: Palette.muted),
              const SizedBox(width: 4),
              Text(
                '${table.seats} seats',
                style: const TextStyle(color: Palette.muted, fontSize: 12.5),
              ),
              if (table.area.isNotEmpty) ...[
                const Text('  ·  ', style: TextStyle(color: Palette.muted)),
                Flexible(
                  child: Text(
                    table.area,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(color: Palette.muted, fontSize: 12.5),
                  ),
                ),
              ],
            ],
          ),
          const Spacer(),
          StatusPill(label: tableLabelFor(table.status), color: color),
          if (table.openMinor > 0) ...[
            const SizedBox(height: 6),
            Text(
              '${money(table.openMinor, currency)} open · ${table.activeOrders} order${table.activeOrders == 1 ? '' : 's'}',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: Palette.ink),
            ),
          ],
        ],
      ),
    );
  }
}
