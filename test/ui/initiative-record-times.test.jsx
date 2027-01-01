/** The "records to check" rows and step states are served with machine stamps; the page prints them in its own time form. */
import { describe, expect, it } from 'vitest';
import { localStamps, stamp } from '../../src/overview/model.js';

const AT = '2027-01-01T05:46:06.276Z';

describe('stamps inside a served sentence', () => {
  it('includes the year when a reading comes from a different local calendar year', () => {
    const year = new Date().getFullYear() - 1;
    expect(localStamps('saved ' + year + '-06-01T11:31:00Z')).toContain(String(year));
  });

  it('prints each one in the app time form and leaves the rest of the sentence alone', () => {
    expect(localStamps(`LAMP-1: status=PLANNED (edited ${AT}, not committed).`)).toBe(`LAMP-1: status=PLANNED (edited ${stamp(AT)}, not committed).`);
    expect(localStamps('a, 2030-01-01T00:00:00Z); b, 2027-01-01T13:46:06+08:00).')).toBe(`a, ${stamp('2030-01-01T00:00:00Z')}); b, ${stamp(AT)}).`);
    expect(stamp(AT)).not.toMatch(/\d{4}-\d\d-\d\dT/);
  });

  it.each([
    '2027-02-30T05:00:00Z', // no such day
    '2027-13-01T05:00:00Z', // no such month
    '2027-01-01T24:30:00Z', // no such hour
    '2027-01-01T05:99:00Z', // no such minute
    '2027-01-01T05:46:06', // no zone, so which instant is not known
    'at an unknown time',
  ])('shows %s as it is written', (written) => {
    expect(localStamps(`edited ${written}, not committed`)).toBe(`edited ${written}, not committed`);
  });
});
