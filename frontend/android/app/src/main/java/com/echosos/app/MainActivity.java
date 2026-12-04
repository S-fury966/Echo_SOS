package com.echosos.app;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;

import java.util.ArrayList;
import java.util.List;

/**
 * Requests the runtime permissions the WebView needs up front, so that the
 * in-page getUserMedia()/MediaRecorder (mic) and navigator.geolocation calls
 * succeed. Capacitor's WebChromeClient grants the web-level permission request
 * once the matching Android runtime permission is held; by prompting on launch
 * we make sure it is held before the user taps "Tap to speak".
 */
public class MainActivity extends BridgeActivity {

    private static final int PERMISSION_REQUEST_CODE = 9001;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Register the custom SMS plugin before the bridge starts.
        registerPlugin(SmsPlugin.class);
        super.onCreate(savedInstanceState);
        requestNeededPermissions();
    }

    private void requestNeededPermissions() {
        String[] wanted = new String[] {
                Manifest.permission.RECORD_AUDIO,
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION,
                // Automatic offline SMS location-update fallback.
                Manifest.permission.SEND_SMS
        };

        List<String> toRequest = new ArrayList<>();
        for (String perm : wanted) {
            if (ContextCompat.checkSelfPermission(this, perm)
                    != PackageManager.PERMISSION_GRANTED) {
                toRequest.add(perm);
            }
        }

        if (!toRequest.isEmpty() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            ActivityCompat.requestPermissions(
                    this, toRequest.toArray(new String[0]), PERMISSION_REQUEST_CODE);
        }
    }
}
