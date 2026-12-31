import 'package:flutter/material.dart';

import '../../floor.dart';
import '../glass.dart';
import 'live_screen.dart';

Color waitColor(String status) => switch (status) {
  'waiting' => Palette.amber,
  'called' => Palette.blue,
  'seated' => Palette.green,
  'skipped' => Palette.red,
  _ => Palette.muted,
};

class WaitingPage extends StatefulWidget {
  const WaitingPage({super.key, required this.api, required this.active});

  final FloorApi api;
  final bool active;

  @override
  State<WaitingPage> createState() => _WaitingPageState();
}

class _WaitingPageState extends State<WaitingPage> {
  int _filter = 0;

  @override
  Widget build(BuildContext context) {
    return LiveScreen<List<WaitTicket>>(
      title: 'Waiting area',
      subtitle: "Today's waiting line",
      active: widget.active,
      load: widget.api.waiting,
      builder: (context, tickets) {
        final waiting = tickets.where((t) => t.status == 'waiting').length;
        final called = tickets.where((t) => t.status == 'called').length;
        final seated = tickets.where((t) => t.status == 'seated' || t.status == 'completed').length;
        final shown = tickets.where((ticket) {
          if (_filter == 0) return ticket.status == 'waiting' || ticket.status == 'called';
          if (_filter == 1) return ticket.status == 'seated' || ticket.status == 'completed';
          return true;
        }).toList();

        return [
          Row(
            children: [
              Expanded(child: _Stat(label: 'Waiting', value: waiting, color: Palette.amber)),
              const SizedBox(width: 10),
              Expanded(child: _Stat(label: 'Called', value: called, color: Palette.blue)),
              const SizedBox(width: 10),
              Expanded(child: _Stat(label: 'Seated', value: seated, color: Palette.green)),
            ],
          ),
          const SizedBox(height: 16),
          FilterChips(
            labels: const ['In line', 'Seated', 'Everyone'],
            selected: _filter,
            onSelected: (value) => setState(() => _filter = value),
          ),
          const SizedBox(height: 14),
          if (shown.isEmpty)
            const EmptyNote(
              icon: Icons.groups_2_outlined,
              title: 'Nobody here',
              message: 'Guests who join the waiting line will appear here.',
            )
          else
            for (final ticket in shown)
              Padding(padding: const EdgeInsets.only(bottom: 12), child: _TicketRow(ticket: ticket)),
        ];
      },
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat({required this.label, required this.value, required this.color});

  final String label;
  final int value;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return GlassCard(
      padding: const EdgeInsets.symmetric(vertical: 14, horizontal: 14),
      radius: 20,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            '$value',
            style: TextStyle(fontSize: 26, fontWeight: FontWeight.w800, color: color),
          ),
          Text(label, style: const TextStyle(color: Palette.muted, fontSize: 12.5)),
        ],
      ),
    );
  }
}

class _TicketRow extends StatelessWidget {
  const _TicketRow({required this.ticket});

  final WaitTicket ticket;

  @override
  Widget build(BuildContext context) {
    final color = waitColor(ticket.status);
    final since = ticket.status == 'called' ? ticket.calledAt : ticket.createdAt;
    return GlassCard(
      child: Row(
        children: [
          Container(
            width: 52,
            height: 52,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(16),
              gradient: LinearGradient(
                colors: [color.withValues(alpha: 0.9), color.withValues(alpha: 0.6)],
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
              ),
            ),
            child: Text(
              '#${ticket.tokenNo}',
              style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 16),
            ),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  ticket.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
                ),
                const SizedBox(height: 3),
                Row(
                  children: [
                    const Icon(Icons.groups_2_outlined, size: 15, color: Palette.muted),
                    const SizedBox(width: 4),
                    Text(
                      '${ticket.partySize} guests',
                      style: const TextStyle(color: Palette.muted, fontSize: 12.5),
                    ),
                    if (ticket.tableName.isNotEmpty) ...[
                      const Text('  ·  ', style: TextStyle(color: Palette.muted)),
                      Text(
                        ticket.tableName,
                        style: const TextStyle(
                          color: Palette.violet,
                          fontWeight: FontWeight.w700,
                          fontSize: 12.5,
                        ),
                      ),
                    ],
                  ],
                ),
                if (since != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 2),
                    child: Text(
                      agoLabel(since),
                      style: const TextStyle(color: Palette.muted, fontSize: 12),
                    ),
                  ),
              ],
            ),
          ),
          StatusPill(
            label: ticket.status.isEmpty
                ? ''
                : '${ticket.status[0].toUpperCase()}${ticket.status.substring(1)}',
            color: color,
          ),
        ],
      ),
    );
  }
}
