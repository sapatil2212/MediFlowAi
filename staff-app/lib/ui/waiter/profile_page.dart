import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../../staff_api.dart';
import '../glass.dart';

class ProfilePage extends StatefulWidget {
  const ProfilePage({
    super.key,
    required this.api,
    required this.session,
    required this.onUpdated,
    required this.onBack,
  });

  final StaffApi api;
  final StaffSession session;
  final ValueChanged<StaffProfile> onUpdated;
  final VoidCallback onBack;

  @override
  State<ProfilePage> createState() => _ProfilePageState();
}

class _ProfilePageState extends State<ProfilePage> {
  late final TextEditingController _name = TextEditingController(text: widget.session.profile.name);
  final _current = TextEditingController();
  final _next = TextEditingController();
  final _confirm = TextEditingController();
  bool _busy = false;
  String? _photo;

  @override
  void initState() {
    super.initState();
    _photo = widget.session.profile.photo;
  }

  @override
  void dispose() {
    _name.dispose();
    _current.dispose();
    _next.dispose();
    _confirm.dispose();
    super.dispose();
  }

  StaffProfile get _profile => widget.session.profile;

  Future<void> _run(Future<StaffProfile?> Function() task) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final updated = await task();
      if (!mounted) return;
      if (updated != null) {
        setState(() => _photo = updated.photo);
        widget.onUpdated(updated);
      }
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Saved')));
    } on StaffApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.message)));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _pickPhoto(ImageSource source) async {
    final file = await ImagePicker().pickImage(source: source, maxWidth: 1200, imageQuality: 80);
    if (file == null) return;
    final bytes = await file.readAsBytes();
    final lower = file.path.toLowerCase();
    final mime = lower.endsWith('.png') ? 'png' : lower.endsWith('.webp') ? 'webp' : 'jpeg';
    final dataUri = 'data:image/$mime;base64,${base64Encode(bytes)}';
    await _run(() => widget.api.savePhoto(token: widget.session.token, dataUri: dataUri));
  }

  Future<void> _choosePhoto() async {
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.photo_library_outlined),
              title: const Text('Choose a photo'),
              onTap: () => Navigator.pop(context, ImageSource.gallery),
            ),
            ListTile(
              leading: const Icon(Icons.photo_camera_outlined),
              title: const Text('Take a photo'),
              onTap: () => Navigator.pop(context, ImageSource.camera),
            ),
          ],
        ),
      ),
    );
    if (source == null) return;
    await _pickPhoto(source);
  }

  @override
  Widget build(BuildContext context) {
    final role = switch (_profile.role) {
      'resto_waiter' => 'Waiter',
      'resto_manager' => 'Manager',
      'resto_floor' => 'Floor staff',
      _ => _profile.roleLabel,
    };
    return SafeArea(
      child: ListView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
        children: [
          Row(
            children: [
              IconButton(onPressed: widget.onBack, icon: const Icon(Icons.arrow_back_rounded)),
              const SizedBox(width: 4),
              const Text('Profile', style: TextStyle(fontSize: 28, fontWeight: FontWeight.w800)),
            ],
          ),
          const SizedBox(height: 12),
          Center(
            child: InkWell(
              onTap: _busy ? null : _choosePhoto,
              customBorder: const CircleBorder(),
              child: CircleAvatar(
                radius: 48,
                backgroundColor: Palette.violetSoft,
                backgroundImage: _photo != null && _photo!.startsWith('http') ? NetworkImage(_photo!) : null,
                child: _photo == null
                    ? Text(
                        _initials(_name.text),
                        style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w800, color: Palette.violet),
                      )
                    : null,
              ),
            ),
          ),
          const SizedBox(height: 8),
          const Center(child: Text('Tap the photo to change it', style: TextStyle(color: Palette.muted))),
          const SizedBox(height: 8),
          Center(
            child: TextButton(
              onPressed: _busy || _photo == null
                  ? null
                  : () => _run(() => widget.api.savePhoto(token: widget.session.token, remove: true)),
              child: const Text('Remove photo'),
            ),
          ),
          const SectionTitle('Your details'),
          GlassCard(
            child: Column(
              children: [
                TextField(
                  controller: _name,
                  textCapitalization: TextCapitalization.words,
                  decoration: const InputDecoration(labelText: 'Name'),
                ),
                const SizedBox(height: 12),
                _ReadOnly('Email', _profile.email.isEmpty ? '—' : _profile.email),
                _ReadOnly('Role', role),
                _ReadOnly('Restaurant', _profile.clinicName ?? '—', last: true),
              ],
            ),
          ),
          const SizedBox(height: 12),
          GradientButton(
            label: _busy ? 'Saving…' : 'Save name',
            onPressed: _busy
                ? null
                : () => _run(() async {
                    final updated = await widget.api.saveProfile(
                      token: widget.session.token,
                      name: _name.text.trim(),
                    );
                    return updated;
                  }),
          ),
          const SectionTitle('Password'),
          GlassCard(
            child: Column(
              children: [
                TextField(
                  controller: _current,
                  obscureText: true,
                  decoration: const InputDecoration(labelText: 'Current password'),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _next,
                  obscureText: true,
                  decoration: const InputDecoration(labelText: 'New password'),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _confirm,
                  obscureText: true,
                  decoration: const InputDecoration(labelText: 'Confirm new password'),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          GradientButton(
            label: 'Change password',
            onPressed: _busy
                ? null
                : () => _run(() async {
                    await widget.api.changePassword(
                      token: widget.session.token,
                      currentPassword: _current.text,
                      newPassword: _next.text,
                      confirmation: _confirm.text,
                    );
                    _current.clear();
                    _next.clear();
                    _confirm.clear();
                    return null;
                  }),
          ),
        ],
      ),
    );
  }

  String _initials(String name) {
    final parts = name.trim().split(RegExp(r'\s+')).where((part) => part.isNotEmpty).take(2);
    final letters = parts.map((part) => part[0]).join();
    return letters.isEmpty ? 'B' : letters.toUpperCase();
  }
}

class _ReadOnly extends StatelessWidget {
  const _ReadOnly(this.label, this.value, {this.last = false});

  final String label;
  final String value;
  final bool last;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.only(top: 12, bottom: last ? 0 : 0),
      child: Row(
        children: [
          SizedBox(width: 108, child: Text(label, style: const TextStyle(color: Palette.muted))),
          Expanded(child: Text(value, style: const TextStyle(fontWeight: FontWeight.w600))),
        ],
      ),
    );
  }
}
