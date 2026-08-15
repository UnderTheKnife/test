/**
 * Parses a decimal string (e.g. "1250.50") into integer minor units
 * (125050) without ever multiplying a float, which avoids cases like
 * `19.10 * 100` producing `1909.9999999999998` in JavaScript. Returns
 * `null` for anything that isn't a non-negative amount with at most two
 * decimal places.
 */
export function parseDecimalToMinorUnits(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
    return null;
  }

  const [wholePart, fractionPart = ""] = trimmed.split(".");
  const paddedFraction = fractionPart.padEnd(2, "0");
  const minorUnits = Number(`${wholePart}${paddedFraction}`);

  return Number.isSafeInteger(minorUnits) ? minorUnits : null;
}

/** The inverse of {@link parseDecimalToMinorUnits}, for pre-filling inputs. */
export function formatMinorUnitsAsDecimal(minor: number): string {
  const whole = Math.floor(minor / 100);
  const fraction = String(minor % 100).padStart(2, "0");
  return `${whole}.${fraction}`;
}
