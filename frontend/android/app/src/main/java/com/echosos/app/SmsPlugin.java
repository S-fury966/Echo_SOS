package com.echosos.app;

import android.os.Build;
import android.telephony.SmsManager;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;

/**
 * Minimal Android-only Capacitor plugin to send an SMS directly via the system
 * SmsManager, with NO user interaction (no messaging-app compose screen).
 *
 * Used by the fully-automatic offline location-update fallback: when the phone
 * has no mobile data, the web layer calls sendSms({to, message}) once on the
 * offline transition and then every 60s with the latest GPS fix.
 *
 * Requires the SEND_SMS runtime permission (declared in AndroidManifest.xml and
 * requested at launch in MainActivity). Messages longer than a single 160-char
 * segment are split with divideMessage + sendMultipartTextMessage.
 */
@CapacitorPlugin(name = "Sms")
public class SmsPlugin extends Plugin {

    private static final int SINGLE_SMS_MAX_LEN = 160;

    @PluginMethod
    public void sendSms(PluginCall call) {
        String to = call.getString("to");
        String message = call.getString("message");

        if (to == null || to.trim().isEmpty()) {
            call.reject("Missing 'to' (destination number).");
            return;
        }
        if (message == null || message.isEmpty()) {
            call.reject("Missing 'message' (SMS body).");
            return;
        }

        try {
            SmsManager sms = getSmsManager();
            if (message.length() > SINGLE_SMS_MAX_LEN) {
                ArrayList<String> parts = sms.divideMessage(message);
                sms.sendMultipartTextMessage(to, null, parts, null, null);
            } else {
                sms.sendTextMessage(to, null, message, null, null);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("SMS send failed: " + e.getMessage(), e);
        }
    }

    private SmsManager getSmsManager() {
        // getDefault() is deprecated on API 31+ in favour of the system service.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            SmsManager svc = getContext().getSystemService(SmsManager.class);
            if (svc != null) {
                return svc;
            }
        }
        return SmsManager.getDefault();
    }
}
