package app.sambandh.update;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.HashSet;
import org.junit.Test;

public class BundleStateTest {
    private static BundleState installed() {
        BundleState s = new BundleState();
        s.boot("4:100");
        return s;
    }

    @Test
    public void confirmedBundleIsKeptAcrossStarts() {
        BundleState s = installed();
        s.apply("1.2.0");
        s.ready();
        assertEquals(BundleState.Boot.KEEP, s.boot("4:100"));
        assertEquals("1.2.0", s.current);
        assertNull(s.rolledBack);
    }

    @Test
    public void bundleThatNeverStartedIsRevertedToTheBuiltInOne() {
        BundleState s = installed();
        s.apply("1.2.0");
        assertEquals(BundleState.Boot.REVERTED, s.boot("4:100"));
        assertNull(s.current);
        assertEquals("1.2.0", s.rolledBack);
        assertFalse(s.trial);
    }

    @Test
    public void bundleThatNeverStartedIsRevertedToThePreviousOne() {
        BundleState s = installed();
        s.apply("1.2.0");
        s.ready();
        s.apply("1.3.0");
        assertEquals(new HashSet<>(Arrays.asList("1.2.0", "1.3.0")), s.keep(null));
        assertEquals(BundleState.Boot.REVERTED, s.boot("4:100"));
        assertEquals("1.2.0", s.current);
        assertNull(s.previous);
        assertEquals("1.3.0", s.rolledBack);
    }

    @Test
    public void newApkStartsFromItsOwnBundle() {
        BundleState s = installed();
        s.apply("1.2.0");
        s.ready();
        assertEquals(BundleState.Boot.RESET, s.boot("5:200"));
        assertNull(s.current);
        assertNull(s.previous);
        assertTrue(s.keep(null).isEmpty());
    }

    @Test
    public void manualRollbackGoesBackOnce() {
        BundleState s = installed();
        s.apply("1.2.0");
        s.ready();
        s.apply("1.3.0");
        s.ready();
        s.rollback();
        assertEquals("1.2.0", s.current);
        assertNull(s.previous);
        assertEquals(BundleState.Boot.KEEP, s.boot("4:100"));
    }

    @Test
    public void onlyReleaseVersionsNameABundleDirectory() {
        assertTrue(BundleState.validVersion("1.2.3"));
        assertTrue(BundleState.validVersion("1.2.3-rc.1"));
        assertFalse(BundleState.validVersion("../1.2.3"));
        assertFalse(BundleState.validVersion("1.2"));
        assertFalse(BundleState.validVersion(null));
    }
}
