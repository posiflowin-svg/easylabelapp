const router = require('express').Router();
const fs = require('fs');
const path = require('path');
const packs = require('../data/demoPackages.json');
const imageDir = path.join(__dirname, '../data/demo-images');
function photoFor(product) {
  for (const ext of ['webp', 'jpg', 'jpeg', 'png']) {
    const file = path.join(imageDir, `${product.variantGroup || product.id}.${ext}`);
    try {
      const stat = fs.statSync(file);
      if (stat.isFile() && stat.size > 0 && stat.size <= 512 * 1024) {
        return fs.readFileSync(file).toString('base64');
      }
    } catch (err) { if (err.code !== 'ENOENT') throw err; }
  }
  return product.photo;
}
router.get('/', (req,res) => res.json(packs.map(({id,name,fnb,products}) => ({id,name,fnb,count:new Set(products.map(p => p.variantGroup || p.id)).size,variantCount:products.length}))));
router.get('/:id', (req,res,next) => {
  try {
    const p = packs.find(x => x.id === req.params.id);
    if (!p) return res.sendStatus(404);
    res.json({...p, products:p.products.map(product => ({...product,photo:photoFor(product)})), bills:p.bills.map(b => ({...b,date:new Date(Date.now()-b.daysAgo*86400000).toISOString()}))});
  } catch(err) { next(err); }
});
module.exports = router;
