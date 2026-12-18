package app.sambandh.capture;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.RemoteViews;

import app.sambandh.MainActivity;
import app.sambandh.R;

/**
 * The home screen widget: a small card with a name, a phone and an about line. A home screen
 * cannot hold a text box, so a tap on a line opens the capture sheet over the home screen with
 * the keyboard on that line; the app itself is not opened. With nobody signed in, the card
 * opens the app instead.
 */
public class QuickCaptureWidget extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        RemoteViews views = views(context);
        for (int id : ids) manager.updateAppWidget(id, views);
    }

    /** Redraws every placed widget: the account or the number of waiting captures changed. */
    static void refresh(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager == null) return;
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, QuickCaptureWidget.class));
        if (ids.length > 0) manager.updateAppWidget(ids, views(context));
    }

    private static RemoteViews views(Context context) {
        CaptureStore store = new CaptureStore(context);
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_quick_capture);
        PendingIntent app = PendingIntent.getActivity(
            context, 0, new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), flags());

        if (store.activeAccount() == null) {
            views.setViewVisibility(R.id.widget_fields, View.GONE);
            views.setViewVisibility(R.id.widget_note, View.VISIBLE);
            views.setTextViewText(R.id.widget_note, context.getString(R.string.capture_widget_sign_in));
            views.setOnClickPendingIntent(R.id.widget_root, app);
            views.setOnClickPendingIntent(R.id.widget_note, app);
            return views;
        }

        views.setViewVisibility(R.id.widget_fields, View.VISIBLE);
        views.setOnClickPendingIntent(R.id.widget_root, sheet(context, QuickCaptureActivity.FOCUS_NAME));
        views.setOnClickPendingIntent(R.id.widget_name, sheet(context, QuickCaptureActivity.FOCUS_NAME));
        views.setOnClickPendingIntent(R.id.widget_phone, sheet(context, QuickCaptureActivity.FOCUS_PHONE));
        views.setOnClickPendingIntent(R.id.widget_about, sheet(context, QuickCaptureActivity.FOCUS_ABOUT));

        int waiting = store.waiting();
        if (waiting == 0) {
            views.setViewVisibility(R.id.widget_note, View.GONE);
        } else {
            views.setViewVisibility(R.id.widget_note, View.VISIBLE);
            views.setTextViewText(
                R.id.widget_note, context.getResources().getQuantityString(R.plurals.capture_widget_waiting, waiting, waiting));
            views.setOnClickPendingIntent(R.id.widget_note, app);
        }
        return views;
    }

    private static PendingIntent sheet(Context context, int focus) {
        Intent intent = new Intent(context, QuickCaptureActivity.class)
            .putExtra(QuickCaptureActivity.EXTRA_FOCUS, focus)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        // One request code per line: the same intent with another extra would replace the others.
        return PendingIntent.getActivity(context, 1 + focus, intent, flags());
    }

    private static int flags() {
        return PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
    }
}
