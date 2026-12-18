const mongoose = require('mongoose');

// One document per verified account. Two encrypted, bounded copies remain
// below MongoDB's 16 MB document limit (6 MiB per copy plus metadata).
const copy = new mongoose.Schema({
  revision: { type: Number, required: true },
  savedAt: { type: Date, required: true },
  bytes: { type: Number, required: true },
  ciphertext: { type: Buffer, required: true },
  iv: { type: Buffer, required: true },
  tag: { type: Buffer, required: true },
}, { _id: false });
const schema = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  revision: { type: Number, required: true },
  latest: { type: copy, required: true },
  previous: { type: copy, default: null },
}, { timestamps: true });
module.exports = mongoose.model('PosBackupV2', schema);
