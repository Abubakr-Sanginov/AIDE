package dev.aide.remote;

import java.net.URI;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** An AIDE link: only an https address of a Cloudflare quick tunnel, nothing else is ever opened in the app. */
final class Link {
    private static final Pattern URL = Pattern.compile("https://[^\\s\"'<>]+", Pattern.CASE_INSENSITIVE);
    private static final Pattern HOST = Pattern.compile("^[a-z0-9]([a-z0-9-]{0,60}[a-z0-9])?\\.trycloudflare\\.com$");

    /** https://host/ : what is kept between launches (no pairing code). */
    final String base;
    /** The full link including the one-time code after "#", used for the first load only. */
    final String full;
    final String host;

    private Link(String base, String full, String host) {
        this.base = base;
        this.full = full;
        this.host = host;
    }

    /** The first valid AIDE link inside {@code text} (a shared message may hold more text), or null. */
    static Link parse(String text) {
        if (text == null || text.length() > 4000) return null;
        Matcher m = URL.matcher(text);
        while (m.find()) {
            Link link = parseOne(m.group().replaceAll("[.,;)]+$", ""));
            if (link != null) return link;
        }
        return null;
    }

    private static Link parseOne(String raw) {
        try {
            URI uri = new URI(raw);
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getUserInfo() != null || uri.getPort() != -1) return null;
            if (!HOST.matcher(host).matches()) return null;
            String path = uri.getRawPath();
            if (path != null && !path.isEmpty() && !path.equals("/")) return null;
            String code = uri.getRawFragment();
            // The code is a URL-safe token; anything else is not a link from AIDE.
            if (code != null && !code.matches("[A-Za-z0-9_-]{16,200}")) return null;
            String base = "https://" + host + "/";
            return new Link(base, code == null ? base : base + "#" + code, host);
        } catch (Exception e) {
            return null;
        }
    }

    /** May the page navigate to this address? Only the same host over https. */
    boolean allows(String url) {
        Link other = parseOne(url);
        return other != null && other.host.equals(host);
    }
}
