const mongoose = require('mongoose');
const Schema = mongoose.Schema;

const userSchema = new Schema({
    name: {
        type: String
    },
    email: {
        type: String,
        trim: true,
        lowercase: true
    },
    phone: {
        type: String
    },
    whatsappMarketing: {
        optedIn: { type: Boolean, default: false },
        phone: String,
        recordedAt: Date,
        noticeVersion: String
    },
    mobileVerifiedAt: { type: Date },
    businessCategory: { type: String },
    businessSubcategory: { type: String },
    password: {
        type: String
    },
    referralCode: {
        type: String,
        unique: true,
        sparse: true
    },
    referredBy: {
        type: String,
        default: null
    },
    hasPurchased: {
        type: Boolean,
        default: false
    },
    rewardGiven: {
        type: Boolean,
        default: false
    }
}, { timestamps: true });

userSchema.index({ updatedAt: 1, _id: 1 });
const User = mongoose.model('User', userSchema);
module.exports = User;