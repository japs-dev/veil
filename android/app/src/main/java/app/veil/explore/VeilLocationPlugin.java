package app.veil.explore;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.List;

@CapacitorPlugin(
        name = "VeilLocation",
        permissions = {
                @Permission(
                        alias = "location",
                        strings = {
                                Manifest.permission.ACCESS_FINE_LOCATION,
                                Manifest.permission.ACCESS_COARSE_LOCATION
                        }
                ),
                @Permission(
                        alias = "notifications",
                        strings = {
                                Manifest.permission.POST_NOTIFICATIONS
                        }
                )
        }
)
public class VeilLocationPlugin extends Plugin {

    @Override
    public void load() {
        VeilLocationService.setListener(point -> notifyListeners("locationUpdate", point));
    }

    @Override
    protected void handleOnDestroy() {
        VeilLocationService.setListener(null);
        super.handleOnDestroy();
    }

    @PluginMethod
    public void startTracking(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            requestPermissionForAlias("location", call, "onLocationPermissionResult");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "onNotificationPermissionResult");
            return;
        }
        launchForegroundService(call);
    }

    @PermissionCallback
    private void onLocationPermissionResult(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            JSObject err = new JSObject();
            err.put("code", "PERMISSION_DENIED");
            err.put("message", "Location permission is required to record walks.");
            notifyListeners("locationError", err);
            call.reject("Location permission denied");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "onNotificationPermissionResult");
            return;
        }
        launchForegroundService(call);
    }

    @PermissionCallback
    private void onNotificationPermissionResult(PluginCall call) {
        // Proceed even if notification permission was declined; location tracking still works
        launchForegroundService(call);
    }

    private void launchForegroundService(PluginCall call) {
        Context ctx = getContext();
        Intent intent = new Intent(ctx, VeilLocationService.class);
        intent.setAction(VeilLocationService.ACTION_START);
        intent.putExtra(VeilLocationService.EXTRA_TITLE, call.getString("notificationTitle", "VEIL · Recording Walk"));
        intent.putExtra(VeilLocationService.EXTRA_BODY, call.getString("notificationBody", "Clearing fog in background"));
        intent.putExtra(VeilLocationService.EXTRA_INTERVAL_MS, call.getInt("intervalMs", 4000).longValue());
        intent.putExtra(VeilLocationService.EXTRA_MIN_DIST_M, call.getFloat("minDistanceMeters", 5f));

        ContextCompat.startForegroundService(ctx, intent);
        JSObject res = new JSObject();
        res.put("started", true);
        call.resolve(res);
    }

    @PluginMethod
    public void stopTracking(PluginCall call) {
        Context ctx = getContext();
        Intent intent = new Intent(ctx, VeilLocationService.class);
        intent.setAction(VeilLocationService.ACTION_STOP);
        ctx.startService(intent);

        JSObject res = new JSObject();
        res.put("stopped", true);
        call.resolve(res);
    }

    @PluginMethod
    public void updateNotification(PluginCall call) {
        Context ctx = getContext();
        Intent intent = new Intent(ctx, VeilLocationService.class);
        intent.setAction(VeilLocationService.ACTION_UPDATE_NOTIF);
        intent.putExtra(VeilLocationService.EXTRA_TITLE, call.getString("title", "VEIL · Recording Walk"));
        intent.putExtra(VeilLocationService.EXTRA_BODY, call.getString("body", ""));
        ctx.startService(intent);
        call.resolve();
    }

    @PluginMethod
    public void getBufferedLocations(PluginCall call) {
        List<JSObject> drained = VeilLocationService.drainBufferedPoints();
        JSArray arr = new JSArray();
        for (JSObject pt : drained) {
            arr.put(pt);
        }
        JSObject res = new JSObject();
        res.put("locations", arr);
        call.resolve(res);
    }
}
