import 'package:flutter/material.dart';

import '../../floor.dart';
import '../../staff_api.dart';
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
  int _reload = 0;
  String? _busy;

  Future<void> _move(KitchenTicket ticket, String status, {String reason = ''}) async {
    if (_busy != null) return;
    setState(() => _busy = ticket.id);
    try {
      await widget.api.setOrderStatus(ticket.id, status, reason: reason);
      if (mounted) setState(() => _reload++);
    } on StaffApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
      }
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Future<void> _cancel(KitchenTicket ticket) async {
    final reason = TextEditingController();
    final yes = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Cancel order #${ticket.orderNo}?'),
        content: TextField(
          controller: reason,
          decoration: const InputDecoration(labelText: 'Reason'),
          textCapitalization: TextCapitalization.sentences,
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Keep')),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            style: FilledButton.styleFrom(backgroundColor: Palette.red),
            child: const Text('Cancel order'),
          ),
        ],
      ),
    );
    final text = reason.text.trim();
    reason.dispose();
    if (yes != true) return;
    await _move(ticket, 'cancelled', reason: text);
  }

  @override
  Widget build(BuildContext context) {
    return LiveScreen<List<KitchenTicket>>(
      title: 'Kitchen',
      subtitle: 'What the kitchen is working on',
      active: widget.active,
      reloadToken: _reload,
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
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: _TicketCard(
                  ticket: ticket,
                  busy: _busy == ticket.id,
                  onAdvance: () => _move(ticket, _nextStatus(ticket)),
                  onCancel: () => _cancel(ticket),
                ),
              ),
        ];
      },
    );
  }

  String _nextStatus(KitchenTicket ticket) => switch (ticket.lane) {
    'preparing' => 'ready',
    'ready' => 'served',
    _ => 'preparing',
  };
}

class _TicketCard extends StatelessWidget {
  const _TicketCard({
    required this.ticket,
    required this.busy,
    required this.onAdvance,
    required this.onCancel,
  });

  final KitchenTicket ticket;
  final bool busy;
  final VoidCallback onAdvance;
  final VoidCallback onCancel;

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
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: FilledButton(
                  onPressed: busy ? null : onAdvance,
                  style: FilledButton.styleFrom(
                    backgroundColor: Palette.violet,
                    minimumSize: const Size.fromHeight(44),
                  ),
                  child: busy
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                        )
                      : Text(_advanceLabel(ticket)),
                ),
              ),
              const SizedBox(width: 8),
              TextButton(onPressed: busy ? null : onCancel, child: const Text('Cancel')),
            ],
          ),
        ],
      ),
    );
  }

  String _advanceLabel(KitchenTicket ticket) => switch (ticket.lane) {
    'preparing' => 'Ready',
    'ready' => 'Mark served',
    _ => 'Start cooking',
  };
}
