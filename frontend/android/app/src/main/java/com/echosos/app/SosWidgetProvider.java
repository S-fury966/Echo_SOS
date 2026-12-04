package com.echosos.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.RemoteViews;

/**
 * Home-screen widget with a one-tap SOS button. Tapping it opens MainActivity
 * with an ACTION_VIEW intent for the URI echosos://sos (via an immutable
 * PendingIntent). MainActivity's matching intent-filter + launchMode singleTask
 * means a running app receives it (onNewIntent -> Capacitor appUrlOpen), and a
 * cold start receives it as the launch URL. The web app sees nothing of this.
 */
public class SosWidgetProvider extends AppWidgetProvider {

    private static final String SOS_URI = "echosos://sos";

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_sos);
            PendingIntent pendingIntent = buildSosPendingIntent(context);
            // Tap target: the SOS circle, and the whole widget as a fallback.
            views.setOnClickPendingIntent(R.id.widget_sos_button, pendingIntent);
            views.setOnClickPendingIntent(R.id.widget_root, pendingIntent);
            appWidgetManager.updateAppWidget(appWidgetId, views);
        }
    }

    private PendingIntent buildSosPendingIntent(Context context) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(SOS_URI));
        intent.setClass(context, MainActivity.class);
        intent.addCategory(Intent.CATEGORY_DEFAULT);
        intent.addCategory(Intent.CATEGORY_BROWSABLE);
        // singleTask activity: reuse the running task and deliver via onNewIntent.
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);

        // FLAG_IMMUTABLE is required (and the intent needs no mutation).
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getActivity(context, 0, intent, flags);
    }
}
