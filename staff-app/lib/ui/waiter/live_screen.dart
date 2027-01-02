import 'dart:async';

import 'package:flutter/material.dart';

import '../../staff_api.dart';
import '../glass.dart';

/// A page with the glass header, pull-to-refresh and quiet auto refresh.
class LiveScreen<T> extends StatefulWidget {
  const LiveScreen({
    super.key,
    required this.title,
    required this.subtitle,
    required this.load,
    required this.builder,
    this.active = true,
    this.interval = const Duration(seconds: 10),
    this.reloadToken = 0,
    this.trailing,
    this.leading,
    this.header,
  });

  final String title;
  final String subtitle;
  final Future<T> Function() load;
  final List<Widget> Function(BuildContext context, T data) builder;
  final bool active;
  final Duration interval;
  final int reloadToken;
  final Widget? trailing;
  final Widget? leading;

  /// Replaces the title block, for the home screen's welcome header.
  final Widget? header;

  @override
  State<LiveScreen<T>> createState() => _LiveScreenState<T>();
}

class _LiveScreenState<T> extends State<LiveScreen<T>> {
  T? _data;
  String? _error;
  bool _loading = true;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _fetch();
    _timer = Timer.periodic(widget.interval, (_) {
      if (widget.active) _fetch();
    });
  }

  @override
  void didUpdateWidget(covariant LiveScreen<T> oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.reloadToken != oldWidget.reloadToken || (widget.active && !oldWidget.active)) {
      _fetch();
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _fetch() async {
    try {
      final data = await widget.load();
      if (!mounted) return;
      setState(() {
        _data = data;
        _error = null;
        _loading = false;
      });
    } on StaffApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _error = error.message;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = 'Could not load this screen. Pull down to try again.';
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final data = _data;
    return SafeArea(
      bottom: false,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (widget.header != null)
            widget.header!
          else
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 6),
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(18),
                  border: Border.all(color: const Color(0xFFE8E4F2)),
                ),
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(6, 8, 8, 8),
                  child: Row(
                    children: [
                      if (widget.leading != null) widget.leading!,
                      Expanded(
                        child: Padding(
                          padding: EdgeInsets.only(left: widget.leading == null ? 10 : 2),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                widget.title,
                                style: const TextStyle(
                                  fontSize: 20,
                                  fontWeight: FontWeight.w700,
                                  letterSpacing: -0.3,
                                  color: Palette.ink,
                                  height: 1.1,
                                ),
                              ),
                              if (widget.subtitle.isNotEmpty) ...[
                                const SizedBox(height: 2),
                                Text(
                                  widget.subtitle,
                                  style: const TextStyle(color: Palette.muted, fontSize: 13),
                                ),
                              ],
                            ],
                          ),
                        ),
                      ),
                      ?widget.trailing,
                    ],
                  ),
                ),
              ),
            ),
          Expanded(
            child: RefreshIndicator(
              color: Palette.violet,
              onRefresh: _fetch,
              child: _loading && data == null
                  ? ListView(
                      physics: const AlwaysScrollableScrollPhysics(),
                      children: const [
                        SizedBox(height: 120),
                        Center(child: CircularProgressIndicator(color: Palette.violet)),
                      ],
                    )
                  : ListView(
                      physics: const AlwaysScrollableScrollPhysics(),
                      padding: const EdgeInsets.fromLTRB(20, 4, 20, 120),
                      children: [
                        if (_error != null)
                          Padding(
                            padding: const EdgeInsets.only(bottom: 12),
                            child: GlassCard(
                              tint: const Color(0xFFFFE9E9),
                              child: Row(
                                children: [
                                  const Icon(Icons.wifi_off_rounded, color: Palette.red),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: Text(
                                      _error!,
                                      style: const TextStyle(color: Color(0xFF8A241C)),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        if (data != null) ...widget.builder(context, data),
                      ],
                    ),
            ),
          ),
        ],
      ),
    );
  }
}

String agoLabel(DateTime? when) {
  if (when == null) return '';
  final diff = DateTime.now().difference(when);
  if (diff.inSeconds < 60) return 'just now';
  if (diff.inMinutes < 60) return '${diff.inMinutes} min ago';
  if (diff.inHours < 24) return '${diff.inHours} h ago';
  return '${diff.inDays} d ago';
}

class FilterChips extends StatelessWidget {
  const FilterChips({
    super.key,
    required this.labels,
    required this.selected,
    required this.onSelected,
    this.counts,
  });

  final List<String> labels;
  final int selected;
  final ValueChanged<int> onSelected;
  final List<int>? counts;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 42,
      child: ListView.separated(
        scrollDirection: Axis.horizontal,
        itemCount: labels.length,
        separatorBuilder: (_, _) => const SizedBox(width: 8),
        itemBuilder: (context, index) {
          final on = index == selected;
          final count = counts != null && index < counts!.length ? counts![index] : null;
          return GestureDetector(
            onTap: () => onSelected(index),
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 180),
              padding: const EdgeInsets.symmetric(horizontal: 16),
              alignment: Alignment.center,
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(99),
                color: on ? Palette.ink : Colors.white,
                border: Border.all(color: on ? Palette.ink : const Color(0xFFE6E3F0)),
              ),
              child: Text(
                count == null ? labels[index] : '${labels[index]}  $count',
                style: TextStyle(
                  color: on ? Colors.white : Palette.ink,
                  fontWeight: FontWeight.w700,
                  fontSize: 13.5,
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}
