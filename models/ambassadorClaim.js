import mongoose from 'mongoose';

const AmbassadorClaimSchema = new mongoose.Schema({
  student: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Registration',
    required: true
  },
  referralCount: {
    type: Number,
    required: true,
    default: 0
  },
  tshirtSize: {
    type: String,
    enum: ['S', 'M', 'L', 'XL', 'XXL'],
    default: 'L'
  },
  phone: {
    type: String,
    required: true,
    trim: true
  },
  deliveryAddress: {
    type: String,
    required: true,
    trim: true
  },
  city: {
    type: String,
    required: true,
    trim: true
  },
  state: {
    type: String,
    default: 'Uttar Pradesh',
    trim: true
  },
  pincode: {
    type: String,
    required: true,
    trim: true
  },
  status: {
    type: String,
    enum: ['pending', 'approved', 'shipped', 'delivered', 'rejected'],
    default: 'pending'
  },
  courierTracking: {
    type: String,
    trim: true,
    default: ''
  },
  remarks: {
    type: String,
    trim: true,
    default: ''
  },
  processedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  processedAt: {
    type: Date
  },
  createdAt: {
    type: Date,
    default: Date.now
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
});

AmbassadorClaimSchema.pre('save', function (next) {
  this.updatedAt = Date.now();
  next();
});

const AmbassadorClaim = mongoose.models.AmbassadorClaim || mongoose.model('AmbassadorClaim', AmbassadorClaimSchema);

export default AmbassadorClaim;
