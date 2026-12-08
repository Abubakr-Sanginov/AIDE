package dev.aide.remote;

import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.view.Gravity;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.TextView;

import androidx.activity.ComponentActivity;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.Preview;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;
import androidx.lifecycle.LifecycleOwner;

import com.google.mlkit.vision.barcode.BarcodeScanner;
import com.google.mlkit.vision.barcode.BarcodeScannerOptions;
import com.google.mlkit.vision.barcode.BarcodeScanning;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.common.InputImage;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Built-in QR scanner for the pairing link. Camera frames are analysed on the phone (ML Kit runs
 * on-device); only a recognised code leaves this screen, as the activity result text. Nothing is stored,
 * and the camera exists only for as long as this screen is open.
 */
public class ScanActivity extends ComponentActivity {
    static final String EXTRA_TEXT = "text";

    private final AtomicBoolean done = new AtomicBoolean(false);
    private ExecutorService executor;
    private BarcodeScanner scanner;
    private ProcessCameraProvider provider;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        boolean debuggable = (getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        if (!debuggable) getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        setContentView(root);

        PreviewView preview = new PreviewView(this);
        preview.setScaleType(PreviewView.ScaleType.FILL_CENTER);
        root.addView(preview, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        TextView hint = new TextView(this);
        hint.setText("Наведите камеру на QR-код из AIDE на компьютере");
        hint.setTextColor(Color.WHITE);
        hint.setTextSize(16);
        hint.setPadding(48, 32, 48, 32);
        hint.setBackgroundColor(Color.parseColor("#99000000"));
        root.addView(hint, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));

        Button cancel = new Button(this);
        cancel.setText("Отмена");
        cancel.setOnClickListener(v -> finish());
        FrameLayout.LayoutParams cancelLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.END);
        cancelLp.topMargin = 24;
        cancelLp.rightMargin = 24;
        root.addView(cancel, cancelLp);

        executor = Executors.newSingleThreadExecutor();
        scanner = BarcodeScanning.getClient(new BarcodeScannerOptions.Builder()
                .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
                .build());
        ProcessCameraProvider.getInstance(this).addListener(() -> {
            try {
                provider = ProcessCameraProvider.getInstance(this).get();
                startCamera(preview);
            } catch (Exception e) {
                finish();
            }
        }, ContextCompat.getMainExecutor(this));
    }

    private void startCamera(PreviewView preview) {
        try {
            Preview cameraPreview = new Preview.Builder().build();
            cameraPreview.setSurfaceProvider(preview.getSurfaceProvider());

            ImageAnalysis analysis = new ImageAnalysis.Builder()
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .build();
            analysis.setAnalyzer(executor, image -> {
                try {
                    android.media.Image media = image.getImage();
                    if (media == null) {
                        image.close();
                        return;
                    }
                    InputImage input = InputImage.fromMediaImage(media, image.getImageInfo().getRotationDegrees());
                    scanner.process(input)
                            .addOnSuccessListener(barcodes -> {
                                for (Barcode barcode : barcodes) {
                                    String value = barcode.getRawValue();
                                    if (value != null && !value.isEmpty() && done.compareAndSet(false, true)) {
                                        Intent out = new Intent();
                                        out.putExtra(EXTRA_TEXT, value);
                                        setResult(RESULT_OK, out);
                                        finish();
                                        break;
                                    }
                                }
                            })
                            .addOnCompleteListener(task -> image.close());
                } catch (Exception e) {
                    image.close();
                }
            });

            LifecycleOwner owner = this;
            provider.unbindAll();
            provider.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, cameraPreview, analysis);
        } catch (Exception e) {
            finish();
        }
    }

    @Override
    protected void onDestroy() {
        if (provider != null) provider.unbindAll();
        if (scanner != null) scanner.close();
        if (executor != null) executor.shutdownNow();
        super.onDestroy();
    }
}
