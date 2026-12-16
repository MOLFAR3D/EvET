import { describe, expect, it } from 'vitest';
import { shipVerdict } from '../src/core/intel/expedition';

const FRIG = 'Ships / Frigates / Standard Frigates / Caldari';
describe('ship verdict for a site', () => {
  it('approves a T1 exploration frigate on a calm relic site', () => {
    expect(shipVerdict('relic', 'yes', 'Heron', FRIG).verdict).toBe('good');
  });
  it('never approves any explorer for a site that kills unarmed frigates', () => {
    expect(shipVerdict('data', 'no', 'Heron', FRIG).verdict).toBe('poor');
    expect(shipVerdict('data', 'no', 'Astero', FRIG).verdict).toBe('poor');
  });
  it('warns that advanced explorers need Omega', () => {
    expect(shipVerdict('relic', 'yes', 'Buzzard', FRIG).alphaNote).toMatch(/Omega/);
    expect(shipVerdict('relic', 'yes', 'Heron', FRIG).alphaNote).toBeUndefined();
  });
  it('is careful about sites for experienced pilots', () => {
    const v = shipVerdict('relic', 'partly', 'Imicus', FRIG);
    expect(v.verdict).toBe('ok');
    expect(v.text).toMatch(/досвідчених/);
  });
  it('rates other frigates without bonus, other hulls poor, unknown hulls unknown', () => {
    expect(shipVerdict('relic', 'yes', 'Rifter', 'Ships / Frigates / Standard Frigates / Minmatar').verdict).toBe('ok');
    expect(shipVerdict('relic', 'yes', 'Gila', 'Ships / Cruisers / Pirate Faction Cruisers').verdict).toBe('poor');
    expect(shipVerdict('relic', 'yes', 'Something', '').verdict).toBe('unknown');
  });
  it('does not judge combat sites from the hull alone', () => {
    expect(shipVerdict('combat', 'no', 'Gila', 'Ships / Cruisers').verdict).toBe('unknown');
  });
});
