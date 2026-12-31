import 'package:flutter/material.dart';

import '../../floor.dart';
import '../glass.dart';
import 'live_screen.dart';

Color dietColor(String diet) => switch (diet) {
  'nonveg' => const Color(0xFFD64545),
  'egg' => Palette.amber,
  _ => Palette.green,
};

class DietMark extends StatelessWidget {
  const DietMark(this.diet, {super.key});

  final String diet;

  @override
  Widget build(BuildContext context) {
    final color = dietColor(diet);
    return Container(
      width: 15,
      height: 15,
      decoration: BoxDecoration(
        border: Border.all(color: color, width: 1.6),
        borderRadius: BorderRadius.circular(4),
      ),
      alignment: Alignment.center,
      child: Container(
        width: 7,
        height: 7,
        decoration: BoxDecoration(color: color, shape: BoxShape.circle),
      ),
    );
  }
}

class KitchenPage extends StatefulWidget {
  const KitchenPage({super.key, required this.api, required this.active});

  final FloorApi api;
  final bool active;

  @override
  State<KitchenPage> createState() => _KitchenPageState();
}

class _KitchenPageState extends State<KitchenPage> {
  static const _lanes = ['new', 'preparing', 'ready'];
  int _lane = 0;

  @override
  Widget build(BuildContext context) {
    return LiveScreen<List<KitchenTicket>>(
      title: 'Kitchen',
      subtitle: 'What the kitchen is working on',
      active: widget.active,
      interval: const Duration(seconds: 6),
      load: widget.api.kitchen,
      builder: (context, tickets) {
        final counts = [
          for (final lane in _lanes) tickets.where((ticket) => ticket.lane == lane).length,
        ];
        final shown = tickets.where((ticket) => ticket.lane == _lanes[_lane]).toList();
        return [
          FilterChips(
            labels: const ['New', 'Cooking', 'Ready'],
            counts: counts,
            selected: _lane,
            onSelected: (value) => setState(() => _lane = value),
          ),
          const SizedBox(height: 14),
          if (shown.isEmpty)
            EmptyNote(
              icon: Icons.soup_kitchen_outlined,
              title: _lane == 0
                  ? 'No new orders'
                  : _lane == 1
                  ? 'Nothing cooking'
                  : 'Nothing waiting to be served',
              message: 'This list refreshes on its own.',
            )
          else
            for (final ticket in shown)
              Padding(padding: const EdgeInsets.only(bottom: 12), child: _TicketCard(ticket: ticket)),
        ];
      },
    );
  }
}

class _TicketCard extends StatelessWidget {
  const _TicketCard({required this.ticket});

  final KitchenTicket ticket;

  @override
  Widget build(BuildContext context) {
    final tone = ticket.ageMinutes >= 20
        ? Palette.red
        : ticket.ageMinutes >= 10
        ? Palette.amber
        : Palette.green;
    return GlassCard(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const IconBadge(icon: Icons.receipt_long_rounded, size: 42),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Order #${ticket.orderNo}',
                      style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
                    ),
                    Text(
                      ticket.table,
                      style: const TextStyle(color: Palette.muted, fontSize: 13),
                    ),
                  ],
                ),
              ),
              StatusPill(label: '${ticket.ageMinutes} min', color: tone),
            ],
          ),
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 12),
            child: Divider(height: 1, color: Color(0x1F5B2BD0)),
          ),
          for (final item in ticket.items)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Padding(padding: const EdgeInsets.only(top: 2), child: DietMark(item.diet)),
                  const SizedBox(width: 10),
                  Text(
                    '${item.quantity} ×',
                    style: const TextStyle(fontWeight: FontWeight.w800, color: Palette.violet),
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(item.name, style: const TextStyle(fontWeight: FontWeight.w600)),
                        if (item.note.isNotEmpty)
                          Text(
                            item.note,
                            style: const TextStyle(
                              color: Palette.muted,
                              fontStyle: FontStyle.italic,
                              fontSize: 12.5,
                            ),
                          ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          if (ticket.note.isNotEmpty)
            Container(
              width: double.infinity,
              margin: const EdgeInsets.only(top: 4),
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: Palette.amber.withValues(alpha: 0.14),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Text(
                'Note: ${ticket.note}',
                style: const TextStyle(fontSize: 13, height: 1.3),
              ),
            ),
          if (ticket.delayMinutes != null && ticket.delayMinutes! > 0)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: StatusPill(label: 'Delayed ${ticket.delayMinutes} min', color: Palette.red),
            ),
        ],
      ),
    );
  }
}
