// Phase 86 public read-only border catalogue. Preserve existing /api/borders.
const express = require('express');
const { pageBorders } = require('./labelBordersV2Data');
const router = express.Router();
router.get('/', (req, res) => {
  res.set('Cache-Control', 'public, max-age=300');
  res.json(pageBorders(req.query));
});
module.exports = router;
