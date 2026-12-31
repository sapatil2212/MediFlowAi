import 'dart:ui';

import 'package:flutter/material.dart';

import '../../call_alert.dart';
import '../../floor.dart';
import '../glass.dart';
import 'live_screen.dart';

/// Full-screen pop-up shown while a customer is calling. It stays until the
/// waiter taps Accept or Close.
class CallAlertOverlay extends StatefulWidget {
  const CallAlertOverlay({super.key, required this.controller});

  final CallAlertController controller;

  @override
  State<CallAlertOverlay> createState() => _CallAlertOverlayState();
}

class _CallAlertOverlayState extends State<CallAlertOverlay> with SingleTickerProviderStateMixin {
  late final AnimationController _pulse = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
  )..repeat(reverse: true);
  bool _busy = false;

  @override
  void dispose() {
    _pulse.dispose();
    super.dispose();
  }

  Future<void> _accept(CallRequest call) async {
    setState(() => _busy = true);
    await widget.controller.accept(call);
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: widget.controller,
      builder: (context, _) {
        final alerts = widget.controller.alerts;
        if (alerts.isEmpty) return const SizedBox.shrink();
        final call = alerts.first;
        return Positioned.fill(
          child: Material(
            color: Colors.transparent,
            child: BackdropFilter(
              filter: ImageFilter.blur(sigmaX: 14, sigmaY: 14),
              child: Container(
                color: Palette.ink.withValues(alpha: 0.62),
                alignment: Alignment.center,
                padding: const EdgeInsets.all(24),
                child: GlassCard(
                  radius: 32,
                  blur: 24,
                  padding: const EdgeInsets.fromLTRB(24, 28, 24, 24),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      AnimatedBuilder(
                        animation: _pulse,
                        builder: (context, _) {
                          final t = _pulse.value;
                          return Container(
                            width: 104 + 12 * t,
                            height: 104 + 12 * t,
                            alignment: Alignment.center,
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              gradient: RadialGradient(
                                colors: [
                                  Palette.amber.withValues(alpha: 0.55 - 0.2 * t),
                                  Palette.amber.withValues(alpha: 0.05),
                                ],
                              ),
                            ),
                            child: Container(
                              width: 76,
                              height: 76,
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
                                size: 38,
                              ),
                            ),
                          );
                        },
                      ),
                      const SizedBox(height: 18),
                      Text(
                        call.label.toUpperCase(),
                        style: const TextStyle(
                          color: Palette.muted,
                          fontWeight: FontWeight.w800,
                          letterSpacing: 1.2,
                          fontSize: 12.5,
                        ),
                      ),
                      const SizedBox(height: 6),
                      Text(
                        call.table,
                        textAlign: TextAlign.center,
                        style: const TextStyle(
                          fontSize: 38,
                          fontWeight: FontWeight.w900,
                          color: Palette.ink,
                          height: 1.1,
                        ),
                      ),
                      const SizedBox(height: 6),
                      Text(
                        agoLabel(call.createdAt),
                        style: const TextStyle(color: Palette.muted, fontSize: 14),
                      ),
                      if (call.note.isNotEmpty) ...[
                        const SizedBox(height: 12),
                        Container(
                          width: double.infinity,
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: Palette.violetSoft,
                            borderRadius: BorderRadius.circular(14),
                          ),
                          child: Text(
                            call.note,
                            textAlign: TextAlign.center,
                            style: const TextStyle(height: 1.3),
                          ),
                        ),
                      ],
                      if (alerts.length > 1) ...[
                        const SizedBox(height: 12),
                        StatusPill(
                          label: '+${alerts.length - 1} more waiting',
                          color: Palette.red,
                        ),
                      ],
                      const SizedBox(height: 22),
                      GradientButton(
                        label: 'Accept',
                        icon: Icons.check_circle_rounded,
                        busy: _busy,
                        colors: const [Color(0xFF16A36A), Color(0xFF0E7C50)],
                        onPressed: () => _accept(call),
                      ),
                      const SizedBox(height: 10),
                      TextButton(
                        onPressed: _busy ? null : () => widget.controller.close(call),
                        style: TextButton.styleFrom(
                          minimumSize: const Size.fromHeight(46),
                          foregroundColor: Palette.muted,
                        ),
                        child: const Text(
                          'Close',
                          style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}
