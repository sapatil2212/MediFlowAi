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
  static const _modeLabels = {
    'cash': 'Cash',
    'upi': 'UPI',
    'card': 'Card',
    'online': 'Online',
    'other': 'Other',
  };

  Future<void> _generate(PayOrder order) async {
    if (_busy != null || order.tableId.isEmpty) return;
    setState(() => _busy = order.id);
    try {
      final result = await widget.api.generateBill(order.tableId);
      if (!mounted) return;
      setState(() => _reload++);
      await _done(result, fallbackTable: order.table);
    } on StaffApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
      }
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Future<void> _collect(PayOrder order, List<String> methods, String currency) async {
    final amount = TextEditingController(text: (order.dueMinor / 100).toStringAsFixed(0));
    final reference = TextEditingController(text: order.claimRef);
    var method = methods.contains('cash') ? 'cash' : (methods.isEmpty ? 'cash' : methods.first);
    final saved = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (context) => StatefulBuilder(
        builder: (context, setSheet) => Padding(
          padding: EdgeInsets.fromLTRB(20, 4, 20, 16 + MediaQuery.viewInsetsOf(context).bottom),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('Collect payment · ${order.table}', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
              const SizedBox(height: 4),
              Text(
                '#${order.orderNo} · due ${money(order.dueMinor, currency)}',
                style: const TextStyle(color: Palette.muted),
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  for (final mode in const ['cash', 'upi', 'card', 'online', 'other'])
                    ChoiceChip(
                      label: Text(_modeLabels[mode] ?? mode),
                      selected: method == mode,
                      onSelected: methods.contains(mode)
                          ? (_) => setSheet(() => method = mode)
                          : null,
                    ),
                ],
              ),
              if (const ['cash', 'upi', 'card', 'online', 'other'].any((mode) => !methods.contains(mode)))
                const Padding(
                  padding: EdgeInsets.only(top: 8),
                  child: Text(
                    'Greyed-out modes are turned off in QR Settings → Payments.',
                    style: TextStyle(color: Palette.muted, fontSize: 12),
                  ),
                ),
              const SizedBox(height: 8),
              TextField(
                controller: amount,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                decoration: const InputDecoration(labelText: 'Amount'),
              ),
              if (method != 'cash')
                TextField(
                  controller: reference,
                  decoration: InputDecoration(
                    labelText: method == 'upi' ? 'UPI reference' : 'Reference',
                  ),
                ),
              const SizedBox(height: 14),
              FilledButton(
                onPressed: () => Navigator.pop(context, true),
                child: const Text('Collect payment'),
              ),
            ],
          ),
        ),
      ),
    );
    final value = num.tryParse(amount.text.trim()) ?? 0;
    final ref = method == 'cash' ? '' : reference.text.trim();
    final chosen = method;
    amount.dispose();
    reference.dispose();
    if (saved != true) return;
    setState(() => _busy = order.id);
    try {
      await widget.api.collectPayment(id: order.id, method: chosen, amount: value, reference: ref);
      if (mounted) setState(() => _reload++);
    } on StaffApiException catch (error) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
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
            const Text('Generate bill', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
            const SizedBox(height: 6),
            const Text('Guest name, WhatsApp, and the amount. Cash, with tax from Billing Setup.', style: TextStyle(color: Palette.muted)),
            const SizedBox(height: 12),
            TextField(controller: name, textCapitalization: TextCapitalization.words, decoration: const InputDecoration(labelText: 'Guest name')),
            TextField(controller: phone, keyboardType: TextInputType.phone, decoration: const InputDecoration(labelText: 'WhatsApp number, optional')),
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
      setState(() => _reload++);
      await _done(result, fallbackTable: 'Counter');
    } on StaffApiException catch (error) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Future<void> _done(BillResult result, {required String fallbackTable}) async {
    final where = result.whatsapp == 'accepted'
        ? 'The bill PDF was sent on WhatsApp.'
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
      title: 'Payments',
      subtitle: '${widget.title} · same bills as the website',
      reloadToken: _reload,
      load: widget.api.bills,
      trailing: IconButton(
        tooltip: 'Generate bill',
        onPressed: _busy == null ? _quick : null,
        icon: const Icon(Icons.receipt_long_rounded, color: Palette.violet),
      ),
      builder: (context, data) {
        final methods = data.methods.isEmpty ? const ['cash'] : data.methods;
        return [
          if (data.openOrders.isEmpty)
            const EmptyNote(
              icon: Icons.receipt_long_outlined,
              title: 'No balance is due',
              message: 'Open table bills show up here. Use the receipt button for a counter bill.',
            ),
          for (final order in data.openOrders)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: GlassCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              const Text('TABLE', style: TextStyle(fontSize: 10, fontWeight: FontWeight.w800, color: Palette.muted)),
                              Text(order.table, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
                            ],
                          ),
                        ),
                        Text('#${order.orderNo}', style: const TextStyle(color: Palette.muted, fontWeight: FontWeight.w700)),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(
                      [
                        if (order.guest.isNotEmpty) order.guest else 'Guest',
                        if (order.phone.isNotEmpty) order.phone,
                        '${order.lines.length} items',
                      ].join(' · '),
                      style: const TextStyle(color: Palette.muted),
                    ),
                    if (order.claimed)
                      Padding(
                        padding: const EdgeInsets.only(top: 8),
                        child: Text(
                          'Guest says they paid${order.claimRef.isEmpty ? '' : ' · ref ${order.claimRef}'}. Check the bank, then collect.',
                          style: const TextStyle(color: Palette.green, fontWeight: FontWeight.w700, fontSize: 12),
                        ),
                      ),
                    if (order.lines.isNotEmpty) ...[
                      const SizedBox(height: 8),
                      for (final line in order.lines.take(4))
                        Padding(
                          padding: const EdgeInsets.only(bottom: 2),
                          child: Row(
                            children: [
                              Expanded(child: Text('${line.quantity} × ${line.name}')),
                              Text(money(line.lineTotalMinor, data.currency)),
                            ],
                          ),
                        ),
                      if (order.lines.length > 4)
                        Text('+${order.lines.length - 4} more', style: const TextStyle(color: Palette.muted, fontSize: 12)),
                    ],
                    const SizedBox(height: 8),
                    Text('Due', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: Palette.red.withValues(alpha: 0.55))),
                    Text(money(order.dueMinor, data.currency), style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: Palette.red.withValues(alpha: 0.55))),
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        Expanded(
                          child: FilledButton(
                            onPressed: _busy == null ? () => _collect(order, methods, data.currency) : null,
                            style: FilledButton.styleFrom(backgroundColor: Palette.ink, minimumSize: const Size.fromHeight(44)),
                            child: _busy == order.id
                                ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                                : const Text('Collect payment'),
                          ),
                        ),
                        if (order.tableId.isNotEmpty) ...[
                          const SizedBox(width: 8),
                          OutlinedButton(
                            onPressed: _busy == null ? () => _generate(order) : null,
                            child: const Text('Bill'),
                          ),
                        ],
                      ],
                    ),
                  ],
                ),
              ),
            ),
          const SizedBox(height: 8),
          const Text('Recent payments', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
          const SizedBox(height: 4),
          const Text('Today. Method, amount, guest and reference.', style: TextStyle(color: Palette.muted)),
          const SizedBox(height: 8),
          if (data.payments.isEmpty)
            const Text('No payments yet today.', style: TextStyle(color: Palette.muted)),
          for (final payment in data.payments)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: GlassCard(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            '${payment.table} · #${payment.orderNo}',
                            style: const TextStyle(fontWeight: FontWeight.w800),
                          ),
                        ),
                        Text(
                          money(payment.amountMinor, data.currency),
                          style: TextStyle(
                            fontWeight: FontWeight.w800,
                            decoration: payment.refunded ? TextDecoration.lineThrough : null,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 2),
                    Text(
                      [
                        _modeLabels[payment.method] ?? payment.method,
                        if (payment.reference.isNotEmpty) payment.reference,
                        if (payment.guest.isNotEmpty) payment.guest,
                        if (payment.phone.isNotEmpty) payment.phone,
                        payment.refunded ? 'Refunded' : 'Paid',
                      ].join(' · '),
                      style: const TextStyle(color: Palette.muted, fontSize: 12),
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
