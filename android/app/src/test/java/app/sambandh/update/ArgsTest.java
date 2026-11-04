package app.sambandh.update;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class ArgsTest {
    @Test
    public void readsASizeTheBridgeKeptAsAnInteger() {
        // What org.json makes of {"size": 13253638}, the v0.2.0 APK: getLong answered null for it.
        assertEquals(Long.valueOf(13253638L), Args.size(Integer.valueOf(13253638)));
    }

    @Test
    public void readsLongsAndWholeDoubles() {
        assertEquals(Long.valueOf(5_000_000_000L), Args.size(Long.valueOf(5_000_000_000L)));
        assertEquals(Long.valueOf(871007L), Args.size(Double.valueOf(871007.0)));
        assertEquals(Long.valueOf(0L), Args.size(Integer.valueOf(0)));
    }

    @Test
    public void refusesWhatIsNotAByteCount() {
        assertNull(Args.size(null));
        assertNull(Args.size("13253638"));
        assertNull(Args.size(Integer.valueOf(-1)));
        assertNull(Args.size(Double.valueOf(12.5)));
        assertNull(Args.size(Double.valueOf(Double.POSITIVE_INFINITY)));
        assertNull(Args.size(Double.valueOf(Double.NaN)));
    }
}
