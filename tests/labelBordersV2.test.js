const test = require('node:test');
const assert = require('node:assert/strict');
const { pageBorders } = require('../routes/labelBordersV2Data');
const catalogue = require('../routes/labelBordersV2.catalogue.json');

test('120 distinct online geometries, 12 per category', () => {
  assert.equal(catalogue.length, 120);
  assert.equal(new Set(catalogue.map(x => x.id)).size, 120);
  assert.equal(new Set(catalogue.map(x => [x.frame,x.motif,x.motif === 'none' ? '-' : x.placement].join('/'))).size, 120);
  const categories = new Set(catalogue.map(x => x.category));
  assert.equal(categories.size, 10);
  for (const category of categories) assert.equal(pageBorders({category}).total, 12);
});

test('load all five pages without duplicates or gaps', () => {
  let offset = 0;
  const ids = [];
  for (let n = 0; n < 5; n++) {
    const p = pageBorders({offset,limit:24});
    assert.equal(p.total, 120);
    assert.equal(p.items.length, 24);
    assert.ok(p.items.every(x => x.version===1));
    ids.push(...p.items.map(x => x.id));
    offset = p.nextOffset;
  }
  assert.equal(offset, null);
  assert.equal(new Set(ids).size, 120);
});

test('search by name, category, and bounds', () => {
  assert.equal(pageBorders({category:'Retail'}).total, 12);
  assert.ok(pageBorders({q:'diamond'}).items.every(x => [x.name,x.category,x.frame,x.motif].join(' ').toLowerCase().includes('diamond')));
  assert.equal(pageBorders({category:'invalid'}).total, 0);
  assert.equal(pageBorders({offset:-500,limit:999}).items.length, 40);
  assert.equal(pageBorders({offset:999}).items.length, 0);
  assert.equal(pageBorders({offset:{toString:'invalid'},limit:['bad']}).items.length,24);
  assert.equal(pageBorders({q:'no-such-border'}).nextOffset, null);
});
