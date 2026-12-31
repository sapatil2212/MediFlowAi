import 'package:flutter/material.dart';

import '../../floor.dart';
import '../../staff_api.dart' show bookMyTimeOrigin;
import '../glass.dart';
import 'kitchen_page.dart' show DietMark;
import 'live_screen.dart';

class MenuPage extends StatefulWidget {
  const MenuPage({super.key, required this.api, this.onBack});

  final FloorApi api;
  final VoidCallback? onBack;

  @override
  State<MenuPage> createState() => _MenuPageState();
}

class _MenuPageState extends State<MenuPage> {
  int _category = 0;
  String _search = '';

  @override
  Widget build(BuildContext context) {
    return AuroraBackground(
      child: LiveScreen<MenuData>(
        title: 'Menu',
        subtitle: 'Dishes and what is available',
        interval: const Duration(seconds: 30),
        load: widget.api.menu,
        leading: widget.onBack == null
            ? null
            : IconButton(
                onPressed: widget.onBack,
                icon: const Icon(Icons.arrow_back_rounded, color: Palette.ink),
              ),
        builder: (context, data) {
          final used = data.categories
              .where((category) => data.dishes.any((dish) => dish.categoryId == category.id))
              .toList();
          final hasUncategorised = data.dishes.any(
            (dish) => dish.categoryId == null || !data.categories.any((c) => c.id == dish.categoryId),
          );
          final labels = ['All', ...used.map((c) => c.name), if (hasUncategorised) 'Other'];
          final index = _category < labels.length ? _category : 0;
          final query = _search.trim().toLowerCase();
          final shown = data.dishes.where((dish) {
            if (query.isNotEmpty && !dish.name.toLowerCase().contains(query)) return false;
            if (index == 0) return true;
            if (hasUncategorised && index == labels.length - 1) {
              return dish.categoryId == null || !data.categories.any((c) => c.id == dish.categoryId);
            }
            return dish.categoryId == used[index - 1].id;
          }).toList();

          return [
            TextField(
              onChanged: (value) => setState(() => _search = value),
              decoration: const InputDecoration(
                hintText: 'Search dishes',
                prefixIcon: Icon(Icons.search_rounded),
                contentPadding: EdgeInsets.symmetric(vertical: 14),
              ),
            ),
            const SizedBox(height: 12),
            FilterChips(
              labels: labels,
              selected: index,
              onSelected: (value) => setState(() => _category = value),
            ),
            const SizedBox(height: 14),
            if (shown.isEmpty)
              const EmptyNote(
                icon: Icons.restaurant_menu_rounded,
                title: 'No dishes found',
                message: 'Try another category or search.',
              )
            else
              for (final dish in shown)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: _DishCard(dish: dish, currency: data.currency),
                ),
          ];
        },
      ),
    );
  }
}

class _DishCard extends StatelessWidget {
  const _DishCard({required this.dish, required this.currency});

  final Dish dish;
  final String currency;

  @override
  Widget build(BuildContext context) {
    final raw = dish.photoUrl;
    final photo = raw == null ? null : (raw.startsWith('/') ? '$bookMyTimeOrigin$raw' : raw);
    return Opacity(
      opacity: dish.available ? 1 : 0.55,
      child: GlassCard(
        padding: const EdgeInsets.all(12),
        child: Row(
          children: [
            ClipRRect(
              borderRadius: BorderRadius.circular(16),
              child: SizedBox(
                width: 64,
                height: 64,
                child: photo == null
                    ? const ColoredBox(
                        color: Palette.violetSoft,
                        child: Icon(Icons.restaurant_rounded, color: Palette.violet),
                      )
                    : Image.network(
                        photo,
                        fit: BoxFit.cover,
                        errorBuilder: (_, _, _) => const ColoredBox(
                          color: Palette.violetSoft,
                          child: Icon(Icons.restaurant_rounded, color: Palette.violet),
                        ),
                      ),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      DietMark(dish.diet),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          dish.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5),
                        ),
                      ),
                    ],
                  ),
                  if (dish.description.isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 3),
                      child: Text(
                        dish.description,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(color: Palette.muted, fontSize: 12.5, height: 1.3),
                      ),
                    ),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 6,
                    runSpacing: 4,
                    children: [
                      if (!dish.available) const StatusPill(label: 'Sold out', color: Palette.red),
                      if (dish.chefsPick) const StatusPill(label: "Chef's pick", color: Palette.amber),
                      if (dish.prepMinutes != null)
                        StatusPill(label: '${dish.prepMinutes} min', color: Palette.blue),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            Text(
              money(dish.priceMinor, currency),
              style: const TextStyle(
                fontWeight: FontWeight.w800,
                color: Palette.violet,
                fontSize: 15,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
