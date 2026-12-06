package dev.aide.remote;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * AIDE on the phone: a thin shell around the remote page that AIDE serves from the computer. The app holds no
 * secrets of its own: the only things kept are the tunnel address and the WebView's cookie (the session the
 * computer approved). The page is shown only for an https address of a Cloudflare tunnel, and never leaves its host.
 */
public class MainActivity extends Activity {
    private static final String PREFS = "aide";
    private static final String KEY_BASE = "base";
    private static final int BG = Color.parseColor("#121212");
    private static final int PANEL = Color.parseColor("#1C1C1E");
    private static final int INK = Color.parseColor("#ECECEC");
    private static final int DIM = Color.parseColor("#8E8E93");
    private static final int ACCENT = Color.parseColor("#5EEAD4");

    private LinearLayout root;
    private WebView web;
    private Link current;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        // The chat can hold anything: no screenshots and no preview in the app switcher (a debug build is for testing).
        boolean debuggable = (getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        if (!debuggable) getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(BG);
        setContentView(root);
        if (!handleIntent(getIntent())) {
            Link saved = Link.parse(getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_BASE, ""));
            if (saved != null) open(saved); else showLauncher(null);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleIntent(intent);
    }

    /** A link from the camera or a message: asks before opening a host that is not the saved one. */
    private boolean handleIntent(Intent intent) {
        if (intent == null) return false;
        String text = null;
        if (Intent.ACTION_VIEW.equals(intent.getAction()) && intent.getData() != null) text = intent.getData().toString();
        else if (Intent.ACTION_SEND.equals(intent.getAction())) text = intent.getStringExtra(Intent.EXTRA_TEXT);
        if (text == null) return false;
        Link link = Link.parse(text);
        if (link == null) {
            showLauncher("Это не ссылка из AIDE.");
            return true;
        }
        confirmAndOpen(link);
        return true;
    }

    private void confirmAndOpen(final Link link) {
        Link saved = Link.parse(getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_BASE, ""));
        if (saved != null && saved.host.equals(link.host)) {
            open(link);
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle("Подключиться к AIDE?")
                .setMessage("Адрес компьютера:\n" + link.host + "\n\nОткрывайте только ссылки, которые показала ваша AIDE. На компьютере вы подтвердите подключение отдельно.")
                .setPositiveButton("Подключиться", (d, w) -> open(link))
                .setNegativeButton("Отмена", (d, w) -> {
                    if (current == null) showLauncher(null);
                })
                .show();
    }

    /* ───────────── Экран ввода ───────────── */

    private TextView text(String value, int size, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(value);
        t.setTextSize(size);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    private void showLauncher(String problem) {
        releaseWeb();
        root.removeAllViews();
        root.setPadding(48, 96, 48, 48);
        root.addView(text("AIDE", 28, ACCENT, true));
        TextView hint = text("Откройте на компьютере «Настройки → Агент → Удалённое управление» и вставьте ссылку сюда. "
                + "Ссылку из QR-кода можно отсканировать камерой телефона: она откроется в этом приложении.", 15, DIM, false);
        hint.setPadding(0, 24, 0, 24);
        root.addView(hint);
        final EditText input = new EditText(this);
        input.setHint("https://….trycloudflare.com/#…");
        input.setHintTextColor(DIM);
        input.setTextColor(INK);
        input.setBackgroundColor(PANEL);
        input.setPadding(32, 32, 32, 32);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setSingleLine(true);
        root.addView(input);
        if (problem != null) {
            TextView error = text(problem, 14, Color.parseColor("#F87171"), false);
            error.setPadding(0, 16, 0, 0);
            root.addView(error);
        }
        Button go = new Button(this);
        go.setText("Подключиться");
        go.setOnClickListener(v -> {
            Link link = Link.parse(input.getText().toString().trim());
            if (link == null) showLauncher("Нужна ссылка вида https://….trycloudflare.com/#… из AIDE.");
            else confirmAndOpen(link);
        });
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = 32;
        root.addView(go, lp);
    }

    /* ───────────── Страница ───────────── */

    private void releaseWeb() {
        if (web != null) {
            web.stopLoading();
            web.destroy();
            web = null;
        }
        current = null;
    }

    private void open(final Link link) {
        releaseWeb();
        current = link;
        // Only the address is kept, never the one-time code.
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_BASE, link.base).apply();
        root.removeAllViews();
        root.setPadding(0, 0, 0, 0);

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(PANEL);
        bar.setPadding(24, 16, 16, 16);
        TextView title = text(link.host, 12, DIM, false);
        title.setSingleLine(true);
        bar.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        Button change = new Button(this);
        change.setText("Сменить");
        change.setOnClickListener(v -> showLauncher(null));
        bar.addView(change);
        Button forget = new Button(this);
        forget.setText("Забыть");
        forget.setOnClickListener(v -> forget());
        bar.addView(forget);
        root.addView(bar);

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true); // the page is a script
        s.setDomStorageEnabled(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSaveFormData(false);
        s.setSupportMultipleWindows(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(web, false);
        web.setBackgroundColor(BG);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                // Other hosts, other schemes and downloads are not opened here.
                return current == null || !current.allows(request.getUrl().toString());
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    showLauncher("Не удалось открыть страницу. Проверьте, что AIDE на компьютере запущена и удалённое управление включено, и вставьте ссылку заново.");
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                showLauncher("Страница остановилась. Подключитесь ещё раз.");
                return true;
            }
        });
        root.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        web.loadUrl(link.full);
    }

    /** Removes the address and the session from the phone. The computer keeps its own list of devices. */
    private void forget() {
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().remove(KEY_BASE).apply();
        CookieManager.getInstance().removeAllCookies(null);
        CookieManager.getInstance().flush();
        WebStorage.getInstance().deleteAllData();
        showLauncher(null);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack(); else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        releaseWeb();
        super.onDestroy();
    }
}
