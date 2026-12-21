const catalogue = require('./labelBordersV2.catalogue.json');

const categories = new Set(catalogue.map(item => item.category));
function pageBorders(query = {}) {
  const numeric = (value, fallback) => typeof value === 'number' || typeof value === 'string' ? Number(value) : fallback;
  const rawOffset = numeric(query.offset, 0);
  const rawLimit = numeric(query.limit, 24);
  const offset = Number.isSafeInteger(rawOffset) && rawOffset >= 0 ? Math.min(rawOffset, catalogue.length) : 0;
  const limit = Number.isSafeInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 40) : 24;
  const category = typeof query.category === 'string' ? query.category.trim().slice(0, 80) : '';
  const q = typeof query.q === 'string' ? query.q.trim().toLowerCase().slice(0, 120) : '';
  const matches = catalogue.filter(item =>
    (!category || (categories.has(category) && item.category === category)) &&
    `${item.name} ${item.category} ${item.frame} ${item.motif}`.toLowerCase().includes(q));
  const items = matches.slice(offset, offset + limit).map(x => ({...x, version:1}));
  const nextOffset = offset + items.length < matches.length ? offset + items.length : null;
  return {version:1, total:matches.length, nextOffset, items};
}


module.exports = { pageBorders };
