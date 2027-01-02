import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';

import 'floor.dart';
import 'staff_api.dart';

const _alertChannel = MethodChannel('bookmytime.staff/call_alert');

/// Stops the native watcher. Call this on sign-out only. Do not call it when
/// the waiter shell is disposed: swiping the app away disposes that widget,
/// and the watcher has to keep running.
Future<void> stopCallWatch() async {
  try {
    await _alertChannel.invokeMethod<void>('stop');
  } catch (e) {
    debugPrint('stop call watch: $e');
  }
}

/// Polls for customer calls while the app is open, and asks Android to keep
/// watching after the app leaves the recent-apps list.
class CallAlertController extends ChangeNotifier with WidgetsBindingObserver {
  CallAlertController({
    required this.api,
    required this.token,
    required this.myRole,
    required this.onSessionEnded,
  });

  final StaffApi api;
  final String token;
  final String myRole;
  final VoidCallback onSessionEnded;

  late final FloorApi _floor = FloorApi(api, token);

  Timer? _timer;
  bool _polling = false;
  bool _started = false;
  bool _disposed = false;
  bool _overlayVisible = false;
  bool _askedOverlay = false;
  String? _currentOverlayId;
  final Set<String> _closedByHand = {};

  List<CallRequest> activeCalls = const [];
  List<CallRequest> openCalls = const [];
  List<CallRequest> alerts = const [];

  Future<void> start() async {
    if (_started) return;
    _started = true;
    WidgetsBinding.instance.addObserver(this);
    _alertChannel.setMethodCallHandler(_onAlertAction);
    await _preparePhone();
    try {
      await _alertChannel.invokeMethod<void>('watch', {
        'token': token,
        'origin': api.origin,
      });
    } catch (e) {
      debugPrint('start call watch: $e');
    }
    _timer = Timer.periodic(const Duration(seconds: 8), (_) => poll());
    unawaited(poll());
  }

  Future<void> _preparePhone() async {
    try {
      final permission = await FlutterForegroundTask.checkNotificationPermission();
      if (permission != NotificationPermission.granted) {
        await FlutterForegroundTask.requestNotificationPermission();
      }
      if (!await FlutterForegroundTask.isIgnoringBatteryOptimizations) {
        await FlutterForegroundTask.requestIgnoreBatteryOptimization();
      }
    } catch (e) {
      debugPrint('duty permission: $e');
    }
  }

  Future<void> poll() async {
    if (_polling || _disposed) return;
    _polling = true;
    try {
      final all = await _floor.calls();
      if (_disposed) return;
      activeCalls = all;
      openCalls = all.where((c) => c.status == 'open').toList();
      _closedByHand.removeWhere((id) => !all.any((c) => c.id == id));
      alerts = all.where((c) => c.alert && !_closedByHand.contains(c.id)).toList();
      await _applyOverlay();
      notifyListeners();
    } on StaffApiException catch (e) {
      if (e.message == 'Sign in again.' && !_disposed) onSessionEnded();
      debugPrint('call poll: ${e.message}');
    } catch (e) {
      debugPrint('call poll failed: $e');
    } finally {
      _polling = false;
    }
  }

  Future<void> _applyOverlay() async {
    if (alerts.isEmpty) {
      await _closeOverlay();
      return;
    }
    final call = alerts.first;
    if (_overlayVisible && _currentOverlayId == call.id) return;
    _currentOverlayId = call.id;
    await _showOverlay(call, alerts.length - 1);
  }

  Future<void> _showOverlay(CallRequest call, int extraCount) async {
    try {
      final data = {
        'id': call.id,
        'table': call.table,
        'label': call.label,
        'note': call.note,
        'more': extraCount,
      };
      if (_overlayVisible) {
        await _alertChannel.invokeMethod<void>('show', data);
        return;
      }
      if (!await _overlayAllowed()) return;
      await _alertChannel.invokeMethod<void>('show', data);
      _overlayVisible = true;
    } catch (e) {
      debugPrint('show overlay: $e');
    }
  }

  Future<void> _closeOverlay() async {
    if (!_overlayVisible) return;
    _overlayVisible = false;
    _currentOverlayId = null;
    try {
      await _alertChannel.invokeMethod<void>('close');
    } catch (e) {
      debugPrint('close overlay: $e');
    }
  }

  Future<void> _silence(String id) async {
    if (id.isEmpty) return;
    try {
      await _alertChannel.invokeMethod<void>('silence', {'id': id});
    } catch (e) {
      debugPrint('silence call: $e');
    }
  }

  Future<bool> _overlayAllowed() async {
    try {
      final allowed = await _alertChannel.invokeMethod<bool>('allowed');
      if (allowed == true) return true;
      if (!_askedOverlay) {
        _askedOverlay = true;
        await _alertChannel.invokeMethod<void>('request');
      }
    } catch (e) {
      debugPrint('overlay permission: $e');
    }
    return false;
  }

  Future<void> _onAlertAction(MethodCall call) async {
    if (call.method != 'action') return;
    final data = call.arguments;
    if (data is! Map) return;
    final action = data['action']?.toString();
    final id = data['id']?.toString() ?? '';
    if (action == 'sessionEnded') {
      if (!_disposed) onSessionEnded();
      return;
    }
    _overlayVisible = false;
    _currentOverlayId = null;
    final match = activeCalls.where((item) => item.id == id).firstOrNull;
    if (match == null) return;
    if (action == 'accept') {
      await accept(match, fromOverlay: true);
    } else if (action == 'close') {
      close(match);
    }
  }

  /// Waiter taps Accept. Answers the call for everyone (all phones stop).
  Future<void> accept(CallRequest call, {bool fromOverlay = false}) async {
    _closedByHand.add(call.id);
    alerts = alerts.where((c) => c.id != call.id).toList();
    if (!fromOverlay) {
      await _silence(call.id);
      await _closeOverlay();
    }
    notifyListeners();
    try {
      await _floor.setCall(call.id, 'acknowledged');
    } on StaffApiException catch (e) {
      debugPrint('accept failed: ${e.message}');
    }
    unawaited(poll());
  }

  /// Waiter taps Close. Silences this phone only; others can still answer.
  void close(CallRequest call) {
    _closedByHand.add(call.id);
    alerts = alerts.where((c) => c.id != call.id).toList();
    unawaited(_silence(call.id));
    unawaited(_closeOverlay());
    notifyListeners();
  }

  Future<void> resolve(CallRequest call) async {
    try {
      await _floor.setCall(call.id, 'resolved');
    } on StaffApiException catch (e) {
      debugPrint('resolve failed: ${e.message}');
    }
    unawaited(poll());
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) unawaited(poll());
  }

  @override
  void dispose() {
    _disposed = true;
    _timer?.cancel();
    _alertChannel.setMethodCallHandler(null);
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }
}
