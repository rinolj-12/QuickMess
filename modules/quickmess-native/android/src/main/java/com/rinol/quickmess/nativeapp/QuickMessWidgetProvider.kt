package com.rinol.quickmess.nativeapp

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews

internal object QuickMessWidgetState {
  private const val PREFS_NAME = "quickmess_widget_state_v1"
  private const val KEY_DAILY_ALLOWANCE = "dailyAllowanceText"
  private const val KEY_WALLET_BALANCE = "walletBalanceText"
  private const val KEY_SLOT_STATUS = "slotStatusText"
  private const val KEY_UPDATED_AT = "updatedAtText"

  data class Snapshot(
    val dailyAllowanceText: String,
    val walletBalanceText: String,
    val slotStatusText: String,
    val updatedAtText: String,
  )

  fun save(
    context: Context,
    dailyAllowanceText: String,
    walletBalanceText: String,
    slotStatusText: String,
    updatedAtText: String,
  ) {
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
      .putString(KEY_DAILY_ALLOWANCE, dailyAllowanceText)
      .putString(KEY_WALLET_BALANCE, walletBalanceText)
      .putString(KEY_SLOT_STATUS, slotStatusText)
      .putString(KEY_UPDATED_AT, updatedAtText)
      .apply()
  }

  fun load(context: Context): Snapshot {
    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    return Snapshot(
      dailyAllowanceText = prefs.getString(KEY_DAILY_ALLOWANCE, "Tap to sync") ?: "Tap to sync",
      walletBalanceText = prefs.getString(KEY_WALLET_BALANCE, "Bal: —") ?: "Bal: —",
      slotStatusText = prefs.getString(KEY_SLOT_STATUS, "Ready") ?: "Ready",
      updatedAtText = prefs.getString(KEY_UPDATED_AT, "Open app") ?: "Open app",
    )
  }

  fun refreshAllWidgets(context: Context) {
    try {
      val manager = AppWidgetManager.getInstance(context)
      val component = ComponentName(context, QuickMessWidgetProvider::class.java)
      val ids = manager.getAppWidgetIds(component)
      if (ids.isEmpty()) return

      val updateIntent = Intent(context, QuickMessWidgetProvider::class.java).apply {
        action = AppWidgetManager.ACTION_APPWIDGET_UPDATE
        putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids)
      }
      context.sendBroadcast(updateIntent)
    } catch (_: Throwable) {
      // Safe no-op if launcher/AppWidgetManager unavailable
    }
  }
}

class QuickMessWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray,
  ) {
    val state = QuickMessWidgetState.load(context)
    for (widgetId in appWidgetIds) {
      try {
        val views = RemoteViews(context.packageName, R.layout.widget_quickmess)
        views.setTextViewText(R.id.widget_daily_allowance, state.dailyAllowanceText)
        views.setTextViewText(R.id.widget_wallet_balance, state.walletBalanceText)
        views.setTextViewText(R.id.widget_slot_status, state.slotStatusText)
        views.setTextViewText(R.id.widget_updated_at, state.updatedAtText)

        views.setOnClickPendingIntent(
          R.id.widget_root,
          buildDeepLinkPendingIntent(context, 41301, "quickmess://home"),
        )
        views.setOnClickPendingIntent(
          R.id.widget_btn_qr,
          buildDeepLinkPendingIntent(context, 41302, "quickmess://history?openLatestQr=1"),
        )
        views.setOnClickPendingIntent(
          R.id.widget_btn_menu,
          buildDeepLinkPendingIntent(context, 41303, "quickmess://home"),
        )

        appWidgetManager.updateAppWidget(widgetId, views)
      } catch (_: Throwable) {
        // Never crash launcher widget host
      }
    }
  }

  private fun buildDeepLinkPendingIntent(
    context: Context,
    requestCode: Int,
    uriString: String,
  ): PendingIntent {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(uriString)).apply {
      setPackage(context.packageName)
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    return PendingIntent.getActivity(
      context,
      requestCode,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }
}
