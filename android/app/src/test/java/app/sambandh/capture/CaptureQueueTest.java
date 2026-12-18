package app.sambandh.capture;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

public class CaptureQueueTest {
    private static Capture capture(String id, String account, String name, String phone, String about) {
        return new Capture(id, account, name, phone, about);
    }

    @Test
    public void keepsWhatWasTypedThroughTheFile() {
        List<Capture> back = CaptureQueue.decode(CaptureQueue.encode(Arrays.asList(
            capture("c1", "a1", "Asha\\Rao", "+91 98765 43210", "met\tat the fair\nsecond"),
            capture("c2", "a2", "रवि", "", ""))));
        assertEquals(2, back.size());
        assertEquals("Asha\\Rao", back.get(0).name);
        assertEquals("+91 98765 43210", back.get(0).phone);
        assertEquals("met\tat the fair\nsecond", back.get(0).about);
        assertEquals("a2", back.get(1).accountId);
        assertEquals("रवि", back.get(1).name);
        assertEquals("", back.get(1).about);
    }

    @Test
    public void leavesOutLinesThatAreNotACapture() {
        assertEquals(0, CaptureQueue.decode(null).size());
        assertEquals(0, CaptureQueue.decode("only\ttwo\n\n\ta1\tno id\t\t\n").size());
    }

    @Test
    public void cleansAFieldToOneBoundedLine() {
        assertEquals("Asha Rao", CaptureQueue.clean("  Asha\nRao \t", CaptureQueue.MAX_NAME));
        assertEquals("", CaptureQueue.clean(null, 10));
        assertEquals("abcd", CaptureQueue.clean("abcd efgh", 5));
    }

    @Test
    public void anAccountThatLeftTakesOnlyItsOwnCaptures() {
        List<Capture> all = Arrays.asList(
            capture("c1", "a1", "One", "", ""), capture("c2", "a2", "Two", "", ""), capture("c3", "a1", "Three", "", ""));
        List<Capture> kept = CaptureQueue.ofAccounts(all, Collections.singletonList("a2"));
        assertEquals(1, kept.size());
        assertEquals("c2", kept.get(0).id);
        assertEquals(2, CaptureQueue.count(all, "a1"));
        assertEquals(2, CaptureQueue.without(all, Collections.singletonList("c2")).size());
    }
}
