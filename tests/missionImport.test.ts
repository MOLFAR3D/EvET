// The rows below are invented for the tests; no corporation's data is used.
import { describe, expect, it } from 'vitest';
import { guessMapping, observationsFor, parseCsv, parseDamage, parseJsonTable, previewImport, readImports } from '../src/core/missions/importer';
import type { Mission } from '../src/core/missions/model';

const base: Mission = {
  id: 'test-convoy-l4-angel-cartel', name: 'Test Convoy', names: {}, category: 'security', level: 4, variant: 'Angel Cartel', type: null, enemies: ['Angel Cartel'],
  damageDealt: ['explosive', 'kinetic'], damageToDeal: ['explosive', 'kinetic'], ewar: [], objective: null, completion: null, pockets: null, blitz: null, hazards: [], restrictions: [],
  shipLimits: null, shipSuggestion: null, omegaOnly: true, reference: { reward: null, bonus: null, lp: null, bounties: null }, sources: [], verification: 'sourced', limitations: [], page: null,
};

describe('corporation import', () => {
  it('reads CSV with semicolons, quotes and line breaks in cells', () => {
    expect(parseCsv('Місія;Рівень;Нотатки\r\n"Test Convoy";4;"тягніть ""ворота""\nобережно"\n\n')).toEqual([
      ['Місія', 'Рівень', 'Нотатки'], ['Test Convoy', '4', 'тягніть "ворота"\nобережно'],
    ]);
  });
  it('reads JSON arrays of objects', () => {
    expect(parseJsonTable('[{"mission":"A","level":1},{"mission":"B","ewar":["web","scram"]}]')).toEqual([['mission', 'level', 'ewar'], ['A', '1', ''], ['B', '', 'web, scram']]);
    expect(() => parseJsonTable('{"x":1}')).toThrow();
  });
  it('guesses columns from headers', () => {
    expect(guessMapping(['Mission', 'Lvl', 'Faction', 'Damage dealt', 'Damage to deal', 'EWAR', 'Notes', 'ISK/h'])).toEqual(['name', 'level', 'variant', 'damageDealt', 'damageToDeal', 'ewar', 'notes', 'iskPerHour']);
  });
  it('parses damage words in several languages', () => {
    expect(parseDamage('Kin/Therm')).toEqual(['kinetic', 'thermal']);
    expect(parseDamage('вибух, кін')).toEqual(['explosive', 'kinetic']);
    expect(parseDamage('omni')).toHaveLength(4);
    expect(parseDamage('???')).toBeNull();
  });
  it('previews: matches the database, skips duplicates, flags conflicts and unknown missions', () => {
    const table = [
      ['Mission', 'Level', 'Faction', 'Damage dealt', 'EWAR', 'Notes'],
      ['Test Convoy', '4', 'Angel Cartel', 'Kin/Therm', 'scram, web', 'тримайте 40 км'],
      ['Test Convoy', '4', 'Angel Cartel', '', '', 'повтор'],
      ['Unknown Op', 'x', '', '', '', ''],
      ['', '1', '', '', '', ''],
    ];
    const p = previewImport(table, guessMapping(table[0]!), [base]);
    expect(p.observations.map((o) => [o.row, o.missionId, o.level])).toEqual([[1, base.id, 4], [3, null, null]]);
    expect(p.observations[0]).toMatchObject({ damageDealt: ['kinetic', 'thermal'], ewar: ['scram', 'web'], notes: 'тримайте 40 км' });
    expect(p.duplicates).toBe(1);
    expect(p.conflicts).toEqual([{ row: 1, missionId: base.id, field: 'Шкода NPC', corp: 'kinetic, thermal', database: 'explosive, kinetic' }]);
    expect(p.problems.map((x) => [x.row, x.level])).toEqual([[2, 'warn'], [3, 'warn'], [3, 'warn'], [4, 'error']]);
  });
  it('needs a name column', () => {
    expect(previewImport([['a'], ['b']], [null], [base]).problems[0]!.level).toBe('error');
  });
  it('keeps imports apart by source and lists observations per mission', () => {
    const p = previewImport([['Mission', 'Level', 'Faction'], ['Test Convoy', '4', 'Angel Cartel']], ['name', 'level', 'variant'], [base]);
    const batches = readImports([{ id: 'b1', source: 'Корпорація X', file: 'x.csv', importedAt: 2, observations: p.observations }, { id: 'bad' }]);
    expect(batches).toHaveLength(1);
    expect(observationsFor(batches, base.id)[0]).toMatchObject({ source: 'Корпорація X', row: 1 });
    expect(observationsFor(batches.filter((b) => b.id !== 'b1'), base.id)).toEqual([]);
  });
});
