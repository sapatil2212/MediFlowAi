import 'dart:async';

import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:vibration/vibration.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import 'floor.dart';
import 'staff_api.dart';

const _channelId = 'waiter_calls_v1';
const _notificationId = 4101;

/// Runs inside the foreground service. It only ticks, so Android keeps the app
/// process (and its polling) alive while the phone is locked or in a pocket.
@pragma('vm:entry-point')
void waiterServiceCallback() {
  FlutterForegroundTask.setTaskHandler(_TickHandler());
}

class _TickHandler extends TaskHandler {
  @override
  Future<void> onStart(DateTime timestamp, TaskStarter starter) async {}

  @override
  void onRepeatEvent(DateTime timestamp) {
    FlutterForegroundTask.sendDataToMain({'tick': timestamp.millisecondsSinceEpoch});
  }

  @override
  Future<void> onDestroy(DateTime timestamp, bool isTimeout) async {}
}

/// Watches for customers calling the waiter. A call rings and shows a pop-up
/// until the waiter accepts it or closes it by hand.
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
  final AudioPlayer _player = AudioPlayer();
  final FlutterLocalNotificationsPlugin _notifications = FlutterLocalNotificationsPlugin();

  Timer? _timer;
  bool _polling = false;
  bool _ringing = false;
  bool _resumed = true;
  bool _started = false;
  bool _disposed = false;
  final Set<String> _closedByHand = {};

  List<CallRequest> activeCalls = const [];
  List<CallRequest> openCalls = const [];
  List<CallRequest> alerts = const [];
  bool get ringing => _ringing;

  Future<void> start() async {
    if (_started) return;
    _started = true;
    WidgetsBinding.instance.addObserver(this);
    await _initNotifications();
    await _startService();
    FlutterForegroundTask.addTaskDataCallback(_onServiceTick);
    _timer = Timer.periodic(const Duration(seconds: 3), (_) => poll());
    unawaited(poll());
  }

  Future<void> _initNotifications() async {
    try {
      await _notifications.initialize(
        settings: const InitializationSettings(
          android: AndroidInitializationSettings('@mipmap/ic_launcher'),
        ),
      );
      final android = _notifications
          .resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();
      await android?.requestNotificationsPermission();
      await android?.requestFullScreenIntentPermission();
    } catch (error) {
      debugPrint('notification setup failed: $error');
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
          channelId: 'waiter_service',
          channelName: 'Waiter alerts running',
          channelDescription: 'Keeps customer call alerts working while the phone is locked.',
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
          notificationTitle: 'BookMyTime Staff is on duty',
          notificationText: 'Customer calls will alert you here.',
          callback: waiterServiceCallback,
        );
      }
    } catch (error) {
      debugPrint('foreground service failed: $error');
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
      openCalls = all.where((call) => call.status == 'open').toList();
      final live = all.where((call) => call.alert).toList();
      // A call the waiter closed by hand stays quiet. If it was answered by
      // someone else, forget it so the set does not grow forever.
      _closedByHand.removeWhere((id) => !live.any((call) => call.id == id));
      alerts = live.where((call) => !_closedByHand.contains(call.id)).toList();
      _applyRinging();
      notifyListeners();
    } on StaffApiException catch (error) {
      if (error.message == 'Sign in again.' && !_disposed) onSessionEnded();
      debugPrint('call poll: ${error.message}');
    } catch (error) {
      debugPrint('call poll failed: $error');
    } finally {
      _polling = false;
    }
  }

  /// Waiter taps Accept. The call is answered for everyone, so every phone stops.
  Future<void> accept(CallRequest call) async {
    _closedByHand.add(call.id);
    alerts = alerts.where((item) => item.id != call.id).toList();
    _applyRinging();
    notifyListeners();
    try {
      await _floor.setCall(call.id, 'acknowledged');
    } on StaffApiException catch (error) {
      debugPrint('accept failed: ${error.message}');
    }
    unawaited(poll());
  }

  /// Waiter taps Close. This phone goes quiet; the call stays open for others.
  void close(CallRequest call) {
    _closedByHand.add(call.id);
    alerts = alerts.where((item) => item.id != call.id).toList();
    _applyRinging();
    notifyListeners();
  }

  Future<void> resolve(CallRequest call) async {
    try {
      await _floor.setCall(call.id, 'resolved');
    } on StaffApiException catch (error) {
      debugPrint('resolve failed: ${error.message}');
    }
    unawaited(poll());
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _resumed = state == AppLifecycleState.resumed;
    if (_resumed) unawaited(poll());
    _applyRinging();
  }

  void _applyRinging() {
    final shouldRing = alerts.isNotEmpty;
    if (!shouldRing) {
      if (_ringing) unawaited(_stopRinging());
      return;
    }
    if (!_ringing) {
      _ringing = true;
      unawaited(WakelockPlus.enable().catchError((_) {}));
    }
    unawaited(_syncOutput());
  }

  /// On screen the app rings and vibrates itself. Off screen the insistent
  /// notification does it, so the two never play together.
  Future<void> _syncOutput() async {
    try {
      if (_resumed) {
        if (await Vibration.hasVibrator()) {
          await Vibration.vibrate(pattern: [0, 700, 500, 700, 900], repeat: 0);
        }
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
        if (_player.state != PlayerState.playing) {
          await _player.play(AssetSource('call_alarm.wav'));
        }
      } else {
        await _player.pause();
        await Vibration.cancel();
      }
    } catch (error) {
      debugPrint('ring output failed: $error');
    }
    await _syncNotification();
  }

  Future<void> _stopRinging() async {
    _ringing = false;
    try {
      await _player.stop();
      await Vibration.cancel();
      await WakelockPlus.disable();
      await _notifications.cancel(id: _notificationId);
    } catch (error) {
      debugPrint('stop ringing failed: $error');
    }
  }
  /// With the app off-screen, a full-screen notification brings the pop-up up
  /// over the lock screen. On screen, the in-app pop-up does that instead.
  Future<void> _syncNotification() async {
    try {
      if (_resumed) {
        await _notifications.cancel(id: _notificationId);
        return;
      }
      final first = alerts.first;
      final more = alerts.length > 1 ? ' (+${alerts.length - 1} more)' : '';
      await _notifications.show(
        id: _notificationId,
        title: '${first.table} is calling the waiter$more',
        body: 'Tap to open and accept.',
        notificationDetails: NotificationDetails(
          android: AndroidNotificationDetails(
            _channelId,
            'Customer calls',
            channelDescription: 'Rings until a waiter accepts the call.',
            importance: Importance.max,
            priority: Priority.max,
            category: AndroidNotificationCategory.alarm,
            fullScreenIntent: true,
            ongoing: true,
            autoCancel: false,
            playSound: true,
            sound: const RawResourceAndroidNotificationSound('call_alarm'),
            audioAttributesUsage: AudioAttributesUsage.alarm,
            enableVibration: true,
            vibrationPattern: Int64List.fromList([0, 700, 500, 700, 900]),
            additionalFlags: Int32List.fromList([4]),
            onlyAlertOnce: false,
          ),
        ),
      );
    } catch (error) {
      debugPrint('call notification failed: $error');
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _timer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    FlutterForegroundTask.removeTaskDataCallback(_onServiceTick);
    unawaited(_stopRinging());
    unawaited(_player.dispose());
    unawaited(_stopService());
    super.dispose();
  }

  Future<void> _stopService() async {
    try {
      if (await FlutterForegroundTask.isRunningService) {
        await FlutterForegroundTask.stopService();
      }
    } catch (error) {
      debugPrint('stop service failed: $error');
    }
  }
}
