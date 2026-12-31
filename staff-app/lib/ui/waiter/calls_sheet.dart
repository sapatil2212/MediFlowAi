import 'package:flutter/material.dart';

import '../../call_alert.dart';
import '../../floor.dart';
import '../glass.dart';
import 'live_screen.dart';

void showCallsSheet(BuildContext context, CallAlertController controller) {
  showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    barrierColor: Palette.ink.withValues(alpha: 0.45),
    builder: (context) => Padding(
      padding: const EdgeInsets.all(12),
      child: GlassCard(
        radius: 30,
        blur: 22,
        padding: const EdgeInsets.fromLTRB(20, 14, 20, 20),
        child: ListenableBuilder(
          listenable: controller,
          builder: (context, _) {
            final items = controller.activeCalls;
            return ConstrainedBox(
              constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.7),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Center(
                    child: Container(
                      width: 44,
                      height: 5,
                      decoration: BoxDecoration(
                        color: Palette.lavender,
                        borderRadius: BorderRadius.circular(99),
                      ),
                    ),
                  ),
                  const SizedBox(height: 14),
                  const Text(
                    'Customer calls',
                    style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800),
                  ),
                  const SizedBox(height: 10),
                  if (items.isEmpty)
                    const EmptyNote(
                      icon: Icons.check_circle_outline_rounded,
                      title: 'All calm',
                      message: 'No customer is calling right now.',
                    )
                  else
                    Flexible(
                      child: ListView(
                        shrinkWrap: true,
                        children: [for (final call in items) CallRow(call: call, controller: controller)],
                      ),
                    ),
                ],
              ),
            );
          },
        ),
      ),
    ),
  );
}

class CallRow extends StatelessWidget {
  const CallRow({super.key, required this.call, required this.controller});

  final CallRequest call;
  final CallAlertController controller;

  @override
  Widget build(BuildContext context) {
    final open = call.status == 'open';
    final color = open ? Palette.amber : Palette.green;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Row(
        children: [
          IconBadge(
            icon: switch (call.type) {
              'bill' => Icons.receipt_long_rounded,
              'water' => Icons.water_drop_rounded,
              'cleaning' => Icons.cleaning_services_rounded,
              _ => Icons.notifications_active_rounded,
            },
            color: color,
            size: 42,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  call.table,
                  style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5),
                ),
                Text(
                  '${call.label} · ${agoLabel(call.createdAt)}',
                  style: const TextStyle(color: Palette.muted, fontSize: 12.5),
                ),
              ],
            ),
          ),
          if (open)
            FilledButton(
              onPressed: () => controller.accept(call),
              style: FilledButton.styleFrom(
                backgroundColor: Palette.violet,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
              ),
              child: const Text('Accept'),
            )
          else
            OutlinedButton(
              onPressed: () => controller.resolve(call),
              style: OutlinedButton.styleFrom(
                foregroundColor: Palette.green,
                side: const BorderSide(color: Palette.green),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
              ),
              child: const Text('Done'),
            ),
        ],
      ),
    );
  }
}
