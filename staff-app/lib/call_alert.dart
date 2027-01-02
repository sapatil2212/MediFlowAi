import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:flutter_overlay_window/flutter_overlay_window.dart';

import 'floor.dart';
import 'staff_api.dart';

/// Runs inside the foreground service. It only ticks so Android keeps the app
/// process alive while the screen is locked.
@pragma('vm:entry-point')
void waiterServiceCallback() {
  FlutterForegroundTask.setTaskHandler(_TickHandler());
}

class _TickHandler extends TaskHandler {
  @override
  Future<void> onStart(DateTime timestamp, TaskStarter starter) async {}

  @override
  void onRepeatEvent(DateTime timestamp) {
    FlutterForegroundTask.sendDataToMain({
      'tick': timestamp.millisecondsSinceEpoch,
    });
  }

  @override
  Future<void> onDestroy(DateTime timestamp, bool isTimeout) async {}
}

/// Polls for customer calls and shows the overlay pop-up when one arrives.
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
  StreamSubscription<dynamic>? _overlaySub;
  bool _polling = false;
  bool _started = false;
  bool _disposed = false;
  bool _overlayVisible = false;
  String? _currentOverlayId;
  final Set<String> _closedByHand = {};

  List<CallRequest> activeCalls = const [];
  List<CallRequest> openCalls = const [];
  List<CallRequest> alerts = const [];

  Future<void> start() async {
    if (_started) return;
    _started = true;
    WidgetsBinding.instance.addObserver(this);
    _overlaySub = FlutterOverlayWindow.overlayListener.listen(_onOverlayMessage);
    await _startService();
    FlutterForegroundTask.addTaskDataCallback(_onServiceTick);
    _timer = Timer.periodic(const Duration(seconds: 3), (_) => poll());
    await _requestOverlayPermission();
    unawaited(poll());
  }

  Future<void> _requestOverlayPermission() async {
    try {
      if (!await FlutterOverlayWindow.isPermissionGranted()) {
        await FlutterOverlayWindow.requestPermission();
      }
    } catch (e) {
      debugPrint('overlay permission: $e');
    }
  }

  Future<void> _startService() async {
    try {
      final permission = await FlutterForegroundTask.checkNotificationPermission();
      if (permission != NotificationPermission.granted) {
        await FlutterForegroundTask.requestNotificationPermission();
      }
      if (!await FlutterForegroundTask.isIgnoringBatteryOptimizations) {
        await FlutterForegroundTask.requestIgnoreBatteryOptimization();
      }
      FlutterForegroundTask.init(
        androidNotificationOptions: AndroidNotificationOptions(
          channelId: 'waiter_service_v2',
          channelName: 'BookMyTime Staff',
          channelDescription:
              'Keeps customer call alerts working while the phone is locked.',
          channelImportance: NotificationChannelImportance.LOW,
          priority: NotificationPriority.LOW,
        ),
        iosNotificationOptions: const IOSNotificationOptions(),
        foregroundTaskOptions: ForegroundTaskOptions(
          eventAction: ForegroundTaskEventAction.repeat(4000),
          allowWakeLock: true,
          allowWifiLock: true,
        ),
      );
      if (!await FlutterForegroundTask.isRunningService) {
        await FlutterForegroundTask.startService(
          notificationTitle: 'BookMyTime Staff on duty',
          notificationText: 'Watching for customer calls…',
          callback: waiterServiceCallback,
        );
      }
    } catch (e) {
      debugPrint('foreground service: $e');
    }
  }

  void _onServiceTick(Object data) => unawaited(poll());

  Future<void> poll() async {
    if (_polling || _disposed) return;
    _polling = true;
    try {
      final all = await _floor.calls();
      if (_disposed) return;
      activeCalls = all;
      openCalls = all.where((c) => c.status == 'open').toList();
      _closedByHand.removeWhere((id) => !all.any((c) => c.id == id));
      alerts = all
          .where((c) => c.alert && !_closedByHand.contains(c.id))
          .toList();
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
    // Already showing this call — just update the badge count if needed.
    if (_overlayVisible && _currentOverlayId == call.id) return;
    // Show/update overlay.
    _currentOverlayId = call.id;
    await _showOverlay(call, alerts.length - 1);
  }

  Future<void> _showOverlay(CallRequest call, int extraCount) async {
    try {
      final data = {
        'id': call.id,
        'table': call.table,
        'type': call.type,
        'note': call.note,
        'more': extraCount,
      };
      if (_overlayVisible) {
        // Update the existing overlay with new call data.
        await FlutterOverlayWindow.shareData(data);
        return;
      }
      if (!await FlutterOverlayWindow.isPermissionGranted()) return;
      await FlutterOverlayWindow.showOverlay(
        height: WindowSize.fullCover,
        width: WindowSize.matchParent,
        alignment: OverlayAlignment.center,
        flag: OverlayFlag.defaultFlag,
        overlayTitle: '${call.table} is calling',
        overlayContent: call.label,
        enableDrag: false,
      );
      _overlayVisible = true;
      // Send data after a brief delay so the overlay engine is ready.
      await Future<void>.delayed(const Duration(milliseconds: 400));
      await FlutterOverlayWindow.shareData(data);
    } catch (e) {
      debugPrint('show overlay: $e');
    }
  }

  Future<void> _closeOverlay() async {
    if (!_overlayVisible) return;
    _overlayVisible = false;
    _currentOverlayId = null;
    try {
      if (await FlutterOverlayWindow.isActive()) {
        await FlutterOverlayWindow.closeOverlay();
      }
    } catch (e) {
      debugPrint('close overlay: $e');
    }
  }

  /// Message coming back from the overlay window.
  void _onOverlayMessage(dynamic message) {
    if (message is! Map) return;
    final action = message['action']?.toString();
    final id = message['id']?.toString() ?? '';
    if (action == 'accept') {
      _overlayVisible = false;
      _currentOverlayId = null;
      final call = activeCalls.where((c) => c.id == id).firstOrNull;
      if (call != null) unawaited(accept(call, fromOverlay: true));
    } else if (action == 'close') {
      _overlayVisible = false;
      _currentOverlayId = null;
      final call = activeCalls.where((c) => c.id == id).firstOrNull;
      if (call != null) close(call);
    }
  }

  /// Waiter taps Accept. Answers the call for everyone (all phones stop).
  Future<void> accept(CallRequest call, {bool fromOverlay = false}) async {
    _closedByHand.add(call.id);
    alerts = alerts.where((c) => c.id != call.id).toList();
    if (!fromOverlay) await _closeOverlay();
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
    _overlaySub?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    FlutterForegroundTask.removeTaskDataCallback(_onServiceTick);
    unawaited(_closeOverlay());
    unawaited(_stopService());
    super.dispose();
  }

  Future<void> _stopService() async {
    try {
      if (await FlutterForegroundTask.isRunningService) {
        await FlutterForegroundTask.stopService();
      }
    } catch (e) {
      debugPrint('stop service: $e');
    }
  }
}
