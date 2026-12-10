package app.veil.explore;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.os.Build;
import android.os.IBinder;
import android.os.Looper;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

import com.getcapacitor.JSObject;
import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ConcurrentLinkedQueue;

/**
 * Android Foreground Service for reliable pocket/screen-off GPS tracking in VEIL.
 * Uses FusedLocationProviderClient and buffers fixes while the WebView is backgrounded.
 */
public class VeilLocationService extends Service {
    public static final String ACTION_START = "app.veil.explore.action.START";
    public static final String ACTION_STOP = "app.veil.explore.action.STOP";
    public static final String ACTION_UPDATE_NOTIF = "app.veil.explore.action.UPDATE_NOTIF";

    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_BODY = "body";
    public static final String EXTRA_INTERVAL_MS = "intervalMs";
    public static final String EXTRA_MIN_DIST_M = "minDistanceMeters";

    private static final String CHANNEL_ID = "veil_tracking_channel";
    private static final int NOTIFICATION_ID = 4041;
    private static final int MAX_BUFFER_SIZE = 10_000;

    public interface LocationListener {
        void onLocation(JSObject point);
    }

    private static volatile LocationListener activeListener = null;
    private static final ConcurrentLinkedQueue<JSObject> bufferedPoints = new ConcurrentLinkedQueue<>();

    private FusedLocationProviderClient fusedClient;
    private LocationCallback locationCallback;
    private boolean isRequestingUpdates = false;

    public static void setListener(@Nullable LocationListener listener) {
        activeListener = listener;
    }

    public static List<JSObject> drainBufferedPoints() {
        List<JSObject> out = new ArrayList<>();
        JSObject item;
        while ((item = bufferedPoints.poll()) != null) {
            out.add(item);
        }
        return out;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        fusedClient = LocationServices.getFusedLocationProviderClient(this);
        ensureNotificationChannel();

        locationCallback = new LocationCallback() {
            @Override
            public void onLocationResult(@NonNull LocationResult result) {
                for (Location loc : result.getLocations()) {
                    JSObject point = new JSObject();
                    point.put("lat", loc.getLatitude());
                    point.put("lng", loc.getLongitude());
                    point.put("ts", loc.getTime() > 0 ? loc.getTime() : System.currentTimeMillis());
                    point.put("accuracy", loc.getAccuracy());

                    LocationListener listener = activeListener;
                    if (listener != null) {
                        listener.onLocation(point);
                    } else {
                        if (bufferedPoints.size() >= MAX_BUFFER_SIZE) {
                            bufferedPoints.poll();
                        }
                        bufferedPoints.offer(point);
                    }
                }
            }
        };
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) return START_STICKY;
        String action = intent.getAction();

        if (ACTION_STOP.equals(action)) {
            stopLocationUpdates();
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }

        String title = intent.getStringExtra(EXTRA_TITLE);
        String body = intent.getStringExtra(EXTRA_BODY);
        if (title == null) title = "VEIL · Recording Walk";
        if (body == null) body = "Clearing fog in background";

        if (ACTION_UPDATE_NOTIF.equals(action)) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) {
                nm.notify(NOTIFICATION_ID, buildNotification(title, body));
            }
            return START_STICKY;
        }

        // Start foreground service with Android 14+ location service type
        Notification notification = buildNotification(title, body);
        int fgType = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
                : 0;
        ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, fgType);

        long intervalMs = intent.getLongExtra(EXTRA_INTERVAL_MS, 4000L);
        float minDistM = intent.getFloatExtra(EXTRA_MIN_DIST_M, 5f);
        startLocationUpdates(intervalMs, minDistM);

        return START_STICKY;
    }

    @SuppressLint("MissingPermission")
    private void startLocationUpdates(long intervalMs, float minDistanceMeters) {
        if (isRequestingUpdates) return;
        LocationRequest request = new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, intervalMs)
                .setMinUpdateIntervalMillis(Math.max(2000L, intervalMs / 2))
                .setMinUpdateDistanceMeters(minDistanceMeters)
                .setWaitForAccurateLocation(false)
                .build();

        fusedClient.requestLocationUpdates(request, locationCallback, Looper.getMainLooper());
        isRequestingUpdates = true;
    }

    private void stopLocationUpdates() {
        if (!isRequestingUpdates) return;
        fusedClient.removeLocationUpdates(locationCallback);
        isRequestingUpdates = false;
    }

    private void ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "VEIL Walk Tracking",
                    NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Displays live exploration progress while recording a walk.");
            channel.setShowBadge(false);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(channel);
        }
    }

    private Notification buildNotification(String title, String body) {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent contentIntent = PendingIntent.getActivity(this, 0, openIntent, pendingFlags);

        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle(title)
                .setContentText(body)
                .setSmallIcon(android.R.drawable.ic_menu_mylocation)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
                .setContentIntent(contentIntent)
                .build();
    }

    @Override
    public void onDestroy() {
        stopLocationUpdates();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
