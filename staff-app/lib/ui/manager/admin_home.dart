import 'package:flutter/material.dart';

import '../../floor.dart';
import '../../staff_api.dart';
import '../glass.dart';
import '../quick_home.dart';
import '../waiter/kitchen_page.dart';
import '../waiter/live_screen.dart';
import '../waiter/menu_page.dart';
import '../waiter/profile_page.dart';
import '../waiter/qr_page.dart';
import '../waiter/tables_page.dart';
import '../waiter/waiting_page.dart';
import 'bills_page.dart';
import 'setup_pages.dart';

class AdminDestination {
  const AdminDestination(this.label, this.icon, this.kind, {this.adminOnly = false});

  final String label;
  final IconData icon;
  final String kind;
  final bool adminOnly;
}

const adminDestinations = <AdminDestination>[
  AdminDestination('Overview', Icons.space_dashboard_rounded, 'overview'),
  AdminDestination('Calendar', Icons.calendar_month_rounded, 'calendar'),
  AdminDestination('Bookings List', Icons.event_note_rounded, 'bookings'),
  AdminDestination('Guests', Icons.people_alt_rounded, 'guests'),
  AdminDestination('Live Orders', Icons.receipt_long_rounded, 'orders'),
  AdminDestination('Kitchen', Icons.soup_kitchen_rounded, 'page-kitchen'),
  AdminDestination('Requests', Icons.notifications_active_rounded, 'requests'),
  AdminDestination('Tables', Icons.table_restaurant_rounded, 'page-tables'),
  AdminDestination('Waiting Area', Icons.groups_2_rounded, 'page-waiting'),
  AdminDestination('Menu', Icons.restaurant_menu_rounded, 'page-menu'),
  AdminDestination('Payments', Icons.payments_rounded, 'page-payments'),
  AdminDestination('Billing Setup', Icons.receipt_rounded, 'billing'),
  AdminDestination('QR Codes', Icons.qr_code_2_rounded, 'page-qr'),
  AdminDestination('Sales', Icons.bar_chart_rounded, 'sales', adminOnly: true),
  AdminDestination('Staff', Icons.badge_rounded, 'staff'),
  AdminDestination('QR Settings', Icons.wifi_rounded, 'qr-settings'),
  AdminDestination('Settings', Icons.settings_rounded, 'settings'),
  AdminDestination('Manage Plans', Icons.workspace_premium_rounded, 'plans', adminOnly: true),
  AdminDestination('Reviews', Icons.star_rounded, 'reviews'),
  AdminDestination('Profile', Icons.person_rounded, 'page-profile'),
];

class AdminHome extends StatelessWidget {
  const AdminHome({
    super.key,
    required this.floor,
    required this.api,
    required this.session,
    required this.sales,
    required this.onSignOut,
    required this.onProfile,
  });

  final FloorApi floor;
  final StaffApi api;
  final StaffSession session;
  final bool sales;
  final Future<void> Function() onSignOut;
  final ValueChanged<StaffProfile> onProfile;

  @override
  Widget build(BuildContext context) {
    final choices = [
      for (final item in adminDestinations)
        if (sales || !item.adminOnly) _choice(item),
    ];
    return QuickHome(
      title: sales ? 'Restaurant admin' : 'Manager',
      place: session.profile.clinicName ?? '',
      personName: session.profile.name,
      choices: choices,
      bottomIds: const ['orders', 'page-kitchen', 'page-tables'],
      groupOrder: const ['Today', 'Floor', 'Setup', 'Account'],
      onOpen: (context, choice) {
        final item = adminDestinations.where((entry) => entry.kind == choice.id).firstOrNull;
        if (item != null) _open(context, item);
      },
      onSignOut: onSignOut,
    );
  }

  HomeChoice _choice(AdminDestination item) {
    final meta = _meta[item.kind]!;
    return HomeChoice(
      id: item.kind,
      label: item.label,
      hint: meta.hint,
      icon: item.icon,
      group: meta.group,
      shortLabel: meta.shortLabel,
      spot: meta.spot,
      accent: meta.accent,
    );
  }

  void _open(BuildContext context, AdminDestination item) {
    final page = switch (item.kind) {
      'page-kitchen' => KitchenPage(api: floor, active: true),
      'page-tables' => TablesPage(api: floor, active: true),
      'page-waiting' => WaitingPage(api: floor, active: true),
      'page-menu' => MenuPage(api: floor, onBack: () => Navigator.of(context).pop()),
      'page-qr' => QrPage(api: floor, onBack: () => Navigator.of(context).pop()),
      'page-payments' => BillsPage(api: floor, title: sales ? 'Admin' : 'Manager'),
      'billing' => BillingSetupPage(api: floor),
      'qr-settings' => QrSettingsPage(api: floor),
      'settings' => RestaurantSettingsPage(api: floor, canEdit: sales),
      'staff' => StaffPage(api: floor),
      'page-profile' => ProfilePage(
          api: api,
          session: session,
          onUpdated: onProfile,
          onBack: () => Navigator.of(context).pop(),
        ),
      _ => AdminSectionPage(floor: floor, section: item.kind, label: item.label),
    };
    Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => Scaffold(body: AuroraBackground(child: page))));
  }
}

class _ChoiceMeta {
  const _ChoiceMeta(this.hint, this.group, this.spot, {this.shortLabel, this.accent = Palette.violet});

  final String hint;
  final String group;
  final HomeSpot spot;
  final String? shortLabel;
  final Color accent;
}

const _meta = <String, _ChoiceMeta>{
  'overview': _ChoiceMeta('How the restaurant is doing', 'Today', HomeSpot.menu),
  'calendar': _ChoiceMeta('Booked days', 'Today', HomeSpot.menu),
  'bookings': _ChoiceMeta('Who booked a table', 'Today', HomeSpot.medium),
  'guests': _ChoiceMeta('People who have visited', 'Today', HomeSpot.small),
  'orders': _ChoiceMeta('Food orders right now', 'Today', HomeSpot.big, shortLabel: 'Orders', accent: Palette.violet),
  'page-kitchen': _ChoiceMeta('What is being cooked', 'Today', HomeSpot.big, shortLabel: 'Kitchen', accent: Color(0xFFD97706)),
  'requests': _ChoiceMeta('Guests calling for help', 'Today', HomeSpot.medium),
  'page-tables': _ChoiceMeta('Which tables are free', 'Floor', HomeSpot.medium, shortLabel: 'Tables'),
  'page-waiting': _ChoiceMeta('People waiting for a table', 'Floor', HomeSpot.small),
  'page-menu': _ChoiceMeta('Food and prices', 'Floor', HomeSpot.small),
  'page-payments': _ChoiceMeta('Take a payment', 'Floor', HomeSpot.medium, shortLabel: 'Bills', accent: Palette.green),
  'billing': _ChoiceMeta('Tax and bill settings', 'Setup', HomeSpot.menu),
  'page-qr': _ChoiceMeta('Codes for the tables', 'Floor', HomeSpot.small),
  'sales': _ChoiceMeta('Money taken today', 'Setup', HomeSpot.menu),
  'staff': _ChoiceMeta('Your team', 'Setup', HomeSpot.menu),
  'qr-settings': _ChoiceMeta('Wi-Fi and guest messages', 'Setup', HomeSpot.menu),
  'settings': _ChoiceMeta('Restaurant details', 'Setup', HomeSpot.menu),
  'plans': _ChoiceMeta('Your BookMyTime plan', 'Setup', HomeSpot.menu),
  'reviews': _ChoiceMeta('What guests said', 'Account', HomeSpot.small),
  'page-profile': _ChoiceMeta('Your name and password', 'Account', HomeSpot.menu),
};

class AdminSectionPage extends StatefulWidget {
  const AdminSectionPage({super.key, required this.floor, required this.section, required this.label});

  final FloorApi floor;
  final String section;
  final String label;

  @override
  State<AdminSectionPage> createState() => _AdminSectionPageState();
}

class _AdminSectionPageState extends State<AdminSectionPage> {
  int _reload = 0;

  Future<void> _status(DeskItem item, String status) async {
    try {
      await widget.floor.setBookingStatus(item.id, status);
      if (mounted) setState(() => _reload++);
    } on StaffApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
      }
    }
  }

  Future<void> _order(DeskItem item, String status) async {
    var reason = '';
    if (status == 'cancelled') {
      final box = TextEditingController();
      final yes = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('Cancel this order?'),
          content: TextField(
            controller: box,
            decoration: const InputDecoration(labelText: 'Reason'),
            textCapitalization: TextCapitalization.sentences,
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Keep')),
            FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Cancel order')),
          ],
        ),
      );
      reason = box.text.trim();
      box.dispose();
      if (yes != true) return;
      if (reason.isEmpty) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Type a reason for the cancellation')));
        }
        return;
      }
    }
    try {
      await widget.floor.setOrderStatus(item.id, status, reason: reason);
      if (mounted) setState(() => _reload++);
    } on StaffApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
      }
    }
  }

  Future<void> _request(DeskItem item, String status) async {
    try {
      await widget.floor.setCall(item.id, status);
      if (mounted) setState(() => _reload++);
    } on StaffApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return LiveScreen<DeskSection>(
      title: widget.label,
      subtitle: 'BookMyTime',
      reloadToken: _reload,
      leading: IconButton(onPressed: () => Navigator.of(context).pop(), icon: const Icon(Icons.arrow_back_rounded)),
      load: () => widget.floor.admin(widget.section),
      builder: (context, data) {
        if (data.items.isEmpty) {
          return const [
            EmptyNote(icon: Icons.inbox_outlined, title: 'Nothing here yet', message: 'New records will show up in this list.'),
          ];
        }
        return [
          for (final item in data.items)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: GlassCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(child: Text(item.title, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
                        if (item.meta.isNotEmpty)
                          Text(item.meta, style: const TextStyle(color: Palette.violet, fontWeight: FontWeight.w700, fontSize: 12)),
                      ],
                    ),
                    if (item.subtitle.isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(item.subtitle, style: const TextStyle(color: Palette.muted)),
                    ],
                    if (item.kind == 'booking' && item.id.isNotEmpty) ...[
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 8,
                        children: [
                          for (final status in ['Confirmed', 'Seated', 'Completed', 'Cancelled', 'No Show'])
                            OutlinedButton(onPressed: () => _status(item, status), child: Text(status)),
                        ],
                      ),
                    ],
                    if (item.kind == 'order' && item.id.isNotEmpty) ...[
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 8,
                        children: [
                          if (item.meta == 'placed') OutlinedButton(onPressed: () => _order(item, 'accepted'), child: const Text('Accept')),
                          if (item.meta == 'accepted') OutlinedButton(onPressed: () => _order(item, 'preparing'), child: const Text('Cooking')),
                          if (item.meta == 'preparing') OutlinedButton(onPressed: () => _order(item, 'ready'), child: const Text('Ready')),
                          if (item.meta == 'ready') OutlinedButton(onPressed: () => _order(item, 'served'), child: const Text('Served')),
                          if (item.meta == 'served') OutlinedButton(onPressed: () => _order(item, 'completed'), child: const Text('Completed')),
                          if (item.meta != 'served') OutlinedButton(onPressed: () => _order(item, 'cancelled'), child: const Text('Cancel')),
                        ],
                      ),
                    ],
                    if (item.kind == 'request' && item.id.isNotEmpty && item.meta != 'resolved') ...[
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 8,
                        children: [
                          if (item.meta == 'open') OutlinedButton(onPressed: () => _request(item, 'acknowledged'), child: const Text('On my way')),
                          OutlinedButton(onPressed: () => _request(item, 'resolved'), child: const Text('Done')),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
            ),
        ];
      },
    );
  }
}
