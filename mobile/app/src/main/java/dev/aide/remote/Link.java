package dev.aide.remote;

import java.net.URI;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * An AIDE link: an http or https address of the computer running AIDE — a Cloudflare tunnel, a public
 * domain, or a local-network address (localhost, a private IP, a .local name), with any port.
 * Plain http is accepted only for local addresses; a public address must use https.
 */
final class Link {
    private static final Pattern URL = Pattern.compile("https?://[^\\s\"'<>]+", Pattern.CASE_INSENSITIVE);
    private static final Pattern CODE = Pattern.compile("[A-Za-z0-9_-]{16,200}");
    private static final Pattern LABEL = Pattern.compile("[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?");

    /** scheme://host[:port]/ : what is kept between launches (no pairing code). */
    final String base;
    /** The full link including the one-time code after "#", used for the first load only. */
    final String full;
    /** The bare hostname (lowercase; IPv6 without brackets), for comparisons. */
    final String host;
    /** scheme://host[:port] as shown to the person (IPv6 in brackets). */
    final String display;
    final String scheme;
    /** Effective port (the scheme default when the link has none). */
    final int port;

    private Link(String scheme, String host, int port, boolean explicitPort, String code) {
        this.scheme = scheme;
        this.host = host;
        this.port = port;
        String shownHost = host.contains(":") ? "[" + host + "]" : host;
        String origin = scheme + "://" + shownHost + (explicitPort ? ":" + port : "");
        this.display = origin;
        this.base = origin + "/";
        this.full = code == null ? base : base + "#" + code;
    }

    /** The first valid AIDE link inside {@code text} (a shared message may hold more text), or null. */
    static Link parse(String text) {
        if (text == null || text.length() > 4000) return null;
        Matcher m = URL.matcher(text);
        while (m.find()) {
            Link link = parseOne(m.group().replaceAll("[.,;)]+$", ""));
            if (link != null) return link;
        }
        // A bare local address pasted by hand, without a scheme: "192.168.1.5:5000/#…".
        String trimmed = text.trim();
        if (!trimmed.contains("://")) {
            Link link = parseOne("http://" + trimmed);
            if (link != null) return link;
            return parseOne("https://" + trimmed);
        }
        return null;
    }

    private static Link parseOne(String raw) {
        try {
            URI uri = new URI(raw);
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            if (!scheme.equals("http") && !scheme.equals("https")) return null;
            if (uri.getUserInfo() != null || uri.getQuery() != null) return null;
            String host = uri.getHost();
            if (host == null) return null;
            host = host.toLowerCase(Locale.ROOT);
            // URI.getHost keeps the brackets on an IPv6 literal: "[::1]".
            if (host.startsWith("[") && host.endsWith("]")) host = host.substring(1, host.length() - 1);
            if (host.endsWith(".") && !host.contains(":")) host = host.substring(0, host.length() - 1);
            if (!validHost(host)) return null;
            int port = uri.getPort();
            boolean explicit = port != -1;
            if (explicit && (port < 1 || port > 65535)) return null;
            int effective = explicit ? port : (scheme.equals("https") ? 443 : 80);
            String path = uri.getRawPath();
            if (path != null && !path.isEmpty() && !path.equals("/")) return null;
            String code = uri.getRawFragment();
            // The code is a URL-safe token; anything else is not a link from AIDE.
            if (code != null && !CODE.matcher(code).matches()) return null;
            // Plain http only inside the local network; a public address must be encrypted.
            if (scheme.equals("http") && !isLocalHost(host)) return null;
            return new Link(scheme, host, effective, explicit, code);
        } catch (Exception e) {
            return null;
        }
    }

    private static boolean validHost(String host) {
        if (host.isEmpty() || host.length() > 253) return false;
        if (host.contains(":")) {
            // An IPv6 literal (URI.getHost has already stripped the brackets).
            return host.matches("[0-9a-f.:%]+");
        }
        for (String label : host.split("\\.", -1)) {
            if (!LABEL.matcher(label).matches()) return false;
        }
        return true;
    }

    /** localhost, a private/link-local IP, a .local name, or a single-label machine name. */
    static boolean isLocalHost(String host) {
        if (host.equals("localhost") || host.endsWith(".local")) return true;
        if (host.contains(":")) {
            // IPv6 loopback, unique-local fc00::/7, link-local fe80::/10.
            return host.equals("::1")
                    || host.startsWith("fe8") || host.startsWith("fe9")
                    || host.startsWith("fea") || host.startsWith("feb")
                    || host.startsWith("fc") || host.startsWith("fd");
        }
        if (!host.contains(".")) return true;
        int[] ip = ipv4(host);
        if (ip == null) return false;
        return ip[0] == 0 || ip[0] == 10 || ip[0] == 127
                || (ip[0] == 192 && ip[1] == 168)
                || (ip[0] == 172 && ip[1] >= 16 && ip[1] <= 31)
                || (ip[0] == 169 && ip[1] == 254);
    }

    private static int[] ipv4(String host) {
        String[] parts = host.split("\\.", -1);
        if (parts.length != 4) return null;
        int[] out = new int[4];
        for (int i = 0; i < 4; i++) {
            String part = parts[i];
            if (part.isEmpty() || part.length() > 3) return null;
            for (int j = 0; j < part.length(); j++) {
                char c = part.charAt(j);
                if (c < '0' || c > '9') return null;
            }
            int value = Integer.parseInt(part);
            if (value > 255) return null;
            out[i] = value;
        }
        return out;
    }

    /** May the page navigate to this address? Only the same origin: scheme, host and port (any path). */
    boolean allows(String url) {
        try {
            URI uri = new URI(url);
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            if (!scheme.equals(this.scheme) || uri.getHost() == null) return false;
            String otherHost = uri.getHost().toLowerCase(Locale.ROOT);
            if (otherHost.startsWith("[") && otherHost.endsWith("]")) otherHost = otherHost.substring(1, otherHost.length() - 1);
            int otherPort = uri.getPort() != -1 ? uri.getPort() : (scheme.equals("https") ? 443 : 80);
            return otherHost.equals(host) && otherPort == port;
        } catch (Exception e) {
            return false;
        }
    }
}
