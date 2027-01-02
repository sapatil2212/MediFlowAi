package com.bookmytime.bookmytime_staff

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.ServiceInfo
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.min

/**
 * Watches for waiter calls even after the app is swiped out of recents, and
 * draws the alert as a centered card. The card is only as large as its
 * content so it cannot steal touches from the rest of the screen.
 */
class CallAlertService : Service() {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "call-alert-poll").apply { isDaemon = true }
    }
    private val polling = AtomicBoolean(false)
    private val stateLock = Any()
    private val dismissed = mutableSetOf<String>()

    private var windowManager: WindowManager? = null
    private var card: LinearLayout? = null
    private var player: MediaPlayer? = null
    private var vibrator: Vibrator? = null
    private var previousAlarmVolume: Int? = null
    private var shownId: String? = null
    private var watching = false
    private var inForeground = false
    private var authToken = ""
    private var apiOrigin = DEFAULT_ORIGIN

    private val pollLoop = object : Runnable {
        override fun run() {
            if (!watching) return
            io.execute { pollOnce() }
            mainHandler.postDelayed(this, POLL_MS)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action
        if (action.isNullOrEmpty()) {
            resumeFromPrefs()
            return START_STICKY
        }
        when (action) {
            ACTION_WATCH -> startWatch(intent)
            ACTION_STOP -> stopWatch()
            ACTION_HIDE -> hideCard(endIfIdle = true)
            ACTION_SILENCE -> silence(intent.getStringExtra(EXTRA_ID).orEmpty())
            else -> show(intent)
        }
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Swiping the app out of recents must not stop this watcher.
    }

    private fun startWatch(intent: Intent) {
        ensureForeground()
        val token = intent.getStringExtra(EXTRA_TOKEN).orEmpty().ifBlank { readPrefsToken() }
        val origin = cleanOrigin(intent.getStringExtra(EXTRA_ORIGIN) ?: readPrefsOrigin())
        if (token.isBlank()) {
            stopWatch()
            return
        }
        beginWatch(token, origin)
    }

    private fun resumeFromPrefs() {
        val token = readPrefsToken()
        if (token.isBlank()) {
            stopSelf()
            return
        }
        ensureForeground()
        beginWatch(token, cleanOrigin(readPrefsOrigin()))
    }

    private fun beginWatch(token: String, origin: String) {
        synchronized(stateLock) {
            authToken = token
            apiOrigin = origin
        }
        prefs().edit().putString(KEY_TOKEN, token).putString(KEY_ORIGIN, origin).apply()
        loadDismissed()
        watching = true
        mainHandler.removeCallbacks(pollLoop)
        mainHandler.post(pollLoop)
    }

    private fun stopWatch() {
        watching = false
        mainHandler.removeCallbacks(pollLoop)
        synchronized(stateLock) {
            authToken = ""
            dismissed.clear()
        }
        prefs().edit().remove(KEY_TOKEN).remove(KEY_ORIGIN).remove(KEY_DISMISSED).commit()
        hideCard(endIfIdle = false)
        if (inForeground) {
            @Suppress("DEPRECATION")
            stopForeground(true)
            inForeground = false
        }
        stopSelf()
    }

    private fun ensureForeground() {
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "BookMyTime Staff",
                NotificationManager.IMPORTANCE_LOW,
            )
            channel.description = "Keeps customer call alerts working after the app is closed."
            channel.setSound(null, null)
            manager?.createNotificationChannel(channel)
        }
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("BookMyTime Staff on duty")
            .setContentText("Watching for customer calls")
            .setSmallIcon(R.drawable.ic_duty)
            .setContentIntent(open)
            .setOngoing(true)
            .setSilent(true)
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
        inForeground = true
    }

    private fun pollOnce() {
        if (!watching || !polling.compareAndSet(false, true)) return
        val wake = acquirePollLock()
        try {
            val token: String
            val origin: String
            synchronized(stateLock) {
                token = authToken
                origin = apiOrigin
            }
            if (token.isBlank()) return
            val conn = open("$origin/api/staff/restaurant/calls", token)
            conn.requestMethod = "GET"
            val code = conn.responseCode
            if (code == 401) {
                conn.disconnect()
                mainHandler.post {
                    CallAlertPlugin.instance?.emit("sessionEnded", "")
                    stopWatch()
                }
                return
            }
            if (code != 200) {
                conn.disconnect()
                return
            }
            val text = conn.inputStream.bufferedReader().use { it.readText() }
            conn.disconnect()
            val requests = JSONObject(text).optJSONArray("requests") ?: return
            val seen = mutableSetOf<String>()
            var chosen: JSONObject? = null
            var extra = 0
            val silenced = synchronized(stateLock) { dismissed.toSet() }
            for (i in 0 until requests.length()) {
                val row = requests.optJSONObject(i) ?: continue
                val id = row.optString("id")
                if (id.isNotEmpty()) seen.add(id)
                if (row.optBoolean("alert") && id.isNotEmpty() && id !in silenced) {
                    if (chosen == null) chosen = row else extra += 1
                }
            }
            synchronized(stateLock) { dismissed.retainAll(seen) }
            persistDismissed()
            val showRow = chosen
            mainHandler.post {
                if (!watching) return@post
                if (showRow == null) hideCard(endIfIdle = false)
                else present(showRow, extra)
            }
        } catch (error: Exception) {
            Log.w(TAG, "call poll failed: ${error.message}")
        } finally {
            polling.set(false)
            if (wake?.isHeld == true) wake.release()
        }
    }

    private fun present(row: JSONObject, extra: Int) {
        val id = row.optString("id")
        if (id.isEmpty() || synchronized(stateLock) { id in dismissed }) return
        val table = row.optString("table", "Table").ifBlank { "Table" }
        val note = row.optString("note")
        showCard(table, labelFor(row.optString("type")), note, extra, id)
    }

    private fun acknowledge(id: String) {
        io.execute {
            try {
                val token: String
                val origin: String
                synchronized(stateLock) {
                    token = authToken
                    origin = apiOrigin
                }
                if (token.isBlank()) return@execute
                val conn = open("$origin/api/staff/restaurant/calls", token)
                conn.requestMethod = "POST"
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                val body = JSONObject().put("id", id).put("status", "acknowledged").toString()
                conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                val code = conn.responseCode
                conn.disconnect()
                if (code == 401) {
                    mainHandler.post {
                        CallAlertPlugin.instance?.emit("sessionEnded", "")
                        stopWatch()
                    }
                }
            } catch (error: Exception) {
                Log.w(TAG, "accept failed: ${error.message}")
            }
        }
    }

    private fun open(url: String, token: String): HttpURLConnection {
        val conn = (URL(url).openConnection() as HttpURLConnection)
        conn.connectTimeout = 12_000
        conn.readTimeout = 12_000
        conn.instanceFollowRedirects = false
        conn.setRequestProperty("Authorization", "Bearer $token")
        conn.setRequestProperty("Accept", "application/json")
        return conn
    }

    private fun show(intent: Intent?) {
        val table = intent?.getStringExtra(EXTRA_TABLE) ?: "Table"
        val label = intent?.getStringExtra(EXTRA_LABEL) ?: "Calling the waiter"
        val note = intent?.getStringExtra(EXTRA_NOTE) ?: ""
        val more = intent?.getIntExtra(EXTRA_MORE, 0) ?: 0
        val id = intent?.getStringExtra(EXTRA_ID) ?: ""
        if (id.isNotEmpty() && synchronized(stateLock) { id in dismissed }) return
        showCard(table, label, note, more, id)
    }

    private fun showCard(table: String, label: String, note: String, more: Int, id: String) {
        if (card != null && shownId == id) return
        if (card != null) {
            removeCard()
        }
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
        val root = buildCard(table, label, note, more, id)
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }
        val width = (resources.displayMetrics.widthPixels - dp(40)).coerceAtMost(dp(420))
        val params = WindowManager.LayoutParams(
            width,
            WindowManager.LayoutParams.WRAP_CONTENT,
            type,
            WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
            PixelFormat.TRANSLUCENT,
        )
        params.gravity = Gravity.CENTER
        try {
            windowManager?.addView(root, params)
        } catch (error: Exception) {
            Log.w(TAG, "overlay not shown: ${error.message}")
            return
        }
        card = root
        shownId = id
        if (player?.isPlaying != true) startAlarm()
    }

    private fun buildCard(table: String, label: String, note: String, more: Int, id: String): LinearLayout {
        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(24), dp(28), dp(24), dp(20))
            background = GradientDrawable().apply {
                setColor(Color.WHITE)
                cornerRadius = dp(28).toFloat()
            }
            elevation = dp(12).toFloat()
        }
        panel.addView(AlertBadge(this), LinearLayout.LayoutParams(dp(72), dp(72)).apply {
            gravity = Gravity.CENTER_HORIZONTAL
        })
        panel.addView(text(label.uppercase(), 12f, "#6B678F", bold = true).apply {
            setPadding(0, dp(16), 0, 0)
            letterSpacing = 0.12f
        })
        panel.addView(text(table, 34f, "#1A1647", bold = true).apply {
            setPadding(0, dp(4), 0, 0)
        })
        if (note.isNotBlank()) {
            panel.addView(text(note, 15f, "#1A1647", bold = false).apply {
                setPadding(0, dp(10), 0, 0)
            })
        }
        if (more > 0) {
            panel.addView(text("+$more more waiting", 13f, "#E5484D", bold = true).apply {
                setPadding(0, dp(8), 0, 0)
            })
        }
        panel.addView(actionButton("Accept", filled = true) {
            onAccept(id)
        }.apply {
            (layoutParams as LinearLayout.LayoutParams).topMargin = dp(22)
        })
        panel.addView(actionButton("Close", filled = false) {
            onClose(id)
        })
        panel.tag = id
        return panel
    }

    private fun onAccept(id: String) {
        rememberDismissed(id)
        hideCard(endIfIdle = false)
        CallAlertPlugin.instance?.emit("accept", id)
        acknowledge(id)
    }

    private fun onClose(id: String) {
        rememberDismissed(id)
        hideCard(endIfIdle = !watching)
        CallAlertPlugin.instance?.emit("close", id)
    }

    private fun silence(id: String) {
        if (id.isNotEmpty()) rememberDismissed(id)
        if (id.isEmpty() || shownId == id) hideCard(endIfIdle = !watching)
    }

    private fun text(value: String, size: Float, color: String, bold: Boolean) = TextView(this).apply {
        text = value
        setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
        setTextColor(Color.parseColor(color))
        gravity = Gravity.CENTER
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
        )
        if (bold) setTypeface(typeface, Typeface.BOLD)
    }

    private fun actionButton(label: String, filled: Boolean, onClick: () -> Unit) = TextView(this).apply {
        text = label
        gravity = Gravity.CENTER
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
        setTypeface(typeface, Typeface.BOLD)
        val fill = if (filled) Color.parseColor("#E5484D") else Color.WHITE
        val ink = if (filled) Color.WHITE else Color.parseColor("#E5484D")
        setTextColor(ink)
        background = GradientDrawable().apply {
            setColor(fill)
            cornerRadius = dp(14).toFloat()
            if (!filled) setStroke(dp(1.5f), Color.parseColor("#E5484D"))
        }
        val selectable = TypedValue()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
            theme.resolveAttribute(android.R.attr.selectableItemBackground, selectable, true)
        ) {
            foreground = resources.getDrawable(selectable.resourceId, theme)
        }
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            dp(48),
        ).apply { topMargin = dp(10) }
        isClickable = true
        isFocusable = true
        setOnClickListener { onClick() }
    }

    private fun startAlarm() {
        stopAlarm()
        val audio = getSystemService(AUDIO_SERVICE) as AudioManager
        val current = audio.getStreamVolume(AudioManager.STREAM_ALARM)
        if (current == 0) {
            previousAlarmVolume = 0
            audio.setStreamVolume(
                AudioManager.STREAM_ALARM,
                (audio.getStreamMaxVolume(AudioManager.STREAM_ALARM) / 2).coerceAtLeast(1),
                0,
            )
        }
        val player = MediaPlayer()
        player.setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build(),
        )
        val afd = resources.openRawResourceFd(R.raw.call_alarm)
        player.setDataSource(afd.fileDescriptor, afd.startOffset, afd.length)
        afd.close()
        player.isLooping = true
        player.prepare()
        player.start()
        this.player = player

        vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            (getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            getSystemService(VIBRATOR_SERVICE) as Vibrator
        }
        val pattern = longArrayOf(0, 500, 700)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            vibrator?.vibrate(VibrationEffect.createWaveform(pattern, 0))
        } else {
            @Suppress("DEPRECATION")
            vibrator?.vibrate(pattern, 0)
        }
    }

    private fun stopAlarm() {
        player?.run {
            try {
                stop()
            } catch (_: Exception) {
            }
            release()
        }
        player = null
        vibrator?.cancel()
        vibrator = null
        previousAlarmVolume?.let { volume ->
            val audio = getSystemService(AUDIO_SERVICE) as AudioManager
            audio.setStreamVolume(AudioManager.STREAM_ALARM, volume, 0)
        }
        previousAlarmVolume = null
    }

    private fun hideCard(endIfIdle: Boolean) {
        stopAlarm()
        removeCard()
        if (endIfIdle && !watching) stopSelf()
    }

    private fun removeCard() {
        card?.let {
            try {
                windowManager?.removeView(it)
            } catch (_: Exception) {
            }
        }
        card = null
        shownId = null
    }

    private fun rememberDismissed(id: String) {
        synchronized(stateLock) { dismissed.add(id) }
        persistDismissed()
    }

    private fun persistDismissed() {
        val copy = synchronized(stateLock) { dismissed.toSet() }
        prefs().edit().putStringSet(KEY_DISMISSED, copy).apply()
    }

    private fun loadDismissed() {
        val saved = prefs().getStringSet(KEY_DISMISSED, emptySet()) ?: emptySet()
        synchronized(stateLock) {
            dismissed.clear()
            dismissed.addAll(saved)
        }
    }

    private fun readPrefsToken(): String = prefs().getString(KEY_TOKEN, "").orEmpty()

    private fun readPrefsOrigin(): String = prefs().getString(KEY_ORIGIN, DEFAULT_ORIGIN).orEmpty()

    private fun prefs(): SharedPreferences = getSharedPreferences(PREFS, MODE_PRIVATE)

    private fun acquirePollLock(): PowerManager.WakeLock? {
        return try {
            val power = getSystemService(POWER_SERVICE) as PowerManager
            power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "bookmytime:call-poll").apply {
                setReferenceCounted(false)
                acquire(12_000L)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun dp(value: Float): Int = (value * resources.displayMetrics.density).toInt()

    override fun onDestroy() {
        watching = false
        mainHandler.removeCallbacks(pollLoop)
        stopAlarm()
        removeCard()
        super.onDestroy()
    }

    /** Red circle with a white exclamation mark. Drawn in code so the card needs no extra asset. */
    private class AlertBadge(context: Context) : View(context) {
        private val red = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#E5484D") }
        private val white = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }

        override fun onDraw(canvas: Canvas) {
            val cx = width / 2f
            val cy = height / 2f
            val radius = min(width, height) / 2f
            canvas.drawCircle(cx, cy, radius, red)
            val stem = radius * 0.16f
            canvas.drawRoundRect(
                cx - stem / 2f,
                cy - radius * 0.42f,
                cx + stem / 2f,
                cy + radius * 0.08f,
                stem,
                stem,
                white,
            )
            canvas.drawCircle(cx, cy + radius * 0.38f, stem * 0.72f, white)
        }
    }

    companion object {
        private const val TAG = "CallAlert"
        private const val PREFS = "call_alert"
        private const val KEY_TOKEN = "token"
        private const val KEY_ORIGIN = "origin"
        private const val KEY_DISMISSED = "dismissed"
        private const val CHANNEL_ID = "waiter_duty_v1"
        private const val NOTIFICATION_ID = 7101
        private const val POLL_MS = 8_000L
        private const val DEFAULT_ORIGIN = "https://bookmytime.tech"

        const val ACTION_SHOW = "show"
        const val ACTION_HIDE = "hide"
        const val ACTION_SILENCE = "silence"
        const val ACTION_WATCH = "watch"
        const val ACTION_STOP = "stop"
        const val EXTRA_ID = "id"
        const val EXTRA_TABLE = "table"
        const val EXTRA_LABEL = "label"
        const val EXTRA_NOTE = "note"
        const val EXTRA_MORE = "more"
        const val EXTRA_TOKEN = "token"
        const val EXTRA_ORIGIN = "origin"

        private fun cleanOrigin(raw: String?): String {
            val value = raw?.trim()?.trimEnd('/') ?: ""
            return if (value.startsWith("https://")) value else DEFAULT_ORIGIN
        }

        private fun labelFor(type: String) = when (type) {
            "waiter" -> "Calling the waiter"
            "bill" -> "Asking for the bill"
            "water" -> "Needs water"
            "cleaning" -> "Table cleaning"
            else -> "Needs help"
        }
    }
}
