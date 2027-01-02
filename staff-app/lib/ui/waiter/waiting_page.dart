import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../floor.dart';
import '../../staff_api.dart';
import '../glass.dart';
import 'live_screen.dart';

Color waitColor(String status) => switch (status) {
  'waiting' => Palette.amber,
  'called' => Palette.blue,
  'seated' => Palette.green,
  'skipped' => Palette.red,
  'completed' => Palette.violet,
  _ => Palette.muted,
};

String waitLabel(String status) =>
    status.isEmpty ? 'Unknown' : '${status[0].toUpperCase()}${status.substring(1)}';

class WaitingPage extends StatefulWidget {
  const WaitingPage({super.key, required this.api, required this.active});

  final FloorApi api;
  final bool active;

  @override
  State<WaitingPage> createState() => _WaitingPageState();
}

class _WaitingPageState extends State<WaitingPage> {
  static const _filters = ['line', 'called', 'seated', 'done', 'all'];
  int _filter = 0;
  int _reload = 0;
  String? _busy;
  String _query = '';

  Future<void> _run(String key, Future<String> Function() task) async {
    if (_busy != null) return;
    setState(() => _busy = key);
    try {
      final note = await task();
      if (!mounted) return;
      setState(() => _reload++);
      if (note.isNotEmpty) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(note)));
      }
    } on StaffApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
      }
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  bool _matches(WaitTicket ticket) {
    final filter = _filters[_filter];
    final statusOk = switch (filter) {
      'line' => ticket.status == 'waiting',
      'called' => ticket.status == 'called',
      'seated' => ticket.status == 'seated',
      'done' => ticket.status == 'completed' || ticket.status == 'skipped',
      _ => true,
    };
    if (!statusOk) return false;
    final needle = _query.trim().toLowerCase();
    if (needle.isEmpty) return true;
    return '${ticket.tokenNo} ${ticket.name} ${ticket.phone} ${ticket.tableName}'.toLowerCase().contains(needle);
  }

  Future<void> _changeStatus(WaitingData data, WaitTicket ticket, String status) async {
    if (status == ticket.status) return;
    var tableId = ticket.tableId;
    final needsTable = status == 'called' || status == 'seated';
    if (needsTable && tableId.isEmpty) {
      final free = data.tables.where((table) => table.status == 'available').toList();
      if (free.isEmpty) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('No table is free right now. Choose a table for this guest.')),
          );
        }
        return;
      }
      tableId = free.first.id;
    }
    await _run(
      ticket.id,
      () => widget.api.updateGuest(id: ticket.id, status: status, tableId: needsTable ? tableId : null),
    );
  }

  Future<void> _edit(WaitingData data, WaitTicket ticket) async {
    final name = TextEditingController(text: ticket.name);
    final phone = TextEditingController(text: ticket.phone);
    final party = TextEditingController(text: '${ticket.partySize}');
    var status = ticket.status;
    var tableId = ticket.tableId;
    final saved = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (context) => StatefulBuilder(
        builder: (context, setSheet) {
          final tables = data.tables.where((table) => table.status == 'available' || table.id == tableId);
          return Padding(
            padding: EdgeInsets.fromLTRB(20, 4, 20, 20 + MediaQuery.viewInsetsOf(context).bottom),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('Guest #${ticket.tokenNo}', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                const SizedBox(height: 12),
                TextField(controller: name, decoration: const InputDecoration(labelText: 'Name')),
                TextField(
                  controller: phone,
                  keyboardType: TextInputType.phone,
                  decoration: const InputDecoration(labelText: 'WhatsApp number'),
                ),
                TextField(
                  controller: party,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(labelText: 'Party size'),
                ),
                const SizedBox(height: 8),
                DropdownButtonFormField<String>(
                  initialValue: status,
                  decoration: const InputDecoration(labelText: 'Status'),
                  items: const [
                    DropdownMenuItem(value: 'waiting', child: Text('Waiting')),
                    DropdownMenuItem(value: 'called', child: Text('Called')),
                    DropdownMenuItem(value: 'seated', child: Text('Seated')),
                    DropdownMenuItem(value: 'completed', child: Text('Completed')),
                    DropdownMenuItem(value: 'skipped', child: Text('Skipped')),
                  ],
                  onChanged: (value) => setSheet(() => status = value ?? status),
                ),
                if (status == 'called' || status == 'seated')
                  DropdownButtonFormField<String>(
                    initialValue: tables.any((table) => table.id == tableId) ? tableId : '',
                    decoration: const InputDecoration(labelText: 'Table'),
                    items: [
                      const DropdownMenuItem(value: '', child: Text('First free table')),
                      for (final table in tables)
                        DropdownMenuItem(value: table.id, child: Text('${table.name} · ${table.seats} seats')),
                    ],
                    onChanged: (value) => setSheet(() => tableId = value ?? ''),
                  ),
                const SizedBox(height: 16),
                FilledButton(
                  onPressed: () => Navigator.pop(context, true),
                  child: const Text('Save'),
                ),
              ],
            ),
          );
        },
      ),
    );
    final guestName = name.text.trim();
    final guestPhone = phone.text.trim();
    final partySize = int.tryParse(party.text.trim()) ?? ticket.partySize;
    name.dispose();
    phone.dispose();
    party.dispose();
    if (saved != true) return;
    await _run(
      ticket.id,
      () => widget.api.updateGuest(
        id: ticket.id,
        name: guestName,
        phone: guestPhone,
        partySize: partySize,
        status: status,
        tableId: tableId,
      ),
    );
  }

  Future<void> _delete(WaitTicket ticket) async {
    final yes = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Remove #${ticket.tokenNo}?'),
        content: Text('${ticket.name} will leave the line. Their table is freed if nobody else is using it.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Keep')),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            style: FilledButton.styleFrom(backgroundColor: Palette.red),
            child: const Text('Remove'),
          ),
        ],
      ),
    );
    if (yes != true) return;
    await _run(ticket.id, () => widget.api.deleteGuest(ticket.id));
  }

  @override
  Widget build(BuildContext context) {
    return LiveScreen<WaitingData>(
      title: 'Waiting area',
      subtitle: "Today's waiting line",
      active: widget.active,
      reloadToken: _reload,
      load: widget.api.waiting,
      trailing: TextButton(
        onPressed: _busy == null ? () => _run('next', widget.api.callNextGuest) : null,
        child: _busy == 'next'
            ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
            : const Text('Call next'),
      ),
      builder: (context, data) {
        final waiting = data.tickets.where((t) => t.status == 'waiting').length;
        final called = data.tickets.where((t) => t.status == 'called').length;
        final seated = data.tickets.where((t) => t.status == 'seated').length;
        final shown = data.tickets.where(_matches).toList();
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
          const SizedBox(height: 12),
          TextField(
            onChanged: (value) => setState(() => _query = value),
            decoration: const InputDecoration(
              hintText: 'Search name, phone or token',
              prefixIcon: Icon(Icons.search_rounded),
              isDense: true,
            ),
          ),
          const SizedBox(height: 12),
          FilterChips(
            labels: const ['In line', 'Called', 'Seated', 'Done', 'Everyone'],
            selected: _filter,
            onSelected: (value) => setState(() => _filter = value),
          ),
          if (data.joinUrl.isNotEmpty) ...[
            const SizedBox(height: 12),
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton.icon(
                onPressed: () async {
                  await Clipboard.setData(ClipboardData(text: data.joinUrl));
                  if (context.mounted) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(content: Text('Join link copied')),
                    );
                  }
                },
                icon: const Icon(Icons.link_rounded, size: 18),
                label: const Text('Copy guest join link'),
              ),
            ),
          ],
          const SizedBox(height: 8),
          if (shown.isEmpty)
            const EmptyNote(
              icon: Icons.groups_2_outlined,
              title: 'Nobody here',
              message: 'Guests who join the waiting line will appear here.',
            )
          else
            for (final ticket in shown)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: _TicketRow(
                  ticket: ticket,
                  busy: _busy == ticket.id,
                  onStatus: (status) => _changeStatus(data, ticket, status),
                  onEdit: () => _edit(data, ticket),
                  onDelete: () => _delete(ticket),
                  onResend: () => _run(
                    ticket.id,
                    () => widget.api.resendGuestWhatsApp(ticket.id, joined: ticket.status == 'waiting'),
                  ),
                ),
              ),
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
          Text('$value', style: TextStyle(fontSize: 26, fontWeight: FontWeight.w800, color: color)),
          Text(label, style: const TextStyle(color: Palette.muted, fontSize: 12.5)),
        ],
      ),
    );
  }
}

class _TicketRow extends StatelessWidget {
  const _TicketRow({
    required this.ticket,
    required this.busy,
    required this.onStatus,
    required this.onEdit,
    required this.onDelete,
    required this.onResend,
  });

  final WaitTicket ticket;
  final bool busy;
  final ValueChanged<String> onStatus;
  final VoidCallback onEdit;
  final VoidCallback onDelete;
  final VoidCallback onResend;

  @override
  Widget build(BuildContext context) {
    final color = waitColor(ticket.status);
    final since = ticket.status == 'called' ? ticket.calledAt : ticket.createdAt;
    return GlassCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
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
                    Text(
                      '${ticket.partySize} guests${ticket.tableName.isEmpty ? '' : ' · ${ticket.tableName}'}',
                      style: const TextStyle(color: Palette.muted, fontSize: 12.5),
                    ),
                    if (since != null)
                      Text(agoLabel(since), style: const TextStyle(color: Palette.muted, fontSize: 12)),
                  ],
                ),
              ),
              if (busy)
                const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
              else
                PopupMenuButton<String>(
                  initialValue: ticket.status,
                  onSelected: onStatus,
                  itemBuilder: (context) => const [
                    PopupMenuItem(value: 'waiting', child: Text('Waiting')),
                    PopupMenuItem(value: 'called', child: Text('Called')),
                    PopupMenuItem(value: 'seated', child: Text('Seated')),
                    PopupMenuItem(value: 'completed', child: Text('Completed')),
                    PopupMenuItem(value: 'skipped', child: Text('Skipped')),
                  ],
                  child: StatusPill(label: waitLabel(ticket.status), color: color),
                ),
            ],
          ),
          if (ticket.whatsapp.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                'WhatsApp: ${ticket.whatsapp}',
                style: const TextStyle(color: Palette.muted, fontSize: 12),
              ),
            ),
          const SizedBox(height: 8),
          Row(
            children: [
              TextButton(onPressed: busy ? null : onEdit, child: const Text('Edit')),
              TextButton(onPressed: busy ? null : onResend, child: const Text('Resend')),
              const Spacer(),
              TextButton(onPressed: busy ? null : onDelete, child: const Text('Remove')),
            ],
          ),
        ],
      ),
    );
  }
}
