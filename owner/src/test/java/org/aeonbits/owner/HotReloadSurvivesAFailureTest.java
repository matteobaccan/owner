/*
 * Copyright (c) 2012-2026, Luigi R. Viggiano, Matteo Baccan
 * All rights reserved.
 *
 * This software is distributable under the BSD license.
 * See the terms of the BSD license in the documentation provided with this software.
 */
package org.aeonbits.owner;

import org.aeonbits.owner.Config.HotReload;
import org.aeonbits.owner.Config.Sources;
import org.aeonbits.owner.util.LogCapture;
import org.aeonbits.owner.util.TimeProviderForTest;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.mockito.ArgumentCaptor;

import java.io.File;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Properties;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.logging.Level;
import java.util.logging.LogRecord;

import static java.nio.charset.StandardCharsets.UTF_8;
import static java.util.concurrent.TimeUnit.SECONDS;
import static org.aeonbits.owner.Config.HotReloadType.ASYNC;
import static org.aeonbits.owner.TestConstants.RESOURCES_DIR;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

/**
 * A failing reload must not take the schedule down with it.
 * <p>
 * {@link ScheduledExecutorService#scheduleAtFixedRate scheduleAtFixedRate} suppresses every later run of a
 * task that throws, so without care one malformed source would stop a configuration reloading for the rest
 * of the life of the process, while it went on answering with whatever values it happened to hold and
 * nothing anywhere said so.
 * </p>
 * <p>
 * The scheduler here is a stand-in that only records the task, and the clock is the one the tests control,
 * so a check happens exactly when the test asks for one and never a moment otherwise.
 * </p>
 *
 * @author Matteo Baccan
 */
public class HotReloadSurvivesAFailureTest {

    private static final String DIR = RESOURCES_DIR + "/hotreload";
    private static final String SOURCE = DIR + "/HotReloadSurvivesAFailure.env";
    /**
     * A line that assigns nothing. Note that it is not a quoting mistake: under the dialect the loader reads
     * by default a quote is an ordinary character, so an unbalanced one is a value and not an error.
     */
    private static final String BROKEN = "this line assigns nothing";

    @Sources("file:" + SOURCE)
    @HotReload(value = 1, unit = SECONDS, type = ASYNC)
    interface WatchedConfig extends Config {
        String host();
    }

    private LogCapture capture;
    private TimeProviderForTest time;
    private long lastModified;

    @Before
    public void before() throws IOException {
        new File(DIR).mkdirs();
        lastModified = System.currentTimeMillis();
        write("host=first");

        time = new TimeProviderForTest();
        time.setup();

        // what these tests are about is what the library says when something went wrong, so the capture
        // listens from WARNING: since 2.0.0 the same logger also reports what was decided, at CONFIG,
        // which is a different subject and would otherwise be counted as if it were a failure
        capture = LogCapture.of(PropertiesManager.class, Level.ALL);
    }

    @After
    public void after() {
        capture.close();
        time.tearDown();
        new File(SOURCE).delete();
    }

    /**
     * The warnings about {@link WatchedConfig} only. The logger is shared by every configuration in the JVM,
     * and an ASYNC one created by another test class keeps running on the factory's scheduler after that
     * class is done: once its source is deleted it warns that it cannot read it, from its own thread, and
     * such a line may land while this test is listening.
     */
    private List<LogRecord> warnings() {
        List<LogRecord> kept = new ArrayList<>();
        for (LogRecord line : capture.linesFrom(Level.WARNING))
            if (line.getMessage().contains(WatchedConfig.class.getName()))
                kept.add(line);
        return kept;
    }

    private static String messages(List<LogRecord> lines) {
        StringBuilder text = new StringBuilder();
        for (LogRecord line : lines)
            text.append(line.getMessage()).append('\n');
        return text.toString();
    }

    private void write(String line) throws IOException {
        File file = new File(SOURCE);
        try (Writer writer = new OutputStreamWriter(Files.newOutputStream(file.toPath()), UTF_8)) {
            writer.write(line);
            writer.write("\n");
        }
        // the watcher compares modification times, and the file system may not have the resolution to tell
        // two writes of this test apart on its own
        lastModified += 10_000;
        assertTrue(file.setLastModified(lastModified));
    }

    /** Rewrites the source and lets enough of the controlled clock pass for the next check to be due. */
    private void rewrite(String line) throws IOException {
        write(line);
        time.elapse(10, SECONDS);
    }

    /**
     * Builds the configuration against a scheduler that records the task instead of running it, and hands
     * that task back so a check can be made to happen on demand.
     */
    private Runnable scheduledCheck() {
        ScheduledExecutorService scheduler = mock(ScheduledExecutorService.class);
        configuration = new DefaultFactory(scheduler, new Properties()).create(WatchedConfig.class);

        ArgumentCaptor<Runnable> task = ArgumentCaptor.forClass(Runnable.class);
        verify(scheduler).scheduleAtFixedRate(task.capture(), anyLong(), anyLong(), any(TimeUnit.class));
        return task.getValue();
    }

    private WatchedConfig configuration;

    @Test
    public void testAFailedReloadDoesNotEscapeAndDoesNotStopTheSchedule() throws IOException {
        Runnable check = scheduledCheck();
        assertEquals("first", configuration.host());

        // the loader refuses the file rather than reading half of it
        rewrite(BROKEN);
        check.run();

        assertEquals("the values already held must survive a failed reload", "first", configuration.host());
        assertEquals(1, warnings().size());
        assertEquals(Level.WARNING, warnings().get(0).getLevel());
        assertTrue(warnings().get(0).getMessage(),
                warnings().get(0).getMessage().contains(WatchedConfig.class.getName()));

        // the schedule is intact, so a source that comes right is picked up
        rewrite("host=second");
        check.run();
        assertEquals("second", configuration.host());
    }

    /** A broken source is checked at the hot reload interval, and must not be logged at that rate. */
    @Test
    public void testTheSameFailureIsReportedOnce() throws IOException {
        Runnable check = scheduledCheck();

        for (int i = 0; i < 3; i++) {
            rewrite(BROKEN);
            check.run();
        }

        assertEquals("the same failure should be named once", 1, warnings().size());
    }

    /** Once it has cleared, the same fault returning is news again. */
    @Test
    public void testTheFailureIsReportedAgainAfterARecovery() throws IOException {
        Runnable check = scheduledCheck();

        rewrite(BROKEN);
        check.run();
        rewrite("host=recovered");
        check.run();
        rewrite(BROKEN);
        check.run();

        assertEquals("recovered", configuration.host());
        assertEquals(2, warnings().size());
    }

    @Test
    public void testASuccessfulReloadSaysNothing() throws IOException {
        Runnable check = scheduledCheck();

        rewrite("host=second");
        check.run();

        assertEquals("second", configuration.host());
        assertTrue(messages(warnings()), warnings().isEmpty());
    }
}
