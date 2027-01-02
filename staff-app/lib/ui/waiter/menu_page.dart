import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../../floor.dart';
import '../../staff_api.dart' show StaffApiException, bookMyTimeOrigin;
import '../glass.dart';
import 'kitchen_page.dart' show DietMark;
import 'live_screen.dart';

const _diets = ['veg', 'nonveg', 'egg', 'vegan'];

String dietLabel(String diet) => switch (diet) {
  'nonveg' => 'Non-veg',
  'egg' => 'Egg',
  'vegan' => 'Vegan',
  _ => 'Veg',
};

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
  int _reload = 0;

  Future<void> _saved(String message) async {
    if (!mounted) return;
    setState(() => _reload++);
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _editDish(MenuData data, Dish? dish) async {
    final saved = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (context) => _DishForm(api: widget.api, data: data, dish: dish),
    );
    if (saved == true) await _saved(dish == null ? 'Dish added' : 'Dish saved');
  }

  Future<void> _categories(MenuData data) async {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (context) => _CategorySheet(
        api: widget.api,
        categories: data.categories,
        onChanged: () {
          if (mounted) setState(() => _reload++);
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return AuroraBackground(
      child: LiveScreen<MenuData>(
        title: 'Menu',
        subtitle: 'Dishes and what is available',
        interval: const Duration(seconds: 30),
        reloadToken: _reload,
        load: widget.api.menu,
        leading: widget.onBack == null
            ? null
            : IconButton(onPressed: widget.onBack, icon: const Icon(Icons.arrow_back_rounded, color: Palette.ink)),
        builder: (context, data) {
          final used = data.categories.where((category) => data.dishes.any((dish) => dish.categoryId == category.id)).toList();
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
            if (data.canEdit)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Row(
                  children: [
                    Expanded(
                      child: FilledButton.icon(
                        onPressed: () => _editDish(data, null),
                        icon: const Icon(Icons.add_rounded),
                        label: const Text('Add dish'),
                      ),
                    ),
                    const SizedBox(width: 8),
                    OutlinedButton(
                      onPressed: () => _categories(data),
                      child: const Text('Categories'),
                    ),
                  ],
                ),
              ),
            TextField(
              onChanged: (value) => setState(() => _search = value),
              decoration: const InputDecoration(
                hintText: 'Search dishes',
                prefixIcon: Icon(Icons.search_rounded),
                contentPadding: EdgeInsets.symmetric(vertical: 14),
              ),
            ),
            const SizedBox(height: 12),
            FilterChips(labels: labels, selected: index, onSelected: (value) => setState(() => _category = value)),
            const SizedBox(height: 14),
            if (shown.isEmpty)
              const EmptyNote(
                icon: Icons.restaurant_menu_rounded,
                title: 'No dishes found',
                message: 'Try another category, or add the first dish.',
              )
            else
              for (final dish in shown)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: _DishCard(
                    dish: dish,
                    currency: data.currency,
                    onTap: data.canEdit ? () => _editDish(data, dish) : null,
                    onAvailable: data.canEdit
                        ? (value) async {
                            try {
                              await widget.api.setDishAvailable(dish.id, value);
                              if (!context.mounted) return;
                              await _saved(value ? '${dish.name} is available' : '${dish.name} is sold out');
                            } on StaffApiException catch (error) {
                              if (!context.mounted) return;
                              ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
                            }
                          }
                        : null,
                  ),
                ),
          ];
        },
      ),
    );
  }
}

class _DishCard extends StatelessWidget {
  const _DishCard({required this.dish, required this.currency, this.onTap, this.onAvailable});

  final Dish dish;
  final String currency;
  final VoidCallback? onTap;
  final ValueChanged<bool>? onAvailable;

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
                    ? const ColoredBox(color: Palette.violetSoft, child: Icon(Icons.restaurant_rounded, color: Palette.violet))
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
                      if (dish.chefsPick) const StatusPill(label: 'Bestseller', color: Palette.amber),
                      if (dish.prepMinutes != null) StatusPill(label: '${dish.prepMinutes} min', color: Palette.blue),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Text(money(dish.priceMinor, currency), style: const TextStyle(fontWeight: FontWeight.w800, color: Palette.violet, fontSize: 15)),
                if (onTap != null)
                  IconButton(tooltip: 'Edit dish', onPressed: onTap, icon: const Icon(Icons.edit_outlined, color: Palette.violet)),
                if (onAvailable != null)
                  Switch(value: dish.available, onChanged: onAvailable, materialTapTargetSize: MaterialTapTargetSize.shrinkWrap),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _DishForm extends StatefulWidget {
  const _DishForm({required this.api, required this.data, required this.dish});

  final FloorApi api;
  final MenuData data;
  final Dish? dish;

  @override
  State<_DishForm> createState() => _DishFormState();
}

class _DishFormState extends State<_DishForm> {
  late final TextEditingController _name = TextEditingController(text: widget.dish?.name ?? '');
  late final TextEditingController _price = TextEditingController(
    text: widget.dish == null ? '' : (widget.dish!.priceMinor / 100).toStringAsFixed(widget.dish!.priceMinor % 100 == 0 ? 0 : 2),
  );
  late final TextEditingController _prep = TextEditingController(text: widget.dish?.prepMinutes?.toString() ?? '');
  late final TextEditingController _description = TextEditingController(text: widget.dish?.description ?? '');
  late String _category = widget.data.categories.any((item) => item.id == widget.dish?.categoryId)
      ? widget.dish!.categoryId!
      : '';
  late String _diet = _diets.contains(widget.dish?.diet) ? widget.dish!.diet : 'veg';
  late bool _bestseller = widget.dish?.chefsPick ?? false;
  late bool _available = widget.dish?.available ?? true;
  String? _photo;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _photo = widget.dish?.photoUrl;
  }

  @override
  void dispose() {
    _name.dispose();
    _price.dispose();
    _prep.dispose();
    _description.dispose();
    super.dispose();
  }

  Future<void> _pickPhoto() async {
    final file = await ImagePicker().pickImage(source: ImageSource.gallery, maxWidth: 800, imageQuality: 80);
    if (file == null) return;
    final bytes = await file.readAsBytes();
    final lower = file.path.toLowerCase();
    final mime = lower.endsWith('.png') ? 'png' : lower.endsWith('.webp') ? 'webp' : 'jpeg';
    setState(() => _photo = 'data:image/$mime;base64,${base64Encode(bytes)}');
  }

  Future<void> _save() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.api.saveDish({
        if (widget.dish != null) 'id': widget.dish!.id,
        'name': _name.text.trim(),
        'price': num.tryParse(_price.text.trim()) ?? -1,
        'categoryId': _category,
        'diet': _diet,
        'prepMinutes': _prep.text.trim(),
        'description': _description.text.trim(),
        'chefsPick': _bestseller,
        'available': _available,
        'photoUrl': _photo ?? '',
        'sort': widget.dish?.sort ?? 1,
      });
      if (mounted) Navigator.pop(context, true);
    } on StaffApiException catch (error) {
      setState(() => _error = error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _delete() async {
    final dish = widget.dish;
    if (dish == null) return;
    final yes = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Delete ${dish.name}?'),
        content: const Text('Guests will no longer see this dish. This cannot be undone.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Keep')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Delete')),
        ],
      ),
    );
    if (yes != true) return;
    setState(() => _busy = true);
    try {
      await widget.api.deleteDish(dish.id);
      if (mounted) Navigator.pop(context, true);
    } on StaffApiException catch (error) {
      setState(() => _error = error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final bottom = MediaQuery.viewInsetsOf(context).bottom;
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 4, 20, 16 + bottom),
      child: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(widget.dish == null ? 'Add dish' : 'Edit dish', style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
            const SizedBox(height: 12),
            OutlinedButton.icon(onPressed: _pickPhoto, icon: const Icon(Icons.image_outlined), label: Text(_photo == null || _photo!.isEmpty ? 'Add a photo' : 'Change photo')),
            TextField(controller: _name, textCapitalization: TextCapitalization.words, decoration: const InputDecoration(labelText: 'Name')),
            TextField(controller: _price, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(labelText: 'Price (₹)')),
            DropdownButtonFormField<String>(
              initialValue: _category,
              decoration: const InputDecoration(labelText: 'Category'),
              items: [
                const DropdownMenuItem(value: '', child: Text('No category')),
                for (final category in widget.data.categories) DropdownMenuItem(value: category.id, child: Text(category.name)),
              ],
              onChanged: (value) => setState(() => _category = value ?? ''),
            ),
            DropdownButtonFormField<String>(
              initialValue: _diet,
              decoration: const InputDecoration(labelText: 'Food type'),
              items: [for (final diet in _diets) DropdownMenuItem(value: diet, child: Text(dietLabel(diet)))],
              onChanged: (value) => setState(() => _diet = value ?? 'veg'),
            ),
            TextField(controller: _prep, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Prep minutes')),
            TextField(controller: _description, maxLength: 1000, maxLines: 2, decoration: const InputDecoration(labelText: 'Description')),
            SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('Bestseller'), value: _bestseller, onChanged: (value) => setState(() => _bestseller = value)),
            SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('Available for guests'), value: _available, onChanged: (value) => setState(() => _available = value)),
            if (_error != null) Text(_error!, style: const TextStyle(color: Palette.red)),
            const SizedBox(height: 8),
            FilledButton(onPressed: _busy ? null : _save, child: Text(_busy ? 'Saving…' : 'Save dish')),
            if (widget.dish != null)
              TextButton(onPressed: _busy ? null : _delete, child: const Text('Delete dish', style: TextStyle(color: Palette.red))),
          ],
        ),
      ),
    );
  }
}

class _CategorySheet extends StatefulWidget {
  const _CategorySheet({required this.api, required this.categories, required this.onChanged});

  final FloorApi api;
  final List<MenuCategory> categories;
  final VoidCallback onChanged;

  @override
  State<_CategorySheet> createState() => _CategorySheetState();
}

class _CategorySheetState extends State<_CategorySheet> {
  late final List<MenuCategory> _categories = widget.categories;
  String? _error;

  Future<void> _edit(MenuCategory? category) async {
    final name = TextEditingController(text: category?.name ?? '');
    final description = TextEditingController(text: category?.description ?? '');
    var show = category?.showOnQr ?? true;
    final saved = await showDialog<bool>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, setDialog) => AlertDialog(
          title: Text(category == null ? 'Add category' : 'Edit category'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(controller: name, decoration: const InputDecoration(labelText: 'Name')),
              TextField(controller: description, decoration: const InputDecoration(labelText: 'Description')),
              SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('Show on the guest menu'), value: show, onChanged: (value) => setDialog(() => show = value)),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Save')),
          ],
        ),
      ),
    );
    final nextName = name.text.trim();
    final nextDescription = description.text.trim();
    name.dispose();
    description.dispose();
    if (saved != true) return;
    try {
      await widget.api.saveCategory({
        if (category != null) 'id': category.id,
        'name': nextName,
        'description': nextDescription,
        'sort': category?.sort ?? _categories.length + 1,
        'showOnQr': show,
      });
      widget.onChanged();
      if (mounted) Navigator.pop(context);
    } on StaffApiException catch (error) {
      setState(() => _error = error.message);
    }
  }

  Future<void> _delete(MenuCategory category) async {
    final yes = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Delete ${category.name}?'),
        content: const Text('Its dishes stay on the menu, without this category.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Keep')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Delete')),
        ],
      ),
    );
    if (yes != true) return;
    try {
      await widget.api.deleteCategory(category.id);
      widget.onChanged();
      if (mounted) Navigator.pop(context);
    } on StaffApiException catch (error) {
      setState(() => _error = error.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 4, 20, 16 + MediaQuery.viewInsetsOf(context).bottom),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text('Categories', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
          if (_error != null) Text(_error!, style: const TextStyle(color: Palette.red)),
          const SizedBox(height: 8),
          Flexible(
            child: ListView(
              shrinkWrap: true,
              children: [
                for (final category in _categories)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(category.name, style: const TextStyle(fontWeight: FontWeight.w800)),
                    subtitle: Text(category.description.isEmpty ? 'No description' : category.description),
                    trailing: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        IconButton(onPressed: () => _edit(category), icon: const Icon(Icons.edit_outlined)),
                        IconButton(onPressed: () => _delete(category), icon: const Icon(Icons.delete_outline, color: Palette.red)),
                      ],
                    ),
                  ),
              ],
            ),
          ),
          FilledButton.icon(onPressed: () => _edit(null), icon: const Icon(Icons.add_rounded), label: const Text('Add category')),
        ],
      ),
    );
  }
}
