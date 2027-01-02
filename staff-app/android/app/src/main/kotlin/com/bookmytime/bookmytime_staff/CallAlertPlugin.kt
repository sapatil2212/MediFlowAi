package com.bookmytime.bookmytime_staff

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import io.flutter.embedding.engine.plugins.FlutterPlugin
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel

/// Starts the native call watcher and receives Accept / Close taps.
class CallAlertPlugin : FlutterPlugin, MethodChannel.MethodCallHandler {
    private lateinit var channel: MethodChannel
    private lateinit var context: Context

    override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        context = binding.applicationContext
        channel = MethodChannel(binding.binaryMessenger, CHANNEL)
        channel.setMethodCallHandler(this)
        instance = this
    }

    override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        channel.setMethodCallHandler(null)
        if (instance === this) instance = null
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "show" -> {
                val intent = Intent(context, CallAlertService::class.java).apply {
                    action = CallAlertService.ACTION_SHOW
                    putExtra(CallAlertService.EXTRA_ID, call.argument<String>("id") ?: "")
                    putExtra(CallAlertService.EXTRA_TABLE, call.argument<String>("table") ?: "Table")
                    putExtra(CallAlertService.EXTRA_LABEL, call.argument<String>("label") ?: "Calling the waiter")
                    putExtra(CallAlertService.EXTRA_NOTE, call.argument<String>("note") ?: "")
                    putExtra(CallAlertService.EXTRA_MORE, call.argument<Int>("more") ?: 0)
                }
                context.startService(intent)
                result.success(true)
            }
            "close" -> {
                context.startService(
                    Intent(context, CallAlertService::class.java).setAction(CallAlertService.ACTION_HIDE),
                )
                result.success(true)
            }
            "silence" -> {
                val intent = Intent(context, CallAlertService::class.java).apply {
                    action = CallAlertService.ACTION_SILENCE
                    putExtra(CallAlertService.EXTRA_ID, call.argument<String>("id") ?: "")
                }
                context.startService(intent)
                result.success(true)
            }
            "watch" -> {
                val intent = Intent(context, CallAlertService::class.java).apply {
                    action = CallAlertService.ACTION_WATCH
                    putExtra(CallAlertService.EXTRA_TOKEN, call.argument<String>("token") ?: "")
                    putExtra(CallAlertService.EXTRA_ORIGIN, call.argument<String>("origin") ?: "")
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
                result.success(true)
            }
            "stop" -> {
                context.startService(
                    Intent(context, CallAlertService::class.java).setAction(CallAlertService.ACTION_STOP),
                )
                result.success(true)
            }
            "allowed" -> result.success(canDraw())
            "request" -> {
                val intent = Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:${context.packageName}"),
                ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(intent)
                result.success(true)
            }
            else -> result.notImplemented()
        }
    }

    fun emit(action: String, id: String) {
        if (!this::channel.isInitialized) return
        try {
            channel.invokeMethod("action", mapOf("action" to action, "id" to id))
        } catch (_: Exception) {
        }
    }

    private fun canDraw(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Settings.canDrawOverlays(context)
        } else {
            true
        }
    }

    companion object {
        const val CHANNEL = "bookmytime.staff/call_alert"
        var instance: CallAlertPlugin? = null
    }
}
