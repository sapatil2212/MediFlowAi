import 'dart:async';

import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_overlay_window/flutter_overlay_window.dart';
import 'package:vibration/vibration.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import 'ui/glass.dart';

/// Dart entry-point for the overlay window. The overlay service calls this
/// function in a separate Flutter engine, so it runs even when the main app
/// is in the background or the screen is locked.
@pragma('vm:entry-point')
void overlayMain() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const _OverlayRoot());
}

class _OverlayRoot extends StatefulWidget {
  const _OverlayRoot();

  @override
  State<_OverlayRoot> createState() => _OverlayRootState();
}

class _OverlayRootState extends State<_OverlayRoot>
    with SingleTickerProviderStateMixin {
  Map<String, dynamic>? _data;
  bool _busy = false;
  final _player = AudioPlayer();
  late final _pulse = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
  )..repeat(reverse: true);

  @override
  void initState() {
    super.initState();
    _startSound();
    FlutterOverlayWindow.overlayListener.listen(_onMessage);
  }

  @override
  void dispose() {
    _pulse.dispose();
    _player.dispose();
    super.dispose();
  }

  void _onMessage(dynamic msg) {
    if (msg is Map) {
      setState(() => _data = Map<String, dynamic>.from(msg));
      if (_data?['action'] == 'close') {
        _stopSound();
        FlutterOverlayWindow.closeOverlay();
      }
    }
  }

  Future<void> _startSound() async {
    try {
      await WakelockPlus.enable();
      await _player.setReleaseMode(ReleaseMode.loop);
      await _player.setAudioContext(
        AudioContext(
          android: const AudioContextAndroid(
            usageType: AndroidUsageType.alarm,
            contentType: AndroidContentType.sonification,
            audioFocus: AndroidAudioFocus.gain,
            stayAwake: true,
          ),
        ),
      );
      await _player.setVolume(1.0);
      await _player.play(AssetSource('call_alarm.wav'));
      if (await Vibration.hasVibrator()) {
        await Vibration.vibrate(pattern: [0, 700, 500, 700, 900], repeat: 0);
      }
    } catch (_) {}
  }

  Future<void> _stopSound() async {
    try {
      await _player.stop();
      await Vibration.cancel();
      await WakelockPlus.disable();
    } catch (_) {}
  }

  Future<void> _accept() async {
    setState(() => _busy = true);
    await _stopSound();
    // Tell main app to accept and close
    await FlutterOverlayWindow.shareData({
      'action': 'accept',
      'id': _data?['id'] ?? '',
    });
    await FlutterOverlayWindow.closeOverlay();
  }

  Future<void> _close() async {
    await _stopSound();
    await FlutterOverlayWindow.shareData({'action': 'close'});
    await FlutterOverlayWindow.closeOverlay();
  }

  @override
  Widget build(BuildContext context) {
    final table = _data?['table']?.toString() ?? '—';
    final type = _data?['type']?.toString() ?? 'waiter';
    final note = _data?['note']?.toString() ?? '';
    final more = (_data?['more'] as num?)?.toInt() ?? 0;

    final label = switch (type) {
      'bill' => 'Asking for the bill',
      'water' => 'Needs water',
      'cleaning' => 'Table cleaning',
      _ => 'Calling the waiter',
    };

    return MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: buildStaffTheme(),
      home: Scaffold(
        backgroundColor: Colors.transparent,
        body: Container(
          color: const Color(0xCC0D0A1A),
          alignment: Alignment.center,
          padding: const EdgeInsets.all(24),
          child: Material(
            color: Colors.transparent,
            child: GlassCard(
              radius: 32,
              blur: 22,
              padding: const EdgeInsets.fromLTRB(24, 28, 24, 24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  AnimatedBuilder(
                    animation: _pulse,
                    builder: (_, child) {
                      final t = _pulse.value;
                      return Container(
                        width: 96 + 16 * t,
                        height: 96 + 16 * t,
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          gradient: RadialGradient(
                            colors: [
                              Palette.amber.withValues(alpha: 0.55 - 0.20 * t),
                              Colors.transparent,
                            ],
                          ),
                        ),
                        child: Container(
                          width: 74,
                          height: 74,
                          decoration: const BoxDecoration(
                            shape: BoxShape.circle,
                            gradient: LinearGradient(
                              colors: [Palette.amber, Color(0xFFE8820C)],
                              begin: Alignment.topLeft,
                              end: Alignment.bottomRight,
                            ),
                          ),
                          child: const Icon(
                            Icons.notifications_active_rounded,
                            color: Colors.white,
                            size: 36,
                          ),
                        ),
                      );
                    },
                  ),
                  const SizedBox(height: 16),
                  Text(
                    label.toUpperCase(),
                    style: const TextStyle(
                      color: Palette.muted,
                      fontWeight: FontWeight.w800,
                      letterSpacing: 1.2,
                      fontSize: 12,
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    table,
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      fontSize: 36,
                      fontWeight: FontWeight.w900,
                      color: Palette.ink,
                      height: 1.1,
                    ),
                  ),
                  if (note.isNotEmpty) ...[
                    const SizedBox(height: 10),
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: Palette.violetSoft,
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: Text(
                        note,
                        textAlign: TextAlign.center,
                        style: const TextStyle(height: 1.3),
                      ),
                    ),
                  ],
                  if (more > 0) ...[
                    const SizedBox(height: 10),
                    StatusPill(
                      label: '+$more more waiting',
                      color: Palette.red,
                    ),
                  ],
                  const SizedBox(height: 20),
                  GradientButton(
                    label: 'Accept',
                    icon: Icons.check_circle_rounded,
                    busy: _busy,
                    colors: const [Color(0xFF16A36A), Color(0xFF0E7C50)],
                    onPressed: _accept,
                  ),
                  const SizedBox(height: 10),
                  SizedBox(
                    width: double.infinity,
                    height: 46,
                    child: TextButton(
                      onPressed: _busy ? null : _close,
                      style: TextButton.styleFrom(
                        foregroundColor: Palette.muted,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(14),
                        ),
                      ),
                      child: const Text(
                        'Close',
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 15,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
