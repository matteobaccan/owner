/*
 * Copyright (c) 2012-2026, Luigi R. Viggiano, Matteo Baccan
 * All rights reserved.
 *
 * This software is distributable under the BSD license.
 * See the terms of the BSD license in the documentation provided with this software.
 */
package org.aeonbits.owner.util.bytesize;

import org.junit.Test;

import static org.aeonbits.owner.util.bytesize.ByteSizeStandard.IEC;
import static org.aeonbits.owner.util.bytesize.ByteSizeStandard.SI;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InvalidObjectException;
import java.io.ObjectInputStream;
import java.io.ObjectOutputStream;
import java.io.Serializable;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

import static java.util.Arrays.asList;
import static org.junit.Assert.*;
import static org.junit.Assume.assumeNoException;

public class ByteSizeTest {
    @Test
    public void testBasics(){
        assertEquals(1, new ByteSize(1, ByteSizeUnit.BYTES).getBytesAsLong());

        BigInteger siBytes = BigInteger.valueOf(1000);
        BigInteger iecBytes = BigInteger.valueOf(1024);

        for (ByteSizeUnit bsu : ByteSizeUnit.values()) {
            if (bsu == ByteSizeUnit.BYTES) {
                assertEquals(1, new ByteSize(1, bsu).getBytesAsLong());
            } else if (bsu.isIEC()) {
                assertEquals(iecBytes, new ByteSize(1, bsu).getBytes());
                iecBytes = iecBytes.multiply(BigInteger.valueOf(1024));
            } else if (bsu.isSI()) {
                assertEquals(siBytes, new ByteSize(1, bsu).getBytes());
                siBytes = siBytes.multiply(BigInteger.valueOf(1000));
            }
        }
    }

    @Test
    public void testConversion(){
        assertEquals(new ByteSize(0.5, ByteSizeUnit.GIGABYTES), new ByteSize(500, ByteSizeUnit.MEGABYTES).convertTo(ByteSizeUnit.GIGABYTES));
        assertEquals(new ByteSize(9.765625, ByteSizeUnit.KIBIBYTES), new ByteSize(10, ByteSizeUnit.KILOBYTES).convertTo(ByteSizeUnit.KIBIBYTES));
        assertEquals(new ByteSize(10, ByteSizeUnit.MEGABYTES), new ByteSize(10, ByteSizeUnit.MEGABYTES).convertTo(ByteSizeUnit.MEGABYTES));
        ByteSize bs = new ByteSize(1, ByteSizeUnit.BYTES).convertTo(ByteSizeUnit.ZETTABYTES);
        assertEquals(1, bs.getBytesAsLong());
        assertEquals(new ByteSize(1, ByteSizeUnit.BYTES), bs.convertTo(ByteSizeUnit.BYTES));
    }

    /**
     * The other half of the rounding defect, and the one that reported a wrong size rather than merging
     * two right ones: <code>convertTo</code> rounded the byte count towards positive infinity before
     * dividing, so a size with a fraction of a byte in it came back larger than it went in — even when
     * the unit asked for was the one it was already written in.
     */
    @Test
    public void convertingAFractionOfAByteKeepsTheSize(){
        ByteSize oneAndAHalf = new ByteSize("1.5", ByteSizeUnit.BYTES);

        assertEquals("1.5 B", oneAndAHalf.convertTo(ByteSizeUnit.BYTES).toString());
        assertEquals(oneAndAHalf, oneAndAHalf.convertTo(ByteSizeUnit.KILOBYTES));
        assertEquals(oneAndAHalf, oneAndAHalf.convertTo(ByteSizeUnit.KIBIBYTES).convertTo(ByteSizeUnit.BYTES));
    }

    @Test
    public void testEquality(){
        assertEquals(new ByteSize(500, ByteSizeUnit.MEGABYTES), new ByteSize(0.5, ByteSizeUnit.GIGABYTES));
        assertEquals(new ByteSize(500, ByteSizeUnit.MEBIBYTES), new ByteSize("0.48828125", ByteSizeUnit.GIBIBYTES));
    }

    @Test
    public void testLongConstructor(){
        ByteSize bs = new ByteSize(1024L);
        assertEquals(1024L, bs.getBytesAsLong());
        assertEquals(new ByteSize(1, ByteSizeUnit.KIBIBYTES), bs);
    }

    @Test
    public void testGetBytesAsInt(){
        assertEquals(2048, new ByteSize(2, ByteSizeUnit.KIBIBYTES).getBytesAsInt());
        assertEquals(42, new ByteSize(42L).getBytesAsInt());
    }

    @Test
    public void testGetBytesAsIntOverflow(){
        try {
            new ByteSize(1, ByteSizeUnit.TERABYTES).getBytesAsInt();
            fail("expected ArithmeticException");
        } catch (ArithmeticException expected) {
            // a terabyte does not fit in an int
        }
    }

    @Test
    public void testToString(){
        assertEquals("10 B", new ByteSize(10L).toString());
        assertEquals("1.5 MB", new ByteSize(1.5, ByteSizeUnit.MEGABYTES).toString());
        assertEquals("512 KiB", new ByteSize("512", ByteSizeUnit.KIBIBYTES).toString());
    }

    @Test
    public void testEqualsSpecialCases(){
        ByteSize bs = new ByteSize(1, ByteSizeUnit.MEGABYTES);
        assertEquals(bs, bs);
        assertNotEquals(bs, null);
        assertNotEquals(bs, "1 MB");
        assertNotEquals(bs, new ByteSize(2, ByteSizeUnit.MEGABYTES));
    }

    @Test
    public void testHashCode(){
        ByteSize first = new ByteSize(1, ByteSizeUnit.MEGABYTES);
        ByteSize second = new ByteSize(1, ByteSizeUnit.MEGABYTES);
        assertEquals(first.hashCode(), second.hashCode());
        assertEquals(first.hashCode(), first.hashCode());
    }

    // -------------------------------------------------------------------------------------------------
    // the equals/hashCode contract
    //
    // equals compares the number of bytes, so two instances written in different units, or with a
    // different scale, are equal. Every one of those pairs must therefore agree on the hash code: the
    // test above only ever compared instances built the same way, which is why it kept passing while
    // the contract was broken.
    // -------------------------------------------------------------------------------------------------

    @Test
    public void equalSizesWrittenInDifferentUnitsShareTheHashCode(){
        ByteSize oneMegabyte = new ByteSize(1, ByteSizeUnit.MEGABYTES);
        ByteSize aMillionBytes = new ByteSize(1000000L, ByteSizeUnit.BYTES);

        assertEquals(oneMegabyte, aMillionBytes);
        assertEquals("equal objects must have equal hash codes",
                oneMegabyte.hashCode(), aMillionBytes.hashCode());
    }

    @Test
    public void equalSizesWrittenWithADifferentScaleShareTheHashCode(){
        ByteSize withDecimals = new ByteSize("1.0", ByteSizeUnit.BYTES);
        ByteSize withoutDecimals = new ByteSize("1", ByteSizeUnit.BYTES);

        assertEquals(withDecimals, withoutDecimals);
        assertEquals("equal objects must have equal hash codes",
                withDecimals.hashCode(), withoutDecimals.hashCode());
    }

    @Test
    public void aByteSizeWorksAsAKeyOfAHashMap(){
        Map<ByteSize, String> map = new HashMap<>();
        map.put(new ByteSize(1, ByteSizeUnit.MEGABYTES), "a megabyte");

        assertEquals("a megabyte", map.get(new ByteSize(1000000L, ByteSizeUnit.BYTES)));
        assertEquals("a megabyte", map.get(new ByteSize(1, ByteSizeUnit.MEGABYTES)));
        assertNull(map.get(new ByteSize(1, ByteSizeUnit.MEBIBYTES)));
    }

    @Test
    public void aSetHoldsOneEntryPerSizeRatherThanPerSpelling(){
        Set<ByteSize> sizes = new HashSet<>();
        sizes.add(new ByteSize(1, ByteSizeUnit.MEGABYTES));
        sizes.add(new ByteSize(1000000L, ByteSizeUnit.BYTES));
        sizes.add(new ByteSize("1000.0", ByteSizeUnit.KILOBYTES));

        assertEquals(1, sizes.size());
    }

    @Test
    public void differentSizesAreNotEqual(){
        assertNotEquals(new ByteSize(1, ByteSizeUnit.MEGABYTES), new ByteSize(1, ByteSizeUnit.MEBIBYTES));
        assertNotEquals(new ByteSize(1, ByteSizeUnit.MEGABYTES).hashCode(),
                new ByteSize(1, ByteSizeUnit.MEBIBYTES).hashCode());
    }

    // -------------------------------------------------------------------------------------------------
    // identity is decided on the exact number of bytes, not on the rounded one
    //
    // getBytes() rounds towards positive infinity so that a buffer sized from it is never too small, and
    // equals used to be built on that: below one byte every value rounded to the same 1, so 0.4 B and
    // 0.6 B were the same size, a HashSet of the two held one element, and compareTo agreed with all of
    // it. A fraction of a byte is an odd thing to write - which is why this went unnoticed - but the
    // rounding exists to keep an allocation safe and has no business deciding what is the same value.
    // -------------------------------------------------------------------------------------------------

    @Test
    public void twoFractionsOfAByteThatRoundAlikeAreStillDifferentSizes(){
        ByteSize smaller = new ByteSize("0.4", ByteSizeUnit.BYTES);
        ByteSize larger = new ByteSize("0.6", ByteSizeUnit.BYTES);

        assertEquals("both still round up to the one byte a caller would allocate",
                BigInteger.ONE, smaller.getBytes());
        assertEquals(BigInteger.ONE, larger.getBytes());

        assertNotEquals(smaller, larger);
        assertTrue("and they are ordered by what they are, not by what they round to",
                smaller.compareTo(larger) < 0);
    }

    @Test
    public void aSetOfFractionsOfAByteHoldsEachOfThem(){
        Set<ByteSize> sizes = new HashSet<>();
        sizes.add(new ByteSize("0.4", ByteSizeUnit.BYTES));
        sizes.add(new ByteSize("0.6", ByteSizeUnit.BYTES));
        sizes.add(new ByteSize("1", ByteSizeUnit.BYTES));

        assertEquals(3, sizes.size());
    }

    /**
     * The same fraction reached from two directions: a unit divides exactly here, so this is one size
     * written twice and not two sizes that happen to be close.
     */
    @Test
    public void theSameFractionOfAByteIsTheSameSizeWhicheverUnitItIsWrittenIn(){
        ByteSize half = new ByteSize("0.5", ByteSizeUnit.BYTES);
        ByteSize theSameHalfInKilobytes = new ByteSize("0.0005", ByteSizeUnit.KILOBYTES);

        assertEquals(half, theSameHalfInKilobytes);
        assertEquals("equal objects must have equal hash codes",
                half.hashCode(), theSameHalfInKilobytes.hashCode());
    }

    /**
     * Zero is the one value whose scale a {@link java.math.BigDecimal} keeps and whose hash code depends
     * on it, so the two spellings of nothing are worth pinning down on their own.
     */
    @Test
    public void everySpellingOfZeroIsTheSameSize(){
        ByteSize noBytes = new ByteSize(0L, ByteSizeUnit.BYTES);
        ByteSize noKilobytes = new ByteSize("0.000", ByteSizeUnit.KILOBYTES);

        assertEquals(noBytes, noKilobytes);
        assertEquals("equal objects must have equal hash codes",
                noBytes.hashCode(), noKilobytes.hashCode());
    }

    // -------------------------------------------------------------------------------------------------
    // the type cannot be built in a broken state, nor extended into one
    // -------------------------------------------------------------------------------------------------

    @Test
    public void theTypeIsFinal(){
        assertTrue("a value type has to be final, or equals() cannot hold across subclasses",
                Modifier.isFinal(ByteSize.class.getModifiers()));
    }

    @Test
    public void everyFieldIsFinal(){
        for (Field field : ByteSize.class.getDeclaredFields()) {
            // a coverage agent adds a field of its own to every class it instruments, and it is not
            // ours to make any statement about
            if (field.isSynthetic()) continue;
            assertTrue("the field '" + field.getName() + "' is not final",
                    Modifier.isFinal(field.getModifiers()));
        }
    }

    @Test
    public void aNullValueIsRejectedWhereItIsWrittenRatherThanWhereItIsUsed(){
        try {
            new ByteSize((BigDecimal) null, ByteSizeUnit.BYTES);
            fail("NullPointerException is expected");
        } catch (NullPointerException e) {
            assertNotNull("the message should say which part is missing", e.getMessage());
            assertTrue(e.getMessage().toLowerCase().contains("value"));
        }
    }

    @Test
    public void aNullUnitIsRejectedWhereItIsWrittenRatherThanWhereItIsUsed(){
        try {
            new ByteSize(1L, null);
            fail("NullPointerException is expected");
        } catch (NullPointerException e) {
            assertNotNull("the message should say which part is missing", e.getMessage());
            assertTrue(e.getMessage().toLowerCase().contains("unit"));
        }
    }

    @Test
    public void aNullTextIsRejectedToo(){
        try {
            new ByteSize((String) null, ByteSizeUnit.BYTES);
            fail("NullPointerException is expected");
        } catch (NullPointerException e) {
            assertNotNull("the message should say which part is missing", e.getMessage());
        }
    }

    // -------------------------------------------------------------------------------------------------
    // what the arithmetic actually does, written down
    // -------------------------------------------------------------------------------------------------

    @Test
    public void aFractionOfAByteIsRoundedUp(){
        // documented: the rounding never gives a value that is too small
        assertEquals(BigInteger.valueOf(2), new ByteSize("1.5", ByteSizeUnit.BYTES).getBytes());
        assertEquals(BigInteger.valueOf(1), new ByteSize("0.1", ByteSizeUnit.BYTES).getBytes());
        assertEquals(BigInteger.valueOf(1500), new ByteSize("1.5", ByteSizeUnit.KILOBYTES).getBytes());
    }

    @Test
    public void theLargestUnitsStayExact(){
        // this is why getBytes() returns a BigInteger: a yobibyte does not fit in a long
        assertEquals(new BigInteger("1208925819614629174706176"),
                new ByteSize(1, ByteSizeUnit.YOBIBYTES).getBytes());
        try {
            new ByteSize(1, ByteSizeUnit.YOBIBYTES).getBytesAsLong();
            fail("ArithmeticException is expected");
        } catch (ArithmeticException e) {
            assertNotNull(e);
        }
    }

    /**
     * Every factor is a power of 1000 or of 1024, and both have no prime factor other than 2 and 5, so
     * every division by one of them terminates in base ten. The {@link ArithmeticException} that
     * {@link ByteSize#convertTo} documents for a non-terminating expansion cannot therefore be reached
     * through the units this type offers; the conversion is always exact.
     */
    @Test
    public void everyConversionBetweenUnitsIsExact(){
        for (ByteSizeUnit from : ByteSizeUnit.values())
            for (ByteSizeUnit to : ByteSizeUnit.values()) {
                ByteSize converted = new ByteSize(1, from).convertTo(to);
                assertEquals("converting 1 " + from + " to " + to + " and back changed the size",
                        new ByteSize(1, from).getBytes(), converted.getBytes());
            }
    }

    /**
     * A negative size is accepted as things stand. Written down because it is currently possible, not
     * because it is meaningful: whether it should be rejected is an open question.
     */
    @Test
    public void aNegativeSizeIsCurrentlyAccepted(){
        assertEquals(-5, new ByteSize(-5L, ByteSizeUnit.BYTES).getBytesAsLong());
        assertEquals(BigInteger.valueOf(-1), new ByteSize("-1.5", ByteSizeUnit.BYTES).getBytes());
    }

    // -------------------------------------------------------------------------------------------------
    // ordering
    // -------------------------------------------------------------------------------------------------

    @Test
    public void sizesAreOrderedByTheAmountOfDataRegardlessOfTheUnit(){
        // a mebibyte is 1048576 bytes, a megabyte is 1000000
        assertTrue(new ByteSize(1, ByteSizeUnit.MEGABYTES)
                .compareTo(new ByteSize(1, ByteSizeUnit.MEBIBYTES)) < 0);
        assertTrue(new ByteSize(1, ByteSizeUnit.MEBIBYTES)
                .compareTo(new ByteSize(1, ByteSizeUnit.MEGABYTES)) > 0);
        assertTrue(new ByteSize(1, ByteSizeUnit.KILOBYTES)
                .compareTo(new ByteSize(999L, ByteSizeUnit.BYTES)) > 0);
    }

    /**
     * Returning zero exactly when {@link ByteSize#equals} is true is what makes a sorted collection agree
     * with a hashed one on which sizes are duplicates.
     */
    @Test
    public void theOrderingIsConsistentWithEquals(){
        List<ByteSize> sizes = asList(
                new ByteSize(1, ByteSizeUnit.MEGABYTES),
                new ByteSize(1000000L, ByteSizeUnit.BYTES),
                new ByteSize("1000.0", ByteSizeUnit.KILOBYTES),
                new ByteSize(1, ByteSizeUnit.MEBIBYTES),
                new ByteSize(0L, ByteSizeUnit.BYTES),
                new ByteSize("0.4", ByteSizeUnit.BYTES),
                new ByteSize("0.6", ByteSizeUnit.BYTES),
                new ByteSize(-1L, ByteSizeUnit.BYTES));

        for (ByteSize a : sizes)
            for (ByteSize b : sizes)
                assertEquals("compareTo and equals disagree on " + a + " and " + b,
                        a.equals(b), a.compareTo(b) == 0);
    }

    @Test
    public void aTreeSetHoldsOneEntryPerSizeJustAsAHashSetDoes(){
        List<ByteSize> sizes = asList(
                new ByteSize(1, ByteSizeUnit.MEGABYTES),
                new ByteSize(1000000L, ByteSizeUnit.BYTES),
                new ByteSize("1000.0", ByteSizeUnit.KILOBYTES),
                new ByteSize(1, ByteSizeUnit.MEBIBYTES));

        assertEquals(new HashSet<>(sizes).size(), new TreeSet<>(sizes).size());
        assertEquals(2, new TreeSet<>(sizes).size());
    }

    @Test
    public void sizesCanBeSorted(){
        List<ByteSize> sizes = new ArrayList<>(asList(
                new ByteSize(1, ByteSizeUnit.GIGABYTES),
                new ByteSize(512L, ByteSizeUnit.BYTES),
                new ByteSize(1, ByteSizeUnit.MEBIBYTES),
                new ByteSize(1, ByteSizeUnit.MEGABYTES)));
        Collections.sort(sizes);

        assertEquals(asList(
                new ByteSize(512L, ByteSizeUnit.BYTES),
                new ByteSize(1, ByteSizeUnit.MEGABYTES),
                new ByteSize(1, ByteSizeUnit.MEBIBYTES),
                new ByteSize(1, ByteSizeUnit.GIGABYTES)), sizes);
    }

    @Test
    public void theOrderingIsAntisymmetricAndTransitive(){
        ByteSize small = new ByteSize(512L, ByteSizeUnit.BYTES);
        ByteSize medium = new ByteSize(1, ByteSizeUnit.KIBIBYTES);
        ByteSize large = new ByteSize(1, ByteSizeUnit.MEBIBYTES);

        assertEquals(Integer.signum(small.compareTo(medium)), -Integer.signum(medium.compareTo(small)));
        assertTrue(small.compareTo(medium) < 0 && medium.compareTo(large) < 0);
        assertTrue("transitivity", small.compareTo(large) < 0);
    }

    @Test
    public void comparingWithNullIsRejected(){
        try {
            new ByteSize(1L, ByteSizeUnit.BYTES).compareTo(null);
            fail("NullPointerException is expected");
        } catch (NullPointerException e) {
            assertNotNull(e.getMessage());
        }
    }

    // -------------------------------------------------------------------------------------------------
    // in(ByteSizeStandard): the same size, written in the unit that suits it
    // -------------------------------------------------------------------------------------------------

    @Test
    public void inPicksTheLargestUnitThatDoesNotTakeTheValueBelowOne(){
        assertEquals("1 KB", new ByteSize(1000L, ByteSizeUnit.BYTES).in(SI).toString());
        assertEquals("999 B", new ByteSize(999L, ByteSizeUnit.BYTES).in(SI).toString());
        assertEquals("1 KiB", new ByteSize(1024L, ByteSizeUnit.BYTES).in(IEC).toString());
        assertEquals("1023 B", new ByteSize(1023L, ByteSizeUnit.BYTES).in(IEC).toString());
    }

    /**
     * A fractional size just below a unit boundary stays in the smaller unit: choosing the unit from
     * {@link ByteSize#getBytes()} would round 999.6 B up to 1000 first and then report 0.9996 KB,
     * below one in the unit it picked.
     */
    @Test
    public void inDoesNotPromoteAFractionalSizeJustBelowAUnitBoundary(){
        assertEquals("999.6 B", new ByteSize("999.6", ByteSizeUnit.BYTES).in(SI).toString());
        assertEquals("999.9996 KB", new ByteSize("999999.6", ByteSizeUnit.BYTES).in(SI).toString());
        assertEquals("1023.6 B", new ByteSize("1023.6", ByteSizeUnit.BYTES).in(IEC).toString());
        assertEquals("-999.6 B", new ByteSize("-999.6", ByteSizeUnit.BYTES).in(SI).toString());
    }

    /**
     * The worked example: the sum of a megabyte and a mebibyte, which has no natural unit of its own.
     */
    @Test
    public void inExpressesTheSameSizeInEitherFamily(){
        ByteSize sum = new ByteSize(2048576L, ByteSizeUnit.BYTES);

        assertEquals("2.048576 MB", sum.in(SI).toString());
        assertEquals("1.95367431640625 MiB", sum.in(IEC).toString());
    }

    /**
     * The property the method exists for: the answer depends on the size, never on the unit it happened to
     * be written in. Without it the outcome of a calculation would read differently depending on the order
     * of the operands.
     */
    @Test
    public void inIsCanonicalAcrossTheUnitsASizeMayBeWrittenIn(){
        List<ByteSize> sameSize = asList(
                new ByteSize(1, ByteSizeUnit.MEGABYTES),
                new ByteSize(1000000L, ByteSizeUnit.BYTES),
                new ByteSize("1000.0", ByteSizeUnit.KILOBYTES),
                new ByteSize(0.001, ByteSizeUnit.GIGABYTES));

        for (ByteSize size : sameSize) {
            assertEquals("1 MB", size.in(SI).toString());
            assertEquals(sameSize.get(0).in(IEC).toString(), size.in(IEC).toString());
        }
    }

    @Test
    public void inNeverChangesTheSize(){
        for (ByteSizeUnit unit : ByteSizeUnit.values()) {
            ByteSize original = new ByteSize("1.5", unit);
            assertEquals(original, original.in(SI));
            assertEquals(original, original.in(IEC));
            assertEquals(original.getBytes(), original.in(SI).getBytes());
            assertEquals(original.getBytes(), original.in(IEC).getBytes());
        }
    }

    @Test
    public void oneOfEachUnitComesBackInThatSameUnit(){
        for (ByteSizeUnit unit : ByteSizeUnit.values()) {
            ByteSize one = new ByteSize(1, unit);
            ByteSizeStandard standard = unit.isIEC() ? IEC : SI;
            assertEquals("1 " + unit.toStringShortForm(), one.in(standard).toString());
        }
    }

    @Test
    public void zeroAndSubByteSizesReadInBytes(){
        assertEquals("0 B", new ByteSize(0L, ByteSizeUnit.BYTES).in(SI).toString());
        assertEquals("0 B", new ByteSize(0L, ByteSizeUnit.BYTES).in(IEC).toString());
        // bytes is the unit half a byte reads in, there being no smaller one - and it reads as the half
        // it is: the rounding up to a whole byte is getBytes()'s, for a caller who has to allocate one,
        // and a conversion that borrowed it reported a size other than the one it was given
        assertEquals("0.5 B", new ByteSize("0.5", ByteSizeUnit.BYTES).in(SI).toString());
    }

    @Test
    public void aNegativeSizeKeepsItsSignAndTakesTheUnitOfItsMagnitude(){
        assertEquals("-2.048576 MB", new ByteSize(-2048576L, ByteSizeUnit.BYTES).in(SI).toString());
        assertEquals("-1 KiB", new ByteSize(-1024L, ByteSizeUnit.BYTES).in(IEC).toString());
    }

    @Test
    public void aSizeBeyondTheLargestUnitStaysInTheLargestUnit(){
        ByteSize huge = new ByteSize(1000L, ByteSizeUnit.YOTTABYTES);
        assertEquals("1000 YB", huge.in(SI).toString());
        assertEquals(ByteSizeUnit.YOBIBYTES.toStringShortForm(),
                huge.in(IEC).toString().replaceAll("^\\S+ ", ""));
    }

    @Test
    public void inRejectsANullStandard(){
        try {
            new ByteSize(1L, ByteSizeUnit.BYTES).in(null);
            fail("NullPointerException is expected");
        } catch (NullPointerException e) {
            assertNotNull(e.getMessage());
        }
    }

    // -------------------------------------------------------------------------------------------------
    // serialization
    // -------------------------------------------------------------------------------------------------

    @Test
    public void theTypeIsSerializable(){
        assertTrue(Serializable.class.isAssignableFrom(ByteSize.class));
    }

    /**
     * Declared rather than computed, so that adding a method or reordering the fields does not silently
     * make every stream written by an earlier version unreadable.
     */
    @Test
    public void theSerialVersionUidIsDeclaredExplicitly() throws NoSuchFieldException {
        Field uid = ByteSize.class.getDeclaredField("serialVersionUID");
        assertTrue(Modifier.isStatic(uid.getModifiers()));
        assertTrue(Modifier.isFinal(uid.getModifiers()));
        assertTrue(Modifier.isPrivate(uid.getModifiers()));
        assertEquals(long.class, uid.getType());
    }

    @Test
    public void aSerializedByteSizeComesBackEqualToTheOriginal() throws Exception {
        for (ByteSizeUnit unit : ByteSizeUnit.values()) {
            ByteSize original = new ByteSize("1.5", unit);
            ByteSize restored = roundTrip(original);

            assertEquals(original, restored);
            assertEquals(original.hashCode(), restored.hashCode());
            assertEquals(0, original.compareTo(restored));
            assertEquals(original.getBytes(), restored.getBytes());
        }
    }

    /**
     * The unit is part of what a ByteSize is, not only of how it was built: a size written as one megabyte
     * has to come back reading as one megabyte, and not as a million bytes.
     */
    @Test
    public void serializationPreservesTheUnitTheSizeWasWrittenIn() throws Exception {
        ByteSize original = new ByteSize(1, ByteSizeUnit.MEGABYTES);
        ByteSize restored = roundTrip(original);

        assertEquals("1 MB", restored.toString());
        assertEquals(original.toString(), restored.toString());
    }

    /**
     * Deserialization builds an instance without running a constructor, so a stream is the one way left to
     * produce a ByteSize whose parts are missing. The check has to be made again on the way in.
     */
    @Test
    public void aStreamThatDoesNotDescribeAByteSizeIsRefused() throws Exception {
        assertRefuses("value");
        assertRefuses("unit");
    }

    private static void assertRefuses(String fieldName) throws Exception {
        ByteSize corrupted = new ByteSize(1, ByteSizeUnit.MEGABYTES);
        Field field = ByteSize.class.getDeclaredField(fieldName);
        byte[] bytes;
        try {
            field.setAccessible(true);
            field.set(corrupted, null);
            bytes = serialize(corrupted);
        } catch (RuntimeException | IllegalAccessException e) {
            // writing a final field is how the corrupt stream is produced, and a JVM is entitled to
            // refuse it. When it does, this check cannot be exercised — which is a reason to skip, not
            // to report a failure of the code under test.
            assumeNoException("this JVM does not allow building the corrupt object", e);
            return;
        }

        try {
            deserialize(bytes);
            fail("InvalidObjectException is expected for a null '" + fieldName + "'");
        } catch (InvalidObjectException e) {
            assertTrue(e.getMessage().contains(fieldName));
        }
    }

    private static ByteSize roundTrip(ByteSize original) throws Exception {
        return deserialize(serialize(original));
    }

    private static byte[] serialize(ByteSize size) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ObjectOutputStream out = new ObjectOutputStream(bytes)) {
            out.writeObject(size);
        }
        return bytes.toByteArray();
    }

    private static ByteSize deserialize(byte[] bytes) throws IOException, ClassNotFoundException {
        try (ObjectInputStream in = new ObjectInputStream(new ByteArrayInputStream(bytes))) {
            return (ByteSize) in.readObject();
        }
    }
}
