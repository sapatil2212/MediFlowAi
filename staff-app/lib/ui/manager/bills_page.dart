import 'package:flutter/material.dart';

import '../../floor.dart';
import '../../staff_api.dart';
import '../glass.dart';
import '../waiter/live_screen.dart';

class BillsPage extends StatefulWidget {
  const BillsPage({super.key, required this.api, required this.title});

  final FloorApi api;
  final String title;

  @override
  State<BillsPage> createState() => _BillsPageState();
}

class _BillsPageState extends State<BillsPage> {
  int _reload = 0;
  String? _busy;

  Future<void> _generate(OpenBill bill) async {
    if (_busy != null) return;
    setState(() => _busy = bill.tableId);
    try {
      final result = await widget.api.generateBill(bill.tableId);
      if (!mounted) return;
      setState(() => _reload++);
      await _done(result, fallbackTable: bill.table);
    } on StaffApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
      }
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Future<void> _quick() async {
    final name = TextEditingController();
    final phone = TextEditingController();
    final amount = TextEditingController();
    final saved = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (context) => Padding(
        padding: EdgeInsets.fromLTRB(20, 4, 20, 16 + MediaQuery.viewInsetsOf(context).bottom),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text('New bill', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
            const SizedBox(height: 6),
            const Text('One amount. Cash. Taxes from billing setup.', style: TextStyle(color: Palette.muted)),
            const SizedBox(height: 12),
            TextField(controller: name, textCapitalization: TextCapitalization.words, decoration: const InputDecoration(labelText: 'Guest name')),
            TextField(controller: phone, keyboardType: TextInputType.phone, decoration: const InputDecoration(labelText: 'WhatsApp, optional')),
            TextField(controller: amount, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(labelText: 'Amount')),
            const SizedBox(height: 14),
            FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Generate bill')),
          ],
        ),
      ),
    );
    final guest = name.text.trim();
    final mobile = phone.text.trim();
    final value = num.tryParse(amount.text.trim()) ?? 0;
    name.dispose();
    phone.dispose();
    amount.dispose();
    if (saved != true) return;
    setState(() => _busy = 'quick');
    try {
      final result = await widget.api.quickBill(name: guest, phone: mobile, amount: value);
      if (!mounted) return;
      await _done(result, fallbackTable: 'Counter');
    } on StaffApiException catch (error) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Future<void> _done(BillResult result, {required String fallbackTable}) async {
    final where = result.whatsapp == 'accepted'
        ? 'Sent on WhatsApp.'
        : result.whatsapp == 'no_phone'
        ? 'No WhatsApp number on this bill.'
        : 'The bill is saved. WhatsApp did not confirm delivery.';
    await showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        icon: const Icon(Icons.check_circle_rounded, color: Palette.green, size: 42),
        title: const Text('Bill generated'),
        content: Text(
          '${result.table.isEmpty ? fallbackTable : result.table}'
          '${result.orderNo > 0 ? ' · #${result.orderNo}' : ''}\n'
          '${money(result.totalMinor, result.currency)}\n$where',
        ),
        actions: [FilledButton(onPressed: () => Navigator.pop(context), child: const Text('Done'))],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return LiveScreen<BillsData>(
      title: 'Bills',
      subtitle: '${widget.title} · one tap generates the bill',
      reloadToken: _reload,
      load: widget.api.bills,
      trailing: IconButton(
        tooltip: 'New bill',
        onPressed: _busy == null ? _quick : null,
        icon: const Icon(Icons.add_rounded, color: Palette.violet),
      ),
      builder: (context, data) {
        if (data.bills.isEmpty) {
          return const [
            EmptyNote(
              icon: Icons.receipt_long_outlined,
              title: 'No open bills',
              message: 'When a table has an order, it shows up here. Tap + for a walk-in bill.',
            ),
          ];
        }
        return [
          for (final bill in data.bills)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: GlassCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(bill.table, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
                        ),
                        Text(
                          money(bill.dueMinor, data.currency),
                          style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: Palette.red),
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(
                      [
                        if (bill.guest.isNotEmpty) bill.guest,
                        if (bill.area.isNotEmpty) bill.area,
                        '${bill.orders} order${bill.orders == 1 ? '' : 's'}',
                      ].join(' · '),
                      style: const TextStyle(color: Palette.muted),
                    ),
                    const SizedBox(height: 12),
                    SizedBox(
                      width: double.infinity,
                      child: FilledButton(
                        onPressed: _busy == null ? () => _generate(bill) : null,
                        style: FilledButton.styleFrom(
                          backgroundColor: Palette.ink,
                          minimumSize: const Size.fromHeight(48),
                        ),
                        child: _busy == bill.tableId
                            ? const SizedBox(
                                width: 18,
                                height: 18,
                                child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                              )
                            : Text('Generate bill · ${money(bill.dueMinor, data.currency)}'),
                      ),
                    ),
                  ],
                ),
              ),
            ),
        ];
      },
    );
  }
}

class SalesPage extends StatelessWidget {
  const SalesPage({super.key, required this.api, required this.session});

  final FloorApi api;
  final StaffSession session;

  @override
  Widget build(BuildContext context) {
    final plan = session.profile.plan ?? 'Current plan';
    return LiveScreen<SalesData>(
      title: 'Sales',
      subtitle: 'Collected today. Plans are not changed in the app.',
      load: api.sales,
      builder: (context, data) => [
        GlassCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text('Collected today', style: TextStyle(color: Palette.muted)),
              const SizedBox(height: 4),
              Text(
                money(data.collectedMinor, data.currency),
                style: const TextStyle(fontSize: 32, fontWeight: FontWeight.w800),
              ),
              Text('${data.payments} payment${data.payments == 1 ? '' : 's'}', style: const TextStyle(color: Palette.muted)),
            ],
          ),
        ),
        const SizedBox(height: 12),
        GlassCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text('Plan', style: TextStyle(color: Palette.muted)),
              const SizedBox(height: 4),
              Text(plan, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
              const SizedBox(height: 8),
              const Text(
                'Buying or changing a plan stays on bookmytime.tech. This app does not edit the owner login except from this admin\'s own profile.',
                style: TextStyle(color: Palette.muted, height: 1.35),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
