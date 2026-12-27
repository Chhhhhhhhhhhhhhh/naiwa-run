package com.naiwa.run;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.MediaStore;
import android.provider.Settings;
import android.webkit.ValueCallback;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.FileProvider;

import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.Set;
import java.util.TreeSet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import javax.net.ssl.HttpsURLConnection;

@CapacitorPlugin(name = "NaiwaNative")
public class NaiwaNativePlugin extends Plugin {
    private static final String RELEASE_PATH_PREFIX = "/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/";
    private static final String APK_SUFFIX = "/NaiwaRun.apk";
    private static final String REPO_PATH_PREFIX = "/Chhhhhhhhhhhhhhh/naiwa-run/";
    private static final String PERMISSION_MSG_FIRST = "请在系统设置中允许奶娃快跑安装未知应用，完成后返回自动继续";
    private static final String PERMISSION_MSG_RETURN = "尚未允许安装权限：请开启“允许来自此来源的应用”后返回";
    private static final long PROGRESS_BYTES_STEP = 256L * 1024L;
    private static final long PROGRESS_TIME_STEP_MS = 150L;
    private static final long MAX_RESUME_BYTES = 64L * 1024L * 1024L;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean downloading = new AtomicBoolean(false);
    private final AtomicInteger sessionGeneration = new AtomicInteger(0);
    private final Object installLaunchLock = new Object();

    private volatile boolean cancelRequested = false;
    private volatile HttpsURLConnection activeConnection = null;
    private volatile boolean awaitingInstallPermission = false;
    private volatile boolean activityForeground = true;
    private volatile boolean installDeferredUntilForeground = false;
    private volatile File verifiedApkFile = null;
    private volatile String verifiedSha256 = null;
    private volatile long verifiedVersionCode = 0L;
    private volatile long lastResumeLaunchAtMs = 0L;
    private static final Object GLOBAL_PART_FILE_LOCK = new Object();
    private OnBackPressedCallback backPressedCallback = null;

    private static final class DownloadCancelledException extends Exception {
        DownloadCancelledException() {
            super("cancelled");
        }
    }

    private static final class RangeNotSatisfiedException extends IOException {
        RangeNotSatisfiedException(String message) {
            super(message);
        }
    }

    private static final class VerifyResult {
        final String error;
        final long archiveVersionCode;
        final String sha256Hex;

        VerifyResult(String error, long archiveVersionCode, String sha256Hex) {
            this.error = error;
            this.archiveVersionCode = archiveVersionCode;
            this.sha256Hex = sha256Hex;
        }

        static VerifyResult fail(String error) {
            return new VerifyResult(error, 0L, null);
        }

        static VerifyResult ok(long archiveVersionCode, String sha256Hex) {
            return new VerifyResult(null, archiveVersionCode, sha256Hex);
        }
    }

    @Override
    public void load() {
        super.load();
        // Keep existing .part files on startup so interrupted downloads can resume via HTTP Range.
        registerBackCallback();
    }

    private void registerBackCallback() {
        try {
            AppCompatActivity activity = getActivity();
            if (activity == null) return;
            removeBackCallback();
            OnBackPressedCallback callback = new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    handleNativeBackPressed();
                }
            };
            backPressedCallback = callback;
            activity.getOnBackPressedDispatcher().addCallback(activity, callback);
        } catch (Throwable ignored) {
            // Never let back dispatcher registration crash plugin load.
        }
    }

    private void removeBackCallback() {
        try {
            if (backPressedCallback != null) {
                backPressedCallback.remove();
                backPressedCallback = null;
            }
        } catch (Throwable ignored) {
            // Best-effort removal.
        }
    }

    private void handleNativeBackPressed() {
        try {
            AppCompatActivity activity = getActivity();
            if (activity == null) {
                moveTaskToBackSafely();
                return;
            }
            activity.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        Bridge bridge = getBridge();
                        WebView wv = bridge != null ? bridge.getWebView() : null;
                        if (wv == null) {
                            moveTaskToBackSafely();
                            return;
                        }
                        wv.evaluateJavascript(
                            "(function(){try{if(typeof window.__naiwaNativeBack==='function'){var r=window.__naiwaNativeBack();return String(r||'handled');}}catch(e){}return 'background';})()",
                            new ValueCallback<String>() {
                                @Override
                                public void onReceiveValue(String value) {
                                    try {
                                        String s = value == null ? "" : value.trim();
                                        if (s.length() >= 2 && s.startsWith("\"") && s.endsWith("\"")) {
                                            s = s.substring(1, s.length() - 1);
                                        }
                                        s = s.trim();
                                        if (s.length() == 0 || "null".equals(s) || "background".equals(s)) {
                                            moveTaskToBackSafely();
                                        }
                                    } catch (Throwable t) {
                                        moveTaskToBackSafely();
                                    }
                                }
                            }
                        );
                    } catch (Throwable t) {
                        moveTaskToBackSafely();
                    }
                }
            });
        } catch (Throwable t) {
            moveTaskToBackSafely();
        }
    }

    private void moveTaskToBackSafely() {
        try {
            Activity activity = getActivity();
            if (activity != null) activity.moveTaskToBack(true);
        } catch (Throwable ignored) {
            // Minimizing to background is best-effort; never finish() or exit process.
        }
    }

    @Override
    protected void handleOnDestroy() {
        try {
            // 销毁即取消本实例未完成下载并断开连接，防止已销毁旧线程与新实例并发写同一个 .part
            sessionGeneration.incrementAndGet();
            cancelRequested = true;
            HttpsURLConnection c = activeConnection;
            if (c != null) { try { c.disconnect(); } catch (Exception ignored) {} }
            activeConnection = null;
            executor.shutdownNow();
        } catch (Exception ignored) {}
        removeBackCallback();
        super.handleOnDestroy();
    }

    private void emitAppState(final boolean isActive) {
        try {
            Bridge bridge = getBridge();
            final WebView wv = bridge != null ? bridge.getWebView() : null;
            if (wv == null) return;
            final String script = "window.dispatchEvent(new CustomEvent('naiwa-app-state',{detail:{isActive:"
                + (isActive ? "true" : "false") + "}}));";
            Activity activity = getActivity();
            if (activity != null) {
                activity.runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            wv.evaluateJavascript(script, null);
                        } catch (Throwable ignored) {
                            // Ignore JS evaluation failure during lifecycle transitions.
                        }
                    }
                });
            } else {
                wv.post(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            wv.evaluateJavascript(script, null);
                        } catch (Throwable ignored) {
                            // Ignore JS evaluation failure during lifecycle transitions.
                        }
                    }
                });
            }
        } catch (Throwable ignored) {
            // Never crash lifecycle callbacks.
        }
    }

    private boolean isNetworkMetered() {
        try {
            Context ctx = getContext();
            if (ctx == null) return false;
            ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
            return cm != null && cm.isActiveNetworkMetered();
        } catch (Throwable ignored) {
            return false;
        }
    }

    @PluginMethod
    public void getAppInfo(PluginCall call) {
        try {
            Context context = getContext();
            PackageManager pm = context.getPackageManager();
            PackageInfo info = pm.getPackageInfo(context.getPackageName(), 0);
            long vc = getLongVersionCode(info);
            String vn = info.versionName != null ? info.versionName : "";
            JSObject ret = new JSObject();
            ret.put("platform", "android");
            ret.put("versionName", vn);
            ret.put("versionCode", vc);
            ret.put("packageName", context.getPackageName());
            ret.put("metered", isNetworkMetered());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("获取应用信息失败", e);
        }
    }

    @PluginMethod
    public void vibrate(PluginCall call) {
        try {
            long requested = getLongParam(call, "durationMs", 20L);
            long clamped = Math.max(1L, Math.min(80L, requested));
            Context context = getContext();
            Vibrator vibrator = context.getSystemService(Vibrator.class);
            if (vibrator != null && vibrator.hasVibrator()) {
                vibrator.vibrate(VibrationEffect.createOneShot(clamped, VibrationEffect.DEFAULT_AMPLITUDE));
            }
            call.resolve(new JSObject());
        } catch (Exception e) {
            call.reject("震动调用失败", e);
        }
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        if (downloading.get()) {
            call.reject("正在下载中，请勿重复点击");
            return;
        }

        String url = call.getString("url");
        String sha256Raw = call.getString("sha256");
        long size = getLongParam(call, "size", 0L);
        long versionCode = getLongParam(call, "versionCode", 0L);
        long currentVersionCode = getCurrentVersionCode();

        if (!isValidDownloadUrl(url)) {
            call.reject("下载链接不在官方白名单内");
            return;
        }
        if (sha256Raw == null || !sha256Raw.matches("(?i)^[0-9a-f]{64}$")) {
            call.reject("SHA-256 校验值格式不正确");
            return;
        }
        if (size <= 0L) {
            call.reject("安装包大小不合法");
            return;
        }
        if (versionCode <= currentVersionCode) {
            call.reject("安装包版本号必须高于当前版本");
            return;
        }
        if (!downloading.compareAndSet(false, true)) {
            call.reject("正在下载中，请勿重复点击");
            return;
        }

        final String sha256 = sha256Raw.toLowerCase(Locale.ROOT);
        final int gen = sessionGeneration.incrementAndGet();
        cancelRequested = false;

        JSObject started = new JSObject();
        started.put("started", true);
        started.put("metered", isNetworkMetered());
        call.resolve(started);

        try {
            executor.execute(() -> {
                synchronized (GLOBAL_PART_FILE_LOCK) {
                    runDownloadAndInstall(url, sha256, size, versionCode, gen);
                }
            });
        } catch (java.util.concurrent.RejectedExecutionException ex) {
            downloading.set(false);
            call.reject("更新任务已终止，请重新启动应用后重试");
        }
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        try {
            cancelRequested = true;
            sessionGeneration.incrementAndGet();
            HttpsURLConnection conn = activeConnection;
            activeConnection = null;
            if (conn != null) {
                try {
                    conn.disconnect();
                } catch (Exception ignored) {
                    // Best-effort disconnect.
                }
            }
            // Keep .part files on user cancel so a subsequent downloadAndInstall can resume via HTTP Range.
            downloading.set(false);
            emitStateWithVersion("cancelled", null, 0L);
            call.resolve(new JSObject());
        } catch (Exception e) {
            call.resolve(new JSObject());
        }
    }

    @PluginMethod
    public void retryInstall(PluginCall call) {
        if (downloading.get()) {
            call.reject("下载尚未完成");
            return;
        }
        final File target = verifiedApkFile;
        final String expectedSha = verifiedSha256;
        if (target == null || !target.exists() || target.length() <= 0L) {
            call.reject("没有已验证的安装包可重试，请重新下载");
            return;
        }

        try {
        executor.execute(() -> {
            try {
                VerifyResult vr = verifyApkFile(target, expectedSha);
                if (vr.error != null) {
                    verifiedApkFile = null;
                    verifiedSha256 = null;
                    emitError("重试安装前校验失败：" + vr.error, 0L);
                    call.reject("安装包校验失败，请重新下载");
                    return;
                }
                verifiedVersionCode = vr.archiveVersionCode;
                PackageManager pm = getContext().getPackageManager();
                if (pm.canRequestPackageInstalls()) {
                    awaitingInstallPermission = false;
                    if (launchInstallerSafely(target)) {
                        emitStateWithVersion("install-intent-sent", null, vr.archiveVersionCode);
                        call.resolve(new JSObject().put("launched", true));
                    } else {
                        emitError("无法启动系统安装器，请稍后重试", vr.archiveVersionCode);
                        call.reject("无法启动系统安装器");
                    }
                } else {
                    if (launchUnknownSourcesSettings()) {
                        awaitingInstallPermission = true;
                        emitStateWithVersion("need-permission", PERMISSION_MSG_FIRST, vr.archiveVersionCode);
                        call.resolve(new JSObject().put("launched", false).put("needPermission", true));
                    } else {
                        awaitingInstallPermission = false;
                        emitError("无法打开系统安装权限设置页，请到系统设置手动允许安装未知应用", vr.archiveVersionCode);
                        call.reject("无法打开系统安装权限设置页");
                    }
                }
            } catch (Exception e) {
                call.reject("重试安装失败", e);
            }
        });
        } catch (java.util.concurrent.RejectedExecutionException ex) {
            call.reject("安装重试任务已终止，请重新启动应用后重试");
        }
    }

    @PluginMethod
    public void saveExportText(PluginCall call) {
        String filename = sanitizeFilename(call.getString("filename"));
        String text = call.getString("text");
        if (text == null) text = "";
        if (text.length() > 1_000_000) {
            call.reject("导出文本超过 1MB 上限");
            return;
        }

        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        Context context = getContext();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = context.getContentResolver();
            Uri pendingUri = null;
            try {
                Uri collection = MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL);
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, filename);
                values.put(MediaStore.MediaColumns.MIME_TYPE, "text/plain");
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/奶娃快跑");
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                pendingUri = resolver.insert(collection, values);
                if (pendingUri != null) {
                    OutputStream out = null;
                    try {
                        out = resolver.openOutputStream(pendingUri);
                        if (out == null) throw new IOException("openOutputStream returned null");
                        out.write(bytes);
                        out.flush();
                    } finally {
                        if (out != null) {
                            try {
                                out.close();
                            } catch (Exception ignored) {
                                // Ignore close failure after write.
                            }
                        }
                    }
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    resolver.update(pendingUri, done, null, null);
                    call.resolve(
                        new JSObject()
                            .put("uri", pendingUri.toString())
                            .put("location", "Downloads/奶娃快跑/" + filename)
                    );
                    return;
                }
            } catch (Exception mediaStoreError) {
                if (pendingUri != null) {
                    try {
                        resolver.delete(pendingUri, null, null);
                    } catch (Exception ignored) {
                        // Best-effort delete of pending MediaStore entry.
                    }
                }
            }
        }

        try {
            File exportDir = new File(context.getCacheDir(), "exports");
            if (!exportDir.exists() && !exportDir.mkdirs()) {
                throw new IOException("无法创建导出目录");
            }
            File outFile = new File(exportDir, filename);
            FileOutputStream fos = new FileOutputStream(outFile);
            try {
                fos.write(bytes);
                fos.flush();
            } finally {
                fos.close();
            }
            Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", outFile);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("text/plain");
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.putExtra(Intent.EXTRA_SUBJECT, filename);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            send.setClipData(ClipData.newRawUri("export", uri));
            Intent chooser = Intent.createChooser(send, "导出存档");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(chooser);
            call.resolve(new JSObject().put("shared", true));
        } catch (Exception e) {
            call.reject("导出存档失败", e);
        }
    }

    @PluginMethod
    public void openInBrowser(PluginCall call) {
        String url = call.getString("url");
        try {
            Uri uri = url != null ? Uri.parse(url) : null;
            String path = uri != null ? uri.getPath() : null;
            if (
                uri == null
                    || !"https".equals(uri.getScheme())
                    || !"github.com".equals(uri.getHost())
                    || path == null
                    || !path.startsWith(REPO_PATH_PREFIX)
                    || path.contains("..")
            ) {
                call.reject("仅允许打开官方仓库链接");
                return;
            }
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve(new JSObject().put("opened", true));
        } catch (Exception e) {
            call.reject("无法打开浏览器", e);
        }
    }

    @Override
    protected void handleOnPause() {
        activityForeground = false;
        super.handleOnPause();
        emitAppState(false);
    }

    @Override
    protected void handleOnResume() {
        activityForeground = true;
        super.handleOnResume();
        emitAppState(true);
        try {
            File file = verifiedApkFile;
            boolean deferred = installDeferredUntilForeground && file != null && file.exists();
            boolean awaitingPerm = awaitingInstallPermission && file != null && file.exists();
            if (!deferred && !awaitingPerm) return;
            Context context = getContext();
            PackageManager pm = context.getPackageManager();
            if (pm.canRequestPackageInstalls()) {
                long now = System.currentTimeMillis();
                synchronized (installLaunchLock) {
                    if (!deferred && !awaitingInstallPermission) return;
                    if (now - lastResumeLaunchAtMs < 2000L) return;
                    awaitingInstallPermission = false;
                    installDeferredUntilForeground = false;
                    lastResumeLaunchAtMs = now;
                }
                if (launchInstallerSafely(file)) {
                    long vc = verifiedVersionCode > 0L ? verifiedVersionCode : currentVersionFromName(file);
                    emitStateWithVersion("install-intent-sent", null, vc);
                } else {
                    emitError("无法启动系统安装器，请点击重试安装", verifiedVersionCode);
                }
            } else if (awaitingInstallPermission) {
                installDeferredUntilForeground = false;
                emitStateWithVersion("need-permission", PERMISSION_MSG_RETURN, verifiedVersionCode);
            }
        } catch (Exception ignored) {
            // Never crash Activity resume lifecycle.
        }
    }

    private void runDownloadAndInstall(String url, String sha256, long size, long versionCode, int gen) {
        File partFile = null;
        try {
            if (isCancelled(gen)) {
                return;
            }
            Context context = getContext();
            File updatesDir = new File(context.getFilesDir(), "updates");
            if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                throw new IOException("无法创建更新缓存目录");
            }
            File apkFile = new File(updatesDir, "NaiwaRun-" + versionCode + ".apk");
            partFile = new File(updatesDir, "NaiwaRun-" + versionCode + ".apk.part");

            // Clean stale .part files from other (superseded) versionCodes only; keep current version's partial file.
            try {
                final String currentPartName = partFile.getName();
                File[] otherParts = updatesDir.listFiles(
                    (dir, name) -> name.endsWith(".part") && !name.equals(currentPartName)
                );
                if (otherParts != null) {
                    for (File other : otherParts) {
                        if (other != null && other.isFile()) deleteQuietly(other);
                    }
                }
            } catch (Exception ignored) {
                // Stale part cleanup is best-effort.
            }

            if (apkFile.exists()) {
                emitStateWithVersion("verifying", null, versionCode);
                VerifyResult cached = verifyApkFile(apkFile, sha256);
                if (cached.error == null) {
                    verifiedApkFile = apkFile;
                    verifiedSha256 = sha256;
                    verifiedVersionCode = cached.archiveVersionCode;
                    proceedToInstallAfterVerify(apkFile, versionCode);
                    return;
                }
                deleteQuietly(apkFile);
            }

            long existing = partFile.exists() ? partFile.length() : 0L;
            if (existing <= 0L || existing > MAX_RESUME_BYTES || (size > 0L && existing > size)) {
                existing = 0L;
            }

            // Attempt 0 may resume an existing .part; on integrity/size mismatch with a resumed prefix,
            // wipe and retry once from byte 0 automatically. Never loop beyond 2 attempts.
            int rangeResetCount = 0;
            int integrityResetCount = 0;
            for (int attempt = 0; attempt < 5; attempt++) {
                if (isCancelled(gen)) {
                    cancelRequested = false;
                    return;
                }

                boolean resumedPrefix = existing > 0L;
                if (!(size > 0L && existing == size)) {
                    emitDownloadProgress(existing, size > 0L ? size : existing, percentFor(existing, size));
                    // IOException from network/read leaves .part intact for resume.
                    try {
                        downloadToFile(url, size, partFile, existing, gen, versionCode);
                    } catch (RangeNotSatisfiedException rangeErr) {
                        // HTTP 416 或异常 Content-Range：必须清除失效 .part 从字节 0 重下，绝不能保留旧偏移无限 416
                        if (rangeResetCount < 1) {
                            rangeResetCount++;
                            deleteQuietly(partFile);
                            existing = 0L;
                            continue;
                        }
                        throw rangeErr;
                    }
                    if (isCancelled(gen)) {
                        cancelRequested = false;
                        return;
                    }

                    long onDisk = partFile.exists() ? partFile.length() : 0L;
                    boolean sizeValid = size > 0L ? (onDisk == size) : (onDisk > 0L);
                    if (!sizeValid) {
                        if (resumedPrefix && integrityResetCount < 1) {
                            integrityResetCount++;
                            deleteQuietly(partFile);
                            existing = 0L;
                            continue;
                        }
                        deleteQuietly(partFile);
                        emitError("安装包大小校验失败，已清理缓存，请重新下载", versionCode);
                        return;
                    }
                } else {
                    emitDownloadProgress(existing, size, 100);
                }

                long completedBytes = partFile.exists() ? partFile.length() : 0L;
                emitDownloadProgress(completedBytes, size > 0L ? size : completedBytes, 100);

                if (apkFile.exists()) deleteQuietly(apkFile);
                if (!partFile.renameTo(apkFile)) {
                    copyFileOrThrow(partFile, apkFile);
                    deleteQuietly(partFile);
                }

                emitStateWithVersion("verifying", null, versionCode);
                // verifyApkFile streams the whole renamed file from byte 0 for SHA-256, then checks
                // package name, versionCode > current and signing certificate equality.
                VerifyResult vr = verifyApkFile(apkFile, sha256);
                if (vr.error != null) {
                    // Never resume a corrupt or untrusted payload: delete both .apk temp and .part.
                    deleteQuietly(apkFile);
                    deleteQuietly(partFile);
                    if (resumedPrefix && integrityResetCount < 1) {
                        integrityResetCount++;
                        existing = 0L;
                        continue;
                    }
                    emitError(vr.error, versionCode);
                    return;
                }

                verifiedApkFile = apkFile;
                verifiedSha256 = sha256;
                verifiedVersionCode = vr.archiveVersionCode;
                proceedToInstallAfterVerify(apkFile, versionCode);
                return;
            }
        } catch (DownloadCancelledException e) {
            // Keep .part on cancel so next user tap can resume; reset cancel flag cleanly.
            cancelRequested = false;
        } catch (Exception e) {
            // Keep .part on transient network/read failure so next user tap can resume.
            if (!isCancelled(gen)) {
                emitError("下载更新失败：" + safeMessage(e) + "（再次点击可断点续传）", versionCode);
            }
        } finally {
            if (sessionGeneration.get() == gen) {
                activeConnection = null;
                downloading.set(false);
            }
        }
    }

    private void proceedToInstallAfterVerify(File apkFile, long versionCode) {
        Context context = getContext();
        if (!activityForeground) {
            // Android 10+ 后台启动 Activity 会被系统静默拦截：延迟到 handleOnResume 回前台再拉起安装器
            synchronized (installLaunchLock) {
                installDeferredUntilForeground = true;
                awaitingInstallPermission = false;
            }
            emitStateWithVersion("ready", "安装包已下载完成：回到游戏将自动弹出安装，也可点按钮立即安装", versionCode);
            return;
        }
        PackageManager pm = context.getPackageManager();
        if (pm.canRequestPackageInstalls()) {
            awaitingInstallPermission = false;
            if (launchInstallerSafely(apkFile)) {
                emitStateWithVersion("install-intent-sent", null, versionCode);
            } else {
                emitError("无法打开系统安装器，请稍后重试", versionCode);
            }
        } else if (launchUnknownSourcesSettings()) {
            awaitingInstallPermission = true;
            emitStateWithVersion("need-permission", PERMISSION_MSG_FIRST, versionCode);
        } else {
            awaitingInstallPermission = false;
            emitError("无法打开系统安装权限设置页，请到系统设置手动允许安装未知应用", versionCode);
        }
    }

    private long downloadToFile(String initialUrl, long expectedSize, File partFile, long resumeFrom, int gen, long versionCode) throws Exception {
        long existing = Math.max(0L, resumeFrom);
        String currentUrl = initialUrl;
        int redirects = 0;
        while (true) {
            if (isCancelled(gen)) throw new DownloadCancelledException();
            URL urlObj;
            try {
                urlObj = new URL(currentUrl);
            } catch (Exception e) {
                throw new IOException("下载 URL 无效");
            }
            String scheme = urlObj.getProtocol();
            String host = urlObj.getHost();
            if (!"https".equals(scheme) || !isAllowedDownloadHost(host)) {
                throw new IOException("下载重定向地址不在安全白名单内");
            }

            HttpsURLConnection conn = null;
            InputStream in = null;
            OutputStream out = null;
            try {
                conn = (HttpsURLConnection) urlObj.openConnection();
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(45000);
                conn.setInstanceFollowRedirects(false);
                if (existing > 0L) {
                    // Propagate Range header on every redirect hop as well.
                    conn.setRequestProperty("Range", "bytes=" + existing + "-");
                }
                if (sessionGeneration.get() == gen) {
                    activeConnection = conn;
                }
                conn.connect();
                int code = conn.getResponseCode();
                if (isCancelled(gen)) throw new DownloadCancelledException();

                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String location = conn.getHeaderField("Location");
                    if (location == null || location.trim().isEmpty()) {
                        throw new IOException("服务器重定向缺少目标地址");
                    }
                    redirects++;
                    if (redirects > 5) {
                        throw new IOException("下载重定向次数过多");
                    }
                    URL next = new URL(urlObj, location.trim());
                    currentUrl = next.toString();
                    continue;
                }

                if (code == 416) {
                    throw new RangeNotSatisfiedException("服务器返回 416，本地续传分片超出范围");
                }
                boolean append;
                if (code == 206 && existing > 0L) {
                    String cr = conn.getHeaderField("Content-Range");
                    if (!isValidContentRangeStart(cr, existing)) {
                        throw new RangeNotSatisfiedException("Content-Range 起点异常: " + cr);
                    }
                    append = true;
                } else if (code == 200) {
                    // Server ignored Range or no resume requested: overwrite from byte 0.
                    append = false;
                } else {
                    throw new IOException("服务器响应异常 HTTP " + code);
                }

                long contentLength = conn.getContentLengthLong();
                long total;
                long received;
                long baseOffset;
                if (append) {
                    received = existing;
                    baseOffset = existing;
                    total = contentLength >= 0L ? existing + contentLength : expectedSize;
                } else {
                    received = 0L;
                    baseOffset = 0L;
                    total = contentLength >= 0L ? contentLength : expectedSize;
                }
                if (total <= 0L && expectedSize > 0L) total = expectedSize;

                long lastEmitBytes = -1L;
                long lastEmitMs = 0L;
                in = conn.getInputStream();
                out = new FileOutputStream(partFile, append);
                byte[] buffer = new byte[65536];
                int n;
                while ((n = in.read(buffer)) != -1) {
                    if (isCancelled(gen)) {
                        throw new DownloadCancelledException();
                    }
                    out.write(buffer, 0, n);
                    received += n;
                    if (expectedSize > 0L && received > expectedSize) {
                        throw new IOException("下载字节数超出预期安装包大小");
                    }
                    long now = System.currentTimeMillis();
                    if (lastEmitBytes < 0L || received - lastEmitBytes >= PROGRESS_BYTES_STEP || now - lastEmitMs >= PROGRESS_TIME_STEP_MS) {
                        emitDownloadProgress(received, total > 0L ? total : received, percentFor(received, total));
                        lastEmitBytes = received;
                        lastEmitMs = now;
                    }
                }
                out.flush();
                if (isCancelled(gen)) throw new DownloadCancelledException();
                if (contentLength > 0L && (received - baseOffset) != contentLength) {
                    throw new IOException("下载文件不完整，请重试");
                }
                return received;
            } finally {
                if (in != null) {
                    try {
                        in.close();
                    } catch (Exception ignored) {
                        // Ignore stream close failure.
                    }
                }
                if (out != null) {
                    try {
                        out.close();
                    } catch (Exception ignored) {
                        // Ignore stream close failure.
                    }
                }
                if (conn != null) {
                    try {
                        conn.disconnect();
                    } catch (Exception ignored) {
                        // Ignore disconnect failure.
                    }
                }
            }
        }
    }

    private VerifyResult verifyApkFile(File apkFile, String expectedSha256Hex) {
        try {
            if (apkFile == null || !apkFile.exists() || apkFile.length() <= 0L) {
                return VerifyResult.fail("安装包文件不存在或为空");
            }
            byte[] fileDigest = sha256OfFile(apkFile);
            String actualHex = toHexLower(fileDigest);
            if (expectedSha256Hex != null && !expectedSha256Hex.isEmpty()) {
                byte[] expectedDigest = hexToBytes(expectedSha256Hex);
                if (expectedDigest == null || !MessageDigest.isEqual(fileDigest, expectedDigest)) {
                    return VerifyResult.fail("安装包 SHA-256 校验不一致，已拒绝安装");
                }
            }

            Context context = getContext();
            PackageManager pm = context.getPackageManager();
            int flags = packageSigningFlags();
            PackageInfo archiveInfo = pm.getPackageArchiveInfo(apkFile.getAbsolutePath(), flags);
            if (archiveInfo == null) {
                return VerifyResult.fail("无法解析 APK 安装包");
            }
            if (archiveInfo.applicationInfo != null) {
                archiveInfo.applicationInfo.sourceDir = apkFile.getAbsolutePath();
                archiveInfo.applicationInfo.publicSourceDir = apkFile.getAbsolutePath();
            }
            if (archiveInfo.packageName == null || !archiveInfo.packageName.equals(context.getPackageName())) {
                return VerifyResult.fail("安装包包名与奶娃快跑不一致");
            }
            long archiveVc = getLongVersionCode(archiveInfo);
            long currentVc = getCurrentVersionCode();
            if (archiveVc <= currentVc) {
                return VerifyResult.fail("安装包版本号不高于当前已安装版本");
            }

            Set<String> archiveCerts = extractCertSha256Set(archiveInfo);
            PackageInfo installedInfo = pm.getPackageInfo(context.getPackageName(), flags);
            Set<String> installedCerts = extractCertSha256Set(installedInfo);
            if (archiveCerts.isEmpty() || installedCerts.isEmpty() || !archiveCerts.equals(installedCerts)) {
                return VerifyResult.fail("安装包签名证书与当前应用不匹配，已拦截");
            }

            return VerifyResult.ok(archiveVc, actualHex);
        } catch (Exception e) {
            return VerifyResult.fail("安装包安全校验异常：" + safeMessage(e));
        }
    }

    private boolean launchInstallerSafely(File apkFile) {
        try {
            Context context = getContext();
            Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", apkFile);

            Intent viewIntent = new Intent(Intent.ACTION_VIEW);
            viewIntent.setDataAndType(uri, "application/vnd.android.package-archive");
            viewIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            viewIntent.setClipData(ClipData.newRawUri("apk", uri));

            Intent installPackageIntent = new Intent(Intent.ACTION_INSTALL_PACKAGE, uri);
            installPackageIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            installPackageIntent.setClipData(ClipData.newRawUri("apk", uri));

            try {
                context.startActivity(viewIntent);
                return true;
            } catch (ActivityNotFoundException notFound) {
                try {
                    context.startActivity(installPackageIntent);
                    return true;
                } catch (Exception fallbackError) {
                    return false;
                }
            } catch (Exception otherError) {
                try {
                    context.startActivity(installPackageIntent);
                    return true;
                } catch (Exception fallbackError) {
                    return false;
                }
            }
        } catch (Exception e) {
            return false;
        }
    }

    private boolean isValidContentRangeStart(String header, long expectedStart) {
        try {
            if (header == null) return false;
            String s = header.trim().toLowerCase(Locale.ROOT);
            if (!s.startsWith("bytes ")) return false;
            int dash = s.indexOf('-');
            if (dash <= 6) return false;
            long start = Long.parseLong(s.substring(6, dash).trim());
            return start == expectedStart;
        } catch (Exception e) {
            return false;
        }
    }

    private boolean launchUnknownSourcesSettings() {
        Context context = getContext();
        try {
            Intent settingsIntent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + context.getPackageName())
            );
            settingsIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(settingsIntent);
            return true;
        } catch (Exception e) {
            try {
                Intent plain = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
                plain.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(plain);
                return true;
            } catch (Exception e2) {
                return false;
            }
        }
    }

    private static int percentFor(long received, long total) {
        if (total <= 0L || received <= 0L) return 0;
        return (int) Math.max(0L, Math.min(100L, (received * 100L) / total));
    }

    private void emitDownloadProgress(long received, long total, int percent) {
        JSObject data = new JSObject();
        data.put("state", "downloading");
        data.put("received", received);
        data.put("total", total);
        data.put("percent", Math.max(0, Math.min(100, percent)));
        data.put("metered", isNetworkMetered());
        notifyListeners("updateState", data);
    }

    private void emitStateWithVersion(String state, String message, long versionCode) {
        JSObject data = new JSObject();
        data.put("state", state);
        if (message != null) data.put("message", message);
        if (versionCode > 0L) data.put("versionCode", versionCode);
        data.put("metered", isNetworkMetered());
        notifyListeners("updateState", data);
    }

    private void emitError(String message, long versionCode) {
        emitStateWithVersion("error", message != null ? message : "更新失败", versionCode);
    }

    private boolean isCancelled(int gen) {
        return cancelRequested || sessionGeneration.get() != gen || Thread.currentThread().isInterrupted();
    }

    private void copyFileOrThrow(File src, File dst) throws IOException {
        InputStream in = new FileInputStream(src);
        try {
            FileOutputStream out = new FileOutputStream(dst, false);
            try {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                }
                out.flush();
            } finally {
                out.close();
            }
        } finally {
            in.close();
        }
    }

    private static void deleteQuietly(File file) {
        try {
            if (file != null && file.exists() && !file.delete()) {
                // Best-effort deletion.
            }
        } catch (Exception ignored) {
            // Ignore deletion failure.
        }
    }

    private int packageSigningFlags() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return PackageManager.GET_SIGNING_CERTIFICATES;
        }
        @SuppressWarnings("deprecation")
        int legacy = PackageManager.GET_SIGNATURES;
        return legacy;
    }

    private Set<String> extractCertSha256Set(PackageInfo info) {
        TreeSet<String> out = new TreeSet<>();
        if (info == null) return out;
        Signature[] signatures = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            SigningInfo signingInfo = info.signingInfo;
            if (signingInfo != null) {
                signatures = signingInfo.getApkContentsSigners();
            }
        } else {
            @SuppressWarnings("deprecation")
            Signature[] legacy = info.signatures;
            signatures = legacy;
        }
        if (signatures == null) return out;
        for (Signature sig : signatures) {
            if (sig == null) continue;
            try {
                byte[] digest = MessageDigest.getInstance("SHA-256").digest(sig.toByteArray());
                out.add(toHexLower(digest));
            } catch (Exception ignored) {
                // Skip unreadable signature entry.
            }
        }
        return out;
    }

    private long getCurrentVersionCode() {
        try {
            Context context = getContext();
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return getLongVersionCode(info);
        } catch (Exception e) {
            return 0L;
        }
    }

    private static long getLongVersionCode(PackageInfo info) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return info.getLongVersionCode();
        }
        @SuppressWarnings("deprecation")
        long vc = info.versionCode;
        return vc;
    }

    private static long getLongParam(PluginCall call, String key, long fallback) {
        try {
            Object value = call.getData().opt(key);
            if (value instanceof Number) {
                return ((Number) value).longValue();
            }
            if (value instanceof String) {
                return Long.parseLong(((String) value).trim());
            }
        } catch (Exception ignored) {
            // Fall back to default.
        }
        return fallback;
    }

    private static boolean isValidDownloadUrl(String url) {
        if (url == null || url.isEmpty()) return false;
        try {
            Uri uri = Uri.parse(url);
            String path = uri.getPath();
            if (!"https".equals(uri.getScheme()) || !"github.com".equals(uri.getHost()) || path == null) {
                return false;
            }
            if (!path.startsWith(RELEASE_PATH_PREFIX) || !path.endsWith(APK_SUFFIX)) {
                return false;
            }
            if (path.contains("..") || path.contains("\\") || path.contains("%")) {
                return false;
            }
            int start = RELEASE_PATH_PREFIX.length();
            int end = path.length() - APK_SUFFIX.length();
            if (end <= start) return false;
            String tag = path.substring(start, end);
            return tag.length() > 0 && !tag.contains("/");
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean isAllowedDownloadHost(String host) {
        if (host == null) return false;
        String h = host.toLowerCase(Locale.ROOT);
        return (
            h.equals("github.com")
                || h.equals("objects.githubusercontent.com")
                || h.equals("release-assets.githubusercontent.com")
                || h.endsWith(".githubusercontent.com")
        );
    }

    private static String sanitizeFilename(String raw) {
        String cleaned = raw != null ? raw.replaceAll("[^A-Za-z0-9._-]", "") : "";
        cleaned = cleaned.replaceAll("^\\.+", "");
        while (cleaned.contains("..")) {
            cleaned = cleaned.replace("..", ".");
        }
        if (cleaned.length() > 80) cleaned = cleaned.substring(0, 80);
        if (cleaned.length() == 0 || cleaned.equals(".")) return "naiwa-save.txt";
        return cleaned;
    }

    private static byte[] sha256OfFile(File file) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        InputStream in = new FileInputStream(file);
        try {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) != -1) {
                md.update(buf, 0, n);
            }
        } finally {
            in.close();
        }
        return md.digest();
    }

    private static String toHexLower(byte[] bytes) {
        char[] hex = new char[bytes.length * 2];
        final char[] digits = "0123456789abcdef".toCharArray();
        for (int i = 0; i < bytes.length; i++) {
            int v = bytes[i] & 0xff;
            hex[i * 2] = digits[v >>> 4];
            hex[i * 2 + 1] = digits[v & 0x0f];
        }
        return new String(hex);
    }

    private static byte[] hexToBytes(String hex) {
        if (hex == null) return null;
        String s = hex.trim().toLowerCase(Locale.ROOT);
        if (s.length() % 2 != 0) return null;
        byte[] out = new byte[s.length() / 2];
        for (int i = 0; i < out.length; i++) {
            int hi = Character.digit(s.charAt(i * 2), 16);
            int lo = Character.digit(s.charAt(i * 2 + 1), 16);
            if (hi < 0 || lo < 0) return null;
            out[i] = (byte) ((hi << 4) | lo);
        }
        return out;
    }

    private static long currentVersionFromName(File file) {
        try {
            String name = file.getName();
            if (name.startsWith("NaiwaRun-") && name.endsWith(".apk")) {
                return Long.parseLong(name.substring("NaiwaRun-".length(), name.length() - ".apk".length()));
            }
        } catch (Exception ignored) {
            // Ignore parse failure.
        }
        return 0L;
    }

    private static String safeMessage(Throwable t) {
        if (t == null) return "未知错误";
        String m = t.getMessage();
        return (m == null || m.trim().isEmpty()) ? t.getClass().getSimpleName() : m;
    }
}
