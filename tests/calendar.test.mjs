import test from 'node:test';
import assert from 'node:assert/strict';
import {modelCalendar} from '../dist/calendar.js';

test('the clock uses the simulation year, including February and December rollover', () => {
  assert.equal(modelCalendar().label, 'Aug 28 · Summer');
  assert.equal(modelCalendar(59, .999).label, 'Feb 28 · Winter');
  assert.equal(modelCalendar(59, 1).label, 'Mar 1 · Spring');
  assert.equal(modelCalendar(365, 1).label, 'Jan 1 · Winter');
  assert.equal(modelCalendar(240, 365 * 5 + 4, false, 'zh').label, '9月1日 · 秋季');
});

test('seasons follow the map hemisphere without changing the calendar date', () => {
  const north = '冬冬春春春夏夏夏秋秋秋冬';
  const south = '夏夏秋秋秋冬冬冬春春春夏';
  for (let day = 1; day <= 365; day++) {
    const a = modelCalendar(day, 0, false, 'zh');
    const b = modelCalendar(day, 0, true, 'zh');
    const date = new Date(Date.UTC(2001, 0, day));
    assert.equal(a.month, date.getUTCMonth() + 1);
    assert.equal(a.day, date.getUTCDate());
    assert.equal(a.label, a.month + '月' + a.day + '日 · ' + north[a.month-1] + '季');
    assert.equal(b.label, a.month + '月' + a.day + '日 · ' + south[a.month-1] + '季');
  }
});
