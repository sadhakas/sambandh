package app.sambandh.update;

/** Plugin call arguments as the Capacitor bridge delivers them. */
final class Args {
    private Args() {}

    /**
     * A byte count from the web side, or null when it is not one. The bridge parses the call's JSON
     * with org.json, which keeps a whole number that fits an int as an Integer, and
     * PluginCall.getLong answers null for anything but a Long: every real file size was refused.
     */
    static Long size(Object value) {
        if (!(value instanceof Number)) return null;
        double d = ((Number) value).doubleValue();
        if (d < 0 || d != Math.floor(d) || Double.isInfinite(d)) return null;
        return ((Number) value).longValue();
    }
}
